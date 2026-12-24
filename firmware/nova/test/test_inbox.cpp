// Host-side checks for the command inbox. Run them with test/run_tests.sh test_inbox.
#include <fstream>
#include <initializer_list>
#include <iostream>
#include <map>
#include <random>
#include <sstream>
#include <string>
#include <vector>

#include "../nova_inbox.h"
#include "../nova_json.h"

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

static Command command(const std::string& id) {
  Command c;
  c.id = id;
  c.type = CommandType::PomodoroStart;
  return c;
}

static std::vector<Command> commands(std::initializer_list<const char*> ids) {
  std::vector<Command> list;
  for (const char* id : ids) list.push_back(command(id));
  return list;
}

static std::string join(const std::vector<std::string>& items) {
  std::string out;
  for (const std::string& item : items) out += (out.empty() ? "" : ",") + item;
  return out;
}

static size_t count(size_t n) { return n; }

static std::string takeAll(Inbox& inbox) {
  std::string ids;
  Command c;
  while (inbox.takeCommand(c)) ids += (ids.empty() ? "" : ",") + c.id;
  return ids;
}

static void testHandedOutOnce() {
  Inbox inbox;
  Command c;
  CHECK(!inbox.takeCommand(c));

  inbox.addCommands(commands({"a", "b", "c"}));
  CHECK_EQ(inbox.queuedCount(), count(3));
  CHECK(inbox.takeCommand(c));
  CHECK_EQ(c.id, "a");
  CHECK(c.type == CommandType::PomodoroStart);
  CHECK(inbox.takeCommand(c));
  CHECK_EQ(c.id, "b");
  CHECK(inbox.takeCommand(c));
  CHECK_EQ(c.id, "c");
  CHECK(!inbox.takeCommand(c));
}

static void testResendBeforeAck() {
  Inbox inbox;
  inbox.addCommands(commands({"a"}));
  inbox.addCommands(commands({"a"}));  // repeated before anyone took it
  CHECK_EQ(inbox.queuedCount(), count(1));

  Command c;
  CHECK(inbox.takeCommand(c));
  inbox.addCommands(commands({"a"}));  // repeated while the app is still working on it
  CHECK(!inbox.takeCommand(c));
  CHECK_EQ(inbox.ackCount(), count(0));  // not acked: the app did not say it is done
  CHECK_EQ(join(inbox.outgoing().acks), "");

  inbox.addCommands(commands({"b", "b", "a"}));  // twice in one reply
  CHECK_EQ(takeAll(inbox), "b");
}

static void testResendAfterAck() {
  Inbox inbox;
  inbox.addCommands(commands({"a"}));
  Command c;
  CHECK(inbox.takeCommand(c));
  inbox.ack("a");
  const Outgoing sent = inbox.outgoing();
  CHECK_EQ(join(sent.acks), "a");
  inbox.confirm(sent);
  CHECK_EQ(inbox.ackCount(), count(0));

  // The reply with the ack got lost on its way: the server still has "a" and sends it again.
  inbox.addCommands(commands({"a", "b"}));
  CHECK_EQ(takeAll(inbox), "b");               // "a" is not handed out again
  CHECK_EQ(join(inbox.outgoing().acks), "a");  // but it is acked again
  inbox.addCommands(commands({"a"}));
  CHECK_EQ(join(inbox.outgoing().acks), "a");  // and only once
}

static void testAcksSurviveUntilConfirmed() {
  Inbox inbox;
  inbox.ack("a");
  const Outgoing first = inbox.outgoing();
  CHECK_EQ(join(first.acks), "a");

  // The request failed: nothing is confirmed, the ack must go out again.
  CHECK_EQ(join(inbox.outgoing().acks), "a");

  // An ack that arrives while a request is on its way must not be lost when that request succeeds.
  inbox.ack("b");
  inbox.confirm(first);
  CHECK_EQ(join(inbox.outgoing().acks), "b");
  inbox.confirm(inbox.outgoing());
  CHECK(!inbox.hasMoreToSend());
}

