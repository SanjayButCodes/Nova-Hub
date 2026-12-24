// Host stand-in for the Arduino core, just enough for ota.cpp (see test/ota_sim/run.sh).
#pragma once

#include <algorithm>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>

#include <freertos/FreeRTOS.h>

uint32_t millis();
void delay(uint32_t ms);

struct FakeSerial {
  void printf(const char* format, ...) __attribute__((format(printf, 2, 3))) {
    va_list args;
    va_start(args, format);
    va_end(args);
  }
  void println(const char*) {}
};
extern FakeSerial Serial;

class String {
 public:
  String() = default;
  String(const char* text) : text_(text) {}
  String operator+(const char* more) const { return String((text_ + more).c_str()); }
  const char* c_str() const { return text_.c_str(); }

 private:
  std::string text_;
};
