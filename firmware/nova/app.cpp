#include "app.h"

#include <esp_random.h>
#include <esp_timer.h>

#include <algorithm>
#include <cstring>
#include <ctime>
#include <utility>

#include "config.h"
#include "hw_clock.h"

namespace {

#if NOVA_ANIMATIONS
constexpr uint32_t kSplashMs = 1800;      // the plane flight, then the version for a moment
constexpr uint32_t kSplashFlightMs = 1400;
constexpr uint32_t kSplashFrameMs = 50;
constexpr uint32_t kMinRenderMs = 20;  // however fast an animation asks, the display is not written more often than this
#else
constexpr uint32_t kSplashMs = 1200;
#endif
constexpr uint32_t kStatusEveryMs = 250;
constexpr uint32_t kBrightnessEveryMs = 500;
constexpr uint32_t kRenderEveryMs = 100;
constexpr uint32_t kAlarmCheckEveryMs = 1000;
constexpr uint32_t kPortalSavedWaitMs = 2000;
constexpr uint32_t kSetupCheckMs = 45000;  // after "Saved": by now a working setup has joined the Wi-Fi
constexpr uint32_t kSetupHintMs = 8000;
constexpr uint32_t kWifiFailedNoticeMs = 6000;
constexpr uint32_t kSnoozeNoticeMs = 2000;
constexpr uint32_t kSharedHotspotNoticeMs = 4000;
constexpr uint32_t kWifiOffWaitMs = 3000;
constexpr uint32_t kLateDismissMs = 10u * 60u * 1000u;  // a web dismiss this long after a ring still shows the briefing
constexpr int kMaxCommandsPerPass = 4;
constexpr uint32_t kOtaQuietWaitMs = 12000;  // the network task needs this long at most to hand over (see Net::pauseSync)
constexpr int kConfirmNoServerSeconds = 60;  // a new firmware is confirmed after the first good sync, or this long without a server set up
constexpr int kConfirmAnywaySeconds = 600;   // ... or when the server cannot be reached: it did run this long
constexpr int kCatchUpAfterBootMinutes = 10;   // the clock only now became valid: alarms this late still ring
constexpr int kCatchUpAfterJumpMinutes = 60;   // the local minute jumped forward by up to this much (daylight saving)
constexpr int kRingMinBrightnessPct = 60;
constexpr int kChimeMaxVolumePct = 70;
constexpr uint32_t kReminderCheckEveryMs = 5000;
constexpr size_t kMinWifiPasswordLength = 8;
constexpr size_t kMaxSsidBytes = 32;
constexpr size_t kMaxWifiPasswordBytes = 64;
// Same condition as in bt_speaker.cpp: without it BtSpeaker::begin() always fails.
constexpr bool kBluetoothBuilt = NOVA_BT_SPEAKER != 0 && NOVA_AUDIO == NOVA_AUDIO_I2S;

// Seconds since power-up. A snooze must not depend on the internet clock, which can appear or jump meanwhile.
int64_t uptimeSeconds() { return esp_timer_get_time() / 1000000; }

// Noon while the clock is not set, so the display is not dimmed for a night that may not be one.
int minuteOfDay() {
  nova::ClockTime clock;
  return nclock::now(clock) ? clock.minuteOfDay() : 12 * 60;
}

// Minutes since 1970 on the local wall clock. Only call it while the clock is valid.
int64_t localMinute() { return nclock::epochSeconds() / 60 + nclock::utcOffsetMinutes(); }

nova::ClockTime clockOfLocalMinute(int64_t minute) {
  const time_t seconds = static_cast<time_t>(minute * 60);
  tm parts;
  gmtime_r(&seconds, &parts);
  nova::ClockTime clock;
  clock.year = parts.tm_year + 1900;
  clock.month = parts.tm_mon + 1;
  clock.day = parts.tm_mday;
  clock.hour = parts.tm_hour;
  clock.minute = parts.tm_min;
  return clock;
}

bool everyMs(uint32_t& lastMs, uint32_t periodMs) {
  const uint32_t now = millis();
  if (now - lastMs < periodMs) return false;
  lastMs = now;
  return true;
}

int clampInt(int value, int low, int high) { return value < low ? low : (value > high ? high : value); }

// What an LCD_MESSAGE line may hold: printable ASCII, at most one row. The parser did this already.
std::string lcdLine(const std::string& text) {
  std::string line = text.substr(0, 16);
  for (char& c : line) {
    if (c < 0x20 || c > 0x7E) c = ' ';
  }
  return line;
}

bool blank(const std::string& text) { return text.find_first_not_of(' ') == std::string::npos; }

#if NOVA_ANIMATIONS
// The same text and the same pictures for the custom characters that are drawn.
bool sameFrame(const nova::AnimFrame& a, const nova::AnimFrame& b) {
  if (a.top != b.top || a.bottom != b.bottom || a.used != b.used) return false;
  for (int slot = 1; slot < nova::kGlyphSlots; slot++) {
    if (((a.used >> slot) & 1) && memcmp(a.glyph[slot].rows, b.glyph[slot].rows, 8) != 0) return false;
  }
  return true;
}
#endif

// Lowercase letters and digits, without the look-alikes 0 o 1 l i.
std::string randomPassword(size_t length) {
  static const char kSymbols[] = "abcdefghjkmnpqrstuvwxyz23456789";
  std::string text;
  for (size_t i = 0; i < length; i++) text.push_back(kSymbols[esp_random() % (sizeof(kSymbols) - 1)]);
  return text;
}

HotspotSettings setupHotspot() {
  HotspotSettings settings;
  settings.ssid = NOVA_SETUP_SSID;
  settings.password = randomPassword(NOVA_SETUP_PASSWORD_LENGTH);
  return settings;
}

bool isExitPress(const ButtonEvent& event) { return event.button == Button::C && event.press != Press::VeryLong; }

const nova::WifiProfile* findProfile(const std::vector<nova::WifiProfile>& list, const std::string& ssid) {
  for (const nova::WifiProfile& profile : list) {
    if (profile.ssid == ssid) return &profile;
  }
  return nullptr;
}

// What the web app sends is not the whole truth: it knows no saved passwords and not the network the Nova uses now.
// Returns the list to save, empty when there is nothing usable (then the saved list stays as it is).
std::vector<nova::WifiProfile> mergeWifiProfiles(const std::vector<nova::WifiProfile>& wanted,
                                                 const std::vector<nova::WifiProfile>& saved,
                                                 const std::string& connectedSsid) {
  std::vector<nova::WifiProfile> merged;
  for (nova::WifiProfile profile : wanted) {
    if (profile.password.empty()) {
      const nova::WifiProfile* old = findProfile(saved, profile.ssid);
      if (old != nullptr) profile.password = old->password;
    }
    if (profile.ssid.empty() || profile.ssid.size() > kMaxSsidBytes ||
        profile.password.size() > kMaxWifiPasswordBytes) {
      continue;
    }
    merged.push_back(profile);
  }
  if (merged.empty()) return merged;

  // The network in use stays as the last fallback, so a wrong password for it cannot lock the Nova out.
  const nova::WifiProfile* current = connectedSsid.empty() ? nullptr : findProfile(saved, connectedSsid);
  const bool keepCurrent = current != nullptr && findProfile(merged, connectedSsid) == nullptr;
  const size_t room = Storage::kMaxWifiProfiles - (keepCurrent ? 1 : 0);
  if (merged.size() > room) merged.resize(room);
  if (keepCurrent) merged.push_back(*current);
  return merged;
}

}  // namespace

