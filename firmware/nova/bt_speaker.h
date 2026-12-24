// Bluetooth speaker mode: the phone plays audio through the Nova's amplifier.
// Built only when NOVA_BT_SPEAKER is 1 in config.h. Otherwise begin() returns false and nothing else happens.
#pragma once

#include <Arduino.h>

class BtSpeaker {
 public:
  // Wi-Fi must already be off and Audio::release(true) called. Returns false if it could not start.
  bool begin(const char* deviceName);
  void end();
  bool active() const { return active_; }
  // A phone is connected and can play audio.
  bool connected() const;

 private:
  bool active_ = false;
  // The owner of bt_speaker.cpp adds more private members here.
};
