// Arena: La Cabra juega sin parar contra otros modelos y absorbe a los que le ganan.
import { Chess } from '../vendor/chess.js';
import { Engine } from './engine.js';
import { Ensemble, setParams } from './ensemble.js';
import { Openings } from './openings.js';
import { Explorer } from './explorer.js';
import { NetView } from './network.js';
import { CHALLENGERS, challengerMove, getAbsorbed, absorb, resetAbsorbed, engineUrl, loadGlobal } from './oracles.js';
import { ICONS } from './icons.js';
import { winProb, Analyst, CLASSES } from './analyst.js';
import { fileOf, rankOf } from './features.js';
import { gruffName, reasonEn, historyText, rivalName, progressEn } from './i18n.js';

const $ = (id) => document.getElementById(id);
const KEY = 'cabra-arena';
const learned = await Promise.race([loadGlobal(), new Promise((r) => setTimeout(() => r({}), 2500))]);
if (learned.params) setParams(learned.params);
renderGlobal(learned.arena);

function pressureLine(st) {
  const p = st.pressure;
  if (!p || p.rateP == null) return '<p class="fine" style="margin:4px 0 0">Pressure: collecting data to tell whether it induces mistakes.</p>';
  const ok = p.pValue < 0.05;
  return `<p class="fine" style="margin:4px 0 0">Pressure: opponents blunder on <b>${(p.rateP * 100).toFixed(1)}%</b> of pressure moves vs ${(p.rateN * 100).toFixed(1)}% of normal ones (${ok ? `<b style="color:var(--pos)">significant, p ${p.pValue < 0.0001 ? '< 0.0001' : `= ${p.pValue}`}</b>` : `p = ${p.pValue}, not significant yet`}).</p>`;
}
function colorLine(st) {
  const c = st.byColor;
  if (!c || !c.w.n || !c.b.n) return '';
  return `<p class="fine" style="margin:2px 0 0">Scores ${Math.round((c.w.points / c.w.n) * 100)}% with white (${c.w.n}) · with black ${Math.round((c.b.points / c.b.n) * 100)}% (${c.b.n}).</p>`;
}

