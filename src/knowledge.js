// Conocimiento ajedrecístico que usan el Lector y el Estratega:
// planes típicos por familia de apertura y detectores de patrones de medio juego y final.
import { kingSquare, fileOf, rankOf, other } from './features.js';

// Planes por familia. `w`/`b`: ideas de cada bando; `breaks`: rupturas típicas de peón (casillas destino).
export const OPENING_PLANS = [
  { re: /Sicilian.*Najdorf/, w: 'English Attack (Be3, f3, Qd2, O-O-O, g4) or Bg5 with f4', b: '…e5 or …e6, …b5 and counterplay on the c-file', breaks: { w: ['g4', 'g5', 'f4', 'f5', 'e5'], b: ['b5', 'b4', 'd5'] } },
  { re: /Sicilian.*Dragon/, w: 'Yugoslav Attack: Be3, Qd2, O-O-O, h4-h5 to open the h-file', b: 'Bishop on g7, …Rc8, exchange sacrifice on c3', breaks: { w: ['h4', 'h5', 'g4'], b: ['b5', 'd5'] } },
  { re: /Sicilian/, w: 'Open with d4, development lead and a kingside attack', b: 'Central majority, half-open c-file and the …d5 break', breaks: { w: ['d4', 'f4', 'f5', 'e5'], b: ['d5', 'b5', 'c4'] } },
  { re: /French/, w: 'e5–d4 chain, kingside space, f4-f5', b: 'Hit the d4 base with …c5, …Qb6, …Nc6 and …f6', breaks: { w: ['f4', 'f5', 'c3'], b: ['c5', 'f6'] } },
  { re: /Caro-Kann/, w: 'Space with e5, or fast development and h4-h5 against the bishop', b: 'Solid structure, bishop outside the chain, …c5 or …e5', breaks: { w: ['e5', 'h4', 'c4'], b: ['c5', 'e5'] } },
  { re: /Ruy Lopez|Spanish/, w: 'Pressure on e5, c3-d4, the Nbd2-f1-g3 maneuver', b: '…a6, …b5, …d6 and the …d5 or …f5 break', breaks: { w: ['d4', 'c3', 'f4'], b: ['d5', 'f5', 'c5'] } },
  { re: /Italian|Giuoco|Two Knights|Evans/, w: 'c3 and d4 for the center, bishop on c4 eyeing f7', b: 'Freeing …d5 or …Bc5 and symmetrical development', breaks: { w: ['d4', 'c3', 'b4'], b: ['d5', 'f5'] } },
  { re: /Scotch/, w: 'Open center, fast development, pressure on e5 and f7', b: 'Blockade with …Qf6 or …Nf6 and piece play', breaks: { w: ['e5', 'f4'], b: ['d5'] } },
  { re: /King's Gambit/, w: 'Open the f-file, develop fast and attack f7', b: 'Keep the pawn or give it back with …d5', breaks: { w: ['f4', 'd4'], b: ['d5', 'g5'] } },
  { re: /Petrov|Russian/, w: 'Small space edge and pressure on the e-file', b: 'Symmetry and solidity, early equality', breaks: { w: ['c4', 'd4'], b: ['d5', 'c5'] } },
  { re: /Scandinavian/, w: 'Gain tempi on the queen, development lead', b: 'Caro-Kann-like structure with …c6 and …Bf5', breaks: { w: ['d4', 'c4'], b: ['c6', 'e5'] } },
  { re: /Alekhine/, w: 'Chase the knight with pawns and gain space', b: 'Attack the overextended center with …d6 and …c5', breaks: { w: ['c4', 'd4', 'f4'], b: ['d6', 'c5'] } },
  { re: /Pirc|Modern/, w: 'Austrian Attack with f4, or Be3, Qd2 and h4', b: 'Fianchetto, …e5 or …c5 against the center', breaks: { w: ['f4', 'e5', 'h4'], b: ['e5', 'c5', 'b5'] } },
  { re: /Queen's Gambit Declined/, w: 'Minority attack (b4-b5) or a central push with e4', b: 'Freeing …c5 or …e5', breaks: { w: ['b4', 'b5', 'e4'], b: ['c5', 'e5'] } },
  { re: /Queen's Gambit Accepted/, w: 'Regain the pawn, center with e4 or piece play', b: 'Quick …c5 and easy development', breaks: { w: ['e4', 'd5'], b: ['c5', 'e5'] } },
  { re: /Slav/, w: 'e4 in the center or queenside pressure with a4', b: 'Bishop out, …dxc4 and …b5, or a solid structure', breaks: { w: ['e4', 'a4'], b: ['c5', 'e5', 'b5'] } },
  { re: /Catalan/, w: 'Bishop on g2 on the long diagonal, queenside pressure', b: 'Return the c4 pawn in time and play …c5', breaks: { w: ['e4', 'c4'], b: ['c5', 'e5'] } },
  { re: /King's Indian/, w: 'Queenside attack: c5, b4 and Nd2-c4', b: 'King attack: …f5, …f4, …g5 and …g4', breaks: { w: ['c5', 'b4', 'b5'], b: ['f5', 'f4', 'g5'] } },
  { re: /Nimzo-Indian/, w: 'Bishop pair and a center with e4 (sometimes f3)', b: 'Damage the structure (…Bxc3) and block with …d6/…e5', breaks: { w: ['e4', 'f3'], b: ['c5', 'd5', 'e5'] } },
  { re: /Queen's Indian|Bogo-Indian/, w: 'Control e4 and expand in the center', b: 'Queenside fianchetto and control of e4', breaks: { w: ['e4', 'd5'], b: ['c5', 'd5'] } },
  { re: /Gr(ü|u)nfeld/, w: 'Big center with e4 and d4, backed by Be3 and Rc1', b: 'Hit d4 with …c5, …Nc6 and the g7 bishop', breaks: { w: ['d5', 'e4'], b: ['c5', 'e5'] } },
  { re: /Benoni|Benko/, w: 'The e5 break and control of b5', b: 'Queenside majority: …b5 and open files', breaks: { w: ['e5', 'f4'], b: ['b5', 'b4', 'c4'] } },
  { re: /Dutch/, w: 'Break with e4 and control e5', b: 'Kingside attack: …Qe8-h5, …g5', breaks: { w: ['e4', 'c5'], b: ['e5', 'g5'] } },
  { re: /English/, w: 'Control of d5, fianchetto and queenside expansion', b: 'Reversed Sicilian: …e5, …Nc6, …f5', breaks: { w: ['b4', 'd4', 'f4'], b: ['e5', 'd5', 'f5'] } },
  { re: /R(é|e)ti|King's Indian Attack/, w: 'Hypermodern: attack the center from afar', b: 'Occupy the center with …d5 and …e5', breaks: { w: ['c4', 'e4', 'd3'], b: ['d5', 'e5', 'c5'] } },
  { re: /London/, w: 'c3-d4-e3 structure, knight on e5 and an attack with Bd3', b: '…c5 and …Qb6 against b2, or …Bd6 to trade the bishop', breaks: { w: ['e4', 'c4', 'g4'], b: ['c5', 'e5'] } },
  { re: /Trompowsky|Torre|Colle|Stonewall/, w: 'Solid system and a king attack with Bd3, Ne5 and f4', b: '…c5 and active central play', breaks: { w: ['e4', 'f4', 'g4'], b: ['c5', 'e5'] } },
  { re: /Vienna|Four Knights|Philidor/, w: 'Solid development and the f4 or d4 break', b: 'Equalize in the center with …d5', breaks: { w: ['f4', 'd4'], b: ['d5', 'f5'] } },
  { re: /Queen's Pawn|Indian/, w: 'Central space with c4 and e4', b: 'Central counterstrike with …c5 or …e5', breaks: { w: ['c4', 'e4'], b: ['c5', 'e5', 'd5'] } },
  { re: /King's Pawn|Open Game/, w: 'Center with d4 and fast development', b: 'Counterplay with …d5', breaks: { w: ['d4', 'f4'], b: ['d5', 'f5'] } },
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
    out.push({ id: 'opposite', label: 'Opposite-side castling', side: null, text: 'Attack race: pawns storm the enemy king without exposing their own.' });
  }
  for (const c of ['w', 'b']) {
    const side = c === 'w' ? ws : bs;
    if (side === 'centro' && ply > 18 && pieces(chess, c, 'q').length + pieces(chess, other(c), 'q').length > 0) {
      out.push({ id: `king-center-${c}`, label: `${c === 'w' ? 'White' : 'Black'} king in the center`, side: other(c), text: 'Open the center and attack before it castles.' });
    }
    if (pieces(chess, c, 'b').length === 2 && pieces(chess, other(c), 'b').length < 2) {
      out.push({ id: `bishops-${c}`, label: `${c === 'w' ? 'White' : 'Black'} bishop pair`, side: c, text: 'Opening the position favors the bishops.' });
    }
    if (isolatedQueenPawn(chess, c)) {
      out.push({ id: `iqp-${c}`, label: `${c === 'w' ? 'White' : 'Black'} isolated d-pawn`, side: other(c), text: 'Blockade the square in front of the pawn and trade minor pieces.' });
    }
    const passed = passedPawns(chess, c);
    if (passed.length) {
      out.push({ id: `passed-${c}`, label: `${c === 'w' ? 'White' : 'Black'} passed pawn${passed.length > 1 ? 's' : ''}: ${passed.join(', ')}`, side: c, text: 'Passed pawns must be pushed; the opponent must blockade them.', squares: passed });
    }
  }
  const { open } = openFiles(chess);
  if (open.length) {
    out.push({ id: 'open-files', label: `Open file${open.length > 1 ? 's' : ''}: ${open.map((f) => 'abcdefgh'[f]).join(', ')}`, side: null, text: 'Rooks work best on open files.' });
  }
  const nonPawn = (c) => pieces(chess, c).filter((p) => p.type !== 'p' && p.type !== 'k');
  const wb = pieces(chess, 'w', 'b');
  const bb = pieces(chess, 'b', 'b');
  if (nonPawn('w').length <= 2 && nonPawn('b').length <= 2) {
    out.push({ id: 'endgame', label: 'Endgame', side: null, text: 'The king is a fighting piece: centralize it. Count pawn tempi.' });
    if (wb.length === 1 && bb.length === 1 && nonPawn('w').length === 1 && nonPawn('b').length === 1) {
      const color = (s) => (fileOf(s) + rankOf(s)) % 2;
      if (color(wb[0].square) !== color(bb[0].square)) out.push({ id: 'ocb', label: 'Opposite-colored bishops', side: null, text: 'Strongly drawish endgame: the weaker side builds a fortress.' });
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
