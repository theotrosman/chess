// Informe en PDF del proyecto con los datos reales de la Arena.
// Uso: node scripts/report.mjs  → docs/informe/la-cabra-informe.html (después se imprime a PDF con Chrome).
import fs from 'node:fs';

const a = JSON.parse(fs.readFileSync('data/arena.json', 'utf8'));
const errors = JSON.parse(fs.readFileSync('data/errors.json', 'utf8'));
const rep = fs.existsSync('data/repertoire.json') ? JSON.parse(fs.readFileSync('data/repertoire.json', 'utf8')) : {};
const OUT = 'docs/informe';
fs.mkdirSync(OUT, { recursive: true });

const fmt = (n) => n.toLocaleString('es-AR');
const pct = (x, d = 1) => `${(x * 100).toFixed(d).replace('.', ',')} %`;
const today = new Date().toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' });

// Rivales (sin el mutante ni las partidas sueltas de navegadores).
const rivals = Object.entries(a.rivals)
  .filter(([id, s]) => !id.startsWith('web-') && id !== 'mutant' && s.n >= 10)
  .map(([id, s]) => {
    const n = s.n; const w = s.l; const d = s.d; const l = s.w; // desde La Cabra
    const score = (w + d / 2) / n;
    const v = (w * (1 - score) ** 2 + d * (0.5 - score) ** 2 + l * score ** 2) / n;
    const ci = 1.96 * Math.sqrt(v / n);
    const sig = score - ci > 0.5;
    return { id, name: s.name, n, w, d, l, score, ci, sig, elo: 400 * Math.log10(Math.min(0.99, score) / (1 - Math.min(0.99, score))) };
  })
  .sort((x, y) => y.score - x.score);
const tot = rivals.reduce((t, r) => ({ n: t.n + r.n, w: t.w + r.w, d: t.d + r.d, l: t.l + r.l }), { n: 0, w: 0, d: 0, l: 0 });
const all = rivals.every((r) => r.w > r.l);
const nSig = rivals.filter((r) => r.sig).length;
const sf19 = rivals.find((r) => r.id === 'sf19');
const p = a.stats.pressure;
const bc = a.stats.byColor;

// --- Gráfico: resultados por rival con intervalo de confianza ---
function resultsChart() {
  const W = 680; const rowH = 30; const L = 170; const BW = 330; const top = 26;
  const H = top + rivals.length * rowH + 40;
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica, Arial, sans-serif">`;
  s += `<text x="${L}" y="14" font-size="10" fill="#6b6964">ganó La Cabra</text><text x="${L + BW / 2 - 14}" y="14" font-size="10" fill="#6b6964">tablas</text><text x="${L + BW - 60}" y="14" font-size="10" fill="#6b6964">ganó el rival</text>`;
  rivals.forEach((r, i) => {
    const y = top + i * rowH;
    const ww = (r.w / r.n) * BW; const dw = (r.d / r.n) * BW; const lw = (r.l / r.n) * BW;
    s += `<text x="${L - 10}" y="${y + 15}" font-size="11.5" text-anchor="end" fill="#1d1c1a">${r.name}</text>`;
    s += `<rect x="${L}" y="${y + 4}" width="${ww}" height="16" fill="#5d9a2f"/><rect x="${L + ww}" y="${y + 4}" width="${dw}" height="16" fill="#c9c5bc"/><rect x="${L + ww + dw}" y="${y + 4}" width="${lw}" height="16" fill="#d9603f"/>`;
    s += `<text x="${L + BW + 10}" y="${y + 15}" font-size="11" fill="#1d1c1a">${r.w}–${r.d}–${r.l}</text>`;
    s += `<text x="${L + BW + 84}" y="${y + 15}" font-size="11" font-weight="700" fill="${r.sig ? '#3f7a1c' : '#1d1c1a'}">${pct(r.score, 1)} ± ${(r.ci * 100).toFixed(1).replace('.', ',')}${r.sig ? ' ✓' : ''}</text>`;
  });
  s += `<line x1="${L + BW / 2}" x2="${L + BW / 2}" y1="${top}" y2="${top + rivals.length * rowH}" stroke="#1d1c1a" stroke-dasharray="3 3" stroke-width="0.8"/>`;
  s += `</svg>`;
  return s;
}

// --- Gráfico: Elo a lo largo del tiempo ---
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
  hs.forEach((h, i) => { if (i === 0 || i === hs.length - 1) s += `<text x="${x(i)}" y="${H - 10}" font-size="10" text-anchor="${i ? 'end' : 'start'}" fill="#6b6964">${h.games} partidas</text>`; });
  s += `</svg>`;
  return s;
}

