// Host-side checks for the animations in nova_anim.cpp. Run them with test/run_tests.sh test_anim.
#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <set>
#include <string>
#include <vector>

#include "../nova_anim.h"
#include "../nova_core.h"
#include "../nova_ui.h"

using namespace nova;

static int g_checks = 0, g_failures = 0;

template <typename A, typename B>
static void checkEq(const A& a, const B& b, const char* expr, int line) {
  g_checks++;
  if (!(a == b)) {
    g_failures++;
    std::cerr << "line " << line << ": " << expr << "\n    got:      [" << a << "]\n    expected: [" << b << "]\n";
  }
}
#define CHECK_EQ(a, b) checkEq((a), (b), #a " == " #b, __LINE__)
#define CHECK(cond) checkEq(static_cast<bool>(cond), true, #cond, __LINE__)

static const uint32_t kBase = 120000;  // a time outside the once-a-minute plane flight (60000 ms cycle, flight at 30000-36000)

// ---- Helpers ---------------------------------------------------------------------------

static uint32_t g_rng = 12345;
static uint32_t rnd() {
  g_rng ^= g_rng << 13;
  g_rng ^= g_rng >> 17;
  g_rng ^= g_rng << 5;
  return g_rng;
}
static uint32_t rnd(uint32_t n) { return rnd() % n; }

static Snapshot makeSnap(const std::string& condition = "Clear sky") {
  Snapshot s;
  s.googleLinked = true;
  s.weather.valid = true;
  s.weather.tempC = 24;
  s.weather.highC = 28;
  s.weather.lowC = 17;
  s.weather.condition = condition;
  s.weather.location = "HOME";
  EventItem e;
  e.startMin = 10 * 60;
  e.endMin = 11 * 60;
  e.title = "STANDUP";
  s.events.push_back(e);
  s.tasksOpen = 2;
  s.topTasks = {"PAY BILLS", "CALL MUM"};
  s.habitsDone = 1;
  s.habitsTotal = 3;
  s.habitsTodo = {"READ", "RUN"};
  AlarmItem a;
  a.label = "WORK";
  a.hour = 7;
  a.minute = 30;
  s.alarms.push_back(a);
  s.briefing = "GOOD MORNING. TWO MEETINGS TODAY AND RAIN LATER.";
  return s;
}

static ClockTime at(int hour, int minute, int second = 0) {
  ClockTime t;
  t.year = 2026;
  t.month = 12;
  t.day = 23;
  t.hour = hour;
  t.minute = minute;
  t.second = second;
  return t;
}

static UiView viewOf(const Snapshot* snap) {
  UiView v;
  v.snapshot = snap;
  v.now = at(9, 30, 0);
  v.clockValid = true;
  v.online = true;
  v.wifiConnected = true;
  v.ssid = "HOME";
  v.rssi = -60;
  v.pomodoroRemaining = 1500;
  v.pomodoroTotal = 1500;
  v.btName = "NOVA";
  v.ringLabel = "WORK";
  v.hotspotSsid = "NOVA-SETUP";
  return v;
}

static UiFrame mk(UiMode mode, Page page, uint32_t screen, const std::string& top, const std::string& bottom, int direction = 1, int part = 0) {
  UiFrame f;
  f.top = top;
  f.bottom = bottom;
  f.mode = mode;
  f.page = page;
  f.part = part;
  f.screen = screen;
  f.direction = direction;
  return f;
}

static std::string blanked(const std::string& s) {
  std::string out = s;
  for (char& c : out) {
    if (static_cast<unsigned char>(c) < 0x20) c = ' ';
  }
  return out;
}

static std::string pad16(const std::string& s) {
  std::string out = s.substr(0, 16);
  out.resize(16, ' ');
  return out;
}

static bool isGlyphCode(char c) { return static_cast<unsigned char>(c) >= 1 && static_cast<unsigned char>(c) <= 7; }

static std::string glyphBytes(const AnimFrame& f, int row, int col) {
  const char c = (row == 0 ? f.top : f.bottom)[static_cast<size_t>(col)];
  if (!isGlyphCode(c)) return "";
  return std::string(reinterpret_cast<const char*>(f.glyph[static_cast<unsigned char>(c)].rows), 8);
}

static int pixels(const std::string& glyph, int row) {
  int n = 0;
  for (int bit = 0; bit < 5; bit++) n += (static_cast<unsigned char>(glyph[static_cast<size_t>(row)]) >> bit) & 1;
  return n;
}

static bool sameFrame(const AnimFrame& a, const AnimFrame& b) {
  if (a.top != b.top || a.bottom != b.bottom || a.used != b.used || a.busy != b.busy || a.nextMs != b.nextMs) return false;
  for (int i = 0; i < kGlyphSlots; i++) {
    if (((a.used >> i) & 1) && std::string(reinterpret_cast<const char*>(a.glyph[i].rows), 8) != std::string(reinterpret_cast<const char*>(b.glyph[i].rows), 8)) return false;
  }
  return true;
}

// Empty when the frame can be sent to the display as it is.
static std::string problemWith(const AnimFrame& f) {
  for (int r = 0; r < 2; r++) {
    const std::string& s = r == 0 ? f.top : f.bottom;
    if (s.size() != 16) return "row is not 16 characters";
    for (unsigned char c : s) {
      if (c == 0) return "byte 0 in a row";
      if (c >= 8 && c < 0x20) return "control character";
      if (c > 0x7E) return "byte above 0x7E";
      if (c < 8 && !((f.used >> c) & 1)) return "glyph code without its used bit";
    }
  }
  if (f.used & 1) return "slot 0 is used";
  int slots = 0;
  for (int i = 0; i < kGlyphSlots; i++) {
    if (!((f.used >> i) & 1)) continue;
    slots++;
    for (uint8_t row : f.glyph[i].rows) {
      if (row > 0x1F) return "glyph pixel outside 5 columns";
    }
  }
  if (slots > 7) return "more than 7 glyphs";
  if (f.nextMs < 1 || f.nextMs > 1000) return "nextMs out of range";
  if (f.busy && f.nextMs > 100) return "busy but nextMs is slow";
  return "";
}

static void checkFrame(const AnimFrame& f, const std::string& what) {
  const std::string problem = problemWith(f);
  g_checks++;
  if (!problem.empty()) {
    g_failures++;
    std::cerr << what << ": " << problem << " [" << blanked(f.top) << "|" << blanked(f.bottom) << "]\n";
  }
}

// What the Ui shows on a page, with the real Ui.
static UiFrame pageFrame(const UiView& view, Page page, int part = 0) {
  Ui ui;
  ui.reset(0);
  ui.gotoPage(page, 0);
  for (int i = 0; i < part; i++) ui.nextItem(0);
  return ui.render(view, 1);
}

// The animated frames of one unchanged screen, every stepMs for durationMs.
static std::vector<AnimFrame> sample(const UiFrame& frame, const UiView& view, uint32_t t0, uint32_t durationMs, uint32_t stepMs) {
  Animator a;
  std::vector<AnimFrame> out;
  for (uint32_t t = 0; t <= durationMs; t += stepMs) out.push_back(a.compose(frame, view, t0 + t));
  return out;
}

