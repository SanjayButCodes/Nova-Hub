// Host-side checks for the firmware update logic (nova_ota.*) and for how the two new server commands are parsed.
// Run with: test/run_tests.sh test_ota
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

#include "../nova_core.h"
#include "../nova_json.h"
#include "../nova_ota.h"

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

static const std::string kGoodHash = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";  // SHA-256 of "abc"

static const uint8_t kAbcDigest[32] = {0xba, 0x78, 0x16, 0xbf, 0x8f, 0x01, 0xcf, 0xea, 0x41, 0x41, 0x40,
                                       0xde, 0x5d, 0xae, 0x22, 0x23, 0xb0, 0x03, 0x61, 0xa3, 0x96, 0x17,
                                       0x7a, 0x9c, 0xb4, 0x10, 0xff, 0x61, 0xf2, 0x00, 0x15, 0xad};

// One command as the server sends it, in a reply.
static Command parseOne(const std::string& command, const std::string& payload) {
  const std::string json = "{\"ok\":true,\"commands\":[{\"id\":\"c1\",\"command\":\"" + command + "\",\"payload\":" + payload + "}]}";
  SyncResponse reply;
  CHECK(parseSyncResponse(json, reply));
  CHECK_EQ(reply.commands.size(), static_cast<size_t>(1));
  return reply.commands.empty() ? Command() : reply.commands[0];
}

static FirmwareRequest requestOf(const Command& c) {
  FirmwareRequest r;
  r.version = c.fwVersion;
  r.size = c.fwSize;
  r.sha256 = c.fwSha256;
  return r;
}

static AlarmItem alarmAt(int hour, int minute, bool enabled = true) {
  AlarmItem a;
  a.id = "a";
  a.hour = hour;
  a.minute = minute;
  a.enabled = enabled;
  return a;
}

static ClockTime clockAt(int hour, int minute, int second = 0) {
  ClockTime t;
  t.hour = hour;
  t.minute = minute;
  t.second = second;
  return t;
}

// ---- Parsing ------------------------------------------------------------------------

static void testParseLcdMessage() {
  Command c = parseOne("LCD_MESSAGE", "{\"top\":\"HELLO\",\"bottom\":\"WORLD\",\"seconds\":10}");
  CHECK(c.type == CommandType::LcdMessage);
  CHECK_EQ(c.lcdTop, "HELLO");
  CHECK_EQ(c.lcdBottom, "WORLD");
  CHECK_EQ(c.lcdSeconds, 10);

  // seconds: default 8, clamped to 2..3600, not a number = default
  CHECK_EQ(parseOne("LCD_MESSAGE", "{\"top\":\"A\"}").lcdSeconds, 8);
  CHECK_EQ(parseOne("LCD_MESSAGE", "{\"top\":\"A\",\"seconds\":0}").lcdSeconds, 2);
  CHECK_EQ(parseOne("LCD_MESSAGE", "{\"top\":\"A\",\"seconds\":1}").lcdSeconds, 2);
  CHECK_EQ(parseOne("LCD_MESSAGE", "{\"top\":\"A\",\"seconds\":61}").lcdSeconds, 61);
  CHECK_EQ(parseOne("LCD_MESSAGE", "{\"top\":\"A\",\"seconds\":3600}").lcdSeconds, 3600);
  CHECK_EQ(parseOne("LCD_MESSAGE", "{\"top\":\"A\",\"seconds\":3601}").lcdSeconds, 3600);
  CHECK_EQ(parseOne("LCD_MESSAGE", "{\"top\":\"A\",\"seconds\":100000}").lcdSeconds, 3600);
  CHECK_EQ(parseOne("LCD_MESSAGE", "{\"top\":\"A\",\"seconds\":-5}").lcdSeconds, 2);
  CHECK_EQ(parseOne("LCD_MESSAGE", "{\"top\":\"A\",\"seconds\":\"ten\"}").lcdSeconds, 8);
  CHECK_EQ(parseOne("LCD_MESSAGE", "{\"top\":\"A\",\"seconds\":2}").lcdSeconds, 2);
  CHECK_EQ(parseOne("LCD_MESSAGE", "{\"top\":\"A\",\"seconds\":60}").lcdSeconds, 60);

  // Longer than a row is cut, anything but printable ASCII becomes a space.
  c = parseOne("LCD_MESSAGE", "{\"top\":\"0123456789ABCDEFGHIJ\",\"bottom\":\"A\\tB\\u00e9C\\n\"}");
  CHECK_EQ(c.lcdTop, "0123456789ABCDEF");
  CHECK_EQ(c.lcdBottom, "A B  C ");  // the tab, the two bytes of the accent, the newline

  // Missing lines are empty; the app then ignores the message.
  c = parseOne("LCD_MESSAGE", "{}");
  CHECK_EQ(c.lcdTop, "");
  CHECK_EQ(c.lcdBottom, "");
  c = parseOne("LCD_MESSAGE", "{\"top\":42,\"bottom\":null}");
  CHECK_EQ(c.lcdTop, "");
  CHECK_EQ(c.lcdBottom, "");
}

