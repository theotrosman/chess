// The ensemble: nine intelligences give their opinion on each candidate and an arbiter decides.
// Golden rule: style only breaks ties. A move is never picked if the deep search
// considers it worse than the best by more than a few centipawns (unless a far
// deeper external analysis, like the Lichess cloud, says otherwise).
import { Chess } from '../vendor/chess.js';
import {
  snapshot, play, pvToSan, kingZone, kingSquare, pressure, fileOf, clamp, pieceSacrifice, mobility, stalemateSacrifice,
} from './features.js';
import { planFor, detectPatterns, strategicFit, ANTI_ENGINE } from './knowledge.js';
import { CHALLENGERS, getAbsorbed, consult } from './oracles.js';

export const AGENTS = [
  { id: 'calc', name: 'Calculator', desc: 'Stockfish NNUE, one deep line' },
  { id: 'prof', name: 'Prophet', desc: 'Verifies the candidates in depth' },
  { id: 'mem', name: 'Memory', desc: '1.4M master games and 3,866 openings' },
  { id: 'lect', name: 'Reader', desc: 'Reads your intent and your threats' },
  { id: 'atq', name: 'Attacker', desc: 'King attacks and sacrifices' },
  { id: 'estr', name: 'Strategist', desc: 'Patterns, structure and endgames' },
  { id: 'orac', name: 'Absorbed', desc: 'Lichess Cloud, ChessDB, endgame tablebases and the models absorbed in the Arena' },
  { id: 'pres', name: 'Pressure', desc: 'Imagines the game many times in parallel and measures how hard it is for the opponent to find the right move' },
  { id: 'boa', name: 'Boa', desc: 'Karpov/Mittens strategy: restrict, never rush to grab pawns, drag it out' },
];

export const INPUTS = ['material', 'ataque', 'defensa', 'centro', 'movilidad', 'fase', 'memoria', 'intención', 'amenaza'];

// Colors: the bot plays black against you, but in the Arena it can play either.
let BOT = 'b';
let HUMAN = 'w';
function setSides(me) {
  BOT = me;
  HUMAN = me === 'w' ? 'b' : 'w';
}
const MATE = 90000;
// Arbiter parameters. The GitHub Actions Arena tunes them on its own (data/params.json):
// Gruff plays a "mutant" with different parameters and keeps whichever wins.
export const DEFAULT_PARAMS = {
  margin: 8, // cp: maximum tolerance versus the best verified move
  ambMargin: 15, // cp: tolerance if the move clearly has better winning chances (WDL)
  sacMargin: 15, // cp: tolerance for a sacrifice that does not lower the winning chances
  ambitionMinW: 25, // ‰ of extra wins that ambMargin requires
  repetition: 45, // cp: penalty for repeating a position when not worse (anti-draw)
  repMargin: 50, // cp: how much worse a repetition-breaking move may be (if still winning)
  oracleMargin: 30, // cp: tolerance if an external analysis of depth ≥ 30 prefers the move
  w: { atq: 5, estr: 5, lect: 3, lectConf: 4, mem: 6, sac: 6, orac: 8, amb: 12, pres: 10, boa: 6, rep: 5, nov: 10, trap: 25 },
};
let GP = structuredClone(DEFAULT_PARAMS);
export function mergeParams(p = {}) {
  return { ...structuredClone(DEFAULT_PARAMS), ...p, w: { ...DEFAULT_PARAMS.w, ...(p.w || {}) } };
}
export function setParams(p = {}) {
  GP = mergeParams(p);
}
export const getParams = () => structuredClone(GP);

export class Ensemble {
  // `imagination`: an optional second engine to imagine games in parallel (Pressure).
  constructor(engine, { openings, explorer, imagination = null, stats = null, errors = null, mind = null }, emit) {
    this.engine = engine;
    // Mind reader (Maia nets): only against humans on the site. Engines are not human, so the Arena has none.
    this.mind = mind;
    this.errors = errors; // error book: positions where it already lost (data/errors.json)
    this.imagination = imagination;
    this.stats = stats; // Arena stats (openings that work best for it against engines)
    // Anti-book (0 to 1): how hard it tries to pull the opponent out of its database with rare moves.
    // In the Arena it is high against the Lichess cloud and ChessDB (out of their database they play Stockfish).
    this.antiBook = 0.2;
    this.openings = openings;
    this.explorer = explorer;
    this.emit = emit;
    this.reader = new IntentReader(openings);
    this.prediction = null;
    this.pondering = false;
  }

  reset() {
    this.reader = new IntentReader(this.openings);
    this.prediction = null;
    this.mind?.reset();
  }

  // The last 8 positions of the game (what the Maia nets look at).
  static fens(game) {
    const h = game.history({ verbose: true });
    return [h[0]?.before ?? game.fen(), ...h.map((m) => m.after)].slice(-8);
  }

  // The Maia nets guess the human's move: what a person of your strength plays here.
  async mindRead(game) {
    if (!this.mind) return null;
    try {
      const hist = Ensemble.fens(game);
      const r = await this.mind.read(hist);
      const lv = r.level;
      this.prediction = r[lv].moves.slice(0, 5).map((m) => ({ move: m.uci, san: m.san, p: m.p }));
      this.emit({ type: 'mind', fen: hist.at(-1), level: lv, moves: r[lv].moves, layers: r[lv].layers, ms: r[lv].ms, rating: this.mind.rating });
      this.emit({ type: 'prediction', prediction: this.prediction });
      return this.prediction;
    } catch (e) {
      this.emit({ type: 'log', kind: 'info', text: `Mind reader unavailable (${e.message}).` });
      return null;
    }
  }

