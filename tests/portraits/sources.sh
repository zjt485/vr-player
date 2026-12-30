#!/bin/bash
set -euo pipefail
mkdir -p build/input sim-result
cp tests/portraits/credits.txt sim-result/
base=https://upload.wikimedia.org/wikipedia/commons
fetch() {
  local name=$1 path=$2
  curl --fail -sSL --max-time 210 --retry 2 --retry-max-time 320 \
    -A 'VRFlow-CI/0.1 (https://github.com/zjt485/vr-player; VR projection regression)' \
    "$base/$path" -o "build/input/$name.webm" || return 1
  sha256sum "build/input/$name.webm" | tee -a sim-result/hashes.txt
  ffprobe -v error -select_streams v:0 -show_streams -of json "build/input/$name.webm" > "sim-result/$name.json"
}
fetch festival 'b/b4/Dakota_Johnson%2C_Paul_Mescal%2C_Maggie_Gyllenhaal_%28VR180%29_-_The_Lost_Daughter_-_MVFF.webm' || echo 'Festival sample unavailable'
fetch chicago '2/2c/360_degree_video%2C_view_in_app_-_2017.Jan.21_-_Chicago_Women%27s_March.webm' || echo 'Chicago sample unavailable'
test -s sim-result/hashes.txt
fetch desk b/b4/Wikimania_2016_Hackathon_360.webm
fetch group c/c2/Wikimania_2016_Wikidata_meetup.webm
fetch hall c/cd/Part_of_State_of_Video_2017.webm
