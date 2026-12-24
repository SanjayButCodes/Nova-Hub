// Host-side checks for the setup page logic (nova_portal). Run them with test/run_tests.sh test_portal.
#include <cstdio>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>

#include <ArduinoJson.h>

#include "../net_types.h"
#include "../nova_portal.h"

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

static bool has(const std::string& text, const std::string& part) { return text.find(part) != std::string::npos; }

// Prints only the missing part, not the whole page.
static void checkHas(const std::string& text, const std::string& part, int line) {
  g_checks++;
  if (!has(text, part)) {
    g_failures++;
    std::cerr << "line " << line << ": text does not contain [" << part << "]\n";
  }
}
#define CHECK_HAS(text, part) checkHas((text), (part), __LINE__)
#define CHECK_HAS_NOT(text, part) checkEq(has((text), (part)), false, "text must not contain " #part, __LINE__)

static size_t countOf(const std::string& text, const std::string& part) {
  size_t count = 0;
  for (size_t at = text.find(part); at != std::string::npos; at = text.find(part, at + part.size())) count++;
  return count;
}

// The whole <input ...> tag that contains `marker`.
static std::string tagWith(const std::string& page, const std::string& marker) {
  const size_t at = page.find(marker);
  if (at == std::string::npos) return "";
  const size_t open = page.rfind('<', at);
  const size_t close = page.find('>', at);
  return page.substr(open, close - open + 1);
}

// A form with every field filled in correctly.
static SetupForm goodForm() {
  SetupForm form;
  form.ssid = "HomeNet";
  form.password = "hunter2-wifi";
  form.serverUrl = "192.168.1.20:3000/";
  form.token = "abcDEF123_-xyz";
  return form;
}

static SavedSetup nothingSaved() { return SavedSetup(); }

static SavedSetup everythingSaved() {
  SavedSetup saved;
  saved.ssids = {"HomeNet", "Office"};
  saved.haveServer = true;
  saved.haveToken = true;
  return saved;
}

static void testEscape() {
  CHECK_EQ(escapeHtml(""), "");
  CHECK_EQ(escapeHtml("Home Wi-Fi 5G"), "Home Wi-Fi 5G");
  CHECK_EQ(escapeHtml("<script>alert(1)</script>"), "&lt;script&gt;alert(1)&lt;/script&gt;");
  CHECK_EQ(escapeHtml("say \"hi\""), "say &quot;hi&quot;");
  CHECK_EQ(escapeHtml("it's"), "it&#39;s");
  CHECK_EQ(escapeHtml("a & b"), "a &amp; b");
  CHECK_EQ(escapeHtml("&lt;"), "&amp;lt;");  // already escaped text is escaped again, so it shows as typed
  CHECK_EQ(escapeHtml("caf\xC3\xA9"), "caf\xC3\xA9");  // UTF-8 passes through
  CHECK_EQ(escapeHtml("x\"><img src=x onerror=alert(1)>"), "x&quot;&gt;&lt;img src=x onerror=alert(1)&gt;");
}

static void testEscapeEveryByte() {
  // No single byte can bring one of the five HTML characters through unescaped.
  for (int b = 0; b < 256; b++) {
    const std::string out = escapeHtml(std::string(1, static_cast<char>(b)));
    const bool special = b == '&' || b == '<' || b == '>' || b == '"' || b == '\'';
    if (special) {
      CHECK(out.size() > 1 && out[0] == '&' && out.back() == ';');
    } else {
      CHECK_EQ(out, std::string(1, static_cast<char>(b)));
    }
  }
}

static void testSetupPageContent() {
  SetupPage data;
  data.ssid = "HomeNet";
  data.serverUrl = "http://192.168.1.20:3000";
  const std::string page = buildSetupPage(data);

  CHECK(page.size() < 6000);  // small enough to build on the ESP32 for every request
  CHECK_HAS(page, "<!doctype html>");
  CHECK_HAS(page, "width=device-width");
  CHECK_HAS(page, "<form method=\"post\" action=\"/save\">");
  CHECK_HAS(page, "name=\"ssid\"");
  CHECK_HAS(page, "name=\"password\"");
  CHECK_HAS(page, "name=\"server\"");
  CHECK_HAS(page, "name=\"token\"");
  CHECK_HAS(page, "<button type=\"submit\">Save</button>");
  CHECK_HAS(page, "Scanning...");
  CHECK_HAS(page, "/scan?rescan=1");
  CHECK_HAS(page, "placeholder=\"http://192.168.1.20:3000\"");
  CHECK_HAS(page, "Shown in Nova Hub under Nova, Connect your Nova.");

  // The secret fields are password fields.
  CHECK_HAS(tagWith(page, "name=\"password\""), "type=\"password\"");
  CHECK_HAS(tagWith(page, "name=\"token\""), "type=\"password\"");
  CHECK_HAS(tagWith(page, "name=\"ssid\""), "value=\"HomeNet\"");
  CHECK_HAS(tagWith(page, "name=\"server\""), "value=\"http://192.168.1.20:3000\"");
  CHECK_HAS(tagWith(page, "name=\"ssid\""), "maxlength=\"32\"");
  CHECK_HAS(tagWith(page, "name=\"password\""), "maxlength=\"64\"");
  CHECK_HAS(tagWith(page, "name=\"token\""), "maxlength=\"100\"");

  // Everything is inline: no files and no other servers.
  CHECK_HAS_NOT(page, "<link");
  CHECK_HAS_NOT(page, "src=");
  CHECK_HAS_NOT(page, "@import");
  CHECK_HAS_NOT(page, "href=");
  CHECK_EQ(countOf(page, "<script"), static_cast<size_t>(1));
  CHECK_EQ(countOf(page, "<form"), countOf(page, "</form>"));
  CHECK_EQ(countOf(page, "<style"), countOf(page, "</style>"));
}

