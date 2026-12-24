#include "nova_ota.h"

namespace nova {
namespace {

int hexValue(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

bool printableAscii(const std::string& text) {
  for (char c : text) {
    if (c < 0x20 || c > 0x7E) return false;
  }
  return true;
}

}  // namespace

std::string otaErrorText(OtaError error, int httpCode) {
  switch (error) {
    case OtaError::None: return "";
    case OtaError::BadCommand: return "BAD COMMAND";
    case OtaError::BadSize: return "BAD SIZE";
    case OtaError::BadHash: return "BAD HASH";
    case OtaError::AlarmRinging: return "ALARM RINGING";
    case OtaError::AlarmSoon: return "ALARM SOON";
    case OtaError::Busy: return "BUSY";
    case OtaError::NoServer: return "NO SERVER";
    case OtaError::NoClock: return "NO CLOCK";
    case OtaError::NoSlot: return "NO OTA SLOT";
    case OtaError::NoSpace: return "NO SPACE";
    case OtaError::Download: return "DOWNLOAD FAILED";
    case OtaError::HttpStatus: return httpCode > 0 && httpCode < 1000 ? "HTTP " + std::to_string(httpCode) : "HTTP ERROR";
    case OtaError::SizeMismatch: return "SIZE MISMATCH";
    case OtaError::Timeout: return "TIMEOUT";
    case OtaError::Write: return "WRITE FAILED";
    case OtaError::HashMismatch: return "HASH MISMATCH";
    case OtaError::BadImage: return "BAD IMAGE";
    case OtaError::Finish: return "UPDATE FAILED";
    case OtaError::NoMemory: return "NO MEMORY";
    case OtaError::Cancelled: return "CANCELLED";
  }
  return "UPDATE FAILED";
}

bool isSha256Hex(const std::string& text) {
  if (text.size() != 64) return false;
  for (char c : text) {
    if (hexValue(c) < 0) return false;
  }
  return true;
}

OtaError validateRequest(const FirmwareRequest& request) {
  if (request.version.empty() || request.version.size() > kMaxFirmwareVersionChars || !printableAscii(request.version)) {
    return OtaError::BadCommand;
  }
  if (request.size < 0 || request.sha256.empty()) return OtaError::BadCommand;
  if (request.size < kMinFirmwareBytes || request.size > kMaxFirmwareBytes) return OtaError::BadSize;
  if (!isSha256Hex(request.sha256)) return OtaError::BadHash;
  return OtaError::None;
}

OtaError otaAlarmGuard(bool ringing, bool snoozing, const std::vector<AlarmItem>& alarms, bool clockValid,
                       const ClockTime& now) {
  if (ringing) return OtaError::AlarmRinging;
  if (snoozing) return OtaError::AlarmSoon;  // it rings again within 5 minutes
  if (!clockValid) return OtaError::None;

  constexpr int kDay = 24 * 3600;
  const int nowSeconds = now.hour * 3600 + now.minute * 60 + now.second;
  for (const AlarmItem& alarm : alarms) {
    if (!alarm.enabled) continue;
    const int at = (alarm.hour * 60 + alarm.minute) * 60;
    const int until = ((at - nowSeconds) % kDay + kDay) % kDay;  // seconds until its minute begins
    // An alarm is due from the first second of its minute, which lasts 60 seconds.
    if (until <= kOtaAlarmGuardSeconds || until > kDay - 60) return OtaError::AlarmSoon;
  }
  return OtaError::None;
}

std::string sha256ToHex(const uint8_t digest[32]) {
  static const char kHex[] = "0123456789abcdef";
  std::string text;
  for (int i = 0; i < 32; i++) {
    text.push_back(kHex[digest[i] >> 4]);
    text.push_back(kHex[digest[i] & 15]);
  }
  return text;
}

bool sha256Matches(const std::string& expectedHex, const uint8_t digest[32]) {
  if (!isSha256Hex(expectedHex)) return false;
  for (int i = 0; i < 32; i++) {
    const int value = hexValue(expectedHex[2 * i]) * 16 + hexValue(expectedHex[2 * i + 1]);
    if (value != digest[i]) return false;
  }
  return true;
}

int otaPercent(uint64_t received, uint64_t total) {
  if (total == 0) return 0;
  if (received >= total) return 100;
  return static_cast<int>(received * 100 / total);
}

std::string otaProgressBar(int percent) {
  percent = percent < 0 ? 0 : (percent > 100 ? 100 : percent);
  const int filled = percent / 10;
  std::string bar = "[" + std::string(static_cast<size_t>(filled), '#') + std::string(static_cast<size_t>(10 - filled), '.') + "]";
  const std::string number = std::to_string(percent) + "%";
  return bar + std::string(4 - number.size(), ' ') + number;  // always 16 characters
}

Lines otaProgressLines(int percent) { return {"UPDATING NOVA", otaProgressBar(percent)}; }

Lines otaDoneLines() { return {"UPDATE OK", "RESTARTING..."}; }

Lines otaFailedLines(const std::string& errorText) { return {"UPDATE FAILED", errorText}; }

OtaError OtaWatch::check(uint32_t nowMs) const {
  if (nowMs - start_ >= kOtaTotalMs) return OtaError::Timeout;
  if (nowMs - lastData_ >= kOtaStallMs) return OtaError::Timeout;
  return OtaError::None;
}

}  // namespace nova
