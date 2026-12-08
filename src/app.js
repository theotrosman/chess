import { Chess } from '../vendor/chess.js';
import { Engine } from './engine.js';
import { Ensemble, AGENTS, fmtInt, setParams } from './ensemble.js?v=75';
import { Analyst, CLASSES, winProb } from './analyst.js';
import { Openings } from './openings.js';
import { Explorer } from './explorer.js';
import { NetView } from './network.js?v=77';
import { planFor, detectPatterns } from './knowledge.js';
import { buildPgn, download, lichessUrl } from './export.js';
import { fileOf, rankOf } from './features.js';
import { getAbsorbed, CHALLENGERS, engineUrl, loadGlobal } from './oracles.js';
import { ICONS, hydrateIcons } from './icons.js';
import { rivalName as gruffName, reasonEn } from './i18n.js';
import { MindReader } from './mind-reader.js';
import { MindView } from './mind-view.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const MATE = 90000;
let BOT_NAME = 'Gruff';
const AGENT_NAME = Object.fromEntries(AGENTS.map((a) => [a.id, a.name]));
AGENT_NAME.arb = 'Arbiter';
const $ = (id) => document.getElementById(id);
const pieceUrl = (color, type) => `vendor/pieces/${color}${type.toUpperCase()}.svg`;
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } },
};

hydrateIcons();

// What the global Arena (GitHub Actions) learned: absorbed models and tuned parameters.
const learned = await Promise.race([loadGlobal(), new Promise((r) => setTimeout(() => r({}), 2500))]);
if (learned.params) setParams(learned.params);
const G = learned.arena || {};
if (G.version) BOT_NAME = `Gruff v${G.version.toFixed(2)}`;

// ---------- Estado ----------
const openings = new Openings();
const explorer = new Explorer();
// With cross-origin isolation (coi-serviceworker), Stockfish can use several cores.
const CORES = Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 2));
const multiCore = self.crossOriginIsolated && engineUrl() === 'vendor/stockfish.js';
let botEngine = multiCore ? new Engine('vendor/stockfish-mt.js', { threads: CORES, hash: 128 }) : new Engine(engineUrl());
// Full-strength Stockfish 19 (big NNUE net, ~100 MB): it downloads in the background on desktop
// browsers that allow several cores, and takes over from the light engine at the bot's next move.
const canGoFull = self.crossOriginIsolated && !navigator.connection?.saveData && (navigator.deviceMemory ?? 8) >= 4 && !/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
let fullEngine = null;
function loadFullEngine() {
  if (!canGoFull || fullEngine) return;
  log('info', 'Downloading full-strength Stockfish 19 in the background (100 MB, only once).');
  const eng = new Engine('vendor/stockfish19-full.js', { threads: CORES, hash: 256 });
  eng.ready.then(() => { fullEngine = eng; log('info', `Full-strength Stockfish 19 ready on ${CORES} cores: it plays from the next move.`); }).catch(() => {});
}
function useFullEngine() {
  if (!fullEngine || ensemble.engine === fullEngine) return;
  const old = botEngine;
  botEngine = fullEngine;
  ensemble.engine = fullEngine;
  old.worker.terminate?.();
}
const anEngine = new Engine('vendor/stockfish.js');
const imagEngine = new Engine('vendor/stockfish.js', { hash: 16 }); // Pressure: imagines games in parallel
const net = new NetView($('net'));
// Mind reader: Maia neural nets predict your moves (only against you; the Arena plays engines).
const mindView = new MindView($('mr'), { flipped: () => flipped });
let mind = null;
try {
  if ('DecompressionStream' in self) mind = new MindReader((ev) => { if (ev.type === 'observed') mindView.observed(ev); });
} catch { mind = null; }
if (mind) mind.ready.then(() => mindView.ready(), () => { mindView.fail(); ensemble.mind = null; });
else mindView.fail();
const ensemble = new Ensemble(botEngine, { openings, explorer, imagination: imagEngine, stats: learned.arena?.stats, mind }, onBotEvent);
mindView.setSealed(!store.get('cabra-analysis', false));
// When the side column has room for only one of the two big panels, it shows Gruff's head while
// Gruff thinks and the mind reader on your turn. The small "›" buttons switch by hand.
const sidePanel = document.querySelector('.side');
const focusPanel = (who) => { sidePanel.dataset.focus = who; };
focusPanel('human');
for (const b of document.querySelectorAll('.swap')) b.addEventListener('click', () => focusPanel(b.dataset.to));
const analyst = new Analyst(anEngine, openings, onAnalystEvent);

let startFen = START;
let game = new Chess();
let human = store.get('cabra-color', 'w');
let bot = human === 'w' ? 'b' : 'w';
let flipped = human === 'b';
let view = 0;
let selected = null;
let busy = false;
let ponderTask = null;
let gen = 0;
let recorded = false;
let arrows = { plan: null, threat: null, predict: null };
let analysis = store.get('cabra-analysis', false);
let reviewNames = null; // in review mode: { w: 'Gruff', b: 'Stockfish 19' }

const live = () => view === game.history().length;
const history = () => game.history({ verbose: true });
const fenAt = (ply) => (ply === 0 ? startFen : history()[ply - 1].after);
const showCls = (c) => !!c && (analysis || c.cls === 'brilliant');
const colorName = (c) => (c === 'w' ? 'white' : 'black');

// ---------- Geometry (flippable board) ----------
const xy = (s) => (flipped ? { x: 7 - fileOf(s), y: rankOf(s) } : { x: fileOf(s), y: 7 - rankOf(s) });

const squaresEl = $('squares');
const piecesEl = $('pieces');
const holder = $('holder');
let sqEls = {};

function buildSquares() {
  squaresEl.innerHTML = '';
  sqEls = {};
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const f = flipped ? 7 - col : col;
      const r = flipped ? row : 7 - row;
      const s = 'abcdefgh'[f] + (r + 1);
      const d = document.createElement('div');
      d.className = `sq ${(f + r) % 2 ? 'light' : 'dark'}`;
      if (row === 7) d.insertAdjacentHTML('beforeend', `<span class="coord file">${'abcdefgh'[f]}</span>`);
      if (col === 0) d.insertAdjacentHTML('beforeend', `<span class="coord rank">${r + 1}</span>`);
      sqEls[s] = d;
      squaresEl.appendChild(d);
    }
  }
}

const pieceEls = new Map();

function place(el, s) {
  const { x, y } = xy(s);
  el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
}

function makePiece(color, type, s) {
  const el = document.createElement('div');
  el.className = 'piece instant';
  el.dataset.code = color + type;
  el.style.backgroundImage = `url(${pieceUrl(color, type)})`;
  place(el, s);
  piecesEl.appendChild(el);
  requestAnimationFrame(() => el.classList.remove('instant'));
  return el;
}