static void testSetupPageHints() {
  SetupPage none;
  const std::string fresh = buildSetupPage(none);
  CHECK_HAS(tagWith(fresh, "name=\"password\""), "leave empty for an open network");
  CHECK_HAS(tagWith(fresh, "name=\"token\""), "paste the device token");
  CHECK_HAS_NOT(fresh, "keep the saved one");
  CHECK_HAS_NOT(tagWith(fresh, "name=\"ssid\""), "value=");  // nothing prefilled
  CHECK_HAS_NOT(tagWith(fresh, "name=\"server\""), "value=");
  CHECK_HAS_NOT(fresh, "class=\"err\"");

  SetupPage saved;
  saved.haveSavedWifi = true;
  saved.haveSavedToken = true;
  const std::string again = buildSetupPage(saved);
  CHECK_HAS(tagWith(again, "name=\"password\""), "placeholder=\"leave empty to keep the saved one\"");
  CHECK_HAS(tagWith(again, "name=\"token\""), "placeholder=\"leave empty to keep the saved one\"");

  SetupPage onlyWifi;
  onlyWifi.haveSavedWifi = true;
  const std::string half = buildSetupPage(onlyWifi);
  CHECK_HAS(tagWith(half, "name=\"password\""), "keep the saved one");
  CHECK_HAS(tagWith(half, "name=\"token\""), "paste the device token");
}

static void testSetupPageEscaping() {
  SetupPage data;
  data.ssid = "\"><script>alert('x')</script>";
  data.serverUrl = "http://a\"b&c<d";
  data.error = "Bad <b>input</b> & \"more\"";
  const std::string page = buildSetupPage(data);

  CHECK_EQ(countOf(page, "<script"), static_cast<size_t>(1));  // only the page's own script
  CHECK_HAS_NOT(page, "alert('x')");
  CHECK_HAS(page, "value=\"&quot;&gt;&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;\"");
  CHECK_HAS(page, "value=\"http://a&quot;b&amp;c&lt;d\"");
  CHECK_HAS(page, "<p class=\"err\" role=\"alert\">Bad &lt;b&gt;input&lt;/b&gt; &amp; &quot;more&quot;</p>");
  CHECK_HAS_NOT(page, "<b>input</b>");
}

static void testSetupPageLongValues() {
  SetupPage data;
  data.ssid = std::string(5000, 'A');
  data.serverUrl = std::string(5000, 'B');
  const std::string page = buildSetupPage(data);
  CHECK(page.size() < 8000);  // what was typed is cut, so a huge request cannot make a huge page
  CHECK_HAS(tagWith(page, "name=\"ssid\""), std::string(64, 'A'));
  CHECK_HAS_NOT(tagWith(page, "name=\"ssid\""), std::string(65, 'A'));
}

static void testNoSecretsInPage() {
  // The page can only show the Wi-Fi name and the server address. Run the path of a rejected form.
  SetupForm form = goodForm();
  form.ssid = std::string(40, 'x');  // too long, so the form is rejected
  form.password = "S3cretWifiPass";
  form.token = "SECRET-TOKEN-VALUE";
  const SetupResult result = checkSetupForm(form, nothingSaved());
  CHECK(!result.ok);
  CHECK(result.password.empty());  // a rejected form keeps nothing
  CHECK(result.token.empty());

  SetupPage data;
  data.ssid = form.ssid;
  data.serverUrl = form.serverUrl;
  data.error = result.error;
  const std::string page = buildSetupPage(data);
  CHECK_HAS_NOT(page, "S3cretWifiPass");
  CHECK_HAS_NOT(page, "SECRET-TOKEN-VALUE");
  CHECK_HAS_NOT(tagWith(page, "name=\"password\""), "value=");
  CHECK_HAS_NOT(tagWith(page, "name=\"token\""), "value=");
  CHECK_HAS(page, result.error);
}

