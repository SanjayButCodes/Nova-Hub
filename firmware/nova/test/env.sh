# Finds the Arduino command line tool and the libraries folder. Sourced by the other scripts.

find_arduino_cli() {
  local candidate
  for candidate in \
    "${ARDUINO_CLI:-}" \
    "$(command -v arduino-cli 2>/dev/null || true)" \
    "/Applications/Arduino IDE.app/Contents/Resources/app/lib/backend/resources/arduino-cli"; do
    if [ -n "$candidate" ] && [ -x "$candidate" ]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

find_libraries() {
  local candidate
  for candidate in \
    "${NOVA_LIBRARIES:-}" \
    "$HOME/Study/Arduino/libraries" \
    "$HOME/Documents/Arduino/libraries" \
    "$HOME/Arduino/libraries"; do
    if [ -n "$candidate" ] && [ -f "$candidate/ArduinoJson/src/ArduinoJson.h" ]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

CLI="$(find_arduino_cli)" || { echo "arduino-cli not found. Set ARDUINO_CLI to its path." >&2; exit 1; }
LIBS="$(find_libraries)" || { echo "ArduinoJson not found. Install it in the Arduino IDE or set NOVA_LIBRARIES to your libraries folder." >&2; exit 1; }
# The firmware needs the Huge APP partition (3 MB app); the default 1.25 MB one ends in "Sketch too big". NOVA_FQBN overrides this.
FQBN="${NOVA_FQBN:-esp32:esp32:esp32:PartitionScheme=huge_app}"
