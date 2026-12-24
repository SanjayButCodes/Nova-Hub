#include "portal.h"

#include <WiFi.h>

#include <vector>

#include "config.h"
#include "nova_portal.h"

namespace {

constexpr uint16_t kDnsPort = 53;
constexpr uint16_t kHttpPort = 80;
constexpr uint32_t kDnsDrainMs = 30;  // time for the UDP task to finish a DNS question that is already queued
constexpr int kMaxFormBytes = 4096;   // a real form is about 1.3 KB, even with percent encoding
const char kHtml[] = "text/html; charset=utf-8";
const char kJson[] = "application/json";

nova::SavedSetup describeSaved(const DeviceSettings& settings) {
  nova::SavedSetup saved;
  for (const nova::WifiProfile& profile : settings.wifi) saved.ssids.push_back(profile.ssid);
  saved.haveServer = !settings.serverUrl.empty();
  saved.haveToken = !settings.token.empty();
  return saved;
}

std::string savedPasswordFor(const DeviceSettings& settings, const std::string& ssid) {
  for (const nova::WifiProfile& profile : settings.wifi) {
    if (profile.ssid == ssid) return profile.password;
  }
  return "";
}

}  // namespace

bool Portal::begin(const HotspotSettings& hotspot, Storage* storage, bool alongsideWifi) {
  end();
  storage_ = storage;
  saved_ = false;
  alongsideWifi_ = alongsideWifi;
  lastActivityMs_ = 0;
  ssid_ = hotspot.ssid.substr(0, nova::kMaxSsidLength);
  if (ssid_.empty()) ssid_ = NOVA_SETUP_SSID;
  password_ = nova::hotspotPassword(hotspot.password);
  // The redirect choice only counts while the Nova is on the home Wi-Fi. The setup hotspot always shows the setup page.
  redirectMode_ = alongsideWifi_ ? hotspot.redirectMode : HotspotRedirect::Home;
  redirectUrl_ = nova::portalRedirectUrl(redirectMode_ == HotspotRedirect::Custom ? hotspot.redirectUrl : "");

  if (!startAccessPoint()) {
    stopAccessPoint();
    Serial.println("[portal] the access point did not start");
    return false;
  }
  startDns();
  startWebServer();
  if (!alongsideWifi_) startScan();  // a scan would interrupt the Wi-Fi connection that stays up
  running_ = true;
  Serial.printf("[portal] hotspot \"%s\" is on (%s)\n", ssid_.c_str(), password_.empty() ? "open" : "with password");
  return true;
}

void Portal::loop() {
  if (running_) server_->handleClient();  // the DNS server answers by itself, it needs no call here
}

void Portal::end() {
  if (!running_) return;
  running_ = false;
  server_->stop();  // the object is kept: the core's WebServer destructor leaks the arguments of the last request
  scanRunning_ = false;
  scanJson_ = std::string();
  stopAccessPoint();  // from here on no new DNS question can arrive
  delay(kDnsDrainMs);
  dns_.reset();  // deleting it is what closes port 53, dns_->stop() leaves it open
  Serial.println("[portal] hotspot is off");
}

// ---- Wi-Fi, DNS and web server ---------------------------------------------------

bool Portal::startAccessPoint() {
  WiFi.mode(WIFI_AP_STA);  // the station side is what scans for networks
  if (!alongsideWifi_) {
    // A station that keeps retrying makes the access point jump between channels.
    WiFi.setAutoReconnect(false);
    WiFi.disconnect(false, false);
  }
  return WiFi.softAP(ssid_.c_str(), password_.empty() ? nullptr : password_.c_str());
}

void Portal::stopAccessPoint() {
  WiFi.scanDelete();
  WiFi.softAPdisconnect(true);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);  // switched off in startAccessPoint()
}

void Portal::startDns() {
  dns_.reset(new DNSServer());
  // "*" answers every name with the Nova's address, which is what makes the setup page pop up on a phone.
  if (!dns_->start(kDnsPort, "*", WiFi.softAPIP())) Serial.println("[portal] the DNS server did not start");
}

void Portal::startWebServer() {
  if (!server_) {
    server_.reset(new WebServer(kHttpPort));
    // Every request counts, also the probes a phone sends by itself.
    server_->addMiddleware([this](WebServer&, Middleware::Callback next) {
      lastActivityMs_ = millis();
      return next();
    });
    server_->on("/", [this]() { handlePage(); });
    server_->on("/save", HTTP_POST, [this]() { handleSave(); });
    server_->on("/scan", HTTP_GET, [this]() { handleScan(); });
    // The addresses phones and computers probe (/generate_204, /hotspot-detect.html, /connecttest.txt, ...)
    // and every other path end here.
    server_->onNotFound([this]() { redirectHome(); });
  }
  server_->begin();
}

// ---- Scan --------------------------------------------------------------------------

void Portal::startScan() {
  scanJson_.clear();
  scanRunning_ = WiFi.scanNetworks(true) == WIFI_SCAN_RUNNING;
}