// ---- Start-up ----------------------------------------------------------------------

void App::begin() {
  Serial.begin(115200);
  Serial.printf("[nova] Nova Hub %s starting\n", NOVA_FIRMWARE_VERSION);

  storage_.begin();
  loadSavedData();

  buttons_.begin();  // before the splash, so a held button C is noticed from the very start
  const bool heldC = showSplash();
  audio_.begin();
  net_.begin(&storage_);
  net_.setStoredAlarmCount(static_cast<int>(alarms_.size()));
  ui_.reset(millis());

  const bool setupNeeded = !storage_.loadSettings().complete();
  if (heldC || setupNeeded) {
    Serial.println(heldC ? "[nova] button C held at boot" : "[nova] settings incomplete");
    startHotspot(setupHotspot(), setupNeeded);  // with a working setup behind it, a forgotten hotspot closes itself
    cPressUsed_ = heldC;
  }
  net_.reportEvent("BOOT");
}

void App::loadSavedData() {
  alarms_ = storage_.loadAlarms();
  savedAlarmsJson_ = nova::alarmsToJson(alarms_);
  config_ = storage_.loadConfig();
  savedConfigJson_ = nova::configToJson(config_);
  storage_.loadPomodoro(focusMinutes_, breakMinutes_);
  pomodoro_.setDurations(focusMinutes_, breakMinutes_);
  alarmBook_.restore(storage_.loadFiredAlarms());
  nclock::setUtcOffsetMinutes(storage_.loadUtcOffsetMinutes());
}

// Returns true when button C was down at any moment of the splash.
bool App::showSplash() {
  if (!lcd_.begin(LCD_I2C_ADDRESS)) Serial.println("[nova] LCD not found, running without a display");
#if !NOVA_ANIMATIONS
  lcd_.print(0, "NOVA HUB v" NOVA_FIRMWARE_VERSION);
  lcd_.print(1, "STARTING...");
#endif

  bool heldC = false;
  const uint32_t start = millis();
  uint32_t nextFrameMs = 0;
  for (uint32_t elapsed = 0; elapsed < kSplashMs; elapsed = millis() - start) {
    if (buttons_.isDown(Button::C)) heldC = true;
#if NOVA_ANIMATIONS
    if (elapsed >= nextFrameMs) {
      drawSplash(elapsed);
      nextFrameMs = elapsed < kSplashFlightMs ? elapsed + kSplashFrameMs : kSplashMs;  // the version stays still
    }
#else
    (void)nextFrameMs;
#endif
    delay(10);
  }
  return heldC;
}

#if NOVA_ANIMATIONS
void App::drawSplash(uint32_t elapsedMs) {
  nova::AnimFrame frame = anim_.splash(std::min(elapsedMs, kSplashFlightMs), kSplashFlightMs, "NOVA HUB");
  if (elapsedMs >= kSplashFlightMs) {
    const std::string version = "v" NOVA_FIRMWARE_VERSION;
    frame.bottom = std::string((16 - std::min<size_t>(version.size(), 16)) / 2, ' ') + version;
  }
  drawAnimated(frame);
}
#endif

// ---- Main loop ---------------------------------------------------------------------

void App::loop() {
  handleButtons();
  handleCommands();
  handleSnapshot();
  updateStatus();
  checkAlarms();
  checkReminders();
  updateTimer();
  updateFocusNoise();
  updateModes();
  updateFirmware();
  confirmImageWhenProven();
  render();
  delay(5);
}

// ---- Buttons -----------------------------------------------------------------------

void App::handleButtons() {
  watchPressStart();
  ButtonEvent event;
  while (buttons_.poll(event)) onButton(event);

  // A Long press has no "released" event, so look at the pin.
  if (cPressUsed_ && !buttons_.isDown(Button::C) && millis() - buttons_.lastActivityMs() > 100) cPressUsed_ = false;
}

// Buttons refreshes lastActivityMs() all through a press, so the idle time is taken when the pin first goes low.
void App::watchPressStart() {
  const bool down = buttons_.isDown(Button::A) || buttons_.isDown(Button::B) || buttons_.isDown(Button::C);
  if (down && !anyButtonDown_) wakeOnly_ = dimmedByIdle();
  anyButtonDown_ = down;
}

int App::idleSeconds() const { return static_cast<int>((millis() - buttons_.lastActivityMs()) / 1000); }