static void testParseFirmwareUpdate() {
  Command c = parseOne("FIRMWARE_UPDATE", "{\"version\":\"1.1\",\"size\":1400000,\"sha256\":\"" + kGoodHash + "\"}");
  CHECK(c.type == CommandType::FirmwareUpdate);
  CHECK_EQ(c.fwVersion, "1.1");
  CHECK_EQ(c.fwSize, 1400000);
  CHECK_EQ(c.fwSha256, kGoodHash);
  CHECK(validateRequest(requestOf(c)) == OtaError::None);

  // missing fields
  c = parseOne("FIRMWARE_UPDATE", "{}");
  CHECK_EQ(c.fwSize, -1);
  CHECK(validateRequest(requestOf(c)) == OtaError::BadCommand);
  c = parseOne("FIRMWARE_UPDATE", "{\"size\":1400000,\"sha256\":\"" + kGoodHash + "\"}");  // no version
  CHECK(validateRequest(requestOf(c)) == OtaError::BadCommand);
  c = parseOne("FIRMWARE_UPDATE", "{\"version\":\"1.1\",\"sha256\":\"" + kGoodHash + "\"}");  // no size
  CHECK(validateRequest(requestOf(c)) == OtaError::BadCommand);
  c = parseOne("FIRMWARE_UPDATE", "{\"version\":\"1.1\",\"size\":1400000}");  // no hash
  CHECK(validateRequest(requestOf(c)) == OtaError::BadCommand);
  c = parseOne("FIRMWARE_UPDATE", "{\"version\":\"1.1\",\"size\":\"1400000\",\"sha256\":\"" + kGoodHash + "\"}");  // size as text
  CHECK(validateRequest(requestOf(c)) == OtaError::BadCommand);

  // bad hex: wrong length, a character that is not a digit
  const std::string head = "{\"version\":\"1.1\",\"size\":1400000,\"sha256\":\"";
  c = parseOne("FIRMWARE_UPDATE", head + kGoodHash.substr(1) + "\"}");
  CHECK(validateRequest(requestOf(c)) == OtaError::BadHash);
  c = parseOne("FIRMWARE_UPDATE", head + kGoodHash + "0\"}");
  CHECK(validateRequest(requestOf(c)) == OtaError::BadHash);
  std::string notHex = kGoodHash;
  notHex[10] = 'g';
  c = parseOne("FIRMWARE_UPDATE", head + notHex + "\"}");
  CHECK(validateRequest(requestOf(c)) == OtaError::BadHash);
  notHex[10] = ' ';
  c = parseOne("FIRMWARE_UPDATE", head + notHex + "\"}");
  CHECK(validateRequest(requestOf(c)) == OtaError::BadHash);

  // upper case digits are fine
  std::string upper = kGoodHash;
  for (char& ch : upper) {
    if (ch >= 'a' && ch <= 'f') ch = static_cast<char>(ch - 'a' + 'A');
  }
  c = parseOne("FIRMWARE_UPDATE", head + upper + "\"}");
  CHECK(validateRequest(requestOf(c)) == OtaError::None);

  // oversize and undersize
  const std::string tail = ",\"sha256\":\"" + kGoodHash + "\"}";
  c = parseOne("FIRMWARE_UPDATE", "{\"version\":\"1.1\",\"size\":4194305" + tail);
  CHECK(validateRequest(requestOf(c)) == OtaError::BadSize);
  c = parseOne("FIRMWARE_UPDATE", "{\"version\":\"1.1\",\"size\":99999999999999" + tail);
  CHECK(validateRequest(requestOf(c)) == OtaError::BadSize);
  c = parseOne("FIRMWARE_UPDATE", "{\"version\":\"1.1\",\"size\":4194304" + tail);
  CHECK(validateRequest(requestOf(c)) == OtaError::None);
  c = parseOne("FIRMWARE_UPDATE", "{\"version\":\"1.1\",\"size\":1000" + tail);
  CHECK(validateRequest(requestOf(c)) == OtaError::BadSize);
  c = parseOne("FIRMWARE_UPDATE", "{\"version\":\"1.1\",\"size\":0" + tail);
  CHECK(validateRequest(requestOf(c)) == OtaError::BadSize);
  c = parseOne("FIRMWARE_UPDATE", "{\"version\":\"1.1\",\"size\":-5" + tail);
  CHECK(validateRequest(requestOf(c)) == OtaError::BadCommand);

  // a version longer than 16 characters is cut; one that is nothing but control characters is blank
  c = parseOne("FIRMWARE_UPDATE", "{\"version\":\"0123456789ABCDEFGHIJ\",\"size\":1400000" + tail);
  CHECK_EQ(c.fwVersion, "0123456789ABCDEF");
  CHECK(validateRequest(requestOf(c)) == OtaError::None);
}

