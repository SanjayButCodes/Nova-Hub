#include "nova_inbox.h"

#include <algorithm>

namespace nova {

Inbox::Handled* Inbox::findHandled(const std::string& id) {
  for (Handled& handled : handled_) {
    if (handled.id == id) return &handled;
  }
  return nullptr;
}

bool Inbox::isQueued(const std::string& id) const {
  for (const Command& command : queue_) {
    if (command.id == id) return true;
  }
  return false;
}

void Inbox::remember(const std::string& id, bool acked) {
  Handled handled;
  handled.id = id;
  handled.acked = acked;
  handled_.push_back(handled);
  if (handled_.size() > kMaxHandledIds) handled_.erase(handled_.begin());
}

void Inbox::addAck(const std::string& id) {
  if (!hasAck(id)) acks_.push_back(id);
}

bool Inbox::hasAck(const std::string& id) const { return std::find(acks_.begin(), acks_.end(), id) != acks_.end(); }

void Inbox::addCommands(const std::vector<Command>& commands) {
  for (const Command& command : commands) {
    if (command.id.empty()) continue;
    Handled* handled = findHandled(command.id);
    if (handled) {
      // The server repeats it because it never got our ack.
      if (handled->acked) addAck(command.id);
      continue;
    }
    // An ack that waits to be sent is as good as a remembered id, even when the memory has forgotten it.
    if (hasAck(command.id)) continue;
    // A full queue drops the command; the server sends it again later.
    if (isQueued(command.id) || queue_.size() >= kMaxQueued) continue;
    queue_.push_back(command);
  }
}

bool Inbox::takeCommand(Command& out) {
  if (queue_.empty()) return false;
  out = queue_.front();
  queue_.erase(queue_.begin());
  remember(out.id, false);
  return true;
}

void Inbox::ack(const std::string& id) {
  if (id.empty()) return;
  Handled* handled = findHandled(id);
  if (handled) {
    handled->acked = true;
  } else {
    remember(id, true);
  }
  addAck(id);
}

void Inbox::addEvent(const std::string& event, const std::string& detail) {
  if (event.empty()) return;
  PendingEvent pending;
  pending.number = nextEventNumber_++;
  pending.text = event;
  pending.detail = detail;
  events_.push_back(pending);
  if (events_.size() > kMaxEvents) events_.erase(events_.begin());
}

Outgoing Inbox::outgoing() const {
  Outgoing out;
  if (!events_.empty()) {
    out.event = events_.front().text;
    out.eventDetail = events_.front().detail;
    out.eventNumber = events_.front().number;
  }
  const size_t count = std::min(acks_.size(), kMaxAcksPerSync);
  for (size_t i = 0; i < count; i++) out.acks.push_back(acks_[i]);
  return out;
}

void Inbox::confirm(const Outgoing& sent) {
  for (const std::string& id : sent.acks) {
    acks_.erase(std::remove(acks_.begin(), acks_.end(), id), acks_.end());
  }
  // The event may have been dropped meanwhile, then the front is a newer one and stays.
  if (sent.eventNumber != 0 && !events_.empty() && events_.front().number == sent.eventNumber) {
    events_.erase(events_.begin());
  }
}

int backoffSeconds(int failures) {
  if (failures <= 0) return 0;
  if (failures == 1) return 5;
  if (failures == 2) return 10;
  if (failures == 3) return 20;
  return 30;
}

bool wifiProfileUsable(const WifiProfile& profile) {
  return !profile.ssid.empty() && profile.ssid.size() <= kMaxSsidBytes &&
         profile.password.size() <= kMaxWifiPasswordBytes;
}

bool isHttpRedirect(int code) { return code >= 300 && code < 400; }

bool JoinWatch::expired(uint32_t nowMs, JoinSignal signal) {
  const uint32_t elapsed = nowMs - start_;  // also right across the millis() wrap
  if (elapsed >= timeout_) return true;

  if (signal == JoinSignal::Refused) {
    refused_ = true;
    noSsidSeen_ = false;
  } else if (signal == JoinSignal::NoSsid && !noSsidSeen_) {
    noSsidSeen_ = true;
    noSsidSince_ = std::max(elapsed, kNoSsidIgnoreMs);
  }
  // Between two retries the driver may show something else for a moment: that does not restart the count.
  return !refused_ && noSsidSeen_ && elapsed >= noSsidSince_ + kNoSsidGiveUpMs;
}

}  // namespace nova
