// Host-side checks for the parts of the firmware that do not need hardware.
// Run them with test/run_tests.sh.
#include <cstdio>
#include <cmath>
#include <cstdlib>
#include <algorithm>
#include <fstream>
#include <iostream>
#include <sstream>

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

static std::string readFile(const char* path) {
  std::ifstream in(path);
  std::stringstream ss;
  ss << in.rdbuf();
  return ss.str();
}

static std::string rows(const Lines& l) { return l.top + "|" + l.bottom; }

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

static void testText() {
  CHECK_EQ(cleanText("  Hello   world \t\n"), "Hello world");
  CHECK_EQ(cleanText("caf\xC3\xA9 ~ a\\b"), "caf - a/b");
  CHECK_EQ(fit16("Design review with a really long title"), "Design review wi");
  CHECK_EQ(fit16("Exactly sixteen!!"), "Exactly sixteen!");
  CHECK_EQ(fit16("0123456789ABCDE FGH"), "0123456789ABCDE");  // cutting at a space leaves no trailing space
  CHECK_EQ(fit16("Trailing space   x"), "Trailing space x");
  CHECK_EQ(padRight("ab", 5), "ab   ");
  CHECK_EQ(padRight("abcdef", 3), "abc");
  CHECK_EQ(joinEnds("FOCUS", "25:00"), "FOCUS      25:00");
  CHECK_EQ(joinEnds("A very long left part", "1/4"), "A very long  1/4");
  CHECK_EQ(joinEnds("A very long left part", "1/4").size(), static_cast<size_t>(16));
  CHECK_EQ(mmss(1500), "25:00");
  CHECK_EQ(mmss(61), "01:01");
  CHECK_EQ(mmss(-5), "00:00");
  CHECK_EQ(hhmm(0), "00:00");
  CHECK_EQ(hhmm(570), "09:30");
  CHECK_EQ(hhmm(1440 + 5), "00:05");

  const auto lines = wrapText("Good morning. It is 24 degrees and partly cloudy in Kochi.");
  CHECK_EQ(lines.size(), static_cast<size_t>(4));
  for (const auto& l : lines) CHECK(l.size() <= 16);
  CHECK_EQ(lines[0], "Good morning. It");
  const auto longWord = wrapText("Supercalifragilisticexpialidocious ok");
  CHECK_EQ(longWord[0], "Supercalifragili");
  CHECK_EQ(longWord[1], "sticexpialidocio");
  CHECK_EQ(longWord.back(), "us ok");  // the leftover piece joins the next word

  CHECK_EQ(marquee("short", 16, 3), "short");
  const std::string title = "Design review with a really long title";
  CHECK_EQ(marquee(title, 16, 0), "Design review wi");
  CHECK_EQ(marquee(title, 16, 3), "ign review with ");
  CHECK_EQ(marquee(title, 16, title.size()).size(), static_cast<size_t>(16));
  CHECK_EQ(marquee("abcdefghijklmnopqrst", 16, 20), "    abcdefghijkl");  // gap, then it starts over
}

static void testBrightness() {
  HardwareConfig cfg;  // day 90, night 15, idle after 60 s, night 22:00-07:00
  CHECK(inNightWindow(23 * 60, 22 * 60, 7 * 60));
  CHECK(inNightWindow(3 * 60, 22 * 60, 7 * 60));
  CHECK(!inNightWindow(12 * 60, 22 * 60, 7 * 60));
  CHECK(!inNightWindow(12 * 60, 9 * 60, 9 * 60));
  CHECK_EQ(effectiveBrightness(cfg, 12 * 60, 5), 90);
  CHECK_EQ(effectiveBrightness(cfg, 12 * 60, 61), 15);
  CHECK_EQ(effectiveBrightness(cfg, 23 * 60, 0), 90);   // a press wakes the display at night
  CHECK_EQ(effectiveBrightness(cfg, 23 * 60, kWakeSeconds - 1), 90);
  CHECK_EQ(effectiveBrightness(cfg, 23 * 60, kWakeSeconds), 15);
  CHECK_EQ(effectiveBrightness(cfg, 23 * 60, 30), 15);
  cfg.autoDimEnabled = false;
  CHECK_EQ(effectiveBrightness(cfg, 23 * 60, 600), 90);
}

static void testSnapshotDay() {
  Snapshot s;
  CHECK(snapshotIsFromToday(s, at(8, 0)));  // a snapshot that names no day is trusted
  s.dateKey = "2026-12-23";
  CHECK(snapshotIsFromToday(s, at(8, 0)));
  CHECK(snapshotIsFromToday(s, at(23, 59)));
  ClockTime tomorrow = at(0, 1);
  tomorrow.day = 24;
  CHECK(!snapshotIsFromToday(s, tomorrow));
}

static void testPomodoro() {
  Pomodoro p;
  p.setDurations(25, 5);
  CHECK(!p.running());
  CHECK(!p.inProgress());
  CHECK_EQ(p.remainingSeconds(), 1500);

  p.start(1000);
  CHECK(p.running());
  CHECK(!p.tick(61000));
  CHECK_EQ(p.remainingSeconds(), 1440);
  CHECK(p.inProgress());

  p.pause(91000);  // 30 more seconds ran
  CHECK(!p.running());
  CHECK_EQ(p.remainingSeconds(), 1410);
  CHECK(p.inProgress());
  CHECK(!p.tick(500000));  // paused: nothing moves
  CHECK_EQ(p.remainingSeconds(), 1410);

  p.start(600000);
  CHECK(!p.tick(600000 + 1409 * 1000));
  CHECK_EQ(p.remainingSeconds(), 1);
  CHECK(p.tick(600000 + 1410 * 1000));  // focus finished
  CHECK(p.phase() == Pomodoro::Phase::Break);
  CHECK(!p.running());
  CHECK_EQ(p.remainingSeconds(), 300);
  CHECK(!p.inProgress());

  p.adopt(Pomodoro::Phase::Focus, 1200);
  CHECK(p.phase() == Pomodoro::Phase::Focus);
  CHECK_EQ(p.remainingSeconds(), 1200);
  CHECK(!p.running());
  p.reset();
  CHECK_EQ(p.remainingSeconds(), 1500);

  p.switchPhase(Pomodoro::Phase::Break);
  CHECK_EQ(p.remainingSeconds(), 300);
  p.setDurations(30, 10);
  CHECK_EQ(p.remainingSeconds(), 600);
  p.setDurations(30, 10);  // same numbers again must not disturb a running timer
  p.start(0);
  p.setDurations(30, 10);
  CHECK(p.running());

  // The 32-bit millisecond counter wraps after about 49 days; the timer must survive that.
  Pomodoro w;
  w.setDurations(1, 1);
  w.start(0xFFFFFFF0u);
  CHECK(!w.tick(0xFFFFFFF0u + 30000u));
  CHECK_EQ(w.remainingSeconds(), 30);
}

