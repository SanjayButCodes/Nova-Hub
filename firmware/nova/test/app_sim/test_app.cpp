// Host test of the real App (app.cpp) against fake hardware. Build and run it with run.sh.
#include <algorithm>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <deque>
#include <fstream>
#include <iostream>
#include <memory>
#include <set>
#include <sstream>
#include <string>
#include <vector>

#define private public
#include "app.h"
#undef private
#include "config.h"
#include "fakes.h"

static int g_checks = 0, g_failed = 0;

// With animations the display shows icons and transitions on top of the Ui text, so a check that reads the
// simulated rows or the print log is skipped there (the NOVA_ANIMATIONS=0 run covers the exact text).
// Everything else is checked in both runs, and the fake display enforces the rules of the real one.
static bool skipText(const char* expression) {
  return NOVA_ANIMATIONS && (strstr(expression, "w.row") != nullptr || strstr(expression, "lcdLog") != nullptr);
}
#define CHECK(cond)                                                    \
  do {                                                                 \
    if (skipText(#cond)) break;                                        \
    g_checks++;                                                        \
    if (!(cond)) {                                                     \
      g_failed++;                                                      \
      std::cout << "FAIL line " << __LINE__ << ": " << #cond << "\n";  \
    }                                                                  \
  } while (0)
#define CHECK_EQ(a, b)                                                                                         \
  do {                                                                                                         \
    if (skipText(#a) || skipText(#b)) break;                                                                   \
    g_checks++;                                                                                                \
    const auto va = (a);                                                                                       \
    const auto vb = (b);                                                                                       \
    if (!(va == vb)) {                                                                                         \
      g_failed++;                                                                                              \
      std::cout << "FAIL line " << __LINE__ << ": " << #a << " == " << #b << "  (got " << va << " vs " << vb   \
                << ")\n";                                                                                      \
    }                                                                                                          \
  } while (0)

static App* app = nullptr;
static uint32_t g_startMs = 5000;
static const int kA = PIN_BTN_A, kB = PIN_BTN_B, kC = PIN_BTN_C;

static bool lcdOpsInOrder() {
  // Every picture is defined before the row it belongs to is written: a print of row 0 is followed at once by row 1.
  const std::vector<std::string>& ops = w.lcdOps;
  for (size_t i = 0; i < ops.size(); i++) {
    if (ops[i] == "p0" && (i + 1 >= ops.size() || ops[i + 1] != "p1")) return false;
    if (ops[i] == "p1" && (i == 0 || ops[i - 1] != "p0")) return false;
  }
  return true;
}

// What the previous scenario did to the display must have obeyed the rules of the real one.
static void checkDisplayRules() {
  CHECK_EQ(w.lcdBad, 0);
  CHECK(lcdOpsInOrder());
}

static void resetWorld() {
  checkDisplayRules();
  delete app;
  app = nullptr;
  w = World();
  w.nowMs = g_startMs;
  nova::WifiProfile home;
  home.ssid = "Home";
  home.password = "secret";
  w.settings.wifi.push_back(home);
  w.settings.serverUrl = "http://192.168.1.20:3000";
  w.settings.token = "tok";
}

static void boot() {
  app = new App();
  app->begin();
}

static void run(uint32_t ms) {
  const uint32_t end = w.nowMs + ms;
  while (static_cast<int32_t>(end - w.nowMs) > 0) app->loop();
}

static void hold(int pin, uint32_t ms) {
  w.pressed[pin] = true;
  run(ms);
  w.pressed[pin] = false;
  run(150);
}
static void tap(int pin) { hold(pin, 80); }

static void setClock(int y, int mo, int d, int h, int mi, int s) {
  tm t = {};
  t.tm_year = y - 1900;
  t.tm_mon = mo - 1;
  t.tm_mday = d;
  t.tm_hour = h;
  t.tm_min = mi;
  t.tm_sec = s;
  w.epochBase = static_cast<int64_t>(timegm(&t)) - w.clockOffset * 60;
  w.msBase = w.nowMs;
  w.clockValid = true;
}

static int count(const std::vector<std::string>& list, const std::string& what) {
  return static_cast<int>(std::count(list.begin(), list.end(), what));
}
static int countPrefix(const std::vector<std::string>& list, const std::string& prefix) {
  int n = 0;
  for (const std::string& s : list) n += s.compare(0, prefix.size(), prefix) == 0 ? 1 : 0;
  return n;
}

static size_t distinctAcks() { return std::set<std::string>(w.acks.begin(), w.acks.end()).size(); }

static nova::AlarmItem makeAlarm(const char* id, const char* label, int h, int m) {
  nova::AlarmItem a;
  a.id = id;
  a.label = label;
  a.hour = h;
  a.minute = m;
  a.enabled = true;
  a.tone = nova::Tone::Bell;
  a.rampSeconds = 10;
  return a;
}

static nova::Command cmd(const char* id, nova::CommandType type) {
  nova::Command c;
  c.id = id;
  c.type = type;
  return c;
}

static nova::SyncResponse fixture() {
  std::ifstream in(FIXTURE_PATH);
  std::stringstream text;
  text << in.rdbuf();
  nova::SyncResponse reply;
  const bool ok = nova::parseSyncResponse(text.str(), reply);
  CHECK(ok);
  return reply;
}

static bool inAlphabet(const std::string& s) {
  const std::string allowed = "abcdefghjkmnpqrstuvwxyz23456789";
  for (char c : s) {
    if (allowed.find(c) == std::string::npos) return false;
  }
  return true;
}

// ---- Tests ---------------------------------------------------------------------------

static void test_boot_normal() {
  std::cout << "boot normal\n";
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  boot();
  CHECK_EQ(w.events.size(), 1u);
  CHECK_EQ(w.events[0], "BOOT");
  CHECK(w.modeCalls.empty());
  CHECK_EQ(w.storedCount, 1);
  CHECK_EQ(w.lcdLog[0], "0:NOVA HUB v1.0");
  CHECK_EQ(w.lcdLog[1], "1:STARTING...");
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK(w.nowMs - g_startMs >= 1200);
  run(300);
  CHECK(w.row[0] != "NOVA HUB v1.0");
  CHECK(w.brightness == 90);
}

static void test_missing_lcd() {
  std::cout << "missing lcd\n";
  resetWorld();
  w.lcdPresent = false;
  boot();
  run(2000);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK_EQ(w.events[0], "BOOT");
}

static void test_first_setup_hotspot() {
  std::cout << "first setup hotspot\n";
  resetWorld();
  w.settings.token.clear();
  boot();
  CHECK(app->mode_ == App::Mode::Hotspot);
  CHECK(app->firstSetup_);
  CHECK_EQ(w.modeCalls.size(), 1u);
  CHECK(w.modeCalls[0] == NetMode::Hotspot);
  CHECK_EQ(w.lastHotspot.ssid, "Nova-Hub");
  CHECK_EQ(w.lastHotspot.password.size(), 8u);
  CHECK(inAlphabet(w.lastHotspot.password));
  run(200);
  CHECK_EQ(w.row[0], "JOIN THIS WIFI:");
  CHECK_EQ(w.row[1], "Nova-Hub");
  run(3000);
  CHECK_EQ(w.row[0], "PASSWORD:");
  CHECK_EQ(w.row[1], w.lastHotspot.password);

  run(16 * 60 * 1000);  // a first-setup hotspot never times out
  CHECK(app->mode_ == App::Mode::Hotspot);
  CHECK_EQ(count(w.events, "HOTSPOT_EXITED"), 0);

  tap(kA);  // A and B are ignored
  tap(kB);
  CHECK(app->mode_ == App::Mode::Hotspot);

  tap(kC);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK_EQ(count(w.events, "HOTSPOT_EXITED"), 1);
  CHECK_EQ(w.reloads, 1);
  CHECK_EQ(w.clears, 1);
  CHECK_EQ(w.modeCalls.size(), 2u);
  CHECK(w.modeCalls[1] == NetMode::Station);
}

static void test_boot_hold_c() {
  std::cout << "boot with C held\n";
  for (uint32_t holdMs : {300u, 1000u, 4000u}) {
    resetWorld();
    w.pressed[kC] = true;
    boot();
    CHECK(app->mode_ == App::Mode::Hotspot);
    CHECK(!app->firstSetup_);  // the settings are complete, so this hotspot closes itself later
    run(holdMs);
    w.pressed[kC] = false;
    run(1500);
    CHECK(app->mode_ == App::Mode::Hotspot);  // the press that started it must not leave it
    CHECK_EQ(count(w.events, "HOTSPOT_EXITED"), 0);
    tap(kC);
    CHECK(app->mode_ == App::Mode::Normal);
    CHECK_EQ(w.modeCalls.size(), 2u);
  }

  // C released halfway through the splash: still counts as held at boot, and leaves nothing pending.
  resetWorld();
  w.pressed[kC] = true;
  w.onDelay = [](uint32_t now) {
    if (now - g_startMs >= 500) w.pressed[kC] = false;
  };
  boot();
  w.onDelay = nullptr;
  CHECK(app->mode_ == App::Mode::Hotspot);
  run(500);
  CHECK(app->mode_ == App::Mode::Hotspot);
  tap(kC);
  CHECK(app->mode_ == App::Mode::Normal);

  // C pressed during the splash, after the buttons started, and held on: that press must not end the hotspot.
  for (uint32_t holdMs : {100u, 900u, 3500u}) {
    resetWorld();
    w.onDelay = [](uint32_t now) {
      if (now - g_startMs >= 700) w.pressed[kC] = true;
    };
    boot();
    w.onDelay = nullptr;
    CHECK(app->mode_ == App::Mode::Hotspot);
    run(holdMs);
    w.pressed[kC] = false;
    run(1500);
    CHECK(app->mode_ == App::Mode::Hotspot);
    CHECK_EQ(count(w.events, "HOTSPOT_EXITED"), 0);
    tap(kC);
    CHECK(app->mode_ == App::Mode::Normal);
  }
}

static void test_hotspot_by_very_long() {
  std::cout << "hotspot by very long C, idle exit\n";
  resetWorld();
  boot();
  run(1000);
  hold(kC, 3200);
  CHECK(app->mode_ == App::Mode::Hotspot);
  CHECK(!app->firstSetup_);
  CHECK_EQ(w.lastHotspot.password.size(), 8u);
  run(14 * 60 * 1000);
  CHECK(app->mode_ == App::Mode::Hotspot);
  w.status.portalActivityMs = w.nowMs;  // a phone used the page
  run(14 * 60 * 1000);
  CHECK(app->mode_ == App::Mode::Hotspot);
  run(2 * 60 * 1000);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK_EQ(count(w.events, "HOTSPOT_EXITED"), 1);

  // Holding C for 4 s inside the hotspot leaves it once and does not start it again.
  resetWorld();
  boot();
  run(1000);
  hold(kC, 3200);
  CHECK(app->mode_ == App::Mode::Hotspot);
  run(2000);
  hold(kC, 4000);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK_EQ(w.modeCalls.size(), 2u);
  run(2000);
  CHECK(app->mode_ == App::Mode::Normal);

  // Saved on the setup page: leave after 2 seconds.
  resetWorld();
  boot();
  run(1000);
  hold(kC, 3200);
  w.status.portalSaved = true;
  run(1000);
  CHECK(app->mode_ == App::Mode::Hotspot);
  run(1500);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK_EQ(count(w.events, "HOTSPOT_EXITED"), 1);
  CHECK_EQ(w.clears, 1);
  CHECK(!w.status.portalSaved);
  run(2000);
  CHECK(app->mode_ == App::Mode::Normal);  // the cached status must not bring it back
  CHECK_EQ(w.modeCalls.size(), 2u);
}

static void test_alarm_flow() {
  std::cout << "alarm ring, snooze, dismiss\n";
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  w.storedConfig.maxVolumePct = 80;
  boot();
  setClock(2026, 12, 23, 6, 59, 50);
  run(5000);
  CHECK(!app->ringer_.ringing());
  run(6000);  // 07:00:01
  CHECK(app->ringer_.ringing());
  CHECK_EQ(count(w.audio, "alarm bell ramp=10 vol=80"), 1);
  CHECK_EQ(count(w.events, "ALARM_RINGING"), 1);
  CHECK(w.storedFired.find("a1|2026-12-23") != std::string::npos);
  CHECK_EQ(w.firedSaves, 1);
  run(800);
  CHECK_EQ(w.row[0], "*** WAKE UP! ***");
  CHECK(w.brightness >= 60);

  // Still ringing a minute later: it is not started a second time.
  run(30000);
  CHECK_EQ(count(w.audio, "alarm bell ramp=10 vol=80"), 1);

  tap(kB);  // snooze
  CHECK(!app->ringer_.ringing());
  CHECK(app->ringer_.snoozing());
  CHECK_EQ(count(w.events, "ALARM_SNOOZED"), 1);
  CHECK_EQ(w.audio.back(), "stop");
  run(290000);
  CHECK(!app->ringer_.ringing());
  run(15000);  // 5 minutes later
  CHECK(app->ringer_.ringing());
  CHECK_EQ(count(w.audio, "alarm bell ramp=10 vol=80"), 2);
  CHECK_EQ(count(w.events, "ALARM_RINGING"), 1);  // the snooze restart is not a new alarm

  tap(kA);  // dismiss and show the briefing
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(count(w.events, "ALARM_DISMISSED"), 1);
  CHECK(app->ui_.page() == nova::Page::Brief);
  CHECK(app->ui_.briefingActive());

  // The web app's trigger for the same alarm right after is a duplicate.
  nova::Command trigger = cmd("t1", nova::CommandType::AlarmTrigger);
  trigger.alarmId = "a1";
  trigger.label = "WORK";
  w.commands.push_back(trigger);
  run(100);
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(w.acks.back(), "t1");

  // A test trigger is never a duplicate.
  trigger.id = "t2";
  trigger.test = true;
  trigger.tone = nova::Tone::Pulse;
  trigger.rampSeconds = 5;
  trigger.maxVolumePct = 55;
  w.commands.push_back(trigger);
  run(100);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(count(w.audio, "alarm pulse ramp=5 vol=55"), 1);
  CHECK_EQ(count(w.events, "ALARM_RINGING"), 1);  // a server trigger reports nothing
}

static void test_alarm_dismiss_variants() {
  std::cout << "alarm dismiss variants\n";
  // C short: dismiss without the briefing
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 59);
  run(3000);
  CHECK(app->ringer_.ringing());
  tap(kC);
  CHECK(!app->ringer_.ringing());
  CHECK(app->ui_.page() == nova::Page::Home);
  CHECK(!app->ui_.briefingActive());
  CHECK_EQ(count(w.events, "ALARM_DISMISSED"), 1);
  run(70000);  // must not ring again in the same day
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(count(w.events, "ALARM_RINGING"), 1);

  // Held C: Long dismisses, the VeryLong that follows must not start the hotspot
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 59);
  run(3000);
  CHECK(app->ringer_.ringing());
  hold(kC, 4000);
  CHECK(!app->ringer_.ringing());
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK(w.modeCalls.empty());
  CHECK_EQ(count(w.events, "ALARM_DISMISSED"), 1);

  // Long on A dismisses without the briefing
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 59);
  run(3000);
  hold(kA, 800);
  CHECK(!app->ringer_.ringing());
  CHECK(!app->ui_.briefingActive());

  // Nobody answers: it stops after 10 minutes
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 59);
  run(3000);
  CHECK(app->ringer_.ringing());
  run(9 * 60 * 1000);
  CHECK(app->ringer_.ringing());
  run(70 * 1000);
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(count(w.events, "ALARM_DISMISSED"), 1);
  CHECK_EQ(w.audio.back(), "stop");
}