static void testAckForUnknownId() {
  Inbox inbox;
  inbox.ack("never-seen");
  CHECK_EQ(join(inbox.outgoing().acks), "never-seen");
  inbox.confirm(inbox.outgoing());
  inbox.addCommands(commands({"never-seen"}));
  CHECK_EQ(takeAll(inbox), "");
  CHECK_EQ(join(inbox.outgoing().acks), "never-seen");
}

static void testAckLimit() {
  Inbox inbox;
  for (int i = 0; i < 25; i++) inbox.ack("id" + std::to_string(i));
  Outgoing first = inbox.outgoing();
  CHECK_EQ(first.acks.size(), count(20));
  CHECK_EQ(first.acks.front(), "id0");
  CHECK_EQ(first.acks.back(), "id19");
  inbox.confirm(first);
  Outgoing second = inbox.outgoing();
  CHECK_EQ(second.acks.size(), count(5));
  CHECK_EQ(second.acks.front(), "id20");
  inbox.ack("id0");  // acking the same id twice keeps one copy
  inbox.ack("id24");
  CHECK_EQ(inbox.ackCount(), count(6));
}

static void testEventsOrdered() {
  Inbox inbox;
  CHECK_EQ(inbox.outgoing().event, "");
  CHECK_EQ(inbox.outgoing().eventNumber, 0u);
  inbox.addEvent("BOOT");
  inbox.addEvent("");  // ignored
  inbox.addEvent("ALARM_RINGING");
  inbox.addEvent("ALARM_RINGING");  // the same text twice are two events
  CHECK_EQ(inbox.eventCount(), count(3));

  Outgoing out = inbox.outgoing();
  CHECK_EQ(out.event, "BOOT");
  CHECK_EQ(inbox.outgoing().event, "BOOT");  // peeking removes nothing
  inbox.confirm(out);
  CHECK_EQ(inbox.outgoing().event, "ALARM_RINGING");
  inbox.confirm(inbox.outgoing());
  CHECK_EQ(inbox.eventCount(), count(1));
  inbox.confirm(inbox.outgoing());
  CHECK_EQ(inbox.eventCount(), count(0));
  CHECK_EQ(inbox.outgoing().event, "");
}

static void testEventsCapped() {
  Inbox inbox;
  for (int i = 1; i <= 10; i++) inbox.addEvent("E" + std::to_string(i));
  CHECK_EQ(inbox.eventCount(), count(8));
  CHECK_EQ(inbox.outgoing().event, "E3");  // the two oldest were dropped
  std::string order;
  while (inbox.eventCount() > 0) {
    order += inbox.outgoing().event + " ";
    inbox.confirm(inbox.outgoing());
  }
  CHECK_EQ(order, "E3 E4 E5 E6 E7 E8 E9 E10 ");
}

static void testConfirmKeepsDroppedEventsApart() {
  Inbox inbox;
  inbox.addEvent("OLD");
  const Outgoing inFlight = inbox.outgoing();
  for (int i = 0; i < 8; i++) inbox.addEvent("NEW" + std::to_string(i));  // pushes OLD out while the request runs
  inbox.confirm(inFlight);
  CHECK_EQ(inbox.eventCount(), count(8));
  CHECK_EQ(inbox.outgoing().event, "NEW0");  // the reply did not cover this one
}

static void testEventDetailTravelsWithItsEvent() {
  Inbox inbox;
  inbox.addEvent("FIRMWARE_UPDATE_STARTED");
  inbox.addEvent("FIRMWARE_UPDATE_FAILED", "HASH MISMATCH");
  inbox.addEvent("BOOT");
  Outgoing first = inbox.outgoing();
  CHECK_EQ(first.event, "FIRMWARE_UPDATE_STARTED");
  CHECK_EQ(first.eventDetail, "");
  inbox.confirm(first);
  Outgoing second = inbox.outgoing();
  CHECK_EQ(second.event, "FIRMWARE_UPDATE_FAILED");
  CHECK_EQ(second.eventDetail, "HASH MISMATCH");
  inbox.confirm(second);
  Outgoing third = inbox.outgoing();
  CHECK_EQ(third.event, "BOOT");
  CHECK_EQ(third.eventDetail, "");
}

