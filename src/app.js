import { Chess } from '../vendor/chess.js';
import { Engine } from './engine.js';
import { Ensemble, AGENTS, fmtInt } from './ensemble.js';
import { Analyst, CLASSES, winProb } from './analyst.js';
import { Openings } from './openings.js';
import { Explorer } from './explorer.js';
import { NetView } from './network.js';
import { planFor, detectPatterns } from './knowledge.js';
import { buildPgn, download, lichessUrl } from './export.js';
import { fileOf, rankOf, pvToSan } from './features.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const MATE = 90000;
const AGENT_NAME = Object.fromEntries(AGENTS.map((a) => [a.id, a.name]));
AGENT_NAME.arb = 'Árbitro';
const $ = (id) => document.getElementById(id);
const pieceUrl = (color, type) => `vendor/pieces/${color}${type.toUpperCase()}.svg`;

// ---------- Estado ----------
const openings = new Openings();
const explorer = new Explorer();
const botEngine = new Engine('vendor/stockfish.js');
const anEngine = new Engine('vendor/stockfish.js');
const net = new NetView($('net'));
const ensemble = new Ensemble(botEngine, { openings, explorer }, onBotEvent);
const analyst = new Analyst(anEngine, openings, onAnalystEvent);

let startFen = START;
let game = new Chess();
let view = 0; // media jugada que se está mirando
let selected = null;
let busy = false;
let ponderTask = null;
let gen = 0;
let botNotes = []; // razón del bot por jugada
let arrows = { plan: null, threat: null, predict: null };
let analysis = false;
try { analysis = localStorage.getItem('ensemble-analysis') === '1'; } catch { /* sin almacenamiento */ }
$('analysis').checked = analysis;

const live = () => view === game.history().length;
const history = () => game.history({ verbose: true });
const fenAt = (ply) => (ply === 0 ? startFen : history()[ply - 1].after);

// ---------- Tablero ----------
const squaresEl = $('squares');
const piecesEl = $('pieces');
const holder = $('holder');
const sqEls = {};
for (let r = 7; r >= 0; r--) {
  for (let f = 0; f < 8; f++) {
    const s = 'abcdefgh'[f] + (r + 1);
    const d = document.createElement('div');
    d.className = `sq ${(f + r) % 2 ? 'light' : 'dark'}`;
    if (r === 0) d.insertAdjacentHTML('beforeend', `<span class="coord file">${'abcdefgh'[f]}</span>`);
    if (f === 0) d.insertAdjacentHTML('beforeend', `<span class="coord rank">${r + 1}</span>`);
    sqEls[s] = d;
    squaresEl.appendChild(d);
  }
}

const pieceEls = new Map(); // casilla → elemento

