#!/usr/bin/env bash
# Compiles a few firmware files with a small stub sketch, so one module can be checked before the rest exist.
#
#   test/compile_subset.sh NAME STUB.ino [FILE.cpp ...]
#
# Always included: every *.h, config.h and the finished modules nova_core, nova_json, nova_tone, hw_lcd,
# hw_buttons and hw_audio. The extra .cpp files you list are added to them. Nothing is uploaded.
#
# Environment:
#   NAME                      keeps parallel builds apart (use your own letter)
#   NOVA_FQBN                 another board setup, e.g. esp32:esp32:esp32:PartitionScheme=huge_app
#   NOVA_DEFINES              options changed in the scratch copy of config.h, e.g. "NOVA_BT_SPEAKER=1 NOVA_AUDIO=NOVA_AUDIO_BUZZER"
#   NOVA_WARNINGS             arduino-cli warning level: none (default), default, more, all
#   NOVA_ALLOW_LINK_ERRORS=1  succeed when the only problems are functions missing from modules that do not
#                             exist yet. Real compile errors still fail.
set -euo pipefail

name="${1:?usage: compile_subset.sh NAME STUB.ino [FILE.cpp ...]}"
stub="${2:?usage: compile_subset.sh NAME STUB.ino [FILE.cpp ...]}"
shift 2

firmware="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=env.sh
. "$(dirname "$0")/env.sh"

work="/tmp/nova-check-$name"
sketch="$work/sketch/check_$name"
rm -rf "$work/sketch"
mkdir -p "$sketch"

cp "$firmware"/*.h "$sketch"/
for file in nova_core.cpp nova_json.cpp nova_tone.cpp hw_lcd.cpp hw_buttons.cpp hw_audio.cpp "$@"; do
  cp "$firmware/$file" "$sketch"/
done
cp "$stub" "$sketch/check_$name.ino"

for pair in ${NOVA_DEFINES:-}; do
  key="${pair%%=*}"
  value="${pair#*=}"
  sed -i.bak -E "s|^#define ${key} .*|#define ${key} ${value}|" "$sketch/config.h"
done
rm -f "$sketch/config.h.bak"

log="$work/compile.log"
status=0
"$CLI" compile --fqbn "$FQBN" --libraries "$LIBS" --build-path "$work/build" \
  --warnings "${NOVA_WARNINGS:-none}" "$sketch" >"$log" 2>&1 || status=$?
cat "$log"

if [ "$status" -ne 0 ] && [ "${NOVA_ALLOW_LINK_ERRORS:-0}" = "1" ]; then
  if ! grep -qE '^[^ ]+:[0-9]+:[0-9]+: (fatal )?error' "$log" && grep -qE 'undefined reference|dangerous relocation' "$log"; then
    echo "COMPILE OK. Only functions from modules that do not exist yet are missing at the link step."
    exit 0
  fi
fi
exit "$status"
