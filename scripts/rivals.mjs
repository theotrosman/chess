// Rivales de la Arena global (GitHub Actions). Los motores se bajan con scripts/get-engines.sh.
export const RIVALS = {
  sf19: { name: 'Stockfish 19', kind: 'engine', bin: 'engines/sf19' },
  sf18: { name: 'Stockfish 18', kind: 'engine', bin: 'engines/sf18' },
  sf171: { name: 'Stockfish 17.1', kind: 'engine', bin: 'engines/sf171' },
  stormphrax: { name: 'Stormphrax 8', kind: 'engine', bin: 'engines/stormphrax' },
  koivisto: { name: 'Koivisto 9', kind: 'engine', bin: 'engines/koivisto' },
  halogen: { name: 'Halogen 16', kind: 'engine', bin: 'engines/halogen' },
  sf16: { name: 'Stockfish 16', kind: 'engine', bin: 'engines/sf16' },
  viridithas: { name: 'Viridithas 20', kind: 'engine', bin: 'engines/viridithas' },
  turbulence: { name: 'Turbulence 0.0.8', kind: 'engine', bin: 'engines/turbulence' },
  berserk: { name: 'Berserk 14', kind: 'engine', bin: 'engines/berserk' },
  obsidian: { name: 'Obsidian 16', kind: 'engine', bin: 'engines/obsidian' },
  maia: { name: 'Leela · Maia 1900', kind: 'engine', bin: 'engines/maia' },
  cloud: { name: 'Nube de Lichess', kind: 'api', api: 'cloud', fallback: 'engines/sf171' },
  cdb: { name: 'ChessDB', kind: 'api', api: 'cdb', fallback: 'engines/sf171' },
  tb: { name: 'Tablas de finales', kind: 'api', api: 'tb', fallback: 'engines/sf171' },
  mutant: { name: 'La Cabra mutante', kind: 'mutant' },
};
