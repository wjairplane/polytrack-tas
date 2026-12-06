#!/bin/bash
# Beam searches with the takeoff landing box (BBOX, see tools/takeoffgrid.js): many starts x settings x box widths in parallel.
# usage: tools/beambox.sh <ref.json> <out dir>   (env STARTS, CFGS, BOXES override the lists; BOXES entries are yawLo,yawHi,latLo,latHi)
cd "$(dirname "$0")/.."
REF=$(realpath "$1"); OUT=$(realpath -m "$2"); mkdir -p "$OUT"
STARTS=${STARTS:-"3000 6000 9000"}; CFGS=${CFGS:-"c20k300p1d0.05 c10k300p1d0.05 c15k300p0.75d0.04"}; BOXES=${BOXES:-"-1,0.5,-2,0.5 -0.75,0.25,-1.5,0.25"}
for s in $STARTS; do for c in $CFGS; do for b in $BOXES; do
  CONFIGS=$c BSTART=$s BBOX=14900,15400,$b BNARROW=${NARROW:-4},15400,18700 NFIN=5 BACTIONS=${ACTS:-1,3,9,0,4,6,12,ref} \
    node --max-old-space-size=3072 tools/beam.js "$REF" "$OUT/s${s}_${c}_b$b.json" > "$OUT/s${s}_${c}_b$b.log" 2>&1 &
done; done; done; wait
for f in "$OUT"/*.json; do node tools/finish.js "$f" 2>/dev/null | grep -v -e wasm -e falling; done | sort -n | head -5
