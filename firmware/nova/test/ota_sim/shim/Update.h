#pragma once

#include <Arduino.h>

#define UPDATE_ERROR_OK 0
#define UPDATE_ERROR_WRITE 1
#define UPDATE_ERROR_SPACE 4
#define UPDATE_ERROR_SIZE 5
#define UPDATE_ERROR_MAGIC_BYTE 8
#define UPDATE_ERROR_NO_PARTITION 10

class UpdateClass {
 public:
  bool begin(size_t size);
  size_t write(uint8_t* data, size_t length);
  bool end(bool evenIfRemaining = false);
  void abort();
  uint8_t getError();
};
extern UpdateClass Update;
