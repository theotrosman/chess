// Merges the Arena results (GitHub Actions and browsers), applies absorption and self-tuning,
// bumps Gruff's version, recomputes its Elo and stats, and updates data/*.json.
import { updateShowcase } from './showcase.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { RIVALS } from './rivals.mjs';
import { validateWebGames } from './web-games.mjs';
import { sprt, propose } from './tuning.mjs';
import { mergeParams } from '../src/ensemble.js';
import { historyText } from '../src/i18n.js';
import { Chess } from '../vendor/chess.js';

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const arena = readJson('data/arena.json', {});
arena.version ??= 0.43;
arena.core ||= 'sf19';
arena.rivals ||= {};
arena.absorbed ||= [];
arena.recent ||= [];
arena.history ||= [];
arena.stats ||= { openings: {}, games: 0, decisive: 0, plies: 0, brilliants: 0, cabraWins: 0, draws: 0, cabraLosses: 0, web: 0 };
arena.eloHistory ||= [];
arena.runs = (arena.runs || 0) + 1;
let params = readJson('data/params.json', {});
const events = [];
let newGames = 0;

// Elo CCRL 40/15 de referencia (lista de septiembre de 2026 y fines de 2025).
// Arena games are much faster, so the number is an estimate.
const ANCHORS = { sf171: 4080, stormphrax: 4070, halogen: 3895 };

// Own repertoire: what Gruff played in each opening position and how many points it scored.
const repertoire = readJson('data/repertoire.json', {});
function learnRepertoire(g) {
  if (!g.pgn || !g.cabraColor) return;
  const pts = g.result === 'cabra' ? 1 : g.result === 'draw' ? 0.5 : 0;
  const c = new Chess();
  try { c.loadPgn(g.pgn); } catch { return; }
  for (const m of c.history({ verbose: true }).slice(0, 16)) {
    if (m.color !== g.cabraColor) continue;
    const key = m.before.split(' ').slice(0, 4).join(' ');
    const e = ((repertoire[key] ||= {})[m.lan] ||= { n: 0, pts: 0 });
    e.n++;
    e.pts += pts;
  }
}

// The first time, the repertoire is built from the recent games already stored.
if (!Object.keys(repertoire).length) for (const g of arena.recent || []) if (g.rival !== 'mutant') learnRepertoire(g);

function addGame(id, g, source) {
  if (id !== 'mutant') learnRepertoire(g);
  const s = (arena.rivals[id] ||= { name: RIVALS[id]?.name || id, kind: RIVALS[id]?.kind || 'web', n: 0, w: 0, d: 0, l: 0 });
  s.n++;
  if (g.result === 'rival') s.w++; else if (g.result === 'draw') s.d++; else s.l++;
  s.last = g.date;
  const st = arena.stats;
  st.games++;
  st.plies += g.plies || 0;
  st.brilliants += g.brilliants || 0;
  if (g.result === 'cabra') st.cabraWins++; else if (g.result === 'draw') st.draws++; else st.cabraLosses++;
  if (g.result !== 'draw') st.decisive++;
  if (source === 'web') st.web++;
  if (source === 'local') st.local = (st.local || 0) + 1;
  // Performance by color.
  st.byColor ||= { w: { n: 0, points: 0 }, b: { n: 0, points: 0 } };
  if (g.cabraColor) {
    const bc = st.byColor[g.cabraColor];
    bc.n++;
    bc.points += g.result === 'cabra' ? 1 : g.result === 'draw' ? 0.5 : 0;
  }
  // Game length (in full moves), in buckets of 20.
  st.lengths ||= {};
  const bucket = Math.min(100, Math.floor((g.plies || 0) / 40) * 20);
  st.lengths[bucket] = (st.lengths[bucket] || 0) + 1;
  // Does Pressure induce mistakes?
  st.pressure ||= { pN: 0, pErr: 0, nN: 0, nErr: 0 };
  if (g.probe) for (const k of ['pN', 'pErr', 'nN', 'nErr']) st.pressure[k] += g.probe[k] || 0;
  const fam = (g.opening || 'Desconocida').split(':')[0].trim();
  const o = (st.openings[fam] ||= { n: 0, points: 0, score: 0 });
  o.n++;
  o.points += g.result === 'cabra' ? 1 : g.result === 'draw' ? 0.5 : 0;
  o.score = +(o.points / o.n).toFixed(3);
  arena.recent.unshift({ rival: id, source, ...g });
  newGames++;
}

