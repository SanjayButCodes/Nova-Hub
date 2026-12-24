#include "nova_core.h"

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <initializer_list>

namespace nova {

// ---- Tones and dates ---------------------------------------------------------

Tone toneFromName(const std::string& name, Tone fallback) {
  if (name == "chime") return Tone::Chime;
  if (name == "bell") return Tone::Bell;
  if (name == "pulse") return Tone::Pulse;
  if (name == "birds") return Tone::Birds;
  if (name == "classic") return Tone::Classic;
  return fallback;
}

const char* toneName(Tone tone) {
  switch (tone) {
    case Tone::Chime: return "chime";
    case Tone::Bell: return "bell";
    case Tone::Pulse: return "pulse";
    case Tone::Birds: return "birds";
    case Tone::Classic: return "classic";
    case Tone::ClickA: return "click-a";
    case Tone::ClickB: return "click-b";
    case Tone::ClickC: return "click-c";
    case Tone::Confirm: return "confirm";
    case Tone::Ping: return "ping";
    case Tone::Reminder: return "reminder";
  }
  return "chime";
}

std::string dateKey(const ClockTime& t) {
  char buf[16];
  snprintf(buf, sizeof buf, "%04d-%02d-%02d", t.year, t.month, t.day);
  return buf;
}

std::string posixTzFromOffset(int offsetMinutes) {
  // POSIX counts minutes west of UTC, so the sign is flipped: "NOVA-5:30" means UTC+5:30.
  const int west = -offsetMinutes;
  const int abs = west < 0 ? -west : west;
  char buf[32];
  if (abs % 60 == 0) snprintf(buf, sizeof buf, "NOVA%d", west / 60);
  else snprintf(buf, sizeof buf, "NOVA%s%d:%02d", west < 0 ? "-" : "", abs / 60, abs % 60);
  return buf;
}

std::string normalizeServerUrl(const std::string& typed) {
  size_t begin = 0, end = typed.size();
  while (begin < end && isspace(static_cast<unsigned char>(typed[begin]))) begin++;
  while (end > begin && isspace(static_cast<unsigned char>(typed[end - 1]))) end--;
  std::string url = typed.substr(begin, end - begin);
  if (url.empty()) return "";

  for (unsigned char c : url) {
    if (c <= 0x20 || c >= 0x7F) return "";
  }

  std::string lower = url;
  std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) { return static_cast<char>(tolower(c)); });
  std::string rest;
  if (lower.compare(0, 7, "http://") == 0) rest = url.substr(7);
  else if (lower.compare(0, 8, "https://") == 0) rest = url.substr(8);
  else if (url.find("://") != std::string::npos) return "";
  else rest = url;

  const std::string scheme = lower.compare(0, 8, "https://") == 0 ? "https://" : "http://";
  while (!rest.empty() && rest.back() == '/') rest.pop_back();
  const std::string host = rest.substr(0, rest.find_first_of("/?#"));
  if (host.empty() || host[0] == ':' || host.find('@') != std::string::npos) return "";
  return scheme + rest;
}

// ---- Text helpers --------------------------------------------------------------

std::string cleanText(const std::string& text) {
  std::string out;
  bool lastSpace = true;  // also drops leading spaces
  for (unsigned char c : text) {
    // Many 1602 modules draw these two as a yen sign and an arrow.
    if (c == '\\') c = '/';
    else if (c == '~') c = '-';
    if (c < 0x20 || c > 0x7E) c = ' ';
    if (c == ' ') {
      if (!lastSpace) out.push_back(' ');
      lastSpace = true;
    } else {
      out.push_back(static_cast<char>(c));
      lastSpace = false;
    }
  }
  while (!out.empty() && out.back() == ' ') out.pop_back();
  return out;
}

std::string fit16(const std::string& text) {
  std::string s = cleanText(text);
  if (s.size() > 16) {
    s.resize(16);
    while (!s.empty() && s.back() == ' ') s.pop_back();
  }
  return s;
}

std::string padRight(const std::string& text, size_t width) {
  std::string s = text;
  if (s.size() > width) s.resize(width);
  else s.append(width - s.size(), ' ');
  return s;
}

std::string joinEnds(const std::string& left, const std::string& right, size_t width) {
  const std::string r = right.substr(0, width);
  const size_t room = r.size() + 1 < width ? width - r.size() - 1 : 0;
  std::string out = left.substr(0, room);
  out.append(width - out.size() - r.size(), ' ');
  return out + r;
}

