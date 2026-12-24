// Nova Hub desk assistant for the ESP32 DevKit V1.
// Board: "ESP32 Dev Module". Library needed: ArduinoJson 7 (Library Manager). Pins and options: config.h.
// Also choose Tools > Partition Scheme > "Minimal SPIFFS (1.9MB APP with OTA/190KB SPIFFS)": two app slots, so the web app can
// update the firmware over Wi-Fi. "Huge APP (3MB No OTA/1MB SPIFFS)" also works, but then updates only go by cable
// (the Nova answers a firmware update with "NO OTA SLOT"). The default scheme is too small ("Sketch too big").
#include "app.h"

static App app;

void setup() { app.begin(); }

void loop() { app.loop(); }
