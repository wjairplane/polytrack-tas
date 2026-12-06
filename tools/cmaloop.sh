#!/bin/bash
# Repeats tools/pathcma.js (STAGE=ff) over windows of the run, each round starting from the best line so far; a round that
# finishes faster (clean re-simulation) becomes the new best and the base for the next rounds. Stops after STALE full cycles with no gain.
# usage: tools/cmaloop.sh <start.json> <out dir>   env: WINDOWS="8000,12000 12000,15400 ..." MIN (minutes per round) SIGMA NP LAM STALE
cd "$(dirname "$0")/.."
START=$(realpath "$1"); OUT=$(realpath -m "$2"); mkdir -p "$OUT"; cp "$START" "$OUT/best.json"
WINDOWS=${WINDOWS:-"8000,12000 12000,15400 19000,21800 15400,19000"}; MIN=${MIN:-15}; STALE=${STALE:-2}
fin() { node tools/finish.js "$1" 2>/dev/null | grep -v -e wasm -e falling | awk '{print $1}'; }
BEST=$(fin "$OUT/best.json"); echo "$(date -u +%H:%M) start $BEST"; stale=0; r=0
while [ $stale -lt $STALE ]; do
  gained=0
  for w in $WINDOWS; do
    r=$((r+1)); a=${w%,*}; b=${w#*,}
    RJ="$OUT/r$r.json"; RI="$OUT/r$r.inputs.json"    # (not inline: in "OUT=.. INPUTS=$OUT/.." bash expands $OUT after reassigning it)
    STAGE=ff NP=${NP:-4} LAM=${LAM:-16} MIN=$MIN SIGMA=${SIGMA:-0.005} OFFFROM=$a OFFTO=$b OUT="$RJ" INPUTS="$RI" \
      node --max-old-space-size=3072 tools/pathcma.js "$OUT/best.json" > "$OUT/r$r.log" 2>&1
    F=""; [ -f "$OUT/r$r.inputs.json" ] && F=$(fin "$OUT/r$r.inputs.json")
    echo "$(date -u +%H:%M) round $r window $w: ${F:-no finish} (best $BEST)"
    if [ -n "$F" ] && [ "$F" -lt "$BEST" ]; then BEST=$F; cp "$OUT/r$r.inputs.json" "$OUT/best.json"; cp "$OUT/best.json" "$OUT/best_$BEST.json"; gained=1; echo "  NEW BEST $BEST"; fi
  done
  if [ $gained = 1 ]; then stale=0; else stale=$((stale+1)); fi
done
echo "$(date -u +%H:%M) done: best $BEST -> $OUT/best.json"
