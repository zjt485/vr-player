#!/bin/bash
set -euo pipefail
mkdir -p sim-result build/sim
cp tests/portraits/credits.txt sim-result/
xcodebuild -version | tee sim-result/platform.txt
cp -R ios/VRFlow ios/VRFlow.xcodeproj build/sim/
python3 ios/Simulator/project.py
cp tests/portraits/PortraitTests.swift build/sim/SmokeTests.swift
python3 tests/portraits/configure.py
swiftc -frontend -parse build/sim/VRFlow/VRFlowApp.swift build/sim/SmokeTests.swift
if ! xcrun -sdk iphonesimulator metal -v >/dev/null 2>&1; then
  xcodebuild -downloadComponent MetalToolchain
fi
runtime=$(xcrun simctl list runtimes available -j | python3 -c '
import json,sys
rs=[r for r in json.load(sys.stdin)["runtimes"] if r["isAvailable"] and "SimRuntime.iOS-" in r["identifier"]]
print(max(rs,key=lambda r: tuple(map(int,r["version"].split("."))))["identifier"])')
id=$(xcrun simctl create PortraitCheck com.apple.CoreSimulator.SimDeviceType.iPhone-15-Pro "$runtime")
echo "VRTEST iPhone 15 Pro $runtime $id" | tee -a sim-result/platform.txt
echo "$id" > sim-result/udid
xcrun simctl boot "$id"
bash ios/Simulator/test.sh