// Parameter tuning (SPRT + Bayesian): the candidate under test and what was already tried.
const tuning = readJson('data/tuning.json', {});
tuning.w ??= 0; tuning.d ??= 0; tuning.l ??= 0; tuning.history ||= [];

// 1. Resultados de GitHub Actions.
const dir = process.argv[2] || 'results';
const files = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.json')) : [];
for (const f of files) {
  const r = readJson(path.join(dir, String(f)), null);
  if (!r?.rival || !RIVALS[r.rival]) continue;
  if (r.rival === 'mutant') {
    // Self-tuning with SPRT: the candidate accumulates games across many runs.
    const same = (a, b) => JSON.stringify(mergeParams(a || {})) === JSON.stringify(mergeParams(b || {}));
    if (!tuning.candidate && r.params) tuning.candidate = r.params;
    for (const g of r.games) {
      addGame('mutant', g, 'actions');
      if (!r.params || !same(r.params, tuning.candidate)) continue; // de un candidato anterior
      if (g.result === 'rival') tuning.w++; else if (g.result === 'draw') tuning.d++; else tuning.l++;
    }
    continue;
  }
  for (const g of r.games) addGame(r.rival, g, 'actions');
}

// 1b. Is the candidate better? SPRT with H0: +0 Elo vs H1: +10 Elo (5% errors).
{
  const base = mergeParams(params);
  const t = sprt({ wins: tuning.w, draws: tuning.d, losses: tuning.l }, 0, 10);
  tuning.sprt = t;
  const n = tuning.w + tuning.d + tuning.l;
  const score = n ? (tuning.w + tuning.d / 2) / n : 0.5;
  const finish = (verdict) => {
    tuning.history.push({ params: tuning.candidate, n, score: +score.toFixed(3), llr: t.llr, verdict, date: new Date().toISOString() });
    tuning.history = tuning.history.slice(-200);
    const next = propose(verdict === 'acepta' ? mergeParams(tuning.candidate) : base, tuning.history);
    tuning.candidate = next.params;
    tuning.proposal = { mean: next.mean, std: next.std, ucb: next.ucb };
    tuning.w = 0; tuning.d = 0; tuning.l = 0;
  };
  if (tuning.candidate && t.verdict === 'acepta') {
    params = tuning.candidate;
    events.push({ text: `Self-tuning: SPRT accepted the candidate (${tuning.w}-${tuning.d}-${tuning.l}, LLR ${t.llr}); Gruff adopts its parameters.`, bump: 0.01 });
    finish('acepta');
  } else if (tuning.candidate && (t.verdict === 'rechaza' || n >= 400)) {
    arena.history.unshift({ date: new Date().toISOString(), text: `Self-tuning: SPRT rejected the candidate (${tuning.w}-${tuning.d}-${tuning.l}, LLR ${t.llr}). The Bayesian model proposes another.` });
    finish('rechaza');
  } else if (!tuning.candidate) {
    finish('inicio');
  }
}

// 2. Games sent by browsers ("[arena]" issues), already validated move by move.
const web = readJson(process.argv[3] || 'web-games.json', { games: [] });
const webGames = Array.isArray(web) ? web : web.games || [];
const accepted = await validateWebGames(webGames);
// Volunteer computers run the same native engines: they count together with GitHub Actions.
for (const item of accepted) item.source === 'local' ? addGame(item.rival, item, 'local') : addGame(`web-${item.rival}`, item, 'web');
if (web.cursor) arena.webCursor = web.cursor; // next time it reads from here
if (webGames.length) console.log(`Navegadores: ${accepted.length} de ${webGames.length} partidas válidas.`);

