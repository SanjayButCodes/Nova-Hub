// Wi-Fi, the setup hotspot and the conversation with the Nova Hub server.
// It all runs in a task of its own, so a slow network never freezes the display or an alarm.
// Every method here may be called from the main loop at any time.
#pragma once

#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>

#include <string>

#include "net_types.h"
#include "nova_core.h"
#include "nova_inbox.h"
#include "nova_json.h"
#include "portal.h"
#include "storage.h"

struct NetStatus {
  NetMode mode = NetMode::Station;
  bool wifiConnected = false;
  bool connecting = false;       // busy joining a network
  std::string ssid;              // the network we are on
  std::string ip;
  int rssi = 0;
  bool configured = false;       // Wi-Fi, server address and token are all saved
  bool serverOk = false;         // the last sync worked
  uint32_t lastSyncOkMs = 0;     // millis() of the last good sync, 0 = never
  bool authFailed = false;       // the server rejected the device token
  std::string lastError;         // short text for the status screen ("NO SERVER", "BAD TOKEN", ...), empty when fine
  int pollSeconds = 5;
  uint32_t snapshotVersion = 0;  // grows with every new snapshot
  bool hotspotRunning = false;
  std::string hotspotSsid, hotspotPassword;
  bool portalSaved = false;      // someone pressed Save on the setup page
  uint32_t portalActivityMs = 0;
  bool syncQuiet = false;        // pauseSync(true) is in effect and nothing is on the wire: safe to start a download
};

class Net {
 public:
  // Loads the saved settings and starts the task in Station mode.
  void begin(Storage* storage);

  NetStatus status();

  // True when a snapshot newer than `version` is available; copies it and updates `version`.
  bool takeSnapshot(nova::Snapshot& out, uint32_t& version);
  // The oldest command that has not been handed out yet.
  bool takeCommand(nova::Command& out);
  // Call once a command is handled, even when it was ignored. The server then stops resending it.
  void ack(const std::string& commandId);
  // Sent to the server with the next sync, e.g. "BOOT", "ALARM_DISMISSED". `detail` travels with the event
  // (the reason of FIRMWARE_UPDATE_FAILED, sent as status.firmwareError).
  void reportEvent(const std::string& event, const std::string& detail = std::string());
  // Holds the sync back for a firmware download. Events and acks that are waiting still go out for a few seconds,
  // then the server connection is closed and status().syncQuiet turns true. pauseSync(false) resumes at once.
  void pauseSync(bool on);

  void setBluetoothMode(bool on);   // only changes what is reported to the server
  void setStoredAlarmCount(int count);

  // Switch between the home Wi-Fi, the setup hotspot and Wi-Fi off. `hotspot` is used for Hotspot.
  void setMode(NetMode mode, const HotspotSettings& hotspot = HotspotSettings());
  // Switches a hotspot on or off while the Nova stays on the home Wi-Fi and keeps talking to the server.
  // Only has an effect in Station mode.
  void setSharedHotspot(bool on, const HotspotSettings& hotspot = HotspotSettings());
  // Joins this network. On success it is saved first in Storage and WIFI_CONNECTED is reported,
  // on failure the previous network is restored and WIFI_CONNECT_FAILED is reported.
  void connectTo(const std::string& ssid, const std::string& password);
  // Storage changed (Wi-Fi list, server address or token): read it again.
  void reloadSettings();
  void syncNow();
  void clearPortalSaved();

 private:
  struct Link;  // the HTTP client objects, defined in net.cpp

  // What the main loop asked for. The task picks it up on its next pass.
  struct Request {
    bool changeMode = false;
    NetMode mode = NetMode::Station;
    HotspotSettings hotspot;
    bool changeShared = false;
    bool sharedOn = false;
    HotspotSettings sharedHotspot;
    bool join = false;
    std::string joinSsid, joinPassword;
    bool reload = false;
    bool syncNow = false;
    bool clearSaved = false;
  };

  static void taskMain(void* self);
  [[noreturn]] void run();
  void handleRequests();
  bool interrupted();

  // Modes
  void switchMode(NetMode mode, const HotspotSettings& hotspot);
  void startStation();
  void startHotspot(const HotspotSettings& hotspot);
  void startPortal(bool alongsideWifi);
  void stopHotspot();
  void applySharedHotspot(bool on, const HotspotSettings& hotspot);
  void sharedStep();
  void stopWifi();
  void loadSettings();
  void reloadNow();

  // Station mode: Wi-Fi
  void stationStep();
  void joinRound();
  bool joinNetwork(const std::string& ssid, const std::string& password, uint32_t timeoutMs);
  void joinRequested(const std::string& ssid, const std::string& password);
  void wifiCameUp();
  void wifiWentDown();
  void refreshWifiStatus(bool force);
  void publishOffline(const char* error);
  void setConnecting(bool on);
  std::string ntpServer();
  void checkNtpServer();
  void logHeap();

  // Station mode: server
  void syncStep();
  bool syncHeldBack();
  void syncOnce();
  nova::DeviceReport makeReport(nova::Outgoing& sent);
  void sendLastReport(NetMode next, const HotspotSettings& hotspot);
  void syncWorked(nova::SyncResponse& reply, const nova::Outgoing& sent);
  void syncFailed(const char* text, int code);
  void reportProblem(const char* text, bool authFailed);
  void logProblem(const std::string& line);

  void hotspotStep();

  // Shared with the main loop. Always hold lock_ while touching them.
  SemaphoreHandle_t lock_ = nullptr;
  NetStatus status_;
  Request request_;
  nova::Inbox inbox_;
  nova::Snapshot snapshot_;
  bool haveSnapshot_ = false;
  int64_t snapshotRev_ = -1;
  bool bluetoothMode_ = false;
  int storedAlarmCount_ = 0;
  bool syncPaused_ = false;
  uint32_t pausedSinceMs_ = 0;
  // Used by the network task only.
  Storage* storage_ = nullptr;
  DeviceSettings settings_;
  Portal portal_;
  Link* link_ = nullptr;
  NetMode mode_ = NetMode::Station;
  HotspotSettings hotspot_;
  bool sharedOn_ = false;        // a hotspot runs next to the home Wi-Fi (Station mode)
  bool wasUp_ = false;           // Wi-Fi was connected on the last pass
  bool serverWasOk_ = false;
  std::string loggedProblem_;    // the last server problem that was printed
  int roundFailures_ = 0;        // full rounds over the saved networks that failed in a row
  int syncFailures_ = 0;
  uint32_t nextRoundMs_ = 0;
  uint32_t nextSyncMs_ = 0;
  uint32_t nextPortalTryMs_ = 0;
  uint32_t lastStatusMs_ = 0;
  std::string ntpUsed_;          // the NTP server the clock was started with
  uint32_t nextHeapLogMs_ = 0;
};
