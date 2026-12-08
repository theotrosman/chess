// Gruff's mind reader: Maia neural nets (trained on real Lichess games of players around
// 1100, 1500 and 1900) predict the move a human will play. Gruff uses that to
//  - guess your next move before you make it,
//  - estimate your playing strength from which net matches you best,
//  - pick, among moves that are equally good, the one where you are most likely to go wrong.
const LEVELS = [1100, 1500, 1900];
const key = (fen) => fen.split(' ').slice(0, 4).join(' ');

export class MindReader {
  constructor(onEvent = () => {}) {
    this.emit = onEvent;
    this.worker = new Worker(new URL('./maia-worker.js', import.meta.url), { type: 'module' });
    this.calls = new Map();
    this.seq = 1;
    this.cache = new Map(); // position → predictions of all three nets
    this.ll = Object.fromEntries(LEVELS.map((l) => [l, 0])); // log-likelihood of your moves per net
    this.seenMoves = 0;
    this.hits = 0;
    this.tries = 0;
    this.ready = new Promise((resolve, reject) => { this.calls.set(0, { resolve, reject }); });
    this.ready.catch(() => {});
    this.worker.onmessage = ({ data }) => {
      const c = this.calls.get(data.id);
      if (!c) return;
      this.calls.delete(data.id);
      if (data.error) c.reject(new Error(data.error));
      else c.resolve(data.out ?? true);
    };
    this.worker.onerror = (e) => { for (const c of this.calls.values()) c.reject(e); this.calls.clear(); };
  }

  reset() {
    this.cache.clear();
    for (const l of LEVELS) this.ll[l] = 0;
    this.seenMoves = this.hits = this.tries = 0;
  }

  run(history, levels, trace = false) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      this.calls.set(id, { resolve, reject });
      this.worker.postMessage({ id, history: history.slice(-8), levels, trace });
    });
  }

  // Estimated rating: weighted by how well each net explains the moves you actually played.
  get rating() {
    if (this.seenMoves < 3) return null;
    const mx = Math.max(...LEVELS.map((l) => this.ll[l]));
    const w = LEVELS.map((l) => Math.exp((this.ll[l] - mx) / Math.max(1, this.seenMoves / 6)));
    const s = w.reduce((a, b) => a + b, 0);
    return { elo: Math.round(LEVELS.reduce((a, l, i) => a + l * w[i], 0) / s / 10) * 10, share: Object.fromEntries(LEVELS.map((l, i) => [l, w[i] / s])) };
  }

  // The net that plays like you (1500 until it has seen enough).
  get level() {
    const r = this.rating;
    if (!r) return 1500;
    return LEVELS.reduce((a, b) => (Math.abs(b - r.elo) < Math.abs(a - r.elo) ? b : a));
  }

  // What will a human play here? All three nets (for the rating), with the layer trace of yours.
  async read(history) {
    const k = key(history.at(-1));
    if (this.cache.has(k)) return this.cache.get(k);
    const lv = this.level;
    const mine = await this.run(history, [lv], true);
    const others = await this.run(history, LEVELS.filter((l) => l !== lv));
    const r = { ...others, ...mine, level: lv };
    this.cache.set(k, r);
    if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value);
    return r;
  }

  // Fast: one net, no trace (used to test Gruff's candidate moves for traps).
  async quick(history) {
    const lv = this.level;
    const r = await this.run(history, [lv]);
    return r[lv].moves;
  }

  // You played `uci` from the position at the end of `history`: did it predict it, and which net fits you best?
  async observe(history, uci) {
    let r;
    try { r = await this.read(history); } catch { return null; }
    const lv = r.level;
    const top = r[lv].moves[0];
    const hit = top.uci === uci;
    this.tries++;
    if (hit) this.hits++;
    for (const l of LEVELS) {
      const m = r[l]?.moves.find((x) => x.uci === uci);
      this.ll[l] += Math.log(Math.max(1e-4, m?.p ?? 0));
    }
    this.seenMoves++;
    const mine = r[lv].moves.find((x) => x.uci === uci);
    const res = { hit, top, played: mine, rank: r[lv].moves.indexOf(mine) + 1, hits: this.hits, tries: this.tries, rating: this.rating, level: lv };
    this.emit({ type: 'observed', ...res });
    return res;
  }
}