  // While you think, the bot reads the position from your side to predict your move.
  async ponder(game) {
    setSides(game.turn() === 'w' ? 'b' : 'w');
    const fen = game.fen();
    this.pondering = true;
    const mindP = this.mindRead(game);
    this.emit({ type: 'phase', agent: 'lect', text: 'Reading your options while you think' });
    const res = await this.engine.analyze(fen, {
      multipv: 3,
      movetime: 120000,
      onInfo: (info) => {
        if (this.pondering) this.emit({ type: 'ponder', info, san: pvToSan(fen, info.pv, 8), fen });
      },
    });
    this.pondering = false;
    if (await mindP) return this.prediction; // the neural net knows humans better than the heuristic below
    if (!res.lines.length) return null;
    const intent = this.reader.last;
    const masters = this.explorer.cache.get(fen);
    const scored = res.lines.map((l) => {
      let s = l.score / 70;
      const to = l.move.slice(2, 4);
      if (intent?.targets?.includes(to)) s += 0.5;
      const mm = masters?.moves.find((m) => m.uci === l.move);
      if (mm) s += 0.8 * mm.share; // humans play what masters play
      return { ...l, s };
    });
    const mx = Math.max(...scored.map((x) => x.s));
    const ex = scored.map((x) => Math.exp(x.s - mx));
    const sum = ex.reduce((a, b) => a + b, 0);
    this.prediction = scored.map((x, i) => ({ move: x.move, san: pvToSan(fen, [x.move], 1)[0], p: ex[i] / sum }));
    this.emit({ type: 'prediction', prediction: this.prediction });
    return this.prediction;
  }

  stopPonder() {
    this.pondering = false;
    this.engine.stop();
  }

