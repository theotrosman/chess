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

# Los más fuertes de la lista CCRL (2026): PlentyChess, Reckless, Halogen 16.8 y el Stockfish de desarrollo.
fetch_bin plenty "$GH/Yoshie2000/PlentyChess/releases/download/b-v8.0.0/PlentyChess-8.0.0-linux-avx2"
fetch_bin reckless "$GH/codedeliveryservice/Reckless/releases/download/v0.10.0-dev-7300f044/reckless-linux-avx2"
fetch_bin reckless "$GH/codedeliveryservice/Reckless/releases/download/v0.9.0/reckless-linux-avx2"
fetch_bin halogen168 "$GH/KierenP/Halogen/releases/download/latest/Halogen-16.8.1-linux-x86_64-avx2"
# Stockfish de desarrollo: la compilación más nueva del repositorio oficial (más fuerte que la 19).
if [ ! -x sfdev ]; then
  url=$(curl -fsSL "https://api.github.com/repos/official-stockfish/Stockfish/releases?per_page=10" 2>/dev/null \
    | grep -o 'https://[^"]*stockfish-dev-[^"]*/stockfish-linux-x86-64-universal.tar.gz' | head -1)
  [ -n "$url" ] && fetch_bin sfdev "$url"
fi

# Motores que sólo publican versión para Windows: se compilan desde el código fuente.
build_src() { # id repo tag comando ruta-del-binario
  local id=$1 repo=$2 tag=$3 cmd=$4 bin=$5 tmp
  [ -x "$id" ] && return 0
  tmp=$(mktemp -d)
  if git clone -q --depth 1 --branch "$tag" "$repo" "$tmp/src" && (cd "$tmp/src" && timeout 900 bash -c "$cmd" > /dev/null 2>&1); then
    # Si el binario no está donde se esperaba, el ejecutable más grande que quedó es el motor.
    [ -f "$tmp/src/$bin" ] || bin=$(cd "$tmp/src" && find . -path ./.git -prune -o \( -type f -perm -u+x -size +500k -print0 \) | xargs -0 ls -S 2>/dev/null | grep -v '\.\(sh\|py\)$' | head -1)
    [ -n "$bin" ] && [ -f "$tmp/src/$bin" ] && cp "$tmp/src/$bin" "$id" && chmod +x "$id"
  else
    echo "no se pudo compilar $id"
  fi
  rm -rf "$tmp"
}
build_src berserk https://github.com/jhonnold/berserk 14 "make -C src build -j4" src/berserk
build_src obsidian https://github.com/gab8192/Obsidian v16.0 "make nopgo -j4" Obsidian
# Alexandria 9.1 e Integral 8 (sólo publican para Windows). Compilados para AVX2, no "native":
# la caché de motores se usa en máquinas distintas de GitHub.
build_src alexandria https://github.com/PGG106/Alexandria v9.1.0 "curl -fsSL https://github.com/PGG106/Alexandria-networks/releases/latest/download/nn.net -o nn.net && make -j4 build=x86-64-avx2 EVALFILE=nn.net" Alexandria-x86-64-avx2
build_src integral https://github.com/aronpetko/integral v8 "make avx2" integral

# Leela Chess Zero (CPU) con la red Maia 1900, entrenada con partidas humanas.
build_lc0() {
  [ -x maia ] && return 0
  sudo apt-get install -y -qq meson ninja-build libopenblas-dev zlib1g-dev > /dev/null 2>&1 || { echo "sin dependencias para lc0"; return 0; }
  local tmp
  tmp=$(mktemp -d)
  if git clone -q --depth 1 --branch v0.32.1 --recurse-submodules https://github.com/LeelaChessZero/lc0 "$tmp/lc0" \
    && (cd "$tmp/lc0" && timeout 1200 ./build.sh -Dgtest=false -Dopenblas=true > /dev/null 2>&1) \
    && curl -fsSL https://github.com/CSSLab/maia-chess/raw/master/maia_weights/maia-1900.pb.gz -o maia-1900.pb.gz; then
    cp "$tmp/lc0/build/release/lc0" lc0-bin
    printf '#!/bin/sh\nD=$(cd "$(dirname "$0")" && pwd)\nexec "$D/lc0-bin" --weights="$D/maia-1900.pb.gz" --backend=blas "$@"\n' > maia
    chmod +x maia
  else
    echo "no se pudo compilar lc0"
  fi
  rm -rf "$tmp"
}
# build_lc0  # Maia quedó retirada de la Arena (12-0); compilar lc0 tarda 20 minutos.

# Comprobamos que cada motor responda al protocolo UCI.
for e in *; do
  [ -f "$e" ] && [ -x "$e" ] || continue
  [ "$e" = lc0-bin ] && continue # se prueba a través de "maia"
  if printf 'uci\nquit\n' | timeout 20 "./$e" 2>/dev/null | grep -q uciok; then echo "ok: $e"; else echo "no responde: $e"; rm -f "$e"; fi
done
