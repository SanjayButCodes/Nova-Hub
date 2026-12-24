// Reads what the Nova Hub server sends and builds what the Nova sends back.
// Also converts alarms and settings to and from the small JSON copies kept in flash.
#pragma once

#include <string>
#include <vector>

#include "nova_core.h"

namespace nova {

enum class CommandType : uint8_t {
  Unknown,
  WifiConnect,
  WifiProfilesSync,
  BluetoothMode,
  HotspotMode,
  PomodoroConfig,
  PomodoroStart,
  PomodoroPause,
  PomodoroReset,
  PomodoroSwitchPhase,
  AlarmTrigger,
  AlarmDismiss,
  LcdMessage,
  FirmwareUpdate,
};

struct WifiProfile {
  std::string ssid, password;
};

// One command from the server. Only the fields that belong to its type are filled in.
struct Command {
  std::string id;
  CommandType type = CommandType::Unknown;

  std::string ssid, password;          // WifiConnect, and the hotspot name and password
  std::vector<WifiProfile> networks;   // WifiProfilesSync, best first
  bool enabled = false;                // BluetoothMode, HotspotMode
  std::string redirectUrl;             // HotspotMode
  std::string redirectMode;            // HotspotMode: "default", "custom" or "none", empty from an older server

  bool hasPhase = false;               // Pomodoro commands
  Pomodoro::Phase phase = Pomodoro::Phase::Focus;
  int secondsRemaining = -1, durationSeconds = -1, focusMinutes = -1, breakMinutes = -1;

  std::string alarmId, label, display;  // AlarmTrigger
  Tone tone = Tone::Chime;
  int rampSeconds = 0, maxVolumePct = 85;
  bool test = false;

  bool speakMorningBrief = false;  // AlarmDismiss
  std::string voiceScript;

  std::string lcdTop, lcdBottom;  // LcdMessage: printable ASCII, at most 16 characters each
  int lcdSeconds = 8;             // 2 to 3600

  std::string fwVersion, fwSha256;  // FirmwareUpdate: as sent (the version is cut to 16 characters); nova_ota.h checks them
  int fwSize = -1;                  // -1 when missing
};

struct SyncResponse {
  bool ok = false;
  int64_t serverTimeMs = 0;
  int pollSeconds = 5;
  int64_t snapshotRev = 0;
  std::vector<Command> commands;
  bool hasSnapshot = false;
  Snapshot snapshot;
};

struct DeviceReport {
  std::string connectedWifi;
  bool wifiConnected = false, bluetoothMode = false, hotspotMode = false;
  std::string hotspotSsid;
  bool clockSynced = false;
  int storedAlarmCount = 0;
  std::string event;
  std::string eventDetail;  // sent as status.firmwareError; only for FIRMWARE_UPDATE_FAILED
  std::string firmwareVersion;
  std::vector<std::string> ack;
  int64_t snapshotRev = -1;
};

bool parseSyncResponse(const std::string& json, SyncResponse& out);
std::string buildSyncRequest(const DeviceReport& report);

std::string alarmsToJson(const std::vector<AlarmItem>& alarms);
bool alarmsFromJson(const std::string& json, std::vector<AlarmItem>& out);
std::string configToJson(const HardwareConfig& config);
bool configFromJson(const std::string& json, HardwareConfig& out);

}  // namespace nova