static void testSavedPage() {
  const std::string page = buildSavedPage();
  CHECK_HAS(page, "Saved. The Nova is connecting to your Wi-Fi now.");
  CHECK_HAS(page, "about 20 seconds");
  CHECK_HAS(page, "WIFI FAILED");
  CHECK_HAS(page, "setup Wi-Fi comes back");
  CHECK_HAS(page, "hold button C on the Nova for 3 seconds");
  CHECK(page.size() < 3000);
  CHECK_HAS(page, "<!doctype html>");
  CHECK_HAS_NOT(page, "<form");
  CHECK_HAS_NOT(page, "<script");
  CHECK_HAS_NOT(page, "src=");
}

static void testHotspotInfoPage() {
  const std::string page = buildHotspotInfoPage("My <Nova>");
  CHECK_HAS(page, "<!doctype html>");
  CHECK_HAS(page, "My &lt;Nova&gt;");
  CHECK_HAS(page, "nothing to set up");
  CHECK_HAS_NOT(page, "<Nova>");
  // An open hotspot must not offer to change the Wi-Fi, the server or the token.
  CHECK_HAS_NOT(page, "<form");
  CHECK_HAS_NOT(page, "<input");
  CHECK_HAS_NOT(page, "<script");
  CHECK_HAS_NOT(page, "token");
  CHECK(page.size() < 1500);
  CHECK_HAS(buildHotspotInfoPage(std::string(100, 'a')), std::string(kMaxSsidLength, 'a'));
  CHECK_HAS_NOT(buildHotspotInfoPage(std::string(100, 'a')), std::string(kMaxSsidLength + 1, 'a'));
}

static void testFormOk() {
  const SetupResult r = checkSetupForm(goodForm(), nothingSaved());
  CHECK(r.ok);
  CHECK_EQ(r.error, "");
  CHECK(r.saveWifi);
  CHECK_EQ(r.ssid, "HomeNet");
  CHECK_EQ(r.password, "hunter2-wifi");
  CHECK(!r.keepSavedPassword);
  CHECK_EQ(r.serverUrl, "http://192.168.1.20:3000");  // scheme added, trailing slash dropped
  CHECK_EQ(r.token, "abcDEF123_-xyz");

  SetupForm secure = goodForm();
  secure.serverUrl = "  HTTPS://nova.example.com/  ";
  CHECK_EQ(checkSetupForm(secure, nothingSaved()).serverUrl, "https://nova.example.com");

  // Spaces inside a Wi-Fi name or password are real characters and stay.
  SetupForm spaces = goodForm();
  spaces.ssid = "My Home Wi-Fi";
  spaces.password = " pass with spaces ";
  const SetupResult s = checkSetupForm(spaces, nothingSaved());
  CHECK(s.ok);
  CHECK_EQ(s.ssid, "My Home Wi-Fi");
  CHECK_EQ(s.password, " pass with spaces ");
}

static void testFormSsid() {
  SetupForm form = goodForm();

  SetupForm unnamed = goodForm();
  unnamed.ssid = "";
  unnamed.password = "";
  SetupResult r = checkSetupForm(unnamed, nothingSaved());
  CHECK(!r.ok);
  CHECK_EQ(r.error, "Enter the Wi-Fi network name.");
  unnamed.ssid = "   ";  // only spaces counts as empty
  CHECK_EQ(checkSetupForm(unnamed, nothingSaved()).error, "Enter the Wi-Fi network name.");
  unnamed.password = "hunter2-wifi";  // a password without a name
  r = checkSetupForm(unnamed, nothingSaved());
  CHECK(!r.ok);
  CHECK_HAS(r.error, "Wi-Fi name");

  form.ssid = std::string(32, 'a');
  CHECK(checkSetupForm(form, nothingSaved()).ok);
  form.ssid = std::string(33, 'a');
  r = checkSetupForm(form, nothingSaved());
  CHECK(!r.ok);
  CHECK_HAS(r.error, "too long");
  CHECK_HAS(r.error, "32 bytes");  // the limit counts bytes, not letters

  // The limit is 32 bytes, and a 2-byte letter counts twice.
  form.ssid = std::string(16, 'a') + "\xC3\xA9\xC3\xA9\xC3\xA9\xC3\xA9\xC3\xA9\xC3\xA9\xC3\xA9\xC3\xA9";  // 16 + 16 bytes
  CHECK(checkSetupForm(form, nothingSaved()).ok);
  form.ssid += "\xC3\xA9";
  CHECK(!checkSetupForm(form, nothingSaved()).ok);

  form.ssid = "Caf\xC3\xA9 Wi-Fi";  // non-ASCII names are fine
  CHECK(checkSetupForm(form, nothingSaved()).ok);

  form.ssid = "bad\nname";
  r = checkSetupForm(form, nothingSaved());
  CHECK(!r.ok);
  CHECK_HAS(r.error, "not allowed");
  form.ssid = std::string("bad") + '\x01' + "name";
  CHECK(!checkSetupForm(form, nothingSaved()).ok);
}

