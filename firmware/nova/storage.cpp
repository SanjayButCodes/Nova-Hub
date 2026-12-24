#include "storage.h"

#include <ArduinoJson.h>

#include <cstring>

#include "nova_inbox.h"

namespace {

const char* const kNamespace = "nova";
const char* const kServerKey = "srv";
const char* const kTokenKey = "tok";
const char* const kWifiKey = "wifi";
const char* const kAlarmsKey = "alarms";
const char* const kConfigKey = "cfg";
const char* const kFiredKey = "fired";
const char* const kFocusKey = "focus";
const char* const kBreakKey = "break";
const char* const kOffsetKey = "tzoff";

const size_t kMaxStoredBytes = 3900;  // one flash string holds at most 4000 bytes
const size_t kMaxAlarms = 20;

const int kFocusDefault = 25, kFocusMin = 1, kFocusMax = 90;
const int kBreakDefault = 5, kBreakMin = 1, kBreakMax = 30;
const int kOffsetMin = -720, kOffsetMax = 840;  // UTC-12:00 to UTC+14:00

// Does nothing before begin(), when there is no mutex yet.
class Guard {
 public:
  explicit Guard(SemaphoreHandle_t mutex) : mutex_(mutex) {
    if (mutex_) xSemaphoreTake(mutex_, portMAX_DELAY);
  }
  ~Guard() {
    if (mutex_) xSemaphoreGive(mutex_);
  }
  Guard(const Guard&) = delete;
  Guard& operator=(const Guard&) = delete;

 private:
  SemaphoreHandle_t mutex_;
};

int clampInt(int value, int low, int high) { return value < low ? low : (value > high ? high : value); }

std::string trimmed(const std::string& text) {
  const size_t first = text.find_first_not_of(" \t\r\n");
  if (first == std::string::npos) return "";
  const size_t last = text.find_last_not_of(" \t\r\n");
  return text.substr(first, last - first + 1);
}

void logSaveFailed(const char* key) { Serial.printf("[storage] could not save '%s'\n", key); }

// ---- Wi-Fi list: no hardware in this part ------------------------------------------

std::string wifiToJson(const std::vector<nova::WifiProfile>& profiles) {
  JsonDocument doc;
  JsonArray list = doc.to<JsonArray>();
  for (const nova::WifiProfile& profile : profiles) {
    JsonObject item = list.add<JsonObject>();
    item["s"] = profile.ssid;
    item["p"] = profile.password;
  }
  std::string out;
  serializeJson(doc, out);
  return out;
}

std::vector<nova::WifiProfile> wifiFromJson(const std::string& json) {
  std::vector<nova::WifiProfile> profiles;
  JsonDocument doc;
  if (deserializeJson(doc, json) || !doc.is<JsonArray>()) return profiles;
  for (JsonObjectConst item : doc.as<JsonArrayConst>()) {
    nova::WifiProfile profile;
    profile.ssid = item["s"] | "";
    profile.password = item["p"] | "";
    profiles.push_back(profile);
  }
  return profiles;
}

// Profiles that WiFi.begin() would turn down are dropped here, so they cannot cost the Nova a 12 second wait each.
std::vector<nova::WifiProfile> cleanWifi(const std::vector<nova::WifiProfile>& profiles) {
  static bool logged = false;  // callers hold the storage mutex
  std::vector<nova::WifiProfile> list;
  for (const nova::WifiProfile& profile : profiles) {
    if (profile.ssid.empty()) continue;
    if (!nova::wifiProfileUsable(profile)) {
      if (!logged) Serial.printf("[storage] Wi-Fi \"%s\" skipped: name over 32 or password over 64 bytes\n", profile.ssid.c_str());
      logged = true;
      continue;
    }
    list.push_back(profile);
    if (list.size() >= Storage::kMaxWifiProfiles) break;
  }
  return list;
}

std::vector<nova::WifiProfile> withProfileFirst(const std::vector<nova::WifiProfile>& list,
                                                const nova::WifiProfile& profile) {
  std::vector<nova::WifiProfile> result;
  result.push_back(profile);
  for (const nova::WifiProfile& other : list) {
    if (other.ssid != profile.ssid) result.push_back(other);
  }
  return result;
}

}  // namespace

// ---- Flash access (callers hold the mutex) --------------------------------------------

std::string Storage::readText(const char* key) {
  if (!started_ || !prefs_.isKey(key)) return "";  // isKey first: a missing key would log an error
  const size_t size = prefs_.getStringLength(key);  // counts the closing zero
  if (size == 0) return "";
  std::string text(size, '\0');
  if (prefs_.getString(key, &text[0], size) == 0) return "";
  text.resize(std::strlen(text.c_str()));
  return text;
}

void Storage::writeText(const char* key, const std::string& value) {
  if (!started_) return;
  if (value.size() >= kMaxStoredBytes) {
    logSaveFailed(key);
    return;
  }
  if (readText(key) == value) return;  // same as before: spare the flash
  if (value.empty()) {
    // An empty text is kept as "no key", which reads back as empty too.
    if (!prefs_.remove(key)) logSaveFailed(key);
  } else if (prefs_.putString(key, value.c_str()) == 0) {
    logSaveFailed(key);
  }
}

