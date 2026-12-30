#!/bin/bash
set -euo pipefail
for name in festival chicago; do
  src="build/input/$name.webm"
  test -f "sim-result/$name.json" || continue
  if [ "$name" = festival ]; then points='4 21 44 65 89 107 123 145 167 189 213 231 259 284 300 321 344 362'
  else points='2 11 20 30 39 49 55 64 72 80 93 101'; fi
  for t in $points; do
    ffmpeg -nostdin -loglevel error -ss "$t" -i "$src" -an -frames:v 1 -vf scale=960:-2 -q:v 2 "sim-result/$name-$t.jpg"
  done
done
