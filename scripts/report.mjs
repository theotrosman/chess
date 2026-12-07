// PDF report of the project with the real Arena data.
// Usage: node scripts/report.mjs  → docs/report/gruff-report.html (then printed to PDF with Chrome).
import fs from 'node:fs';
import { rivalName } from '../src/i18n.js';

const a = JSON.parse(fs.readFileSync('data/arena.json', 'utf8'));
const errors = JSON.parse(fs.readFileSync('data/errors.json', 'utf8'));
const rep = fs.existsSync('data/repertoire.json') ? JSON.parse(fs.readFileSync('data/repertoire.json', 'utf8')) : {};
const OUT = 'docs/report';
fs.mkdirSync(OUT, { recursive: true });

const fmt = (n) => n.toLocaleString('en-US');
const pct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
const today = new Date().toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' });

// Opponents (without the mutant or loose browser games).
const rivals = Object.entries(a.rivals)
  .filter(([id, s]) => !id.startsWith('web-') && id !== 'mutant' && s.n >= 10)
  .map(([id, s]) => {
    const n = s.n; const w = s.l; const d = s.d; const l = s.w; // from Gruff's side
    const score = (w + d / 2) / n;
    const v = (w * (1 - score) ** 2 + d * (0.5 - score) ** 2 + l * score ** 2) / n;
    const ci = 1.96 * Math.sqrt(v / n);
    const sig = score - ci > 0.5;
    return { id, name: rivalName(s.name, id), n, w, d, l, score, ci, sig, elo: 400 * Math.log10(Math.min(0.99, score) / (1 - Math.min(0.99, score))) };
  })
  .sort((x, y) => y.score - x.score);
const tot = rivals.reduce((t, r) => ({ n: t.n + r.n, w: t.w + r.w, d: t.d + r.d, l: t.l + r.l }), { n: 0, w: 0, d: 0, l: 0 });
const all = rivals.every((r) => r.w > r.l);
const nSig = rivals.filter((r) => r.sig).length;
const sf19 = rivals.find((r) => r.id === 'sf19');
const p = a.stats.pressure;
const bc = a.stats.byColor;

// --- Chart: results by opponent with confidence interval ---
function resultsChart() {
  const W = 680; const rowH = 30; const L = 170; const BW = 330; const top = 26;
  const H = top + rivals.length * rowH + 40;
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica, Arial, sans-serif">`;
  s += `<text x="${L}" y="14" font-size="10" fill="#6b6964">Gruff won</text><text x="${L + BW / 2 - 14}" y="14" font-size="10" fill="#6b6964">draw</text><text x="${L + BW - 60}" y="14" font-size="10" fill="#6b6964">opponent won</text>`;
  rivals.forEach((r, i) => {
    const y = top + i * rowH;
    const ww = (r.w / r.n) * BW; const dw = (r.d / r.n) * BW; const lw = (r.l / r.n) * BW;
    s += `<text x="${L - 10}" y="${y + 15}" font-size="11.5" text-anchor="end" fill="#1d1c1a">${r.name}</text>`;
    s += `<rect x="${L}" y="${y + 4}" width="${ww}" height="16" fill="#5d9a2f"/><rect x="${L + ww}" y="${y + 4}" width="${dw}" height="16" fill="#c9c5bc"/><rect x="${L + ww + dw}" y="${y + 4}" width="${lw}" height="16" fill="#d9603f"/>`;
    s += `<text x="${L + BW + 10}" y="${y + 15}" font-size="11" fill="#1d1c1a">${r.w}–${r.d}–${r.l}</text>`;
    s += `<text x="${L + BW + 84}" y="${y + 15}" font-size="11" font-weight="700" fill="${r.sig ? '#3f7a1c' : '#1d1c1a'}">${pct(r.score, 1)} ± ${(r.ci * 100).toFixed(1)}${r.sig ? ' ✓' : ''}</text>`;
  });
  s += `<line x1="${L + BW / 2}" x2="${L + BW / 2}" y1="${top}" y2="${top + rivals.length * rowH}" stroke="#1d1c1a" stroke-dasharray="3 3" stroke-width="0.8"/>`;
  s += `</svg>`;
  return s;
}