static std::vector<AlarmItem> twoAlarms() {
  AlarmItem a;
  a.id = "a1";
  a.hour = 6;
  a.minute = 45;
  AlarmItem b;
  b.id = "a2";
  b.hour = 13;
  b.minute = 30;
  b.enabled = false;
  AlarmItem c;
  c.id = "a3";
  c.hour = 22;
  c.minute = 0;
  return {a, b, c};
}

static void testAlarms() {
  const auto alarms = twoAlarms();
  AlarmBook book;
  CHECK_EQ(book.due(alarms, at(6, 45)), 0);
  CHECK_EQ(book.due(alarms, at(6, 45, 59)), 0);
  CHECK_EQ(book.due(alarms, at(6, 46)), -1);
  CHECK_EQ(book.due(alarms, at(13, 30)), -1);  // disabled
  CHECK_EQ(book.due(alarms, at(22, 0)), 2);

  book.markFired("a1", "2026-12-23");
  CHECK_EQ(book.due(alarms, at(6, 45, 30)), -1);  // already rang today
  ClockTime tomorrow = at(6, 45);
  tomorrow.day = 24;
  CHECK_EQ(book.due(alarms, tomorrow), 0);

  AlarmBook restored;
  restored.restore(book.serialize());
  CHECK(restored.firedToday("a1", "2026-12-23"));
  CHECK_EQ(restored.due(alarms, at(6, 45)), -1);

  book.markFired("a3", "2026-12-24");  // a new day forgets the old entries
  CHECK(!book.firedToday("a1", "2026-12-23"));
  CHECK(book.firedToday("a3", "2026-12-24"));

  CHECK_EQ(nextAlarmIndex(alarms, 5 * 60), 0);
  CHECK_EQ(nextAlarmIndex(alarms, 6 * 60 + 45), 2);  // the one ringing now is not "next"
  CHECK_EQ(nextAlarmIndex(alarms, 23 * 60), 0);      // wraps to tomorrow
  CHECK_EQ(nextAlarmIndex({}, 0), -1);
}

static void testTimeZone() {
  CHECK_EQ(normalizeServerUrl("192.168.1.20:3000"), "http://192.168.1.20:3000");
  CHECK_EQ(normalizeServerUrl("  http://192.168.1.20:3000/  "), "http://192.168.1.20:3000");
  CHECK_EQ(normalizeServerUrl("HTTPS://Nova.Example.com//"), "https://Nova.Example.com");
  CHECK_EQ(normalizeServerUrl("https://example.com/nova/"), "https://example.com/nova");
  CHECK_EQ(normalizeServerUrl("my-mac.local:3000"), "http://my-mac.local:3000");
  CHECK_EQ(normalizeServerUrl(""), "");
  CHECK_EQ(normalizeServerUrl("   "), "");
  CHECK_EQ(normalizeServerUrl("ftp://example.com"), "");
  CHECK_EQ(normalizeServerUrl("http://"), "");
  CHECK_EQ(normalizeServerUrl("http://user@host"), "");
  CHECK_EQ(normalizeServerUrl("http://exa mple.com"), "");
  CHECK_EQ(normalizeServerUrl(":3000"), "");

  CHECK_EQ(posixTzFromOffset(330), "NOVA-5:30");
  CHECK_EQ(posixTzFromOffset(120), "NOVA-2");
  CHECK_EQ(posixTzFromOffset(0), "NOVA0");
  CHECK_EQ(posixTzFromOffset(-300), "NOVA5");
  CHECK_EQ(posixTzFromOffset(-210), "NOVA3:30");
  CHECK_EQ(posixTzFromOffset(345), "NOVA-5:45");
  CHECK_EQ(posixTzFromOffset(-30), "NOVA0:30");
}

static AlarmRinger::Ring ringFor(const char* id, bool test = false) {
  AlarmRinger::Ring ring;
  ring.alarm.id = id;
  ring.alarm.label = "Wake up";
  ring.test = test;
  return ring;
}

