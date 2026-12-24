// Shared state of the fake hardware and fake modules used by the host test of App.
#pragma once

#include <cstdint>
#include <deque>
#include <functional>
#include <string>
#include <vector>

#include "nova_core.h"
#include "nova_json.h"
#include "net.h"
#include "ota.h"
#include "storage.h"

struct World {
  bool verbose = false;

  // time and pins
  uint32_t nowMs = 5000;
  int64_t uptimeUs = 0;  // never wraps, like esp_timer_get_time()
  bool pressed[40] = {};
  std::function<void(uint32_t)> onDelay;

  // LCD
  bool lcdPresent = true;
  std::string row[2];
  std::vector<std::string> lcdLog;
  std::vector<std::string> lcdOps;      // "g<slot>" for setGlyph, "p<row>" for print, in call order
  std::vector<uint32_t> printTimes;     // millis() of every print
  std::vector<std::string> glyphLog;    // "<slot>:<8 rows as hex>" for every setGlyph
  uint8_t glyphRows[8][8] = {};
  bool glyphDefined[8] = {};
  int lcdBad = 0;                       // prints or glyphs that break the rules of the real display
  int brightness = -1;
  std::vector<int> brightnessLog;

  // audio and bluetooth
  std::vector<std::string> audio;
  bool btBeginResult = false;
  bool btConnected = false;
  std::vector<std::string> bt;

  // storage
  DeviceSettings settings;
  std::vector<nova::AlarmItem> storedAlarms;
  nova::HardwareConfig storedConfig;
  std::string storedFired;
  int focus = 25, brk = 5;
  int storedOffset = 0;
  int alarmSaves = 0, configSaves = 0, firedSaves = 0, pomodoroSaves = 0, offsetSaves = 0, wifiSaves = 0;

  // net
  NetStatus status;
  bool haveSnapshot = false;
  nova::Snapshot snapshot;
  uint32_t snapshotVersion = 0;
  std::deque<nova::Command> commands;
  std::vector<std::string> acks, events, joins;
  std::vector<std::string> order;  // "ack <id>", "mode <n>", "join" in the order they happened
  std::vector<NetMode> modeCalls;
  HotspotSettings lastHotspot;
  std::vector<HotspotSettings> hotspotCalls;
  bool sharedOn = false;  // the hotspot next to the Wi-Fi
  HotspotSettings lastShared;
  std::vector<HotspotSettings> sharedCalls;
  bool btReported = false;
  int storedCount = -1;
  int reloads = 0, clears = 0, syncNows = 0;
  std::vector<std::string> eventDetails;  // parallel to `events`
  bool syncPaused = false;
  bool autoQuiet = true;  // pauseSync(true) makes status.syncQuiet true at once, like an idle network task

  // firmware update (the fake Ota)
  std::vector<std::string> otaCalls;  // "check", "start <version> <size> <url> <token>", "cancel", "reset", "confirm"
  nova::OtaError otaCheckResult = nova::OtaError::None;
  nova::OtaError otaStartResult = nova::OtaError::None;
  OtaStatus otaStatus;
  int confirms = 0;
  int restarts = 0;
  uint32_t firstRestartMs = 0;

  // clock
  bool clockValid = false;
  int clockOffset = 0;
  int64_t epochBase = 0;
  uint32_t msBase = 0;
};

extern World w;
