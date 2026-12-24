#include "nova_json.h"

#include <ArduinoJson.h>

#include <cmath>
#include <cstdio>

namespace nova {
namespace {

// The ESP32 does not have the memory to parse a bigger reply than this.
constexpr size_t kMaxReplyBytes = 32 * 1024;

std::string str(JsonVariantConst v, const char* fallback = "") {
  const char* s = v.as<const char*>();
  return std::string(s ? s : fallback);
}

// Rounds to the nearest whole number. Huge values stop at plus or minus one billion, so clampInt still works.
int num(JsonVariantConst v, int fallback) {
  if (!v.is<float>()) return fallback;
  const double d = v.as<double>();
  if (std::isnan(d)) return fallback;
  if (d > 1e9) return 1000000000;
  if (d < -1e9) return -1000000000;
  return static_cast<int>(std::lround(d));
}

bool flag(JsonVariantConst v, bool fallback) { return v.is<bool>() ? v.as<bool>() : fallback; }

int clampInt(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }

// Anything the display or the server field cannot show becomes a space; cut to `maxChars`.
std::string asciiText(const std::string& text, size_t maxChars) {
  std::string out = text.substr(0, maxChars);
  for (char& c : out) {
    if (c < 0x20 || c > 0x7E) c = ' ';
  }
  return out;
}

bool parseHHMM(const std::string& text, int& minutes) {
  int h = 0, m = 0;
  if (text.size() < 4 || sscanf(text.c_str(), "%d:%d", &h, &m) != 2) return false;
  if (h < 0 || h > 23 || m < 0 || m > 59) return false;
  minutes = h * 60 + m;
  return true;
}

void parseAlarms(JsonArrayConst list, std::vector<AlarmItem>& out) {
  out.clear();
  for (JsonObjectConst a : list) {
    int minutes = 0;
    if (!parseHHMM(str(a["time"]), minutes)) continue;
    AlarmItem item;
    item.id = str(a["id"]);
    if (item.id.empty()) item.id = "alarm-" + std::to_string(out.size() + 1);
    item.hour = minutes / 60;
    item.minute = minutes % 60;
    item.label = cleanText(str(a["label"], "Alarm"));
    item.enabled = flag(a["enabled"], true);
    item.tone = toneFromName(str(a["tone"]));
    item.rampSeconds = clampInt(num(a["rampSeconds"], 20), 0, 60);
    out.push_back(item);
    if (out.size() >= 20) break;
  }
}

void parseConfig(JsonObjectConst c, HardwareConfig& out) {
  out = HardwareConfig();
  const std::string ntp = str(c["ntpServer"]);
  if (!ntp.empty()) out.ntpServer = ntp;
  out.watchdogTimeoutSeconds = clampInt(num(c["watchdogTimeoutSeconds"], out.watchdogTimeoutSeconds), 10, 120);
  out.autoDimEnabled = flag(c["autoDimEnabled"], out.autoDimEnabled);
  int minutes = 0;
  if (parseHHMM(str(c["nightDimStart"]), minutes)) out.nightDimStartMin = minutes;
  if (parseHHMM(str(c["nightDimEnd"]), minutes)) out.nightDimEndMin = minutes;
  out.idleDimSeconds = clampInt(num(c["idleDimSeconds"], out.idleDimSeconds), 10, 600);
  out.dayBrightnessPct = clampInt(num(c["dayBrightnessPct"], out.dayBrightnessPct), 20, 100);
  out.nightBrightnessPct = clampInt(num(c["nightBrightnessPct"], out.nightBrightnessPct), 5, 60);
  out.defaultTone = toneFromName(str(c["defaultTone"]), out.defaultTone);
  out.maxVolumePct = clampInt(num(c["maxVolumePct"], out.maxVolumePct), 20, 100);
  out.soundEnabled = flag(c["soundEnabled"], out.soundEnabled);
  out.soundClicks = flag(c["soundClicks"], out.soundClicks);
  out.soundMessages = flag(c["soundMessages"], out.soundMessages);
  out.soundReminders = flag(c["soundReminders"], out.soundReminders);
  out.soundFocus = flag(c["soundFocus"], out.soundFocus);
  out.soundTimer = flag(c["soundTimer"], out.soundTimer);
  out.reminderLeadMinutes = clampInt(num(c["reminderLeadMinutes"], out.reminderLeadMinutes), 1, 30);
  out.soundVolumePct = clampInt(num(c["soundVolumePct"], out.soundVolumePct), 10, 100);
  out.focusVolumePct = clampInt(num(c["focusVolumePct"], out.focusVolumePct), 5, 100);
}

void parseSnapshot(JsonObjectConst s, Snapshot& out) {
  out = Snapshot();
  out.dateKey = str(s["dateKey"]);
  out.googleLinked = flag(s["googleLinked"], false);
  if (s["utcOffsetMinutes"].is<float>()) {
    out.hasUtcOffset = true;
    out.utcOffsetMinutes = clampInt(num(s["utcOffsetMinutes"], 0), -720, 840);
  }

  for (JsonObjectConst e : s["events"].as<JsonArrayConst>()) {
    EventItem item;
    parseHHMM(str(e["start"]), item.startMin);
    parseHHMM(str(e["end"]), item.endMin);
    item.title = cleanText(str(e["title"]));
    item.allDay = flag(e["allDay"], false);
    out.events.push_back(item);
    if (out.events.size() >= 12) break;
  }

  out.tasksOpen = clampInt(num(s["tasks"]["open"], 0), 0, 999);
  for (JsonVariantConst t : s["tasks"]["top"].as<JsonArrayConst>()) out.topTasks.push_back(cleanText(str(t)));

  out.habitsDone = clampInt(num(s["habits"]["done"], 0), 0, 999);
  out.habitsTotal = clampInt(num(s["habits"]["total"], 0), 0, 999);
  for (JsonVariantConst h : s["habits"]["todo"].as<JsonArrayConst>()) out.habitsTodo.push_back(cleanText(str(h)));

  JsonObjectConst w = s["weather"].as<JsonObjectConst>();
  if (!w.isNull()) {
    WeatherInfo& wx = out.weather;
    wx.valid = true;
    wx.tempC = clampInt(num(w["tempC"], 0), -99, 99);
    wx.highC = clampInt(num(w["highC"], 0), -99, 99);
    wx.lowC = clampInt(num(w["lowC"], 0), -99, 99);
    wx.windKmh = clampInt(num(w["windKmh"], 0), 0, 999);
    wx.hasFeelsLike = w["feelsLikeC"].is<float>();
    wx.feelsLikeC = clampInt(num(w["feelsLikeC"], 0), -99, 99);
    wx.hasRain = w["rainPct"].is<float>();
    wx.rainPct = clampInt(num(w["rainPct"], 0), 0, 100);
    wx.condition = cleanText(str(w["condition"]));
    wx.location = cleanText(str(w["location"]));
  }

  out.briefing = cleanText(str(s["briefing"]));
  parseAlarms(s["alarms"].as<JsonArrayConst>(), out.alarms);
  out.focusMinutes = clampInt(num(s["pomodoro"]["focusMinutes"], 25), 1, 90);
  out.breakMinutes = clampInt(num(s["pomodoro"]["breakMinutes"], 5), 1, 30);
  parseConfig(s["config"].as<JsonObjectConst>(), out.config);
}

CommandType commandType(const std::string& name) {
  if (name == "WIFI_CONNECT") return CommandType::WifiConnect;
  if (name == "WIFI_PROFILES_SYNC") return CommandType::WifiProfilesSync;
  if (name == "BLUETOOTH_MODE") return CommandType::BluetoothMode;
  if (name == "HOTSPOT_MODE") return CommandType::HotspotMode;
  if (name == "POMODORO_CONFIG") return CommandType::PomodoroConfig;
  if (name == "POMODORO_START") return CommandType::PomodoroStart;
  if (name == "POMODORO_PAUSE") return CommandType::PomodoroPause;
  if (name == "POMODORO_RESET") return CommandType::PomodoroReset;
  if (name == "POMODORO_SWITCH_PHASE") return CommandType::PomodoroSwitchPhase;
  if (name == "ALARM_TRIGGER") return CommandType::AlarmTrigger;
  if (name == "ALARM_DISMISS") return CommandType::AlarmDismiss;
  if (name == "LCD_MESSAGE") return CommandType::LcdMessage;
  if (name == "FIRMWARE_UPDATE") return CommandType::FirmwareUpdate;
  return CommandType::Unknown;
}

void parseCommand(JsonObjectConst c, Command& cmd) {
  cmd.id = str(c["id"]);
  cmd.type = commandType(str(c["command"]));
  JsonObjectConst p = c["payload"].as<JsonObjectConst>();

  cmd.ssid = str(p["ssid"]);
  cmd.password = str(p["password"]);
  cmd.enabled = flag(p["enabled"], false);
  cmd.redirectUrl = str(p["redirectUrl"]);
  cmd.redirectMode = str(p["redirectMode"]);

  for (JsonObjectConst n : p["networks"].as<JsonArrayConst>()) {
    WifiProfile profile{str(n["ssid"]), str(n["password"])};
    if (!profile.ssid.empty()) cmd.networks.push_back(profile);
  }

  const std::string phase = str(p["phase"]);
  if (phase == "focus" || phase == "break") {
    cmd.hasPhase = true;
    cmd.phase = phase == "focus" ? Pomodoro::Phase::Focus : Pomodoro::Phase::Break;
  }
  cmd.secondsRemaining = num(p["secondsRemaining"], -1);
  cmd.durationSeconds = num(p["durationSeconds"], -1);
  cmd.focusMinutes = num(p["focusMinutes"], -1);
  cmd.breakMinutes = num(p["breakMinutes"], -1);

  cmd.alarmId = str(p["alarmId"]);
  cmd.label = cleanText(str(p["label"], "Alarm"));
  cmd.display = cleanText(str(p["display"]));
  cmd.tone = toneFromName(str(p["tone"]));
  cmd.rampSeconds = clampInt(num(p["rampSeconds"], 0), 0, 60);
  cmd.maxVolumePct = clampInt(num(p["maxVolumePct"], 85), 20, 100);
  cmd.test = flag(p["test"], false);

  cmd.speakMorningBrief = flag(p["speakMorningBrief"], false);
  cmd.voiceScript = cleanText(str(p["voiceScript"]));

  cmd.lcdTop = asciiText(str(p["top"]), 16);
  cmd.lcdBottom = asciiText(str(p["bottom"]), 16);
  cmd.lcdSeconds = clampInt(num(p["seconds"], 8), 2, 3600);

  cmd.fwVersion = asciiText(str(p["version"]), 16);
  cmd.fwSize = num(p["size"], -1);
  cmd.fwSha256 = str(p["sha256"]).substr(0, 128);
}

}  // namespace

bool parseSyncResponse(const std::string& json, SyncResponse& out) {
  if (json.size() > kMaxReplyBytes) return false;
  JsonDocument doc;
  if (deserializeJson(doc, json)) return false;

  JsonObjectConst root = doc.as<JsonObjectConst>();
  out = SyncResponse();
  out.ok = flag(root["ok"], false);
  if (!out.ok) return false;

  out.serverTimeMs = root["serverTimeMs"].as<int64_t>();
  out.pollSeconds = clampInt(num(root["pollSeconds"], 5), 2, 60);
  out.snapshotRev = root["snapshotRev"].as<int64_t>();

  for (JsonObjectConst c : root["commands"].as<JsonArrayConst>()) {
    Command cmd;
    parseCommand(c, cmd);
    if (!cmd.id.empty()) out.commands.push_back(cmd);
  }

  JsonObjectConst snap = root["snapshot"].as<JsonObjectConst>();
  if (!snap.isNull()) {
    out.hasSnapshot = true;
    parseSnapshot(snap, out.snapshot);
  }
  return true;
}

std::string buildSyncRequest(const DeviceReport& r) {
  JsonDocument doc;
  JsonObject status = doc["status"].to<JsonObject>();
  status["connectedWifi"] = r.connectedWifi;
  status["wifiConnected"] = r.wifiConnected;
  status["bluetoothMode"] = r.bluetoothMode;
  status["hotspotMode"] = r.hotspotMode;
  status["hotspotSsid"] = r.hotspotSsid;
  status["ntpSynced"] = r.clockSynced;
  status["storedAlarmCount"] = r.storedAlarmCount;
  status["firmwareVersion"] = asciiText(r.firmwareVersion, 16);
  if (!r.event.empty()) status["event"] = r.event;
  if (!r.event.empty() && !r.eventDetail.empty()) status["firmwareError"] = asciiText(r.eventDetail, 32);

  JsonArray ack = doc["ack"].to<JsonArray>();
  for (const std::string& id : r.ack) ack.add(id);
  doc["snapshotRev"] = r.snapshotRev;

  std::string out;
  serializeJson(doc, out);
  return out;
}

std::string alarmsToJson(const std::vector<AlarmItem>& alarms) {
  JsonDocument doc;
  JsonArray list = doc.to<JsonArray>();
  for (const AlarmItem& a : alarms) {
    JsonObject o = list.add<JsonObject>();
    o["id"] = a.id;
    o["time"] = hhmm(a.hour * 60 + a.minute);
    o["label"] = a.label;
    o["enabled"] = a.enabled;
    o["tone"] = toneName(a.tone);
    o["rampSeconds"] = a.rampSeconds;
  }
  std::string out;
  serializeJson(doc, out);
  return out;
}

bool alarmsFromJson(const std::string& json, std::vector<AlarmItem>& out) {
  JsonDocument doc;
  if (deserializeJson(doc, json) || !doc.is<JsonArray>()) return false;
  parseAlarms(doc.as<JsonArrayConst>(), out);
  return true;
}

std::string configToJson(const HardwareConfig& c) {
  JsonDocument doc;
  doc["ntpServer"] = c.ntpServer;
  doc["watchdogTimeoutSeconds"] = c.watchdogTimeoutSeconds;
  doc["autoDimEnabled"] = c.autoDimEnabled;
  doc["nightDimStart"] = hhmm(c.nightDimStartMin);
  doc["nightDimEnd"] = hhmm(c.nightDimEndMin);
  doc["idleDimSeconds"] = c.idleDimSeconds;
  doc["dayBrightnessPct"] = c.dayBrightnessPct;
  doc["nightBrightnessPct"] = c.nightBrightnessPct;
  doc["defaultTone"] = toneName(c.defaultTone);
  doc["maxVolumePct"] = c.maxVolumePct;
  doc["soundEnabled"] = c.soundEnabled;
  doc["soundClicks"] = c.soundClicks;
  doc["soundMessages"] = c.soundMessages;
  doc["soundReminders"] = c.soundReminders;
  doc["soundFocus"] = c.soundFocus;
  doc["soundTimer"] = c.soundTimer;
  doc["reminderLeadMinutes"] = c.reminderLeadMinutes;
  doc["soundVolumePct"] = c.soundVolumePct;
  doc["focusVolumePct"] = c.focusVolumePct;
  std::string out;
  serializeJson(doc, out);
  return out;
}

bool configFromJson(const std::string& json, HardwareConfig& out) {
  JsonDocument doc;
  if (deserializeJson(doc, json) || !doc.is<JsonObject>()) return false;
  parseConfig(doc.as<JsonObjectConst>(), out);
  return true;
}

}  // namespace nova