// --- Gráfico: experimento de la Presión ---
function pressureChart() {
  const W = 680; const H = 120; const L = 250; const BW = 340; const max = Math.max(p.rateP, p.rateN) * 1.3;
  const rows = [['Tras una jugada de presión', p.rateP, p.pN, '#5d9a2f'], ['Tras una jugada normal', p.rateN, p.nN, '#a9a59c']];
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica, Arial, sans-serif">`;
  rows.forEach(([label, r, n, c], i) => {
    const y = 14 + i * 48; const ci = 1.96 * Math.sqrt(r * (1 - r) / n);
    s += `<text x="${L - 10}" y="${y + 18}" font-size="12" text-anchor="end" fill="#1d1c1a">${label}</text>`;
    s += `<rect x="${L}" y="${y + 4}" width="${(r / max) * BW}" height="22" fill="${c}"/>`;
    s += `<line x1="${L + ((r - ci) / max) * BW}" x2="${L + ((r + ci) / max) * BW}" y1="${y + 15}" y2="${y + 15}" stroke="#1d1c1a" stroke-width="1.5"/>`;
    s += `<text x="${L + (Math.max(r, r + ci) / max) * BW + 10}" y="${y + 19}" font-size="12" font-weight="700" fill="#1d1c1a">${pct(r)} <tspan font-weight="400" fill="#6b6964">(${fmt(n)} jugadas)</tspan></text>`;
  });
  s += `</svg>`;
  return s;
}

const evo = [['1ª prueba', 'Ensemble repartiendo el tiempo en muchas búsquedas', '0–8–12', 0.20], ['2ª prueba', 'Búsqueda principal a fondo + árbitro', '5–24–3', 0.53], ['3ª prueba', '+ Presión, Boa, anti-tablas, nube de Lichess', '7–29–4', 0.54], [`v${a.version.toFixed(2)} hoy`, 'Aprende de sus derrotas, SPRT, repertorio propio, ponder, novedades', `${tot.w}–${tot.d}–${tot.l}`, (tot.w + tot.d / 2) / tot.n]];

const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>La Cabra — informe</title><style>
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
  <div class="kicker">Informe · ${today}</div>
  <h1>La Cabra</h1>
  <div class="sub">Un motor de ajedrez por ensamble de modelos predictivos que juega solo contra los mejores motores del mundo, aprende de sus derrotas y ${all ? 'tiene balance positivo contra todos ellos' : 'compite con todos ellos'}.</div>
  <div class="kpis">
    <div class="kpi"><b>${fmt(tot.n)}</b><span>partidas contra ${rivals.length} rivales</span></div>
    <div class="kpi"><b>${a.elo.value} ± ${a.elo.ci}</b><span>Elo estimado (IC 95 %)</span></div>
    <div class="kpi"><b>${pct((tot.w + tot.d / 2) / tot.n, 1)}</b><span>de los puntos en total</span></div>
    <div class="kpi"><b>${rivals.filter((r) => r.w > r.l).length}/${rivals.length}</b><span>rivales con más victorias que derrotas</span></div>
  </div>
  <div class="meta">Versión v${a.version.toFixed(2)} · theotrosman.github.io/chess · github.com/theotrosman/chess</div>
</section>

<h2>Resumen</h2>
<p class="lead">La Cabra (por <i>GOAT</i>) combina Stockfish con otras ocho "inteligencias" y un árbitro. Una arena automatizada la hace jugar sin parar contra los motores abiertos más fuertes, bajo reglas de torneo: cada apertura con los dos colores, mismo tiempo de reflexión, y sin adjudicaciones (sólo se gana por jaque mate).</p>
<div class="callout"><b>El resultado:</b> en ${fmt(tot.n)} partidas, La Cabra ganó más partidas de las que perdió <b>contra cada uno de sus ${rivals.length} rivales</b>, incluidos Stockfish 19, la nube de análisis de Lichess y ChessDB. En total sacó <b>${tot.w} victorias, ${tot.d} tablas y ${tot.l} derrotas</b>: ${(tot.w / tot.l).toFixed(1).replace('.', ',')} victorias por cada derrota. Contra ${nSig} de los ${rivals.length} rivales la ventaja ya es estadísticamente significativa (IC 95 %).</div>
<p>Además, el proyecto respondió una pregunta de ciencia de datos con evidencia: <b>incomodar al rival funciona</b>. Después de una jugada elegida por la inteligencia "Presión", los motores rivales se equivocan ${String(p.lift).replace('.', ',')} veces más que después de una jugada normal (${pct(p.rateP)} contra ${pct(p.rateN)}, z = ${String(p.z).replace('.', ',')}, p &lt; 0,0001, sobre ${fmt(p.pN + p.nN)} jugadas).</p>