let piecesFlipped = null; // orientation the pieces were drawn with
function syncPieces(fen, move = null) {
  if (piecesFlipped !== flipped) {
    pieceEls.forEach((el, s) => {
      el.classList.add('instant');
      place(el, s);
      requestAnimationFrame(() => el.classList.remove('instant'));
    });
    piecesFlipped = flipped;
  }
  if (move && pieceEls.has(move.from)) {
    const el = pieceEls.get(move.from);
    const capSq = move.flags.includes('e') ? move.to[0] + move.from[1] : move.to;
    const victim = pieceEls.get(capSq);
    if (victim && victim !== el) {
      // The captured piece fades while the capturing one arrives.
      victim.classList.add('fading');
      setTimeout(() => victim.remove(), 260);
      pieceEls.delete(capSq);
    }
    el.classList.add('moving');
    setTimeout(() => el.classList.remove('moving'), 320);
    pieceEls.delete(move.from);
    pieceEls.set(move.to, el);
    place(el, move.to);
    if (move.promotion) {
      el.dataset.code = move.color + move.promotion;
      setTimeout(() => (el.style.backgroundImage = `url(${pieceUrl(move.color, move.promotion)})`), 160);
    }
    if (move.flags.includes('k') || move.flags.includes('q')) {
      const r = move.color === 'w' ? '1' : '8';
      const [rf, rt] = move.flags.includes('k') ? ['h' + r, 'f' + r] : ['a' + r, 'd' + r];
      const rook = pieceEls.get(rf);
      if (rook) {
        pieceEls.delete(rf);
        pieceEls.set(rt, rook);
        place(rook, rt);
      }
    }
  }
  const c = new Chess(fen);
  const want = new Map();
  for (const row of c.board()) for (const p of row) if (p) want.set(p.square, p.color + p.type);
  for (const [s, el] of [...pieceEls]) {
    if (want.get(s) !== el.dataset.code) {
      el.remove();
      pieceEls.delete(s);
    }
  }
  for (const [s, code] of want) if (!pieceEls.has(s)) pieceEls.set(s, makePiece(code[0], code[1], s));
}

function kingSq(c, color) {
  for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
  return null;
}

function paintSquares() {
  const c = new Chess(fenAt(view));
  const last = view > 0 ? history()[view - 1] : null;
  const check = c.inCheck() ? kingSq(c, c.turn()) : null;
  const hints = selected && live() ? game.moves({ square: selected, verbose: true }) : [];
  for (const [s, el] of Object.entries(sqEls)) {
    el.classList.toggle('hl', !!last && (last.from === s || last.to === s));
    el.classList.toggle('sel', selected === s);
    el.classList.toggle('check', check === s);
    const h = hints.find((m) => m.to === s);
    el.classList.toggle('hint', !!h);
    el.classList.toggle('cap', !!h?.captured);
  }
}

function badgeAt(s, cls, html, title) {
  const { x, y } = xy(s);
  const b = document.createElement('div');
  b.className = `badge ${cls}`;
  b.innerHTML = html;
  b.title = title;
  b.style.left = `${(x + 1) * 12.5}%`;
  b.style.top = `${y * 12.5}%`;
  $('badges').appendChild(b);
}

function paintBadge() {
  $('badges').innerHTML = '';
  const c = new Chess(fenAt(view));
  // Jaque mate: corona al ganador y numeral al rey vencido.
  if (c.isCheckmate()) {
    const loser = c.turn();
    const winner = loser === 'w' ? 'b' : 'w';
    badgeAt(kingSq(c, loser), 'k-blunder mate', '#', 'Checkmate');
    badgeAt(kingSq(c, winner), 'k-win crown', ICONS.crown, 'Winner');
    return;
  }
  if (view === 0) return;
  const cls = analyst.classes[view - 1];
  if (!showCls(cls)) return;
  const m = history()[view - 1];
  badgeAt(m.to, `k-${cls.cls} ${cls.cls}`, CLASSES[cls.cls].sym, CLASSES[cls.cls].label);
}

function drawArrows() {
  const list = [];
  if (analysis) {
    const e = analyst.evals[view];
    if (e?.best) list.push({ u: e.best, color: '#2f6a3d', op: 0.85 });
    if (live()) {
      if (arrows.predict) list.push({ u: arrows.predict, color: '#27508f', op: 0.6, dash: '14 10' });
      if (arrows.threat) list.push({ u: arrows.threat, color: '#c4381c', op: 0.8 });
      if (arrows.plan) list.push({ u: arrows.plan, color: '#e2a72e', op: 0.75, dash: '4 10' });
    }
  }
  const seen = new Set();
  $('arrows').innerHTML = list.filter((a) => !seen.has(a.u.slice(0, 4)) && seen.add(a.u.slice(0, 4))).map((a) => {
    const A = xy(a.u.slice(0, 2));
    const B = xy(a.u.slice(2, 4));
    const p = { x: A.x * 100 + 50, y: A.y * 100 + 50 };
    const q = { x: B.x * 100 + 50, y: B.y * 100 + 50 };
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const tip = { x: q.x - ux * 12, y: q.y - uy * 12 };
    const bh = { x: tip.x - ux * 34, y: tip.y - uy * 34 };
    const head = `${tip.x},${tip.y} ${bh.x - uy * 22},${bh.y + ux * 22} ${bh.x + uy * 22},${bh.y - ux * 22}`;
    return `<g opacity="${a.op}"><line x1="${p.x + ux * 18}" y1="${p.y + uy * 18}" x2="${bh.x}" y2="${bh.y}" stroke="${a.color}" stroke-width="15" ${a.dash ? `stroke-dasharray="${a.dash}"` : ''}/><polygon points="${head}" fill="${a.color}"/></g>`;
  }).join('');
}

function renderBoard(move = null) {
  syncPieces(fenAt(view), move);
  paintSquares();
  paintBadge();
  drawArrows();
  paintEval();
  renderPlayers();
}

// ---------- Players, material and record ----------
function record() {
  return store.get('cabra-record', { w: 0, d: 0, l: 0 }); // from Gruff's side
}