void Portal::collectScan() {
  if (!scanRunning_) return;
  const int count = WiFi.scanComplete();
  if (count == WIFI_SCAN_RUNNING) return;

  scanRunning_ = false;
  std::vector<nova::ScanEntry> found;
  for (int i = 0; i < count && i < 255; i++) {  // a failed scan has a negative count and nothing to read; SSID() takes a uint8_t
    nova::ScanEntry entry;
    entry.ssid = WiFi.SSID(i).c_str();
    entry.rssi = WiFi.RSSI(i);
    entry.secure = WiFi.encryptionType(i) != WIFI_AUTH_OPEN;
    found.push_back(entry);
  }
  WiFi.scanDelete();
  scanJson_ = nova::scanToJson(nova::tidyScan(found));
}

// ---- Web pages ---------------------------------------------------------------------

void Portal::handlePage() {
  if (alongsideWifi_) {
    if (redirectMode_ == HotspotRedirect::None) sendBody(200, kHtml, nova::buildHotspotInfoPage(ssid_));
    else sendLandingPage();
    return;
  }
  const DeviceSettings settings = storage_->loadSettings();
  const std::string ssid = settings.wifi.empty() ? "" : settings.wifi.front().ssid;
  sendSetupPage(settings, ssid, settings.serverUrl, "");
}

void Portal::handleSave() {
  if (alongsideWifi_) {
    sendBody(403, "text/plain", "Setup is closed while the Nova is on your Wi-Fi.");
    return;
  }
  // The core has read the whole body before this runs, so this only keeps us from working on a huge form.
  if (server_->clientContentLength() > kMaxFormBytes) {
    sendBody(413, "text/plain", "That form is too big.");
    return;
  }
  const DeviceSettings settings = storage_->loadSettings();
  nova::SetupForm form;
  form.ssid = formValue("ssid");
  form.password = formValue("password");
  form.serverUrl = formValue("server");
  form.token = formValue("token");

  const nova::SetupResult result = nova::checkSetupForm(form, describeSaved(settings));
  if (!result.ok) {
    sendSetupPage(settings, form.ssid, form.serverUrl, result.error);
    return;
  }

  if (result.saveWifi) {
    nova::WifiProfile profile{result.ssid, result.password};
    if (result.keepSavedPassword) profile.password = savedPasswordFor(settings, result.ssid);
    storage_->rememberWifi(profile);
  }
  storage_->saveServer(result.serverUrl, result.token);  // an empty value keeps the saved one
  sendBody(200, kHtml, nova::buildSavedPage());
  saved_ = true;
  Serial.println("[portal] settings saved");
}

void Portal::handleScan() {
  if (alongsideWifi_) {
    sendBody(403, kJson, "[]");
    return;
  }
  if (server_->hasArg("rescan")) startScan();
  collectScan();
  // Nothing running and no result: the radio was busy when the scan was started, so ask again. A scan that never
  // starts keeps answering 202 and the page gives up by itself.
  if (!scanRunning_ && scanJson_.empty()) startScan();
  // 202 tells the page that the scan is still running and it should ask again.
  if (scanJson_.empty()) sendBody(202, kJson, "[]");
  else sendBody(200, kJson, scanJson_);
}

void Portal::redirectHome() {
  if (redirectMode_ == HotspotRedirect::None) {
    answerProbe();
    return;
  }
  if (nova::isRedirectTarget(redirectUrl_, server_->hostHeader().c_str(), server_->uri().c_str())) {
    handlePage();  // this is the redirect address itself, another redirect would loop
    return;
  }
  server_->sendHeader("Location", redirectUrl_.c_str());
  server_->sendHeader("Cache-Control", "no-store");
  server_->send(302, "text/plain", "");
}

// The page is in flash and a few tens of KB long, so it is sent from there and not copied into a string first.
void Portal::sendLandingPage() {
  server_->sendHeader("Cache-Control", "no-store");
  server_->send_P(200, kHtml, nova::landingPage(), nova::landingPageSize());
}

void Portal::answerProbe() {
  const nova::ProbeAnswer answer = nova::captiveProbeAnswer(server_->uri().c_str());
  if (answer.code == 204) {
    server_->sendHeader("Cache-Control", "no-store");
    server_->send(204, "text/plain", "");
    return;
  }
  sendBody(answer.code, answer.type.c_str(), answer.body);
}

void Portal::sendSetupPage(const DeviceSettings& settings, const std::string& ssid, const std::string& serverUrl,
                           const std::string& error) {
  nova::SetupPage page;
  page.ssid = ssid;
  page.serverUrl = serverUrl;
  page.haveSavedWifi = !settings.wifi.empty();
  page.haveSavedToken = !settings.token.empty();
  page.error = error;
  sendBody(200, kHtml, nova::buildSetupPage(page));
}

void Portal::sendBody(int code, const char* contentType, const std::string& body) {
  server_->sendHeader("Cache-Control", "no-store");
  // With the length set first, the page goes out as it is, without one more copy of it.
  server_->setContentLength(body.size());
  server_->send(code, contentType, "");
  server_->sendContent(body.c_str(), body.size());
}

std::string Portal::formValue(const char* name) { return std::string(server_->arg(name).c_str()); }
