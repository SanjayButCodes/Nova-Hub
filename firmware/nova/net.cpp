#include "net.h"

#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>

#include <functional>
#include <memory>
#include <utility>

#include "config.h"
#include "hw_clock.h"

namespace {

const uint32_t kJoinProfileMs = 12000;  // one saved network in the normal round
const uint32_t kJoinRequestMs = 15000;  // a network the server asked for
const uint32_t kStatusEveryMs = 2000;
const uint32_t kReconnectGraceMs = 3000;  // after a lost connection the Wi-Fi driver gets this long to recover alone
const uint32_t kQuickSyncMs = 1000;       // next sync while something is still waiting to be sent
const uint32_t kPortalRetryMs = 5000;
const int32_t kConnectTimeoutMs = 4000;
const uint16_t kReplyTimeoutMs = 6000;
const uint16_t kReusedReplyMs = 3000;  // a kept-alive socket may be dead: do not wait long before the fresh try
const uint32_t kHeapLogEveryMs = 3600UL * 1000UL;
const int32_t kShortConnectMs = 1000;  // the last report before Wi-Fi goes away must not hold up the mode change
const uint16_t kShortReplyMs = 1500;
const int kMaxReplyBytes = 32 * 1024;
const uint32_t kPauseFlushMs = 8000;  // after pauseSync(true) waiting events and acks may still go out this long

const char* const kNoWifi = "NO WIFI";
const char* const kBadToken = "BAD TOKEN";

// True when `now` is at or after `when`, also across the 49 day millis() wrap.
bool reached(uint32_t now, uint32_t when) { return static_cast<int32_t>(now - when) >= 0; }

bool isHttps(const std::string& url) { return url.compare(0, 8, "https://") == 0; }

nova::JoinSignal joinSignal(wl_status_t state) {
  if (state == WL_NO_SSID_AVAIL) return nova::JoinSignal::NoSsid;
  if (state == WL_CONNECT_FAILED) return nova::JoinSignal::Refused;
  return nova::JoinSignal::Other;
}

const char* modeName(NetMode mode) {
  if (mode == NetMode::Hotspot) return "hotspot";
  if (mode == NetMode::Off) return "off";
  return "station";
}

// Short text for the status screen. The server answered with a code, or HTTPClient gave a negative error.
const char* problemText(int code) {
  if (code == HTTP_CODE_UNAUTHORIZED) return kBadToken;
  if (nova::isHttpRedirect(code)) return "USE HTTPS";  // HTTPClient does not follow redirects
  if (code > 0 || code == HTTPC_ERROR_READ_TIMEOUT) return "SERVER ERROR";
  return "NO SERVER";
}

// What WiFi.softAP accepts: a name of up to 32 characters, and no password or 8 to 63 characters.
HotspotSettings cleanHotspot(HotspotSettings hotspot) {
  if (hotspot.ssid.empty()) hotspot.ssid = NOVA_SETUP_SSID;
  if (hotspot.ssid.size() > 32) hotspot.ssid.resize(32);
  if (hotspot.password.size() < 8) hotspot.password.clear();
  if (hotspot.password.size() > 63) hotspot.password.resize(63);
  return hotspot;
}

bool sameHotspot(const HotspotSettings& a, const HotspotSettings& b) {
  return a.ssid == b.ssid && a.password == b.password && a.redirectMode == b.redirectMode && a.redirectUrl == b.redirectUrl;
}

// Holds the mutex while it exists. Does nothing before begin() created the mutex.
class Lock {
 public:
  explicit Lock(SemaphoreHandle_t handle) : handle_(handle) {
    if (handle_) xSemaphoreTake(handle_, portMAX_DELAY);
  }
  ~Lock() {
    if (handle_) xSemaphoreGive(handle_);
  }
  Lock(const Lock&) = delete;
  Lock& operator=(const Lock&) = delete;

 private:
  SemaphoreHandle_t handle_;
};

}  // namespace

// ---- The HTTP connection to the server ------------------------------------------------------------------------

// The objects live as long as the Net, so HTTP keep-alive can reuse the connection between two syncs.
struct Net::Link {
  WiFiClient plain;
  std::unique_ptr<WiFiClientSecure> secure;
  HTTPClient http;

