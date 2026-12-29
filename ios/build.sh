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
xcrun lipo "$app/VRFlow" -verify_arch arm64
plutil -lint "$app/Info.plist"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/Payload"
ditto "$app" "$stage/Payload/VRFlow.app"
rm -f "$out/VRFlow.ipa"
(cd "$stage" && zip -qr "$out/VRFlow.ipa" Payload)
unzip -tq "$out/VRFlow.ipa"
unzip -Z1 "$out/VRFlow.ipa" > "$stage/contents"
for file in VRFlow default.metallib Info.plist; do
    grep -Fx "Payload/VRFlow.app/$file" "$stage/contents"
done
shasum -a 256 "$out/VRFlow.ipa"
