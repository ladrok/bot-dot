#!/usr/bin/env bash
# The iOS app's App Store archive (#1365, #1409, ADR 242), on a Mac with Xcode, XcodeGen, a JDK 21 and the Android SDK.
#
#   IOS_VERSION=1.0 IOS_BUILD=7 scripts/ios-archive.sh --unsigned
#   IOS_VERSION=1.0 IOS_BUILD=7 APPLE_TEAM_ID=… ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=AuthKey.p8 \
#     IOS_KEYCHAIN=~/dist.keychain-db scripts/ios-archive.sh --upload | --export
#   … scripts/ios-archive.sh <mode> --prebuilt-framework
#
# It builds the shared data layer's Release framework (make ios and the iOS CI job link the Debug one, which links in
# seconds where Release takes minutes), or with --prebuilt-framework takes the one already in
# android/shared/build/XCFrameworks/release and fails if it is not there: ios.yml's framework job builds it for the jobs
# that archive (#2666), which then need no JDK, Android SDK or Gradle. With that framework it makes the Xcode project
# from ios/project.yml and archives the Release configuration for a device, then checks that the app and each extension
# in the archive say IOS_VERSION and IOS_BUILD. --unsigned stops there: no Apple account, the check that the Release
# build links (ios.yml). --upload signs by hand for the App Store and uploads the build to App Store Connect, where
# TestFlight's internal testers get it (ios-release.yml); --export does the same but keeps the .ipa in
# ios/build/release/export and uploads nothing. Signing by hand: the Apple Distribution identity of APPLE_TEAM_ID in
# the keychain IOS_KEYCHAIN (which must be in the search list), and for each app and extension target an App Store
# profile with that certificate, found or made with the App Store Connect API key (scripts/ios-profiles.js) and
# installed where Xcode looks (IOS_PROFILES_DIR). Automatic signing would want development profiles, which need a
# registered device.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODE="${1:-}"
case "$MODE" in
  --unsigned|--upload|--export) ;;
  *) MODE="" ;;
esac
PREBUILT="${2:-}"
if [ -z "$MODE" ] || [ $# -gt 2 ] || { [ $# = 2 ] && [ "$PREBUILT" != --prebuilt-framework ]; }; then
  echo "usage: $0 --unsigned | --upload | --export [--prebuilt-framework]" >&2
  exit 2
fi

VERSION="${IOS_VERSION:-}"
BUILD="${IOS_BUILD:-}"
# The App Store takes a version of one to three numbers and a build number that only grows.
echo "$VERSION" | grep -qE '^(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*)){0,2}$' || { echo "Not a version: '$VERSION' (IOS_VERSION, like 1.0 or 1.0.1)" >&2; exit 2; }
echo "$BUILD" | grep -qE '^[1-9][0-9]*$' || { echo "Not a build number: '$BUILD' (IOS_BUILD)" >&2; exit 2; }

FRAMEWORK="$ROOT/android/shared/build/XCFrameworks/release/BotdotShared.xcframework"
if [ -n "$PREBUILT" ]; then
  for FILE in Info.plist ios-arm64/BotdotShared.framework/BotdotShared; do
    [ -f "$FRAMEWORK/$FILE" ] || { echo "No built Release framework: $FRAMEWORK/$FILE is missing (--prebuilt-framework)" >&2; exit 2; }
  done
fi

CERT_SHA1=""
if [ "$MODE" != --unsigned ]; then
  for NAME in APPLE_TEAM_ID ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_PATH IOS_KEYCHAIN; do
    [ -n "${!NAME:-}" ] || { echo "$NAME is missing: $MODE needs the team, the App Store Connect API key and the keychain with the distribution certificate" >&2; exit 2; }
  done
  [ -f "$ASC_KEY_PATH" ] || { echo "No key file at ASC_KEY_PATH" >&2; exit 2; }
  [ -f "$IOS_KEYCHAIN" ] || { echo "No keychain at IOS_KEYCHAIN" >&2; exit 2; }
  # Absolute, as the archive runs in ios/; and without spaces, as xcodebuild splits OTHER_CODE_SIGN_FLAGS on them.
  IOS_KEYCHAIN="$(cd "$(dirname "$IOS_KEYCHAIN")" && pwd)/$(basename "$IOS_KEYCHAIN")"
  case "$IOS_KEYCHAIN" in *' '*) echo "IOS_KEYCHAIN has a space in its path" >&2; exit 2 ;; esac
  # "  1) <SHA-1> "Apple Distribution: <name> (<team>)"": the one of this team.
  FOUND="$(security find-identity -v -p codesigning "$IOS_KEYCHAIN" | sed -n "s/^ *[0-9]*) \([0-9A-F]\{40\}\) \"\(Apple Distribution: .* ($APPLE_TEAM_ID)\)\"\$/\1 \2/p" | head -1)"
  [ -n "$FOUND" ] || { echo "IOS_KEYCHAIN holds no Apple Distribution identity of team $APPLE_TEAM_ID" >&2; exit 2; }
  # Named by its SHA-1: after a renewal the old and the new certificate share the name.
  CERT_SHA1="${FOUND%% *}"
  echo "Signing with \"${FOUND#* }\" ($CERT_SHA1)."
