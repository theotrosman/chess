// Modelos rivales de la Arena. Cuando uno le gana a La Cabra (o no pierde el match),
// queda "absorbido": desde entonces La Cabra lo consulta en cada jugada.
import { Chess } from '../vendor/chess.js';

export const CHALLENGERS = [
  { id: 'sf19', name: 'Stockfish 19', short: '19', desc: 'Stockfish 19 lite (navegador), una sola línea.', absorbedAs: 'Contraste con Stockfish 19.' },
  { id: 'sf18', name: 'Stockfish 18', short: '18', desc: 'La versión más nueva de Stockfish (lite, una sola línea). ¿Le gana al ensemble sobre Stockfish 17.1?', absorbedAs: 'La Cabra cambia su motor por Stockfish 18 (el ensemble sigue igual encima).' },
  { id: 'sf', name: 'Stockfish puro', short: 'SF', desc: 'Stockfish 17.1 sin ensemble: una sola línea, búsqueda completa.', absorbedAs: 'Contraste: una búsqueda completa extra que caza jugadas que el MultiPV dejó afuera.' },
  { id: 'cloud', name: 'Nube de Lichess', short: 'LC', desc: 'Análisis guardados en la nube de Lichess, a veces de profundidad 40–60. Si la posición no está, juega Stockfish.', absorbedAs: 'Consulta la nube de Lichess: análisis mucho más profundos que los del navegador.' },
  { id: 'cdb', name: 'ChessDB', short: 'DB', desc: 'Base de datos china de posiciones evaluadas (chessdb.cn), profundidad ~50. Si no sabe, juega Stockfish.', absorbedAs: 'Consulta ChessDB: millones de posiciones evaluadas a gran profundidad.' },
  { id: 'tb', name: 'Tablas de finales', short: 'TB', desc: 'Tablas Syzygy de Lichess: juego perfecto con 7 piezas o menos. Antes de eso, juega Stockfish.', absorbedAs: 'Con 7 piezas o menos juega perfecto: nunca falla un final.' },
];

const KEY = 'cabra-absorbed';
const MATE = 100000;

// Absorbidos = los de este navegador + los de la Arena global (GitHub Actions, data/arena.json).
export function getAbsorbed() {
  let local = [];
  try {
    local = JSON.parse(localStorage.getItem(KEY) || '[]');
  } catch { /* sin almacenamiento (Node o modo privado) */ }
  const global = globalThis.CABRA_GLOBAL?.absorbed || [];
  const known = new Set(CHALLENGERS.map((c) => c.id));
  return [...new Set([...local, ...global])].filter((id) => known.has(id));
}

// Carga lo que aprendió la Arena global: absorbidos y parámetros ajustados.
export async function loadGlobal() {
  const get = (u) => fetch(u, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [arena, params, errors, repertoire] = await Promise.all([get('data/arena.json'), get('data/params.json'), get('data/errors.json'), get('data/repertoire.json')]);
  globalThis.CABRA_REPERTOIRE = repertoire || {};
  globalThis.CABRA_GLOBAL = arena;
  globalThis.CABRA_ERRORS = errors || {}; // libro de errores: lo que aprendió de sus derrotas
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

const backoff = {}; // servicio → momento hasta el que no lo consultamos (rate limit o caída)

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

// Lichess escribe el enroque como "rey captura torre" (e1h1); lo pasamos a e1g1.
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
 * Pregunta a un modelo por la mejor jugada.
 * Devuelve { move, score (desde el bando que mueve), depth, exact, source } o null.
 */
export async function consult(id, fen, engine, movetime = 800) {
  if (id === 'cloud') {
    const d = await getJson(`https://lichess.org/api/cloud-eval?fen=${encodeURIComponent(fen)}&multiPv=1`, 'cloud');
    const pv = d?.pvs?.[0];
    if (!pv) return null;
    const move = fixCastle(fen, pv.moves.split(' ')[0]);
    if (!legal(fen, move)) return null;
    // La nube da la evaluación desde blancas.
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
    // La categoría de cada jugada es desde el rival: "loss" para él es ganar para nosotros.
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

// Cómo juega cada rival en la Arena: su modelo y, si no sabe, Stockfish.
export async function challengerMove(id, fen, engine, movetime = 1000) {
  if (id !== 'sf' && id !== 'sf18' && id !== 'sf19') {
    const r = await consult(id, fen, null);
    if (r) return { ...r, fallback: false };
  }
  const r = await engine.analyze(fen, { multipv: 1, movetime });
  const l = r.lines[0];
  return l ? { move: l.move, score: l.score, depth: l.depth, source: 'sf', fallback: id !== 'sf' && id !== 'sf18' && id !== 'sf19' } : null;
}

// Motor de La Cabra: Stockfish 18 si lo absorbió en la Arena, si no 17.1.
export function engineUrl() {
  return getAbsorbed().includes('sf18') ? 'vendor/stockfish18.js' : 'vendor/stockfish.js';
}
