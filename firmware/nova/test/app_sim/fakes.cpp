// Fake hardware and fake modules for the host test of App (see run.sh).
#include <cstdarg>
#include <ctime>

#include "bt_speaker.h"
#include "fakes.h"
#include "hw_audio.h"
#include "hw_clock.h"
#include "hw_lcd.h"
#include "net.h"
#include "ota.h"
#include "storage.h"

World w;

// ---- Arduino ---------------------------------------------------------------------

uint32_t millis() { return w.nowMs; }
int64_t esp_timer_get_time() { return w.uptimeUs; }
void delay(uint32_t ms) {
  w.nowMs += ms;
  w.uptimeUs += static_cast<int64_t>(ms) * 1000;
  if (w.onDelay) w.onDelay(w.nowMs);
}
void delayMicroseconds(uint32_t) {}
void pinMode(uint8_t, uint8_t) {}
int digitalRead(uint8_t pin) { return w.pressed[pin] ? LOW : HIGH; }

FakeSerial Serial;
FakeEsp ESP;
void FakeEsp::restart() {
  if (w.restarts == 0) w.firstRestartMs = w.nowMs;
  w.restarts++;
}
void FakeSerial::printf(const char* format, ...) {
  if (!w.verbose) return;
  va_list args;
  va_start(args, format);
  vprintf(format, args);
  va_end(args);
}
void FakeSerial::println(const char* text) {
  if (w.verbose) puts(text);
}

uint32_t esp_random() {
  static uint32_t state = 12345;
  state = state * 1664525u + 1013904223u;
  return state >> 8;
}

// ---- LCD, audio, Bluetooth -------------------------------------------------------

bool Lcd::begin(uint8_t) {
  present_ = w.lcdPresent;
  return present_;
}
void Lcd::setBrightness(int percent) {
  w.brightness = percent;
  w.brightnessLog.push_back(percent);
}
// The simulated rows keep the codes 1-7 as they are: they stand for custom characters.
void Lcd::print(uint8_t row, const char* text) {
  present_ = w.lcdPresent;  // a display that answers again is simply there again
  if (row > 1 || !present_) return;
  const std::string line = text == nullptr ? std::string() : std::string(text);
  if (line.size() > 16) w.lcdBad++;
  for (char c : line) {
    const bool custom = c >= 1 && c <= 7;
    const bool plain = c >= 0x20 && c <= 0x7E;
    if (!custom && !plain) w.lcdBad++;
    if (custom && !w.glyphDefined[static_cast<int>(c)]) w.lcdBad++;  // a character whose picture was never set
  }
  w.row[row] = line;
  w.lcdLog.push_back(std::to_string(row) + ":" + line);
  w.lcdOps.push_back("p" + std::to_string(row));
  w.printTimes.push_back(w.nowMs);
}
void Lcd::setGlyph(uint8_t slot, const uint8_t rows[8]) {
  present_ = w.lcdPresent;
  if (!present_) return;
  if (slot < 1 || slot > 7) {
    w.lcdBad++;
    return;
  }
  memcpy(w.glyphRows[slot], rows, 8);
  w.glyphDefined[slot] = true;
  static const char kHex[] = "0123456789abcdef";
  std::string text = std::to_string(slot) + ":";
  for (int i = 0; i < 8; i++) {
    if (rows[i] > 0x1F) w.lcdBad++;
    text += kHex[(rows[i] >> 4) & 15];
    text += kHex[rows[i] & 15];
  }
  w.glyphLog.push_back(text);
  w.lcdOps.push_back("g" + std::to_string(slot));
}
void Lcd::clear() {}

void Audio::begin() { w.audio.push_back("begin"); }
void Audio::playAlarm(nova::Tone tone, int rampSeconds, int volumePct) {
  w.audio.push_back(std::string("alarm ") + nova::toneName(tone) + " ramp=" + std::to_string(rampSeconds) +
                    " vol=" + std::to_string(volumePct));
}
void Audio::playOnce(nova::Tone tone, int volumePct) {
  w.audio.push_back(std::string("once ") + nova::toneName(tone) + " vol=" + std::to_string(volumePct));
}
void Audio::stop() { w.audio.push_back("stop"); }
bool Audio::playing() const { return false; }
void Audio::setBackgroundNoise(int volumePct) { w.audio.push_back("noise " + std::to_string(volumePct)); }
void Audio::release(bool released) { w.audio.push_back(released ? "release" : "reclaim"); }

bool BtSpeaker::begin(const char* deviceName) {
  w.bt.push_back(std::string("begin ") + deviceName);
  active_ = w.btBeginResult;
  return active_;
}
void BtSpeaker::end() {
  w.bt.push_back("end");
  active_ = false;
}
bool BtSpeaker::connected() const { return w.btConnected; }

// ---- Storage ---------------------------------------------------------------------

void Storage::begin() {}
DeviceSettings Storage::loadSettings() { return w.settings; }
void Storage::saveServer(const std::string&, const std::string&) {}
void Storage::saveWifi(const std::vector<nova::WifiProfile>& profiles) {
  w.settings.wifi = profiles;
  w.wifiSaves++;
}
void Storage::rememberWifi(const nova::WifiProfile&) {}
std::vector<nova::AlarmItem> Storage::loadAlarms() { return w.storedAlarms; }
void Storage::saveAlarms(const std::vector<nova::AlarmItem>& alarms) {
  w.storedAlarms = alarms;
  w.alarmSaves++;
}
nova::HardwareConfig Storage::loadConfig() { return w.storedConfig; }
void Storage::saveConfig(const nova::HardwareConfig& config) {
  w.storedConfig = config;
  w.configSaves++;
}
std::string Storage::loadFiredAlarms() { return w.storedFired; }
void Storage::saveFiredAlarms(const std::string& text) {
  w.storedFired = text;
  w.firedSaves++;
}
void Storage::loadPomodoro(int& focusMinutes, int& breakMinutes) {
  focusMinutes = w.focus;
  breakMinutes = w.brk;
}
void Storage::savePomodoro(int focusMinutes, int breakMinutes) {
  w.focus = focusMinutes;
  w.brk = breakMinutes;
  w.pomodoroSaves++;
}
int Storage::loadUtcOffsetMinutes() { return w.storedOffset; }
void Storage::saveUtcOffsetMinutes(int minutes) {
  w.storedOffset = minutes;
  w.offsetSaves++;
}
void Storage::eraseAll() {}