  // Sends `body` as JSON. Returns the HTTP status, or a negative HTTPClient error. The reply is read for 200 only.
  // `shortWait` is for the last report before Wi-Fi is used for something else: short waits and no second try.
  // `mustHurry` says whether the main loop is waiting for the network task: then there is no second try either.
  int post(const std::string& url, const std::string& token, const std::string& body, std::string& reply,
           bool shortWait = false, const std::function<bool()>& mustHurry = nullptr) {
    const bool reused = http.connected();
    const uint16_t replyMs = shortWait ? kShortReplyMs : (reused ? kReusedReplyMs : kReplyTimeoutMs);
    int code = attempt(url, token, body, reply, shortWait, replyMs);
    if (code < 0 && reused && !shortWait && !(mustHurry && mustHurry())) {
      // The server may have closed the idle connection just now, so try once more on a fresh one.
      stop();
      code = attempt(url, token, body, reply, false, kReplyTimeoutMs);
    }
    return code;
  }

  bool alive() { return http.connected(); }

  void stop() {
    plain.stop();
    if (secure) secure->stop();
    http.end();
  }

  std::string tlsError() {
    char text[100] = "";
    // 0 and up is a socket number and -1 a plain connect failure: neither is an mbedTLS error.
    if (secure && secure->lastError(text, sizeof text) > -2) text[0] = '\0';
    return text;
  }

 private:
  NetworkClient& clientFor(bool https) {
    if (!https) return plain;
    if (!secure) {
      secure = std::make_unique<WiFiClientSecure>();
      secure->useBuiltinCACertBundle();  // the server certificate is checked, which needs the real date
      secure->setHandshakeTimeout(kReplyTimeoutMs / 1000);
    }
    return *secure;
  }

  int attempt(const std::string& url, const std::string& token, const std::string& body, std::string& reply,
              bool shortWait, uint16_t replyMs) {
    if (!http.begin(clientFor(isHttps(url)), String(url.c_str()))) return HTTPC_ERROR_CONNECTION_REFUSED;
    http.setReuse(true);
    http.setConnectTimeout(shortWait ? kShortConnectMs : kConnectTimeoutMs);
    http.setTimeout(replyMs);
    http.setUserAgent(String("NovaHub/") + NOVA_FIRMWARE_VERSION);
    http.addHeader("Authorization", String("Bearer ") + token.c_str());
    http.addHeader("Content-Type", "application/json");
    const int code = http.POST(String(body.c_str()));
    if (code == HTTP_CODE_OK) readReply(reply);
    http.end();
    return code;
  }

  void readReply(std::string& reply) {
    reply.clear();
    if (http.getSize() > kMaxReplyBytes) return;  // stays empty, so the caller reports a bad reply
    const String text = http.getString();
    reply.assign(text.c_str(), text.length());
  }
};

// ---- Calls from the main loop. They only touch shared data, so they return at once. --------------------------

void Net::begin(Storage* storage) {
  if (lock_ != nullptr) return;  // begin() was called before
  storage_ = storage;
  lock_ = xSemaphoreCreateMutex();
  link_ = new Link();
  settings_ = storage_->loadSettings();
  status_.configured = settings_.complete();
  if (xTaskCreatePinnedToCore(&Net::taskMain, "nova-net", 16384, this, 1, nullptr, 0) != pdPASS) {
    Serial.println("[net] could not start the network task");
  }
}

NetStatus Net::status() {
  Lock lock(lock_);
  return status_;
}

bool Net::takeSnapshot(nova::Snapshot& out, uint32_t& version) {
  Lock lock(lock_);
  if (!haveSnapshot_ || status_.snapshotVersion == version) return false;
  out = snapshot_;
  version = status_.snapshotVersion;
  return true;
}

bool Net::takeCommand(nova::Command& out) {
  Lock lock(lock_);
  return inbox_.takeCommand(out);
}

void Net::ack(const std::string& commandId) {
  Lock lock(lock_);
  inbox_.ack(commandId);
}

void Net::reportEvent(const std::string& event, const std::string& detail) {
  Lock lock(lock_);
  inbox_.addEvent(event, detail);
}