static size_t distinctGlyphs(const std::vector<AnimFrame>& frames, int row, int col) {
  std::set<std::string> seen;
  for (const AnimFrame& f : frames) seen.insert(glyphBytes(f, row, col));
  return seen.size();
}

// ---- Tests -------------------------------------------------------------------------------

// A frame that settled is the Ui text, plus icons in blank cells. Only the blinking colon and dots take text away.
static void checkReadable(const UiFrame& frame, const AnimFrame& out, const std::string& what) {
  const std::string tops[2] = {pad16(frame.top), pad16(frame.bottom)};
  const std::string& outs0 = out.top;
  const std::string* outs[2] = {&outs0, &out.bottom};
  for (int row = 0; row < 2; row++) {
    for (size_t col = 0; col < 16; col++) {
      const char a = tops[row][col];
      const char o = (*outs[row])[col];
      bool fine = o == a || a == ' ';
      if (o == ' ' && (a == ':' || a == '.')) fine = true;
      if (frame.mode == UiMode::Ringing && a == '*') fine = true;
      g_checks++;
      if (!fine) {
        g_failures++;
        std::cerr << what << ": text overwritten at row " << row << " col " << col << " [" << a << "] -> [" << (isGlyphCode(o) ? '#' : o) << "]\n";
      }
    }
  }
}

static void testFirstFrame() {
  Animator a;
  UiView v = viewOf(nullptr);
  const AnimFrame f = a.compose(mk(UiMode::Notice, Page::Home, 1, "HELLO", "WORLD"), v, kBase);
  CHECK_EQ(f.top, "HELLO           ");
  CHECK_EQ(f.bottom, "WORLD           ");
  CHECK(!f.busy);
  CHECK_EQ(f.used, 0);
  CHECK_EQ(f.nextMs, 1000);

  // nothing at all
  const AnimFrame e = a.compose(mk(UiMode::Notice, Page::Home, 1, "", ""), v, kBase + 5);
  CHECK_EQ(e.top, std::string(16, ' '));
  CHECK_EQ(e.bottom, std::string(16, ' '));
}

static void testSlide(uint32_t t0) {
  UiView v = viewOf(nullptr);
  const UiFrame f1 = mk(UiMode::Normal, Page::Home, 1, "09:30 NOVA", "HELLO");
  UiFrame f2 = mk(UiMode::Normal, Page::Schedule, 2, "SCHEDULE", "NOTHING TODAY");

  for (int direction : {1, -1}) {
    Animator a;
    a.compose(f1, v, t0);
    f2.direction = direction;
    const uint32_t t1 = t0 + 5000;
    const AnimFrame start = a.compose(f2, v, t1);
    CHECK(start.busy);
    CHECK_EQ(blanked(start.top), pad16(f1.top));
    CHECK_EQ(blanked(start.bottom), pad16(f1.bottom));

    const std::string fromTop = pad16(f1.top), toTop = pad16(f2.top);
    int moved = 0;
    std::string last = start.top;
    for (uint32_t dt = 20; dt < 320; dt += 20) {
      const AnimFrame mid = a.compose(f2, v, t1 + dt);
      checkFrame(mid, "slide");
      const std::string wide = direction >= 0 ? fromTop + toTop : toTop + fromTop;
      CHECK(wide.find(blanked(mid.top)) != std::string::npos);
      CHECK(mid.busy);
      if (mid.top != last) moved++;
      last = mid.top;
    }
    CHECK(moved >= 4);  // it really moves in several steps

    const AnimFrame done = a.compose(f2, v, t1 + 320);
    CHECK(!done.busy);
    CHECK_EQ(blanked(done.top).substr(0, 8), "SCHEDULE");
    CHECK_EQ(blanked(done.bottom), pad16(f2.bottom));
  }
}

static void testSlideDirection() {
  UiView v = viewOf(nullptr);
  const UiFrame f1 = mk(UiMode::Normal, Page::Home, 1, "AAAAAAAAAAAAAAAA", "AAAAAAAAAAAAAAAA");
  UiFrame g = mk(UiMode::Normal, Page::Alarm, 2, "BBBBBBBBBBBBBBBB", "BBBBBBBBBBBBBBBB");
  // direction 1: the old text leaves to the left, the new one enters from the right
  Animator fwd;
  fwd.compose(f1, v, kBase);
  fwd.compose(g, v, kBase + 1000);
  const AnimFrame m1 = fwd.compose(g, v, kBase + 1150);
  CHECK_EQ(m1.top.front(), 'A');
  CHECK_EQ(m1.top.back(), 'B');
  // direction -1: the other way round
  Animator bwd;
  bwd.compose(f1, v, kBase);
  g.direction = -1;
  bwd.compose(g, v, kBase + 1000);
  const AnimFrame m2 = bwd.compose(g, v, kBase + 1150);
  CHECK_EQ(m2.top.front(), 'B');
  CHECK_EQ(m2.top.back(), 'A');
}

static void testWipe(uint32_t t0) {
  UiView v = viewOf(nullptr);
  const UiFrame f1 = mk(UiMode::Normal, Page::Tasks, 1, "TASKS: 2 OPEN", "1 PAY BILLS");
  const UiFrame f2 = mk(UiMode::Normal, Page::Tasks, 2, "TASKS: 2 OPEN", "2 CALL MUM");
  Animator a;
  a.compose(f1, v, t0);
  const uint32_t t1 = t0 + 3000;
  const AnimFrame start = a.compose(f2, v, t1);
  CHECK(start.busy);
  CHECK_EQ(blanked(start.bottom), pad16(f1.bottom));
  CHECK_EQ(blanked(start.top), pad16(f1.top));  // the same top: nothing to see there

  const std::string from = pad16(f1.bottom), to = pad16(f2.bottom);
  int stages = 0;
  std::string last;
  for (uint32_t dt = 10; dt < 220; dt += 10) {
    const AnimFrame mid = a.compose(f2, v, t1 + dt);
    checkFrame(mid, "wipe");
    const std::string row = blanked(mid.bottom);
    bool matches = false;
    for (size_t k = 0; k <= 16; k++) matches = matches || row == to.substr(0, k) + from.substr(k);
    CHECK(matches);
    if (row != last) stages++;
    last = row;
  }
  CHECK(stages >= 3);
  const AnimFrame done = a.compose(f2, v, t1 + 220);
  CHECK(!done.busy);
  CHECK_EQ(blanked(done.bottom), to);
}

