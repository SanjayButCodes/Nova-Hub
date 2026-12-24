#include "nova_portal.h"

#include <ArduinoJson.h>

#include <algorithm>
#include <cctype>

#include "nova_core.h"
#include "nova_landing_page.h"

namespace nova {
namespace {

// ---- Small helpers ---------------------------------------------------------------

bool isSpace(unsigned char c) { return isspace(c) != 0; }

bool isBlank(const std::string& text) { return std::all_of(text.begin(), text.end(), isSpace); }

std::string trim(const std::string& text) {
  size_t begin = 0, end = text.size();
  while (begin < end && isSpace(text[begin])) begin++;
  while (end > begin && isSpace(text[end - 1])) end--;
  return text.substr(begin, end - begin);
}

bool hasControlChar(const std::string& text) {
  return std::any_of(text.begin(), text.end(), [](unsigned char c) { return c < 0x20 || c == 0x7F; });
}

// No web address has these, so a paste mistake shows up here and not as "NO SERVER" later.
bool hasBadUrlChar(const std::string& text) { return text.find_first_of("\"<>\\^`{|}") != std::string::npos; }

std::string cut(const std::string& text, size_t maxBytes) {
  return text.size() > maxBytes ? text.substr(0, maxBytes) : text;
}

// JSON and browsers need well-formed UTF-8. Some old routers send names in another encoding.
bool isValidUtf8(const std::string& text) {
  size_t i = 0;
  while (i < text.size()) {
    const unsigned char first = static_cast<unsigned char>(text[i]);
    size_t extra = 0;  // continuation bytes that must follow
    unsigned char lowest = 0x80, highest = 0xBF;  // allowed range of the byte after `first`
    if (first >= 0xC2 && first <= 0xDF) {
      extra = 1;
    } else if (first >= 0xE0 && first <= 0xEF) {
      extra = 2;
      if (first == 0xE0) lowest = 0xA0;   // shortest form only
      if (first == 0xED) highest = 0x9F;  // no surrogates
    } else if (first >= 0xF0 && first <= 0xF4) {
      extra = 3;
      if (first == 0xF0) lowest = 0x90;   // shortest form only
      if (first == 0xF4) highest = 0x8F;  // nothing above U+10FFFF
    } else if (first >= 0x80) {
      return false;  // a stray continuation byte, or a byte that is never used
    }
    for (size_t k = 1; k <= extra; k++) {
      if (i + k >= text.size()) return false;
      const unsigned char next = static_cast<unsigned char>(text[i + k]);
      if (next < lowest || next > highest) return false;
      lowest = 0x80;
      highest = 0xBF;
    }
    i += extra + 1;
  }
  return true;
}

// ---- The pages -------------------------------------------------------------------

const char kPageHead[] = R"HTML(<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Nova setup</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f1f5f9;color:#0f172a;font:16px/1.4 system-ui,sans-serif}
main{max-width:28rem;margin:0 auto;padding:1.25rem}
h1{margin:0 0 .5rem;font-size:1.5rem}
p{margin:0 0 1rem;color:#475569}
label{display:block;margin:1.1rem 0 .3rem;font-weight:600}
input,select,button{display:block;width:100%;padding:.7rem;font:inherit;color:inherit;background:#fff;border:1px solid #94a3b8;border-radius:.6rem}
select{margin-bottom:.5rem}
button{margin-top:1.5rem;border:0;background:#4f46e5;color:#fff;font-weight:700}
button.plain{margin-top:.5rem;background:none;border:1px solid #4f46e5;color:#4f46e5;font-weight:600}
small{display:block;margin-top:.3rem;color:#64748b}
.err{padding:.7rem;border-radius:.6rem;background:#fee2e2;color:#991b1b;font-weight:600}
.ok{padding:.7rem;border-radius:.6rem;background:#dcfce7;color:#166534;font-weight:600}
</style></head><body><main>
<h1>Nova Hub setup</h1>
)HTML";

const char kPageEnd[] = "</main></body></html>\n";

// Fills the network list from /scan. Plain old JavaScript so that small captive-portal browsers run it too.
const char kPageScript[] = R"HTML(<script>
(function () {
  var nets = document.getElementById('nets');
  var ssid = document.getElementById('ssid');
  var tries = 0;

  function get(url, done) {
    var x = new XMLHttpRequest();
    x.open('GET', url);
    x.timeout = 4000;
    x.onload = function () { done(x.status, x.responseText); };
    x.onerror = function () { done(0, ''); };
    x.ontimeout = function () { done(0, ''); };
    x.send();
  }
  function show(list) {
    nets.innerHTML = '';
    nets.appendChild(new Option(list.length ? 'Choose a network...' : 'No networks found', ''));
    for (var i = 0; i < list.length; i++) {
      nets.appendChild(new Option(list[i].ssid + (list[i].secure ? '' : ' (open)'), list[i].ssid));
    }
  }
  function poll(url) {
    get(url, function (code, text) {
      if (code == 200) {
        try { show(JSON.parse(text)); } catch (e) { show([]); }
      } else if (++tries < 20) {
        setTimeout(function () { poll('/scan'); }, 1500);
      } else {
        show([]);
      }
    });
  }
  function scan(again) {
    tries = 0;
    nets.innerHTML = '';
    nets.appendChild(new Option('Scanning...', ''));
    poll(again ? '/scan?rescan=1' : '/scan');
  }
  nets.onchange = function () { if (nets.value) ssid.value = nets.value; };
  document.getElementById('again').onclick = function () { scan(true); };
  scan(false);
})();
</script>
)HTML";

std::string label(const char* name, const char* text) {
  return std::string("<label for=\"") + name + "\">" + text + "</label>\n";
}

// `attrs` holds the fixed attributes such as type="password". An empty value writes no value attribute.
std::string input(const char* name, const char* attrs, const std::string& value, const std::string& placeholder,
                  size_t maxLength) {
  std::string tag = std::string("<input id=\"") + name + "\" name=\"" + name + "\" " + attrs + " maxlength=\"" +
                    std::to_string(maxLength) +
                    "\" autocomplete=\"off\" autocapitalize=\"none\" autocorrect=\"off\" spellcheck=\"false\"";
  tag += " placeholder=\"" + escapeHtml(placeholder) + "\"";
  if (!value.empty()) tag += " value=\"" + escapeHtml(value) + "\"";
  return tag + ">\n";
}

// ---- Form checks -----------------------------------------------------------------
// Each check returns an error text, or nullptr when the input is fine.

const char* checkWifi(const SetupForm& form, const SavedSetup& saved, SetupResult& out) {
  if (isBlank(form.ssid)) {
    if (!form.password.empty()) return "Enter the Wi-Fi name that goes with this password.";
    return saved.ssids.empty() ? "Enter the Wi-Fi network name." : nullptr;
  }
  if (form.ssid.size() > kMaxSsidLength) return "The Wi-Fi name is too long (32 bytes at most, accented letters count double).";
  if (hasControlChar(form.ssid)) return "The Wi-Fi name has characters that are not allowed.";
  if (form.password.size() > kMaxJoinPasswordLength) return "The Wi-Fi password is too long (64 bytes at most, accented letters count double).";
  if (hasControlChar(form.password)) return "The Wi-Fi password has characters that are not allowed.";

  out.saveWifi = true;
  out.ssid = form.ssid;
  out.password = form.password;
  const bool known = std::find(saved.ssids.begin(), saved.ssids.end(), form.ssid) != saved.ssids.end();
  out.keepSavedPassword = form.password.empty() && known;
  return nullptr;
}

const char* checkServer(const SetupForm& form, const SavedSetup& saved, SetupResult& out) {
  const std::string typed = trim(form.serverUrl);
  if (typed.empty()) {
    return saved.haveServer ? nullptr : "Enter the server address, for example http://192.168.1.20:3000.";
  }
  out.serverUrl = hasBadUrlChar(typed) ? "" : normalizeServerUrl(typed);
  if (out.serverUrl.empty()) return "The server address does not look right. Try http://192.168.1.20:3000.";
  if (out.serverUrl.size() > kMaxServerUrlLength) return "The server address is too long.";
  return nullptr;
}

const char* checkToken(const SetupForm& form, const SavedSetup& saved, SetupResult& out) {
  const std::string token = trim(form.token);
  if (token.empty()) return saved.haveToken ? nullptr : "Enter the device token.";
  if (token.size() > kMaxTokenLength) return "The device token is too long (100 characters at most).";
  const bool plain = std::all_of(token.begin(), token.end(), [](unsigned char c) { return c > 0x20 && c < 0x7F; });
  if (!plain) return "The device token must not contain spaces or special characters.";
  out.token = token;
  return nullptr;
}

}  // namespace

std::string escapeHtml(const std::string& text) {
  std::string out;
  out.reserve(text.size());
  for (char c : text) {
    switch (c) {
      case '&': out += "&amp;"; break;
      case '<': out += "&lt;"; break;
      case '>': out += "&gt;"; break;
      case '"': out += "&quot;"; break;
      case '\'': out += "&#39;"; break;
      default: out += c;
    }
  }
  return out;
}

std::string hotspotPassword(const std::string& wanted) {
  return wanted.size() < kMinHotspotPasswordLength ? std::string() : cut(wanted, kMaxHotspotPasswordLength);
}

std::string buildSetupPage(const SetupPage& page) {
  const char* keepSaved = "leave empty to keep the saved one";

  std::string out;
  out.reserve(sizeof(kPageHead) + sizeof(kPageScript) + 2048);  // one block: growing it in steps fragments the heap
  out += kPageHead;
  out += "<p>Choose your Wi-Fi, then enter the server address and the device token from Nova Hub.</p>\n";
  if (!page.error.empty()) out += "<p class=\"err\" role=\"alert\">" + escapeHtml(page.error) + "</p>\n";

  out += "<form method=\"post\" action=\"/save\">\n";
  out += label("ssid", "Wi-Fi network");
  out += "<select id=\"nets\" aria-label=\"Networks found\"><option value=\"\">Scanning...</option></select>\n";
  out += input("ssid", "type=\"text\"", cut(page.ssid, 64), "or type the name", kMaxSsidLength);
  out += "<button type=\"button\" id=\"again\" class=\"plain\">Scan again</button>\n";

  const char* passwordHint = page.haveSavedWifi ? keepSaved : "leave empty for an open network";
  out += label("password", "Wi-Fi password");
  out += input("password", "type=\"password\"", "", passwordHint, kMaxJoinPasswordLength);  // secrets get no value

  out += label("server", "Server address");
  out += input("server", "type=\"text\" inputmode=\"url\"", cut(page.serverUrl, 256), "http://192.168.1.20:3000",
               kMaxServerUrlLength);
  out += "<small>Shown in Nova Hub under Nova, Connect your Nova.</small>\n";

  const char* tokenHint = page.haveSavedToken ? keepSaved : "paste the device token";
  out += label("token", "Device token");
  out += input("token", "type=\"password\"", "", tokenHint, kMaxTokenLength);
  out += "<small>Shown in the same place.</small>\n";

  out += "<button type=\"submit\">Save</button>\n</form>\n";
  out += kPageScript;
  out += kPageEnd;
  return out;
}

std::string buildSavedPage() {
  std::string out = kPageHead;
  out += "<p class=\"ok\">Saved. The Nova is connecting to your Wi-Fi now.</p>\n";
  out += "<p>This takes about 20 seconds. You can close this page. Your phone goes back to your normal Wi-Fi "
         "when the setup network closes.</p>\n";
  out += "<p>If the Wi-Fi password was wrong, the Nova screen shows WIFI FAILED and the setup Wi-Fi comes back. "
         "Join it again and enter the password again.</p>\n";
  out += "<p>To change these settings later, hold button C on the Nova for 3 seconds.</p>\n";
  out += kPageEnd;
  return out;
}

std::string buildHotspotInfoPage(const std::string& ssid) {
  std::string out =
      "<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">"
      "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
      "<title>Nova Hub</title><style>"
      "body{margin:0;background:#f1f5f9;color:#0f172a;font:16px/1.4 system-ui,sans-serif}"
      "main{max-width:28rem;margin:0 auto;padding:1.25rem}h1{margin:0 0 .5rem;font-size:1.5rem}"
      "p{margin:0 0 1rem;color:#475569}</style></head><body><main>\n<h1>Nova Hub</h1>\n";
  out += "<p>You are connected to the Nova hotspot <strong>" + escapeHtml(cut(ssid, kMaxSsidLength)) + "</strong>.</p>\n";
  out += "<p>This network has nothing to set up. The Nova stays on your home Wi-Fi.</p>\n";
  out += kPageEnd;
  return out;
}

SetupResult checkSetupForm(const SetupForm& form, const SavedSetup& saved) {
  SetupResult result;
  const char* error = checkWifi(form, saved, result);
  if (!error) error = checkServer(form, saved, result);
  if (!error) error = checkToken(form, saved, result);
  if (error) {
    result = SetupResult();  // nothing from a rejected form is kept
    result.error = error;
    return result;
  }
  result.ok = true;
  return result;
}

std::vector<ScanEntry> tidyScan(std::vector<ScanEntry> found, size_t maxCount) {
  std::stable_sort(found.begin(), found.end(),
                   [](const ScanEntry& a, const ScanEntry& b) { return a.rssi > b.rssi; });
  std::vector<ScanEntry> list;
  for (const ScanEntry& entry : found) {
    if (list.size() >= maxCount) break;
    // A name the form would refuse (control characters), or that JSON and browsers would show wrongly.
    if (isBlank(entry.ssid) || hasControlChar(entry.ssid) || !isValidUtf8(entry.ssid)) continue;
    const auto sameName = [&](const ScanEntry& other) { return other.ssid == entry.ssid; };
    if (std::none_of(list.begin(), list.end(), sameName)) list.push_back(entry);
  }
  return list;
}

std::string scanToJson(const std::vector<ScanEntry>& list) {
  JsonDocument doc;
  JsonArray array = doc.to<JsonArray>();
  for (const ScanEntry& entry : list) {
    JsonObject item = array.add<JsonObject>();
    item["ssid"] = entry.ssid;
    item["rssi"] = entry.rssi;
    item["secure"] = entry.secure;
  }
  std::string out;
  serializeJson(doc, out);
  return out;
}

std::string portalRedirectUrl(const std::string& configured) {
  const std::string home = std::string("http://") + kPortalHost + "/";
  if (configured.empty() || configured.size() > 256) return home;

  std::string start = configured.substr(0, 8);
  std::transform(start.begin(), start.end(), start.begin(), [](unsigned char c) { return static_cast<char>(tolower(c)); });
  const bool web = start.compare(0, 7, "http://") == 0 || start == "https://";
  // Spaces and control characters could break the Location header, and a link needs a host name.
  return web && !normalizeServerUrl(configured).empty() ? configured : home;
}

bool isRedirectTarget(const std::string& redirectUrl, const std::string& hostHeader, const std::string& path) {
  const size_t schemeEnd = redirectUrl.find("://");
  if (schemeEnd == std::string::npos) return false;
  const size_t hostStart = schemeEnd + 3;
  const size_t hostEnd = redirectUrl.find_first_of("/?#", hostStart);
  const std::string targetHost = redirectUrl.substr(hostStart, hostEnd - hostStart);

  std::string targetPath = "/";
  if (hostEnd != std::string::npos && redirectUrl[hostEnd] == '/') {
    targetPath = redirectUrl.substr(hostEnd, redirectUrl.find_first_of("?#", hostEnd) - hostEnd);
  }

  const std::string host = trim(hostHeader);
  const bool sameHost = !targetHost.empty() && host.size() == targetHost.size() &&
                        std::equal(host.begin(), host.end(), targetHost.begin(),
                                   [](unsigned char a, unsigned char b) { return tolower(a) == tolower(b); });
  return sameHost && path == targetPath;
}

const char* landingPage() { return kLandingPage; }

size_t landingPageSize() { return sizeof(kLandingPage) - 1; }

ProbeAnswer captiveProbeAnswer(const std::string& path) {
  ProbeAnswer answer;
  answer.known = true;
  if (path == "/generate_204" || path == "/gen_204") {  // Android, Chrome
    answer.code = 204;
  } else if (path == "/hotspot-detect.html" || path == "/library/test/success.html") {  // Apple
    answer.code = 200;
    answer.type = "text/html";
    answer.body = "<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>";
  } else if (path == "/connecttest.txt") {  // Windows
    answer.code = 200;
    answer.body = "Microsoft Connect Test";
  } else if (path == "/ncsi.txt") {  // Windows, older
    answer.code = 200;
    answer.body = "Microsoft NCSI";
  } else if (path == "/success.txt") {  // Firefox
    answer.code = 200;
    answer.body = "success\n";
  } else {
    answer.known = false;
    answer.body = "Not found";
  }
  return answer;
}

}  // namespace nova
