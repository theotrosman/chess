// Exporta la partida para otros analizadores (Lichess, chess.com, ChessBase, SCID, Arena…).
import { CLASSES } from './analyst.js';

function pgnDate(d = new Date()) {
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

function evalTag(e) {
  if (!e) return null;
  if (Math.abs(e.cp) >= 90000) return `#${e.cp > 0 ? 100000 - e.cp : -(100000 + e.cp)}`;
  return (e.cp / 100).toFixed(2);
}

/**
 * opts: { withEvals, result, opening, startFen, analyst, accuracy }
 */
export function buildPgn(game, opts = {}) {
  const { withEvals = false, result = '*', opening, startFen, analyst, human = 'w', botName = 'La Cabra' } = opts;
  const botLabel = `${botName} (Stockfish 17.1 + ensemble)`;
  const hist = game.history({ verbose: true });
  const headers = [
    ['Event', `Partida contra ${botName}`],
    ['Site', location.origin + location.pathname],
    ['Date', pgnDate()],
    ['Round', '-'],
    ['White', human === 'w' ? 'Vos' : botLabel],
    ['Black', human === 'b' ? 'Vos' : botLabel],
    ['Result', result],
  ];
  if (opening) {
    headers.push(['ECO', opening.eco], ['Opening', opening.name]);
  }
  if (startFen && startFen !== 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1') {
    headers.push(['SetUp', '1'], ['FEN', startFen]);
  }
  if (withEvals && analyst) {
    const aw = analyst.accuracy('w');
    const ab = analyst.accuracy('b');
    if (aw != null) headers.push(['WhiteAccuracy', aw.toFixed(1)]);
    if (ab != null) headers.push(['BlackAccuracy', ab.toFixed(1)]);
    headers.push(['Annotator', botName]);
  }
  const head = headers.map(([k, v]) => `[${k} "${String(v).replace(/"/g, "'")}"]`).join('\n');

  const tokens = [];
  hist.forEach((m, i) => {
    const num = +m.before.split(' ')[5] || Math.floor(i / 2) + 1;
    if (m.color === 'w') tokens.push(`${num}.`);
    else if (i === 0) tokens.push(`${num}...`);
    const cls = withEvals ? analyst?.classes[i] : null;
    const nag = cls ? CLASSES[cls.cls]?.nag : '';
    tokens.push(m.san + (nag ? ` ${nag}` : ''));
    if (withEvals) {
      const e = analyst?.evals[i + 1];
      const parts = [];
      const ev = evalTag(e);
      if (ev) parts.push(`[%eval ${ev}]`);
      if (cls) {
        let txt = CLASSES[cls.cls].label;
        if (['inaccuracy', 'mistake', 'blunder'].includes(cls.cls) && cls.bestSan) txt += `. Mejor era ${cls.bestSan}`;
        parts.push(txt + '.');
      }
      if (parts.length) tokens.push(`{ ${parts.join(' ')} }`);
    }
  });
  tokens.push(result);

  // Líneas de 80 caracteres como pide el estándar.
  const lines = [];
  let line = '';
  for (const t of tokens) {
    if ((line + ' ' + t).trim().length > 80) {
      lines.push(line.trim());
      line = t;
    } else line += ' ' + t;
  }
  if (line.trim()) lines.push(line.trim());
  return `${head}\n\n${lines.join('\n')}\n`;
}

export function download(filename, text, type = 'application/x-chess-pgn') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Enlace al tablero de análisis de Lichess con la partida cargada.
export function lichessUrl(game, startFen) {
  const sans = game.history();
  if (startFen && startFen !== 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1') {
    return `https://lichess.org/analysis/${game.fen().replace(/ /g, '_')}`;
  }
  return `https://lichess.org/analysis/pgn/${sans.map(encodeURIComponent).join('_')}`;
}