function renderPlayers() {
  const bottom = flipped ? 'b' : 'w';
  const c = new Chess(fenAt(view));
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const row of c.board()) for (const p of row) if (p && p.type !== 'k') count[p.color][p.type]++;
  const full = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const val = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const mat = (col) => Object.entries(count[col]).reduce((a, [t, n]) => a + n * val[t], 0);
  const diff = mat('w') - mat('b');
  const rc = record();
  const n = rc.w + rc.d + rc.l;

  for (const [id, color] of [['p-bottom', bottom], ['p-top', bottom === 'w' ? 'b' : 'w']]) {
    const el = $(id);
    const slot = (k) => el.querySelector(`[data-slot="${k}"]`);
    const isBot = color === bot;
    const otherName = reviewNames ? reviewNames[color] : 'You';
    slot('avatar').className = `avatar ${isBot ? 'cabra' : reviewNames ? 'rival' : 'you'}`;
    slot('avatar').innerHTML = isBot ? '<img src="assets/cabra.png" alt="">' : reviewNames ? otherName.split(/\s+/).map((w) => w[0]).join('').slice(0, 2) : 'You';
    slot('name').textContent = isBot ? BOT_NAME : otherName;
    // Real Elo: its performance rating in the global Arena, anchored to the CCRL list.
    const elo = G.elo ? `Elo ${G.elo.value} ± ${G.elo.ci}` : 'Elo: measured in the Arena';
    slot('rating').textContent = isBot
      ? (n ? `${elo} · beats you ${Math.round((rc.w / n) * 100)}% (${n})` : elo)
      : colorName(color) + (reviewNames ? ' · Arena opponent' : '');
    const opp = color === 'w' ? 'b' : 'w';
    const caps = ['q', 'r', 'b', 'n', 'p'].map((t) => {
      const k = Math.max(0, full[t] - count[opp][t]);
      return k ? `<span class="grp">${Array.from({ length: k }, () => `<img src="${pieceUrl(opp, t)}" alt="">`).join('')}</span>` : '';
    }).join('');
    const mine = color === 'w' ? diff : -diff;
    slot('captured').innerHTML = caps + (mine > 0 ? `<span class="matpill" title="Material advantage">+${mine}</span>` : '');
    const acc = analyst.accuracy(color);
    slot('acc').innerHTML = analysis && acc != null ? `Accuracy<b>${acc.toFixed(1)}</b>` : '';
  }
  $('record').innerHTML = n ? `<span title="Gruff's record against you in this browser">${BOT_NAME} ${rc.w} · ${rc.d} · ${rc.l} you</span>` : '';
}

function showThinking(text) {
  const el = $(bot === (flipped ? 'b' : 'w') ? 'p-bottom' : 'p-top').querySelector('[data-slot="chip"]');
  document.querySelectorAll('[data-slot="chip"]').forEach((c) => { if (c !== el) c.hidden = true; });
  el.hidden = !text;
  if (text) el.textContent = text;
}

// ---------- Entrada: click o arrastre ----------
let drag = null;

function squareAt(x, y) {
  const r = holder.getBoundingClientRect();
  const col = Math.floor(((x - r.left) / r.width) * 8);
  const row = Math.floor(((y - r.top) / r.height) * 8);
  if (col < 0 || col > 7 || row < 0 || row > 7) return null;
  const f = flipped ? 7 - col : col;
  const rk = flipped ? row : 7 - row;
  return 'abcdefgh'[f] + (rk + 1);
}

const canMove = () => live() && !busy && game.turn() === human && !game.isGameOver();

holder.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const s = squareAt(e.clientX, e.clientY);
  if (!s) return;
  if (!live()) {
    setView(game.history().length);
    return;
  }
  if (!canMove()) return;
  if (selected && selected !== s && tryMove(selected, s)) return;
  const p = game.get(s);
  if (p && p.color === human) {
    const wasSelected = selected === s;
    selected = s;
    paintSquares();
    const el = pieceEls.get(s);
    const ghost = document.createElement('div');
    ghost.className = 'drag-ghost';
    const size = holder.getBoundingClientRect().width / 8;
    ghost.style.width = ghost.style.height = `${size}px`;
    ghost.style.backgroundImage = el.style.backgroundImage;
    ghost.style.left = `${e.clientX}px`;
    ghost.style.top = `${e.clientY}px`;
    document.body.appendChild(ghost);
    el.classList.add('lift');
    drag = { from: s, ghost, el, wasSelected, over: null };
    holder.setPointerCapture(e.pointerId);
  } else {
    selected = null;
    paintSquares();
  }
});

holder.addEventListener('pointermove', (e) => {
  if (!drag) return;
  drag.ghost.style.left = `${e.clientX}px`;
  drag.ghost.style.top = `${e.clientY}px`;
  const s = squareAt(e.clientX, e.clientY);
  if (s !== drag.over) {
    if (drag.over) sqEls[drag.over].classList.remove('drop');
    if (s && s !== drag.from) sqEls[s].classList.add('drop');
    drag.over = s;
  }
});

function endDrag(e, cancel = false) {
  if (!drag) return;
  const { from, ghost, el, wasSelected, over } = drag;
  drag = null;
  ghost.remove();
  el.classList.remove('lift');
  if (over) sqEls[over].classList.remove('drop');
  if (cancel) return;
  const s = squareAt(e.clientX, e.clientY);
  if (s && s !== from) {
    el.classList.add('instant');
    if (tryMove(from, s)) {
      requestAnimationFrame(() => el.classList.remove('instant'));
      return;
    }
    el.classList.remove('instant');
  } else if (s === from && wasSelected) {
    selected = null;
  }
  paintSquares();
}
holder.addEventListener('pointerup', (e) => endDrag(e));
holder.addEventListener('pointercancel', (e) => endDrag(e, true));

function tryMove(from, to) {
  const legal = game.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!legal.length) return false;
  if (legal.some((m) => m.promotion)) askPromotion().then((p) => p && commitHuman({ from, to, promotion: p }));
  else commitHuman({ from, to });
  return true;
}

function askPromotion() {
  const el = $('promo');
  el.hidden = false;
  el.innerHTML = `<div class="choices">${['q', 'r', 'b', 'n'].map((p) =>
    `<button type="button" data-p="${p}" aria-label="${{ q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' }[p]}" style="background-image:url(${pieceUrl(human, p)})"></button>`).join('')}</div>`;
  return new Promise((resolve) => {
    el.onclick = (e) => {
      const b = e.target.closest('button');
      el.hidden = true;
      resolve(b ? b.dataset.p : null);
    };
  });
}

async function commitHuman(mv) {
  const m = game.move(mv);
  const caught = mindView.resolveTrap(m.lan);
  if (caught?.fell) setTimeout(() => banner('<b>Gotcha</b><span>You fell for the trap</span>', 'check trap', 1800), 350);
  selected = null;
  arrows = { plan: null, threat: null, predict: null };
  view = game.history().length;
  renderBoard(m);
  afterMove(m);
  await botTurn();
}

