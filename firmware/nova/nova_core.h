// Nova core: the parts of the firmware that do not touch hardware.
// They also build on a normal computer, so test/run_tests.sh can check them without an ESP32.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace nova {

// Chime to Classic are the alarm sounds the web app offers. The rest are short cues the Nova plays by itself.
enum class Tone : uint8_t { Chime = 0, Bell, Pulse, Birds, Classic, ClickA, ClickB, ClickC, Confirm, Ping, Reminder };
Tone toneFromName(const std::string& name, Tone fallback = Tone::Chime);
const char* toneName(Tone tone);

struct ClockTime {
  int year = 1970, month = 1, day = 1;
  int hour = 0, minute = 0, second = 0;
  int minuteOfDay() const { return hour * 60 + minute; }
};
std::string dateKey(const ClockTime& t);  // "2026-12-23"

// POSIX time-zone text for a fixed offset from UTC, e.g. +330 minutes gives "NOVA-5:30".
std::string posixTzFromOffset(int offsetMinutes);

// Tidies what someone typed as the server address: adds http:// when missing and drops trailing
// slashes. Returns an empty string when it cannot be an address.
std::string normalizeServerUrl(const std::string& typed);

// ---- Data the server sends ------------------------------------------------

struct AlarmItem {
  std::string id;
  std::string label;
  int hour = 7, minute = 0;
  bool enabled = true;
  Tone tone = Tone::Chime;
  int rampSeconds = 20;
};

struct HardwareConfig {
  std::string ntpServer = "pool.ntp.org";
  int watchdogTimeoutSeconds = 30;
  bool autoDimEnabled = true;
  int nightDimStartMin = 22 * 60, nightDimEndMin = 7 * 60;
  int idleDimSeconds = 60;
  int dayBrightnessPct = 90, nightBrightnessPct = 15;
  Tone defaultTone = Tone::Chime;
  int maxVolumePct = 85;

  // Sounds besides the alarms. soundEnabled mutes all of them, alarms always ring.
  bool soundEnabled = true;
  bool soundClicks = true;     // a click for each button press
  bool soundMessages = true;   // a ping when a message arrives on the screen
  bool soundReminders = true;  // a chime shortly before a meeting starts
  bool soundFocus = true;      // quiet background noise while the focus timer runs
  bool soundTimer = true;      // the chime when a focus or break phase ends
  int reminderLeadMinutes = 5;
  int soundVolumePct = 40;     // clicks, pings and reminders
  int focusVolumePct = 30;     // the background noise
};

struct EventItem {
  int startMin = 0, endMin = 0;  // minutes after midnight; endMin <= startMin means it runs past midnight
  std::string title;
  bool allDay = false;
};

struct WeatherInfo {
  bool valid = false;
  int tempC = 0, highC = 0, lowC = 0, windKmh = 0;
  bool hasFeelsLike = false;
  int feelsLikeC = 0;
  bool hasRain = false;
  int rainPct = 0;
  std::string condition, location;
};

struct Snapshot {
  std::string dateKey;
  int utcOffsetMinutes = 0;
  bool hasUtcOffset = false;
  bool googleLinked = false;
  std::vector<EventItem> events;
  int tasksOpen = 0;
  std::vector<std::string> topTasks;
  int habitsDone = 0, habitsTotal = 0;
  std::vector<std::string> habitsTodo;
  WeatherInfo weather;
  std::string briefing;
  std::vector<AlarmItem> alarms;
  int focusMinutes = 25, breakMinutes = 5;
  HardwareConfig config;
};

// ---- Text helpers for a 16x2 character display ------------------------------

std::string cleanText(const std::string& text);              // printable ASCII the LCD can show, single spaces
std::string fit16(const std::string& text);                  // cleanText cut to 16 characters
std::string padRight(const std::string& text, size_t width);  // pad with spaces or cut to width
std::string joinEnds(const std::string& left, const std::string& right, size_t width = 16);
std::string mmss(int seconds);
std::string hhmm(int minuteOfDay);
std::vector<std::string> wrapText(const std::string& text, size_t width = 16);
std::string marquee(const std::string& text, size_t width, size_t step);  // sliding window, gap before it repeats

// ---- Brightness --------------------------------------------------------------

bool inNightWindow(int minuteOfDay, int startMin, int endMin);
// A button press lights the display at full day brightness for kWakeSeconds, even at night.
constexpr int kWakeSeconds = 10;
int effectiveBrightness(const HardwareConfig& cfg, int minuteOfDay, int idleSeconds);

// True when the snapshot is from the day the clock shows (or does not say which day it is from).
bool snapshotIsFromToday(const Snapshot& snap, const ClockTime& now);

// ---- Pomodoro timer ----------------------------------------------------------

class Pomodoro {
 public:
  enum class Phase : uint8_t { Focus, Break };

