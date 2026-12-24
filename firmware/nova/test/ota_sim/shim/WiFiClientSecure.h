#pragma once

#include <WiFi.h>

class WiFiClientSecure : public WiFiClient {
 public:
  void useBuiltinCACertBundle();
  void setHandshakeTimeout(unsigned long seconds);
};