  async think(game, { timeScale = 1, quiet = false } = {}) {
    await this.openings.ready; // only waits on the first move, while the book loads
    setSides(game.turn());
    const fen = game.fen();
    const now = new Chess(fen);
    const base = snapshot(now, BOT);
    const legal = now.moves({ verbose: true });
    const hist = game.history({ verbose: true });
    const ply = hist.length;
    const seen = new Map();
    for (const f of [hist[0]?.before ?? fen, ...hist.map((m) => m.after)]) {
      const k = f.split(' ').slice(0, 4).join(' ');
      seen.set(k, (seen.get(k) || 0) + 1);
    }
    this.seen = seen;

    // Did it predict your move?
    const lastHuman = hist.at(-1);
    if (this.mind && lastHuman && this.lastTrap) {
      if (lastHuman.lan === this.lastTrap.uci) this.emit({ type: 'fell', bait: this.lastTrap });
      this.lastTrap = null;
    }
    if (this.mind && lastHuman) {
      const before = Ensemble.fens(game).slice(0, -1);
      if (before.length) this.mind.observe(before, lastHuman.lan).catch(() => null);
    }
    if (this.prediction && lastHuman) {
      const top = this.prediction[0];
      const hit = top.move === lastHuman.lan;
      this.reader.recordPrediction(hit);
      this.emit({ type: 'log', kind: hit ? 'ok' : 'info', text: hit ? `Predicted ${lastHuman.san} (${Math.round(top.p * 100)}%).` : `You played ${lastHuman.san}; I expected ${top.san}.` });
    }

    // Absorbed models (Arena): queried in parallel while it thinks.
    // The Lichess cloud, ChessDB and the tablebases always vote; absorbed models join them.
    const absorbed = [...new Set(['cloud', 'cdb', 'tb', ...getAbsorbed()])].filter((id) => id !== 'sf' && id !== 'sf18');
    const oraclesP = Promise.all(absorbed.map((id) => consult(id, fen).catch(() => null)));

    // 0. Memory: book and master games.
    this.emit({ type: 'phase', agent: 'mem', text: 'Looking for this position in master games' });
    const [masters, mastersPrev] = await Promise.all([
      ply < 40 ? this.explorer.masters(fen) : null,
      lastHuman && ply < 40 ? this.explorer.masters(lastHuman.before) : null,
    ]);
    const book = this.openings.bookMoves(fen);
    this.emit({
      type: 'inputs',
      inputs: {
        ...pick(base, ['material', 'ataque', 'defensa', 'centro', 'movilidad', 'fase']),
        memoria: masters ? clamp(Math.log10(masters.total + 1) / 6, 0, 1) : book.length ? 0.3 : 0,
        'intención': 0,
        amenaza: 0,
      },
    });
    if (masters?.total) this.emit({ type: 'log', kind: 'info', text: `Memory: ${fmtInt(masters.total)} master games reached this position.` });

    if (legal.length === 1) {
      const only = legal[0];
      this.emit({ type: 'clock', ms: 0, reasons: ['only legal move'] });
      return { move: only.lan, san: only.san, tag: '', candidates: [], reason: 'Only legal move.' };
    }

    // 1. Quick probe to decide how long to think.
    this.emit({ type: 'phase', agent: 'calc', text: 'Probe: how complicated is this position?' });
    let changes = 0;
    let lastBest = null;
    const probe = await this.engine.analyze(fen, {
      multipv: Math.min(2, legal.length),
      movetime: 300,
      onInfo: (info) => {
        if (info.multipv === 1) {
          if (lastBest && info.move !== lastBest && info.depth > 6) changes++;
          lastBest = info.move;
        }
        this.emit({ type: 'info', agent: 'calc', info, san: pvToSan(fen, info.pv, 10), fen });
      },
    });
    const budget = this.decideTime(now, probe.lines, changes, masters, book, ply);
    if (timeScale !== 1) budget.ms = Math.max(250, Math.round(budget.ms * timeScale));
    this.emit({ type: 'clock', ms: budget.ms, reasons: budget.reasons });

    // 2. Calculator: a single line, as deep as possible (like plain Stockfish).
    // Analyzing several lines at once costs a lot of depth, so the alternatives
    // are only checked by the Prophet, with the transposition table already warm.
    this.emit({ type: 'phase', agent: 'calc', text: 'Main search, one line as deep as possible' });
    const calc = budget.ms > 0
      ? await this.engine.analyze(fen, {
        multipv: 1,
        movetime: Math.round(budget.ms * 0.6),
        onInfo: (info) => this.emit({ type: 'info', agent: 'calc', info, san: pvToSan(fen, info.pv, 12), fen }),
      })
      : probe;
    const main = calc.lines[0] || probe.lines[0];
    const lines = [main, ...probe.lines.filter((l) => l.move !== main.move)].slice(0, 2);
    const cands = lines.map((l) => ({ move: l.move, calc: l.score, eval: l.score, pv: l.pv, depth: l.depth, wdl: l.wdl, verified: false, main: l === main }));

    // Memory proposes master moves the engine did not list.
    const mastersTop = (masters?.moves || []).filter((m) => m.games >= 20).slice(0, 1);
    for (const m of mastersTop) {
      if (!cands.find((c) => c.move === m.uci) && legal.find((x) => x.lan === m.uci)) {
        cands.push({ move: m.uci, calc: null, eval: -Infinity, pv: [m.uci], depth: 0, fromMemory: true, verified: false });
      }
    }

    // Absorbed models: their moves become candidates and the Prophet verifies them.
    const oracles = [];
    if (absorbed.length || getAbsorbed().includes('sf')) { // sf18 no vota: reemplaza al motor
      this.emit({ type: 'phase', agent: 'orac', text: 'Querying the Lichess cloud, ChessDB and the endgame tablebases' });
      for (const o of await oraclesP) if (o) oracles.push(o);
      if (getAbsorbed().includes('sf') && budget.ms > 0) {
        const sf = await consult('sf', fen, this.engine, Math.round(budget.ms * 0.2));
        if (sf) oracles.push(sf);
      }
      for (const o of oracles) {
        if (!cands.find((c) => c.move === o.move)) cands.push({ move: o.move, calc: null, eval: -Infinity, pv: [o.move], depth: 0, fromOracle: true, verified: false });
        const label = CHALLENGERS.find((c) => c.id === o.source)?.name;
        this.emit({ type: 'log', kind: 'info', text: `${label} suggests ${pvToSan(fen, [o.move], 1)[0]}${o.exact ? ' (perfect)' : o.depth ? ` (depth ${o.depth})` : ''}.` });
      }
    }

    // Error book: if it already lost in this position, the good move always gets verified.
    const errBook = (this.errors || globalThis.CABRA_ERRORS)?.[fen.split(' ').slice(0, 4).join(' ')] || null;
    if (errBook) {
      if (legal.find((x) => x.lan === errBook.best) && !cands.find((c) => c.move === errBook.best)) {
        cands.push({ move: errBook.best, calc: null, eval: -Infinity, pv: [errBook.best], depth: 0, fromErrors: true, verified: false });
      }
      const bads = Object.entries(errBook.bad).map(([u, b]) => `${b.san || u} (−${(b.loss / 100).toFixed(1)})`).join(', ');
      this.emit({ type: 'log', kind: 'info', text: `Error book: I already lost here with ${bads}. Trying ${pvToSan(fen, [errBook.best], 1)[0]}.` });
    }
    this.errBook = errBook;

    // 3. Reader: your threat (null move) and your plan.
    let threat = null;
    if (!now.inCheck() && budget.ms >= 1500) {
      this.emit({ type: 'phase', agent: 'lect', text: 'Looking for your threat: what would you do if I passed?' });
      threat = await this.threatOf(fen, Math.max(200, Math.round(budget.ms * 0.06)));
      const cap = (x) => Math.max(-2000, Math.min(2000, x));
      if (threat) threat.gain = threat.real ? cap(threat.score) + cap(lines[0].score) : 0;
    }
    const intent = this.reader.read(game, threat, { mastersPrev, masters });
    this.emit({ type: 'intent', intent });
    this.emit({ type: 'inputs', inputs: { 'intención': intent.confidence, amenaza: threat ? clamp(threat.gain / 300, 0, 1) : 0 } });

    // 4. Prophet: verifies the candidates in depth (only verified moves can win).
    const deep = [...new Set([...cands.slice(0, 4), ...cands.filter((c) => c.fromErrors)].map((c) => c.move))].slice(0, 5);
    this.emit({ type: 'phase', agent: 'prof', text: `Verifying ${deep.length} candidates in depth` });
    // Pressure: while the Prophet verifies, another engine imagines the game from each candidate.
    const imagP = this.imagine(fen, cands.slice(0, 4).map((c) => c.move), budget.ms);
    const prof = budget.ms > 0
      ? await this.engine.analyze(fen, {
        multipv: deep.length,
        movetime: Math.max(300, Math.round(budget.ms * 0.32)),
        searchmoves: deep,
        onInfo: (info) => this.emit({ type: 'info', agent: 'prof', info, san: pvToSan(fen, info.pv, 16), fen }),
      })
      : { lines: [] };
    for (const l of prof.lines) {
      const c = cands.find((x) => x.move === l.move);
      if (c) Object.assign(c, { prof: l.score, eval: l.score, pv: l.pv, depth: l.depth, wdl: l.wdl ?? c.wdl, verified: true });
    }
    // If the Prophet did not get to the main move, the main search rules.
    if (!cands.find((c) => c.main)?.verified) {
      for (const c of cands) c.verified = !!c.main;
    }
    // Anti-repetition: if the main move repeats a position while ahead,
    // the moves that do NOT repeat are searched deeply, to have something to break the pattern with.
    const keyAfter = (u) => { const c = new Chess(fen); return play(c, u) ? c.fen().split(' ').slice(0, 4).join(' ') : null; };
    const loopsBack = (pv) => {
      const c = new Chess(fen);
      for (const u of pv.slice(0, 6)) {
        if (!play(c, u)) break;
        if ((this.seen.get(c.fen().split(' ').slice(0, 4).join(' ')) || 0) > 0) return true;
      }
      return false;
    };
    const mainC = cands.find((c) => c.main);
    this.repCut = null;
    if (mainC && mainC.eval > 15 && mainC.eval < MATE && budget.ms > 0 && (loopsBack(mainC.pv) || (this.seen.get(keyAfter(mainC.move)) || 0) > 0)) {
      const fresh = legal.map((m) => m.lan).filter((u) => !(this.seen.get(keyAfter(u)) || 0));
      if (fresh.length) {
        this.emit({ type: 'phase', agent: 'estr', text: 'Repetition pattern: looking for a way to break it' });
        const alt = await this.engine.analyze(fen, {
          multipv: Math.min(3, fresh.length),
          movetime: Math.max(300, Math.round(budget.ms * 0.3)),
          searchmoves: fresh,
          onInfo: (info) => this.emit({ type: 'info', agent: 'estr', info, san: pvToSan(fen, info.pv, 10), fen }),
        });
        for (const l of alt.lines) {
          let c = cands.find((x) => x.move === l.move);
          if (!c) { c = { move: l.move, calc: null }; cands.push(c); }
          Object.assign(c, { eval: l.score, pv: l.pv, depth: l.depth, wdl: l.wdl, verified: true, antiRep: true });
        }
        this.repCut = { mainEval: mainC.eval, options: alt.lines.length };
      }
    }
    for (const c of cands) if (c.pv) c.loopsBack = loopsBack(c.pv);
    const live = cands.filter((c) => c.eval > -Infinity);
    const imagined = await imagP;
    // Mind reader: among the near-best moves, which one sets you a trap?
    if (this.mind && budget.ms > 0) await this.trapScan(game, cands).catch(() => null);
    this.lastTrace = { main, prof: prof.lines[0], oracles, masters, imagined, budget, book };

    // 5. Memoria, Atacante, Estratega y Lector opinan.
    this.emit({ type: 'phase', agent: 'atq', text: 'Weighing attack, sacrifices, patterns and theory' });
    for (const c of live) {
      this.judge(now, base, c, intent, threat, masters, book);
      // Vote of the absorbed models, weighted by the depth of their analysis.
      const votes = oracles.filter((o) => o.move === c.move);
      c.orac = clamp(votes.reduce((a, o) => a + (o.exact ? 1 : Math.min(1, (o.depth || 20) / 40)), 0));
      c.deepOracle = votes.some((o) => o.exact || (o.depth || 0) >= 30);
      const im = imagined?.[c.move];
      c.pres = im ? im.pressure : 0;
      c.imag = im || null;
    }
    // Tablebases are exact: if they speak, they rule.
    const tb = oracles.find((o) => o.exact);
    if (tb) {
      const c = live.find((x) => x.move === tb.move) || cands.find((x) => x.move === tb.move);
      if (c) {
        Object.assign(c, { eval: tb.score, verified: true, tablebase: true });
        if (!live.includes(c)) live.push(c);
        if (!c.san) this.judge(now, base, c, intent, threat, masters, book);
      }
    }

    // 6. Arbiter.
    this.emit({ type: 'phase', agent: 'arb', text: `The arbiter combines ${oracles.length ? 'seven' : 'six'} opinions` });
    const decision = this.arbitrate(fen, live, intent, threat);
    decision.thinkMs = budget.ms;
    decision.trap = decision.chosen?.trap >= 0.2 ? decision.chosen.trapInfo.bait : null;
    this.lastTrap = decision.trap;
    this.emit({ type: 'decision', decision });
    return decision;
  }