  void setDurations(int focusMinutes, int breakMinutes);
  void start(uint32_t nowMs);
  void pause(uint32_t nowMs);
  void reset();
  void switchPhase(Phase phase);
  // The web app sent its own state; adopt it without running.
  void adopt(Phase phase, int secondsRemaining);
  // Call often. Returns true once when a phase finishes (the next phase is then ready and stopped).
  bool tick(uint32_t nowMs);

  bool running() const { return running_; }
  Phase phase() const { return phase_; }
  int remainingSeconds() const;
  int fullSeconds() const;
  // Running, or paused part-way through.
  bool inProgress() const { return running_ || remainingMs_ < fullMs(); }

 private:
  int64_t fullMs() const;
  Phase phase_ = Phase::Focus;
  int focusMin_ = 25, breakMin_ = 5;
  bool running_ = false;
  int64_t remainingMs_ = 25 * 60 * 1000;
  uint32_t lastMs_ = 0;
};

// ---- Alarms --------------------------------------------------------------------

// Remembers which alarms already rang today so each rings once.
class AlarmBook {
 public:
  // Index of an alarm that should start ringing at this moment, or -1.
  int due(const std::vector<AlarmItem>& alarms, const ClockTime& now) const;
  void markFired(const std::string& alarmId, const std::string& date);
  bool firedToday(const std::string& alarmId, const std::string& date) const;
  std::string serialize() const;  // saved so a reboot inside the same minute does not ring twice
  void restore(const std::string& text);

 private:
  std::vector<std::string> fired_;  // "alarmId|date"
};

// Next enabled alarm after `nowMinute` (wraps to tomorrow), or -1.
int nextAlarmIndex(const std::vector<AlarmItem>& alarms, int nowMinute);

// Keeps track of the alarm that is ringing, snoozing or was just dismissed.
class AlarmRinger {
 public:
  static constexpr uint32_t kMaxRingMs = 10u * 60u * 1000u;
  static constexpr int kSnoozeSeconds = 5 * 60;
  static constexpr uint32_t kDuplicateWindowMs = 120u * 1000u;

  struct Ring {
    AlarmItem alarm;
    int maxVolumePct = 85;
    bool test = false;
  };

  // False when this is the same alarm that started moments ago (the web app also sends a trigger).
  bool start(const Ring& ring, uint32_t nowMs);
  bool ringing() const { return ringing_; }
  const Ring& current() const { return ring_; }
  void dismiss(uint32_t nowMs);  // also cancels a snooze
  void snooze(int64_t nowEpochSeconds);
  bool snoozing() const { return snoozing_; }
  // True once when the snooze time is up. The caller then calls start() again with current().
  bool snoozeElapsed(int64_t nowEpochSeconds);
  // True once when it rang for too long; ringing is then stopped.
  bool giveUp(uint32_t nowMs);
  // A dismissal in the last two minutes, used to ignore a late "dismiss" from the web app.
  bool dismissedRecently(uint32_t nowMs) const;

 private:
  Ring ring_;
  bool ringing_ = false;
  uint32_t startedMs_ = 0;
  bool snoozing_ = false;
  int64_t snoozeUntil_ = 0;
  std::string lastId_;
  bool lastWasTest_ = false;
  bool haveLast_ = false;
  uint32_t lastStartMs_ = 0;
  bool haveDismissed_ = false;
  uint32_t dismissedMs_ = 0;
};

// ---- Screens -----------------------------------------------------------------

struct Lines {
  std::string top, bottom;  // bottom may be longer than 16 and then scrolls
};

struct ScreenContext {
  const Snapshot* snap = nullptr;
  ClockTime now;
  bool clockValid = false;
  bool online = false;
  int pomodoroRemaining = 0;
  bool pomodoroInProgress = false;
  bool pomodoroRunning = false;
  Pomodoro::Phase pomodoroPhase = Pomodoro::Phase::Focus;
};

// Events that are not over yet according to the Nova's own clock.
std::vector<const EventItem*> upcomingEvents(const Snapshot& snap, int nowMinute);

// Remembers which meetings already got their "starting soon" reminder today.
class ReminderTracker {
 public:
  // Index of a timed event that starts in 1 to leadMinutes minutes and was not announced yet, else -1. The event
  // counts as announced from then on, also after a new sync. A new day starts the list again.
  int due(const std::vector<EventItem>& events, int nowMinute, int leadMinutes, const std::string& dateKey);

 private:
  std::string dateKey_;
  std::vector<std::string> done_;
};

// Weather text for the Home top row: at most 5 uppercase letters (STORM, SNOW, RAIN, FOG, PCLDY, CLOUD, CLEAR).
std::string shortCondition(const std::string& condition);

Lines homeScreen(const ScreenContext& ctx);
Lines scheduleScreen(const ScreenContext& ctx, size_t index);
Lines tasksScreen(const ScreenContext& ctx, size_t index);
Lines habitsScreen(const ScreenContext& ctx, size_t index);
Lines weatherScreen(const ScreenContext& ctx, int part);
Lines timerScreen(const ScreenContext& ctx);
Lines alarmScreen(const ScreenContext& ctx);
std::vector<Lines> briefingPages(const ScreenContext& ctx);

}  // namespace nova
