// 16x2 character display behind an I2C backpack (PCF8574).
#pragma once

#include <Arduino.h>

class Lcd {
 public:
  // Starts the I2C bus and looks for the display. Returns false when nothing answers.
  // A display that is missing or stops answering later is looked for again by itself.
  bool begin(uint8_t preferredAddress);
  bool present() const { return present_; }
  // 0-100. With a PWM backlight pin this really dims; on a plain backpack it is only on or off.
  void setBrightness(int percent);
  // Writes up to 16 characters to a row. Only characters that changed are sent over I2C.
  // The codes 1 to 7 draw the custom characters set with setGlyph().
  void print(uint8_t row, const char* text);
  // Defines custom character `slot` (1-7) from 8 pixel rows of 5 bits. Nothing is sent when it is unchanged.
  // Call it before print(): a slot that changes redraws every place that shows it.
  void setGlyph(uint8_t slot, const uint8_t rows[8]);
  void clear();

 private:
  bool sendRaw(const uint8_t* bytes, size_t count);
  bool expander(uint8_t data);
  bool write4(uint8_t nibble);
  bool send(uint8_t value, bool rs);
  bool sendRun(uint8_t row, size_t col, const char* chars, size_t count);
  void setBacklight(bool on);
  bool findDisplay();
  bool resetController();
  bool connect();
  bool tryReconnect();
  void resync();
  void lost();

  uint8_t preferred_ = 0x27;
  uint8_t address_ = 0x27;
  bool present_ = false;
  uint8_t backlightBit_ = 0x08;
  bool pwmBacklight_ = false;
  uint32_t nextTryMs_ = 0;     // when a missing display is looked for again
  uint32_t nextResyncMs_ = 0;  // when the display is set up again, in case it lost power
  char shadow_[2][16];
  uint8_t glyphs_[8][8] = {};
  uint8_t glyphKnown_ = 0;  // bit n: the display holds glyphs_[n]; cleared when it may have lost them
};
