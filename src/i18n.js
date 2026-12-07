// Gruff habla inglés en la página, pero los datos de la Arena (data/arena.json) guardan
// nombres y motivos en castellano desde el principio. Estas funciones los traducen al mostrarlos.
export const gruffName = (name = '') => String(name).replace(/La Cabra( mutante)?/g, (_, m) => (m ? 'Gruff (mutant)' : 'Gruff'));

const REASONS = {
  'jaque mate': 'checkmate',
  'triple repetición': 'threefold repetition',
  ahogado: 'stalemate',
  'material insuficiente': 'insufficient material',
  'regla de las 50 jugadas': '50-move rule',
  '50 jugadas': '50-move rule',
  'sin jugada': 'no move',
  tablas: 'draw',
};
export const reasonEn = (r = '') => REASONS[r] ?? r;

// Textos del historial que escribe la Arena (absorciones, versiones, autoajuste).
export function historyEn(t = '') {
  return gruffName(t)
    .replace(/^Experiencia: (\d+) partidas analizadas; actualiza su repertorio con lo que mejor le funciona\./, 'Experience: $1 games analyzed; repertoire updated with what works best.')
    .replace(/^Aprendió de sus derrotas: (\d+) jugadas? que no va a volver a repetir \((\d+) en su libro de errores\)\./, 'Learned from its losses: $1 move(s) it will never repeat ($2 in its error book).')
    .replace(/le gana \((\d+)% en (\d+)\): pasa a ser candidato a motor\./, 'beats it ($1% in $2): becomes an engine candidate.')
    .replace(/queda absorbido \((\d+)% en (\d+)\)\./, 'is absorbed ($1% in $2).')
    .replace(/cambia de forma: su motor pasa de (.+) a (.+)\./, 'shapeshifts: its engine changes from $1 to $2.');
}

// Notas de versión escritas a mano (las nuevas ya van en inglés).
const MANUAL = {
  'v0.67': 'v0.67: a new interface with its own identity, styled like a 1970s chess-club bulletin.',
  'v0.66': 'v0.66: chess.com-style brilliants also when the piece looks defended but is never recaptured, and in big advantages (+7).',
  'v0.65': 'v0.65: chess.com-style brilliants: piece for pawns, leaving en prise a piece that could be saved, and sacrifices inside a mating attack.',
  'v0.64': 'v0.64: stronger rivals (Stockfish dev, PlentyChess 8, Reckless, Alexandria 9.1, Integral 8, Halogen 16.8), pondering with 256 MB like Gruff.',
  'v0.51': 'v0.51: learns from its losses, SPRT, Bayesian tuning, its own repertoire, novelties, ponder, multicore browser engine and Leela.',
  'v0.46': 'v0.46: detects repetition patterns and breaks them when ahead.',
  'v0.45': 'v0.45: Arena without adjudication (checkmate only), strict brilliants, the Pressure experiment, Berserk and Obsidian, Arena on volunteer computers.',
  'v0.44': 'v0.44: Monte Carlo Pressure, the Boa strategy, anti-draw, anti-engine repertoire and Elo anchored to CCRL.',
};
const histBase = historyEn;
export function historyText(t = '') {
  const v = /^(v0\.\d+):/.exec(t)?.[1];
  if (v && MANUAL[v] && /[áéíóúñ]| de | con | y /.test(t)) return MANUAL[v];
  return histBase(t)
    .replace(/^Autoajuste: el mutante no (?:la mejoró|mejoró a Gruff) \((\d+)-(\d+), (\d+) tablas\)\./, 'Self-tuning: the mutant did not improve Gruff ($1-$2, $3 draws).')
    .replace(/^Autoajuste: SPRT aceptó al candidato \((.+?), LLR (.+?)\); Gruff adopta sus parámetros\./, 'Self-tuning: SPRT accepted the candidate ($1, LLR $2); Gruff adopts its parameters.')
    .replace(/^Autoajuste: SPRT descartó al candidato \((.+?), LLR (.+?)\)\. El modelo bayesiano propone otro\./, 'Self-tuning: SPRT rejected the candidate ($1, LLR $2). The Bayesian model proposes another.');
}

const RIVAL_EN = { 'Nube de Lichess': 'Lichess Cloud', 'Tablas de finales': 'Endgame tablebases', 'Stockfish solo': 'Plain Stockfish' };
const WEB = { sf: 'Plain Stockfish', sf18: 'Stockfish 18', sf19: 'Stockfish 19', cloud: 'Lichess Cloud', cdb: 'ChessDB', tb: 'Endgame tablebases' };
export function rivalName(name = '', id = '') {
  const w = /^web-(.+)$/.exec(name || id);
  if (w) return `${WEB[w[1]] || w[1]} (browsers)`;
  if (WEB[name]) return WEB[name];
  return gruffName(RIVAL_EN[name] ?? name).replace(' (web)', ' (browser)');
}
REASONS.navegador = 'browser game';
REASONS['regla de 50 jugadas'] = '50-move rule';

// Progreso del SPRT que escribe la Arena.
export const progressEn = (p = '') => p
  .replace('no es más fuerte', 'not stronger')
  .replace(/absorbe en \+([\d.]+), descarta en (-?[\d.]+)/, 'absorbs at +$1, rejects at $2')
  .replace(/ partidas,/, ' games,');
