// The analyst: a second Stockfish, independent from the bot, that evaluates every position of the game.
// It feeds the advantage bar, the graph, the move classification and the accuracy.
import { Chess } from '../vendor/chess.js';
import { pieceSacrifice, stalemateSacrifice } from './features.js';

const MATE = 90000;

// Win probability (0–1) for White from centipawns (Lichess logistic curve).
export function winProb(cpWhite) {
  if (cpWhite >= MATE) return 1;
  if (cpWhite <= -MATE) return 0;
  return 1 / (1 + Math.exp(-0.00368208 * cpWhite));
}

// Accuracy of a move (0–100) from the lost win probability (Lichess formula).
export function moveAccuracy(lossPct) {
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * lossPct) - 3.1669));
}

export const CLASSES = {
  brilliant: { label: 'Brilliant', sym: '!!', nag: '$3' },
  great: { label: 'Great', sym: '!', nag: '$1' },
  miss: { label: 'Miss', sym: '✕', nag: '$2' },
  best: { label: 'Best', sym: '★', nag: '' },
  excellent: { label: 'Excellent', sym: '✓', nag: '' },
  good: { label: 'Good', sym: '✓', nag: '' },
  book: { label: 'Book', sym: '', nag: '' },
  forced: { label: 'Forced', sym: '→', nag: '' },
  inaccuracy: { label: 'Inaccuracy', sym: '?!', nag: '$6' },
  mistake: { label: 'Mistake', sym: '?', nag: '$2' },
  blunder: { label: 'Blunder', sym: '??', nag: '$4' },
};

export class Analyst {
  constructor(engine, openings, onUpdate) {
    this.engine = engine;
    this.openings = openings;
    this.onUpdate = onUpdate;
    this.reset([]);
  }

  // fens[i] = position after i half-moves (fens[0] = start).
  reset(fens, moves = []) {
    this.fens = fens;
    this.moves = moves; // moves[i] = move that goes from fens[i] to fens[i+1] (chess.js object)
    this.evals = []; // evals[i] = { cp, mate, best, second, pv, depth } desde blancas
    this.classes = [];
    this.token = 0;
    this.running = false;
  }

  setGame(game) {
    const hist = game.history({ verbose: true });
    const fens = hist.length ? [hist[0].before, ...hist.map((m) => m.after)] : [game.fen()];
    // Keeps what was already analyzed if the game only grew (or was undone).
    const keep = [];
    for (let i = 0; i < fens.length; i++) {
      if (this.fens[i] === fens[i] && this.evals[i]) keep[i] = this.evals[i];
      else break;
    }
    this.fens = fens;
    this.moves = hist;
    this.evals = keep;
    this.classes = this.classes.slice(0, Math.max(0, keep.length - 1));
    this.kick();
  }

  // Analyzes the current position first and then fills in the missing ones.
  kick() {
    this.token++;
    if (this.running) {
      this.engine.stop(); // the running loop jumps to the new position right away
      return;
    }
    this.loop();
  }

  async loop() {
    this.running = true;
    try {
      while (true) {
        const tokenNow = this.token;
        const last = this.fens.length - 1;
        let idx = this.evals[last]?.final ? -1 : last;
        if (idx < 0) idx = this.fens.findIndex((_, i) => !this.evals[i]?.final);
        if (idx < 0) break;
        await this.analyzeAt(idx, tokenNow);
      }
    } finally {
      this.running = false;
    }
  }

  async analyzeAt(i, tokenNow) {
    const fen = this.fens[i];
    const c = new Chess(fen);
    if (c.isGameOver()) {
      const cp = c.isCheckmate() ? (c.turn() === 'w' ? -100000 : 100000) : 0;
      this.evals[i] = { cp, mate: c.isCheckmate() ? 0 : null, best: null, pv: [], depth: 0, final: true, over: true };
      this.afterEval(i);
      return;
    }
    const white = c.turn() === 'w';
    const legal = c.moves().length;
    const res = await this.engine.analyze(fen, {
      multipv: Math.min(2, legal),
      depth: 18,
      movetime: i === this.fens.length - 1 ? 2600 : 1200,
      onInfo: (info) => {
        if (this.token !== tokenNow || info.multipv !== 1) return;
        const cp = white ? info.score : -info.score;
        const prev = this.evals[i];
        if (prev?.final) return;
        this.evals[i] = { cp, mate: info.mate != null ? (white ? info.mate : -info.mate) : null, best: info.move, pv: info.pv, depth: info.depth, final: false };
        this.onUpdate({ type: 'eval', index: i });
      },
    });
    if (this.token !== tokenNow && !res.lines.length) return;
    const l1 = res.lines[0];
    const l2 = res.lines[1];
    if (!l1) return;
    const toW = (s) => (white ? s : -s);
    this.evals[i] = {
      cp: toW(l1.score),
      mate: l1.mate != null ? (white ? l1.mate : -l1.mate) : null,
      best: l1.move,
      pv: l1.pv,
      second: l2 ? toW(l2.score) : null,
      depth: l1.depth,
      legal,
      // If we were interrupted before depth 12 we analyze it again later.
      final: l1.depth >= 12 || this.token === tokenNow,
    };
    this.afterEval(i);
  }

