// Animations for the 16x2 display. Pure logic, so it is tested on a computer (test/test_anim.cpp).
//
// The Ui (nova_ui.h) decides what is on the screen. The Animator adds three things on top, without
// changing that text:
//   - transitions when the screen changes: pages slide, items and briefing lines wipe, notices open from
//     the middle, an alarm blinks in;
//   - small icons in free cells: weather (day/night), Wi-Fi bars, bell, check, flame, calendar, hotspot
//     waves, Bluetooth, a smooth progress bar for the timer;
//   - life: a blinking clock colon, a swinging alarm bell, the dots of "SYNCING...", a celebration when a
//     timer phase ends, a plane that crosses Home about once a minute (only over blank cells).
// The display has 8 custom characters (codes 1-7 are used here, 0 cannot be written in a C string),
// so every frame lists the pictures it needs and Lcd::setGlyph() loads them.
//
// How to use it:
//   Animator anim;                                   // one for the whole firmware; anim.reset() starts over
//   UiFrame f = ui.render(view, nowMs);              // the text
//   AnimFrame a = anim.compose(f, view, nowMs);      // call with EVERY frame, also when nothing changed
//   for n in 1..7 with (a.used >> n) & 1: lcd.setGlyph(n, a.glyph[n].rows)   // setGlyph skips unchanged glyphs
//   draw a.top and a.bottom (16 characters each; the bytes 1-7 are the custom characters)
//   call compose again after a.nextMs at the latest (a.busy: a transition runs, expect ~50-70 ms)
//   Start-up: for the first seconds draw anim.splash(elapsedMs, totalMs, "NOVA HUB") instead.
// Fill the UiView completely every frame: clock, wifiConnected, rssi, online, snapshot, the pomodoro
// fields (the celebration notices a running timer that stopped on the other phase) and the bt fields.
// Everything is a function of the arguments and the Animator's own state, so equal calls give equal frames.
#pragma once

#include <cstdint>
#include <string>

#include "nova_ui.h"

namespace nova {

constexpr int kGlyphSlots = 8;

struct Glyph {
  uint8_t rows[8] = {};  // 5 pixels per row, the leftmost pixel is bit 4
};

struct AnimFrame {
  std::string top, bottom;   // 16 characters each; the codes 1-7 are custom characters
  Glyph glyph[kGlyphSlots];  // what each custom character looks like in this frame
  uint8_t used = 0;          // bit n: glyph[n] is drawn by this frame
  bool busy = false;         // something short-lived runs (transition, celebration, plane, start-up): draw again soon
  uint16_t nextMs = 1000;    // draw again after this long at the latest: short while an icon moves, 1000 when still
};

class Animator {
 public:
  void reset();

  // The frame to draw now. Call it with every UiFrame, also when nothing changed.
  AnimFrame compose(const UiFrame& frame, const UiView& view, uint32_t nowMs);

  // Start-up animation: a plane flies over the title and reveals it while a bar fills.
  // busy is true until elapsedMs reaches totalMs.
  AnimFrame splash(uint32_t elapsedMs, uint32_t totalMs, const std::string& title) const;

 private:
  enum class Effect : uint8_t { None, Slide, Wipe, Iris, Blink };

  void beginEffect(const UiFrame& frame, uint32_t nowMs);
  void applyEffect(AnimFrame& frame, uint32_t elapsedMs) const;
  void watchTimer(const UiFrame& frame, const UiView& view, uint32_t nowMs);

  bool haveLast_ = false;
  uint32_t lastScreen_ = 0;
  UiMode lastMode_ = UiMode::Normal;
  Page lastPage_ = Page::Home;
  std::string lastTop_, lastBottom_;  // the plain text of the previous frame, 16 characters each

  Effect effect_ = Effect::None;
  uint32_t effectSinceMs_ = 0;
  int effectDirection_ = 1;
  std::string fromTop_, fromBottom_;  // what the transition starts from

  // Timer celebration
  bool lastRunning_ = false;
  Pomodoro::Phase lastTimerPhase_ = Pomodoro::Phase::Focus;
  int lastRemaining_ = 0;
  bool celebrating_ = false;
  bool celebrateFocus_ = true;  // the phase that just ended
  uint32_t celebrateSinceMs_ = 0;
};

}  // namespace nova
