// El ensemble: cinco inteligencias que opinan sobre cada jugada candidata
// y un árbitro que decide. El bot siempre juega con negras.
import { Chess } from '../vendor/chess.js';
import {
  snapshot, play, pvToSan, materialPath, kingZone, pressure, fileOf, uciToObj, clamp,
} from './features.js';

export const AGENTS = [
  { id: 'calc', name: 'Calculador', desc: 'Stockfish 17.1 NNUE, varias líneas a la vez' },
  { id: 'prof', name: 'Profeta', desc: 'Relee más hondo las mejores candidatas' },
  { id: 'lect', name: 'Lector', desc: 'Lee tu intención y tus amenazas' },
  { id: 'atq', name: 'Atacante', desc: 'Busca ataques al rey y sacrificios' },
  { id: 'estr', name: 'Estratega', desc: 'Centro, movilidad y seguridad del rey' },
];

export const INPUTS = ['material', 'ataque', 'defensa', 'centro', 'movilidad', 'fase', 'intención', 'amenaza'];

const BOT = 'b';
const HUMAN = 'w';
const MATE = 90000;

export class Ensemble {
  constructor(engine, emit) {
    this.engine = engine;
    this.emit = emit;
    this.reader = new IntentReader();
    this.prediction = null;
    this.pondering = false;
  }

  reset() {
    this.reader = new IntentReader();
    this.prediction = null;
  }

  // Mientras pensás, el bot lee la posición desde tu lado para predecir tu jugada.
  async ponder(game) {
    const fen = game.fen();
    this.pondering = true;
    this.emit({ type: 'phase', agent: 'lect', text: 'Leyendo tus posibles jugadas mientras pensás…' });
    const res = await this.engine.analyze(fen, {
      multipv: 3,
      movetime: 60000,
      onInfo: (info) => {
        if (!this.pondering) return;
        this.emit({ type: 'ponder', info, san: pvToSan(fen, info.pv, 8), fen });
      },
    });
    this.pondering = false;
    if (!res.lines.length) return null;
    // Probabilidades: softmax sobre la evaluación + afinidad con tu intención.
    const intent = this.reader.last;
    const scored = res.lines.map((l) => {
      let s = l.score / 70;
      if (intent && intent.targets?.length) {
        const to = l.move.slice(2, 4);
        if (intent.targets.includes(to)) s += 0.6;
        if (intent.flank != null && Math.abs(fileOf(to) - intent.flank) <= 1.5) s += 0.3;
      }
      return { ...l, s };
    });
    const mx = Math.max(...scored.map((x) => x.s));
    const ex = scored.map((x) => Math.exp(x.s - mx));
    const sum = ex.reduce((a, b) => a + b, 0);
    this.prediction = scored.map((x, i) => ({
      move: x.move,
      san: pvToSan(fen, [x.move], 1)[0],
      p: ex[i] / sum,
    }));
    this.emit({ type: 'prediction', prediction: this.prediction });
    return this.prediction;
  }

  stopPonder() {
    this.pondering = false;
    this.engine.stop();
  }