  // How long to think: more if the best moves are close, if the best one changes
  // between depths or if there is a lot of tension; almost nothing in known theory or a decided game.
  decideTime(now, lines, changes, masters, book, ply) {
    const reasons = [];
    const s1 = lines[0]?.score ?? 0;
    const s2 = lines[1]?.score ?? s1 - 999;
    if (Math.abs(s1) >= MATE) return { ms: 600, reasons: ['mate in sight'] };
    const gap = s1 - s2;
    let c = 0;
    if (gap < 25) { c += 0.4; reasons.push('several moves almost equal'); }
    else if (gap < 80) c += 0.25;
    else if (gap > 250) reasons.push('one move is clearly best');
    if (changes >= 2) { c += Math.min(0.3, changes * 0.08); reasons.push(`the best move changed ${changes} times`); }
    const caps = now.moves({ verbose: true }).filter((m) => m.captured).length;
    if (now.inCheck() || caps >= 3) { c += 0.15; reasons.push('tense position'); }
    const phase = snapshot(now, BOT).fase;
    if (phase > 0.35 && phase < 0.9) c += 0.15;
    if (Math.abs(s1) > 500) { c *= 0.5; reasons.push('the game is decided'); }
    let ms = Math.round(1500 + 10500 * clamp(c, 0, 1));
    const theory = (masters?.moves?.[0]?.games ?? 0) >= 200 || (book.length && ply < 16);
    if (theory && gap < 60) {
      ms = Math.min(ms, 1500);
      reasons.unshift('known theory');
    }
    if (!reasons.length) reasons.push('quiet position');
    return { ms, reasons };
  }