int Storage::readInt(const char* key, int fallback, int low, int high) {
  if (!started_) return fallback;
  return clampInt(prefs_.getInt(key, fallback), low, high);
}

void Storage::writeInt(const char* key, int value, int fallback, int low, int high) {
  const int wanted = clampInt(value, low, high);
  if (!started_ || wanted == readInt(key, fallback, low, high)) return;
  if (prefs_.putInt(key, wanted) == 0) logSaveFailed(key);
}

std::vector<nova::WifiProfile> Storage::readWifi() { return cleanWifi(wifiFromJson(readText(kWifiKey))); }

void Storage::writeWifi(std::vector<nova::WifiProfile> profiles) {
  profiles = cleanWifi(profiles);
  std::string json = wifiToJson(profiles);
  while (json.size() >= kMaxStoredBytes && !profiles.empty()) {
    profiles.pop_back();
    json = wifiToJson(profiles);
  }
  writeText(kWifiKey, json);
}

// ---- Public methods ---------------------------------------------------------------------

void Storage::begin() {
  if (started_) return;
  if (!mutex_) mutex_ = xSemaphoreCreateMutex();
  started_ = prefs_.begin(kNamespace, false);
  if (!started_) Serial.println("[storage] flash settings are not available, using defaults");
}

DeviceSettings Storage::loadSettings() {
  Guard guard(mutex_);
  DeviceSettings settings;
  settings.serverUrl = nova::normalizeServerUrl(readText(kServerKey));
  settings.token = trimmed(readText(kTokenKey));
  settings.wifi = readWifi();
  return settings;
}

void Storage::saveServer(const std::string& serverUrl, const std::string& token) {
  Guard guard(mutex_);
  const std::string url = nova::normalizeServerUrl(serverUrl);
  if (!url.empty()) writeText(kServerKey, url);
  const std::string cleanToken = trimmed(token);
  if (!cleanToken.empty()) writeText(kTokenKey, cleanToken);
}

void Storage::saveWifi(const std::vector<nova::WifiProfile>& profiles) {
  Guard guard(mutex_);
  writeWifi(profiles);
}

void Storage::rememberWifi(const nova::WifiProfile& profile) {
  Guard guard(mutex_);
  if (profile.ssid.empty()) return;
  writeWifi(withProfileFirst(readWifi(), profile));
}

std::vector<nova::AlarmItem> Storage::loadAlarms() {
  Guard guard(mutex_);
  std::vector<nova::AlarmItem> alarms;
  if (!nova::alarmsFromJson(readText(kAlarmsKey), alarms)) alarms.clear();
  return alarms;
}

void Storage::saveAlarms(const std::vector<nova::AlarmItem>& alarms) {
  Guard guard(mutex_);
  std::vector<nova::AlarmItem> list = alarms;
  if (list.size() > kMaxAlarms) list.resize(kMaxAlarms);
  std::string json = nova::alarmsToJson(list);
  while (json.size() >= kMaxStoredBytes && !list.empty()) {
    list.pop_back();
    json = nova::alarmsToJson(list);
  }
  writeText(kAlarmsKey, json);
}

nova::HardwareConfig Storage::loadConfig() {
  Guard guard(mutex_);
  nova::HardwareConfig config;
  if (!nova::configFromJson(readText(kConfigKey), config)) config = nova::HardwareConfig();
  return config;
}

void Storage::saveConfig(const nova::HardwareConfig& config) {
  Guard guard(mutex_);
  writeText(kConfigKey, nova::configToJson(config));
}

std::string Storage::loadFiredAlarms() {
  Guard guard(mutex_);
  return readText(kFiredKey);
}

void Storage::saveFiredAlarms(const std::string& text) {
  Guard guard(mutex_);
  writeText(kFiredKey, text);
}

void Storage::loadPomodoro(int& focusMinutes, int& breakMinutes) {
  Guard guard(mutex_);
  focusMinutes = readInt(kFocusKey, kFocusDefault, kFocusMin, kFocusMax);
  breakMinutes = readInt(kBreakKey, kBreakDefault, kBreakMin, kBreakMax);
}

void Storage::savePomodoro(int focusMinutes, int breakMinutes) {
  Guard guard(mutex_);
  writeInt(kFocusKey, focusMinutes, kFocusDefault, kFocusMin, kFocusMax);
  writeInt(kBreakKey, breakMinutes, kBreakDefault, kBreakMin, kBreakMax);
}

int Storage::loadUtcOffsetMinutes() {
  Guard guard(mutex_);
  return readInt(kOffsetKey, 0, kOffsetMin, kOffsetMax);
}

void Storage::saveUtcOffsetMinutes(int minutes) {
  Guard guard(mutex_);
  writeInt(kOffsetKey, minutes, 0, kOffsetMin, kOffsetMax);
}

void Storage::eraseAll() {
  Guard guard(mutex_);
  if (started_ && !prefs_.clear()) Serial.println("[storage] could not erase the settings");
}