  async think(game, timeMs = 3000) {
    const fen = game.fen();
    const now = new Chess(fen);
    const base = snapshot(now, BOT);
    const legal = now.moves({ verbose: true });

    // ¿Acertó la predicción de tu jugada?
    const lastHuman = game.history({ verbose: true }).at(-1);
    if (this.prediction && lastHuman) {
      const hit = this.prediction.find((p) => p.move === lastHuman.lan);
      this.reader.recordPrediction(!!hit && hit === this.prediction[0]);
      this.emit({
        type: 'log',
        kind: hit === this.prediction[0] ? 'ok' : 'info',
        text: hit === this.prediction[0]
          ? `Predije ${lastHuman.san} (${Math.round(hit.p * 100)}%).`
          : `Jugaste ${lastHuman.san}; esperaba ${this.prediction[0].san}.`,
      });
    }

    this.emit({
      type: 'inputs',
      inputs: { ...pick(base, ['material', 'ataque', 'defensa', 'centro', 'movilidad', 'fase']), 'intención': 0, amenaza: 0 },
    });

    if (legal.length === 1) {
      const only = legal[0];
      this.emit({ type: 'log', kind: 'info', text: `Única jugada: ${only.san}.` });
      return { move: only.lan, san: only.san, tag: '', candidates: [], reason: 'única jugada legal' };
    }

    // 2. Calculador: varias líneas principales.
    this.emit({ type: 'phase', agent: 'calc', text: 'Calculando las mejores líneas' });
    const calc = await this.engine.analyze(fen, {
      multipv: Math.min(5, legal.length),
      movetime: Math.round(timeMs * 0.5),
      onInfo: (info) => this.emit({ type: 'info', agent: 'calc', info, san: pvToSan(fen, info.pv, 10), fen }),
    });
    if (!calc.lines.length) {
      const m = legal[0];
      return { move: m.lan, san: m.san, tag: '', candidates: [], reason: 'sin análisis' };
    }

    // 2b. Lector: ¿qué querés hacer? Jugada nula: si yo pasara, ¿cuánto ganarías?
    this.emit({ type: 'phase', agent: 'lect', text: 'Buscando tu amenaza (¿qué harías si yo pasara?)' });
    let threat = null;
    if (!now.inCheck()) {
      threat = await this.threatOf(fen, Math.round(timeMs * 0.12));
      // Ganancia = tu evaluación con jugada extra menos la evaluación real (desde blancas).
      const cap = (x) => Math.max(-2000, Math.min(2000, x));
      if (threat) threat.gain = cap(threat.score) + cap(calc.lines[0].score);
    }
    const intent = this.reader.read(game, threat);
    this.emit({ type: 'intent', intent });
    this.emit({
      type: 'inputs',
      inputs: { 'intención': intent.confidence, amenaza: threat ? clamp(threat.gain / 300, 0, 1) : 0 },
    });

    // 3. Profeta: relee más hondo las candidatas (incluye sacrificios aunque estén más abajo).
    const cands = calc.lines.map((l) => ({
      move: l.move,
      calc: l.score,
      eval: l.score,
      pv: l.pv,
      depth: l.depth,
      wdl: l.wdl,
    }));
    const deep = cands.slice(0, 4).map((c) => c.move);
    this.emit({ type: 'phase', agent: 'prof', text: `Releyendo ${deep.length} candidatas más profundo` });
    const prof = await this.engine.analyze(fen, {
      multipv: deep.length,
      movetime: Math.round(timeMs * 0.38),
      searchmoves: deep,
      onInfo: (info) => this.emit({ type: 'info', agent: 'prof', info, san: pvToSan(fen, info.pv, 14), fen }),
    });
    for (const l of prof.lines) {
      const c = cands.find((x) => x.move === l.move);
      if (c && l.depth >= c.depth) {
        c.prof = l.score;
        c.eval = l.score;
        c.pv = l.pv;
        c.depth = l.depth;
        c.wdl = l.wdl ?? c.wdl;
      }
    }

    // 4. Atacante, Estratega y Lector opinan sobre cada candidata.
    this.emit({ type: 'phase', agent: 'atq', text: 'Midiendo ataque, sacrificios y estructura' });
    for (const c of cands) this.judge(now, base, c, intent, threat);

    // 5. Árbitro.
    this.emit({ type: 'phase', agent: 'arb', text: 'El árbitro combina las cinco opiniones' });
    const decision = this.arbitrate(fen, cands, intent, threat);
    this.emit({ type: 'decision', decision });
    return decision;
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
      movetime: Math.max(250, movetime),
      onInfo: (info) => this.emit({ type: 'info', agent: 'lect', info, san: pvToSan(nullFen, info.pv, 6), fen: nullFen }),
    });
    const l = res.lines[0];
    if (!l) return null;
    const c = new Chess(nullFen);
    const m = play(c, l.move);
    if (!m) return null;
    // `gain` aproxima cuánto ganarías si te dejara jugar dos veces seguidas.
    return { move: l.move, san: m.san, from: m.from, to: m.to, score: l.score, gain: l.score, pv: pvToSan(nullFen, l.pv, 5) };
  }

  judge(now, base, c, intent, threat) {
    const fen = now.fen();
    const after = new Chess(fen);
    const mv = play(after, c.move);
    c.san = mv.san;
    c.isCapture = !!mv.captured;
    c.isCheck = after.inCheck();
    const snapAfter = snapshot(after, BOT);

    // Posición luego de tu mejor respuesta según la línea principal.
    const reply = new Chess(after.fen());
    if (c.pv[1]) play(reply, c.pv[1]);
    const snapReply = snapshot(reply, BOT);

    // Sacrificio: entrego material en mi jugada o en tu respuesta y la línea lo justifica.
    // Cuenta como sacrificio si, tras tu respuesta, quedo abajo y no lo recupero en la jugada siguiente
    // (así un cambio normal —me comés, recapturo— no cuenta).
    const path = materialPath(fen, c.pv, BOT, 9);
    let deficit = 0;
    for (let i = 1; i < Math.min(path.length, 7); i += 2) {
      const d = Math.max(path[i], path[i + 1] ?? path[i]);
      if (d <= -2) deficit = Math.max(deficit, -d);
    }
    const end = path.at(-1) ?? 0;
    c.sacrifice = deficit;
    c.recovers = c.sacrifice && end >= -0.5;

    const checks = countChecks(fen, c.pv, BOT, 7);
    c.atq = clamp(
      (snapReply.ataque - base.ataque) * 1.4 + checks * 0.12 + (c.sacrifice ? 0.35 : 0) + (c.isCheck ? 0.1 : 0),
    );
    c.estr = clamp(
      (snapAfter.centro - base.centro) * 0.9 +
      (snapAfter.movilidad - base.movilidad) * 1.2 +
      (snapAfter.defensa - base.defensa) * 1.1,
    );

    // Lector: ¿la jugada desarma tu plan?
    let lect = 0;
    if (intent.targets?.length) {
      const defBefore = pressure(now, intent.targets, BOT);
      const defAfter = pressure(after, intent.targets, BOT);
      const attBefore = pressure(now, intent.targets, HUMAN);
      const attAfter = pressure(after, intent.targets, HUMAN);
      lect += ((defAfter - defBefore) - (attAfter - attBefore)) * 0.12;
    }
    if (threat && threat.gain > 60) {
      if (mv.to === threat.from) lect += 0.5; // capturo la pieza que amenaza
      const t = new Chess(after.fen());
      const stillThere = play(t, threat.move);
      if (!stillThere) lect += 0.35; // la amenaza ya no es legal
      if (c.pv[1] === threat.move) lect -= 0.4; // igual la ejecutás
    }
    c.lect = clamp(lect * intent.confidence * 1.6);
  }

  arbitrate(fen, cands, intent, threat) {
    const best = Math.max(...cands.map((c) => c.eval));
    const losing = best < -300;
    const W = {
      atq: losing ? 8 : 22,
      estr: losing ? 6 : 14,
      lect: 10 + 22 * intent.confidence,
      sac: 38,
    };
    for (const c of cands) {
      let margin = losing ? 10 : 25;
      if (c.sacrifice && c.eval > -60) margin = 65;
      if (best >= MATE) margin = 0; // con mate a la vista, el más rápido
      c.eligible = c.eval >= best - margin;
      const sacBonus = c.sacrifice && c.eval > -60 ? W.sac * Math.min(1, c.sacrifice / 3) : 0;
      c.bonus = W.atq * c.atq + W.estr * c.estr + W.lect * c.lect + sacBonus;
      c.total = c.eval + (best >= MATE ? 0 : c.bonus);
    }
    const pool = cands.filter((c) => c.eligible);
    pool.sort((a, b) => b.total - a.total);
    const chosen = pool[0];
    const byEval = [...cands].sort((a, b) => b.eval - a.eval);
    const second = byEval.find((c) => c !== chosen);

    let tag = '';
    let reason = '';
    const mateIn = chosen.eval >= MATE ? 100000 - chosen.eval : null;
    if (chosen.sacrifice && chosen.eval >= best - 20 && chosen.eval > -50) {
      tag = '!!';
      reason = `Sacrificio: entrego ${chosen.sacrifice} punto${chosen.sacrifice > 1 ? 's' : ''} de material ` +
        (mateIn ? `y es mate en ${mateIn}.` : chosen.recovers ? 'y la línea lo recupera con intereses.' : 'a cambio de iniciativa sobre tu rey.');
    } else if (mateIn) {
      reason = `Veo mate en ${mateIn}.`;
    } else if (second && chosen.eval - second.eval > 150 && chosen.eval > -200) {
      tag = '!';
      reason = 'Es la única jugada que sostiene la posición.';
    } else if (chosen !== byEval[0]) {
      const lead = topAgent(chosen);
      reason = `${lead.name} inclinó la balanza (cuesta ${Math.max(0, best - chosen.eval)} cp frente a la línea pura).`;
    } else {
      reason = 'Todas las inteligencias coinciden.';
    }
    if (threat && threat.gain > 120 && chosen.lect > 0.15) reason += ` Desarma tu amenaza ${threat.san}.`;

    return {
      move: chosen.move,
      san: chosen.san,
      tag,
      reason,
      eval: chosen.eval,
      wdl: chosen.wdl,
      pv: pvToSan(fen, chosen.pv, 10),
      candidates: cands,
      chosen,
      weights: W,
    };
  }
}

