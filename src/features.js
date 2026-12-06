// Rasgos de una posición que leen las inteligencias del ensemble.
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

// Aplica una jugada UCI; devuelve el objeto Move o null si es ilegal.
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

// Casillas alrededor del rey más dos hacia adelante (por donde llegan los ataques).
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

// Cuántas jugadas tendría `color` si le tocara mover.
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

// Fotografía de rasgos, normalizados aprox. a [-1, 1] desde el punto de vista de `me`.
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

// Convierte una línea UCI a SAN para mostrarla.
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

// Balance de material (para `me`) a lo largo de una línea: detecta sacrificios.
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
 * Sacrificio de pieza al estilo chess.com: en la línea principal el rival me captura una
 * pieza de valor 3 o más (caballo, alfil, torre o dama) y quedo al menos 2 puntos abajo
 * después de mi respuesta, es decir, no lo recupero enseguida. Un peón no cuenta.
 * `fen` es la posición ANTES de mi jugada y `pv` empieza con mi jugada.
 * Devuelve { piece, value, deficit } o null.
 */
export function pieceSacrifice(fen, pv, me, plies = 8) {
  const c = new Chess(fen);
  const m0 = material(c);
  const base = m0[me] - m0[other(me)];
  let best = null;
  const moves = [];
  for (const u of pv.slice(0, plies)) {
    const m = play(c, u);
    if (!m) break;
    const mt = material(c);
    moves.push({ m, bal: mt[me] - mt[other(me)] - base });
  }
  for (let i = 1; i < moves.length; i += 2) {
    const { m, bal } = moves[i]; // jugada del rival
    if (!m.captured || VALUE[m.captured] < 3) continue;
    const next = moves[i + 1]?.bal ?? bal; // después de mi respuesta
    const deficit = -Math.max(bal, next);
    if (deficit >= 2 && (!best || VALUE[m.captured] > best.value)) best = { piece: m.captured, value: VALUE[m.captured], deficit };
  }
  return best;
}