std::string mmss(int seconds) {
  if (seconds < 0) seconds = 0;
  int m = seconds / 60;
  if (m > 99) m = 99;
  char buf[16];
  snprintf(buf, sizeof buf, "%02d:%02d", m, seconds % 60);
  return buf;
}

std::string hhmm(int minuteOfDay) {
  const int m = ((minuteOfDay % 1440) + 1440) % 1440;
  char buf[16];
  snprintf(buf, sizeof buf, "%02d:%02d", m / 60, m % 60);
  return buf;
}

std::vector<std::string> wrapText(const std::string& text, size_t width) {
  std::vector<std::string> lines;
  if (width == 0) return lines;  // nothing fits, and the loop below would never end
  const std::string clean = cleanText(text);
  std::string current;

  size_t pos = 0;
  while (pos < clean.size()) {
    size_t end = clean.find(' ', pos);
    if (end == std::string::npos) end = clean.size();
    std::string word = clean.substr(pos, end - pos);
    pos = end + 1;

    while (word.size() > width) {
      if (!current.empty()) {
        lines.push_back(current);
        current.clear();
      }
      lines.push_back(word.substr(0, width));
      word.erase(0, width);
    }
    if (word.empty()) continue;
    if (current.empty()) current = word;
    else if (current.size() + 1 + word.size() <= width) current += ' ' + word;
    else {
      lines.push_back(current);
      current = word;
    }
  }
  if (!current.empty()) lines.push_back(current);
  return lines;
}

std::string marquee(const std::string& text, size_t width, size_t step) {
  if (text.size() <= width) return text;
  const std::string loop = text + "    ";
  std::string out;
  out.reserve(width);
  for (size_t i = 0; i < width; i++) out.push_back(loop[(step + i) % loop.size()]);
  return out;
}

// ---- Brightness ------------------------------------------------------------------

bool inNightWindow(int minuteOfDay, int startMin, int endMin) {
  if (startMin == endMin) return false;
  if (startMin < endMin) return minuteOfDay >= startMin && minuteOfDay < endMin;
  return minuteOfDay >= startMin || minuteOfDay < endMin;  // wraps past midnight
}

int effectiveBrightness(const HardwareConfig& cfg, int minuteOfDay, int idleSeconds) {
  if (!cfg.autoDimEnabled) return cfg.dayBrightnessPct;
  if (idleSeconds < kWakeSeconds) return cfg.dayBrightnessPct;
  const bool night = inNightWindow(minuteOfDay, cfg.nightDimStartMin, cfg.nightDimEndMin);
  const bool idle = idleSeconds >= cfg.idleDimSeconds;
  return (night || idle) ? cfg.nightBrightnessPct : cfg.dayBrightnessPct;
}

bool snapshotIsFromToday(const Snapshot& snap, const ClockTime& now) {
  return snap.dateKey.empty() || snap.dateKey == dateKey(now);
}

// ---- Pomodoro ---------------------------------------------------------------------

static int clampInt(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }

int64_t Pomodoro::fullMs() const {
  return static_cast<int64_t>(phase_ == Phase::Focus ? focusMin_ : breakMin_) * 60 * 1000;
}

int Pomodoro::fullSeconds() const { return static_cast<int>(fullMs() / 1000); }

int Pomodoro::remainingSeconds() const {
  if (remainingMs_ <= 0) return 0;
  return static_cast<int>((remainingMs_ + 999) / 1000);
}

void Pomodoro::setDurations(int focusMinutes, int breakMinutes) {
  focusMinutes = clampInt(focusMinutes, 1, 90);
  breakMinutes = clampInt(breakMinutes, 1, 30);
  if (focusMinutes == focusMin_ && breakMinutes == breakMin_) return;
  focusMin_ = focusMinutes;
  breakMin_ = breakMinutes;
  running_ = false;
  remainingMs_ = fullMs();
}

void Pomodoro::start(uint32_t nowMs) {
  if (remainingMs_ <= 0) remainingMs_ = fullMs();
  running_ = true;
  lastMs_ = nowMs;
}

void Pomodoro::pause(uint32_t nowMs) {
  if (running_) {
    remainingMs_ -= static_cast<uint32_t>(nowMs - lastMs_);
    if (remainingMs_ < 0) remainingMs_ = 0;
  }
  running_ = false;
}

void Pomodoro::reset() {
  running_ = false;
  remainingMs_ = fullMs();
}

void Pomodoro::switchPhase(Phase phase) {
  phase_ = phase;
  reset();
}

void Pomodoro::adopt(Phase phase, int secondsRemaining) {
  phase_ = phase;
  running_ = false;
  const int64_t ms = static_cast<int64_t>(secondsRemaining) * 1000;
  remainingMs_ = ms < 0 ? 0 : (ms > fullMs() ? fullMs() : ms);
}

