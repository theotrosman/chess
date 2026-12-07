// Gráficos SVG de la Arena para el README (se regeneran en cada corrida de GitHub Actions).
// Mismo diseño que la página: papel, tinta negra, bordes duros y sombra corrida.
import fs from 'node:fs';
import { rivalName } from '../src/i18n.js';

const a = JSON.parse(fs.readFileSync('data/arena.json', 'utf8'));
fs.mkdirSync('docs/img', { recursive: true });
const C = { paper: '#f8f1e0', paperLo: '#e4d7b9', ink: '#16130e', muted: '#5c5244', win: '#2f6a3d', draw: '#c9b98f', loss: '#c4381c', accent: '#27508f', mustard: '#e2a72e', line: '#d6c7a3' };
const HEAD = "Futura, 'Futura PT', 'Century Gothic', 'Avenir Next', sans-serif";
const BODY = "'American Typewriter', 'Courier Prime', 'Courier New', monospace";
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const P = 22; // margen interior
const svg = (w, h, body, title) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w + P * 2 + 6} ${h + P * 2 + 6}" width="${w + P * 2 + 6}" height="${h + P * 2 + 6}" font-family="${BODY}">
<title>${esc(title)}</title><rect x="6" y="6" width="${w + P * 2}" height="${h + P * 2}" fill="${C.ink}"/><rect x="1" y="1" width="${w + P * 2}" height="${h + P * 2}" fill="${C.paper}" stroke="${C.ink}" stroke-width="2"/><g transform="translate(${P + 1},${P + 1})">${body}</g></svg>\n`;
const title = (t) => `<text x="0" y="20" font-family="${HEAD}" font-size="19" font-weight="700" letter-spacing="1.5" fill="${C.ink}">${esc(t.toUpperCase())}</text>`;
const sub = (t, y = 40) => `<text x="0" y="${y}" font-size="12" fill="${C.muted}">${esc(t)}</text>`;
const bar = (x, y, w, h, fill) => (w > 0 ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${C.ink}" stroke-width="1.2"/>` : '');

// 1. Resultados por rival (desde Gruff).
{
  const rows = Object.entries(a.rivals || {}).filter(([, s]) => s.n).sort((x, y) => y[1].n - x[1].n);
  const W = 820, rowH = 26, top = 54, left = 210, barW = 380;
  const H = top + rows.length * rowH + 34;
  let b = title('Gruff vs every opponent') + sub(`green: Gruff won · sand: draw · red: opponent won (${a.totalGames || 0} games)`);
  rows.forEach(([id, s], i) => {
    const y = top + i * rowH;
    const wW = (s.l / s.n) * barW, dW = (s.d / s.n) * barW, lW = (s.w / s.n) * barW;
    b += `<text x="${left - 10}" y="${y + 15}" font-size="12.5" text-anchor="end" fill="${C.ink}">${esc(rivalName(s.name, id))}</text>`;
    b += bar(left, y + 3, wW, 18, C.win) + bar(left + wW, y + 3, dW, 18, C.draw) + bar(left + wW + dW, y + 3, lW, 18, C.loss);
    b += `<text x="${left + barW + 10}" y="${y + 16}" font-size="12" fill="${C.ink}">+${s.l} =${s.d} −${s.w}</text>`;
  });
  const ly = H - 8;
  b += bar(left, ly - 11, 12, 12, C.win) + `<text x="${left + 18}" y="${ly}" font-size="12" fill="${C.ink}">Gruff won</text>`;
  b += bar(left + 110, ly - 11, 12, 12, C.draw) + `<text x="${left + 128}" y="${ly}" font-size="12" fill="${C.ink}">draw</text>`;
  b += bar(left + 190, ly - 11, 12, 12, C.loss) + `<text x="${left + 208}" y="${ly}" font-size="12" fill="${C.ink}">opponent won</text>`;
  fs.writeFileSync('docs/img/results.svg', svg(W, H, b, 'Gruff results by opponent'));
}

// 2. Elo estimado a lo largo del tiempo.
{
  const hs = a.eloHistory || [];
  const W = 760, H = 260, L = 60, R = 20, T = 44, B = 36;
  let b = title("Gruff's estimated Elo");
  if (hs.length >= 1) {
    const vals = hs.map((h) => h.value);
    const lo = Math.min(...vals) - 40, hi = Math.max(...vals) + 40;
    const x = (i) => L + (hs.length === 1 ? (W - L - R) / 2 : (i / (hs.length - 1)) * (W - L - R));
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    for (let k = 0; k <= 4; k++) {
      const v = lo + ((hi - lo) * k) / 4;
      b += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${C.line}" stroke-width="1"/><text x="${L - 8}" y="${y(v) + 4}" font-size="11" text-anchor="end" fill="${C.muted}">${Math.round(v)}</text>`;
    }
    b += `<polyline fill="none" stroke="${C.ink}" stroke-width="3" stroke-linejoin="round" points="${hs.map((h, i) => `${x(i)},${y(h.value)}`).join(' ')}"/>`;
    const last = hs.at(-1);
    b += `<circle cx="${x(hs.length - 1)}" cy="${y(last.value)}" r="6" fill="${C.mustard}" stroke="${C.ink}" stroke-width="2"/>`;
    b += `<text x="0" y="${H - 6}" font-size="11.5" fill="${C.ink}">Now: ${a.elo?.value} ± ${a.elo?.ci} (95% CI, ${a.elo?.games} games against opponents with a known CCRL Elo)</text>`;
  } else b += sub('No games against opponents with a known Elo yet.', 60);
  fs.writeFileSync('docs/img/elo.svg', svg(W, H, b, "Gruff's estimated Elo"));
}

