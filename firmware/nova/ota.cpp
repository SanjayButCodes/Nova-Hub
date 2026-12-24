#include "ota.h"

#include <HTTPClient.h>
#include <Update.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_ota_ops.h>
#include <mbedtls/sha256.h>
#include <sdkconfig.h>

#include <algorithm>
#include <memory>
#include <new>

#include "config.h"
#include "hw_clock.h"

namespace {

constexpr int32_t kConnectMs = 8000;
constexpr size_t kChunkBytes = 2048;
constexpr const char kFirmwarePath[] = "/api/esp32/firmware/nova.bin";

bool isHttps(const std::string& url) { return url.compare(0, 8, "https://") == 0; }

class Lock {
 public:
  explicit Lock(SemaphoreHandle_t handle) : handle_(handle) {
    if (handle_) xSemaphoreTake(handle_, portMAX_DELAY);
  }
  ~Lock() {
    if (handle_) xSemaphoreGive(handle_);
  }
  Lock(const Lock&) = delete;
  Lock& operator=(const Lock&) = delete;

 private:
  SemaphoreHandle_t handle_;
};

// SHA-256 of everything that is written to flash, so the image is checked before Update.end() makes it bootable.
class Sha256 {
 public:
  Sha256() {
    mbedtls_sha256_init(&ctx_);
    ok_ = mbedtls_sha256_starts(&ctx_, 0) == 0;
  }
  ~Sha256() { mbedtls_sha256_free(&ctx_); }
  Sha256(const Sha256&) = delete;
  Sha256& operator=(const Sha256&) = delete;
  bool add(const uint8_t* data, size_t length) { return ok_ && mbedtls_sha256_update(&ctx_, data, length) == 0; }
  bool finish(uint8_t digest[32]) { return ok_ && mbedtls_sha256_finish(&ctx_, digest) == 0; }

 private:
  mbedtls_sha256_context ctx_;
  bool ok_ = false;
};

// Throws the half written image away unless the update went through.
struct UpdateGuard {
  bool armed = true;
  ~UpdateGuard() {
    if (armed) Update.abort();
  }
};

nova::OtaError updateBeginError() {
  switch (Update.getError()) {
    case UPDATE_ERROR_NO_PARTITION: return nova::OtaError::NoSlot;
    case UPDATE_ERROR_SIZE:
    case UPDATE_ERROR_SPACE: return nova::OtaError::NoSpace;
    case UPDATE_ERROR_OK: return nova::OtaError::NoMemory;  // the sector buffer could not be allocated
    default: return nova::OtaError::Write;
  }
}

}  // namespace

// What the download task needs. It owns copies, so the caller's strings may go away at once.
struct Ota::Job {
  Ota* self = nullptr;
  nova::FirmwareRequest request;
  std::string url, token;
};

// The bootloader of the Arduino core rolls an image back that was never confirmed (CONFIG_APP_ROLLBACK_ENABLE).
// Returning true here stops initArduino() from confirming it at once: App confirms it after the first good sync.
extern "C" bool verifyRollbackLater() { return true; }

void Ota::confirmImage() {
#ifdef CONFIG_APP_ROLLBACK_ENABLE
  const esp_partition_t* running = esp_ota_get_running_partition();
  esp_ota_img_states_t state;
  if (running == nullptr || esp_ota_get_state_partition(running, &state) != ESP_OK) return;
  if (state != ESP_OTA_IMG_PENDING_VERIFY) return;
  if (esp_ota_mark_app_valid_cancel_rollback() == ESP_OK) Serial.println("[ota] new firmware confirmed");
#endif
}

nova::OtaError Ota::check(const nova::FirmwareRequest& request, const std::string& serverUrl, const std::string& token) {
  using nova::OtaError;
  if (lock_ == nullptr) lock_ = xSemaphoreCreateMutex();
  {
    Lock lock(lock_);
    if (status_.state == OtaState::Running) return OtaError::Busy;
  }
  if (serverUrl.empty() || token.empty()) return OtaError::NoServer;
  if (isHttps(serverUrl) && !nclock::valid()) return OtaError::NoClock;  // the certificate check needs the date

  // The same test Update.begin() makes, but before anything is downloaded.
  const esp_partition_t* target = esp_ota_get_next_update_partition(nullptr);
  if (target == nullptr || target == esp_ota_get_running_partition()) return OtaError::NoSlot;
  if (request.size < 0 || static_cast<uint64_t>(request.size) > target->size) return OtaError::NoSpace;
  return OtaError::None;
}

