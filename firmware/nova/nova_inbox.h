// What the Nova keeps between two server replies: commands to hand out, acks and events to send back.
// Pure C++ (no Arduino), so test/test_inbox.cpp can check it on a computer.
#pragma once

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

#include "nova_json.h"

namespace nova {

// What one sync request takes out of the inbox.
struct Outgoing {
  std::string event;         // empty when there is no event to report
  std::string eventDetail;   // goes with the event (the reason of FIRMWARE_UPDATE_FAILED), often empty
  uint32_t eventNumber = 0;  // names `event`, so confirm() removes exactly that one
  std::vector<std::string> acks;
};

class Inbox {
 public:
  static constexpr size_t kMaxQueued = 32;      // commands waiting for takeCommand()
  static constexpr size_t kMaxHandledIds = 32;  // ids remembered after they were handed out
  static constexpr size_t kMaxEvents = 8;       // the oldest is dropped beyond this
  static constexpr size_t kMaxAcksPerSync = 20;

  // The commands of one server reply. The server repeats a command until its id is acked, so an id
  // that is already known is not queued again, and one that was acked already is acked once more.
  void addCommands(const std::vector<Command>& commands);
  // The oldest command that was not handed out yet.
  bool takeCommand(Command& out);
  // The app is done with this command. The ack is kept until a sync that carried it worked.
  void ack(const std::string& id);
  void addEvent(const std::string& event, const std::string& detail = std::string());

  // The oldest event and up to kMaxAcksPerSync acks. Nothing is removed yet.
  Outgoing outgoing() const;
  // The server answered the request that carried `sent`: forget those acks and that event.
  void confirm(const Outgoing& sent);
  bool hasMoreToSend() const { return !events_.empty() || !acks_.empty(); }

  size_t queuedCount() const { return queue_.size(); }
  size_t ackCount() const { return acks_.size(); }
  size_t eventCount() const { return events_.size(); }

 private:
  struct Handled {
    std::string id;
    bool acked = false;  // false while the app is still working on it
  };
  struct PendingEvent {
    uint32_t number = 0;
    std::string text;
    std::string detail;
  };

  Handled* findHandled(const std::string& id);
  bool isQueued(const std::string& id) const;
  void remember(const std::string& id, bool acked);
  void addAck(const std::string& id);
  bool hasAck(const std::string& id) const;

  std::vector<Command> queue_;    // oldest first
  std::vector<Handled> handled_;  // oldest first
  std::vector<std::string> acks_;
  std::vector<PendingEvent> events_;
  uint32_t nextEventNumber_ = 1;
};

// Seconds to wait after the n-th failure in a row: 5, 10, 20, then 30. Zero failures wait nothing.
int backoffSeconds(int failures);

// What WiFi.begin() accepts. A profile outside these limits would only cost a full wait for nothing.
constexpr size_t kMaxSsidBytes = 32;
constexpr size_t kMaxWifiPasswordBytes = 64;
bool wifiProfileUsable(const WifiProfile& profile);

// An HTTP 3xx answer: the server wants another address, usually https instead of http.
bool isHttpRedirect(int code);

// What the Wi-Fi driver said about the network we are joining.
enum class JoinSignal {
  Other,    // still trying, or no news
  NoSsid,   // the network was not found (WL_NO_SSID_AVAIL)
  Refused,  // the network was found but did not let us in, e.g. a wrong password (WL_CONNECT_FAILED)
};

// Decides when to stop waiting for one network. A network that is not in range is given up after a few
// seconds; one that answered (wrong password) keeps the full time.
class JoinWatch {
 public:
  // The driver may still show NoSsid from the attempt before, so NoSsid counts only from this time on.
  static constexpr uint32_t kNoSsidIgnoreMs = 2000;
  static constexpr uint32_t kNoSsidGiveUpMs = 4000;

  JoinWatch(uint32_t startMs, uint32_t timeoutMs) : start_(startMs), timeout_(timeoutMs) {}
  // Call about every 100 ms with the current signal. True means: stop waiting.
  bool expired(uint32_t nowMs, JoinSignal signal);

 private:
  uint32_t start_;
  uint32_t timeout_;
  bool refused_ = false;
  bool noSsidSeen_ = false;
  uint32_t noSsidSince_ = 0;  // milliseconds after start_
};

}  // namespace nova
