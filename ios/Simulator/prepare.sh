#!/bin/bash
set -euo pipefail
mkdir -p sim-result
xcodebuild -version | tee sim-result/platform.txt
runtime=$(xcrun simctl list runtimes available -j | python3 -c '
import json,sys
rs=[r for r in json.load(sys.stdin)["runtimes"] if r["isAvailable"] and int(r["version"].split(".")[0])==18 and "SimRuntime.iOS-" in r["identifier"]]
print(max(rs,key=lambda r:tuple(map(int,r["version"].split("."))))["identifier"])')
id=$(xcrun simctl create VRFlowTest com.apple.CoreSimulator.SimDeviceType.iPhone-15-Pro "$runtime")
echo "VRTEST iPhone 15 Pro $runtime $id" | tee -a sim-result/platform.txt
echo "$id" > sim-result/udid
xcrun simctl boot "$id"
python3 -m venv "$RUNNER_TEMP/fixtures"
source "$RUNNER_TEMP/fixtures/bin/activate"
pip -q install --disable-pip-version-check --retries 2 imageio-ffmpeg==0.6.0
ffmpeg=$(python -c 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())')
mkdir -p build/sim
cp -R ios/VRFlow ios/VRFlow.xcodeproj build/sim/
# High-contrast stereo marker. Left eye changes from red to green at t=30.
# The right eye stays blue. An offset grid and two asymmetric markers aid inspection.
"$ffmpeg" -loglevel error -y -f lavfi -i 'color=c=0xd62935:s=1280x640:r=12:d=60' \
  -vf "drawbox=w=iw/2:h=ih:c=0x23ca51:t=fill:enable='gte(t,30)',drawbox=x=iw/2:w=iw/2:h=ih:c=0x245ddd:t=fill,drawgrid=x=18:y=24:w=80:h=80:t=3:c=white@0.55,drawbox=x=260:y=150:w=40:h=80:c=yellow:t=fill,drawbox=x=360:y=380:w=55:h=42:c=white:t=fill" \
  -c:v libx264 -preset ultrafast -g 24 -pix_fmt yuv420p -movflags +faststart build/sim/stereo.mp4
# Low-complexity 8K: format/texture/seek probe only, never a throughput benchmark.
"$ffmpeg" -loglevel error -y -f lavfi -i 'color=c=0xd62935:s=7680x3840:r=12:d=16' \
  -vf "drawbox=w=iw/2:h=ih:c=0x23ca51:t=fill:enable='gte(t,8)',drawbox=x=iw/2:w=iw/2:h=ih:c=0x245ddd:t=fill,drawgrid=x=108:y=144:w=480:h=480:t=18:c=white@0.55" \
  -c:v libx264 -threads 3 -preset ultrafast -g 24 -pix_fmt yuv420p -movflags +faststart build/sim/wide.mp4
python3 ios/Simulator/project.py
# xcodebuild waits for SpringBoard while compiling the app.