static void testIrisAndBlink(uint32_t t0) {
  UiView v = viewOf(nullptr);
  const UiFrame home = mk(UiMode::Normal, Page::Home, 1, "09:30 NOVA", "HELLO");
  const UiFrame notice = mk(UiMode::Notice, Page::Home, 7, "SAVED", "ALL DONE");
  Animator a;
  a.compose(home, v, t0);
  const uint32_t t1 = t0 + 4000;
  a.compose(notice, v, t1);
  const std::string fromTop = pad16(home.top), toTop = pad16(notice.top);
  bool sawOpening = false;
  for (uint32_t dt = 0; dt < 260; dt += 10) {
    const AnimFrame f = a.compose(notice, v, t1 + dt);
    checkFrame(f, "iris");
    bool matches = false;
    for (size_t half = 0; half <= 8; half++) {
      matches = matches || blanked(f.top) == fromTop.substr(0, 8 - half) + toTop.substr(8 - half, half * 2) + fromTop.substr(8 + half);
    }
    CHECK(matches);
    CHECK(f.busy);
    if (blanked(f.top).substr(6, 4) != fromTop.substr(6, 4)) sawOpening = true;
  }
  CHECK(sawOpening);
  // half way through, the opening is half the row wide (4 cells on each side of the middle)
  CHECK_EQ(blanked(a.compose(notice, v, t1 + 130).top), fromTop.substr(0, 4) + toTop.substr(4, 8) + fromTop.substr(12));
  const AnimFrame done = a.compose(notice, v, t1 + 260);
  CHECK(!done.busy);
  CHECK_EQ(done.top, toTop);

  // the alarm blinks in: shown, dark, shown, dark ... and then stays
  const UiFrame ring = mk(UiMode::Ringing, Page::Home, 9, "*** WAKE UP! ***", "WORK");
  Animator b;
  b.compose(home, v, t0);
  const AnimFrame first = b.compose(ring, v, t1);
  CHECK(first.busy);
  CHECK(first.top != std::string(16, ' '));
  CHECK_EQ(b.compose(ring, v, t1 + 149).top == std::string(16, ' '), false);
  CHECK_EQ(b.compose(ring, v, t1 + 150).top, std::string(16, ' '));
  CHECK_EQ(b.compose(ring, v, t1 + 150).bottom, std::string(16, ' '));
  CHECK_EQ(b.compose(ring, v, t1 + 299).top, std::string(16, ' '));
  CHECK(b.compose(ring, v, t1 + 300).top != std::string(16, ' '));
  CHECK(b.compose(ring, v, t1 + 450).top == std::string(16, ' '));
  const AnimFrame steady = b.compose(ring, v, t1 + 600);
  CHECK(steady.top != std::string(16, ' '));
  CHECK_EQ(steady.bottom, "WORK            ");
  CHECK(!steady.busy);  // the bell keeps swinging, but that is an ambient animation:
  CHECK(steady.nextMs <= 160);
}

static void testSameTextHasNoEffect() {
  UiView v = viewOf(nullptr);
  Animator a;
  a.compose(mk(UiMode::Normal, Page::Weather, 1, "NO DATA", "NOTHING"), v, kBase);
  const AnimFrame f = a.compose(mk(UiMode::Normal, Page::Habits, 2, "NO DATA", "NOTHING"), v, kBase + 1000);
  CHECK(!f.busy);  // two screens that read the same cannot be told apart
}

static void testEffectsEnd() {
  UiView v = viewOf(nullptr);
  const UiMode modes[] = {UiMode::Normal, UiMode::Ringing, UiMode::Hotspot, UiMode::Bluetooth, UiMode::Notice};
  uint32_t screen = 1;
  for (UiMode m1 : modes) {
    for (UiMode m2 : modes) {
      Animator a;
      a.compose(mk(m1, Page::Home, screen, "AAA", "BBB"), v, kBase);
      const UiFrame next = mk(m2, Page::Schedule, ++screen, "CCC", "DDD");
      a.compose(next, v, kBase + 1000);
      bool busyEver = false;
      for (uint32_t dt = 0; dt < 3000; dt += 25) busyEver = busyEver || a.compose(next, v, kBase + 1000 + dt).busy;
      CHECK(busyEver);
      // 700 ms is longer than any transition
      CHECK(!a.compose(next, v, kBase + 1000 + 700).busy);
      CHECK(!a.compose(next, v, kBase + 1000 + 20000).busy);
    }
  }
}

static void testWrapAround() {
  UiView v = viewOf(nullptr);
  const UiFrame f1 = mk(UiMode::Normal, Page::Home, 1, "09:30 NOVA", "HELLO");
  const UiFrame f2 = mk(UiMode::Normal, Page::Schedule, 2, "SCHEDULE", "NOTHING TODAY");
  const uint32_t starts[] = {0xFFFFFFFFu - 100u, 0xFFFFFFFFu - 300u, 0xFFFFFFFFu - 1000u, 0xFFFFFFFFu, 0xFFFFFFFFu - 20u};
  for (uint32_t t1 : starts) {
    Animator a;
    a.compose(f1, v, t1 - 2000);
    const AnimFrame start = a.compose(f2, v, t1);
    CHECK_EQ(blanked(start.top), pad16(f1.top));
    int busyFrames = 0;
    for (uint32_t dt = 25; dt < 300; dt += 25) {  // crosses the wrap for some starts
      const AnimFrame f = a.compose(f2, v, t1 + dt);
      checkFrame(f, "wrap");
      if (f.busy) busyFrames++;
    }
    CHECK(busyFrames >= 8);
    const AnimFrame done = a.compose(f2, v, t1 + 400);
    CHECK(!done.busy);
    CHECK_EQ(blanked(done.bottom), pad16(f2.bottom));
  }

  // a time a little before the start of the effect counts as its start, not as 49 days
  Animator a;
  a.compose(f1, v, 5000);
  const AnimFrame start = a.compose(f2, v, 6000);
  const AnimFrame earlier = a.compose(f2, v, 5995);
  CHECK_EQ(blanked(earlier.top), blanked(start.top));
  // a long pause ends every effect
  CHECK(!a.compose(f2, v, 6000 + 3u * 24u * 3600u * 1000u).busy);
}

static void testClockColon() {
  const Snapshot snap = makeSnap();
  UiView v = viewOf(&snap);
  const UiFrame home = pageFrame(v, Page::Home);
  CHECK_EQ(home.top.substr(0, 5), "09:30");
  Animator a;
  v.now = at(9, 30, 4);
  CHECK_EQ(a.compose(home, v, kBase).top[2], ':');
  v.now = at(9, 30, 5);
  CHECK_EQ(a.compose(home, v, kBase + 1000).top[2], ' ');
  v.now = at(9, 30, 6);
  CHECK_EQ(a.compose(home, v, kBase + 2000).top[2], ':');
  v.clockValid = false;  // no valid time: the text is "--:--" and stays
  const UiFrame no = pageFrame(v, Page::Home);
  Animator b;
  CHECK_EQ(b.compose(no, v, kBase + 1000).top.substr(0, 5), "--:--");
  CHECK_EQ(b.compose(no, v, kBase + 2000).top.substr(0, 5), "--:--");
}

static void testWeatherIcons() {
  const char* const conditions[] = {"Clear sky", "Partly cloudy", "Overcast", "Light rain", "Heavy snow", "Dense fog", "Thunderstorm"};
  for (const char* c : conditions) {
    const Snapshot snap = makeSnap(c);
    UiView v = viewOf(&snap);
    const UiFrame home = pageFrame(v, Page::Home);
    CHECK(home.top.size() <= 15u);  // the last cell is free
    const std::vector<AnimFrame> frames = sample(home, v, kBase, 2400, 50);
    for (const AnimFrame& f : frames) checkFrame(f, c);
    CHECK(isGlyphCode(frames[0].top[15]));
    CHECK(distinctGlyphs(frames, 0, 15) >= 2);       // it is animated
    CHECK(frames[0].nextMs < 1000 || std::string(c) == "Partly cloudy");
    // the weather page shows the same picture
    const UiFrame weather = pageFrame(v, Page::Weather);
    CHECK(isGlyphCode(sample(weather, v, kBase, 0, 50)[0].top[15]));
    // night looks different from day
    UiView night = v;
    night.now = at(23, 10);
    const std::string day = glyphBytes(sample(home, v, kBase, 0, 50)[0], 0, 15);
    const std::string nightG = glyphBytes(sample(home, night, kBase, 0, 50)[0], 0, 15);
    if (std::string(c) == "Clear sky") CHECK(day != nightG);
  }
  // part 1 of the weather page has no room, and a condition we do not know gets Wi-Fi bars instead
  const Snapshot dust = makeSnap("Dust");
  UiView v = viewOf(&dust);
  const AnimFrame f = sample(pageFrame(v, Page::Home), v, kBase, 0, 50)[0];
  CHECK(isGlyphCode(f.top[15]));
}