static void testRinger() {
  AlarmRinger r;
  CHECK(!r.ringing());
  CHECK(r.start(ringFor("a1"), 1000));
  CHECK(r.ringing());
  CHECK_EQ(r.current().alarm.id, "a1");

  // The web app sends its own trigger moments later; it must not ring a second time.
  CHECK(!r.start(ringFor("a1"), 1500));
  r.dismiss(20000);
  CHECK(!r.ringing());
  CHECK(!r.start(ringFor("a1"), 21000));  // late duplicate after dismissing
  CHECK(!r.ringing());
  CHECK(r.dismissedRecently(30000));
  CHECK(!r.dismissedRecently(20000 + 121000));

  // A different alarm, or the same one on another day, rings normally.
  CHECK(r.start(ringFor("a2"), 22000));
  r.dismiss(23000);
  CHECK(r.start(ringFor("a1"), 23000 + 24u * 3600u * 1000u));
  r.dismiss(0);

  // Test rings from the app always play.
  CHECK(r.start(ringFor("a1", true), 100));
  CHECK(r.start(ringFor("a1", true), 200));
  r.dismiss(300);

  // Snooze comes back after five minutes, and only once.
  AlarmRinger s;
  CHECK(s.start(ringFor("a1"), 0));
  s.snooze(1000000);
  CHECK(!s.ringing());
  CHECK(s.snoozing());
  CHECK(!s.snoozeElapsed(1000000 + 299));
  CHECK(s.snoozeElapsed(1000000 + 300));
  CHECK(!s.snoozing());
  CHECK(!s.snoozeElapsed(1000000 + 400));
  CHECK(s.start(s.current(), 300000));  // five minutes later is not a duplicate
  CHECK(s.ringing());

  // Dismissing cancels a snooze.
  AlarmRinger d;
  CHECK(d.start(ringFor("a1"), 0));
  d.snooze(10);
  d.dismiss(5);
  CHECK(!d.snoozing());
  CHECK(!d.snoozeElapsed(100000));

  // It stops by itself after ten minutes, even across the 32-bit millisecond wrap.
  AlarmRinger g;
  CHECK(g.start(ringFor("a1"), 0xFFFFFF00u));
  CHECK(!g.giveUp(0xFFFFFF00u + 599000u));
  CHECK(g.ringing());
  CHECK(g.giveUp(0xFFFFFF00u + 600000u));
  CHECK(!g.ringing());
  CHECK(!g.giveUp(0xFFFFFF00u + 700000u));
}

static double rms(const std::vector<int16_t>& v, size_t from, size_t to) {
  double sum = 0;
  for (size_t i = from; i < to && i < v.size(); i++) sum += static_cast<double>(v[i]) * v[i];
  return to > from ? std::sqrt(sum / static_cast<double>(to - from)) : 0.0;
}

static void testTones() {
  const uint32_t rate = 22050;
  const Tone all[] = {Tone::Chime, Tone::Bell, Tone::Pulse, Tone::Birds, Tone::Classic};
  for (Tone tone : all) {
    size_t count = 0;
    const ToneStep* steps = tonePattern(tone, count);
    CHECK(count > 1);
    uint32_t totalMs = 0;
    for (size_t i = 0; i < count; i++) totalMs += steps[i].ms;

    // One round, full volume: sound, never louder than the safe limit, then silence once finished.
    ToneGenerator g;
    g.start(tone, 0, 100, false, rate);
    const size_t frames = static_cast<size_t>(totalMs) * rate / 1000;
    std::vector<int16_t> buf(frames + 2000, 1);
    g.render(buf.data(), buf.size());
    int peak = 0;
    for (size_t i = 0; i < frames; i++) peak = std::max(peak, std::abs(static_cast<int>(buf[i])));
    CHECK(peak > 5000);
    CHECK(peak <= static_cast<int>(32767 * 0.6) + 2);
    CHECK(g.finished());
    for (size_t i = frames + 100; i < buf.size(); i++) CHECK_EQ(static_cast<int>(buf[i]), 0);
  }

  // Volume setting scales the output.
  ToneGenerator loud, quiet;
  std::vector<int16_t> a(22050), b(22050);
  loud.start(Tone::Classic, 0, 100, true, rate);
  quiet.start(Tone::Classic, 0, 20, true, rate);
  loud.render(a.data(), a.size());
  quiet.render(b.data(), b.size());
  CHECK(rms(a, 0, 2000) > 3.0 * rms(b, 0, 2000));

  // A gradual start begins quiet and ends at full volume.
  ToneGenerator ramp;
  std::vector<int16_t> r(rate * 4);
  ramp.start(Tone::Classic, 3, 100, true, rate);
  ramp.render(r.data(), r.size());
  CHECK(rms(r, 0, 2000) < 0.3 * rms(r, rate * 3, rate * 3 + 2000));

  // A looping alarm keeps sounding, and stop() fades out within a few milliseconds.
  ToneGenerator loop;
  std::vector<int16_t> l(rate * 12);
  loop.start(Tone::Pulse, 0, 100, true, rate);
  loop.render(l.data(), l.size());
  CHECK(!loop.finished());
  CHECK(rms(l, rate * 10, rate * 12) > 0.0);  // a whole round, because the pattern has pauses in it
  loop.stop();
  std::vector<int16_t> tail(rate / 10);
  loop.render(tail.data(), tail.size());
  CHECK(loop.finished());
  CHECK_EQ(static_cast<int>(tail.back()), 0);
}

