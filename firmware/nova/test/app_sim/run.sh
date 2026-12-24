#!/usr/bin/env bash
# Builds and runs the host simulation of the real App (app.cpp) against fake hardware.
#
#   test/app_sim/run.sh [BT=0|1] [startMs ...]      (ANIM="0" or ANIM="1" in the environment tests only that variant)
#
# BT is the NOVA_BT_SPEAKER option of config.h, and every run is done with NOVA_ANIMATIONS 0 and 1.Every startMs is the value millis() has at power-up;
# the default runs 5000 and 4294960000 so the millis() wrap is covered. The firmware sources are copied to a
# temporary folder first, so edits made while the test runs cannot disturb it.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
FW="$HERE/../.."

find_arduinojson() {
  local candidate
  for candidate in \
    "${ARDUINOJSON_DIR:-}" \
    "$HOME/Study/Arduino/libraries/ArduinoJson/src" \
    "$HOME/Documents/Arduino/libraries/ArduinoJson/src" \
    "$HOME/Arduino/libraries/ArduinoJson/src"; do
    if [ -n "$candidate" ] && [ -f "$candidate/ArduinoJson.h" ]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

JSON_DIR="$(find_arduinojson)" || {
  echo "ArduinoJson not found. Install it in the Arduino IDE (Library Manager) or set ARDUINOJSON_DIR to its src folder." >&2
  exit 1
}

BT="${1:-0}"
shift || true
starts=("$@")
[ ${#starts[@]} -eq 0 ] && starts=(5000 4294960000)

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/fw"
cp "$FW"/*.h "$FW"/app.cpp "$FW"/hw_buttons.cpp "$FW"/nova_ui.cpp "$FW"/nova_anim.cpp "$FW"/nova_core.cpp "$FW"/nova_json.cpp "$FW"/nova_ota.cpp "$WORK/fw/"
cp "$FW"/test/fixtures/sync_response.json "$WORK/fw/"
sed -i.bak -E "s|^#define NOVA_BT_SPEAKER .*|#define NOVA_BT_SPEAKER $BT|" "$WORK/fw/config.h"

# ANIM lists the NOVA_ANIMATIONS settings to test (default both): 0 checks the exact display text,
# 1 checks the behaviour and the rules of the display with every animation running.
status=0
for anim in ${ANIM:-0 1}; do
  sed -i.bak -E "s|^#define NOVA_ANIMATIONS .*|#define NOVA_ANIMATIONS $anim|" "$WORK/fw/config.h"
  "${CXX:-c++}" -std=c++17 -O1 -Wall -Wextra -Wno-unused-parameter \
    -DFIXTURE_PATH="\"$WORK/fw/sync_response.json\"" \
    -I "$HERE/shim" -I "$WORK/fw" -I "$HERE" -I "$JSON_DIR" \
    "$HERE/test_app.cpp" "$HERE/fakes.cpp" "$WORK/fw/app.cpp" "$WORK/fw/hw_buttons.cpp" "$WORK/fw/nova_ui.cpp" \
    "$WORK/fw/nova_anim.cpp" "$WORK/fw/nova_core.cpp" "$WORK/fw/nova_json.cpp" "$WORK/fw/nova_ota.cpp" -o "$WORK/test_app$anim"

  for s in "${starts[@]}"; do
    echo "== app_sim BT=$BT ANIM=$anim start=$s"
    "$WORK/test_app$anim" "$s" || status=1
  done
done
exit $status
