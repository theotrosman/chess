// Global Arena: Gruff plays one opponent for N minutes and saves the results.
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
import { mutate } from './tuning.mjs';

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const rivalId = arg('rival', 'sf19');
const minutes = +arg('minutes', 45);
const out = arg('out', `results/${rivalId}.json`);
// On your computer: --engines engines-local (Mac engines) and --post (each game goes to the global Arena on its own).
const enginesDir = arg('engines', 'engines');
const post = process.argv.includes('--post');
// Live: the game in progress is written to this file after every move (scripts/live-publisher.mjs sends it out).
const liveFile = arg('live', null);
const slot = arg('slot', '1');
let liveN = 0;
function live(state) {
  if (!liveFile) return;
  try { fs.writeFileSync(liveFile + '.tmp', JSON.stringify({ rival: rivalId, slot, n: liveN, t: Date.now(), ...state })); fs.renameSync(liveFile + '.tmp', liveFile); } catch {}
}
const CHANNEL = 'https://ntfy.sh/la-cabra-arena-global-7f3k9x';
const rival = RIVALS[rivalId];
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
// What Gruff has learned (absorbed models, parameters): from data/ or, on your computer, from --data.
const dataDir = arg('data', 'data');
const arena = readJson(`${dataDir}/arena.json`, {});
const baseParams = readJson(`${dataDir}/params.json`, {});
globalThis.CABRA_ERRORS = readJson(`${dataDir}/errors.json`, {}); // what it learned from its losses
globalThis.CABRA_REPERTOIRE = readJson(`${dataDir}/repertoire.json`, {}); // what worked best for it in each opening
const coreId = arena.core || 'sf19';
globalThis.CABRA_GLOBAL = arena; // absorbed models (cloud, ChessDB, tablebases…) also vote here

function save(result) {
  fs.mkdirSync('results', { recursive: true });
  fs.writeFileSync(out, JSON.stringify(result, null, 1));
}