static void testFormSsidAlreadySaved() {
  SetupForm form = goodForm();

  // Empty name with a saved network: the saved list stays as it is.
  form.ssid = "";
  form.password = "";
  SetupResult r = checkSetupForm(form, everythingSaved());
  CHECK(r.ok);
  CHECK(!r.saveWifi);
  CHECK_EQ(r.ssid, "");

  // A password without a name is a mistake, not something to ignore.
  form.password = "newpass123";
  r = checkSetupForm(form, everythingSaved());
  CHECK(!r.ok);
  CHECK_HAS(r.error, "Wi-Fi name");

  // Too long stays an error even when something is saved.
  form.ssid = std::string(33, 'a');
  form.password = "";
  CHECK(!checkSetupForm(form, everythingSaved()).ok);
}

static void testFormPassword() {
  SetupForm form = goodForm();

  form.password = std::string(63, 'p');
  CHECK(checkSetupForm(form, nothingSaved()).ok);
  form.password = std::string(64, 'p');  // WiFi.begin takes 64 (a hex key)
  CHECK(checkSetupForm(form, nothingSaved()).ok);
  form.password = std::string(65, 'p');
  SetupResult r = checkSetupForm(form, nothingSaved());
  CHECK(!r.ok);
  CHECK_HAS(r.error, "password is too long");
  CHECK_HAS(r.error, "64 bytes");
  // The limit counts bytes: 32 letters of 2 bytes are fine (64), 33 are not (66).
  form.password.clear();
  for (int i = 0; i < 32; i++) form.password += "\xC3\xA9";
  CHECK(checkSetupForm(form, nothingSaved()).ok);
  form.password += "\xC3\xA9";
  CHECK(!checkSetupForm(form, nothingSaved()).ok);

  // An empty password for a network that is not saved means an open network.
  form.password = "";
  r = checkSetupForm(form, nothingSaved());
  CHECK(r.ok);
  CHECK(r.saveWifi);
  CHECK_EQ(r.password, "");
  CHECK(!r.keepSavedPassword);

  // An empty password for a saved network keeps the saved password.
  form.ssid = "Office";
  r = checkSetupForm(form, everythingSaved());
  CHECK(r.ok);
  CHECK(r.saveWifi);
  CHECK_EQ(r.ssid, "Office");
  CHECK(r.keepSavedPassword);

  // ... but a typed password replaces it.
  form.password = "brand-new-pass";
  r = checkSetupForm(form, everythingSaved());
  CHECK(r.ok);
  CHECK(!r.keepSavedPassword);
  CHECK_EQ(r.password, "brand-new-pass");

  // A network that is not in the saved list does not borrow another network's password.
  form.ssid = "Neighbour";
  form.password = "";
  r = checkSetupForm(form, everythingSaved());
  CHECK(r.ok);
  CHECK(!r.keepSavedPassword);

  form.ssid = "HomeNet";
  form.password = std::string("pa") + '\t' + "ss";
  CHECK(!checkSetupForm(form, nothingSaved()).ok);
}

