// Host-side checks for the problems found while auditing the drivers. Style as in test_core.cpp.
// Run with: test/run_tests.sh test_core test_hardening
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

#include <ArduinoJson.h>

#include "../nova_core.h"
#include "../nova_json.h"
#include "../nova_tone.h"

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

static ClockTime at(int hour, int minute) {
  ClockTime t;
  t.year = 2026;
  t.month = 12;
  t.day = 23;
  t.hour = hour;
  t.minute = minute;
  return t;
}

static bool printableAscii(const std::string& s) {
  return std::all_of(s.begin(), s.end(), [](unsigned char c) { return c >= 0x20 && c <= 0x7E; });
}

// A right part wider than the row used to make an unsigned subtraction wrap around (abort on the ESP32).
static void testJoinEnds() {
  for (size_t width = 0; width <= 20; width++) {
    for (size_t rightLength = 0; rightLength <= 25; rightLength++) {
      const std::string right(rightLength, 'r');
      const std::string out = joinEnds("LEFT TEXT HERE", right, width);
      CHECK_EQ(out.size(), width);
      const size_t kept = std::min(rightLength, width);
      CHECK_EQ(out.substr(width - kept), std::string(kept, 'r'));
    }
  }
  CHECK_EQ(joinEnds("A", "xxxxxxxxxxxxxxxxxxxx"), "xxxxxxxxxxxxxxxx");
  CHECK_EQ(joinEnds("FOCUS", "25:00"), "FOCUS      25:00");
}

static void testWrapText() {
  CHECK(wrapText("hello world", 0).empty());  // used to loop forever
  CHECK(wrapText("", 16).empty());
  const auto narrow = wrapText("ab cd", 1);
  CHECK_EQ(narrow.size(), static_cast<size_t>(4));
  CHECK_EQ(narrow[0], "a");
  CHECK_EQ(narrow[3], "d");
}

static void testLongScreenRows() {
  Snapshot s;
  s.googleLinked = true;
  s.weather.valid = true;
  s.weather.highC = 29;
  s.weather.lowC = 20;
  s.habitsTotal = 3;
  s.habitsDone = 1;
  s.tasksOpen = 4;
  ScreenContext ctx;
  ctx.snap = &s;
  ctx.now = at(9, 30);

  CHECK_EQ(weatherScreen(ctx, 1).top, "HIGH 29C LOW 20C");
  s.weather.highC = -2;
  s.weather.lowC = -10;  // the long form would be 17 characters
  CHECK_EQ(weatherScreen(ctx, 1).top, "HI -2C LO -10C");
  s.weather.highC = -10;
  s.weather.lowC = -15;
  CHECK_EQ(weatherScreen(ctx, 1).top, "HI -10C LO -15C");

  CHECK_EQ(habitsScreen(ctx, 0).top, "HABITS 1/3 DONE");
  s.habitsDone = 5;
  s.habitsTotal = 10;
  CHECK_EQ(habitsScreen(ctx, 0).top, "HABITS 5/10 DONE");  // exactly 16
  s.habitsDone = 10;
  s.habitsTotal = 12;
  CHECK_EQ(habitsScreen(ctx, 0).top, "HABITS 10/12");

  s.tasksOpen = 999;
  CHECK_EQ(tasksScreen(ctx, 0).top, "TASKS: 999 OPEN");
}

static SyncResponse parseOk(const std::string& body) {
  SyncResponse r;
  CHECK(parseSyncResponse(body, r));
  return r;
}

