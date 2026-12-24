// Host-side checks for the display logic in nova_ui.cpp, using the real server data in
// test/fixtures/sync_response.json. Run them with test/run_tests.sh test_ui.
#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <initializer_list>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

#include "../config.h"
#include "../nova_core.h"
#include "../nova_json.h"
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

static const uint32_t kAutoStart = NOVA_AUTO_START_MS;
static const uint32_t kAutoPage = NOVA_PAGE_AUTO_MS;

static Snapshot g_snap;  // the real server data

static std::string readFile(const char* path) {
  std::ifstream in(path);
  std::stringstream ss;
  ss << in.rdbuf();
  return ss.str();
}

static void loadFixture() {
  SyncResponse r;
  if (!parseSyncResponse(readFile(FIXTURE_PATH), r) || !r.hasSnapshot) {
    std::cerr << "cannot read the fixture " << FIXTURE_PATH << "\n";
    std::exit(2);
  }
  g_snap = r.snapshot;
}

static ClockTime at(int hour, int minute) {
  ClockTime t;
  t.year = 2026;
  t.month = 12;
  t.day = 23;
  t.hour = hour;
  t.minute = minute;
  return t;
}

// Normal mode, 09:30, the server answers, the timer is idle at 30:00.
static UiView normalView() {
  UiView v;
  v.snapshot = &g_snap;
  v.now = at(9, 30);
  v.clockValid = true;
  v.online = true;
  v.pomodoroRemaining = 1800;
  return v;
}

static UiView noDataView() {
  UiView v = normalView();
  v.snapshot = nullptr;
  return v;
}

static UiView modeView(UiMode mode) {
  UiView v = normalView();
  v.mode = mode;
  return v;
}

static ScreenContext contextOf(const UiView& v) {
  ScreenContext c;
  c.snap = v.snapshot;
  c.now = v.now;
  c.clockValid = v.clockValid;
  c.online = v.online;
  c.pomodoroRemaining = v.pomodoroRemaining;
  c.pomodoroInProgress = v.pomodoroInProgress;
  c.pomodoroRunning = v.pomodoroRunning;
  c.pomodoroPhase = v.pomodoroPhase;
  return c;
}

static bool isRow(const std::string& s) {
  if (s.size() > 16) return false;
  for (unsigned char c : s) {
    if (c < 0x20 || c > 0x7E) return false;
  }
  return true;
}

// Renders one frame and checks that the display can show it (16 printable ASCII characters at most).
static UiFrame show(Ui& ui, const UiView& view, uint32_t t) {
  const UiFrame f = ui.render(view, t);
  g_checks++;
  if (!isRow(f.top) || !isRow(f.bottom)) {
    g_failures++;
    std::cerr << "not displayable at t=" << t << ": [" << f.top << "] [" << f.bottom << "]\n";
  }
  return f;
}

static std::string rows(const UiFrame& f) { return f.top + "|" + f.bottom; }

static void checkRows(const std::string& what, const UiFrame& f, const std::string& expected, int line) {
  g_checks++;
  if (rows(f) != expected) {
    g_failures++;
    std::cerr << "line " << line << ": " << what << "\n    got:      [" << rows(f) << "]\n    expected: [" << expected << "]\n";
  }
}
#define CHECK_ROWS(what, frame, expected) checkRows((what), (frame), (expected), __LINE__)

static std::string pageName(const Ui& ui) {
  static const char* const names[] = {"Home", "Schedule", "Weather", "Tasks", "Habits", "Timer", "Alarm", "Brief", "Status"};
  return names[static_cast<int>(ui.page())];
}

// What the bottom row shows before the text starts to move.
static std::string first16(const std::string& text) { return marquee(text, 16, 0); }

// Renders a frame every 100 ms for `lengthMs`; true when the bottom row contained `piece` at some moment.
static bool bottomShows(Ui& ui, const UiView& view, uint32_t fromMs, uint32_t lengthMs, const std::string& piece) {
  for (uint32_t dt = 0; dt < lengthMs; dt += 100) {
    if (show(ui, view, fromMs + dt).bottom.find(piece) != std::string::npos) return true;
  }
  return false;
}

// ---- Pages -------------------------------------------------------------------------

static void testPageButtons() {
  Ui ui;
  ui.reset(0);
  CHECK_EQ(pageName(ui), "Home");

  const char* forward[] = {"Schedule", "Weather", "Tasks", "Habits", "Timer", "Alarm", "Brief", "Status", "Home"};
  for (const char* name : forward) {
    ui.nextPage(100);
    CHECK_EQ(pageName(ui), name);
  }
  ui.previousPage(200);  // from Home back to the last page
  CHECK_EQ(pageName(ui), "Status");
  const char* backward[] = {"Brief", "Alarm", "Timer", "Habits", "Tasks", "Weather", "Schedule", "Home"};
  for (const char* name : backward) {
    ui.previousPage(300);
    CHECK_EQ(pageName(ui), name);
  }

  ui.gotoPage(Page::Alarm, 400);
  CHECK_EQ(pageName(ui), "Alarm");
  ui.nextPage(500);
  CHECK_EQ(pageName(ui), "Brief");
}

static void testPageTexts() {
  Ui ui;
  ui.reset(0);
  UiView v = normalView();
  const struct {
    Page page;
    const char* text;
  } cases[] = {
      {Page::Home, "09:30 24C PCLDY|09:00 Team sync"},
      {Page::Schedule, "ALL DAY      1/4|Holiday"},
      {Page::Weather, "24C FEELS 26C|Partly Cloudy - "},
      {Page::Tasks, "TASKS: 4 OPEN|1 Buy milk"},
      {Page::Habits, "HABITS 1/3 DONE|Stretch"},
      {Page::Timer, "FOCUS      30:00|B:START HOLD:RST"},
      {Page::Alarm, "NEXT ALARM|06:45 Wake up"},
      {Page::Brief, "Good morning. It|is 24 degrees"},
      {Page::Status, "WIFI OFFLINE|NOT CONNECTED"},
  };
  for (const auto& c : cases) {
    ui.gotoPage(c.page, 100);
    CHECK_ROWS(pageName(ui), show(ui, v, 100), c.text);
  }

  // The timer state and the clock reach the screens.
  v.pomodoroPhase = Pomodoro::Phase::Break;
  v.pomodoroRemaining = 300;
  v.pomodoroInProgress = true;
  v.pomodoroRunning = true;
  ui.gotoPage(Page::Timer, 200);
  CHECK_EQ(rows(show(ui, v, 200)), "BREAK      05:00|B:PAUSE HOLD:RST");
  ui.gotoPage(Page::Home, 300);
  CHECK_EQ(rows(show(ui, v, 300)), "09:30 24C PCLDY|BREAK 05:00");
  v.pomodoroRunning = false;
  ui.gotoPage(Page::Timer, 400);
  CHECK_EQ(show(ui, v, 400).bottom, "B:CONT HOLD:RST");
  v.clockValid = false;
  ui.gotoPage(Page::Home, 500);
  CHECK_EQ(show(ui, v, 500).top, "--:-- 24C PCLDY");

  // Before the first sync every page says so, and nothing crashes.
  Ui bare;
  bare.reset(0);
  const UiView none = noDataView();
  CHECK_EQ(rows(show(bare, none, 10)), "09:30 NOVA|SYNCING...");
  bare.gotoPage(Page::Schedule, 20);
  CHECK_EQ(rows(show(bare, none, 20)), "SCHEDULE|NO DATA YET");
  bare.gotoPage(Page::Alarm, 30);
  CHECK_EQ(rows(show(bare, none, 30)), "ALARMS|NO DATA YET");
  bare.gotoPage(Page::Brief, 40);
  CHECK_EQ(rows(show(bare, none, 40)), "BRIEFING|NOTHING YET");
}

