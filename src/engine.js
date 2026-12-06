// Envoltorio UCI sobre Stockfish. En el navegador corre como Web Worker (WASM);
// en Node (GitHub Actions) recibe un "transporte" que habla con un motor nativo.
// Cada análisis se encola: el motor hace una cosa por vez.

export class Engine {
  constructor(urlOrTransport, { hash = 64, threads = 1 } = {}) {
    this.worker = typeof urlOrTransport === 'string' ? new Worker(urlOrTransport) : urlOrTransport;
    this.opts = { hash, threads };
    this.handlers = new Set();
    this.worker.onmessage = (e) => {
      const line = typeof e.data === 'string' ? e.data : String(e.data);
      for (const h of [...this.handlers]) h(line);
    };
    this.queue = Promise.resolve();
    this.searching = false;
    this.ready = this._init();
  }

  send(cmd) {
    this.worker.postMessage(cmd);
  }

  waitFor(pred) {
    return new Promise((resolve) => {
      const h = (line) => {
        if (pred(line)) {
          this.handlers.delete(h);
          resolve(line);
        }
      };
      this.handlers.add(h);
    });
  }

  async _init() {
    const ok = this.waitFor((l) => l === 'uciok');
    this.send('uci');
    await ok;
    this.send(`setoption name Hash value ${this.opts.hash}`);
    if (this.opts.threads > 1) this.send(`setoption name Threads value ${this.opts.threads}`);
    this.send('setoption name UCI_ShowWDL value true');
    await this.isReady();
  }

  async isReady() {
    const ok = this.waitFor((l) => l === 'readyok');
    this.send('isready');
    await ok;
  }

  newGame() {
    return this._enqueue(async () => {
      this.send('ucinewgame');
      await this.isReady();
    });
  }

  _enqueue(job) {
    const run = this.queue.then(job, job);
    this.queue = run.catch(() => {});
    return run;
  }

  // Corta la búsqueda en curso; el análisis igual resuelve con lo que tenga.
  stop() {
    if (this.searching) this.send('stop');
  }

  /**
   * Analiza una posición.
   * opts: { multipv, movetime, depth, searchmoves: ['e2e4'], onInfo(info) }
   * Devuelve { lines: [{ move, pv, score, mate, depth, wdl }], bestmove }
   * Los puntajes son desde el punto de vista del bando que mueve.
   */
  analyze(fen, opts = {}) {
    return this._enqueue(async () => {
      await this.ready;
      const { multipv = 1, movetime, depth, searchmoves, onInfo } = opts;
      const lines = new Map();
      this.send(`setoption name MultiPV value ${multipv}`);
      this.send(`position fen ${fen}`);
      await this.isReady();

      const done = new Promise((resolve) => {
        const h = (line) => {
          if (line.startsWith('info') && line.includes(' pv ')) {
            const info = parseInfo(line);
            if (!info || info.bound) return;
            lines.set(info.multipv, info);
            onInfo?.(info);
          } else if (line.startsWith('bestmove')) {
            this.handlers.delete(h);
            resolve(line.split(/\s+/)[1]);
          }
        };
        this.handlers.add(h);
      });

      let go = 'go';
      if (depth) go += ` depth ${depth}`;
      if (movetime) go += ` movetime ${movetime}`;
      if (!depth && !movetime) go += ' movetime 1000';
      if (searchmoves?.length) go += ` searchmoves ${searchmoves.join(' ')}`;
      this.searching = true;
      this.send(go);
      const bestmove = await done;
      this.searching = false;

      const sorted = [...lines.values()].sort((a, b) => a.multipv - b.multipv);
      return { lines: sorted, bestmove };
    });
  }
}

function parseInfo(line) {
  const t = line.split(/\s+/);
  const info = { multipv: 1 };
  for (let i = 1; i < t.length; i++) {
    const k = t[i];
    if (k === 'depth') info.depth = +t[++i];
    else if (k === 'seldepth') info.seldepth = +t[++i];
    else if (k === 'multipv') info.multipv = +t[++i];
    else if (k === 'nodes') info.nodes = +t[++i];
    else if (k === 'nps') info.nps = +t[++i];
    else if (k === 'time') info.time = +t[++i];
    else if (k === 'score') {
      const kind = t[++i];
      const v = +t[++i];
      if (kind === 'cp') info.score = v;
      else {
        info.mate = v;
        info.score = v > 0 ? 100000 - v : -100000 - v;
      }
      if (t[i + 1] === 'lowerbound' || t[i + 1] === 'upperbound') {
        info.bound = true;
        i++;
      }
    } else if (k === 'wdl') {
      info.wdl = [+t[i + 1], +t[i + 2], +t[i + 3]];
      i += 3;
    } else if (k === 'pv') {
      info.pv = t.slice(i + 1);
      break;
    }
  }
  if (!info.pv || info.score === undefined) return null;
  info.move = info.pv[0];
  return info;
}
