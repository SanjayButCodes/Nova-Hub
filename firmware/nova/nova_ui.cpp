// What the two display rows show. The page texts come from nova_core; this file chooses the page,
// rotates it, scrolls long text and builds the Status, Ringing, Hotspot and Bluetooth screens.
#include "nova_ui.h"

#include <algorithm>
#include <vector>

#include "config.h"

namespace nova {

namespace {

constexpr size_t kRowWidth = 16;
constexpr uint32_t kAutoStartMs = NOVA_AUTO_START_MS;
constexpr uint32_t kAutoPageMs = NOVA_PAGE_AUTO_MS;
constexpr uint32_t kBriefPageMs = 3200;
constexpr uint32_t kMarqueeWaitMs = 1200;
constexpr uint32_t kMarqueeStepMs = 350;
constexpr uint32_t kRingSwitchMs = 2000;
constexpr uint32_t kScreenSwitchMs = 3000;  // Hotspot and Bluetooth screens
constexpr int kPageCount = static_cast<int>(Page::Status) + 1;
constexpr int kWeatherParts = 2;
constexpr int kStatusParts = 3;
constexpr uint32_t kFutureSlackMs = 1000;

// Milliseconds since `thenMs`, also across the millis() wrap. A time slightly ahead of `nowMs`
// (a press read from millis() just after the frame time was taken) counts as 0, not as 49 days.
uint32_t since(uint32_t nowMs, uint32_t thenMs) {
  const uint32_t elapsed = nowMs - thenMs;
  return elapsed > 0u - kFutureSlackMs ? 0u : elapsed;
}

ScreenContext makeContext(const UiView& view) {
  ScreenContext ctx;
  ctx.snap = view.snapshot;
  ctx.now = view.now;
  ctx.clockValid = view.clockValid;
  ctx.online = view.online;
  ctx.pomodoroRemaining = view.pomodoroRemaining;
  ctx.pomodoroInProgress = view.pomodoroInProgress;
  ctx.pomodoroRunning = view.pomodoroRunning;
  ctx.pomodoroPhase = view.pomodoroPhase;
  return ctx;
}

// Cuts to one row and keeps the spaces, so right-aligned text (the timer, "2/4") stays aligned.
std::string topRow(const std::string& text) {
  std::string row = text.substr(0, kRowWidth);
  for (char& c : row) {
    const unsigned char u = static_cast<unsigned char>(c);
    if (u < 0x20 || u > 0x7E) c = ' ';
  }
  return row;
}

// ---- Status page ----------------------------------------------------------------

Lines wifiPart(const UiView& view) {
  if (!view.wifiConnected) return {"WIFI OFFLINE", "NOT CONNECTED"};
  const std::string address = view.ip.empty() ? "NOT CONNECTED" : view.ip;
  return {fit16("WIFI " + view.ssid), address};
}

std::string syncAgeText(int seconds) {
  if (seconds < 0) return "NEVER SYNCED";
  if (seconds < 60) return "SYNC " + std::to_string(seconds) + "S AGO";
  if (seconds < 60 * 60) return "SYNC " + std::to_string(seconds / 60) + "M AGO";
  if (seconds < 24 * 60 * 60) return "SYNC " + std::to_string(seconds / (60 * 60)) + "H AGO";
  return "SYNC " + std::to_string(seconds / (24 * 60 * 60)) + "D AGO";
}

Lines serverPart(const UiView& view) {
  std::string top = "NO SERVER";
  const std::string error = fit16(view.lastError);
  if (view.online) top = "SERVER OK";
  else if (view.authFailed) top = "BAD TOKEN";
  else if (!error.empty()) top = error;
  return {top, syncAgeText(view.secondsSinceSync)};
}

Lines versionPart(const UiView& view) {
  const std::string signal = view.wifiConnected ? "WIFI " + std::to_string(view.rssi) + " DBM" : "NO WIFI";
  return {std::string("NOVA HUB V") + NOVA_FIRMWARE_VERSION, signal};
}

Lines statusLines(const UiView& view, int part) {
  if (part == 1) return serverPart(view);
  if (part == 2) return versionPart(view);
  return wifiPart(view);
}

// ---- Ringing, Hotspot and Bluetooth ---------------------------------------------

// How long a bottom row needs to slide past once: the wait, then one step for every character.
uint32_t slideTimeMs(const std::string& bottom) {
  const size_t length = cleanText(bottom).size();
  if (length <= kRowWidth) return 0;
  return kMarqueeWaitMs + static_cast<uint32_t>(length) * kMarqueeStepMs;
}

// Screens take turns for turnMs each, but one with sliding text stays until the text has gone past once.
size_t currentScreen(const std::vector<Lines>& screens, uint32_t turnMs, uint32_t sinceModeMs) {
  uint32_t cycleMs = 0;
  for (const Lines& screen : screens) cycleMs += std::max(turnMs, slideTimeMs(screen.bottom));

  uint32_t leftMs = sinceModeMs % cycleMs;
  for (size_t i = 0; i < screens.size(); i++) {
    const uint32_t stayMs = std::max(turnMs, slideTimeMs(screens[i].bottom));
    if (leftMs < stayMs) return i;
    leftMs -= stayMs;
  }
  return 0;
}

Lines ringingLines(const UiView& view, uint32_t sinceModeMs) {
  const std::string label = cleanText(view.ringLabel).empty() ? "ALARM" : view.ringLabel;
  const std::vector<Lines> screens = {{"*** WAKE UP! ***", label}, {"*** WAKE UP! ***", "A:BRIEF B:SNOOZE"}};
  return screens[currentScreen(screens, kRingSwitchMs, sinceModeMs)];
}

Lines hotspotLines(const UiView& view, uint32_t sinceModeMs) {
  const std::string password = view.hotspotPassword.empty() ? "NONE (OPEN)" : view.hotspotPassword;
  const std::vector<Lines> screens = {{"JOIN THIS WIFI:", view.hotspotSsid},
                                      {"PASSWORD:", password},
                                      {"OPEN IN BROWSER:", "192.168.4.1"},
                                      {"PRESS C TO EXIT", "SETUP HOTSPOT"}};
  return screens[currentScreen(screens, kScreenSwitchMs, sinceModeMs)];
}

Lines bluetoothLines(const UiView& view, uint32_t sinceModeMs) {
  if (!view.btAvailable) return {"BLUETOOTH MODE", "NOT BUILT IN"};
  const std::string pairing = view.btConnected ? "CONNECTED" : "PAIR: " + view.btName;
  const std::vector<Lines> screens = {{"BT SPEAKER", pairing}, {"BT SPEAKER", "C: EXIT MODE"}};
  return screens[currentScreen(screens, kScreenSwitchMs, sinceModeMs)];
}

// ---- Auto rotation ---------------------------------------------------------------

Page nextRotationPage(Page current, bool timerInProgress) {
  std::vector<Page> list = {Page::Home};
  if (timerInProgress) list.push_back(Page::Timer);
  list.push_back(Page::Schedule);
  list.push_back(Page::Weather);
  list.push_back(Page::Tasks);
  list.push_back(Page::Habits);
  for (size_t i = 0; i < list.size(); i++) {
    if (list[i] == current) return list[(i + 1) % list.size()];
  }
  return Page::Home;  // the user left it on a page that is not part of the rotation
}

}  // namespace

// ---- Page buttons ------------------------------------------------------------------

void Ui::reset(uint32_t nowMs) {
  *this = Ui();
  lastTouchMs_ = nowMs;
  pageSinceMs_ = nowMs;
  briefingStartMs_ = nowMs;
  modeSinceMs_ = nowMs;
  marqueeSinceMs_ = nowMs;
}

void Ui::touch(uint32_t nowMs) { lastTouchMs_ = nowMs; }

void Ui::showPage(Page page, uint32_t nowMs) {
  page_ = page;
  item_ = 0;
  part_ = 0;
  direction_ = 1;
  briefingActive_ = false;
  briefingStartMs_ = nowMs;
  pageSinceMs_ = nowMs;
  marqueeText_.clear();
}

void Ui::nextPage(uint32_t nowMs) {
  touch(nowMs);
  showPage(static_cast<Page>((static_cast<int>(page_) + 1) % kPageCount), nowMs);
}

void Ui::previousPage(uint32_t nowMs) {
  touch(nowMs);
  showPage(static_cast<Page>((static_cast<int>(page_) + kPageCount - 1) % kPageCount), nowMs);
  direction_ = -1;
}

void Ui::nextItem(uint32_t nowMs) {
  touch(nowMs);
  if (page_ == Page::Schedule || page_ == Page::Tasks || page_ == Page::Habits) item_++;
  else if (page_ == Page::Weather) part_ = (part_ + 1) % kWeatherParts;
  else if (page_ == Page::Status) part_ = (part_ + 1) % kStatusParts;
  else return;  // Home, Timer, Alarm and Brief have nothing to step through
  marqueeText_.clear();
}

void Ui::gotoPage(Page page, uint32_t nowMs) { showPage(page, nowMs); }

void Ui::startBriefing(uint32_t nowMs) {
  showPage(Page::Brief, nowMs);
  briefingActive_ = true;
}

// ---- Drawing -------------------------------------------------------------------------

void Ui::followMode(UiMode mode, uint32_t nowMs) {
  if (mode == shownMode_) return;
  shownMode_ = mode;
  modeSinceMs_ = nowMs;
  pageSinceMs_ = nowMs;  // coming back to a page counts as showing it again
  marqueeText_.clear();
}

// The Brief page stays until the whole briefing has been shown once, so nobody is cut off half way.
uint32_t Ui::pageTimeMs(const UiView& view) const {
  if (page_ != Page::Brief) return kAutoPageMs;
  const uint32_t briefingMs = static_cast<uint32_t>(briefingPages(makeContext(view)).size()) * kBriefPageMs;
  return std::max(kAutoPageMs, briefingMs);
}

void Ui::rotateByItself(const UiView& view, uint32_t nowMs) {
  if (!view.snapshot || briefingActive_) return;
  if (since(nowMs, lastTouchMs_) < kAutoStartMs) return;
  if (since(nowMs, pageSinceMs_) < pageTimeMs(view)) return;
  showPage(nextRotationPage(page_, view.pomodoroInProgress), nowMs);
}

Lines Ui::briefingLines(const ScreenContext& ctx, uint32_t nowMs) {
  const std::vector<Lines> pages = briefingPages(ctx);
  const size_t index = since(nowMs, briefingStartMs_) / kBriefPageMs;
  if (pages.empty() || (briefingActive_ && index >= pages.size())) {
    showPage(Page::Home, nowMs);  // a briefing that was started shows every page once
    return homeScreen(ctx);
  }
  briefIndex_ = index % pages.size();
  return pages[briefIndex_];
}

Lines Ui::pageLines(const UiView& view, const ScreenContext& ctx, uint32_t nowMs) {
  switch (page_) {
    case Page::Home: return homeScreen(ctx);
    case Page::Schedule: return scheduleScreen(ctx, item_);
    case Page::Weather: return weatherScreen(ctx, part_);
    case Page::Tasks: return tasksScreen(ctx, item_);
    case Page::Habits: return habitsScreen(ctx, item_);
    case Page::Timer: return timerScreen(ctx);
    case Page::Alarm: return alarmScreen(ctx);
    case Page::Brief: return briefingLines(ctx, nowMs);
    case Page::Status: return statusLines(view, part_);
  }
  return homeScreen(ctx);
}

Lines Ui::normalLines(const UiView& view, uint32_t nowMs) {
  rotateByItself(view, nowMs);
  Lines lines = pageLines(view, makeContext(view), nowMs);
  // A full row has no free column for the marker and stays as it is.
  if (view.snapshot && !view.online && lines.top.size() < kRowWidth) lines.top = padRight(lines.top, kRowWidth - 1) + "!";
  return lines;
}

std::string Ui::scrollBottom(const std::string& text, uint32_t nowMs) {
  if (text != marqueeText_) {
    marqueeText_ = text;
    marqueeSinceMs_ = nowMs;
  }
  if (text.size() <= kRowWidth) return text;

  const uint32_t age = since(nowMs, marqueeSinceMs_);
  const size_t step = age < kMarqueeWaitMs ? 0u : 1u + (age - kMarqueeWaitMs) / kMarqueeStepMs;
  return marquee(text, kRowWidth, step);
}

UiFrame Ui::render(const UiView& view, uint32_t nowMs) {
  followMode(view.mode, nowMs);
  const uint32_t sinceMode = since(nowMs, modeSinceMs_);

  Lines lines;
  switch (view.mode) {
    case UiMode::Normal: lines = normalLines(view, nowMs); break;
    case UiMode::Ringing: lines = ringingLines(view, sinceMode); break;
    case UiMode::Hotspot: lines = hotspotLines(view, sinceMode); break;
    case UiMode::Bluetooth: lines = bluetoothLines(view, sinceMode); break;
    case UiMode::Notice: lines = {fit16(view.noticeTop), view.noticeBottom}; break;
  }

  UiFrame frame;
  frame.top = topRow(lines.top);
  frame.bottom = scrollBottom(cleanText(lines.bottom), nowMs);
  frame.mode = view.mode;
  frame.page = page_;
  frame.part = (page_ == Page::Weather || page_ == Page::Status) ? part_ : 0;
  frame.direction = direction_;
  if (view.mode == UiMode::Normal) {
    frame.screen = (static_cast<uint32_t>(page_) * 31u + static_cast<uint32_t>(part_)) * 1000003u +
                   static_cast<uint32_t>(item_) * 131u + (page_ == Page::Brief ? static_cast<uint32_t>(briefIndex_) + 1u : 0u);
  } else {  // these screens are made of fixed texts, so a new text is a new screen
    uint32_t hash = 2166136261u ^ static_cast<uint32_t>(view.mode);
    for (char c : lines.top + '\n' + lines.bottom) hash = (hash ^ static_cast<uint8_t>(c)) * 16777619u;
    frame.screen = hash;
  }
  return frame;
}

}  // namespace nova
