// Live feed: a wall of boards replaying, nonstop, the most interesting games Gruff has played
// in the Arena (data/showcase.json, refreshed every hour by scripts/showcase.mjs). Every board
// plays its game move by move; when one ends it shows the result and a new game takes its place.
import { Chess } from '../vendor/chess.js';
import { RIVALS } from '../scripts/rivals.mjs';
import { rivalName, reasonEn } from './i18n.js';

const $ = (id) => document.getElementById(id);
const pieceUrl = (color, type) => `vendor/pieces/${color}${type.toUpperCase()}.svg`;
const HOLD = 7000; // how long a finished game stays on screen
const TICK = 200;

let pool = [];
let queue = [];
const slots = [];
let focus = null;
const tally = { cabra: 0, draw: 0, rival: 0 };

const nameOf = (id) => (RIVALS[id] ? rivalName(RIVALS[id].name, id) : rivalName(id, id));
const slotCount = () => (innerWidth < 700 ? 6 : innerWidth < 1100 ? 12 : 18);

// Weighted shuffle: the best games come up more often, but every one gets its turn.
function refill() {
  const showing = new Set(slots.map((s) => s.g?.m));
  queue = pool.filter((g) => !showing.has(g.m)).map((g) => ({ g, k: Math.random() ** (1 / Math.max(1, g.sc)) })).sort((a, b) => b.k - a.k).map((x) => x.g);
}
function nextGame() {
  if (!queue.length) refill();
  return queue.shift() || pool[Math.floor(Math.random() * pool.length)];
}

function load(slot, g, startFrac = 0) {
  const san = g.m.split(' ');
  const chess = new Chess();
  // New games skip the first moves of the opening; the first wall starts at random points.
  const start = Math.min(san.length - 6, Math.max(Math.min(14, san.length - 6), Math.floor(san.length * startFrac)));
  for (let i = 0; i < start; i++) chess.move(san[i]);
  Object.assign(slot, { g, san, chess, ply: start, doneAt: 0, next: performance.now() + 400 + Math.random() * 1500, speed: 900 + Math.random() * 700 });
}

function step(slot) {
  if (slot.ply >= slot.san.length) return false;
  slot.chess.move(slot.san[slot.ply++]);
  if (slot.ply >= slot.san.length) { slot.doneAt = performance.now(); tally[slot.g.r]++; }
  return true;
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

function boardHtml(slot) {
  const flip = slot.g.c === 'b';
  const hist = slot.chess.history({ verbose: true });
  const last = hist[hist.length - 1];
  const board = slot.chess.board();
  const mated = slot.chess.isCheckmate() ? slot.chess.turn() : null;
  let h = '';
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const r = flip ? 7 - row : row, c = flip ? 7 - col : col;
      const sq = 'abcdefgh'[c] + (8 - r);
      const p = board[r][c];
      const hl = last && (last.from === sq || last.to === sq) ? ' hl' : '';
      const m = p && p.type === 'k' && p.color === mated ? ' mated' : '';
      h += `<div class="lsq ${(r + c) % 2 ? 'd' : 'l'}${hl}${m}">${p ? `<img src="${pieceUrl(p.color, p.type)}" alt="">` : ''}</div>`;
    }
  }
  return h;
}

const fmtEval = (e) => (e == null ? '' : Math.abs(e) >= 5000 ? (e > 0 ? 'M' : '−M') : `${e > 0 ? '+' : e < 0 ? '−' : ''}${(Math.abs(e) / 100).toFixed(1)}`);
const winPct = (cp) => (cp == null ? 50 : 100 / (1 + Math.exp(-0.00368 * Math.max(-2000, Math.min(2000, cp)))));
const colorName = (c) => (c === 'w' ? 'white' : 'black');