function place(el, s) {
  el.style.transform = `translate(${fileOf(s) * 100}%, ${(7 - rankOf(s)) * 100}%)`;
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

// Sincroniza las piezas con un FEN; si se pasa la jugada, la anima.
function syncPieces(fen, move = null) {
  if (move && pieceEls.has(move.from)) {
    const el = pieceEls.get(move.from);
    const capSq = move.flags.includes('e') ? move.to[0] + move.from[1] : move.to;
    const victim = pieceEls.get(capSq);
    if (victim && victim !== el) {
      victim.remove();
      pieceEls.delete(capSq);
    }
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

function paintSquares() {
  const fen = fenAt(view);
  const c = new Chess(fen);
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

function kingSq(c, color) {
  for (const row of c.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
  return null;
}

function paintBadge() {
  const el = $('badges');
  el.innerHTML = '';
  if (view === 0) return;
  const cls = analyst.classes[view - 1];
  if (!cls) return;
  const m = history()[view - 1];
  const b = document.createElement('div');
  b.className = `badge k-${cls.cls} ${cls.cls}`;
  b.textContent = CLASSES[cls.cls].sym;
  b.title = CLASSES[cls.cls].label;
  b.style.left = `${(fileOf(m.to) + 1) * 12.5}%`;
  b.style.top = `${(7 - rankOf(m.to)) * 12.5}%`;
  el.appendChild(b);
}

function drawArrows() {
  const svg = $('arrows');
  const list = [];
  if (analysis) {
    const e = analyst.evals[view];
    if (e?.best) list.push({ u: e.best, color: '#81b64c', op: 0.85 });
    if (live()) {
      if (arrows.predict) list.push({ u: arrows.predict, color: '#6a9df0', op: 0.55, dash: '14 10' });
      if (arrows.threat) list.push({ u: arrows.threat, color: '#e0694f', op: 0.75 });
      if (arrows.plan) list.push({ u: arrows.plan, color: '#f0b54a', op: 0.6, dash: '4 10' });
    }
  }
  const seen = new Set();
  svg.innerHTML = list.filter((a) => !seen.has(a.u.slice(0, 4)) && seen.add(a.u.slice(0, 4))).map((a) => {
    const p = { x: fileOf(a.u.slice(0, 2)) * 100 + 50, y: (7 - rankOf(a.u.slice(0, 2))) * 100 + 50 };
    const q = { x: fileOf(a.u.slice(2, 4)) * 100 + 50, y: (7 - rankOf(a.u.slice(2, 4))) * 100 + 50 };
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const tip = { x: q.x - ux * 12, y: q.y - uy * 12 };
    const baseHead = { x: tip.x - ux * 34, y: tip.y - uy * 34 };
    const nx = -uy;
    const ny = ux;
    const head = `${tip.x},${tip.y} ${baseHead.x + nx * 22},${baseHead.y + ny * 22} ${baseHead.x - nx * 22},${baseHead.y - ny * 22}`;
    return `<g opacity="${a.op}"><line x1="${p.x + ux * 18}" y1="${p.y + uy * 18}" x2="${baseHead.x}" y2="${baseHead.y}" stroke="${a.color}" stroke-width="15" ${a.dash ? `stroke-dasharray="${a.dash}"` : ''}/><polygon points="${head}" fill="${a.color}"/></g>`;
  }).join('');
}

function renderBoard(move = null) {
  syncPieces(fenAt(view), move);
  paintSquares();
  paintBadge();
  drawArrows();
  paintEval();
  paintCaptured();
}

// ---------- Entrada: click o arrastre ----------
let drag = null;

function squareAt(x, y) {
  const r = holder.getBoundingClientRect();
  const f = Math.floor(((x - r.left) / r.width) * 8);
  const rk = 7 - Math.floor(((y - r.top) / r.height) * 8);
  if (f < 0 || f > 7 || rk < 0 || rk > 7) return null;
  return 'abcdefgh'[f] + (rk + 1);
}

const canMove = () => live() && !busy && game.turn() === 'w' && !game.isGameOver();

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
  if (p && p.color === 'w') {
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
    `<button type="button" data-p="${p}" aria-label="${{ q: 'Dama', r: 'Torre', b: 'Alfil', n: 'Caballo' }[p]}" style="background-image:url(${pieceUrl('w', p)})"></button>`).join('')}</div>`;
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
  selected = null;
  arrows = { plan: null, threat: null, predict: null };
  view = game.history().length;
  renderBoard(m);
  afterMove();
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
  showThinking('Pensando…');
  const d = await ensemble.think(game);
  if (myGen !== gen) return;
  const m = game.move({ from: d.move.slice(0, 2), to: d.move.slice(2, 4), promotion: d.move[4] });
  botNotes[game.history().length - 1] = d;
  const plan = d.chosen?.pv?.[2];
  arrows = { plan: plan || null, threat: null, predict: null };
  busy = false;
  showThinking(null);
  const atEnd = view === game.history().length - 1;
  if (atEnd) view = game.history().length;
  renderBoard(atEnd ? m : null);
  afterMove();
  setStatus(`<b>${m.san}</b>${d.tag ? ` <b style="color:var(--c-brilliant)">${d.tag}</b>` : ''} — ${d.reason}`);
  log(d.tag === '!!' ? 'brill' : 'info', `${m.san}${d.tag} · ${d.reason}`);
  updateButtons();
  if (checkEnd()) return;
  ponderTask = ensemble.ponder(game).catch(() => null);
}

function afterMove() {
  analyst.setGame(game);
  renderMoves();
  renderOpening();
  renderMasters();
  paintGraph();
}

function resultText() {
  if (!game.isGameOver()) return '*';
  if (game.isCheckmate()) return game.turn() === 'w' ? '0-1' : '1-0';
  return '1/2-1/2';
}

function checkEnd() {
  if (!game.isGameOver()) return false;
  let msg = 'Tablas';
  let sub = '';
  if (game.isCheckmate()) msg = game.turn() === 'w' ? 'Ganó el ensemble' : '¡Ganaste!';
  if (game.isCheckmate()) sub = 'por jaque mate';
  else if (game.isStalemate()) sub = 'por ahogado';
  else if (game.isThreefoldRepetition()) sub = 'por triple repetición';
  else if (game.isInsufficientMaterial()) sub = 'por material insuficiente';
  else sub = 'por la regla de las 50 jugadas';
  setStatus(`<b>${msg}</b> ${sub}.`);
  log('info', `${msg} ${sub}.`);
  net.setActive(null);
  $('phase').textContent = 'Partida terminada';
  busy = false;
  showThinking(null);
  updateButtons();
  setTimeout(() => openReview(msg, sub), 1200);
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

async function newGame(fen = START) {
  await stopAll();
  startFen = fen;
  game = new Chess(fen);
  view = 0;
  selected = null;
  botNotes = [];
  arrows = { plan: null, threat: null, predict: null };
  busy = false;
  ensemble.reset();
  await botEngine.newGame();
  for (const id of ['log']) $(id).innerHTML = '';
  $('cands').tBodies[0].innerHTML = '';
  $('reading').innerHTML = '<span class="muted">—</span>';
  $('intent').innerHTML = '<span class="muted">Todavía no jugaste.</span>';
  $('clock').innerHTML = '—';
  net.setOutputs([]);
  net.setActive(null);
  analyst.reset([]);
  analyst.setGame(game);
  renderBoard();
  afterMove();
  setStatus(game.turn() === 'w' ? 'Jugás con blancas. Tu turno.' : 'Le toca al bot.');
  $('phase').textContent = 'Tu turno';
  updateButtons();
  if (game.turn() === 'b') botTurn();
}

async function undo() {
  if (busy || !game.history().length) return;
  await stopAll();
  game.undo();
  if (game.turn() === 'b' && game.history().length) game.undo();
  botNotes.length = game.history().length;
  view = game.history().length;
  arrows = { plan: null, threat: null, predict: null };
  selected = null;
  renderBoard();
  afterMove();
  setStatus('Tu turno.');
  updateButtons();
  if (game.turn() === 'b') return botTurn();
  ponderTask = ensemble.ponder(game).catch(() => null);
}

function updateButtons() {
  $('undo').disabled = busy || !game.history().length;
}

// ---------- Navegación ----------
function setView(ply, animate = true) {
  const n = game.history().length;
  ply = Math.max(0, Math.min(n, ply));
  if (ply === view) return;
  const forward = ply === view + 1;
  const m = forward ? history()[ply - 1] : null;
  view = ply;
  selected = null;
  renderBoard(animate && forward ? m : null);
  renderMoves();
  renderOpening();
  renderMasters();
  paintGraph();
  if (!live()) setStatus(`Mirando la jugada ${Math.ceil(view / 2)}. Click en el tablero para volver.`);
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
  const n = game.history().length;
  setView({ first: 0, prev: view - 1, next: view + 1, last: n }[b.dataset.nav]);
});

// ---------- Lista de jugadas, apertura y gráfica ----------
function mini(cls) {
  if (!cls) return '';
  return `<span class="mini k-${cls.cls}" title="${CLASSES[cls.cls].label}">${CLASSES[cls.cls].sym}</span>`;
}

function renderMoves() {
  const h = history();
  const el = $('movelist');
  const rows = [];
  const firstBlack = h[0]?.color === 'b';
  const items = firstBlack ? [null, ...h] : h;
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
  el.innerHTML = rows.join('');
  el.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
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
      (outOfBook && lastBookPly ? ` <span class="muted" style="font-weight:500">· teoría hasta la jugada ${Math.ceil(lastBookPly / 2)}</span>` : '');
  } else el.textContent = view === 0 ? 'Posición inicial' : 'Fuera de la teoría con nombre';
}

function paintGraph() {
  const svg = $('graph');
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
    if (!c || !['brilliant', 'great', 'inaccuracy', 'mistake', 'blunder'].includes(c.cls)) return '';
    const e = analyst.evals[k + 1];
    if (!e) return '';
    return `<circle cx="${xs(k + 1)}" cy="${H - winProb(e.cp) * H}" r="3.4" fill="var(--c-${c.cls})" stroke="#fff" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
  }).join('');
  svg.innerHTML = `<path d="${area}" fill="#f2f1ee"/><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#8a8782" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="3 3"/>` +
    `<line x1="${xs(view)}" x2="${xs(view)}" y1="0" y2="${H}" stroke="var(--accent)" stroke-width="2" vector-effect="non-scaling-stroke"/>${dots}`;
}

$('graph').addEventListener('click', (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  setView(Math.round(((e.clientX - r.left) / r.width) * game.history().length));
});

// ---------- Barra de evaluación y material ----------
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
  $('evalfill').style.height = `${(wp * 100).toFixed(1)}%`;
  const whiteAhead = wp >= 0.5;
  $('evalbottom').textContent = whiteAhead ? text : '';
  $('evaltop').textContent = whiteAhead ? '' : text;
}