static void testFormServer() {
  SetupForm form = goodForm();

  const char* accepted[][2] = {
      {"http://192.168.1.20:3000", "http://192.168.1.20:3000"},
      {"192.168.1.20:3000", "http://192.168.1.20:3000"},
      {"  192.168.1.20:3000  ", "http://192.168.1.20:3000"},
      {"http://192.168.1.20:3000///", "http://192.168.1.20:3000"},
      {"https://nova.example.com", "https://nova.example.com"},
      {"nova.local", "http://nova.local"},
      {"http://[fe80::1]:3000", "http://[fe80::1]:3000"},                  // an IPv6 address
      {"https://example.com/nova/it's?a=1&b=%20#top", "https://example.com/nova/it's?a=1&b=%20#top"},
  };
  for (const auto& pair : accepted) {
    form.serverUrl = pair[0];
    const SetupResult r = checkSetupForm(form, nothingSaved());
    CHECK(r.ok);
    CHECK_EQ(r.serverUrl, pair[1]);
  }

  // Empty: an error, unless a server is saved. Then it stays as it is.
  form.serverUrl = "";
  SetupResult r = checkSetupForm(form, nothingSaved());
  CHECK(!r.ok);
  CHECK_HAS(r.error, "server address");
  form.serverUrl = "   ";
  CHECK(!checkSetupForm(form, nothingSaved()).ok);
  r = checkSetupForm(form, everythingSaved());
  CHECK(r.ok);
  CHECK_EQ(r.serverUrl, "");

  // Something that cannot be an address is never silently ignored, even with a saved server.
  const char* rejected[] = {"ftp://nova.example.com", "http://", "http:// bad", "user@host", "javascript:alert(1)://x",
                            "http://:3000",
                            // quotes, brackets and the like: a paste mistake, it would only fail later as "NO SERVER"
                            "\"192.168.1.20:3000\"", "http://a\"b", "<b>", "http://a|b", "http://a`b", "http://a{b}",
                            "http://a\\b", "http://a^b", "http://nova.local/<script>"};
  for (const char* typed : rejected) {
    form.serverUrl = typed;
    CHECK(!checkSetupForm(form, nothingSaved()).ok);
    r = checkSetupForm(form, everythingSaved());
    CHECK(!r.ok);
    CHECK_HAS(r.error, "does not look right");
  }

  form.serverUrl = "http://" + std::string(kMaxServerUrlLength - 7, 'a');
  CHECK(checkSetupForm(form, nothingSaved()).ok);
  form.serverUrl += "a";
  r = checkSetupForm(form, nothingSaved());
  CHECK(!r.ok);
  CHECK_HAS(r.error, "too long");
}

static void testFormToken() {
  SetupForm form = goodForm();

  form.token = "";
  SetupResult r = checkSetupForm(form, nothingSaved());
  CHECK(!r.ok);
  CHECK_EQ(r.error, "Enter the device token.");
  r = checkSetupForm(form, everythingSaved());  // saved token stays
  CHECK(r.ok);
  CHECK_EQ(r.token, "");

  form.token = "  abc-DEF_123\r\n";  // what a copy and paste brings along
  r = checkSetupForm(form, nothingSaved());
  CHECK(r.ok);
  CHECK_EQ(r.token, "abc-DEF_123");

  form.token = "abc def";
  r = checkSetupForm(form, nothingSaved());
  CHECK(!r.ok);
  CHECK_HAS(r.error, "spaces");
  r = checkSetupForm(form, everythingSaved());
  CHECK(!r.ok);

  form.token = "abc\tdef";
  CHECK(!checkSetupForm(form, nothingSaved()).ok);
  form.token = "tok\xC3\xA9n";
  CHECK(!checkSetupForm(form, nothingSaved()).ok);

  form.token = std::string(100, 't');
  CHECK(checkSetupForm(form, nothingSaved()).ok);
  form.token = std::string(101, 't');
  r = checkSetupForm(form, nothingSaved());
  CHECK(!r.ok);
  CHECK_HAS(r.error, "too long");

  // Spaces around a token that is too long are cut first, only the token itself counts.
  form.token = "  " + std::string(100, 't') + "  ";
  CHECK(checkSetupForm(form, nothingSaved()).ok);
}

static void testFormOrderAndNothingLeaks() {
  // Several problems: the Wi-Fi name is reported first.
  SetupForm form;
  SetupResult r = checkSetupForm(form, nothingSaved());
  CHECK(!r.ok);
  CHECK_EQ(r.error, "Enter the Wi-Fi network name.");

  form.ssid = "HomeNet";
  r = checkSetupForm(form, nothingSaved());
  CHECK_HAS(r.error, "server address");
  form.serverUrl = "nova.local";
  r = checkSetupForm(form, nothingSaved());
  CHECK_EQ(r.error, "Enter the device token.");

  // A rejected form hands back none of its values.
  form = goodForm();
  form.token = "bad token";
  r = checkSetupForm(form, nothingSaved());
  CHECK(!r.ok);
  CHECK(!r.saveWifi);
  CHECK_EQ(r.ssid, "");
  CHECK_EQ(r.password, "");
  CHECK_EQ(r.serverUrl, "");
  CHECK_EQ(r.token, "");

  // Nothing saved and nothing typed in a saved setup is fine: it keeps everything.
  r = checkSetupForm(SetupForm(), everythingSaved());
  CHECK(r.ok);
  CHECK(!r.saveWifi);
  CHECK_EQ(r.serverUrl, "");
  CHECK_EQ(r.token, "");
}

static ScanEntry net(const char* ssid, int rssi, bool secure = true) {
  ScanEntry e;
  e.ssid = ssid;
  e.rssi = rssi;
  e.secure = secure;
  return e;
}

