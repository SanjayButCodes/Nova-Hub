// Records what the real Ui + Animator put on the 16x2 display in fixed scenarios, so the web preview
// (src/utils/lcdAnim.ts) can be compared with it frame by frame (src/utils/lcdAnim.test.ts).
//
// Build and regenerate the golden file (run from firmware/nova/test; never edit lcd_golden.json by hand):
//   c++ -std=c++17 -Wall -Wextra -Wno-unused-parameter -I.. -I"$HOME/Study/Arduino/libraries/ArduinoJson/src" dump_frames.cpp ../nova_core.cpp ../nova_json.cpp ../nova_tone.cpp ../nova_ui.cpp ../nova_anim.cpp -o /tmp/dump_frames && /tmp/dump_frames fixtures/lcd_golden.json
//
// Not named test_*.cpp, so test/run_tests.sh does not pick it up.
//
// File format: {"snapshots": [...], "scenarios": [{"name", "steps": [...]}]}. A step is one of
//   reset / touch / nextPage / previousPage / nextItem / startBriefing {t}, gotoPage {t, page}
//   view   {only the UiView fields that changed; "snapshot" is an index into "snapshots", -1 for none}
//   frame  {t, ui: {the plain Ui frame}, top, bottom, used, glyphs, busy, nextMs}
//   bootSplash {elapsed, frame fields}: what App::drawSplash draws that long after power-on
// Rows are strings of 16 characters; the custom characters 1-7 are written as \u0001 to \u0007.
#include <algorithm>
#include <cstdint>
#include <cstdio>
#include <deque>
#include <fstream>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

#include "../config.h"
#include "../nova_anim.h"
#include "../nova_core.h"
#include "../nova_ui.h"

using namespace nova;

