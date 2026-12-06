// Placas para LinkedIn (1080×1350) con los datos reales de la Arena.
// Uso: node scripts/linkedin-cards.mjs  →  docs/linkedin/*.html (después se renderizan a PNG).
import fs from 'node:fs';

const a = JSON.parse(fs.readFileSync('data/arena.json', 'utf8'));
const OUT = 'docs/linkedin';
fs.mkdirSync(OUT, { recursive: true });

const fmt = (n) => n.toLocaleString('es-AR');
const rivals = Object.entries(a.rivals).filter(([id, s]) => !id.startsWith('web-') && id !== 'mutant' && s.n >= 2)
  .sort((x, y) => (y[1].l + y[1].d / 2) / y[1].n - (x[1].l + x[1].d / 2) / x[1].n || y[1].n - x[1].n);
const tot = rivals.reduce((t, [, s]) => ({ n: t.n + s.n, w: t.w + s.l, d: t.d + s.d, l: t.l + s.w }), { n: 0, w: 0, d: 0, l: 0 });
const score = Math.round(((tot.w + tot.d / 2) / tot.n) * 100);
const engines = rivals.filter(([, s]) => s.kind === 'engine').length;
const p = a.stats.pressure;

const page = (n, title, body, kicker = '') => `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; }
html, body { width: 1080px; height: 1350px; }
body { background: #1d1c1a; color: #f2f1ee; font-family: -apple-system, "SF Pro Display", "Segoe UI", Helvetica, Arial, sans-serif; padding: 84px 84px 72px; display: flex; flex-direction: column; position: relative; overflow: hidden; }
body::before { content: ""; position: absolute; inset: 0; background: radial-gradient(900px 600px at 100% 0%, rgba(129,182,76,0.10), transparent 70%); pointer-events: none; }
.top { display: flex; align-items: center; gap: 16px; font-size: 26px; font-weight: 700; color: #cfccc6; }
.top img { width: 54px; height: 54px; border-radius: 50%; object-fit: cover; box-shadow: 0 0 0 3px #81b64c; }
.top .n { margin-left: auto; color: #7d7a74; font-weight: 600; font-variant-numeric: tabular-nums; }
.kicker { margin-top: 56px; color: #81b64c; font-size: 26px; font-weight: 700; letter-spacing: 0.02em; }
h1 { font-size: 68px; line-height: 1.05; letter-spacing: -0.03em; margin-top: 14px; font-weight: 800; }
.lead { font-size: 30px; line-height: 1.4; color: #c9c6c0; margin-top: 26px; }
.body { flex: 1; display: flex; flex-direction: column; justify-content: center; }
.foot { color: #7d7a74; font-size: 22px; display: flex; justify-content: space-between; }
.foot b { color: #a9cf7d; font-weight: 600; }
.muted { color: #9a978f; }
.g { color: #81b64c; } .r { color: #e8735a; } .b { color: #7aa7f2; }
</style></head><body>
<div class="top"><img src="../../assets/cabra.png" alt=""><span>La Cabra ♞</span><span class="n">${n}/8</span></div>
${kicker ? `<div class="kicker">${kicker}</div>` : ''}
${title ? `<h1>${title}</h1>` : ''}
<div class="body">${body}</div>
<div class="foot"><span>theotrosman.github.io/chess</span><b>Ciencia de datos · ajedrez</b></div>
</body></html>`;

const cards = [];

// 1. Portada
cards.push(page(1, '', `
<div style="text-align:center">
  <img src="../../assets/cabra.png" style="width:300px;height:300px;border-radius:50%;object-fit:cover;box-shadow:0 0 0 8px #81b64c, 0 30px 80px rgba(0,0,0,.5)">
  <div style="font-size:120px;font-weight:850;letter-spacing:-0.04em;margin-top:44px">La Cabra</div>
  <div style="font-size:38px;line-height:1.35;color:#d6d3cd;margin:18px auto 0;max-width:820px">¿Hasta dónde se puede empujar el ajedrez con modelos predictivos?</div>
  <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-top:70px">
    ${[[`${a.elo.value}`, `Elo ± ${a.elo.ci}`], [fmt(a.totalGames), 'partidas'], [`${engines}`, 'motores rivales'], ['9', 'inteligencias']].map(([v, l]) =>
      `<div style="background:#2a2926;border-radius:18px;padding:26px 10px"><div style="font-size:54px;font-weight:800;color:#81b64c">${v}</div><div style="font-size:22px;color:#a9a6a0;margin-top:6px">${l}</div></div>`).join('')}
  </div>
</div>`));

