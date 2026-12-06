// Partidas que mandan los navegadores a través de issues "[arena]".
// El contenido de un issue es de cualquiera: se valida todo (jugadas legales, resultado coherente)
// y se limita cuántas partidas se aceptan por persona.
// Uso en la Action: node scripts/web-games.mjs issues.json web-games.json
import fs from 'node:fs';
import { Chess } from '../vendor/chess.js';
import { RIVALS } from './rivals.mjs';
import { nativeEngine } from './native-engine.mjs';

// Navegadores: motores WASM. Compus de voluntarios (--post): los mismos motores nativos que GitHub Actions.
const WEB_RIVALS = new Set(['sf', 'sf18', 'cloud', 'cdb', 'tb']);
const LOCAL_RIVALS = new Set(Object.keys(RIVALS).filter((k) => k !== 'mutant'));
const MAX_PER_AUTHOR = 20;

// Un resultado decisivo sin mate en el tablero (adjudicado) se re-verifica con Stockfish 19:
// la posición final tiene que estar claramente ganada (±5 peones) para quien dice que ganó.
export async function validateWebGames(items, verifyBin = 'engines/sf19') {
  const ok = [];
  let engine = null;
  for (const g of items || []) {
    const local = g.source === 'local';
    if (!(local ? LOCAL_RIVALS : WEB_RIVALS).has(g.rival) || !['w', 'b'].includes(g.cabraColor) || !['cabra', 'rival', 'draw'].includes(g.result)) continue;
    const moves = String(g.moves || '').trim().split(/\s+/).filter(Boolean);
    if (moves.length < 10 || moves.length > 300) continue;
    const c = new Chess();
    let legal = true;
    for (const u of moves) {
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)) { legal = false; break; }
      try { c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { legal = false; break; }
    }
    if (!legal) continue;
    // Si la partida terminó en el tablero, el resultado tiene que coincidir.
    if (c.isCheckmate()) {
      const winner = c.turn() === 'w' ? 'b' : 'w';
      if ((g.result === 'cabra') !== (winner === g.cabraColor) || g.result === 'draw') continue;
    } else if (c.isDraw() && g.result !== 'draw') continue;
    else if (g.result !== 'draw') {
      engine ||= nativeEngine(verifyBin);
      if (!engine) continue; // sin motor para verificar, no se acepta un resultado adjudicado
      const r = await engine.analyze(c.fen(), { multipv: 1, movetime: 800 });
      const sc = r.lines[0]?.score ?? 0; // desde el bando que mueve
      const whiteScore = c.turn() === 'w' ? sc : -sc;
      const winnerWhite = (g.result === 'cabra') === (g.cabraColor === 'w');
      if ((winnerWhite ? whiteScore : -whiteScore) < 500) continue;
    }
    const name = local ? RIVALS[g.rival].name : g.rival === 'sf' ? 'Stockfish 17.1 (web)' : g.rival === 'sf18' ? 'Stockfish 18 (web)' : g.rival;
    c.header('Event', 'Arena de La Cabra (navegador)', 'White', g.cabraColor === 'w' ? 'La Cabra' : name, 'Black', g.cabraColor === 'b' ? 'La Cabra' : name);
    ok.push({
      rival: g.rival, source: local ? 'local' : 'web', cabraColor: g.cabraColor, result: g.result, reason: String(g.reason || 'navegador').slice(0, 60),
      plies: moves.length, opening: String(g.opening || '').slice(0, 80), brilliants: Math.min(20, +g.brilliants || 0),
      probe: g.probe && typeof g.probe === 'object' ? { pN: +g.probe.pN || 0, pErr: +g.probe.pErr || 0, nN: +g.probe.nN || 0, nErr: +g.probe.nErr || 0 } : undefined,
      white: g.cabraColor === 'w' ? 'La Cabra' : name, black: g.cabraColor === 'b' ? 'La Cabra' : name,
      date: new Date(g.date || Date.now()).toISOString(), pgn: c.pgn(),
    });
  }
  engine?.worker.terminate?.();
  return ok;
}

// Modo línea de comandos: baja las partidas nuevas del canal de ntfy.sh (desde el último mensaje leído).
// Uso: node scripts/web-games.mjs web-games.json
if (process.argv[1]?.endsWith('web-games.mjs')) {
  const CHANNEL = 'https://ntfy.sh/la-cabra-arena-global-7f3k9x';
  const out = process.argv[2] || 'web-games.json';
  let cursor = 'all';
  try { cursor = JSON.parse(fs.readFileSync('data/arena.json', 'utf8')).webCursor || 'all'; } catch { /* primera vez */ }
  const games = [];
  let last = null;
  try {
    const r = await fetch(`${CHANNEL}/json?poll=1&since=${encodeURIComponent(cursor)}`);
    const text = r.ok ? await r.text() : '';
    for (const line of text.split('\n').filter(Boolean)) {
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.event !== 'message') continue;
      last = msg.id;
      try {
        const data = JSON.parse(msg.message);
        if (data?.game) games.push(data.game);
      } catch { /* mensaje que no es una partida */ }
      if (games.length >= 300) break; // tope por corrida
    }
  } catch (e) {
    console.log(`No se pudo leer el canal: ${e.message}`);
  }
  fs.writeFileSync(out, JSON.stringify({ games, cursor: last }));
  console.log(`Partidas de navegadores recibidas: ${games.length} (se validan al juntar).`);
}