// 2b. Error book: what it learned from its losses (scripts/learn-errors.mjs).
{
  const fresh = readJson(process.argv[4] || 'errors-new.json', []);
  const book = readJson('data/errors.json', {});
  let added = 0;
  for (const e of fresh) {
    const entry = (book[e.epd] ||= { bad: {}, best: e.best, depth: 0, rival: e.rival, first: e.date });
    if (!entry.bad[e.bad]) added++;
    const b = (entry.bad[e.bad] ||= { loss: 0, n: 0, san: e.badSan });
    b.loss = Math.max(b.loss, e.loss);
    b.n++;
    if (e.depth >= entry.depth) { entry.best = e.best; entry.depth = e.depth; }
    entry.last = e.date;
  }
  // Size cap: the most expensive errors are kept.
  const keys = Object.keys(book);
  if (keys.length > 5000) {
    keys.sort((a, b) => Math.max(...Object.values(book[b].bad).map((x) => x.loss)) - Math.max(...Object.values(book[a].bad).map((x) => x.loss)));
    for (const k of keys.slice(5000)) delete book[k];
  }
  fs.writeFileSync('data/errors.json', JSON.stringify(book));
  arena.learnedErrors = Object.keys(book).length;
  if (added) events.push({ text: `Learned from its losses: ${added} move${added > 1 ? 's' : ''} it will never repeat (${arena.learnedErrors} in its error book).`, bump: 0.01 });
}

// 3. Absorption once the sample is large enough.
for (const [id, s] of Object.entries(arena.rivals)) {
  const base = id.replace(/^web-/, '');
  if (!RIVALS[base] || base === 'mutant') continue;
  const score = s.n ? (s.w + s.d / 2) / s.n : 0;
  const isEngine = RIVALS[base].kind === 'engine';
  // SPRT: is the opponent at least 15 Elo stronger than Gruff? (H0: equal; 5% errors)
  const t = sprt({ wins: s.w, draws: s.d, losses: s.l }, 0, 15);
  const beats = t.verdict === 'acepta';
  s.sprt = t;
  s.progress = t.verdict === 'rechaza' ? `SPRT: not stronger (LLR ${t.llr})` : `SPRT: LLR ${t.llr} (absorbs at +${t.upper}, rejects at ${t.lower}) · ${s.n} games, ${Math.round(score * 100)}%`;
  if (!arena.absorbed.includes(base) && beats) {
    arena.absorbed.push(base);
    events.push({ text: isEngine
      ? `${RIVALS[base].name} beats it (${Math.round(score * 100)}% in ${s.n}): becomes an engine candidate.`
      : `${RIVALS[base].name} is absorbed (${Math.round(score * 100)}% in ${s.n}).`, bump: 0.01 });
  }
}
const engines = arena.absorbed.filter((id) => RIVALS[id]?.kind === 'engine');
if (engines.length) {
  const sc = (id) => { const s = arena.rivals[id]; return (s.w + s.d / 2) / s.n; };
  const best = engines.sort((a, b) => sc(b) - sc(a))[0];
  if (best !== arena.core) {
    events.push({ text: `Gruff shapeshifts: its engine changes from ${RIVALS[arena.core]?.name || arena.core} to ${RIVALS[best].name}.`, bump: 0.05 });
    arena.core = best;
  }
}

// 4. Experience: every 200 games adds knowledge (opening stats used by its repertoire).
const before = Math.floor((arena.stats.games - newGames) / 200);
const after = Math.floor(arena.stats.games / 200);
if (after > before) events.push({ text: `Experience: ${arena.stats.games} games analyzed; repertoire updated with what works best.`, bump: 0.01 * (after - before) });

// 5. Elo de rendimiento anclado a CCRL.
let pts = 0, n = 0, anchorSum = 0;
for (const [id, a] of Object.entries(ANCHORS)) {
  const s = arena.rivals[id];
  if (!s?.n) continue;
  pts += s.l + s.d / 2; // Gruff's points
  n += s.n;
  anchorSum += a * s.n;
}
if (n) {
  const S = Math.min(0.98, Math.max(0.02, pts / n));
  const A = anchorSum / n;
  const elo = A + 400 * Math.log10(S / (1 - S));
  const se = Math.sqrt(S * (1 - S) / n);
  const ci = 1.96 * se * 400 / (Math.LN10 * S * (1 - S));
  arena.elo = { value: Math.round(elo), ci: Math.round(ci), games: n, anchors: ANCHORS };
  arena.eloHistory.push({ date: new Date().toISOString(), value: Math.round(elo), games: n });
  arena.eloHistory = arena.eloHistory.slice(-300);
}

