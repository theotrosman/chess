// Conocimiento ajedrecístico que usan el Lector y el Estratega:
// planes típicos por familia de apertura y detectores de patrones de medio juego y final.
import { kingSquare, fileOf, rankOf, other } from './features.js';

// Planes por familia. `w`/`b`: ideas de cada bando; `breaks`: rupturas típicas de peón (casillas destino).
export const OPENING_PLANS = [
  { re: /Sicilian.*Najdorf/, w: 'Ataque inglés (Be3, f3, Qd2, O-O-O, g4) o Bg5 con f4', b: '…e5 o …e6, …b5 y contrajuego por la columna c', breaks: { w: ['g4', 'g5', 'f4', 'f5', 'e5'], b: ['b5', 'b4', 'd5'] } },
  { re: /Sicilian.*Dragon/, w: 'Ataque yugoslavo: Be3, Qd2, O-O-O, h4-h5 para abrir la columna h', b: 'Alfil en g7, …Rc8, sacrificio de calidad en c3', breaks: { w: ['h4', 'h5', 'g4'], b: ['b5', 'd5'] } },
  { re: /Sicilian/, w: 'Abrir con d4, ventaja de desarrollo y ataque en el flanco de rey', b: 'Mayoría central, columna c semiabierta y ruptura …d5', breaks: { w: ['d4', 'f4', 'f5', 'e5'], b: ['d5', 'b5', 'c4'] } },
  { re: /French/, w: 'Cadena e5–d4, espacio en el flanco de rey, f4-f5', b: 'Presionar la base d4 con …c5, …Qb6, …Nc6 y …f6', breaks: { w: ['f4', 'f5', 'c3'], b: ['c5', 'f6'] } },
  { re: /Caro-Kann/, w: 'Espacio con e5 o desarrollo rápido y h4-h5 contra el alfil', b: 'Estructura sólida, alfil fuera de la cadena, …c5 o …e5', breaks: { w: ['e5', 'h4', 'c4'], b: ['c5', 'e5'] } },
  { re: /Ruy Lopez|Spanish/, w: 'Presión sobre e5, c3-d4, maniobra Nbd2-f1-g3', b: '…a6, …b5, …d6 y la ruptura …d5 o …f5', breaks: { w: ['d4', 'c3', 'f4'], b: ['d5', 'f5', 'c5'] } },
  { re: /Italian|Giuoco|Two Knights|Evans/, w: 'c3 y d4 para el centro, alfil c4 apuntando a f7', b: '…d5 liberador o …Bc5 y desarrollo simétrico', breaks: { w: ['d4', 'c3', 'b4'], b: ['d5', 'f5'] } },
  { re: /Scotch/, w: 'Centro abierto, desarrollo rápido, presión sobre e5 y f7', b: 'Bloqueo con …Qf6 o …Nf6 y juego de piezas', breaks: { w: ['e5', 'f4'], b: ['d5'] } },
  { re: /King's Gambit/, w: 'Abrir la columna f, desarrollo rápido y ataque a f7', b: 'Retener el peón o devolverlo con …d5', breaks: { w: ['f4', 'd4'], b: ['d5', 'g5'] } },
  { re: /Petrov|Russian/, w: 'Pequeña ventaja de espacio y presión en la columna e', b: 'Simetría y solidez, igualdad temprana', breaks: { w: ['c4', 'd4'], b: ['d5', 'c5'] } },
  { re: /Scandinavian/, w: 'Ganar tiempos atacando la dama, ventaja de desarrollo', b: 'Estructura tipo Caro-Kann con …c6 y …Bf5', breaks: { w: ['d4', 'c4'], b: ['c6', 'e5'] } },
  { re: /Alekhine/, w: 'Perseguir el caballo con peones y ganar espacio', b: 'Atacar el centro sobreextendido con …d6 y …c5', breaks: { w: ['c4', 'd4', 'f4'], b: ['d6', 'c5'] } },
  { re: /Pirc|Modern/, w: 'Ataque austríaco con f4 o Be3, Qd2 y h4', b: 'Fianchetto, …e5 o …c5 contra el centro', breaks: { w: ['f4', 'e5', 'h4'], b: ['e5', 'c5', 'b5'] } },
  { re: /Queen's Gambit Declined/, w: 'Ataque de minorías (b4-b5) o ataque central con e4', b: '…c5 o …e5 liberadores', breaks: { w: ['b4', 'b5', 'e4'], b: ['c5', 'e5'] } },
  { re: /Queen's Gambit Accepted/, w: 'Recuperar el peón, centro con e4 o juego de piezas', b: '…c5 rápido y desarrollo cómodo', breaks: { w: ['e4', 'd5'], b: ['c5', 'e5'] } },
  { re: /Slav/, w: 'e4 en el centro o presión en el flanco de dama con a4', b: 'Alfil fuera, …dxc4 y …b5 o estructura sólida', breaks: { w: ['e4', 'a4'], b: ['c5', 'e5', 'b5'] } },
  { re: /Catalan/, w: 'Alfil en g2 sobre la diagonal larga, presión en el flanco de dama', b: 'Devolver el peón c4 a tiempo y …c5', breaks: { w: ['e4', 'c4'], b: ['c5', 'e5'] } },
  { re: /King's Indian/, w: 'Ataque en el flanco de dama: c5, b4 y Nd2-c4', b: 'Ataque al rey: …f5, …f4, …g5 y …g4', breaks: { w: ['c5', 'b4', 'b5'], b: ['f5', 'f4', 'g5'] } },
  { re: /Nimzo-Indian/, w: 'Pareja de alfiles y centro con e4 (a veces f3)', b: 'Dañar la estructura (…Bxc3) y bloquear con …d6/…e5', breaks: { w: ['e4', 'f3'], b: ['c5', 'd5', 'e5'] } },
  { re: /Queen's Indian|Bogo-Indian/, w: 'Controlar e4 y expandirse en el centro', b: 'Fianchetto de dama y control de e4', breaks: { w: ['e4', 'd5'], b: ['c5', 'd5'] } },
  { re: /Gr(ü|u)nfeld/, w: 'Gran centro con e4 y d4, apoyo con Be3 y Rc1', b: 'Atacar d4 con …c5, …Nc6 y el alfil de g7', breaks: { w: ['d5', 'e4'], b: ['c5', 'e5'] } },
  { re: /Benoni|Benko/, w: 'Ruptura e5 y control de b5', b: 'Mayoría en el flanco de dama: …b5 y columnas abiertas', breaks: { w: ['e5', 'f4'], b: ['b5', 'b4', 'c4'] } },
  { re: /Dutch/, w: 'Romper con e4 y controlar e5', b: 'Ataque en el flanco de rey: …Qe8-h5, …g5', breaks: { w: ['e4', 'c5'], b: ['e5', 'g5'] } },
  { re: /English/, w: 'Control de d5, fianchetto y expansión en el flanco de dama', b: 'Siciliana invertida: …e5, …Nc6, …f5', breaks: { w: ['b4', 'd4', 'f4'], b: ['e5', 'd5', 'f5'] } },
  { re: /R(é|e)ti|King's Indian Attack/, w: 'Hipermodernismo: atacar el centro desde lejos', b: 'Ocupar el centro con …d5 y …e5', breaks: { w: ['c4', 'e4', 'd3'], b: ['d5', 'e5', 'c5'] } },
  { re: /London/, w: 'Estructura c3-d4-e3, caballo en e5 y ataque con Bd3', b: '…c5 y …Qb6 contra b2, o …Bd6 para cambiar el alfil', breaks: { w: ['e4', 'c4', 'g4'], b: ['c5', 'e5'] } },
  { re: /Trompowsky|Torre|Colle|Stonewall/, w: 'Sistema sólido y ataque al rey con Bd3, Ne5 y f4', b: '…c5 y juego activo en el centro', breaks: { w: ['e4', 'f4', 'g4'], b: ['c5', 'e5'] } },
  { re: /Vienna|Four Knights|Philidor/, w: 'Desarrollo sólido y ruptura f4 o d4', b: 'Igualar en el centro con …d5', breaks: { w: ['f4', 'd4'], b: ['d5', 'f5'] } },
  { re: /Queen's Pawn|Indian/, w: 'Espacio central con c4 y e4', b: 'Contragolpe en el centro con …c5 o …e5', breaks: { w: ['c4', 'e4'], b: ['c5', 'e5', 'd5'] } },
  { re: /King's Pawn|Open Game/, w: 'Centro con d4 y desarrollo rápido', b: 'Contrajuego con …d5', breaks: { w: ['d4', 'f4'], b: ['d5', 'f5'] } },
];

export function planFor(openingName) {
  if (!openingName) return null;
  return OPENING_PLANS.find((p) => p.re.test(openingName)) || null;
}

// ---------- Patrones de la posición ----------

function pawns(chess, color) {
  const out = [];
  for (const row of chess.board()) for (const p of row) if (p && p.type === 'p' && p.color === color) out.push(p.square);
  return out;
}

function pieces(chess, color, type) {
  const out = [];
  for (const row of chess.board()) for (const p of row) if (p && p.color === color && (!type || p.type === type)) out.push(p);
  return out;
}

export function openFiles(chess) {
  const wp = pawns(chess, 'w').map(fileOf);
  const bp = pawns(chess, 'b').map(fileOf);
  const open = [];
  const halfW = []; // semiabierta para blancas (sin peón blanco)
  const halfB = [];
  for (let f = 0; f < 8; f++) {
    const hw = wp.includes(f);
    const hb = bp.includes(f);
    if (!hw && !hb) open.push(f);
    else if (!hw) halfW.push(f);
    else if (!hb) halfB.push(f);
  }
  return { open, halfW, halfB };
}

export function passedPawns(chess, color) {
  const mine = pawns(chess, color);
  const theirs = pawns(chess, other(color));
  const dir = color === 'w' ? 1 : -1;
  return mine.filter((s) => {
    const f = fileOf(s);
    const r = rankOf(s);
    return !theirs.some((t) => Math.abs(fileOf(t) - f) <= 1 && (rankOf(t) - r) * dir > 0);
  });
}

function castledSide(chess, color) {
  const k = kingSquare(chess, color);
  if (!k) return null;
  const f = fileOf(k);
  const homeRank = color === 'w' ? 0 : 7;
  if (rankOf(k) !== homeRank && rankOf(k) !== homeRank + (color === 'w' ? 1 : -1)) return 'centro';
  if (f >= 5) return 'rey';
  if (f <= 2) return 'dama';
  return 'centro';
}

function isolatedQueenPawn(chess, color) {
  const ps = pawns(chess, color);
  const d = ps.filter((s) => s[0] === 'd');
  if (!d.length) return false;
  return !ps.some((s) => s[0] === 'c' || s[0] === 'e');
}

/**
 * Patrones relevantes de la posición, con consejos para cada bando.
 * Cada patrón: { id, label, side: 'w'|'b'|null, text, squares? }
 */
export function detectPatterns(chess, ply = 0) {
  const out = [];
  const ws = castledSide(chess, 'w');
  const bs = castledSide(chess, 'b');
  if (ws && bs && ws !== 'centro' && bs !== 'centro' && ws !== bs) {
    out.push({ id: 'opposite', label: 'Enroques opuestos', side: null, text: 'Carrera de ataques: los peones avanzan contra el rey rival sin exponer el propio.' });
  }
  for (const c of ['w', 'b']) {
    const side = c === 'w' ? ws : bs;
    if (side === 'centro' && ply > 18 && pieces(chess, c, 'q').length + pieces(chess, other(c), 'q').length > 0) {
      out.push({ id: `king-center-${c}`, label: `Rey ${c === 'w' ? 'blanco' : 'negro'} en el centro`, side: other(c), text: 'Abrir el centro y atacar antes de que enroque.' });
    }
    if (pieces(chess, c, 'b').length === 2 && pieces(chess, other(c), 'b').length < 2) {
      out.push({ id: `bishops-${c}`, label: `Pareja de alfiles ${c === 'w' ? 'blanca' : 'negra'}`, side: c, text: 'Abrir la posición favorece a los alfiles.' });
    }
    if (isolatedQueenPawn(chess, c)) {
      out.push({ id: `iqp-${c}`, label: `Peón aislado ${c === 'w' ? 'blanco' : 'negro'} en d`, side: other(c), text: 'Bloquear la casilla delante del peón y cambiar piezas menores.' });
    }
    const passed = passedPawns(chess, c);
    if (passed.length) {
      out.push({ id: `passed-${c}`, label: `Peón${passed.length > 1 ? 'es' : ''} pasado${passed.length > 1 ? 's' : ''} ${c === 'w' ? 'blanco' : 'negro'}${passed.length > 1 ? 's' : ''}: ${passed.join(', ')}`, side: c, text: 'Los peones pasados deben empujarse; el rival debe bloquearlos.', squares: passed });
    }
  }
  const { open } = openFiles(chess);
  if (open.length) {
    out.push({ id: 'open-files', label: `Columna${open.length > 1 ? 's' : ''} abierta${open.length > 1 ? 's' : ''}: ${open.map((f) => 'abcdefgh'[f]).join(', ')}`, side: null, text: 'Las torres rinden más en columnas abiertas.' });
  }
  const nonPawn = (c) => pieces(chess, c).filter((p) => p.type !== 'p' && p.type !== 'k');
  const wb = pieces(chess, 'w', 'b');
  const bb = pieces(chess, 'b', 'b');
  if (nonPawn('w').length <= 2 && nonPawn('b').length <= 2) {
    out.push({ id: 'endgame', label: 'Final', side: null, text: 'El rey es una pieza más: centralizarlo. Contar tiempos de peones.' });
    if (wb.length === 1 && bb.length === 1 && nonPawn('w').length === 1 && nonPawn('b').length === 1) {
      const color = (s) => (fileOf(s) + rankOf(s)) % 2;
      if (color(wb[0].square) !== color(bb[0].square)) out.push({ id: 'ocb', label: 'Alfiles de distinto color', side: null, text: 'Final con fuerte tendencia a tablas: el bando inferior construye una fortaleza.' });
    }
  }
  return out;
}

// Consejo estratégico para una jugada concreta (lo usa el Estratega). Devuelve [-1, 1].
export function strategicFit(before, after, move, color) {
  let s = 0;
  const { open, halfW, halfB } = openFiles(after);
  const half = color === 'w' ? halfW : halfB;
  if (move.piece === 'r' && (open.includes(fileOf(move.to)) || half.includes(fileOf(move.to)))) s += 0.25;
  if (move.flags.includes('k') || move.flags.includes('q')) s += 0.35;
  const passedBefore = passedPawns(before, color);
  if (move.piece === 'p' && passedBefore.includes(move.from)) {
    const endgame = pieces(after, color).filter((p) => p.type !== 'p' && p.type !== 'k').length <= 2;
    s += endgame ? 0.45 : 0.15;
  }
  // No cambiar la pareja de alfiles sin motivo.
  if (move.piece === 'b' && move.captured && move.captured !== 'b' && pieces(before, color, 'b').length === 2) s -= 0.1;
  // Con enroques opuestos, los peones contra el rey rival suman.
  const ks = kingSquare(after, other(color));
  const myK = kingSquare(after, color);
  if (move.piece === 'p' && ks && myK && Math.abs(fileOf(ks) - fileOf(myK)) >= 3 && Math.abs(fileOf(move.to) - fileOf(ks)) <= 1) s += 0.3;
  // Rey activo en el final.
  if (move.piece === 'k' && pieces(after, color).filter((p) => p.type !== 'p' && p.type !== 'k').length <= 1) {
    const centerDist = (sq) => Math.abs(3.5 - fileOf(sq)) + Math.abs(3.5 - rankOf(sq));
    s += (centerDist(move.from) - centerDist(move.to)) * 0.15;
  }
  return Math.max(-1, Math.min(1, s));
}

// Repertorio anti-motor: estructuras cerradas o trabadas, donde el cálculo concreto rinde menos
// y la partida se alarga (la receta clásica para incomodar a una computadora).
export const ANTI_ENGINE = {
  w: /King's Indian Attack|London|Colle|Stonewall|Sicilian Defense: Closed|English Opening|R[ée]ti|Bird|Catalan|Torre Attack|Trompowsky|Ruy Lopez: Closed/,
  b: /Hedgehog|Dutch Defense: Stonewall|French Defense|Caro-Kann|Pirc|Modern Defense|King's Indian Defense|Hippopotamus|Owen|Philidor|Old Indian|Czech Benoni|Slav Defense/,
};

// Familia de una apertura: lo que va antes de los dos puntos ("Sicilian Defense: Najdorf" → "Sicilian Defense").
export const family = (name) => (name || '').split(':')[0].trim();
