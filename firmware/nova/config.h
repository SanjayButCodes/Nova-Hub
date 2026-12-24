// Nova hardware settings. Edit this file if your wiring differs from the table below.
//
//   ESP32 DevKit V1          Part
//   ---------------          ----------------------------------------------
//   GPIO25 (SDA)  ---------  LCD backpack SDA
//   GPIO33 (SCL)  ---------  LCD backpack SCL
//   VIN (5 V)     ---------  LCD backpack VCC       (the LCD needs 5 V)
//   GND           ---------  LCD backpack GND
//
//   GPIO34  -- button A -- GND    next page (hold: previous page)
//   GPIO35  -- button B -- GND    action    (start/pause the timer, next item)
//   GPIO34 and GPIO35 have no internal pull-up: add a 10 k resistor from each to 3V3.
//   GPIO14  -- button C -- GND    sync now  (hold 3 s: setup hotspot)
//
//   GPIO26  ---------------  MAX98357A BCLK
//   GPIO32  ---------------  MAX98357A LRC
//   GPIO27  ---------------  MAX98357A DIN
//   5 V (VIN) or 3V3  -----  MAX98357A VIN          (5 V is louder)
//   GND     ---------------  MAX98357A GND
//   Speaker 4-8 ohm to the MAX98357A + and - outputs.
//   Leave SD and GAIN unconnected.
#pragma once

#define NOVA_FIRMWARE_VERSION "1.0"

// ---- LCD (16x2 with an I2C backpack) -------------------------------------------------
#define PIN_I2C_SDA 25
#define PIN_I2C_SCL 33
#define LCD_I2C_ADDRESS 0x27  // The Nova also tries 0x3F by itself.
// Optional: a GPIO that switches the backlight through a transistor, so it can really dim.
// Use -1 for the plain backpack (the backlight is then only on or off).
#define PIN_LCD_BACKLIGHT_PWM -1

// 1 = animated display (start-up plane, page transitions, small icons); 0 = plain text, as before.
#ifndef NOVA_ANIMATIONS
#define NOVA_ANIMATIONS 1
#endif

// ---- Buttons (to GND; pins 34 to 39 are input only and need an external 10 k pull-up to 3V3) ---------------------------------
#define PIN_BTN_A 34
#define PIN_BTN_B 35
#define PIN_BTN_C 14

// ---- Sound ---------------------------------------------------------------------------------
#define NOVA_AUDIO_NONE 0    // no speaker yet, the Nova stays silent
#define NOVA_AUDIO_I2S 1     // MAX98357A amplifier and speaker
#define NOVA_AUDIO_BUZZER 2  // passive buzzer on PIN_BUZZER
#define NOVA_AUDIO NOVA_AUDIO_I2S

#define PIN_I2S_BCLK 26
#define PIN_I2S_LRC 32
#define PIN_I2S_DIN 27
#define PIN_BUZZER 18

// ---- Bluetooth speaker mode (needs the MAX98357A) ---------------------------------------------
// 1 = the app's "Bluetooth mode" turns the Nova into a Bluetooth speaker for your phone.
// It needs the partition scheme "Huge APP (3MB No OTA/1MB SPIFFS)" in Tools > Partition Scheme.
#define NOVA_BT_SPEAKER 0
#define NOVA_BT_NAME "Nova Hub"

// ---- Behaviour -----------------------------------------------------------------------------
#define NOVA_HOSTNAME "nova-hub"
#define NOVA_SETUP_SSID "Nova-Hub"             // name of the setup hotspot
#define NOVA_SETUP_PASSWORD_LENGTH 8           // the setup hotspot gets a random password this long, shown on the LCD
#define NOVA_PAGE_AUTO_MS 7000       // how long each page shows while nobody presses a button
#define NOVA_AUTO_START_MS 20000     // after this long without a button press the pages rotate by themselves
#define NOVA_LONG_PRESS_MS 700
#define NOVA_VERY_LONG_PRESS_MS 3000
#define NOVA_HOTSPOT_IDLE_EXIT_MS (15UL * 60UL * 1000UL)  // a hotspot that nobody uses closes itself
