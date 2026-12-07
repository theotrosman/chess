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
 * Sacrificio de pieza al estilo chess.com: TU JUGADA deja una pieza tuya de valor 3 o más
 * (caballo, alfil, torre o dama) capturable con ganancia para el rival, y esa pieza no estaba
 * así antes de la jugada. Si el rival la toma, el material no se recupera enseguida.
 * Un cambio, una recaptura o un jaque intermedio que recupera la pieza NO cuentan.
 * `fen` es la posición ANTES de tu jugada y `pv` empieza con tu jugada.
 * Devuelve { piece, value, deficit } o null.
 */
export function pieceSacrifice(fen, pv, me) {
  const before = new Chess(fen);
  const after = new Chess(fen);
  const mv = play(after, pv[0]);
  if (!mv) return null;
  const op = other(me);

  // Capturas LEGALES del rival sobre una casilla: el rey no puede comer una pieza defendida,
  // una pieza clavada no puede moverse, y con jaque sólo valen las capturas que lo resuelven.
  const legalCapturers = (c, sq) => {
    let board = c;
    if (c.turn() === me) {
      // Le toca a quien juega: miramos "si le tocara al rival" (sin en passant ni enroque que alteren).
      if (c.inCheck()) return c.attackers(sq, op).filter((s) => c.get(s).type !== 'k');
      const parts = c.fen().split(' ');
      parts[1] = op;
      parts[3] = '-';
      try { board = new Chess(parts.join(' ')); } catch { return []; }
    }
    return board.moves({ verbose: true }).filter((m) => m.to === sq && m.captured).map((m) => m.from);
  };
  // ¿Cuánto pierdo si el rival captura la pieza de esta casilla? (intercambio estático simple)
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

  // ¿Había alguna jugada que dejara a salvo la pieza de esta casilla?
  const savable = (sq) => before.moves({ verbose: true }).some((m) => {
    const c = new Chess(fen);
    c.move(m);
    if (m.from !== sq && c.get(sq)?.color !== me) return true; // la cambió o ya no está en juego
    return loss(c, m.from === sq ? m.to : sq) < 2;
  });

  let best = null;
  for (const row of after.board()) {
    for (const p of row) {
      if (!p || p.color !== me || p.type === 'k' || VALUE[p.type] < 3) continue;
      const l = loss(after, p.square);
      if (l < 2) continue;
      // Si ya colgaba antes de la jugada: es sacrificio sólo si la pieza se queda donde estaba y
      // se podía salvar (como chess.com: ignorar la amenaza para jugar algo más fuerte).
      // Una pieza que colgaba y se mueve a otra casilla donde también cuelga no cuenta.
      const prevSq = p.square === mv.to ? mv.from : p.square;
      // Si con la jugada comí algo, es tomar material, no ignorar la amenaza.
      if (loss(before, prevSq) >= 2 && (prevSq !== p.square || mv.captured || !savable(p.square))) continue;
      // Si mi jugada capturó algo que compensa, es un cambio, no un sacrificio.
      const gained = mv.captured ? VALUE[mv.captured] : 0;
      // Una pieza por peones (Axh5 gxh5 Dxh5: alfil por dos peones) también es sacrificio.
      if (l - gained < 1) continue;
      if (!best || VALUE[p.type] > best.value) best = { piece: p.type, value: VALUE[p.type], square: p.square, deficit: l - gained };
    }
  }
  // La pieza parece defendida, pero en la mejor línea el rival la come y yo NO recupero:
  // sigo con otra cosa más fuerte (22...Axg2 23.Axg2 Tfe8, que atrapa la dama). Chess.com lo cuenta.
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

  // Contraataque: si el rival la come y yo recupero material en otra casilla enseguida
  // (por ejemplo, 18.e5 bxc3 exf6), es un cambio, no un sacrificio.
  {
    const caps = after.moves({ verbose: true }).filter((m) => m.to === best.square && m.captured);
    if (caps.length) {
      const take = caps.reduce((a, b) => ((VALUE[a.piece] || 99) <= (VALUE[b.piece] || 99) ? a : b));
      const c = new Chess(after.fen());
      c.move(take);
      // Sólo cuentan capturas que la jugada creó (las que ya existían antes no son compensación).
      const had = new Set(before.moves({ verbose: true }).filter((m) => m.captured).map((m) => m.from + m.to));
      const regain = Math.max(0, ...c.moves({ verbose: true }).filter((m) => m.captured && m.to !== best.square && !had.has(m.from + m.to)).map((m) => VALUE[m.captured] || 0));
      if (best.deficit - regain < 1) return null;
    }
  }

  // Si el rival acepta (captura en esa casilla), el material no tiene que volver en las dos jugadas siguientes.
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
    // bals[1] = tras la captura del rival; bals[2] y bals[4] = tras mis dos jugadas siguientes.
    const recovered = Math.max(bals[2] ?? -99, bals[4] ?? -99);
    if (recovered > -2) return null;
  }
  return withPurpose(best);

  // ¿Para qué se entrega? Un brillante necesita un motivo concreto, no sólo "perder menos".
  //  - forced: no había ninguna jugada que dejara todo a salvo (por ejemplo, una horquilla):
  //    entregar una pieza para no perder dos no es un sacrificio, es elegir la pérdida menor.
  //  - payoff: qué consigue la línea del motor después de entregarla:
  //    'mate' (termina en mate), 'material' (recupera el material más adelante) o 'positional'.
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
