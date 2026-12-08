// Live Arena: shows every game the Arena jobs are playing right now on GitHub Actions.
// Each job posts its games to a public ntfy.sh channel every ~15 s (scripts/live-publisher.mjs)
// with the full move list; here we catch up on the last minutes and then follow the stream.
import { Chess } from '../vendor/chess.js';
import { RIVALS } from '../scripts/rivals.mjs';
import { rivalName, reasonEn } from './i18n.js';

const CHANNEL = 'https://ntfy.sh/gruff-live-arena-7f3k9x';
const STALE = 3 * 60000; // a game with no news for 3 minutes has left (its job ended)
const KEEP_DONE = 2 * 60000; // finished games stay on screen for a while
const STEP = 650; // ms between replayed moves
const $ = (id) => document.getElementById(id);
const pieceUrl = (color, type) => `vendor/pieces/${color}${type.toUpperCase()}.svg`;

const games = new Map(); // key -> game
let focusKey = null;
let connected = false;
let lastMsg = 0;

function nameOf(job) {
  const r = RIVALS[job];
  return r ? rivalName(r.name, job) : job;
}

function ingest(raw) {
  let msg;
  try { msg = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return; }
  if (!msg || msg.v !== 1 || !Array.isArray(msg.games)) return;
  lastMsg = Date.now();
  for (const g of msg.games) {
    const key = `${msg.run}:${msg.job}:${g.s}`;
    let cur = games.get(key);
    if (cur && cur.n !== g.n) { games.delete(key); cur = null; } // a new game in that slot
    let moves = (g.m || '').split(' ').filter(Boolean);
    if (g.cut) { // the oldest moves were dropped to fit the message
      if (!cur || cur.moves.length < g.cut) continue;
      moves = cur.moves.slice(0, g.cut).concat(moves);
    }
    if (!cur) {
      cur = { key, job: msg.job, name: nameOf(msg.job), n: g.n, c: g.c, moves: [], shown: moves.length, chess: new Chess(), san: [], fresh: true };
      games.set(key, cur);
    }
    Object.assign(cur, { moves, o: g.o, e: g.e, r: g.r, why: g.why, seen: Date.now(), ended: !!msg.end });
    if (g.r && !cur.doneAt) cur.doneAt = Date.now();
  }
  if (msg.end) for (const g of games.values()) if (g.key.startsWith(`${msg.run}:${msg.job}:`)) g.ended = true;
  render();
}

// Replays one pending move per game every STEP ms, so a burst of moves looks live.
function advance(g) {
  while (g.chess.history().length < g.shown && g.chess.history().length < g.moves.length) {
    const u = g.moves[g.chess.history().length];
    try { g.san.push(g.chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); } catch { g.shown = g.chess.history().length; break; }
  }
}
setInterval(() => {
  let changed = false;
  for (const g of games.values()) if (g.shown < g.moves.length) { g.shown++; changed = true; }
  const now = Date.now();
  for (const [k, g] of games) {
    if ((g.doneAt && now - g.doneAt > KEEP_DONE) || (!g.r && now - g.seen > STALE) || (g.ended && !g.r && now - g.seen > 20000)) { games.delete(k); changed = true; }
  }
  if (changed) render();
}, STEP);

function boardHtml(g, big = false) {
  advance(g);
  const flip = g.c === 'b';
  const hist = g.chess.history({ verbose: true });
  const last = hist[hist.length - 1];
  const board = g.chess.board();
  let h = '';
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const r = flip ? 7 - row : row, c = flip ? 7 - col : col;
      const sq = 'abcdefgh'[c] + (8 - r);
      const p = board[r][c];
      const hl = last && (last.from === sq || last.to === sq) ? ' hl' : '';
      const mate = p && p.type === 'k' && g.chess.isCheckmate() && p.color === g.chess.turn() ? ' mated' : '';
      h += `<div class="lsq ${(r + c) % 2 ? 'd' : 'l'}${hl}${mate}">${p ? `<img src="${pieceUrl(p.color, p.type)}" alt="">` : ''}</div>`;
    }
  }
  return h;
}

const fmtEval = (e) => (e == null ? '—' : Math.abs(e) >= 50000 ? (e > 0 ? 'M' : '−M') : `${e > 0 ? '+' : e < 0 ? '−' : ''}${(Math.abs(e) / 100).toFixed(1)}`);
const gruffEval = (g) => (g.e == null ? null : g.c === 'w' ? g.e : -g.e);
const winPct = (cp) => (cp == null ? 50 : 100 / (1 + Math.exp(-0.00368 * Math.max(-2000, Math.min(2000, cp)))));

function status(g) {
  if (g.r) {
    const res = g.r === 'draw' ? 'Draw' : g.r === 'cabra' ? 'Gruff wins' : `${g.name} wins`;
    return `<span class="lres ${g.r}">${res}</span> · ${reasonEn(g.why)}`;
  }
  const mv = Math.ceil(g.shown / 2);
  const lastSan = g.san[g.san.length - 1];
  return `<span class="live-dot"></span>Move ${mv}${lastSan ? ` · <b>${lastSan}</b>` : ''}`;
}