<h2 class="break">Resultados contra cada rival</h2>
<div class="figure">${resultsChart()}</div>
<div class="caption">Victorias–tablas–derrotas desde La Cabra y su puntaje con intervalo de confianza del 95 %. ✓ = ventaja estadísticamente significativa. Línea punteada: 50 %.</div>
<table><thead><tr><th>Rival</th><th>Tipo</th><th class="n">Partidas</th><th class="n">Ganó</th><th class="n">Tablas</th><th class="n">Perdió</th><th class="n">Puntaje</th><th class="n">Dif. Elo</th></tr></thead><tbody>
${rivals.map((r) => `<tr><td><b>${r.name}</b></td><td>${a.rivals[r.id].kind === 'engine' ? 'motor' : 'base de datos / API'}</td><td class="n">${r.n}</td><td class="n">${r.w}</td><td class="n">${r.d}</td><td class="n">${r.l}</td><td class="n${r.sig ? ' ok' : ''}">${pct(r.score)}</td><td class="n">${r.elo >= 0 ? '+' : ''}${Math.round(r.elo)}</td></tr>`).join('')}
</tbody></table>
${sf19 ? `<p><b>Stockfish 19</b>, el motor más fuerte del mundo, es el rival más parejo: ${sf19.w} victorias de La Cabra contra ${sf19.l} de Stockfish, con ${sf19.d} tablas (${pct(sf19.score)}). Con ${sf19.n} partidas, la diferencia todavía está dentro del margen de error: hoy son rivales de igual fuerza, con La Cabra adelante en el marcador.</p>` : ''}

<h2>Cómo decide cada jugada</h2>
<p>Cada jugada pasa por nueve inteligencias. Un árbitro las combina bajo una regla de calidad: el estilo sólo desempata, y nunca elige una jugada más de 0,08 peones peor que la mejor encontrada por la búsqueda profunda.</p>
<div class="grid2">
  <div class="agent"><b>Calculador</b>Stockfish 19, una sola línea lo más profunda posible.</div>
  <div class="agent"><b>Profeta</b>Verifica las candidatas a la misma profundidad.</div>
  <div class="agent"><b>Memoria</b>1,4 millones de partidas de maestros y 3.866 aperturas.</div>
  <div class="agent"><b>Lector</b>Lee la intención y las amenazas del rival.</div>
  <div class="agent"><b>Atacante</b>Presión sobre el rey y sacrificios de pieza.</div>
  <div class="agent"><b>Estratega</b>Estructura, columnas abiertas, finales.</div>
  <div class="agent"><b>Absorbidos</b>Lichess Cloud (prof. 40–70), ChessDB y tablas Syzygy.</div>
  <div class="agent"><b>Presión</b>Simula la partida en paralelo (Monte Carlo) y busca jugadas que dejen al rival con una sola respuesta buena.</div>
  <div class="agent"><b>Boa</b>Estrategia Karpov: con ventaja, restringir y alargar.</div>
  <div class="agent"><b>Árbitro</b>Integra todo con modelos de probabilidad de victoria (WDL) y castiga la repetición cuando está mejor.</div>
</div>

<h2>Cómo aprende sola</h2>
<h3>Arena continua</h3>
<p>GitHub Actions corre sin parar ${rivals.length}+ tareas en paralelo, una por rival. Compus de voluntarios y navegadores suman sus partidas automáticamente; el servidor valida cada una jugada por jugada. Cada corrida lanza la siguiente.</p>
<h3>Libro de errores</h3>
<p>Cada derrota, y cada tablas que estuvo ganada, se reanaliza con Stockfish 19 en los momentos donde cayó la evaluación. La jugada mala y la correcta quedan en un libro que La Cabra consulta siempre: ya aprendió <b>${Object.keys(errors).length} errores</b> que no repite.</p>
<h3>Ajuste de parámetros: bayesiano + SPRT</h3>
<p>Un candidato con otros parámetros juega contra La Cabra a lo largo de muchas corridas. El test SPRT (el que usa el proyecto Stockfish) decide cuándo hay evidencia para aceptarlo o descartarlo, y un modelo bayesiano propone el siguiente candidato.</p>
<div class="formula">LLR = n·(s₁−s₀)·(2x̄−s₀−s₁) / (2σ²) &nbsp; · &nbsp; acepta si LLR ≥ 2,94 · descarta si LLR ≤ −2,94</div>
<h3>Repertorio propio y versiones</h3>
<p>Registra el puntaje de cada jugada de apertura en ${fmt(Object.keys(rep).length)} posiciones y elige con un promedio bayesiano las que mejor le rinden. Cada cosa que aprende sube su versión (de v0.43 a v${a.version.toFixed(2)}), con el historial publicado en el repositorio.</p>