static int wifiLevel(const AnimFrame& f, int row, int col) {
  const std::string g = glyphBytes(f, row, col);
  if (g.empty()) return -1;
  int level = 0;
  for (int bar = 0; bar < 4; bar++) level += (static_cast<unsigned char>(g[6]) >> (4 - bar)) & 1;
  return level;
}

static void testWifiBars() {
  const Snapshot snap = makeSnap();
  UiView v = viewOf(&snap);
  const int rssis[] = {-30, -55, -56, -65, -66, -75, -76, -95};
  const int levels[] = {4, 4, 3, 3, 2, 2, 1, 1};
  for (size_t i = 0; i < 8; i++) {
    v.rssi = rssis[i];
    const UiFrame status = pageFrame(v, Page::Status, 0);
    CHECK_EQ(status.top, "WIFI HOME");
    Animator a;
    CHECK_EQ(wifiLevel(a.compose(status, v, kBase), 0, 15), levels[i]);
    CHECK_EQ(wifiLevel(a.compose(status, v, kBase + 900), 0, 15), levels[i]);  // steady
  }
  // searching: the bars climb 0..4
  v.wifiConnected = false;
  const UiFrame lost = pageFrame(v, Page::Status, 0);
  std::set<int> seen;
  Animator a;
  for (uint32_t t = 0; t < 1500; t += 50) seen.insert(wifiLevel(a.compose(lost, v, kBase + t), 0, 15));
  CHECK_EQ(seen.size(), 5u);

  // heart on the server part: beats while online, cross when not
  const UiFrame server = pageFrame(v, Page::Status, 1);
  Animator b;
  std::set<std::string> beat;
  for (uint32_t t = 0; t < 1000; t += 50) beat.insert(glyphBytes(b.compose(server, v, kBase + t), 0, 15));
  CHECK_EQ(beat.size(), 2u);
  v.online = false;
  v.snapshot = nullptr;  // with data, the Ui marks "offline" with a ! in that cell
  const UiFrame offline = pageFrame(v, Page::Status, 1);
  Animator c;
  std::set<std::string> cross;
  for (uint32_t t = 0; t < 1000; t += 50) cross.insert(glyphBytes(c.compose(offline, v, kBase + t), 0, 15));
  CHECK_EQ(cross.size(), 1u);
  CHECK(!cross.count(""));

  // Home without a weather picture shows the bars in the corner
  const UiView nodata = viewOf(nullptr);
  const UiFrame home = pageFrame(nodata, Page::Home);
  Animator d;
  CHECK_EQ(wifiLevel(d.compose(home, nodata, kBase), 0, 15), 3);
}

static void testPageIcons() {
  const Snapshot snap = makeSnap();
  UiView v = viewOf(&snap);

  // bell on the alarm page swings only when an alarm is set
  const UiFrame alarm = pageFrame(v, Page::Alarm);
  CHECK_EQ(alarm.top, "NEXT ALARM");
  CHECK_EQ(distinctGlyphs(sample(alarm, v, kBase, 1600, 100), 0, 15), 3u);
  Snapshot none = makeSnap();
  none.alarms.clear();
  UiView vn = viewOf(&none);
  const UiFrame noAlarm = pageFrame(vn, Page::Alarm);
  CHECK_EQ(noAlarm.bottom, "NONE SET");
  CHECK_EQ(distinctGlyphs(sample(noAlarm, vn, kBase, 1600, 100), 0, 15), 1u);
  CHECK_EQ(sample(noAlarm, vn, kBase, 0, 100)[0].nextMs, 1000);

  // flame on the habits page
  const UiFrame habits = pageFrame(v, Page::Habits);
  CHECK_EQ(habits.top, "HABITS 1/3 DONE");
  CHECK_EQ(distinctGlyphs(sample(habits, v, kBase, 1000, 50), 0, 15), 3u);

  // check mark on the tasks page
  const UiFrame tasks = pageFrame(v, Page::Tasks);
  CHECK_EQ(tasks.top, "TASKS: 2 OPEN");
  CHECK(distinctGlyphs(sample(tasks, v, kBase, 1700, 50), 0, 15) >= 3);

  // calendar on an empty schedule
  Snapshot empty = makeSnap();
  empty.events.clear();
  UiView ve = viewOf(&empty);
  const UiFrame schedule = pageFrame(ve, Page::Schedule);
  CHECK_EQ(schedule.top, "SCHEDULE");
  CHECK(isGlyphCode(sample(schedule, ve, kBase, 0, 50)[0].top[15]));

  // hotspot waves and the Bluetooth rune
  UiView hot = viewOf(&snap);
  hot.mode = UiMode::Hotspot;
  Ui ui;
  ui.reset(0);
  const UiFrame hotspot = ui.render(hot, 1);
  CHECK_EQ(hotspot.top, "JOIN THIS WIFI:");
  CHECK_EQ(distinctGlyphs(sample(hotspot, hot, kBase, 900, 50), 0, 15), 3u);

  UiView bt = viewOf(&snap);
  bt.mode = UiMode::Bluetooth;
  Ui ui2;
  ui2.reset(0);
  const UiFrame waiting = ui2.render(bt, 1);
  CHECK_EQ(waiting.top, "BT SPEAKER");
  const std::vector<AnimFrame> pairing = sample(waiting, bt, kBase, 1000, 50);
  CHECK_EQ(distinctGlyphs(pairing, 0, 15), 3u);  // rune, large ring, small ring
  bt.btConnected = true;
  const UiFrame connected = ui2.render(bt, 2);
  CHECK_EQ(distinctGlyphs(sample(connected, bt, kBase, 1000, 50), 0, 15), 1u);
  CHECK_EQ(sample(connected, bt, kBase, 0, 50)[0].nextMs, 1000);
  bt.btAvailable = false;
  CHECK_EQ(distinctGlyphs(sample(ui2.render(bt, 3), bt, kBase, 1000, 50), 0, 15), 1u);

  // the briefing and the notices have no icons
  UiView br = viewOf(&snap);
  Ui ui3;
  ui3.reset(0);
  ui3.startBriefing(0);
  CHECK_EQ(sample(ui3.render(br, 1), br, kBase, 0, 50)[0].used, 0);
}