// Arena global: lo que juega GitHub Actions todas las horas.
function renderGlobal(a) {
  const el = document.getElementById('global');
  if (!el) return;
  if (!a?.rivals || !Object.keys(a.rivals).length) {
    el.innerHTML = '<p class="muted">No GitHub Actions run has finished yet. It runs on its own every hour.</p>';
    return;
  }
  const rows = Object.entries(a.rivals).sort((x, y) => y[1].n - x[1].n).map(([id, s]) => {
    const score = s.n ? Math.round(((s.l + s.d / 2) / s.n) * 100) : 0;
    const abs = a.absorbed.includes(id.replace(/^web-/, ''));
    const status = abs ? '<span class="pill ok">Absorbed</span>' : id === 'mutant' ? '<span class="pill">Self-tuning</span>' : `<span class="progress-txt">${progressEn(s.progress || '')}</span>`;
    return `<tr><td><b>${rivalName(s.name, id)}</b><div>${status}</div></td><td>${s.n}</td><td class="c-win">${s.l}</td><td>${s.d}</td><td class="c-loss">${s.w}</td><td>${score}%</td></tr>`;
  }).join('');
  const when = new Date(a.updated).toLocaleString('en-US', { dateStyle: 'short', timeStyle: 'short' });
  const recent = (a.recent || []).slice(0, 10).map((g, i) => {
    const r = g.result === 'cabra' ? '<b style="color:var(--pos)">Gruff won</b>' : g.result === 'draw' ? 'draw' : `<b style="color:var(--neg)">${rivalName(g.cabraColor === 'w' ? g.black : g.white)} won</b>`;
    const href = 'data:application/x-chess-pgn;charset=utf-8,' + encodeURIComponent(g.pgn);
    const extra = g.brilliants ? ` · <b style="color:var(--c-brilliant)">${g.brilliants} !!</b>` : '';
    return `<li>${rivalName(g.white)} – ${rivalName(g.black)}: ${r} <span class="y">· ${g.opening ? g.opening.split(':')[0] + ' · ' : ''}${reasonEn(g.reason)}${extra} · <a href="./?review=${i}">Review</a> · <a href="${href}" download="gruff-${g.rival}.pgn">PGN</a></span></li>`;
  }).join('');
  const hist = (a.history || []).slice(0, 5).map((h) => `<li>${historyText(h.text)}</li>`).join('');
  const st = a.stats || {};
  const winrate = st.games ? Math.round(((st.cabraWins + st.draws / 2) / st.games) * 100) : null;
  el.innerHTML = `<div class="ver"><b>Gruff v${(a.version ?? 0.43).toFixed(2)}</b> · engine ${a.core}` +
    `${a.elo ? ` · <b>Elo ${a.elo.value} ± ${a.elo.ci}</b>` : ''}${winrate != null ? ` · scores ${winrate}% over ${st.games} games (${st.cabraWins} won, ${st.draws} drawn, ${st.cabraLosses} lost)` : ''}</div>` +
    pressureLine(st) + colorLine(st) +
    `<p class="fine" style="margin:4px 0 8px">Updated ${when}${st.web ? ` · ${st.web} games contributed from browsers` : ''}</p>` +
    `<table class="mtable standings"><thead><tr><th>Opponent</th><th>Games</th><th class="c-win">Gruff won</th><th>Draws</th><th class="c-loss">Opponent won</th><th>Gruff's score</th></tr></thead><tbody>${rows}</tbody></table>` +
    (hist ? `<h3 style="margin-top:12px">Evolution log</h3><ul class="games">${hist}</ul>` : '') +
    (recent ? `<h3 style="margin-top:12px">Latest games</h3><ul class="games">${recent}</ul>` : '');
}
const MATE = 90000;

const openings = new Openings();
// Analista: clasifica cada jugada de la partida en vivo (brillante, mejor, teoría, errores…).
const analystEngine = new Engine('vendor/stockfish.js', { hash: 16 });
let current = { game: null, flip: false };
const analyst = new Analyst(analystEngine, openings, (ev) => {
  if (ev.type === 'class' && current.game) drawBoard(current.game, current.flip);
  if (ev.type === 'eval' && current.game && ev.index === current.game.history().length) {
    const e = analyst.evals[ev.index];
    if (e) setEval(e.cp);
  }
});
const explorer = new Explorer();
let cabraEngine = new Engine(engineUrl());
const rivalEngine = new Engine('vendor/stockfish.js');
const sf18Engine = new Engine('vendor/stockfish18.js');
let sf19Engine = null; // se carga recién cuando se elige
const engineFor = (id) => id === 'sf18' ? sf18Engine : id === 'sf19' ? (sf19Engine ||= new Engine('vendor/stockfish19.js')) : rivalEngine;
const net = new NetView($('net'));
let cabra = new Ensemble(cabraEngine, { openings, explorer }, (ev) => {
  if (ev.type === 'phase') {
    net.setActive(ev.agent);
    $('phase').textContent = `Gruff · ${ev.text}`;
  } else if (ev.type === 'inputs') net.setInputs(ev.inputs);
  else if (ev.type === 'info') net.pulse(ev.agent, 0.05);
  else if (ev.type === 'decision') {
    net.setOutputs([...ev.decision.candidates].sort((a, b) => b.total - a.total).map((c) => ({
      label: c.san, chosen: c === ev.decision.chosen, eligible: c.eligible,
      scores: { mem: c.mem, lect: c.lect, atq: c.atq, estr: c.estr, orac: c.orac || 0, calc: c.eligible ? 1 : -0.5, prof: c.eligible ? 1 : -0.5 },
    })));
  }
});

let running = false;
let stopRequested = false;

