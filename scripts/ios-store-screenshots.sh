#!/usr/bin/env bash
# The App Store screenshots (docs/app-store/README.md, step 7), what `make ios-store-screenshots` runs after it has
# built the shared layer and made the Xcode project: 6.9-inch iPhone (1320 x 2868) and 13-inch iPad (2064 x 2752),
# upright, in English, into docs/app-store/screenshots/{iphone,ipad}/.
#
# The data is the Play screenshots' scene (docs/google-play/screenshots/scene.cjs): a botdot on this computer, on
# 127.0.0.1 and a free port, with the tests' stand-in Claude and made-up bots, mail and contractors, no real person and
# no sign-in. It stops when this script ends. Every pixel is the app's own: the StoreShots test
# (ios/BotDotTests/StoreShotsTests.swift) shows each screen in the app's window, and this script takes the simulator's
# picture of it with its status bar set to 9:41, full battery and full signal. Each device is a simulator made for the
# run and deleted after it. The pictures are saved as 24-bit PNG (no alpha).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT="$ROOT/docs/app-store/screenshots"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/store-shots.XXXXXX")
SCENE_PID=""
XCODEBUILD_PID=""
SIMS=()

finish() {
  if [ -n "$XCODEBUILD_PID" ]; then kill "$XCODEBUILD_PID" 2>/dev/null || true; wait "$XCODEBUILD_PID" 2>/dev/null || true; fi
  for udid in "${SIMS[@]+"${SIMS[@]}"}"; do
    xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true
    xcrun simctl delete "$udid" >/dev/null 2>&1 || true
  done
  if [ -n "$SCENE_PID" ]; then
    touch "$WORK/scene/stop"
    for _ in $(seq 1 50); do kill -0 "$SCENE_PID" 2>/dev/null || break; sleep 0.2; done
    kill "$SCENE_PID" 2>/dev/null || true
  fi
  rm -rf "$WORK"
}
trap finish EXIT

# The newest plain iOS runtime (not one made for a single device), 26.0 or later: the app's minimum.
RUNTIME=$(xcrun simctl list runtimes available --json | python3 -c '
import json, re, sys
best = None
for r in json.load(sys.stdin)["runtimes"]:
    m = re.search(r"\.iOS-(\d+)-(\d+)$", r["identifier"])
    if m and (int(m.group(1)), int(m.group(2))) >= (26, 0) and (best is None or (int(m.group(1)), int(m.group(2))) > best[0]):
        best = ((int(m.group(1)), int(m.group(2))), r["identifier"])
print(best[1] if best else "")')
[ -n "$RUNTIME" ] || { echo "No iOS 26 or later simulator runtime: add one in Xcode (Settings, Components)"; exit 1; }

mkdir -p "$WORK/scene"
(cd "$ROOT" && exec node docs/google-play/screenshots/scene.cjs "$WORK/scene" >"$WORK/scene.log" 2>&1) &
SCENE_PID=$!
for _ in $(seq 1 180); do [ -f "$WORK/scene/scene.json" ] && break; kill -0 "$SCENE_PID" 2>/dev/null || break; sleep 1; done
[ -f "$WORK/scene/scene.json" ] || { cat "$WORK/scene.log"; echo "The scene did not start"; exit 1; }

# shoot <folder> <device type> <width> <height>
shoot() {
  local folder=$1 type=$2 width=$3 height=$4
  local udid shots="$WORK/$folder" pictures="$WORK/$folder-pictures"
  udid=$(xcrun simctl create "botdot store $folder" "$type" "$RUNTIME")
  SIMS+=("$udid")
  xcrun simctl boot "$udid"
  xcrun simctl bootstatus "$udid" >/dev/null
  # U.S. English, whatever this Mac's region: a new simulator takes the Mac's (numbers as 3.000, dates as 21 Dec).
  xcrun simctl spawn "$udid" defaults write -g AppleLanguages -array en-US
  xcrun simctl spawn "$udid" defaults write -g AppleLocale -string en_US
  xcrun simctl shutdown "$udid"
  xcrun simctl boot "$udid"
  xcrun simctl bootstatus "$udid" >/dev/null
  xcrun simctl ui "$udid" appearance dark
  xcrun simctl status_bar "$udid" override --time 9:41 --dataNetwork wifi --wifiMode active --wifiBars 3 \
    --cellularMode active --cellularBars 4 --operatorName '' --batteryState discharging --batteryLevel 100
  mkdir -p "$shots" "$pictures"
  (cd "$ROOT/ios" && TEST_RUNNER_STORE_SHOTS="$shots" TEST_RUNNER_STORE_SCENE="$WORK/scene/scene.json" \
    xcodebuild test -project BotDot.xcodeproj -scheme BotDot -destination "platform=iOS Simulator,id=$udid" \
    -derivedDataPath build -only-testing:BotDotTests/StoreShots >"$WORK/$folder.log" 2>&1) &
  XCODEBUILD_PID=$!
  # The test writes ready/<name> when a screen is on show and waits until it is gone.
  while kill -0 "$XCODEBUILD_PID" 2>/dev/null; do
    if [ -f "$shots/ready" ]; then
      local name
      name=$(cat "$shots/ready")
      xcrun simctl io "$udid" screenshot --type=png "$pictures/$name.png" >"$WORK/shot.log" 2>&1 || { cat "$WORK/shot.log"; exit 1; }
      node "$ROOT/docs/google-play/png.cjs" rgb "$pictures/$name.png"
      rm -f "$shots/ready"
    fi
    sleep 0.2
  done
  local ok=0
  wait "$XCODEBUILD_PID" || ok=$?
  XCODEBUILD_PID=""
  if [ "$ok" -ne 0 ]; then tail -40 "$WORK/$folder.log"; echo "The StoreShots test failed on the $folder"; exit 1; fi
  grep -q "Test Case.*StoreShots.*passed" "$WORK/$folder.log" || { tail -40 "$WORK/$folder.log"; echo "The StoreShots test did not run on the $folder"; exit 1; }
  node -e '
    const { info } = require(process.argv[1]); const fs = require("node:fs"); const [dir, w, h] = process.argv.slice(2);
    for (const f of fs.readdirSync(dir)) { const i = info(fs.readFileSync(`${dir}/${f}`));
      if (i.width !== +w || i.height !== +h || i.alpha) { console.error(`${f}: ${i.width} x ${i.height}${i.alpha ? " with alpha" : ""}, not ${w} x ${h}`); process.exit(1); } }' \
    "$ROOT/docs/google-play/png.cjs" "$pictures" "$width" "$height"
  # Only a whole set replaces the pictures in the repository.
  rm -rf "$OUT/$folder"
  mkdir -p "$OUT/$folder"
  cp "$pictures"/*.png "$OUT/$folder/"
  ls "$OUT/$folder" | sed "s|^|wrote docs/app-store/screenshots/$folder/|"
  xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true
}

shoot iphone com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro-Max 1320 2868
shoot ipad com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M5-12GB 2064 2752