// 2. Cómo decide
const agents = [['Calculador', 'Stockfish a fondo'], ['Profeta', 'verifica candidatas'], ['Memoria', '1,4 M de partidas de maestros'], ['Lector', 'tu intención y tus amenazas'], ['Atacante', 'sacrificios'], ['Estratega', 'patrones y finales'], ['Absorbidos', 'nube de Lichess, ChessDB, Syzygy'], ['Presión', 'Monte Carlo en paralelo'], ['Boa', 'estrategia Karpov']];
cards.push(page(2, 'Nueve inteligencias, un árbitro', `
<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:14px">
  ${agents.map(([n, d]) => `<div style="background:#2a2926;border-radius:16px;padding:22px 20px;border-left:4px solid #81b64c"><div style="font-size:28px;font-weight:750">${n}</div><div style="font-size:21px;color:#a9a6a0;margin-top:6px;line-height:1.3">${d}</div></div>`).join('')}
</div>
<div style="text-align:center;font-size:44px;color:#6c6963;margin:26px 0">↓</div>
<div style="background:#81b64c;color:#13210a;border-radius:18px;padding:30px;text-align:center"><div style="font-size:36px;font-weight:800">Árbitro</div><div style="font-size:24px;margin-top:8px;font-weight:600">Las inteligencias sólo desempatan: nunca elige una jugada más de 0,08 peones peor que la mejor</div></div>`,
'Cómo decide cada jugada'));

// 3. Resultados contra cada rival
const maxRows = rivals.slice(0, 11);
cards.push(page(3, `${score} % de los puntos contra los mejores motores`, `
<div style="display:grid;gap:14px">
  ${maxRows.map(([, s]) => {
    const w = (s.l / s.n) * 100; const d = (s.d / s.n) * 100; const l = (s.w / s.n) * 100;
    return `<div style="display:grid;grid-template-columns:250px 1fr 120px;align-items:center;gap:18px;font-size:24px">
      <span style="text-align:right;color:#d6d3cd">${s.name}</span>
      <div style="display:flex;height:34px;border-radius:8px;overflow:hidden"><div style="width:${w}%;background:#81b64c"></div><div style="width:${d}%;background:#77746e"></div><div style="width:${l}%;background:#e8735a"></div></div>
      <span class="muted" style="font-variant-numeric:tabular-nums">${s.l}·${s.d}·${s.w}</span></div>`;
  }).join('')}
</div>
<div style="display:flex;gap:34px;justify-content:center;font-size:24px;margin-top:34px">
  <span><b class="g">■</b> ganó La Cabra</span><span><b style="color:#77746e">■</b> tablas</span><span><b class="r">■</b> ganó el rival</span>
</div>
<p class="lead" style="text-align:center;font-size:26px">${fmt(tot.n)} partidas · cada apertura con los dos colores · el rival piensa el mismo tiempo</p>`,
'Arena: Stockfish 19, 18, 17.1, Stormphrax, Koivisto, Halogen, Berserk…'));

// 4. Del 20 % al 54 %
const evo = [['1ª prueba', 'Ensemble repartiendo el tiempo en muchas búsquedas chicas', 20, '0 · 8 · 12'], ['2ª prueba', 'Una sola búsqueda a fondo + árbitro', 53, '5 · 24 · 3'], ['3ª prueba', '+ Presión, Boa, anti-tablas, nube de Lichess', 54, '7 · 29 · 4']];
cards.push(page(4, 'Del 20 % al 54 % con un solo cambio de diseño', `
<div style="display:grid;gap:30px">
  ${evo.map(([v, t, pct, r]) => `<div>
    <div style="display:flex;justify-content:space-between;font-size:26px"><b>${v}</b><span class="muted">${r} (G·T·P)</span></div>
    <div style="font-size:22px;color:#a9a6a0;margin:6px 0 12px">${t}</div>
    <div style="height:56px;background:#2a2926;border-radius:12px;overflow:hidden;position:relative"><div style="height:100%;width:${pct}%;background:${pct < 50 ? '#e8735a' : '#81b64c'};border-radius:12px"></div><span style="position:absolute;right:20px;top:9px;font-size:30px;font-weight:800">${pct} %</span></div>
  </div>`).join('')}
</div>
<p class="lead">Lo que más rindió no fue la idea más "creativa": fue dejar de repartir el tiempo en búsquedas chicas. Medir antes de opinar.</p>`,
'Lo que dicen los datos'));

