#!/usr/bin/env bash
# Compiles the WHOLE sketch from a scratch copy, optionally with some config.h options changed. Nothing is uploaded.
#
#   test/compile_variant.sh NAME [OPTION=VALUE ...]
#
# Examples:
#   test/compile_variant.sh plain
#   test/compile_variant.sh bt NOVA_BT_SPEAKER=1
#   test/compile_variant.sh buzzer NOVA_AUDIO=NOVA_AUDIO_BUZZER
#
# NAME keeps parallel builds apart. The firmware does not fit the default partition scheme, so this uses
# "Huge APP" unless NOVA_FQBN says otherwise. NOVA_WARNINGS=more shows compiler warnings.
set -euo pipefail

name="${1:?usage: compile_variant.sh NAME [OPTION=VALUE ...]}"
shift

firmware="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=env.sh
. "$(dirname "$0")/env.sh"

work="/tmp/nova-variant-$name"
sketch="$work/sketch/nova"
rm -rf "$work/sketch"
mkdir -p "$sketch"
cp "$firmware"/*.h "$firmware"/*.cpp "$firmware/nova.ino" "$sketch"/

for pair in "$@"; do
  key="${pair%%=*}"
  value="${pair#*=}"
  sed -i.bak -E "s|^#define ${key} .*|#define ${key} ${value}|" "$sketch/config.h"
done
rm -f "$sketch/config.h.bak"

"$CLI" compile --fqbn "${NOVA_FQBN:-esp32:esp32:esp32:PartitionScheme=huge_app}" --libraries "$LIBS" \
  --build-path "$work/build" --warnings "${NOVA_WARNINGS:-none}" "$sketch"
