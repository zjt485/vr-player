#!/bin/bash
set -eu
if test -d build/Smoke.xcresult; then
    xcrun xcresulttool get test-results summary --path build/Smoke.xcresult > sim-result/summary.json || true
    xcrun xcresulttool export attachments --path build/Smoke.xcresult --output-path sim-result/screens || true
fi
if test -s sim-result/udid; then
    id=$(cat sim-result/udid)
    xcrun simctl io "$id" screenshot sim-result/final.png || true
    xcrun simctl shutdown "$id" || true
    xcrun simctl delete "$id" || true
fi