// A press can only wake the display when the idle time is what dims it. At night it stays dim whatever happens.
bool App::dimmedByIdle() const {
  const int minute = minuteOfDay();
  return nova::effectiveBrightness(config_, minute, idleSeconds()) < nova::effectiveBrightness(config_, minute, 0);
}

void App::onButton(const ButtonEvent& event) {
  if (firmwareScreenActive()) return;  // nothing may interrupt the update
  if (event.button == Button::C && cPressUsed_) {  // the rest of a press that already did its job
    if (event.press == Press::Short) cPressUsed_ = false;
    return;
  }
  const bool onlyWakes = wakeOnly_ && event.press == Press::Short;
  wakeOnly_ = false;
  ui_.touch(millis());

  // A click for every press that does something, a different pitch for each button.
  if (!onlyWakes) {
    if (event.press != Press::Short) cue(nova::Tone::Confirm, config_.soundClicks);
    else if (event.button == Button::A) cue(nova::Tone::ClickA, config_.soundClicks);
    else if (event.button == Button::B) cue(nova::Tone::ClickB, config_.soundClicks);
    else cue(nova::Tone::ClickC, config_.soundClicks);
  }

  const bool busy = ringer_.ringing() || mode_ != Mode::Normal;
  // Any press puts away a message from the web app (it can stay for an hour) and does nothing else.
  if (!busy && lcdMessageOn_ && noticeShowing()) {
    noticeOn_ = false;
    lcdMessageOn_ = false;
    if (event.button == Button::C && event.press == Press::Long) cPressUsed_ = true;
    return;
  }
  if (ringer_.ringing()) onRingingButton(event);
  else if (mode_ == Mode::Hotspot) onHotspotButton(event);
  else if (mode_ == Mode::Bluetooth) onBluetoothButton(event);
  else if (!onlyWakes) onNormalButton(event);

  // Holding C on past this Long press would otherwise count as the 3 s press that starts the hotspot.
  if (busy && event.button == Button::C && event.press == Press::Long) cPressUsed_ = true;
}

void App::onNormalButton(const ButtonEvent& event) {
  switch (event.button) {
    case Button::A:
      pressA(event.press);
      break;
    case Button::B:
      pressB(event.press);
      break;
    case Button::C:
      pressC(event.press);
      break;
  }
}

void App::onRingingButton(const ButtonEvent& event) {
  if (event.press != Press::Short) dismissAlarm(false);
  else if (event.button == Button::A) dismissAlarm(true);
  else if (event.button == Button::B) snoozeAlarm();
  else dismissAlarm(false);
}

void App::onHotspotButton(const ButtonEvent& event) {
  if (isExitPress(event)) leaveHotspot();
}

void App::onBluetoothButton(const ButtonEvent& event) {
  if (isExitPress(event)) leaveBluetooth();
}

void App::pressA(Press press) {
  if (press == Press::Short) ui_.nextPage(millis());
  else if (press == Press::Long) ui_.previousPage(millis());
}

void App::pressB(Press press) {
  const nova::Page page = ui_.page();
  if (press == Press::Long) {
    if (page == nova::Page::Home || page == nova::Page::Timer) pomodoro_.reset();
    return;
  }
  if (press != Press::Short) return;

  switch (page) {
    case nova::Page::Home:
    case nova::Page::Timer:
      toggleTimer();
      break;
    case nova::Page::Brief:
      ui_.startBriefing(millis());
      break;
    case nova::Page::Alarm:
      break;
    case nova::Page::Schedule:
    case nova::Page::Weather:
    case nova::Page::Tasks:
    case nova::Page::Habits:
    case nova::Page::Status:
      ui_.nextItem(millis());
      break;
  }
}

void App::pressC(Press press) {
  if (press == Press::Short) {
    net_.syncNow();
    showNotice("SYNCING...", "", 1000);
  } else if (press == Press::VeryLong) {
    startHotspot(setupHotspot(), false);
  }
}

void App::toggleTimer() {
  if (pomodoro_.running()) pomodoro_.pause(millis());
  else pomodoro_.start(millis());
}

// ---- Commands from the server --------------------------------------------------------

void App::handleCommands() {
  for (int i = 0; i < kMaxCommandsPerPass; i++) {
    if (otaStage_ != OtaStage::Idle) return;  // the rest waits: the server sends it again until it is acked
    nova::Command cmd;
    if (!net_.takeCommand(cmd)) return;
    Serial.printf("[nova] command %s (type %d)\n", cmd.id.c_str(), static_cast<int>(cmd.type));
    // These switch the radio away, so the last report to the server must already carry their ack.
    const bool ackFirst = cmd.type == nova::CommandType::BluetoothMode || cmd.type == nova::CommandType::HotspotMode ||
                          cmd.type == nova::CommandType::WifiConnect;
    if (ackFirst) net_.ack(cmd.id);
    runCommand(cmd);
    if (!ackFirst) net_.ack(cmd.id);
  }
}

void App::runCommand(const nova::Command& cmd) {
  using nova::CommandType;
  switch (cmd.type) {
    case CommandType::WifiConnect:
      joinWifi(cmd);
      break;
    case CommandType::WifiProfilesSync:
      saveWifiProfiles(cmd.networks);
      break;
    case CommandType::BluetoothMode:
      if (cmd.enabled) enterBluetooth();
      else leaveBluetooth();
      break;
    case CommandType::HotspotMode:
      if (cmd.enabled) {
        startHotspotFromCommand(cmd);
      } else {
        leaveHotspot();
        stopSharedHotspot();
      }
      break;
    case CommandType::PomodoroConfig:
      setTimerLengths(cmd.focusMinutes >= 0 ? cmd.focusMinutes : focusMinutes_,
                      cmd.breakMinutes >= 0 ? cmd.breakMinutes : breakMinutes_);
      break;
    case CommandType::PomodoroStart:
      startTimerFromServer(cmd);
      break;
    case CommandType::PomodoroPause:
      pomodoro_.pause(millis());  // its seconds are not a countdown, see startTimerFromServer
      break;
    case CommandType::PomodoroReset:
      if (cmd.hasPhase) pomodoro_.switchPhase(cmd.phase);
      else pomodoro_.reset();
      break;
    case CommandType::PomodoroSwitchPhase:
      if (cmd.hasPhase) pomodoro_.switchPhase(cmd.phase);
      break;
    case CommandType::AlarmTrigger:
      triggerAlarm(cmd);
      break;
    case CommandType::AlarmDismiss:
      dismissFromServer(cmd);
      break;
    case CommandType::LcdMessage:
      showLcdMessage(cmd);
      break;
    case CommandType::FirmwareUpdate:
      startFirmwareUpdate(cmd);
      break;
    case CommandType::Unknown:
      break;
  }
}

