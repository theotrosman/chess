// Tests for the sacrifice detector (run: node scripts/test-sacrifices.mjs).
import { pieceSacrifice, stalemateSacrifice } from '../src/features.js';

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
  // Real game (Modern Defense, 12/7/2026): chess.com marks 20.Bxh5 and 21.Bd1 as brilliant, and nothing else.
  ['Axh5: alfil por peones, gxh5 abre el rey', 'r2q1rk1/2pbpp2/p4Pp1/3P3p/8/2p5/PPP1BPPQ/R3K2R w KQ - 0 20', ['e2h5', 'd7h3', 'h2h3', 'd8d5'], 'w', true],
  ['Ad1: deja la torre de a1 colgando (se podía salvar) para dar mate', 'r2q1rk1/2pbpp2/p4Pp1/3P3B/8/8/PpP2PPQ/R3K2R w KQ - 0 21', ['h5d1', 'd7h3', 'h2h3', 'b2a1q'], 'w', true],
  ['e5: contraataque (bxc3 exf6 recupera la pieza)', 'r2q1rk1/2pbpp1p/p4np1/3P4/1p2P3/2N5/PPP1BPPQ/R3K2R w KQ - 0 18', ['e4e5', 'b4c3', 'e5f6'], 'w', false],
  ['Dxh3: come un alfil con la torre colgando (es tomar material)', 'r2q1rk1/2p1pp2/p4Pp1/3P4/8/7b/PpP2PPQ/R2BK2R w KQ - 2 22', ['h2h3', 'b2a1q', 'h3h7'], 'w', false],
  // Another real game (Accelerated London, 12/7/2026): chess.com marks 20...Bf5, 21...Bxh3 and 22...Bxg2.
  ['Af5: deja el caballo de e7 colgando para atacar', 'r1b2rk1/1p2np1p/p5pq/8/4Qn2/N1P2B1P/PP3PP1/3R1R1K b - - 7 20', ['c8f5', 'e4e7', 'f5h3'], 'b', true],
  ['Axh3: alfil por un peón para abrir el rey', 'r4rk1/1p2Qp1p/p5pq/5b2/5n2/N1P2B1P/PP3PP1/3R1R1K b - - 0 21', ['f5h3', 'h1g1', 'a8e8', 'e7e3'], 'b', true],
  ['Axg2: parece cambio, pero no recaptura (Tfe8 atrapa la dama)', 'r4rk1/1p2Qp1p/p5pq/8/5n2/N1P2B1b/PP3PP1/3R1RK1 b - - 1 22', ['h3g2', 'f3g2', 'a8e8', 'e7e3', 'e8e3'], 'b', true],
  ['Cambio de alfiles con recaptura inmediata', 'r4rk1/1p2Qp1p/p5pq/8/5n2/N1P2B1b/PP3PP1/3R1RK1 b - - 1 22', ['h3g2', 'f3g2', 'f4g2'], 'b', false],
];
let ok = 0;
for (const [name, fen, pv, me, want] of cases) {
  const r = pieceSacrifice(fen, pv, me);
  const got = !!r;
  console.log(`${got === want ? 'OK ' : 'MAL'} ${name}: ${got ? `sacrificio de ${r.piece} (${r.deficit})` : 'no es sacrificio'}`);
  if (got === want) ok++;
}
// Pawn fork: saving one knight and leaving the other is not a sacrifice (forced loss, no mate or combination).
const fork = pieceSacrifice('7k/6pp/8/3p4/4p3/3N1N2/6PP/7K w - - 0 1', ['d3b4', 'e4f3', 'g2f3'], 'w');
const forkOk = fork?.forced === true && fork.payoff === 'positional';
console.log(`${forkOk ? 'OK ' : 'MAL'} Horquilla: dejar una pieza para no perder dos es pérdida forzada, no brillante`);
if (forkOk) ok++;
// Stalemate sacrifice: Rg8+ Kxg8 leaves White with no legal move (a lost game saved): brilliant.
{
  const fen = '7k/6R1/8/8/8/7p/5q1P/7K w - - 0 1';
  const pv = ['g7g8', 'h8g8'];
  const good = stalemateSacrifice(fen, pv, 'w') && !stalemateSacrifice(fen, ['g7g6'], 'w')
    // A stalemate with no material given up is not a sacrifice.
    && !stalemateSacrifice('7k/8/6Q1/8/8/8/8/K7 w - - 0 1', ['g6f7'], 'w');
  console.log(`${good ? 'OK ' : 'MAL'} Ahogado: Tg8+ Rxg8 entrega la torre para ahogarse y salvar las tablas`);
  if (good) ok++;
  cases.push(null);
}
cases.push(null);
console.log(`${ok}/${cases.length}`);
process.exit(ok === cases.length ? 0 : 1);