// ---------- Récord ----------
function loadRecord() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    return {};
  }
}
function saveRecord(r) {
  try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* sin almacenamiento */ }
}
let record = loadRecord();
const rec = (id) => (record[id] ||= { w: 0, d: 0, l: 0, n: 0 }); // w = ganó el rival

function renderStandings() {
  const abs = getAbsorbed();
  $('standings').innerHTML = '<thead><tr><th>Opponent</th><th>Games</th><th class="c-win">Gruff won</th><th>Draws</th><th class="c-loss">Opponent won</th><th>Status</th></tr></thead><tbody>' +
    CHALLENGERS.map((c) => {
      const r = rec(c.id);
      return `<tr><td><b title="${c.desc}">${c.name}</b></td><td>${r.n}</td><td class="c-win">${r.l}</td><td>${r.d}</td><td class="c-loss">${r.w}</td><td>${abs.includes(c.id) ? '<span class="pill ok">Absorbed</span>' : r.n ? '<span class="pill">On trial</span>' : '<span class="pill">Not played</span>'}</td></tr>`;
    }).join('') + '</tbody>';
  $('absorbed').innerHTML = abs.length
    ? abs.map((id) => {
      const c = CHALLENGERS.find((x) => x.id === id);
      return `<div class="abs-item"><span class="pill ok">${c.short}</span><div><b>${c.name}</b><div class="muted">${c.absorbedAs}</div></div></div>`;
    }).join('')
    : '<span class="muted">Nobody has beaten it yet.</span>';
}

// ---------- Tablero ----------
const squaresEl = $('squares');
const piecesEl = $('pieces');
const sq = {};
for (let r = 7; r >= 0; r--) for (let f = 0; f < 8; f++) {
  const s = 'abcdefgh'[f] + (r + 1);
  const d = document.createElement('div');
  d.className = `sq ${(f + r) % 2 ? 'light' : 'dark'}`;
  sq[s] = d;
  squaresEl.appendChild(d);
}
// Piezas persistentes: la que se mueve se desliza y la capturada se desvanece.
const arenaPieces = new Map(); // casilla → elemento
let lastFlip = null;
function placeArena(el, sqr, flip) {
  const x = flip ? 7 - fileOf(sqr) : fileOf(sqr);
  const y = flip ? rankOf(sqr) : 7 - rankOf(sqr);
  el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
}
function syncArenaPieces(game, flip) {
  if (flip !== lastFlip) {
    arenaPieces.forEach((el) => el.remove());
    arenaPieces.clear();
    lastFlip = flip;
  }
  const m = game.history({ verbose: true }).at(-1);
  if (m && arenaPieces.get(m.from)?.dataset.code === m.color + m.piece) {
    const el = arenaPieces.get(m.from);
    const capSq = m.flags.includes('e') ? m.to[0] + m.from[1] : m.to;
    const victim = arenaPieces.get(capSq);
    if (victim && victim !== el) {
      victim.classList.add('fading');
      setTimeout(() => victim.remove(), 260);
      arenaPieces.delete(capSq);
    }
    arenaPieces.delete(m.from);
    arenaPieces.set(m.to, el);
    el.classList.add('moving');
    placeArena(el, m.to, flip);
    setTimeout(() => el.classList.remove('moving'), 320);
    if (m.flags.includes('k') || m.flags.includes('q')) {
      const r = m.color === 'w' ? '1' : '8';
      const [rf, rt] = m.flags.includes('k') ? ['h' + r, 'f' + r] : ['a' + r, 'd' + r];
      const rook = arenaPieces.get(rf);
      if (rook) { arenaPieces.delete(rf); arenaPieces.set(rt, rook); placeArena(rook, rt, flip); }
    }
  }
  // Reconciliar con la posición real (coronaciones, partida nueva, etc.).
  const want = new Map();
  for (const row of game.board()) for (const p of row) if (p) want.set(p.square, p.color + p.type);
  for (const [sqr, el] of [...arenaPieces]) {
    if (want.get(sqr) !== el.dataset.code) {
      if (m?.promotion && sqr === m.to) {
        el.dataset.code = m.color + m.promotion;
        setTimeout(() => (el.style.backgroundImage = `url(vendor/pieces/${m.color}${m.promotion.toUpperCase()}.svg)`), 200);
        continue;
      }
      el.remove();
      arenaPieces.delete(sqr);
    }
  }
  for (const [sqr, code] of want) {
    if (arenaPieces.has(sqr)) continue;
    const el = document.createElement('div');
    el.className = 'piece instant';
    el.dataset.code = code;
    el.style.backgroundImage = `url(vendor/pieces/${code[0]}${code[1].toUpperCase()}.svg)`;
    placeArena(el, sqr, flip);
    piecesEl.appendChild(el);
    requestAnimationFrame(() => el.classList.remove('instant'));
    arenaPieces.set(sqr, el);
  }
}

