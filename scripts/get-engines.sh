#!/usr/bin/env bash
# Baja los motores nativos para la Arena (Linux x86-64). Si alguno falla, se saltea.
set -u
mkdir -p engines
cd engines

fetch_bin() { # id url
  local id=$1 url=$2 tmp
  [ -x "$id" ] && return 0
  tmp=$(mktemp -d)
  if ! curl -fsSL "$url" -o "$tmp/pkg"; then echo "no se pudo bajar $id"; return 0; fi
  case "$url" in
    *.tar.gz|*.tgz) tar -xzf "$tmp/pkg" -C "$tmp" ;;
    *.tar) tar -xf "$tmp/pkg" -C "$tmp" ;;
    *) cp "$tmp/pkg" "$tmp/bin" ;;
  esac
  rm -f "$tmp/pkg"
  # El ejecutable más grande del paquete es el motor.
  local bin
  bin=$(find "$tmp" -type f -size +100k -exec ls -S {} + 2>/dev/null | head -1)
  [ -n "$bin" ] && cp "$bin" "$id" && chmod +x "$id"
  rm -rf "$tmp"
}

GH=https://github.com
fetch_bin sf19 "$GH/official-stockfish/Stockfish/releases/download/sf_19/stockfish-linux-x86-64-universal.tar.gz"
fetch_bin sf18 "$GH/official-stockfish/Stockfish/releases/download/sf_18/stockfish-ubuntu-x86-64-avx2.tar"
fetch_bin sf171 "$GH/official-stockfish/Stockfish/releases/download/sf_17.1/stockfish-ubuntu-x86-64-avx2.tar"
fetch_bin stormphrax "$GH/Ciekce/Stormphrax/releases/download/v8.0.0/stormphrax-8.0.0-avx2-bmi2"
fetch_bin koivisto "$GH/Luecx/Koivisto/releases/download/v9.0/Koivisto_9.0-linux-avx2-pgo"
fetch_bin halogen "$GH/KierenP/Halogen/releases/download/v16/Halogen-16.0.0-linux-x86_64-avx2"
fetch_bin sf16 "$GH/official-stockfish/Stockfish/releases/download/sf_16/stockfish-ubuntu-x86-64-avx2.tar"
fetch_bin viridithas "$GH/cosmobobak/viridithas/releases/download/v20.0.0/viridithas-20-linux-x86-64-v3"
fetch_bin turbulence "$GH/ksw0518/Turbulence_v4/releases/download/v0.0.8-release/Turbulence-0.0.8-linux-x86-64-v3"

# Motores que sólo publican versión para Windows: se compilan desde el código fuente.
build_src() { # id repo tag comando ruta-del-binario
  local id=$1 repo=$2 tag=$3 cmd=$4 bin=$5 tmp
  [ -x "$id" ] && return 0
  tmp=$(mktemp -d)
  if git clone -q --depth 1 --branch "$tag" "$repo" "$tmp/src" && (cd "$tmp/src" && timeout 600 bash -c "$cmd" > /dev/null 2>&1); then
    [ -f "$tmp/src/$bin" ] && cp "$tmp/src/$bin" "$id" && chmod +x "$id"
  else
    echo "no se pudo compilar $id"
  fi
  rm -rf "$tmp"
}
build_src berserk https://github.com/jhonnold/berserk 14 "make -C src build -j4" src/berserk
build_src obsidian https://github.com/gab8192/Obsidian v16.0 "make nopgo -j4" Obsidian

# Comprobamos que cada motor responda al protocolo UCI.
for e in *; do
  if printf 'uci\nquit\n' | timeout 20 "./$e" 2>/dev/null | grep -q uciok; then echo "ok: $e"; else echo "no responde: $e"; rm -f "$e"; fi
done
