// Classifies every move of the Live feed games (data/showcase.json) with the site's own analyst:
// book, brilliant, great, best… Stored as one letter per move in the "cl" field.
// Usage: node scripts/classify-showcase.mjs [engine] [--limit N] [--part i/n]
import fs from 'node:fs';
import { Chess } from '../vendor/chess.js';
import { Analyst } from '../src/analyst.js';
import { Openings } from '../src/openings.js';
import { buildIndex } from '../src/openings-index.js';
import { nativeEngine } from './native-engine.mjs';

export const CODE = { brilliant: 'B', great: 'G', miss: 'M', best: 'b', excellent: 'e', good: 'g', book: 'k', forced: 'f', inaccuracy: 'i', mistake: 'm', blunder: 'X' };
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const FILE = arg('file', 'data/showcase.json');
const bin = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'engines/sf19';
const limit = +arg('limit', 1e9);
const [part, parts] = arg('part', '0/1').split('/').map(Number);
const out = arg('out', null);
const MS = +arg('ms', 350);

const openings = new Openings(buildIndex(fs.readFileSync('data/openings.tsv', 'utf8')));
const engine = nativeEngine(bin, { hash: 128, threads: 1 });
if (!engine) { console.error(`no engine at ${bin}`); process.exit(0); }
// Faster than on the site: a fixed short think per position is enough to classify.
const analyze = engine.analyze.bind(engine);
engine.analyze = (fen, o = {}) => analyze(fen, { ...o, movetime: Math.min(o.movetime || MS, MS) });
await engine.ready;

function classify(san) {
  const game = new Chess();
  for (const s of san) game.move(s);
  const n = san.length;
  return new Promise((resolve) => {
    let done = false;
    const an = new Analyst(engine, openings, () => {
      if (!done && an.classes.filter(Boolean).length >= n) { done = true; resolve(an.classes.map((c) => CODE[c?.cls] || '.').join('')); }
    });
    an.setGame(game);
  });
}

const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const todo = data.games.filter((g, i) => !g.cl && i % parts === part).slice(0, limit);
const result = {};
let k = 0;
for (const g of todo) {
  const t0 = Date.now();
  g.cl = await classify(g.m.split(' '));
  result[g.m] = g.cl;
  console.log(`${++k}/${todo.length} ${g.rival} ${((Date.now() - t0) / 1000).toFixed(0)}s ${g.cl.replace(/[^BGkX]/g, '').length} marked`);
  if (out) fs.writeFileSync(out, JSON.stringify(result));
}
if (!out) {
  // Merge into the file as it is now (it may have changed while we worked).
  const cur = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  for (const g of cur.games) if (!g.cl && result[g.m]) g.cl = result[g.m];
  fs.writeFileSync(FILE, JSON.stringify(cur));
}
engine.worker.terminate?.();
process.exit(0);
