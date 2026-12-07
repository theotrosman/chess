// Clasifica una partida (PGN) con el mismo analista de la página, usando un motor nativo.
// Uso: node scripts/review-pgn.mjs partida.pgn [motor]   → lista brillantes y demás clasificaciones.
import fs from 'node:fs';
import { Chess } from '../vendor/chess.js';
import { Analyst } from '../src/analyst.js';
import { Openings } from '../src/openings.js';
import { buildIndex } from '../src/openings-index.js';
import { nativeEngine } from './native-engine.mjs';

const game = new Chess();
game.loadPgn(fs.readFileSync(process.argv[2], 'utf8'));
const engine = nativeEngine(process.argv[3] || 'engines/sf171');
const openings = new Openings(buildIndex(fs.readFileSync('data/openings.tsv', 'utf8')));
const n = game.history().length;
await new Promise((resolve) => {
  const an = new Analyst(engine, openings, () => {
    if (an.classes.filter(Boolean).length >= n) resolve();
  });
  an.setGame(game);
  globalThis.an = an;
});
const hist = game.history({ verbose: true });
const marks = globalThis.an.classes.map((c, i) => ({ i, c: c?.cls, san: hist[i].san }));
for (const m of marks) if (['brilliant', 'great', 'miss', 'blunder'].includes(m.c)) console.log(`${Math.floor(m.i / 2) + 1}${m.i % 2 ? '...' : '.'}${m.san}: ${m.c}`);
engine.worker.terminate();
process.exit(0);