static void testNextItem() {
  Ui ui;
  ui.reset(0);
  UiView v = normalView();

  ui.gotoPage(Page::Schedule, 0);
  const char* schedule[] = {"ALL DAY      1/4", "09:00-10:00  2/4", "11:00-12:00  3/4", "18:30-20:00  4/4"};
  for (int i = 0; i < 9; i++) {  // twice around
    CHECK_EQ(show(ui, v, 10).top, schedule[i % 4]);
    ui.nextItem(10);
  }

  ui.gotoPage(Page::Tasks, 20);
  const std::string tasks[] = {"1 Buy milk", first16("2 Send the invoice"), "3 Book dentist"};
  for (int i = 0; i < 7; i++) {
    CHECK_EQ(show(ui, v, 20).bottom, tasks[i % 3]);
    ui.nextItem(20);
  }

  ui.gotoPage(Page::Habits, 30);
  const char* habits[] = {"Stretch", "Read 10 pages"};
  for (int i = 0; i < 5; i++) {
    CHECK_EQ(show(ui, v, 30).bottom, habits[i % 2]);
    ui.nextItem(30);
  }

  ui.gotoPage(Page::Weather, 40);  // two parts
  for (int i = 0; i < 5; i++) {
    const UiFrame f = show(ui, v, 40);
    if (i % 2 == 0) {
      CHECK_EQ(f.top, "24C FEELS 26C");
      CHECK_EQ(f.bottom, first16("Partly Cloudy - Kochi"));
    } else {
      CHECK_EQ(f.top, "HIGH 29C LOW 20C");
      CHECK_EQ(f.bottom, first16("RAIN 40% WIND 12KMH"));
    }
    ui.nextItem(40);
  }

  v.wifiConnected = true;  // three parts
  v.ssid = "Home WiFi";
  v.ip = "192.168.1.57";
  v.rssi = -61;
  ui.gotoPage(Page::Status, 50);
  const std::string tops[] = {"WIFI Home WiFi", "SERVER OK", std::string("NOVA HUB V") + NOVA_FIRMWARE_VERSION};
  for (int i = 0; i < 7; i++) {
    CHECK_EQ(show(ui, v, 50).top, tops[i % 3]);
    ui.nextItem(50);
  }

  // Pages without items ignore it.
  for (Page p : {Page::Home, Page::Timer, Page::Alarm, Page::Brief}) {
    ui.gotoPage(p, 60);
    const std::string before = rows(show(ui, v, 60));
    ui.nextItem(60);
    ui.nextItem(60);
    CHECK_EQ(rows(show(ui, v, 60)), before);
  }
}

static void testItemsStartAtZero() {
  const UiView v = normalView();
  Ui ui;
  ui.reset(0);
  ui.gotoPage(Page::Schedule, 0);
  ui.nextItem(0);
  ui.nextItem(0);
  CHECK_EQ(show(ui, v, 1).top, "11:00-12:00  3/4");
  ui.nextPage(2);  // Weather
  ui.nextItem(2);  // part 2
  CHECK_EQ(show(ui, v, 3).top, "HIGH 29C LOW 20C");
  ui.previousPage(4);  // Schedule again, first item
  CHECK_EQ(show(ui, v, 5).top, "ALL DAY      1/4");
  ui.nextPage(6);  // Weather again, first part
  CHECK_EQ(show(ui, v, 7).top, "24C FEELS 26C");

  ui.gotoPage(Page::Status, 8);
  ui.nextItem(8);
  ui.gotoPage(Page::Home, 9);
  ui.gotoPage(Page::Status, 10);
  CHECK_EQ(show(ui, v, 11).top, "WIFI OFFLINE");
}

// ---- Marquee ------------------------------------------------------------------------

static void testMarquee(uint32_t t0) {
  const std::string text = "11:00 Design review with a really long titl...";
  UiView v = normalView();
  v.now = at(10, 15);  // the team sync is over, the design review is next

  // Still for 1200 ms, then one character every 350 ms.
  Ui ui;
  ui.reset(t0);
  CHECK_EQ(show(ui, v, t0).bottom, "11:00 Design rev");
  CHECK_EQ(show(ui, v, t0 + 1199).bottom, "11:00 Design rev");
  CHECK_EQ(show(ui, v, t0 + 1200).bottom, "1:00 Design revi");
  CHECK_EQ(show(ui, v, t0 + 1549).bottom, marquee(text, 16, 1));
  CHECK_EQ(show(ui, v, t0 + 1550).bottom, marquee(text, 16, 2));
  CHECK_EQ(show(ui, v, t0 + 1899).bottom, marquee(text, 16, 2));
  CHECK_EQ(show(ui, v, t0 + 1900).bottom, marquee(text, 16, 3));
  CHECK_EQ(show(ui, v, t0 + 1200 + 350 * 9).bottom, marquee(text, 16, 10));
  CHECK_EQ(show(ui, v, t0 + 1200 + 350 * 9 + 349).bottom, marquee(text, 16, 10));
  CHECK_EQ(show(ui, v, t0 + 1200 + 350 * 9 + 350).bottom, marquee(text, 16, 11));
  CHECK_EQ(show(ui, v, t0 + 1200 + 350 * 9 + 350).top, "10:15 24C PCLDY");  // only the bottom row moves

  // After a whole round (text plus the gap) it is back at the start and keeps going.
  const uint32_t round = static_cast<uint32_t>(text.size() + 4);
  CHECK_EQ(show(ui, v, t0 + 1200 + 350 * (round - 1)).bottom, marquee(text, 16, 0));
  CHECK_EQ(show(ui, v, t0 + 1200 + 350 * round).bottom, marquee(text, 16, 1));

  // New text starts still again.
  Ui b;
  b.reset(t0);
  show(b, v, t0);
  CHECK_EQ(show(b, v, t0 + 3000).bottom, marquee(text, 16, 6));
  v.now = at(12, 30);  // now the evening class is next
  const std::string evening = "18:30 Evening class";
  CHECK_EQ(show(b, v, t0 + 3100).bottom, first16(evening));
  CHECK_EQ(show(b, v, t0 + 3100 + 1199).bottom, first16(evening));
  CHECK_EQ(show(b, v, t0 + 3100 + 1200).bottom, marquee(evening, 16, 1));

  // A page change starts the same text from the beginning.
  v.now = at(10, 15);
  Ui c;
  c.reset(t0);
  show(c, v, t0);
  CHECK_EQ(show(c, v, t0 + 2000).bottom, marquee(text, 16, 3));
  c.nextPage(t0 + 2050);
  CHECK_EQ(show(c, v, t0 + 2050).top, "ALL DAY      1/3");
  c.previousPage(t0 + 2100);
  CHECK_EQ(show(c, v, t0 + 2100).bottom, first16(text));
  CHECK_EQ(show(c, v, t0 + 2100 + 1199).bottom, first16(text));
  CHECK_EQ(show(c, v, t0 + 2100 + 1200).bottom, marquee(text, 16, 1));

  // A notice in between: the text appears again afterwards, even when the notice says the same.
  Ui d;
  d.reset(t0);
  show(d, v, t0);
  CHECK_EQ(show(d, v, t0 + 3000).bottom, marquee(text, 16, 6));
  UiView notice = v;
  notice.mode = UiMode::Notice;
  notice.noticeTop = "SYNCING...";
  notice.noticeBottom = text;
  CHECK_EQ(show(d, notice, t0 + 3100).bottom, first16(text));
  CHECK_EQ(show(d, v, t0 + 4100).bottom, first16(text));
  CHECK_EQ(show(d, v, t0 + 4100 + 1200).bottom, marquee(text, 16, 1));

  // Short text never moves.
  Ui e;
  e.reset(t0);
  const UiView early = normalView();
  for (uint32_t dt = 0; dt < 15000; dt += 500) CHECK_EQ(show(e, early, t0 + dt).bottom, "09:00 Team sync");
}