bool Pomodoro::tick(uint32_t nowMs) {
  if (!running_) return false;
  remainingMs_ -= static_cast<uint32_t>(nowMs - lastMs_);
  lastMs_ = nowMs;
  if (remainingMs_ > 0) return false;

  phase_ = phase_ == Phase::Focus ? Phase::Break : Phase::Focus;
  running_ = false;
  remainingMs_ = fullMs();
  return true;
}

// ---- Alarms -------------------------------------------------------------------------

int AlarmBook::due(const std::vector<AlarmItem>& alarms, const ClockTime& now) const {
  const std::string today = dateKey(now);
  for (size_t i = 0; i < alarms.size(); i++) {
    const AlarmItem& a = alarms[i];
    if (a.enabled && a.hour == now.hour && a.minute == now.minute && !firedToday(a.id, today)) {
      return static_cast<int>(i);
    }
  }
  return -1;
}

bool AlarmBook::firedToday(const std::string& alarmId, const std::string& date) const {
  const std::string key = alarmId + "|" + date;
  return std::find(fired_.begin(), fired_.end(), key) != fired_.end();
}

void AlarmBook::markFired(const std::string& alarmId, const std::string& date) {
  const std::string suffix = "|" + date;
  fired_.erase(std::remove_if(fired_.begin(), fired_.end(),
                              [&](const std::string& k) {
                                return k.size() < suffix.size() ||
                                       k.compare(k.size() - suffix.size(), suffix.size(), suffix) != 0;
                              }),
               fired_.end());
  if (!firedToday(alarmId, date)) fired_.push_back(alarmId + suffix);
  if (fired_.size() > 24) fired_.erase(fired_.begin(), fired_.begin() + (fired_.size() - 24));
}

std::string AlarmBook::serialize() const {
  std::string out;
  for (const std::string& k : fired_) {
    if (!out.empty()) out += ';';
    out += k;
  }
  return out;
}

void AlarmBook::restore(const std::string& text) {
  fired_.clear();
  size_t pos = 0;
  while (pos < text.size()) {
    size_t end = text.find(';', pos);
    if (end == std::string::npos) end = text.size();
    if (end > pos) fired_.push_back(text.substr(pos, end - pos));
    pos = end + 1;
  }
}

int nextAlarmIndex(const std::vector<AlarmItem>& alarms, int nowMinute) {
  int best = -1, bestDistance = 0;
  for (size_t i = 0; i < alarms.size(); i++) {
    if (!alarms[i].enabled) continue;
    const int t = alarms[i].hour * 60 + alarms[i].minute;
    const int distance = t > nowMinute ? t - nowMinute : t - nowMinute + 1440;
    if (best < 0 || distance < bestDistance) {
      best = static_cast<int>(i);
      bestDistance = distance;
    }
  }
  return best;
}

bool AlarmRinger::start(const Ring& ring, uint32_t nowMs) {
  const bool duplicate = haveLast_ && !ring.test && !lastWasTest_ && ring.alarm.id == lastId_ &&
                         static_cast<uint32_t>(nowMs - lastStartMs_) < kDuplicateWindowMs;
  if (duplicate) return false;

  ring_ = ring;
  ringing_ = true;
  snoozing_ = false;
  startedMs_ = nowMs;
  haveLast_ = true;
  lastId_ = ring.alarm.id;
  lastWasTest_ = ring.test;
  lastStartMs_ = nowMs;
  return true;
}

void AlarmRinger::dismiss(uint32_t nowMs) {
  ringing_ = false;
  snoozing_ = false;
  haveDismissed_ = true;
  dismissedMs_ = nowMs;
}

void AlarmRinger::snooze(int64_t nowEpochSeconds) {
  ringing_ = false;
  snoozing_ = true;
  snoozeUntil_ = nowEpochSeconds + kSnoozeSeconds;
}

bool AlarmRinger::snoozeElapsed(int64_t nowEpochSeconds) {
  if (!snoozing_ || nowEpochSeconds < snoozeUntil_) return false;
  snoozing_ = false;
  return true;
}

bool AlarmRinger::giveUp(uint32_t nowMs) {
  if (!ringing_ || static_cast<uint32_t>(nowMs - startedMs_) < kMaxRingMs) return false;
  ringing_ = false;
  return true;
}

bool AlarmRinger::dismissedRecently(uint32_t nowMs) const {
  return haveDismissed_ && static_cast<uint32_t>(nowMs - dismissedMs_) < kDuplicateWindowMs;
}

// ---- Screens --------------------------------------------------------------------------