static void testHandledMemoryCapped() {
  Inbox inbox;
  for (int i = 1; i <= 33; i++) {
    const std::string id = "c" + std::to_string(i);
    inbox.addCommands(commands({id.c_str()}));
    Command c;
    CHECK(inbox.takeCommand(c));
    inbox.ack(id);
  }
  inbox.confirm(inbox.outgoing());
  inbox.confirm(inbox.outgoing());

  // c2..c33 are remembered, c1 is forgotten and counts as a new command again.
  inbox.addCommands(commands({"c2", "c33", "c1"}));
  CHECK_EQ(takeAll(inbox), "c1");
}

static void testPendingAckBlocksForgottenId() {
  Inbox inbox;
  for (int i = 1; i <= 33; i++) {
    const std::string id = "c" + std::to_string(i);
    inbox.addCommands(commands({id.c_str()}));
    Command c;
    CHECK(inbox.takeCommand(c));
    inbox.ack(id);
  }
  // c1 left the memory of 32 ids, but its ack was never sent, so it must not run a second time.
  inbox.addCommands(commands({"c1"}));
  CHECK_EQ(takeAll(inbox), "");
  CHECK_EQ(inbox.ackCount(), count(33));
}

static void testQueueCapped() {
  Inbox inbox;
  std::vector<Command> many;
  for (int i = 0; i < 40; i++) many.push_back(command("q" + std::to_string(i)));
  inbox.addCommands(many);
  CHECK_EQ(inbox.queuedCount(), count(32));
  Command c;
  CHECK(inbox.takeCommand(c));
  CHECK_EQ(c.id, "q0");
  inbox.ack("q0");
  inbox.addCommands(many);  // the server repeats what it did not get through: now there is room
  CHECK(inbox.queuedCount() >= 32);
  CHECK(inbox.takeCommand(c));
  CHECK_EQ(c.id, "q1");
}

static void testEmptyIds() {
  Inbox inbox;
  inbox.addCommands(commands({""}));
  CHECK_EQ(inbox.queuedCount(), count(0));
  inbox.ack("");
  CHECK_EQ(inbox.ackCount(), count(0));
  CHECK(!inbox.hasMoreToSend());
}

static void testBackoff() {
  CHECK_EQ(backoffSeconds(0), 0);
  CHECK_EQ(backoffSeconds(1), 5);
  CHECK_EQ(backoffSeconds(2), 10);
  CHECK_EQ(backoffSeconds(3), 20);
  CHECK_EQ(backoffSeconds(4), 30);
  CHECK_EQ(backoffSeconds(99), 30);
  CHECK_EQ(backoffSeconds(-1), 0);
}

static void testWifiProfileLimits() {
  WifiProfile p;
  p.ssid = "Home";
  CHECK(wifiProfileUsable(p));
  p.ssid = std::string(32, 'a');
  p.password = std::string(64, 'b');
  CHECK(wifiProfileUsable(p));
  p.ssid = std::string(33, 'a');
  CHECK(!wifiProfileUsable(p));
  p.ssid = "Home";
  p.password = std::string(65, 'b');
  CHECK(!wifiProfileUsable(p));
  p.ssid = "";
  p.password = "";
  CHECK(!wifiProfileUsable(p));
  p.ssid = "caf\xc3\xa9 caf\xc3\xa9 caf\xc3\xa9 caf\xc3\xa9 caf\xc3\xa9 caf\xc3\xa9";  // 33+ bytes, 28 characters
  CHECK(p.ssid.size() > 32);
  CHECK(!wifiProfileUsable(p));
}