void Net::pauseSync(bool on) {
  Lock lock(lock_);
  if (syncPaused_ == on) return;
  syncPaused_ = on;
  pausedSinceMs_ = millis();
  status_.syncQuiet = false;
  request_.syncNow = true;  // the event that says why goes out now, and a resume syncs at once
}

void Net::setBluetoothMode(bool on) {
  Lock lock(lock_);
  bluetoothMode_ = on;
}

void Net::setStoredAlarmCount(int count) {
  Lock lock(lock_);
  storedAlarmCount_ = count;
}

void Net::setMode(NetMode mode, const HotspotSettings& hotspot) {
  Lock lock(lock_);
  request_.changeMode = true;
  request_.mode = mode;
  request_.hotspot = hotspot;
}

void Net::setSharedHotspot(bool on, const HotspotSettings& hotspot) {
  Lock lock(lock_);
  request_.changeShared = true;
  request_.sharedOn = on;
  request_.sharedHotspot = hotspot;
}

void Net::connectTo(const std::string& ssid, const std::string& password) {
  if (ssid.empty()) return;
  Lock lock(lock_);
  request_.join = true;
  request_.joinSsid = ssid;
  request_.joinPassword = password;
}

void Net::reloadSettings() {
  Lock lock(lock_);
  request_.reload = true;
}

void Net::syncNow() {
  Lock lock(lock_);
  request_.syncNow = true;
}

void Net::clearPortalSaved() {
  Lock lock(lock_);
  request_.clearSaved = true;
  status_.portalSaved = false;
}

// ---- The network task ---------------------------------------------------------------------------------------

void Net::taskMain(void* self) { static_cast<Net*>(self)->run(); }

void Net::run() {
  startStation();
  for (;;) {
    handleRequests();
    logHeap();
    switch (mode_) {
      case NetMode::Station:
        stationStep();
        delay(20);
        break;
      case NetMode::Hotspot:
        hotspotStep();
        delay(5);
        break;
      case NetMode::Off:
        delay(50);
        break;
    }
  }
}

void Net::handleRequests() {
  Request req;
  {
    Lock lock(lock_);
    std::swap(req, request_);
  }
  if (req.clearSaved) portal_.clearSaved();
  if (req.changeMode) switchMode(req.mode, req.hotspot);
  if (req.changeShared) applySharedHotspot(req.sharedOn, req.sharedHotspot);
  if (req.reload) reloadNow();
  if (req.join) joinRequested(req.joinSsid, req.joinPassword);
  if (req.syncNow) nextSyncMs_ = millis();
}

// True when the main loop asked for something that should end a long wait.
bool Net::interrupted() {
  Lock lock(lock_);
  return request_.changeMode || request_.join || request_.reload;
}

// ---- Modes --------------------------------------------------------------------------------------------------

void Net::switchMode(NetMode mode, const HotspotSettings& requested) {
  const HotspotSettings hotspot = cleanHotspot(requested);
  if (mode == mode_ && (mode != NetMode::Hotspot || sameHotspot(hotspot, hotspot_))) return;

  if (sharedOn_) {  // the access point is needed for the new mode, or the radio goes off
    stopHotspot();
    sharedOn_ = false;
  }
  if (mode != NetMode::Station) sendLastReport(mode, hotspot);
  if (mode_ == NetMode::Hotspot) stopHotspot();
  mode_ = mode;
  if (mode == NetMode::Station) {
    startStation();
  } else if (mode == NetMode::Hotspot) {
    startHotspot(hotspot);
  } else {
    stopWifi();
  }
  {
    Lock lock(lock_);
    status_.mode = mode_;  // only now: the app waits for Off before it starts Bluetooth
  }
  Serial.printf("[net] mode: %s\n", modeName(mode_));
}

void Net::startStation() {
  WiFi.persistent(false);  // no flash write on every WiFi.begin()
  WiFi.setHostname(NOVA_HOSTNAME);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);

  wasUp_ = false;
  roundFailures_ = 0;
  syncFailures_ = 0;
  nextRoundMs_ = millis();
  nextSyncMs_ = millis();
  publishOffline(settings_.wifi.empty() ? "" : kNoWifi);
}

