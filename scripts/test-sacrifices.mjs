// Pruebas del detector de sacrificios (correr: node scripts/test-sacrifices.mjs).
import { pieceSacrifice } from '../src/features.js';

const cases = [
  ['Philidor: Dg1+ (sacrificio de dama)', '6k1/5ppp/1q6/8/8/7n/6PP/5R1K b - - 0 1', ['b6g1', 'f1g1', 'h3f2'], 'b', true],
  ['Cambio normal: Axc6 dxc6', 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4', ['b5c6', 'd7c6'], 'w', false],
  ['Recaptura: exd5', 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', ['e4d5', 'd8d5'], 'w', false],
  ['Sacrificio griego: Axh7+', 'rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 7', ['d3h7', 'g8h7', 'f3g5', 'h7g8', 'd1h5'], 'w', true],
  ['Enroque con cambios más adelante en la línea', 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', ['e1g1', 'f6e4', 'f1e1', 'd7d5', 'c4d5', 'd8d5'], 'w', false],
  ['Caballo que ya colgaba y va a otra casilla colgada', '4k3/8/8/3p4/8/2N5/8/4K3 w - - 0 1', ['c3b5', 'e8d7'], 'w', false],
  ['Caballo defendido que se cambia por otro caballo', '4k3/8/3n4/8/4N3/8/8/4K3 w - - 0 1', ['e4d6', 'e8d7'], 'w', false],
  ['Torre entregada por un alfil (calidad) que se recupera', '4k3/8/8/8/8/2b5/8/R3K3 w - - 0 1', ['a1a3', 'c3b4', 'a3a8'], 'w', false],
  ['Jaque con un alfil defendido junto al rey (comerlo es ilegal)', '4k3/8/5N2/8/8/7B/8/4K3 w - - 0 1', ['h3d7', 'e8f8'], 'w', false],
  ['Caballo atacado por una pieza clavada', '4k3/4r3/8/8/8/8/4B3/4K3 w - - 0 1', ['e2b5', 'e8d8'], 'w', false],
  ['Dama que da jaque desde lejos (nadie puede comerla)', '6k1/5ppp/8/8/8/8/5PPP/3Q2K1 w - - 0 1', ['d1d8'], 'w', false],
  ['Jaque con un alfil SIN defensa junto al rey (el rey lo come: sí es sacrificio)', '4k3/8/8/8/8/7B/8/4K3 w - - 0 1', ['h3d7', 'e8d7'], 'w', true],
];
let ok = 0;
for (const [name, fen, pv, me, want] of cases) {
  const r = pieceSacrifice(fen, pv, me);
  const got = !!r;
  console.log(`${got === want ? 'OK ' : 'MAL'} ${name}: ${got ? `sacrificio de ${r.piece} (${r.deficit})` : 'no es sacrificio'}`);
  if (got === want) ok++;
}
console.log(`${ok}/${cases.length}`);
process.exit(ok === cases.length ? 0 : 1);
