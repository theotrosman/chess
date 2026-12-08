// Live feed: a wall of boards replaying, nonstop, the most interesting games Gruff has played
// in the Arena (data/showcase.json, refreshed every hour by scripts/showcase.mjs). Every board
// plays its game move by move with sliding pieces and the site's move classification
// (book, brilliant, great, blunder…); when a game ends another one takes its place.
import { Chess } from '../vendor/chess.js';
import { RIVALS } from '../scripts/rivals.mjs';
import { rivalName, reasonEn } from './i18n.js';
import { ICONS } from './icons.js';

const $ = (id) => document.getElementById(id);
const pieceUrl = (color, type) => `vendor/pieces/${color}${type.toUpperCase()}.svg`;
const HOLD = 7000; // how long a finished game stays on screen
const TICK = 120;
const BRILL_PAUSE = 2200; // a brilliant move stays on screen a bit longer

// One letter per move, written by scripts/classify-showcase.mjs.
const TAGS = {
  B: { cls: 'brilliant', sym: '!!', label: 'Brilliant' },
  G: { cls: 'great', sym: '!', label: 'Great move' },
  k: { cls: 'book', sym: ICONS.book, label: 'Book' },
  X: { cls: 'blunder', sym: '??', label: 'Blunder' },
  M: { cls: 'miss', sym: '✕', label: 'Miss' },
  m: { cls: 'mistake', sym: '?', label: 'Mistake' },
};
const tagOf = (g, ply) => TAGS[g.cl?.[ply]] || null;

let pool = [];
let queue = [];
const slots = [];
let focus = null;
let focusBoard = null;
const tally = { cabra: 0, draw: 0, rival: 0 };

const nameOf = (id) => (RIVALS[id] ? rivalName(RIVALS[id].name, id) : rivalName(id, id));
const colorName = (c) => (c === 'w' ? 'white' : 'black');

// A board whose pieces slide from square to square.
class Board {
  constructor(el) {
    this.el = el;
    el.classList.add('anim');
    el.innerHTML = '<div class="lb-sq"></div><div class="lb-pc"></div>';
    this.sqEl = el.firstChild;
    this.pcEl = el.lastChild;
    this.pieces = new Map(); // square -> img
  }

  xy(sq) {
    const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1;
    return this.flip ? [7 - f, r] : [f, 7 - r];
  }

  place(img, sq) {
    const [x, y] = this.xy(sq);
    img.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  squares(last, tag, mated) {
    let h = '';
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const f = this.flip ? 7 - x : x, r = this.flip ? y : 7 - y;
        const sq = 'abcdefgh'[f] + (r + 1);
        const hl = last && (last.from === sq || last.to === sq) ? ` hl${tag ? ` t-${tag.cls}` : ''}` : '';
        h += `<div class="lsq ${(f + r) % 2 ? 'l' : 'd'}${hl}${mated === sq ? ' mated' : ''}"></div>`;
      }
    }
    this.sqEl.innerHTML = h;
    this.pcEl.querySelectorAll('.lbadge').forEach((b) => b.remove());
    if (last && tag) {
      const b = document.createElement('div');
      b.className = `lbadge ${tag.cls}`;
      b.innerHTML = tag.sym;
      b.title = tag.label;
      const [x, y] = this.xy(last.to);
      b.style.left = `${(x + 1) * 12.5}%`;
      b.style.top = `${y * 12.5}%`;
      this.pcEl.appendChild(b);
    }
  }

  // Draws the whole position at once (no animation).
  set(chess, flip, tag) {
    this.flip = flip;
    this.pcEl.innerHTML = '';
    this.pieces.clear();
    for (const row of chess.board()) for (const p of row) {
      if (!p) continue;
      const img = document.createElement('img');
      img.src = pieceUrl(p.color, p.type);
      img.alt = '';
      img.className = 'lpc';
      this.place(img, p.square);
      this.pcEl.appendChild(img);
      this.pieces.set(p.square, img);
    }
    const hist = chess.history({ verbose: true });
    this.squares(hist[hist.length - 1], tag, mateSquare(chess));
  }

  // Plays one move with the pieces sliding (castling, en passant and promotion included).
  move(m, chess, tag) {
    const slide = (from, to) => {
      const img = this.pieces.get(from);
      if (!img) return false;
      this.pieces.delete(from);
      this.pieces.set(to, img);
      img.classList.add('moving');
      this.place(img, to);
      setTimeout(() => img.classList.remove('moving'), 420);
      return true;
    };
    const capSq = m.flags.includes('e') ? m.to[0] + m.from[1] : m.to;
    const cap = m.captured ? this.pieces.get(capSq) : null;
    if (cap) { this.pieces.delete(capSq); cap.classList.add('gone'); setTimeout(() => cap.remove(), 380); }
    if (!slide(m.from, m.to)) return this.set(chess, this.flip, tag);
    if (m.flags.includes('k')) slide('h' + m.from[1], 'f' + m.from[1]);
    if (m.flags.includes('q')) slide('a' + m.from[1], 'd' + m.from[1]);
    if (m.promotion) { const img = this.pieces.get(m.to); setTimeout(() => { img.src = pieceUrl(m.color, m.promotion); }, 300); }
    this.squares(m, tag, mateSquare(chess));
  }
}