static void testScanTidy() {
  const std::vector<ScanEntry> found = {net("Far", -85), net("Near", -40), net("", -30), net("Mid", -60, false),
                                        net("Near", -70), net("   ", -35), net("Same", -60)};
  const std::vector<ScanEntry> list = tidyScan(found);
  CHECK_EQ(list.size(), static_cast<size_t>(4));
  CHECK_EQ(list[0].ssid, "Near");
  CHECK_EQ(list[0].rssi, -40);  // the strongest copy of a duplicate is the one that stays
  CHECK_EQ(list[1].ssid, "Mid");  // equal signal: the order they came in
  CHECK(!list[1].secure);
  CHECK_EQ(list[2].ssid, "Same");
  CHECK_EQ(list[3].ssid, "Far");

  CHECK(tidyScan({}).empty());

  std::vector<ScanEntry> many;
  for (int i = 0; i < 30; i++) many.push_back(net(("Net" + std::to_string(i)).c_str(), -90 + i));
  const std::vector<ScanEntry> top = tidyScan(many);
  CHECK_EQ(top.size(), kMaxScanResults);
  CHECK_EQ(top[0].ssid, "Net29");  // strongest first
  CHECK_EQ(top[19].ssid, "Net10");
  CHECK_EQ(tidyScan(many, 3).size(), static_cast<size_t>(3));

  // A name that could not be saved from the form is not offered.
  const std::vector<ScanEntry> odd = tidyScan({net("ok", -50), net("bad\nname", -40)});
  CHECK_EQ(odd.size(), static_cast<size_t>(1));
  CHECK_EQ(odd[0].ssid, "ok");

  // Names are compared exactly: upper and lower case are different networks.
  CHECK_EQ(tidyScan({net("home", -50), net("Home", -60)}).size(), static_cast<size_t>(2));
}

static void testScanUtf8() {
  // Well-formed UTF-8 stays: 2, 3 and 4 byte letters, the last valid code points of each length.
  const char* good[] = {"Caf\xC3\xA9", "\xE6\x97\xA5\xE6\x9C\xAC", "\xF0\x9F\x98\x80 home", "\xC2\x80", "\xDF\xBF",
                        "\xE0\xA0\x80", "\xED\x9F\xBF", "\xEF\xBF\xBF", "\xF0\x90\x80\x80", "\xF4\x8F\xBF\xBF"};
  for (const char* name : good) CHECK_EQ(tidyScan({net(name, -50)}).size(), static_cast<size_t>(1));

  // Broken UTF-8 would make the /scan JSON invalid, so the network is not offered.
  const char* bad[] = {"Caf\xE9",                // Latin-1 e acute
                       "a\x80",                  // stray continuation byte
                       "a\xC3",                  // cut in the middle of a letter
                       "\xC0\x80", "\xC1\xBF",   // overlong forms
                       "\xE0\x80\x80",           // overlong
                       "\xED\xA0\x80",           // a surrogate
                       "\xF0\x80\x80\x80",       // overlong
                       "\xF4\x90\x80\x80",       // above U+10FFFF
                       "\xF5\x80\x80\x80", "\xF8\x88\x80\x80\x80", "\xFF", "\xE6\x97"};
  for (const char* name : bad) CHECK_EQ(tidyScan({net(name, -50)}).size(), static_cast<size_t>(0));
  CHECK_EQ(tidyScan({net("Caf\xE9", -40), net("Home", -60)}).size(), static_cast<size_t>(1));
}

static void testScanJson() {
  CHECK_EQ(scanToJson({}), "[]");
  CHECK_EQ(scanToJson({net("Home", -52)}), "[{\"ssid\":\"Home\",\"rssi\":-52,\"secure\":true}]");
  CHECK_EQ(scanToJson({net("Home", -52), net("Cafe", -70, false)}),
           "[{\"ssid\":\"Home\",\"rssi\":-52,\"secure\":true},{\"ssid\":\"Cafe\",\"rssi\":-70,\"secure\":false}]");

  // Quotes, backslashes and non-ASCII letters survive a round trip through a JSON parser.
  const std::string odd = "Joe's \"Wi-Fi\" \\ caf\xC3\xA9 </script>";
  const std::string json = scanToJson({net(odd.c_str(), -50)});
  JsonDocument doc;
  CHECK(!deserializeJson(doc, json));
  CHECK_EQ(doc.size(), static_cast<size_t>(1));
  CHECK_EQ(std::string(doc[0]["ssid"].as<const char*>()), odd);
  CHECK_EQ(doc[0]["rssi"].as<int>(), -50);
  CHECK(doc[0]["secure"].as<bool>());

  // The whole path used by the /scan route.
  std::vector<ScanEntry> raw = {net("B", -80), net("A", -30), net("", -20), net("A", -90)};
  JsonDocument routeDoc;
  CHECK(!deserializeJson(routeDoc, scanToJson(tidyScan(raw))));
  CHECK_EQ(routeDoc.size(), static_cast<size_t>(2));
  CHECK_EQ(std::string(routeDoc[0]["ssid"].as<const char*>()), "A");
  CHECK_EQ(std::string(routeDoc[1]["ssid"].as<const char*>()), "B");

  // ArduinoJson escapes only " \ and \b \f \n \r \t. Any other control character would make the whole list
  // invalid JSON, so tidyScan has to keep those names out (the page would show no network at all).
  const std::string escaped = "tab\t nl\n cr\r quote\" back\\ ff\f bs\b";
  JsonDocument escapedDoc;
  CHECK(!deserializeJson(escapedDoc, scanToJson({net(escaped.c_str(), -50)})));
  CHECK_EQ(std::string(escapedDoc[0]["ssid"].as<const char*>()), escaped);

  const std::string bell = "bell\x07 name", esc = "esc\x1B name", del = "del\x7F name";
  const std::vector<ScanEntry> wild = {net(bell.c_str(), -30), net(esc.c_str(), -31), net(del.c_str(), -32), net("Home", -50)};
  const std::string wildJson = scanToJson(tidyScan(wild));
  for (unsigned char c : wildJson) CHECK(c >= 0x20 && c != 0x7F);
  JsonDocument wildDoc;
  CHECK(!deserializeJson(wildDoc, wildJson));
  CHECK_EQ(wildDoc.size(), static_cast<size_t>(1));
  CHECK_EQ(std::string(wildDoc[0]["ssid"].as<const char*>()), "Home");
}