// Material: piezas capturadas por cada bando y ventaja (+N), como en Jugar.
function paintMaterial(game, flip) {
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const row of game.board()) for (const p of row) if (p && p.type !== 'k') count[p.color][p.type]++;
  const full = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const val = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const mat = (c) => Object.entries(count[c]).reduce((a, [t, n]) => a + n * val[t], 0);
  const diff = mat('w') - mat('b');
  const bar = (color) => {
    const opp = color === 'w' ? 'b' : 'w';
    const caps = ['q', 'r', 'b', 'n', 'p'].map((t) => {
      const k = Math.max(0, full[t] - count[opp][t]);
      return k ? `<span class="grp">${Array.from({ length: k }, () => `<img src="vendor/pieces/${opp}${t.toUpperCase()}.svg" alt="">`).join('')}</span>` : '';
    }).join('');
    const mine = color === 'w' ? diff : -diff;
    return caps + (mine > 0 ? `<span class="matpill" title="Material advantage">+${mine}</span>` : '');
  };
  const bottom = flip ? 'b' : 'w';
  $('bot-sub').innerHTML = bar(bottom);
  $('top-sub').innerHTML = bar(bottom === 'w' ? 'b' : 'w');
}

function drawBoard(game, flip) {
  const last = game.history({ verbose: true }).at(-1);
  for (const [s, el] of Object.entries(sq)) {
    el.classList.toggle('hl', !!last && (last.from === s || last.to === s));
    const f = fileOf(s);
    const r = rankOf(s);
    el.style.order = flip ? (r * 8 + (7 - f)) : ((7 - r) * 8 + f);
  }
  syncArenaPieces(game, flip);
  paintMaterial(game, flip);
  current = { ...current, game, flip };
  const hist = game.history();
  const mini = (i) => {
    const c = analyst.classes[i];
    return c ? `<span class="mini k-${c.cls}" title="${CLASSES[c.cls].label}">${CLASSES[c.cls].sym}</span>` : '';
  };
  const items = [];
  for (let i = 0; i < hist.length; i += 2) items.push(`<li><span class="num">${i / 2 + 1}.</span><span class="mv">${mini(i)}${hist[i]}</span><span class="mv">${hist[i + 1] ? mini(i + 1) + hist[i + 1] : ''}</span></li>`);
  $('movelist').innerHTML = items.join('');
  // Sticker de la última jugada clasificada, sobre su casilla.
  const badges = $('badges');
  badges.innerHTML = '';
  const vh = game.history({ verbose: true });
  for (let i = vh.length - 1; i >= Math.max(0, vh.length - 2); i--) {
    const c = analyst.classes[i];
    if (!c) continue;
    const m = vh[i];
    const x = flip ? 7 - fileOf(m.to) : fileOf(m.to);
    const y = flip ? rankOf(m.to) : 7 - rankOf(m.to);
    const b = document.createElement('div');
    b.className = `badge k-${c.cls} ${c.cls}`;
    b.textContent = CLASSES[c.cls].sym;
    b.title = CLASSES[c.cls].label;
    b.style.left = `${(x + 1) * 12.5}%`;
    b.style.top = `${y * 12.5}%`;
    badges.appendChild(b);
    break;
  }
  // Resumen de stickers de la partida.
  const sum = {};
  analyst.classes.forEach((c, i) => { if (c) { const who = vh[i]?.color === current.cabraColor ? 'cabra' : 'rival'; (sum[who] ||= {})[c.cls] = (sum[who][c.cls] || 0) + 1; } });
  const fmt = (o) => ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'].filter((k) => o?.[k]).map((k) => `<span class="mini k-${k}" title="${CLASSES[k].label}">${CLASSES[k].sym}</span>${o[k]}`).join(' ');
  const el = $('stickers');
  if (el) el.innerHTML = vh.length ? `<div><b>La Cabra</b> ${fmt(sum.cabra) || '—'}</div><div><b>Rival</b> ${fmt(sum.rival) || '—'}</div>` : '';
  // Sólo la lista se desplaza; la página queda quieta.
  $('movelist').scrollTop = $('movelist').scrollHeight;
}

