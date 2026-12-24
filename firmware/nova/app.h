// The main controller of the Nova. begin() starts every part; loop() then handles the buttons, the commands
// from the server, alarms, the timer and the display in small steps that never wait for long.
#pragma once

#include <Arduino.h>

#include <string>
#include <vector>

#include "bt_speaker.h"
#include "config.h"
#include "hw_audio.h"
#include "hw_buttons.h"
#include "hw_lcd.h"
#include "net.h"
#include "net_types.h"
#include "nova_anim.h"
#include "nova_core.h"
#include "nova_json.h"
#include "nova_ota.h"
#include "nova_ui.h"
#include "ota.h"
#include "storage.h"

class App {
 public:
  void begin();
  void loop();

 private:
  enum class Mode : uint8_t { Normal, Hotspot, Bluetooth };

  // ---- Start-up
  void loadSavedData();
  bool showSplash();

  // ---- Buttons
  void handleButtons();
  void watchPressStart();
  void onButton(const ButtonEvent& event);
  void onNormalButton(const ButtonEvent& event);
  void onRingingButton(const ButtonEvent& event);
  void onHotspotButton(const ButtonEvent& event);
  void onBluetoothButton(const ButtonEvent& event);
  void pressA(Press press);
  void pressB(Press press);
  void pressC(Press press);
  void toggleTimer();
  int idleSeconds() const;
  bool dimmedByIdle() const;

  // ---- Commands from the server
  void handleCommands();
  void runCommand(const nova::Command& cmd);
  void joinWifi(const nova::Command& cmd);
  void startHotspotFromCommand(const nova::Command& cmd);
  void saveWifiProfiles(std::vector<nova::WifiProfile> profiles);
  void startTimerFromServer(const nova::Command& cmd);
  void triggerAlarm(const nova::Command& cmd);
  void dismissFromServer(const nova::Command& cmd);
  void showLcdMessage(const nova::Command& cmd);

  // ---- Firmware update
  enum class OtaStage : uint8_t {
    Idle,
    Waiting,     // the sync is being paused; the download starts when the network task is quiet
    Running,     // downloading
    Restarting,  // installed, "UPDATE OK" shows for a moment
  };
  void startFirmwareUpdate(const nova::Command& cmd);
  void failFirmwareUpdate(nova::OtaError error, const std::string& text = std::string());
  void updateFirmware();
  bool firmwareScreenActive() const;
  void drawFirmwareScreen();
  void confirmImageWhenProven();

  // ---- Data from the server
  void handleSnapshot();
  void applySnapshot(const nova::Snapshot& snap);
  void setTimerLengths(int focusMinutes, int breakMinutes);

  // ---- Alarms and timer
  void checkAlarms();
  bool alarmStillSet(const std::string& id) const;
  void startDueAlarm();
  bool ringDueAt(const nova::ClockTime& when);
  void ringScheduled(const nova::AlarmItem& alarm, const std::string& today);
  void startRinging(const nova::AlarmRinger::Ring& ring);
  void dismissAlarm(bool showBrief);
  void noteRingEnded(bool briefed);
  void snoozeAlarm();
  void showBriefing();
  void updateTimer();
  void updateFocusNoise();
  void checkReminders();
  void cue(nova::Tone tone, bool wanted);

  // ---- Modes
  void updateModes();
  void startHotspot(const HotspotSettings& wanted, bool firstSetup);
  void leaveHotspot();
  void startSharedHotspot(const HotspotSettings& wanted);
  void stopSharedHotspot();
  void watchHotspot();
  void watchSetup();
  uint32_t hotspotActiveSinceMs() const;
  void enterBluetooth();
  void leaveBluetooth();
  void waitForWifiOff();

  // ---- Network status and display
  void updateStatus();
  void render();
  void updateBrightness();
  void drawScreen();
  void drawSplash(uint32_t elapsedMs);
  void drawAnimated(const nova::AnimFrame& frame);
  nova::UiView makeView();
  nova::UiMode uiMode();
  void showNotice(const std::string& top, const std::string& bottom, uint32_t durationMs);
  bool noticeShowing();

  Lcd lcd_;
  Buttons buttons_;
  Audio audio_;
  BtSpeaker btSpeaker_;
  Storage storage_;
  Net net_;
  Ota ota_;
  nova::Ui ui_;
  nova::Animator anim_;

  nova::Pomodoro pomodoro_;
  nova::AlarmBook alarmBook_;
  nova::ReminderTracker reminders_;
  nova::AlarmRinger ringer_;

  // What is in use: the saved copy after boot, then whatever the server sent last.
  std::vector<nova::AlarmItem> alarms_;
  nova::HardwareConfig config_;
  nova::Snapshot snapshot_;
  bool haveSnapshot_ = false;
  uint32_t snapshotVersion_ = 0;
  std::string savedAlarmsJson_, savedConfigJson_;  // what Storage holds, to save only real changes
  int focusMinutes_ = 25, breakMinutes_ = 5;

  Mode mode_ = Mode::Normal;
  HotspotSettings hotspot_;
  bool sharedHotspotOn_ = false;  // a hotspot runs next to the home Wi-Fi, started from the web app
  HotspotSettings sharedHotspot_;
  bool firstSetup_ = false;  // nothing is set up yet, so this hotspot never closes by itself
  uint32_t hotspotStartMs_ = 0;
  bool portalSavedSeen_ = false;
  uint32_t portalSavedMs_ = 0;
  bool setupWatching_ = false;  // the setup page was saved a moment ago: is the Nova online now?
  bool setupWasFirst_ = false;  // ... and was that the first setup, so the hotspot must come back when it failed
  uint32_t setupSavedMs_ = 0;
  bool haveAlarmMinute_ = false;  // lastAlarmMinute_ is the local minute alarms were last checked for
  int64_t lastAlarmMinute_ = 0;
  bool haveRingEnd_ = false;      // an alarm ring ended at ringEndMs_ (dismissed or given up)
  uint32_t ringEndMs_ = 0;
  bool briefedSinceRingEnd_ = false;

  NetStatus status_;
  bool online_ = false;
  int secondsSinceSync_ = -1;

  bool anyButtonDown_ = false;
  bool wakeOnly_ = false;     // the press in progress began on a dimmed display
  bool cPressUsed_ = false;   // the press of button C in progress must do nothing more

  std::string noticeTop_, noticeBottom_;
  bool noticeOn_ = false;
  uint32_t noticeEndMs_ = 0;
  bool lcdMessageOn_ = false;  // the notice on show is an LCD_MESSAGE from the server: full brightness

  OtaStage otaStage_ = OtaStage::Idle;
  nova::FirmwareRequest otaRequest_;
  uint32_t otaStageMs_ = 0;
  bool imageConfirmed_ = false;  // the bootloader was told that this firmware works

  uint32_t lastStatusMs_ = 0;
  uint32_t lastAlarmCheckMs_ = 0;
  uint32_t lastReminderCheckMs_ = 0;
  int noiseLevelSent_ = 0;  // the last background noise level given to the audio task, which starts quiet
  uint32_t lastBrightnessMs_ = 0;
  uint32_t lastRenderMs_ = 0;
  uint32_t renderPeriodMs_ = 100;  // shorter while the animation asks for it
  nova::AnimFrame drawn_;          // what the display got last
  bool haveDrawn_ = false;         // drawn_ is on the display completely
  uint32_t drawnMs_ = 0;
};