static int eventEnd(const EventItem& e) { return e.endMin <= e.startMin ? e.endMin + 1440 : e.endMin; }

std::vector<const EventItem*> upcomingEvents(const Snapshot& snap, int nowMinute) {
  std::vector<const EventItem*> out;
  for (const EventItem& e : snap.events) {
    if (e.allDay || eventEnd(e) > nowMinute) out.push_back(&e);
  }
  return out;
}

static bool hasAny(const std::string& text, std::initializer_list<const char*> words) {
  for (const char* w : words) {
    if (text.find(w) != std::string::npos) return true;
  }
  return false;
}

// Keep this table in step with shortCondition in src/utils/deskLogic.ts (the web preview).
std::string shortCondition(const std::string& condition) {
  std::string c = cleanText(condition);
  std::transform(c.begin(), c.end(), c.begin(), [](unsigned char ch) { return static_cast<char>(std::tolower(ch)); });
  if (hasAny(c, {"thunder"})) return "STORM";
  if (hasAny(c, {"snow", "sleet", "ice", "hail"})) return "SNOW";
  if (hasAny(c, {"rain", "drizzle", "shower"})) return "RAIN";
  if (hasAny(c, {"fog", "mist", "haze"})) return "FOG";
  if (hasAny(c, {"cloud", "overcast"})) return hasAny(c, {"partly", "mainly"}) ? "PCLDY" : "CLOUD";
  if (hasAny(c, {"clear", "sunny"})) return "CLEAR";
  const size_t space = c.find(' ');
  if (space != std::string::npos) c.resize(space);
  if (c.size() > 5) c.resize(5);
  std::transform(c.begin(), c.end(), c.begin(), [](unsigned char ch) { return static_cast<char>(std::toupper(ch)); });
  return c;
}

Lines homeScreen(const ScreenContext& ctx) {
  Lines out;
  const Snapshot* s = ctx.snap;
  const std::string clock = ctx.clockValid ? hhmm(ctx.now.minuteOfDay()) : "--:--";

  if (s && s->weather.valid) {
    out.top = fit16(clock + " " + std::to_string(s->weather.tempC) + "C " + shortCondition(s->weather.condition));
  } else {
    out.top = fit16(clock + " NOVA");
  }

  if (ctx.pomodoroInProgress) {
    out.bottom = std::string(ctx.pomodoroPhase == Pomodoro::Phase::Focus ? "FOCUS " : "BREAK ") +
                 mmss(ctx.pomodoroRemaining);
    return out;
  }
  if (!s) {
    out.bottom = ctx.online ? "SYNCING..." : "OFFLINE";
    return out;
  }
  if (!s->googleLinked) {
    out.bottom = "LINK GOOGLE";
    return out;
  }

  const int nowMin = ctx.now.minuteOfDay();
  const EventItem* current = nullptr;
  const EventItem* next = nullptr;
  for (const EventItem* e : upcomingEvents(*s, nowMin)) {
    if (e->allDay) continue;
    if (e->startMin <= nowMin) {
      if (!current) current = e;
    } else if (!next) {
      next = e;
    }
  }
  const EventItem* focus = current ? current : next;
  if (focus) out.bottom = hhmm(focus->startMin) + " " + cleanText(focus->title);
  else if (s->tasksOpen > 0)
    out.bottom = "TSK:" + std::to_string(s->tasksOpen) + " HAB:" + std::to_string(s->habitsDone) + "/" +
                 std::to_string(s->habitsTotal);
  else if (s->habitsTotal == 0)
    out.bottom = "ALL CLEAR";
  else
    out.bottom = "HABITS " + std::to_string(s->habitsDone) + "/" + std::to_string(s->habitsTotal) + " OK";
  return out;
}

Lines scheduleScreen(const ScreenContext& ctx, size_t index) {
  if (!ctx.snap) return {"SCHEDULE", "NO DATA YET"};
  if (!ctx.snap->googleLinked) return {"SCHEDULE", "LINK GOOGLE"};
  const auto list = upcomingEvents(*ctx.snap, ctx.now.minuteOfDay());
  if (list.empty()) return {"SCHEDULE", "NOTHING TODAY"};

  const size_t i = index % list.size();
  const EventItem& e = *list[i];
  const std::string range = e.allDay ? "ALL DAY" : hhmm(e.startMin) + "-" + hhmm(e.endMin);
  return {joinEnds(range, std::to_string(i + 1) + "/" + std::to_string(list.size())), cleanText(e.title)};
}