static void testMarqueeOnItemPress(uint32_t t0) {
  // One task only: pressing the button shows the same long text again, from the beginning.
  Snapshot one = g_snap;
  one.topTasks = {"Write the long report"};
  UiView v = normalView();
  v.snapshot = &one;
  const std::string text = "1 Write the long report";

  Ui ui;
  ui.reset(t0);
  ui.gotoPage(Page::Tasks, t0);
  CHECK_EQ(show(ui, v, t0).bottom, first16(text));
  CHECK_EQ(show(ui, v, t0 + 1200).bottom, marquee(text, 16, 1));
  CHECK_EQ(show(ui, v, t0 + 2000).bottom, marquee(text, 16, 3));
  ui.nextItem(t0 + 2100);
  CHECK_EQ(show(ui, v, t0 + 2100).bottom, first16(text));
  CHECK_EQ(show(ui, v, t0 + 2100 + 1199).bottom, first16(text));
  CHECK_EQ(show(ui, v, t0 + 2100 + 1200).bottom, marquee(text, 16, 1));

  // Going to the same page again starts over as well.
  ui.gotoPage(Page::Tasks, t0 + 4000);
  CHECK_EQ(show(ui, v, t0 + 4000).bottom, first16(text));
  CHECK_EQ(show(ui, v, t0 + 4000 + 1199).bottom, first16(text));
  CHECK_EQ(show(ui, v, t0 + 4000 + 1200).bottom, marquee(text, 16, 1));
}

// The server answering or not, or the clock moving on, must not make a long text start again.
static void testMarqueeKeepsGoing(uint32_t t0) {
  const std::string text = "11:00 Design review with a really long titl...";
  UiView v = normalView();
  v.now = at(10, 15);

  Ui ui;
  ui.reset(t0);
  show(ui, v, t0);
  CHECK_EQ(show(ui, v, t0 + 3000).bottom, marquee(text, 16, 6));
  v.online = false;
  CHECK_EQ(rows(show(ui, v, t0 + 3100)), "10:15 24C PCLDY!|" + marquee(text, 16, 6));
  v.now = at(10, 16);
  CHECK_EQ(rows(show(ui, v, t0 + 3500)), "10:16 24C PCLDY!|" + marquee(text, 16, 7));
  v.online = true;
  CHECK_EQ(rows(show(ui, v, t0 + 3850)), "10:16 24C PCLDY|" + marquee(text, 16, 8));

  // Flipping every frame, with a new minute every second, changes nothing about the sliding text.
  Ui flip;
  flip.reset(t0);
  show(flip, v, t0);
  for (uint32_t dt = 100; dt <= 10000; dt += 100) {
    v.online = (dt / 100) % 2 == 0;
    v.now = at(10, 15 + static_cast<int>((dt / 1000) % 2));
    const size_t step = dt < 1200 ? 0u : 1u + (dt - 1200) / 350;
    CHECK_EQ(show(flip, v, t0 + dt).bottom, marquee(text, 16, step));
  }
}

// ---- Auto rotation ------------------------------------------------------------------

// Moves time on in steps of NOVA_PAGE_AUTO_MS and checks the page after each step.
static uint32_t expectRotation(Ui& ui, const UiView& v, uint32_t t, std::initializer_list<const char*> pages) {
  for (const char* name : pages) {
    const std::string previous = pageName(ui);
    show(ui, v, t + kAutoPage - 1);
    CHECK_EQ(pageName(ui), previous);  // not one millisecond early
    t += kAutoPage;
    show(ui, v, t);
    CHECK_EQ(pageName(ui), name);
    show(ui, v, t);
    CHECK_EQ(pageName(ui), name);  // and only one step at a time
  }
  return t;
}

static void testAutoRotation(uint32_t t0) {
  const UiView v = normalView();
  Ui ui;
  ui.reset(t0);

  // Nothing happens before NOVA_AUTO_START_MS, then it steps every NOVA_PAGE_AUTO_MS.
  show(ui, v, t0 + kAutoStart / 2);
  CHECK_EQ(pageName(ui), "Home");
  uint32_t t = expectRotation(ui, v, t0 + kAutoStart - kAutoPage, {"Schedule", "Weather", "Tasks", "Habits", "Home", "Schedule"});

  // A button press stops it for NOVA_AUTO_START_MS.
  ui.touch(t + 3000);
  show(ui, v, t + kAutoPage);
  CHECK_EQ(pageName(ui), "Schedule");
  show(ui, v, t + 3000 + kAutoStart - 1);
  CHECK_EQ(pageName(ui), "Schedule");
  show(ui, v, t + 3000 + kAutoStart);
  CHECK_EQ(pageName(ui), "Weather");

  // Pressing the page buttons or the item button counts as touching, going to a page by program does not.
  Ui p;
  p.reset(t0);
  p.nextPage(t0 + 15000);
  show(p, v, t0 + 15000 + kAutoStart - 1);
  CHECK_EQ(pageName(p), "Schedule");
  show(p, v, t0 + 15000 + kAutoStart);
  CHECK_EQ(pageName(p), "Weather");

  Ui r;
  r.reset(t0);
  r.previousPage(t0 + 15000);  // Status
  show(r, v, t0 + 15000 + kAutoStart - 1);
  CHECK_EQ(pageName(r), "Status");
  show(r, v, t0 + 15000 + kAutoStart);
  CHECK_EQ(pageName(r), "Home");

  Ui q;
  q.reset(t0);
  q.nextItem(t0 + 15000);
  show(q, v, t0 + 15000 + kAutoStart - 1);
  CHECK_EQ(pageName(q), "Home");
  show(q, v, t0 + 15000 + kAutoStart);
  CHECK_EQ(pageName(q), "Schedule");

  Ui g;  // the timer finished while nobody was pressing buttons: the Timer page stays for a full page time
  g.reset(t0);
  show(g, v, t0 + kAutoStart + 1000);
  CHECK_EQ(pageName(g), "Schedule");
  g.gotoPage(Page::Timer, t0 + kAutoStart + 2000);
  show(g, v, t0 + kAutoStart + 2000 + kAutoPage - 1);
  CHECK_EQ(pageName(g), "Timer");
  show(g, v, t0 + kAutoStart + 2000 + kAutoPage);
  CHECK_EQ(pageName(g), "Home");  // the Timer page is not part of the rotation when the timer is idle

  // Without a snapshot it never rotates, and it starts at once when the first one arrives.
  Ui bare;
  bare.reset(t0);
  const UiView none = noDataView();
  show(bare, none, t0 + 10 * kAutoStart);
  CHECK_EQ(pageName(bare), "Home");
  show(bare, none, t0 + 100 * kAutoStart);
  CHECK_EQ(pageName(bare), "Home");
  show(bare, v, t0 + 100 * kAutoStart + 1);
  CHECK_EQ(pageName(bare), "Schedule");
}

