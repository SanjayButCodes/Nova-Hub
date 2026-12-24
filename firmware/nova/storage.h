// Settings that must survive a restart, kept in the ESP32's flash (NVS). Safe to use from several tasks.
#pragma once

#include <Arduino.h>
#include <Preferences.h>

#include <string>
#include <vector>

#include "nova_core.h"
#include "nova_json.h"

struct DeviceSettings {
  std::string serverUrl;                // "http://192.168.1.20:3000", no trailing slash
  std::string token;                    // device token shown in the web app
  std::vector<nova::WifiProfile> wifi;  // best first
  bool complete() const { return !wifi.empty() && !serverUrl.empty() && !token.empty(); }
};

class Storage {
 public:
  static constexpr size_t kMaxWifiProfiles = 8;

  void begin();

  DeviceSettings loadSettings();
  // An empty argument leaves that stored value as it is. The address is cleaned with nova::normalizeServerUrl.
  void saveServer(const std::string& serverUrl, const std::string& token);
  void saveWifi(const std::vector<nova::WifiProfile>& profiles);
  // Puts the profile first. A profile with the same SSID is replaced. The list is cut to kMaxWifiProfiles.
  void rememberWifi(const nova::WifiProfile& profile);

  std::vector<nova::AlarmItem> loadAlarms();
  void saveAlarms(const std::vector<nova::AlarmItem>& alarms);
  nova::HardwareConfig loadConfig();
  void saveConfig(const nova::HardwareConfig& config);
  std::string loadFiredAlarms();
  void saveFiredAlarms(const std::string& text);
  void loadPomodoro(int& focusMinutes, int& breakMinutes);
  void savePomodoro(int focusMinutes, int breakMinutes);
  int loadUtcOffsetMinutes();
  void saveUtcOffsetMinutes(int minutes);
  // Forgets everything, including Wi-Fi and the token.
  void eraseAll();

 private:
  // These helpers do not lock: the public methods hold mutex_ while they run.
  std::string readText(const char* key);  // empty when the key is missing
  void writeText(const char* key, const std::string& value);
  int readInt(const char* key, int fallback, int low, int high);
  void writeInt(const char* key, int value, int fallback, int low, int high);
  std::vector<nova::WifiProfile> readWifi();
  void writeWifi(std::vector<nova::WifiProfile> profiles);

  Preferences prefs_;
  SemaphoreHandle_t mutex_ = nullptr;
  bool started_ = false;
};