function setEval(cpWhite) {
  const wp = winProb(cpWhite);
  $('evalfill').style.height = `${wp * 100}%`;
  const t = Math.abs(cpWhite) >= MATE ? 'M' : (Math.abs(cpWhite) / 100).toFixed(1);
  $('evalbottom').textContent = wp >= 0.5 ? t : '';
  $('evaltop').textContent = wp < 0.5 ? t : '';
}

function log(text, kind = '') {
  const li = document.createElement('li');
  li.className = kind;
  li.textContent = text;
  $('log').prepend(li);
  while ($('log').children.length > 80) $('log').lastChild.remove();
}

// ---------- Una partida ----------
let lastGame = null;
async function playGame(ch, cabraColor) {
  const game = new Chess();
  lastGame = game;
  analyst.reset([]);
  analyst.setGame(game);
  current = { game, flip: cabraColor === 'b', cabraColor };
  const flip = cabraColor === 'w' ? false : true; // La Cabra siempre abajo
  const cabraAv = '<img src="assets/cabra.png" alt="">';
  const rivalAv = `<span>${ch.short}</span>`;
  $('bot-av').innerHTML = cabraAv;
  $('bot-av').className = 'avatar cabra';
  $('top-av').innerHTML = rivalAv;
  $('top-av').className = 'avatar rival';
  $('bot-name').innerHTML = `Gruff <span class="rating">${cabraColor === 'w' ? 'white' : 'black'}</span>`;
  $('top-name').innerHTML = `${ch.name} <span class="rating">${cabraColor === 'w' ? 'black' : 'white'}</span>`;
  // La descripción va de tooltip: la barra queda para el material.
  $('top-name').title = ch.desc;
  $('bot-name').title = `Absorbidos: ${getAbsorbed().map((id) => CHALLENGERS.find((c) => c.id === id).short).join(', ') || 'ninguno'}`;
  await cabraEngine.newGame();
  const rival = engineFor(ch.id);
  await rival.ready;
  await rival.newGame();
  drawBoard(game, flip);
  setEval(0);
  let lastCabraEval = 0;
  while (!game.isGameOver()) {
    if (stopRequested) return null;
    const fen = game.fen();
    let uci;
    if (game.turn() === cabraColor) {
      const d = await cabra.think(game, { timeScale: 0.3 });
      uci = d.move;
      lastCabraEval = d.eval ?? lastCabraEval;
    } else {
      $('phase').textContent = `${ch.name} piensa…`;
      net.setActive(null);
      const r = await challengerMove(ch.id, fen, rival, 900);
      if (!r) return { res: 'draw', reason: 'sin jugada' };
      uci = r.move;
    }
    game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    current.cabraColor = cabraColor;
    analyst.setGame(game);
    drawBoard(game, flip);
    // Sin adjudicaciones: la partida sigue hasta el jaque mate o las tablas del reglamento.
  }
  if (game.isCheckmate()) return { res: game.turn() === cabraColor ? 'rival' : 'cabra', reason: 'jaque mate' };
  return {
    res: 'draw',
    reason: game.isStalemate() ? 'ahogado' : game.isThreefoldRepetition() ? 'triple repetición'
      : game.isInsufficientMaterial() ? 'material insuficiente' : 'regla de las 50 jugadas',
  };
}