static void testHotspotPassword() {
  // Under 8 characters is an open network, the WPA2 minimum is 8.
  CHECK_EQ(hotspotPassword(""), "");
  CHECK_EQ(hotspotPassword("a"), "");
  CHECK_EQ(hotspotPassword("1234567"), "");
  CHECK_EQ(hotspotPassword("12345678"), "12345678");
  CHECK_EQ(hotspotPassword("abcd efgh"), "abcd efgh");
  CHECK_EQ(hotspotPassword(std::string(63, 'p')), std::string(63, 'p'));
  CHECK_EQ(hotspotPassword(std::string(64, 'p')), std::string(63, 'p'));  // the server may send 64
  CHECK_EQ(hotspotPassword(std::string(500, 'p')), std::string(63, 'p'));
  CHECK_EQ(kMinHotspotPasswordLength, static_cast<size_t>(8));
}

static void testRedirect() {
  const std::string home = "http://192.168.4.1/";
  CHECK_EQ(portalRedirectUrl(""), home);
  CHECK_EQ(portalRedirectUrl("http://192.168.4.1"), "http://192.168.4.1");
  CHECK_EQ(portalRedirectUrl("https://novahub.local/setup"), "https://novahub.local/setup");
  CHECK_EQ(portalRedirectUrl("HTTP://Example.com/a?b=c"), "HTTP://Example.com/a?b=c");
  CHECK_EQ(portalRedirectUrl("javascript:alert(1)"), home);
  CHECK_EQ(portalRedirectUrl("ftp://nova.local"), home);
  CHECK_EQ(portalRedirectUrl("nova.local"), home);
  CHECK_EQ(portalRedirectUrl("http://bad host/"), home);
  CHECK_EQ(portalRedirectUrl("http://a.com/\r\nSet-Cookie: x=1"), home);
  CHECK_EQ(portalRedirectUrl("http://a.com/" + std::string(300, 'x')), home);
  CHECK_EQ(std::string(kPortalHost), "192.168.4.1");

  // A link without a host would send every phone to nowhere.
  CHECK_EQ(portalRedirectUrl("http://"), home);
  CHECK_EQ(portalRedirectUrl("https://"), home);
  CHECK_EQ(portalRedirectUrl("http:///setup"), home);
  CHECK_EQ(portalRedirectUrl("http://:8080/"), home);
  CHECK_EQ(portalRedirectUrl("http://?x=1"), home);
  CHECK_EQ(portalRedirectUrl("http://user@nova.local/"), home);
  CHECK_EQ(portalRedirectUrl("http://nova.local:8080/x"), "http://nova.local:8080/x");
  CHECK_EQ(portalRedirectUrl("http://caf\xC3\xA9.local/"), home);  // only ASCII, the Location header has no UTF-8
}