static void testAutoRotationWithTimer(uint32_t t0) {
  UiView v = normalView();
  v.pomodoroInProgress = true;
  v.pomodoroRunning = true;
  v.pomodoroRemaining = 1499;

  Ui ui;
  ui.reset(t0);
  uint32_t t = expectRotation(ui, v, t0 + kAutoStart - kAutoPage,
                              {"Timer", "Schedule", "Weather", "Tasks", "Habits", "Home", "Timer"});
  v.pomodoroInProgress = false;  // the timer was reset while it showed
  expectRotation(ui, v, t, {"Home", "Schedule"});

  // Paused part-way counts as in progress too.
  v.pomodoroInProgress = true;
  v.pomodoroRunning = false;
  Ui u;
  u.reset(t0);
  expectRotation(u, v, t0 + kAutoStart - kAutoPage, {"Timer", "Schedule"});
}

static void testAutoRotationFromOtherPages(uint32_t t0) {
  const UiView v = normalView();
  for (Page left : {Page::Alarm, Page::Status, Page::Brief, Page::Timer}) {
    Ui ui;
    ui.reset(t0);
    ui.touch(t0);
    ui.gotoPage(left, t0);
    const std::string name = pageName(ui);
    show(ui, v, t0 + kAutoStart - 1);
    CHECK_EQ(pageName(ui), name);
    show(ui, v, t0 + kAutoStart);
    CHECK_EQ(pageName(ui), "Home");
  }
}

static void testAutoRotationStartsAtFirstItem(uint32_t t0) {
  const UiView v = normalView();

  Ui ui;  // left on the third schedule item
  ui.reset(t0);
  ui.gotoPage(Page::Schedule, t0);
  ui.nextItem(t0);
  ui.nextItem(t0);
  CHECK_EQ(show(ui, v, t0).top, "11:00-12:00  3/4");
  uint32_t t = expectRotation(ui, v, t0 + kAutoStart - kAutoPage, {"Weather", "Tasks"});
  CHECK_EQ(show(ui, v, t).bottom, "1 Buy milk");
  t = expectRotation(ui, v, t, {"Habits", "Home", "Schedule"});
  CHECK_EQ(show(ui, v, t).top, "ALL DAY      1/4");

  Ui w;  // left on the second part of the weather
  w.reset(t0);
  w.gotoPage(Page::Weather, t0);
  w.nextItem(t0);
  CHECK_EQ(show(w, v, t0).top, "HIGH 29C LOW 20C");
  t = expectRotation(w, v, t0 + kAutoStart - kAutoPage, {"Tasks", "Habits", "Home", "Schedule", "Weather"});
  CHECK_EQ(show(w, v, t).top, "24C FEELS 26C");
}

static void testOtherModesDoNotRotate(uint32_t t0) {
  const UiView v = normalView();
  Ui ui;
  ui.reset(t0);
  ui.gotoPage(Page::Tasks, t0);

  uint32_t t = t0;
  for (UiMode mode : {UiMode::Ringing, UiMode::Hotspot, UiMode::Bluetooth, UiMode::Notice}) {
    for (int i = 0; i < 10; i++) {
      t += 5000;  // 50 seconds in each mode, far beyond every rotation time
      show(ui, modeView(mode), t);
      CHECK_EQ(pageName(ui), "Tasks");
    }
  }

  // Back to normal: the page shows for a full page time first, then the rotation goes on.
  t += 100;
  show(ui, v, t);
  CHECK_EQ(pageName(ui), "Tasks");
  show(ui, v, t + kAutoPage - 1);
  CHECK_EQ(pageName(ui), "Tasks");
  show(ui, v, t + kAutoPage);
  CHECK_EQ(pageName(ui), "Habits");
}

// A button press whose time was read a moment after the frame time must not confuse anything.
static void testTimeSlightlyAhead(uint32_t t0) {
  const UiView v = normalView();
  const uint32_t t = t0 + 100 * kAutoStart;

  Ui touched;  // nobody pressed anything for a long time, then a press 500 ms ahead of the frame
  touched.reset(t0);
  touched.touch(t + 500);
  show(touched, v, t + 100);
  CHECK_EQ(pageName(touched), "Home");

  Ui paged;
  paged.reset(t0);
  paged.nextPage(t + 600);
  show(paged, v, t + 100);
  CHECK_EQ(pageName(paged), "Schedule");

  Ui briefing;
  briefing.reset(t0);
  briefing.startBriefing(t0 + 600);
  CHECK_EQ(show(briefing, v, t0 + 500).top, briefingPages(contextOf(v))[0].top);
  CHECK(briefing.briefingActive());
}

// ---- Briefing -----------------------------------------------------------------------

static void testBriefing(uint32_t t0) {
  const UiView v = normalView();
  const std::vector<Lines> pages = briefingPages(contextOf(v));
  CHECK(pages.size() >= 3);

  // Started by the program: every page once, then Home.
  Ui ui;
  ui.reset(t0);
  ui.startBriefing(t0 + 100);
  CHECK_EQ(pageName(ui), "Brief");
  CHECK(ui.briefingActive());
  for (size_t i = 0; i < pages.size(); i++) {
    const uint32_t start = t0 + 100 + 3200 * static_cast<uint32_t>(i);
    for (uint32_t dt : {0u, 1u, 3199u}) {
      const UiFrame f = show(ui, v, start + dt);
      CHECK_EQ(f.top, pages[i].top);
      CHECK_EQ(f.bottom, pages[i].bottom);
      CHECK(ui.briefingActive());
    }
  }
  const uint32_t end = t0 + 100 + 3200 * static_cast<uint32_t>(pages.size());
  CHECK_EQ(rows(show(ui, v, end)), "09:30 24C PCLDY|09:00 Team sync");
  CHECK_EQ(pageName(ui), "Home");
  CHECK(!ui.briefingActive());
  show(ui, v, end + 5000);
  CHECK_EQ(pageName(ui), "Home");  // and stays there

  // Starting it again restarts it, also while it runs.
  ui.startBriefing(end + 6000);
  show(ui, v, end + 6000 + 3300);
  ui.startBriefing(end + 6000 + 3400);
  CHECK_EQ(show(ui, v, end + 6000 + 3400).top, pages[0].top);
  CHECK_EQ(show(ui, v, end + 6000 + 3400 + 3200).top, pages[1].top);

  // Reached with the page buttons: it loops until the user leaves.
  Ui loop;
  loop.reset(t0);
  for (int i = 0; i < 7; i++) loop.nextPage(t0);
  CHECK_EQ(pageName(loop), "Brief");
  CHECK(!loop.briefingActive());
  uint32_t t = t0;
  for (int round = 0; round < 3; round++) {
    for (size_t i = 0; i < pages.size(); i++) {
      loop.touch(t);  // the user keeps looking at it
      const UiFrame f = show(loop, v, t);
      CHECK_EQ(f.top, pages[i].top);
      CHECK_EQ(f.bottom, pages[i].bottom);
      t += 3200;
    }
  }
  CHECK_EQ(pageName(loop), "Brief");
  CHECK(!loop.briefingActive());

  // Leaving the page ends a running briefing.
  Ui leave;
  leave.reset(t0);
  leave.startBriefing(t0);
  leave.nextPage(t0 + 1000);
  CHECK_EQ(pageName(leave), "Status");
  CHECK(!leave.briefingActive());
  leave.startBriefing(t0 + 2000);
  leave.previousPage(t0 + 2500);
  CHECK_EQ(pageName(leave), "Alarm");
  CHECK(!leave.briefingActive());
  leave.startBriefing(t0 + 3000);
  leave.gotoPage(Page::Timer, t0 + 3500);
  CHECK(!leave.briefingActive());
  show(leave, v, t0 + 3500 + 20000);
  CHECK_EQ(pageName(leave), "Home");  // the Timer page is not part of the rotation when the timer is idle

  // Without a briefing text there is one page, and it is shown once as well.
  Ui none;
  none.reset(t0);
  const UiView empty = noDataView();
  none.startBriefing(t0);
  CHECK_EQ(rows(show(none, empty, t0 + 3199)), "BRIEFING|NOTHING YET");
  CHECK(none.briefingActive());
  show(none, empty, t0 + 3200);
  CHECK_EQ(pageName(none), "Home");
}

