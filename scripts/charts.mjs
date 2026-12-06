// Gráficos SVG de la Arena para el README (se regeneran en cada corrida de GitHub Actions).
import fs from 'node:fs';

const a = JSON.parse(fs.readFileSync('data/arena.json', 'utf8'));
fs.mkdirSync('docs/img', { recursive: true });
const C = { win: '#81b64c', draw: '#9a978f', loss: '#e0694f', ink: '#8b8b8b', line: '#d0ccc4', accent: '#6a9df0' };
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const svg = (w, h, body, title) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="-apple-system,Segoe UI,Helvetica,Arial,sans-serif">
<title>${esc(title)}</title>${body}</svg>\n`;

// 1. Resultados por rival (desde La Cabra).
{
  const rows = Object.entries(a.rivals || {}).filter(([, s]) => s.n).sort((x, y) => y[1].n - x[1].n);
  const W = 760, rowH = 26, top = 46, left = 190, barW = 440;
  const H = top + rows.length * rowH + 40;
  let b = `<text x="0" y="22" font-size="17" font-weight="700" fill="${C.ink}">La Cabra contra cada rival</text>`;
  b += `<text x="0" y="40" font-size="12" fill="${C.ink}">ganó · tablas · perdió (${a.totalGames || 0} partidas)</text>`;
  rows.forEach(([, s], i) => {
    const y = top + i * rowH;
    const wW = (s.l / s.n) * barW, dW = (s.d / s.n) * barW, lW = (s.w / s.n) * barW;
    b += `<text x="${left - 10}" y="${y + 15}" font-size="12.5" text-anchor="end" fill="${C.ink}">${esc(s.name)}</text>`;
    b += `<rect x="${left}" y="${y + 3}" width="${wW}" height="18" fill="${C.win}"/><rect x="${left + wW}" y="${y + 3}" width="${dW}" height="18" fill="${C.draw}"/><rect x="${left + wW + dW}" y="${y + 3}" width="${lW}" height="18" fill="${C.loss}"/>`;
    const score = Math.round(((s.l + s.d / 2) / s.n) * 100);
    b += `<text x="${left + barW + 10}" y="${y + 16}" font-size="12" fill="${C.ink}">${s.l}-${s.d}-${s.w} · ${score}%</text>`;
  });
  const ly = H - 14;
  b += `<rect x="${left}" y="${ly - 10}" width="12" height="12" fill="${C.win}"/><text x="${left + 18}" y="${ly}" font-size="12" fill="${C.ink}">ganó</text>`;
  b += `<rect x="${left + 70}" y="${ly - 10}" width="12" height="12" fill="${C.draw}"/><text x="${left + 88}" y="${ly}" font-size="12" fill="${C.ink}">tablas</text>`;
  b += `<rect x="${left + 150}" y="${ly - 10}" width="12" height="12" fill="${C.loss}"/><text x="${left + 168}" y="${ly}" font-size="12" fill="${C.ink}">perdió</text>`;
  fs.writeFileSync('docs/img/results.svg', svg(W, H, b, 'Resultados de La Cabra por rival'));
}

// 2. Elo estimado a lo largo del tiempo.
{
  const hs = a.eloHistory || [];
  const W = 760, H = 260, L = 60, R = 20, T = 40, B = 36;
  let b = `<text x="0" y="22" font-size="17" font-weight="700" fill="${C.ink}">Elo estimado de La Cabra</text>`;
  if (hs.length >= 1) {
    const vals = hs.map((h) => h.value);
    const lo = Math.min(...vals) - 40, hi = Math.max(...vals) + 40;
    const x = (i) => L + (hs.length === 1 ? (W - L - R) / 2 : (i / (hs.length - 1)) * (W - L - R));
    const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    for (let k = 0; k <= 4; k++) {
      const v = lo + ((hi - lo) * k) / 4;
      b += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${C.line}" stroke-width="1"/><text x="${L - 8}" y="${y(v) + 4}" font-size="11" text-anchor="end" fill="${C.ink}">${Math.round(v)}</text>`;
    }
    b += `<polyline fill="none" stroke="${C.accent}" stroke-width="2.5" points="${hs.map((h, i) => `${x(i)},${y(h.value)}`).join(' ')}"/>`;
    const last = hs.at(-1);
    b += `<circle cx="${x(hs.length - 1)}" cy="${y(last.value)}" r="4" fill="${C.accent}"/>`;
    b += `<text x="0" y="${H - 8}" font-size="11.5" fill="${C.ink}">Actual: ${a.elo?.value} ± ${a.elo?.ci} (IC 95%, ${a.elo?.games} partidas contra rivales con Elo CCRL conocido)</text>`;
  } else b += `<text x="0" y="60" font-size="13" fill="${C.ink}">Todavía no hay partidas contra rivales con Elo conocido.</text>`;
  fs.writeFileSync('docs/img/elo.svg', svg(W, H, b, 'Elo estimado de La Cabra'));
}

// 3. Aperturas: dónde le va mejor (las usa su repertorio).
{
  const rows = Object.entries(a.stats?.openings || {}).filter(([, o]) => o.n >= 2).sort((x, y) => y[1].n - x[1].n).slice(0, 12);
  const W = 760, rowH = 24, top = 46, left = 250, barW = 380;
  const H = top + Math.max(1, rows.length) * rowH + 16;
  let b = `<text x="0" y="22" font-size="17" font-weight="700" fill="${C.ink}">Puntaje de La Cabra por apertura</text>`;
  b += `<text x="0" y="40" font-size="12" fill="${C.ink}">las aperturas con más partidas; la línea marca el 50 %</text>`;
  rows.forEach(([name, o], i) => {
    const y = top + i * rowH;
    b += `<text x="${left - 10}" y="${y + 15}" font-size="12.5" text-anchor="end" fill="${C.ink}">${esc(name.slice(0, 34))}</text>`;
    b += `<rect x="${left}" y="${y + 4}" width="${barW}" height="16" fill="${C.line}" opacity="0.5"/><rect x="${left}" y="${y + 4}" width="${o.score * barW}" height="16" fill="${o.score >= 0.5 ? C.win : C.loss}"/>`;
    b += `<text x="${left + barW + 10}" y="${y + 16}" font-size="12" fill="${C.ink}">${Math.round(o.score * 100)}% · ${o.n}</text>`;
  });
  b += `<line x1="${left + barW / 2}" x2="${left + barW / 2}" y1="${top}" y2="${H - 12}" stroke="${C.ink}" stroke-dasharray="3 3"/>`;
  fs.writeFileSync('docs/img/openings.svg', svg(W, H, b, 'Puntaje por apertura'));
}
console.log('Gráficos actualizados en docs/img/.');
