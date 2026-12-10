#!/usr/bin/env bash
# Package the public files of three completed, verified runs.
set -euo pipefail

if [[ $# != 5 ]]; then
  echo 'Usage: pack-showcase.sh R077_RUN FURNITURE_RUN OUTPOST_RUN COVER_DIR OUTPUT.tar.gz' >&2
  exit 2
fi
world=$1 furniture=$2 house=$3 covers=$4 output=$5
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT

mkdir -p "$stage"/{r077,furniture,outpost,covers}
for entry in r077 furniture outpost; do
  case $entry in
    r077) run=$world ;;
    furniture) run=$furniture ;;
    outpost) run=$house ;;
  esac
  install -m 644 "$run/explore.html" "$stage/$entry/index.html"
  install -m 644 "$run/workflow.html" "$run/workflow.json" "$stage/$entry/"
done
cp -R -- "$furniture/assets" "$stage/furniture/"
install -m 644 "$house/house.glb" "$house/house-project.zip" "$stage/outpost/"
install -m 644 "$covers"/{greyhaven,furniture,house}.jpg "$stage/covers/"
tar --format=ustar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C "$stage" -cf - covers furniture outpost r077 |
  gzip -n > "$output"