void App::joinWifi(const nova::Command& cmd) {
  if (mode_ != Mode::Normal) return;  // Wi-Fi belongs to the hotspot or is off for Bluetooth
  net_.connectTo(cmd.ssid, cmd.password);
  showNotice("JOINING WIFI", cmd.ssid, 3000);
}

void App::startHotspotFromCommand(const nova::Command& cmd) {
  HotspotSettings wanted;
  wanted.ssid = cmd.ssid;
  wanted.password = cmd.password;
  wanted.redirectUrl = cmd.redirectUrl;
  wanted.redirectMode = parseRedirectMode(cmd.redirectMode, cmd.redirectUrl);
  // With a working setup the Nova stays on the home Wi-Fi. Only without one the hotspot is the setup page.
  if (mode_ == Mode::Normal && storage_.loadSettings().complete()) startSharedHotspot(wanted);
  else startHotspot(wanted, false);
}

// The web app keeps no Wi-Fi passwords, so an empty one means "keep the saved one", like on the setup page.
void App::saveWifiProfiles(std::vector<nova::WifiProfile> profiles) {
  const std::vector<nova::WifiProfile> saved = storage_.loadSettings().wifi;
  const std::vector<nova::WifiProfile> merged = mergeWifiProfiles(profiles, saved, net_.status().ssid);
  if (merged.empty()) return;  // nothing usable: an empty list must not wipe the saved Wi-Fi
  storage_.saveWifi(merged);
  net_.reloadSettings();
}

// The web app never counts down: its seconds are the whole phase, so they must not undo the Nova's own progress.
void App::startTimerFromServer(const nova::Command& cmd) {
  const bool continues = cmd.hasPhase && cmd.phase == pomodoro_.phase() && pomodoro_.inProgress();
  if (cmd.hasPhase && cmd.secondsRemaining >= 0 && !continues) pomodoro_.adopt(cmd.phase, cmd.secondsRemaining);
  pomodoro_.start(millis());
}

void App::triggerAlarm(const nova::Command& cmd) {
  nova::ClockTime clock;
  // The Nova rings the alarms it knows by itself, even offline: a trigger for one of them would only ring it twice
  // (or hours late, when the server held it back). An unknown id, or no clock to ring by, still rings.
  if (!cmd.test && nclock::now(clock) && alarmStillSet(cmd.alarmId)) return;

  nova::AlarmRinger::Ring ring;
  ring.alarm.id = cmd.alarmId;
  ring.alarm.label = cmd.label;
  ring.alarm.tone = cmd.tone;
  ring.alarm.rampSeconds = cmd.rampSeconds;
  ring.maxVolumePct = cmd.maxVolumePct;
  ring.test = cmd.test;
  if (ringer_.start(ring, millis())) startRinging(ring);  // false: the Nova already rang by itself
}

void App::dismissFromServer(const nova::Command& cmd) {
  if (ringer_.ringing() || ringer_.snoozing()) {
    dismissAlarm(cmd.speakMorningBrief);
    return;
  }
  // Nothing rings: the user answered on the Nova before the web app's dismiss arrived. Brief only if that is recent.
  const bool recent = haveRingEnd_ && millis() - ringEndMs_ < kLateDismissMs;
  if (cmd.speakMorningBrief && recent && !briefedSinceRingEnd_) {
    showBriefing();
    briefedSinceRingEnd_ = true;
  }
}

// A short message from the web app. The newest one replaces the one on show; nothing is stored.
void App::showLcdMessage(const nova::Command& cmd) {
  if (ringer_.ringing() || mode_ != Mode::Normal || otaStage_ != OtaStage::Idle) return;
  const std::string top = lcdLine(cmd.lcdTop), bottom = lcdLine(cmd.lcdBottom);
  if (blank(top) && blank(bottom)) return;
  showNotice(top, bottom, static_cast<uint32_t>(clampInt(cmd.lcdSeconds, 2, 3600)) * 1000u);
  lcdMessageOn_ = true;
  lcd_.setBrightness(100);
  cue(nova::Tone::Ping, config_.soundMessages);
}

// ---- Firmware update -----------------------------------------------------------------

void App::startFirmwareUpdate(const nova::Command& cmd) {
  using nova::OtaError;
  nova::FirmwareRequest request;
  request.version = cmd.fwVersion;
  request.size = cmd.fwSize;
  request.sha256 = cmd.fwSha256;

  OtaError error = nova::validateRequest(request);
  if (error == OtaError::None && (otaStage_ != OtaStage::Idle || mode_ != Mode::Normal)) error = OtaError::Busy;
  if (error == OtaError::None) {
    nova::ClockTime clock;
    const bool clockValid = nclock::now(clock);
    error = nova::otaAlarmGuard(ringer_.ringing(), ringer_.snoozing(), alarms_, clockValid, clock);
  }
  const DeviceSettings settings = storage_.loadSettings();
  if (error == OtaError::None) error = ota_.check(request, settings.serverUrl, settings.token);
  if (error != OtaError::None) {
    failFirmwareUpdate(error);
    return;
  }

  otaRequest_ = request;
  otaStage_ = OtaStage::Waiting;
  otaStageMs_ = millis();
  net_.reportEvent("FIRMWARE_UPDATE_STARTED");
  net_.pauseSync(true);
  lcd_.setBrightness(100);
  Serial.printf("[nova] firmware update to %s\n", request.version.c_str());
}

