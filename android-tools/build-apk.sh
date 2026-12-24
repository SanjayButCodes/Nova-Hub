#!/usr/bin/env bash
# Builds the web app, syncs it into the Capacitor Android project and assembles an APK/AAB.
# Usage: android-tools/build-apk.sh [release|bundle]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="${1:-debug}"

# macOS ships a /usr/bin/java stub that fails without a JDK, so run it instead of command -v.
if ! java -version >/dev/null 2>&1; then
  JDK_HOME="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
  [ -x "$JDK_HOME/bin/java" ] || { echo "No java on PATH and $JDK_HOME missing" >&2; exit 1; }
  export JAVA_HOME="$JDK_HOME"
  export PATH="$JAVA_HOME/bin:$PATH"
fi
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"

cd "$ROOT"
npx vite build
npx cap sync android

cd "$ROOT/android"
case "$MODE" in
  debug)
    ./gradlew assembleDebug
    OUT="app/build/outputs/apk/debug/app-debug.apk"
    ;;
  release | bundle)
    [ -f keystore.properties ] || { echo "android/keystore.properties missing: cannot sign a release build" >&2; exit 1; }
    if [ "$MODE" = bundle ]; then
      ./gradlew bundleRelease
      OUT="app/build/outputs/bundle/release/app-release.aab"
    else
      ./gradlew assembleRelease
      OUT="app/build/outputs/apk/release/app-release.apk"
    fi
    ;;
  *)
    echo "Unknown mode '$MODE' (use: debug | release | bundle)" >&2
    exit 1
    ;;
esac

echo "Output: $ROOT/android/$OUT"
ls -lh "$OUT" | awk '{print "Size:   " $5}'