function nativeEngine(bin) {
  // 256 MB transposition table for everyone, Gruff and opponents alike.
  return spawnEngine(bin?.replace(/^engines\//, `${enginesDir}/`), { hash: 256, threads: 1 });
}

const deadline = Date.now() + minutes * 60000;

// Even time: the opponent thinks as long as Gruff has been thinking (moving average).
let cabraAvg = 1500;
const result = { rival: rivalId, name: rival?.name, core: coreId, started: new Date().toISOString(), games: [], params: null };
if (!rival) {
  console.error(`Rival desconocido: ${rivalId}`);
  save(result);
  process.exit(0);
}

const openings = new Openings(buildIndex(fs.readFileSync('data/openings.tsv', 'utf8')));
// Short openings (2 to 4 half-moves): this is how Gruff picks its anti-engine repertoire.
const lines = openings.lines.filter((l) => l.moves.length >= 2 && l.moves.length <= 4);
const explorer = new Explorer();
const coreBin = `engines/${coreId}`;
const cabraEngine = nativeEngine(coreBin);
if (!cabraEngine) {
  console.error(`No está el motor de La Cabra (${coreBin})`);
  save(result);
  process.exit(0);
}
const imagEngine = nativeEngine(coreBin); // Pressure: games imagined in parallel
const cabra = new Ensemble(cabraEngine, { openings, explorer, imagination: imagEngine, stats: arena.stats }, () => {});
cabra.params = mergeParams(baseParams);
// Against opponents that play from a database, look for novelties to pull them out of it.
cabra.antiBook = rival?.kind === 'api' ? 1 : 0.3;

// The opponent: a native engine, an API with Stockfish as fallback, or Gruff with mutated parameters.
let rivalEngine = null;
let mutant = null;
if (rival.kind === 'engine') rivalEngine = nativeEngine(rival.bin);
if (rival.kind === 'api') rivalEngine = nativeEngine(rival.fallback);
if (rival.kind === 'mutant') {
  rivalEngine = nativeEngine(coreBin);
  mutant = new Ensemble(rivalEngine, { openings, explorer, imagination: nativeEngine(coreBin), stats: arena.stats }, () => {});
  // The candidate under Bayesian tuning (data/tuning.json); if there is none, a random one.
  const tuning = readJson(`${dataDir}/tuning.json`, {});
  mutant.params = tuning.candidate ? mergeParams(tuning.candidate) : mutate(cabra.params);
  result.params = mutant.params;
}
if (!rivalEngine) {
  console.error(`No está el motor del rival ${rivalId}`);
  save(result);
  process.exit(0);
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
  let brilliants = 0;
  const evals = []; // Gruff's evaluation (from its point of view) on each of its moves
  let pressureMoves = 0;
  // Does Pressure induce mistakes? After each Gruff move we check how much its evaluation changed
  // on its next move: if it rose 60 cp or more, the opponent erred.
  const probe = { pN: 0, pErr: 0, nN: 0, nErr: 0 };
  let prev = null; // { eval, pressure }
  let reason = '';
  let res = null;
  liveN++;
  const uciList = line.moves.slice();
  let liveEval = null; // Gruff's evaluation, from White's point of view
  const liveState = () => ({ cabraColor, opening: line.name, moves: uciList.join(' '), ev: liveEval });
  live(liveState());
  while (!game.isGameOver()) {
    let uci;
    if (game.turn() === cabraColor) {
      // The opponent ponders too: while Gruff thinks, it keeps calculating the position.
      const rivalPonder = rival.kind === 'engine' ? rivalEngine.analyze(game.fen(), { multipv: 1, movetime: 60000 }) : null;
      const t0 = Date.now();
      const d = await cabra.think(game, { timeScale: 0.5 });
      if (rivalPonder) {
        for (let i = 0; i < 100 && !rivalEngine.searching; i++) await new Promise((r) => setTimeout(r, 20));
        rivalEngine.stop();
        await rivalPonder;
      }
      cabraAvg = cabraAvg * 0.8 + (Date.now() - t0) * 0.2;
      uci = d.move;
      if (d.eval != null && Math.abs(d.eval) < 50000) liveEval = cabraColor === 'w' ? d.eval : -d.eval;
      else if (d.eval != null) liveEval = (d.eval > 0) === (cabraColor === 'w') ? 99999 : -99999;
      if (d.tag === '!!') brilliants++;
      const pressured = (d.chosen?.pres ?? 0) >= 0.4;
      if (pressured) pressureMoves++;
      if (prev && d.eval != null && Math.abs(d.eval) < 1500 && Math.abs(prev.eval) < 1500) {
        const err = d.eval - prev.eval >= 60;
        if (prev.pressure) { probe.pN++; if (err) probe.pErr++; } else { probe.nN++; if (err) probe.nErr++; }
      }
      prev = d.eval != null ? { eval: d.eval, pressure: pressured } : null;
      // Gruff's evaluation on each of its moves (to find later where it slipped).
      evals.push(d.eval == null ? null : Math.max(-3000, Math.min(3000, d.eval)));
    } else {
      // Ponder: while the opponent thinks, Gruff keeps calculating (the transposition table
      // stays full for its next move). Engine opponents do the same during their turn.
      const ponder = cabraEngine.analyze(game.fen(), { multipv: 1, movetime: 60000 });
      uci = await rivalMove(game);
      // If the opponent replied before pondering started, wait for it to start so we can stop it.
      for (let i = 0; i < 100 && !cabraEngine.searching; i++) await new Promise((r) => setTimeout(r, 20));
      cabraEngine.stop();
      await ponder;
    }
    if (!uci) { res = 'draw'; reason = 'sin jugada'; break; }
    game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    uciList.push(uci);
    live(liveState());
    // No adjudication: a game is won only by checkmate and the only draws are the rulebook ones.
    // Safety cutoff: no game may push the job past its time limit.
    // If the run runs out of time, the unfinished game is discarded (it does not count).
    if (Date.now() > deadline + 8 * 60000) return null;
  }
  if (!res) {
    if (game.isCheckmate()) { res = game.turn() === cabraColor ? 'rival' : 'cabra'; reason = 'jaque mate'; }
    else { res = 'draw'; reason = game.isStalemate() ? 'ahogado' : game.isThreefoldRepetition() ? 'triple repetición' : game.isInsufficientMaterial() ? 'material insuficiente' : 'regla de 50 jugadas'; }
  }
  live({ ...liveState(), result: res, reason });
  const resultTag = res === 'draw' ? '1/2-1/2' : (res === 'cabra') === (cabraColor === 'w') ? '1-0' : '0-1';
  const white = cabraColor === 'w' ? 'La Cabra' : rival.name;
  const black = cabraColor === 'w' ? rival.name : 'La Cabra';
  game.header('Event', 'Arena de La Cabra', 'Site', 'GitHub Actions', 'Date', new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
    'White', white, 'Black', black, 'Result', resultTag, 'Opening', line.name, 'ECO', line.eco, 'Termination', reason);
  const reached = openings.identify(game).opening?.name || line.name;
  return {
    date: new Date().toISOString(), white, black, cabraColor, result: res, reason, plies: game.history().length,
    opening: reached, brilliants, pressureMoves, probe, evals, startPly: line.moves.length, cabraMs: Math.round(cabraAvg), pgn: game.pgn(),
  };
}

await Promise.all([cabraEngine.ready, rivalEngine.ready, imagEngine?.ready]);
while (Date.now() < deadline - 10 * 60000) {
  const line = lines[Math.floor(Math.random() * lines.length)];
  // The same opening with both colors, to keep it fair.
  for (const color of ['w', 'b']) {
    if (Date.now() > deadline - 8 * 60000) break;
    const g = await playGame(line, color);
    if (!g) break; // unfinished: not counted
    result.games.push(g);
    save(result);
    if (post) {
      const moves = new Chess();
      moves.loadPgn(g.pgn);
      const payload = { v: 1, game: { rival: rivalId, source: 'local', cabraColor: g.cabraColor, result: g.result, reason: g.reason, opening: g.opening, brilliants: g.brilliants, probe: g.probe, evals: g.evals, moves: moves.history({ verbose: true }).map((m) => m.lan).join(' '), date: g.date } };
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