// Out-of-range numbers used to go through lroundf, whose result is undefined: 1e30 became 20 or -1.
static void testHugeNumbers() {
  const char* values[] = {"1e30", "-1e30", "4294967297", "-4294967297", "1e999", "-1e999", "2147483648", "0.5", "-0.5"};
  for (const char* v : values) {
    const std::string number = v;
    const SyncResponse poll = parseOk("{\"ok\":true,\"commands\":[],\"pollSeconds\":" + number + "}");
    CHECK(poll.pollSeconds >= 2 && poll.pollSeconds <= 60);

    const std::string snapshot =
        "{\"ok\":true,\"commands\":[],\"snapshot\":{\"tasks\":{\"open\":" + number + ",\"top\":[\"a\"]},\"habits\":{\"done\":" +
        number + ",\"total\":" + number + ",\"todo\":[\"b\"]},\"weather\":{\"tempC\":" + number + ",\"highC\":" + number +
        ",\"lowC\":" + number + ",\"feelsLikeC\":" + number + ",\"rainPct\":" + number + ",\"windKmh\":" + number +
        ",\"condition\":\"Sunny\"},\"pomodoro\":{\"focusMinutes\":" + number + ",\"breakMinutes\":" + number +
        "},\"config\":{\"maxVolumePct\":" + number + ",\"idleDimSeconds\":" + number + "}}}";
    const SyncResponse r = parseOk(snapshot);
    const Snapshot& s = r.snapshot;
    CHECK(s.tasksOpen >= 0 && s.tasksOpen <= 999);
    CHECK(s.habitsDone >= 0 && s.habitsDone <= 999);
    CHECK(s.weather.tempC >= -99 && s.weather.tempC <= 99);
    CHECK(s.weather.rainPct >= 0 && s.weather.rainPct <= 100);
    CHECK(s.weather.windKmh >= 0 && s.weather.windKmh <= 999);
    CHECK(s.focusMinutes >= 1 && s.focusMinutes <= 90);
    CHECK(s.config.maxVolumePct >= 20 && s.config.maxVolumePct <= 100);
    CHECK(s.config.idleDimSeconds >= 10 && s.config.idleDimSeconds <= 600);

    // Whatever the server sends, every top row fits the display.
    ScreenContext ctx;
    ctx.snap = &s;
    ctx.now = at(9, 30);
    ctx.clockValid = true;
    for (int part = 0; part < 2; part++) {
      const Lines w = weatherScreen(ctx, part);
      CHECK(w.top.size() <= 16 && printableAscii(w.top));
    }
    CHECK(tasksScreen(ctx, 0).top.size() <= 16);
    CHECK(habitsScreen(ctx, 0).top.size() <= 16);
    CHECK(homeScreen(ctx).top.size() <= 16);
  }

  // The same values in the extremes are pulled to the nearest limit, not thrown away.
  const SyncResponse big = parseOk("{\"ok\":true,\"commands\":[],\"snapshot\":{\"config\":{\"maxVolumePct\":1e30}}}");
  CHECK_EQ(big.snapshot.config.maxVolumePct, 100);
  const SyncResponse small = parseOk("{\"ok\":true,\"commands\":[],\"snapshot\":{\"config\":{\"maxVolumePct\":-1e30}}}");
  CHECK_EQ(small.snapshot.config.maxVolumePct, 20);
  CHECK_EQ(parseOk("{\"ok\":true,\"commands\":[],\"pollSeconds\":1e30}").pollSeconds, 60);

  // A huge "seconds remaining" from the web app cannot push the timer past its phase length.
  const SyncResponse cmd = parseOk(
      "{\"ok\":true,\"commands\":[{\"id\":\"c1\",\"command\":\"POMODORO_START\","
      "\"payload\":{\"phase\":\"focus\",\"secondsRemaining\":1e30}}]}");
  CHECK_EQ(cmd.commands.size(), static_cast<size_t>(1));
  Pomodoro p;
  p.setDurations(25, 5);
  p.adopt(cmd.commands[0].phase, cmd.commands[0].secondsRemaining);
  CHECK_EQ(p.remainingSeconds(), 1500);
}

static void testReplySize() {
  const std::string head = "{\"ok\":true,\"snapshotRev\":1,\"commands\":[],\"pad\":\"";
  SyncResponse r;
  CHECK(parseSyncResponse(head + std::string(30000, 'x') + "\"}", r));
  CHECK(!parseSyncResponse(head + std::string(40000, 'x') + "\"}", r));
}