  async threatOf(fen, movetime) {
    const parts = fen.split(' ');
    parts[1] = HUMAN;
    parts[3] = '-';
    const nullFen = parts.join(' ');
    try {
      new Chess(nullFen);
    } catch {
      return null;
    }
    const res = await this.engine.analyze(nullFen, {
      multipv: 1,
      movetime,
      onInfo: (info) => this.emit({ type: 'info', agent: 'lect', info, san: pvToSan(nullFen, info.pv, 6), fen: nullFen, hidden: true }),
    });
    const l = res.lines[0];
    if (!l) return null;
    const c = new Chess(nullFen);
    const m = play(c, l.move);
    if (!m) return null;
    // It is only a real threat if it captures, checks or leads to mate.
    const real = !!m.captured || /[+#]/.test(m.san) || Math.abs(l.score) >= MATE;
    return { move: l.move, san: m.san, from: m.from, to: m.to, score: l.score, gain: 0, real, pv: pvToSan(nullFen, l.pv, 5) };
  }

  judge(now, base, c, intent, threat, masters, book) {
    const fen = now.fen();
    const after = new Chess(fen);
    const mv = play(after, c.move);
    c.san = mv.san;
    c.isCheck = after.inCheck();
    c.knownError = this.errBook?.bad?.[c.move]?.loss || 0;
    c.repeatCount = this.seen?.get(after.fen().split(' ').slice(0, 4).join(' ')) || 0;
    c.repeats = c.repeatCount > 0;
    const snapAfter = snapshot(after, BOT);
    const reply = new Chess(after.fen());
    if (c.pv[1]) play(reply, c.pv[1]);
    const snapReply = snapshot(reply, BOT);

    // Piece sacrifice (chess.com criterion: knight, bishop, rook or queen; pawns do not count).
    const sac = pieceSacrifice(fen, c.pv, BOT, 9);
    c.sacrifice = sac ? sac.deficit : 0;
    c.sacPiece = sac?.piece || null;
    c.recovers = false;

    // Boa (Karpov, Mittens): when ahead, take moves away from the opponent and never rush to grab pawns.
    const opp = HUMAN;
    const mobBefore = mobility(fen, opp) ?? 20;
    const mobAfter = mobility(after.fen(), opp) ?? 20;
    c.boa = clamp((mobBefore - mobAfter) / 10 - (mv.captured === 'p' ? 0.35 : 0));

    // Repertoire: closed openings that bother engines, plus the ones that work best in the Arena.
    const fams = this.openings.families?.(after.fen()) || [];
    const anti = fams.some((n) => ANTI_ENGINE[BOT].test(n));
    const learned = this.stats?.openings || {};
    const bestLearned = Math.max(0, ...fams.map((n) => {
      const st = learned[n.split(':')[0].trim()];
      return st && st.n >= 4 ? st.score - 0.5 : 0;
    }));
    // Own repertoire (Arena): Bayesian average of this move's score in this position
    // (with one win and one loss as a prior, so it does not trust a handful of games).
    const own = globalThis.CABRA_REPERTOIRE?.[fen.split(' ').slice(0, 4).join(' ')]?.[c.move];
    c.repData = own ? { n: own.n, score: (own.pts + 1) / (own.n + 2) } : null;
    const ownBonus = own && own.n >= 3 ? (c.repData.score - 0.5) * 2 : 0;
    c.rep = clamp((fams.length ? (anti ? 0.5 : 0) + bestLearned * 2 : 0) + ownBonus);

    const checks = countChecks(fen, c.pv, BOT, 7);
    c.atq = clamp((snapReply.ataque - base.ataque) * 1.4 + checks * 0.12 + (c.sacrifice ? 0.35 : 0) + (c.isCheck ? 0.1 : 0));
    c.estr = clamp(
      (snapAfter.centro - base.centro) * 0.7 + (snapAfter.movilidad - base.movilidad) * 0.9 +
      (snapAfter.defensa - base.defensa) * 0.9 + strategicFit(now, after, mv, BOT),
    );

    // Memory: how often and how successfully masters play it.
    const mm = masters?.moves.find((m) => m.uci === c.move);
    if (mm) {
      c.mem = clamp(0.5 * Math.min(1, Math.log10(mm.games + 1) / 3) + 2 * (mm.score - 0.45));
      c.memInfo = mm;
    } else if (book.includes(c.move)) c.mem = 0.3;
    else c.mem = masters && masters.total > 500 ? -0.1 : 0;
    // Novelty: moves almost nobody played lead to positions databases do not know.
    const ply = (now.history?.() || []).length;
    c.novelty = !masters || !masters.total ? 0 : !mm ? 1 : mm.games < 5 ? 0.7 : mm.games < 50 ? 0.2 : -0.3;
    if (!masters && !book.length) c.novelty = 0;

    // Reader: does the move defuse your plan?
    let lect = 0;
    if (intent.targets?.length) {
      const d = (pressure(after, intent.targets, BOT) - pressure(now, intent.targets, BOT)) -
        (pressure(after, intent.targets, HUMAN) - pressure(now, intent.targets, HUMAN));
      lect += d * 0.12;
    }
    if (threat && threat.gain > 60) {
      if (mv.to === threat.from) lect += 0.5;
      const t = new Chess(after.fen());
      if (!play(t, threat.move)) lect += 0.35;
      if (c.pv[1] === threat.move) lect -= 0.4;
    }
    c.lect = clamp(lect * Math.max(0.3, intent.confidence) * 1.6);
  }

  // Traps: for each near-best move, the Maia net predicts how a human of your level answers,
  // and a short search prices each of those answers. A move where the natural-looking reply
  // loses material is worth more against a person than an equally good quiet move.
  async trapScan(game, cands) {
    const verified = cands.filter((c) => c.verified && c.eval > -Infinity).sort((a, b) => b.eval - a.eval);
    if (verified.length < 2) return;
    const best = verified[0].eval;
    if (Math.abs(best) >= MATE) return;
    const P = this.params ?? GP;
    const pool = verified.filter((c) => c.eval >= best - Math.max(P.margin, P.ambMargin, P.sacMargin)).slice(0, 4);
    if (pool.length < 2) return;
    this.emit({ type: 'phase', agent: 'lect', text: `Mind reader: testing ${pool.length} moves for traps` });
    const base = Ensemble.fens(game);
    const scan = [];
    for (const c of pool) {
      const g = new Chess(game.fen());
      if (!play(g, c.move)) continue;
      const replies = (await this.mind.quick([...base, g.fen()].slice(-8))).filter((m) => m.p >= 0.03).slice(0, 6);
      if (!replies.length) continue;
      const res = await this.engine.analyze(g.fen(), { multipv: replies.length, movetime: 220, searchmoves: replies.map((r) => r.uci) });
      const val = (l) => Math.max(-1500, Math.min(1500, -l.score)); // from Gruff's side
      const priced = replies.map((r) => ({ ...r, line: res.lines.find((l) => l.move === r.uci) })).filter((r) => r.line);
      if (!priced.length) continue;
      const floor = Math.min(c.eval + 30, ...priced.map((r) => val(r.line)));
      let exp = 0;
      let bait = null;
      for (const r of priced) {
        r.gain = Math.min(1000, Math.max(0, val(r.line) - floor));
        exp += r.p * r.gain;
        if (r.gain >= 120 && r.p >= 0.08 && (!bait || r.p * r.gain > bait.p * bait.gain)) bait = r;
      }
      c.trap = clamp(exp / 120, 0, 1);
      c.trapInfo = { exp, bait: bait && { uci: bait.uci, san: bait.san, p: bait.p, gain: bait.gain } };
      scan.push({ move: c.move, san: c.san ?? g.history().at(-1), eval: c.eval, trap: c.trap, exp, bait: c.trapInfo.bait, replies: priced.map((r) => ({ san: r.san, p: r.p, gain: r.gain })) });
    }
    this.emit({ type: 'traps', level: this.mind.level, scan });
  }

  arbitrate(fen, cands, intent, threat) {
    const P = this.params ?? GP; // each instance can have its own (Gruff against its mutant)
    // A move that completes threefold repetition is worth exactly a draw (0).
    for (const c of cands) if (c.repeatCount >= 2 && c.eval < MATE) { c.evalRaw = c.eval; c.eval = 0; }
    const verified = cands.filter((c) => c.verified);
    const best = Math.max(...verified.map((c) => c.eval));
    const top = verified.find((c) => c.eval === best);
    // Does the best move enter a repetition pattern while ahead? Then it can be broken.
    const repPattern = top && best > 15 && best < MATE && (top.repeats || top.loopsBack);
    const W = { ...P.w, lect: P.w.lect + P.w.lectConf * intent.confidence };
    // Winning and losing chances (Stockfish WDL model, per mille) of the best move.
    const topW = top?.wdl?.[0] ?? null;
    const topL = top?.wdl?.[2] ?? null;
    for (const c of cands) {
      const w = c.wdl?.[0];
      const l = c.wdl?.[2];
      // Ambition: how much more (or less) this move wins than the best one by evaluation.
      c.amb = w != null && topW != null ? clamp(((w - l) - (topW - topL)) / 150) : 0;
      let ok = c.eval >= best - P.margin;
      if (!ok && w != null && topW != null && c.eval >= best - P.ambMargin && w >= topW + P.ambitionMinW && l <= topL + 5) {
        ok = true;
        c.ambitious = true;
      }
      if (!ok && c.sacrifice && c.eval > -60 && c.eval >= best - P.sacMargin && (w == null || topW == null || w >= topW)) ok = true;
      // Pressure: a near-equal move that leaves the opponent a single good reply.
      if (!ok && c.pres >= 0.5 && c.eval >= best - P.ambMargin && (w == null || topW == null || w >= topW - 10)) ok = true;
      // Breaking the repetition: if I am better, a move that does not repeat and stays positive is valid
      // even if it is a bit worse (repeating would mean settling for 0).
      if (!ok && repPattern && !c.repeats && !c.loopsBack && c.eval >= Math.max(15, best - P.repMargin)) { ok = true; c.cutsRep = true; }
      // A far deeper external analysis (Lichess cloud at depth 30+) weighs more than ours.
      if (!ok && c.deepOracle && c.eval >= best - P.oracleMargin) ok = true;
      c.eligible = c.verified && (best >= MATE ? c.eval === best : ok);
      // A move that already cost it a game (later deep analysis) is never repeated.
      if (c.knownError) c.eligible = false;
      const sacBonus = c.sacrifice && c.eval > -60 ? W.sac * Math.min(1, c.sacrifice / 3) : 0;
      // Anti-draw: if I am not worse, I do not repeat; if I am lost, I look for the repetition.
      // Anti-draw: penalty for repeating (or for a line that returns to a seen position) if I am not worse;
      // if I am lost, repetition is good.
      const repHit = c.repeats ? 1 : c.loopsBack ? 0.5 : 0;
      const rep = repHit ? (best > -40 ? -P.repetition * repHit * (repPattern ? 2 : 1) : best < -80 ? P.repetition * repHit : 0) : 0;
      const ahead = best >= 50 && best < MATE;
      const ab = this.antiBook ?? 0;
      c.bonus = W.atq * c.atq + W.estr * c.estr + W.lect * c.lect + W.mem * c.mem * (1 - 0.8 * ab) + W.nov * ab * (c.novelty || 0) + W.orac * (c.orac || 0) + W.amb * c.amb +
        W.pres * (c.pres || 0) + (ahead ? W.boa * (c.boa || 0) : 0) + W.rep * (c.rep || 0) + (W.trap ?? 0) * (c.trap || 0) + sacBonus + rep;
      c.total = c.eval + (best >= MATE ? 0 : c.bonus);
    }
    let pool = cands.filter((c) => c.eligible).sort((a, b) => b.total - a.total);
    if (!pool.length) pool = [...verified].filter((c) => !c.knownError).sort((a, b) => b.eval - a.eval);
    if (!pool.length) pool = [...verified].sort((a, b) => b.eval - a.eval);
    const exact = cands.find((c) => c.tablebase);
    const chosen = exact || pool[0];
    const byEval = [...verified].sort((a, b) => b.eval - a.eval);
    const second = byEval.find((c) => c !== chosen);

    let tag = '';
    let reason;
    const mateIn = chosen.eval >= MATE ? 100000 - chosen.eval : null;
    const avoidedThreefold = cands.find((c) => c.repeatCount >= 2 && (c.evalRaw ?? 0) > 15 && c !== chosen);
    const avoidedError = cands.find((c) => c.knownError && c !== chosen);
    if (avoidedError) {
      reason = `Error book: I already lost in this position with ${avoidedError.san}; now I play something else.`;
    } else if (avoidedThreefold) {
      reason = `Avoids threefold repetition: ${avoidedThreefold.san} would be a draw and I am better.`;
    } else if (repPattern && !chosen.repeats && !chosen.loopsBack && chosen !== top) {
      reason = `Breaks the repetition: ${top.san} repeated the position, and when ahead I don't settle for a draw.`;
    } else if (chosen.tablebase) {
      reason = 'Endgame tablebase: perfect play in this position.';
    } else if (Math.abs(chosen.eval ?? 999) <= 60 && (!second || second.eval < -150) && stalemateSacrifice(fen, chosen.pv || [chosen.move], BOT)) {
      tag = '!!';
      reason = 'Stalemate sacrifice: I give up material so I have no legal moves left, and a lost game becomes a draw.';
    } else if (chosen.sacPiece && chosen.eval > -50 && (second ? second.eval < 600 : best < 600)) {
      tag = '!!';
      reason = `${{ n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen' }[chosen.sacPiece]} sacrifice: I give up ${chosen.sacrifice} points of material ` +
        (mateIn ? `and it is mate in ${mateIn}.` : chosen.recovers ? 'and the line wins it back with interest.' : 'for the initiative against your king.');
    } else if (mateIn) {
      reason = `I see mate in ${mateIn}.`;
    } else if (second && chosen.eval - second.eval > 150 && chosen.eval > -200) {
      tag = '!';
      reason = 'The only move that holds the position.';
    } else if (chosen.trapInfo?.bait && chosen.trap >= 0.2) {
      const b = chosen.trapInfo.bait;
      reason = `Trap: ${b.san} looks natural (${Math.round(b.p * 100)}% of players at your level would play it), but it loses ${(b.gain / 100).toFixed(1)}.`;
    } else if (chosen !== byEval[0] && chosen.pres >= 0.4) {
      reason = `Pressure: ${chosen.imag?.note || 'leaves the opponent few good replies'}.`;
    } else if (chosen !== byEval[0] && chosen.amb > 0.05 && chosen.wdl && top?.wdl) {
      reason = `Plays to win: picks the line with better winning chances (${Math.round(chosen.wdl[0] / 10)}% vs ${Math.round(top.wdl[0] / 10)}%).`;
    } else if ((this.antiBook ?? 0) >= 0.5 && chosen.novelty >= 0.7 && chosen !== byEval[0]) {
      reason = 'Novelty: almost nobody has played this; it pulls the opponent out of its database.';
    } else if (chosen.memInfo && chosen.memInfo.games >= 50) {
      reason = `Theory: played by ${fmtInt(chosen.memInfo.games)} masters (scoring ${Math.round(chosen.memInfo.score * 100)}%).`;
    } else if (chosen !== byEval[0]) {
      reason = `${topAgent(chosen)} broke the tie between equivalent moves.`;
    } else {
      reason = 'All intelligences agree.';
    }
    if (threat && threat.gain > 120 && chosen.lect > 0.15) reason += ` Defuses your idea ${threat.san}.`;

    const trace = this.buildTrace(fen, chosen, cands);
    return { move: chosen.move, san: chosen.san, tag, reason, eval: chosen.eval, wdl: chosen.wdl, pv: pvToSan(fen, chosen.pv, 10), candidates: cands, chosen, weights: W, trace };
  }

  // Imagination: for each candidate, the opponent replies several times picking at random among its
  // best replies (the way a real opponent could slip) and we measure how it ends.
  // Runs on another engine, in parallel with the Prophet.
  async imagine(fen, moves, budgetMs) {
    const eng = this.imagination;
    if (!eng || budgetMs < 600 || !moves.length) return {};
    // The more imagined games, the better the estimate: between 2 and 6 per candidate depending on time.
    const playouts = Math.max(2, Math.min(6, Math.round(budgetMs / 700)));
    const per = Math.max(50, Math.round((budgetMs * 0.6) / (moves.length * (2 + playouts))));
    const out = {};
    for (const mv of moves) {
      const after = new Chess(fen);
      if (!play(after, mv)) continue;
      if (after.isGameOver()) continue;
      // 1) how many good replies does the opponent have?
      const r = await eng.analyze(after.fen(), { multipv: 3, movetime: per * 2 });
      const ls = r.lines;
      if (!ls.length) continue;
      const s1 = ls[0].score;
      const good = ls.filter((l) => s1 - l.score <= 40).length;
      const gap = ls[1] ? clamp((s1 - ls[1].score) / 150, 0, 1) : 1;
      // 2) imagined games: the opponent picks with probability proportional to each reply's quality.
      let sum = 0;
      let n = 0;
      let errs = 0;
      for (let k = 0; k < playouts && ls.length > 1; k++) {
        const pick = ls[Math.random() < 0.6 ? 0 : 1 + Math.floor(Math.random() * (ls.length - 1))];
        if (pick !== ls[0] && s1 - pick.score > 60) errs++;
        const c2 = new Chess(after.fen());
        if (!play(c2, pick.move) || c2.isGameOver()) continue;
        const r2 = await eng.analyze(c2.fen(), { multipv: 1, movetime: per });
        if (r2.lines[0]) { sum += r2.lines[0].score; n++; }
      }
      const practical = n ? sum / n : -s1;
      const pressure = clamp(0.55 * gap + 0.25 * (good <= 1 ? 1 : good === 2 ? 0.4 : 0) + clamp((practical + s1) / 300, 0, 0.4));
      out[mv] = {
        pressure, good, gap, practical, games: n + 1,
        note: good <= 1 ? 'the opponent has only one good reply' : `${good} good replies for the opponent`,
        errs,
      };
      this.emit({ type: 'imagine', move: pvToSan(fen, [mv], 1)[0], data: out[mv] });
    }
    return out;
  }

  // The sources behind each decision, to show them in the panel.
  buildTrace(fen, chosen, cands) {
    const t = this.lastTrace || {};
    const src = [];
    if (t.main) src.push({ k: 'Stockfish (main search)', v: `depth ${t.main.depth} · ${fmtEval(t.main.score)}`, ref: 'Nasu 2018 (NNUE)' });
    if (t.prof) src.push({ k: 'Prophet (verification)', v: `depth ${t.prof.depth} on ${cands.filter((c) => c.verified).length} candidates` });
    if (chosen.wdl) src.push({ k: 'WDL model', v: `win ${Math.round(chosen.wdl[0] / 10)}% · draw ${Math.round(chosen.wdl[1] / 10)}% · loss ${Math.round(chosen.wdl[2] / 10)}%` });
    for (const o of t.oracles || []) {
      const name = { cloud: 'Lichess Cloud', cdb: 'ChessDB', tb: 'Syzygy tablebases', sf: 'Cross-check' }[o.source] || o.source;
      src.push({ k: name, v: `${pvToSan(fen, [o.move], 1)[0]}${o.exact ? ' (exact)' : ` · depth ${o.depth}`}${o.move === chosen.move ? ' ✓' : ''}` });
    }
    if (t.masters?.total) {
      const mm = t.masters.moves.find((m) => m.uci === chosen.move);
      src.push({ k: 'Master games', v: mm ? `${fmtInt(mm.games)} of ${fmtInt(t.masters.total)} · scoring ${Math.round(mm.score * 100)}%` : `${fmtInt(t.masters.total)} games, new move`, ref: 'Lichess masters' });
    }
    const im = t.imagined || {};
    const nImag = Object.values(im).reduce((a, x) => a + x.games, 0);
    if (nImag) src.push({ k: 'Imagined games', v: `${nImag} in parallel · ${chosen.imag ? chosen.imag.note : 'no data for this move'}`, ref: 'Monte Carlo' });
    if (chosen.sacPiece) src.push({ k: 'Piece sacrifice', v: `${chosen.sacrifice} points`, ref: 'chess.com criterion' });
    if (chosen.repData?.n >= 3) src.push({ k: 'Own repertoire', v: `${chosen.repData.n} Arena games · scoring ${Math.round(chosen.repData.score * 100)}%`, ref: 'Bayesian average' });
    else if (chosen.rep) src.push({ k: 'Repertoire', v: 'leads to an opening engines dislike' });
    if (this.errBook) src.push({ k: 'Error book', v: `already lost here with ${Object.values(this.errBook.bad).map((b) => b.san).join(', ')}`, ref: 'learned from its losses' });
    return src;
  }
}

function topAgent(c) {
  return [
    { name: 'The Attacker', v: c.atq },
    { name: 'The Strategist', v: c.estr },
    { name: 'The Reader', v: c.lect },
    { name: 'Memory', v: c.mem },
    { name: 'The absorbed models', v: (c.orac || 0) * 1.2 },
    { name: 'Ambition', v: (c.amb || 0) * 1.5 },
    { name: 'Pressure', v: (c.pres || 0) * 1.6 },
    { name: 'The Boa', v: (c.boa || 0) },
  ].sort((a, b) => b.v - a.v)[0].name;
}

function countChecks(fen, pv, color, plies) {
  const c = new Chess(fen);
  let n = 0;
  for (const u of pv.slice(0, plies)) {
    const mover = c.turn();
    if (!play(c, u)) break;
    if (mover === color && c.inCheck()) n++;
  }
  return n;
}

function pick(o, keys) {
  const r = {};
  for (const k of keys) r[k] = o[k];
  return r;
}

export const fmtInt = (n) => n.toLocaleString('en-US');
const fmtEval = (sc) => (Math.abs(sc) >= MATE ? (sc > 0 ? `M${100000 - sc}` : `-M${100000 + sc}`) : `${sc >= 0 ? '+' : ''}${(sc / 100).toFixed(2)}`);

// Reads your style by comparing it with theory, master games and known patterns.
class IntentReader {
  constructor(openings) {
    this.openings = openings;
    this.hits = 0;
    this.tries = 0;
    this.last = null;
  }