void Net::startHotspot(const HotspotSettings& hotspot) {
  link_->stop();  // the portal switches the station side off itself
  wasUp_ = false;
  publishOffline("");
  hotspot_ = hotspot;
  {
    Lock lock(lock_);
    status_.portalSaved = false;  // a new hotspot session starts without a saved page
    status_.portalActivityMs = 0;
  }
  startPortal(false);
}

void Net::startPortal(bool alongsideWifi) {
  const bool ok = portal_.begin(hotspot_, storage_, alongsideWifi);
  nextPortalTryMs_ = millis() + kPortalRetryMs;
  {
    Lock lock(lock_);
    status_.hotspotRunning = ok;
    status_.hotspotSsid = ok ? portal_.ssid() : std::string();
    status_.hotspotPassword = ok ? portal_.password() : std::string();
  }
  if (ok) {
    Serial.printf("[net] hotspot \"%s\" is on\n", portal_.ssid().c_str());
  } else {
    Serial.println("[net] hotspot did not start, trying again");
  }
}

void Net::stopHotspot() {
  portal_.end();
  Lock lock(lock_);
  status_.hotspotRunning = false;
  status_.hotspotSsid.clear();
  status_.hotspotPassword.clear();
  status_.portalSaved = false;
  status_.portalActivityMs = 0;
}

void Net::stopWifi() {
  link_->stop();
  if (WiFi.getMode() != WIFI_OFF) {
    WiFi.disconnect(true, false);
    WiFi.mode(WIFI_OFF);
  }
  wasUp_ = false;
  publishOffline("");
}

void Net::loadSettings() {
  settings_ = storage_->loadSettings();
  Lock lock(lock_);
  status_.configured = settings_.complete();
}

void Net::reloadNow() {
  loadSettings();
  link_->stop();  // the address or the token may be new
  syncFailures_ = 0;
  nextSyncMs_ = millis();
  if (mode_ == NetMode::Station && !wasUp_) {
    roundFailures_ = 0;
    nextRoundMs_ = millis();
    publishOffline(settings_.wifi.empty() ? "" : kNoWifi);
  }
  Serial.println("[net] settings read again");
  Lock lock(lock_);
  status_.authFailed = false;
  if (status_.lastError == kBadToken) status_.lastError.clear();
}

// ---- Station mode: Wi-Fi ---------------------------------------------------------------------------------------

// A hotspot next to the home Wi-Fi. The Wi-Fi connection and the sync go on as usual.
void Net::applySharedHotspot(bool on, const HotspotSettings& requested) {
  if (mode_ != NetMode::Station) {
    Serial.println("[net] hotspot next to the Wi-Fi ignored: not in station mode");
    return;
  }
  if (!on) {
    if (!sharedOn_) return;
    stopHotspot();
    sharedOn_ = false;
    Serial.println("[net] hotspot next to the Wi-Fi is off");
    return;
  }

  const HotspotSettings hotspot = cleanHotspot(requested);
  if (sharedOn_ && sameHotspot(hotspot, hotspot_)) return;
  if (sharedOn_) stopHotspot();
  hotspot_ = hotspot;
  sharedOn_ = true;
  startPortal(true);
}

void Net::sharedStep() {
  if (!sharedOn_) return;
  if (!portal_.running()) {
    if (reached(millis(), nextPortalTryMs_)) startPortal(true);
    return;
  }
  portal_.loop();
  Lock lock(lock_);
  status_.portalActivityMs = portal_.lastActivityMs();
}

// ---- Station mode: Wi-Fi ---------------------------------------------------------------------------------------

void Net::stationStep() {
  sharedStep();
  const bool up = WiFi.status() == WL_CONNECTED;
  if (up != wasUp_) {
    wasUp_ = up;
    if (up) {
      wifiCameUp();
    } else {
      wifiWentDown();
    }
  }

  if (up) {
    refreshWifiStatus(false);
    syncStep();
  } else if (!settings_.wifi.empty() && reached(millis(), nextRoundMs_)) {
    joinRound();
  }
}

