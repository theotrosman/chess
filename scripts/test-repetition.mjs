// Pruebas del corte de repeticiones (correr: node scripts/test-repetition.mjs [ruta-a-stockfish]).
import { Chess } from '../vendor/chess.js';
import { Ensemble } from '../src/ensemble.js';
import { nativeEngine } from './native-engine.mjs';

const base = { verified: true, atq: 0, estr: 0, lect: 0, mem: 0, orac: 0, pres: 0, boa: 0, rep: 0, sacrifice: 0, repeats: false, loopsBack: false, repeatCount: 0, pv: [] };
const cand = (o) => ({ ...base, ...o });
const intent = { confidence: 0 };
const e = new Ensemble(null, { openings: { families: () => [] }, explorer: null }, () => {});
const fen = new Chess().fen();
let ok = 0;
const check = (name, cands, want) => {
  const d = e.arbitrate(fen, cands, intent, null);
  const pass = d.move === want;
  if (pass) ok++;
  console.log(`${pass ? 'OK ' : 'MAL'} ${name}: eligió ${d.san} (${d.reason})`);
};

check('Con ventaja, corta una jugada que repite', [
  cand({ move: 'g1f3', san: 'Cf3 (repite)', eval: 60, repeats: true, repeatCount: 1, main: true }),
  cand({ move: 'e2e4', san: 'e4', eval: 35 }),
  cand({ move: 'd2d4', san: 'd4', eval: 5 }),
], 'e2e4');
check('La triple repetición vale 0: gana la alternativa positiva', [
  cand({ move: 'g1f3', san: 'Cf3 (tercera vez)', eval: 80, repeats: true, repeatCount: 2, main: true }),
  cand({ move: 'c2c4', san: 'c4', eval: 20 }),
], 'c2c4');
check('Sin alternativa positiva, no corta', [
  cand({ move: 'g1f3', san: 'Cf3 (repite)', eval: 60, repeats: true, repeatCount: 1, main: true }),
  cand({ move: 'a2a3', san: 'a3', eval: -10 }),
], 'g1f3');
check('Perdiendo, la repetición le conviene', [
  cand({ move: 'g1f3', san: 'Cf3 (repite)', eval: -120, repeats: true, repeatCount: 1, main: true }),
  cand({ move: 'e2e4', san: 'e4', eval: -125 }),
], 'g1f3');
check('Una línea que vuelve a una posición vista también se corta', [
  cand({ move: 'g1f3', san: 'Cf3 (la línea vuelve)', eval: 50, loopsBack: true, main: true }),
  cand({ move: 'e2e4', san: 'e4', eval: 30 }),
], 'e2e4');

// Una decisión real: 1.Cf3 Cf6 2.Cg1 Cg8, juega La Cabra con blancas. Volver a Cf3 repite.
const bin = process.argv[2] || 'engines-local/sf19';
const eng = nativeEngine(bin);
if (eng) {
  await eng.ready;
  const g = new Chess();
  for (const m of ['Nf3', 'Nf6', 'Ng1', 'Ng8']) g.move(m);
  const real = new Ensemble(eng, { openings: { bookMoves: () => [], families: () => [], identify: () => ({}), ready: Promise.resolve(), name: () => null }, explorer: { masters: async () => null, cache: new Map() } }, () => {});
  const d = await real.think(g, { timeScale: 0.3 });
  const after = new Chess(g.fen());
  after.move({ from: d.move.slice(0, 2), to: d.move.slice(2, 4) });
  const repeated = after.fen().split(' ')[0] === 'rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R';
  console.log(`${repeated ? 'MAL' : 'OK '} Partida real: eligió ${d.san} (${d.reason})`);
  if (!repeated) ok++;
  eng.worker.terminate();
} else console.log('(sin motor: se saltea la prueba real)');
const total = eng ? 6 : 5;
console.log(`${ok}/${total}`);
process.exit(ok === total ? 0 : 1);
