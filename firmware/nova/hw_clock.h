// The Nova's clock: time zone, internet time (SNTP) and the local time as a nova::ClockTime.
#pragma once

#include <Arduino.h>

#include "nova_core.h"

namespace nclock {

// Fixed offset from UTC in minutes (+330 for India). Call again whenever the server reports a new one.
void setUtcOffsetMinutes(int minutes);
int utcOffsetMinutes();

// Starts internet time. Call after Wi-Fi connects. An empty server name means "pool.ntp.org".
void startNtp(const char* server);

// True once the system clock holds a real date (from SNTP or setFromServerMs).
bool valid();

// Local wall-clock time. Returns false while !valid().
bool now(nova::ClockTime& out);

// Seconds since 1970 (UTC). 0 while !valid().
int64_t epochSeconds();

// Takes the server's clock when internet time has not arrived yet. Ignored once valid().
void setFromServerMs(int64_t unixMs);

}  // namespace nclock