static void test_server_dismiss() {
  std::cout << "dismiss from the server\n";
  resetWorld();
  boot();
  run(500);
  nova::Command dismiss = cmd("d1", nova::CommandType::AlarmDismiss);
  dismiss.speakMorningBrief = true;
  w.commands.push_back(dismiss);
  run(100);
  CHECK(app->ui_.page() == nova::Page::Home);  // nothing rang lately, so no briefing at a random time
  CHECK_EQ(count(w.events, "ALARM_DISMISSED"), 0);

  // ringing: dismiss and brief
  resetWorld();
  boot();
  nova::Command trigger = cmd("t1", nova::CommandType::AlarmTrigger);
  trigger.alarmId = "x";
  trigger.test = true;
  w.commands.push_back(trigger);
  run(100);
  CHECK(app->ringer_.ringing());
  dismiss.id = "d2";
  w.commands.push_back(dismiss);
  run(100);
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(count(w.events, "ALARM_DISMISSED"), 1);
  CHECK(app->ui_.page() == nova::Page::Brief);

  // a late dismiss right after a real dismissal is ignored
  app->ui_.gotoPage(nova::Page::Home, w.nowMs);
  dismiss.id = "d3";
  w.commands.push_back(dismiss);
  run(100);
  CHECK(app->ui_.page() == nova::Page::Home);
  CHECK_EQ(count(w.events, "ALARM_DISMISSED"), 1);

  // snoozing: dismiss cancels the snooze
  resetWorld();
  boot();
  setClock(2026, 12, 23, 8, 0, 0);
  trigger.id = "t3";
  w.commands.push_back(trigger);
  run(100);
  tap(kB);
  CHECK(app->ringer_.snoozing());
  dismiss.id = "d4";
  dismiss.speakMorningBrief = false;
  w.commands.push_back(dismiss);
  run(100);
  CHECK(!app->ringer_.snoozing());
  CHECK_EQ(count(w.events, "ALARM_DISMISSED"), 1);
  run(310000);
  CHECK(!app->ringer_.ringing());
}

static void test_wake_only() {
  std::cout << "wake-only press\n";
  resetWorld();
  boot();
  run(70000);
  CHECK_EQ(w.brightness, 15);  // dimmed by idle time
  CHECK(app->ui_.page() == nova::Page::Home);
  tap(kA);
  CHECK(app->ui_.page() == nova::Page::Home);  // only woke the display
  run(700);
  CHECK_EQ(w.brightness, 90);
  tap(kA);
  CHECK(app->ui_.page() == nova::Page::Schedule);
  tap(kA);
  CHECK(app->ui_.page() == nova::Page::Weather);

  // slow tap (0.6 s) on a dimmed display is still wake-only
  run(70000);
  CHECK_EQ(w.brightness, 15);
  hold(kA, 600);
  CHECK(app->ui_.page() == nova::Page::Weather);

  // a long press from the dimmed display acts
  run(70000);
  hold(kA, 800);
  CHECK(app->ui_.page() == nova::Page::Schedule);

  // auto dim off: first press acts
  resetWorld();
  w.storedConfig.autoDimEnabled = false;
  boot();
  run(70000);
  CHECK_EQ(w.brightness, 90);
  tap(kA);
  CHECK(app->ui_.page() == nova::Page::Schedule);

  // C on a dimmed display: wake only, no sync
  resetWorld();
  boot();
  run(70000);
  tap(kC);
  CHECK_EQ(w.syncNows, 0);
  tap(kC);
  CHECK_EQ(w.syncNows, 1);
  CHECK_EQ(w.row[0], "SYNCING...");
  run(1200);
  CHECK(w.row[0] != "SYNCING...");
}

static void test_buttons_normal() {
  std::cout << "buttons in normal mode\n";
  resetWorld();
  boot();
  nova::SyncResponse reply = fixture();
  w.snapshot = reply.snapshot;
  w.haveSnapshot = true;
  w.snapshotVersion = 1;
  run(500);

  // B on Home starts and pauses the timer
  CHECK(!app->pomodoro_.running());
  tap(kB);
  CHECK(app->pomodoro_.running());
  tap(kB);
  CHECK(!app->pomodoro_.running());
  tap(kB);
  run(3000);
  CHECK(app->pomodoro_.remainingSeconds() < app->pomodoro_.fullSeconds());
  hold(kB, 800);  // long: reset
  CHECK(!app->pomodoro_.running());
  CHECK_EQ(app->pomodoro_.remainingSeconds(), app->pomodoro_.fullSeconds());

  // A walks through the pages, B moves inside them
  tap(kA);  // Schedule
  CHECK(app->ui_.page() == nova::Page::Schedule);
  const std::string first = w.row[1];
  run(150);
  tap(kB);
  run(150);
  CHECK(app->ui_.item_ == 1);
  tap(kA);  // Weather
  tap(kB);
  CHECK(app->ui_.part_ == 1);
  tap(kA);  // Tasks
  tap(kB);
  CHECK(app->ui_.item_ == 1);
  tap(kA);  // Habits
  CHECK(app->ui_.page() == nova::Page::Habits);
  tap(kA);  // Timer
  CHECK(app->ui_.page() == nova::Page::Timer);
  tap(kB);
  CHECK(app->pomodoro_.running());
  tap(kB);
  tap(kA);  // Alarm
  CHECK(app->ui_.page() == nova::Page::Alarm);
  tap(kB);  // nothing
  CHECK(!app->ringer_.ringing());
  tap(kA);  // Brief
  CHECK(app->ui_.page() == nova::Page::Brief);
  tap(kB);  // restarts the briefing
  CHECK(app->ui_.briefingActive());
  hold(kA, 800);  // previous page: Alarm
  CHECK(app->ui_.page() == nova::Page::Alarm);

  // A short on Home -> Schedule, and a Status page B moves the part
  app->ui_.gotoPage(nova::Page::Status, w.nowMs);
  tap(kB);
  CHECK(app->ui_.part_ == 1);
}

static void test_commands_fixture() {
  std::cout << "commands from the fixture\n";
  resetWorld();
  boot();
  run(300);
  const nova::SyncResponse reply = fixture();
  for (const nova::Command& c : reply.commands) w.commands.push_back(c);
  app->loop();
  CHECK_EQ(distinctAcks(), 4u);  // at most 4 per pass
  app->loop();
  CHECK_EQ(distinctAcks(), 8u);
  app->loop();
  CHECK_EQ(distinctAcks(), 9u);
  CHECK_EQ(w.acks[0], "cmd-wifi");
  CHECK_EQ(w.acks.back(), "cmd-ota");

  CHECK_EQ(w.joins.size(), 1u);
  CHECK_EQ(w.joins[0], "Home WiFi");
  CHECK_EQ(w.wifiSaves, 1);
  CHECK_EQ(w.settings.wifi.size(), 2u);
  CHECK(w.reloads >= 1);
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Focus);
  CHECK(app->pomodoro_.running());
  CHECK_EQ(app->pomodoro_.remainingSeconds(), 1200);

  // hotspot from the command: the Nova has a working setup, so it stays on the Wi-Fi
  CHECK_EQ(w.sharedCalls.size(), 1u);
  CHECK_EQ(w.sharedCalls[0].password, "12345678");
  CHECK_EQ(w.sharedCalls[0].ssid, "Nova-Hub");
  CHECK_EQ(w.sharedCalls[0].redirectUrl, "http://192.168.4.1/");
  CHECK(w.hotspotCalls.empty());
  CHECK_EQ(count(w.events, "BLUETOOTH_EXITED"), 1);
  CHECK(!w.btReported);
  if (NOVA_BT_SPEAKER) {  // Bluetooth turns Wi-Fi and the hotspot off, then begin() fails and Wi-Fi comes back
    CHECK(!app->sharedHotspotOn_);
    CHECK_EQ(w.modeCalls.size(), 2u);
    CHECK(w.modeCalls[0] == NetMode::Off);
    CHECK(w.modeCalls[1] == NetMode::Station);  // Bluetooth could not start
    CHECK(app->mode_ == App::Mode::Normal);
  } else {  // not built in: a notice only, the hotspot stays on
    CHECK(w.modeCalls.empty());
    CHECK(app->sharedHotspotOn_);
    CHECK(app->mode_ == App::Mode::Normal);
  }
  // the alarm trigger and the dismiss
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(count(w.events, "ALARM_DISMISSED"), 1);
  CHECK(app->ui_.page() == nova::Page::Brief);
}

static void test_hotspot_command() {
  std::cout << "hotspot command next to the Wi-Fi\n";
  resetWorld();
  boot();
  run(300);
  nova::Command c = cmd("h1", nova::CommandType::HotspotMode);
  c.enabled = true;
  c.ssid = "";
  c.password = "";  // no password: an open hotspot
  c.redirectUrl = "http://192.168.4.1/";
  w.commands.push_back(c);
  run(100);
  CHECK(app->mode_ == App::Mode::Normal);  // still on the home Wi-Fi
  CHECK(app->sharedHotspotOn_);
  CHECK_EQ(w.sharedCalls.size(), 1u);
  CHECK_EQ(w.lastShared.ssid, "Nova-Hub");
  CHECK(w.lastShared.password.empty());
  CHECK_EQ(w.lastShared.redirectUrl, "http://192.168.4.1/");
  CHECK(w.hotspotCalls.empty());
  CHECK(w.modeCalls.empty());  // the Wi-Fi and the sync are never switched off

  // a second enable changes the name
  c.id = "h2";
  c.ssid = "Other";
  c.password = "12345678";
  w.commands.push_back(c);
  run(100);
  CHECK_EQ(w.sharedCalls.size(), 2u);
  CHECK_EQ(w.lastShared.ssid, "Other");
  CHECK_EQ(w.lastShared.password, "12345678");
  CHECK(w.modeCalls.empty());

  // a Wi-Fi command still works meanwhile
  nova::Command join = cmd("w1", nova::CommandType::WifiConnect);
  join.ssid = "Cafe";
  w.commands.push_back(join);
  run(100);
  CHECK_EQ(w.joins.size(), 1u);

  // disable
  c.id = "h3";
  c.enabled = false;
  w.commands.push_back(c);
  run(100);
  CHECK(!app->sharedHotspotOn_);
  CHECK(!w.sharedOn);
  CHECK_EQ(count(w.events, "HOTSPOT_EXITED"), 1);
  CHECK(w.modeCalls.empty());
  // disable when not active does nothing
  c.id = "h4";
  w.commands.push_back(c);
  run(100);
  CHECK_EQ(count(w.events, "HOTSPOT_EXITED"), 1);
  CHECK_EQ(distinctAcks(), 5u);
}

static void test_hotspot_command_without_setup() {
  std::cout << "hotspot command without a working setup\n";
  resetWorld();
  boot();
  run(300);
  w.settings.token.clear();  // nothing to stay connected to: the hotspot is the setup page
  nova::Command c = cmd("h1", nova::CommandType::HotspotMode);
  c.enabled = true;
  c.ssid = "";
  c.password = "short";
  c.redirectUrl = "http://192.168.4.1/";
  w.commands.push_back(c);
  run(100);
  CHECK(app->mode_ == App::Mode::Hotspot);
  CHECK_EQ(w.lastHotspot.ssid, "Nova-Hub");
  CHECK_EQ(w.lastHotspot.password.size(), 8u);  // too short for WPA: the Nova picks one, never an open network
  CHECK(w.lastHotspot.password != "short");
  CHECK(inAlphabet(w.lastHotspot.password));
  CHECK_EQ(w.lastHotspot.redirectUrl, "http://192.168.4.1/");
  run(3200);
  CHECK_EQ(w.row[0], "PASSWORD:");
  CHECK_EQ(w.row[1], w.lastHotspot.password);

  // a second enable while it is on changes nothing
  c.id = "h2";
  c.ssid = "Other";
  w.commands.push_back(c);
  run(100);
  CHECK_EQ(w.modeCalls.size(), 1u);

  // disable
  c.id = "h3";
  c.enabled = false;
  w.commands.push_back(c);
  run(100);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK_EQ(count(w.events, "HOTSPOT_EXITED"), 1);
  // disable when not active does nothing
  c.id = "h4";
  w.commands.push_back(c);
  run(100);
  CHECK_EQ(count(w.events, "HOTSPOT_EXITED"), 1);
  CHECK_EQ(distinctAcks(), 4u);

  // wifi connect is ignored while the hotspot is on
  c.id = "h5";
  c.enabled = true;
  w.commands.push_back(c);
  nova::Command join = cmd("w1", nova::CommandType::WifiConnect);
  join.ssid = "Cafe";
  w.commands.push_back(join);
  run(100);
  CHECK(app->mode_ == App::Mode::Hotspot);
  CHECK(w.joins.empty());
  CHECK_EQ(w.acks.back(), "w1");
}

static void test_wifi_commands() {
  std::cout << "wifi commands\n";
  resetWorld();
  boot();
  run(300);
  nova::Command join = cmd("w1", nova::CommandType::WifiConnect);
  join.ssid = "A very long network name";
  join.password = "pw";
  w.commands.push_back(join);
  run(100);
  CHECK_EQ(w.joins.size(), 1u);
  CHECK_EQ(w.row[0], "JOINING WIFI");
  run(3300);
  CHECK(w.row[0] != "JOINING WIFI");

  nova::Command profiles = cmd("p1", nova::CommandType::WifiProfilesSync);
  w.commands.push_back(profiles);  // empty list: ignored
  run(100);
  CHECK_EQ(w.wifiSaves, 0);
  CHECK_EQ(w.acks.back(), "p1");
  nova::WifiProfile one;
  one.ssid = "X";
  profiles.id = "p2";
  profiles.networks.push_back(one);
  w.commands.push_back(profiles);
  run(100);
  CHECK_EQ(w.wifiSaves, 1);
  CHECK_EQ(w.reloads, 1);

  nova::Command unknown = cmd("u1", nova::CommandType::Unknown);
  w.commands.push_back(unknown);
  run(100);
  CHECK_EQ(w.acks.back(), "u1");
}

static void test_pomodoro_commands() {
  std::cout << "pomodoro commands\n";
  resetWorld();
  boot();
  run(300);
  nova::Command c = cmd("c1", nova::CommandType::PomodoroConfig);
  c.focusMinutes = 40;
  w.commands.push_back(c);
  run(100);
  CHECK_EQ(app->focusMinutes_, 40);
  CHECK_EQ(app->breakMinutes_, 5);
  CHECK_EQ(w.focus, 40);
  CHECK_EQ(w.brk, 5);
  CHECK_EQ(w.pomodoroSaves, 1);
  CHECK_EQ(app->pomodoro_.fullSeconds(), 40 * 60);

  c.id = "c2";
  c.focusMinutes = -1;
  c.breakMinutes = 12;
  w.commands.push_back(c);
  run(100);
  CHECK_EQ(app->focusMinutes_, 40);
  CHECK_EQ(app->breakMinutes_, 12);
  CHECK_EQ(w.pomodoroSaves, 2);

  c.id = "c3";  // out of range values are clamped
  c.focusMinutes = 500;
  c.breakMinutes = 0;
  w.commands.push_back(c);
  run(100);
  CHECK_EQ(app->focusMinutes_, 90);
  CHECK_EQ(app->breakMinutes_, 1);

  nova::Command start = cmd("s1", nova::CommandType::PomodoroStart);
  start.hasPhase = true;
  start.phase = nova::Pomodoro::Phase::Break;
  start.secondsRemaining = 30;
  w.commands.push_back(start);
  run(100);
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Break);
  CHECK(app->pomodoro_.running());
  CHECK(app->pomodoro_.remainingSeconds() <= 30);
  CHECK(app->pomodoro_.remainingSeconds() >= 29);

  nova::Command pause = cmd("s2", nova::CommandType::PomodoroPause);
  pause.hasPhase = true;
  pause.phase = nova::Pomodoro::Phase::Focus;
  pause.secondsRemaining = 600;
  w.commands.push_back(pause);  // pause only stops: the web app's seconds are not a countdown
  run(100);
  CHECK(!app->pomodoro_.running());
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Break);
  CHECK(app->pomodoro_.remainingSeconds() <= 30);

  nova::Command startNoPhase = cmd("s3", nova::CommandType::PomodoroStart);
  w.commands.push_back(startNoPhase);  // keeps what the Nova has
  run(100);
  CHECK(app->pomodoro_.running());
  CHECK(app->pomodoro_.remainingSeconds() <= 30);
  CHECK(app->pomodoro_.remainingSeconds() >= 28);

  nova::Command reset = cmd("r1", nova::CommandType::PomodoroReset);
  w.commands.push_back(reset);
  run(100);
  CHECK(!app->pomodoro_.running());
  CHECK_EQ(app->pomodoro_.remainingSeconds(), app->pomodoro_.fullSeconds());
  reset.id = "r2";
  reset.hasPhase = true;
  reset.phase = nova::Pomodoro::Phase::Break;
  w.commands.push_back(reset);
  run(100);
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Break);
  nova::Command sw = cmd("sw1", nova::CommandType::PomodoroSwitchPhase);
  sw.hasPhase = true;
  sw.phase = nova::Pomodoro::Phase::Focus;
  w.commands.push_back(sw);
  run(100);
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Focus);
  sw.id = "sw2";
  sw.hasPhase = false;
  w.commands.push_back(sw);
  run(100);
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Focus);  // no phase given: ignored
}

