// What the two display rows show. Pure logic, so it is tested on a computer (test/test_ui.cpp).
#pragma once

#include <cstdint>
#include <string>

#include "nova_core.h"

namespace nova {

enum class Page : uint8_t { Home, Schedule, Weather, Tasks, Habits, Timer, Alarm, Brief, Status };

enum class UiMode : uint8_t {
  Normal,     // pages, which rotate by themselves when nobody touches a button
  Ringing,    // an alarm is ringing
  Hotspot,    // the setup hotspot is on
  Bluetooth,  // Bluetooth speaker mode
  Notice,     // a short message in the middle of normal use, e.g. "SYNCING..."
};

struct UiView {
  UiMode mode = UiMode::Normal;
  const Snapshot* snapshot = nullptr;  // null until the first sync
  ClockTime now;
  bool clockValid = false;
  bool online = false;                 // the server answered recently

  // Status page
  bool wifiConnected = false;
  std::string ssid, ip;
  int rssi = 0;
  int secondsSinceSync = -1;           // -1 = never
  bool authFailed = false;
  std::string lastError;               // short text such as "NO SERVER", empty when fine

  // Timer
  Pomodoro::Phase pomodoroPhase = Pomodoro::Phase::Focus;
  bool pomodoroRunning = false;
  bool pomodoroInProgress = false;
  int pomodoroRemaining = 0;
  int pomodoroTotal = 0;               // seconds of the whole phase, for the progress bar

  // Ringing
  std::string ringLabel;

  // Hotspot
  std::string hotspotSsid, hotspotPassword;

  // Bluetooth
  bool btAvailable = true;             // false when the firmware was built without NOVA_BT_SPEAKER
  bool btConnected = false;
  std::string btName;

  // Notice
  std::string noticeTop, noticeBottom;
};

struct UiFrame {
  std::string top, bottom;  // at most 16 characters each, ready for the display

  // What the frame belongs to, for the animations (nova_anim.h).
  UiMode mode = UiMode::Normal;
  Page page = Page::Home;
  int part = 0;       // Weather and Status: which part
  uint32_t screen = 0;  // another value whenever another screen appears: page, item, part, briefing page, a mode's text
  int direction = 1;  // -1 right after "previous page", otherwise 1
};

class Ui {
 public:
  void reset(uint32_t nowMs);
  // The user pressed something: the pages stop rotating by themselves for a while.
  void touch(uint32_t nowMs);
  void nextPage(uint32_t nowMs);
  void previousPage(uint32_t nowMs);
  // Next item on the Schedule, Tasks and Habits pages; the other part of the Weather and Status pages.
  void nextItem(uint32_t nowMs);
  void gotoPage(Page page, uint32_t nowMs);
  Page page() const { return page_; }
  // Shows the briefing from the start, two lines at a time, then returns to the Home page.
  void startBriefing(uint32_t nowMs);
  bool briefingActive() const { return briefingActive_; }
  UiFrame render(const UiView& view, uint32_t nowMs);

 private:
  void showPage(Page page, uint32_t nowMs);
  void followMode(UiMode mode, uint32_t nowMs);
  uint32_t pageTimeMs(const UiView& view) const;
  void rotateByItself(const UiView& view, uint32_t nowMs);
  Lines normalLines(const UiView& view, uint32_t nowMs);
  Lines pageLines(const UiView& view, const ScreenContext& ctx, uint32_t nowMs);
  Lines briefingLines(const ScreenContext& ctx, uint32_t nowMs);
  std::string scrollBottom(const std::string& text, uint32_t nowMs);

  Page page_ = Page::Home;
  bool briefingActive_ = false;
  size_t item_ = 0;              // Schedule, Tasks, Habits: which item
  int part_ = 0;                 // Weather, Status: which part
  int direction_ = 1;            // which way the last page change went
  size_t briefIndex_ = 0;        // Brief: which two lines are showing
  uint32_t lastTouchMs_ = 0;
  uint32_t pageSinceMs_ = 0;     // the auto rotation waits for pageTimeMs() from here
  uint32_t briefingStartMs_ = 0;
  UiMode shownMode_ = UiMode::Normal;
  uint32_t modeSinceMs_ = 0;     // Ringing, Hotspot and Bluetooth switch their screens counting from here
  std::string marqueeText_;      // bottom row of the last frame
  uint32_t marqueeSinceMs_ = 0;  // when that text appeared
};

}  // namespace nova