static void testDots() {
  const UiView v = viewOf(nullptr);
  const UiFrame syncing = pageFrame(v, Page::Home);
  CHECK_EQ(syncing.bottom, "SYNCING...");
  std::set<int> dots;
  Animator a;
  for (uint32_t t = 0; t < 1500; t += 50) {
    const AnimFrame f = a.compose(syncing, v, kBase + t);
    CHECK_EQ(f.bottom.substr(0, 7), "SYNCING");
    int n = 0;
    for (size_t i = 7; i < 10; i++) n += f.bottom[i] == '.';
    dots.insert(n);
    CHECK_EQ(f.bottom.substr(10), "      ");
  }
  CHECK_EQ(dots.size(), 4u);  // 0..3 dots

  const UiFrame notice = mk(UiMode::Notice, Page::Home, 1, "SAVING...", "PLEASE WAIT...");
  Animator b;
  std::set<std::string> tops, bottoms;
  for (uint32_t t = 0; t < 1500; t += 50) {
    const AnimFrame f = b.compose(notice, v, kBase + t);
    tops.insert(f.top);
    bottoms.insert(f.bottom);
    CHECK_EQ(f.top.substr(0, 6), "SAVING");
    CHECK_EQ(f.bottom.substr(0, 11), "PLEASE WAIT");
  }
  CHECK_EQ(tops.size(), 4u);
  CHECK_EQ(bottoms.size(), 4u);

  // "..." alone or a text without dots is left alone
  const UiFrame plain = mk(UiMode::Notice, Page::Home, 2, "...", "A.B");
  Animator c;
  CHECK_EQ(c.compose(plain, v, kBase).top, "...             ");
  CHECK_EQ(c.compose(plain, v, kBase + 400).top, "...             ");
}

static void testRingingBells() {
  const UiView v = viewOf(nullptr);
  UiView ringing = v;
  ringing.mode = UiMode::Ringing;
  Ui ui;
  ui.reset(0);
  const UiFrame f = ui.render(ringing, 1);
  CHECK_EQ(f.top, "*** WAKE UP! ***");
  Animator a;
  std::set<std::string> bells;
  for (uint32_t t = 0; t < 700; t += 40) {
    const AnimFrame o = a.compose(f, ringing, kBase + t);
    checkFrame(o, "ringing");
    CHECK(isGlyphCode(o.top[0]));
    CHECK(isGlyphCode(o.top[15]));
    CHECK_EQ(o.top.substr(4, 8), "WAKE UP!");
    CHECK(o.top[3] == ' ' && o.top[12] == ' ');
    bells.insert(glyphBytes(o, 0, 0));
  }
  CHECK_EQ(bells.size(), 2u);  // swings both ways
}

static int barPixels(const AnimFrame& f, int row, int firstCol) {
  int total = 0;
  for (int i = 0; i < 4; i++) {
    const std::string g = glyphBytes(f, row, firstCol + i);
    if (g.empty()) return -1;
    total += pixels(g, 3);
  }
  return total;
}

static void testProgressBar() {
  const Snapshot snap = makeSnap();
  UiView v = viewOf(&snap);
  v.pomodoroInProgress = true;
  v.pomodoroRunning = true;
  v.pomodoroTotal = 1500;
  const int remainings[] = {1500, 1499, 1400, 1126, 1125, 750, 375, 100, 76, 75, 1, 0};
  int last = -1;
  for (int r : remainings) {
    v.pomodoroRemaining = r;
    const int expected = (1500 - r) * 20 / 1500;
    Ui ui;
    ui.reset(0);
    const UiFrame home = ui.render(v, 1);
    CHECK_EQ(home.bottom.substr(0, 6), "FOCUS ");
    Animator a;
    const AnimFrame o = a.compose(home, v, kBase);
    CHECK_EQ(barPixels(o, 1, 12), expected);
    CHECK(expected >= last);
    last = expected;
    // the digits of the timer stay readable
    CHECK_EQ(o.bottom.substr(0, 8), home.bottom.substr(0, 8));
    CHECK_EQ(o.bottom.substr(9, 2), home.bottom.substr(9, 2));

    const UiFrame timer = pageFrame(v, Page::Timer);
    const AnimFrame t = Animator().compose(timer, v, kBase);
    CHECK_EQ(barPixels(t, 0, 6), expected);
    CHECK_EQ(t.top.substr(0, 5), "FOCUS");
  }
  // wild values
  const int wild[][2] = {{0, 100}, {1500, -5}, {1500, 99999}, {-4, 10}, {0, 0}, {1, 1}, {2000000000, 1999999999}};
  for (const auto& w : wild) {
    v.pomodoroTotal = w[0];
    v.pomodoroRemaining = w[1];
    const UiFrame timer = pageFrame(v, Page::Timer);
    const AnimFrame t = Animator().compose(timer, v, kBase);
    checkFrame(t, "wild progress");
    const int px = barPixels(t, 0, 6);
    CHECK(px >= 0 && px <= 20);
  }
  // an idle timer shows an empty track
  v.pomodoroInProgress = false;
  v.pomodoroRunning = false;
  v.pomodoroTotal = 1500;
  v.pomodoroRemaining = 1500;
  CHECK_EQ(barPixels(Animator().compose(pageFrame(v, Page::Timer), v, kBase), 0, 6), 0);

  // the colon of the timer blinks while it runs, and stays while it is paused
  v.pomodoroInProgress = true;
  v.pomodoroRunning = true;
  v.pomodoroRemaining = 1499;
  v.now = at(9, 30, 3);
  const UiFrame timer = pageFrame(v, Page::Timer);
  CHECK_EQ(Animator().compose(timer, v, kBase).top[13], ' ');
  v.now = at(9, 30, 4);
  CHECK_EQ(Animator().compose(timer, v, kBase).top[13], ':');
  v.pomodoroRunning = false;
  v.now = at(9, 30, 3);
  CHECK_EQ(Animator().compose(pageFrame(v, Page::Timer), v, kBase).top[13], ':');
}

static void testProgressBarIsSmooth() {
  // every pixel step shows: sweeping the whole phase gives 21 different bars
  const Snapshot snap = makeSnap();
  UiView v = viewOf(&snap);
  v.pomodoroInProgress = true;
  v.pomodoroRunning = true;
  v.pomodoroTotal = 1000;
  std::set<int> seen;
  for (int r = 1000; r >= 0; r -= 5) {
    v.pomodoroRemaining = r;
    seen.insert(barPixels(Animator().compose(pageFrame(v, Page::Timer), v, kBase), 0, 6));
  }
  CHECK_EQ(seen.size(), 21u);
}