namespace {

// ---- JSON writing ----------------------------------------------------------------------

std::string quote(const std::string& s) {
  std::string out = "\"";
  for (unsigned char c : s) {
    if (c == '"') out += "\\\"";
    else if (c == '\\') out += "\\\\";
    else if (c < 0x20) {
      char buf[8];
      std::snprintf(buf, sizeof buf, "\\u%04x", c);
      out += buf;
    } else out += static_cast<char>(c);
  }
  return out + "\"";
}

std::string boolText(bool b) { return b ? "true" : "false"; }

std::string stringList(const std::vector<std::string>& items) {
  std::string out = "[";
  for (size_t i = 0; i < items.size(); i++) out += (i ? "," : "") + quote(items[i]);
  return out + "]";
}

std::string snapshotJson(const Snapshot& s) {
  std::string out = "{\"googleLinked\":" + boolText(s.googleLinked) + ",\"events\":[";
  for (size_t i = 0; i < s.events.size(); i++) {
    const EventItem& e = s.events[i];
    out += (i ? "," : "") + std::string("{\"startMin\":") + std::to_string(e.startMin) + ",\"endMin\":" + std::to_string(e.endMin) +
           ",\"title\":" + quote(e.title) + ",\"allDay\":" + boolText(e.allDay) + "}";
  }
  out += "],\"tasksOpen\":" + std::to_string(s.tasksOpen) + ",\"topTasks\":" + stringList(s.topTasks) +
         ",\"habitsDone\":" + std::to_string(s.habitsDone) + ",\"habitsTotal\":" + std::to_string(s.habitsTotal) +
         ",\"habitsTodo\":" + stringList(s.habitsTodo);
  const WeatherInfo& w = s.weather;
  out += ",\"weather\":{\"valid\":" + boolText(w.valid) + ",\"tempC\":" + std::to_string(w.tempC) + ",\"highC\":" + std::to_string(w.highC) +
         ",\"lowC\":" + std::to_string(w.lowC) + ",\"windKmh\":" + std::to_string(w.windKmh) + ",\"hasFeelsLike\":" + boolText(w.hasFeelsLike) +
         ",\"feelsLikeC\":" + std::to_string(w.feelsLikeC) + ",\"hasRain\":" + boolText(w.hasRain) + ",\"rainPct\":" + std::to_string(w.rainPct) +
         ",\"condition\":" + quote(w.condition) + ",\"location\":" + quote(w.location) + "},\"briefing\":" + quote(s.briefing) + ",\"alarms\":[";
  for (size_t i = 0; i < s.alarms.size(); i++) {
    const AlarmItem& a = s.alarms[i];
    out += (i ? "," : "") + std::string("{\"label\":") + quote(a.label) + ",\"hour\":" + std::to_string(a.hour) +
           ",\"minute\":" + std::to_string(a.minute) + ",\"enabled\":" + boolText(a.enabled) + "}";
  }
  return out + "]}";
}

const char* modeName(UiMode m) {
  switch (m) {
    case UiMode::Normal: return "normal";
    case UiMode::Ringing: return "ringing";
    case UiMode::Hotspot: return "hotspot";
    case UiMode::Bluetooth: return "bluetooth";
    case UiMode::Notice: return "notice";
  }
  return "normal";
}

const char* pageName(Page p) {
  switch (p) {
    case Page::Home: return "home";
    case Page::Schedule: return "schedule";
    case Page::Weather: return "weather";
    case Page::Tasks: return "tasks";
    case Page::Habits: return "habits";
    case Page::Timer: return "timer";
    case Page::Alarm: return "alarm";
    case Page::Brief: return "brief";
    case Page::Status: return "status";
  }
  return "home";
}

// ---- Data ---------------------------------------------------------------------------------

std::deque<Snapshot> g_snapshots;  // stable addresses: the views point into it

int addSnapshot(const Snapshot& s) {
  g_snapshots.push_back(s);
  return static_cast<int>(g_snapshots.size()) - 1;
}

Snapshot makeSnap(const std::string& condition = "Clear sky") {
  Snapshot s;
  s.googleLinked = true;
  s.weather.valid = true;
  s.weather.tempC = 24;
  s.weather.highC = 28;
  s.weather.lowC = 17;
  s.weather.windKmh = 9;
  s.weather.hasFeelsLike = true;
  s.weather.feelsLikeC = 26;
  s.weather.hasRain = true;
  s.weather.rainPct = 30;
  s.weather.condition = condition;
  s.weather.location = "Kolkata";
  EventItem standup;
  standup.startMin = 10 * 60;
  standup.endMin = 11 * 60;
  standup.title = "Standup";
  s.events.push_back(standup);
  EventItem review;
  review.startMin = 14 * 60;
  review.endMin = 15 * 60 + 30;
  review.title = "Design review with the whole team";
  s.events.push_back(review);
  s.tasksOpen = 2;
  s.topTasks = {"Pay bills", "Call mum"};
  s.habitsDone = 1;
  s.habitsTotal = 3;
  s.habitsTodo = {"Read", "Run"};
  AlarmItem alarm;
  alarm.label = "Work";
  alarm.hour = 7;
  alarm.minute = 30;
  s.alarms.push_back(alarm);
  s.briefing = "Good morning. Two meetings today and rain later. Take an umbrella.";
  return s;
}

// ---- The recorder -------------------------------------------------------------------------

using Fields = std::vector<std::pair<std::string, std::string>>;

Fields viewFields(const UiView& v, int snapshotIndex) {
  return {
      {"mode", quote(modeName(v.mode))},
      {"snapshot", std::to_string(snapshotIndex)},
      {"now", "{\"year\":" + std::to_string(v.now.year) + ",\"month\":" + std::to_string(v.now.month) + ",\"day\":" + std::to_string(v.now.day) +
                  ",\"hour\":" + std::to_string(v.now.hour) + ",\"minute\":" + std::to_string(v.now.minute) +
                  ",\"second\":" + std::to_string(v.now.second) + "}"},
      {"clockValid", boolText(v.clockValid)},
      {"online", boolText(v.online)},
      {"wifiConnected", boolText(v.wifiConnected)},
      {"ssid", quote(v.ssid)},
      {"ip", quote(v.ip)},
      {"rssi", std::to_string(v.rssi)},
      {"secondsSinceSync", std::to_string(v.secondsSinceSync)},
      {"authFailed", boolText(v.authFailed)},
      {"lastError", quote(v.lastError)},
      {"pomodoroPhase", quote(v.pomodoroPhase == Pomodoro::Phase::Focus ? "focus" : "break")},
      {"pomodoroRunning", boolText(v.pomodoroRunning)},
      {"pomodoroInProgress", boolText(v.pomodoroInProgress)},
      {"pomodoroRemaining", std::to_string(v.pomodoroRemaining)},
      {"pomodoroTotal", std::to_string(v.pomodoroTotal)},
      {"ringLabel", quote(v.ringLabel)},
      {"hotspotSsid", quote(v.hotspotSsid)},
      {"hotspotPassword", quote(v.hotspotPassword)},
      {"btAvailable", boolText(v.btAvailable)},
      {"btConnected", boolText(v.btConnected)},
      {"btName", quote(v.btName)},
      {"noticeTop", quote(v.noticeTop)},
      {"noticeBottom", quote(v.noticeBottom)},
  };
}

class Recorder {
 public:
  Ui ui;
  Animator anim;
  UiView view;
  bool autoSecond = false;  // the clock's second follows the frame time
  int frames = 0;
  int scenarios = 0;

  explicit Recorder(std::string& out) : out_(out) {}

  void begin(const std::string& name) {
    if (scenarios++) out_ += ",\n";
    out_ += "{\"name\":" + quote(name) + ",\"steps\":[\n";
    firstStep_ = true;
    view = UiView();
    snap_ = -1;
    autoSecond = false;
    last_ = viewFields(view, snap_);
    ui = Ui();
    anim.reset();
  }

