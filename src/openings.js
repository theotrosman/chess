// Libro de aperturas (3.866 líneas con nombre, ECO A00–E99).
import { Chess } from '../vendor/chess.js';

export const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');

export class Openings {
  // En Node se le pasa el índice ya construido (ver scripts/arena-node.mjs).
  constructor(prebuilt = null) {
    this.names = {};
    this.book = {};
    this.count = 0;
    if (prebuilt) {
      Object.assign(this, prebuilt);
      this.ready = Promise.resolve(this);
      return;
    }
    this.ready = new Promise((resolve) => {
      const w = new Worker(new URL('./openings-worker.js', import.meta.url), { type: 'module' });
      w.onmessage = (e) => {
        Object.assign(this, e.data);
        w.terminate();
        resolve(this);
      };
      w.onerror = () => resolve(this);
      w.postMessage(new URL('../data/openings.tsv', import.meta.url).href);
    });
  }

  name(fen) {
    return this.names[epd(fen)] || null;
  }

  bookMoves(fen) {
    return this.book[epd(fen)] || [];
  }

  // Familias de aperturas a las que todavía se puede llegar desde esta posición.
  families(fen) {
    return this.through?.[epd(fen)] || [];
  }

  // La apertura con nombre más profunda alcanzada en la partida y hasta qué jugada siguió la teoría.
  identify(game) {
    const hist = game.history({ verbose: true });
    const c = new Chess(hist[0]?.before ?? game.fen());
    let found = this.name(c.fen());
    let lastBookPly = 0;
    hist.forEach((m, i) => {
      const inBook = this.bookMoves(c.fen()).includes(m.lan);
      c.move(m.san);
      const n = this.name(c.fen());
      if (n) found = n;
      if (inBook && lastBookPly === i) lastBookPly = i + 1;
    });
    return { opening: found, lastBookPly, outOfBook: hist.length > lastBookPly };
  }
}
