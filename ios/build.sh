#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="$PWD/build"
mkdir -p "$out"
xcodebuild -version
if ! xcrun -sdk iphoneos metal -v >/dev/null 2>&1; then
    xcodebuild -downloadComponent MetalToolchain
fi
xcodebuild -project ios/VRFlow.xcodeproj -target VRFlow -sdk iphoneos \
    -configuration Release CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO \
    CONFIGURATION_BUILD_DIR="$out/Products" OBJROOT="$out/Objects" \
    SYMROOT="$out/Symbols" build
app="$out/Products/VRFlow.app"
test -s "$app/default.metallib"
test -x "$app/VRFlow"
xcrun lipo -verify_arch arm64 "$app/VRFlow"
plutil -lint "$app/Info.plist"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/Payload"
ditto "$app" "$stage/Payload/VRFlow.app"
(cd "$stage" && ditto -c -k --keepParent Payload "$out/VRFlow.ipa")
unzip -tq "$out/VRFlow.ipa"
