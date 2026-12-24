// A TCP connection that delivers what the test scripted (see test_ota_download.cpp).
#pragma once

#include <Arduino.h>

class NetworkClient {
 public:
  virtual ~NetworkClient() = default;
  int available();
  bool connected();
  size_t readBytes(uint8_t* buffer, size_t length);
};