static void testRedirectTarget() {
  const std::string home = portalRedirectUrl("");  // http://192.168.4.1/
  CHECK(isRedirectTarget(home, "192.168.4.1", "/"));
  CHECK(!isRedirectTarget(home, "192.168.4.1", "/generate_204"));  // other paths on the Nova still get the 302
  CHECK(!isRedirectTarget(home, "connectivitycheck.gstatic.com", "/generate_204"));
  CHECK(!isRedirectTarget(home, "", "/"));
  CHECK(isRedirectTarget("http://192.168.4.1", " 192.168.4.1 ", "/"));

  // A custom address with a path: only that exact request gets the page, everything else is sent there.
  const std::string custom = "http://novahub.local/setup?x=1#top";
  CHECK(isRedirectTarget(custom, "NovaHub.local", "/setup"));
  CHECK(!isRedirectTarget(custom, "novahub.local", "/other"));
  CHECK(!isRedirectTarget(custom, "novahub.local", "/setup/"));
  CHECK(!isRedirectTarget(custom, "connectivitycheck.gstatic.com", "/setup"));
  CHECK(!isRedirectTarget(custom, "novahub.local.example.com", "/setup"));
  CHECK(isRedirectTarget("http://a.local/p/q/", "a.local", "/p/q/"));
  CHECK(!isRedirectTarget("http://a.local/p/q/", "a.local", "/p/q"));

  CHECK(isRedirectTarget("http://nova.local:8080", "nova.local:8080", "/"));
  CHECK(!isRedirectTarget("http://nova.local:8080/x", "nova.local", "/x"));
  CHECK(!isRedirectTarget("nova.local", "nova.local", "/"));  // not a link
  CHECK(!isRedirectTarget("http:///path", "", "/path"));
}

static void testRedirectMode() {
  CHECK(HotspotSettings().redirectMode == HotspotRedirect::Home);
  CHECK(parseRedirectMode("none", "") == HotspotRedirect::None);
  CHECK(parseRedirectMode("none", "https://x.example/") == HotspotRedirect::None);
  CHECK(parseRedirectMode("default", "https://x.example/") == HotspotRedirect::Home);
  CHECK(parseRedirectMode("custom", "https://x.example/") == HotspotRedirect::Custom);
  CHECK(parseRedirectMode("custom", "") == HotspotRedirect::Home);
  CHECK(parseRedirectMode("", "https://x.example/") == HotspotRedirect::Custom);  // an older server sends only the link
  CHECK(parseRedirectMode("", "") == HotspotRedirect::Home);
  CHECK(parseRedirectMode("bogus", "") == HotspotRedirect::Home);
}

static void testLandingPage() {
  const std::string page(landingPage(), landingPageSize());
  CHECK_EQ(std::strlen(landingPage()), landingPageSize());
  CHECK(landingPageSize() > 1000);
  CHECK(landingPageSize() < 80000);  // it sits in the program and is sent as it is
  CHECK_EQ(page.compare(0, 15, "<!doctype html>"), 0);
  CHECK(page.find("rickrolled by Nova") != std::string::npos);
  CHECK(page.find("data:image/jpeg;base64,") != std::string::npos);  // the picture is inside the page
  CHECK(page.find("src=\"http") == std::string::npos);                // nothing is loaded from the internet
  CHECK(page.find("<script") == std::string::npos);
}

static void testCaptiveProbeAnswer() {
  const ProbeAnswer android = captiveProbeAnswer("/generate_204");
  CHECK(android.known);
  CHECK_EQ(android.code, 204);
  CHECK(android.body.empty());
  CHECK_EQ(captiveProbeAnswer("/gen_204").code, 204);

  const ProbeAnswer apple = captiveProbeAnswer("/hotspot-detect.html");
  CHECK(apple.known);
  CHECK_EQ(apple.code, 200);
  CHECK_EQ(apple.type, "text/html");
  CHECK(apple.body.find("Success") != std::string::npos);
  CHECK(captiveProbeAnswer("/library/test/success.html").known);

  CHECK_EQ(captiveProbeAnswer("/connecttest.txt").body, "Microsoft Connect Test");
  CHECK_EQ(captiveProbeAnswer("/ncsi.txt").body, "Microsoft NCSI");
  CHECK_EQ(captiveProbeAnswer("/success.txt").body, "success\n");

  const ProbeAnswer other = captiveProbeAnswer("/anything/else");
  CHECK(!other.known);
  CHECK_EQ(other.code, 404);
  CHECK(!other.body.empty());
}

int main() {
  testEscape();
  testEscapeEveryByte();
  testSetupPageContent();
  testSetupPageHints();
  testSetupPageEscaping();
  testSetupPageLongValues();
  testNoSecretsInPage();
  testSavedPage();
  testHotspotInfoPage();
  testFormOk();
  testFormSsid();
  testFormSsidAlreadySaved();
  testFormPassword();
  testFormServer();
  testFormToken();
  testFormOrderAndNothingLeaks();
  testScanTidy();
  testScanUtf8();
  testScanJson();
  testHotspotPassword();
  testRedirect();
  testRedirectTarget();
  testRedirectMode();
  testLandingPage();
  testCaptiveProbeAnswer();

  std::printf("%d checks, %d failures\n", g_checks, g_failures);
  return g_failures == 0 ? 0 : 1;
}