static void testServerContract(const char* fixturePath) {
  SyncResponse r;
  CHECK(parseSyncResponse(readFile(fixturePath), r));
  CHECK(r.ok);
  CHECK_EQ(r.serverTimeMs, static_cast<int64_t>(1797998400000LL));
  CHECK_EQ(r.pollSeconds, 5);
  CHECK_EQ(r.snapshotRev, static_cast<int64_t>(1797998401LL));

  CHECK_EQ(r.commands.size(), static_cast<size_t>(9));
  CHECK_EQ(r.commands[0].id, "cmd-wifi");
  CHECK(r.commands[0].type == CommandType::WifiConnect);
  CHECK_EQ(r.commands[0].ssid, "Home WiFi");
  CHECK_EQ(r.commands[0].password, "secret pass");
  CHECK(r.commands[1].type == CommandType::WifiProfilesSync);
  CHECK_EQ(r.commands[1].networks.size(), static_cast<size_t>(2));
  CHECK_EQ(r.commands[1].networks[1].ssid, "Phone");
  CHECK(r.commands[2].type == CommandType::PomodoroStart);
  CHECK(r.commands[2].hasPhase && r.commands[2].phase == Pomodoro::Phase::Focus);
  CHECK_EQ(r.commands[2].secondsRemaining, 1200);
  CHECK_EQ(r.commands[2].durationSeconds, 1800);
  CHECK(r.commands[3].type == CommandType::HotspotMode);
  CHECK(r.commands[3].enabled);
  CHECK_EQ(r.commands[3].ssid, "Nova-Hub");
  CHECK_EQ(r.commands[3].password, "12345678");
  CHECK_EQ(r.commands[3].redirectUrl, "http://192.168.4.1/");
  CHECK_EQ(r.commands[3].redirectMode, "custom");
  CHECK(r.commands[4].type == CommandType::BluetoothMode && r.commands[4].enabled);
  CHECK(r.commands[5].type == CommandType::AlarmTrigger);
  CHECK_EQ(r.commands[5].alarmId, "a1");
  CHECK_EQ(r.commands[5].label, "Wake up");
  CHECK(r.commands[5].tone == Tone::Bell);
  CHECK_EQ(r.commands[5].rampSeconds, 20);
  CHECK_EQ(r.commands[5].maxVolumePct, 80);
  CHECK(r.commands[5].test);
  CHECK(r.commands[6].type == CommandType::AlarmDismiss);
  CHECK(r.commands[6].speakMorningBrief);
  CHECK_EQ(r.commands[6].voiceScript, "Good morning.");
  CHECK_EQ(r.commands[7].id, "cmd-lcd");
  CHECK(r.commands[7].type == CommandType::LcdMessage);
  CHECK_EQ(r.commands[7].lcdTop, "HELLO NOVA");
  CHECK_EQ(r.commands[7].lcdBottom, "DINNER AT 7");
  CHECK_EQ(r.commands[7].lcdSeconds, 12);
  CHECK_EQ(r.commands[8].id, "cmd-ota");
  CHECK(r.commands[8].type == CommandType::FirmwareUpdate);
  CHECK_EQ(r.commands[8].fwVersion, "1.1");
  CHECK_EQ(r.commands[8].fwSize, 1400000);
  CHECK_EQ(r.commands[8].fwSha256, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");

  CHECK(r.hasSnapshot);
  const Snapshot& s = r.snapshot;
  CHECK_EQ(s.dateKey, "2026-12-23");
  CHECK(s.hasUtcOffset);
  CHECK_EQ(s.utcOffsetMinutes, 330);
  CHECK(s.googleLinked);
  CHECK_EQ(s.events.size(), static_cast<size_t>(4));
  CHECK(s.events[0].allDay);
  CHECK_EQ(s.events[1].startMin, 9 * 60);
  CHECK_EQ(s.events[1].endMin, 10 * 60);
  CHECK_EQ(s.events[1].title, "Team sync");
  CHECK_EQ(s.events[2].title, "Design review with a really long titl...");
  CHECK_EQ(s.tasksOpen, 4);
  CHECK_EQ(s.topTasks.size(), static_cast<size_t>(3));
  CHECK_EQ(s.habitsDone, 1);
  CHECK_EQ(s.habitsTotal, 3);
  CHECK_EQ(s.habitsTodo[1], "Read 10 pages");
  CHECK(s.weather.valid);
  CHECK_EQ(s.weather.tempC, 24);
  CHECK(s.weather.hasFeelsLike);
  CHECK_EQ(s.weather.feelsLikeC, 26);
  CHECK(s.weather.hasRain);
  CHECK_EQ(s.weather.rainPct, 40);
  CHECK_EQ(s.weather.location, "Kochi");
  CHECK(s.briefing.rfind("Good morning.", 0) == 0);
  CHECK_EQ(s.alarms.size(), static_cast<size_t>(2));
  CHECK_EQ(s.alarms[0].hour, 6);
  CHECK_EQ(s.alarms[0].minute, 45);
  CHECK(s.alarms[0].tone == Tone::Bell);
  CHECK(!s.alarms[1].enabled);
  CHECK_EQ(s.focusMinutes, 30);
  CHECK_EQ(s.breakMinutes, 10);
  CHECK_EQ(s.config.nightDimStartMin, 23 * 60);
  CHECK_EQ(s.config.nightDimEndMin, 7 * 60);
  CHECK_EQ(s.config.maxVolumePct, 70);
  CHECK(s.config.defaultTone == Tone::Bell);
  CHECK_EQ(s.config.ntpServer, "pool.ntp.org");

  // Screens built from the real server data, with the clock at 09:30.
  ScreenContext ctx;
  ctx.snap = &s;
  ctx.now = at(9, 30);
  ctx.clockValid = true;
  ctx.online = true;
  ctx.pomodoroRemaining = 1800;

  Lines home = homeScreen(ctx);
  CHECK_EQ(home.top, "09:30 24C PCLDY");
  CHECK_EQ(home.bottom, "09:00 Team sync");

  ctx.now = at(10, 15);  // the team sync is over, the review is next
  home = homeScreen(ctx);
  CHECK_EQ(home.bottom, "11:00 Design review with a really long titl...");
  CHECK_EQ(upcomingEvents(s, 10 * 60 + 15).size(), static_cast<size_t>(3));

  ctx.now = at(9, 30);
  Lines sched = scheduleScreen(ctx, 0);
  CHECK_EQ(sched.top, "ALL DAY      1/4");
  CHECK_EQ(sched.bottom, "Holiday");
  sched = scheduleScreen(ctx, 1);
  CHECK_EQ(sched.top, "09:00-10:00  2/4");
  CHECK_EQ(scheduleScreen(ctx, 5).bottom, "Team sync");  // wraps around

  CHECK_EQ(tasksScreen(ctx, 0).top, "TASKS: 4 OPEN");
  CHECK_EQ(tasksScreen(ctx, 1).bottom, "2 Send the invoice");
  CHECK_EQ(habitsScreen(ctx, 0).top, "HABITS 1/3 DONE");
  CHECK_EQ(habitsScreen(ctx, 1).bottom, "Read 10 pages");
  CHECK_EQ(weatherScreen(ctx, 0).top, "24C FEELS 26C");
  CHECK_EQ(weatherScreen(ctx, 0).bottom, "Partly Cloudy - Kochi");
  CHECK_EQ(weatherScreen(ctx, 1).top, "HIGH 29C LOW 20C");
  CHECK_EQ(weatherScreen(ctx, 1).bottom, "RAIN 40% WIND 12KMH");
  CHECK_EQ(alarmScreen(ctx).bottom, "06:45 Wake up");
  CHECK_EQ(timerScreen(ctx).top, "FOCUS      30:00");
  CHECK_EQ(timerScreen(ctx).bottom, "B:START HOLD:RST");

  ctx.pomodoroInProgress = true;
  ctx.pomodoroRunning = true;
  ctx.pomodoroRemaining = 1499;
  CHECK_EQ(homeScreen(ctx).bottom, "FOCUS 24:59");
  CHECK_EQ(timerScreen(ctx).bottom, "B:PAUSE HOLD:RST");

  const auto pages = briefingPages(ctx);
  CHECK(pages.size() > 1);
  CHECK_EQ(pages[0].top, "Good morning. It");
  for (const auto& page : pages) CHECK(page.top.size() <= 16 && page.bottom.size() <= 16);

  // No data yet, and a day with nothing planned.
  ScreenContext empty;
  empty.now = at(8, 0);
  empty.clockValid = true;
  empty.online = true;
  CHECK_EQ(homeScreen(empty).top, "08:00 NOVA");
  CHECK_EQ(homeScreen(empty).bottom, "SYNCING...");
  empty.online = false;
  CHECK_EQ(homeScreen(empty).bottom, "OFFLINE");
  empty.clockValid = false;
  CHECK_EQ(homeScreen(empty).top, "--:-- NOVA");

  Snapshot quiet;
  quiet.googleLinked = true;
  quiet.habitsTotal = 2;
  quiet.habitsDone = 2;
  empty.snap = &quiet;
  CHECK_EQ(homeScreen(empty).bottom, "HABITS 2/2 OK");
  CHECK_EQ(scheduleScreen(empty, 0).bottom, "NOTHING TODAY");
  CHECK_EQ(habitsScreen(empty, 0).bottom, "ALL DONE");
  CHECK_EQ(tasksScreen(empty, 0).bottom, "ALL CLEAR");
  CHECK_EQ(alarmScreen(empty).bottom, "NONE SET");
  CHECK_EQ(briefingPages(empty)[0].bottom, "NOTHING YET");

  // No events, no tasks and no habits at all.
  quiet.habitsTotal = 0;
  quiet.habitsDone = 0;
  CHECK_EQ(homeScreen(empty).bottom, "ALL CLEAR");

  // Google is not linked: say what to do instead of showing empty lists.
  quiet.googleLinked = false;
  CHECK_EQ(homeScreen(empty).bottom, "LINK GOOGLE");
  CHECK_EQ(rows(scheduleScreen(empty, 0)), "SCHEDULE|LINK GOOGLE");
  CHECK_EQ(rows(tasksScreen(empty, 0)), "TASKS|LINK GOOGLE");
  empty.pomodoroInProgress = true;
  empty.pomodoroRemaining = 90;
  CHECK_EQ(homeScreen(empty).bottom, "FOCUS 01:30");  // a running timer wins
}

// The same table is in src/utils/deskLogic.test.ts: the web preview and the Nova must agree.
static void testShortCondition() {
  const struct {
    const char* condition;
    const char* expected;
  } cases[] = {
      {"Clear Sky", "CLEAR"},
      {"Clear Night", "CLEAR"},
      {"Mostly Clear", "CLEAR"},
      {"Mainly clear", "CLEAR"},
      {"Sunny", "CLEAR"},
      {"Partly Cloudy", "PCLDY"},
      {"Mainly cloudy", "PCLDY"},
      {"Overcast", "CLOUD"},
      {"Cloudy", "CLOUD"},
      {"Foggy", "FOG"},
      {"Mist", "FOG"},
      {"Haze", "FOG"},
      {"Light Drizzle", "RAIN"},
      {"Freezing Drizzle", "RAIN"},
      {"Light Rain", "RAIN"},
      {"Heavy Rain", "RAIN"},
      {"Freezing Rain", "RAIN"},
      {"Rain Showers", "RAIN"},
      {"Snow", "SNOW"},
      {"Snow Showers", "SNOW"},
      {"Sleet", "SNOW"},
      {"Hail", "SNOW"},
      {"Thunderstorm", "STORM"},
      {"Thunderstorm with hail", "STORM"},
      {"Mild", "MILD"},
      {"Windy", "WINDY"},
      {"Blustery day", "BLUST"},
      {"  ", ""},
  };
  for (const auto& c : cases) CHECK_EQ(shortCondition(c.condition), c.expected);
}

static void testJsonHelpers() {
  // What the Nova sends back.
  DeviceReport report;
  report.connectedWifi = "Home WiFi";
  report.wifiConnected = true;
  report.clockSynced = true;
  report.storedAlarmCount = 2;
  report.event = "BOOT";
  report.ack = {"cmd-a", "cmd-b"};
  report.snapshotRev = 1797998401LL;
  JsonDocument sent;
  CHECK(!deserializeJson(sent, buildSyncRequest(report)));
  CHECK_EQ(std::string(sent["status"]["connectedWifi"].as<const char*>()), "Home WiFi");
  CHECK(sent["status"]["wifiConnected"].as<bool>());
  CHECK(sent["status"]["ntpSynced"].as<bool>());
  CHECK_EQ(sent["status"]["storedAlarmCount"].as<int>(), 2);
  CHECK_EQ(std::string(sent["status"]["event"].as<const char*>()), "BOOT");
  CHECK_EQ(sent["ack"].size(), static_cast<size_t>(2));
  CHECK_EQ(sent["snapshotRev"].as<int64_t>(), static_cast<int64_t>(1797998401LL));
  report.event.clear();
  JsonDocument sent2;
  CHECK(!deserializeJson(sent2, buildSyncRequest(report)));
  CHECK(sent2["status"]["event"].isNull());

  // The firmware version is in every status; firmwareError only comes with an event.
  CHECK(!sent["status"]["firmwareVersion"].isNull());
  CHECK(!sent2["status"]["firmwareVersion"].isNull());
  CHECK(sent["status"]["firmwareError"].isNull());
  report.firmwareVersion = "1.2";
  report.event = "FIRMWARE_UPDATE_FAILED";
  report.eventDetail = "HASH MISMATCH";
  JsonDocument sent3;
  CHECK(!deserializeJson(sent3, buildSyncRequest(report)));
  CHECK_EQ(std::string(sent3["status"]["firmwareVersion"].as<const char*>()), "1.2");
  CHECK_EQ(std::string(sent3["status"]["firmwareError"].as<const char*>()), "HASH MISMATCH");
  report.eventDetail = std::string(40, 'X') + "\n\xC3\xA9";  // too long, and not printable
  JsonDocument sent4;
  CHECK(!deserializeJson(sent4, buildSyncRequest(report)));
  CHECK_EQ(std::string(sent4["status"]["firmwareError"].as<const char*>()).size(), static_cast<size_t>(32));
  report.event.clear();  // no event: no detail
  JsonDocument sent5;
  CHECK(!deserializeJson(sent5, buildSyncRequest(report)));
  CHECK(sent5["status"]["firmwareError"].isNull());

  // Saved copies in flash survive a round trip.
  std::vector<AlarmItem> back;
  CHECK(alarmsFromJson(alarmsToJson(twoAlarms()), back));
  CHECK_EQ(back.size(), static_cast<size_t>(3));
  CHECK_EQ(back[1].id, "a2");
  CHECK_EQ(back[1].hour, 13);
  CHECK(!back[1].enabled);
  CHECK(!alarmsFromJson("{not json", back));

  HardwareConfig cfg;
  cfg.nightDimStartMin = 23 * 60 + 30;
  cfg.maxVolumePct = 55;
  cfg.defaultTone = Tone::Birds;
  HardwareConfig cfgBack;
  CHECK(configFromJson(configToJson(cfg), cfgBack));
  CHECK_EQ(cfgBack.nightDimStartMin, 23 * 60 + 30);
  CHECK_EQ(cfgBack.maxVolumePct, 55);
  CHECK(cfgBack.defaultTone == Tone::Birds);

  // Bad input never gets through.
  SyncResponse bad;
  CHECK(!parseSyncResponse("", bad));
  CHECK(!parseSyncResponse("{\"ok\":false}", bad));
  CHECK(!parseSyncResponse("<html>502</html>", bad));

  // A command this firmware does not know is still handed over so it can be acknowledged.
  SyncResponse odd;
  CHECK(parseSyncResponse(
      "{\"ok\":true,\"serverTimeMs\":1,\"pollSeconds\":99,\"snapshotRev\":7,\"snapshot\":null,"
      "\"commands\":[{\"id\":\"x1\",\"command\":\"FUTURE_THING\",\"payload\":{}},{\"command\":\"NO_ID\"}]}",
      odd));
  CHECK_EQ(odd.commands.size(), static_cast<size_t>(1));
  CHECK(odd.commands[0].type == CommandType::Unknown);
  CHECK(!odd.hasSnapshot);
  CHECK_EQ(odd.pollSeconds, 60);  // never slower than once a minute

  // Out-of-range numbers are pulled back to safe values.
  SyncResponse wild;
  CHECK(parseSyncResponse(
      "{\"ok\":true,\"snapshotRev\":1,\"commands\":[],\"snapshot\":{\"utcOffsetMinutes\":99999,"
      "\"alarms\":[{\"id\":\"z\",\"time\":\"25:61\"},{\"id\":\"y\",\"time\":\"07:05\",\"rampSeconds\":900}],"
      "\"config\":{\"maxVolumePct\":500,\"nightDimStart\":\"nope\"}}}",
      wild));
  CHECK_EQ(wild.snapshot.utcOffsetMinutes, 840);
  CHECK_EQ(wild.snapshot.alarms.size(), static_cast<size_t>(1));
  CHECK_EQ(wild.snapshot.alarms[0].rampSeconds, 60);
  CHECK_EQ(wild.snapshot.config.maxVolumePct, 100);
  CHECK_EQ(wild.snapshot.config.nightDimStartMin, 22 * 60);
}

// ---- Short cues, background noise, meeting reminders and the sound settings --------------------------------

static void testCues() {
  const uint32_t rate = 22050;
  const Tone cues[] = {Tone::ClickA, Tone::ClickB, Tone::ClickC, Tone::Confirm, Tone::Ping, Tone::Reminder};
  uint32_t clickMs[3] = {0, 0, 0};
  for (Tone tone : cues) {
    size_t count = 0;
    const ToneStep* steps = tonePattern(tone, count);
    CHECK(count >= 1);
    uint32_t totalMs = 0;
    uint16_t firstHz = 0;
    for (size_t i = 0; i < count; i++) {
      totalMs += steps[i].ms;
      if (!firstHz) firstHz = steps[i].startHz;
    }
    CHECK(std::string(toneName(tone)) != "chime");  // every cue has a name of its own
    if (tone == Tone::ClickA) clickMs[0] = totalMs;
    if (tone == Tone::ClickB) clickMs[1] = totalMs;
    if (tone == Tone::ClickC) clickMs[2] = totalMs;

    ToneGenerator g;
    g.start(tone, 0, 100, false, rate);
    const size_t frames = static_cast<size_t>(totalMs) * rate / 1000;
    std::vector<int16_t> buf(frames + 2000, 1);
    g.render(buf.data(), buf.size());
    int peak = 0;
    for (size_t i = 0; i < frames; i++) peak = std::max(peak, std::abs(static_cast<int>(buf[i])));
    CHECK(peak > 3000);
    CHECK(peak <= static_cast<int>(32767 * 0.6) + 2);
    CHECK(g.finished());
    CHECK_EQ(static_cast<int>(buf[0]), 0);  // no pop at the start
    for (size_t i = frames + 100; i < buf.size(); i++) CHECK_EQ(static_cast<int>(buf[i]), 0);
  }
  // A click is a tick, not a beep, and each button sounds different.
  for (uint32_t ms : clickMs) CHECK(ms <= 40);
  size_t n = 0;
  const uint16_t hzA = tonePattern(Tone::ClickA, n)->startHz;
  const uint16_t hzB = tonePattern(Tone::ClickB, n)->startHz;
  const uint16_t hzC = tonePattern(Tone::ClickC, n)->startHz;
  CHECK(hzA < hzB);
  CHECK(hzB < hzC);
  // Only the five alarm sounds can be picked by name.
  CHECK(toneFromName("click-a", Tone::Bell) == Tone::Bell);
  CHECK(toneFromName("ping", Tone::Bell) == Tone::Bell);
}

static void testNoise() {
  const uint32_t rate = 22050;
  NoiseGenerator quiet;
  std::vector<int16_t> buf(rate, 7);
  quiet.mixInto(buf.data(), buf.size(), rate);
  for (int16_t s : buf) CHECK_EQ(static_cast<int>(s), 7);  // off: the buffer is left alone
  CHECK(!quiet.active());

  NoiseGenerator noise;
  noise.setLevel(50);
  CHECK(noise.active());
  std::vector<int16_t> fadeIn(rate * 4, 0);
  noise.mixInto(fadeIn.data(), fadeIn.size(), rate);
  const double early = rms(fadeIn, 0, rate / 20);                 // the first 50 ms: still fading in
  const double steady = rms(fadeIn, rate * 3, rate * 4);          // after 3 s
  CHECK(steady > 500);
  CHECK(steady < 9000);                                           // a background, not a roar
  CHECK(early < steady / 4);
  int peak = 0;
  double sum = 0;
  for (size_t i = rate * 3; i < fadeIn.size(); i++) {
    peak = std::max(peak, std::abs(static_cast<int>(fadeIn[i])));
    sum += fadeIn[i];
  }
  CHECK(peak < 26000);
  CHECK(std::fabs(sum / static_cast<double>(rate)) < 2500);       // no steady offset (DC) that would push the speaker

  // A higher level is louder.
  NoiseGenerator loud;
  loud.setLevel(100);
  std::vector<int16_t> loudBuf(rate * 4, 0);
  loud.mixInto(loudBuf.data(), loudBuf.size(), rate);
  CHECK(rms(loudBuf, rate * 3, rate * 4) > steady * 1.5);

  // The same settings make the same sound.
  NoiseGenerator again;
  again.setLevel(50);
  std::vector<int16_t> copy(rate * 4, 0);
  again.mixInto(copy.data(), copy.size(), rate);
  CHECK(copy == fadeIn);

  // Level 0 fades out and then stops by itself.
  noise.setLevel(0);
  CHECK(noise.active());  // still fading
  std::vector<int16_t> fadeOut(rate * 6, 0);
  noise.mixInto(fadeOut.data(), fadeOut.size(), rate);
  CHECK(!noise.active());
  CHECK(rms(fadeOut, rate * 5, rate * 6) < 1.0);

  // Mixed on top of a sound it never wraps around.
  NoiseGenerator top;
  top.setLevel(100);
  std::vector<int16_t> hot(rate * 4, 32767);
  top.mixInto(hot.data(), hot.size(), rate);
  std::vector<int16_t> cold(rate * 4, -32768);
  NoiseGenerator bottom;
  bottom.setLevel(100);
  bottom.mixInto(cold.data(), cold.size(), rate);
  for (int16_t s : hot) CHECK(s >= 10000);  // no wrap-around to the other side
  for (int16_t s : cold) CHECK(s <= -10000);
}

static EventItem meeting(int startMin, const char* title, bool allDay = false) {
  EventItem e;
  e.startMin = startMin;
  e.endMin = startMin + 30;
  e.title = title;
  e.allDay = allDay;
  return e;
}

static void testReminders() {
  const std::vector<EventItem> day = {meeting(0, "HOLIDAY", true), meeting(10 * 60, "STANDUP"), meeting(10 * 60, "STANDUP"),
                                      meeting(12 * 60 + 30, "LUNCH")};
  ReminderTracker r;
  CHECK_EQ(r.due(day, 9 * 60 + 40, 5, "2026-12-23"), -1);  // 20 minutes away
  CHECK_EQ(r.due(day, 9 * 60 + 54, 5, "2026-12-23"), -1);  // 6 minutes away
  CHECK_EQ(r.due(day, 9 * 60 + 55, 5, "2026-12-23"), 1);   // 5 minutes away
  CHECK_EQ(r.due(day, 9 * 60 + 55, 5, "2026-12-23"), -1);  // once only (the twin entry has the same time and title)
  CHECK_EQ(r.due(day, 9 * 60 + 58, 5, "2026-12-23"), -1);
  CHECK_EQ(r.due(day, 10 * 60, 5, "2026-12-23"), -1);      // it is starting now: too late for a reminder
  CHECK_EQ(r.due(day, 12 * 60 + 25, 5, "2026-12-23"), 3);  // the next one

  // The lead time decides.
  ReminderTracker early;
  CHECK_EQ(early.due(day, 9 * 60 + 45, 10, "d"), -1);
  CHECK_EQ(early.due(day, 9 * 60 + 50, 10, "d"), 1);
  ReminderTracker minute;
  CHECK_EQ(minute.due(day, 9 * 60 + 59, 1, "d"), 1);

  // An all-day event is never announced, and a new day starts again.
  ReminderTracker allDay;
  CHECK_EQ(allDay.due({meeting(10, "ALL DAY", true)}, 5, 30, "d"), -1);
  ReminderTracker next;
  CHECK_EQ(next.due(day, 9 * 60 + 55, 5, "2026-12-23"), 1);
  CHECK_EQ(next.due(day, 9 * 60 + 55, 5, "2026-12-23"), -1);
  CHECK_EQ(next.due(day, 9 * 60 + 55, 5, "2026-12-24"), 1);

  // Two different meetings at the same time are both announced, one after the other.
  const std::vector<EventItem> clash = {meeting(10 * 60, "A"), meeting(10 * 60, "B")};
  ReminderTracker both;
  CHECK_EQ(both.due(clash, 9 * 60 + 56, 5, "d"), 0);
  CHECK_EQ(both.due(clash, 9 * 60 + 56, 5, "d"), 1);
  CHECK_EQ(both.due(clash, 9 * 60 + 56, 5, "d"), -1);
}

static void testSoundSettings() {
  const HardwareConfig defaults;
  CHECK(defaults.soundEnabled && defaults.soundClicks && defaults.soundMessages && defaults.soundReminders &&
        defaults.soundFocus);
  CHECK_EQ(defaults.reminderLeadMinutes, 5);
  CHECK_EQ(defaults.soundVolumePct, 40);
  CHECK_EQ(defaults.focusVolumePct, 30);

  // A server without the settings (an older one) leaves the defaults.
  HardwareConfig plain;
  CHECK(configFromJson("{\"ntpServer\":\"pool.ntp.org\"}", plain));
  CHECK(plain.soundEnabled && plain.soundClicks && plain.soundFocus);
  CHECK_EQ(plain.reminderLeadMinutes, 5);

  HardwareConfig custom;
  CHECK(configFromJson(
      "{\"soundEnabled\":false,\"soundClicks\":false,\"soundMessages\":false,\"soundReminders\":false,"
      "\"soundFocus\":false,\"reminderLeadMinutes\":12,\"soundVolumePct\":65,\"focusVolumePct\":20}",
      custom));
  CHECK(!custom.soundEnabled && !custom.soundClicks && !custom.soundMessages && !custom.soundReminders && !custom.soundFocus);
  CHECK_EQ(custom.reminderLeadMinutes, 12);
  CHECK_EQ(custom.soundVolumePct, 65);
  CHECK_EQ(custom.focusVolumePct, 20);

  // The saved copy in flash keeps them.
  HardwareConfig back;
  CHECK(configFromJson(configToJson(custom), back));
  CHECK(!back.soundEnabled && !back.soundClicks && !back.soundMessages && !back.soundReminders && !back.soundFocus);
  CHECK_EQ(back.reminderLeadMinutes, 12);
  CHECK_EQ(back.soundVolumePct, 65);
  CHECK_EQ(back.focusVolumePct, 20);

  // The timer-end chime has its own switch, on by default.
  CHECK(defaults.soundTimer);
  CHECK(plain.soundTimer);
  CHECK(custom.soundTimer);  // the JSON above does not mention it
  CHECK(back.soundTimer);
  HardwareConfig timerOff;
  CHECK(configFromJson("{\"soundEnabled\":true,\"soundTimer\":false}", timerOff));
  CHECK(!timerOff.soundTimer);
  CHECK(timerOff.soundEnabled && timerOff.soundFocus);  // nothing else changes with it
  HardwareConfig timerBack;
  CHECK(configFromJson(configToJson(timerOff), timerBack));
  CHECK(!timerBack.soundTimer);
  CHECK(timerBack.soundEnabled && timerBack.soundFocus);
  CHECK(configToJson(timerOff).find("\"soundTimer\":false") != std::string::npos);
  HardwareConfig timerOn;
  CHECK(configFromJson("{\"soundTimer\":true}", timerOn));
  CHECK(timerOn.soundTimer);
  CHECK(configToJson(timerOn).find("\"soundTimer\":true") != std::string::npos);
  HardwareConfig timerBoth;
  CHECK(configFromJson(configToJson(custom), timerBoth));  // true survives a round trip as well
  CHECK(timerBoth.soundTimer);
  timerOff.soundTimer = false;
  CHECK(configFromJson("{\"ntpServer\":\"x\"}", timerOff));  // missing: the default again, parsing starts from it
  CHECK(timerOff.soundTimer);
  HardwareConfig timerWrongType = HardwareConfig();
  CHECK(configFromJson("{\"soundTimer\":\"no\"}", timerWrongType));  // not a boolean: ignored
  CHECK(timerWrongType.soundTimer);

  // Numbers are kept in range.
  HardwareConfig wild;
  CHECK(configFromJson("{\"reminderLeadMinutes\":500,\"soundVolumePct\":-4,\"focusVolumePct\":9000}", wild));
  CHECK_EQ(wild.reminderLeadMinutes, 30);
  CHECK_EQ(wild.soundVolumePct, 10);
  CHECK_EQ(wild.focusVolumePct, 100);
  CHECK(configFromJson("{\"reminderLeadMinutes\":0,\"focusVolumePct\":0}", wild));
  CHECK_EQ(wild.reminderLeadMinutes, 1);
  CHECK_EQ(wild.focusVolumePct, 5);
}

int main() {
  testText();
  testBrightness();
  testSnapshotDay();
  testPomodoro();
  testAlarms();
  testRinger();
  testTimeZone();
  testTones();
  testCues();
  testNoise();
  testReminders();
  testSoundSettings();
  testServerContract(FIXTURE_PATH);
  testShortCondition();
  testJsonHelpers();

  if (g_failures == 0) {
    std::cout << "All " << g_checks << " checks passed.\n";
    return 0;
  }
  std::cerr << g_failures << " of " << g_checks << " checks failed.\n";
  return 1;
}