nova::OtaError Ota::start(const nova::FirmwareRequest& request, const std::string& serverUrl, const std::string& token) {
  using nova::OtaError;
  const OtaError problem = check(request, serverUrl, token);
  if (problem != OtaError::None) return problem;

  Job* job = new (std::nothrow) Job();
  if (job == nullptr) return OtaError::NoMemory;
  job->self = this;
  job->request = request;
  job->url = serverUrl + kFirmwarePath;
  job->token = token;

  {
    Lock lock(lock_);
    status_ = OtaStatus();
    status_.state = OtaState::Running;
    status_.total = static_cast<uint32_t>(request.size);
    cancel_ = false;
  }
  // Core 0 like the network task, below the audio task's priority; the main loop and the sound run on core 1.
  if (xTaskCreatePinnedToCore(&Ota::taskMain, "nova-ota", 16384, job, 1, nullptr, 0) != pdPASS) {
    delete job;
    Lock lock(lock_);
    status_ = OtaStatus();
    return OtaError::NoMemory;
  }
  Serial.printf("[ota] downloading version %s, %u bytes\n", request.version.c_str(), static_cast<unsigned>(request.size));
  return OtaError::None;
}

OtaStatus Ota::status() {
  Lock lock(lock_);
  return status_;
}

void Ota::cancel() { cancel_ = true; }

void Ota::reset() {
  Lock lock(lock_);
  if (status_.state != OtaState::Running) status_ = OtaStatus();
}

void Ota::finish(OtaState state, nova::OtaError error, const std::string& text) {
  Lock lock(lock_);
  status_.state = state;
  status_.error = error;
  status_.errorText = text;
}

void Ota::progress(uint32_t received, uint32_t total) {
  Lock lock(lock_);
  status_.received = received;
  status_.total = total;
}

void Ota::taskMain(void* arg) {
  std::unique_ptr<Job> job(static_cast<Job*>(arg));
  job->self->run(*job);
  job.reset();
  vTaskDelete(nullptr);
}

void Ota::run(Job& job) {
  int httpCode = 0;
  const nova::OtaError error = download(job, httpCode);
  if (error == nova::OtaError::None) {
    Serial.println("[ota] image installed");
    finish(OtaState::Done, error, "");
    return;
  }
  const std::string text = nova::otaErrorText(error, httpCode);
  Serial.printf("[ota] failed: %s\n", text.c_str());
  finish(OtaState::Failed, error, text);
}

nova::OtaError Ota::download(Job& job, int& httpCode) {
  using nova::OtaError;
  const int64_t size = job.request.size;

  WiFiClient plain;
  std::unique_ptr<WiFiClientSecure> secure;
  NetworkClient* client = &plain;
  if (isHttps(job.url)) {
    secure = std::make_unique<WiFiClientSecure>();
    secure->useBuiltinCACertBundle();  // the server certificate is checked, like for the sync
    secure->setHandshakeTimeout(kConnectMs / 1000);
    client = secure.get();
  }

  HTTPClient http;
  if (!http.begin(*client, String(job.url.c_str()))) return OtaError::Download;
  http.setReuse(false);
  http.setConnectTimeout(kConnectMs);
  http.setTimeout(nova::kOtaStallMs);
  http.setUserAgent(String("NovaHub/") + NOVA_FIRMWARE_VERSION);
  http.addHeader("Authorization", String("Bearer ") + job.token.c_str());

  nova::OtaWatch watch(millis());
  const int code = http.GET();
  if (code != HTTP_CODE_OK) {
    httpCode = code;
    return code > 0 ? OtaError::HttpStatus : OtaError::Download;
  }
  if (http.getSize() < 0 || static_cast<int64_t>(http.getSize()) != size) return OtaError::SizeMismatch;

  if (!Update.begin(static_cast<size_t>(size))) return updateBeginError();
  UpdateGuard guard;
  Sha256 sha;

  std::unique_ptr<uint8_t[]> buffer(new (std::nothrow) uint8_t[kChunkBytes]);
  if (!buffer) return OtaError::NoMemory;

  NetworkClient* stream = http.getStreamPtr();
  uint32_t received = 0;
  const uint32_t total = static_cast<uint32_t>(size);
  watch.gotData(millis());
  while (received < total) {
    if (cancel_) return OtaError::Cancelled;
    const OtaError late = watch.check(millis());
    if (late != OtaError::None) return late;

    const int available = stream->available();
    if (available <= 0) {
      if (!stream->connected()) return OtaError::Download;  // closed before the whole image arrived
      delay(5);
      continue;
    }
    const size_t want = std::min<size_t>({static_cast<size_t>(available), kChunkBytes, total - received});
    const size_t got = stream->readBytes(buffer.get(), want);
    if (got == 0) {
      delay(2);
      continue;
    }
    if (!sha.add(buffer.get(), got)) return OtaError::Write;
    if (Update.write(buffer.get(), got) != got) {
      return Update.getError() == UPDATE_ERROR_MAGIC_BYTE ? OtaError::BadImage : OtaError::Write;
    }
    received += static_cast<uint32_t>(got);
    watch.gotData(millis());
    progress(received, total);
    delay(1);  // lets the idle task run, which feeds the task watchdog
  }

  uint8_t digest[32];
  if (!sha.finish(digest)) return OtaError::Write;
  if (!nova::sha256Matches(job.request.sha256, digest)) return OtaError::HashMismatch;  // guard throws the image away
  if (!Update.end(true)) {
    return Update.getError() == UPDATE_ERROR_MAGIC_BYTE ? OtaError::BadImage : OtaError::Finish;
  }
  guard.armed = false;
  return OtaError::None;
}
