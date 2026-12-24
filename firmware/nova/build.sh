#!/usr/bin/env bash
# Compiles the whole Nova sketch for the ESP32 DevKit V1 without uploading it.
# For everyday use the Arduino IDE is simpler; this is handy for checking the code from a terminal.
# It uses the Huge APP partition scheme (see test/env.sh), because the default one is too small for this firmware.
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=test/env.sh
. test/env.sh

"$CLI" compile --fqbn "$FQBN" --libraries "$LIBS" --build-path "${NOVA_BUILD_DIR:-/tmp/nova-build}" "$@" .
