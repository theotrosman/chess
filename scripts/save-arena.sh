#!/usr/bin/env bash
# Junta los resultados y los sube al repo sin pelearse con otros commits:
# si el push falla porque alguien subió algo, baja lo último y vuelve a juntar encima.
set -u
RESULTS=${1:-results}
for i in 1 2 3 4 5; do
  git fetch -q origin main && git reset -q --hard origin/main
  node scripts/web-games.mjs web-games.json
  node scripts/arena-merge.mjs "$RESULTS" web-games.json
  node scripts/charts.mjs
  git add data/arena.json data/params.json docs/img CHANGELOG.md README.md
  if git diff --cached --quiet; then echo "Nada nuevo para guardar."; exit 0; fi
  MSG=$(node -e "const a=JSON.parse(require('fs').readFileSync('data/arena.json'));console.log('La Cabra v'+a.version.toFixed(2)+' · '+a.totalGames+' partidas · Elo '+(a.elo?a.elo.value+' ± '+a.elo.ci:'—'))")
  git commit -q -m "$MSG"
  if git push -q origin HEAD:main; then echo "Guardado: $MSG"; exit 0; fi
  echo "El push chocó con otro commit; reintento ($i)."
  sleep $((i * 5))
done
echo "No se pudo guardar después de 5 intentos."
exit 1
