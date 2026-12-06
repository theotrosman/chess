// Arena global: La Cabra juega contra un rival durante N minutos y guarda los resultados.
// Uso: node scripts/arena-node.mjs --rival sf19 --minutes 45 --out results/sf19.json
import fs from 'node:fs';
import { Chess } from '../vendor/chess.js';
import { nativeEngine as spawnEngine } from './native-engine.mjs';
import { Ensemble, mergeParams } from '../src/ensemble.js';
import { Openings } from '../src/openings.js';
import { buildIndex } from '../src/openings-index.js';
import { Explorer } from '../src/explorer.js';
import { consult } from '../src/oracles.js';
import { RIVALS } from './rivals.mjs';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const rivalId = arg('rival', 'sf19');
const minutes = +arg('minutes', 45);
const out = arg('out', `results/${rivalId}.json`);
// En tu compu: --engines engines-local (motores para Mac) y --post (cada partida va sola a la Arena global).
const enginesDir = arg('engines', 'engines');
const post = process.argv.includes('--post');
const CHANNEL = 'https://ntfy.sh/la-cabra-arena-global-7f3k9x';
const rival = RIVALS[rivalId];
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
// Lo aprendido por La Cabra (absorbidos, parámetros): de data/ o, en tu compu, de --data.
const dataDir = arg('data', 'data');
const arena = readJson(`${dataDir}/arena.json`, {});
const baseParams = readJson(`${dataDir}/params.json`, {});
const coreId = arena.core || 'sf19';
globalThis.CABRA_GLOBAL = arena; // absorbidos (nube, ChessDB, tablas…) también votan acá

function save(result) {
  fs.mkdirSync('results', { recursive: true });
  fs.writeFileSync(out, JSON.stringify(result, null, 1));
}

