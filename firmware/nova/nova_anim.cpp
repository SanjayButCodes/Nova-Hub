#include "nova_anim.h"

#include <algorithm>
#include <cstring>

namespace nova {

namespace {

constexpr size_t kWidth = 16;
constexpr uint32_t kSlideMs = 320;
constexpr uint32_t kWipeMs = 220;
constexpr uint32_t kIrisMs = 260;
constexpr uint32_t kBlinkMs = 600;
constexpr uint32_t kBlinkStepMs = 150;
constexpr uint32_t kCelebrateMs = 2600;
constexpr int kDoneWindowSeconds = 5;  // a timer that stops this close to its end has finished
constexpr uint32_t kFlightPeriodMs = 60000;
constexpr uint32_t kFlightStartMs = 30000;
constexpr uint32_t kFlightStepMs = 70;
constexpr int kFlightSteps = 86;  // plane pixel positions: from outside the left edge to outside the right edge
constexpr uint16_t kFastMs = 60;
constexpr uint32_t kFutureSlackMs = 1000;

// Milliseconds since `thenMs`, also across the millis() wrap (see nova_ui.cpp).
uint32_t since(uint32_t nowMs, uint32_t thenMs) {
  const uint32_t elapsed = nowMs - thenMs;
  return elapsed > 0u - kFutureSlackMs ? 0u : elapsed;
}

// The same animation step for a given time: which of `count` frames shows, each lasting `periodMs`.
int step(uint32_t nowMs, uint32_t periodMs, int count) { return static_cast<int>((nowMs / periodMs) % static_cast<uint32_t>(count)); }

// Exactly 16 characters; anything the display cannot show as text (also the codes 1-7) becomes a space.
std::string fitRow(const std::string& text) {
  std::string row = text.substr(0, kWidth);
  for (char& c : row) {
    const unsigned char u = static_cast<unsigned char>(c);
    if (u < 0x20 || u > 0x7E) c = ' ';
  }
  row.resize(kWidth, ' ');
  return row;
}

std::string trimmed(const std::string& row) {
  const size_t end = row.find_last_not_of(' ');
  return end == std::string::npos ? std::string() : row.substr(0, end + 1);
}

// The text of a row with the custom characters turned into blanks.
std::string plain(const std::string& row) {
  std::string out = row;
  for (char& c : out) {
    if (static_cast<unsigned char>(c) < 0x20) c = ' ';
  }
  return out;
}

bool startsWith(const std::string& text, const char* prefix) { return text.compare(0, std::strlen(prefix), prefix) == 0; }

// ---- Pictures -----------------------------------------------------------------------

enum Pic : uint8_t {
  kNothing, kPlane, kBell, kRadarDot, kRadarSmall, kRadarLarge, kCheckStart, kCheckFull, kFlame0, kFlame1, kFlame2, kCalendar,
  kHeartSmall, kHeartBig, kCross, kBluetooth, kSparkDot, kSparkPlus, kSparkStar, kSun0, kSun1, kMoon0, kMoon1, kCloud,
  kCloudTop, kSnow0, kSnow1, kFog0, kFog1, kBolt
};

// 5 pixels per row, the leftmost pixel is bit 4; the order is the one of Pic.
const uint8_t kPictures[][8] = {
    {0, 0, 0, 0, 0, 0, 0, 0},
    {0x00, 0x04, 0x06, 0x1F, 0x1F, 0x06, 0x04, 0x00},
    {0x04, 0x0E, 0x0E, 0x0E, 0x1F, 0x00, 0x04, 0x00},
    {0x00, 0x00, 0x00, 0x04, 0x04, 0x00, 0x00, 0x00},
    {0x00, 0x00, 0x0E, 0x0E, 0x0E, 0x0E, 0x00, 0x00},
    {0x00, 0x0E, 0x11, 0x15, 0x15, 0x11, 0x0E, 0x00},
    {0x00, 0x00, 0x00, 0x00, 0x14, 0x08, 0x00, 0x00},
    {0x00, 0x00, 0x01, 0x02, 0x14, 0x08, 0x00, 0x00},
    {0x04, 0x04, 0x0E, 0x0E, 0x1F, 0x1F, 0x0E, 0x00},
    {0x08, 0x04, 0x0E, 0x1F, 0x1F, 0x1F, 0x0E, 0x00},
    {0x04, 0x0C, 0x0E, 0x0E, 0x1F, 0x1B, 0x0E, 0x00},
    {0x0A, 0x1F, 0x11, 0x15, 0x11, 0x15, 0x1F, 0x00},
    {0x00, 0x0A, 0x1F, 0x1F, 0x0E, 0x04, 0x00, 0x00},
    {0x1B, 0x1F, 0x1F, 0x1F, 0x0E, 0x04, 0x00, 0x00},
    {0x00, 0x11, 0x0A, 0x04, 0x0A, 0x11, 0x00, 0x00},
    {0x04, 0x06, 0x15, 0x0E, 0x0E, 0x15, 0x06, 0x04},
    {0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0x00},
    {0x00, 0x04, 0x04, 0x1F, 0x04, 0x04, 0x00, 0x00},
    {0x00, 0x15, 0x0E, 0x1F, 0x0E, 0x15, 0x00, 0x00},
    {0x04, 0x00, 0x0E, 0x1F, 0x0E, 0x00, 0x04, 0x00},
    {0x11, 0x0A, 0x0E, 0x0E, 0x0E, 0x0A, 0x11, 0x00},
    {0x06, 0x0C, 0x18, 0x18, 0x18, 0x0C, 0x06, 0x00},
    {0x06, 0x0D, 0x18, 0x18, 0x18, 0x0E, 0x06, 0x00},  // a star twinkles
    {0x00, 0x06, 0x0F, 0x1F, 0x1F, 0x0E, 0x00, 0x00},
    {0x06, 0x0F, 0x1F, 0x1F, 0x0E, 0x00, 0x00, 0x00},
    {0x06, 0x0F, 0x1F, 0x1F, 0x0E, 0x0A, 0x00, 0x05},
    {0x06, 0x0F, 0x1F, 0x1F, 0x0E, 0x05, 0x0A, 0x00},
    {0x00, 0x1E, 0x00, 0x0F, 0x00, 0x1E, 0x00, 0x00},
    {0x00, 0x0F, 0x00, 0x1E, 0x00, 0x0F, 0x00, 0x00},
    {0x06, 0x0F, 0x1F, 0x1F, 0x0E, 0x06, 0x0C, 0x04},
};

Glyph picture(Pic p) {
  Glyph g;
  std::memcpy(g.rows, kPictures[p], 8);
  return g;
}

bool same(const Glyph& a, const Glyph& b) { return std::memcmp(a.rows, b.rows, 8) == 0; }

bool blank(const Glyph& g) {
  for (uint8_t row : g.rows) {
    if (row) return false;
  }
  return true;
}

// Moves a picture dx pixels to the right (dx > 0) or to the left (dx < 0), at most 5.
Glyph shifted(const Glyph& g, int dx) {
  Glyph out;
  for (size_t i = 0; i < 8; i++) {
    out.rows[i] = dx < 0 ? static_cast<uint8_t>((g.rows[i] << -dx) & 0x1F) : static_cast<uint8_t>(g.rows[i] >> dx);
  }
  return out;
}

Glyph planeGlyph() { return picture(kPlane); }

// pose: 0 upright, -1 swung to the left, 1 swung to the right
Glyph bellGlyph(int pose) { return shifted(picture(kBell), pose); }

// level 0-4: how many of the four stair steps are lit; the unlit ones keep only their foot.
Glyph wifiGlyph(int level) {
  Glyph g;
  for (int bar = 0; bar < 4; bar++) {
    const uint8_t column = static_cast<uint8_t>(0x10 >> bar);
    const int height = 2 * (bar + 1);
    const int lit = bar < level ? height : 1;
    for (int row = 0; row < lit; row++) g.rows[7 - row] |= column;
  }
  return g;
}

Glyph radarGlyph(int phase) {  // 0 dot, 1 small ring, 2 large ring, 3 small ring
  return picture(phase == 0 ? kRadarDot : (phase == 2 ? kRadarLarge : kRadarSmall));
}

Glyph checkGlyph(int stage) {  // 0 nothing, 1 the short stroke, 2 the whole check
  return picture(stage <= 0 ? kNothing : (stage == 1 ? kCheckStart : kCheckFull));
}

Glyph flameGlyph(int frame) { return picture(static_cast<Pic>(kFlame0 + frame)); }  // 0-2

Glyph calendarGlyph() { return picture(kCalendar); }

Glyph heartGlyph(bool big) { return picture(big ? kHeartBig : kHeartSmall); }

Glyph crossGlyph() { return picture(kCross); }

Glyph bluetoothGlyph() { return picture(kBluetooth); }

Glyph sparkGlyph(int frame) {  // 0 dot, 1 plus, 2 star, 3 plus
  return picture(frame == 0 ? kSparkDot : (frame == 2 ? kSparkStar : kSparkPlus));
}

// One cell of a progress bar: 0 = an empty track, 5 = full, 1-4 = that many pixel columns filled.
Glyph barGlyph(int filled) {
  Glyph g;
  const uint8_t middle = filled <= 0 ? 0x00 : static_cast<uint8_t>((0x1F << (5 - std::min(filled, 5))) & 0x1F);
  g.rows[2] = 0x1F;
  g.rows[3] = middle;
  g.rows[4] = middle;
  g.rows[5] = 0x1F;
  return g;
}

enum class Sky : uint8_t { None, Clear, PartlyCloudy, Cloud, Rain, Snow, Fog, Storm };

Sky skyOf(const std::string& condition) {
  const std::string word = shortCondition(condition);
  if (word == "STORM") return Sky::Storm;
  if (word == "SNOW") return Sky::Snow;
  if (word == "RAIN") return Sky::Rain;
  if (word == "FOG") return Sky::Fog;
  if (word == "PCLDY") return Sky::PartlyCloudy;
  if (word == "CLOUD") return Sky::Cloud;
  if (word == "CLEAR") return Sky::Clear;
  return Sky::None;
}

Glyph sunGlyph(int frame) { return picture(frame == 0 ? kSun0 : kSun1); }

Glyph moonGlyph(int frame) { return picture(frame == 0 ? kMoon0 : kMoon1); }

Glyph cloudGlyph(int drift) { return drift == 0 ? picture(kCloud) : shifted(picture(kCloud), 1); }

Glyph rainGlyph(int phase) {
  Glyph g = picture(kCloudTop);
  g.rows[5 + phase % 3] |= 0x0A;
  g.rows[5 + (phase + 1) % 3] |= 0x05;
  return g;
}

Glyph snowGlyph(int phase) { return picture(phase == 0 ? kSnow0 : kSnow1); }

Glyph fogGlyph(int phase) { return picture(phase == 0 ? kFog0 : kFog1); }

Glyph stormGlyph(bool bolt) { return picture(bolt ? kBolt : kCloudTop); }

Glyph skyGlyph(Sky sky, bool night, uint32_t nowMs) {
  switch (sky) {
    case Sky::Clear: return night ? moonGlyph(step(nowMs, 700, 2)) : sunGlyph(step(nowMs, 600, 2));
    case Sky::PartlyCloudy:
      if (step(nowMs, 1200, 2) == 0) return night ? moonGlyph(0) : sunGlyph(0);
      return cloudGlyph(0);
    case Sky::Cloud: return cloudGlyph(step(nowMs, 700, 2));
    case Sky::Rain: return rainGlyph(step(nowMs, 200, 3));
    case Sky::Snow: return snowGlyph(step(nowMs, 400, 2));
    case Sky::Fog: return fogGlyph(step(nowMs, 600, 2));
    case Sky::Storm: return stormGlyph(step(nowMs, 350, 2) == 0);
    case Sky::None: break;
  }
  return Glyph();
}

// ---- A frame being put together ------------------------------------------------------

class Builder {
 public:
  Builder(const std::string& top, const std::string& bottom) {
    rows_[0] = original_[0] = fitRow(top);
    rows_[1] = original_[1] = fitRow(bottom);
  }