static void test_pomodoro_end() {
  std::cout << "pomodoro end\n";
  resetWorld();
  w.focus = 1;
  w.brk = 1;
  w.storedConfig.autoDimEnabled = false;  // otherwise the press after a quiet minute only wakes the display
  boot();
  run(300);
  tap(kB);
  CHECK(app->pomodoro_.running());
  run(61000);
  CHECK(!app->pomodoro_.running());
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Break);
  CHECK_EQ(count(w.audio, "once chime vol=70"), 1);
  CHECK_EQ(count(w.events, "POMODORO_PHASE_DONE"), 1);
  CHECK(app->ui_.page() == nova::Page::Timer);
  CHECK_EQ(w.row[0], "FOCUS DONE");
  run(3300);
  CHECK(w.row[0] != "FOCUS DONE");
  tap(kB);  // break
  run(61000);
  CHECK_EQ(w.row[0], "BREAK DONE");
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Focus);

  // low max volume
  resetWorld();
  w.focus = 1;
  w.storedConfig.maxVolumePct = 40;
  boot();
  run(300);
  tap(kB);
  run(61000);
  CHECK_EQ(count(w.audio, "once chime vol=40"), 1);

  // no chime over a ringing alarm
  resetWorld();
  w.focus = 1;
  w.storedConfig.soundClicks = false;  // the press that starts the timer would click
  boot();
  run(300);
  tap(kB);
  run(30000);
  nova::Command trigger = cmd("t1", nova::CommandType::AlarmTrigger);
  trigger.alarmId = "z";
  trigger.test = true;
  w.commands.push_back(trigger);
  run(100);
  CHECK(app->ringer_.ringing());
  run(32000);
  CHECK_EQ(countPrefix(w.audio, "once"), 0);
  CHECK_EQ(count(w.events, "POMODORO_PHASE_DONE"), 1);
  CHECK(app->ringer_.ringing());
}

static void test_snapshot() {
  std::cout << "snapshot handling\n";
  resetWorld();
  boot();
  run(300);
  const nova::SyncResponse reply = fixture();
  w.snapshot = reply.snapshot;
  w.haveSnapshot = true;
  w.snapshotVersion = 1;
  run(100);
  CHECK(app->haveSnapshot_);
  CHECK_EQ(app->alarms_.size(), 2u);
  CHECK_EQ(w.alarmSaves, 1);
  CHECK_EQ(w.configSaves, 1);
  CHECK_EQ(w.storedCount, 2);
  CHECK_EQ(w.clockOffset, 330);
  CHECK_EQ(w.offsetSaves, 1);
  CHECK_EQ(w.storedOffset, 330);
  CHECK_EQ(app->config_.maxVolumePct, 70);
  CHECK_EQ(w.pomodoroSaves, 1);
  CHECK_EQ(app->focusMinutes_, 30);
  CHECK_EQ(app->breakMinutes_, 10);
  CHECK_EQ(app->pomodoro_.fullSeconds(), 30 * 60);

  // the same content again: nothing is saved and a running timer is not touched
  tap(kB);
  CHECK(app->pomodoro_.running());
  w.snapshotVersion = 2;
  run(100);
  CHECK_EQ(w.alarmSaves, 1);
  CHECK_EQ(w.configSaves, 1);
  CHECK_EQ(w.offsetSaves, 1);
  CHECK_EQ(w.pomodoroSaves, 1);
  CHECK(app->pomodoro_.running());

  // a change is saved
  w.snapshot.alarms.pop_back();
  w.snapshot.config.idleDimSeconds = 120;
  w.snapshot.focusMinutes = 45;
  w.snapshotVersion = 3;
  run(100);
  CHECK_EQ(w.alarmSaves, 2);
  CHECK_EQ(w.configSaves, 2);
  CHECK_EQ(w.pomodoroSaves, 2);
  CHECK_EQ(w.storedCount, 1);
  CHECK_EQ(app->config_.idleDimSeconds, 120);
  CHECK(!app->pomodoro_.running());

  // the alarm from the snapshot rings (06:45 local, offset 330 already applied)
  w.clockOffset = 330;
  setClock(2026, 12, 23, 6, 44, 58);
  run(5000);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(w.audio.back().compare(0, 10, "alarm bell"), 0);
  CHECK_EQ(w.audio.back(), "alarm bell ramp=20 vol=70");
}

static void test_saved_data_used_before_snapshot() {
  std::cout << "saved data before the first snapshot\n";
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  w.storedConfig.nightBrightnessPct = 33;
  w.storedConfig.idleDimSeconds = 10;
  w.storedOffset = 330;
  w.focus = 50;
  w.brk = 7;
  w.storedFired = "a1|2026-12-23";
  boot();
  CHECK_EQ(w.clockOffset, 330);
  CHECK_EQ(app->pomodoro_.fullSeconds(), 50 * 60);
  CHECK_EQ(app->focusMinutes_, 50);
  setClock(2026, 12, 23, 6, 59, 55);  // local time with offset 330
  run(10000);
  CHECK(!app->ringer_.ringing());  // already rang today (restored from storage)
  run(12000);
  CHECK_EQ(w.brightness, 33);
}

static void test_status_online() {
  std::cout << "online flag\n";
  resetWorld();
  w.storedConfig.watchdogTimeoutSeconds = 100;
  boot();
  run(300);
  CHECK(!app->online_);
  CHECK_EQ(app->secondsSinceSync_, -1);
  w.status.serverOk = true;
  w.status.lastSyncOkMs = w.nowMs - 2000;
  run(300);
  CHECK(app->online_);
  CHECK(app->secondsSinceSync_ >= 2 && app->secondsSinceSync_ <= 3);
  run(60000);
  CHECK(app->online_);  // 62 s < 100 s
  run(45000);
  CHECK(!app->online_);
  CHECK(app->secondsSinceSync_ >= 107);
  w.status.serverOk = false;
  w.status.lastSyncOkMs = w.nowMs;
  run(300);
  CHECK(!app->online_);

  // minimum 30 seconds
  resetWorld();
  w.storedConfig.watchdogTimeoutSeconds = 5;
  boot();
  run(300);
  w.status.serverOk = true;
  w.status.lastSyncOkMs = w.nowMs;
  run(20000);
  CHECK(app->online_);
  run(12000);
  CHECK(!app->online_);

  // a sync stamped a moment after the loop looked at the clock is not stale
  resetWorld();
  boot();
  run(300);
  w.status.serverOk = true;
  w.status.lastSyncOkMs = w.nowMs + 1;
  run(300);
  CHECK(app->online_);
}

static void test_bluetooth() {
  std::cout << "bluetooth mode\n";
  // not available
  resetWorld();
  boot();
  run(300);
  nova::Command bt = cmd("b1", nova::CommandType::BluetoothMode);
  bt.enabled = true;
  w.commands.push_back(bt);
  app->loop();
  CHECK(app->mode_ == App::Mode::Normal);
  if (NOVA_BT_SPEAKER) {  // begin() fails, so everything comes back
    CHECK_EQ(w.modeCalls.size(), 2u);
    CHECK(w.modeCalls[0] == NetMode::Off);
    CHECK(w.modeCalls[1] == NetMode::Station);
    CHECK_EQ(w.bt.size(), 2u);
    CHECK_EQ(w.bt[0], "begin Nova Hub");
    CHECK_EQ(w.bt[1], "end");
    CHECK_EQ(count(w.audio, "release"), 1);
    CHECK_EQ(count(w.audio, "reclaim"), 1);
  } else {  // not built in: nothing is switched off for nothing
    CHECK(w.modeCalls.empty());
    CHECK(w.bt.empty());
    CHECK_EQ(count(w.audio, "release"), 0);
  }
  CHECK_EQ(count(w.events, "BLUETOOTH_EXITED"), 1);
  run(100);
  CHECK_EQ(w.row[0], "BLUETOOTH");
  CHECK_EQ(w.row[1], "NOT AVAILABLE");
  CHECK_EQ(w.acks.back(), "b1");
  run(3300);
  CHECK(w.row[0] != "BLUETOOTH");
  if (!NOVA_BT_SPEAKER) return;

  // available: enter, show, leave with C
  resetWorld();
  w.btBeginResult = true;
  boot();
  run(300);
  bt.id = "b2";
  w.commands.push_back(bt);
  run(100);
  CHECK(app->mode_ == App::Mode::Bluetooth);
  CHECK(w.btReported);
  CHECK(w.status.mode == NetMode::Off);
  run(300);
  CHECK_EQ(w.row[0], "BT SPEAKER");
  CHECK_EQ(w.row[1], "PAIR: Nova Hub");
  w.btConnected = true;
  run(300);
  CHECK_EQ(w.row[1], "CONNECTED");
  tap(kA);
  tap(kB);
  CHECK(app->mode_ == App::Mode::Bluetooth);  // A and B ignored
  tap(kC);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK(!w.btReported);
  CHECK(w.status.mode == NetMode::Station);
  CHECK_EQ(count(w.events, "BLUETOOTH_EXITED"), 1);

  // leave with a long press: no second start with the VeryLong
  bt.id = "b3";
  w.commands.push_back(bt);
  run(100);
  CHECK(app->mode_ == App::Mode::Bluetooth);
  hold(kC, 4000);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK_EQ(w.modeCalls.size(), 4u);

  // the command can also switch it off, and the hotspot switches Bluetooth off first
  bt.id = "b4";
  w.commands.push_back(bt);
  run(100);
  CHECK(app->mode_ == App::Mode::Bluetooth);
  nova::Command hs = cmd("h1", nova::CommandType::HotspotMode);
  hs.enabled = true;
  w.commands.push_back(hs);
  run(100);
  CHECK(app->mode_ == App::Mode::Hotspot);
  CHECK_EQ(count(w.events, "BLUETOOTH_EXITED"), 3);
  bt.id = "b5";
  w.commands.push_back(bt);
  run(100);
  CHECK(app->mode_ == App::Mode::Bluetooth);
  CHECK_EQ(count(w.events, "HOTSPOT_EXITED"), 1);
  nova::Command off = cmd("b6", nova::CommandType::BluetoothMode);
  off.enabled = false;
  w.commands.push_back(off);
  run(100);
  CHECK(app->mode_ == App::Mode::Normal);

  // an alarm leaves Bluetooth first
  resetWorld();
  w.btBeginResult = true;
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 50);
  bt = cmd("b1", nova::CommandType::BluetoothMode);
  bt.enabled = true;
  w.commands.push_back(bt);
  run(1000);
  CHECK(app->mode_ == App::Mode::Bluetooth);
  run(12000);
  CHECK(app->ringer_.ringing());
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK_EQ(count(w.events, "BLUETOOTH_EXITED"), 1);
  const auto reclaim = std::find(w.audio.begin(), w.audio.end(), "reclaim");
  const auto alarm = std::find(w.audio.begin(), w.audio.end(), "alarm bell ramp=10 vol=85");
  CHECK(reclaim != w.audio.end());
  CHECK(alarm != w.audio.end());
  CHECK(reclaim < alarm);

  // enabling Bluetooth while an alarm rings is ignored
  bt.id = "b9";
  w.commands.push_back(bt);
  run(100);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(w.acks.back(), "b9");
}

static void test_brightness() {
  std::cout << "brightness\n";
  resetWorld();
  w.storedConfig.idleDimSeconds = 5;
  boot();
  run(12000);  // a press lights the display for kWakeSeconds (10 s), then the idle time dims it
  CHECK_EQ(w.brightness, 15);  // idle
  nova::Command trigger = cmd("t1", nova::CommandType::AlarmTrigger);
  trigger.test = true;
  trigger.alarmId = "q";
  w.commands.push_back(trigger);
  run(100);
  CHECK(std::count(w.brightnessLog.begin(), w.brightnessLog.end(), 100) >= 1);  // full when it starts
  run(700);
  CHECK_EQ(w.brightness, 60);  // at least 60 while ringing
  tap(kC);
  run(12000);
  CHECK_EQ(w.brightness, 15);

  // hotspot keeps the display readable
  hold(kC, 3200);
  CHECK(app->mode_ == App::Mode::Hotspot);
  run(8000);
  CHECK_EQ(w.brightness, 90);

  // night window: 23:30 with the default 22:00-07:00 window, clock valid
  resetWorld();
  boot();
  setClock(2026, 12, 23, 12, 0, 0);
  tap(kA);
  run(600);
  CHECK_EQ(w.brightness, 90);
  setClock(2026, 12, 23, 23, 30, 0);
  tap(kA);
  run(11000);
  CHECK_EQ(w.brightness, 15);
}

static void test_display_offline_marker() {
  std::cout << "view fields\n";
  resetWorld();
  boot();
  nova::SyncResponse reply = fixture();
  w.snapshot = reply.snapshot;
  w.haveSnapshot = true;
  w.snapshotVersion = 1;
  run(500);
  CHECK_EQ(w.row[0].size(), 16u);
  CHECK_EQ(w.row[0][15], '!');  // snapshot but not online
  w.status.serverOk = true;
  w.status.lastSyncOkMs = w.nowMs;
  run(600);
  CHECK(w.row[0].size() == 0 || w.row[0].back() != '!');
}

static void test_two_alarms_same_minute() {
  std::cout << "two alarms in the same minute\n";
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0), makeAlarm("a2", "TWO", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 55);
  run(8000);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(app->ringer_.current().alarm.id, "a2");  // the second alarm takes over, it was set to wake the user too
  CHECK_EQ(count(w.events, "ALARM_RINGING"), 2);
  CHECK_EQ(countPrefix(w.audio, "alarm "), 2);
  run(5000);
  CHECK_EQ(app->ringer_.current().alarm.id, "a2");
  CHECK_EQ(count(w.events, "ALARM_RINGING"), 2);  // a1 does not come back
  tap(kC);
  run(2000);
  CHECK(!app->ringer_.ringing());
  run(60000);
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(count(w.events, "ALARM_RINGING"), 2);
}

static void test_alarm_in_hotspot() {
  std::cout << "alarm while the hotspot is on\n";
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  w.settings.token.clear();  // first setup
  boot();
  setClock(2026, 12, 23, 6, 59, 55);
  run(8000);
  CHECK(app->ringer_.ringing());
  CHECK(app->mode_ == App::Mode::Hotspot);
  CHECK_EQ(w.row[0], "*** WAKE UP! ***");
  tap(kC);  // dismisses the alarm, the hotspot stays
  CHECK(!app->ringer_.ringing());
  CHECK(app->mode_ == App::Mode::Hotspot);
  run(500);
  CHECK(w.row[0] == "JOIN THIS WIFI:" || w.row[0] == "PASSWORD:" || w.row[0] == "OPEN IN BROWSER:" ||
        w.row[0] == "PRESS C TO EXIT");
  tap(kC);
  CHECK(app->mode_ == App::Mode::Normal);
}

static void test_invalid_clock() {
  std::cout << "no valid clock\n";
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 0, 0)};
  boot();
  run(10000);
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(w.brightness, 90);
  // a test alarm still rings, and snooze works without a clock
  nova::Command trigger = cmd("t1", nova::CommandType::AlarmTrigger);
  trigger.alarmId = "z";
  trigger.test = true;
  w.commands.push_back(trigger);
  run(100);
  CHECK(app->ringer_.ringing());
  tap(kB);
  CHECK(app->ringer_.snoozing());
  run(1000);
  CHECK(app->ringer_.snoozing());
}

static void test_long_idle() {
  std::cout << "very long idle\n";
  resetWorld();
  boot();
  run(300);
  w.nowMs += 2160000000u;  // 25 days without a button press
  run(1200);
  CHECK_EQ(w.brightness, 15);
  tap(kA);  // wake only
  CHECK(app->ui_.page() == nova::Page::Home);
  tap(kA);
  CHECK(app->ui_.page() == nova::Page::Schedule);
}