function mateSquare(chess) {
  if (!chess.isCheckmate()) return null;
  for (const row of chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === chess.turn()) return p.square;
  return null;
}

// Weighted shuffle: the best games come up more often, but every one gets its turn.
function refill() {
  const showing = new Set(slots.map((s) => s.g?.m));
  queue = pool.filter((g) => !showing.has(g.m)).map((g) => ({ g, k: Math.random() ** (1 / Math.max(1, g.sc)) })).sort((a, b) => b.k - a.k).map((x) => x.g);
}
function nextGame() {
  if (!queue.length) refill();
  return queue.shift() || pool[Math.floor(Math.random() * pool.length)];
}

// start: the ply to begin at. By default new games skip the first moves of the opening.
function load(slot, g, start = null) {
  const san = g.m.split(' ');
  const chess = new Chess();
  const from = start ?? Math.min(14, san.length - 6);
  for (let i = 0; i < from; i++) chess.move(san[i]);
  Object.assign(slot, { g, san, chess, ply: from, doneAt: 0, flash: 0, next: performance.now() + 500 + Math.random() * 1500, speed: 1000 + Math.random() * 700 });
  slot.board.set(chess, g.c === 'b', from ? tagOf(g, from - 1) : null);
  renderInfo(slot);
  if (focus === slot) { focusBoard.set(chess, g.c === 'b', from ? tagOf(g, from - 1) : null); renderFocus(); }
}

function step(slot) {
  if (slot.ply >= slot.san.length) return;
  const ply = slot.ply;
  const m = slot.chess.move(slot.san[slot.ply++]);
  const tag = tagOf(slot.g, ply);
  slot.board.move(m, slot.chess, tag);
  if (focus === slot) focusBoard.move(m, slot.chess, tag);
  if (tag?.cls === 'brilliant') { slot.flash = performance.now(); slot.next += BRILL_PAUSE; }
  if (slot.ply >= slot.san.length) { slot.doneAt = performance.now(); tally[slot.g.r]++; renderHeader(); }
  renderInfo(slot);
}

// Gruff's evaluation after its latest move (stored only for Gruff's moves after the opening line).
function evalOf(slot) {
  const ev = slot.g.ev || [];
  if (!ev.length) return null;
  const total = Math.floor((slot.san.length + (slot.g.c === 'w' ? 1 : 0)) / 2);
  const mine = Math.floor((slot.ply + (slot.g.c === 'w' ? 1 : 0)) / 2);
  const i = Math.min(ev.length - 1, mine - 1 - Math.max(0, total - ev.length));
  return i >= 0 ? ev[i] : null;
}

const fmtEval = (e) => (e == null ? '' : Math.abs(e) >= 5000 ? (e > 0 ? 'M' : '−M') : `${e > 0 ? '+' : e < 0 ? '−' : ''}${(Math.abs(e) / 100).toFixed(1)}`);
const winPct = (cp) => (cp == null ? 50 : 100 / (1 + Math.exp(-0.00368 * Math.max(-2000, Math.min(2000, cp)))));
const sanTag = (san, tag) => (tag && tag.cls !== 'book' ? `<b class="c-${tag.cls}">${san}${tag.sym}</b>` : `<b>${san}</b>`);