// ---------- Turnos ----------
async function botTurn() {
  const myGen = gen;
  if (checkEnd()) return;
  busy = true;
  updateButtons();
  if (ponderTask) {
    ensemble.stopPonder();
    await ponderTask;
    ponderTask = null;
  }
  if (myGen !== gen) return;
  useFullEngine();
  focusPanel('bot');
  showThinking('Thinking…');
  const d = await ensemble.think(game);
  if (myGen !== gen) return;
  const m = game.move({ from: d.move.slice(0, 2), to: d.move.slice(2, 4), promotion: d.move[4] });
  arrows = { plan: d.chosen?.pv?.[2] || null, threat: null, predict: null };
  busy = false;
  showThinking(null);
  const atEnd = view === game.history().length - 1;
  if (atEnd) view = game.history().length;
  renderBoard(atEnd ? m : null);
  afterMove(m);
  if (!game.isCheckmate()) setStatus(`<b>${m.san}</b>${d.tag === '!!' ? ' <b style="color:var(--c-brilliant)">!!</b>' : ''} — ${d.reason}`);
  log(d.tag === '!!' ? 'brill' : 'info', `${m.san}${d.tag} · ${d.reason}`);
  updateButtons();
  if (checkEnd()) return;
  ponderTask = ensemble.ponder(game).catch(() => null);
}

function afterMove(m) {
  analyst.setGame(game);
  renderMoves();
  renderOpening();
  renderMasters();
  paintGraph();
  if (m && game.inCheck() && !game.isCheckmate()) {
    const who = game.turn() === human ? 'You are in check' : `${BOT_NAME} is in check`;
    banner(`<b>Check!</b><span>${who}</span>`, 'check', 1300);
    setStatus(`<b style="color:var(--c-blunder)">Check!</b> ${who}.`);
  }
}

let bannerTimer = null;
function banner(html, kind, ms = 0) {
  const el = $('banner');
  el.className = `banner ${kind}`;
  el.innerHTML = html;
  el.hidden = false;
  clearTimeout(bannerTimer);
  if (ms) bannerTimer = setTimeout(() => (el.hidden = true), ms);
}

function resultText() {
  if (!game.isGameOver()) return '*';
  if (game.isCheckmate()) return game.turn() === 'w' ? '0-1' : '1-0';
  return '1/2-1/2';
}

function checkEnd() {
  if (!game.isGameOver()) return false;
  let title = 'Draw';
  let sub;
  let outcome = 'd';
  if (game.isCheckmate()) {
    const botWon = game.turn() === human;
    title = 'Checkmate';
    sub = botWon ? `${BOT_NAME} wins` : 'You win!';
    outcome = botWon ? 'w' : 'l';
  } else if (game.isStalemate()) sub = 'by stalemate';
  else if (game.isThreefoldRepetition()) sub = 'by threefold repetition';
  else if (game.isInsufficientMaterial()) sub = 'by insufficient material';
  else sub = 'by the 50-move rule';
  if (!recorded && game.history().length >= 2) {
    const rc = record();
    rc[outcome]++;
    store.set('cabra-record', rc);
    recorded = true;
  }
  banner(`${game.isCheckmate() ? `<span class="crown">${ICONS.crown}</span>` : ''}<b>${title}</b><span>${sub}</span>`, game.isCheckmate() ? 'mate' : 'draw');
  setStatus(`<b>${title}</b> · ${sub}.`);
  log('brill', `${title}: ${sub}.`);
  net.setActive(null);
  $('phase').textContent = 'Game over';
  busy = false;
  showThinking(null);
  updateButtons();
  renderBoard();
  setTimeout(() => openReview(title, sub), 1600);
  return true;
}

async function stopAll() {
  gen++;
  if (ponderTask) {
    ensemble.stopPonder();
    await ponderTask;
    ponderTask = null;
  }
  botEngine.stop();
}

async function newGame(fen = START, color = human) {
  await stopAll();
  reviewNames = null;
  human = color;
  bot = human === 'w' ? 'b' : 'w';
  flipped = human === 'b';
  store.set('cabra-color', human);
  buildSquares();
  pieceEls.forEach((el) => el.remove());
  pieceEls.clear();
  startFen = fen;
  game = new Chess(fen);
  view = 0;
  selected = null;
  recorded = false;
  arrows = { plan: null, threat: null, predict: null };
  busy = false;
  $('banner').hidden = true;
  ensemble.reset();
  await botEngine.newGame();
  $('log').innerHTML = '';
  log('info', ensemble.engine === fullEngine ? `Engine: full-strength Stockfish 19 on ${CORES} cores.` : multiCore ? `Engine: Stockfish 17.1 lite on ${CORES} cores.` : 'Engine: Stockfish 17.1 lite on one core (this browser does not allow more).');
  $('cands').tBodies[0].innerHTML = '';
  $('reading').innerHTML = '<span class="muted">—</span>';
  $('intent').innerHTML = '<span class="muted">You have not moved yet.</span>';
  $('clock').innerHTML = '—';
  net.setOutputs([]);
  net.setActive(null);
  analyst.reset([]);
  analyst.setGame(game);
  renderBoard();
  afterMove(null);
  setStatus(game.turn() === human ? `You play ${colorName(human)}. Your move.` : `You play ${colorName(human)}. ${BOT_NAME} moves first.`);
  $('phase').textContent = game.turn() === human ? 'Your move' : 'Thinking…';
  updateButtons();
  mindView.reset();
  if (game.turn() === bot) botTurn();
  else ensemble.mindRead(game);
}

async function undo() {
  if (busy || !game.history().length) return;
  await stopAll();
  game.undo();
  if (game.turn() === bot && game.history().length) game.undo();
  view = game.history().length;
  arrows = { plan: null, threat: null, predict: null };
  selected = null;
  $('banner').hidden = true;
  renderBoard();
  afterMove(null);
  setStatus('Your move.');
  updateButtons();
  if (game.turn() === bot) return botTurn();
  ponderTask = ensemble.ponder(game).catch(() => null);
}

function updateButtons() {
  $('undo').disabled = busy || !game.history().length;
}

// ---------- Navigation ----------
function setView(ply, animate = true) {
  const n = game.history().length;
  ply = Math.max(0, Math.min(n, ply));
  if (ply === view) return;
  const forward = ply === view + 1;
  const m = forward ? history()[ply - 1] : null;
  view = ply;
  selected = null;
  $('banner').hidden = !(live() && game.isGameOver());
  renderBoard(animate && forward ? m : null);
  renderMoves();
  renderOpening();
  renderMasters();
  paintGraph();
  if (!live()) setStatus(`Viewing move ${Math.ceil(view / 2)}. Tap the board to go back.`);
}

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select')) return;
  if (e.key === 'ArrowLeft') setView(view - 1);
  else if (e.key === 'ArrowRight') setView(view + 1);
  else if (e.key === 'Home') setView(0);
  else if (e.key === 'End') setView(game.history().length);
  else return;
  e.preventDefault();
});