async function loop() {
  running = true;
  stopRequested = false;
  setRunButton();
  let i = 0;
  while (!stopRequested) {
    // Rival elegido en el selector, o todos rotando.
    const pickId = $('rival').value;
    const ch = (pickId !== 'all' && CHALLENGERS.find((c) => c.id === pickId)) || CHALLENGERS[i % CHALLENGERS.length];
    const r = rec(ch.id);
    const cabraColor = r.n % 2 === 0 ? 'w' : 'b';
    log(`Empieza: La Cabra (${cabraColor === 'w' ? 'blancas' : 'negras'}) contra ${ch.name}.`);
    const out = await playGame(ch, cabraColor);
    if (out == null) break;
    const { res, reason } = out;
    showEnd(res, reason, ch);
    r.n++;
    if (res === 'rival') r.w++;
    else if (res === 'draw') r.d++;
    else r.l++;
    saveRecord(record);
    queueForGlobal(ch.id, cabraColor, res, lastGame);
    log(res === 'cabra' ? `Gruff beat ${ch.name} (${reasonEn(reason)}).` : res === 'draw' ? `Draw with ${ch.name} (${reasonEn(reason)}).` : `${ch.name} beat Gruff! (${reasonEn(reason)})`, res === 'rival' ? 'brill' : res === 'cabra' ? 'ok' : '');
    const score = (r.w + r.d / 2) / r.n;
    if (!getAbsorbed().includes(ch.id) && (r.w >= 1 || (r.n >= 4 && score >= 0.5))) {
      absorb(ch.id);
      log(`${ch.name} is absorbed: ${ch.absorbedAs}`, 'brill');
      if (ch.id === 'sf18') {
        // Desde la próxima partida La Cabra piensa con Stockfish 18.
        cabraEngine.worker.terminate();
        cabraEngine = new Engine(engineUrl());
        cabra.engine = cabraEngine;
        await cabraEngine.ready;
      }
    }
    renderStandings();
    await new Promise((r) => setTimeout(r, 3500));
    i++;
  }
  running = false;
  $('phase').textContent = 'Stopped';
  net.setActive(null);
  setRunButton();
}

function setRunButton() {
  const b = $('run');
  b.innerHTML = running && !stopRequested ? ICONS.pause : ICONS.play;
  b.title = running && !stopRequested ? 'Pause (finishes the current move)' : 'Start';
  b.setAttribute('aria-label', b.title);
}

$('run').addEventListener('click', () => {
  if (running) {
    stopRequested = true;
    cabraEngine.stop();
    rivalEngine.stop();
    sf18Engine.stop();
    $('phase').textContent = 'Pausing…';
    setRunButton();
  } else loop();
});

$('reset').innerHTML = ICONS.trash;
$('reset').addEventListener('click', () => {
  if (running) return;
  if (!confirm('Erase the Arena record and the absorbed models?')) return;
  record = {};
  saveRecord(record);
  resetAbsorbed();
  renderStandings();
  log('Record and absorbed models erased.');
});

setRunButton();
renderStandings();
drawBoard(new Chess(), false);
Promise.all([cabraEngine.ready, rivalEngine.ready, sf18Engine.ready, analystEngine.ready]).then(() => {
  $('phase').textContent = 'Ready. Tap ▶ and it starts playing on its own.';
});