// ---- Net -------------------------------------------------------------------------

void Net::begin(Storage*) {}
NetStatus Net::status() { return w.status; }
bool Net::takeSnapshot(nova::Snapshot& out, uint32_t& version) {
  if (!w.haveSnapshot || w.snapshotVersion == version) return false;
  out = w.snapshot;
  version = w.snapshotVersion;
  return true;
}
bool Net::takeCommand(nova::Command& out) {
  if (w.commands.empty()) return false;
  out = w.commands.front();
  w.commands.pop_front();
  return true;
}
void Net::ack(const std::string& id) {
  w.acks.push_back(id);
  w.order.push_back("ack " + id);
}
void Net::reportEvent(const std::string& event, const std::string& detail) {
  w.events.push_back(event);
  w.eventDetails.push_back(detail);
}
void Net::pauseSync(bool on) {
  if (w.syncPaused == on) return;  // like the real one
  w.syncPaused = on;
  w.order.push_back(on ? "pause" : "resume");
  w.status.syncQuiet = on && w.autoQuiet;
}
void Net::setBluetoothMode(bool on) { w.btReported = on; }
void Net::setStoredAlarmCount(int count) { w.storedCount = count; }
void Net::setMode(NetMode mode, const HotspotSettings& hotspot) {
  w.modeCalls.push_back(mode);
  w.order.push_back("mode " + std::to_string(static_cast<int>(mode)));
  w.lastHotspot = hotspot;
  if (mode == NetMode::Hotspot) w.hotspotCalls.push_back(hotspot);
  w.status.mode = mode;
  w.status.hotspotRunning = mode == NetMode::Hotspot;
  w.status.hotspotSsid = w.status.hotspotRunning ? hotspot.ssid : std::string();
  w.status.hotspotPassword = w.status.hotspotRunning ? hotspot.password : std::string();
}
void Net::setSharedHotspot(bool on, const HotspotSettings& hotspot) {
  w.order.push_back(on ? "shared on" : "shared off");
  w.sharedOn = on;
  if (on) {
    w.lastShared = hotspot;
    w.sharedCalls.push_back(hotspot);
  }
}
void Net::connectTo(const std::string& ssid, const std::string&) {
  w.joins.push_back(ssid);
  w.order.push_back("join");
}
void Net::reloadSettings() { w.reloads++; }
void Net::syncNow() { w.syncNows++; }
void Net::clearPortalSaved() {
  w.status.portalSaved = false;
  w.clears++;
}

// ---- Ota -------------------------------------------------------------------------

nova::OtaError Ota::check(const nova::FirmwareRequest&, const std::string&, const std::string&) {
  w.otaCalls.push_back("check");
  return w.otaCheckResult;
}
nova::OtaError Ota::start(const nova::FirmwareRequest& request, const std::string& url, const std::string& token) {
  w.otaCalls.push_back("start " + request.version + " " + std::to_string(request.size) + " " + url + " " + token);
  if (w.otaStartResult != nova::OtaError::None) return w.otaStartResult;
  w.otaStatus = OtaStatus();
  w.otaStatus.state = OtaState::Running;
  w.otaStatus.total = static_cast<uint32_t>(request.size);
  return nova::OtaError::None;
}
OtaStatus Ota::status() { return w.otaStatus; }
void Ota::cancel() {
  w.otaCalls.push_back("cancel");
  if (w.otaStatus.state != OtaState::Running) return;
  w.otaStatus.state = OtaState::Failed;  // the real task ends within a few milliseconds
  w.otaStatus.error = nova::OtaError::Cancelled;
  w.otaStatus.errorText = nova::otaErrorText(nova::OtaError::Cancelled);
}
void Ota::reset() {
  w.otaCalls.push_back("reset");
  if (w.otaStatus.state != OtaState::Running) w.otaStatus = OtaStatus();
}
void Ota::confirmImage() {
  w.otaCalls.push_back("confirm");
  w.confirms++;
}

// ---- Clock -----------------------------------------------------------------------

namespace nclock {

void setUtcOffsetMinutes(int minutes) { w.clockOffset = minutes; }
int utcOffsetMinutes() { return w.clockOffset; }
void startNtp(const char*) {}
bool valid() { return w.clockValid; }

int64_t epochSeconds() { return w.clockValid ? w.epochBase + (w.nowMs - w.msBase) / 1000 : 0; }

bool now(nova::ClockTime& out) {
  if (!w.clockValid) return false;
  const time_t local = static_cast<time_t>(epochSeconds() + w.clockOffset * 60);
  tm parts;
  gmtime_r(&local, &parts);
  out.year = parts.tm_year + 1900;
  out.month = parts.tm_mon + 1;
  out.day = parts.tm_mday;
  out.hour = parts.tm_hour;
  out.minute = parts.tm_min;
  out.second = parts.tm_sec;
  return true;
}

void setFromServerMs(int64_t) {}

}  // namespace nclock