// The saved copies are written with hhmm() now, so check the edges of the day.
static void testSavedTimes() {
  std::vector<AlarmItem> alarms(3);
  alarms[0].id = "a";
  alarms[0].hour = 0;
  alarms[0].minute = 0;
  alarms[1].id = "b";
  alarms[1].hour = 23;
  alarms[1].minute = 59;
  alarms[2].id = "c";
  alarms[2].hour = 7;
  alarms[2].minute = 5;
  const std::string json = alarmsToJson(alarms);
  CHECK(json.find("\"time\":\"00:00\"") != std::string::npos);
  CHECK(json.find("\"time\":\"23:59\"") != std::string::npos);
  CHECK(json.find("\"time\":\"07:05\"") != std::string::npos);
  std::vector<AlarmItem> back;
  CHECK(alarmsFromJson(json, back));
  CHECK_EQ(back.size(), static_cast<size_t>(3));
  CHECK_EQ(back[0].hour * 60 + back[0].minute, 0);
  CHECK_EQ(back[1].hour * 60 + back[1].minute, 23 * 60 + 59);
  CHECK_EQ(back[2].hour * 60 + back[2].minute, 7 * 60 + 5);

  HardwareConfig cfg;
  cfg.nightDimStartMin = 0;
  cfg.nightDimEndMin = 23 * 60 + 59;
  HardwareConfig cfgBack;
  CHECK(configFromJson(configToJson(cfg), cfgBack));
  CHECK_EQ(cfgBack.nightDimStartMin, 0);
  CHECK_EQ(cfgBack.nightDimEndMin, 23 * 60 + 59);
}

// A pop is a jump in the signal, so the sound must be (nearly) silent wherever a note starts or ends.
static void testToneEdges() {
  const uint32_t rate = 22050;
  const int quiet = 330;  // 1 percent of full scale
  const Tone all[] = {Tone::Chime, Tone::Bell, Tone::Pulse, Tone::Birds, Tone::Classic};
  for (Tone tone : all) {
    for (int ramp : {0, 5}) {
      size_t count = 0;
      const ToneStep* steps = tonePattern(tone, count);
      ToneGenerator g;
      g.start(tone, ramp, 100, true, rate);
      std::vector<int16_t> out(rate * 12);  // several rounds, so the jump from the last step back to the first is covered
      g.render(out.data(), out.size());
      CHECK_EQ(static_cast<int>(out[0]), 0);

      size_t edge = 0;
      for (size_t i = 0;; i++) {
        edge += static_cast<size_t>(steps[i % count].ms) * rate / 1000;
        if (edge >= out.size()) break;
        CHECK(std::abs(static_cast<int>(out[edge - 1])) <= quiet);
        CHECK(std::abs(static_cast<int>(out[edge])) <= quiet);
      }

      // stop() at any moment fades out within 15 ms and ends on (nearly) zero.
      for (size_t offset = 1; offset < 30000; offset += 997) {
        ToneGenerator h;
        h.start(tone, ramp, 100, true, rate);
        std::vector<int16_t> before(offset);
        h.render(before.data(), before.size());
        int loud = 0;  // the loudest sample just before stop(); a note that is already dying away is not counted
        for (size_t i = before.size() > 40 ? before.size() - 40 : 0; i < before.size(); i++) loud = std::max(loud, std::abs(static_cast<int>(before[i])));
        h.stop();
        std::vector<int16_t> fade(400, 7);
        h.render(fade.data(), fade.size());
        CHECK(h.finished());
        size_t end = 0;
        for (size_t i = 0; i < fade.size(); i++) {
          if (fade[i] != 0) end = i + 1;
        }
        CHECK(end <= rate * 15 / 1000 + 1);
        if (end > 0) CHECK(std::abs(static_cast<int>(fade[end - 1])) <= quiet);
        int after = 0;  // a hard cut would make the first samples after stop() zero
        for (size_t i = 0; i < 20; i++) after = std::max(after, std::abs(static_cast<int>(fade[i])));
        if (loud > 8000) CHECK(after * 2 >= loud);
      }
    }
  }
}

// The audio task renders 256 samples at a time, but the sound must not depend on the block size.
static void testToneBlockSize() {
  const uint32_t rate = 22050;
  ToneGenerator whole, pieces;
  whole.start(Tone::Birds, 3, 80, true, rate);
  pieces.start(Tone::Birds, 3, 80, true, rate);
  std::vector<int16_t> a(rate * 3), b(rate * 3);
  whole.render(a.data(), a.size());
  for (size_t pos = 0; pos < b.size();) {
    const size_t n = std::min(b.size() - pos, 1 + (pos * 7) % 300);
    pieces.render(b.data() + pos, n);
    pos += n;
  }
  CHECK(a == b);
}

int main() {
  testJoinEnds();
  testWrapText();
  testLongScreenRows();
  testHugeNumbers();
  testReplySize();
  testSavedTimes();
  testToneEdges();
  testToneBlockSize();

  if (g_failures == 0) {
    std::cout << "All " << g_checks << " checks passed.\n";
    return 0;
  }
  std::cerr << g_failures << " of " << g_checks << " checks failed.\n";
  return 1;
}
