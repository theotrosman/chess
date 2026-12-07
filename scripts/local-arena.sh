#!/usr/bin/env bash
# La Arena de La Cabra en tu compu: juega sin parar contra los motores para Mac y las APIs,
# con prioridad baja, y manda cada partida sola a la Arena global.
# Parar: bash scripts/local-arena.sh stop
cd "$(dirname "$0")/.."
DIR=engines-local
NODE=$DIR/node/bin/node
PIDFILE=$DIR/arena.pid
LOG=$DIR/arena.log
PARALLEL=${PARALLEL:-3}
RIVALS=(sfdev sf19 sf18 sf171 cloud cdb tb mutant)

if [ "$1" = "stop" ]; then
  [ -f "$PIDFILE" ] && kill "$(cat "$PIDFILE")" 2>/dev/null
  pkill -f "arena-node.mjs .*--post" 2>/dev/null
  rm -f "$PIDFILE"
  echo "Arena local detenida."
  exit 0
fi

loop() {
  local slot=$1 i=$1
  while true; do
    local rival=${RIVALS[$((i % ${#RIVALS[@]}))]}
    echo "$(date '+%F %T') [$slot] La Cabra contra $rival" >> "$LOG"
    # La última versión de La Cabra (absorbidos y parámetros), desde la web publicada.
    mkdir -p "$DIR/data"
    for f in arena.json params.json errors.json tuning.json repertoire.json; do curl -fsSL "https://theotrosman.github.io/chess/data/$f" -o "$DIR/data/$f.tmp" && mv "$DIR/data/$f.tmp" "$DIR/data/$f"; done
    nice -n 15 "$NODE" scripts/arena-node.mjs --rival "$rival" --minutes 30 --engines "$DIR" --data "$DIR/data" --post \
      --out "results-local/$slot-$rival.json" >> "$LOG" 2>&1
    i=$((i + PARALLEL))
  done
}

mkdir -p results-local
( for s in $(seq 0 $((PARALLEL - 1))); do loop "$s" & sleep 20; done; wait ) &
echo $! > "$PIDFILE"
echo "Arena local corriendo ($PARALLEL partidas a la vez). Log: $LOG"