// Nothing was changed: the Nova goes on as before and tells the server why.
void App::failFirmwareUpdate(nova::OtaError error, const std::string& text) {
  const std::string reason = text.empty() ? nova::otaErrorText(error) : text;
  otaStage_ = OtaStage::Idle;
  net_.pauseSync(false);
  net_.reportEvent("FIRMWARE_UPDATE_FAILED", reason);
  showNotice("UPDATE FAILED", reason, nova::kOtaFailedNoticeMs);
  haveDrawn_ = false;
  Serial.printf("[nova] firmware update failed: %s\n", reason.c_str());
}

void App::updateFirmware() {
  using nova::OtaError;
  if (otaStage_ == OtaStage::Idle) return;
  const uint32_t now = millis();

  if (otaStage_ == OtaStage::Waiting) {
    if (ringer_.ringing()) {
      failFirmwareUpdate(OtaError::AlarmRinging);
    } else if (status_.syncQuiet || now - otaStageMs_ >= kOtaQuietWaitMs) {
      const DeviceSettings settings = storage_.loadSettings();
      const OtaError error = ota_.start(otaRequest_, settings.serverUrl, settings.token);
      if (error != OtaError::None) failFirmwareUpdate(error);
      else otaStage_ = OtaStage::Running;
    }
    return;
  }

  if (otaStage_ == OtaStage::Running) {
    if (ringer_.ringing()) ota_.cancel();  // an alarm always wins
    const OtaStatus status = ota_.status();
    if (status.state == OtaState::Done) {
      otaStage_ = OtaStage::Restarting;
      otaStageMs_ = now;
    } else if (status.state == OtaState::Failed) {
      ota_.reset();
      if (status.error == OtaError::Cancelled) failFirmwareUpdate(OtaError::AlarmRinging);
      else failFirmwareUpdate(status.error, status.errorText);
    }
    return;
  }

  if (now - otaStageMs_ >= nova::kOtaRestartMs) {
    Serial.println("[nova] restarting into the new firmware");
    ESP.restart();
  }
}

// While an alarm rings the normal screens take over, and the update is cancelled.
bool App::firmwareScreenActive() const { return otaStage_ != OtaStage::Idle && !ringer_.ringing(); }

// The plain display path, not the Animator: a progress bar must show exactly what it says.
void App::drawFirmwareScreen() {
  nova::Lines lines;
  if (otaStage_ == OtaStage::Restarting) lines = nova::otaDoneLines();
  else lines = nova::otaProgressLines(otaStage_ == OtaStage::Running ? ota_.status().percent() : 0);
  lcd_.print(0, lines.top.c_str());
  lcd_.print(1, lines.bottom.c_str());
  renderPeriodMs_ = kRenderEveryMs;
  haveDrawn_ = false;  // the normal screen is drawn again from scratch afterwards
}

// A cable-flashed image needs nothing; one that came by OTA is rolled back by the bootloader at the next restart
// until it is confirmed, so a firmware that crashes while starting never sticks.
void App::confirmImageWhenProven() {
  if (imageConfirmed_) return;
  const int64_t up = uptimeSeconds();
  const bool synced = status_.lastSyncOkMs != 0;
  const bool noServer = !status_.configured && up >= kConfirmNoServerSeconds;
  if (!synced && !noServer && up < kConfirmAnywaySeconds) return;
  ota_.confirmImage();
  imageConfirmed_ = true;
}

// ---- Data from the server ------------------------------------------------------------

void App::handleSnapshot() {
  nova::Snapshot snap;
  if (!net_.takeSnapshot(snap, snapshotVersion_)) return;
  snapshot_ = std::move(snap);
  haveSnapshot_ = true;
  applySnapshot(snapshot_);
  Serial.printf("[nova] snapshot %lu, %u alarms\n", static_cast<unsigned long>(snapshotVersion_),
                static_cast<unsigned>(alarms_.size()));
}

void App::applySnapshot(const nova::Snapshot& snap) {
  if (snap.hasUtcOffset && snap.utcOffsetMinutes != nclock::utcOffsetMinutes()) {
    nclock::setUtcOffsetMinutes(snap.utcOffsetMinutes);
    storage_.saveUtcOffsetMinutes(snap.utcOffsetMinutes);
  }

  alarms_ = snap.alarms;
  const std::string alarmsJson = nova::alarmsToJson(alarms_);
  if (alarmsJson != savedAlarmsJson_) {
    storage_.saveAlarms(alarms_);
    savedAlarmsJson_ = alarmsJson;
  }
  net_.setStoredAlarmCount(static_cast<int>(alarms_.size()));

  config_ = snap.config;
  const std::string configJson = nova::configToJson(config_);
  if (configJson != savedConfigJson_) {
    storage_.saveConfig(config_);
    savedConfigJson_ = configJson;
  }

  setTimerLengths(snap.focusMinutes, snap.breakMinutes);
}

// Pomodoro clamps the same way; keeping our own copy lets a command change just one of the two.
void App::setTimerLengths(int focusMinutes, int breakMinutes) {
  focusMinutes = clampInt(focusMinutes, 1, 90);
  breakMinutes = clampInt(breakMinutes, 1, 30);
  pomodoro_.setDurations(focusMinutes, breakMinutes);
  if (focusMinutes == focusMinutes_ && breakMinutes == breakMinutes_) return;
  focusMinutes_ = focusMinutes;
  breakMinutes_ = breakMinutes;
  storage_.savePomodoro(focusMinutes, breakMinutes);
}

// ---- Alarms and timer ----------------------------------------------------------------

void App::checkAlarms() {
  if (ringer_.giveUp(millis())) {
    audio_.stop();
    noteRingEnded(false);
    net_.reportEvent("ALARM_DISMISSED");
    Serial.println("[nova] alarm stopped after 10 minutes");
  }
  if (ringer_.snoozeElapsed(uptimeSeconds())) {
    const nova::AlarmRinger::Ring ring = ringer_.current();
    if ((ring.test || alarmStillSet(ring.alarm.id)) && ringer_.start(ring, millis())) startRinging(ring);
  }
  if (everyMs(lastAlarmCheckMs_, kAlarmCheckEveryMs)) startDueAlarm();
}