function topAgent(c) {
  const parts = [
    { name: 'El Atacante', v: c.atq },
    { name: 'El Estratega', v: c.estr },
    { name: 'El Lector', v: c.lect },
  ];
  return parts.sort((a, b) => b.v - a.v)[0];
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

// Lee tu forma de jugar: hacia dónde apuntás, si atacás, si cambiás piezas.
class IntentReader {
  constructor() {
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

  read(game, threat) {
    const hist = game.history({ verbose: true });
    const mine = hist.filter((m) => m.color === HUMAN).slice(-6);
    const now = new Chess(game.fen());
    const zone = kingZone(now, BOT);
    const pressureNow = pressure(now, zone, HUMAN);

    // Presión sobre mi rey hace 3 jugadas tuyas.
    const past = new Chess();
    past.loadPgn(game.pgn()); // conserva la posición inicial si la partida arrancó desde un FEN
    for (let i = 0; i < Math.min(6, hist.length); i++) past.undo();
    const pressurePast = pressure(past, kingZone(past, BOT), HUMAN);

    const botKing = zone.length ? zone[0] : 'e8';
    const kingFile = fileOf(kingSquareOf(now, BOT) || botKing);
    const avgFile = mine.length ? mine.reduce((a, m) => a + fileOf(m.to), 0) / mine.length : 3.5;
    const pawnStorm = mine.filter((m) => m.piece === 'p' && Math.abs(fileOf(m.to) - kingFile) <= 1).length;
    const captures = mine.filter((m) => m.captured).length;
    const centerMoves = mine.filter((m) => ['d4', 'e4', 'd5', 'e5', 'c4', 'f4'].includes(m.to)).length;
    const developing = mine.filter((m) => (m.piece === 'n' || m.piece === 'b') && m.from[1] === '1').length +
      mine.filter((m) => m.flags.includes('k') || m.flags.includes('q')).length;

    const plans = [
      {
        label: 'Ataque a mi rey',
        s: 0.18 * (pressureNow - pressurePast) + 0.08 * pressureNow + 0.25 * pawnStorm +
          (Math.abs(avgFile - kingFile) < 1.6 ? 0.25 : 0),
        targets: hottest(now, zone, HUMAN),
      },
      { label: 'Dominar el centro', s: 0.3 * centerMoves, targets: ['d5', 'e5', 'd4', 'e4'] },
      { label: 'Simplificar cambiando piezas', s: 0.35 * captures, targets: [] },
      { label: 'Desarrollo y enroque', s: hist.length < 20 ? 0.22 * developing : 0, targets: [] },
      {
        label: avgFile < 3 ? 'Juego en el flanco de dama' : 'Juego en el flanco de rey',
        s: Math.abs(avgFile - 3.5) > 1.2 ? 0.45 : 0,
        targets: [],
      },
    ];
    if (threat && threat.gain > 100) {
      plans.push({
        label: `Amenaza concreta: ${threat.san}`,
        s: 0.6 + Math.min(1.2, threat.gain / 300),
        targets: [threat.to],
      });
    }
    plans.sort((a, b) => b.s - a.s);
    const top = plans[0];
    const total = plans.reduce((a, p) => a + Math.max(0, p.s), 0) || 1;
    const confidence = clamp(mine.length < 2 ? 0.1 : (Math.max(0, top.s) / total) * Math.min(1, top.s), 0, 1);

    this.last = {
      label: mine.length < 2 ? 'Todavía no se ve tu plan' : top.label,
      confidence,
      targets: top.targets,
      flank: avgFile,
      threat,
      plans: plans.slice(0, 3).map((p) => ({ label: p.label, s: p.s })),
      accuracy: this.accuracy,
      tries: this.tries,
      pressure: pressureNow,
    };
    return this.last;
  }
}

function kingSquareOf(chess, color) {
  for (const row of chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
  return null;
}

// Las casillas de la zona de mi rey que más atacás.
function hottest(chess, zone, by) {
  return zone
    .map((s) => ({ s, n: chess.attackers(s, by).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, 3)
    .map((x) => x.s);
}

export { uciToObj };