void Net::wifiCameUp() {
  roundFailures_ = 0;
  syncFailures_ = 0;
  nextSyncMs_ = millis();
  refreshWifiStatus(true);
  ntpUsed_ = ntpServer();
  nclock::startNtp(ntpUsed_.c_str());
  Serial.printf("[net] wifi up: \"%s\", ip %s\n", WiFi.SSID().c_str(), WiFi.localIP().toString().c_str());
}

void Net::wifiWentDown() {
  link_->stop();
  nextRoundMs_ = millis() + kReconnectGraceMs;
  publishOffline(settings_.wifi.empty() ? "" : kNoWifi);
  Serial.println("[net] wifi lost");
}

void Net::refreshWifiStatus(bool force) {
  const uint32_t now = millis();
  if (!force && now - lastStatusMs_ < kStatusEveryMs) return;
  lastStatusMs_ = now;

  const std::string ssid = WiFi.SSID().c_str();
  const std::string ip = WiFi.localIP().toString().c_str();
  const int rssi = WiFi.RSSI();
  Lock lock(lock_);
  status_.wifiConnected = true;
  status_.ssid = ssid;
  status_.ip = ip;
  status_.rssi = rssi;
  if (status_.lastError == kNoWifi) status_.lastError.clear();
}

// The status when there is no Wi-Fi connection. `error` is shown on the status screen.
void Net::publishOffline(const char* error) {
  serverWasOk_ = false;
  Lock lock(lock_);
  status_.wifiConnected = false;
  status_.connecting = false;
  status_.ssid.clear();
  status_.ip.clear();
  status_.rssi = 0;
  status_.serverOk = false;
  status_.authFailed = false;
  status_.lastError = error;
}

void Net::setConnecting(bool on) {
  Lock lock(lock_);
  status_.connecting = on;
}

// Without a snapshot yet (after a reboot) the server name saved with the last snapshot is used.
std::string Net::ntpServer() {
  {
    Lock lock(lock_);
    if (haveSnapshot_) return snapshot_.config.ntpServer;
  }
  return storage_->loadConfig().ntpServer;
}

// A new snapshot may name another NTP server than the one the clock was started with.
void Net::checkNtpServer() {
  if (!wasUp_) return;
  const std::string wanted = ntpServer();
  if (wanted == ntpUsed_) return;
  ntpUsed_ = wanted;
  nclock::startNtp(ntpUsed_.c_str());
}

// Memory use over the weeks: one line per hour, so a slow leak or fragmentation shows in the log.
void Net::logHeap() {
  const uint32_t now = millis();
  if (!reached(now, nextHeapLogMs_)) return;
  nextHeapLogMs_ = now + kHeapLogEveryMs;
  Serial.printf("[net] heap free=%u largest=%u\n", static_cast<unsigned>(ESP.getFreeHeap()),
                static_cast<unsigned>(ESP.getMaxAllocHeap()));
}

// Tries the saved networks best first. After a failed round it waits longer each time.
void Net::joinRound() {
  setConnecting(true);
  bool joined = false;
  for (const nova::WifiProfile& profile : settings_.wifi) {
    if (interrupted()) break;
    joined = joinNetwork(profile.ssid, profile.password, kJoinProfileMs);
    if (joined) break;
  }
  setConnecting(false);

  if (joined) return;  // stationStep notices the connection on its next pass
  if (interrupted()) {
    nextRoundMs_ = millis();
    return;
  }
  roundFailures_++;
  nextRoundMs_ = millis() + nova::backoffSeconds(roundFailures_) * 1000UL;
}

bool Net::joinNetwork(const std::string& ssid, const std::string& password, uint32_t timeoutMs) {
  // WiFi.begin() turns these down at once, so there would be nothing to wait for.
  nova::WifiProfile wanted;
  wanted.ssid = ssid;
  wanted.password = password;
  if (!nova::wifiProfileUsable(wanted)) {
    Serial.printf("[net] cannot join \"%s\": name or password not valid\n", ssid.c_str());
    return false;
  }
  Serial.printf("[net] joining \"%s\"\n", ssid.c_str());
  WiFi.disconnect(false, false);  // ends a retry the Wi-Fi driver may still be running
  WiFi.begin(ssid.c_str(), password.c_str());

  nova::JoinWatch watch(millis(), timeoutMs);
  for (;;) {
    const wl_status_t state = WiFi.status();
    // The name check ignores a connected status that is left over from the old network.
    if (state == WL_CONNECTED && WiFi.SSID() == ssid.c_str()) return true;
    if (interrupted()) return false;
    if (watch.expired(millis(), joinSignal(state))) break;
    delay(100);
  }
  Serial.printf("[net] could not join \"%s\"\n", ssid.c_str());
  return false;
}

