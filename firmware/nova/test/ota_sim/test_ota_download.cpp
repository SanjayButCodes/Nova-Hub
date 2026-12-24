// Host test of the real download code in ota.cpp: the HTTP client, the Update library, the partition table and
// the SHA-256 are fakes that the test scripts. Build and run it with run.sh. The "task" runs to its end inside start().
#include <cstdint>
#include <cstdio>
#include <functional>
#include <iostream>
#include <string>
#include <vector>

#include <CommonCrypto/CommonDigest.h>
#include <HTTPClient.h>
#include <Update.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_ota_ops.h>

#include "ota.h"

static int g_checks = 0, g_failed = 0;
#define CHECK(cond)                                                    \
  do {                                                                 \
    g_checks++;                                                        \
    if (!(cond)) {                                                     \
      g_failed++;                                                      \
      std::cout << "FAIL line " << __LINE__ << ": " << #cond << "\n";  \
    }                                                                  \
  } while (0)
#define CHECK_EQ(a, b)                                                                                    \
  do {                                                                                                    \
    g_checks++;                                                                                           \
    const auto va = (a);                                                                                  \
    const auto vb = (b);                                                                                  \
    if (!(va == vb)) {                                                                                    \
      g_failed++;                                                                                         \
      std::cout << "FAIL line " << __LINE__ << ": " << #a << " == " << #b << "  (got " << va << " vs " << vb << ")\n"; \
    }                                                                                                     \
  } while (0)

// ---- The fakes ----------------------------------------------------------------------

static uint32_t g_now = 1000;
uint32_t millis() { return g_now; }
void delay(uint32_t ms) { g_now += ms; }
FakeSerial Serial;
bool g_taskStarts = true;
static bool g_clockValid = true;

namespace nclock {
bool valid() { return g_clockValid; }
}

struct NetScript {
  bool beginFails = false;
  int code = 200;
  int contentLength = 0;
  std::vector<uint8_t> body;
  size_t chunk = 1460;                  // bytes that are available at a time
  size_t stallAt = SIZE_MAX;            // after this many bytes nothing more arrives, the connection stays open
  size_t closeAt = SIZE_MAX;            // after this many bytes the connection is closed
  uint32_t msPerChunk = 0;              // time between two deliveries
  std::function<void(size_t)> onRead;   // called before every read, with the bytes delivered so far
  // what the client did
  size_t pos = 0;
  uint32_t nextReadyMs = 0;
  std::string url, authorization;
  int begins = 0, gets = 0, secureCalls = 0;
};
static NetScript net;

struct UpdateScript {
  bool beginOk = true;
  uint8_t error = 0;                  // what getError() answers
  size_t failWriteAt = SIZE_MAX;      // the write that crosses this many bytes fails
  bool endOk = true;
  std::vector<uint8_t> flash;
  int begins = 0, ends = 0, aborts = 0;
  size_t beginSize = 0;
};
static UpdateScript upd;

struct PartitionScript {
  esp_partition_t running{0x1E0000}, other{0x1E0000};
  bool noOther = false;       // no second app partition
  bool otherIsRunning = false;
  esp_ota_img_states_t state = ESP_OTA_IMG_VALID;
  int marks = 0;
};
static PartitionScript part;

static size_t limitOf() { return std::min({net.body.size(), net.stallAt, net.closeAt}); }

int NetworkClient::available() {
  if (net.pos >= limitOf() || g_now < net.nextReadyMs) return 0;
  return static_cast<int>(std::min(net.chunk, limitOf() - net.pos));
}
bool NetworkClient::connected() { return !(net.closeAt != SIZE_MAX && net.pos >= net.closeAt); }
size_t NetworkClient::readBytes(uint8_t* buffer, size_t length) {
  if (net.onRead) net.onRead(net.pos);
  length = std::min(length, limitOf() - net.pos);
  memcpy(buffer, net.body.data() + net.pos, length);
  net.pos += length;
  net.nextReadyMs = g_now + net.msPerChunk;
  return length;
}
void WiFiClientSecure::useBuiltinCACertBundle() { net.secureCalls++; }
void WiFiClientSecure::setHandshakeTimeout(unsigned long) {}