static void testValidateRequestDirect() {
  FirmwareRequest r;
  r.version = "1.1";
  r.size = 1400000;
  r.sha256 = kGoodHash;
  CHECK(validateRequest(r) == OtaError::None);
  r.version = "0123456789ABCDEFG";  // 17 characters
  CHECK(validateRequest(r) == OtaError::BadCommand);
  r.version = "1\n1";
  CHECK(validateRequest(r) == OtaError::BadCommand);
  r.version = "1.1";
  r.size = kMinFirmwareBytes - 1;
  CHECK(validateRequest(r) == OtaError::BadSize);
  r.size = kMinFirmwareBytes;
  CHECK(validateRequest(r) == OtaError::None);
  r.size = kMaxFirmwareBytes + 1;
  CHECK(validateRequest(r) == OtaError::BadSize);
}

// ---- SHA-256 ------------------------------------------------------------------------

static void testSha() {
  CHECK(isSha256Hex(kGoodHash));
  CHECK(!isSha256Hex(""));
  CHECK(!isSha256Hex(kGoodHash.substr(0, 63)));
  CHECK_EQ(sha256ToHex(kAbcDigest), kGoodHash);
  CHECK(sha256Matches(kGoodHash, kAbcDigest));

  std::string upper = kGoodHash;
  for (char& ch : upper) {
    if (ch >= 'a' && ch <= 'f') ch = static_cast<char>(ch - 'a' + 'A');
  }
  CHECK(sha256Matches(upper, kAbcDigest));

  for (size_t flip : {size_t(0), size_t(31), size_t(63)}) {  // the first, a middle and the last digit
    std::string other = kGoodHash;
    other[flip] = other[flip] == '0' ? '1' : '0';
    CHECK(!sha256Matches(other, kAbcDigest));
  }
  CHECK(!sha256Matches("", kAbcDigest));
  CHECK(!sha256Matches(kGoodHash + "00", kAbcDigest));
  CHECK(!sha256Matches(std::string(64, 'z'), kAbcDigest));

  uint8_t zero[32] = {};
  CHECK(!sha256Matches(kGoodHash, zero));
  CHECK(sha256Matches(std::string(64, '0'), zero));
}

// ---- Progress -------------------------------------------------------------------------

