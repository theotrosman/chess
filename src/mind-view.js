// "Reading your mind": draws what the Maia neural net does on every move.
//  - The net itself: the input, 6 residual blocks and the output, as 8x8 heat maps that light up
//    one after another (the signal flowing through the layers, computed on your device).
//  - Its guess of your move. In game mode it stays sealed until you move, then it is revealed.
//  - The rating your moves match best, and the traps Gruff sets with it.
const LAYER_NAMES = ['Input', 'Block 1', 'Block 2', 'Block 3', 'Block 4', 'Block 5', 'Block 6', 'Your move'];
const pct = (p) => (p >= 0.995 ? '99' : p < 0.01 ? '<1' : String(Math.round(p * 100)));

export class MindView {
  constructor(root, { flipped }) {
    this.root = root;
    this.flipped = flipped;
    this.sealed = true;
    this.last = null; // last reading (moves + layers)
    this.trap = null;
    this.traps = null;
    this.verdict = null;
    this.timers = [];
    const q = (s) => root.querySelector(s);
    this.el = { phase: q('.mr-phase'), rating: q('.mr-rating'), net: q('.mr-net'), meta: q('.mr-meta'), preds: q('.mr-preds'), foot: q('.mr-foot') };
    this.el.net.innerHTML = LAYER_NAMES.map((n, i) =>
      `<figure class="mr-layer${i === 7 ? ' out' : ''}" style="--i:${i}"><canvas width="64" height="64"></canvas><figcaption>${n}</figcaption></figure>`).join('');
    this.canvases = [...this.el.net.querySelectorAll('canvas')];
    for (const c of this.canvases) this.paintEmpty(c);
  }

  setPhase(t) { this.el.phase.textContent = t; }

  ready() { this.setPhase('Neural net loaded. It learned from real human games.'); }

  fail() {
    this.root.classList.add('off');
    this.setPhase('This browser cannot run the neural net here.');
  }

  reset() {
    this.last = this.trap = this.traps = this.verdict = this.note = this.outcome = null;
    this.el.preds.innerHTML = '';
    this.el.foot.innerHTML = '';
    this.el.meta.textContent = '';
    this.el.rating.innerHTML = '';
    for (const c of this.canvases) this.paintEmpty(c);
  }

  setSealed(s) {
    this.sealed = s;
    if (this.last && !this.verdict) this.setPhase(s ? 'I already know what you are going to play. Move, and I will show you.' : `What a ${this.last.level} player plays here:`);
    this.renderPreds();
    this.renderFoot();
  }

  // ---- The net, layer by layer ----
  paintEmpty(c) {
    const g = c.getContext('2d');
    for (let q = 0; q < 64; q++) {
      g.fillStyle = ((q >> 3) + (q & 7)) % 2 ? '#e8dcc0' : '#f3ead6';
      g.fillRect((q & 7) * 8, (q >> 3) * 8, 8, 8);
    }
  }

  paintHeat(c, h, gamma = 1.3) {
    const g = c.getContext('2d');
    let mn = Infinity, mx = -Infinity;
    for (const v of h) { if (v < mn) mn = v; if (v > mx) mx = v; }
    const span = mx - mn || 1;
    const flip = this.flipped();
    for (let q = 0; q < 64; q++) {
      const v = (h[q] - mn) / span;
      // Paper → mustard → chess-clock red → ink, like heat on a printed bulletin.
      const t = Math.pow(v, gamma);
      const stops = [[243, 234, 214], [226, 167, 46], [196, 56, 28], [40, 22, 14]];
      const k = Math.min(2.999, t * 3), i = Math.floor(k), f = k - i;
      const col = stops[i].map((a, j) => Math.round(a + (stops[i + 1][j] - a) * f));
      g.fillStyle = `rgb(${col})`;
      const file = q & 7, rank = q >> 3;
      const x = flip ? 7 - file : file, y = flip ? rank : 7 - rank;
      g.fillRect(x * 8, y * 8, 8, 8);
    }
  }

  // Output map: where your pieces are expected to land, weighted by probability.
  outputHeat(moves) {
    const h = new Float32Array(64);
    for (const m of moves) {
      const to = m.uci.slice(2, 4);
      h[(+to[1] - 1) * 8 + to.charCodeAt(0) - 97] += m.p;
    }
    return h;
  }

