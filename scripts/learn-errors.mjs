// Aprender de las derrotas: en cada partida que La Cabra perdió (o empató teniéndola ganada),
// busca los momentos donde su evaluación se desplomó, los vuelve a analizar a fondo y anota
// la jugada mala y la buena. El merge las suma a data/errors.json, que La Cabra consulta siempre.
// Uso: node scripts/learn-errors.mjs <carpeta-de-resultados> <salida.json> [motor] [ms-por-posición] [partidas-web.json]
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

// También las partidas de compus de voluntarios y navegadores (canal ntfy), con sus jugadas en UCI.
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

// Partidas para estudiar: derrotas y tablas que estuvieron ganadas (+1,5 o más en algún momento).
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
  // Jugadas de La Cabra (índice dentro de la partida), en orden.
  const mine = hist.map((m, i) => ({ m, i })).filter(({ m }) => m.color === g.cabraColor);
  let ev = g.evals || [];
  // Partidas sin evaluaciones guardadas: pasada rápida por todas sus jugadas para ubicar dónde se cayó.
  if (!ev.some((x) => x != null)) {
    ev = [];
    for (const { m } of mine) {
      const r = await engine.analyze(m.after, { multipv: 1, movetime: 150 });
      ev.push(r.lines[0] ? -Math.max(-3000, Math.min(3000, r.lines[0].score)) : null);
    }
  }
  // Momentos sospechosos: las mayores caídas entre una evaluación suya y la siguiente.
  const drops = [];
  for (let k = 0; k + 1 < ev.length && k + 1 < mine.length; k++) {
    if (ev[k] == null || ev[k + 1] == null) continue;
    drops.push({ k, drop: ev[k] - ev[k + 1] });
  }
  drops.sort((a, b) => b.drop - a.drop);
  const suspects = new Set();
  for (const d of drops.slice(0, 4)) if (d.drop >= 40) { suspects.add(d.k); suspects.add(d.k + 1); }
  // Además, la última jugada en la que todavía no estaba perdida (el punto de quiebre).
  const lastOk = ev.reduce((acc, x, k) => (x != null && x > -150 ? k : acc), -1);
  if (lastOk >= 0) { suspects.add(lastOk); if (lastOk + 1 < mine.length) suspects.add(lastOk + 1); }
  const errs = [];
  for (const k of [...suspects].sort((a, b) => a - b)) {
    const { m } = mine[k] || {};
    if (!m) continue;
    const before = await scoreOf(m.before); // desde La Cabra (le toca a ella)
    const after = await scoreOf(m.after); // desde el rival
    if (!before || !after) continue;
    const loss = before.score - -after.score;
    // Sólo cuenta si todavía no estaba perdida: equivocarse en una posición perdida no enseña nada.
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
