#!/usr/bin/env bash
# Junta los resultados y los sube al repo sin pelearse con otros commits:
# si el push falla porque alguien subió algo, baja lo último y vuelve a juntar encima.
set -u
RESULTS=${1:-results}
# Aprender de las derrotas (una sola vez, antes de juntar: es lo que lleva más tiempo).
node scripts/web-games.mjs web-games-learn.json
node scripts/learn-errors.mjs "$RESULTS" errors-new.json engines/sf19 900 web-games-learn.json || echo '[]' > errors-new.json
for i in 1 2 3 4 5; do
  git fetch -q origin main && git reset -q --hard origin/main
  node scripts/web-games.mjs web-games.json
  node scripts/arena-merge.mjs "$RESULTS" web-games.json errors-new.json
  node scripts/charts.mjs
  git add data/arena.json data/params.json data/errors.json data/tuning.json data/repertoire.json docs/img CHANGELOG.md README.md
  if git diff --cached --quiet; then echo "Nada nuevo para guardar."; exit 0; fi
  MSG=$(node -e "const a=JSON.parse(require('fs').readFileSync('data/arena.json'));console.log('La Cabra v'+a.version.toFixed(2)+' · '+a.totalGames+' partidas · Elo '+(a.elo?a.elo.value+' ± '+a.elo.ci:'—'))")
  git commit -q -m "$MSG"
  if git push -q origin HEAD:main; then echo "Guardado: $MSG"; exit 0; fi
  echo "El push chocó con otro commit; reintento ($i)."
  sleep $((i * 5))
done
echo "No se pudo guardar después de 5 intentos."
exit 1