function paintCaptured() {
  const c = new Chess(fenAt(view));
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const row of c.board()) for (const p of row) if (p && p.type !== 'k') count[p.color][p.type]++;
  const full = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const val = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const mat = (col) => Object.entries(count[col]).reduce((a, [t, n]) => a + n * val[t], 0);
  const diff = mat('w') - mat('b');
  // Lo que capturó cada bando = piezas rivales que faltan.
  const capturedBy = (col) => {
    const opp = col === 'w' ? 'b' : 'w';
    return ['q', 'r', 'b', 'n', 'p'].map((t) => {
      const n = Math.max(0, full[t] - count[opp][t]);
      return n ? `<span class="grp">${Array.from({ length: n }, () => `<img src="${pieceUrl(opp, t)}" alt="">`).join('')}</span>` : '';
    }).join('');
  };
  $('cap-bottom').innerHTML = capturedBy('w') + (diff > 0 ? `<span class="diff">+${diff}</span>` : '');
  $('cap-top').innerHTML = capturedBy('b') + (diff < 0 ? `<span class="diff">+${-diff}</span>` : '');
  const aw = analyst.accuracy('w');
  const ab = analyst.accuracy('b');
  $('acc-w').innerHTML = aw != null ? `Precisión<b>${aw.toFixed(1)}</b>` : '';
  $('acc-b').innerHTML = ab != null ? `Precisión<b>${ab.toFixed(1)}</b>` : '';
}

