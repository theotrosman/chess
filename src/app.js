import { Chess } from '../vendor/chess.js';
import { Engine } from './engine.js';
import { Ensemble, AGENTS } from './ensemble.js';
import { NetView } from './network.js';
import { fileOf, rankOf } from './features.js';

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const VS = '︎'; // fuerza el glifo de texto (evita el emoji del peón)
const AGENT_NAME = Object.fromEntries(AGENTS.map((a) => [a.id, a.name]));
AGENT_NAME.arb = 'Árbitro';

const $ = (id) => document.getElementById(id);
const boardEl = $('board');
const arrowsEl = $('arrows');

const engine = new Engine('vendor/stockfish.js');
const net = new NetView($('net'));
const ensemble = new Ensemble(engine, onEvent);

let game = new Chess();
let selected = null;
let lastMove = null;
let busy = false;
let ponderTask = null;
let tags = []; // anotaciones (!!, !) por índice de jugada
let arrows = { plan: null, threat: null, predict: null };
let targets = [];
let gen = 0; // se incrementa en cada partida nueva para descartar respuestas viejas

// ---------- Tablero ----------

function render() {
  boardEl.innerHTML = '';
  const checkSq = game.inCheck() ? kingSq(game.turn()) : null;
  const hints = selected ? game.moves({ square: selected, verbose: true }) : [];
  for (let r = 7; r >= 0; r--) {
    for (let f = 0; f < 8; f++) {
      const s = 'abcdefgh'[f] + (r + 1);
      const d = document.createElement('div');
      d.className = `sq ${(f + r) % 2 ? 'light' : 'dark'}`;
      d.dataset.sq = s;
      if (lastMove && (lastMove.from === s || lastMove.to === s)) d.classList.add('last');
      if (selected === s) d.classList.add('sel');
      if (targets.includes(s)) d.classList.add('target');
      if (checkSq === s) d.classList.add('check');
      const h = hints.find((m) => m.to === s);
      if (h) d.classList.add('hint', ...(h.captured ? ['cap'] : []));
      if (r === 0) d.insertAdjacentHTML('beforeend', `<span class="coord file">${'abcdefgh'[f]}</span>`);
      if (f === 0) d.insertAdjacentHTML('beforeend', `<span class="coord rank">${r + 1}</span>`);
      const p = game.get(s);
      if (p) {
        const pc = document.createElement('span');
        pc.className = `pc ${p.color}`;
        pc.textContent = GLYPH[p.type] + VS;
        d.appendChild(pc);
      }
      boardEl.appendChild(d);
    }
  }
  drawArrows();
  renderMoves();
}

