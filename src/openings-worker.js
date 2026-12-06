// Construye el índice de aperturas fuera del hilo principal.
// Entrada: el TSV de lichess-org/chess-openings (eco, name, pgn).
// Salida: posiciones con nombre y el árbol de jugadas de libro.
import { Chess } from '../vendor/chess.js';

const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');

onmessage = async (e) => {
  const text = await (await fetch(e.data)).text();
  const names = {};
  const book = {};
  const rows = text.split('\n').slice(1).filter(Boolean);
  for (const row of rows) {
    const [eco, name, pgn] = row.split('\t');
    const sans = pgn.replace(/\d+\.(\.\.)?/g, ' ').trim().split(/\s+/);
    const c = new Chess();
    let ok = true;
    for (const san of sans) {
      const before = epd(c.fen());
      let m;
      try {
        m = c.move(san);
      } catch {
        ok = false;
        break;
      }
      (book[before] ||= new Set()).add(m.lan);
    }
    if (ok) {
      const key = epd(c.fen());
      // Si dos líneas llegan a la misma posición, nos quedamos con el nombre más corto (el más general).
      if (!names[key] || names[key].name.length > name.length) names[key] = { eco, name, ply: sans.length };
    }
  }
  const bookOut = {};
  for (const k in book) bookOut[k] = [...book[k]];
  postMessage({ names, book: bookOut, count: rows.length });
};