document.querySelector('.nav').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  setView({ first: 0, prev: view - 1, next: view + 1, last: game.history().length }[b.dataset.nav]);
});

// ---------- Move list, opening and graph ----------
function mini(cls) {
  if (!showCls(cls)) return '';
  return `<span class="mini k-${cls.cls}" title="${CLASSES[cls.cls].label}">${CLASSES[cls.cls].sym}</span>`;
}

function renderMoves() {
  const h = history();
  const firstBlack = h[0]?.color === 'b';
  const items = firstBlack ? [null, ...h] : h;
  const rows = [];
  for (let i = 0; i < items.length; i += 2) {
    const cell = (m, idx) => {
      if (!m) return '<span></span>';
      const ply = idx + 1;
      return `<span class="mv${ply === view ? ' cur' : ''}" data-ply="${ply}">${mini(analyst.classes[idx])}${m.san}</span>`;
    };
    const wIdx = firstBlack ? i - 1 : i;
    const num = (items[i] || items[i + 1]).before.split(' ')[5];
    rows.push(`<li><span class="num">${num}.</span>${cell(items[i], wIdx)}${cell(items[i + 1], wIdx + 1)}</li>`);
  }
  $('movelist').innerHTML = rows.join('');
  // Scrolls only the list (scrollIntoView moved the whole page).
  const list = $('movelist');
  const cur = list.querySelector('.cur');
  if (cur) {
    const top = cur.offsetTop;
    if (top < list.scrollTop || top + cur.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top - list.clientHeight / 2;
  }
}

$('movelist').addEventListener('click', (e) => {
  const mv = e.target.closest('.mv');
  if (mv) setView(+mv.dataset.ply);
});

function gameAt(ply) {
  const c = new Chess(startFen);
  for (const m of history().slice(0, ply)) c.move(m.san);
  return c;
}

function renderOpening() {
  const { opening, lastBookPly, outOfBook } = openings.identify(gameAt(view));
  const el = $('opening');
  if (opening) {
    el.innerHTML = `<span class="eco">${opening.eco}</span>${opening.name}` +
      (analysis && outOfBook && lastBookPly ? ` <span class="muted" style="font-weight:500">· theory until move ${Math.ceil(lastBookPly / 2)}</span>` : '');
  } else el.textContent = view === 0 ? 'Starting position' : 'Out of named theory';
}

function paintGraph() {
  const n = game.history().length;
  const W = 400;
  const H = 90;
  const xs = (i) => (n ? (i / n) * W : 0);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const e = analyst.evals[i];
    const wp = e ? winProb(e.cp) : pts.length ? null : 0.5;
    if (wp != null) pts.push([xs(i), H - wp * H]);
  }
  if (!pts.length) pts.push([0, H / 2]);
  const area = `M0,${H} ` + pts.map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join(' ') + ` L${pts.at(-1)[0].toFixed(1)},${H} Z`;
  const dots = analyst.classes.map((c, k) => {
    if (!showCls(c) || !['brilliant', 'great', 'inaccuracy', 'mistake', 'blunder'].includes(c.cls)) return '';
    const e = analyst.evals[k + 1];
    if (!e) return '';
    return `<circle cx="${xs(k + 1)}" cy="${H - winProb(e.cp) * H}" r="3.4" fill="var(--c-${c.cls})" stroke="#16130e" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
  }).join('');
  $('graph').innerHTML = `<path d="${area}" fill="#f8f1e0"/><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#c4381c" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="3 3"/>` +
    `<line x1="${xs(view)}" x2="${xs(view)}" y1="0" y2="${H}" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/>${dots}`;
}

$('graph').addEventListener('click', (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  setView(Math.round(((e.clientX - r.left) / r.width) * game.history().length));
});

// ---------- Evaluation bar (follows the board orientation) ----------
function paintEval() {
  const e = analyst.evals[view];
  const c = new Chess(fenAt(view));
  let wp = 0.5;
  let text = '0.0';
  if (c.isCheckmate()) {
    wp = c.turn() === 'w' ? 0 : 1;
    text = c.turn() === 'w' ? '0-1' : '1-0';
  } else if (c.isDraw() || c.isStalemate()) {
    text = '½-½';
  } else if (e) {
    wp = winProb(e.cp);
    text = Math.abs(e.cp) >= MATE ? `M${Math.abs(e.mate ?? (100000 - Math.abs(e.cp)))}` : (Math.abs(e.cp) / 100).toFixed(1);
  }
  $('evalbar').classList.toggle('flipped', flipped);
  $('evalfill').style.height = `${((flipped ? 1 - wp : wp) * 100).toFixed(1)}%`;
  const bottomAhead = flipped ? wp < 0.5 : wp >= 0.5;
  $('evalbottom').textContent = bottomAhead ? text : '';
  $('evaltop').textContent = bottomAhead ? '' : text;
}

// ---------- Maestros ----------
let mastersReq = 0;
async function renderMasters() {
  const el = $('masters');
  const ply = view;
  const fen = fenAt(ply);
  const c = new Chess(fen);
  const req = ++mastersReq;
  const { opening } = openings.identify(gameAt(ply));
  const plan = planFor(opening?.name);
  const patterns = detectPatterns(c, ply);
  const head = (opening ? `<div class="opening"><span class="eco">${opening.eco}</span>${opening.name}</div>` : '') +
    (plan ? `<div class="plan" style="margin-top:6px"><div><b>White:</b> ${plan.w}</div><div><b>Black:</b> ${plan.b}</div></div>` : '') +
    (patterns.length ? `<div class="tags">${patterns.map((p) => `<span title="${p.text}">${p.label}</span>`).join('')}</div>` : '');
  el.innerHTML = head + '<p class="muted" style="margin-top:10px">Looking up master games…</p>';
  const d = await explorer.masters(fen);
  if (req !== mastersReq) return;
  if (!d) {
    el.innerHTML = head + `<p class="muted" style="margin-top:10px">${explorer.online ? 'No data for this position.' : 'No connection to the Lichess explorer.'}</p>`;
    return;
  }
  if (!d.total) {
    el.innerHTML = head + '<p class="muted" style="margin-top:10px">No master ever reached this position: this game is now unique.</p>';
    return;
  }
  const bar = (w, dr, b, n) => `<span class="w" style="width:${(w / n) * 100}%">${w / n > 0.12 ? Math.round((w / n) * 100) + '%' : ''}</span><span class="d" style="width:${(dr / n) * 100}%">${dr / n > 0.12 ? Math.round((dr / n) * 100) + '%' : ''}</span><span class="b" style="width:${(b / n) * 100}%">${b / n > 0.12 ? Math.round((b / n) * 100) + '%' : ''}</span>`;
  const hideMoves = !analysis && live() && c.turn() === human && !game.isGameOver();
  const moves = hideMoves
    ? `<p class="hidden-note">Master moves are hidden on your turn. Tap ${ICONS.eye} to see them.</p>`
    : `<table class="mtable"><thead><tr><th>Move</th><th>Games</th><th>Result</th></tr></thead><tbody>${d.moves.slice(0, 8).map((m) =>
      `<tr><td><b>${m.san}</b></td><td>${fmtInt(m.games)} <span class="muted">${Math.round(m.share * 100)}%</span></td><td><div class="mini-wdl wdl" style="margin:0">${bar(m.white, m.draws, m.black, m.games)}</div></td></tr>`).join('')}</tbody></table>`;
  const games = d.topGames.length
    ? `<h3 style="margin-top:14px">Games that passed through here</h3><ul class="games">${d.topGames.map((t) =>
      `<li><a href="https://lichess.org/${t.id}" target="_blank" rel="noopener">${t.white} – ${t.black}</a> <span class="y">${t.year} · ${t.winner === 'white' ? '1-0' : t.winner === 'black' ? '0-1' : '½-½'}</span></li>`).join('')}</ul>`
    : '';
  el.innerHTML = head + `<h3 style="margin-top:12px">${fmtInt(d.total)} master games</h3><div class="wdl">${bar(d.white, d.draws, d.black, d.total)}</div>` +
    moves + games + '<p class="fine">Source: Lichess masters database (over-the-board games, 2200+ players).</p>';
}

// ---------- Gruff's panel ----------
let lastPaint = 0;
const readingRows = new Map();

function onBotEvent(ev) {
  switch (ev.type) {
    case 'phase':
      if (ev.text.startsWith('Mind reader')) mindView.scanning(ev.text.match(/\d+/)?.[0] || 'a few');
      $('phase').textContent = `${AGENT_NAME[ev.agent]}: ${ev.text}`;
      net.setActive(ev.agent);
      break;
    case 'inputs':
      net.setInputs(ev.inputs);
      break;
    case 'clock':
      paintClock(ev);
      break;
    case 'info':
    case 'ponder': {
      net.pulse(ev.agent || 'lect', 0.05);
      const t = performance.now();
      if (t - lastPaint < 90) break;
      lastPaint = t;
      paintReading(ev);
      break;
    }
    case 'intent':
      paintIntent(ev.intent);
      break;
    case 'prediction':
      paintPrediction(ev.prediction);
      break;
    case 'decision':
      paintCandidates(ev.decision);
      mindView.decided(ev.decision.trap);
      if (ev.decision.trap) log('brill', analysis ? `Trap set: ${ev.decision.trap.san} would lose ${(ev.decision.trap.gain / 100).toFixed(1)}.` : 'Trap set.');
      break;
    case 'mind':
      mindView.read(ev);
      if (!busy) focusPanel('human');
      break;
    case 'traps':
      mindView.showTraps(ev.scan);
      break;
    case 'log':
      log(ev.kind, ev.text);
      break;
    case 'imagine':
      net.pulse('pres', 0.3);
      $('phase').textContent = `Pressure: imagined ${ev.data.games} games from ${ev.move} · ${ev.data.note}`;
      break;
  }
}

function paintClock(ev) {
  const s = (ev.ms / 1000).toFixed(1);
  $('clock').innerHTML = `<b>${s} s</b><ul>${ev.reasons.map((r) => `<li>${r}</li>`).join('')}</ul>`;
  showThinking(`Pensando · ${s} s`);
}

function paintReading(ev) {
  const { info, san } = ev;
  const ponder = ev.type === 'ponder';
  if ((ponder || ev.hidden) && !analysis) {
    $('reading').innerHTML = `<div class="hidden-note">${BOT_NAME} is reading your options (depth ${Math.min(info.depth, info.seldepth ?? info.depth)}). Tap ${ICONS.eye} to see them.</div>`;
    if (info.nps) $('nps').textContent = `${fmtInt(Math.round(info.nps / 1000))}k nodes/s`;
    return;
  }
  const key = `${ponder ? 'p' : ev.agent}-${info.multipv}`;
  const whiteToMove = ev.fen.split(' ')[1] === 'w';
  const sc = whiteToMove ? info.score : -info.score;
  const mate = info.mate != null ? (whiteToMove ? info.mate : -info.mate) : null;
  readingRows.set(key, { mpv: info.multipv, ev: fmtScore(sc, mate), san });
  const prefix = key.split('-')[0];
  for (const k of [...readingRows.keys()]) if (!k.startsWith(prefix + '-')) readingRows.delete(k);
  const rows = [...readingRows.values()].sort((a, b) => a.mpv - b.mpv).slice(0, 5);
  const who = ponder ? 'Your best moves, from your side' : AGENT_NAME[ev.agent];
  $('reading').innerHTML = `<div class="meta">${who} · depth ${Math.min(info.depth, info.seldepth ?? info.depth)}</div>` +
    rows.map((r) => `<div class="row"><span class="ev">${r.ev}</span><span class="pv"><b>${r.san[0] ?? ''}</b> ${r.san.slice(1).join(' ')}</span></div>`).join('');
  if (info.nps) $('nps').textContent = `${fmtInt(Math.round(info.nps / 1000))}k nodes/s\n${fmtNodes(info.nodes)} nodes`;
  if (ponder && info.multipv === 1) {
    arrows.predict = info.pv[0];
    drawArrows();
  }
}

function paintIntent(it) {
  const conf = Math.round(it.confidence * 100);
  const thr = analysis && it.threat && it.threat.gain > 80
    ? `<div>Tu amenaza: <b>${it.threat.san}</b> ${it.threat.pv.slice(1).join(' ')} (${it.threat.score >= MATE ? 'mate' : `vale ${(it.threat.gain / 100).toFixed(1)}`})</div>` : '';
  const acc = it.tries ? `<div>Prediction hit rate: ${Math.round(it.accuracy * 100)}% (${it.tries})</div>` : '';
  const op = it.opening ? `<div>Opening: ${it.opening.name} (${it.opening.eco})</div>` : '';
  const ms = analysis && it.mastersNote ? `<div>${it.mastersNote}</div>` : '';
  $('intent').innerHTML = `<div class="intent-label">${it.label}</div><div class="meter"><div style="width:${conf}%"></div></div>` +
    `<div class="intent-meta"><div>Confidence ${conf}% · pressure on my king: ${it.pressure}</div>${op}${ms}${thr}${acc}` +
    `<div>Other readings: ${it.plans.slice(1).map((p) => p.label).join(' · ')}</div></div><div class="pred" id="pred"></div>`;
  arrows.threat = it.threat && it.threat.gain > 80 ? it.threat.move : null;
  drawArrows();
}

function paintPrediction(pred) {
  $('phase').textContent = 'Reader: waiting for your move';
  net.setActive(null);
  const el = $('pred');
  if (!el || !analysis) return;
  el.innerHTML = '<span class="muted">I think you will play:</span>' + pred.map((p) => `<span><b>${p.san}</b> ${Math.round(p.p * 100)}%</span>`).join('');
}

// "Why this move": the sources and stats Gruff used.
function paintTrace(d) {
  const el = $('trace');
  if (!el || !d.trace) return;
  const chosen = d.chosen;
  const agents = [['Calculator', 'calc'], ['Prophet', 'prof'], ['Memory', 'mem'], ['Reader', 'lect'], ['Attacker', 'atq'], ['Strategist', 'estr'], ['Absorbed', 'orac'], ['Pressure', 'pres'], ['Boa', 'boa']];
  const val = { mem: chosen.mem, lect: chosen.lect, atq: chosen.atq, estr: chosen.estr, orac: chosen.orac, pres: chosen.pres, boa: chosen.boa };
  const bars = agents.filter(([, k]) => val[k] != null).map(([name, k]) => {
    const v = val[k] || 0;
    const w = Math.min(50, Math.abs(v) * 50);
    return `<div class="tbar"><span>${name}</span><div class="track"><div class="fill ${v >= 0 ? 'p' : 'n'}" style="${v >= 0 ? 'left:50%' : `left:${50 - w}%`};width:${w}%"></div></div><b>${v >= 0 ? '+' : ''}${v.toFixed(2)}</b></div>`;
  }).join('');
  el.innerHTML = `<div class="trace-head"><b>${d.san}${d.tag || ''}</b> <span class="muted">${d.reason}</span></div>` +
    `<div class="tbars">${bars}</div>` +
    `<ul class="sources">${d.trace.map((t) => `<li><span>${t.k}</span><b>${t.v}</b>${t.ref ? `<i>${t.ref}</i>` : ''}</li>`).join('')}</ul>`;
}

function paintCandidates(d) {
  paintTrace(d);
  const sorted = [...d.candidates].sort((a, b) => (b.eligible - a.eligible) || (b.total - a.total));
  const white = (sc) => (bot === 'w' ? sc : -sc);
  $('cands').tBodies[0].innerHTML = sorted.map((c) => {
    const cls = c === d.chosen ? 'chosen' : c.eligible ? '' : 'out';
    const f = (v) => `<td class="${v > 0.05 ? 'p' : v < -0.05 ? 'n' : ''}">${(v ?? 0).toFixed(2)}</td>`;
    return `<tr class="${cls}"><td>${c.san}${c.sacrifice ? ' ⚔' : ''}${c.tablebase ? ' ∞' : ''}</td><td>${fmtScore(white(c.eval))}</td>${f(c.mem)}${f(c.atq)}${f(c.estr)}${f(c.lect)}${f(c.orac)}<td>${c.bonus >= 0 ? '+' : ''}${Math.round(c.bonus)}</td></tr>`;
  }).join('');
  const best = Math.max(...d.candidates.filter((c) => c.verified).map((c) => c.eval));
  net.setOutputs(sorted.map((c) => ({
    label: c.san + (c === d.chosen && d.tag ? d.tag : ''),
    chosen: c === d.chosen,
    eligible: c.eligible,
    scores: {
      calc: c.calc != null ? clamp1((c.calc - best + 40) / 40) : 0,
      prof: c.prof != null ? clamp1((c.prof - best + 40) / 40) : 0,
      mem: c.mem, lect: c.lect, atq: c.atq, estr: c.estr, orac: c.orac || 0, pres: c.pres || 0, boa: c.boa || 0,
    },
  })));
}

// ---------- Analista ----------
let toastTimer = null;
function onAnalystEvent(ev) {
  if (ev.type === 'eval') {
    if (ev.index === view) {
      paintEval();
      if (analysis) drawArrows();
    }
    if (ev.final) paintGraph();
  } else if (ev.type === 'class') {
    const k = ev.index;
    const cls = analyst.classes[k];
    const m = history()[k];
    if (!m) return;
    if (view === k + 1) paintBadge();
    renderMoves();
    paintGraph();
    renderPlayers();
    if (m.color === human) announce(m, cls);
    if ($('review').open) fillReview();
  }
}

function announce(m, cls) {
  if (cls.cls === 'brilliant') {
    toast(`${m.san}!! Brilliant move`);
    log('brill', `Your ${m.san}: brilliant!`);
  }
  if (!analysis) return;
  const L = CLASSES[cls.cls].label;
  if (cls.cls === 'great') toast(`${m.san}! Great move`);
  const better = ['inaccuracy', 'mistake', 'blunder'].includes(cls.cls) && cls.bestSan ? ` Best was <b>${cls.bestSan}</b>.` : '';
  if (cls.cls !== 'brilliant') log(['best', 'great', 'excellent'].includes(cls.cls) ? 'ok' : 'info', `Your ${m.san}: ${L}.${better.replace(/<\/?b>/g, '')}`);
  if (live() && busy) setStatus(`Your <b>${m.san}</b>: <span style="color:var(--c-${cls.cls})">${L}</span>.${better}`);
}

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 2600);
}

