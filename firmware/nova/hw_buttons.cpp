#include "hw_buttons.h"

#include "config.h"

static const uint32_t kDebounceMs = 25;

void Buttons::begin() {
  const uint8_t pins[3] = {PIN_BTN_A, PIN_BTN_B, PIN_BTN_C};
  for (int i = 0; i < 3; i++) {
    state_[i].pin = pins[i];
    pinMode(pins[i], pins[i] >= 34 ? INPUT : INPUT_PULLUP);  // GPIO34 to 39 have no internal pull-up
  }
  delay(2);  // the pull-ups need a moment before the first read

  // A button that is already held now (C at power-up, to open the hotspot) must not fire when it is released.
  const uint32_t now = millis();
  for (int i = 0; i < 3; i++) {
    State& s = state_[i];
    const bool held = digitalRead(s.pin) == LOW;
    s.lastRaw = held;
    s.down = held;
    s.downSinceMs = now;
    s.longSent = held;
    s.veryLongSent = held;
  }
  head_ = tail_ = 0;
  lastActivity_ = now;
}

bool Buttons::isDown(Button button) const {
  return digitalRead(state_[static_cast<int>(button)].pin) == LOW;
}

void Buttons::push(Button button, Press press) {
  const uint8_t next = (head_ + 1) % 8;
  if (next == tail_) return;  // queue full, drop the newest
  queue_[head_] = {button, press};
  head_ = next;
}

bool Buttons::poll(ButtonEvent& event) {
  const uint32_t now = millis();

  for (int i = 0; i < 3; i++) {
    State& s = state_[i];
    const Button button = static_cast<Button>(i);
    const bool raw = digitalRead(s.pin) == LOW;

    if (raw != s.lastRaw) {
      s.lastRaw = raw;
      s.rawChangedMs = now;
    } else if (raw != s.down && static_cast<uint32_t>(now - s.rawChangedMs) >= kDebounceMs) {
      s.down = raw;
      lastActivity_ = now;
      if (raw) {
        s.downSinceMs = now;
        s.longSent = false;
        s.veryLongSent = false;
      } else if (!s.longSent) {
        push(button, Press::Short);
      }
    }

    if (s.down) {
      const uint32_t held = now - s.downSinceMs;
      if (!s.longSent && held >= NOVA_LONG_PRESS_MS) {
        s.longSent = true;
        push(button, Press::Long);
      }
      if (!s.veryLongSent && held >= NOVA_VERY_LONG_PRESS_MS) {
        s.veryLongSent = true;
        push(button, Press::VeryLong);
      }
      lastActivity_ = now;
    }
  }

  if (tail_ == head_) return false;
  event = queue_[tail_];
  tail_ = (tail_ + 1) % 8;
  return true;
}