// A snoozed or triggered alarm only rings while the app still has it, enabled.
bool App::alarmStillSet(const std::string& id) const {
  for (const nova::AlarmItem& alarm : alarms_) {
    if (alarm.id == id && alarm.enabled) return true;
  }
  return false;
}

void App::startDueAlarm() {
  nova::ClockTime clock;
  if (!nclock::now(clock)) return;

  // Minutes that were never looked at (clock valid only now, daylight saving jump) are checked first, in order.
  // A bigger jump is a new time zone or a corrected clock, not skipped minutes: nothing is caught up then.
  const int64_t minute = localMinute();
  int64_t first = minute;
  const int64_t jump = minute - lastAlarmMinute_;
  if (!haveAlarmMinute_) first = minute - kCatchUpAfterBootMinutes;
  else if (jump > 1 && jump <= kCatchUpAfterJumpMinutes) first = lastAlarmMinute_ + 1;
  haveAlarmMinute_ = true;
  lastAlarmMinute_ = minute;

  for (int64_t missed = first; missed < minute; missed++) {
    if (ringDueAt(clockOfLocalMinute(missed))) return;
  }
  ringDueAt(clock);
}

bool App::ringDueAt(const nova::ClockTime& when) {
  const int index = alarmBook_.due(alarms_, when);
  if (index < 0) return false;
  ringScheduled(alarms_[index], nova::dateKey(when));
  return true;
}

void App::ringScheduled(const nova::AlarmItem& alarm, const std::string& today) {
  nova::AlarmRinger::Ring ring;
  ring.alarm = alarm;
  ring.maxVolumePct = config_.maxVolumePct;
  // A ringing alarm is taken over by the next one, so a backup alarm is not lost. The same one never restarts.
  const bool ringsAlready = ringer_.ringing() && ringer_.current().alarm.id == alarm.id;
  const bool started = !ringsAlready && ringer_.start(ring, millis());
  if (started) startRinging(ring);

  // Marked even when the web app's trigger got there first, so it cannot ring again in this minute.
  alarmBook_.markFired(alarm.id, today);
  storage_.saveFiredAlarms(alarmBook_.serialize());
  if (started) net_.reportEvent("ALARM_RINGING");
}

void App::startRinging(const nova::AlarmRinger::Ring& ring) {
  if (mode_ == Mode::Bluetooth) leaveBluetooth();
  audio_.playAlarm(ring.alarm.tone, ring.alarm.rampSeconds, ring.maxVolumePct);
  lcd_.setBrightness(100);
  Serial.printf("[nova] alarm ringing: %s\n", ring.alarm.label.c_str());
}

void App::dismissAlarm(bool showBrief) {
  audio_.stop();
  ringer_.dismiss(millis());
  noteRingEnded(showBrief);
  net_.reportEvent("ALARM_DISMISSED");
  Serial.println("[nova] alarm dismissed");
  if (showBrief) showBriefing();
}

void App::noteRingEnded(bool briefed) {
  haveRingEnd_ = true;
  ringEndMs_ = millis();
  briefedSinceRingEnd_ = briefed;
}

void App::snoozeAlarm() {
  audio_.stop();
  ringer_.snooze(uptimeSeconds());
  net_.reportEvent("ALARM_SNOOZED");
  showNotice("SNOOZED", "5 MINUTES", kSnoozeNoticeMs);
  Serial.println("[nova] alarm snoozed");
}

void App::showBriefing() { ui_.startBriefing(millis()); }

void App::updateTimer() {
  if (!pomodoro_.tick(millis())) return;

  // tick() has already moved on to the next phase.
  const bool focusEnded = pomodoro_.phase() == nova::Pomodoro::Phase::Break;
  const bool silent = ringer_.ringing() || mode_ == Mode::Bluetooth || !config_.soundEnabled || !config_.soundTimer;  // the chime would replace the alarm or queue up
  if (!silent) audio_.playOnce(nova::Tone::Chime, std::min(config_.maxVolumePct, kChimeMaxVolumePct));
  net_.reportEvent("POMODORO_PHASE_DONE");
  ui_.gotoPage(nova::Page::Timer, millis());
  // With animations the display celebrates by itself, which needs the normal screen (a notice would hide it).
  if (NOVA_ANIMATIONS && mode_ == Mode::Normal && !ringer_.ringing()) {
    noticeOn_ = false;
    return;
  }
  showNotice(focusEnded ? "FOCUS DONE" : "BREAK DONE", "", 3000);
}

// ---- Modes ---------------------------------------------------------------------------

// Quiet noise while the focus timer runs, as long as nothing else needs the speaker.
void App::updateFocusNoise() {
  const bool wanted = config_.soundEnabled && config_.soundFocus && pomodoro_.running() &&
                      pomodoro_.phase() == nova::Pomodoro::Phase::Focus && !ringer_.ringing() &&
                      mode_ == Mode::Normal && otaStage_ == OtaStage::Idle;
  const int level = wanted ? config_.focusVolumePct : 0;
  if (level == noiseLevelSent_) return;
  noiseLevelSent_ = level;
  audio_.setBackgroundNoise(level);
}

// A chime and a note on the screen a few minutes before a meeting starts.
void App::checkReminders() {
  if (!config_.soundReminders || !haveSnapshot_ || mode_ != Mode::Normal || ringer_.ringing() ||
      otaStage_ != OtaStage::Idle || !everyMs(lastReminderCheckMs_, kReminderCheckEveryMs)) {
    return;
  }
  nova::ClockTime clock;
  if (!nclock::now(clock) || !nova::snapshotIsFromToday(snapshot_, clock)) return;
  const int index = reminders_.due(snapshot_.events, clock.minuteOfDay(), config_.reminderLeadMinutes, nova::dateKey(clock));
  if (index < 0) return;
  const nova::EventItem& event = snapshot_.events[static_cast<size_t>(index)];
  cue(nova::Tone::Reminder, true);
  showNotice("IN " + std::to_string(event.startMin - clock.minuteOfDay()) + " MIN", event.title, 6000);
}