// The server told us to join a network (WIFI_CONNECT).
void Net::joinRequested(const std::string& ssid, const std::string& password) {
  if (mode_ != NetMode::Station) {
    Serial.println("[net] join ignored: not in station mode");
    return;
  }
  if (wasUp_) {
    wasUp_ = false;  // joinNetwork leaves the current network
    wifiWentDown();
  }
  nextRoundMs_ = millis();  // when this fails the saved networks are tried at once, without the grace time

  setConnecting(true);
  const bool joined = joinNetwork(ssid, password, kJoinRequestMs);
  setConnecting(false);

  if (joined) {
    nova::WifiProfile profile;
    profile.ssid = ssid;
    profile.password = password;
    storage_->rememberWifi(profile);
    loadSettings();
    reportEvent("WIFI_CONNECTED");
  } else if (!interrupted()) {
    reportEvent("WIFI_CONNECT_FAILED");
    roundFailures_ = 0;
    nextRoundMs_ = millis();  // back to the saved networks at once
  }
}

// ---- Station mode: the server ---------------------------------------------------------------------------------

void Net::syncStep() {
  if (!settings_.complete()) return;
  if (syncHeldBack()) return;
  const uint32_t now = millis();
  if (!reached(now, nextSyncMs_)) return;

  if (isHttps(settings_.serverUrl) && !nclock::valid()) {
    reportProblem("WAIT CLOCK", false);
    logProblem("server: waiting for the clock");
    nextSyncMs_ = now + kQuickSyncMs;
    return;
  }
  syncOnce();
}

// While a firmware download runs the server connection stays closed (its memory and the Wi-Fi are needed).
bool Net::syncHeldBack() {
  {
    Lock lock(lock_);
    if (!syncPaused_) {
      status_.syncQuiet = false;
      return false;
    }
    // Events and acks that wait go out first (the STARTED event, the ack of the command), for a short while only.
    if (inbox_.hasMoreToSend() && !reached(millis(), pausedSinceMs_ + kPauseFlushMs)) return false;
  }
  if (link_->alive()) link_->stop();
  Lock lock(lock_);
  status_.syncQuiet = true;
  return true;
}

void Net::syncOnce() {
  nova::Outgoing sent;
  const std::string body = nova::buildSyncRequest(makeReport(sent));
  std::string reply;
  const int code = link_->post(settings_.serverUrl + "/api/esp32/sync", settings_.token, body, reply, false,
                               [this] { return interrupted(); });

  if (code != HTTP_CODE_OK) {
    syncFailed(problemText(code), code);
    return;
  }
  nova::SyncResponse parsed;
  if (!nova::parseSyncResponse(reply, parsed)) {
    syncFailed("BAD REPLY", code);
    return;
  }
  syncWorked(parsed, sent);
}

// Takes what is waiting in the inbox and describes the Nova to the server.
nova::DeviceReport Net::makeReport(nova::Outgoing& sent) {
  nova::DeviceReport report;
  {
    Lock lock(lock_);
    sent = inbox_.outgoing();
    report.connectedWifi = status_.ssid;
    report.bluetoothMode = bluetoothMode_;
    report.storedAlarmCount = storedAlarmCount_;
    report.snapshotRev = haveSnapshot_ ? snapshotRev_ : -1;
  }
  report.wifiConnected = true;
  // The hotspot that runs next to the Wi-Fi is the only one that can be on during a sync.
  report.hotspotMode = sharedOn_ && portal_.running();
  report.hotspotSsid = report.hotspotMode ? portal_.ssid() : std::string();
  report.clockSynced = nclock::valid();
  report.firmwareVersion = NOVA_FIRMWARE_VERSION;
  report.event = sent.event;
  report.eventDetail = sent.eventDetail;
  report.ack = sent.acks;
  return report;
}