function nativeEngine(bin) {
  return spawnEngine(bin?.replace(/^engines\//, `${enginesDir}/`));
}

const deadline = Date.now() + minutes * 60000;

// Tiempo parejo: el rival piensa lo mismo que viene pensando La Cabra (promedio móvil).
let cabraAvg = 1500;
const result = { rival: rivalId, name: rival?.name, core: coreId, started: new Date().toISOString(), games: [], params: null };
if (!rival) {
  console.error(`Rival desconocido: ${rivalId}`);
  save(result);
  process.exit(0);
}

const openings = new Openings(buildIndex(fs.readFileSync('data/openings.tsv', 'utf8')));
// Aperturas cortas (2 a 4 medias jugadas): así La Cabra elige su repertorio anti-motor.
const lines = openings.lines.filter((l) => l.moves.length >= 2 && l.moves.length <= 4);
const explorer = new Explorer();
const coreBin = `engines/${coreId}`;
const cabraEngine = nativeEngine(coreBin);
if (!cabraEngine) {
  console.error(`No está el motor de La Cabra (${coreBin})`);
  save(result);
  process.exit(0);
}
const imagEngine = nativeEngine(coreBin); // Presión: partidas imaginadas en paralelo
const cabra = new Ensemble(cabraEngine, { openings, explorer, imagination: imagEngine, stats: arena.stats }, () => {});
cabra.params = mergeParams(baseParams);

// El rival: un motor nativo, una API con Stockfish de respaldo, o La Cabra con parámetros mutados.
let rivalEngine = null;
let mutant = null;
if (rival.kind === 'engine') rivalEngine = nativeEngine(rival.bin);
if (rival.kind === 'api') rivalEngine = nativeEngine(rival.fallback);
if (rival.kind === 'mutant') {
  rivalEngine = nativeEngine(coreBin);
  mutant = new Ensemble(rivalEngine, { openings, explorer, imagination: nativeEngine(coreBin), stats: arena.stats }, () => {});
  mutant.params = mutate(cabra.params);
  result.params = mutant.params;
}
if (!rivalEngine) {
  console.error(`No está el motor del rival ${rivalId}`);
  save(result);
  process.exit(0);
}

// Cambia uno o dos parámetros entre ×0,6 y ×1,6, sin pasarse de los topes de seguridad.
function mutate(p) {
  const m = structuredClone(p);
  const keys = ['margin', 'ambMargin', 'sacMargin', 'ambitionMinW', 'repetition', 'w.atq', 'w.estr', 'w.lect', 'w.mem', 'w.sac', 'w.orac', 'w.amb'];
  const n = 1 + Math.floor(Math.random() * 2);
  for (let i = 0; i < n; i++) {
    const k = keys[Math.floor(Math.random() * keys.length)];
    const f = 0.6 + Math.random();
    if (k.startsWith('w.')) m.w[k.slice(2)] = +(m.w[k.slice(2)] * f).toFixed(2);
    else m[k] = +(m[k] * f).toFixed(1);
  }
  m.margin = Math.min(12, m.margin);
  m.ambMargin = Math.min(25, Math.max(m.margin, m.ambMargin));
  m.sacMargin = Math.min(25, Math.max(m.margin, m.sacMargin));
  return m;
}

async function rivalMove(game) {
  const fen = game.fen();
  if (mutant) return (await mutant.think(game, { timeScale: 0.5 })).move;
  if (rival.kind === 'api') {
    const r = await consult(rival.api, fen).catch(() => null);
    if (r) return r.move;
  }
  const r = await rivalEngine.analyze(fen, { multipv: 1, movetime: Math.round(Math.max(400, Math.min(5000, cabraAvg))) });
  return r.lines[0]?.move || r.bestmove;
}

async function playGame(line, cabraColor) {
  const game = new Chess();
  for (const u of line.moves) game.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  await cabraEngine.newGame();
  await rivalEngine.newGame();
  let streak = 0;
  let quiet = 0;
  let brilliants = 0;
  let pressureMoves = 0;
  // ¿La Presión provoca errores? Tras cada jugada de La Cabra miramos cuánto cambió su evaluación
  // en su jugada siguiente: si subió 60 cp o más, el rival se equivocó.
  const probe = { pN: 0, pErr: 0, nN: 0, nErr: 0 };
  let prev = null; // { eval, pressure }
  let reason = '';
  let res = null;
  while (!game.isGameOver()) {
    let uci;
    if (game.turn() === cabraColor) {
      const t0 = Date.now();
      const d = await cabra.think(game, { timeScale: 0.5 });
      cabraAvg = cabraAvg * 0.8 + (Date.now() - t0) * 0.2;
      uci = d.move;
      if (d.tag === '!!') brilliants++;
      const pressured = (d.chosen?.pres ?? 0) >= 0.4;
      if (pressured) pressureMoves++;
      if (prev && d.eval != null && Math.abs(d.eval) < 1500 && Math.abs(prev.eval) < 1500) {
        const err = d.eval - prev.eval >= 60;
        if (prev.pressure) { probe.pN++; if (err) probe.pErr++; } else { probe.nN++; if (err) probe.nErr++; }
      }
      prev = d.eval != null ? { eval: d.eval, pressure: pressured } : null;
      const e = d.eval ?? 0;
      streak = Math.abs(e) >= 1500 ? (Math.sign(e) === Math.sign(streak) || !streak ? streak + Math.sign(e) : Math.sign(e)) : 0;
      quiet = game.history().length >= 80 && Math.abs(e) <= 15 ? quiet + 1 : 0;
    } else {
      uci = await rivalMove(game);
    }
    if (!uci) { res = 'draw'; reason = 'sin jugada'; break; }
    game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    if (streak >= 3) { res = 'cabra'; reason = 'adjudicada: ventaja decisiva'; break; }
    if (streak <= -3) { res = 'rival'; reason = 'adjudicada: ventaja decisiva'; break; }
    if (quiet >= 6) { res = 'draw'; reason = 'adjudicada: evaluación en 0'; break; }
    if (game.history().length >= 260) { res = 'draw'; reason = 'demasiado larga'; break; }
    // Corte de seguridad: que ninguna partida haga pasar a la tarea de su límite de tiempo.
    if (Date.now() > deadline + 6 * 60000) { res = 'draw'; reason = 'fin del tiempo de la corrida'; break; }
  }
  if (!res) {
    if (game.isCheckmate()) { res = game.turn() === cabraColor ? 'rival' : 'cabra'; reason = 'jaque mate'; }
    else { res = 'draw'; reason = game.isStalemate() ? 'ahogado' : game.isThreefoldRepetition() ? 'triple repetición' : game.isInsufficientMaterial() ? 'material insuficiente' : 'regla de 50 jugadas'; }
  }
  const resultTag = res === 'draw' ? '1/2-1/2' : (res === 'cabra') === (cabraColor === 'w') ? '1-0' : '0-1';
  const white = cabraColor === 'w' ? 'La Cabra' : rival.name;
  const black = cabraColor === 'w' ? rival.name : 'La Cabra';
  game.header('Event', 'Arena de La Cabra', 'Site', 'GitHub Actions', 'Date', new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
    'White', white, 'Black', black, 'Result', resultTag, 'Opening', line.name, 'ECO', line.eco, 'Termination', reason);
  const reached = openings.identify(game).opening?.name || line.name;
  return {
    date: new Date().toISOString(), white, black, cabraColor, result: res, reason, plies: game.history().length,
    opening: reached, brilliants, pressureMoves, probe, cabraMs: Math.round(cabraAvg), pgn: game.pgn(),
  };
}

await Promise.all([cabraEngine.ready, rivalEngine.ready, imagEngine?.ready]);
while (Date.now() < deadline - 4 * 60000) {
  const line = lines[Math.floor(Math.random() * lines.length)];
  // La misma apertura con los dos colores, para que sea justo.
  for (const color of ['w', 'b']) {
    if (Date.now() > deadline - 2 * 60000) break;
    const g = await playGame(line, color);
    result.games.push(g);
    save(result);
    if (post) {
      const moves = new Chess();
      moves.loadPgn(g.pgn);
      const payload = { v: 1, game: { rival: rivalId, source: 'local', cabraColor: g.cabraColor, result: g.result, reason: g.reason, opening: g.opening, brilliants: g.brilliants, probe: g.probe, moves: moves.history({ verbose: true }).map((m) => m.lan).join(' '), date: g.date } };
      await fetch(CHANNEL, { method: 'POST', body: JSON.stringify(payload) }).catch(() => {});
    }
    console.log(`${g.white} – ${g.black}: ${g.result} (${g.reason}, ${g.plies} medias jugadas, ${g.opening})`);
  }
}
result.finished = new Date().toISOString();
save(result);
cabraEngine.worker.terminate?.();
rivalEngine.worker.terminate?.();
process.exit(0);