// The sound settings decide: soundEnabled mutes every cue, and an alarm is never cut short by one.
void App::cue(nova::Tone tone, bool wanted) {
  if (!wanted || !config_.soundEnabled || ringer_.ringing() || audio_.playing()) return;
  audio_.playOnce(tone, std::min(config_.soundVolumePct, config_.maxVolumePct));
}

void App::updateModes() {
  if (mode_ == Mode::Hotspot) watchHotspot();
  if (setupWatching_) watchSetup();
}

void App::startHotspot(const HotspotSettings& wanted, bool firstSetup) {
  if (mode_ == Mode::Hotspot) return;
  if (mode_ == Mode::Bluetooth) leaveBluetooth();
  sharedHotspotOn_ = false;  // the network task closes it when the setup hotspot takes over

  hotspot_ = wanted;
  if (hotspot_.ssid.empty()) hotspot_.ssid = NOVA_SETUP_SSID;
  // An open setup network would let anyone nearby change the Wi-Fi password and token: pick one, it is shown on the LCD.
  if (hotspot_.password.size() < kMinWifiPasswordLength) hotspot_.password = randomPassword(NOVA_SETUP_PASSWORD_LENGTH);

  net_.setMode(NetMode::Hotspot, hotspot_);
  mode_ = Mode::Hotspot;
  firstSetup_ = firstSetup;
  hotspotStartMs_ = millis();
  portalSavedSeen_ = false;
  Serial.printf("[nova] hotspot on: %s\n", hotspot_.ssid.c_str());
}

void App::leaveHotspot() {
  if (mode_ != Mode::Hotspot) return;
  net_.setMode(NetMode::Station);
  net_.reloadSettings();
  net_.clearPortalSaved();
  net_.reportEvent("HOTSPOT_EXITED");
  mode_ = Mode::Normal;
  firstSetup_ = false;
  Serial.println("[nova] hotspot off");
}

void App::startSharedHotspot(const HotspotSettings& wanted) {
  sharedHotspot_ = wanted;
  if (sharedHotspot_.ssid.empty()) sharedHotspot_.ssid = NOVA_SETUP_SSID;
  // No password is allowed here: this hotspot has no setup page, so an open one lets nobody change anything.
  net_.setSharedHotspot(true, sharedHotspot_);
  sharedHotspotOn_ = true;
  showNotice("HOTSPOT ON", sharedHotspot_.ssid, kSharedHotspotNoticeMs);
  Serial.printf("[nova] hotspot next to the Wi-Fi: %s\n", sharedHotspot_.ssid.c_str());
}

void App::stopSharedHotspot() {
  if (!sharedHotspotOn_) return;
  net_.setSharedHotspot(false);
  sharedHotspotOn_ = false;
  net_.reportEvent("HOTSPOT_EXITED");
  showNotice("HOTSPOT OFF", "", kSnoozeNoticeMs);
  Serial.println("[nova] hotspot next to the Wi-Fi off");
}

void App::watchHotspot() {
  const uint32_t now = millis();
  if (status_.portalSaved) {  // wait a little, so the phone still gets its "saved" page
    if (!portalSavedSeen_) {
      portalSavedSeen_ = true;
      portalSavedMs_ = now;
    } else if (now - portalSavedMs_ >= kPortalSavedWaitMs) {
      const bool wasFirst = firstSetup_;
      leaveHotspot();
      setupWatching_ = true;
      setupWasFirst_ = wasFirst;
      setupSavedMs_ = now;
    }
    return;
  }
  if (!firstSetup_ && now - hotspotActiveSinceMs() >= NOVA_HOTSPOT_IDLE_EXIT_MS) leaveHotspot();
}

// A typo in the Wi-Fi password leaves the Nova offline without a word: say so, and offer the setup again.
void App::watchSetup() {
  if (mode_ != Mode::Normal) setupWatching_ = false;
  if (!setupWatching_ || millis() - setupSavedMs_ < kSetupCheckMs) return;
  setupWatching_ = false;
  if (!status_.wifiConnected) {
    showNotice("WIFI FAILED", "HOLD C = SETUP", kWifiFailedNoticeMs);
    if (setupWasFirst_) startHotspot(setupHotspot(), true);  // nothing else can fix a first setup
  } else if (!online_) {  // joined, but the server address or token is wrong
    showNotice(status_.authFailed ? "BAD TOKEN" : "NO SERVER", "HOLD C = SETUP", kSetupHintMs);
  }
}

// The last time a phone used the setup page, or when the hotspot began if none has yet.
uint32_t App::hotspotActiveSinceMs() const {
  const uint32_t seen = status_.portalActivityMs;
  const bool afterStart = seen != 0 && static_cast<int32_t>(seen - hotspotStartMs_) > 0;
  return afterStart ? seen : hotspotStartMs_;
}

void App::enterBluetooth() {
  if (mode_ == Mode::Bluetooth) return;
  if (ringer_.ringing()) return;  // releasing the speaker would silence the alarm
  if (!kBluetoothBuilt) {  // nothing can start, so Wi-Fi and the hotspot stay as they are
    showNotice("BLUETOOTH", "NOT AVAILABLE", 3000);
    net_.reportEvent("BLUETOOTH_EXITED");  // the web app waits for this
    return;
  }
  if (mode_ == Mode::Hotspot) leaveHotspot();
  sharedHotspotOn_ = false;  // Wi-Fi goes off, and the access point with it

  audio_.release(true);
  net_.setBluetoothMode(true);
  net_.setMode(NetMode::Off);
  mode_ = Mode::Bluetooth;
  waitForWifiOff();
  if (btSpeaker_.begin(NOVA_BT_NAME)) {
    Serial.println("[nova] bluetooth speaker on");
    return;
  }
  showNotice("BLUETOOTH", "NOT AVAILABLE", 3000);
  leaveBluetooth();
}

