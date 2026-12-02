#!/usr/bin/env bash
# Download raw OpenStreetMap data for the University of Waterloo main campus into data/campus.osm.
# Data © OpenStreetMap contributors, available under the Open Database License (ODbL).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p data
# bbox = min_lon,min_lat,max_lon,max_lat
curl -fsS -o data/campus.osm "https://api.openstreetmap.org/api/0.6/map?bbox=-80.5560,43.4640,-80.5360,43.4785"
echo "saved data/campus.osm ($(wc -c < data/campus.osm) bytes)"