  void end() { out_ += "\n]}"; }

  void setSnapshot(int index) {
    snap_ = index;
    view.snapshot = index < 0 ? nullptr : &g_snapshots[static_cast<size_t>(index)];
  }

  void clockAt(int hour, int minute) {
    view.clockValid = true;
    view.now.year = 2026;
    view.now.month = 12;
    view.now.day = 23;
    view.now.hour = hour;
    view.now.minute = minute;
    autoSecond = true;
  }

  void timer(Pomodoro::Phase phase, bool running, bool inProgress, int remaining, int total) {
    view.pomodoroPhase = phase;
    view.pomodoroRunning = running;
    view.pomodoroInProgress = inProgress;
    view.pomodoroRemaining = remaining;
    view.pomodoroTotal = total;
  }

  void reset(uint32_t t) {
    ui.reset(t);
    anim.reset();
    step("{\"op\":\"reset\",\"t\":" + std::to_string(t) + "}");
  }
  void touch(uint32_t t) {
    ui.touch(t);
    simple("touch", t);
  }
  void nextPage(uint32_t t) {
    ui.nextPage(t);
    simple("nextPage", t);
  }
  void previousPage(uint32_t t) {
    ui.previousPage(t);
    simple("previousPage", t);
  }
  void nextItem(uint32_t t) {
    ui.nextItem(t);
    simple("nextItem", t);
  }
  void startBriefing(uint32_t t) {
    ui.startBriefing(t);
    simple("startBriefing", t);
  }
  void gotoPage(Page page, uint32_t t) {
    ui.gotoPage(page, t);
    step("{\"op\":\"gotoPage\",\"t\":" + std::to_string(t) + ",\"page\":" + quote(pageName(page)) + "}");
  }

  void frame(uint32_t t) {
    if (autoSecond) view.now.second = static_cast<int>((t / 1000) % 60);
    emitViewChanges();
    const UiFrame f = ui.render(view, t);
    const AnimFrame a = anim.compose(f, view, t);
    step("{\"op\":\"frame\",\"t\":" + std::to_string(t) + ",\"ui\":{\"top\":" + quote(f.top) + ",\"bottom\":" + quote(f.bottom) +
         ",\"mode\":" + quote(modeName(f.mode)) + ",\"page\":" + quote(pageName(f.page)) + ",\"part\":" + std::to_string(f.part) +
         ",\"direction\":" + std::to_string(f.direction) + "}," + frameFields(a) + "}");
    frames++;
  }

  // What App::drawSplash (app.cpp) draws this long after power-on.
  void bootSplash(uint32_t elapsedMs) {
    constexpr uint32_t kSplashFlightMs = 1400;
    AnimFrame a = anim.splash(std::min(elapsedMs, kSplashFlightMs), kSplashFlightMs, "NOVA HUB");
    if (elapsedMs >= kSplashFlightMs) {
      const std::string version = "v" NOVA_FIRMWARE_VERSION;
      a.bottom = std::string((16 - std::min<size_t>(version.size(), 16)) / 2, ' ') + version;
    }
    step("{\"op\":\"bootSplash\",\"elapsed\":" + std::to_string(elapsedMs) + "," + frameFields(a) + "}");
    frames++;
  }

  // Frames from t0 to t1 inclusive, every stepMs.
  void run(uint32_t t0, uint32_t t1, uint32_t stepMs) {
    for (uint32_t t = t0; t <= t1; t += stepMs) frame(t);
  }

 private:
  static std::string frameFields(const AnimFrame& a) {
    std::string glyphs = "{";
    bool first = true;
    for (int n = 1; n < kGlyphSlots; n++) {
      if (!((a.used >> n) & 1)) continue;
      glyphs += std::string(first ? "" : ",") + "\"" + std::to_string(n) + "\":[";
      for (int r = 0; r < 8; r++) glyphs += (r ? "," : "") + std::to_string(a.glyph[n].rows[r]);
      glyphs += "]";
      first = false;
    }
    return "\"top\":" + quote(a.top) + ",\"bottom\":" + quote(a.bottom) + ",\"used\":" + std::to_string(a.used) + ",\"glyphs\":" + glyphs +
           "},\"busy\":" + boolText(a.busy) + ",\"nextMs\":" + std::to_string(a.nextMs);
  }

  void emitViewChanges() {
    const Fields now = viewFields(view, snap_);
    std::string changes;
    for (size_t i = 0; i < now.size(); i++) {
      if (now[i].second != last_[i].second) changes += "," + quote(now[i].first) + ":" + now[i].second;
    }
    if (!changes.empty()) step("{\"op\":\"view\"" + changes + "}");
    last_ = now;
  }