function card(g) {
  const ge = gruffEval(g);
  return `<button type="button" class="live-card${g.r ? ' done' : ''}" data-key="${g.key}">
    <div class="lc-top"><span class="lc-name">${g.name}</span><span class="lc-col">${g.c === 'w' ? 'black' : 'white'}</span></div>
    <div class="live-board">${boardHtml(g)}</div>
    <div class="lc-bot"><span class="lc-name gruff">Gruff</span><span class="lc-eval ${ge > 30 ? 'pos' : ge < -30 ? 'neg' : ''}">${fmtEval(ge)}</span></div>
    <div class="lc-bar"><div style="width:${winPct(ge)}%"></div></div>
    <div class="lc-status">${status(g)}</div>
    <div class="lc-open">${g.o || ''}</div>
  </button>`;
}

function render() {
  const list = [...games.values()].sort((a, b) => (!!a.r - !!b.r) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  const playing = list.filter((g) => !g.r).length;
  const engines = new Set(list.map((g) => g.job)).size;
  $('live-status').textContent = playing ? `Live · ${playing} game${playing === 1 ? '' : 's'} in progress against ${engines} opponent${engines === 1 ? '' : 's'}` : connected ? 'Live channel connected' : 'Connecting…';
  const done = list.filter((g) => g.r);
  const sc = { cabra: 0, draw: 0, rival: 0 };
  done.forEach((g) => sc[g.r]++);
  $('live-score').hidden = !done.length;
  $('live-score').innerHTML = `<span>Just finished</span><b class="pos">+${sc.cabra}</b><b>=${sc.draw}</b><b class="neg">−${sc.rival}</b>`;
  $('grid').innerHTML = list.map(card).join('');
  $('empty').hidden = list.length > 0;
  if (!list.length) {
    $('empty').innerHTML = connected
      ? '<h2>Between rounds</h2><p>Gruff is studying its losses and absorbing what it learned. The next round starts in a few minutes, and the boards show up here on their own.</p><p><a href="arena.html">See the latest results in the Arena →</a></p>'
      : '<h2>Connecting to the live channel…</h2>';
  }
  renderFocus();
}

function renderFocus() {
  const g = focusKey && games.get(focusKey);
  $('focus').hidden = !g;
  document.body.classList.toggle('noscroll', !!g);
  if (!g) return;
  const ge = gruffEval(g);
  $('f-title').textContent = `Gruff vs ${g.name}`;
  $('f-open').textContent = g.o || '';
  $('f-top').innerHTML = `<b>${g.name}</b> <span>${g.c === 'w' ? 'black' : 'white'}</span>`;
  $('f-bot').innerHTML = `<b>Gruff</b> <span>${g.c}</span>`.replace('>w<', '>white<').replace('>b<', '>black<');
  $('f-board').innerHTML = boardHtml(g, true);
  $('f-eval').textContent = fmtEval(ge);
  $('f-evalfill').style.width = `${winPct(ge)}%`;
  let mv = '';
  for (let i = 0; i < g.san.length; i += 2) mv += `<li><span>${i / 2 + 1}.</span>${g.san[i]}${g.san[i + 1] ? ` ${g.san[i + 1]}` : ''}</li>`;
  if (g.r) mv += `<li class="lres-row">${status(g)}</li>`;
  const ol = $('f-moves');
  const atBottom = ol.scrollTop + ol.clientHeight >= ol.scrollHeight - 30;
  ol.innerHTML = mv;
  if (atBottom) ol.scrollTop = ol.scrollHeight;
}

$('grid').addEventListener('click', (e) => {
  const c = e.target.closest('.live-card');
  if (!c) return;
  focusKey = c.dataset.key;
  renderFocus();
  $('f-moves').scrollTop = 1e9;
});
$('close').addEventListener('click', () => { focusKey = null; renderFocus(); });
$('focus').addEventListener('click', (e) => { if (e.target.id === 'focus') { focusKey = null; renderFocus(); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { focusKey = null; renderFocus(); } });

// Catch up on the last minutes, then follow the stream.
async function catchUp() {
  try {
    const r = await fetch(`${CHANNEL}/json?poll=1&since=4m`, { signal: AbortSignal.timeout(8000) });
    const text = await r.text();
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      const ev = JSON.parse(line);
      if (ev.event === 'message') ingest(ev.message);
    }
    // Games we join halfway show their current position at once, with no replay.
    for (const g of games.values()) g.shown = g.moves.length;
  } catch {}
}
let retry = 5000;
function follow() {
  const es = new EventSource(`${CHANNEL}/sse`);
  es.addEventListener('open', () => { connected = true; retry = 5000; render(); });
  es.addEventListener('message', (e) => {
    try { const ev = JSON.parse(e.data); if (ev.event === 'message') ingest(ev.message); } catch {}
  });
  // On error, reconnect slowly ourselves (the channel limits requests per visitor).
  es.addEventListener('error', () => { es.close(); connected = false; render(); setTimeout(follow, retry); retry = Math.min(120000, retry * 2); });
}

window.__liveIngest = ingest; // for testing
render();
catchUp().then(() => { connected = true; render(); follow(); });
