#!/bin/bash
set -euo pipefail

# Refresh 50-state + D.C. Geofabrik .osm.pbf extracts, rebuild unified Valhalla
# routing tiles with 150 km exclude_polygons limit, verify 51 jurisdictions,
# and split valhalla_tiles.tar.gz into 1500 MB chunks for GitHub Release v12-tiles-50states.

VALHALLA_ROOT="/Users/bthornley/Documents/alpr-nav/valhalla"
WORK_DIR="$VALHALLA_ROOT/pa_build"
PBF_DIR="$VALHALLA_ROOT/tier1_build/pbfs"
RELEASE_DIR="$WORK_DIR/release_v12"

mkdir -p "$PBF_DIR" "$RELEASE_DIR"

echo "=== Refreshing 51 US PBF extracts from Geofabrik ==="
for pbf in "$PBF_DIR"/*-latest.osm.pbf; do
  base="$(basename "$pbf")"
  url="https://download.geofabrik.de/north-america/us/$base"
  echo "Downloading $base ..."
  curl -fL --retry 4 --retry-delay 5 -sS "$url" -o "${pbf}.tmp"
  mv "${pbf}.tmp" "$pbf"
done

# Force clean tile rebuild using updated valhalla_merged.json (150k / 1M exclude limits)
rm -rf "$WORK_DIR/merged_tiles"/* "$WORK_DIR/pa_tiles"/*
bash "$WORK_DIR/build_50states.sh"

echo "=== Compressing & splitting valhalla_tiles.tar into 1500 MB parts ==="
rm -f "$RELEASE_DIR"/valhalla_tiles.tar.gz.part*
gzip -c "$WORK_DIR/valhalla_tiles.tar" | split -b 1500m - "$RELEASE_DIR/valhalla_tiles.tar.gz.part"
ls -lh "$RELEASE_DIR"/valhalla_tiles.tar.gz.part*
echo "Ready to upload to GitHub Releases tag v12-tiles-50states ✓"
