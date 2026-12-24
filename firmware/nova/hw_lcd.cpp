#include "hw_lcd.h"

#include <Wire.h>

#include "config.h"

// PCF8574 pins: P0 RS, P1 RW, P2 EN, P3 backlight, P4-P7 D4-D7.
static const uint8_t kEnable = 0x04;
static const uint32_t kRetryMs = 2000;    // how often a missing display is looked for
static const uint32_t kResyncMs = 30000;  // how often the display is set up again; heals one that lost power

// Starts the I2C bus. A reset in the middle of a transfer can leave the display holding SDA low,
// so nine clock pulses are sent first to let it finish.
static void startBus() {
  pinMode(PIN_I2C_SDA, INPUT_PULLUP);
  pinMode(PIN_I2C_SCL, OUTPUT_OPEN_DRAIN);
  digitalWrite(PIN_I2C_SCL, HIGH);
  for (int i = 0; i < 9 && digitalRead(PIN_I2C_SDA) == LOW; i++) {
    digitalWrite(PIN_I2C_SCL, LOW);
    delayMicroseconds(10);
    digitalWrite(PIN_I2C_SCL, HIGH);
    delayMicroseconds(10);
  }
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  Wire.setClock(100000);
  Wire.setTimeOut(50);
}

// One display byte as four I2C bytes: each half is sent with the enable pin high and then low.
static size_t pack(uint8_t* out, uint8_t value, bool rs, uint8_t backlightBit) {
  const uint8_t rsBit = rs ? 1 : 0;
  const uint8_t high = (value & 0xF0) | rsBit | backlightBit;
  const uint8_t low = static_cast<uint8_t>(value << 4) | rsBit | backlightBit;
  out[0] = high | kEnable;
  out[1] = high;
  out[2] = low | kEnable;
  out[3] = low;
  return 4;
}

// The send functions return false when the display did not answer, so callers can stop at once.
bool Lcd::sendRaw(const uint8_t* bytes, size_t count) {
  Wire.beginTransmission(address_);
  Wire.write(bytes, count);
  return Wire.endTransmission() == 0;
}

bool Lcd::expander(uint8_t data) {
  const uint8_t value = data | backlightBit_;
  return sendRaw(&value, 1);
}

// Only the upper four data bits of the display are wired, which is all the start-up steps need.
bool Lcd::write4(uint8_t nibble) {
  const uint8_t data = static_cast<uint8_t>(nibble << 4) | backlightBit_;
  const uint8_t bytes[2] = {static_cast<uint8_t>(data | kEnable), data};
  return sendRaw(bytes, 2);
}

bool Lcd::send(uint8_t value, bool rs) {
  uint8_t bytes[4];
  return sendRaw(bytes, pack(bytes, value, rs, backlightBit_));
}

// Moves the cursor to the column, then writes the characters. One I2C transfer for the whole run.
bool Lcd::sendRun(uint8_t row, size_t col, const char* chars, size_t count) {
  uint8_t bytes[4 * 17];
  size_t n = pack(bytes, static_cast<uint8_t>(0x80 | (row ? 0x40 : 0x00) | col), false, backlightBit_);
  for (size_t i = 0; i < count; i++) n += pack(bytes + n, static_cast<uint8_t>(chars[i]), true, backlightBit_);
  return sendRaw(bytes, n);
}

// Looks for the display at the given address and at the two usual ones.
bool Lcd::findDisplay() {
  const uint8_t candidates[] = {preferred_, 0x27, 0x3F};
  for (size_t i = 0; i < 3; i++) {
    if (i > 0 && candidates[i] == candidates[i - 1]) continue;
    Wire.beginTransmission(candidates[i]);
    const uint8_t result = Wire.endTransmission();
    if (result == 0) {
      address_ = candidates[i];
      return true;
    }
    if (result == 5) {  // a timeout means the bus is hung, so start it again and try later
      Wire.end();
      startBus();
      return false;
    }
  }
  return false;
}

// The 4-bit start-up sequence from the HD44780 data sheet. It also works on a display that already shows text.
bool Lcd::resetController() {
  if (!expander(0)) return false;
  delay(5);
  if (!write4(0x03)) return false;
  delay(5);
  if (!write4(0x03)) return false;
  delay(5);
  if (!write4(0x03)) return false;
  delayMicroseconds(150);
  if (!write4(0x02)) return false;
  return send(0x28, false) &&  // 4-bit bus, two lines, 5x8 characters
         send(0x0C, false) &&  // display on, no cursor
         send(0x06, false);    // cursor moves right
}