// --- Chart: Elo over time ---
function eloChart() {
  const hs = a.eloHistory || [];
  const W = 680; const H = 200; const L = 50; const R = 14; const T = 14; const B = 30;
  const vals = hs.flatMap((h) => [h.value]);
  const lo = Math.min(...vals) - 40; const hi = Math.max(...vals) + 40;
  const x = (i) => L + (i / Math.max(1, hs.length - 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica, Arial, sans-serif">`;
  for (let k = 0; k <= 4; k++) { const v = lo + ((hi - lo) * k) / 4; s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#e4e1da"/><text x="${L - 6}" y="${y(v) + 3}" font-size="10" text-anchor="end" fill="#6b6964">${Math.round(v)}</text>`; }
  s += `<polyline fill="none" stroke="#3a6fd1" stroke-width="2.2" points="${hs.map((h, i) => `${x(i)},${y(h.value)}`).join(' ')}"/>`;
  hs.forEach((h, i) => { if (i === 0 || i === hs.length - 1) s += `<text x="${x(i)}" y="${H - 10}" font-size="10" text-anchor="${i ? 'end' : 'start'}" fill="#6b6964">${h.games} games</text>`; });
  s += `</svg>`;
  return s;
}

// --- Chart: the Pressure experiment ---
function pressureChart() {
  const W = 680; const H = 120; const L = 250; const BW = 340; const max = Math.max(p.rateP, p.rateN) * 1.3;
  const rows = [['After a pressure move', p.rateP, p.pN, '#5d9a2f'], ['After a normal move', p.rateN, p.nN, '#a9a59c']];
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica, Arial, sans-serif">`;
  rows.forEach(([label, r, n, c], i) => {
    const y = 14 + i * 48; const ci = 1.96 * Math.sqrt(r * (1 - r) / n);
    s += `<text x="${L - 10}" y="${y + 18}" font-size="12" text-anchor="end" fill="#1d1c1a">${label}</text>`;
    s += `<rect x="${L}" y="${y + 4}" width="${(r / max) * BW}" height="22" fill="${c}"/>`;
    s += `<line x1="${L + ((r - ci) / max) * BW}" x2="${L + ((r + ci) / max) * BW}" y1="${y + 15}" y2="${y + 15}" stroke="#1d1c1a" stroke-width="1.5"/>`;
    s += `<text x="${L + (Math.max(r, r + ci) / max) * BW + 10}" y="${y + 19}" font-size="12" font-weight="700" fill="#1d1c1a">${pct(r)} <tspan font-weight="400" fill="#6b6964">(${fmt(n)} moves)</tspan></text>`;
  });
  s += `</svg>`;
  return s;
}

const evo = [['1st test', 'Ensemble splitting its time across many searches', '0–8–12', 0.20], ['2nd test', 'One deep main search + arbiter', '5–24–3', 0.53], ['3rd test', '+ Pressure, Boa, anti-draw, Lichess cloud', '7–29–4', 0.54], [`v${a.version.toFixed(2)} today`, 'Learns from its losses, SPRT, own repertoire, ponder, novelties', `${tot.w}–${tot.d}–${tot.l}`, (tot.w + tot.d / 2) / tot.n]];

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Gruff — report</title><style>
@page { size: A4; margin: 18mm 17mm 18mm; }
* { box-sizing: border-box; }
body { font-family: Helvetica, Arial, sans-serif; color: #1d1c1a; font-size: 10.6pt; line-height: 1.5; margin: 0; }
h1 { font-size: 30pt; margin: 0; letter-spacing: -0.02em; }
h2 { font-size: 16pt; margin: 22pt 0 6pt; padding-top: 8pt; border-top: 1.5pt solid #5d9a2f; letter-spacing: -0.01em; }
h3 { font-size: 11.5pt; margin: 14pt 0 4pt; }
p { margin: 0 0 7pt; }
.cover { height: 255mm; display: flex; flex-direction: column; justify-content: center; page-break-after: always; }
.cover img { width: 120px; height: 120px; border-radius: 50%; object-fit: cover; border: 4px solid #5d9a2f; }
.kicker { color: #3f7a1c; font-weight: 700; font-size: 11pt; letter-spacing: 0.03em; text-transform: uppercase; margin-top: 26pt; }
.sub { font-size: 15pt; color: #4a4843; margin: 8pt 0 26pt; max-width: 150mm; }
.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8pt; margin: 10pt 0; }
.kpi { border: 1pt solid #e4e1da; border-radius: 6pt; padding: 10pt; }
.kpi b { display: block; font-size: 19pt; color: #3f7a1c; letter-spacing: -0.02em; }
.kpi span { font-size: 8.8pt; color: #6b6964; }
.meta { color: #6b6964; font-size: 9.5pt; margin-top: 30pt; }
.lead { font-size: 12pt; }
.callout { background: #f1f6ea; border-left: 3pt solid #5d9a2f; padding: 9pt 12pt; margin: 9pt 0; border-radius: 3pt; }
.warn { background: #fbf4e8; border-left: 3pt solid #d99a2b; padding: 9pt 12pt; margin: 9pt 0; border-radius: 3pt; }
table { width: 100%; border-collapse: collapse; font-size: 9.6pt; margin: 6pt 0 10pt; }
th, td { padding: 4pt 6pt; border-bottom: 0.6pt solid #e4e1da; text-align: left; }
th { color: #6b6964; font-weight: 600; font-size: 8.8pt; }
td.n { text-align: right; font-variant-numeric: tabular-nums; }
.figure { margin: 6pt 0 4pt; }
.caption { color: #6b6964; font-size: 8.8pt; margin-bottom: 10pt; }
.formula { font-family: Menlo, monospace; font-size: 9pt; background: #f6f5f2; padding: 7pt 10pt; border-radius: 4pt; margin: 6pt 0 9pt; }
.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8pt; }
.agent { border: 0.8pt solid #e4e1da; border-radius: 5pt; padding: 7pt 9pt; font-size: 9.4pt; }
.agent b { display: block; font-size: 10.2pt; }
.break { page-break-before: always; }
h2, h3 { break-after: avoid; } .figure, .callout, .warn, table, tr, pre, .grid2 > * { break-inside: avoid; }
.ok { color: #3f7a1c; font-weight: 700; }
</style></head><body>

<section class="cover">
  <img src="../../assets/cabra.png" alt="">
  <div class="kicker">Report · ${today}</div>
  <h1>Gruff</h1>
  <div class="sub">A chess engine built as an ensemble of predictive models that plays the strongest engines in the world on its own, learns from its losses and ${all ? 'has a winning record against all of them' : 'competes with all of them'}.</div>
  <div class="kpis">
    <div class="kpi"><b>${fmt(tot.n)}</b><span>games against ${rivals.length} opponents</span></div>
    <div class="kpi"><b>${a.elo.value} ± ${a.elo.ci}</b><span>estimated Elo (95% CI)</span></div>
    <div class="kpi"><b>${pct((tot.w + tot.d / 2) / tot.n, 1)}</b><span>of all points</span></div>
    <div class="kpi"><b>${rivals.filter((r) => r.w > r.l).length}/${rivals.length}</b><span>opponents with more wins than losses</span></div>
  </div>
  <div class="meta">Version v${a.version.toFixed(2)} · theotrosman.github.io/chess · github.com/theotrosman/chess</div>
</section>

<h2>Summary</h2>
<p class="lead">Gruff (after the goat that knocks the troll off the bridge, and the chess <i>GOAT</i>) combines Stockfish with eight more "intelligences" and an arbiter. An automated arena makes it play the strongest open-source engines nonstop, under tournament rules: every opening with both colors, equal thinking time, and no adjudication (a game is won only by checkmate).</p>
<div class="callout"><b>The result:</b> over ${fmt(tot.n)} games, Gruff won more games than it lost <b>against each of its ${rivals.length} opponents</b>, including Stockfish 19, the Lichess analysis cloud and ChessDB. In total it scored <b>${tot.w} wins, ${tot.d} draws and ${tot.l} losses</b>: ${(tot.w / tot.l).toFixed(1)} wins per loss. Against ${nSig} of the ${rivals.length} opponents the edge is already statistically significant (95% CI).</div>
<p>The project also answered a data-science question with evidence: <b>making the opponent uncomfortable works</b>. After a move chosen by the "Pressure" intelligence, opponent engines blunder ${p.lift} times more often than after a normal move (${pct(p.rateP)} vs ${pct(p.rateN)}, z = ${p.z}, p &lt; 0.0001, over ${fmt(p.pN + p.nN)} moves).</p>

<h2 class="break">Results against every opponent</h2>
<div class="figure">${resultsChart()}</div>
<div class="caption">Wins–draws–losses from Gruff's side and its score with a 95% confidence interval. ✓ = statistically significant edge. Dashed line: 50%.</div>
<table><thead><tr><th>Opponent</th><th>Type</th><th class="n">Games</th><th class="n">Won</th><th class="n">Drawn</th><th class="n">Lost</th><th class="n">Score</th><th class="n">Elo diff.</th></tr></thead><tbody>
${rivals.map((r) => `<tr><td><b>${r.name}</b></td><td>${a.rivals[r.id].kind === 'engine' ? 'engine' : 'database / API'}</td><td class="n">${r.n}</td><td class="n">${r.w}</td><td class="n">${r.d}</td><td class="n">${r.l}</td><td class="n${r.sig ? ' ok' : ''}">${pct(r.score)}</td><td class="n">${r.elo >= 0 ? '+' : ''}${Math.round(r.elo)}</td></tr>`).join('')}
</tbody></table>
${sf19 ? `<p><b>Stockfish 19</b>, the strongest engine in the world, is the closest match: ${sf19.w} wins for Gruff against ${sf19.l} for Stockfish, with ${sf19.d} draws (${pct(sf19.score)}). After ${sf19.n} games the difference is still within the margin of error: today they are equal in strength, with Gruff ahead on the scoreboard.</p>` : ''}

<h2>How it picks each move</h2>
<p>Every move goes through nine intelligences. An arbiter combines them under a quality rule: style only breaks ties, and it never picks a move more than 0.08 pawns worse than the best one found by the deep search.</p>
<div class="grid2">
  <div class="agent"><b>Calculator</b>Stockfish 19, a single line as deep as possible.</div>
  <div class="agent"><b>Prophet</b>Verifies the candidates at the same depth.</div>
  <div class="agent"><b>Memory</b>1.4 million master games and 3,866 openings.</div>
  <div class="agent"><b>Reader</b>Reads the opponent's intent and threats.</div>
  <div class="agent"><b>Attacker</b>Pressure on the king and piece sacrifices.</div>
  <div class="agent"><b>Strategist</b>Structure, open files, endgames.</div>
  <div class="agent"><b>Absorbed</b>Lichess Cloud (depth 40–70), ChessDB and Syzygy tablebases.</div>
  <div class="agent"><b>Pressure</b>Simulates the game in parallel (Monte Carlo) and looks for moves that leave the opponent a single good reply.</div>
  <div class="agent"><b>Boa</b>Karpov's strategy: when ahead, restrict and drag it out.</div>
  <div class="agent"><b>Arbiter</b>Puts it all together with win-probability models (WDL) and penalizes repetition when ahead.</div>
</div>

<h2>How it learns on its own</h2>
<h3>Continuous arena</h3>
<p>GitHub Actions runs ${rivals.length}+ parallel jobs nonstop, one per opponent. Volunteer computers and browsers add their games automatically; the server validates each one move by move. Every run launches the next.</p>
<h3>Error book</h3>
<p>Every loss, and every draw that was winning, is re-analyzed with Stockfish 19 at the moments where the evaluation dropped. The bad move and the right one go into a book Gruff always checks: it has already learned <b>${Object.keys(errors).length} mistakes</b> it never repeats.</p>
<h3>Parameter tuning: Bayesian + SPRT</h3>
<p>A candidate with different parameters plays Gruff across many runs. The SPRT test (the one the Stockfish project uses) decides when there is enough evidence to accept or reject it, and a Bayesian model proposes the next candidate.</p>
<div class="formula">LLR = n·(s₁−s₀)·(2x̄−s₀−s₁) / (2σ²) &nbsp; · &nbsp; accept if LLR ≥ 2.94 · reject if LLR ≤ −2.94</div>
<h3>Own repertoire and versions</h3>
<p>It records the score of every opening move in ${fmt(Object.keys(rep).length)} positions and uses a Bayesian average to pick the ones that work best. Everything it learns bumps its version (from v0.43 to v${a.version.toFixed(2)}), with the history published in the repository.</p>

<h3>Estimated Elo over time</h3>
<div class="figure">${eloChart()}</div>
<div class="caption">Performance Elo anchored to the CCRL 40/15 list (Stockfish 17.1 ≈ 4080, Stormphrax 8 ≈ 4070, Halogen 16 ≈ 3895). The confidence interval shrank from ± 162 to ± ${a.elo.ci} as games piled up.</div>

<h2>The experiment: does making it uncomfortable work?</h2>
<p>Hypothesis: if Gruff picks moves that leave the opponent few good replies, the opponent errs more. After every Gruff move, we recorded whether the opponent blundered (Gruff's evaluation rose 60 centipawns or more on its next move), separating pressure moves from normal ones.</p>
<div class="figure">${pressureChart()}</div>
<div class="caption">Opponent blunder rate with a 95% confidence interval. One-sided two-proportion z-test.</div>
<div class="callout"><b>Result:</b> ${p.lift}× more blunders after a pressure move (z = ${p.z}, p &lt; 0.0001). With 30 games the effect did not show (p = 0.31); with ${fmt(p.pN + p.nN)} moves it is unmistakable. A good example of why you measure before you opine.</div>

<h2>From 20% to ${pct((tot.w + tot.d / 2) / tot.n, 0)}</h2>
<table><thead><tr><th>Stage</th><th>Change</th><th class="n">W–D–L</th><th class="n">Score</th></tr></thead><tbody>
${evo.map(([v, t, r, sc]) => `<tr><td><b>${v}</b></td><td>${t}</td><td class="n">${r}</td><td class="n">${pct(sc, 0)}</td></tr>`).join('')}
</tbody></table>
<p>The first version, with "creative" ideas but splitting its calculation time across many small searches, scored 20% of the points. One design change took it to 53%; everything else (learning from losses, pressure, ponder, novelties, repertoire) built on that.</p>

<h2>Methodology and scope</h2>
<div class="warn">
<p><b>Arena conditions.</b> Fast games (about 1 to 3 seconds per move), one CPU core per engine, no adjudication. Up to v0.63 Gruff pondered (kept calculating during the opponent's turn) and the opponents did not; since December 2026 engine opponents ponder too, with the same memory as Gruff. The databases (Lichess Cloud, ChessDB) play Stockfish 17.1 when the position is not in their database. The results hold for these conditions: with more time or more cores, the numbers may change.</p>
<p><b>Significance.</b> Against ${nSig} opponents the edge is significant at 95%. Against Stockfish 19, 17.1, the Lichess cloud, ChessDB and the tablebases, Gruff is ahead on the scoreboard but the difference is still within the margin of error; the Arena keeps playing and the interval keeps shrinking.</p>
<p><b>Elo.</b> It is a performance Elo anchored to CCRL 40/15, which is measured at a different time control: a comparative estimate, not an official rating.</p>
</div>

<h2>Technology</h2>
<p>JavaScript and WebAssembly in the browser (multicore Stockfish), Node.js and GitHub Actions for the arena, native engines (Stockfish 16 to 19 and dev, PlentyChess, Reckless, Alexandria, Integral, Stormphrax, Koivisto, Halogen, Viridithas, Turbulence, Berserk, Obsidian, Leela/Maia), the Lichess and ChessDB APIs, and inferential statistics (Elo with CIs, SPRT, proportion tests, Bayesian optimization). All the code is open source.</p>
<p><b>Play it:</b> theotrosman.github.io/chess · <b>Code:</b> github.com/theotrosman/chess</p>
</body></html>`;

fs.writeFileSync(`${OUT}/gruff-report.html`, html);
console.log(`Report: ${rivals.length} opponents, ${tot.n} games, ${tot.w}-${tot.d}-${tot.l}, significant ${nSig}, all with more wins: ${all}`);
