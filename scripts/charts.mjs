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
  const W = 820, rowH = 26, top = 46, left = 190, barW = 400;
  const H = top + rows.length * rowH + 40;
  let b = `<text x="0" y="22" font-size="17" font-weight="700" fill="${C.ink}">La Cabra contra cada rival</text>`;
  b += `<text x="0" y="40" font-size="12" fill="${C.ink}">verde: ganó La Cabra · gris: tablas · rojo: ganó el rival (${a.totalGames || 0} partidas)</text>`;
  rows.forEach(([, s], i) => {
    const y = top + i * rowH;
    const wW = (s.l / s.n) * barW, dW = (s.d / s.n) * barW, lW = (s.w / s.n) * barW;
    b += `<text x="${left - 10}" y="${y + 15}" font-size="12.5" text-anchor="end" fill="${C.ink}">${esc(s.name)}</text>`;
    b += `<rect x="${left}" y="${y + 3}" width="${wW}" height="18" fill="${C.win}"/><rect x="${left + wW}" y="${y + 3}" width="${dW}" height="18" fill="${C.draw}"/><rect x="${left + wW + dW}" y="${y + 3}" width="${lW}" height="18" fill="${C.loss}"/>`;
    const score = Math.round(((s.l + s.d / 2) / s.n) * 100);
    b += `<text x="${left + barW + 10}" y="${y + 16}" font-size="12" fill="${C.ink}">Cabra ${s.l} · tablas ${s.d} · rival ${s.w}</text>`;
  });
  const ly = H - 14;
  b += `<rect x="${left}" y="${ly - 10}" width="12" height="12" fill="${C.win}"/><text x="${left + 18}" y="${ly}" font-size="12" fill="${C.ink}">ganó La Cabra</text>`;
  b += `<rect x="${left + 110}" y="${ly - 10}" width="12" height="12" fill="${C.draw}"/><text x="${left + 128}" y="${ly}" font-size="12" fill="${C.ink}">tablas</text>`;
  b += `<rect x="${left + 190}" y="${ly - 10}" width="12" height="12" fill="${C.loss}"/><text x="${left + 208}" y="${ly}" font-size="12" fill="${C.ink}">ganó el rival</text>`;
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
// 4. Resumen en números.
{
  const st = a.stats || {};
  const n = st.games || 0;
  const pts = (st.cabraWins || 0) + (st.draws || 0) / 2;
  const kpis = [
    [`v${(a.version ?? 0.43).toFixed(2)}`, 'versión'],
    [a.elo ? `${a.elo.value}` : '—', a.elo ? `Elo (± ${a.elo.ci})` : 'Elo (faltan partidas)'],
    [`${n}`, 'partidas'],
    [n ? `${Math.round((pts / n) * 100)}%` : '—', 'puntaje'],
    [n ? `${Math.round(((st.decisive || 0) / n) * 100)}%` : '—', 'partidas decisivas'],
    [n ? ((st.brilliants || 0) / n).toFixed(2) : '—', 'brillantes por partida'],
  ];
  const W = 760, H = 96, w = W / kpis.length;
  let b = '';
  kpis.forEach(([v, l], i) => {
    const x = i * w + w / 2;
    b += `<text x="${x}" y="44" font-size="26" font-weight="750" text-anchor="middle" fill="${C.accent}">${esc(v)}</text>`;
    b += `<text x="${x}" y="70" font-size="12" text-anchor="middle" fill="${C.ink}">${esc(l)}</text>`;
  });
  fs.writeFileSync('docs/img/summary.svg', svg(W, H, b, 'La Cabra en números'));
}

// 5. ¿La Presión provoca errores?
{
  const p = a.stats?.pressure || {};
  const W = 760, H = 220, L = 200, barW = 420;
  let b = `<text x="0" y="22" font-size="17" font-weight="700" fill="${C.ink}">¿La Presión provoca errores del rival?</text>`;
  if (p.pN >= 10 && p.nN >= 10) {
    const rows = [['Después de una jugada de presión', p.rateP, p.pN], ['Después de una jugada normal', p.rateN, p.nN]];
    const max = Math.max(p.rateP, p.rateN, 0.01) * 1.25;
    rows.forEach(([label, r, nn], i) => {
      const y = 50 + i * 46;
      const se = Math.sqrt(r * (1 - r) / nn) * 1.96;
      b += `<text x="${L - 10}" y="${y + 18}" font-size="12.5" text-anchor="end" fill="${C.ink}">${label}</text>`;
      b += `<rect x="${L}" y="${y}" width="${(r / max) * barW}" height="26" fill="${i ? C.draw : C.win}"/>`;
      b += `<line x1="${L + ((r - se) / max) * barW}" x2="${L + ((r + se) / max) * barW}" y1="${y + 13}" y2="${y + 13}" stroke="${C.ink}" stroke-width="2"/>`;
      b += `<text x="${L + (r / max) * barW + 12}" y="${y + 18}" font-size="12" fill="${C.ink}">${(r * 100).toFixed(1)}% de ${nn}</text>`;
    });
    const verdict = p.pValue < 0.05 ? `Sí: ${p.lift}× más errores (p = ${p.pValue}).` : `Todavía no es significativo (p = ${p.pValue}; hace falta p < 0,05).`;
    b += `<text x="0" y="160" font-size="13" font-weight="650" fill="${C.ink}">${esc(verdict)}</text>`;
    b += `<text x="0" y="182" font-size="11.5" fill="${C.ink}">Error del rival: la evaluación de La Cabra sube 60 cp o más entre una jugada suya y la siguiente. Test z de dos proporciones, una cola; barras con IC 95%.</text>`;
  } else b += `<text x="0" y="60" font-size="13" fill="${C.ink}">Juntando datos: hacen falta al menos 10 jugadas de cada tipo.</text>`;
  fs.writeFileSync('docs/img/pressure.svg', svg(W, H, b, 'Efecto de la Presión'));
}
console.log('Gráficos actualizados en docs/img/.');
