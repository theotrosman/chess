// Position features read by the ensemble's intelligences.
import { Chess } from '../vendor/chess.js';

export const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const FILES = 'abcdefgh';

export const sq = (f, r) => FILES[f] + (r + 1);
export const fileOf = (s) => FILES.indexOf(s[0]);
export const rankOf = (s) => +s[1] - 1;
export const other = (c) => (c === 'w' ? 'b' : 'w');

export function uciToObj(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

// Applies a UCI move; returns the Move object or null if illegal.
export function play(chess, uci) {
  try {
    return chess.move(uciToObj(uci));
  } catch {
    return null;
  }
}

export function material(chess) {
  const m = { w: 0, b: 0 };
  for (const row of chess.board()) for (const p of row) if (p) m[p.color] += VALUE[p.type];
  return m;
}

export function kingSquare(chess, color) {
  for (const row of chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
  return null;
}

// Squares around the king plus two forward (where attacks come from).
export function kingZone(chess, color) {
  const k = kingSquare(chess, color);
  if (!k) return [];
  const f = fileOf(k);
  const r = rankOf(k);
  const fwd = color === 'w' ? 1 : -1;
  const out = [];
  for (let df = -1; df <= 1; df++)
    for (let dr = -1; dr <= 2; dr++) {
      const ff = f + df;
      const rr = r + dr * fwd;
      if (ff < 0 || ff > 7 || rr < 0 || rr > 7) continue;
      out.push(sq(ff, rr));
    }
  return out;
}

export function pressure(chess, squares, byColor) {
  let n = 0;
  for (const s of squares) n += chess.attackers(s, byColor).length;
  return n;
}

const CENTER = ['d4', 'e4', 'd5', 'e5'];
const WIDE_CENTER = ['c3', 'd3', 'e3', 'f3', 'c6', 'd6', 'e6', 'f6', 'c4', 'f4', 'c5', 'f5'];

// How many moves `color` would have if it were its turn.
export function mobility(fen, color) {
  const parts = fen.split(' ');
  parts[1] = color;
  parts[3] = '-';
  try {
    const c = new Chess(parts.join(' '));
    return c.moves().length;
  } catch {
    return null;
  }
}

// Snapshot of features, roughly normalized to [-1, 1] from `me`'s point of view.
export function snapshot(chess, me) {
  const op = other(me);
  const mat = material(chess);
  const fen = chess.fen();
  const myZone = kingZone(chess, me);
  const opZone = kingZone(chess, op);
  const attackOnOp = pressure(chess, opZone, me);
  const attackOnMe = pressure(chess, myZone, op);
  const defMe = pressure(chess, myZone, me);
  const center =
    pressure(chess, CENTER, me) - pressure(chess, CENTER, op) +
    0.4 * (pressure(chess, WIDE_CENTER, me) - pressure(chess, WIDE_CENTER, op));
  const mobMe = mobility(fen, me) ?? 20;
  const mobOp = mobility(fen, op) ?? 20;
  const totalMat = mat.w + mat.b;
  return {
    material: clamp((mat[me] - mat[op]) / 6),
    ataque: clamp((attackOnOp - 0.5 * pressure(chess, opZone, op)) / 8),
    defensa: clamp((defMe - attackOnMe) / 8),
    centro: clamp(center / 8),
    movilidad: clamp((mobMe - mobOp) / 25),
    fase: clamp(totalMat / 78), // 1 = apertura, 0 = final
    raw: { attackOnOp, attackOnMe, mobMe, mobOp, mat },
  };
}

export function clamp(x, lo = -1, hi = 1) {
  return Math.max(lo, Math.min(hi, x));
}

// Converts a UCI line to SAN for display.
export function pvToSan(fen, pv, max = 8) {
  const c = new Chess(fen);
  const out = [];
  for (const u of pv.slice(0, max)) {
    const m = play(c, u);
    if (!m) break;
    out.push(m.san);
  }
  return out;
}

// Material balance (for `me`) along a line: detects sacrifices.
export function materialPath(fen, pv, me, plies = 6) {
  const c = new Chess(fen);
  const m0 = material(c);
  const base = m0[me] - m0[other(me)];
  const path = [];
  for (const u of pv.slice(0, plies)) {
    if (!play(c, u)) break;
    const m = material(c);
    path.push(m[me] - m[other(me)] - base);
  }
  return path;
}

/**
 * chess.com-style piece sacrifice: YOUR MOVE leaves one of your pieces worth 3 or more
 * (knight, bishop, rook or queen) capturable with a gain for the opponent, and that piece was not
 * like that before the move. If the opponent takes it, the material is not won back right away.
 * A trade, a recapture or an in-between check that wins the piece back do NOT count.
 * `fen` is the position BEFORE your move and `pv` starts with your move.
 * Devuelve { piece, value, deficit } o null.
 */
export function pieceSacrifice(fen, pv, me) {
  const before = new Chess(fen);
  const after = new Chess(fen);
  const mv = play(after, pv[0]);
  if (!mv) return null;
  const op = other(me);

  // The opponent's LEGAL captures on a square: the king cannot take a defended piece,
  // a pinned piece cannot move, and in check only captures that resolve it are valid.
  const legalCapturers = (c, sq) => {
    let board = c;
    if (c.turn() === me) {
      // It is the mover's turn: we look at "if it were the opponent's turn" (no en passant or castling to interfere).
      if (c.inCheck()) return c.attackers(sq, op).filter((s) => c.get(s).type !== 'k');
      const parts = c.fen().split(' ');
      parts[1] = op;
      parts[3] = '-';
      try { board = new Chess(parts.join(' ')); } catch { return []; }
    }
    return board.moves({ verbose: true }).filter((m) => m.to === sq && m.captured).map((m) => m.from);
  };
  // How much do I lose if the opponent captures the piece on this square? (simple static exchange)
  const loss = (c, sq) => {
    const p = c.get(sq);
    if (!p || p.color !== me || VALUE[p.type] < 3) return 0;
    const att = legalCapturers(c, sq);
    if (!att.length) return 0;
    const def = c.attackers(sq, me);
    const cheapest = Math.min(...att.map((s) => VALUE[c.get(s).type] || 99));
    const v = VALUE[p.type];
    return !def.length ? v : cheapest < v ? v - cheapest : 0;
  };

  // Was there any move that kept the piece on this square safe?
  const savable = (sq) => before.moves({ verbose: true }).some((m) => {
    const c = new Chess(fen);
    c.move(m);
    if (m.from !== sq && c.get(sq)?.color !== me) return true; // it traded it or it is no longer in play
    return loss(c, m.from === sq ? m.to : sq) < 2;
  });

  let best = null;
  for (const row of after.board()) {
    for (const p of row) {
      if (!p || p.color !== me || p.type === 'k' || VALUE[p.type] < 3) continue;
      const l = loss(after, p.square);
      if (l < 2) continue;
      // If it was already hanging before the move: it is a sacrifice only if the piece stays where it was and
      // could have been saved (like chess.com: ignoring the threat to play something stronger).
      // A hanging piece that moves to another square where it also hangs does not count.
      const prevSq = p.square === mv.to ? mv.from : p.square;
      // If the move captured something, it is taking material, not ignoring the threat.
      if (loss(before, prevSq) >= 2 && (prevSq !== p.square || mv.captured || !savable(p.square))) continue;
      // If my move captured something that compensates, it is a trade, not a sacrifice.
      const gained = mv.captured ? VALUE[mv.captured] : 0;
      // A piece for pawns (Bxh5 gxh5 Qxh5: bishop for two pawns) is also a sacrifice.
      if (l - gained < 1) continue;
      if (!best || VALUE[p.type] > best.value) best = { piece: p.type, value: VALUE[p.type], square: p.square, deficit: l - gained };
    }
  }
  // The piece looks defended, but in the best line the opponent takes it and I do NOT recapture:
  // I go on with something stronger (22...Bxg2 23.Bxg2 Rfe8, which traps the queen). chess.com counts it.
  if (!best) {
    const moved = after.get(mv.to);
    if (moved && VALUE[moved.type] >= 3 && pv[1]?.slice(2, 4) === mv.to && pv[2] && pv[2].slice(2, 4) !== mv.to) {
      const c = new Chess(fen);
      const m0 = material(c);
      const bals = [];
      for (const u of pv.slice(0, 3)) {
        if (!play(c, u)) break;
        const m = material(c);
        bals.push(m[me] - m[op] - (m0[me] - m0[op]));
      }
      if (bals.length === 3 && bals[2] <= -2) return withPurpose({ piece: moved.type, value: VALUE[moved.type], square: mv.to, deficit: -bals[2], line: true });
    }
  }
  if (!best) return null;

  // Counterattack: if the opponent takes it and I win material back on another square right away
  // (for example, 18.e5 bxc3 exf6), it is a trade, not a sacrifice.
  {
    const caps = after.moves({ verbose: true }).filter((m) => m.to === best.square && m.captured);
    if (caps.length) {
      const take = caps.reduce((a, b) => ((VALUE[a.piece] || 99) <= (VALUE[b.piece] || 99) ? a : b));
      const c = new Chess(after.fen());
      c.move(take);
      // Only captures created by the move count (ones that already existed are not compensation).
      const had = new Set(before.moves({ verbose: true }).filter((m) => m.captured).map((m) => m.from + m.to));
      const regain = Math.max(0, ...c.moves({ verbose: true }).filter((m) => m.captured && m.to !== best.square && !had.has(m.from + m.to)).map((m) => VALUE[m.captured] || 0));
      if (best.deficit - regain < 1) return null;
    }
  }

  // If the opponent accepts (captures on that square), the material must not come back in the next two moves.
  const reply = pv[1];
  if (reply && reply.slice(2, 4) === best.square) {
    const c = new Chess(fen);
    const m0 = material(c);
    const base = m0[me] - m0[op];
    const bals = [];
    for (const u of pv.slice(0, 6)) {
      if (!play(c, u)) break;
      const m = material(c);
      bals.push(m[me] - m[op] - base);
    }
    // bals[1] = after the opponent's capture; bals[2] and bals[4] = after my next two moves.
    const recovered = Math.max(bals[2] ?? -99, bals[4] ?? -99);
    if (recovered > -2) return null;
  }
  return withPurpose(best);

  // What is it given up for? A brilliant needs a concrete reason, not just "losing less".
  //  - forced: there was no move that kept everything safe (for example, a fork):
  //    giving up a piece so as not to lose two is not a sacrifice, it is choosing the smaller loss.
  //  - payoff: what the engine line achieves after giving it up:
  //    'mate' (ends in mate), 'material' (wins the material back later) or 'positional'.
  function withPurpose(b) {
    const safeExists = before.moves({ verbose: true }).some((m) => {
      const c = new Chess(fen);
      c.move(m);
      const got = m.captured ? VALUE[m.captured] : 0;
      let worst = 0;
      for (const row of c.board()) for (const q of row) if (q && q.color === me && q.type !== 'k') worst = Math.max(worst, loss(c, q.square));
      return worst - got < 2;
    });
    const c = new Chess(fen);
    const m0 = material(c);
    let regained = -99;
    let mate = false;
    pv.slice(0, 16).forEach((u, i) => {
      if (mate || !play(c, u)) return;
      if (c.isCheckmate()) mate = c.turn() !== me;
      const m = material(c);
      if (i >= 2 && i % 2 === 0) regained = Math.max(regained, m[me] - m[op] - (m0[me] - m0[op]));
    });
    return { ...b, forced: !safeExists, payoff: mate ? 'mate' : regained >= -1 ? 'material' : 'positional' };
  }
}

// A piece given up to stalemate your own king: the line ends in stalemate and on the way
// I lose at least a piece's worth of material (net). It saves a lost game; chess.com counts it as brilliant.
export function stalemateSacrifice(fen, pv, me, maxPlies = 8) {
  const c = new Chess(fen);
  const m0 = material(c);
  const op = other(me);
  for (const u of pv.slice(0, maxPlies)) {
    if (!play(c, u)) return false;
    if (c.isStalemate()) {
      const m = material(c);
      return (m0[me] - m0[op]) - (m[me] - m[op]) >= 3;
    }
    if (c.isGameOver()) return false;
  }
  return false;
}