static void testCelebration() {
  const Snapshot snap = makeSnap();
  for (int focus = 1; focus >= 0; focus--) {
    UiView v = viewOf(&snap);
    v.pomodoroInProgress = true;
    v.pomodoroRunning = true;
    v.pomodoroPhase = focus ? Pomodoro::Phase::Focus : Pomodoro::Phase::Break;
    v.pomodoroTotal = focus ? 1500 : 300;
    Animator a;
    const uint32_t t0 = kBase;
    v.pomodoroRemaining = 3;
    UiFrame home = pageFrame(v, Page::Home);
    CHECK(!a.compose(home, v, t0).busy);
    v.pomodoroRemaining = 2;
    a.compose(pageFrame(v, Page::Home), v, t0 + 1000);
    v.pomodoroRemaining = 1;
    a.compose(pageFrame(v, Page::Home), v, t0 + 2000);

    // the phase ended: stopped, on the other phase
    v.pomodoroRunning = false;
    v.pomodoroInProgress = false;
    v.pomodoroPhase = focus ? Pomodoro::Phase::Break : Pomodoro::Phase::Focus;
    v.pomodoroRemaining = focus ? 300 : 1500;
    v.pomodoroTotal = v.pomodoroRemaining;
    home = pageFrame(v, Page::Home);
    const uint32_t t1 = t0 + 3000;
    const AnimFrame first = a.compose(home, v, t1);
    checkFrame(first, "celebration start");
    CHECK(first.busy);
    CHECK_EQ(blanked(first.top).substr(2, 11) == std::string(focus ? "FOCUS DONE!" : "BREAK DONE!"), false);  // the words open from the middle
    const std::string head = focus ? "FOCUS DONE!" : "BREAK DONE!";
    const std::string tail = focus ? "TAKE A BREAK" : "BACK TO FOCUS";
    uint32_t sparkleChanges = 0;
    std::string last = first.top;
    for (uint32_t dt = 300; dt < 2600; dt += 100) {
      const AnimFrame f = a.compose(home, v, t1 + dt);
      checkFrame(f, "celebration");
      CHECK(f.busy);
      CHECK(f.nextMs <= 100);
      CHECK_EQ(blanked(f.top).substr(2, 11), head);
      CHECK_EQ(blanked(f.bottom).substr(1 + (focus ? 1 : 0), tail.size()), tail);
      if (f.top != last) sparkleChanges++;
      last = f.top;
    }
    CHECK(sparkleChanges >= 8);
    // the words opened in the first 300 ms
    const AnimFrame half = Animator().compose(home, v, t1);  // a fresh animator never celebrates
    CHECK_EQ(blanked(half.top).substr(0, 5), "09:30");
    // after 2.6 s the page wipes back
    const AnimFrame back = a.compose(home, v, t1 + 2600);
    CHECK(back.busy);
    CHECK_EQ(blanked(back.top).substr(2, 11), head);
    const AnimFrame settled = a.compose(home, v, t1 + 2600 + 220);
    CHECK(!settled.busy);
    CHECK_EQ(blanked(settled.top).substr(0, 5), "09:30");
    CHECK(!a.compose(home, v, t1 + 20000).busy);
  }
}

static void testNoFalseCelebration() {
  const Snapshot snap = makeSnap();
  const uint32_t t0 = kBase;
  {  // paused near the end
    UiView v = viewOf(&snap);
    v.pomodoroInProgress = true;
    v.pomodoroRunning = true;
    v.pomodoroRemaining = 2;
    Animator a;
    a.compose(pageFrame(v, Page::Home), v, t0);
    v.pomodoroRunning = false;
    CHECK(!a.compose(pageFrame(v, Page::Home), v, t0 + 1000).busy);
  }
  {  // another phase chosen by hand in the middle of a run
    UiView v = viewOf(&snap);
    v.pomodoroInProgress = true;
    v.pomodoroRunning = true;
    v.pomodoroRemaining = 900;
    Animator a;
    a.compose(pageFrame(v, Page::Home), v, t0);
    v.pomodoroRunning = false;
    v.pomodoroInProgress = false;
    v.pomodoroPhase = Pomodoro::Phase::Break;
    v.pomodoroRemaining = 300;
    CHECK(!a.compose(pageFrame(v, Page::Home), v, t0 + 1000).busy);
  }
  {  // it ended while an alarm was ringing: no celebration, and none later
    UiView v = viewOf(&snap);
    v.pomodoroInProgress = true;
    v.pomodoroRunning = true;
    v.pomodoroRemaining = 1;
    Animator a;
    a.compose(pageFrame(v, Page::Home), v, t0);
    v.pomodoroRunning = false;
    v.pomodoroInProgress = false;
    v.pomodoroPhase = Pomodoro::Phase::Break;
    v.mode = UiMode::Ringing;
    Ui ui;
    ui.reset(0);
    a.compose(ui.render(v, 1), v, t0 + 1000);
    v.mode = UiMode::Normal;
    const UiFrame home = pageFrame(v, Page::Home);
    const AnimFrame f = a.compose(home, v, t0 + 5000);
    CHECK(f.top.find("DONE") == std::string::npos);
  }
  {  // a mode change ends the celebration at once
    UiView v = viewOf(&snap);
    v.pomodoroInProgress = true;
    v.pomodoroRunning = true;
    v.pomodoroRemaining = 1;
    Animator a;
    a.compose(pageFrame(v, Page::Home), v, t0);
    v.pomodoroRunning = false;
    v.pomodoroInProgress = false;
    v.pomodoroPhase = Pomodoro::Phase::Break;
    const UiFrame home = pageFrame(v, Page::Home);
    CHECK(a.compose(home, v, t0 + 1000).busy);
    v.mode = UiMode::Notice;
    const UiFrame notice = mk(UiMode::Notice, Page::Home, 77, "SAVED", "OK");
    for (uint32_t dt = 0; dt < 800; dt += 100) {
      const AnimFrame f = a.compose(notice, v, t0 + 1100 + dt);
      CHECK(f.top.find("DONE") == std::string::npos);
    }
  }
}

static void testIdlePlane() {
  UiView v = viewOf(nullptr);
  v.online = true;
  const UiFrame home = mk(UiMode::Normal, Page::Home, 1, "09:30 NOVA", "SYNCED");
  Animator a;
  a.compose(home, v, 0);
  int flights = 0;
  bool busyOutside = false;
  int cellsSeen[16] = {};
  for (uint32_t t = 1000; t < 200000; t += 70) {
    const AnimFrame f = a.compose(home, v, t);
    checkFrame(f, "plane");
    const uint32_t phase = t % 60000;
    const bool inFlight = phase >= 30000 && phase < 30000 + 86 * 70;
    if (f.busy && !inFlight) busyOutside = true;
    bool plane = false;
    for (int row = 0; row < 2; row++) {
      for (int col = 0; col < 16; col++) {
        const std::string g = glyphBytes(f, row, col);
        if (g.empty()) continue;
        if (row == 0 && col == 15) continue;  // the Wi-Fi bars
        plane = true;
        cellsSeen[col]++;
      }
    }
    if (plane) {
      flights++;
      CHECK(inFlight);
      CHECK(f.busy);
    }
    // the text stays
    CHECK_EQ(f.top.substr(0, 10), "09:30 NOVA");
    CHECK_EQ(f.bottom.substr(0, 6), "SYNCED");
  }
  CHECK(flights > 100);
  CHECK(!busyOutside);
  CHECK(cellsSeen[15] > 0);  // it flies out at the right, over the free cells of the bottom row
  CHECK(cellsSeen[6] > 0);
  CHECK_EQ(cellsSeen[0], 0);  // the text hides it

  // no free cell, no plane and no busy
  const UiFrame full = mk(UiMode::Normal, Page::Home, 2, "ABCDEFGHIJKLMNOP", "ABCDEFGHIJKLMNOP");
  Animator b;
  b.compose(full, v, 0);
  for (uint32_t t = 30000; t < 37000; t += 70) {
    const AnimFrame f = b.compose(full, v, t);
    CHECK(!f.busy);
    CHECK_EQ(f.top, "ABCDEFGHIJKLMNOP");
    CHECK_EQ(f.bottom, "ABCDEFGHIJKLMNOP");
  }

  // other pages and modes do not get a plane
  const UiFrame tasks = mk(UiMode::Normal, Page::Tasks, 3, "TASKS", "");
  Animator c;
  c.compose(tasks, v, 0);
  for (uint32_t t = 30000; t < 37000; t += 70) CHECK(!c.compose(tasks, v, t).busy);
}