// ---------- Final review ----------
function openReview(title, sub) {
  $('rv-title').textContent = title === 'Checkmate' ? sub : title;
  $('rv-sub').textContent = `${title === 'Checkmate' ? 'By checkmate' : sub[0].toUpperCase() + sub.slice(1)} · ${Math.ceil(game.history().length / 2)} move${Math.ceil(game.history().length / 2) === 1 ? '' : 's'}`;
  fillReview();
  try { $('review').showModal(); } catch { /* ya abierto */ }
}

function fillReview() {
  const keys = analysis ? ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'blunder'] : ['brilliant'];
  const ch = analyst.counts(human);
  const cb = analyst.counts(bot);
  const ah = analyst.accuracy(human);
  const ab = analyst.accuracy(bot);
  $('rv-grid').innerHTML = `<span></span><span class="hd">You</span><span class="hd">${BOT_NAME}</span>` +
    (analysis ? `<span class="lab">Accuracy</span><span class="acc-big">${ah != null ? ah.toFixed(1) : '—'}</span><span class="acc-big">${ab != null ? ab.toFixed(1) : '—'}</span>` : '') +
    keys.map((k) => `<span class="lab"><span class="mini k-${k}">${CLASSES[k].sym}</span>${CLASSES[k].label}</span><span class="n" style="color:var(--c-${k})">${ch[k] || 0}</span><span class="n" style="color:var(--c-${k})">${cb[k] || 0}</span>`).join('') +
    (analysis ? '' : '<span class="lab muted" style="grid-column:1/-1">Tap “Review” to see accuracy and every move evaluated.</span>');
}