// ---------- Maestros ----------
let mastersReq = 0;
async function renderMasters() {
  const el = $('masters');
  const ply = view;
  const fen = fenAt(ply);
  const c = new Chess(fen);
  const req = ++mastersReq;
  const g = gameAt(ply);
  const { opening } = openings.identify(g);
  const plan = planFor(opening?.name);
  const patterns = detectPatterns(c, ply);
  const head = (opening ? `<div class="opening"><span class="eco">${opening.eco}</span>${opening.name}</div>` : '') +
    (plan ? `<div class="plan" style="margin-top:6px"><div><b>Blancas:</b> ${plan.w}</div><div><b>Negras:</b> ${plan.b}</div></div>` : '') +
    (patterns.length ? `<div class="tags">${patterns.map((p) => `<span title="${p.text}">${p.label}</span>`).join('')}</div>` : '');
  el.innerHTML = head + '<p class="muted" style="margin-top:10px">Consultando partidas de maestros…</p>';
  const d = await explorer.masters(fen);
  if (req !== mastersReq) return;
  if (!d) {
    el.innerHTML = head + `<p class="muted" style="margin-top:10px">${explorer.online ? 'Sin datos para esta posición.' : 'Sin conexión con el explorador de Lichess.'}</p>`;
    return;
  }
  if (!d.total) {
    el.innerHTML = head + '<p class="muted" style="margin-top:10px">Ningún maestro llegó a esta posición: la partida ya es única.</p>';
    return;
  }
  const pct = (x) => (d.total ? (x / d.total) * 100 : 0);
  const bar = (w, dr, b, n) => `<span class="w" style="width:${(w / n) * 100}%">${w / n > 0.12 ? Math.round((w / n) * 100) + '%' : ''}</span><span class="d" style="width:${(dr / n) * 100}%">${dr / n > 0.12 ? Math.round((dr / n) * 100) + '%' : ''}</span><span class="b" style="width:${(b / n) * 100}%">${b / n > 0.12 ? Math.round((b / n) * 100) + '%' : ''}</span>`;
  const hideMoves = !analysis && live() && c.turn() === 'w' && !game.isGameOver();
  const moves = hideMoves
    ? '<p class="hidden-note">Las jugadas de los maestros para vos se ocultan durante tu turno. Activá el modo análisis para verlas.</p>'
    : `<table class="mtable"><thead><tr><th>Jugada</th><th>Partidas</th><th>Resultado</th></tr></thead><tbody>${d.moves.slice(0, 8).map((m) =>
      `<tr><td><b>${m.san}</b></td><td>${fmtInt(m.games)} <span class="muted">${Math.round(m.share * 100)}%</span></td><td><div class="mini-wdl wdl" style="margin:0">${bar(m.white, m.draws, m.black, m.games)}</div></td></tr>`).join('')}</tbody></table>`;
  const games = d.topGames.length
    ? `<h3 style="margin-top:14px">Partidas que pasaron por aquí</h3><ul class="games">${d.topGames.map((t) =>
      `<li><a href="https://lichess.org/${t.id}" target="_blank" rel="noopener">${t.white} – ${t.black}</a> <span class="y">${t.year} · ${t.winner === 'white' ? '1-0' : t.winner === 'black' ? '0-1' : '½-½'}</span></li>`).join('')}</ul>`
    : '';
  el.innerHTML = head +
    `<h3 style="margin-top:12px">${fmtInt(d.total)} partidas de maestros</h3>` +
    `<div class="wdl">${bar(d.white, d.draws, d.black, d.total)}</div>` + moves + games +
    `<p class="fine">Fuente: base de maestros de Lichess (partidas presenciales, jugadores de 2200+).</p>`;
  void pct;
}

