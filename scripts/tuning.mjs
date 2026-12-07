// Statistics to decide and learn:
// - SPRT (sequential probability ratio test, the same method Stockfish uses on Fishtest).
// - Bayesian parameter tuning: a surrogate model (Gaussian-kernel regression) estimates how
//   good each parameter change would be and picks the next candidate with UCB (mean + uncertainty).

export const KEYS = ['margin', 'ambMargin', 'sacMargin', 'ambitionMinW', 'repetition', 'repMargin', 'w.atq', 'w.estr', 'w.lect', 'w.mem', 'w.sac', 'w.orac', 'w.amb', 'w.pres', 'w.boa', 'w.rep'];
const LIMITS = { margin: [4, 12], ambMargin: [8, 25], sacMargin: [8, 25], repMargin: [20, 80] };

const get = (p, k) => (k.startsWith('w.') ? p.w?.[k.slice(2)] : p[k]);
function set(p, k, v) {
  if (k.startsWith('w.')) p.w[k.slice(2)] = v;
  else p[k] = v;
}
const round = (v) => +v.toFixed(2);

// Probability of scoring given the Elo difference.
const expected = (elo) => 1 / (1 + 10 ** (-elo / 400));

/**
 * Generalized SPRT (normal approximation on the per-game score, like Fishtest).
 * H0: the difference is elo0; H1: it is elo1. With alpha = beta = 5%, the bounds are ±2.94.
 * wins/draws/losses from the point of view of the side under test.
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

// Elo estimated from the score (for the Bayesian model).
export const eloOf = (score) => {
  const s = Math.min(0.97, Math.max(0.03, score));
  return 400 * Math.log10(s / (1 - s));
};

// Relative change of each parameter versus the current ones (the space the model searches).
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

// A random change of 1 to 3 parameters (between ×0.6 and ×1.6).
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
 * Proposes the next candidate. `history`: [{ params, n, score }] of candidates already tested
 * (score = the candidate's score against Gruff). Generates many random changes and keeps the
 * one with the highest UCB according to a Gaussian-kernel regression over what was tried.
 */
export function propose(base, history, rnd = Math.random) {
  const pts = history.filter((h) => h.n >= 4).map((h) => ({ x: delta(h.params, base), y: eloOf(h.score), w: h.n }));
  const ell = 0.35; // kernel scale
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
    const mean = sw ? sy / (sw + 4) : 0; // with little evidence, the mean shrinks toward 0 (no improvement)
    const std = 40 / Math.sqrt(1 + sw); // less data nearby → more uncertainty → more eagerness to explore
    const ucb = mean + 1.0 * std;
    if (!best || ucb > best.ucb) best = { params: cand, ucb: round(ucb), mean: round(mean), std: round(std) };
  }
  return best;
}