void App::leaveBluetooth() {
  if (mode_ != Mode::Bluetooth) return;
  btSpeaker_.end();
  audio_.release(false);
  net_.setBluetoothMode(false);
  net_.setMode(NetMode::Station);
  net_.reportEvent("BLUETOOTH_EXITED");
  mode_ = Mode::Normal;
  Serial.println("[nova] bluetooth off");
}

// The network task switches the radio off a moment after setMode(); Bluetooth must not start before that.
void App::waitForWifiOff() {
  const uint32_t start = millis();
  while (millis() - start < kWifiOffWaitMs) {
    if (net_.status().mode == NetMode::Off) return;
    delay(20);
  }
}

// ---- Network status and display -----------------------------------------------------

void App::updateStatus() {
  if (!everyMs(lastStatusMs_, kStatusEveryMs)) return;
  status_ = net_.status();

  online_ = false;
  secondsSinceSync_ = -1;
  if (status_.lastSyncOkMs == 0) return;
  secondsSinceSync_ = static_cast<int>((millis() - status_.lastSyncOkMs) / 1000);
  online_ = status_.serverOk && secondsSinceSync_ < std::max(30, config_.watchdogTimeoutSeconds);
}

void App::render() {
  if (everyMs(lastBrightnessMs_, kBrightnessEveryMs)) updateBrightness();
  if (everyMs(lastRenderMs_, renderPeriodMs_)) drawScreen();
}

void App::updateBrightness() {
  int percent = nova::effectiveBrightness(config_, minuteOfDay(), idleSeconds());
  if (mode_ == Mode::Hotspot) percent = config_.dayBrightnessPct;  // the password must stay readable
  if (ringer_.ringing()) percent = std::max(percent, kRingMinBrightnessPct);
  if (otaStage_ != OtaStage::Idle || (lcdMessageOn_ && noticeShowing())) percent = 100;  // a server message or an update is for reading
  lcd_.setBrightness(percent);
}

void App::drawScreen() {
  if (firmwareScreenActive()) {
    drawFirmwareScreen();
    return;
  }
  const nova::UiView view = makeView();
  const uint32_t now = millis();
  const nova::UiFrame frame = ui_.render(view, now);
#if NOVA_ANIMATIONS
  const nova::AnimFrame next = anim_.compose(frame, view, now);
  renderPeriodMs_ = std::max(kMinRenderMs, std::min<uint32_t>(kRenderEveryMs, next.nextMs));

  // An unchanged picture is sent again only after nextMs: it keeps the display's own recovery running.
  const bool again = !haveDrawn_ || now - drawnMs_ >= next.nextMs;
  if (!again && sameFrame(next, drawn_)) return;
  drawAnimated(next);
#else
  renderPeriodMs_ = kRenderEveryMs;
  lcd_.print(0, frame.top.c_str());
  lcd_.print(1, frame.bottom.c_str());
#endif
}

#if NOVA_ANIMATIONS
// The custom characters are defined first, so no character is ever shown before its picture exists.
void App::drawAnimated(const nova::AnimFrame& frame) {
  for (int slot = 1; slot < nova::kGlyphSlots; slot++) {
    if ((frame.used >> slot) & 1) lcd_.setGlyph(static_cast<uint8_t>(slot), frame.glyph[slot].rows);
  }
  lcd_.print(0, frame.top.c_str());
  lcd_.print(1, frame.bottom.c_str());
  drawn_ = frame;
  drawnMs_ = millis();
  haveDrawn_ = lcd_.present();  // a display that dropped out gets everything again as soon as it answers
}
#endif

nova::UiView App::makeView() {
  nova::UiView view;
  view.mode = uiMode();
  view.clockValid = nclock::now(view.now);
  // Yesterday's events and tasks must not pass for today's after a night without server contact.
  const bool stale = view.clockValid && !nova::snapshotIsFromToday(snapshot_, view.now);
  view.snapshot = haveSnapshot_ && !stale ? &snapshot_ : nullptr;
  view.online = online_;

  view.wifiConnected = status_.wifiConnected;
  view.ssid = status_.ssid;
  view.ip = status_.ip;
  view.rssi = status_.rssi;
  view.secondsSinceSync = secondsSinceSync_;
  view.authFailed = status_.authFailed;
  view.lastError = status_.lastError;

  view.pomodoroPhase = pomodoro_.phase();
  view.pomodoroRunning = pomodoro_.running();
  view.pomodoroInProgress = pomodoro_.inProgress();
  view.pomodoroRemaining = pomodoro_.remainingSeconds();
  view.pomodoroTotal = pomodoro_.fullSeconds();

  view.ringLabel = ringer_.current().alarm.label;

  view.hotspotSsid = status_.hotspotRunning ? status_.hotspotSsid : hotspot_.ssid;
  view.hotspotPassword = status_.hotspotRunning ? status_.hotspotPassword : hotspot_.password;

  view.btAvailable = kBluetoothBuilt;
  view.btConnected = btSpeaker_.connected();
  view.btName = NOVA_BT_NAME;

  view.noticeTop = noticeTop_;
  view.noticeBottom = noticeBottom_;
  return view;
}

nova::UiMode App::uiMode() {
  if (ringer_.ringing()) return nova::UiMode::Ringing;
  if (noticeShowing()) return nova::UiMode::Notice;
  if (mode_ == Mode::Hotspot) return nova::UiMode::Hotspot;
  if (mode_ == Mode::Bluetooth) return nova::UiMode::Bluetooth;
  return nova::UiMode::Normal;
}

void App::showNotice(const std::string& top, const std::string& bottom, uint32_t durationMs) {
  noticeTop_ = top;
  noticeBottom_ = bottom;
  noticeEndMs_ = millis() + durationMs;
  noticeOn_ = true;
  lcdMessageOn_ = false;
}

bool App::noticeShowing() {
  if (noticeOn_ && static_cast<int32_t>(millis() - noticeEndMs_) >= 0) noticeOn_ = false;
  return noticeOn_;
}
