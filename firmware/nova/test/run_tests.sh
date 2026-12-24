#!/usr/bin/env bash
# Builds and runs the hardware-free firmware tests on this computer, no ESP32 needed.
#
#   test/run_tests.sh              run every test/test_*.cpp
#   test/run_tests.sh test_ui ...  run only these
#
# test_<x>.cpp has its own main() and is linked with nova_core, nova_json, nova_tone and, when it exists,
# ../nova_<x>.cpp. Needs a C++17 compiler (clang or g++) and the ArduinoJson library.
set -euo pipefail
cd "$(dirname "$0")"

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

OUT_DIR="$(mktemp -d)"
trap 'rm -rf "$OUT_DIR"' EXIT

if [ "$#" -gt 0 ]; then
  tests=("$@")
else
  shopt -s nullglob
  tests=(test_*.cpp)
  tests=("${tests[@]%.cpp}")
fi

base=(../nova_core.cpp ../nova_json.cpp ../nova_tone.cpp)
status=0
for name in "${tests[@]}"; do
  name="${name%.cpp}"
  unit="../nova_${name#test_}.cpp"
  sources=("${base[@]}")
  if [ -f "$unit" ] && [[ " ${base[*]} " != *" $unit "* ]]; then sources+=("$unit"); fi
  # test_anim feeds the real Ui output into the Animator.
  if [ "$name" = "test_anim" ]; then sources+=(../nova_ui.cpp); fi

  echo "== $name"
  "${CXX:-c++}" -std=c++17 -Wall -Wextra -Wno-unused-parameter \
    -DFIXTURE_PATH="\"$PWD/fixtures/sync_response.json\"" \
    -I.. -I"$JSON_DIR" \
    "$name.cpp" "${sources[@]}" -o "$OUT_DIR/$name"
  "$OUT_DIR/$name" || status=1
done

# The whole App against fake hardware, with and without Bluetooth built in (only when no test was named).
if [ "$#" -eq 0 ]; then
  app_sim/run.sh 0 || status=1
  app_sim/run.sh 1 || status=1
  # The real download code of ota.cpp against a fake network and Update library.
  ota_sim/run.sh || status=1
fi
exit $status
