// Estadística para decidir y aprender:
// - SPRT (test secuencial de razón de verosimilitud, el mismo método que usa Stockfish en Fishtest).
// - Ajuste bayesiano de parámetros: un modelo sustituto (regresión con núcleo gaussiano) estima qué
//   tan bueno sería cada cambio de parámetros y elige el próximo candidato con UCB (media + incertidumbre).

export const KEYS = ['margin', 'ambMargin', 'sacMargin', 'ambitionMinW', 'repetition', 'repMargin', 'w.atq', 'w.estr', 'w.lect', 'w.mem', 'w.sac', 'w.orac', 'w.amb', 'w.pres', 'w.boa', 'w.rep'];
const LIMITS = { margin: [4, 12], ambMargin: [8, 25], sacMargin: [8, 25], repMargin: [20, 80] };

const get = (p, k) => (k.startsWith('w.') ? p.w?.[k.slice(2)] : p[k]);
function set(p, k, v) {
  if (k.startsWith('w.')) p.w[k.slice(2)] = v;
  else p[k] = v;
}
const round = (v) => +v.toFixed(2);

// Probabilidad de puntuar según la diferencia de Elo.
const expected = (elo) => 1 / (1 + 10 ** (-elo / 400));

/**
 * SPRT generalizado (aproximación normal sobre el puntaje por partida, como Fishtest).
 * H0: la diferencia es elo0; H1: es elo1. Con alfa = beta = 5 %, los límites son ±2,94.
 * wins/draws/losses desde el punto de vista del que se está probando.
 */
export function sprt({ wins, draws, losses }, elo0 = 0, elo1 = 10, alpha = 0.05, beta = 0.05) {
  const n = wins + draws + losses;
  const lower = Math.log(beta / (1 - alpha));
  const upper = Math.log((1 - beta) / alpha);
  if (!n) return { llr: 0, lower, upper, n, verdict: 'sigue' };
  const m = (wins + draws / 2) / n;
  const m2 = (wins + draws / 4) / n;
  const v = Math.max(m2 - m * m, 0.02);
  const s0 = expected(elo0);
  const s1 = expected(elo1);
  const llr = (n * (s1 - s0) * (2 * m - s0 - s1)) / (2 * v);
  const verdict = llr >= upper ? 'acepta' : llr <= lower ? 'rechaza' : 'sigue';
  return { llr: +llr.toFixed(2), lower: +lower.toFixed(2), upper: +upper.toFixed(2), n, verdict };
}

// Elo estimado a partir del puntaje (para el modelo bayesiano).
export const eloOf = (score) => {
  const s = Math.min(0.97, Math.max(0.03, score));
  return 400 * Math.log10(s / (1 - s));
};

// Cambio relativo de cada parámetro respecto de los actuales (el espacio donde busca el modelo).
function delta(p, base) {
  return KEYS.map((k) => {
    const b = get(base, k) || 1;
    return ((get(p, k) ?? b) - b) / b;
  });
}

function clampParams(p) {
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) p[k] = Math.min(hi, Math.max(lo, p[k]));
  p.ambMargin = Math.max(p.margin, p.ambMargin);
  p.sacMargin = Math.max(p.margin, p.sacMargin);
  return p;
}

// Un cambio al azar de 1 a 3 parámetros (entre ×0,6 y ×1,6).
export function mutate(base, rnd = Math.random) {
  const p = structuredClone(base);
  const n = 1 + Math.floor(rnd() * 3);
  for (let i = 0; i < n; i++) {
    const k = KEYS[Math.floor(rnd() * KEYS.length)];
    set(p, k, round((get(p, k) ?? 1) * (0.6 + rnd())));
  }
  return clampParams(p);
}

/**
 * Propone el próximo candidato. `history`: [{ params, n, score }] de candidatos ya probados
 * (score = puntaje del candidato contra La Cabra). Genera muchos cambios al azar y se queda con el
 * de mayor UCB según una regresión con núcleo gaussiano sobre lo ya probado.
 */
export function propose(base, history, rnd = Math.random) {
  const pts = history.filter((h) => h.n >= 4).map((h) => ({ x: delta(h.params, base), y: eloOf(h.score), w: h.n }));
  const ell = 0.35; // escala del núcleo
  const kernel = (a, b) => Math.exp(-a.reduce((acc, ai, i) => acc + (ai - b[i]) ** 2, 0) / (2 * ell * ell));
  let best = null;
  for (let t = 0; t < 300; t++) {
    const cand = mutate(base, rnd);
    const x = delta(cand, base);
    let sw = 0;
    let sy = 0;
    for (const pt of pts) {
      const k = kernel(x, pt.x) * pt.w;
      sw += k;
      sy += k * pt.y;
    }
    const mean = sw ? sy / (sw + 4) : 0; // con poca evidencia, la media se encoge hacia 0 (sin mejora)
    const std = 40 / Math.sqrt(1 + sw); // menos datos cerca → más incertidumbre → más ganas de explorar
    const ucb = mean + 1.0 * std;
    if (!best || ucb > best.ucb) best = { params: cand, ucb: round(ucb), mean: round(mean), std: round(std) };
  }
  return best;
}