// ---------- Las partidas de este navegador se suman solas a la Arena global ----------
// Cada partida terminada se manda a un canal público de ntfy.sh. La Action de GitHub lo lee
// cada hora, valida cada partida jugada por jugada y la suma a las estadísticas de todos.
// Sólo viajan las jugadas y el resultado: nada que identifique a quien juega.
const CHANNEL = 'https://ntfy.sh/la-cabra-arena-global-7f3k9x';
const QKEY = 'cabra-arena-pending';
const SKEY = 'cabra-arena-sent';
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || JSON.stringify(d)); } catch { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };

async function sendGame(g) {
  try {
    const r = await fetch(CHANNEL, { method: 'POST', body: JSON.stringify({ v: 1, game: g }) });
    return r.ok;
  } catch {
    return false;
  }
}

async function flushPending() {
  const pending = load(QKEY, []);
  const left = [];
  for (const g of pending) if (!(await sendGame(g))) left.push(g);
  store(QKEY, left.slice(-40));
  store(SKEY, load(SKEY, 0) + pending.length - left.length);
  paintContribute();
}

function queueForGlobal(rival, cabraColor, result, game) {
  if (!game || game.history().length < 10) return;
  const g = { rival, cabraColor, result, reason: 'navegador', moves: game.history({ verbose: true }).map((m) => m.lan).join(' '), opening: openings.identify(game).opening?.name || '', date: new Date().toISOString() };
  store(QKEY, [...load(QKEY, []), g]);
  flushPending();
}

function paintContribute() {
  const el = document.getElementById('contribute');
  if (!el) return;
  const sent = load(SKEY, 0);
  const pending = load(QKEY, []).length;
  el.innerHTML = `<p class="fine" style="margin:0">Games your browser plays join the global Arena <b>automatically</b>: the next hourly run validates them move by move and counts them toward the Elo and the stats.</p>` +
    `<p class="ver" style="margin:8px 0 0">Sent from here: <b>${sent}</b>${pending ? ` · ${pending} waiting for a connection` : ''}</p>`;
}
paintContribute();
flushPending();

// Pestañas del panel derecho.
document.querySelector('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  document.querySelectorAll('.tabs button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  document.querySelectorAll('.tabpanel').forEach((p) => (p.hidden = p.dataset.panel !== b.dataset.tab));
});

// Cartel de fin de partida sobre el tablero: quién ganó y por qué.
function showEnd(res, reason, ch) {
  const el = document.getElementById('banner');
  if (!el) return;
  const title = res === 'cabra' ? 'Gruff wins' : res === 'draw' ? 'Draw' : `${ch.name} wins`;
  el.className = `banner ${res === 'draw' ? 'draw' : 'mate'}`;
  el.innerHTML = `${res === 'cabra' ? `<span class="crown">${ICONS.crown}</span>` : ''}<b>${title}</b><span>${reasonEn(reason)[0].toUpperCase() + reasonEn(reason).slice(1)}</span>`;
  el.hidden = false;
  setTimeout(() => (el.hidden = true), 4000);
}

// Selector de rival (se recuerda en este navegador).
{
  const sel = $('rival');
  sel.innerHTML = '<option value="all">All, in rotation</option>' + CHALLENGERS.map((c) => `<option value="${c.id}">${c.name}</option>`).join('');
  try { sel.value = localStorage.getItem('cabra-arena-rival') || 'all'; } catch { /* sin almacenamiento */ }
  if (!sel.value || ![...sel.options].some((o) => o.value === sel.value)) sel.value = 'all';
  sel.addEventListener('change', () => {
    try { localStorage.setItem('cabra-arena-rival', sel.value); } catch { /* sin almacenamiento */ }
    log(`Next opponent: ${sel.value === 'all' ? 'all, in rotation' : CHALLENGERS.find((c) => c.id === sel.value).name}. Starts when the current game ends.`);
  });
}
