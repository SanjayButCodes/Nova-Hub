// Three push buttons with debouncing and short / long / very long presses.
#pragma once

#include <Arduino.h>

enum class Button : uint8_t { A = 0, B = 1, C = 2 };
enum class Press : uint8_t { Short, Long, VeryLong };

struct ButtonEvent {
  Button button;
  Press press;
};

class Buttons {
 public:
  // A button that is already held down at this moment (button C at power-up) gives no event until it has been released.
  void begin();
  // Call on every pass of loop(). Returns true when there is an event to handle.
  bool poll(ButtonEvent& event);
  bool isDown(Button button) const;
  // Time of the last press or release, for the idle dimming.
  uint32_t lastActivityMs() const { return lastActivity_; }

 private:
  struct State {
    uint8_t pin = 0;
    bool down = false;       // debounced state
    bool lastRaw = false;
    uint32_t rawChangedMs = 0;
    uint32_t downSinceMs = 0;
    bool longSent = false;
    bool veryLongSent = false;
  };

  void push(Button button, Press press);

  State state_[3];
  ButtonEvent queue_[8];
  uint8_t head_ = 0, tail_ = 0;
  uint32_t lastActivity_ = 0;
};
