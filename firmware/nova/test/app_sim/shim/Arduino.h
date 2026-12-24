// Host stand-in for the Arduino core, just enough for the Nova headers.
#pragma once

#include <algorithm>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>

typedef void* SemaphoreHandle_t;

#define INPUT_PULLUP 2
#define LOW 0
#define HIGH 1

uint32_t millis();
void delay(uint32_t ms);
void delayMicroseconds(uint32_t us);
void pinMode(uint8_t pin, uint8_t mode);
int digitalRead(uint8_t pin);

struct FakeSerial {
  void begin(unsigned long) {}
  void printf(const char* format, ...) __attribute__((format(printf, 2, 3)));
  void println(const char* text);
  void println() {}
};
extern FakeSerial Serial;

struct FakeEsp {
  void restart();
};
extern FakeEsp ESP;