function kingSq(color) {
  for (const row of game.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
  return null;
}

function center(s) {
  return { x: fileOf(s) * 100 + 50, y: (7 - rankOf(s)) * 100 + 50 };
}

function drawArrows() {
  const list = [];
  if (arrows.predict) list.push({ ...arrows.predict, color: 'var(--accent)', dash: '10 8', op: 0.55 });
  if (arrows.threat) list.push({ ...arrows.threat, color: 'var(--neg)', op: 0.7 });
  if (arrows.plan) list.push({ ...arrows.plan, color: 'var(--pos)', op: 0.55, dash: '4 8' });
  arrowsEl.innerHTML = `<defs>${['accent', 'neg', 'pos'].map((c) =>
    `<marker id="h-${c}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--${c})"/></marker>`).join('')}</defs>` +
    list.map((a) => {
      const p = center(a.from);
      const q = center(a.to);
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const len = Math.hypot(dx, dy) || 1;
      const ex = q.x - (dx / len) * 22;
      const ey = q.y - (dy / len) * 22;
      const id = a.color.includes('accent') ? 'accent' : a.color.includes('neg') ? 'neg' : 'pos';
      return `<line x1="${p.x}" y1="${p.y}" x2="${ex}" y2="${ey}" stroke="${a.color}" stroke-width="16" stroke-linecap="round" opacity="${a.op}" ${a.dash ? `stroke-dasharray="${a.dash}"` : ''} marker-end="url(#h-${id})"/>`;
    }).join('');
}

function renderMoves() {
  const h = game.history();
  const el = $('moves');
  el.innerHTML = '';
  for (let i = 0; i < h.length; i += 2) {
    const li = document.createElement('li');
    const w = `<span>${h[i]}${tags[i] ? `<b class="brill">${tags[i]}</b>` : ''}</span>`;
    const b = h[i + 1] ? ` <span>${h[i + 1]}${tags[i + 1] ? `<b class="brill">${tags[i + 1]}</b>` : ''}</span>` : '';
    li.innerHTML = `${i / 2 + 1}. ${w}${b}`;
    el.appendChild(li);
  }
}

// ---------- Interacción (click o arrastre) ----------

let drag = null;

boardEl.addEventListener('pointerdown', (e) => {
  const sqEl = e.target.closest('.sq');
  if (!sqEl || busy || game.turn() !== 'w' || game.isGameOver()) return;
  const s = sqEl.dataset.sq;
  const p = game.get(s);
  if (selected && selected !== s && tryMove(selected, s)) return;
  if (p && p.color === 'w') {
    selected = s;
    render();
    const pcEl = boardEl.querySelector(`[data-sq="${s}"] .pc`);
    if (pcEl) {
      const ghost = pcEl.cloneNode(true);
      ghost.classList.add('dragging');
      ghost.style.fontSize = getComputedStyle(pcEl).fontSize;
      ghost.style.left = `${e.clientX}px`;
      ghost.style.top = `${e.clientY}px`;
      document.body.appendChild(ghost);
      pcEl.classList.add('ghost');
      drag = { from: s, el: ghost, moved: false };
      boardEl.setPointerCapture(e.pointerId);
    }
  } else {
    selected = null;
    render();
  }
});

boardEl.addEventListener('pointermove', (e) => {
  if (!drag) return;
  drag.moved = true;
  drag.el.style.left = `${e.clientX}px`;
  drag.el.style.top = `${e.clientY}px`;
});

boardEl.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const { from, el } = drag;
  el.remove();
  drag = null;
  const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('.sq');
  if (target && target.dataset.sq !== from && tryMove(from, target.dataset.sq)) return;
  render();
});

function tryMove(from, to) {
  const legal = game.moves({ square: from, verbose: true }).filter((m) => m.to === to);
  if (!legal.length) return false;
  if (legal.some((m) => m.promotion)) {
    askPromotion().then((piece) => piece && commitHuman({ from, to, promotion: piece }));
  } else {
    commitHuman({ from, to });
  }
  return true;
}

function askPromotion() {
  const el = $('promo');
  el.hidden = false;
  el.innerHTML = `<div class="choices">${['q', 'r', 'b', 'n'].map((p) =>
    `<button type="button" data-p="${p}" aria-label="${p}"><span class="pc w">${GLYPH[p]}${VS}</span></button>`).join('')}</div>`;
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
  lastMove = m;
  arrows = { plan: null, threat: null, predict: null };
  render();
  await botTurn();
}

// ---------- Turnos ----------

async function botTurn() {
  const myGen = gen;
  if (checkEnd()) return;
  busy = true;
  setStatus('El ensemble está pensando…');
  if (ponderTask) {
    ensemble.stopPonder();
    await ponderTask;
    ponderTask = null;
  }
  if (myGen !== gen) return;
  const time = +$('think').value;
  const t0 = performance.now();
  const d = await ensemble.think(game, time);
  if (myGen !== gen) return;
  // Pequeña pausa para que se vea la decisión antes de mover.
  const wait = Math.max(0, 350 - (performance.now() - t0));
  await new Promise((r) => setTimeout(r, wait));
  const m = game.move({ from: d.move.slice(0, 2), to: d.move.slice(2, 4), promotion: d.move[4] });
  tags[game.history().length - 1] = d.tag;
  lastMove = m;
  updateEval(d.eval, true);
  // Flecha verde: lo que planea jugar después según su línea.
  const plan = d.chosen?.pv?.[2];
  arrows = { plan: plan ? { from: plan.slice(0, 2), to: plan.slice(2, 4) } : null, threat: null, predict: null };
  targets = [];
  busy = false;
  render();
  setStatus(d.tag
    ? `Negras: ${m.san}<span class="tag">${d.tag}</span> — ${d.reason}`
    : `Negras: ${m.san}. ${d.reason}`);
  log(d.tag === '!!' ? 'brill' : 'info', `${m.san}${d.tag} · ${d.reason}`);
  if (checkEnd()) return;
  net.setActive('lect');
  ponderTask = ensemble.ponder(game).catch(() => null);
}

