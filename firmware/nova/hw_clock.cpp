#include "hw_clock.h"

#include <sys/time.h>
#include <time.h>

#include <atomic>
#include <cstring>
#include <mutex>
#include <set>
#include <string>

namespace nclock {
namespace {

const time_t kFirstValidSeconds = 1704067200;  // 2024-01-01 UTC, an earlier date means the clock was never set
const int64_t kFirstValidMillis = 1704067200000LL;
const int kOffsetMin = -720, kOffsetMax = 840;  // UTC-12:00 to UTC+14:00
const size_t kMaxServerNameLength = 64;  // the Nova Hub server never sends a longer one
const char* const kDefaultServer = "pool.ntp.org";

std::atomic<int> currentOffset{0};  // minutes east of UTC
bool offsetApplied = false;        // false until the TZ variable was set once, guarded by changeMutex
std::mutex changeMutex;            // the offset, the TZ variable and the SNTP setup change together

// lwIP keeps the pointer to a server name instead of a copy, so every name must stay alive for good.
const char* keepName(const char* name) {
  static std::set<std::string> names;
  return names.insert(name).first->c_str();
}

}  // namespace

void setUtcOffsetMinutes(int minutes) {
  minutes = minutes < kOffsetMin ? kOffsetMin : (minutes > kOffsetMax ? kOffsetMax : minutes);
  std::lock_guard<std::mutex> lock(changeMutex);
  // The same offset arrives with every snapshot, so only touch the TZ variable when it changed.
  if (offsetApplied && minutes == currentOffset) return;
  currentOffset = minutes;
  setenv("TZ", nova::posixTzFromOffset(minutes).c_str(), 1);
  tzset();
  offsetApplied = true;
}

int utcOffsetMinutes() { return currentOffset; }

void startNtp(const char* server) {
  const bool usable = server != nullptr && server[0] != '\0' && strlen(server) <= kMaxServerNameLength;
  std::lock_guard<std::mutex> lock(changeMutex);
  const char* name = keepName(usable ? server : kDefaultServer);
  const std::string tz = nova::posixTzFromOffset(currentOffset);
  configTzTime(tz.c_str(), name, "time.google.com", "time.cloudflare.com");
  offsetApplied = true;  // configTzTime sets the TZ variable too
  Serial.printf("[clock] internet time started, server %s\n", name);
}

bool valid() { return time(nullptr) > kFirstValidSeconds; }

bool now(nova::ClockTime& out) {
  const time_t seconds = time(nullptr);
  if (seconds <= kFirstValidSeconds) return false;
  tm local;
  localtime_r(&seconds, &local);
  out.year = local.tm_year + 1900;
  out.month = local.tm_mon + 1;
  out.day = local.tm_mday;
  out.hour = local.tm_hour;
  out.minute = local.tm_min;
  out.second = local.tm_sec;
  return true;
}

int64_t epochSeconds() {
  const time_t seconds = time(nullptr);
  return seconds > kFirstValidSeconds ? static_cast<int64_t>(seconds) : 0;
}

void setFromServerMs(int64_t unixMs) {
  if (valid() || unixMs <= kFirstValidMillis) return;
  timeval tv;
  tv.tv_sec = static_cast<time_t>(unixMs / 1000);
  tv.tv_usec = static_cast<suseconds_t>(unixMs % 1000) * 1000;
  settimeofday(&tv, nullptr);
  Serial.println("[clock] time taken from the server");
}

}  // namespace nclock
