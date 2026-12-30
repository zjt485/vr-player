#!/bin/bash
set -euo pipefail
sha256sum -c tests/portraits/checksums
mkdir -p clips
cp tests/portraits/credits.txt clips/
# One frame of reference per scene. Keep the original orientation and pixel aspect.
# 16:9 festival master has no verified lens metadata. Pad rather than stretching
# the vertical axis. Evaluate only relative changes of the same subject.
ffmpeg -nostdin -loglevel error -ss 229.5 -i build/input/festival.webm -an -t 7 \
  -vf 'fps=24,pad=2204:2204:0:482:black,setsar=1' -c:v libx264 -preset veryfast -crf 15 -g 24 -pix_fmt yuv420p clips/stereo.mp4
# Right-hand 180 degrees of the full equirectangular panorama.
ffmpeg -nostdin -loglevel error -ss 91.5 -i build/input/chicago.webm -an -t 7 \
  -vf 'crop=1920:1920:1920:0,fps=24,setsar=1' -c:v libx264 -preset veryfast -crf 15 -g 24 -pix_fmt yuv420p clips/wide.mp4
for movie in clips/*.mp4; do
  ffmpeg -nostdin -loglevel error -ss 1.5 -i "$movie" -an -vframes 1 -q:v 1 "$movie.jpg"
done