function checkEnd() {
  if (!game.isGameOver()) return false;
  let msg = 'Tablas.';
  if (game.isCheckmate()) msg = game.turn() === 'w' ? 'Jaque mate. Gana el ensemble.' : 'Jaque mate. ¡Ganaste!';
  else if (game.isStalemate()) msg = 'Tablas por ahogado.';
  else if (game.isThreefoldRepetition()) msg = 'Tablas por triple repetición.';
  else if (game.isInsufficientMaterial()) msg = 'Tablas por material insuficiente.';
  setStatus(msg);
  log('info', msg);
  net.setActive(null);
  $('phase').textContent = 'Partida terminada';
  busy = false;
  return true;
}

async function newGame() {
  gen++;
  if (ponderTask) {
    ensemble.stopPonder();
    await ponderTask;
    ponderTask = null;
  }
  engine.stop();
  game = new Chess();
  selected = null;
  lastMove = null;
  tags = [];
  targets = [];
  arrows = { plan: null, threat: null, predict: null };
  busy = false;
  ensemble.reset();
  await engine.newGame();
  $('log').innerHTML = '';
  $('cands').tBodies[0].innerHTML = '';
  $('reading').innerHTML = '<span class="muted">—</span>';
  $('intent').innerHTML = '<span class="muted">Todavía no jugaste.</span>';
  net.setOutputs([]);
  net.setActive(null);
  updateEval(0, false);
  $('phase').textContent = 'Tu turno';
  setStatus('Jugás con blancas. Tu turno.');
  render();
}

async function undo() {
  if (busy || game.history().length < 2) return;
  if (ponderTask) {
    ensemble.stopPonder();
    await ponderTask;
    ponderTask = null;
  }
  game.undo();
  game.undo();
  tags.length = game.history().length;
  const h = game.history({ verbose: true });
  lastMove = h.at(-1) || null;
  arrows = { plan: null, threat: null, predict: null };
  targets = [];
  setStatus('Tu turno.');
  render();
  ponderTask = ensemble.ponder(game).catch(() => null);
}

// ---------- Panel: lo que piensa el bot ----------

let lastReadingPaint = 0;