  void simple(const char* op, uint32_t t) { step(std::string("{\"op\":\"") + op + "\",\"t\":" + std::to_string(t) + "}"); }

  void step(const std::string& json) {
    out_ += (firstStep_ ? "" : ",\n") + json;
    firstStep_ = false;
  }

  std::string& out_;
  Fields last_;
  int snap_ = -1;
  bool firstStep_ = true;
};

constexpr uint32_t kBase = 120000;  // a minute boundary: the plane flight is 30000-36000 ms after it
const Pomodoro::Phase kFocus = Pomodoro::Phase::Focus;
const Pomodoro::Phase kBreak = Pomodoro::Phase::Break;

// A Nova that is connected to Wi-Fi and the server, showing `snapshot` at 10:15.
void online(Recorder& r, int snapshot, int rssi = -50) {
  r.setSnapshot(snapshot);
  r.view.online = true;
  r.view.wifiConnected = true;
  r.view.ssid = "HomeNet";
  r.view.ip = "192.168.1.42";
  r.view.rssi = rssi;
  r.view.secondsSinceSync = 12;
  r.clockAt(10, 15);
}

// ---- Scenarios ---------------------------------------------------------------------------------

void bootSplash(Recorder& r) {
  r.begin("boot_splash");
  for (uint32_t e = 0; e <= 1400; e += 50) r.bootSplash(e);
  for (uint32_t e = 1500; e <= 1800; e += 100) r.bootSplash(e);
  r.end();
}

void homeWeather(Recorder& r) {
  const char* conditions[] = {"Clear sky", "Light rain", "Heavy snow", "Dense fog", "Thunderstorm", "Partly cloudy", "Overcast", "Windy"};
  for (const char* condition : conditions) {
    const bool both = std::string(condition) == "Clear sky" || std::string(condition) == "Partly cloudy";
    for (int night = 0; night < (both ? 2 : 1); night++) {
      r.begin(std::string("home_") + condition + (night ? " night" : " day"));
      online(r, addSnapshot(makeSnap(condition)));
      if (night) r.clockAt(22, 30);
      r.reset(kBase);
      r.run(kBase, kBase + 2000, 100);
      r.end();
    }
  }
}

void homeVariants(Recorder& r) {
  const int plain = addSnapshot(makeSnap("Clear sky"));
  Snapshot bare = makeSnap();
  bare.weather.valid = false;
  const int noWeather = addSnapshot(bare);

  r.begin("home_syncing_dots");
  r.view.online = true;
  r.view.wifiConnected = true;
  r.view.rssi = -60;
  r.clockAt(9, 5);
  r.reset(kBase);
  r.run(kBase, kBase + 1500, 100);
  r.end();

  r.begin("home_never_synced_offline");
  r.clockAt(9, 5);
  r.reset(kBase);
  r.run(kBase, kBase + 1500, 100);
  r.end();

  r.begin("home_clock_not_set");
  online(r, plain);
  r.view.clockValid = false;
  r.autoSecond = false;
  r.reset(kBase);
  r.run(kBase, kBase + 1500, 300);
  r.end();

  r.begin("home_wifi_levels");
  online(r, noWeather);
  r.reset(kBase);
  uint32_t t = kBase;
  for (int rssi : {-50, -55, -56, -65, -66, -75, -76, -90}) {
    r.view.rssi = rssi;
    r.frame(t);
    t += 100;
  }
  r.end();

  r.begin("home_offline_marker");
  online(r, plain);
  r.view.online = false;
  r.reset(kBase);
  r.run(kBase, kBase + 600, 100);
  r.end();

  r.begin("home_offline_marker_full_row");
  Snapshot cold = makeSnap("Thunderstorm");
  cold.weather.tempC = -12;
  online(r, addSnapshot(cold));
  r.view.online = false;
  r.reset(kBase);
  r.run(kBase, kBase + 400, 100);
  r.end();

  r.begin("home_bottom_variants");
  online(r, plain);
  r.reset(kBase);
  r.frame(kBase);
  Snapshot unlinked = makeSnap();
  unlinked.googleLinked = false;
  Snapshot noEvents = makeSnap();
  noEvents.events.clear();
  Snapshot noTasks = noEvents;
  noTasks.tasksOpen = 0;
  Snapshot noHabits = noTasks;
  noHabits.habitsTotal = noHabits.habitsDone = 0;
  noHabits.habitsTodo.clear();
  const int variants[] = {addSnapshot(unlinked), addSnapshot(noEvents), addSnapshot(noTasks), addSnapshot(noHabits)};
  t = kBase + 100;
  for (int variant : variants) {
    r.setSnapshot(variant);
    r.frame(t);
    t += 100;
  }
  r.end();

  r.begin("home_long_event_marquee");
  online(r, plain);
  r.clockAt(13, 50);
  r.reset(kBase);
  r.run(kBase, kBase + 9000, 250);
  r.end();
}

void homeTimer(Recorder& r) {
  const int snap = addSnapshot(makeSnap("Clear sky"));
  const int percents[] = {0, 1, 5, 10, 20, 25, 33, 40, 50, 60, 67, 75, 80, 90, 95, 99, 100};

  r.begin("home_timer_focus_running");
  online(r, snap);
  r.timer(kFocus, true, true, 1500, 1500);
  r.reset(kBase);
  uint32_t t = kBase;
  for (int pct : percents) {
    r.timer(kFocus, true, true, 1500 - 1500 * pct / 100, 1500);
    r.frame(t);
    r.frame(t + 1000);
    t += 2000;
  }
  r.end();

  r.begin("home_timer_break_running");
  online(r, snap);
  r.timer(kBreak, true, true, 300, 300);
  r.reset(kBase);
  t = kBase;
  for (int pct : {0, 13, 37, 50, 77, 99}) {
    r.timer(kBreak, true, true, 300 - 300 * pct / 100, 300);
    r.frame(t);
    r.frame(t + 1000);
    t += 2000;
  }
  r.end();

  r.begin("home_timer_paused");
  online(r, snap);
  r.timer(kFocus, false, true, 700, 1500);
  r.reset(kBase);
  r.run(kBase, kBase + 2000, 500);
  r.end();

  r.begin("timer_page");
  online(r, snap);
  r.timer(kFocus, true, true, 1500, 1500);
  r.reset(kBase);
  r.frame(kBase);
  r.gotoPage(Page::Timer, kBase + 1000);
  r.run(kBase + 1000, kBase + 1500, 40);
  t = kBase + 2000;
  for (int pct : percents) {
    r.timer(kFocus, true, true, 1500 - 1500 * pct / 100, 1500);
    r.frame(t);
    r.frame(t + 1000);
    t += 2000;
  }
  r.timer(kFocus, false, true, 900, 1500);
  r.run(t, t + 2000, 500);
  r.timer(kBreak, false, false, 300, 300);
  r.run(t + 2500, t + 3500, 500);
  r.end();
}

void pageTransitions(Recorder& r) {
  const int snap = addSnapshot(makeSnap("Light rain"));

  r.begin("pages_slide_forward");
  online(r, snap);
  r.reset(kBase);
  r.frame(kBase);
  uint32_t t = kBase + 1000;
  for (int i = 0; i < 9; i++, t += 1000) {
    r.nextPage(t);
    r.run(t, t + 440, 40);
    r.frame(t + 800);
  }
  r.end();

  r.begin("pages_slide_back");
  online(r, snap);
  r.reset(kBase);
  r.frame(kBase);
  t = kBase + 1000;
  for (int i = 0; i < 9; i++, t += 1000) {
    r.previousPage(t);
    r.run(t, t + 440, 40);
    r.frame(t + 800);
  }
  r.end();
}

void itemWipes(Recorder& r) {
  const int snap = addSnapshot(makeSnap("Clear sky"));
  const Page pages[] = {Page::Schedule, Page::Tasks, Page::Habits, Page::Weather, Page::Status};
  for (Page page : pages) {
    r.begin(std::string("item_wipe_") + pageName(page));
    online(r, snap);
    r.reset(kBase);
    r.frame(kBase);
    r.gotoPage(page, kBase + 1000);
    r.run(kBase + 1000, kBase + 1600, 100);
    uint32_t t = kBase + 2000;
    for (int i = 0; i < 4; i++, t += 2000) {
      r.nextItem(t);
      r.run(t, t + 300, 20);
      r.frame(t + 700);
      r.frame(t + 1500);
    }
    r.end();
  }
}

void notices(Recorder& r) {
  const int snap = addSnapshot(makeSnap("Clear sky"));
  struct Notice {
    const char* name;
    const char* top;
    const char* bottom;
    uint32_t durationMs;
  };
  const Notice list[] = {{"syncing", "SYNCING...", "", 1000},
                         {"snoozed", "SNOOZED", "5 MINUTES", 1500},
                         {"joining_wifi_long_name", "JOINING WIFI", "My neighbours fast wifi", 6000},
                         {"wifi_failed", "WIFI FAILED", "HOLD C = SETUP", 1200},
                         {"too_long_top_row", "A VERY LONG NOTICE TITLE", "ok", 600}};
  for (const Notice& n : list) {
    r.begin(std::string("notice_") + n.name);
    online(r, snap);
    r.reset(kBase);
    r.frame(kBase);
    r.view.mode = UiMode::Notice;
    r.view.noticeTop = n.top;
    r.view.noticeBottom = n.bottom;
    const uint32_t t0 = kBase + 1000;
    r.run(t0, t0 + 400, 40);
    r.run(t0 + 500, t0 + n.durationMs, n.durationMs > 3000 ? 250 : 100);
    r.view.mode = UiMode::Normal;
    const uint32_t t1 = t0 + n.durationMs + 100;
    r.run(t1, t1 + 300, 20);
    r.frame(t1 + 600);
    r.end();
  }

  r.begin("notice_replaced_by_notice");
  online(r, snap);
  r.reset(kBase);
  r.frame(kBase);
  r.view.mode = UiMode::Notice;
  r.view.noticeTop = "HOTSPOT ON";
  r.view.noticeBottom = "Nova-Hub";
  r.run(kBase + 1000, kBase + 1400, 50);
  r.view.noticeTop = "HOTSPOT OFF";
  r.view.noticeBottom = "";
  r.run(kBase + 1600, kBase + 2000, 50);
  r.end();
}

void ringing(Recorder& r) {
  const int snap = addSnapshot(makeSnap("Clear sky"));
  const char* labels[] = {"Work", "Morning run in the park today", ""};
  const char* names[] = {"label", "long_label", "no_label"};
  for (int i = 0; i < 3; i++) {
    r.begin(std::string("ringing_") + names[i]);
    online(r, snap);
    r.reset(kBase);
    r.frame(kBase);
    r.view.mode = UiMode::Ringing;
    r.view.ringLabel = labels[i];
    const uint32_t t0 = kBase + 1000;
    r.run(t0, t0 + 700, 50);
    r.run(t0 + 800, t0 + (i == 1 ? 9000 : 5000), i == 1 ? 250 : 100);
    r.view.mode = UiMode::Normal;
    const uint32_t t1 = t0 + 9500;
    r.run(t1, t1 + 300, 20);
    r.end();
  }
}

void hotspotAndBluetooth(Recorder& r) {
  const int snap = addSnapshot(makeSnap("Clear sky"));
  const char* passwords[] = {"abc12345", ""};
  const char* ssids[] = {"Nova-Setup", "My very long hotspot name"};
  for (int i = 0; i < 2; i++) {
    r.begin(std::string("hotspot_") + (i ? "open_long_ssid" : "password"));
    online(r, snap);
    r.reset(kBase);
    r.frame(kBase);
    r.view.mode = UiMode::Hotspot;
    r.view.hotspotSsid = ssids[i];
    r.view.hotspotPassword = passwords[i];
    r.run(kBase + 1000, kBase + 1400, 40);
    r.run(kBase + 1500, kBase + 16000, 500);
    r.end();
  }

  const char* names[] = {"waiting", "connected", "not_built_in"};
  for (int i = 0; i < 3; i++) {
    r.begin(std::string("bluetooth_") + names[i]);
    online(r, snap);
    r.reset(kBase);
    r.frame(kBase);
    r.view.mode = UiMode::Bluetooth;
    r.view.btName = "Nova Speaker";
    r.view.btConnected = i == 1;
    r.view.btAvailable = i != 2;
    r.run(kBase + 1000, kBase + 1400, 40);
    r.run(kBase + 1500, kBase + 8000, 250);
    r.end();
  }
}

void timerFinished(Recorder& r) {
  const int snap = addSnapshot(makeSnap("Clear sky"));

  for (int focusDone = 1; focusDone >= 0; focusDone--) {
    const Pomodoro::Phase from = focusDone ? kFocus : kBreak;
    const Pomodoro::Phase to = focusDone ? kBreak : kFocus;
    const int fromTotal = focusDone ? 1500 : 300;
    const int toTotal = focusDone ? 300 : 1500;
    r.begin(focusDone ? "timer_finished_focus" : "timer_finished_break");
    online(r, snap);
    r.timer(from, true, true, fromTotal, fromTotal);
    r.reset(kBase);
    r.frame(kBase);
    r.timer(from, true, true, 3, fromTotal);
    r.frame(kBase + 500);
    r.timer(from, true, true, 1, fromTotal);
    r.frame(kBase + 1000);
    // tick() has moved on to the next phase and stopped; the Ui shows the Timer page.
    r.timer(to, false, false, toTotal, toTotal);
    if (focusDone) r.gotoPage(Page::Timer, kBase + 2000);
    r.run(kBase + 2000, kBase + 5000, 50);
    r.run(kBase + 5000, kBase + 5600, 20);
    r.frame(kBase + 6500);
    r.end();
  }

  r.begin("timer_reset_is_not_finished");
  online(r, snap);
  r.timer(kFocus, true, true, 600, 1500);
  r.reset(kBase);
  r.frame(kBase);
  r.timer(kBreak, false, false, 300, 300);
  r.run(kBase + 1000, kBase + 1600, 100);
  r.end();

  r.begin("timer_finished_behind_an_alarm");
  online(r, snap);
  r.timer(kFocus, true, true, 2, 1500);
  r.reset(kBase);
  r.frame(kBase);
  r.view.mode = UiMode::Ringing;
  r.view.ringLabel = "Work";
  r.timer(kBreak, false, false, 300, 300);
  r.run(kBase + 1000, kBase + 1500, 100);
  r.view.mode = UiMode::Normal;
  r.run(kBase + 2000, kBase + 2600, 100);
  r.end();
}

void statusParts(Recorder& r) {
  const int snap = addSnapshot(makeSnap("Clear sky"));

  r.begin("status_wifi");
  online(r, snap);
  r.reset(kBase);
  r.frame(kBase);
  r.gotoPage(Page::Status, kBase + 1000);
  r.run(kBase + 1000, kBase + 1400, 40);
  uint32_t t = kBase + 2000;
  for (int rssi : {-50, -60, -70, -80}) {
    r.view.rssi = rssi;
    r.frame(t);
    t += 200;
  }
  r.view.ssid = "A very long network name";
  r.frame(t += 200);
  r.view.wifiConnected = false;
  r.run(t + 200, t + 1700, 300);
  r.view.wifiConnected = true;
  r.view.ip = "";
  r.frame(t + 2500);
  r.end();

  r.begin("status_server");
  online(r, snap);
  r.reset(kBase);
  r.frame(kBase);
  r.gotoPage(Page::Status, kBase + 1000);
  r.nextItem(kBase + 1000);
  r.run(kBase + 1000, kBase + 1400, 40);
  t = kBase + 2000;
  for (int seconds : {0, 12, 59, 60, 3599, 3600, 86399, 86400, 200000}) {
    r.view.secondsSinceSync = seconds;
    r.run(t, t + 450, 150);
    t += 500;
  }
  r.view.online = false;
  for (int variant = 0; variant < 4; variant++) {
    r.view.authFailed = variant == 1;
    r.view.lastError = variant == 2 ? "TIMEOUT" : (variant == 3 ? "A VERY LONG ERROR TEXT THAT IS CUT" : "");
    r.view.secondsSinceSync = variant == 3 ? -1 : 75;
    r.run(t, t + 300, 150);
    t += 500;
  }
  r.end();

  r.begin("status_version");
  online(r, snap);
  r.reset(kBase);
  r.frame(kBase);
  r.gotoPage(Page::Status, kBase + 1000);
  r.nextItem(kBase + 1000);
  r.nextItem(kBase + 1000);
  r.run(kBase + 1000, kBase + 1400, 40);
  r.frame(kBase + 2000);
  r.view.wifiConnected = false;
  r.frame(kBase + 2100);
  r.end();
}

void planeCrossing(Recorder& r) {
  Snapshot quiet = makeSnap();
  quiet.weather.valid = false;
  quiet.events.clear();
  quiet.tasksOpen = 0;
  quiet.habitsTotal = quiet.habitsDone = 0;
  quiet.habitsTodo.clear();
  const int snaps[] = {addSnapshot(makeSnap("Clear sky")), addSnapshot(quiet)};
  const char* names[] = {"busy_home", "quiet_home", "timer_home"};
  for (int i = 0; i < 3; i++) {
    r.begin(std::string("plane_") + names[i]);
    online(r, snaps[i == 0 ? 0 : 1]);
    if (i == 2) r.timer(kFocus, true, true, 900, 1500);
    r.reset(kBase);
    r.frame(kBase);
    r.run(kBase + 29000, kBase + 29600, 300);
    r.run(kBase + 30000, kBase + 30700, 70);
    r.run(kBase + 31000, kBase + 36500, 350);
    r.end();
  }
}

void autoRotation(Recorder& r) {
  const int snap = addSnapshot(makeSnap("Light rain"));

  r.begin("rotation_idle");
  online(r, snap);
  r.reset(kBase);
  r.run(kBase, kBase + 56000, 500);
  r.end();

  r.begin("rotation_with_timer");
  online(r, snap);
  r.timer(kFocus, true, true, 900, 1500);
  r.reset(kBase);
  r.run(kBase, kBase + 60000, 1000);
  r.end();

  r.begin("rotation_pauses_after_a_press");
  online(r, snap);
  r.reset(kBase);
  r.run(kBase, kBase + 20000, 2500);
  r.nextPage(kBase + 21000);
  r.run(kBase + 21000, kBase + 61000, 1000);
  r.end();

  r.begin("rotation_needs_data");
  online(r, -1);
  r.view.online = true;
  r.reset(kBase);
  r.run(kBase, kBase + 40000, 2000);
  r.end();
}

void briefing(Recorder& r) {
  const int snap = addSnapshot(makeSnap("Clear sky"));

  r.begin("briefing_started");
  online(r, snap);
  r.reset(kBase);
  r.frame(kBase);
  r.startBriefing(kBase + 1000);
  r.run(kBase + 1000, kBase + 16000, 400);
  r.end();

  r.begin("brief_page_by_button");
  online(r, snap);
  r.reset(kBase);
  r.frame(kBase);
  r.gotoPage(Page::Brief, kBase + 1000);
  r.run(kBase + 1000, kBase + 15000, 700);
  r.end();

  r.begin("brief_nothing_yet");
  Snapshot silent = makeSnap();
  silent.briefing = "";
  online(r, addSnapshot(silent));
  r.reset(kBase);
  r.frame(kBase);
  r.startBriefing(kBase + 1000);
  r.run(kBase + 1000, kBase + 6000, 500);
  r.end();
}

void pageIcons(Recorder& r) {
  Snapshot unlinked = makeSnap();
  unlinked.googleLinked = false;
  Snapshot empty = makeSnap();
  empty.habitsTotal = empty.habitsDone = 0;
  empty.habitsTodo.clear();
  empty.alarms.clear();
  empty.topTasks.clear();
  empty.events.clear();
  struct Case {
    const char* name;
    int snapshot;
    Page page;
    int part;
  };
  const int full = addSnapshot(makeSnap("Partly cloudy"));
  const int noLink = addSnapshot(unlinked);
  const int none = addSnapshot(empty);
  const Case cases[] = {{"schedule", full, Page::Schedule, 0}, {"weather_now", full, Page::Weather, 0}, {"weather_next", full, Page::Weather, 1},
                        {"tasks", full, Page::Tasks, 0},       {"habits", full, Page::Habits, 0},       {"alarm_set", full, Page::Alarm, 0},
                        {"alarm_none", none, Page::Alarm, 0},  {"tasks_unlinked", noLink, Page::Tasks, 0},
                        {"schedule_unlinked", noLink, Page::Schedule, 0}, {"habits_none", none, Page::Habits, 0},
                        {"schedule_nothing", none, Page::Schedule, 0}, {"tasks_none", none, Page::Tasks, 0}};
  for (const Case& c : cases) {
    r.begin(std::string("page_") + c.name);
    online(r, c.snapshot);
    r.reset(kBase);
    r.frame(kBase);
    r.gotoPage(c.page, kBase + 1000);
    if (c.part) r.nextItem(kBase + 1000);
    r.frame(kBase + 1000);
    r.run(kBase + 1500, kBase + 2800, 100);
    r.end();
  }

  r.begin("pages_without_data");
  online(r, -1);
  r.view.online = false;
  r.view.wifiConnected = false;
  r.reset(kBase);
  r.frame(kBase);
  uint32_t t = kBase + 1000;
  for (Page page : {Page::Schedule, Page::Weather, Page::Tasks, Page::Habits, Page::Timer, Page::Alarm, Page::Brief, Page::Status}) {
    r.gotoPage(page, t);
    r.frame(t);
    r.frame(t + 600);
    t += 1000;
  }
  r.end();

  r.begin("pages_offline_marker");
  online(r, full);
  r.view.online = false;
  r.reset(kBase);
  r.frame(kBase);
  t = kBase + 1000;
  for (Page page : {Page::Schedule, Page::Weather, Page::Tasks, Page::Habits, Page::Timer, Page::Alarm, Page::Brief, Page::Status}) {
    r.gotoPage(page, t);
    r.frame(t);
    r.frame(t + 600);
    t += 1000;
  }
  r.end();
}

}  // namespace

