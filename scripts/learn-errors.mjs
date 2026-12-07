// Learning from losses: in every game Gruff lost (or drew while winning),
// it finds the moments where its evaluation collapsed, re-analyzes them deeply and records
// the bad move and the good one. The merge adds them to data/errors.json, which Gruff always checks.
// Usage: node scripts/learn-errors.mjs <results-folder> <output.json> [engine] [ms-per-position] [web-games.json]
import fs from 'node:fs';
import path from 'node:path';
import { Chess } from '../vendor/chess.js';
import { nativeEngine } from './native-engine.mjs';

const [dir = 'results', out = 'errors-new.json', bin = 'engines/sf19', msArg = '900'] = process.argv.slice(2);
const MS = +msArg;
const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');
const files = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.json')) : [];
const games = [];
for (const f of files) {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(dir, String(f)), 'utf8'));
    for (const g of r.games || []) games.push({ ...g, rival: r.rival });
  } catch { /* archivo roto */ }
}

// Also games from volunteer computers and browsers (ntfy channel), with their moves in UCI.
const webFile = process.argv[6];
if (webFile && fs.existsSync(webFile)) {
  try {
    const w = JSON.parse(fs.readFileSync(webFile, 'utf8'));
    for (const g of (Array.isArray(w) ? w : w.games || [])) {
      const c = new Chess();
      let ok = true;
      for (const u of String(g.moves || '').split(/\s+/).filter(Boolean)) {
        try { c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { ok = false; break; }
      }
      if (ok && c.history().length >= 10) games.push({ ...g, pgn: c.pgn(), white: g.cabraColor === 'w' ? 'La Cabra' : g.rival, black: g.cabraColor === 'b' ? 'La Cabra' : g.rival });
    }
  } catch { /* archivo roto */ }
}

// Games to study: losses, and draws that were winning (+1.5 or more at some point).
const study = games.filter((g) => g.pgn && g.rival !== 'mutant' && (g.result === 'rival' || (g.result === 'draw' && Math.max(...(g.evals || [0]).map((e) => e ?? 0)) >= 150)));
const engine = study.length ? nativeEngine(bin) : null;
if (study.length && !engine) {
  console.log(`Sin motor (${bin}): no se pueden estudiar ${study.length} partidas.`);
  fs.writeFileSync(out, '[]');
  process.exit(0);
}
if (engine) await engine.ready;

const scoreOf = async (fen) => {
  const r = await engine.analyze(fen, { multipv: 1, movetime: MS });
  const l = r.lines[0];
  return l ? { score: Math.max(-3000, Math.min(3000, l.score)), move: l.move, depth: l.depth } : null;
};

const found = [];
for (const g of study) {
  const c = new Chess();
  c.loadPgn(g.pgn);
  const hist = c.history({ verbose: true });
  // Gruff's moves (index within the game), in order.
  const mine = hist.map((m, i) => ({ m, i })).filter(({ m }) => m.color === g.cabraColor);
  let ev = g.evals || [];
  // Games without stored evaluations: a quick pass over all their moves to find where it fell.
  if (!ev.some((x) => x != null)) {
    ev = [];
    for (const { m } of mine) {
      const r = await engine.analyze(m.after, { multipv: 1, movetime: 150 });
      ev.push(r.lines[0] ? -Math.max(-3000, Math.min(3000, r.lines[0].score)) : null);
    }
  }
  // Suspicious moments: the biggest drops between one of its evaluations and the next.
  const drops = [];
  for (let k = 0; k + 1 < ev.length && k + 1 < mine.length; k++) {
    if (ev[k] == null || ev[k + 1] == null) continue;
    drops.push({ k, drop: ev[k] - ev[k + 1] });
  }
  drops.sort((a, b) => b.drop - a.drop);
  const suspects = new Set();
  for (const d of drops.slice(0, 4)) if (d.drop >= 40) { suspects.add(d.k); suspects.add(d.k + 1); }
  // Plus the last move where it was not yet lost (the breaking point).
  const lastOk = ev.reduce((acc, x, k) => (x != null && x > -150 ? k : acc), -1);
  if (lastOk >= 0) { suspects.add(lastOk); if (lastOk + 1 < mine.length) suspects.add(lastOk + 1); }
  const errs = [];
  for (const k of [...suspects].sort((a, b) => a - b)) {
    const { m } = mine[k] || {};
    if (!m) continue;
    const before = await scoreOf(m.before); // from Gruff's side (its turn)
    const after = await scoreOf(m.after); // from the opponent's side
    if (!before || !after) continue;
    const loss = before.score - -after.score;
    // Only counts if it was not yet lost: erring in a lost position teaches nothing.
    if (loss >= 60 && before.score > -200 && before.move !== m.lan) {
      errs.push({ epd: epd(m.before), fen: m.before, bad: m.lan, badSan: m.san, best: before.move, loss, depth: before.depth, rival: g.rival, result: g.result, date: g.date });
    }
  }
  errs.sort((a, b) => b.loss - a.loss);
  found.push(...errs.slice(0, 3));
  console.log(`${g.white} – ${g.black} (${g.result}): ${errs.length ? errs.slice(0, 3).map((e) => `${e.badSan} perdía ${(e.loss / 100).toFixed(1)}`).join(', ') : 'sin un error claro de La Cabra'}`);
}
engine?.worker.terminate?.();
fs.writeFileSync(out, JSON.stringify(found));
console.log(`Errores aprendidos: ${found.length} de ${study.length} partidas estudiadas.`);
process.exit(0);
