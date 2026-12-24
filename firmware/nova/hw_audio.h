// Plays the alarm sounds on a MAX98357A amplifier (I2S) or a passive buzzer, in a task of its own
// so that network requests and the display never make the sound stutter.
#pragma once

#include <Arduino.h>

#include "nova_core.h"

class Audio {
 public:
  void begin();
  // Rings (and repeats) until stop() is called.
  void playAlarm(nova::Tone tone, int rampSeconds, int volumePct);
  void playOnce(nova::Tone tone, int volumePct);
  void stop();
  bool playing() const;
  // Hands the sound pins to the Bluetooth speaker (true) or takes them back (false). Sounds asked for in between are dropped.
  void release(bool released);

 private:
  struct Request {
    uint32_t generation = 0;
    bool stop = true;
    bool loop = false;
    nova::Tone tone = nova::Tone::Chime;
    int ramp = 0;
    int volume = 80;
  };

  static void taskEntry(void* self);
  void run();
  void submit(const Request& request);
  Request current();
  uint32_t skipRequestsWhileReleased(uint32_t seen);

  Request request_;
  SemaphoreHandle_t mutex_ = nullptr;
  volatile bool playing_ = false;
  volatile bool released_ = false;
  volatile bool pinsInUse_ = false;  // the task has the I2S driver open
};