static void test_catch_up() {
  std::cout << "alarm catch-up\n";
  // The clock only becomes valid after the alarm minute: up to 10 minutes late still rings.
  for (int late : {5, 10, 11}) {
    resetWorld();
    w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
    boot();
    run(2000);
    CHECK(!app->ringer_.ringing());
    setClock(2026, 12, 23, 7, late, 30);
    run(2000);
    CHECK_EQ(app->ringer_.ringing(), late <= 10);
    CHECK_EQ(count(w.events, "ALARM_RINGING"), late <= 10 ? 1 : 0);
    CHECK_EQ(w.firedSaves, late <= 10 ? 1 : 0);
  }

  // The first alarm in time order rings, and an alarm that already rang is not repeated.
  resetWorld();
  w.storedAlarms = {makeAlarm("a2", "TWO", 7, 2), makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 7, 5, 0);
  run(2000);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(app->ringer_.current().alarm.id, "a1");
  tap(kC);
  run(3000);
  CHECK(!app->ringer_.ringing());

  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  w.storedFired = "a1|2026-12-23";
  boot();
  setClock(2026, 12, 23, 7, 5, 0);
  run(2000);
  CHECK(!app->ringer_.ringing());

  // A snapshot that brings an alarm for a minute that has passed does not ring it.
  resetWorld();
  boot();
  setClock(2026, 12, 23, 7, 3, 0);
  run(2000);
  nova::Snapshot snap;
  snap.alarms = {makeAlarm("a9", "NEW", 7, 0)};
  w.snapshot = snap;
  w.haveSnapshot = true;
  w.snapshotVersion = 1;
  run(3000);
  CHECK(app->haveSnapshot_);
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(w.firedSaves, 0);

  // Daylight saving, spring forward: 02:30 does not exist, the alarm rings when the clock is at 03:00.
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 2, 30)};
  boot();
  setClock(2026, 3, 29, 1, 59, 50);
  run(12000);
  CHECK(!app->ringer_.ringing());
  setClock(2026, 3, 29, 3, 0, 5);
  run(3000);
  CHECK(app->ringer_.ringing());
  CHECK(w.storedFired.find("a1|2026-03-29") != std::string::npos);

  // A jump of half an hour is caught up too.
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 40, 0);
  run(3000);
  setClock(2026, 12, 23, 7, 10, 0);
  run(3000);
  CHECK(app->ringer_.ringing());

  // A jump of two hours is a corrected clock or a new time zone, not skipped minutes.
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 0, 0);
  run(3000);
  setClock(2026, 12, 23, 8, 0, 5);
  run(3000);
  CHECK(!app->ringer_.ringing());

  // Time going back or running normally never rings by itself.
  setClock(2026, 12, 23, 6, 0, 0);
  run(130000);
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(w.firedSaves, 0);
}

static void test_second_alarm_replaces() {
  std::cout << "a second alarm while the first rings\n";
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0), makeAlarm("a2", "TWO", 7, 5)};
  boot();
  setClock(2026, 12, 23, 6, 59, 58);
  run(3000);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(app->ringer_.current().alarm.id, "a1");
  run(5 * 60 * 1000);  // 07:05:03
  CHECK_EQ(app->ringer_.current().alarm.id, "a2");
  CHECK(app->ringer_.ringing());
  CHECK_EQ(countPrefix(w.audio, "alarm "), 2);  // the tone was started again
  CHECK_EQ(count(w.events, "ALARM_RINGING"), 2);
  CHECK(w.storedFired.find("a2|2026-12-23") != std::string::npos);
  CHECK_EQ(w.row[0], "*** WAKE UP! ***");
  run(5 * 60 * 1000);  // 07:10:03: the limit of the first alarm has passed, the second one has its own
  CHECK(app->ringer_.ringing());
  run(5 * 60 * 1000);  // 07:15:03
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(count(w.events, "ALARM_DISMISSED"), 1);
  CHECK_EQ(countPrefix(w.audio, "alarm "), 2);
}

static nova::Command alarmTrigger(const char* id, const char* alarmId, bool test) {
  nova::Command trigger = cmd(id, nova::CommandType::AlarmTrigger);
  trigger.alarmId = alarmId;
  trigger.label = "WEB";
  trigger.tone = nova::Tone::Pulse;
  trigger.rampSeconds = 5;
  trigger.maxVolumePct = 55;
  trigger.test = test;
  return trigger;
}

static void test_trigger_known_alarm() {
  std::cout << "web trigger for an alarm the Nova knows\n";
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 58);
  w.commands.push_back(alarmTrigger("t1", "a1", false));
  run(500);
  CHECK(!app->ringer_.ringing());  // the Nova rings it itself in two seconds
  CHECK_EQ(w.acks.back(), "t1");
  CHECK_EQ(countPrefix(w.audio, "alarm "), 0);
  run(3000);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(count(w.events, "ALARM_RINGING"), 1);
  CHECK_EQ(count(w.audio, "alarm bell ramp=10 vol=85"), 1);
  tap(kC);
  w.commands.push_back(alarmTrigger("t2", "a1", false));  // late copy of the same trigger
  run(500);
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(w.acks.back(), "t2");

  // a trigger hours late for an alarm that exists is just as wrong
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 14, 0, 0);
  w.commands.push_back(alarmTrigger("t3", "a1", false));
  run(500);
  CHECK(!app->ringer_.ringing());

  // a disabled alarm, an unknown id, a test trigger and a missing clock all ring
  resetWorld();
  nova::AlarmItem off = makeAlarm("a1", "ONE", 7, 0);
  off.enabled = false;
  w.storedAlarms = {off};
  boot();
  setClock(2026, 12, 23, 14, 0, 0);
  w.commands.push_back(alarmTrigger("t4", "a1", false));
  run(500);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(count(w.audio, "alarm pulse ramp=5 vol=55"), 1);
  tap(kC);
  w.commands.push_back(alarmTrigger("t5", "gone", false));
  run(500);
  CHECK(app->ringer_.ringing());
  tap(kC);

  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 14, 0, 0);
  w.commands.push_back(alarmTrigger("t6", "a1", true));
  run(500);
  CHECK(app->ringer_.ringing());

  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();  // no clock: the Nova cannot ring its own alarm, so the web app's trigger is the only way
  w.commands.push_back(alarmTrigger("t7", "a1", false));
  run(500);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(w.acks.back(), "t7");
}

static void test_late_server_dismiss() {
  std::cout << "dismiss from the server after the ring\n";
  nova::Command dismiss = cmd("d1", nova::CommandType::AlarmDismiss);
  dismiss.speakMorningBrief = true;

  // dismissed on the Nova without the briefing: a dismiss from the web app 5 minutes later shows it
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 58);
  run(3000);
  tap(kC);
  CHECK(!app->ringer_.ringing());
  run(5 * 60 * 1000);
  w.commands.push_back(dismiss);
  run(300);
  CHECK(app->ui_.page() == nova::Page::Brief);
  // ... but only once
  app->ui_.gotoPage(nova::Page::Home, w.nowMs);
  dismiss.id = "d2";
  w.commands.push_back(dismiss);
  run(300);
  CHECK(app->ui_.page() == nova::Page::Home);

  // dismissed with A (briefing shown already): nothing more
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 58);
  run(3000);
  tap(kA);
  app->ui_.gotoPage(nova::Page::Home, w.nowMs);
  dismiss.id = "d3";
  run(3 * 60 * 1000);
  w.commands.push_back(dismiss);
  run(300);
  CHECK(app->ui_.page() == nova::Page::Home);

  // 11 minutes after the ring ended it is too late
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 58);
  run(3000);
  tap(kC);
  run(11 * 60 * 1000);
  dismiss.id = "d4";
  w.commands.push_back(dismiss);
  run(300);
  CHECK(app->ui_.page() == nova::Page::Home);

  // nobody answered: the ring ended by itself after 10 minutes, a dismiss a minute later still counts
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 58);
  run(10 * 60 * 1000 + 3000);
  CHECK(!app->ringer_.ringing());
  run(60 * 1000);
  dismiss.id = "d5";
  w.commands.push_back(dismiss);
  run(300);
  CHECK(app->ui_.page() == nova::Page::Brief);

  // no alarm rang at all: no briefing at a random time
  resetWorld();
  boot();
  run(600 * 1000);
  dismiss.id = "d6";
  w.commands.push_back(dismiss);
  run(300);
  CHECK(app->ui_.page() == nova::Page::Home);
}

static size_t indexOf(const std::vector<std::string>& list, const std::string& what) {
  return static_cast<size_t>(std::find(list.begin(), list.end(), what) - list.begin());
}

static std::string modeEntry(NetMode mode) { return "mode " + std::to_string(static_cast<int>(mode)); }

static void test_ack_before_radio_commands() {
  std::cout << "ack before commands that switch the radio\n";
  resetWorld();
  boot();
  run(300);
  w.settings.token.clear();  // the setup hotspot, so the radio is switched
  nova::Command hotspot = cmd("h1", nova::CommandType::HotspotMode);
  hotspot.enabled = true;
  w.commands.push_back(hotspot);
  nova::Command join = cmd("j1", nova::CommandType::WifiConnect);
  join.ssid = "Cafe";
  w.commands.push_back(join);
  run(100);
  CHECK_EQ(count(w.acks, "h1"), 1);  // once, and before the radio is touched
  CHECK(indexOf(w.order, "ack h1") < indexOf(w.order, modeEntry(NetMode::Hotspot)));
  CHECK_EQ(count(w.acks, "j1"), 1);

  // the hotspot is on, so the join command is only acked; leave and try again
  hotspot.id = "h2";
  hotspot.enabled = false;
  w.commands.push_back(hotspot);
  run(100);
  CHECK(indexOf(w.order, "ack h2") < indexOf(w.order, modeEntry(NetMode::Station)));
  join.id = "j2";
  w.commands.push_back(join);
  run(100);
  CHECK(indexOf(w.order, "ack j2") < indexOf(w.order, "join"));
  CHECK_EQ(count(w.acks, "j2"), 1);

  // the hotspot next to the Wi-Fi is acked first too
  w.settings.token = "tok";
  hotspot.id = "h3";
  hotspot.enabled = true;
  w.commands.push_back(hotspot);
  run(100);
  CHECK(indexOf(w.order, "ack h3") < indexOf(w.order, "shared on"));
  hotspot.id = "h4";
  hotspot.enabled = false;
  w.commands.push_back(hotspot);
  run(100);
  CHECK(indexOf(w.order, "ack h4") < indexOf(w.order, "shared off"));

  // commands that do not switch the radio are acked after they ran
  nova::Command config = cmd("c1", nova::CommandType::PomodoroConfig);
  config.focusMinutes = 33;
  w.commands.push_back(config);
  run(100);
  CHECK_EQ(count(w.acks, "c1"), 1);
  CHECK_EQ(app->focusMinutes_, 33);

  if (!NOVA_BT_SPEAKER) return;
  resetWorld();
  w.btBeginResult = true;
  boot();
  run(300);
  nova::Command bt = cmd("b1", nova::CommandType::BluetoothMode);
  bt.enabled = true;
  w.commands.push_back(bt);
  run(100);
  CHECK(app->mode_ == App::Mode::Bluetooth);
  CHECK_EQ(count(w.acks, "b1"), 1);
  CHECK(indexOf(w.order, "ack b1") < indexOf(w.order, modeEntry(NetMode::Off)));
}

static void saveSetupPage() {
  w.status.portalSaved = true;
  run(3000);  // the Nova waits 2 s so the phone gets its "saved" page, then leaves the hotspot
}

static void test_failed_setup() {
  std::cout << "setup page saved but the Nova cannot join\n";
  // first setup with a wrong password: hint after 45 s and the setup hotspot comes back
  resetWorld();
  w.settings.token.clear();
  boot();
  CHECK(app->firstSetup_);
  const std::string firstPassword = w.lastHotspot.password;
  saveSetupPage();
  CHECK(app->mode_ == App::Mode::Normal);
  run(40000);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK(w.row[0] != "WIFI FAILED");
  run(8000);
  CHECK(app->mode_ == App::Mode::Hotspot);
  CHECK(app->firstSetup_);
  CHECK_EQ(w.hotspotCalls.size(), 2u);
  CHECK_EQ(w.lastHotspot.password.size(), 8u);
  CHECK(w.lastHotspot.password != firstPassword);
  CHECK_EQ(w.row[0], "WIFI FAILED");
  CHECK_EQ(w.row[1], "HOLD C = SETUP");
  run(6500);
  CHECK(w.row[0] != "WIFI FAILED");  // 6 seconds
  run(16 * 60 * 1000);
  CHECK(app->mode_ == App::Mode::Hotspot);  // a first-setup hotspot never times out

  // a hotspot that was not the first setup only shows the hint
  resetWorld();
  boot();
  run(1000);
  hold(kC, 3200);
  CHECK(app->mode_ == App::Mode::Hotspot);
  CHECK(!app->firstSetup_);
  saveSetupPage();
  run(46000);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK_EQ(w.hotspotCalls.size(), 1u);
  CHECK(count(w.lcdLog, "0:WIFI FAILED") > 0);

  // joined in time: nothing to say
  resetWorld();
  w.settings.token.clear();
  boot();
  saveSetupPage();
  run(20000);
  w.status.wifiConnected = true;
  w.status.serverOk = true;
  w.status.lastSyncOkMs = w.nowMs;
  for (int i = 0; i < 30; i++) {
    run(1000);
    w.status.lastSyncOkMs = w.nowMs;
  }
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK_EQ(w.hotspotCalls.size(), 1u);
  CHECK_EQ(countPrefix(w.lcdLog, "0:WIFI FAILED"), 0);

  // joined, but the token is wrong: say so, no new hotspot
  resetWorld();
  w.settings.token.clear();
  boot();
  saveSetupPage();
  w.status.wifiConnected = true;
  w.status.authFailed = true;
  run(46000);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK(count(w.lcdLog, "0:BAD TOKEN") > 0);
  CHECK_EQ(w.hotspotCalls.size(), 1u);

  // the user opens the setup again before the 45 s: nothing happens later
  resetWorld();
  w.settings.token.clear();
  boot();
  saveSetupPage();
  run(10000);
  hold(kC, 3200);
  CHECK(app->mode_ == App::Mode::Hotspot);
  const size_t calls = w.hotspotCalls.size();
  run(60000);
  CHECK_EQ(w.hotspotCalls.size(), calls);
  CHECK_EQ(countPrefix(w.lcdLog, "0:WIFI FAILED"), 0);
}

static nova::WifiProfile wifi(const std::string& ssid, const std::string& password) {
  nova::WifiProfile profile;
  profile.ssid = ssid;
  profile.password = password;
  return profile;
}

static std::string wifiList(const std::vector<nova::WifiProfile>& list) {
  std::string text;
  for (const nova::WifiProfile& p : list) text += p.ssid + "/" + p.password + " ";
  return text;
}

static void test_wifi_profiles_merge() {
  std::cout << "wifi profiles sync merges with the saved list\n";
  resetWorld();
  w.settings.wifi = {wifi("Home", "secret"), wifi("Work", "workpw"), wifi("Old", "oldpw")};
  boot();
  run(300);
  w.status.ssid = "Work";  // the network in use
  run(300);

  nova::Command sync = cmd("p1", nova::CommandType::WifiProfilesSync);
  sync.networks = {wifi("Cafe", "cafepw"), wifi("Home", ""), wifi("Phone", "")};
  w.commands.push_back(sync);
  run(100);
  // empty password: the saved one (none for Phone), the used network stays last, the unlisted Old is gone
  CHECK_EQ(wifiList(w.settings.wifi), "Cafe/cafepw Home/secret Phone/ Work/workpw ");
  CHECK_EQ(w.wifiSaves, 1);
  CHECK_EQ(w.reloads, 1);
  CHECK_EQ(w.acks.back(), "p1");

  // the used network is listed (with a new password): the command wins, no duplicate
  sync.id = "p2";
  sync.networks = {wifi("Work", "newpw"), wifi("Home", "secret")};
  w.commands.push_back(sync);
  run(100);
  CHECK_EQ(wifiList(w.settings.wifi), "Work/newpw Home/secret ");

  // too long names and passwords are skipped
  sync.id = "p3";
  sync.networks = {wifi(std::string(33, 'n'), "pw"), wifi("Ok", std::string(65, 'p')), wifi(std::string(32, 's'), std::string(64, 'p')),
                   wifi("Fine", "pw")};
  w.commands.push_back(sync);
  run(100);
  CHECK_EQ(w.settings.wifi.size(), 3u);  // 32 and 64 bytes are fine; Work stays as the used network
  CHECK_EQ(w.settings.wifi[0].ssid, std::string(32, 's'));
  CHECK_EQ(w.settings.wifi[1].ssid, "Fine");
  CHECK_EQ(w.settings.wifi[2].ssid, "Work");

  // the list is cut to the storage limit, the used network keeps its place
  sync.id = "p4";
  sync.networks.clear();
  for (int i = 0; i < 10; i++) sync.networks.push_back(wifi("net" + std::to_string(i), "pw"));
  w.commands.push_back(sync);
  run(100);
  CHECK_EQ(w.settings.wifi.size(), Storage::kMaxWifiProfiles);
  CHECK_EQ(w.settings.wifi[0].ssid, "net0");
  CHECK_EQ(w.settings.wifi[Storage::kMaxWifiProfiles - 2].ssid, "net6");
  CHECK_EQ(w.settings.wifi.back().ssid, "Work");

  // nothing usable (or an empty list): nothing changes, still acked
  const int saves = w.wifiSaves;
  sync.id = "p5";
  sync.networks = {wifi(std::string(40, 'x'), "pw")};
  w.commands.push_back(sync);
  sync.id = "p6";
  sync.networks.clear();
  w.commands.push_back(sync);
  run(100);
  CHECK_EQ(w.wifiSaves, saves);
  CHECK_EQ(count(w.acks, "p5"), 1);
  CHECK_EQ(count(w.acks, "p6"), 1);

  // a used network that is not in the saved list cannot be kept (no password known)
  resetWorld();
  boot();
  run(300);
  w.status.ssid = "Unknown";
  run(300);
  sync.id = "p7";
  sync.networks = {wifi("A", "pw")};
  w.commands.push_back(sync);
  run(100);
  CHECK_EQ(wifiList(w.settings.wifi), "A/pw ");
}