// 5. Elo con intervalo de confianza
const lo = 3800; const hi = 4300; const X = (v) => ((v - lo) / (hi - lo)) * 100;
const ticks = [3800, 3900, 4000, 4100, 4200, 4300];
cards.push(page(5, `Elo ${a.elo.value} ± ${a.elo.ci}`, `
<div style="position:relative;height:380px;margin:10px 30px 0">
  <div style="position:absolute;left:0;right:0;top:170px;height:4px;background:#3a3935"></div>
  ${ticks.map((t) => `<div style="position:absolute;top:218px;left:calc(${X(t)}% - 40px);width:80px;text-align:center;font-size:20px;color:#6c6963">${t}</div>`).join('')}
  <div style="position:absolute;top:140px;height:64px;left:${X(a.elo.value - a.elo.ci)}%;width:${X(a.elo.value + a.elo.ci) - X(a.elo.value - a.elo.ci)}%;background:rgba(122,167,242,.22);border:2px solid #7aa7f2;border-radius:12px"></div>
  <div style="position:absolute;top:142px;left:calc(${X(a.elo.value)}% - 30px);width:60px;height:60px;border-radius:50%;background:#7aa7f2"></div>
  <div style="position:absolute;top:70px;left:calc(${X(a.elo.value)}% - 160px);width:320px;text-align:center;font-size:30px;font-weight:800" class="b">La Cabra</div>
  <div style="position:absolute;top:258px;left:calc(${X(4075)}% - 2px);width:4px;height:30px;background:#d6d3cd"></div>
  <div style="position:absolute;top:296px;left:calc(${X(4075)}% - 170px);width:340px;text-align:center;font-size:21px;color:#c9c6c0">Stockfish 17.1 · Stormphrax 8<br><span class="muted">≈ 4075</span></div>
  <div style="position:absolute;top:258px;left:calc(${X(3895)}% - 2px);width:4px;height:30px;background:#d6d3cd"></div>
  <div style="position:absolute;top:296px;left:calc(${X(3895)}% - 110px);width:220px;text-align:center;font-size:21px;color:#c9c6c0">Halogen 16<br><span class="muted">3895</span></div>
</div>
<div style="background:#2a2926;border-radius:16px;padding:28px 32px;font-family:ui-monospace,Menlo,monospace;font-size:24px;line-height:1.7;margin-top:40px;color:#d6d3cd">
S = (victorias + tablas/2) / partidas<br>
Elo = Elo medio de rivales + 400·log₁₀(S/(1−S))<br>
IC 95 % = ±1,96·√(S(1−S)/n)·400/(ln10·S(1−S))
</div>
<p class="lead" style="font-size:26px">Anclado a la lista CCRL 40/15 (la barra es el intervalo de confianza del 95 %). No es un número inventado, y se achica con cada partida.</p>`,
'Medir la fuerza en serio'));

// 6. ¿Incomodar funciona?
const bar = (label, r, n, color) => `<div style="margin-top:28px"><div style="display:flex;justify-content:space-between;font-size:26px"><span>${label}</span><b>${(r * 100).toFixed(1).replace('.', ',')} %</b></div>
<div style="height:60px;background:#2a2926;border-radius:12px;margin-top:10px;overflow:hidden"><div style="height:100%;width:${(r / 0.04) * 100}%;background:${color}"></div></div>
<div class="muted" style="font-size:20px;margin-top:6px">${fmt(n)} jugadas</div></div>`;
cards.push(page(6, '¿Incomodar al rival lo hace equivocarse?', `
<p class="lead" style="margin-top:0">La inteligencia "Presión" imagina la partida muchas veces en paralelo y elige jugadas que le dejan al rival una sola respuesta buena. Hipótesis: el rival se equivoca más.</p>
${bar('Errores del rival tras jugadas de presión', p.rateP, p.pN, '#81b64c')}
${bar('Errores del rival tras jugadas normales', p.rateN, p.nN, '#77746e')}
<div style="background:#2a2926;border-radius:16px;padding:28px 32px;margin-top:40px;font-size:28px;line-height:1.45">
<b>Test z de dos proporciones:</b> ${String(p.lift).replace('.', ',')}× más errores, pero <b class="r">p = ${p.pValue.toFixed(2).replace('.', ',')}</b>.<br><span class="muted">Todavía no es significativo. Se publica igual: así funciona la ciencia.</span></div>`,
'Un experimento, no una promesa'));

// 7. Infraestructura
const box = (t, d, c = '#2a2926') => `<div style="background:${c};border-radius:16px;padding:24px 26px"><div style="font-size:28px;font-weight:750">${t}</div><div style="font-size:22px;color:#b5b2ac;margin-top:8px;line-height:1.35">${d}</div></div>`;
cards.push(page(7, 'Juega sola, aprende sola, cambia de forma', `
<div style="display:grid;gap:16px">
  ${box('GitHub Actions · 15 tareas en paralelo', 'Contra 11 motores nativos, 3 APIs y su propio mutante. Cada corrida lanza la siguiente.')}
  ${box('Navegadores y compus de voluntarios', 'Cada partida se manda sola; el servidor la valida jugada por jugada antes de sumarla.')}
  ${box('Absorción', 'Si un motor le saca 55 % en 12+ partidas, pasa a ser su motor. Si es una API, pasa a votar.')}
  ${box('Autoajuste evolutivo', 'Juega contra un mutante con parámetros al azar; si el mutante gana con claridad, hereda sus parámetros.')}
  ${box(`Versiones: v${a.version.toFixed(2)}`, 'Cada mejora y cada cosa que aprende queda en el historial, escrito solo.', '#2f3a27')}
</div>`,
'La infraestructura'));

// 8. La interfaz
cards.push(page(8, 'Y la podés jugar', `
<img src="../img/jugar-hd.png" style="width:100%;border-radius:18px;box-shadow:0 30px 80px rgba(0,0,0,.5)">
<p class="lead">Barra de ventaja, clasificación de cada jugada con el criterio de chess.com, y un panel que muestra por qué eligió cada jugada: qué opinó cada inteligencia y qué fuentes consultó.</p>
<p style="font-size:34px;font-weight:800;margin-top:30px" class="g">theotrosman.github.io/chess</p>`,
'Pensamiento en vivo'));

cards.forEach((html, i) => fs.writeFileSync(`${OUT}/${i + 1}.html`, html));
console.log(`${cards.length} placas en ${OUT}/`);
