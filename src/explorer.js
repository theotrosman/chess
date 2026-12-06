// Partidas de maestros: el explorador público de Lichess (≈1,4 millones de partidas OTB de jugadores 2200+).
// Si no hay conexión o el servicio falla, el bot sigue funcionando sin esta memoria.

const BASE = 'https://explorer.lichess.ovh/masters';

export class Explorer {
  constructor() {
    this.cache = new Map();
    this.failures = 0;
    this.lastCall = 0;
  }

  get online() {
    return this.failures < 3;
  }

  async masters(fen) {
    if (this.cache.has(fen)) return this.cache.get(fen);
    if (!this.online) return null;
    // Respetamos el servicio: como mucho una consulta cada 250 ms.
    const wait = Math.max(0, this.lastCall + 250 - performance.now());
    if (wait) await new Promise((r) => setTimeout(r, wait));
    this.lastCall = performance.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const url = `${BASE}?fen=${encodeURIComponent(fen)}&moves=12&topGames=4`;
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error(res.status);
      const d = await res.json();
      const white = fen.split(' ')[1] === 'w';
      const total = d.white + d.draws + d.black;
      const out = {
        total,
        white: d.white,
        draws: d.draws,
        black: d.black,
        opening: d.opening,
        moves: d.moves.map((m) => {
          const n = m.white + m.draws + m.black;
          const scoreWhite = n ? (m.white + m.draws / 2) / n : 0.5;
          return {
            uci: normalizeCastle(m.uci, m.san),
            san: m.san,
            games: n,
            share: total ? n / total : 0,
            score: white ? scoreWhite : 1 - scoreWhite, // para el bando que mueve
            rating: m.averageRating,
            white: m.white,
            draws: m.draws,
            black: m.black,
          };
        }),
        topGames: (d.topGames || []).map((g) => ({
          id: g.id,
          white: g.white.name,
          black: g.black.name,
          wr: g.white.rating,
          br: g.black.rating,
          year: g.year,
          winner: g.winner,
          uci: g.uci,
        })),
      };
      this.cache.set(fen, out);
      this.failures = 0;
      return out;
    } catch {
      this.failures++;
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}

// Lichess escribe el enroque como rey-captura-torre (e1h1); el motor y chess.js usan e1g1.
function normalizeCastle(uci, san) {
  const map = { e1h1: 'e1g1', e1a1: 'e1c1', e8h8: 'e8g8', e8a8: 'e8c8' };
  if (san.startsWith('O-O') && map[uci]) return map[uci];
  return uci;
}
