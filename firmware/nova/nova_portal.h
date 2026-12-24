// The setup page of the Nova's hotspot: HTML, form checks and the list of Wi-Fi networks.
// No Arduino code in here, so test/run_tests.sh can check it on a normal computer.
#pragma once

#include <cstddef>
#include <string>
#include <vector>

namespace nova {

// Address of the Nova on its own Wi-Fi network.
constexpr const char* kPortalHost = "192.168.4.1";

// Limits for what a phone may send, counted in bytes.
constexpr size_t kMaxSsidLength = 32;
constexpr size_t kMaxJoinPasswordLength = 64;     // the limit of WiFi.begin: 8-63 letters, or 64 hex digits
constexpr size_t kMaxHotspotPasswordLength = 63;  // what the setup hotspot itself can use
constexpr size_t kMaxServerUrlLength = 200;
constexpr size_t kMaxTokenLength = 100;
constexpr size_t kMaxScanResults = 20;
constexpr size_t kMinHotspotPasswordLength = 8;  // WPA2 needs 8 or more

// Makes text safe for HTML, also inside a quoted attribute.
std::string escapeHtml(const std::string& text);

// The password the setup hotspot really gets. Under 8 characters means no password (an open network),
// more than kMaxHotspotPasswordLength is cut.
std::string hotspotPassword(const std::string& wanted);

// ---- The pages -------------------------------------------------------------------

// There is no field for the Wi-Fi password or the token: nothing secret is ever written back into the page.
struct SetupPage {
  std::string ssid;             // shown in the Wi-Fi name field
  std::string serverUrl;        // shown in the server address field
  bool haveSavedWifi = false;   // a network is saved, so the Wi-Fi password may stay empty
  bool haveSavedToken = false;  // a token is saved, so the token field may stay empty
  std::string error;            // red message above the form, empty = none
};
std::string buildSetupPage(const SetupPage& page);
std::string buildSavedPage();
// Shown to phones on a hotspot that runs next to the home Wi-Fi. It has no form, because that hotspot may be open.
std::string buildHotspotInfoPage(const std::string& ssid);

// ---- The form --------------------------------------------------------------------

struct SetupForm {  // as typed on the phone
  std::string ssid, password, serverUrl, token;
};

struct SavedSetup {  // what is already in flash, names only
  std::vector<std::string> ssids;
  bool haveServer = false;
  bool haveToken = false;
};

struct SetupResult {
  bool ok = false;
  std::string error;               // plain text for the phone, when !ok
  bool saveWifi = false;           // false: the saved Wi-Fi list stays as it is
  std::string ssid, password;      // the network to remember, when saveWifi
  bool keepSavedPassword = false;  // password left empty for a saved network: use the saved one
  std::string serverUrl;           // cleaned, empty = keep the saved one
  std::string token;               // trimmed, empty = keep the saved one
};
SetupResult checkSetupForm(const SetupForm& form, const SavedSetup& saved);

// ---- Wi-Fi scan ------------------------------------------------------------------

struct ScanEntry {
  std::string ssid;
  int rssi = 0;
  bool secure = false;
};
// Strongest first, no empty names, no duplicates, at most maxCount.
std::vector<ScanEntry> tidyScan(std::vector<ScanEntry> found, size_t maxCount = kMaxScanResults);
// [{"ssid":"Home","rssi":-52,"secure":true}]
// Only for lists from tidyScan: ArduinoJson leaves most control characters unescaped, which is not valid JSON.
std::string scanToJson(const std::vector<ScanEntry>& list);

// Where phones are sent: the configured address when it is a plain http(s) link, else the Nova's own page.
std::string portalRedirectUrl(const std::string& configured);
// True when a request (its Host header and path) is for the redirect address itself. It must get the page
// then, because redirecting it again would send the phone round in circles.
bool isRedirectTarget(const std::string& redirectUrl, const std::string& hostHeader, const std::string& path);

// ---- Hotspot while the Nova is on the home Wi-Fi ----------------------------

// The page of the default redirection. It is part of the program (docs/index.html, see
// tools/make_landing_page.py), so phones get it with no internet. Plain text, ends with a NUL.
const char* landingPage();
size_t landingPageSize();

// What a phone's "is there internet?" check gets with "No redirection": the answer it expects, so it
// does not open a sign-in page. known is false for every other path.
struct ProbeAnswer {
  bool known = false;
  int code = 404;
  std::string type = "text/plain";
  std::string body;
};
ProbeAnswer captiveProbeAnswer(const std::string& path);

}  // namespace nova