function status(slot) {
  const g = slot.g;
  if (slot.doneAt) {
    const res = g.r === 'draw' ? 'Draw' : g.r === 'cabra' ? 'Gruff wins' : `${nameOf(g.rival)} wins`;
    return `<span class="lres ${g.r}">${res}</span> · ${reasonEn(g.why)}`;
  }
  const i = slot.ply - 1;
  if (i < 0) return '<span class="live-dot"></span>Starting';
  const tag = tagOf(g, i);
  if (tag?.cls === 'brilliant') return `<span class="lflag brilliant">Brilliant</span> ${sanTag(slot.san[i], tag)}`;
  if (tag?.cls === 'book') return `<span class="live-dot"></span>Move ${Math.ceil(slot.ply / 2)} · <b>${slot.san[i]}</b> <span class="lflag book">book</span>`;
  return `<span class="live-dot"></span>Move ${Math.ceil(slot.ply / 2)} · ${sanTag(slot.san[i], tag)}`;
}

function renderInfo(slot) {
  const e = evalOf(slot), el = slot.el, g = slot.g;
  el.classList.toggle('done', !!slot.doneAt);
  el.classList.toggle('brill', !!slot.flash && performance.now() - slot.flash < BRILL_PAUSE + 600);
  el.querySelector('.lc-name.rival').textContent = nameOf(g.rival);
  el.querySelector('.lc-col').textContent = colorName(g.c === 'w' ? 'b' : 'w');
  const ev = el.querySelector('.lc-eval');
  ev.textContent = fmtEval(e);
  ev.className = `lc-eval ${e > 30 ? 'pos' : e < -30 ? 'neg' : ''}`;
  el.querySelector('.lc-bar div').style.width = `${winPct(e)}%`;
  el.querySelector('.lc-status').innerHTML = status(slot);
  el.querySelector('.lc-open').textContent = g.o || '';
  if (focus === slot) renderFocus();
}

function renderHeader() {
  const n = tally.cabra + tally.draw + tally.rival;
  $('live-score').hidden = !n;
  $('live-score').innerHTML = `<span>Finished on screen</span><b class="pos">+${tally.cabra}</b><b>=${tally.draw}</b><b class="neg">−${tally.rival}</b>`;
}