$('review').addEventListener('close', () => {
  const v = $('review').returnValue;
  if (v === 'new') $('newmenu').open = true;
  else if (v === 'pgn') doDownload('pgn-evals');
  else if (v === 'review') {
    setAnalysis(true);
    selectTab('moves');
    setView(0);
  }
});

// ---------- Tabs, analysis mode, flip and downloads ----------
function selectTab(name) {
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  document.querySelectorAll('.tabpanel').forEach((p) => (p.hidden = p.dataset.panel !== name));
}
document.querySelector('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) selectTab(b.dataset.tab);
});

function setAnalysis(on, announceIt = false) {
  analysis = on;
  store.set('cabra-analysis', analysis);
  $('analysis').setAttribute('aria-pressed', String(analysis));
  renderBoard();
  renderMoves();
  renderOpening();
  renderMasters();
  paintGraph();
  if (ensemble.reader.last) paintIntent(ensemble.reader.last);
  if (analysis && ensemble.prediction && !busy) paintPrediction(ensemble.prediction);
  mindView.setSealed(!analysis);
  if (announceIt) toast(analysis ? 'Analysis mode: best move, arrows and every move evaluated' : 'Game mode: no help (brilliant moves are still shown)');
}
$('analysis').addEventListener('click', () => setAnalysis(!analysis, true));