static void test_stale_snapshot() {
  std::cout << "snapshot from yesterday\n";
  resetWorld();
  boot();
  const nova::SyncResponse reply = fixture();
  w.snapshot = reply.snapshot;  // dateKey 2026-12-23, offset 330, alarm 06:45
  w.haveSnapshot = true;
  w.snapshotVersion = 1;
  run(300);
  CHECK(app->haveSnapshot_);
  setClock(2026, 12, 23, 9, 30, 0);
  run(600);
  CHECK_EQ(w.row[0].compare(0, 5, "09:30"), 0);
  app->ui_.gotoPage(nova::Page::Schedule, w.nowMs);
  run(300);
  CHECK(w.row[1] != "NO DATA YET");

  // the next day without a new snapshot: no old data, the clock and the state of the connection instead
  setClock(2026, 12, 24, 0, 5, 0);
  run(300);
  CHECK_EQ(w.row[0], "SCHEDULE");
  CHECK_EQ(w.row[1], "NO DATA YET");
  app->ui_.gotoPage(nova::Page::Home, w.nowMs);
  run(300);
  CHECK_EQ(w.row[0].compare(0, 5, "00:05"), 0);
  CHECK_EQ(w.row[1], "OFFLINE");
  w.status.serverOk = true;
  w.status.lastSyncOkMs = w.nowMs;
  run(300);
  CHECK_EQ(w.row[1], "SYNCING...");

  // the alarms still ring from the working copy
  setClock(2026, 12, 24, 6, 44, 58);
  run(5000);
  CHECK(app->ringer_.ringing());
  tap(kC);

  // a snapshot of the new day brings the data back
  w.snapshot.dateKey = "2026-12-24";
  w.snapshotVersion = 2;
  app->ui_.gotoPage(nova::Page::Schedule, w.nowMs);
  run(600);
  CHECK(w.row[1] != "NO DATA YET");

  // a snapshot that does not name its day is trusted
  w.snapshot.dateKey.clear();
  w.snapshotVersion = 3;
  setClock(2026, 12, 25, 10, 0, 0);
  run(600);
  CHECK(w.row[1] != "NO DATA YET");
}

static void test_shared_hotspot_password() {
  std::cout << "hotspot next to the Wi-Fi: password as sent\n";
  for (const char* password : {"", "12345678", "longpassword9"}) {
    resetWorld();
    boot();
    run(300);
    nova::Command c = cmd("h1", nova::CommandType::HotspotMode);
    c.enabled = true;
    c.ssid = "My Nova";
    c.password = password;
    w.commands.push_back(c);
    run(100);
    CHECK(app->mode_ == App::Mode::Normal);
    CHECK_EQ(w.lastShared.ssid, "My Nova");
    CHECK_EQ(w.lastShared.password, password);  // empty stays empty: an open network
  }
}

static void test_hotspot_password() {
  std::cout << "hotspot password from the web app\n";
  for (const char* password : {"", "1234567", "12345678", "longpassword9"}) {
    resetWorld();
    boot();
    run(300);
    w.settings.token.clear();  // the setup hotspot (without it the hotspot runs next to the Wi-Fi)
    nova::Command c = cmd("h1", nova::CommandType::HotspotMode);
    c.enabled = true;
    c.ssid = "My Nova";
    c.password = password;
    w.commands.push_back(c);
    run(100);
    CHECK(app->mode_ == App::Mode::Hotspot);
    CHECK_EQ(w.lastHotspot.ssid, "My Nova");
    if (std::string(password).size() >= 8) {
      CHECK_EQ(w.lastHotspot.password, password);
    } else {
      CHECK_EQ(w.lastHotspot.password.size(), 8u);
      CHECK(inAlphabet(w.lastHotspot.password));
    }
    run(3200);
    CHECK_EQ(w.row[0], "PASSWORD:");
    CHECK_EQ(w.row[1], w.lastHotspot.password);
  }
}

static void pushAlarmsSnapshot(const std::vector<nova::AlarmItem>& alarms) {
  nova::Snapshot snap;
  snap.alarms = alarms;
  w.snapshot = snap;
  w.haveSnapshot = true;
  w.snapshotVersion++;
}

static void test_snooze() {
  std::cout << "snooze notice and snooze of a removed alarm\n";
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 58);
  run(3000);
  CHECK(app->ringer_.ringing());
  tap(kB);
  run(300);
  CHECK_EQ(w.row[0], "SNOOZED");
  CHECK_EQ(w.row[1], "5 MINUTES");
  run(2500);
  CHECK(w.row[0] != "SNOOZED");  // 2 seconds
  run(5 * 60 * 1000);
  CHECK(app->ringer_.ringing());  // the alarm still exists
  CHECK_EQ(countPrefix(w.audio, "alarm "), 2);

  // deleted in the web app while snoozing
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 58);
  run(3000);
  tap(kB);
  pushAlarmsSnapshot({});
  run(5 * 60 * 1000 + 5000);
  CHECK(!app->ringer_.ringing());
  CHECK(!app->ringer_.snoozing());
  CHECK_EQ(countPrefix(w.audio, "alarm "), 1);

  // disabled in the web app while snoozing
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 58);
  run(3000);
  tap(kB);
  nova::AlarmItem off = makeAlarm("a1", "ONE", 7, 0);
  off.enabled = false;
  pushAlarmsSnapshot({off});
  run(5 * 60 * 1000 + 5000);
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(countPrefix(w.audio, "alarm "), 1);

  // moved to another time: it still exists, so the snooze ends as planned
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "ONE", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 58);
  run(3000);
  tap(kB);
  pushAlarmsSnapshot({makeAlarm("a1", "ONE", 8, 30)});
  run(5 * 60 * 1000 + 5000);
  CHECK(app->ringer_.ringing());

  // a test ring has no alarm in the list and still comes back
  resetWorld();
  boot();
  w.commands.push_back(alarmTrigger("t1", "q", true));
  run(300);
  tap(kB);
  CHECK(app->ringer_.snoozing());
  run(5 * 60 * 1000 + 5000);
  CHECK(app->ringer_.ringing());
}

// ---- Animations ------------------------------------------------------------------------

// The helpers read the rows through shown(), so these checks also run with animations on.
static std::string shown(int row) { return w.row[row]; }

static bool hasCustom(const std::string& text) {
  for (char c : text) {
    if (c >= 1 && c <= 7) return true;
  }
  return false;
}

static bool logHas(const std::string& part, size_t from = 0) {
  for (size_t i = from; i < w.lcdLog.size(); i++) {
    if (w.lcdLog[i].find(part) != std::string::npos) return true;
  }
  return false;
}

static bool logHasExact(const std::string& entry, size_t from = 0) {
  for (size_t i = from; i < w.lcdLog.size(); i++) {
    if (w.lcdLog[i] == entry) return true;
  }
  return false;
}

// The most prints in any window of one second, looking at the prints from index `from` on.
static int busiestSecond(size_t from) {
  int best = 0;
  size_t j = from;
  for (size_t i = from; i < w.printTimes.size(); i++) {
    while (w.printTimes[i] - w.printTimes[j] >= 1000) j++;
    best = std::max(best, static_cast<int>(i - j + 1));
  }
  return best;
}

static std::set<std::string> distinctTops(size_t fromLog) {
  std::set<std::string> tops;
  for (size_t i = fromLog; i < w.lcdLog.size(); i++) {
    if (w.lcdLog[i][0] == '0') tops.insert(w.lcdLog[i]);
  }
  return tops;
}

// Online with a snapshot of today: Home has its status icons.
static void homeScenario() {
  resetWorld();
  boot();
  const nova::SyncResponse reply = fixture();
  w.snapshot = reply.snapshot;
  w.haveSnapshot = true;
  w.snapshotVersion = 1;
  w.status.wifiConnected = true;
  w.status.rssi = -60;
  w.status.serverOk = true;
  w.status.lastSyncOkMs = w.nowMs;
  run(300);
  setClock(2026, 12, 23, 9, 30, 0);
  run(300);
}

static void keepOnline() { w.status.lastSyncOkMs = w.nowMs; }

static void test_anim_splash() {
  std::cout << "splash and the first frame\n";
  resetWorld();
  boot();
  const uint32_t bootMs = w.nowMs - g_startMs;
  if (NOVA_ANIMATIONS) {
    CHECK(bootMs >= 1800 && bootMs < 1900);
    CHECK(!w.printTimes.empty());
    CHECK(w.printTimes[0] - g_startMs <= 20);                    // the first picture is there at once
    CHECK(w.printTimes.size() >= 2 * 20);                         // about 30 frames of the flight
    CHECK(!w.glyphLog.empty());                                   // the plane is a custom character
    CHECK(shown(1).find("v1.0") != std::string::npos);            // the version stays for a moment
    CHECK(shown(0).find("NOVA HUB") != std::string::npos);
    CHECK_EQ(distinctTops(0).size() > 5, true);                   // the title appears letter by letter
    const size_t splashPrints = w.printTimes.size();
    run(300);
    CHECK(shown(1).find("v1.0") == std::string::npos);            // then the first normal frame
    CHECK(w.printTimes.size() > splashPrints);
    CHECK(w.brightness == 90);
  } else {
    CHECK(bootMs >= 1200 && bootMs < 1300);
    CHECK_EQ(w.printTimes.size(), 2u);
    CHECK(w.glyphLog.empty());
  }

  // A held C at the start still opens the setup, also with the long splash.
  resetWorld();
  w.pressed[kC] = true;
  boot();
  CHECK(app->mode_ == App::Mode::Hotspot);
  w.pressed[kC] = false;
  run(500);
  tap(kC);
  CHECK(app->mode_ == App::Mode::Normal);

  // The buttons are read all through the splash: a C that is held for a short time in the middle counts.
  resetWorld();
  w.onDelay = [](uint32_t now) { w.pressed[kC] = now - g_startMs >= 900 && now - g_startMs < 1000; };
  boot();
  w.onDelay = nullptr;
  CHECK(app->mode_ == App::Mode::Hotspot);
}

static void test_anim_glyphs_before_print() {
  std::cout << "glyphs are set before they are printed\n";
  homeScenario();
  if (NOVA_ANIMATIONS) CHECK(!w.glyphLog.empty());
  bool custom = false;
  for (const std::string& line : w.lcdLog) custom = custom || hasCustom(line);
  CHECK(custom == (NOVA_ANIMATIONS != 0));
  CHECK_EQ(w.lcdBad, 0);  // no character was printed whose picture was never set
  CHECK(lcdOpsInOrder());
  // glyph rows have 5 bits and every slot that is printed was set (also checked by the fake on every print)
  for (int slot = 1; slot < 8; slot++) {
    for (int i = 0; i < 8; i++) CHECK(w.glyphRows[slot][i] <= 0x1F);
  }
}

static void test_anim_transition() {
  std::cout << "page transition runs and settles\n";
  if (!NOVA_ANIMATIONS) return;  // the plain path redraws every 100 ms and has no transitions
  homeScenario();
  for (int i = 0; i < 20; i++) {
    run(100);
    keepOnline();
  }
  size_t from = w.lcdLog.size();
  size_t prints = w.printTimes.size();
  app->ui_.gotoPage(nova::Page::Schedule, w.nowMs);
  app->ui_.touch(w.nowMs);
  run(500);
  // 320 ms transition, one frame every 60 ms
  const size_t during = w.printTimes.size() - prints;
  CHECK(during >= 6);
  CHECK(during <= 40);
  CHECK(distinctTops(from).size() >= 3);  // old text, in-between frames and the new text
  run(1500);
  keepOnline();

  // settled: the picture no longer changes every frame
  from = w.lcdLog.size();
  prints = w.printTimes.size();
  run(1000);
  CHECK(w.printTimes.size() - prints <= 8);
  CHECK(distinctTops(from).size() <= 2);

  // five page changes in a row never send the display more than about 17 pictures a second
  prints = w.printTimes.size();
  for (int i = 0; i < 5; i++) {
    app->ui_.nextPage(w.nowMs);
    run(250);
    keepOnline();
  }
  CHECK(busiestSecond(prints) <= 40);
}

static void test_anim_celebration() {
  std::cout << "celebration when the timer ends\n";
  resetWorld();
  w.focus = 1;
  w.brk = 1;
  w.storedConfig.autoDimEnabled = false;
  boot();
  run(300);
  tap(kB);
  CHECK(app->pomodoro_.running());
  size_t from = w.lcdLog.size();
  run(61000);
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Break);
  CHECK_EQ(count(w.audio, "once chime vol=70"), 1);
  if (NOVA_ANIMATIONS) {
    CHECK(logHas("FOCUS DONE!", from));
    CHECK(logHas("TAKE A BREAK", from));
    CHECK(!logHasExact("0:FOCUS DONE", from));
    CHECK(!app->noticeOn_);  // the celebration replaces the plain notice
    run(3000);
    const size_t after = w.lcdLog.size();
    run(500);
    CHECK(!logHas("DONE!", after));  // it ends by itself
    CHECK(app->ui_.page() == nova::Page::Timer);
  } else {
    CHECK(logHas("0:FOCUS DONE", from));
    CHECK(!logHas("FOCUS DONE!", from));
  }

  // A notice that is up at that moment gives way to the celebration, and the timer moves on.
  resetWorld();
  w.focus = 1;
  w.storedConfig.autoDimEnabled = false;
  boot();
  run(300);
  tap(kB);
  run(58500);
  tap(kC);  // "SYNCING..." for a second, right at the end
  run(4000);
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Break);
  if (NOVA_ANIMATIONS) CHECK(logHas("FOCUS DONE!"));
}

static void test_anim_no_storm() {
  std::cout << "the display is not written in a storm\n";
  homeScenario();
  for (int i = 0; i < 100; i++) {
    run(100);
    keepOnline();
  }
  // at most one picture per ~50 ms, and almost nothing on a still page
  size_t prints = w.printTimes.size();
  for (int i = 0; i < 50; i++) {
    run(100);
    keepOnline();
  }
  CHECK(busiestSecond(0) <= 40);
  CHECK(w.printTimes.size() - prints <= 5 * 2 * 16);  // 5 s of Home: far less than the 100 ms loop would send

  // Hotspot text is still: about one refresh per second
  resetWorld();
  w.settings.token.clear();
  boot();
  run(4000);
  prints = w.printTimes.size();
  run(10000);
  CHECK(w.printTimes.size() - prints <= 10 * 2 * (NOVA_ANIMATIONS ? 10 : 10));
  CHECK(busiestSecond(0) <= 40);
}

static void test_animations_flag() {
  std::cout << "animations on or off by the flag\n";
  homeScenario();
  tap(kA);
  tap(kA);
  run(2000);
  if (NOVA_ANIMATIONS) {
    CHECK(!w.glyphLog.empty());
  } else {
    CHECK(w.glyphLog.empty());
    CHECK(w.lcdOps.size() > 0);
    for (const std::string& op : w.lcdOps) CHECK(op[0] == 'p');
    for (const std::string& line : w.lcdLog) CHECK(!hasCustom(line));
    CHECK_EQ(w.lcdLog[0], "0:NOVA HUB v1.0");
  }
}

