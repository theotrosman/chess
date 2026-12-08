#!/usr/bin/env bash
# Merges the results and pushes them to the repo without fighting other commits:
# if the push fails because someone pushed first, pull the latest and merge again on top.
set -u
RESULTS=${1:-results}
# Learn from losses (only once, before merging: it is what takes the longest).
node scripts/web-games.mjs web-games-learn.json
node scripts/learn-errors.mjs "$RESULTS" errors-new.json engines/sf19 900 web-games-learn.json || echo '[]' > errors-new.json
for i in 1 2 3 4 5; do
  git fetch -q origin main && git reset -q --hard origin/main
  node scripts/web-games.mjs web-games.json
  node scripts/arena-merge.mjs "$RESULTS" web-games.json errors-new.json
  node scripts/charts.mjs
  # New games in the Live feed: classify their moves (book, brilliant…) with the site's analyst.
  node scripts/classify-showcase.mjs engines/sf19 --limit 8 || true
  git add data/arena.json data/showcase.json data/params.json data/errors.json data/tuning.json data/repertoire.json docs/img CHANGELOG.md README.md
  if git diff --cached --quiet; then echo "Nothing new to save."; exit 0; fi
  MSG=$(node -e "const a=JSON.parse(require('fs').readFileSync('data/arena.json'));console.log('Gruff v'+a.version.toFixed(2)+' · '+a.totalGames+' games · Elo '+(a.elo?a.elo.value+' ± '+a.elo.ci:'—'))")
  git commit -q -m "$MSG"
  if git push -q origin HEAD:main; then echo "Saved: $MSG"; exit 0; fi
  echo "Push collided with another commit; retrying ($i)."
  sleep $((i * 5))
done
echo "Could not save after 5 attempts."
exit 1