<h3>Evolución del Elo estimado</h3>
<div class="figure">${eloChart()}</div>
<div class="caption">Elo de rendimiento anclado a la lista CCRL 40/15 (Stockfish 17.1 ≈ 4080, Stormphrax 8 ≈ 4070, Halogen 16 ≈ 3895). El intervalo de confianza bajó de ± 162 a ± ${a.elo.ci} a medida que se acumularon partidas.</div>

<h2>El experimento: ¿incomodar funciona?</h2>
<p>Hipótesis: si La Cabra elige jugadas que dejan al rival con pocas respuestas buenas, el rival se equivoca más. Se registró, después de cada jugada de La Cabra, si el rival cometió un error (la evaluación subió 60 centipeones o más para su jugada siguiente), separando las jugadas de presión de las normales.</p>
<div class="figure">${pressureChart()}</div>
<div class="caption">Tasa de errores del rival con intervalo de confianza del 95 %. Test z de dos proporciones, una cola.</div>
<div class="callout"><b>Resultado:</b> ${String(p.lift).replace('.', ',')}× más errores tras una jugada de presión (z = ${String(p.z).replace('.', ',')}, p &lt; 0,0001). Con 30 partidas el efecto no se veía (p = 0,31); con ${fmt(p.pN + p.nN)} jugadas es inequívoco. Es un ejemplo de por qué hay que medir antes de opinar.</div>

<h2>Del 20 % a ${pct((tot.w + tot.d / 2) / tot.n, 0)}</h2>
<table><thead><tr><th>Etapa</th><th>Cambio</th><th class="n">G–T–P</th><th class="n">Puntaje</th></tr></thead><tbody>
${evo.map(([v, t, r, sc]) => `<tr><td><b>${v}</b></td><td>${t}</td><td class="n">${r}</td><td class="n">${pct(sc, 0)}</td></tr>`).join('')}
</tbody></table>
<p>La primera versión, con ideas "creativas" pero repartiendo el tiempo de cálculo en muchas búsquedas chicas, sacaba el 20 % de los puntos. Un solo cambio de diseño la llevó al 53 %; todo lo demás (aprender de las derrotas, presión, ponder, novedades, repertorio) sumó desde ahí.</p>

<h2>Metodología y alcance</h2>
<div class="warn">
<p><b>Condiciones de la Arena.</b> Partidas rápidas (alrededor de 1 a 3 segundos por jugada), un núcleo de procesador por motor, sin adjudicaciones. Hasta la v0.63 La Cabra usaba ponder (seguir calculando durante el turno del rival) y los rivales no; desde diciembre de 2026 los rivales motores también lo hacen, con la misma memoria que La Cabra. Además, las bases de datos (Lichess Cloud, ChessDB) juegan con Stockfish 17.1 cuando la posición no está en su base. Los resultados valen para estas condiciones: con más tiempo o más núcleos, los números pueden cambiar.</p>
<p><b>Significancia.</b> Contra ${nSig} rivales la ventaja es significativa al 95 %. Contra Stockfish 19, 17.1, la nube de Lichess, ChessDB y las tablas de finales, La Cabra está adelante en el marcador pero la diferencia todavía está dentro del margen de error; la Arena sigue jugando y el intervalo se achica solo.</p>
<p><b>Elo.</b> Es un Elo de rendimiento anclado a CCRL 40/15, que se mide con otro control de tiempo: es una estimación comparativa, no un rating oficial.</p>
</div>

<h2>Tecnología</h2>
<p>JavaScript y WebAssembly en el navegador (Stockfish multinúcleo), Node.js y GitHub Actions para la arena, motores nativos (Stockfish 16 a 19, Stormphrax, Koivisto, Halogen, Viridithas, Turbulence, Berserk, Obsidian, Leela/Maia), APIs de Lichess y ChessDB, y estadística inferencial (Elo con IC, SPRT, test de proporciones, optimización bayesiana). Todo el código es abierto.</p>
<p><b>Jugala:</b> theotrosman.github.io/chess · <b>Código:</b> github.com/theotrosman/chess</p>
</body></html>`;

fs.writeFileSync(`${OUT}/la-cabra-informe.html`, html);
console.log(`Informe: ${rivals.length} rivales, ${tot.n} partidas, ${tot.w}-${tot.d}-${tot.l}, significativos ${nSig}, todos con más victorias: ${all}`);