  // The text of a row without the blanks at its end.
  const std::string& top() const { return rows_[0]; }
  std::string topText() const { return trimmed(rows_[0]); }
  std::string bottomText() const { return trimmed(rows_[1]); }
  // Free: blank now and blank in the text the Ui gave (a blinking colon leaves a blank that is not free).
  bool isFree(int row, size_t col) const { return col < kWidth && rows_[row][col] == ' ' && original_[row][col] == ' '; }
  int blanks(int row) const {
    int n = 0;
    for (size_t col = 0; col < kWidth; col++) n += isFree(row, col);
    return n;
  }

  // Something short-lived is animated, and the next frame is wanted within ms.
  void busy(uint16_t ms = kFastMs) {
    busy_ = true;
    refresh(ms);
  }
  // The next frame is wanted within ms (a moving icon).
  void refresh(uint16_t ms) { nextMs_ = std::min(nextMs_, ms); }

  // The character that draws `g`. The same picture shares a slot; a plain space when all seven are taken.
  char glyph(const Glyph& g) {
    for (int i = 1; i < kGlyphSlots; i++) {
      if (((used_ >> i) & 1) && same(slots_[i], g)) return static_cast<char>(i);
    }
    for (int i = 1; i < kGlyphSlots; i++) {
      if (!((used_ >> i) & 1)) {
        slots_[i] = g;
        used_ = static_cast<uint8_t>(used_ | (1u << i));
        return static_cast<char>(i);
      }
    }
    return ' ';
  }