$('flip').addEventListener('click', () => {
  flipped = !flipped;
  buildSquares();
  pieceEls.forEach((el, s) => {
    el.classList.add('instant');
    place(el, s);
    requestAnimationFrame(() => el.classList.remove('instant'));
  });
  renderBoard();
});

$('newmenu').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-color]');
  if (!b) return;
  $('newmenu').open = false;
  const c = b.dataset.color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : b.dataset.color;
  newGame(START, c);
});

function doDownload(kind) {
  const { opening } = openings.identify(game);
  const opts = { result: resultText(), opening, startFen, analyst, human, botName: BOT_NAME };
  const stamp = new Date().toISOString().slice(0, 10);
  if (kind === 'pgn-evals') download(`gruff-${stamp}.pgn`, buildPgn(game, { ...opts, withEvals: true }));
  else if (kind === 'pgn') download(`gruff-${stamp}.pgn`, buildPgn(game, opts));
  else if (kind === 'copy-pgn') copy(buildPgn(game, { ...opts, withEvals: true }), 'PGN copied');
  else if (kind === 'copy-fen') copy(fenAt(view), 'FEN copied');
  else if (kind === 'lichess') window.open(lichessUrl(game, startFen), '_blank', 'noopener');
}

async function copy(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch {
    toast('Could not copy to the clipboard');
  }
}

$('dl').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-dl]');
  if (!b) return;
  doDownload(b.dataset.dl);
  $('dl').open = false;
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#dl')) $('dl').open = false;
  if (!e.target.closest('#newmenu')) $('newmenu').open = false;
});

$('undo').addEventListener('click', undo);

// ---------- Utilidades ----------
function fmtScore(sc, mate = null) {
  if (mate != null) return mate < 0 ? `-M${-mate}` : `M${mate}`;
  if (Math.abs(sc) >= MATE) return sc > 0 ? `M${100000 - sc}` : `-M${100000 + sc}`;
  const v = sc / 100;
  return (v > 0 ? '+' : '') + v.toFixed(2);
}
function fmtNodes(n) {
  if (!n) return '0';
  return n > 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${(n / 1e3).toFixed(0)}k`;
}
const clamp1 = (x) => Math.max(-1, Math.min(1, x));
function setStatus(html) {
  $('status').innerHTML = html;
}
function log(kind, text) {
  const li = document.createElement('li');
  li.className = kind || '';
  li.textContent = text;
  const el = $('log');
  el.prepend(li);
  while (el.children.length > 80) el.lastChild.remove();
}

// ---------- Arranque ----------
$('analysis').setAttribute('aria-pressed', String(analysis));
const abs = getAbsorbed();
if (abs.length) log('info', `Models absorbed in the Arena: ${abs.map((id) => CHALLENGERS.find((c) => c.id === id)?.name).join(', ')}.`);
const params = new URLSearchParams(location.search);
const urlFen = params.get('fen');
// ?review=N opens game N of the global Arena to review it with the analyst (without playing).
const reviewIdx = params.get('review');
const reviewGame = reviewIdx != null ? G.recent?.[+reviewIdx] : null;
let initial = START;
let initialColor = human;
if (urlFen) {
  try {
    const c = new Chess(urlFen);
    initial = urlFen;
    initialColor = 'w'; // with ?fen= you play white (if Black is to move, Gruff moves first)
  } catch {
    toast('The position in the link is not valid');
  }
}
buildSquares();
renderBoard();
async function loadReview(g) {
  const c = new Chess();
  c.loadPgn(g.pgn);
  await stopAll();
  startFen = START;
  game = c;
  human = g.cabraColor === 'w' ? 'b' : 'w';
  bot = g.cabraColor;
  flipped = g.cabraColor === 'b';
  reviewNames = { w: gruffName(g.white), b: gruffName(g.black) };
  pieceEls.forEach((el) => el.remove());
  pieceEls.clear();
  busy = true; // not played: review only
  buildSquares();
  setAnalysis(true);
  analyst.reset([]);
  analyst.setGame(game);
  view = 0;
  renderBoard();
  afterMove(null);
  setStatus(`Reviewing <b>${gruffName(g.white)} – ${gruffName(g.black)}</b> (${g.result === 'draw' ? 'draw' : g.result === 'cabra' ? 'Gruff won' : 'Gruff lost'}, ${reasonEn(g.reason)}). Use ← → to step through it.`);
  $('phase').textContent = 'Review mode';
}

Promise.all([botEngine.ready, anEngine.ready]).then(() => (reviewGame ? loadReview(reviewGame) : newGame(initial, initialColor))).then(() => setTimeout(loadFullEngine, 1500)).catch((e) => setStatus(`Could not load the engine: ${e}`));
openings.ready.then(() => renderOpening());