bool HTTPClient::begin(NetworkClient& client, const String& url) {
  net.begins++;
  net.url = url.c_str();
  client_ = &client;
  return !net.beginFails;
}
void HTTPClient::setReuse(bool) {}
void HTTPClient::setConnectTimeout(int32_t) {}
void HTTPClient::setTimeout(uint16_t) {}
void HTTPClient::setUserAgent(const String&) {}
void HTTPClient::addHeader(const char* name, const String& value) {
  if (std::string(name) == "Authorization") net.authorization = value.c_str();
}
int HTTPClient::GET() {
  net.gets++;
  return net.code;
}
int HTTPClient::getSize() { return net.contentLength; }
NetworkClient* HTTPClient::getStreamPtr() { return client_; }

UpdateClass Update;
bool UpdateClass::begin(size_t size) {
  upd.begins++;
  upd.beginSize = size;
  return upd.beginOk;
}
size_t UpdateClass::write(uint8_t* data, size_t length) {
  if (upd.flash.size() + length > upd.failWriteAt) return 0;
  upd.flash.insert(upd.flash.end(), data, data + length);
  return length;
}
bool UpdateClass::end(bool) {
  upd.ends++;
  return upd.endOk;
}
void UpdateClass::abort() { upd.aborts++; }
uint8_t UpdateClass::getError() { return upd.error; }

const esp_partition_t* esp_ota_get_running_partition() { return &part.running; }
const esp_partition_t* esp_ota_get_next_update_partition(const esp_partition_t*) {
  if (part.noOther) return nullptr;
  return part.otherIsRunning ? &part.running : &part.other;
}
esp_err_t esp_ota_get_state_partition(const esp_partition_t*, esp_ota_img_states_t* state) {
  *state = part.state;
  return ESP_OK;
}
esp_err_t esp_ota_mark_app_valid_cancel_rollback() {
  part.marks++;
  return ESP_OK;
}

extern "C" bool verifyRollbackLater();

// ---- Helpers --------------------------------------------------------------------------