static void testProgress() {
  CHECK_EQ(otaPercent(0, 0), 0);
  CHECK_EQ(otaPercent(0, 1000), 0);
  CHECK_EQ(otaPercent(1, 1000), 0);
  CHECK_EQ(otaPercent(10, 1000), 1);
  CHECK_EQ(otaPercent(999, 1000), 99);  // 100 only when complete
  CHECK_EQ(otaPercent(1000, 1000), 100);
  CHECK_EQ(otaPercent(1200, 1000), 100);
  CHECK_EQ(otaPercent(1400000ull * 3 / 7, 1400000), 42);
  int last = 0;
  for (uint64_t done = 0; done <= 1353732; done += 4093) {
    const int p = otaPercent(done, 1353732);
    CHECK(p >= last && p <= 100);
    last = p;
  }

  CHECK_EQ(otaProgressBar(0), "[..........]  0%");
  CHECK_EQ(otaProgressBar(42), "[####......] 42%");
  CHECK_EQ(otaProgressBar(5), "[..........]  5%");
  CHECK_EQ(otaProgressBar(99), "[#########.] 99%");
  CHECK_EQ(otaProgressBar(100), "[##########]100%");
  CHECK_EQ(otaProgressBar(-7), otaProgressBar(0));
  CHECK_EQ(otaProgressBar(250), otaProgressBar(100));
  for (int p = -3; p <= 103; p++) CHECK_EQ(otaProgressBar(p).size(), static_cast<size_t>(16));

  const Lines lines = otaProgressLines(42);
  CHECK_EQ(lines.top, "UPDATING NOVA");
  CHECK_EQ(lines.bottom, "[####......] 42%");
  CHECK_EQ(otaDoneLines().top, "UPDATE OK");
  CHECK_EQ(otaDoneLines().bottom, "RESTARTING...");
  CHECK_EQ(otaFailedLines("HASH MISMATCH").top, "UPDATE FAILED");
}

// ---- Refusals ---------------------------------------------------------------------------

static void testAlarmGuard() {
  const std::vector<AlarmItem> none;
  CHECK(otaAlarmGuard(false, false, none, true, clockAt(7, 0)) == OtaError::None);
  CHECK(otaAlarmGuard(true, false, none, true, clockAt(7, 0)) == OtaError::AlarmRinging);
  CHECK(otaAlarmGuard(true, false, none, false, clockAt(0, 0)) == OtaError::AlarmRinging);
  CHECK(otaAlarmGuard(false, true, none, true, clockAt(7, 0)) == OtaError::AlarmSoon);  // snoozing

  const std::vector<AlarmItem> seven = {alarmAt(7, 0)};
  // before the alarm: refuse from exactly 3 minutes on
  CHECK(otaAlarmGuard(false, false, seven, true, clockAt(6, 56, 59)) == OtaError::None);
  CHECK(otaAlarmGuard(false, false, seven, true, clockAt(6, 57, 0)) == OtaError::AlarmSoon);
  CHECK(otaAlarmGuard(false, false, seven, true, clockAt(6, 59, 59)) == OtaError::AlarmSoon);
  // during its own minute
  CHECK(otaAlarmGuard(false, false, seven, true, clockAt(7, 0, 0)) == OtaError::AlarmSoon);
  CHECK(otaAlarmGuard(false, false, seven, true, clockAt(7, 0, 59)) == OtaError::AlarmSoon);
  // after it
  CHECK(otaAlarmGuard(false, false, seven, true, clockAt(7, 1, 0)) == OtaError::None);
  CHECK(otaAlarmGuard(false, false, seven, true, clockAt(12, 0)) == OtaError::None);
  // switched off alarms do not count
  CHECK(otaAlarmGuard(false, false, {alarmAt(7, 0, false)}, true, clockAt(6, 59)) == OtaError::None);
  // any alarm of the list
  const std::vector<AlarmItem> several = {alarmAt(9, 0), alarmAt(18, 30), alarmAt(7, 0, false)};
  CHECK(otaAlarmGuard(false, false, several, true, clockAt(18, 28)) == OtaError::AlarmSoon);
  CHECK(otaAlarmGuard(false, false, several, true, clockAt(18, 26)) == OtaError::None);
  // across midnight, both ways
  const std::vector<AlarmItem> early = {alarmAt(0, 1)};
  CHECK(otaAlarmGuard(false, false, early, true, clockAt(23, 58)) == OtaError::AlarmSoon);
  CHECK(otaAlarmGuard(false, false, early, true, clockAt(23, 50)) == OtaError::None);
  const std::vector<AlarmItem> late = {alarmAt(23, 59)};
  CHECK(otaAlarmGuard(false, false, late, true, clockAt(0, 0, 0)) == OtaError::None);
  CHECK(otaAlarmGuard(false, false, late, true, clockAt(23, 59, 30)) == OtaError::AlarmSoon);
  // an invalid clock cannot ring anything
  CHECK(otaAlarmGuard(false, false, seven, false, clockAt(6, 59)) == OtaError::None);
}

