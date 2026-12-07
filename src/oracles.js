// Arena opponent models. When one beats Gruff (or does not lose the match),
// it is "absorbed": from then on Gruff consults it on every move.
import { Chess } from '../vendor/chess.js';

export const CHALLENGERS = [
  { id: 'sf19', name: 'Stockfish 19', short: '19', desc: 'Stockfish 19 lite (browser), single line.', absorbedAs: 'Cross-check against Stockfish 19.' },
  { id: 'sf18', name: 'Stockfish 18', short: '18', desc: 'Stockfish 18 (lite, single line). Can it beat the ensemble on top of Stockfish 17.1?', absorbedAs: 'Gruff swaps its engine for Stockfish 18 (the ensemble stays on top).' },
  { id: 'sf', name: 'Plain Stockfish', short: 'SF', desc: 'Stockfish 17.1 without the ensemble: single line, full search.', absorbedAs: 'Cross-check: an extra full search that catches moves MultiPV missed.' },
  { id: 'cloud', name: 'Lichess Cloud', short: 'LC', desc: 'Analyses stored in the Lichess cloud, sometimes depth 40–60. Out of its database, it plays Stockfish.', absorbedAs: 'Queries the Lichess cloud: far deeper analysis than the browser can do.' },
  { id: 'cdb', name: 'ChessDB', short: 'DB', desc: 'Chinese database of evaluated positions (chessdb.cn), depth ~50. Out of its database, it plays Stockfish.', absorbedAs: 'Queries ChessDB: millions of positions evaluated at great depth.' },
  { id: 'tb', name: 'Endgame tablebases', short: 'TB', desc: 'Lichess Syzygy tablebases: perfect play with 7 pieces or fewer. Before that, it plays Stockfish.', absorbedAs: 'Perfect play with 7 pieces or fewer: never misplays an endgame.' },
];

const KEY = 'cabra-absorbed';
const MATE = 100000;

// Absorbed = this browser's + the global Arena's (GitHub Actions, data/arena.json).
export function getAbsorbed() {
  let local = [];
  try {
    local = JSON.parse(localStorage.getItem(KEY) || '[]');
  } catch { /* sin almacenamiento (Node o modo privado) */ }
  const global = globalThis.CABRA_GLOBAL?.absorbed || [];
  const known = new Set(CHALLENGERS.map((c) => c.id));
  return [...new Set([...local, ...global])].filter((id) => known.has(id));
}

// Loads what the global Arena learned: absorbed models and tuned parameters.
export async function loadGlobal() {
  const get = (u) => fetch(u, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [arena, params, errors, repertoire] = await Promise.all([get('data/arena.json'), get('data/params.json'), get('data/errors.json'), get('data/repertoire.json')]);
  globalThis.CABRA_REPERTOIRE = repertoire || {};
  globalThis.CABRA_GLOBAL = arena;
  globalThis.CABRA_ERRORS = errors || {}; // error book: what it learned from its losses
  return { arena, params };
}

export function absorb(id) {
  const list = getAbsorbed();
  if (!list.includes(id)) list.push(id);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* sin almacenamiento */ }
  return list;
}

export function resetAbsorbed() {
  try { localStorage.removeItem(KEY); } catch { /* sin almacenamiento */ }
}

const backoff = {}; // service → time until which we do not query it (rate limit or outage)

async function getJson(url, service, ms = 2500) {
  if ((backoff[service] || 0) > Date.now()) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (r.status === 429) {
      backoff[service] = Date.now() + 60000;
      return null;
    }
    if (!r.ok) return null;
    return await r.json();
  } catch {
    backoff[service] = Date.now() + 15000;
    return null;
  } finally {
    clearTimeout(t);
  }
}

// Lichess writes castling as "king takes rook" (e1h1); we convert it to e1g1.
function fixCastle(fen, uci) {
  const c = new Chess(fen);
  const p = c.get(uci.slice(0, 2));
  const map = { e1h1: 'e1g1', e1a1: 'e1c1', e8h8: 'e8g8', e8a8: 'e8c8' };
  if (p?.type === 'k' && map[uci]) return map[uci];
  return uci;
}

function legal(fen, uci) {
  try {
    new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return true;
  } catch {
    return false;
  }
}

function pieceCount(fen) {
  return fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length;
}

/**
 * Asks a model for the best move.
 * Returns { move, score (from the side to move), depth, exact, source } or null.
 */
export async function consult(id, fen, engine, movetime = 800) {
  if (id === 'cloud') {
    const d = await getJson(`https://lichess.org/api/cloud-eval?fen=${encodeURIComponent(fen)}&multiPv=1`, 'cloud');
    const pv = d?.pvs?.[0];
    if (!pv) return null;
    const move = fixCastle(fen, pv.moves.split(' ')[0]);
    if (!legal(fen, move)) return null;
    // The cloud gives the evaluation from White's side.
    const white = fen.split(' ')[1] === 'w';
    let score = pv.mate != null ? (pv.mate > 0 ? MATE - pv.mate : -MATE - pv.mate) : pv.cp;
    if (!white) score = -score;
    return { move, score, depth: d.depth, source: 'cloud' };
  }
  if (id === 'cdb') {
    const d = await getJson(`https://www.chessdb.cn/cdb.php?action=querypv&board=${encodeURIComponent(fen)}&json=1`, 'cdb');
    if (d?.status !== 'ok' || !d.pv?.length) return null;
    const move = fixCastle(fen, d.pv[0]);
    if (!legal(fen, move)) return null;
    return { move, score: d.score, depth: d.depth, source: 'cdb' };
  }
  if (id === 'tb') {
    if (pieceCount(fen) > 7) return null;
    const d = await getJson(`https://tablebase.lichess.ovh/standard?fen=${encodeURIComponent(fen.replace(/ /g, '_'))}`, 'tb');
    const m = d?.moves?.[0];
    if (!m) return null;
    // Each move's category is from the opponent's side: "loss" for it means a win for us.
    const cat = m.category;
    const score = cat === 'loss' ? MATE - 50 - Math.abs(m.dtz || 0) : cat === 'win' ? -MATE + 50 : 0;
    return { move: m.uci, score, depth: 99, exact: true, source: 'tb', category: d.category };
  }
  if (id === 'sf' && engine) {
    const r = await engine.analyze(fen, { multipv: 1, movetime });
    const l = r.lines[0];
    if (!l) return null;
    return { move: l.move, score: l.score, depth: l.depth, source: 'sf' };
  }
  return null;
}

// How each opponent plays in the Arena: its model and, if it does not know, Stockfish.
export async function challengerMove(id, fen, engine, movetime = 1000) {
  if (id !== 'sf' && id !== 'sf18' && id !== 'sf19') {
    const r = await consult(id, fen, null);
    if (r) return { ...r, fallback: false };
  }
  const r = await engine.analyze(fen, { multipv: 1, movetime });
  const l = r.lines[0];
  return l ? { move: l.move, score: l.score, depth: l.depth, source: 'sf', fallback: id !== 'sf' && id !== 'sf18' && id !== 'sf19' } : null;
}

// Gruff's engine: Stockfish 18 if it absorbed it in the Arena, otherwise 17.1.
export function engineUrl() {
  return getAbsorbed().includes('sf18') ? 'vendor/stockfish18.js' : 'vendor/stockfish.js';
}