function renderFocus() {
  $('focus').hidden = !focus;
  document.body.classList.toggle('noscroll', !!focus);
  if (!focus) return;
  const s = focus, g = s.g, e = evalOf(s);
  $('f-title').textContent = `Gruff vs ${nameOf(g.rival)}`;
  $('f-open').textContent = [g.o, g.date ? `played ${new Date(g.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''].filter(Boolean).join(' · ');
  $('f-top').innerHTML = `<b>${nameOf(g.rival)}</b> <span>${colorName(g.c === 'w' ? 'b' : 'w')}</span>`;
  $('f-bot').innerHTML = `<b>Gruff</b> <span>${colorName(g.c)}</span>`;
  $('f-eval').textContent = fmtEval(e) || '—';
  $('f-evalfill').style.width = `${winPct(e)}%`;
  const mv = (i) => {
    const tag = tagOf(g, i);
    return tag ? `<span class="c-${tag.cls}" title="${tag.label}">${s.san[i]}${tag.cls === 'book' ? '' : tag.sym}</span>` : s.san[i];
  };
  // One row per move: number | white | black (the replayed move is marked).
  const cell = (i) => (i < s.ply ? `<span class="lm${i === s.ply - 1 ? ' cur' : ''}">${mv(i)}</span>` : '<span class="lm"></span>');
  let h = '';
  for (let i = 0; i < s.ply; i += 2) h += `<div class="lmrow"><span class="lmn">${i / 2 + 1}.</span>${cell(i)}${cell(i + 1)}</div>`;
  if (s.doneAt) h += `<div class="lres-row">${status(s)}</div>`;
  const ol = $('f-moves');
  const atBottom = ol.scrollTop + ol.clientHeight >= ol.scrollHeight - 30;
  ol.innerHTML = h;
  if (atBottom) ol.scrollTop = ol.scrollHeight;
  const counts = {};
  for (const ch of (g.cl || '')) if ('BGX'.includes(ch)) counts[ch] = (counts[ch] || 0) + 1;
  $('f-tags').innerHTML = g.cl ? `<span class="c-brilliant">${counts.B || 0} brilliant</span> · <span class="c-great">${counts.G || 0} great</span> · <span class="c-blunder">${counts.X || 0} blunders</span>` : '';
}

const CARD = `<div class="lc-top"><span class="lc-name rival"></span><span class="lc-col"></span></div>
  <div class="live-board"></div>
  <div class="lc-bot"><span class="lc-name gruff">Gruff</span><span class="lc-eval"></span></div>
  <div class="lc-bar"><div></div></div>
  <div class="lc-status"></div>
  <div class="lc-open"></div>`;

function addSlot() {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'live-card';
  el.innerHTML = CARD;
  $('grid').appendChild(el);
  const s = { el, board: new Board(el.querySelector('.live-board')) };
  slots.push(s);
  const g = nextGame();
  load(s, g, Math.max(Math.min(14, g.m.split(' ').length - 6), Math.floor(Math.random() * 0.85 * g.m.split(' ').length)));
  el.addEventListener('click', () => {
    focus = s;
    focusBoard.set(s.chess, s.g.c === 'b', s.ply ? tagOf(s.g, s.ply - 1) : null);
    renderFocus();
    $('f-moves').scrollTop = 1e9;
  });
}

// Fills the screen exactly: as many columns as fit at a comfortable board size, and as many
// rows as fit in the height left, so no board is cut off at the bottom.
const GAP = 14;
function layout() {
  const grid = $('grid');
  if (!slots.length) addSlot();
  const W = grid.clientWidth;
  const mobile = innerWidth < 700;
  // Everything in a card that is not the board (names, bar, status, opening).
  const card = slots[0].el;
  const extra = card.offsetHeight - card.querySelector('.live-board').offsetWidth;
  const H = innerHeight - grid.getBoundingClientRect().top - 16;
  // Of the column counts that keep boards readable, the one that leaves the least empty space below.
  let cols = 2, rows = 3, waste = Infinity;
  if (!mobile) {
    for (let c = 2; c <= 14; c++) {
      const w = (W - (c - 1) * GAP) / c;
      if (w < 150) break;
      const r = Math.max(1, Math.floor((H + GAP) / (w + extra + GAP)));
      const left = H - (r * (w + extra + GAP) - GAP);
      const score = Math.max(0, left) + (w > 250 ? (w - 250) * 2 : 0); // very big boards waste the wall
      if (score < waste - 1) { waste = score; cols = c; rows = r; }
    }
  }
  grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  const want = Math.min(48, cols * rows);
  while (slots.length < want) addSlot();
  while (slots.length > want) {
    const s = slots.pop();
    if (focus === s) { focus = null; renderFocus(); }
    s.el.remove();
  }
}

function tick() {
  const now = performance.now();
  for (const s of slots) {
    if (s.flash && now - s.flash > BRILL_PAUSE + 600) { s.flash = 0; s.el.classList.remove('brill'); }
    if (s.doneAt) {
      // A game being watched up close stays until you close it.
      if (now - s.doneAt > HOLD && focus !== s) load(s, nextGame());
      continue;
    }
    if (now >= s.next) { s.next = now + s.speed * (focus === s ? 1.2 : 1); step(s); }
  }
}

function close() { focus = null; renderFocus(); }
$('close').addEventListener('click', close);
$('focus').addEventListener('click', (e) => { if (e.target.id === 'focus') close(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
$('f-restart').addEventListener('click', () => {
  if (!focus) return;
  if (focus.doneAt) { tally[focus.g.r]--; renderHeader(); }
  load(focus, focus.g, 0);
  $('f-moves').scrollTop = 0;
});

focusBoard = new Board($('f-board'));
try {
  const data = await (await fetch(`data/showcase.json?t=${Math.floor(Date.now() / 600000)}`)).json();
  pool = data.games || [];
} catch {}
if (!pool.length) {
  $('empty').hidden = false;
  $('empty').innerHTML = '<h2>No games yet</h2><p><a href="arena.html">See the Arena →</a></p>';
} else {
  $('live-status').textContent = `Live feed · the best ${pool.length} games Gruff has played, replayed nonstop`;
  layout();
  setInterval(tick, TICK);
  let rt = 0;
  addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(layout, 150); });
}