// 3. Aperturas: dónde le va mejor (las usa su repertorio).
{
  const rows = Object.entries(a.stats?.openings || {}).filter(([, o]) => o.n >= 2).sort((x, y) => y[1].n - x[1].n).slice(0, 12);
  const W = 760, rowH = 24, top = 54, left = 250, barW = 360;
  const H = top + Math.max(1, rows.length) * rowH + 8;
  let b = title("Gruff's score by opening") + sub('the most-played openings; the dashed line marks 50%');
  rows.forEach(([name, o], i) => {
    const y = top + i * rowH;
    b += `<text x="${left - 10}" y="${y + 15}" font-size="12.5" text-anchor="end" fill="${C.ink}">${esc(name.slice(0, 32))}</text>`;
    b += `<rect x="${left}" y="${y + 4}" width="${barW}" height="16" fill="${C.paperLo}" stroke="${C.ink}" stroke-width="1.2"/>` + bar(left, y + 4, o.score * barW, 16, o.score >= 0.5 ? C.win : C.loss);
    b += `<text x="${left + barW + 10}" y="${y + 16}" font-size="12" fill="${C.ink}">${Math.round(o.score * 100)}% · ${o.n}</text>`;
  });
  b += `<line x1="${left + barW / 2}" x2="${left + barW / 2}" y1="${top}" y2="${H - 4}" stroke="${C.ink}" stroke-width="1.5" stroke-dasharray="4 3"/>`;
  fs.writeFileSync('docs/img/openings.svg', svg(W, H, b, 'Score by opening'));
}

// 4. Resumen en números.
{
  const st = a.stats || {};
  const n = st.games || 0;
  const pts = (st.cabraWins || 0) + (st.draws || 0) / 2;
  const kpis = [
    [`v${(a.version ?? 0.43).toFixed(2)}`, 'version'],
    [a.elo ? `${a.elo.value}` : '—', a.elo ? `Elo (± ${a.elo.ci})` : 'Elo (needs games)'],
    [`${n.toLocaleString('en-US')}`, 'games'],
    [n ? `${Math.round((pts / n) * 100)}%` : '—', 'score'],
    [`${st.cabraWins || 0}–${st.cabraLosses || 0}`, 'wins–losses'],
    [n ? ((st.brilliants || 0) / n).toFixed(2) : '—', 'brilliants / game'],
  ];
  const W = 760, H = 74, w = W / kpis.length;
  let b = '';
  kpis.forEach(([v, l], i) => {
    const x = i * w + w / 2;
    if (i) b += `<line x1="${i * w}" x2="${i * w}" y1="4" y2="${H - 4}" stroke="${C.ink}" stroke-width="1.5"/>`;
    b += `<text x="${x}" y="36" font-family="${HEAD}" font-size="26" font-weight="700" text-anchor="middle" fill="${i === 1 ? C.loss : C.ink}">${esc(v)}</text>`;
    b += `<text x="${x}" y="62" font-size="12" text-anchor="middle" fill="${C.muted}">${esc(l)}</text>`;
  });
  fs.writeFileSync('docs/img/summary.svg', svg(W, H, b, 'Gruff in numbers'));
}

// 5. ¿La Presión provoca errores?
{
  const p = a.stats?.pressure || {};
  const W = 760, H = 196, L = 220, barW = 400;
  let b = title('Does Pressure make opponents blunder?');
  if (p.pN >= 10 && p.nN >= 10) {
    const rows = [['After a pressure move', p.rateP, p.pN], ['After a normal move', p.rateN, p.nN]];
    const max = Math.max(p.rateP, p.rateN, 0.01) * 1.25;
    rows.forEach(([label, r, nn], i) => {
      const y = 46 + i * 46;
      const se = Math.sqrt(r * (1 - r) / nn) * 1.96;
      b += `<text x="${L - 10}" y="${y + 18}" font-size="12.5" text-anchor="end" fill="${C.ink}">${label}</text>`;
      b += bar(L, y, (r / max) * barW, 26, i ? C.draw : C.loss);
      b += `<line x1="${L + ((r - se) / max) * barW}" x2="${L + ((r + se) / max) * barW}" y1="${y + 13}" y2="${y + 13}" stroke="${C.ink}" stroke-width="2"/>`;
      b += `<text x="${L + ((r + se) / max) * barW + 10}" y="${y + 18}" font-size="12" fill="${C.ink}">${(r * 100).toFixed(1)}% of ${nn.toLocaleString('en-US')}</text>`;
    });
    const verdict = p.pValue < 0.05 ? `Yes: ${p.lift}× more blunders (p ${p.pValue < 0.0001 ? '< 0.0001' : `= ${p.pValue}`}).` : `Not significant yet (p = ${p.pValue}; needs p < 0.05).`;
    b += `<text x="0" y="158" font-family="${HEAD}" font-size="15" font-weight="700" fill="${C.ink}">${esc(verdict)}</text>`;
    b += `<text x="0" y="180" font-size="11" fill="${C.muted}">Blunder: Gruff's evaluation rises 60 cp or more after the opponent's reply. One-sided two-proportion z-test; bars with 95% CI.</text>`;
  } else b += sub('Collecting data: at least 10 moves of each kind are needed.', 60);
  fs.writeFileSync('docs/img/pressure.svg', svg(W, H, b, 'The Pressure effect'));
}
console.log('Charts updated in docs/img/.');
