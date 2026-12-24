// Small types shared by the network code (Net, Portal) and the app.
#pragma once

#include <stdint.h>

#include <string>

enum class NetMode : uint8_t {
  Station,  // joined to the home Wi-Fi and talking to the Nova Hub server
  Hotspot,  // the Nova's own Wi-Fi network with the setup page
  Off,      // Wi-Fi switched off (Bluetooth speaker mode)
};

struct HotspotSettings {
  std::string ssid = "Nova-Hub";
  std::string password;     // empty = open network, otherwise at least 8 characters
  std::string redirectUrl;  // empty = phones are sent to the Nova's own setup page
};
