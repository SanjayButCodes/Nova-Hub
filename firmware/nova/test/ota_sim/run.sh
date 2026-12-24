#!/usr/bin/env bash
# Builds and runs the host test of the real download code (ota.cpp) against a fake HTTP client, Update library
# and partition table. Needs macOS (the SHA-256 comes from CommonCrypto) and a C++17 compiler.
#
#   test/ota_sim/run.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
FW="$HERE/../.."

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

if [ "$(uname)" != "Darwin" ]; then
  echo "== ota_sim skipped (needs macOS CommonCrypto)"
  exit 0
fi

# The sources are copied first, so edits made while the test runs cannot disturb it.
mkdir "$WORK/fw"
cp "$FW"/*.h "$FW"/ota.cpp "$FW"/nova_ota.cpp "$FW"/nova_core.cpp "$WORK/fw/"

echo "== ota_sim"
"${CXX:-c++}" -std=c++17 -Wall -Wextra -Wno-unused-parameter -Wno-deprecated-declarations \
  -I "$HERE/shim" -I "$WORK/fw" \
  "$HERE/test_ota_download.cpp" "$WORK/fw/ota.cpp" "$WORK/fw/nova_ota.cpp" "$WORK/fw/nova_core.cpp" -o "$WORK/test_ota_download"
"$WORK/test_ota_download"