static void testBriefingIsNotRotatedAway(uint32_t t0) {
  const UiView v = normalView();
  const std::vector<Lines> pages = briefingPages(contextOf(v));

  Ui ui;  // nobody touched anything for a long time, the rotation is running
  ui.reset(t0);
  show(ui, v, t0 + 100 * kAutoStart);
  const uint32_t start = t0 + 100 * kAutoStart + 1000;
  ui.startBriefing(start);
  for (size_t i = 0; i < pages.size(); i++) {
    const UiFrame f = show(ui, v, start + 3200 * static_cast<uint32_t>(i) + 3000);
    CHECK_EQ(f.top, pages[i].top);
    CHECK_EQ(pageName(ui), "Brief");
  }
  show(ui, v, start + 3200 * static_cast<uint32_t>(pages.size()));
  CHECK_EQ(pageName(ui), "Home");
  CHECK(!ui.briefingActive());
  show(ui, v, start + 3200 * static_cast<uint32_t>(pages.size()) + kAutoPage);
  CHECK_EQ(pageName(ui), "Schedule");  // the rotation goes on after it
}

// Someone who pressed A until the Brief page and reads on: a long briefing is not cut off by the rotation.
static void testBriefPageIsNotLeftHalfWay(uint32_t t0) {
  Snapshot longText = g_snap;
  longText.briefing =
      "Good morning. It is 24 degrees and partly cloudy in Kochi. You are in Team sync until 10:00 AM. "
      "You have 4 open tasks and 1 of 3 habits done. Remember to drink water, stretch between focus "
      "blocks and call the dentist before noon. Have a great day ahead of you.";
  UiView v = normalView();
  v.snapshot = &longText;
  const std::vector<Lines> pages = briefingPages(contextOf(v));
  const uint32_t whole = 3200 * static_cast<uint32_t>(pages.size());
  CHECK(whole > kAutoStart + kAutoPage);  // longer than the rotation would wait

  Ui ui;
  ui.reset(t0);
  for (int i = 0; i < 7; i++) ui.nextPage(t0);
  CHECK_EQ(pageName(ui), "Brief");
  for (size_t i = 0; i < pages.size(); i++) {  // nobody presses anything, and every page still comes
    const UiFrame f = show(ui, v, t0 + 3200 * static_cast<uint32_t>(i) + 3000);
    CHECK_EQ(f.top, pages[i].top);
    CHECK_EQ(pageName(ui), "Brief");
  }
  show(ui, v, t0 + whole - 1);
  CHECK_EQ(pageName(ui), "Brief");
  show(ui, v, t0 + whole);
  CHECK_EQ(pageName(ui), "Home");  // then the rotation takes over

  // A short briefing does not keep the page longer than the idle time.
  const UiView shortOne = normalView();
  const std::vector<Lines> fewPages = briefingPages(contextOf(shortOne));
  CHECK(3200 * fewPages.size() < kAutoStart);
  Ui brief;
  brief.reset(t0);
  brief.gotoPage(Page::Brief, t0);
  show(brief, shortOne, t0 + kAutoStart - 1);
  CHECK_EQ(pageName(brief), "Brief");
  show(brief, shortOne, t0 + kAutoStart);
  CHECK_EQ(pageName(brief), "Home");
}

// ---- Ringing, Hotspot, Bluetooth, Notice -------------------------------------------------

static void testRinging(uint32_t t0) {
  UiView v = modeView(UiMode::Ringing);
  v.ringLabel = "Wake up";
  const UiView normal = normalView();
  const std::string label = "*** WAKE UP! ***|Wake up";
  const std::string hint = "*** WAKE UP! ***|A:BRIEF B:SNOOZE";

  Ui ui;
  ui.reset(t0);
  show(ui, normal, t0 + 700);
  const uint32_t t = t0 + 777;  // the alarm starts here
  CHECK_EQ(rows(show(ui, v, t)), label);
  CHECK_EQ(rows(show(ui, v, t + 1999)), label);
  CHECK_EQ(rows(show(ui, v, t + 2000)), hint);
  CHECK_EQ(rows(show(ui, v, t + 3999)), hint);
  CHECK_EQ(rows(show(ui, v, t + 4000)), label);
  CHECK_EQ(rows(show(ui, v, t + 6000)), hint);
  CHECK_EQ(show(ui, v, t + 6000).top.size(), static_cast<size_t>(16));

  // The next alarm starts with the label again, whatever the old timing was.
  show(ui, normal, t + 7000);
  CHECK_EQ(rows(show(ui, v, t + 10500)), label);
  CHECK_EQ(rows(show(ui, v, t + 10500 + 2000)), hint);

  // No offline marker while ringing.
  UiView offline = v;
  offline.online = false;
  CHECK_EQ(show(ui, offline, t + 10500 + 2100).top, "*** WAKE UP! ***");

  // A long label slides and stays until it has gone past once (1200 + 21 * 350 = 8550 ms); the hint comes after it.
  Ui lng;
  lng.reset(t0);
  UiView w = v;
  const std::string longLabel = "Take the medicine now";
  w.ringLabel = longLabel;
  CHECK_EQ(show(lng, w, t).bottom, first16(longLabel));
  CHECK_EQ(show(lng, w, t + 1200).bottom, marquee(longLabel, 16, 1));
  CHECK_EQ(show(lng, w, t + 2000).bottom, marquee(longLabel, 16, 3));
  CHECK_EQ(show(lng, w, t + 8549).bottom, marquee(longLabel, 16, 21));
  CHECK_EQ(show(lng, w, t + 8550).bottom, "A:BRIEF B:SNOOZE");
  CHECK_EQ(show(lng, w, t + 10549).bottom, "A:BRIEF B:SNOOZE");
  CHECK_EQ(show(lng, w, t + 10550).bottom, first16(longLabel));  // and round again

  // The longest label the server sends (32 characters) can be read to the end.
  Ui widest;
  widest.reset(t0);
  w.ringLabel = "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";
  CHECK(bottomShows(widest, w, t, 12400, "2345"));
  CHECK_EQ(show(widest, w, t + 12399).bottom, marquee(w.ringLabel, 16, 32));
  CHECK_EQ(show(widest, w, t + 12400).bottom, "A:BRIEF B:SNOOZE");

  w.ringLabel = "   ";
  Ui blank;
  blank.reset(t0);
  CHECK_EQ(show(blank, w, t).bottom, "ALARM");
}

