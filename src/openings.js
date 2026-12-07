// Opening book (3,866 named lines, ECO A00–E99).
import { Chess } from '../vendor/chess.js';

export const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');

export class Openings {
  // In Node it receives the prebuilt index (see scripts/arena-node.mjs).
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

  // Opening families still reachable from this position.
  families(fen) {
    return this.through?.[epd(fen)] || [];
  }

  // The deepest named opening reached in the game and up to which move theory held.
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