  recordPrediction(hit) {
    this.tries++;
    if (hit) this.hits++;
  }

  get accuracy() {
    return this.tries ? this.hits / this.tries : 0;
  }

  read(game, threat, { mastersPrev, masters } = {}) {
    const hist = game.history({ verbose: true });
    const mine = hist.filter((m) => m.color === HUMAN).slice(-6);
    const now = new Chess(game.fen());
    const zone = kingZone(now, BOT);
    const pressureNow = pressure(now, zone, HUMAN);
    const past = new Chess();
    past.loadPgn(game.pgn());
    for (let i = 0; i < Math.min(6, hist.length); i++) past.undo();
    const pressurePast = pressure(past, kingZone(past, BOT), HUMAN);

    const kingFile = fileOf(kingSquare(now, BOT) || (BOT === 'b' ? 'e8' : 'e1'));
    const avgFile = mine.length ? mine.reduce((a, m) => a + fileOf(m.to), 0) / mine.length : 3.5;
    const pawnStorm = mine.filter((m) => m.piece === 'p' && Math.abs(fileOf(m.to) - kingFile) <= 1).length;
    const captures = mine.filter((m) => m.captured).length;
    const centerMoves = mine.filter((m) => ['d4', 'e4', 'd5', 'e5', 'c4', 'f4'].includes(m.to)).length;

    // Theory and masters.
    const { opening, lastBookPly, outOfBook } = this.openings.identify(game);
    const plan = planFor(opening?.name);
    const lastMine = hist.filter((m) => m.color === HUMAN).at(-1);
    let mastersNote = null;
    if (lastMine && mastersPrev) {
      const mm = mastersPrev.moves.find((m) => m.uci === lastMine.lan);
      if (mm) mastersNote = `${lastMine.san} was chosen by ${Math.round(mm.share * 100)}% of masters (${fmtInt(mm.games)} games, scoring ${Math.round(mm.score * 100)}%).`;
      else if (mastersPrev.total > 0) mastersNote = `${lastMine.san} does not appear in ${fmtInt(mastersPrev.total)} master games: you left theory.`;
    }
    const similar = masters?.topGames?.slice(0, 3) || [];
    const patterns = detectPatterns(now, hist.length);

    const plans = [
      {
        label: 'Ataque a mi rey',
        s: 0.18 * (pressureNow - pressurePast) + 0.08 * pressureNow + 0.25 * pawnStorm + (Math.abs(avgFile - kingFile) < 1.6 ? 0.25 : 0),
        targets: hottest(now, zone, HUMAN),
      },
      { label: 'Control the center', s: 0.3 * centerMoves, targets: ['d5', 'e5', 'd4', 'e4'] },
      { label: 'Simplify by trading pieces', s: 0.35 * captures, targets: [] },
      { label: avgFile < 3 ? 'Queenside play' : 'Kingside play', s: Math.abs(avgFile - 3.5) > 1.2 ? 0.45 : 0, targets: [] },
    ];
    if (plan && hist.length < 30) {
      plans.push({ label: `Typical plan: ${plan[HUMAN]}`, s: outOfBook ? 0.5 : 0.8, targets: plan.breaks[HUMAN] });
    }
    for (const p of patterns) {
      if (p.id === 'opposite') plans.push({ label: 'Pawn storm against my king (opposite castling)', s: 0.5 + 0.2 * pawnStorm, targets: hottest(now, zone, HUMAN) });
      if (p.id === `passed-${HUMAN}`) plans.push({ label: 'Push your passed pawn', s: 0.7, targets: p.squares });
      if (p.id === `king-center-${BOT}`) plans.push({ label: 'Open the center against my uncastled king', s: 0.7, targets: ['e5', 'd5', 'e6'] });
    }
    if (threat && threat.gain > 100) {
      plans.push({ label: `Concrete threat: ${threat.san}`, s: 0.6 + Math.min(1.2, threat.gain / 300), targets: [threat.to] });
    }
    plans.sort((a, b) => b.s - a.s);
    const top = plans[0];
    const total = plans.reduce((a, p) => a + Math.max(0, p.s), 0) || 1;
    const confidence = clamp(mine.length < 2 ? 0.1 : (Math.max(0, top.s) / total) * Math.min(1, top.s) + (plan ? 0.1 : 0), 0, 1);

    this.last = {
      label: mine.length < 2 && !plan ? 'Your plan is not clear yet' : top.label,
      confidence,
      targets: top.targets,
      flank: avgFile,
      threat,
      plans: plans.slice(0, 4).map((p) => ({ label: p.label, s: p.s })),
      accuracy: this.accuracy,
      tries: this.tries,
      pressure: pressureNow,
      opening,
      plan,
      lastBookPly,
      outOfBook,
      mastersNote,
      similar,
      patterns,
    };
    return this.last;
  }
}

function hottest(chess, zone, by) {
  return zone
    .map((s) => ({ s, n: chess.attackers(s, by).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, 3)
    .map((x) => x.s);
}