static void testRedirectCodes() {
  CHECK(!isHttpRedirect(200));
  CHECK(!isHttpRedirect(299));
  CHECK(isHttpRedirect(300));
  CHECK(isHttpRedirect(301));
  CHECK(isHttpRedirect(302));
  CHECK(isHttpRedirect(399));
  CHECK(!isHttpRedirect(400));
  CHECK(!isHttpRedirect(401));
  CHECK(!isHttpRedirect(-1));
  CHECK(!isHttpRedirect(-11));
}

// Runs the watch every 100 ms with the same signal and returns the time at which it said stop (-1 = never within 20 s).
static long stopTime(JoinWatch watch, uint32_t start, JoinSignal signal) {
  for (uint32_t t = start; t - start < 20000; t += 100) {
    if (watch.expired(t, signal)) return static_cast<long>(t - start);
  }
  return -1;
}

static void testJoinWatchNotInRange() {
  // Not in range: stops 4 s after the 2 s the driver needs to scan, well before the 12 s limit.
  CHECK_EQ(stopTime(JoinWatch(1000, 12000), 1000, JoinSignal::NoSsid), 6000L);
  CHECK_EQ(stopTime(JoinWatch(0, 15000), 0, JoinSignal::NoSsid), 6000L);
  // Right across the millis() wrap.
  CHECK_EQ(stopTime(JoinWatch(4294965000u, 12000), 4294965000u, JoinSignal::NoSsid), 6000L);
}

static void testJoinWatchKeepsFullTime() {
  // Nothing is reported (or only DISCONNECTED): the full time.
  CHECK_EQ(stopTime(JoinWatch(500, 12000), 500, JoinSignal::Other), 12000L);
  // A wrong password (the network answered): the full time, also when NoSsid was shown before.
  CHECK_EQ(stopTime(JoinWatch(0, 12000), 0, JoinSignal::Refused), 12000L);
  JoinWatch watch(0, 12000);
  bool stopped = false;
  for (uint32_t t = 0; t < 12000; t += 100) {
    const JoinSignal signal = t < 2500 ? JoinSignal::NoSsid : (t < 3000 ? JoinSignal::Refused : JoinSignal::Other);
    if (watch.expired(t, signal)) stopped = true;
  }
  CHECK(!stopped);
  CHECK(watch.expired(12000, JoinSignal::Other));
}

static void testJoinWatchStaleStatus() {
  // NoSsid is already shown from the old attempt, then the new network connects slowly: not given up before 6 s.
  JoinWatch watch(0, 12000);
  for (uint32_t t = 0; t < 5900; t += 100) CHECK(!watch.expired(t, JoinSignal::NoSsid));
  // A flicker to another status does not restart the count.
  JoinWatch flicker(0, 12000);
  CHECK(!flicker.expired(2500, JoinSignal::NoSsid));
  CHECK(!flicker.expired(4000, JoinSignal::Other));
  CHECK(!flicker.expired(6000, JoinSignal::Other));
  CHECK(flicker.expired(6500, JoinSignal::Other));
}

static std::string readFile(const char* path) {
  std::ifstream in(path);
  std::stringstream ss;
  ss << in.rdbuf();
  return ss.str();
}

// The real server reply from the fixture goes through the whole round trip.
static void testServerReply() {
  SyncResponse reply;
  CHECK(parseSyncResponse(readFile(FIXTURE_PATH), reply));
  CHECK_EQ(reply.commands.size(), count(9));

  Inbox inbox;
  inbox.addCommands(reply.commands);
  inbox.addCommands(reply.commands);  // the next reply repeats them
  CHECK_EQ(takeAll(inbox),
           "cmd-wifi,cmd-profiles,cmd-start,cmd-hotspot,cmd-bt,cmd-ring,cmd-dismiss,cmd-lcd,cmd-ota");

  for (const Command& c : reply.commands) inbox.ack(c.id);
  Outgoing sent = inbox.outgoing();
  CHECK_EQ(sent.acks.size(), count(9));
  inbox.confirm(sent);

  inbox.addCommands(reply.commands);  // the server never saw the acks
  CHECK_EQ(takeAll(inbox), "");
  CHECK_EQ(inbox.outgoing().acks.size(), count(9));
}