static void testErrorTexts() {
  for (int i = 0; i <= static_cast<int>(OtaError::Cancelled); i++) {
    const OtaError e = static_cast<OtaError>(i);
    const std::string text = otaErrorText(e, 404);
    CHECK(text.size() <= kMaxFirmwareErrorChars);
    CHECK(i == 0 ? text.empty() : !text.empty());
    for (char c : text) CHECK(c >= 0x20 && c <= 0x7E);
  }
  CHECK_EQ(otaErrorText(OtaError::HashMismatch), "HASH MISMATCH");
  CHECK_EQ(otaErrorText(OtaError::Download), "DOWNLOAD FAILED");
  CHECK_EQ(otaErrorText(OtaError::AlarmSoon), "ALARM SOON");
  CHECK_EQ(otaErrorText(OtaError::NoSpace), "NO SPACE");
  CHECK_EQ(otaErrorText(OtaError::NoSlot), "NO OTA SLOT");
  CHECK_EQ(otaErrorText(OtaError::HttpStatus, 404), "HTTP 404");
  CHECK_EQ(otaErrorText(OtaError::HttpStatus, 0), "HTTP ERROR");
  CHECK_EQ(otaErrorText(OtaError::HttpStatus, 99999), "HTTP ERROR");
  // a refusal fits the second display row, so it reads without scrolling
  for (int i = 1; i <= static_cast<int>(OtaError::Cancelled); i++) {
    CHECK(otaErrorText(static_cast<OtaError>(i), 503).size() <= 16);
  }
}

// ---- Timeouts -----------------------------------------------------------------------------

static void testWatch() {
  OtaWatch w(1000);
  CHECK(w.check(1000) == OtaError::None);
  CHECK(w.check(1000 + kOtaStallMs - 1) == OtaError::None);
  CHECK(w.check(1000 + kOtaStallMs) == OtaError::Timeout);  // no data for 15 s

  w.gotData(1000 + 14000);
  CHECK(w.check(1000 + kOtaStallMs) == OtaError::None);
  CHECK(w.check(1000 + 14000 + kOtaStallMs - 1) == OtaError::None);
  CHECK(w.check(1000 + 14000 + kOtaStallMs) == OtaError::Timeout);

  // steady data still ends at the total limit
  OtaWatch steady(0);
  uint32_t now = 0;
  while (now + 1000 < kOtaTotalMs) {
    now += 1000;
    steady.gotData(now);
    CHECK(steady.check(now) == OtaError::None);
  }
  steady.gotData(kOtaTotalMs - 1);
  CHECK(steady.check(kOtaTotalMs - 1) == OtaError::None);
  steady.gotData(kOtaTotalMs);
  CHECK(steady.check(kOtaTotalMs) == OtaError::Timeout);

  // right across the millis() wrap
  OtaWatch wrap(4294967000u);
  CHECK(wrap.check(4294967000u + 100) == OtaError::None);
  CHECK(wrap.check(4294967000u + 20000u) == OtaError::Timeout);  // wrapped to a small number
  wrap.gotData(5000);
  CHECK(wrap.check(5000 + 1000) == OtaError::None);
}

int main() {
  testParseLcdMessage();
  testParseFirmwareUpdate();
  testValidateRequestDirect();
  testSha();
  testProgress();
  testAlarmGuard();
  testErrorTexts();
  testWatch();

  if (g_failures == 0) {
    std::cout << "All " << g_checks << " checks passed.\n";
    return 0;
  }
  std::cerr << g_failures << " of " << g_checks << " checks failed.\n";
  return 1;
}