static void test_anim_lcd_absent() {
  std::cout << "display absent, unplugged and back\n";
  resetWorld();
  w.lcdPresent = false;
  boot();
  w.status.wifiConnected = true;
  w.status.serverOk = true;
  w.status.lastSyncOkMs = w.nowMs;
  const nova::SyncResponse reply = fixture();
  w.snapshot = reply.snapshot;
  w.haveSnapshot = true;
  w.snapshotVersion = 1;
  setClock(2026, 12, 23, 9, 30, 0);
  run(2000);
  tap(kB);  // the timer starts and stops on Home
  tap(kB);
  run(1000);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK(w.printTimes.empty());
  CHECK(w.glyphLog.empty());
  CHECK_EQ(w.events[0], "BOOT");

  // it appears: everything is drawn from scratch within a frame or two
  w.lcdPresent = true;
  run(250);
  keepOnline();
  CHECK(!w.printTimes.empty());
  CHECK(!shown(0).empty());
  if (NOVA_ANIMATIONS) CHECK(!w.glyphLog.empty());

  // it drops out in the middle of use and comes back: the pictures are sent again
  run(1500);
  w.lcdPresent = false;
  const size_t prints = w.printTimes.size();
  run(1500);
  CHECK_EQ(w.printTimes.size(), prints);
  w.glyphLog.clear();
  w.lcdPresent = true;
  run(250);
  CHECK(w.printTimes.size() > prints);
  CHECK(shown(0).size() <= 16u);
  if (NOVA_ANIMATIONS) CHECK(!w.glyphLog.empty());

  // an alarm still rings with no display at all
  resetWorld();
  w.lcdPresent = false;
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 58);
  run(3000);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(countPrefix(w.audio, "alarm "), 1);
}

// ---- LCD_MESSAGE, FIRMWARE_UPDATE and the rollback confirmation ----------------------------

static const char* const kGoodSha = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

static std::string rowText(int row) { return w.row[row]; }

static nova::Command lcdCmd(const char* id, const std::string& top, const std::string& bottom, int seconds = 8) {
  nova::Command c = cmd(id, nova::CommandType::LcdMessage);
  c.lcdTop = top;
  c.lcdBottom = bottom;
  c.lcdSeconds = seconds;
  return c;
}

static nova::Command otaCmd(const char* id, const std::string& version = "1.1", int size = 1400000,
                            const std::string& sha = kGoodSha) {
  nova::Command c = cmd(id, nova::CommandType::FirmwareUpdate);
  c.fwVersion = version;
  c.fwSize = size;
  c.fwSha256 = sha;
  return c;
}

// The newest FIRMWARE_UPDATE_FAILED reason, empty when there was none.
static std::string failedReason() {
  for (size_t i = w.events.size(); i > 0; i--) {
    if (w.events[i - 1] == "FIRMWARE_UPDATE_FAILED") return w.eventDetails[i - 1];
  }
  return "";
}

static void test_lcd_message() {
  std::cout << "LCD_MESSAGE\n";
  resetWorld();
  boot();
  run(300);
  w.commands.push_back(lcdCmd("m1", "HELLO", "FROM THE WEB", 5));
  run(50);
  CHECK_EQ(w.acks.back(), "m1");
  CHECK(app->noticeShowing());
  CHECK_EQ(app->noticeTop_, "HELLO");
  CHECK_EQ(app->noticeBottom_, "FROM THE WEB");
  CHECK_EQ(w.brightness, 100);
  CHECK(app->uiMode() == nova::UiMode::Notice);
  run(300);
  CHECK_EQ(w.row[0], "HELLO");
  CHECK_EQ(w.row[1], "FROM THE WEB");
  CHECK_EQ(w.brightness, 100);  // the periodic brightness update keeps it
  run(4000);                    // 4.4 s after it was taken
  CHECK(app->noticeShowing());
  CHECK_EQ(w.brightness, 100);
  run(1000);                    // 5.4 s
  CHECK(!app->noticeShowing());
  run(700);
  CHECK(w.brightness != 100);
  CHECK(w.row[0] != "HELLO");
  CHECK(app->uiMode() == nova::UiMode::Normal);

  // The newest message replaces the one on show, with its own time.
  w.commands.push_back(lcdCmd("m2", "FIRST", "ONE", 30));
  run(1000);
  CHECK_EQ(app->noticeTop_, "FIRST");
  w.commands.push_back(lcdCmd("m3", "SECOND", "TWO", 3));
  run(200);
  CHECK_EQ(app->noticeTop_, "SECOND");
  CHECK_EQ(app->noticeBottom_, "TWO");
  CHECK_EQ(w.row[0], "SECOND");
  run(2000);
  CHECK(app->noticeShowing());
  run(1500);
  CHECK(!app->noticeShowing());  // 3 s, not the 30 s of the first one

  // The time is 8 s when the command has none, 2 to 3600 s otherwise.
  nova::Command plain = lcdCmd("m4", "DEFAULT", "");
  w.commands.push_back(plain);
  run(100);
  CHECK(app->noticeEndMs_ - w.nowMs > 7500 && app->noticeEndMs_ - w.nowMs <= 8000);
  w.commands.push_back(lcdCmd("m5", "LONG", "", 5000));
  run(100);
  CHECK(app->noticeEndMs_ - w.nowMs > 3599500 && app->noticeEndMs_ - w.nowMs <= 3600000);
  w.commands.push_back(lcdCmd("m6", "SHORT", "", -3));
  run(100);
  CHECK(app->noticeEndMs_ - w.nowMs > 1500 && app->noticeEndMs_ - w.nowMs <= 2000);

  // Defensive clean-up: one row at most, printable ASCII only.
  w.commands.push_back(lcdCmd("m7", "0123456789ABCDEFGHIJKLMN", std::string("A\tB\n\x01") + "C", 5));
  run(100);
  CHECK_EQ(app->noticeTop_, "0123456789ABCDEF");
  CHECK_EQ(app->noticeBottom_, "A B  C");
  CHECK(app->noticeBottom_.size() <= 16);

  // Nothing to show: ignored, but acked. Nothing replaces the message that is on show.
  run(6000);
  CHECK(!app->noticeShowing());
  for (const char* id : {"e1", "e2", "e3"}) {
    nova::Command empty = id == std::string("e1") ? lcdCmd(id, "", "") : (id == std::string("e2") ? lcdCmd(id, "   ", "") : lcdCmd(id, "", "\t\n"));
    w.commands.push_back(empty);
    run(100);
    CHECK_EQ(w.acks.back(), id);
    CHECK(!app->noticeShowing());
  }
  w.commands.push_back(lcdCmd("m8", "KEEP", "ME", 20));
  run(100);
  w.commands.push_back(lcdCmd("e4", "", ""));
  run(100);
  CHECK_EQ(app->noticeTop_, "KEEP");
  CHECK(app->noticeShowing());
  CHECK_EQ(w.acks.back(), "e4");

  // The first press only puts the message away; the next one is the C button's "SYNCING..." notice.
  tap(kC);
  CHECK(!app->noticeShowing());
  CHECK_EQ(w.syncNows, 0);
  tap(kC);
  CHECK_EQ(app->noticeTop_, "SYNCING...");
  CHECK_EQ(w.syncNows, 1);
  run(300);
  CHECK(!app->lcdMessageOn_);
}

static void test_lcd_message_durations() {
  std::cout << "LCD_MESSAGE: long and short times\n";
  for (int seconds : {3600, 600}) {
    resetWorld();
    boot();
    run(300);
    w.commands.push_back(lcdCmd("l1", "LONG", "WAIT", seconds));
    run(100);
    CHECK(app->noticeShowing());
    CHECK(app->noticeEndMs_ - w.nowMs > static_cast<uint32_t>(seconds) * 1000u - 500u);
    CHECK(app->noticeEndMs_ - w.nowMs <= static_cast<uint32_t>(seconds) * 1000u);
    run((seconds - 10) * 1000u);
    CHECK(app->noticeShowing());
    CHECK(app->lcdMessageOn_);
    CHECK_EQ(w.brightness, 100);  // no idle dimming while it is for reading
    CHECK_EQ(app->noticeTop_, "LONG");
    run(15000);
    CHECK(!app->noticeShowing());
    CHECK(app->uiMode() == nova::UiMode::Normal);
  }

  // Beyond the limit it is 3600 s, below 2 it is 2 s.
  for (int seconds : {1, 0, -50, 2}) {
    resetWorld();
    boot();
    run(300);
    w.commands.push_back(lcdCmd("s1", "SHORT", "", seconds));
    run(100);
    CHECK(app->noticeEndMs_ - w.nowMs > 1500 && app->noticeEndMs_ - w.nowMs <= 2000);
    run(2000);
    CHECK(!app->noticeShowing());
  }
  resetWorld();
  boot();
  run(300);
  w.commands.push_back(lcdCmd("b1", "HUGE", "", 99999));
  run(100);
  CHECK(app->noticeEndMs_ - w.nowMs > 3599500 && app->noticeEndMs_ - w.nowMs <= 3600000);
}

// A message from the web app is on show when the press happens; nothing else may happen with that press.
static void checkPressDismissesMessage(const char* what, int pin, uint32_t holdMs) {
  std::cout << "LCD_MESSAGE: dismissed by " << what << "\n";
  resetWorld();
  boot();
  run(300);
  const nova::Page page = app->ui_.page();
  const size_t modeCalls = w.modeCalls.size();
  w.commands.push_back(lcdCmd("d1", "HELLO", "NOVA", 600));
  run(100);
  CHECK(app->noticeShowing());
  CHECK(app->lcdMessageOn_);
  hold(pin, holdMs);
  CHECK(!app->noticeShowing());
  CHECK(!app->lcdMessageOn_);
  CHECK(app->ui_.page() == page);
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK_EQ(w.syncNows, 0);
  CHECK_EQ(w.modeCalls.size(), modeCalls);
  CHECK(!app->pomodoro_.running());
  CHECK(app->uiMode() == nova::UiMode::Normal);
  CHECK(app->noticeTop_ != "SYNCING...");
  run(1000);
  CHECK(!app->noticeShowing());  // it does not come back
  CHECK(w.brightness != 100);

  // The press that put it away left nothing behind: the next one works as usual.
  tap(kC);
  CHECK_EQ(w.syncNows, 1);
  CHECK_EQ(app->noticeTop_, "SYNCING...");
  run(1200);
  tap(kA);
  CHECK(app->ui_.page() != page);
}

static void test_lcd_message_dismissed_by_press() {
  checkPressDismissesMessage("A", kA, 80);
  checkPressDismissesMessage("B", kB, 80);
  checkPressDismissesMessage("C", kC, 80);
  checkPressDismissesMessage("long A", kA, 1000);
  checkPressDismissesMessage("long B", kB, 1000);
  checkPressDismissesMessage("long C", kC, 1000);

  // Holding C on for 4 s: the long press puts the message away, the very long one must not open the hotspot.
  resetWorld();
  boot();
  run(300);
  const size_t modeCalls = w.modeCalls.size();
  w.commands.push_back(lcdCmd("d2", "HELLO", "NOVA", 600));
  run(100);
  hold(kC, 4000);
  CHECK(!app->noticeShowing());
  CHECK(app->mode_ == App::Mode::Normal);
  CHECK_EQ(w.modeCalls.size(), modeCalls);
  CHECK_EQ(w.syncNows, 0);
  run(2000);
  CHECK(app->mode_ == App::Mode::Normal);
  tap(kC);  // C works again afterwards
  CHECK_EQ(w.syncNows, 1);

  // A display that was dimmed by idle time: the press still only puts the message away.
  resetWorld();
  boot();
  run(70000);
  const nova::Page page = app->ui_.page();
  w.commands.push_back(lcdCmd("d3", "HELLO", "NOVA", 600));
  run(300);
  CHECK_EQ(w.brightness, 100);
  tap(kA);
  CHECK(!app->noticeShowing());
  CHECK(app->ui_.page() == page);
  run(700);
  CHECK(w.brightness != 100);
  tap(kA);
  CHECK(app->ui_.page() != page);

  // A message that ran out on its own is gone: the press is a normal one.
  resetWorld();
  boot();
  run(300);
  w.commands.push_back(lcdCmd("d4", "HELLO", "NOVA", 2));
  run(3000);
  CHECK(!app->noticeShowing());
  tap(kC);
  CHECK_EQ(w.syncNows, 1);

  // A newer message is put away like the first.
  resetWorld();
  boot();
  run(300);
  w.commands.push_back(lcdCmd("d5", "ONE", "", 600));
  run(100);
  w.commands.push_back(lcdCmd("d6", "TWO", "", 600));
  run(100);
  CHECK_EQ(app->noticeTop_, "TWO");
  tap(kB);
  CHECK(!app->noticeShowing());
  CHECK(!app->pomodoro_.running());
}

static void test_lcd_message_press_while_ringing() {
  std::cout << "LCD_MESSAGE: a press while an alarm rings belongs to the alarm\n";
  struct Case {
    const char* what;
    int pin;
    uint32_t ms;
    const char* event;
  };
  const Case cases[] = {{"A", kA, 80, "ALARM_DISMISSED"},      {"B", kB, 80, "ALARM_SNOOZED"},
                        {"C", kC, 80, "ALARM_DISMISSED"},      {"long A", kA, 1000, "ALARM_DISMISSED"},
                        {"long C", kC, 1000, "ALARM_DISMISSED"}};
  for (const Case& c : cases) {
    std::cout << "  " << c.what << "\n";
    resetWorld();
    boot();
    run(300);
    w.commands.push_back(lcdCmd("r1", "HELLO", "NOVA", 600));
    run(100);
    CHECK(app->lcdMessageOn_ && app->noticeShowing());
    nova::Command trigger = cmd("t1", nova::CommandType::AlarmTrigger);
    trigger.alarmId = "z";
    trigger.test = true;
    w.commands.push_back(trigger);
    run(300);
    CHECK(app->ringer_.ringing());
    CHECK(app->uiMode() == nova::UiMode::Ringing);
    hold(c.pin, c.ms);
    CHECK(!app->ringer_.ringing());  // the press did what the alarm wants, not what the message wants
    CHECK_EQ(count(w.events, c.event), 1);
    CHECK_EQ(w.syncNows, 0);
    if (c.event == std::string("ALARM_SNOOZED")) {
      CHECK_EQ(app->noticeTop_, "SNOOZED");
      CHECK(!app->lcdMessageOn_);
    } else {
      CHECK(app->lcdMessageOn_);  // the message was not what the press was for
    }
  }
}

static void test_lcd_message_replaced_by_notice() {
  std::cout << "LCD_MESSAGE: a new notice replaces the message\n";
  resetWorld();
  w.focus = 1;
  w.brk = 1;
  w.storedConfig.autoDimEnabled = false;
  w.storedConfig.soundClicks = false;
  boot();
  run(300);
  tap(kB);  // start the timer, then the message arrives
  CHECK(app->pomodoro_.running());
  w.commands.push_back(lcdCmd("n1", "HELLO", "NOVA", 3600));
  run(100);
  CHECK(app->lcdMessageOn_ && app->noticeShowing());
  run(61000);  // the focus phase ends
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Break);
  CHECK(!(app->lcdMessageOn_ && app->noticeShowing()));
  CHECK(app->noticeTop_ != "HELLO" || !app->noticeShowing());
  CHECK_EQ(w.row[0], "FOCUS DONE");
  run(3300);
  CHECK(!app->noticeShowing());
  CHECK(w.brightness != 100);
  tap(kC);  // an ordinary press: it syncs
  CHECK_EQ(w.syncNows, 1);
  CHECK_EQ(app->noticeTop_, "SYNCING...");
  CHECK(!app->lcdMessageOn_);
}