static void testHotspot(uint32_t t0) {
  UiView v = modeView(UiMode::Hotspot);
  v.hotspotSsid = "Nova-Hub";
  v.hotspotPassword = "k3m9x7p2";
  const char* screens[] = {"JOIN THIS WIFI:|Nova-Hub", "PASSWORD:|k3m9x7p2", "OPEN IN BROWSER:|192.168.4.1",
                           "PRESS C TO EXIT|SETUP HOTSPOT"};

  Ui ui;
  ui.reset(t0);
  show(ui, normalView(), t0 + 500);
  const uint32_t t = t0 + 1234;  // the hotspot starts here
  for (uint32_t i = 0; i < 9; i++) {  // more than two rounds
    CHECK_EQ(rows(show(ui, v, t + 3000 * i)), screens[i % 4]);
    CHECK_EQ(rows(show(ui, v, t + 3000 * i + 2999)), screens[i % 4]);
  }

  // An open network.
  Ui open;
  open.reset(t0);
  v.hotspotPassword.clear();
  show(open, v, t);
  CHECK_EQ(rows(show(open, v, t + 3000)), "PASSWORD:|NONE (OPEN)");

  // A long name or password slides instead of being cut.
  Ui lng;
  lng.reset(t0);
  v.hotspotSsid = "My-Long-Hotspot-Name-2G";
  CHECK_EQ(show(lng, v, t).bottom, first16("My-Long-Hotspot-Name-2G"));
  CHECK_EQ(show(lng, v, t + 1200).bottom, marquee("My-Long-Hotspot-Name-2G", 16, 1));
  CHECK_EQ(show(lng, v, t + 1200).top, "JOIN THIS WIFI:");

  // The longest name (32 characters) and password (63) a phone accepts: every screen stays until its
  // text has gone past once, so nothing is lost.
  Ui widest;
  widest.reset(t0);
  UiView w = modeView(UiMode::Hotspot);
  w.hotspotSsid = "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345";                                       // 1200 + 32 * 350 = 12400 ms
  w.hotspotPassword = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-";  // 1200 + 63 * 350 = 23250 ms
  CHECK_EQ(show(widest, w, t).top, "JOIN THIS WIFI:");
  CHECK(bottomShows(widest, w, t, 12400, "2345"));
  CHECK_EQ(show(widest, w, t + 12399).top, "JOIN THIS WIFI:");
  CHECK_EQ(show(widest, w, t + 12400).top, "PASSWORD:");
  CHECK(bottomShows(widest, w, t + 12400, 23250, "XYZ-"));
  CHECK_EQ(show(widest, w, t + 12400 + 23249).top, "PASSWORD:");
  CHECK_EQ(show(widest, w, t + 12400 + 23250).top, "OPEN IN BROWSER:");
  CHECK_EQ(show(widest, w, t + 12400 + 23250 + 3000).top, "PRESS C TO EXIT");
  CHECK_EQ(show(widest, w, t + 12400 + 23250 + 6000).top, "JOIN THIS WIFI:");  // and round again

  // Coming back to the hotspot mode starts at the first screen.
  Ui again;
  again.reset(t0);
  v.hotspotSsid = "Nova-Hub";
  show(again, v, t);
  show(again, v, t + 7000);
  show(again, normalView(), t + 8000);
  CHECK_EQ(rows(show(again, v, t + 9000)), "JOIN THIS WIFI:|Nova-Hub");
}

static void testBluetooth(uint32_t t0) {
  UiView v = modeView(UiMode::Bluetooth);
  v.btName = "Nova Hub";
  const uint32_t t = t0 + 4321;

  Ui ui;
  ui.reset(t0);
  CHECK_EQ(rows(show(ui, v, t)), "BT SPEAKER|PAIR: Nova Hub");
  CHECK_EQ(rows(show(ui, v, t + 2999)), "BT SPEAKER|PAIR: Nova Hub");
  CHECK_EQ(rows(show(ui, v, t + 3000)), "BT SPEAKER|C: EXIT MODE");
  CHECK_EQ(rows(show(ui, v, t + 5999)), "BT SPEAKER|C: EXIT MODE");
  CHECK_EQ(rows(show(ui, v, t + 6000)), "BT SPEAKER|PAIR: Nova Hub");

  v.btConnected = true;
  CHECK_EQ(rows(show(ui, v, t + 6500)), "BT SPEAKER|CONNECTED");
  CHECK_EQ(rows(show(ui, v, t + 9000)), "BT SPEAKER|C: EXIT MODE");

  // Built without Bluetooth: one fixed screen.
  Ui none;
  none.reset(t0);
  v.btAvailable = false;
  for (uint32_t dt : {0u, 3000u, 6000u, 9500u}) CHECK_EQ(rows(show(none, v, t + dt)), "BLUETOOTH MODE|NOT BUILT IN");

  // A long speaker name slides and stays until it has gone past once (1200 + 28 * 350 = 11000 ms).
  Ui lng;
  lng.reset(t0);
  UiView w = modeView(UiMode::Bluetooth);
  w.btName = "My Living Room Speaker";
  const std::string pairing = "PAIR: My Living Room Speaker";
  CHECK_EQ(show(lng, w, t).bottom, first16(pairing));
  CHECK_EQ(show(lng, w, t + 1200).bottom, marquee(pairing, 16, 1));
  CHECK_EQ(show(lng, w, t + 10999).bottom, marquee(pairing, 16, 28));
  CHECK_EQ(show(lng, w, t + 11000).bottom, "C: EXIT MODE");
  CHECK_EQ(show(lng, w, t + 13999).bottom, "C: EXIT MODE");
  CHECK_EQ(show(lng, w, t + 14000).bottom, first16(pairing));
}

static void testNotice(uint32_t t0) {
  UiView v = modeView(UiMode::Notice);
  v.noticeTop = "SYNCING...";
  Ui ui;
  ui.reset(t0);
  CHECK_EQ(rows(show(ui, v, t0)), "SYNCING...|");
  v.noticeTop = "JOINING WIFI";
  v.noticeBottom = "Home WiFi";
  CHECK_EQ(rows(show(ui, v, t0 + 10)), "JOINING WIFI|Home WiFi");

  // 16 characters fit and stay still, 17 slide.
  v.noticeBottom = "0123456789ABCDEF";
  for (uint32_t dt : {0u, 1200u, 5000u}) CHECK_EQ(show(ui, v, t0 + 100 + dt).bottom, "0123456789ABCDEF");
  v.noticeBottom = "0123456789ABCDEFG";
  show(ui, v, t0 + 10000);
  CHECK_EQ(show(ui, v, t0 + 11199).bottom, "0123456789ABCDEF");
  CHECK_EQ(show(ui, v, t0 + 11200).bottom, "123456789ABCDEFG");

  // The text is cleaned like all display text.
  v.noticeTop = "  Caf\xC3\xA9   a\\b ~ and a very long title ";
  v.noticeBottom = "\x01 ok";
  const UiFrame f = show(ui, v, t0 + 20000);
  CHECK_EQ(f.top, "Caf a/b - and a");  // cut after 16 characters, then the trailing space is dropped
  CHECK_EQ(f.bottom, "ok");

  // No offline marker in a notice.
  v.noticeTop = "SYNCING...";
  v.noticeBottom.clear();
  v.online = false;
  CHECK_EQ(rows(show(ui, v, t0 + 21000)), "SYNCING...|");
}