fi

# The Release framework, as the archive links it.
if [ -z "$PREBUILT" ]; then
  (cd "$ROOT/android" && "${IOS_ARCHIVE_GRADLEW:-./gradlew}" :shared:assembleBotdotSharedReleaseXCFramework --console=plain)
fi

# The project from project.yml with the Release framework for the app, the share extension and the widget, a device build that
# may be signed (project.yml turns signing off for a device, as make ios builds no device app), and the production
# push service, which an App Store profile carries (the simulator's build keeps development). Not in git.
SPEC="$ROOT/ios/project-release.yml"
sed -e 's#XCFrameworks/debug/BotdotShared\.xcframework#XCFrameworks/release/BotdotShared.xcframework#' \
    -e '/CODE_SIGNING_ALLOWED\[sdk=iphoneos\*\]/d' \
    -e 's#^\( *aps-environment:\) development$#\1 production#' "$ROOT/ios/project.yml" > "$SPEC"
if grep -q 'XCFrameworks/debug' "$SPEC" || ! grep -q 'XCFrameworks/release/BotdotShared\.xcframework' "$SPEC"; then
  echo "ios/project.yml no longer names XCFrameworks/debug/BotdotShared.xcframework: change $0 with it" >&2
  exit 1
fi
if grep -q 'aps-environment: development' "$SPEC" || ! grep -q 'aps-environment: production' "$SPEC"; then
  echo "ios/project.yml no longer sets aps-environment: development: change $0 with it" >&2
  exit 1
fi
(cd "$ROOT/ios" && xcodegen generate --spec project-release.yml --quiet)

OUT="$ROOT/ios/build/release"
ARCHIVE="$OUT/BotDot.xcarchive"
rm -rf "$OUT"
mkdir -p "$OUT"

SETTINGS=(MARKETING_VERSION="$VERSION" CURRENT_PROJECT_VERSION="$BUILD")
PROFILES_PLIST=""
if [ "$MODE" = --unsigned ]; then
  SETTINGS+=(CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO)