static void test_lcd_message_ignored() {
  std::cout << "LCD_MESSAGE ignored while ringing and in the setup modes\n";
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 56);
  run(6000);
  CHECK(app->ringer_.ringing());
  w.commands.push_back(lcdCmd("m1", "HELLO", "NOVA", 10));
  run(300);
  CHECK_EQ(w.acks.back(), "m1");
  CHECK(!app->noticeShowing());
  CHECK(app->uiMode() == nova::UiMode::Ringing);
  tap(kA);  // dismiss
  run(300);
  CHECK(!app->noticeShowing());  // it was not kept for later
  CHECK(app->noticeTop_ != "HELLO");

  // hotspot
  resetWorld();
  boot();
  run(1000);
  hold(kC, 3200);
  CHECK(app->mode_ == App::Mode::Hotspot);
  w.commands.push_back(lcdCmd("m2", "HELLO", "NOVA", 10));
  run(300);
  CHECK_EQ(w.acks.back(), "m2");
  CHECK(!app->noticeShowing());
  CHECK(app->uiMode() == nova::UiMode::Hotspot);

  // Bluetooth
  if (NOVA_BT_SPEAKER) {
    resetWorld();
    w.btBeginResult = true;
    boot();
    run(500);
    w.commands.push_back(cmd("bt", nova::CommandType::BluetoothMode));
    w.commands.back().enabled = true;
    run(300);
    CHECK(app->mode_ == App::Mode::Bluetooth);
    w.commands.push_back(lcdCmd("m3", "HELLO", "NOVA", 10));
    run(300);
    CHECK_EQ(w.acks.back(), "m3");
    CHECK(!app->noticeShowing());
    CHECK(app->uiMode() == nova::UiMode::Bluetooth);
  }
}

// Starts an update and runs until the (fake) download task is going.
static void startUpdate(const nova::Command& command) {
  w.commands.push_back(command);
  run(400);  // the app reads the network status every 250 ms
}

static void test_firmware_update_success() {
  std::cout << "FIRMWARE_UPDATE: success path\n";
  resetWorld();
  boot();
  setClock(2026, 12, 23, 12, 0, 0);
  run(500);
  startUpdate(otaCmd("u1"));

  CHECK_EQ(w.acks.back(), "u1");
  CHECK_EQ(w.events.size(), 2u);
  CHECK_EQ(w.events[1], "FIRMWARE_UPDATE_STARTED");
  CHECK_EQ(w.eventDetails[1], "");
  CHECK(w.syncPaused);
  CHECK_EQ(count(w.order, "pause"), 1);
  CHECK_EQ(w.otaCalls.size(), 2u);
  CHECK_EQ(w.otaCalls[0], "check");
  CHECK_EQ(w.otaCalls[1], "start 1.1 1400000 http://192.168.1.20:3000 tok");
  CHECK(app->otaStage_ == App::OtaStage::Running);
  CHECK_EQ(w.brightness, 100);
  CHECK_EQ(rowText(0), "UPDATING NOVA");
  CHECK_EQ(rowText(1), "[..........]  0%");

  // Progress is drawn with the plain display path.
  w.otaStatus.received = 700000;
  run(300);
  CHECK_EQ(rowText(0), "UPDATING NOVA");
  CHECK_EQ(rowText(1), "[#####.....] 50%");
  w.otaStatus.received = 1385000;
  run(300);
  CHECK_EQ(rowText(1), "[#########.] 98%");
  CHECK_EQ(w.brightness, 100);

  // Buttons do nothing meanwhile, and the other commands wait.
  const int page = static_cast<int>(app->ui_.page());
  tap(kA);
  tap(kB);
  tap(kC);
  CHECK_EQ(static_cast<int>(app->ui_.page()), page);
  CHECK_EQ(w.syncNows, 0);
  CHECK(app->noticeTop_ != "SYNCING...");
  w.commands.push_back(cmd("later", nova::CommandType::PomodoroStart));
  run(500);
  CHECK_EQ(count(w.acks, "later"), 0);
  w.commands.push_back(lcdCmd("msg", "NOT NOW", "", 5));
  run(500);
  CHECK(!app->noticeShowing());

  // Done: "UPDATE OK" for 1.5 s, then the restart.
  w.otaStatus.received = 1400000;
  const uint32_t doneMs = w.nowMs;
  w.otaStatus.state = OtaState::Done;
  run(100);
  CHECK_EQ(rowText(0), "UPDATE OK");
  CHECK_EQ(rowText(1), "RESTARTING...");
  CHECK_EQ(w.restarts, 0);
  run(1200);
  CHECK_EQ(w.restarts, 0);
  CHECK_EQ(rowText(0), "UPDATE OK");
  run(500);
  CHECK(w.restarts >= 1);
  CHECK(w.firstRestartMs - doneMs >= 1400 && w.firstRestartMs - doneMs <= 1700);
  CHECK(w.syncPaused);  // the sync stays quiet until the restart
  CHECK_EQ(count(w.events, "FIRMWARE_UPDATE_FAILED"), 0);
  CHECK_EQ(count(w.events, "FIRMWARE_UPDATE_STARTED"), 1);
}

static void test_firmware_update_failure() {
  std::cout << "FIRMWARE_UPDATE: failure path\n";
  resetWorld();
  boot();
  setClock(2026, 12, 23, 12, 0, 0);
  run(500);
  startUpdate(otaCmd("u1"));
  CHECK(app->otaStage_ == App::OtaStage::Running);
  w.otaStatus.received = 600000;
  run(200);

  w.otaStatus.state = OtaState::Failed;
  w.otaStatus.error = nova::OtaError::HashMismatch;
  w.otaStatus.errorText = "HASH MISMATCH";
  run(100);
  const uint32_t failedMs = w.nowMs;
  CHECK(app->otaStage_ == App::OtaStage::Idle);
  CHECK_EQ(failedReason(), "HASH MISMATCH");
  CHECK_EQ(w.events.back(), "FIRMWARE_UPDATE_FAILED");
  CHECK(!w.syncPaused);  // the sync is back at once
  CHECK_EQ(w.order.back(), "resume");
  CHECK_EQ(count(w.otaCalls, "reset"), 1);
  CHECK_EQ(w.restarts, 0);

  // The error shows for 4 s, then the normal screens are back, without a restart.
  CHECK_EQ(w.row[0], "UPDATE FAILED");
  CHECK_EQ(w.row[1], "HASH MISMATCH");
  CHECK(app->noticeShowing());
  run(3500);
  CHECK(app->noticeShowing());
  CHECK_EQ(w.row[0], "UPDATE FAILED");
  run(1000);
  CHECK(!app->noticeShowing());
  CHECK(w.nowMs - failedMs >= 4000);
  run(500);
  CHECK(w.row[0] != "UPDATE FAILED");
  CHECK(w.row[0] != "UPDATING NOVA");
  CHECK(app->uiMode() == nova::UiMode::Normal);
  CHECK_EQ(w.restarts, 0);

  // Commands work again, and another update may start.
  w.commands.push_back(cmd("again", nova::CommandType::PomodoroStart));
  run(300);
  CHECK_EQ(count(w.acks, "again"), 1);
  w.otaStatus = OtaStatus();
  startUpdate(otaCmd("u2", "1.2"));
  CHECK(app->otaStage_ == App::OtaStage::Running);
  CHECK_EQ(count(w.events, "FIRMWARE_UPDATE_STARTED"), 2);
  CHECK_EQ(count(w.otaCalls, "start 1.2 1400000 http://192.168.1.20:3000 tok"), 1);

  // The other reasons the download task gives.
  const std::pair<nova::OtaError, std::string> reasons[] = {
      {nova::OtaError::Download, "DOWNLOAD FAILED"}, {nova::OtaError::HttpStatus, "HTTP 404"},
      {nova::OtaError::SizeMismatch, "SIZE MISMATCH"}, {nova::OtaError::Timeout, "TIMEOUT"},
      {nova::OtaError::NoSpace, "NO SPACE"},          {nova::OtaError::Write, "WRITE FAILED"}};
  int n = 3;
  for (const auto& reason : reasons) {
    run(5000);
    w.otaStatus = OtaStatus();
    w.otaStatus.state = OtaState::Running;
    w.otaStatus.total = 1400000;
    if (app->otaStage_ == App::OtaStage::Idle) startUpdate(otaCmd(("u" + std::to_string(n++)).c_str()));
    w.otaStatus.state = OtaState::Failed;
    w.otaStatus.error = reason.first;
    w.otaStatus.errorText = reason.second;
    run(100);
    CHECK_EQ(failedReason(), reason.second);
    CHECK(app->otaStage_ == App::OtaStage::Idle);
    CHECK(!w.syncPaused);
    CHECK_EQ(w.row[1], reason.second);
  }
}

static void test_firmware_update_refused() {
  std::cout << "FIRMWARE_UPDATE: refusals\n";

  // An alarm rings.
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 56);
  run(6000);
  CHECK(app->ringer_.ringing());
  startUpdate(otaCmd("u1"));
  CHECK_EQ(w.acks.back(), "u1");
  CHECK_EQ(failedReason(), "ALARM RINGING");
  CHECK_EQ(count(w.events, "FIRMWARE_UPDATE_STARTED"), 0);
  CHECK(!w.syncPaused);
  CHECK_EQ(count(w.order, "pause"), 0);
  CHECK_EQ(w.otaCalls.size(), 0u);
  CHECK(app->ringer_.ringing());
  CHECK(app->otaStage_ == App::OtaStage::Idle);

  // Snoozing counts as due soon.
  tap(kB);
  CHECK(app->ringer_.snoozing());
  startUpdate(otaCmd("u2"));
  CHECK_EQ(failedReason(), "ALARM SOON");
  CHECK_EQ(w.otaCalls.size(), 0u);

  // An alarm is due within 3 minutes, also in its own minute; a later one does not matter.
  const struct {
    int h, m, s;
    bool refused;
  } times[] = {{6, 56, 30, false}, {6, 57, 0, true}, {6, 58, 0, true}, {6, 59, 40, true}, {7, 30, 0, false}};
  for (const auto& t : times) {
    resetWorld();
    w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
    boot();
    setClock(2026, 12, 23, t.h, t.m, t.s);
    run(400);
    w.otaCalls.clear();
    const size_t before = w.events.size();
    startUpdate(otaCmd("u3"));
    if (t.refused) {
      CHECK_EQ(failedReason(), "ALARM SOON");
      CHECK_EQ(count(w.events, "FIRMWARE_UPDATE_STARTED"), 0);
      CHECK(!w.syncPaused);
    } else {
      CHECK_EQ(failedReason(), "");
      CHECK(app->otaStage_ != App::OtaStage::Idle);
      CHECK(w.events.size() > before);
    }
  }

  // A disabled alarm does not count.
  resetWorld();
  nova::AlarmItem off = makeAlarm("a1", "WORK", 12, 1);
  off.enabled = false;
  w.storedAlarms = {off};
  boot();
  setClock(2026, 12, 23, 12, 0, 0);
  run(400);
  startUpdate(otaCmd("u4"));
  CHECK_EQ(failedReason(), "");
  CHECK(app->otaStage_ == App::OtaStage::Running);

  // Bad commands.
  struct Bad {
    nova::Command command;
    const char* reason;
  };
  const Bad bad[] = {
      {otaCmd("b1", "", 1400000), "BAD COMMAND"},
      {otaCmd("b2", "1.1", -1), "BAD COMMAND"},
      {otaCmd("b3", "1.1", 1400000, ""), "BAD COMMAND"},
      {otaCmd("b4", "1.1", 1400000, "xyz"), "BAD HASH"},
      {otaCmd("b5", "1.1", 1400000, std::string(64, 'g')), "BAD HASH"},
      {otaCmd("b6", "1.1", 5 * 1024 * 1024), "BAD SIZE"},
      {otaCmd("b7", "1.1", 100), "BAD SIZE"},
  };
  for (const Bad& b : bad) {
    resetWorld();
    boot();
    run(300);
    startUpdate(b.command);
    CHECK_EQ(w.acks.back(), b.command.id);
    CHECK_EQ(failedReason(), b.reason);
    CHECK_EQ(count(w.events, "FIRMWARE_UPDATE_STARTED"), 0);
    CHECK_EQ(w.otaCalls.size(), 0u);  // nothing was even looked at
    CHECK(!w.syncPaused);
  }

  // No second app partition, or too small a one: the same quick refusal, no STARTED event.
  for (const auto& pair : {std::make_pair(nova::OtaError::NoSlot, "NO OTA SLOT"), std::make_pair(nova::OtaError::NoSpace, "NO SPACE"),
                           std::make_pair(nova::OtaError::NoClock, "NO CLOCK"), std::make_pair(nova::OtaError::NoServer, "NO SERVER")}) {
    resetWorld();
    w.otaCheckResult = pair.first;
    boot();
    run(300);
    startUpdate(otaCmd("u5"));
    CHECK_EQ(failedReason(), pair.second);
    CHECK_EQ(count(w.events, "FIRMWARE_UPDATE_STARTED"), 0);
    CHECK_EQ(count(w.otaCalls, "check"), 1);
    CHECK_EQ(count(w.otaCalls, "cancel"), 0);
    CHECK(!w.syncPaused);
    CHECK(app->otaStage_ == App::OtaStage::Idle);
  }

  // In the hotspot or Bluetooth mode the Wi-Fi is not the Nova's own.
  resetWorld();
  boot();
  run(500);
  hold(kC, 3200);
  CHECK(app->mode_ == App::Mode::Hotspot);
  startUpdate(otaCmd("u6"));
  CHECK_EQ(failedReason(), "BUSY");
  CHECK_EQ(count(w.events, "FIRMWARE_UPDATE_STARTED"), 0);
  CHECK(app->mode_ == App::Mode::Hotspot);

  // The download task cannot start after all.
  resetWorld();
  w.otaStartResult = nova::OtaError::NoMemory;
  boot();
  run(300);
  startUpdate(otaCmd("u7"));
  CHECK_EQ(failedReason(), "NO MEMORY");
  CHECK_EQ(count(w.events, "FIRMWARE_UPDATE_STARTED"), 1);  // it was announced, so the failure follows
  CHECK(!w.syncPaused);
  CHECK_EQ(w.order.back(), "resume");
  CHECK(app->otaStage_ == App::OtaStage::Idle);
}

static void test_firmware_update_waits_for_network() {
  std::cout << "FIRMWARE_UPDATE: waits for the network task to be quiet\n";
  resetWorld();
  w.autoQuiet = false;
  boot();
  run(300);
  startUpdate(otaCmd("u1"));
  CHECK(app->otaStage_ == App::OtaStage::Waiting);
  CHECK(w.syncPaused);
  CHECK_EQ(count(w.otaCalls, "start 1.1 1400000 http://192.168.1.20:3000 tok"), 0);
  CHECK_EQ(rowText(0), "UPDATING NOVA");  // the screen is up from the first moment
  CHECK_EQ(rowText(1), "[..........]  0%");
  CHECK_EQ(w.brightness, 100);
  run(5000);
  CHECK(app->otaStage_ == App::OtaStage::Waiting);
  w.status.syncQuiet = true;  // the network task is done with its last report
  run(500);
  CHECK(app->otaStage_ == App::OtaStage::Running);
  CHECK_EQ(count(w.otaCalls, "start 1.1 1400000 http://192.168.1.20:3000 tok"), 1);

  // A network task that never reports quiet does not block the update for ever.
  resetWorld();
  w.autoQuiet = false;
  boot();
  run(300);
  startUpdate(otaCmd("u2"));
  run(10000);
  CHECK(app->otaStage_ == App::OtaStage::Waiting);
  run(3000);
  CHECK(app->otaStage_ == App::OtaStage::Running);
}

static void test_firmware_update_alarm_wins() {
  std::cout << "FIRMWARE_UPDATE: an alarm that rings during the download cancels it\n";
  resetWorld();
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 40, 0);
  run(400);
  startUpdate(otaCmd("u1"));
  CHECK(app->otaStage_ == App::OtaStage::Running);
  w.otaStatus.received = 300000;
  run(200);
  setClock(2026, 12, 23, 6, 59, 58);  // the clock was corrected: the alarm is due now
  run(5000);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(count(w.otaCalls, "cancel"), 1);
  CHECK(app->otaStage_ == App::OtaStage::Idle);
  CHECK_EQ(failedReason(), "ALARM RINGING");
  CHECK(!w.syncPaused);
  CHECK_EQ(count(w.audio, "alarm bell ramp=10 vol=85"), 1);
  CHECK(app->uiMode() == nova::UiMode::Ringing);
  CHECK_EQ(w.restarts, 0);
  tap(kB);  // the ringing alarm answers the buttons
  CHECK(app->ringer_.snoozing());

  // While it waits for the network task the same happens.
  resetWorld();
  w.autoQuiet = false;
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 40, 0);
  run(400);
  startUpdate(otaCmd("u2"));
  CHECK(app->otaStage_ == App::OtaStage::Waiting);
  setClock(2026, 12, 23, 6, 59, 58);
  run(4000);
  CHECK(app->ringer_.ringing());
  CHECK(app->otaStage_ == App::OtaStage::Idle);
  CHECK_EQ(failedReason(), "ALARM RINGING");
  CHECK_EQ(count(w.otaCalls, "start 1.1 1400000 http://192.168.1.20:3000 tok"), 0);
}

