// Small types shared by the network code (Net, Portal) and the app.
#pragma once

#include <stdint.h>

#include <string>

enum class NetMode : uint8_t {
  Station,  // joined to the home Wi-Fi and talking to the Nova Hub server
  Hotspot,  // the Nova's own Wi-Fi network with the setup page
  Off,      // Wi-Fi switched off (Bluetooth speaker mode)
};

// What a phone gets after joining the hotspot while the Nova is on the home Wi-Fi.
enum class HotspotRedirect : uint8_t {
  Home,    // the Nova's own page, stored in the program, works with no internet
  Custom,  // a web address chosen in the web app
  None,    // nothing opens by itself
};

struct HotspotSettings {
  std::string ssid = "Nova-Hub";
  std::string password;     // empty = open network, otherwise at least 8 characters
  HotspotRedirect redirectMode = HotspotRedirect::Home;
  std::string redirectUrl;  // only used with HotspotRedirect::Custom
};

// "none" and "default" mean what they say. Anything else is a custom link when one came with it, else the
// default page (an older server only sends the link).
inline HotspotRedirect parseRedirectMode(const std::string& mode, const std::string& url) {
  if (mode == "none") return HotspotRedirect::None;
  if (mode == "default") return HotspotRedirect::Home;
  return url.empty() ? HotspotRedirect::Home : HotspotRedirect::Custom;
}