function onEvent(ev) {
  switch (ev.type) {
    case 'phase':
      $('phase').textContent = `${AGENT_NAME[ev.agent]}: ${ev.text}`;
      net.setActive(ev.agent);
      break;
    case 'inputs':
      net.setInputs(ev.inputs);
      break;
    case 'info':
    case 'ponder': {
      const t = performance.now();
      net.pulse(ev.agent || 'lect', 0.05);
      if (t - lastReadingPaint < 90) break;
      lastReadingPaint = t;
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

const readingRows = new Map();

function paintReading(ev) {
  const { info, san } = ev;
  const ponder = ev.type === 'ponder';
  const key = `${ponder ? 'p' : ev.agent}-${info.multipv}`;
  // La evaluación del motor es desde el bando que mueve; la mostramos desde blancas.
  const whiteToMove = ev.fen.split(' ')[1] === 'w';
  const sc = whiteToMove ? info.score : -info.score;
  const mate = info.mate != null ? (whiteToMove ? info.mate : -info.mate) : null;
  readingRows.set(key, { mpv: info.multipv, ev: fmtScore(sc, mate), san, depth: info.depth, sel: info.seldepth });
  // Mostrar sólo las filas de la fase actual.
  const prefix = key.split('-')[0];
  for (const k of [...readingRows.keys()]) if (!k.startsWith(prefix + '-')) readingRows.delete(k);
  const rows = [...readingRows.values()].sort((a, b) => a.mpv - b.mpv).slice(0, 5);
  const who = ponder ? 'Tus mejores jugadas, desde tu lado' : `${AGENT_NAME[ev.agent]}`;
  $('reading').innerHTML =
    `<div class="meta">${who} · profundidad ${Math.min(info.depth, info.seldepth ?? info.depth)}</div>` +
    rows.map((r) => `<div class="row"><span class="ev">${r.ev}</span><span class="pv"><b>${r.san[0] ?? ''}</b> ${r.san.slice(1).join(' ')}</span></div>`).join('');
  if (info.nps) $('nps').textContent = `${(info.nps / 1000).toFixed(0)}k nodos/s\n${fmtNodes(info.nodes)} nodos`;
  if (ponder && info.multipv === 1) {
    const u = info.pv[0];
    arrows.predict = { from: u.slice(0, 2), to: u.slice(2, 4) };
    drawArrows();
  }
}

function paintIntent(it) {
  const conf = Math.round(it.confidence * 100);
  const thr = it.threat && it.threat.gain > 80
    ? `<div>Amenaza: <b>${it.threat.san}</b> ${it.threat.pv.slice(1).join(' ')} (${it.threat.score >= 90000 ? 'mate' : `vale ${(it.threat.gain / 100).toFixed(1)}`})</div>`
    : '';
  const acc = it.tries ? `<div>Aciertos prediciéndote: ${Math.round(it.accuracy * 100)}% (${it.tries})</div>` : '';
  $('intent').innerHTML =
    `<div class="intent-label">${it.label}</div>` +
    `<div class="meter"><div style="width:${conf}%"></div></div>` +
    `<div class="intent-meta"><div>Confianza ${conf}% · presión sobre mi rey: ${it.pressure}</div>${thr}${acc}` +
    `<div>Otras lecturas: ${it.plans.slice(1).map((p) => p.label).join(', ')}</div></div>` +
    `<div class="pred" id="pred"></div>`;
  targets = it.targets || [];
  if (it.threat && it.threat.gain > 80) arrows.threat = { from: it.threat.from, to: it.threat.to };
  render();
}

function paintPrediction(pred) {
  let el = $('pred');
  if (!el) {
    $('intent').insertAdjacentHTML('beforeend', '<div class="pred" id="pred"></div>');
    el = $('pred');
  }
  el.innerHTML = `<span class="muted">Creo que vas a jugar:</span>` +
    pred.map((p) => `<span><b>${p.san}</b> ${Math.round(p.p * 100)}%</span>`).join('');
  $('phase').textContent = 'Lector: esperando tu jugada';
}

function paintCandidates(d) {
  const body = $('cands').tBodies[0];
  const sorted = [...d.candidates].sort((a, b) => b.total - a.total);
  body.innerHTML = sorted.map((c) => {
    const cls = c === d.chosen ? 'chosen' : c.eligible ? '' : 'out';
    const sac = c.sacrifice ? ' ⚔' : '';
    return `<tr class="${cls}"><td>${c.san}${sac}</td><td>${fmtScore(-c.eval)}</td>` +
      `${['atq', 'estr', 'lect'].map((k) => `<td class="${c[k] > 0.05 ? 'p' : c[k] < -0.05 ? 'n' : ''}">${c[k].toFixed(2)}</td>`).join('')}` +
      `<td>${c.bonus >= 0 ? '+' : ''}${Math.round(c.bonus)}</td></tr>`;
  }).join('');
  const best = Math.max(...d.candidates.map((c) => c.eval));
  net.setOutputs(sorted.map((c) => ({
    label: c.san + (c === d.chosen && d.tag ? d.tag : ''),
    chosen: c === d.chosen,
    eligible: c.eligible,
    scores: {
      calc: clamp1((c.calc - best + 60) / 60),
      prof: c.prof != null ? clamp1((c.prof - best + 60) / 60) : 0,
      lect: c.lect,
      atq: c.atq,
      estr: c.estr,
    },
  })));
}

function updateEval(botScore, fromBot) {
  // botScore: desde negras. La barra muestra la ventaja de blancas.
  if (botScore == null) return;
  const white = fromBot ? -botScore : botScore;
  const pct = white >= 90000 ? 100 : white <= -90000 ? 0 : 50 + 50 * Math.tanh(white / 600);
  $('evalfill').style.height = `${pct}%`;
  $('evaltext').textContent = fmtScore(white).replace('+', '');
}

function fmtScore(sc, mate = null) {
  if (mate != null) return mate < 0 ? `-M${-mate}` : `M${mate}`;
  if (Math.abs(sc) >= 90000) return sc > 0 ? `M${100000 - sc}` : `-M${100000 + sc}`;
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
  while (el.children.length > 60) el.lastChild.remove();
}

$('new').addEventListener('click', newGame);
$('undo').addEventListener('click', undo);

// ?fen=... arranca desde una posición (si mueven negras, el bot juega primero).
const startFen = new URLSearchParams(location.search).get('fen');
if (startFen) {
  try {
    game = new Chess(startFen);
  } catch {
    setStatus('La posición del enlace no es válida; arranco desde el inicio.');
  }
}
render();
engine.ready.then(() => {
  $('phase').textContent = 'Tu turno';
  setStatus('Jugás con blancas. Tu turno.');
  if (game.turn() === 'b') botTurn();
}).catch((e) => setStatus(`No se pudo cargar el motor: ${e}`));