function status(slot) {
  if (slot.doneAt) {
    const g = slot.g;
    const res = g.r === 'draw' ? 'Draw' : g.r === 'cabra' ? 'Gruff wins' : `${nameOf(g.rival)} wins`;
    return `<span class="lres ${g.r}">${res}</span> · ${reasonEn(g.why)}`;
  }
  const lastSan = slot.san[slot.ply - 1];
  return `<span class="live-dot"></span>Move ${Math.ceil(slot.ply / 2)}${lastSan ? ` · <b>${lastSan}</b>` : ''}`;
}

function cardInner(slot) {
  const e = evalOf(slot);
  return `<div class="lc-top"><span class="lc-name">${nameOf(slot.g.rival)}</span><span class="lc-col">${colorName(slot.g.c === 'w' ? 'b' : 'w')}</span></div>
    <div class="live-board">${boardHtml(slot)}</div>
    <div class="lc-bot"><span class="lc-name gruff">Gruff</span><span class="lc-eval ${e > 30 ? 'pos' : e < -30 ? 'neg' : ''}">${fmtEval(e)}</span></div>
    <div class="lc-bar"><div style="width:${winPct(e)}%"></div></div>
    <div class="lc-status">${status(slot)}</div>
    <div class="lc-open">${slot.g.o || ''}</div>`;
}

function renderSlot(i) {
  const s = slots[i];
  s.el.classList.toggle('done', !!s.doneAt);
  s.el.innerHTML = cardInner(s);
  if (focus === s) renderFocus();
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
  $('f-board').innerHTML = boardHtml(s);
  $('f-eval').textContent = fmtEval(e) || '—';
  $('f-evalfill').style.width = `${winPct(e)}%`;
  let mv = '';
  for (let i = 0; i < s.ply; i += 2) mv += `<li><span>${i / 2 + 1}.</span>${s.san[i]}${i + 1 < s.ply ? ` ${s.san[i + 1]}` : ''}</li>`;
  if (s.doneAt) mv += `<li class="lres-row">${status(s)}</li>`;
  const ol = $('f-moves');
  const atBottom = ol.scrollTop + ol.clientHeight >= ol.scrollHeight - 30;
  ol.innerHTML = mv;
  if (atBottom) ol.scrollTop = ol.scrollHeight;
}

function build() {
  const want = slotCount();
  while (slots.length < want) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'live-card';
    const s = { el };
    slots.push(s);
    load(s, nextGame(), Math.random() * 0.85);
    el.addEventListener('click', () => { focus = s; renderFocus(); $('f-moves').scrollTop = 1e9; });
    $('grid').appendChild(el);
    renderSlot(slots.length - 1);
  }
}

function tick() {
  const now = performance.now();
  slots.forEach((s, i) => {
    if (s.doneAt) {
      // A game being watched up close stays until you close it.
      if (now - s.doneAt > HOLD && focus !== s) { load(s, nextGame()); renderSlot(i); }
      return;
    }
    if (now >= s.next) {
      s.next = now + s.speed * (focus === s ? 1.15 : 1);
      if (step(s)) { renderSlot(i); if (s.doneAt) renderHeader(); }
    }
  });
}

function close() { focus = null; renderFocus(); }
$('close').addEventListener('click', close);
$('focus').addEventListener('click', (e) => { if (e.target.id === 'focus') close(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
$('f-restart').addEventListener('click', () => { if (focus) { load(focus, focus.g, 0); renderSlot(slots.indexOf(focus)); } });

try {
  const data = await (await fetch(`data/showcase.json?t=${Math.floor(Date.now() / 600000)}`)).json();
  pool = data.games || [];
} catch {}
if (!pool.length) {
  $('empty').hidden = false;
  $('empty').innerHTML = '<h2>No games yet</h2><p><a href="arena.html">See the Arena →</a></p>';
} else {
  $('live-status').textContent = `Live feed · the best ${pool.length} games Gruff has played, replayed nonstop`;
  build();
  setInterval(tick, TICK);
  addEventListener('resize', build);
}