  // Nothing but blanks from this column on.
  bool topRoom(size_t col) const { return blankFrom(rows_[0], col); }
  bool bottomRoom(size_t col) const { return blankFrom(rows_[1], col); }

  void put(int row, size_t col, char c) {
    if (col < kWidth) rows_[row][col] = c;
  }
  void putTop(size_t col, char c) { put(0, col, c); }
  void putBottom(size_t col, char c) { put(1, col, c); }

  // A progress bar of `cells` characters: filled pixels out of cells * 5.
  std::string bar(size_t cells, int filledPixels) {
    std::string out;
    for (size_t i = 0; i < cells; i++) {
      const int here = std::max(0, std::min(5, filledPixels - static_cast<int>(i) * 5));
      out += glyph(barGlyph(here));
    }
    return out;
  }

  AnimFrame finish() const {
    AnimFrame frame;
    frame.top = rows_[0];
    frame.bottom = rows_[1];
    for (int i = 0; i < kGlyphSlots; i++) frame.glyph[i] = slots_[i];
    frame.used = used_;
    frame.busy = busy_;
    frame.nextMs = nextMs_;
    return frame;
  }

 private:
  static bool blankFrom(const std::string& row, size_t col) {
    for (size_t i = col; i < kWidth; i++) {
      if (row[i] != ' ') return false;
    }
    return true;
  }

