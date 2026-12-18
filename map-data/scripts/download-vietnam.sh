#!/usr/bin/env bash
# Download the Vietnam OpenStreetMap extract from Geofabrik (ODbL).
# Respect Geofabrik usage policy; cache locally, update at most daily.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p data
URL="https://download.geofabrik.de/asia/vietnam-latest.osm.pbf"
echo "Downloading $URL"
curl -L --fail -o data/vietnam-latest.osm.pbf "$URL"
ls -lh data/vietnam-latest.osm.pbf
echo "Next: docker compose up -d valhalla   # builds routing tiles (motorcycle + auto costing)"
echo "Tiles: see docs/DATA_SOURCES.md for PMTiles generation (Planetiler/Tilemaker)."
