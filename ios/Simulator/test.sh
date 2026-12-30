#!/bin/bash
set -euo pipefail
id=$(cat sim-result/udid)
xcodebuild -project build/sim/VRFlow.xcodeproj -scheme Smoke -configuration Debug \
  -destination "platform=iOS Simulator,id=$id" -derivedDataPath "$PWD/build/Derived" \
  -resultBundlePath "$PWD/build/Smoke.xcresult" -parallel-testing-enabled NO \
  -maximum-concurrent-test-simulator-destinations 1 -only-testing:SmokeTests \
  test 2>&1 | tee sim-result/xcodebuild.log
