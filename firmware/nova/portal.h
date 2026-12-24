// The Nova's own Wi-Fi network with a setup web page (a "captive portal").
#pragma once

#include <Arduino.h>
#include <DNSServer.h>
#include <WebServer.h>

#include <memory>
#include <string>

#include "net_types.h"
#include "storage.h"

class Portal {
 public:
  // Starts the access point, a DNS server that sends every name to the Nova, and the setup page.
  // Returns false when the access point could not start.
  // With alongsideWifi the Nova stays on the home Wi-Fi: no scanning, and phones get an information page
  // instead of the setup form (the hotspot may be open, so nobody there may change the settings).
  bool begin(const HotspotSettings& hotspot, Storage* storage, bool alongsideWifi = false);
  // Call every few milliseconds while the hotspot is on.
  void loop();
  void end();
  bool running() const { return running_; }
  // True once someone pressed Save on the setup page (the settings are already in Storage).
  bool saved() const { return saved_; }
  void clearSaved() { saved_ = false; }
  // millis() of the last request from a phone, 0 if none yet.
  uint32_t lastActivityMs() const { return lastActivityMs_; }
  // What a phone needs to join the hotspot.
  const std::string& ssid() const { return ssid_; }
  const std::string& password() const { return password_; }

 private:
  bool running_ = false;
  bool saved_ = false;
  bool alongsideWifi_ = false;
  HotspotRedirect redirectMode_ = HotspotRedirect::Home;
  uint32_t lastActivityMs_ = 0;
  std::string ssid_, password_;

  bool startAccessPoint();
  void stopAccessPoint();
  void startDns();
  void startWebServer();
  void startScan();
  void collectScan();

  void handlePage();
  void handleSave();
  void handleScan();
  void redirectHome();
  void sendLandingPage();
  void answerProbe();
  void sendSetupPage(const DeviceSettings& settings, const std::string& ssid, const std::string& serverUrl,
                     const std::string& error);
  void sendBody(int code, const char* contentType, const std::string& body);
  std::string formValue(const char* name);

  Storage* storage_ = nullptr;
  std::unique_ptr<WebServer> server_;
  std::unique_ptr<DNSServer> dns_;
  std::string redirectUrl_;
  std::string scanJson_;  // the last scan as JSON, empty until a scan has finished
  bool scanRunning_ = false;
};