static std::string sha256Of(const std::vector<uint8_t>& data) {
  uint8_t digest[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256(data.data(), static_cast<CC_LONG>(data.size()), digest);
  return nova::sha256ToHex(digest);
}

static const std::string kUrl = "http://192.168.1.20:3000";

struct Case {
  std::vector<uint8_t> image;
  nova::FirmwareRequest request;
  Ota ota;
};

static void reset(Case& c, size_t bytes = 150000) {
  net = NetScript();
  upd = UpdateScript();
  part = PartitionScript();
  g_now = 1000;
  g_taskStarts = true;
  g_clockValid = true;
  c.image.resize(bytes);
  uint32_t x = 12345;
  for (uint8_t& b : c.image) {
    x = x * 1664525u + 1013904223u;
    b = static_cast<uint8_t>(x >> 24);
  }
  c.image[0] = 0xE9;  // the magic byte of an app image
  net.body = c.image;
  net.contentLength = static_cast<int>(bytes);
  c.request.version = "1.1";
  c.request.size = static_cast<int64_t>(bytes);
  c.request.sha256 = sha256Of(c.image);
}

// The task runs inside start(), so the outcome is there when it returns.
static nova::OtaError runIt(Case& c, const std::string& url = kUrl) { return c.ota.start(c.request, url, "tok"); }

// ---- Tests ----------------------------------------------------------------------------

static void test_success() {
  std::cout << "download and install\n";
  Case c;
  reset(c);
  std::vector<uint32_t> seen;
  net.onRead = [&](size_t) { seen.push_back(c.ota.status().received); };
  CHECK(runIt(c) == nova::OtaError::None);
  const OtaStatus s = c.ota.status();
  CHECK(s.state == OtaState::Done);
  CHECK(s.error == nova::OtaError::None);
  CHECK_EQ(s.received, static_cast<uint32_t>(c.image.size()));
  CHECK_EQ(s.total, static_cast<uint32_t>(c.image.size()));
  CHECK_EQ(s.percent(), 100);
  CHECK(upd.flash == c.image);
  CHECK_EQ(upd.begins, 1);
  CHECK_EQ(upd.beginSize, c.image.size());
  CHECK_EQ(upd.ends, 1);
  CHECK_EQ(upd.aborts, 0);
  CHECK_EQ(net.url, kUrl + "/api/esp32/firmware/nova.bin");
  CHECK_EQ(net.authorization, std::string("Bearer tok"));
  CHECK_EQ(net.secureCalls, 0);
  CHECK(seen.size() > 50);
  for (size_t i = 1; i < seen.size(); i++) CHECK(seen[i] >= seen[i - 1] && seen[i] <= s.total);

  // an upper case hash is fine, a slow but steady download too
  reset(c);
  for (char& ch : c.request.sha256) {
    if (ch >= 'a' && ch <= 'f') ch = static_cast<char>(ch - 'a' + 'A');
  }
  net.msPerChunk = 100;
  CHECK(runIt(c) == nova::OtaError::None);
  CHECK(c.ota.status().state == OtaState::Done);
  CHECK(upd.flash == c.image);

  // tiny pieces
  reset(c, 20000);
  net.chunk = 7;
  CHECK(runIt(c) == nova::OtaError::None);
  CHECK(c.ota.status().state == OtaState::Done);
  CHECK(upd.flash == c.image);

  // https uses the certificate bundle
  reset(c);
  CHECK(runIt(c, "https://nova.example.com") == nova::OtaError::None);
  CHECK_EQ(net.secureCalls, 1);
  CHECK_EQ(net.url, std::string("https://nova.example.com/api/esp32/firmware/nova.bin"));
  CHECK(c.ota.status().state == OtaState::Done);

  // a second update after a finished one
  CHECK(c.ota.status().state == OtaState::Done);
  c.ota.reset();
  CHECK(c.ota.status().state == OtaState::Idle);
  reset(c);
  CHECK(runIt(c) == nova::OtaError::None);
  CHECK(c.ota.status().state == OtaState::Done);
}

static void expectFailure(Case& c, nova::OtaError error, const char* text) {
  const OtaStatus s = c.ota.status();
  CHECK(s.state == OtaState::Failed);
  CHECK(s.error == error);
  CHECK_EQ(s.errorText, std::string(text));
}

static void test_hash_mismatch() {
  std::cout << "hash mismatch\n";
  Case c;
  reset(c);
  c.request.sha256[10] = c.request.sha256[10] == '0' ? '1' : '0';
  CHECK(runIt(c) == nova::OtaError::None);  // the task started; the failure comes from the download
  expectFailure(c, nova::OtaError::HashMismatch, "HASH MISMATCH");
  CHECK_EQ(upd.ends, 0);   // the image never became bootable
  CHECK_EQ(upd.aborts, 1);
  CHECK_EQ(c.ota.status().received, c.image.size());

  // one flipped byte in the body: the hash the server announced no longer fits
  reset(c);
  net.body[c.image.size() / 2] ^= 1;
  CHECK(runIt(c) == nova::OtaError::None);
  expectFailure(c, nova::OtaError::HashMismatch, "HASH MISMATCH");
  CHECK_EQ(upd.ends, 0);
  CHECK_EQ(upd.aborts, 1);
}

static void test_http_problems() {
  std::cout << "HTTP and size problems\n";
  Case c;
  for (int code : {401, 404, 500}) {
    reset(c);
    net.code = code;
    CHECK(runIt(c) == nova::OtaError::None);
    expectFailure(c, nova::OtaError::HttpStatus, ("HTTP " + std::to_string(code)).c_str());
    CHECK_EQ(upd.begins, 0);
  }
  reset(c);
  net.code = -1;  // could not connect
  runIt(c);
  expectFailure(c, nova::OtaError::Download, "DOWNLOAD FAILED");
  CHECK_EQ(upd.begins, 0);
  reset(c);
  net.beginFails = true;
  runIt(c);
  expectFailure(c, nova::OtaError::Download, "DOWNLOAD FAILED");

  // Content-Length differs from the size in the command (or there is none)
  for (int length : {-1, 0, static_cast<int>(150000 - 1), static_cast<int>(150000 + 1)}) {
    reset(c);
    net.contentLength = length;
    runIt(c);
    expectFailure(c, nova::OtaError::SizeMismatch, "SIZE MISMATCH");
    CHECK_EQ(upd.begins, 0);  // nothing was written
  }
}

static void test_update_library_problems() {
  std::cout << "Update library problems\n";
  Case c;
  const struct {
    uint8_t error;
    nova::OtaError expected;
    const char* text;
  } begins[] = {{UPDATE_ERROR_NO_PARTITION, nova::OtaError::NoSlot, "NO OTA SLOT"},
                {UPDATE_ERROR_SIZE, nova::OtaError::NoSpace, "NO SPACE"},
                {UPDATE_ERROR_SPACE, nova::OtaError::NoSpace, "NO SPACE"},
                {UPDATE_ERROR_OK, nova::OtaError::NoMemory, "NO MEMORY"},
                {UPDATE_ERROR_WRITE, nova::OtaError::Write, "WRITE FAILED"}};
  for (const auto& b : begins) {
    reset(c);
    upd.beginOk = false;
    upd.error = b.error;
    runIt(c);
    expectFailure(c, b.expected, b.text);
    CHECK_EQ(net.pos, 0u);  // not a byte was read
  }

  reset(c);
  upd.failWriteAt = 60000;
  upd.error = UPDATE_ERROR_WRITE;
  runIt(c);
  expectFailure(c, nova::OtaError::Write, "WRITE FAILED");
  CHECK_EQ(upd.aborts, 1);
  CHECK_EQ(upd.ends, 0);
  CHECK(net.pos < c.image.size());  // it stopped reading

  reset(c);
  upd.failWriteAt = 0;
  upd.error = UPDATE_ERROR_MAGIC_BYTE;
  runIt(c);
  expectFailure(c, nova::OtaError::BadImage, "BAD IMAGE");

  reset(c);
  upd.endOk = false;
  upd.error = UPDATE_ERROR_WRITE;
  runIt(c);
  expectFailure(c, nova::OtaError::Finish, "UPDATE FAILED");
  CHECK_EQ(upd.ends, 1);
  CHECK_EQ(upd.aborts, 1);

  reset(c);
  upd.endOk = false;
  upd.error = UPDATE_ERROR_MAGIC_BYTE;
  runIt(c);
  expectFailure(c, nova::OtaError::BadImage, "BAD IMAGE");
}

static void test_timeouts() {
  std::cout << "timeouts and broken connections\n";
  Case c;

  // nothing arrives any more half way through: 15 s, then it gives up
  reset(c);
  net.stallAt = 75000;
  const uint32_t start = g_now;
  runIt(c);
  expectFailure(c, nova::OtaError::Timeout, "TIMEOUT");
  CHECK(g_now - start >= nova::kOtaStallMs && g_now - start < nova::kOtaStallMs + 1000);
  CHECK_EQ(upd.aborts, 1);
  CHECK_EQ(upd.ends, 0);
  CHECK_EQ(c.ota.status().received, 75000u);

  // nothing arrives at all
  reset(c);
  net.stallAt = 0;
  runIt(c);
  expectFailure(c, nova::OtaError::Timeout, "TIMEOUT");

  // a trickle that never stalls for 15 s still ends at the total limit
  reset(c, 1000000);
  net.chunk = 100;
  net.msPerChunk = 1000;
  const uint32_t begin = g_now;
  runIt(c);
  expectFailure(c, nova::OtaError::Timeout, "TIMEOUT");
  CHECK(g_now - begin >= nova::kOtaTotalMs && g_now - begin < nova::kOtaTotalMs + 2000);
  CHECK_EQ(upd.aborts, 1);

  // the same across the millis() wrap
  reset(c);
  g_now = 4294967296ull - 5000;
  net.stallAt = 1000;
  runIt(c);
  expectFailure(c, nova::OtaError::Timeout, "TIMEOUT");

  // the connection closes early
  reset(c);
  net.closeAt = 100000;
  runIt(c);
  expectFailure(c, nova::OtaError::Download, "DOWNLOAD FAILED");
  CHECK_EQ(upd.aborts, 1);
  CHECK_EQ(upd.ends, 0);
}

static void test_cancel() {
  std::cout << "cancel\n";
  Case c;
  reset(c);
  net.onRead = [&](size_t pos) {
    if (pos >= 50000) c.ota.cancel();
  };
  runIt(c);
  expectFailure(c, nova::OtaError::Cancelled, "CANCELLED");
  CHECK_EQ(upd.aborts, 1);
  CHECK_EQ(upd.ends, 0);
  CHECK(net.pos < c.image.size());

  // a cancel that came before the next update does not carry over
  reset(c);
  c.ota.reset();
  CHECK(runIt(c) == nova::OtaError::None);
  CHECK(c.ota.status().state == OtaState::Done);
}

static void test_start_checks() {
  std::cout << "checks before the download\n";
  Case c;
  reset(c);
  CHECK(c.ota.check(c.request, kUrl, "tok") == nova::OtaError::None);
  CHECK_EQ(net.begins, 0);  // check() never touches the network

  reset(c);
  part.noOther = true;
  CHECK(runIt(c) == nova::OtaError::NoSlot);
  CHECK(c.ota.status().state == OtaState::Idle);
  CHECK_EQ(net.begins, 0);
  reset(c);
  part.otherIsRunning = true;  // only one app partition: the next one is the running one
  CHECK(c.ota.check(c.request, kUrl, "tok") == nova::OtaError::NoSlot);

  reset(c);
  part.other.size = 100000;  // the image is 150000 bytes
  CHECK(runIt(c) == nova::OtaError::NoSpace);
  CHECK_EQ(net.begins, 0);
  reset(c);
  part.other.size = 150000;  // exactly fits
  CHECK(c.ota.check(c.request, kUrl, "tok") == nova::OtaError::None);

  reset(c);
  CHECK(c.ota.check(c.request, "", "tok") == nova::OtaError::NoServer);
  CHECK(c.ota.check(c.request, kUrl, "") == nova::OtaError::NoServer);
  g_clockValid = false;
  CHECK(c.ota.check(c.request, "https://nova.example.com", "tok") == nova::OtaError::NoClock);
  CHECK(c.ota.check(c.request, kUrl, "tok") == nova::OtaError::None);  // http does not need the date
  g_clockValid = true;

  reset(c);
  g_taskStarts = false;
  CHECK(runIt(c) == nova::OtaError::NoMemory);
  CHECK(c.ota.status().state == OtaState::Idle);
}

static void test_confirm_image() {
  std::cout << "rollback confirmation\n";
  CHECK(verifyRollbackLater());  // the core must not confirm the image at start-up
  Ota ota;
  part = PartitionScript();
  part.state = ESP_OTA_IMG_PENDING_VERIFY;
  ota.confirmImage();
  CHECK_EQ(part.marks, 1);
  for (esp_ota_img_states_t state : {ESP_OTA_IMG_VALID, ESP_OTA_IMG_NEW, ESP_OTA_IMG_INVALID}) {
    part = PartitionScript();
    part.state = state;
    ota.confirmImage();
    CHECK_EQ(part.marks, 0);  // a cable-flashed or already confirmed image needs nothing
  }
}

int main() {
  test_success();
  test_hash_mismatch();
  test_http_problems();
  test_update_library_problems();
  test_timeouts();
  test_cancel();
  test_start_checks();
  test_confirm_image();
  std::cout << g_checks << " checks, " << g_failed << " failed\n";
  return g_failed == 0 ? 0 : 1;
}