// ---------- Panel del bot ----------
let lastPaint = 0;
const readingRows = new Map();

function onBotEvent(ev) {
  switch (ev.type) {
    case 'phase':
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
      break;
    case 'log':
      log(ev.kind, ev.text);
      break;
  }
}

function paintClock(ev) {
  const s = (ev.ms / 1000).toFixed(1).replace('.', ',');
  $('clock').innerHTML = `<b>${s} s</b><ul>${ev.reasons.map((r) => `<li>${r}</li>`).join('')}</ul>`;
  showThinking(`Pensando · ${s} s`);
}

function showThinking(text) {
  const el = $('thinking');
  el.hidden = !text;
  if (text) el.textContent = text;
}

function paintReading(ev) {
  const { info, san } = ev;
  const ponder = ev.type === 'ponder';
  // Las líneas desde tu lado (pondering y amenaza) se ocultan fuera del modo análisis.
  if ((ponder || ev.hidden) && !analysis) {
    $('reading').innerHTML = `<div class="hidden-note">El bot está leyendo tus opciones (profundidad ${Math.min(info.depth, info.seldepth ?? info.depth)}). Activá el modo análisis para verlas.</div>`;
    if (info.nps) $('nps').textContent = `${fmtInt(Math.round(info.nps / 1000))}k nodos/s`;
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
  const who = ponder ? 'Tus mejores jugadas, desde tu lado' : AGENT_NAME[ev.agent];
  $('reading').innerHTML = `<div class="meta">${who} · profundidad ${Math.min(info.depth, info.seldepth ?? info.depth)}</div>` +
    rows.map((r) => `<div class="row"><span class="ev">${r.ev}</span><span class="pv"><b>${r.san[0] ?? ''}</b> ${r.san.slice(1).join(' ')}</span></div>`).join('');
  if (info.nps) $('nps').textContent = `${fmtInt(Math.round(info.nps / 1000))}k nodos/s\n${fmtNodes(info.nodes)} nodos`;
  if (ponder && info.multipv === 1) {
    arrows.predict = info.pv[0];
    drawArrows();
  }
}

function paintIntent(it) {
  const conf = Math.round(it.confidence * 100);
  const thr = analysis && it.threat && it.threat.gain > 80
    ? `<div>Tu amenaza: <b>${it.threat.san}</b> ${it.threat.pv.slice(1).join(' ')} (${it.threat.score >= MATE ? 'mate' : `vale ${(it.threat.gain / 100).toFixed(1)}`})</div>` : '';
  const acc = it.tries ? `<div>Aciertos prediciéndote: ${Math.round(it.accuracy * 100)}% (${it.tries})</div>` : '';
  const op = it.opening ? `<div>Apertura: ${it.opening.name} (${it.opening.eco})${it.outOfBook && it.lastBookPly ? ` · teoría hasta la jugada ${Math.ceil(it.lastBookPly / 2)}` : ''}</div>` : '';
  const ms = it.mastersNote ? `<div>${it.mastersNote}</div>` : '';
  $('intent').innerHTML = `<div class="intent-label">${it.label}</div><div class="meter"><div style="width:${conf}%"></div></div>` +
    `<div class="intent-meta"><div>Confianza ${conf}% · presión sobre mi rey: ${it.pressure}</div>${op}${ms}${thr}${acc}` +
    `<div>Otras lecturas: ${it.plans.slice(1).map((p) => p.label).join(' · ')}</div></div><div class="pred" id="pred"></div>`;
  arrows.threat = it.threat && it.threat.gain > 80 ? it.threat.move : null;
  drawArrows();
}

function paintPrediction(pred) {
  $('phase').textContent = 'Lector: esperando tu jugada';
  net.setActive(null);
  const el = $('pred');
  if (!el || !analysis) return;
  el.innerHTML = `<span class="muted">Creo que vas a jugar:</span>` + pred.map((p) => `<span><b>${p.san}</b> ${Math.round(p.p * 100)}%</span>`).join('');
}

function paintCandidates(d) {
  const sorted = [...d.candidates].sort((a, b) => (b.eligible - a.eligible) || (b.total - a.total));
  $('cands').tBodies[0].innerHTML = sorted.map((c) => {
    const cls = c === d.chosen ? 'chosen' : c.eligible ? '' : 'out';
    const f = (v) => `<td class="${v > 0.05 ? 'p' : v < -0.05 ? 'n' : ''}">${(v ?? 0).toFixed(2)}</td>`;
    return `<tr class="${cls}"><td>${c.san}${c.sacrifice ? ' ⚔' : ''}</td><td>${fmtScore(-c.eval)}</td>${f(c.mem)}${f(c.atq)}${f(c.estr)}${f(c.lect)}<td>${c.bonus >= 0 ? '+' : ''}${Math.round(c.bonus)}</td></tr>`;
  }).join('');
  const best = Math.max(...d.candidates.filter((c) => c.verified).map((c) => c.eval));
  net.setOutputs(sorted.map((c) => ({
    label: c.san + (c === d.chosen && d.tag ? d.tag : ''),
    chosen: c === d.chosen,
    eligible: c.eligible,
    scores: {
      calc: c.calc != null ? clamp1((c.calc - best + 40) / 40) : 0,
      prof: c.prof != null ? clamp1((c.prof - best + 40) / 40) : 0,
      mem: c.mem, lect: c.lect, atq: c.atq, estr: c.estr,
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
    paintCaptured();
    if (m.color === 'w' && k === game.history().length - 1 - (game.turn() === 'w' ? 1 : 0)) announce(m, cls);
    if ($('review').open) fillReview();
  }
}

function announce(m, cls) {
  const L = CLASSES[cls.cls].label;
  if (cls.cls === 'brilliant') toast(`¡${m.san}!! Jugada brillante`);
  else if (cls.cls === 'great') toast(`${m.san}! Gran jugada`);
  const better = ['inaccuracy', 'mistake', 'blunder'].includes(cls.cls) && cls.bestSan ? ` Mejor era <b>${cls.bestSan}</b>.` : '';
  log(cls.cls === 'brilliant' ? 'brill' : cls.cls === 'best' || cls.cls === 'great' ? 'ok' : 'info', `Tu ${m.san}: ${L}.${better.replace(/<\/?b>/g, '')}`);
  if (live() && busy) setStatus(`Tu <b>${m.san}</b>: <span style="color:var(--c-${cls.cls})">${L}</span>.${better}`);
}

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 2600);
}

// ---------- Revisión final ----------
function openReview(title, sub) {
  $('rv-title').textContent = title;
  $('rv-sub').textContent = `${sub[0].toUpperCase()}${sub.slice(1)} · ${Math.ceil(game.history().length / 2)} jugadas`;
  fillReview();
  try { $('review').showModal(); } catch { /* ya abierto */ }
}

function fillReview() {
  const aw = analyst.accuracy('w');
  const ab = analyst.accuracy('b');
  const cw = analyst.counts('w');
  const cb = analyst.counts('b');
  const keys = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'blunder'];
  $('rv-grid').innerHTML = `<span></span><span class="hd">Vos</span><span class="hd">Ensemble</span>` +
    `<span class="lab">Precisión</span><span class="acc-big">${aw != null ? aw.toFixed(1) : '—'}</span><span class="acc-big">${ab != null ? ab.toFixed(1) : '—'}</span>` +
    keys.map((k) => `<span class="lab"><span class="mini k-${k}">${CLASSES[k].sym}</span>${CLASSES[k].label}</span><span class="n" style="color:var(--c-${k})">${cw[k] || 0}</span><span class="n" style="color:var(--c-${k})">${cb[k] || 0}</span>`).join('');
}

$('review').addEventListener('close', () => {
  const v = $('review').returnValue;
  if (v === 'new') newGame();
  else if (v === 'pgn') doDownload('pgn-evals');
  else if (v === 'review') {
    selectTab('moves');
    setView(0);
  }
});

// ---------- Pestañas, modo análisis y descargas ----------
function selectTab(name) {
  document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  document.querySelectorAll('.tabpanel').forEach((p) => (p.hidden = p.dataset.panel !== name));
}
document.querySelector('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) selectTab(b.dataset.tab);
});

$('analysis').addEventListener('change', (e) => {
  analysis = e.target.checked;
  try { localStorage.setItem('ensemble-analysis', analysis ? '1' : '0'); } catch { /* sin almacenamiento */ }
  drawArrows();
  renderMasters();
  if (ensemble.reader.last) paintIntent(ensemble.reader.last);
  if (analysis && ensemble.prediction && !busy) paintPrediction(ensemble.prediction);
  toast(analysis ? 'Modo análisis: ves la mejor jugada y las líneas del motor' : 'Modo partida: el bot no te sugiere jugadas');
});

function doDownload(kind) {
  const { opening } = openings.identify(game);
  const opts = { result: resultText(), opening, startFen, analyst };
  const stamp = new Date().toISOString().slice(0, 10);
  if (kind === 'pgn-evals') download(`ensemble-${stamp}.pgn`, buildPgn(game, { ...opts, withEvals: true }));
  else if (kind === 'pgn') download(`ensemble-${stamp}.pgn`, buildPgn(game, opts));
  else if (kind === 'copy-pgn') copy(buildPgn(game, { ...opts, withEvals: true }), 'PGN copiado');
  else if (kind === 'copy-fen') copy(fenAt(view), 'FEN copiado');
  else if (kind === 'lichess') window.open(lichessUrl(game, startFen), '_blank', 'noopener');
}

async function copy(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch {
    toast('No pude copiar al portapapeles');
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
});

$('new').addEventListener('click', () => newGame());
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
void pvToSan;

// ---------- Arranque ----------
const urlFen = new URLSearchParams(location.search).get('fen');
let initial = START;
if (urlFen) {
  try {
    new Chess(urlFen);
    initial = urlFen;
  } catch {
    toast('La posición del enlace no es válida');
  }
}
Promise.all([botEngine.ready, anEngine.ready]).then(() => newGame(initial)).catch((e) => setStatus(`No se pudo cargar el motor: ${e}`));
renderBoard();
openings.ready.then(() => renderOpening());