  afterEval(i) {
    this.onUpdate({ type: 'eval', index: i, final: true });
    if (i > 0 && this.evals[i - 1]?.final) this.classify(i - 1);
    if (this.evals[i + 1]?.final) this.classify(i);
  }

  // Classifies move moves[k] (from fens[k] to fens[k+1]).
  classify(k) {
    const m = this.moves[k];
    const before = this.evals[k];
    const after = this.evals[k + 1];
    if (!m || !before || !after) return;
    if (this.openings && !this.openings.count) {
      // The book is still loading: we classify once it is ready.
      this.openings.ready.then(() => this.openings.count && this.classify(k));
      return;
    }
    const mover = m.color;
    const sign = mover === 'w' ? 1 : -1;
    const wpBefore = mover === 'w' ? winProb(before.cp) : 1 - winProb(before.cp);
    const wpAfter = mover === 'w' ? winProb(after.cp) : 1 - winProb(after.cp);
    const loss = Math.max(0, wpBefore - wpAfter);
    const isBest = m.lan === before.best;
    let cls;
    const inBook = k < 30 && this.openings?.bookMoves(m.before).includes(m.lan);
    if (inBook) cls = 'book';
    else if (before.legal === 1) cls = 'forced';
    else {
      // chess.com criterion: a piece sacrifice (not pawns), the best or nearly best move,
      // not ending up worse and not being completely winning already without it.
      const sac = pieceSacrifice(m.before, [m.lan, ...(after.pv || [])], mover);
      const secondWp = before.second == null ? null : mover === 'w' ? winProb(before.second) : 1 - winProb(before.second);
      const onlyMove = secondWp != null && wpBefore - secondWp >= 0.1;
      // Inside a mating attack, chess.com does give brilliants to the sacrifices that sustain it.
      const mating = before.mate != null && after.mate != null && sign * before.mate > 0 && sign * after.mate > 0;
      // "Completely winning" is a lot for chess.com: it gives brilliants at +7 (game of 12/7: 20...Bf5, 21...Bxh3, 22...Bxg2).
      const alreadyWon = !mating && (secondWp != null ? secondWp >= 0.97 : wpBefore >= 0.985);
      // Context: how things stood before the opponent's previous move (for "great" and "miss").
      const prev = k > 0 ? this.evals[k - 1] : null;
      const wpPrev = prev ? (mover === 'w' ? winProb(prev.cp) : 1 - winProb(prev.cp)) : null;
      const turnsGame = wpPrev != null && ((wpPrev < 0.4 && wpAfter >= 0.45) || (wpPrev < 0.6 && wpAfter >= 0.75));
      const gift = wpPrev != null && wpBefore - wpPrev >= 0.15; // the opponent just erred
      // The sacrifice has to achieve something: a mate, winning material back with the combination or,
      // if it is positional, being clearly the best move. And if the loss was forced (there was no way
      // to save everything), it only counts if it ends in mate or in a combination that wins material back.
      const purpose = sac && (mating || sac.payoff === 'mate' || sac.payoff === 'material'
        || (!sac.forced && isBest && secondWp != null && wpBefore - secondWp >= 0.05));
      const forcedOk = sac && (!sac.forced || mating || sac.payoff === 'mate' || sac.payoff === 'material');
      // Also brilliant: giving up a piece to stalemate your own king when every other move loses.
      const stalemateSave = loss <= 0.02 && Math.abs(after.cp ?? 999) <= 60 && (secondWp == null || secondWp <= 0.3)
        && stalemateSacrifice(m.before, [m.lan, ...(after.pv || [])], mover);
      if (stalemateSave || (sac && purpose && forcedOk && loss <= 0.02 && wpAfter >= 0.5 && !alreadyWon)) cls = 'brilliant';
      else if (loss <= 0.02 && (onlyMove || turnsGame) && wpAfter >= 0.4) cls = 'great';
      else if (isBest || loss <= 0.005) cls = 'best';
      else if (gift && loss >= 0.1) cls = 'miss';
      else if (loss < 0.02) cls = 'excellent';
      else if (loss < 0.05) cls = 'good';
      else if (loss < 0.1) cls = 'inaccuracy';
      else if (loss < 0.2) cls = 'mistake';
      else cls = 'blunder';
      // With a mate in hand and the move keeps it, we do not punish dragging it out a little.
      if (sign * before.cp >= MATE && sign * after.cp >= MATE && ['inaccuracy', 'mistake', 'blunder', 'miss'].includes(cls)) cls = 'good';
    }
    this.classes[k] = {
      cls,
      loss,
      accuracy: cls === 'book' || cls === 'forced' ? 100 : moveAccuracy(loss * 100),
      best: before.best,
      bestSan: before.best ? sanOf(m.before, before.best) : null,
    };
    this.onUpdate({ type: 'class', index: k });
  }

  accuracy(color) {
    const xs = this.classes.filter((c, k) => c && this.moves[k]?.color === color).map((c) => c.accuracy);
    if (!xs.length) return null;
    return xs.reduce((a, b) => a + b, 0) / xs.length;
  }

  counts(color) {
    const out = {};
    this.classes.forEach((c, k) => {
      if (c && this.moves[k]?.color === color) out[c.cls] = (out[c.cls] || 0) + 1;
    });
    return out;
  }
}

function sanOf(fen, uci) {
  try {
    const c = new Chess(fen);
    return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return null;
  }
}
