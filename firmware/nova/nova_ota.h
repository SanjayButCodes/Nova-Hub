// Firmware update (OTA) decisions that do not touch hardware: is the command usable, may the Nova update right now,
// progress maths and display text, the SHA-256 compare. Pure C++, so test/test_ota.cpp checks it on a computer.
// The download itself is in ota.cpp.
#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include "nova_core.h"

namespace nova {

constexpr size_t kMaxFirmwareVersionChars = 16;
constexpr size_t kMaxFirmwareErrorChars = 32;      // what the status field `firmwareError` may hold
constexpr int64_t kMinFirmwareBytes = 64 * 1024;   // smaller cannot be a Nova image
constexpr int64_t kMaxFirmwareBytes = 4 * 1024 * 1024;  // the biggest app partition an ESP32 flash can have

// No update starts when an alarm is ringing, snoozing or due this soon, and a download never lasts longer than
// kOtaTotalMs, so an alarm that was not due at the start cannot become due before the Nova is back.
constexpr int kOtaAlarmGuardSeconds = 3 * 60;
constexpr uint32_t kOtaStallMs = 15000;     // no data for this long: give up
constexpr uint32_t kOtaTotalMs = 170000;    // the whole download
constexpr uint32_t kOtaFailedNoticeMs = 4000;
constexpr uint32_t kOtaRestartMs = 1500;

struct FirmwareRequest {
  std::string version;
  int64_t size = -1;
  std::string sha256;  // 64 hex characters
};

enum class OtaError : uint8_t {
  None,
  BadCommand,    // a field is missing
  BadSize,
  BadHash,
  AlarmRinging,
  AlarmSoon,
  Busy,          // already updating, or in hotspot / Bluetooth mode
  NoServer,      // no server address or token saved
  NoClock,       // https needs the date to check the certificate
  NoSlot,        // the partition scheme has no second app partition
  NoSpace,       // the image does not fit the partition
  Download,      // could not connect, or the connection broke
  HttpStatus,    // the server did not answer 200
  SizeMismatch,  // Content-Length differs from the size in the command
  Timeout,
  Write,         // flash write failed
  HashMismatch,
  BadImage,      // not an ESP32 app image
  Finish,        // Update.end() refused the image
  NoMemory,
  Cancelled,
};

// At most kMaxFirmwareErrorChars printable ASCII characters. HttpStatus gives "HTTP <code>".
std::string otaErrorText(OtaError error, int httpCode = 0);

// Is this a command we can act on? Returns None or BadCommand / BadSize / BadHash. The checks are on the
// text, not on the network or the clock.
OtaError validateRequest(const FirmwareRequest& request);

// An alarm that rings now, is snoozing, or is due within kOtaAlarmGuardSeconds (also during its own minute)
// stops the update. Alarms that are switched off do not count. Without a valid clock no alarm can ring.
OtaError otaAlarmGuard(bool ringing, bool snoozing, const std::vector<AlarmItem>& alarms, bool clockValid,
                       const ClockTime& now);

bool isSha256Hex(const std::string& text);                 // exactly 64 hex digits, either case
std::string sha256ToHex(const uint8_t digest[32]);         // lower case
bool sha256Matches(const std::string& expectedHex, const uint8_t digest[32]);

int otaPercent(uint64_t received, uint64_t total);         // 0-100, rounded down, 100 only when complete

// Display text. The bar is 10 characters wide: "[#####.....] 42%".
std::string otaProgressBar(int percent);
Lines otaProgressLines(int percent);
Lines otaDoneLines();
Lines otaFailedLines(const std::string& errorText);

// Stops a download that gets no data (kOtaStallMs) or takes too long (kOtaTotalMs). Correct across the millis() wrap.
class OtaWatch {
 public:
  explicit OtaWatch(uint32_t startMs) : start_(startMs), lastData_(startMs) {}
  void gotData(uint32_t nowMs) { lastData_ = nowMs; }
  OtaError check(uint32_t nowMs) const;

 private:
  uint32_t start_;
  uint32_t lastData_;
};

}  // namespace nova