bool Lcd::connect() {
  present_ = false;
  glyphKnown_ = 0;
  if (!findDisplay()) return false;
  delay(50);
  if (!resetController()) return false;
  present_ = true;
  nextResyncMs_ = millis() + kResyncMs;
  clear();
  return present_;
}

bool Lcd::begin(uint8_t preferredAddress) {
  preferred_ = preferredAddress;
  startBus();

#if PIN_LCD_BACKLIGHT_PWM >= 0
  pwmBacklight_ = true;
  backlightBit_ = 0;
  ledcAttach(PIN_LCD_BACKLIGHT_PWM, 5000, 8);
  ledcWrite(PIN_LCD_BACKLIGHT_PWM, 255);
#endif

  if (connect()) return true;
  lost();
  return false;
}

// The display stopped answering. It is looked for again after a pause, so the loop never waits on it.
void Lcd::lost() {
  if (present_) Serial.println("[lcd] display stopped answering, looking for it again");
  present_ = false;
  nextTryMs_ = millis() + kRetryMs;
}

bool Lcd::tryReconnect() {
  if (static_cast<int32_t>(millis() - nextTryMs_) < 0) return false;
  if (connect()) {
    Serial.println("[lcd] display found again");
    return true;
  }
  lost();
  return false;
}

// Sets the display up again without clearing it, then every character is sent once more.
void Lcd::resync() {
  nextResyncMs_ = millis() + kResyncMs;
  if (!resetController()) {
    lost();
    return;
  }
  memset(shadow_, 0, sizeof shadow_);
  glyphKnown_ = 0;
}

void Lcd::clear() {
  if (!present_) return;
  if (!send(0x01, false)) {
    lost();
    return;
  }
  delay(2);
  memset(shadow_, ' ', sizeof shadow_);
}

void Lcd::print(uint8_t row, const char* text) {
  if (row > 1) return;
  if (!present_ && !tryReconnect()) return;
  if (static_cast<int32_t>(millis() - nextResyncMs_) >= 0) resync();
  if (!present_) return;

  char line[16];
  bool ended = (text == nullptr);
  for (size_t i = 0; i < 16; i++) {
    if (!ended && text[i] == '\0') ended = true;
    const char c = ended ? ' ' : text[i];
    line[i] = ((c >= 1 && c <= 7) || (c >= 0x20 && c <= 0x7E)) ? c : ' ';
  }

  size_t col = 0;
  while (col < 16) {
    if (line[col] == shadow_[row][col]) {
      col++;
      continue;
    }
    size_t end = col;
    while (end < 16 && line[end] != shadow_[row][end]) end++;
    if (!sendRun(row, col, line + col, end - col)) {
      lost();
      return;
    }
    memcpy(&shadow_[row][col], line + col, end - col);
    col = end;
  }
}

void Lcd::setGlyph(uint8_t slot, const uint8_t rows[8]) {
  if (slot < 1 || slot > 7) return;
  if (!present_ && !tryReconnect()) return;
  if ((glyphKnown_ & (1u << slot)) && memcmp(glyphs_[slot], rows, 8) == 0) return;

  // The pattern goes into CGRAM; the next print() sets the display address again before it writes.
  uint8_t bytes[4 * 9];
  size_t n = pack(bytes, static_cast<uint8_t>(0x40 | (slot << 3)), false, backlightBit_);
  for (size_t i = 0; i < 8; i++) n += pack(bytes + n, static_cast<uint8_t>(rows[i] & 0x1F), true, backlightBit_);
  if (!sendRaw(bytes, n)) {
    lost();
    return;
  }
  memcpy(glyphs_[slot], rows, 8);
  glyphKnown_ |= static_cast<uint8_t>(1u << slot);
}

void Lcd::setBacklight(bool on) {
  backlightBit_ = on ? 0x08 : 0x00;
  if (present_ && !expander(0)) lost();
}

void Lcd::setBrightness(int percent) {
  if (!present_) return;
  if (pwmBacklight_) {
#if PIN_LCD_BACKLIGHT_PWM >= 0
    ledcWrite(PIN_LCD_BACKLIGHT_PWM, constrain(percent, 0, 100) * 255 / 100);
#endif
    return;
  }
  static int lastOn = -1;
  const int on = percent >= 20 ? 1 : 0;  // the day brightness can never be set below 20
  if (on != lastOn) {
    lastOn = on;
    setBacklight(on == 1);
  }
}