static void testSplash() {
  Animator a;
  const uint32_t total = 3000;
  AnimFrame first = a.splash(0, total, "NOVA HUB");
  checkFrame(first, "splash start");
  CHECK(first.busy);
  CHECK_EQ(blanked(first.top).substr(0, 16), std::string(16, ' '));  // no title yet
  AnimFrame last = a.splash(total, total, "NOVA HUB");
  checkFrame(last, "splash end");
  CHECK(!last.busy);
  CHECK_EQ(last.top, "    NOVA HUB    ");  // the title stays, centred
  CHECK_EQ(barPixels(last, 1, 0), 20);
  for (int col = 0; col < 16; col++) CHECK_EQ(glyphBytes(last, 1, col), glyphBytes(last, 1, 0));
  CHECK_EQ(a.splash(total + 5000, total, "NOVA HUB").top, last.top);

  // the bar grows by itself and the title appears from the left behind the plane
  int filledBefore = -1;
  int lettersBefore = -1;
  bool planeSeen = false;
  for (uint32_t t = 0; t <= total; t += 30) {
    const AnimFrame f = a.splash(t, total, "NOVA HUB");
    checkFrame(f, "splash");
    CHECK_EQ(f.busy, t < total);
    int px = 0;
    for (int col = 0; col < 16; col++) px += pixels(glyphBytes(f, 1, col), 3);
    CHECK_EQ(px, static_cast<int>(static_cast<uint64_t>(t) * 80 / total));
    CHECK(px >= filledBefore);
    filledBefore = px;
    int letters = 0;
    for (char c : f.top) letters += c != ' ' && !isGlyphCode(c);
    CHECK(letters >= lettersBefore);
    lettersBefore = letters;
    for (char c : f.top) planeSeen = planeSeen || isGlyphCode(c);
    // every letter shown is in its place
    for (size_t col = 0; col < 16; col++) {
      if (f.top[col] != ' ' && !isGlyphCode(f.top[col])) CHECK_EQ(f.top[col], last.top[col]);
    }
  }
  CHECK(planeSeen);

  // odd arguments
  const char* titles[] = {"", " ", "A", "THIS TITLE IS MUCH TOO LONG FOR THE ROW", "   PADDED   ", "TAB\tCTL\x01\x07\x7F\xFF"};
  const uint32_t totals[] = {0, 1, 2, 3000, 0xFFFFFFFFu};
  for (const char* title : titles) {
    for (uint32_t tot : totals) {
      for (uint32_t el : {0u, 1u, 77u, 1500u, 3000u, 0x7FFFFFFFu, 0xFFFFFFFFu}) {
        const AnimFrame f = a.splash(el, tot, title);
        checkFrame(f, "splash odd");
        CHECK_EQ(f.busy, el < std::max<uint32_t>(tot, 1));
      }
    }
  }
}

static void testDeterminism() {
  const Snapshot snap = makeSnap("Light rain");
  UiView v = viewOf(&snap);
  const UiFrame home = pageFrame(v, Page::Home);
  const UiFrame weather = pageFrame(v, Page::Weather);
  for (uint32_t t : {kBase, kBase + 333u, 0xFFFFFF00u, 5u}) {
    Animator a, b;
    a.compose(home, v, t - 1000);
    b.compose(home, v, t - 1000);
    const AnimFrame x1 = a.compose(weather, v, t);
    const AnimFrame x2 = a.compose(weather, v, t);  // same time again
    const AnimFrame y = b.compose(weather, v, t);
    CHECK(sameFrame(x1, x2));
    CHECK(sameFrame(x1, y));
    CHECK(sameFrame(a.compose(weather, v, t + 100), b.compose(weather, v, t + 100)));
  }

  // reset starts over: the first frame has no transition
  Animator a;
  a.compose(home, v, kBase);
  a.compose(weather, v, kBase + 1000);
  a.reset();
  const AnimFrame afterReset = a.compose(weather, v, kBase + 1010);
  CHECK(!afterReset.busy);
  CHECK(sameFrame(afterReset, Animator().compose(weather, v, kBase + 1010)));
  a.reset();
  a.reset();
  CHECK(sameFrame(a.compose(home, v, 77), Animator().compose(home, v, 77)));
}

static void testNeverOverwritesText() {
  const Snapshot snap = makeSnap();
  const char* conditions[] = {"Clear sky", "Light rain", "Dust"};
  for (const char* cond : conditions) {
    Snapshot s = makeSnap(cond);
    UiView v = viewOf(&s);
    for (UiMode mode : {UiMode::Normal, UiMode::Ringing, UiMode::Hotspot, UiMode::Bluetooth, UiMode::Notice}) {
      v.mode = mode;
      v.noticeTop = "SYNCING...";
      v.noticeBottom = "WAIT...";
      for (int page = 0; page <= static_cast<int>(Page::Status); page++) {
        for (int part = 0; part < 3; part++) {
          Ui ui;
          ui.reset(0);
          ui.gotoPage(static_cast<Page>(page), 0);
          for (int i = 0; i < part; i++) ui.nextItem(0);
          for (uint32_t t : {1u, 2000u, 4500u, 7000u, 61000u}) {
            const UiFrame f = ui.render(v, t);
            for (uint32_t when : {kBase, kBase + 150u, kBase + 333u, kBase + 30000u, kBase + 31000u, kBase + 32000u}) {
              v.now = at(9, 30, static_cast<int>(when / 1000 % 60));
              const AnimFrame o = Animator().compose(f, v, when);
              checkFrame(o, "readable");
              checkReadable(f, o, "readable");
            }
          }
        }
      }
    }
  }
  (void)snap;
}

static std::string randomText(size_t maxLen) {
  static const char alphabet[] = "ABCXYZ 0123456789:.-!*()";
  std::string s;
  const size_t length = rnd(static_cast<uint32_t>(maxLen) + 1);
  for (size_t i = 0; i < length; i++) {
    if (rnd(8) == 0) s += static_cast<char>(rnd(256));  // any byte, also 0
    else s += alphabet[rnd(sizeof(alphabet) - 1)];
  }
  return s;
}

