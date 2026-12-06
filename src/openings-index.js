// Construye el índice de aperturas a partir del TSV de lichess-org/chess-openings.
// Lo usan el worker del navegador y el corredor de la Arena en Node.
import { Chess } from '../vendor/chess.js';

const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');

export function buildIndex(text) {
  const names = {};
  const book = {};
  const lines = [];
  const rows = text.split('\n').slice(1).filter(Boolean);
  for (const row of rows) {
    const [eco, name, pgn] = row.split('\t');
    const sans = pgn.replace(/\d+\.(\.\.)?/g, ' ').trim().split(/\s+/);
    const c = new Chess();
    let ok = true;
    const ucis = [];
    for (const san of sans) {
      const before = epd(c.fen());
      let m;
      try {
        m = c.move(san);
      } catch {
        ok = false;
        break;
      }
      ucis.push(m.lan);
      (book[before] ||= new Set()).add(m.lan);
    }
    if (ok) {
      const key = epd(c.fen());
      if (!names[key] || names[key].name.length > name.length) names[key] = { eco, name, ply: sans.length };
      lines.push({ eco, name, moves: ucis });
    }
  }
  const bookOut = {};
  for (const k in book) bookOut[k] = [...book[k]];
  return { names, book: bookOut, count: rows.length, lines };
}