// The server keeps "no Bluetooth, no hotspot" from the last normal sync unless this report tells it otherwise.
void Net::sendLastReport(NetMode next, const HotspotSettings& hotspot) {
  if (mode_ != NetMode::Station || !wasUp_ || !serverWasOk_ || !settings_.complete()) return;
  const std::string url = settings_.serverUrl + "/api/esp32/sync";
  if (isHttps(url) && !link_->alive()) return;  // a new TLS handshake would take too long

  nova::Outgoing sent;
  nova::DeviceReport report = makeReport(sent);
  report.wifiConnected = false;
  report.connectedWifi.clear();
  report.hotspotMode = next == NetMode::Hotspot;
  report.hotspotSsid = report.hotspotMode ? hotspot.ssid : std::string();

  std::string reply;
  const int code = link_->post(url, settings_.token, nova::buildSyncRequest(report), reply, true);
  nova::SyncResponse parsed;
  if (code != HTTP_CODE_OK || !nova::parseSyncResponse(reply, parsed)) return;
  syncWorked(parsed, sent);
  Serial.println("[net] last report sent");
}

void Net::syncWorked(nova::SyncResponse& reply, const nova::Outgoing& sent) {
  if (!nclock::valid()) nclock::setFromServerMs(reply.serverTimeMs);

  const uint32_t now = millis();
  bool more = false;
  {
    Lock lock(lock_);
    inbox_.confirm(sent);
    inbox_.addCommands(reply.commands);
    if (reply.hasSnapshot) {
      snapshot_ = std::move(reply.snapshot);
      haveSnapshot_ = true;
      snapshotRev_ = reply.snapshotRev;
      status_.snapshotVersion++;
    }
    status_.serverOk = true;
    status_.authFailed = false;
    status_.lastError.clear();
    status_.lastSyncOkMs = now != 0 ? now : 1;  // 0 means never
    status_.pollSeconds = reply.pollSeconds;
    more = inbox_.hasMoreToSend();
  }

  syncFailures_ = 0;
  nextSyncMs_ = now + (more ? kQuickSyncMs : static_cast<uint32_t>(reply.pollSeconds) * 1000UL);
  if (!serverWasOk_) {
    serverWasOk_ = true;
    loggedProblem_.clear();
    Serial.println("[net] server ok");
  }
  if (!reply.commands.empty()) {
    Serial.printf("[net] %u command(s) from the server\n", static_cast<unsigned>(reply.commands.size()));
  }
  if (reply.hasSnapshot) {
    Serial.printf("[net] snapshot %lld\n", static_cast<long long>(reply.snapshotRev));
    checkNtpServer();
  }
}

void Net::syncFailed(const char* text, int code) {
  const std::string tls = link_->tlsError();
  link_->stop();  // the next try starts on a fresh connection
  syncFailures_++;
  nextSyncMs_ = millis() + nova::backoffSeconds(syncFailures_) * 1000UL;
  reportProblem(text, code == HTTP_CODE_UNAUTHORIZED);
  std::string line = std::string("server: ") + text + " (" + std::to_string(code) + ")";
  if (!tls.empty()) line += ", tls: " + tls;
  logProblem(line);
}

void Net::reportProblem(const char* text, bool authFailed) {
  serverWasOk_ = false;
  Lock lock(lock_);
  status_.serverOk = false;
  status_.authFailed = authFailed;
  status_.lastError = text;
}

// Prints a line only when it differs from the last one, so a dead server does not fill the log.
void Net::logProblem(const std::string& line) {
  if (line == loggedProblem_) return;
  loggedProblem_ = line;
  Serial.printf("[net] %s\n", line.c_str());
}

// ---- Hotspot mode ------------------------------------------------------------------------------------------------

void Net::hotspotStep() {
  if (!portal_.running()) {
    if (reached(millis(), nextPortalTryMs_)) startPortal(false);
    return;
  }
  portal_.loop();
  Lock lock(lock_);
  // A clear that is still waiting wins, or the app would see the old "saved" once more.
  status_.portalSaved = portal_.saved() && !request_.clearSaved;
  status_.portalActivityMs = portal_.lastActivityMs();
}