static void testFuzzFrames() {
  // arbitrary UiFrames, views and times, also across the millisecond wrap
  const uint32_t bases[] = {0u, 1000u, 0xFFFFFFFFu - 5000u, 0xFFFFFFFFu - 100u, 0x80000000u};
  Animator a;
  UiView plainView = viewOf(nullptr);
  Snapshot snap = makeSnap();
  for (int round = 0; round < 40; round++) {
    a.reset();
    uint32_t t = bases[round % 5];
    for (int i = 0; i < 400; i++) {
      UiFrame f;
      f.top = randomText(rnd(4) == 0 ? 40 : 16);
      f.bottom = randomText(rnd(4) == 0 ? 40 : 16);
      f.mode = static_cast<UiMode>(rnd(5));
      f.page = static_cast<Page>(rnd(9));
      f.part = static_cast<int>(rnd(5)) - 1;
      f.screen = rnd(6);
      f.direction = rnd(2) ? 1 : -1;
      UiView v = rnd(3) ? viewOf(&snap) : plainView;
      v.now = at(static_cast<int>(rnd(24)), static_cast<int>(rnd(60)), static_cast<int>(rnd(60)));
      v.clockValid = rnd(4) != 0;
      v.wifiConnected = rnd(2);
      v.rssi = static_cast<int>(rnd(200)) - 150;
      v.online = rnd(2);
      v.pomodoroRunning = rnd(2);
      v.pomodoroInProgress = rnd(2);
      v.pomodoroPhase = rnd(2) ? Pomodoro::Phase::Focus : Pomodoro::Phase::Break;
      v.pomodoroRemaining = static_cast<int>(rnd(3000)) - 200;
      v.pomodoroTotal = static_cast<int>(rnd(3000)) - 100;
      v.btAvailable = rnd(2);
      v.btConnected = rnd(2);
      if (rnd(10) == 0) v.pomodoroRemaining = static_cast<int>(rnd(7));
      snap.weather.condition = randomText(20);
      snap.weather.valid = rnd(5) != 0;
      t += rnd(5) == 0 ? rnd(80000) : rnd(400);
      const AnimFrame out = a.compose(f, v, t);
      checkFrame(out, "fuzz frames");
      if (rnd(3) == 0) CHECK(sameFrame(out, a.compose(f, v, t)));  // the same call again
    }
  }
}

static void testFuzzUi() {
  // the real Ui under random button presses, modes and data
  Snapshot snap = makeSnap();
  const uint32_t bases[] = {0u, 3000u, 0xFFFFFFFFu - 20000u, 0xFFFFFFFFu - 500u};
  uint32_t busyFrames = 0, frames = 0;
  for (int round = 0; round < 24; round++) {
    Ui ui;
    Animator a;
    uint32_t t = bases[round % 4];
    ui.reset(t);
    UiView v = viewOf(&snap);
    for (int i = 0; i < 1500; i++) {
      t += rnd(10) == 0 ? rnd(6000) : rnd(250);
      switch (rnd(30)) {
        case 0: ui.nextPage(t); break;
        case 1: ui.previousPage(t); break;
        case 2: ui.nextItem(t); break;
        case 3: ui.startBriefing(t); break;
        case 4: ui.gotoPage(static_cast<Page>(rnd(9)), t); break;
        case 5: v.mode = static_cast<UiMode>(rnd(5)); break;
        case 6: v.snapshot = v.snapshot ? nullptr : &snap; break;
        case 7: v.pomodoroInProgress = rnd(2); v.pomodoroRunning = rnd(2); v.pomodoroRemaining = static_cast<int>(rnd(1600)); break;
        case 8: v.online = rnd(2); v.wifiConnected = rnd(2); v.rssi = -static_cast<int>(rnd(100)); break;
        case 9: v.noticeTop = randomText(18); v.noticeBottom = randomText(30); v.ringLabel = randomText(30); break;
        case 10: snap.weather.condition = randomText(14); break;
        case 11: v.pomodoroPhase = rnd(2) ? Pomodoro::Phase::Focus : Pomodoro::Phase::Break; break;
        default: break;
      }
      v.now = at(static_cast<int>(rnd(24)), static_cast<int>(rnd(60)), static_cast<int>((t / 1000) % 60));
      const UiFrame f = ui.render(v, t);
      const AnimFrame o = a.compose(f, v, t);
      checkFrame(o, "fuzz ui");
      frames++;
      busyFrames += o.busy;
      // a fresh animator shows the Ui text and icons only
      checkReadable(f, Animator().compose(f, v, t), "fuzz ui readable");
    }
  }
  CHECK(frames > 0 && busyFrames < frames);
}

static void testEffectsEndUnderFuzz() {
  // whatever happened before, an unchanged screen stops being busy within a second (outside the plane flight)
  Snapshot snap = makeSnap();
  for (int round = 0; round < 300; round++) {
    Animator a;
    UiView v = viewOf(rnd(2) ? &snap : nullptr);
    uint32_t t = kBase + rnd(30000);
    for (int i = 0; i < 6; i++) {
      UiFrame f = mk(static_cast<UiMode>(rnd(5)), static_cast<Page>(rnd(9)), rnd(4), randomText(16), randomText(16), rnd(2) ? 1 : -1);
      t += rnd(300);
      a.compose(f, v, t);
      if (i == 5) {
        // the celebration, a transition, a wipe: all over after 3 s
        const uint32_t later = (t / 60000) * 60000 + 3000 + rnd(20000);
        const AnimFrame settled = a.compose(f, v, later < t + 3000 ? t + 3000 : later);
        const uint32_t phase = (later < t + 3000 ? t + 3000 : later) % 60000;
        if (phase < 30000 || phase >= 36500) {
          g_checks++;
          if (settled.busy) {
            g_failures++;
            std::cerr << "still busy after 3 s\n";
          }
        }
      }
    }
  }
}

static void testGlyphBudget() {
  // the busiest Home frame: sky + progress bar (empty, partial, full) + the plane in two parts
  Snapshot snap = makeSnap("Light rain");
  UiView v = viewOf(&snap);
  v.pomodoroInProgress = true;
  v.pomodoroRunning = true;
  v.pomodoroRemaining = 700;
  v.pomodoroTotal = 1500;
  Ui ui;
  ui.reset(0);
  const UiFrame home = ui.render(v, 1);
  Animator a;
  int most = 0;
  for (uint32_t t = 30000; t < 37000; t += 35) {
    const AnimFrame f = a.compose(home, v, t);
    checkFrame(f, "glyph budget");
    int n = 0;
    for (int i = 1; i < 8; i++) n += (f.used >> i) & 1;
    most = std::max(most, n);
  }
  CHECK(most <= 7);
  CHECK(most >= 4);
}

int main() {
  testFirstFrame();
  testSlideDirection();
  testSameTextHasNoEffect();
  testEffectsEnd();
  testClockColon();
  testWeatherIcons();
  testWifiBars();
  testPageIcons();
  testDots();
  testRingingBells();
  testProgressBar();
  testProgressBarIsSmooth();
  testCelebration();
  testNoFalseCelebration();
  testIdlePlane();
  testSplash();
  testDeterminism();
  testNeverOverwritesText();
  testGlyphBudget();
  testWrapAround();

  // transitions at several starting points, some just before the millisecond counter wraps
  const uint32_t starts[] = {0u, 1000u, 0xFFFFFFFFu - 300u, 0xFFFFFFFFu - 4000u, 0xFFFFFFFFu - 25000u};
  for (uint32_t t0 : starts) {
    testSlide(t0);
    testWipe(t0);
    testIrisAndBlink(t0);
  }

  testFuzzFrames();
  testFuzzUi();
  testEffectsEndUnderFuzz();

  if (g_failures == 0) {
    std::cout << "All " << g_checks << " checks passed.\n";
    return 0;
  }
  std::cerr << g_failures << " of " << g_checks << " checks failed.\n";
  return 1;
}
