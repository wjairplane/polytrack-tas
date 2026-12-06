#!/bin/bash
# Many beam searches at once on a many-core machine, each from its own start frame / setting / heading weight, for new
# lines through a section (Summer 1: through the drop, then matched to the record's takeoff heading so the jump lands).
# usage: tools/beampod.sh <ref.json> <out dir>   (one process per job; env STARTS, CFGS, HEADS override the lists)
cd "$(dirname "$0")/.."
REF=$(realpath "$1"); OUT=$(realpath -m "$2"); mkdir -p "$OUT"
STARTS=${STARTS:-"3000 4500 6000 9000 12000"}; CFGS=${CFGS:-"c20k300p1d0.05 c10k300p1d0.05 c15k300p0.75d0.04"}; HEADS=${HEADS:-"5 30"}
for s in $STARTS; do for c in $CFGS; do for h in $HEADS; do
  CONFIGS=$c BSTART=$s BHEAD=$h,14600,15400 BNARROW=${NARROW:-4},15400,18700 NFIN=5 BACTIONS=${ACTS:-1,3,9,0,4,6,12,ref} \
    node tools/beam.js "$REF" "$OUT/s${s}_${c}_h$h.json" > "$OUT/s${s}_${c}_h$h.log" 2>&1 &
done; done; done; wait
for f in "$OUT"/*.json; do node tools/finish.js "$f" 2>/dev/null | grep -v -e wasm -e falling; done | sort -n | head -5