int main(int argc, char** argv) {
  std::string scenarios;
  Recorder recorder(scenarios);
  bootSplash(recorder);
  homeWeather(recorder);
  homeVariants(recorder);
  homeTimer(recorder);
  pageTransitions(recorder);
  itemWipes(recorder);
  notices(recorder);
  ringing(recorder);
  hotspotAndBluetooth(recorder);
  timerFinished(recorder);
  statusParts(recorder);
  planeCrossing(recorder);
  autoRotation(recorder);
  briefing(recorder);
  pageIcons(recorder);

  std::string json = "{\"generator\":\"firmware/nova/test/dump_frames.cpp\",\"firmwareVersion\":" + quote(NOVA_FIRMWARE_VERSION) +
                     ",\n\"snapshots\":[\n";
  for (size_t i = 0; i < g_snapshots.size(); i++) json += (i ? ",\n" : "") + snapshotJson(g_snapshots[i]);
  json += "\n],\n\"scenarios\":[\n" + scenarios + "\n]}\n";

  if (argc > 1) {
    std::ofstream file(argv[1], std::ios::binary);
    if (!file) {
      std::cerr << "cannot write " << argv[1] << "\n";
      return 1;
    }
    file << json;
  } else {
    std::cout << json;
  }
  std::cerr << recorder.scenarios << " scenarios, " << recorder.frames << " frames\n";
  return 0;
}