Lines tasksScreen(const ScreenContext& ctx, size_t index) {
  if (!ctx.snap) return {"TASKS", "NO DATA YET"};
  if (!ctx.snap->googleLinked) return {"TASKS", "LINK GOOGLE"};
  const Snapshot& s = *ctx.snap;
  const std::string top = "TASKS: " + std::to_string(s.tasksOpen) + " OPEN";
  if (s.topTasks.empty()) return {top, s.tasksOpen > 0 ? "..." : "ALL CLEAR"};
  const size_t i = index % s.topTasks.size();
  return {top, std::to_string(i + 1) + " " + cleanText(s.topTasks[i])};
}

Lines habitsScreen(const ScreenContext& ctx, size_t index) {
  if (!ctx.snap) return {"HABITS", "NO DATA YET"};
  const Snapshot& s = *ctx.snap;
  if (s.habitsTotal == 0) return {"HABITS", "NONE YET"};
  std::string top = "HABITS " + std::to_string(s.habitsDone) + "/" + std::to_string(s.habitsTotal);
  if (top.size() + 5 <= 16) top += " DONE";
  if (s.habitsTodo.empty()) return {top, "ALL DONE"};
  return {top, cleanText(s.habitsTodo[index % s.habitsTodo.size()])};
}

Lines weatherScreen(const ScreenContext& ctx, int part) {
  if (!ctx.snap || !ctx.snap->weather.valid) return {"WEATHER", "NO DATA YET"};
  const WeatherInfo& w = ctx.snap->weather;
  if (part % 2 == 0) {
    std::string top = std::to_string(w.tempC) + "C";
    if (w.hasFeelsLike) top += " FEELS " + std::to_string(w.feelsLikeC) + "C";
    std::string bottom = cleanText(w.condition);
    if (!w.location.empty()) bottom += " - " + cleanText(w.location);
    return {fit16(top), bottom};
  }
  std::string bottom;
  if (w.hasRain) bottom = "RAIN " + std::to_string(w.rainPct) + "% ";
  bottom += "WIND " + std::to_string(w.windKmh) + "KMH";
  std::string top = "HIGH " + std::to_string(w.highC) + "C LOW " + std::to_string(w.lowC) + "C";
  if (top.size() > 16) top = "HI " + std::to_string(w.highC) + "C LO " + std::to_string(w.lowC) + "C";  // below zero needs more room
  return {top, bottom};
}

Lines timerScreen(const ScreenContext& ctx) {
  const char* phase = ctx.pomodoroPhase == Pomodoro::Phase::Focus ? "FOCUS" : "BREAK";
  const char* hint = ctx.pomodoroRunning ? "B:PAUSE HOLD:RST"
                     : ctx.pomodoroInProgress ? "B:CONT HOLD:RST"
                                              : "B:START HOLD:RST";
  return {joinEnds(phase, mmss(ctx.pomodoroRemaining)), hint};
}

Lines alarmScreen(const ScreenContext& ctx) {
  if (!ctx.snap) return {"ALARMS", "NO DATA YET"};
  const int idx = nextAlarmIndex(ctx.snap->alarms, ctx.now.minuteOfDay());
  if (idx < 0) return {"ALARMS", "NONE SET"};
  const AlarmItem& a = ctx.snap->alarms[static_cast<size_t>(idx)];
  return {"NEXT ALARM", hhmm(a.hour * 60 + a.minute) + " " + cleanText(a.label)};
}

std::vector<Lines> briefingPages(const ScreenContext& ctx) {
  std::vector<Lines> pages;
  if (!ctx.snap || cleanText(ctx.snap->briefing).empty()) {
    pages.push_back({"BRIEFING", "NOTHING YET"});
    return pages;
  }
  const std::vector<std::string> lines = wrapText(ctx.snap->briefing, 16);
  for (size_t i = 0; i < lines.size(); i += 2) {
    pages.push_back({lines[i], i + 1 < lines.size() ? lines[i + 1] : ""});
  }
  return pages;
}

int ReminderTracker::due(const std::vector<EventItem>& events, int nowMinute, int leadMinutes, const std::string& dateKey) {
  if (dateKey != dateKey_) {
    dateKey_ = dateKey;
    done_.clear();
  }
  for (size_t i = 0; i < events.size(); i++) {
    const EventItem& e = events[i];
    const int away = e.startMin - nowMinute;
    if (e.allDay || away < 1 || away > leadMinutes) continue;
    const std::string key = std::to_string(e.startMin) + "|" + e.title;
    if (std::find(done_.begin(), done_.end(), key) != done_.end()) continue;
    done_.push_back(key);
    return static_cast<int>(i);
  }
  return -1;
}

}  // namespace nova