// ---- Status page, offline marker ----------------------------------------------------------

// No snapshot, so the offline marker is not in the way; the server does not answer.
static UiView statusView() {
  UiView v = noDataView();
  v.online = false;
  return v;
}

static void testStatusPage() {
  Ui ui;
  ui.reset(0);
  ui.gotoPage(Page::Status, 0);
  UiView v = statusView();
  uint32_t t = 10;

  // Part 0: Wi-Fi.
  CHECK_EQ(rows(show(ui, v, t++)), "WIFI OFFLINE|NOT CONNECTED");
  v.wifiConnected = true;
  v.ssid = "Home WiFi";
  v.ip = "192.168.1.57";
  CHECK_EQ(rows(show(ui, v, t++)), "WIFI Home WiFi|192.168.1.57");
  v.wifiConnected = false;  // the name and address of a connection that was lost are not shown
  CHECK_EQ(rows(show(ui, v, t++)), "WIFI OFFLINE|NOT CONNECTED");
  v.wifiConnected = true;
  v.ssid = "A really long network name";
  CHECK_EQ(show(ui, v, t++).top, "WIFI A really lo");
  v.ip.clear();
  CHECK_EQ(show(ui, v, t++).bottom, "NOT CONNECTED");

  // Part 1: the server.
  ui.nextItem(t++);
  v = statusView();
  CHECK_EQ(rows(show(ui, v, t++)), "NO SERVER|NEVER SYNCED");
  v.lastError = "SERVER ERROR";
  CHECK_EQ(rows(show(ui, v, t++)), "SERVER ERROR|NEVER SYNCED");
  v.authFailed = true;
  CHECK_EQ(rows(show(ui, v, t++)), "BAD TOKEN|NEVER SYNCED");
  v.online = true;
  CHECK_EQ(rows(show(ui, v, t++)), "SERVER OK|NEVER SYNCED");
  const struct {
    int seconds;
    const char* text;
  } ages[] = {{0, "SYNC 0S AGO"}, {12, "SYNC 12S AGO"}, {59, "SYNC 59S AGO"}, {60, "SYNC 1M AGO"},
              {185, "SYNC 3M AGO"}, {3599, "SYNC 59M AGO"}, {3600, "SYNC 1H AGO"}, {7500, "SYNC 2H AGO"},
              {86399, "SYNC 23H AGO"}, {86400, "SYNC 1D AGO"}, {1000000, "SYNC 11D AGO"}, {-1, "NEVER SYNCED"}};
  for (const auto& a : ages) {
    v.secondsSinceSync = a.seconds;
    CHECK_EQ(show(ui, v, t++).bottom, a.text);
  }
  v.online = false;
  v.authFailed = false;
  v.lastError = "   ";  // blank text is no text
  CHECK_EQ(show(ui, v, t++).top, "NO SERVER");
  v.lastError = "A very long error text";
  CHECK_EQ(show(ui, v, t++).top, "A very long erro");

  // Part 2: version and signal.
  ui.nextItem(t++);
  v = statusView();
  CHECK_EQ(rows(show(ui, v, t++)), std::string("NOVA HUB V") + NOVA_FIRMWARE_VERSION + "|NO WIFI");
  v.wifiConnected = true;
  v.rssi = -61;
  CHECK_EQ(rows(show(ui, v, t++)), std::string("NOVA HUB V") + NOVA_FIRMWARE_VERSION + "|WIFI -61 DBM");
  v.rssi = -100;
  CHECK_EQ(show(ui, v, t++).bottom, "WIFI -100 DBM");
}

static bool hasLowercase(const std::string& text) {
  for (unsigned char c : text) {
    if (c >= 'a' && c <= 'z') return true;
  }
  return false;
}

// The texts the Ui makes up itself are all capitals; only names, labels and titles keep their case.
static void testFixedTextsAreCapitals() {
  for (UiMode mode : {UiMode::Ringing, UiMode::Hotspot, UiMode::Bluetooth}) {
    UiView v = modeView(mode);  // no ring label, Wi-Fi name, password or speaker name
    Ui ui;
    ui.reset(0);
    for (uint32_t t = 0; t < 40000; t += 100) {
      const UiFrame f = show(ui, v, t);
      CHECK(!hasLowercase(f.top) && !hasLowercase(f.bottom));
    }
  }

  Ui status;
  status.reset(0);
  status.gotoPage(Page::Status, 0);
  UiView v = statusView();
  v.lastError = "SERVER ERROR";
  for (int wifi = 0; wifi < 2; wifi++) {
    v.wifiConnected = wifi == 1;
    v.rssi = -61;
    for (int part = 0; part < 3; part++) {
      const UiFrame f = show(status, v, 10 + 10 * static_cast<uint32_t>(part));
      CHECK(!hasLowercase(f.top) && !hasLowercase(f.bottom));
      status.nextItem(20);
    }
  }
}

static void testOfflineMarker() {
  Ui ui;
  ui.reset(0);
  UiView v = normalView();

  // Home: a snapshot exists but the server does not answer.
  v.online = false;
  UiFrame f = show(ui, v, 10);
  CHECK_EQ(f.top, "09:30 24C PCLDY!");
  CHECK_EQ(f.top.size(), static_cast<size_t>(16));
  CHECK_EQ(f.bottom, "09:00 Team sync");
  v.online = true;
  CHECK_EQ(show(ui, v, 20).top, "09:30 24C PCLDY");

  // A short top row is padded. A full one has no free column and stays as it is.
  v.online = false;
  ui.gotoPage(Page::Alarm, 30);
  CHECK_EQ(show(ui, v, 30).top, "NEXT ALARM     !");
  ui.gotoPage(Page::Tasks, 32);
  CHECK_EQ(show(ui, v, 32).top, "TASKS: 4 OPEN  !");
  ui.gotoPage(Page::Habits, 35);
  CHECK_EQ(show(ui, v, 35).top, "HABITS 1/3 DONE!");  // 15 characters: the 16th column is free
  ui.gotoPage(Page::Timer, 40);
  CHECK_EQ(show(ui, v, 40).top, "FOCUS      30:00");
  ui.gotoPage(Page::Schedule, 50);
  CHECK_EQ(show(ui, v, 50).top, "ALL DAY      1/4");
  ui.nextItem(51);
  CHECK_EQ(show(ui, v, 51).top, "09:00-10:00  2/4");
  ui.gotoPage(Page::Status, 60);
  CHECK_EQ(show(ui, v, 60).top, "WIFI OFFLINE   !");
  v.wifiConnected = true;
  v.ssid = "Home WiFi";
  CHECK_EQ(show(ui, v, 61).top, "WIFI Home WiFi !");
  v.ssid = "HomeNetwork-2.4G";  // "WIFI " plus the name fills the row
  CHECK_EQ(show(ui, v, 62).top, "WIFI HomeNetwork");
  v.wifiConnected = false;

  // The briefing text keeps its 16th character too.
  ui.startBriefing(80);
  CHECK_EQ(show(ui, v, 80).top, "Good morning. It");
  CHECK_EQ(show(ui, v, 80 + 3200).top, "and partly     !");
  CHECK_EQ(show(ui, v, 80 + 6400).top, "You are in Team!");

  // Home with a temperature of two digits below zero fills the whole row.
  Snapshot freezing = g_snap;
  freezing.weather.tempC = -12;
  UiView cold = v;
  cold.snapshot = &freezing;
  Ui c;
  c.reset(0);
  CHECK_EQ(show(c, cold, 10).top, "09:30 -12C PCLDY");
  freezing.weather.tempC = -5;
  CHECK_EQ(show(c, cold, 20).top, "09:30 -5C PCLDY!");

  // Without a snapshot Home says OFFLINE by itself.
  v.snapshot = nullptr;
  ui.gotoPage(Page::Home, 70);
  CHECK_EQ(rows(show(ui, v, 70)), "09:30 NOVA|OFFLINE");

  // Only in normal mode: the other modes look the same online and offline.
  for (UiMode mode : {UiMode::Ringing, UiMode::Hotspot, UiMode::Bluetooth, UiMode::Notice}) {
    UiView m = modeView(mode);
    m.noticeTop = "SYNCING...";
    m.hotspotSsid = "Nova-Hub";
    m.ringLabel = "Wake up";
    Ui a, b;
    a.reset(0);
    b.reset(0);
    m.online = true;
    const UiFrame onlineFrame = show(a, m, 100);
    m.online = false;
    const UiFrame offlineFrame = show(b, m, 100);
    CHECK_EQ(rows(offlineFrame), rows(onlineFrame));
  }
}