static void test_image_confirmation() {
  std::cout << "a new firmware is confirmed after a good sync (or without a server)\n";
  // A server is set up and answers: confirmed at the first good sync, not before.
  resetWorld();
  w.status.configured = true;
  boot();
  run(30000);
  CHECK_EQ(w.confirms, 0);
  w.status.lastSyncOkMs = w.nowMs;
  run(1000);
  CHECK_EQ(w.confirms, 1);
  run(10 * 60 * 1000);
  CHECK_EQ(w.confirms, 1);  // once

  // Nothing is set up: confirmed after 60 s.
  resetWorld();
  w.status.configured = false;
  boot();
  run(50000);
  CHECK_EQ(w.confirms, 0);
  run(15000);
  CHECK_EQ(w.confirms, 1);

  // A server is set up but cannot be reached: it did run for 10 minutes without a crash.
  resetWorld();
  w.status.configured = true;
  boot();
  run(5 * 60 * 1000);
  CHECK_EQ(w.confirms, 0);
  run(5 * 60 * 1000 + 5000);
  CHECK_EQ(w.confirms, 1);
}

// ---- Sounds besides the alarms: clicks, message ping, meeting reminder, focus noise ---------------------------

static void bootQuiet() {
  w.storedConfig.autoDimEnabled = false;  // otherwise the first press after a quiet minute only wakes the display
  boot();
  run(300);
}

static void test_sounds_clicks() {
  std::cout << "sounds: button clicks\n";
  resetWorld();
  bootQuiet();
  tap(kA);
  tap(kB);
  tap(kC);
  CHECK_EQ(count(w.audio, "once click-a vol=40"), 1);
  CHECK_EQ(count(w.audio, "once click-b vol=40"), 1);
  CHECK_EQ(count(w.audio, "once click-c vol=40"), 1);
  hold(kA, 800);  // a long press confirms instead
  CHECK_EQ(count(w.audio, "once confirm vol=40"), 1);

  // The alarm volume limit also caps the clicks.
  resetWorld();
  w.storedConfig.maxVolumePct = 20;
  w.storedConfig.soundVolumePct = 60;
  bootQuiet();
  tap(kA);
  CHECK_EQ(count(w.audio, "once click-a vol=20"), 1);

  // Each switch turns them off.
  resetWorld();
  w.storedConfig.soundClicks = false;
  bootQuiet();
  tap(kA);
  tap(kB);
  CHECK_EQ(countPrefix(w.audio, "once"), 0);
  resetWorld();
  w.storedConfig.soundEnabled = false;
  bootQuiet();
  tap(kA);
  tap(kC);
  CHECK_EQ(countPrefix(w.audio, "once"), 0);

  // A press that only wakes the dimmed display does nothing, so it does not click either.
  resetWorld();
  w.storedConfig.autoDimEnabled = true;
  w.storedConfig.idleDimSeconds = 10;
  boot();
  run(30000);
  tap(kA);
  CHECK_EQ(countPrefix(w.audio, "once"), 0);
  tap(kA);
  CHECK_EQ(count(w.audio, "once click-a vol=40"), 1);
}

static void test_sounds_message() {
  std::cout << "sounds: message ping\n";
  resetWorld();
  bootQuiet();
  w.commands.push_back(lcdCmd("m1", "HELLO", "THERE", 5));
  run(100);
  CHECK_EQ(w.acks.back(), "m1");
  CHECK_EQ(count(w.audio, "once ping vol=40"), 1);

  resetWorld();
  w.storedConfig.soundMessages = false;
  bootQuiet();
  w.commands.push_back(lcdCmd("m1", "HELLO", "THERE", 5));
  run(100);
  CHECK_EQ(w.acks.back(), "m1");
  CHECK_EQ(countPrefix(w.audio, "once"), 0);

  resetWorld();
  w.storedConfig.soundEnabled = false;
  bootQuiet();
  w.commands.push_back(lcdCmd("m1", "HELLO", "THERE", 5));
  run(100);
  CHECK_EQ(countPrefix(w.audio, "once"), 0);
}

// The fixture's snapshot is for 2026-12-23, with its own events replaced by these.
static void giveMeetings() {
  nova::SyncResponse reply = fixture();
  w.snapshot = reply.snapshot;
  nova::EventItem holiday;
  holiday.allDay = true;
  holiday.title = "HOLIDAY";
  nova::EventItem standup;
  standup.startMin = 10 * 60;
  standup.endMin = 10 * 60 + 30;
  standup.title = "STANDUP";
  w.snapshot.events = {holiday, standup};
  w.snapshot.hasUtcOffset = false;  // the test sets the clock as the local time
  w.haveSnapshot = true;
  w.snapshotVersion = 1;
}

static void test_sounds_reminder() {
  std::cout << "sounds: meeting reminder\n";
  resetWorld();
  bootQuiet();
  giveMeetings();
  setClock(2026, 12, 23, 9, 53, 0);
  run(8000);
  CHECK_EQ(countPrefix(w.audio, "once"), 0);  // 7 minutes away, the reminder is 5 minutes ahead
  setClock(2026, 12, 23, 9, 55, 0);
  run(5200);
  CHECK_EQ(count(w.audio, "once reminder vol=40"), 1);
  CHECK_EQ(w.row[0], "IN 5 MIN");
  CHECK_EQ(w.row[1], "STANDUP");
  run(240000);  // once only, also when the same schedule comes again
  w.snapshotVersion = 2;
  run(8000);
  CHECK_EQ(count(w.audio, "once reminder vol=40"), 1);

  // The lead time is a setting.
  resetWorld();
  w.storedConfig.reminderLeadMinutes = 10;
  bootQuiet();
  giveMeetings();
  w.snapshot.config.reminderLeadMinutes = 10;
  setClock(2026, 12, 23, 9, 50, 0);
  run(5200);
  CHECK_EQ(count(w.audio, "once reminder vol=40"), 1);
  CHECK_EQ(w.row[0], "IN 10 MIN");

  // Off: no sound and no note.
  resetWorld();
  bootQuiet();
  giveMeetings();
  w.snapshot.config.soundReminders = false;
  setClock(2026, 12, 23, 9, 56, 0);
  run(8000);
  CHECK_EQ(countPrefix(w.audio, "once"), 0);
  CHECK(w.row[0] != "IN 4 MIN");

  // Muted: the note on the screen stays, the sound does not.
  resetWorld();
  bootQuiet();
  giveMeetings();
  w.snapshot.config.soundEnabled = false;
  setClock(2026, 12, 23, 9, 56, 0);
  run(5200);
  CHECK_EQ(countPrefix(w.audio, "once"), 0);
  CHECK_EQ(w.row[0], "IN 4 MIN");

  // A schedule from another day is not announced.
  resetWorld();
  bootQuiet();
  giveMeetings();
  setClock(2026, 12, 24, 9, 56, 0);
  run(8000);
  CHECK_EQ(countPrefix(w.audio, "once"), 0);

  // Nothing over a ringing alarm.
  resetWorld();
  bootQuiet();
  giveMeetings();
  w.snapshot.alarms.clear();
  w.snapshot.alarms.push_back(makeAlarm("a1", "Wake up", 9, 50));
  setClock(2026, 12, 23, 9, 49, 55);
  run(8000);
  CHECK(app->ringer_.ringing());
  setClock(2026, 12, 23, 9, 55, 0);
  run(8000);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(countPrefix(w.audio, "once"), 0);
}

static void test_sounds_focus_noise() {
  std::cout << "sounds: focus noise\n";
  resetWorld();
  w.storedConfig.soundClicks = false;
  bootQuiet();
  CHECK_EQ(count(w.audio, "noise 30"), 0);
  tap(kB);  // start the focus timer
  run(200);
  CHECK(app->pomodoro_.running());
  CHECK_EQ(count(w.audio, "noise 30"), 1);
  tap(kB);  // pause
  run(200);
  CHECK_EQ(w.audio.back(), "noise 0");
  tap(kB);
  run(200);
  CHECK_EQ(w.audio.back(), "noise 30");

  // An alarm takes over the speaker, and the noise comes back after it.
  nova::Command trigger = cmd("t1", nova::CommandType::AlarmTrigger);
  trigger.alarmId = "z";
  trigger.test = true;
  w.commands.push_back(trigger);
  run(300);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(countPrefix(w.audio, "alarm "), 1);
  CHECK_EQ(count(w.audio, "noise 0"), 2);
  hold(kA, 80);
  run(300);
  CHECK(!app->ringer_.ringing());
  CHECK_EQ(w.audio.back(), "noise 30");

  // A break is quiet.
  resetWorld();
  w.focus = 1;
  w.brk = 1;
  w.storedConfig.soundClicks = false;
  bootQuiet();
  tap(kB);
  run(61000);
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Break);
  CHECK_EQ(count(w.audio, "noise 0"), 1);
  CHECK_EQ(count(w.audio, "once chime vol=70"), 1);

  // Level and switches.
  resetWorld();
  w.storedConfig.soundClicks = false;
  w.storedConfig.focusVolumePct = 55;
  bootQuiet();
  tap(kB);
  run(200);
  CHECK_EQ(count(w.audio, "noise 55"), 1);
  resetWorld();
  w.storedConfig.soundClicks = false;
  w.storedConfig.soundFocus = false;
  bootQuiet();
  tap(kB);
  run(200);
  CHECK(app->pomodoro_.running());
  CHECK_EQ(countPrefix(w.audio, "noise"), 0);
  resetWorld();
  w.storedConfig.soundClicks = false;
  w.storedConfig.soundEnabled = false;
  bootQuiet();
  tap(kB);
  run(200);
  CHECK_EQ(countPrefix(w.audio, "noise"), 0);

  // The timer-end chime is muted too.
  resetWorld();
  w.focus = 1;
  w.storedConfig.soundEnabled = false;
  bootQuiet();
  tap(kB);
  run(61000);
  CHECK_EQ(countPrefix(w.audio, "once"), 0);
  CHECK_EQ(count(w.events, "POMODORO_PHASE_DONE"), 1);
}

static void test_sounds_timer_switch() {
  std::cout << "sounds: timer-end chime switch\n";
  // On by default: sound is on, so the chime plays.
  resetWorld();
  w.focus = 1;
  w.brk = 1;
  bootQuiet();
  CHECK(app->config_.soundTimer);
  tap(kB);
  run(61000);
  CHECK_EQ(count(w.audio, "once chime vol=70"), 1);
  CHECK_EQ(count(w.events, "POMODORO_PHASE_DONE"), 1);

  // Off with the sound on: no chime for the focus or the break end, but everything else goes on.
  resetWorld();
  w.focus = 1;
  w.brk = 1;
  w.storedConfig.soundTimer = false;
  bootQuiet();
  CHECK(app->config_.soundEnabled);
  CHECK(!app->config_.soundTimer);
  tap(kB);
  run(200);
  CHECK_EQ(count(w.audio, "noise 30"), 1);  // the focus noise is its own switch
  run(60800);
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Break);
  CHECK_EQ(countPrefix(w.audio, "once chime"), 0);
  CHECK_EQ(count(w.events, "POMODORO_PHASE_DONE"), 1);
  CHECK(app->ui_.page() == nova::Page::Timer);
  CHECK_EQ(w.row[0], "FOCUS DONE");
  CHECK_EQ(count(w.audio, "once click-b vol=40"), 1);  // button clicks are its own switch too
  tap(kB);
  run(61000);
  CHECK(app->pomodoro_.phase() == nova::Pomodoro::Phase::Focus);
  CHECK_EQ(countPrefix(w.audio, "once chime"), 0);
  CHECK_EQ(count(w.events, "POMODORO_PHASE_DONE"), 2);
  CHECK_EQ(w.row[0], "BREAK DONE");

  // Switched off by the server while the timer runs.
  resetWorld();
  w.focus = 1;
  bootQuiet();
  tap(kB);
  giveMeetings();
  w.snapshot.focusMinutes = 1;  // the snapshot carries the timer lengths too
  w.snapshot.breakMinutes = w.brk;
  w.snapshot.config.soundTimer = false;
  run(61000);
  CHECK(!app->config_.soundTimer);
  CHECK_EQ(countPrefix(w.audio, "once chime"), 0);
  CHECK_EQ(count(w.events, "POMODORO_PHASE_DONE"), 1);

  // Off does not silence an alarm, a test alarm, or the alarm that rings with the timer.
  resetWorld();
  w.storedConfig.soundTimer = false;
  w.storedAlarms = {makeAlarm("a1", "WORK", 7, 0)};
  boot();
  setClock(2026, 12, 23, 6, 59, 56);
  run(6000);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(countPrefix(w.audio, "alarm "), 1);

  resetWorld();
  w.storedConfig.soundTimer = false;
  bootQuiet();
  nova::Command trigger = cmd("t1", nova::CommandType::AlarmTrigger);
  trigger.alarmId = "z";
  trigger.test = true;
  w.commands.push_back(trigger);
  run(300);
  CHECK(app->ringer_.ringing());
  CHECK_EQ(countPrefix(w.audio, "alarm "), 1);

  // The timer ends while an alarm rings: nothing replaces the alarm, with the switch on or off.
  for (bool timerSound : {true, false}) {
    resetWorld();
    w.focus = 1;
    w.storedConfig.soundTimer = timerSound;
    bootQuiet();
    tap(kB);
    run(30000);
    w.commands.push_back(trigger);
    run(100);
    CHECK(app->ringer_.ringing());
    run(32000);
    CHECK(app->ringer_.ringing());
    CHECK_EQ(countPrefix(w.audio, "once chime"), 0);
    CHECK_EQ(countPrefix(w.audio, "alarm "), 1);
  }

  // Sound off wins over the switch.
  resetWorld();
  w.focus = 1;
  w.storedConfig.soundEnabled = false;
  w.storedConfig.soundTimer = true;
  bootQuiet();
  tap(kB);
  run(61000);
  CHECK_EQ(countPrefix(w.audio, "once"), 0);
  CHECK_EQ(count(w.events, "POMODORO_PHASE_DONE"), 1);
}

int main(int argc, char** argv) {
  std::cout << std::unitbuf;  // a crash must not swallow the output so far
  if (argc > 1) g_startMs = static_cast<uint32_t>(std::stoull(argv[1]));
  test_boot_normal();
  test_missing_lcd();
  test_first_setup_hotspot();
  test_boot_hold_c();
  test_hotspot_by_very_long();
  test_alarm_flow();
  test_alarm_dismiss_variants();
  test_server_dismiss();
  test_wake_only();
  test_buttons_normal();
  test_commands_fixture();
  test_hotspot_command();
  test_hotspot_command_without_setup();
  test_wifi_commands();
  test_pomodoro_commands();
  test_pomodoro_end();
  test_snapshot();
  test_saved_data_used_before_snapshot();
  test_status_online();
  test_bluetooth();
  test_brightness();
  test_display_offline_marker();
  test_two_alarms_same_minute();
  test_alarm_in_hotspot();
  test_invalid_clock();
  test_long_idle();
  test_trigger_known_alarm();
  test_late_server_dismiss();
  test_ack_before_radio_commands();
  test_failed_setup();
  test_wifi_profiles_merge();
  test_stale_snapshot();
  test_hotspot_password();
  test_shared_hotspot_password();
  test_snooze();
  test_catch_up();
  test_second_alarm_replaces();
  test_anim_splash();
  test_anim_glyphs_before_print();
  test_anim_transition();
  test_anim_celebration();
  test_anim_no_storm();
  test_animations_flag();
  test_anim_lcd_absent();
  test_lcd_message();
  test_lcd_message_durations();
  test_lcd_message_dismissed_by_press();
  test_lcd_message_press_while_ringing();
  test_lcd_message_replaced_by_notice();
  test_lcd_message_ignored();
  test_firmware_update_success();
  test_firmware_update_failure();
  test_firmware_update_refused();
  test_firmware_update_waits_for_network();
  test_firmware_update_alarm_wins();
  test_image_confirmation();
  test_sounds_clicks();
  test_sounds_message();
  test_sounds_reminder();
  test_sounds_focus_noise();
  test_sounds_timer_switch();
  checkDisplayRules();
  std::cout << g_checks << " checks, " << g_failed << " failed\n";
  return g_failed == 0 ? 0 : 1;
}