// 5b. Two-proportion test: does the opponent err more after a pressure move?
{
  const p = arena.stats.pressure;
  if (p && p.pN >= 10 && p.nN >= 10) {
    const p1 = p.pErr / p.pN;
    const p2 = p.nErr / p.nN;
    const pool = (p.pErr + p.nErr) / (p.pN + p.nN);
    const se = Math.sqrt(pool * (1 - pool) * (1 / p.pN + 1 / p.nN));
    const z = se ? (p1 - p2) / se : 0;
    // One-sided p-value using the Abramowitz and Stegun approximation.
    const phi = (x) => { const t = 1 / (1 + 0.2316419 * Math.abs(x)); const d = 0.3989423 * Math.exp(-x * x / 2); const q = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - q : q; };
    p.rateP = +p1.toFixed(4);
    p.rateN = +p2.toFixed(4);
    p.lift = p2 ? +(p1 / p2).toFixed(2) : null;
    p.z = +z.toFixed(2);
    p.pValue = +(1 - phi(z)).toFixed(4);
  }
}

// 6. Version: everything it absorbs or learns bumps it.
for (const e of events) {
  arena.version = +(arena.version + e.bump).toFixed(2);
  arena.history.unshift({ date: new Date().toISOString(), text: e.text, version: arena.version });
}
arena.history = arena.history.slice(0, 80);
arena.recent = arena.recent.slice(0, 150);
arena.updated = new Date().toISOString();
arena.totalGames = Object.values(arena.rivals).reduce((a, s) => a + s.n, 0);

// CHANGELOG.md: the automatic section lists what Gruff learned on its own in the Arena.
try {
  const ch = fs.readFileSync('CHANGELOG.md', 'utf8');
  const a0 = ch.indexOf('<!-- auto:inicio -->');
  const a1 = ch.indexOf('<!-- auto:fin -->');
  if (a0 >= 0 && a1 > a0) {
    const items = arena.history.filter((h) => h.version != null && !h.manual).map((h) => `- **v${h.version.toFixed(2)}** (${h.date.slice(0, 10)}): ${historyText(h.text)}`);
    const body = items.length ? items.join('\n') : '- Nothing yet: no opponent has proven stronger and the mutant has not improved it.';
    const stamp = `_Updated ${arena.updated.slice(0, 16).replace('T', ' ')} UTC · ${arena.totalGames} games · Elo ${arena.elo ? `${arena.elo.value} ± ${arena.elo.ci}` : '—'}_`;
    fs.writeFileSync('CHANGELOG.md', `${ch.slice(0, a0 + 20)}\n${stamp}\n\n${body}\n${ch.slice(a1)}`);
  }
} catch { /* sin CHANGELOG */ }

// The README version also updates itself.
try {
  const rd = fs.readFileSync('README.md', 'utf8');
  fs.writeFileSync('README.md', rd.replace(/\*\*(?:Versión actual|Current version): v[\d.]+\*\*/, `**Current version: v${arena.version.toFixed(2)}**`));
} catch { /* sin README */ }

fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/arena.json', JSON.stringify(arena, null, 1));
// Gruff TV / Live feed: keep the most interesting games ever played.
updateShowcase(arena.recent || []);
fs.writeFileSync('data/params.json', JSON.stringify(params, null, 1));
fs.writeFileSync('data/tuning.json', JSON.stringify(tuning, null, 1));
fs.writeFileSync('data/repertoire.json', JSON.stringify(repertoire));
arena.repertoirePositions = Object.keys(repertoire).length;
console.log(`Gruff v${arena.version.toFixed(2)} · ${newGames} new games · Elo ${arena.elo?.value ?? '—'} ± ${arena.elo?.ci ?? '—'}`);
for (const e of events) console.log(`  ${e.text}`);