// ---- Safety ---------------------------------------------------------------------------

static Snapshot weirdSnapshot() {
  Snapshot s = g_snap;
  s.events[1].title = "Caf\xC3\xA9 \\ ~ team meeting with a very long name";
  s.events[2].title = "";
  s.topTasks = {std::string(300, 'x'), "tab\there\nnewline", ""};
  s.habitsTodo = {"\x01\x7F\xFF", std::string(70, 'h')};
  s.habitsDone = 12;
  s.habitsTotal = 15;  // two-digit counts make some top rows long
  s.tasksOpen = 123456;
  s.weather.tempC = -12;
  s.weather.highC = -5;
  s.weather.lowC = -12;
  s.weather.condition = "Thunderstorm with hail";
  s.weather.location = std::string(60, 'L');
  s.briefing = "\xE2\x82\xAC " + std::string(500, 'b') + " end";
  s.alarms[0].label = "\xF0\x9F\x98\x80 wake";
  return s;
}

static void sweep(const UiView& base) {
  for (int online = 0; online < 2; online++) {
    UiView v = base;
    v.online = online == 1;

    // Every page, several items and parts, long enough for text to slide and the briefing to run.
    Ui ui;
    ui.reset(0);
    uint32_t t = 0;
    for (int page = 0; page < 9; page++) {
      for (int press = 0; press < 5; press++) {
        for (int step = 0; step < 40; step++) {
          t += 250;
          show(ui, v, t);
        }
        ui.nextItem(t);
      }
      ui.nextPage(t);
    }

    // Left alone: the rotation runs by itself.
    Ui idle;
    idle.reset(0);
    for (uint32_t t2 = 0; t2 < 200000; t2 += 100) show(idle, v, t2);
  }
}

static void testEveryFrameIsSafe() {
  const Snapshot weird = weirdSnapshot();
  UiView v = normalView();
  v.snapshot = &weird;
  v.wifiConnected = true;
  v.ssid = "Caf\xC3\xA9 network with a very long name that does not fit";
  v.ip = "255.255.255.255";
  v.rssi = -127;
  v.secondsSinceSync = 2000000000;
  v.lastError = "\xC3\xA9rror \t text that is far too long";
  v.ringLabel = "\xF0\x9F\x98\x80 \\ ~ a label with a very long text";
  v.hotspotSsid = std::string(32, 's');
  v.hotspotPassword = std::string(63, 'p') + "\x01";
  v.btName = "Sp\xC3\xA9" "aker";
  v.noticeTop = std::string(100, 'n');
  v.noticeBottom = std::string(100, 'b') + "\x7F";
  v.pomodoroRemaining = 999999;
  sweep(v);

  UiView none = noDataView();
  none.now = at(0, 0);
  none.clockValid = false;
  sweep(none);

  // Every mode too, at many moments.
  for (UiMode mode : {UiMode::Normal, UiMode::Ringing, UiMode::Hotspot, UiMode::Bluetooth, UiMode::Notice}) {
    Ui ui;
    ui.reset(0);
    UiView m = v;
    m.mode = mode;
    for (uint32_t t = 0; t < 40000; t += 125) show(ui, m, t);
    m.btAvailable = false;
    for (uint32_t t = 40000; t < 50000; t += 125) show(ui, m, t);
  }

  // A top row that is too long is cut after 16 characters, a bottom row slides.
  Ui cut;
  cut.reset(0);
  UiView n = modeView(UiMode::Notice);
  n.noticeTop = std::string(100, 'n');
  n.noticeBottom = std::string(100, 'b') + "\x7F";
  CHECK_EQ(rows(show(cut, n, 0)), std::string(16, 'n') + "|" + std::string(16, 'b'));
}

static void testResetAndDefaults() {
  const UiView v = normalView();

  Ui fresh;  // never reset: starts on Home
  CHECK_EQ(pageName(fresh), "Home");
  CHECK(!fresh.briefingActive());
  CHECK_EQ(rows(show(fresh, v, 123)), "09:30 24C PCLDY|09:00 Team sync");

  Ui ui;
  ui.reset(0);
  ui.gotoPage(Page::Status, 0);
  ui.nextItem(0);
  ui.startBriefing(10);
  ui.reset(50000);
  CHECK_EQ(pageName(ui), "Home");
  CHECK(!ui.briefingActive());
  show(ui, v, 50000 + kAutoStart - 1);  // the rotation counts from the reset
  CHECK_EQ(pageName(ui), "Home");
  show(ui, v, 50000 + kAutoStart);
  CHECK_EQ(pageName(ui), "Schedule");
  ui.reset(60000);
  ui.gotoPage(Page::Status, 60000);
  CHECK_EQ(show(ui, v, 60001).top, "WIFI OFFLINE");  // part 0 again
}

int main() {
  loadFixture();

  testPageButtons();
  testPageTexts();
  testNextItem();
  testItemsStartAtZero();
  testStatusPage();
  testFixedTextsAreCapitals();
  testOfflineMarker();
  testEveryFrameIsSafe();
  testResetAndDefaults();

  // Everything that depends on time runs at several starting points, some of them just before
  // the 32-bit millisecond counter wraps to zero (after about 49 days).
  const uint32_t starts[] = {0u, 1000u, 0xFFFFFFFFu - 300u, 0xFFFFFFFFu - 4000u, 0xFFFFFFFFu - 25000u, 0xFFFFFFFFu - 60000u};
  for (uint32_t t0 : starts) {
    testMarquee(t0);
    testMarqueeOnItemPress(t0);
    testMarqueeKeepsGoing(t0);
    testAutoRotation(t0);
    testAutoRotationWithTimer(t0);
    testAutoRotationFromOtherPages(t0);
    testAutoRotationStartsAtFirstItem(t0);
    testOtherModesDoNotRotate(t0);
    testTimeSlightlyAhead(t0);
    testBriefing(t0);
    testBriefingIsNotRotatedAway(t0);
    testBriefPageIsNotLeftHalfWay(t0);
    testRinging(t0);
    testHotspot(t0);
    testBluetooth(t0);
    testNotice(t0);
  }

  if (g_failures == 0) {
    std::cout << "All " << g_checks << " checks passed.\n";
    return 0;
  }
  std::cerr << g_failures << " of " << g_checks << " checks failed.\n";
  return 1;
}