  read(ev) {
    this.last = ev;
    this.verdict = null; // the verdict on your last move stays below as a note
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    const maps = [...(ev.layers || []), this.outputHeat(ev.moves)];
    this.el.net.classList.remove('fire');
    void this.el.net.offsetWidth; // restart the CSS animation
    this.el.net.classList.add('fire');
    maps.forEach((h, i) => this.timers.push(setTimeout(() => this.paintHeat(this.canvases[i], h, i === maps.length - 1 ? 0.45 : 1.3), 90 * i)));
    this.el.meta.innerHTML = `Maia ${ev.level} · 6 residual blocks · 64 filters · 1,858 possible moves · <b>${Math.round(ev.ms)} ms</b> on your device`;
    this.setPhase(this.sealed ? 'I already know what you are going to play. Move, and I will show you.' : `What a ${ev.level} player plays here:`);
    this.renderRating(ev.rating);
    this.renderPreds();
  }

  renderPreds() {
    const ev = this.last;
    if (!ev) { this.el.preds.innerHTML = ''; return; }
    const top = ev.moves.slice(0, 5);
    const hide = this.sealed && !this.verdict;
    const played = this.verdict?.played?.uci;
    this.el.preds.innerHTML = top.map((m, i) => {
      const cls = m.uci === played ? (i === 0 ? ' hit' : ' played') : '';
      return `<div class="mr-pred${cls}" style="--w:${Math.max(2, m.p * 100)}%;--i:${i}">` +
        `<span class="mr-san">${hide ? (i === 0 ? '<span class="mr-lock">sealed</span>' : '•••') : m.san}</span>` +
        `<span class="mr-bar"><i></i></span><b>${pct(m.p)}%</b></div>`;
    }).join('') + (this.note ? `<div class="mr-verdict ${this.note.hit ? 'hit' : ''}">${this.note.html}</div>` : '');
  }

  verdictText() {
    const v = this.verdict;
    if (v.hit) return `<b>Called it.</b> You played ${v.top.san}, my top guess (${pct(v.top.p)}%). ${v.hits} of ${v.tries} so far.`;
    const where = v.played ? `my #${v.rank} guess, ${pct(v.played.p)}%` : 'a move I did not expect';
    return `<b>You surprised me.</b> ${v.played?.san ?? 'That'} was ${where}; I expected ${v.top.san}. ${v.hits} of ${v.tries} so far.`;
  }

  observed(res) {
    this.verdict = res;
    this.note = { hit: res.hit, html: this.verdictText() };
    this.renderPreds();
    this.renderRating(res.rating);
  }

  renderRating(r) {
    if (!r) { this.el.rating.innerHTML = '<span class="mr-elo muted">Estimating your level…</span>'; return; }
    const bars = Object.entries(r.share).map(([l, s]) => `<span title="${l}: ${Math.round(s * 100)}%"><i style="height:${Math.max(6, s * 100)}%"></i><em>${l}</em></span>`).join('');
    this.el.rating.innerHTML = `<div class="mr-elo"><small>You play like</small><b>~${r.elo}</b></div><div class="mr-bands">${bars}</div>`;
  }

  // ---- Traps ----
  scanning(n) { this.setPhase(`Testing ${n} moves to see which one you are most likely to get wrong…`); }

  showTraps(scan) { this.traps = scan; this.renderFoot(); }

  decided(bait) { this.trap = bait; this.renderFoot(); }

  renderFoot() {
    const parts = [];
    if (this.traps?.length && !this.sealed) {
      parts.push('<div class="mr-traps"><span class="muted">Chance you go wrong after each of my options:</span>' + this.traps.map((t) =>
        `<span class="mr-trap" style="--w:${Math.round(t.trap * 100)}%"><b>${t.san}</b><i></i><em>${Math.round(t.trap * 100)}</em></span>`).join('') + '</div>');
    }
    if (this.trap) {
      parts.push(this.sealed
        ? '<div class="mr-alert"><b>Trap set.</b> One natural-looking reply here loses. Careful.</div>'
        : `<div class="mr-alert"><b>Trap set:</b> ${this.trap.san} looks natural (${pct(this.trap.p)}% of players at your level would play it) but loses ${(this.trap.gain / 100).toFixed(1)}.</div>`);
    }
    if (this.outcome) parts.push(`<div class="mr-alert ${this.outcome.fell ? 'fell' : 'dodged'}">${this.outcome.text}</div>`);
    this.el.foot.innerHTML = parts.join('');
  }

  // After your move: did you fall for it?
  resolveTrap(playedUci) {
    if (!this.trap) { this.outcome = null; return null; }
    const fell = playedUci === this.trap.uci;
    this.outcome = {
      fell,
      text: fell ? `<b>Gotcha.</b> ${this.trap.san} was the trap. It costs you ${(this.trap.gain / 100).toFixed(1)}.`
        : `<b>You dodged it.</b> ${this.trap.san} would have cost you ${(this.trap.gain / 100).toFixed(1)}.`,
    };
    this.trap = null;
    this.traps = null;
    this.renderFoot();
    return this.outcome;
  }
}