else
  # Each app and extension target's App Store profile, installed where Xcode looks for profiles. A target's profile
  # reaches it through BOTDOT_PROFILE_<target>, as a setting on xcodebuild's command line applies to every target.
  PROFILES_DIR="${IOS_PROFILES_DIR:-$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles}"
  node "$ROOT/scripts/ios-profiles.js" profiles "$SPEC" "$CERT_SHA1" "$PROFILES_DIR" > "$OUT/profiles.txt"
  SETTINGS+=(CODE_SIGNING_ALLOWED=YES CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM="$APPLE_TEAM_ID"
    CODE_SIGN_IDENTITY="$CERT_SHA1" OTHER_CODE_SIGN_FLAGS="--keychain $IOS_KEYCHAIN"
    'PROVISIONING_PROFILE_SPECIFIER=$(BOTDOT_PROFILE_$(TARGET_NAME))')
  while read -r TARGET BUNDLE_ID UUID; do
    SETTINGS+=("BOTDOT_PROFILE_$TARGET=$UUID")
    PROFILES_PLIST="$PROFILES_PLIST    <key>$BUNDLE_ID</key><string>$UUID</string>
"
  done < "$OUT/profiles.txt"
  [ -n "$PROFILES_PLIST" ] || { echo "scripts/ios-profiles.js gave no profile" >&2; exit 1; }
fi

(cd "$ROOT/ios" && xcodebuild archive -project BotDot.xcodeproj -scheme BotDot -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$ARCHIVE" "${SETTINGS[@]}")

# The app and each of its extensions carry this version and build (#2456): an Info.plist that names its own numbers
# instead of $(MARKETING_VERSION) and $(CURRENT_PROJECT_VERSION) uploads build 1 every time, which App Store Connect
# refuses after the first.
APP="$ARCHIVE/Products/Applications/BotDot.app"
[ -d "$APP" ] || { echo "No app in the archive at $APP" >&2; exit 1; }
# IOS_ARCHIVE_PLISTBUDDY: a stand-in for the tests (test/workflows.test.js), which run where there is no PlistBuddy.
PLISTBUDDY="${IOS_ARCHIVE_PLISTBUDDY:-/usr/libexec/PlistBuddy}"
WRONG=0
for BUNDLE in "$APP" "$APP"/PlugIns/*.appex; do
  [ -d "$BUNDLE" ] || continue
  HAS_VERSION="$("$PLISTBUDDY" -c 'Print :CFBundleShortVersionString' "$BUNDLE/Info.plist" 2>/dev/null || true)"
  HAS_BUILD="$("$PLISTBUDDY" -c 'Print :CFBundleVersion' "$BUNDLE/Info.plist" 2>/dev/null || true)"
  if [ "$HAS_VERSION" != "$VERSION" ] || [ "$HAS_BUILD" != "$BUILD" ]; then
    echo "$(basename "$BUNDLE") is $HAS_VERSION ($HAS_BUILD), not $VERSION ($BUILD): its Info.plist in ios/project.yml must take CFBundleShortVersionString from \$(MARKETING_VERSION) and CFBundleVersion from \$(CURRENT_PROJECT_VERSION)" >&2
    WRONG=1
  fi
done
[ "$WRONG" = 0 ] || exit 1

if [ "$MODE" = --unsigned ]; then
  echo "botdot $VERSION ($BUILD): the Release archive is built, unsigned; nothing is uploaded."
  exit 0
fi

# Exported for App Store Connect with the same identity and profiles: uploaded in the same step, or kept as an .ipa.
DESTINATION=upload
[ "$MODE" = --export ] && DESTINATION=export
cat > "$OUT/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>$DESTINATION</string>
  <key>teamID</key><string>$APPLE_TEAM_ID</string>
  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>$CERT_SHA1</string>
  <key>provisioningProfiles</key>
  <dict>
$PROFILES_PLIST  </dict>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
PLIST
AUTH=(-authenticationKeyPath "$ASC_KEY_PATH" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportOptionsPlist "$OUT/ExportOptions.plist" -exportPath "$OUT/export" "${AUTH[@]}"
if [ "$MODE" = --export ]; then
  echo "botdot $VERSION ($BUILD): signed for the App Store in $OUT/export; nothing is uploaded."
else
  echo "botdot $VERSION ($BUILD) is uploaded to App Store Connect: TestFlight's internal testers get it once Apple has processed it."
fi