  std::string rows_[2];  // always 16 characters
  std::string original_[2];
  Glyph slots_[kGlyphSlots];
  uint8_t used_ = 0;
  bool busy_ = false;
  uint16_t nextMs_ = 1000;
};

// ---- Decorations ------------------------------------------------------------------------

bool oddSecond(const UiView& view, uint32_t nowMs) {
  return (view.clockValid ? view.now.second : static_cast<int>(nowMs / 1000)) % 2 == 1;
}

int progressPixels(const UiView& view, int cells) {
  const int total = view.pomodoroTotal;
  if (total <= 0) return 0;
  const int remaining = std::max(0, std::min(total, view.pomodoroRemaining));
  return static_cast<int>(static_cast<int64_t>(total - remaining) * cells * 5 / total);
}

uint16_t skyPeriodMs(Sky sky) {
  switch (sky) {
    case Sky::Rain: return 200;
    case Sky::Storm: return 350;
    case Sky::Snow: return 400;
    case Sky::Clear:
    case Sky::Fog: return 600;
    case Sky::Cloud: return 700;
    default: break;
  }
  return 1000;
}

// Puts the weather picture in the last cell of the top row. False when there is none or no room.
bool putSky(Builder& b, const UiView& view, uint32_t nowMs) {
  if (!view.snapshot || !view.snapshot->weather.valid || !b.topRoom(15)) return false;
  const Sky sky = skyOf(view.snapshot->weather.condition);
  if (sky == Sky::None) return false;
  const bool night = view.clockValid && (view.now.hour >= 19 || view.now.hour < 6);
  b.putTop(15, b.glyph(skyGlyph(sky, night, nowMs)));
  b.refresh(skyPeriodMs(sky));
  return true;
}

// Wi-Fi bars from the signal strength; while searching the bars climb.
void putWifi(Builder& b, const UiView& view, uint32_t nowMs) {
  int level = 0;
  if (view.wifiConnected) {
    level = view.rssi >= -55 ? 4 : view.rssi >= -65 ? 3 : view.rssi >= -75 ? 2 : 1;
  } else {
    level = step(nowMs, 300, 5);
    b.refresh(300);
  }
  b.putTop(15, b.glyph(wifiGlyph(level)));
}

// The plane at pixel position xi (0 = just outside the left edge). It only shows on blank cells, so text stays readable.
bool putPlane(Builder& b, int row, int xi) {
  const int cell = xi / 5 - 1;
  const int offset = xi % 5;
  bool drawn = false;
  for (int k = 0; k < 2; k++) {
    const int col = cell + k;
    if (col < 0 || col >= static_cast<int>(kWidth) || !b.isFree(row, static_cast<size_t>(col))) continue;
    const Glyph part = shifted(planeGlyph(), k == 0 ? offset : offset - 5);
    if (blank(part)) continue;
    b.put(row, static_cast<size_t>(col), b.glyph(part));
    drawn = true;
  }
  return drawn;
}

// "WORD..." with one to three dots at the end that come and go.
void animateDots(Builder& b, int row, uint32_t nowMs) {
  const std::string text = row == 0 ? b.topText() : b.bottomText();
  const size_t n = text.size();
  if (n < 4 || text.compare(n - 3, 3, "...") != 0 || text[n - 4] == '.') return;
  const int shown = step(nowMs, 350, 4);
  for (int i = 0; i < 3; i++) b.put(row, n - 3 + static_cast<size_t>(i), i < shown ? '.' : ' ');
  b.refresh(350);
}

// Once a minute a plane crosses the row that has more free cells.
void idlePlane(Builder& b, uint32_t nowMs) {
  const uint32_t phase = nowMs % kFlightPeriodMs;
  if (phase < kFlightStartMs) return;
  const uint32_t xi = (phase - kFlightStartMs) / kFlightStepMs;
  if (xi >= static_cast<uint32_t>(kFlightSteps)) return;
  const int row = b.blanks(0) >= b.blanks(1) ? 0 : 1;
  if (putPlane(b, row, static_cast<int>(xi))) b.busy(static_cast<uint16_t>(kFlightStepMs));
}

void decorateHome(Builder& b, const UiView& view, uint32_t nowMs, bool calm) {
  if (view.clockValid && b.top()[2] == ':' && oddSecond(view, nowMs)) b.putTop(2, ' ');

  if (!putSky(b, view, nowMs) && b.topRoom(15)) putWifi(b, view, nowMs);

  const std::string bottom = b.bottomText();
  if (view.pomodoroInProgress && (startsWith(bottom, "FOCUS ") || startsWith(bottom, "BREAK ")) && b.bottomRoom(12)) {
    if (view.pomodoroRunning && bottom.size() > 8 && bottom[8] == ':' && oddSecond(view, nowMs)) b.putBottom(8, ' ');
    const std::string bar = b.bar(4, progressPixels(view, 4));
    for (size_t i = 0; i < bar.size(); i++) b.putBottom(12 + i, bar[i]);
  } else if (bottom == "SYNCING...") {
    animateDots(b, 1, nowMs);
  }
  if (calm) idlePlane(b, nowMs);
}

void decorateTimer(Builder& b, const UiView& view, uint32_t nowMs) {
  if (b.topText().size() != kWidth || b.top().substr(5, 6) != std::string(6, ' ')) return;
  if (view.pomodoroRunning && b.top()[13] == ':' && oddSecond(view, nowMs)) b.putTop(13, ' ');
  const std::string bar = b.bar(4, progressPixels(view, 4));
  for (size_t i = 0; i < bar.size(); i++) b.putTop(6 + i, bar[i]);
}

void decorateStatus(Builder& b, const UiFrame& frame, const UiView& view, uint32_t nowMs) {
  if (!b.topRoom(15)) return;
  if (frame.part == 0 && startsWith(b.topText(), "WIFI")) {
    putWifi(b, view, nowMs);
  } else if (frame.part == 1) {
    b.putTop(15, b.glyph(view.online ? heartGlyph(step(nowMs, 450, 2) == 0) : crossGlyph()));
    if (view.online) b.refresh(450);
  }
}

void decorateNormal(Builder& b, const UiFrame& frame, const UiView& view, uint32_t nowMs, bool calm) {
  const bool hasData = view.snapshot != nullptr;
  switch (frame.page) {
    case Page::Home: decorateHome(b, view, nowMs, calm); break;
    case Page::Timer: decorateTimer(b, view, nowMs); break;
    case Page::Weather:
      if (frame.part == 0) putSky(b, view, nowMs);
      break;
    case Page::Alarm:
      if (b.topRoom(15)) {
        const bool set = hasData && b.bottomText() != "NONE SET";
        static const int kSwing[4] = {0, -1, 0, 1};
        b.putTop(15, b.glyph(bellGlyph(set ? kSwing[step(nowMs, 400, 4)] : 0)));
        if (set) b.refresh(400);
      }
      break;
    case Page::Tasks:
      if (hasData && view.snapshot->googleLinked && b.topRoom(15)) {
        const int s = step(nowMs, 280, 6);
        b.putTop(15, b.glyph(checkGlyph(s == 0 ? 0 : (s == 1 ? 1 : 2))));
        b.refresh(280);
      }
      break;
    case Page::Habits:
      if (hasData && view.snapshot->habitsTotal > 0 && b.topRoom(15)) {
        b.putTop(15, b.glyph(flameGlyph(step(nowMs, 220, 3))));
        b.refresh(220);
      }
      break;
    case Page::Schedule:
      if (hasData && b.topRoom(15)) b.putTop(15, b.glyph(calendarGlyph()));
      break;
    case Page::Status: decorateStatus(b, frame, view, nowMs); break;
    case Page::Brief: break;
  }
}

void decorateRinging(Builder& b, uint32_t nowMs) {
  if (b.topText() != "*** WAKE UP! ***") return;
  const int swing = step(nowMs, 160, 2) == 0 ? -1 : 1;
  b.putTop(0, b.glyph(bellGlyph(swing)));
  b.putTop(15, b.glyph(bellGlyph(-swing)));
  const int waves = step(nowMs, 200, 3);  // 0-2 waves have left each bell
  b.putTop(1, waves >= 1 ? ')' : ' ');
  b.putTop(2, waves >= 2 ? ')' : ' ');
  b.putTop(14, waves >= 1 ? '(' : ' ');
  b.putTop(13, waves >= 2 ? '(' : ' ');
  b.refresh(100);
}

// Hotspot: radio waves. Bluetooth: the rune, which pulses while it waits for a phone.
void decorateBroadcast(Builder& b, const UiFrame& frame, const UiView& view, uint32_t nowMs) {
  if (!b.topRoom(15)) return;
  if (frame.mode == UiMode::Hotspot) {
    b.putTop(15, b.glyph(radarGlyph(step(nowMs, 220, 4))));
    b.refresh(220);
  } else if (!view.btAvailable || view.btConnected) {
    b.putTop(15, b.glyph(bluetoothGlyph()));
  } else {
    const int phase = step(nowMs, 250, 4);
    b.putTop(15, b.glyph(phase < 2 ? bluetoothGlyph() : radarGlyph(phase)));
    b.refresh(250);
  }
}

// ---- The celebration when a timer phase ends ----------------------------------------------

AnimFrame celebrationFrame(bool focusDone, uint32_t t) {
  Builder b("", "");
  const std::string words[2] = {focusDone ? "FOCUS DONE!" : "BREAK DONE!", focusDone ? "TAKE A BREAK" : "BACK TO FOCUS"};
  const size_t reach = t >= 300 ? 8 : static_cast<size_t>(t) * 8 / 300;  // the words open from the middle
  for (int row = 0; row < 2; row++) {
    const std::string& word = words[row];
    const size_t start = (kWidth - word.size()) / 2;
    for (size_t col = 0; col < kWidth; col++) {
      if (col >= start && col < start + word.size()) {
        if (col + reach >= 8 && col < 8 + reach) b.put(row, col, word[col - start]);
      } else {
        b.put(row, col, b.glyph(sparkGlyph((step(t, 110, 4) + static_cast<int>(col) + row * 2) % 4)));
      }
    }
  }
  b.busy();
  return b.finish();
}

AnimFrame decorate(const UiFrame& frame, const UiView& view, uint32_t nowMs, bool calm) {
  Builder b(frame.top, frame.bottom);
  switch (frame.mode) {
    case UiMode::Normal: decorateNormal(b, frame, view, nowMs, calm); break;
    case UiMode::Ringing: decorateRinging(b, nowMs); break;
    case UiMode::Hotspot:
    case UiMode::Bluetooth: decorateBroadcast(b, frame, view, nowMs); break;
    case UiMode::Notice:
      animateDots(b, 0, nowMs);
      animateDots(b, 1, nowMs);
      break;
  }
  return b.finish();
}

uint32_t effectLength(int effect) {
  switch (effect) {
    case 1: return kSlideMs;
    case 2: return kWipeMs;
    case 3: return kIrisMs;
    case 4: return kBlinkMs;
  }
  return 0;
}

}  // namespace

// ---- Transitions ------------------------------------------------------------------------

void Animator::reset() { *this = Animator(); }

void Animator::beginEffect(const UiFrame& frame, uint32_t nowMs) {
  Effect effect;
  if (frame.mode != lastMode_) {
    effect = frame.mode == UiMode::Ringing ? Effect::Blink : (frame.mode == UiMode::Normal ? Effect::Wipe : Effect::Iris);
  } else if (frame.mode == UiMode::Normal && frame.page != lastPage_) {
    effect = Effect::Slide;
  } else {
    effect = Effect::Wipe;
  }

  // Two screens that read the same cannot be told apart, so there is nothing to animate.
  if (frame.mode == lastMode_ && fitRow(frame.top) == lastTop_ && fitRow(frame.bottom) == lastBottom_) effect = Effect::None;

  effect_ = effect;
  effectSinceMs_ = nowMs;
  effectDirection_ = frame.direction;
  fromTop_ = lastTop_;
  fromBottom_ = lastBottom_;
}

void Animator::applyEffect(AnimFrame& frame, uint32_t elapsedMs) const {
  const uint32_t length = effectLength(static_cast<int>(effect_));
  const uint32_t p = std::min<uint32_t>(1000, std::min(elapsedMs, length) * 1000 / length);
  const uint32_t eased = p * p * (3000 - 2 * p) / 1000000;  // smoothstep, 0-1000
  const size_t shift = (16 * eased + 500) / 1000;           // Slide: how far the strip has moved
  const size_t covered = (16 * p + 500) / 1000;             // Wipe: columns that show the new text
  const size_t half = (8 * p + 500) / 1000;                 // Iris: half width of the opening
  const bool dark = (elapsedMs / kBlinkStepMs) % 2 == 1;    // Blink
  const bool forward = effectDirection_ >= 0;

  std::string* rows[2] = {&frame.top, &frame.bottom};
  const std::string* froms[2] = {&fromTop_, &fromBottom_};
  for (int row = 0; row < 2; row++) {
    const std::string to = *rows[row];
    const std::string& from = *froms[row];
    for (size_t col = 0; col < kWidth; col++) {
      char c = to[col];
      switch (effect_) {
        case Effect::Slide: {  // a 32 character strip, old text then new (new then old when going back), seen through a 16 wide window
          const size_t i = forward ? col + shift : col + kWidth - shift;
          c = ((i < kWidth) == forward ? from : to)[i % kWidth];
          break;
        }
        case Effect::Wipe: c = col < covered ? to[col] : from[col]; break;
        case Effect::Iris: c = col + half >= 8 && col < 8 + half ? to[col] : from[col]; break;
        case Effect::Blink: c = dark ? ' ' : to[col]; break;
        case Effect::None: break;
      }
      (*rows[row])[col] = c;
    }
  }
  frame.busy = true;
  frame.nextMs = std::min(frame.nextMs, kFastMs);
}

// A running timer that stops on the other phase right before its end has finished: celebrate.
void Animator::watchTimer(const UiFrame& frame, const UiView& view, uint32_t nowMs) {
  const bool finished = lastRunning_ && !view.pomodoroRunning && view.pomodoroPhase != lastTimerPhase_ &&
                        lastRemaining_ <= kDoneWindowSeconds;
  if (finished && frame.mode == UiMode::Normal) {
    celebrating_ = true;
    celebrateSinceMs_ = nowMs;
    celebrateFocus_ = lastTimerPhase_ == Pomodoro::Phase::Focus;
  }
  lastRunning_ = view.pomodoroRunning;
  lastTimerPhase_ = view.pomodoroPhase;
  lastRemaining_ = view.pomodoroRemaining;
}

AnimFrame Animator::compose(const UiFrame& frame, const UiView& view, uint32_t nowMs) {
  watchTimer(frame, view, nowMs);
  if (haveLast_ && (frame.screen != lastScreen_ || frame.mode != lastMode_)) beginEffect(frame, nowMs);

  if (celebrating_ && frame.mode != UiMode::Normal) celebrating_ = false;
  if (celebrating_ && since(nowMs, celebrateSinceMs_) >= kCelebrateMs) {
    // Back to the page: wipe away from the last picture of the celebration.
    const AnimFrame last = celebrationFrame(celebrateFocus_, kCelebrateMs - 1);
    celebrating_ = false;
    effect_ = Effect::Wipe;
    effectSinceMs_ = nowMs;
    effectDirection_ = 1;
    fromTop_ = plain(last.top);
    fromBottom_ = plain(last.bottom);
  }

  if (effect_ != Effect::None && since(nowMs, effectSinceMs_) >= effectLength(static_cast<int>(effect_))) effect_ = Effect::None;

  AnimFrame out;
  if (celebrating_) {
    out = celebrationFrame(celebrateFocus_, since(nowMs, celebrateSinceMs_));
  } else {
    out = decorate(frame, view, nowMs, effect_ == Effect::None);
    if (effect_ != Effect::None) applyEffect(out, since(nowMs, effectSinceMs_));
  }

  haveLast_ = true;
  lastScreen_ = frame.screen;
  lastMode_ = frame.mode;
  lastPage_ = frame.page;
  lastTop_ = fitRow(frame.top);
  lastBottom_ = fitRow(frame.bottom);
  return out;
}

// ---- Start-up -------------------------------------------------------------------------------

AnimFrame Animator::splash(uint32_t elapsedMs, uint32_t totalMs, const std::string& title) const {
  const uint64_t total = std::max<uint32_t>(totalMs, 1);
  const uint64_t elapsed = std::min<uint64_t>(elapsedMs, total);

  // The title is centred. The plane crosses the row in the first 55 % of the time and leaves the title behind it.
  const std::string text = trimmed(fitRow(title));
  const size_t lead = text.find_first_not_of(' ') == std::string::npos ? 0 : (kWidth - text.size()) / 2;
  const std::string name = fitRow(std::string(lead, ' ') + text);
  const uint64_t flightMs = std::max<uint64_t>(total * 55 / 100, 1);
  const int xi = elapsed >= flightMs ? kFlightSteps : static_cast<int>(elapsed * kFlightSteps / flightMs);
  const int passed = std::min(xi / 5 - 1, static_cast<int>(kWidth));  // cells the plane has left behind
  std::string top(kWidth, ' ');
  for (int col = 0; col < passed; col++) top[static_cast<size_t>(col)] = name[static_cast<size_t>(col)];

  Builder b(top, "");
  const std::string bar = b.bar(kWidth, static_cast<int>(elapsed * kWidth * 5 / total));
  for (size_t i = 0; i < bar.size(); i++) b.putBottom(i, bar[i]);
  putPlane(b, 0, xi);
  if (elapsed < total) b.busy();
  return b.finish();
}

}  // namespace nova