// The inbox against a small model of server/device.ts (a queue, acks remove, at most 10 commands per reply) while
// requests and replies get lost. Every command must run exactly once, every ack must arrive, events keep their order.
static void testLossyServerLoop() {
  Inbox inbox;
  std::vector<std::string> server;  // command ids the server still holds, oldest first
  std::vector<std::string> heardEvents;
  std::vector<std::string> sentEvents;
  std::vector<std::string> working;  // taken by the app, not acked yet
  std::map<std::string, int> ran;
  std::mt19937 rng(2024);
  int made = 0;

  for (int round = 0; round < 1600; round++) {
    const bool flaky = round < 1200;
    if (flaky && round % 4 == 0) server.push_back("c" + std::to_string(made++));

    const Outgoing sent = inbox.outgoing();  // the request is built, now it is on its way

    // Meanwhile the app goes on: it reports an event, takes up to four commands and finishes them a little later.
    if (flaky && round % 40 == 0) {
      sentEvents.push_back("E" + std::to_string(sentEvents.size()));
      inbox.addEvent(sentEvents.back());
    }
    Command c;
    for (int i = 0; i < 4 && inbox.takeCommand(c); i++) {
      ran[c.id]++;
      working.push_back(c.id);
    }
    if (!working.empty() && (!flaky || rng() % 2 == 0)) {
      inbox.ack(working.front());
      working.erase(working.begin());
    }

    if (flaky && rng() % 5 == 0) continue;  // the request never arrived
    for (const std::string& id : sent.acks) {
      for (size_t i = 0; i < server.size(); i++) {
        if (server[i] == id) {
          server.erase(server.begin() + static_cast<long>(i));
          break;
        }
      }
    }
    if (!sent.event.empty()) heardEvents.push_back(sent.event);
    std::vector<Command> reply;
    for (size_t i = 0; i < server.size() && i < 10; i++) reply.push_back(command(server[i]));
    if (flaky && rng() % 5 == 0) continue;  // the reply got lost
    inbox.confirm(sent);
    inbox.addCommands(reply);
  }

  CHECK_EQ(ran.size(), static_cast<size_t>(made));
  for (const auto& entry : ran) CHECK_EQ(entry.second, 1);
  CHECK(working.empty());
  CHECK(server.empty());
  CHECK(!inbox.hasMoreToSend());
  std::vector<std::string> heard;  // a lost reply makes the same event arrive twice in a row
  for (const std::string& event : heardEvents) {
    if (heard.empty() || heard.back() != event) heard.push_back(event);
  }
  CHECK(heard == sentEvents);
}

int main() {
  testHandedOutOnce();
  testResendBeforeAck();
  testResendAfterAck();
  testAcksSurviveUntilConfirmed();
  testAckForUnknownId();
  testAckLimit();
  testEventsOrdered();
  testEventsCapped();
  testConfirmKeepsDroppedEventsApart();
  testEventDetailTravelsWithItsEvent();
  testHandledMemoryCapped();
  testPendingAckBlocksForgottenId();
  testQueueCapped();
  testEmptyIds();
  testBackoff();
  testWifiProfileLimits();
  testRedirectCodes();
  testJoinWatchNotInRange();
  testJoinWatchKeepsFullTime();
  testJoinWatchStaleStatus();
  testServerReply();
  testLossyServerLoop();

  if (g_failures == 0) {
    std::cout << "All " << g_checks << " checks passed.\n";
    return 0;
  }
  std::cerr << g_failures << " of " << g_checks << " checks failed.\n";
  return 1;
}
