// El ensemble: seis inteligencias opinan sobre cada candidata y un árbitro decide.
// Regla de oro: el estilo sólo desempata. Nunca se elige una jugada que la búsqueda profunda
// considere peor que la mejor por más de MARGIN centipeones.
import { Chess } from '../vendor/chess.js';
import {
  snapshot, play, pvToSan, materialPath, kingZone, kingSquare, pressure, fileOf, clamp,
} from './features.js';
import { planFor, detectPatterns, strategicFit } from './knowledge.js';
import { CHALLENGERS, getAbsorbed, consult } from './oracles.js';

export const AGENTS = [
  { id: 'calc', name: 'Calculador', desc: 'Stockfish 17.1 NNUE, varias líneas a la vez' },
  { id: 'prof', name: 'Profeta', desc: 'Verifica en profundidad las candidatas' },
  { id: 'mem', name: 'Memoria', desc: '1,4 M de partidas de maestros y 3.866 aperturas' },
  { id: 'lect', name: 'Lector', desc: 'Lee tu intención y tus amenazas' },
  { id: 'atq', name: 'Atacante', desc: 'Ataques al rey y sacrificios' },
  { id: 'estr', name: 'Estratega', desc: 'Patrones, estructura y finales' },
  { id: 'orac', name: 'Absorbidos', desc: 'Modelos que le ganaron en la Arena y ahora votan' },
];

export const INPUTS = ['material', 'ataque', 'defensa', 'centro', 'movilidad', 'fase', 'memoria', 'intención', 'amenaza'];

// Colores: el bot juega con negras contra vos, pero en la Arena puede jugar con cualquiera.
let BOT = 'b';
let HUMAN = 'w';
function setSides(me) {
  BOT = me;
  HUMAN = me === 'w' ? 'b' : 'w';
}
const MATE = 90000;
// Parámetros del árbitro. La Arena de GitHub Actions los ajusta sola (data/params.json):
// juega La Cabra contra un "mutante" con parámetros distintos y se queda con el que gana.
export const DEFAULT_PARAMS = {
  margin: 8, // cp: tolerancia máxima frente a la mejor jugada verificada
  ambMargin: 15, // cp: tolerancia si la jugada tiene claramente más chances de ganar (WDL)
  sacMargin: 15, // cp: tolerancia para un sacrificio que no baja las chances de ganar
  ambitionMinW: 25, // ‰ de victoria extra que exige ambMargin
  repetition: 15, // cp: castigo por repetir posición cuando no estoy peor
  w: { atq: 5, estr: 5, lect: 3, lectConf: 4, mem: 6, sac: 6, orac: 8, amb: 12 },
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
  constructor(engine, { openings, explorer }, emit) {
    this.engine = engine;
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
  }

  // Mientras pensás, el bot lee la posición desde tu lado para predecir tu jugada.
  async ponder(game) {
    setSides(game.turn() === 'w' ? 'b' : 'w');
    const fen = game.fen();
    this.pondering = true;
    this.emit({ type: 'phase', agent: 'lect', text: 'Leyendo tus opciones mientras pensás' });
    const res = await this.engine.analyze(fen, {
      multipv: 3,
      movetime: 120000,
      onInfo: (info) => {
        if (this.pondering) this.emit({ type: 'ponder', info, san: pvToSan(fen, info.pv, 8), fen });
      },
    });
    this.pondering = false;
    if (!res.lines.length) return null;
    const intent = this.reader.last;
    const masters = this.explorer.cache.get(fen);
    const scored = res.lines.map((l) => {
      let s = l.score / 70;
      const to = l.move.slice(2, 4);
      if (intent?.targets?.includes(to)) s += 0.5;
      const mm = masters?.moves.find((m) => m.uci === l.move);
      if (mm) s += 0.8 * mm.share; // los humanos juegan lo que juegan los maestros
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
    await this.openings.ready; // sólo espera en la primera jugada, mientras carga el libro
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

    // ¿Acertó la predicción de tu jugada?
    const lastHuman = hist.at(-1);
    if (this.prediction && lastHuman) {
      const top = this.prediction[0];
      const hit = top.move === lastHuman.lan;
      this.reader.recordPrediction(hit);
      this.emit({ type: 'log', kind: hit ? 'ok' : 'info', text: hit ? `Predije ${lastHuman.san} (${Math.round(top.p * 100)}%).` : `Jugaste ${lastHuman.san}; esperaba ${top.san}.` });
    }

    // Modelos absorbidos (Arena): se consultan en paralelo mientras piensa.
    const absorbed = getAbsorbed().filter((id) => id !== 'sf' && id !== 'sf18');
    const oraclesP = Promise.all(absorbed.map((id) => consult(id, fen).catch(() => null)));

    // 0. Memoria: libro y partidas de maestros.
    this.emit({ type: 'phase', agent: 'mem', text: 'Buscando esta posición en partidas de maestros' });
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
    if (masters?.total) this.emit({ type: 'log', kind: 'info', text: `Memoria: ${fmtInt(masters.total)} partidas de maestros llegaron a esta posición.` });

    if (legal.length === 1) {
      const only = legal[0];
      this.emit({ type: 'clock', ms: 0, reasons: ['única jugada legal'] });
      return { move: only.lan, san: only.san, tag: '', candidates: [], reason: 'Única jugada legal.' };
    }

    // 1. Sondeo rápido para decidir cuánto pensar.
    this.emit({ type: 'phase', agent: 'calc', text: 'Sondeo: ¿qué tan complicada es la posición?' });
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

    // 2. Calculador: una sola línea, lo más profunda posible (como Stockfish puro).
    // Analizar varias líneas a la vez cuesta mucha profundidad, así que las alternativas
    // sólo las mira el Profeta, con la tabla de transposición ya caliente.
    this.emit({ type: 'phase', agent: 'calc', text: 'Búsqueda principal, una sola línea a fondo' });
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

    // La Memoria propone jugadas de maestros que el motor no listó.
    const mastersTop = (masters?.moves || []).filter((m) => m.games >= 20).slice(0, 1);
    for (const m of mastersTop) {
      if (!cands.find((c) => c.move === m.uci) && legal.find((x) => x.lan === m.uci)) {
        cands.push({ move: m.uci, calc: null, eval: -Infinity, pv: [m.uci], depth: 0, fromMemory: true, verified: false });
      }
    }

    // Absorbidos: sus jugadas entran como candidatas y el Profeta las verifica.
    const oracles = [];
    if (absorbed.length || getAbsorbed().includes('sf')) { // sf18 no vota: reemplaza al motor
      this.emit({ type: 'phase', agent: 'orac', text: `Consultando a ${getAbsorbed().filter((id) => id !== 'sf18').map((id) => CHALLENGERS.find((c) => c.id === id)?.name).join(', ')}` });
      for (const o of await oraclesP) if (o) oracles.push(o);
      if (getAbsorbed().includes('sf') && budget.ms > 0) {
        const sf = await consult('sf', fen, this.engine, Math.round(budget.ms * 0.2));
        if (sf) oracles.push(sf);
      }
      for (const o of oracles) {
        if (!cands.find((c) => c.move === o.move)) cands.push({ move: o.move, calc: null, eval: -Infinity, pv: [o.move], depth: 0, fromOracle: true, verified: false });
        const label = CHALLENGERS.find((c) => c.id === o.source)?.name;
        this.emit({ type: 'log', kind: 'info', text: `${label} propone ${pvToSan(fen, [o.move], 1)[0]}${o.exact ? ' (perfecto)' : o.depth ? ` (prof. ${o.depth})` : ''}.` });
      }
    }

    // 3. Lector: tu amenaza (jugada nula) y tu plan.
    let threat = null;
    if (!now.inCheck() && budget.ms >= 1500) {
      this.emit({ type: 'phase', agent: 'lect', text: 'Buscando tu amenaza: ¿qué harías si yo pasara?' });
      threat = await this.threatOf(fen, Math.max(200, Math.round(budget.ms * 0.06)));
      const cap = (x) => Math.max(-2000, Math.min(2000, x));
      if (threat) threat.gain = threat.real ? cap(threat.score) + cap(lines[0].score) : 0;
    }
    const intent = this.reader.read(game, threat, { mastersPrev, masters });
    this.emit({ type: 'intent', intent });
    this.emit({ type: 'inputs', inputs: { 'intención': intent.confidence, amenaza: threat ? clamp(threat.gain / 300, 0, 1) : 0 } });

    // 4. Profeta: verifica en profundidad las candidatas (sólo las verificadas pueden ganar).
    const deep = cands.slice(0, 4).map((c) => c.move);
    this.emit({ type: 'phase', agent: 'prof', text: `Verificando ${deep.length} candidatas en profundidad` });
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
    // Si el Profeta no llegó a mirar la jugada principal, manda la búsqueda principal.
    if (!cands.find((c) => c.main)?.verified) {
      for (const c of cands) c.verified = !!c.main;
    }
    const live = cands.filter((c) => c.eval > -Infinity);

    // 5. Memoria, Atacante, Estratega y Lector opinan.
    this.emit({ type: 'phase', agent: 'atq', text: 'Midiendo ataque, sacrificios, patrones y teoría' });
    for (const c of live) {
      this.judge(now, base, c, intent, threat, masters, book);
      // Voto de los absorbidos, pesado por la profundidad de su análisis.
      c.orac = clamp(oracles.filter((o) => o.move === c.move).reduce((a, o) => a + (o.exact ? 1 : Math.min(1, (o.depth || 20) / 40)), 0));
    }
    // Las tablas de finales son exactas: si hablan, mandan.
    const tb = oracles.find((o) => o.exact);
    if (tb) {
      const c = live.find((x) => x.move === tb.move) || cands.find((x) => x.move === tb.move);
      if (c) {
        Object.assign(c, { eval: tb.score, verified: true, tablebase: true });
        if (!live.includes(c)) live.push(c);
        if (!c.san) this.judge(now, base, c, intent, threat, masters, book);
      }
    }

    // 6. Árbitro.
    this.emit({ type: 'phase', agent: 'arb', text: `El árbitro combina ${oracles.length ? 'siete' : 'seis'} opiniones` });
    const decision = this.arbitrate(fen, live, intent, threat);
    decision.thinkMs = budget.ms;
    this.emit({ type: 'decision', decision });
    return decision;
  }

  // Cuánto pensar: más tiempo si las mejores jugadas están parejas, si la mejor cambia
  // entre profundidades o si hay mucha tensión; casi nada con teoría conocida o la partida decidida.
  decideTime(now, lines, changes, masters, book, ply) {
    const reasons = [];
    const s1 = lines[0]?.score ?? 0;
    const s2 = lines[1]?.score ?? s1 - 999;
    if (Math.abs(s1) >= MATE) return { ms: 600, reasons: ['mate a la vista'] };
    const gap = s1 - s2;
    let c = 0;
    if (gap < 25) { c += 0.4; reasons.push('varias jugadas casi iguales'); }
    else if (gap < 80) c += 0.25;
    else if (gap > 250) reasons.push('hay una jugada claramente mejor');
    if (changes >= 2) { c += Math.min(0.3, changes * 0.08); reasons.push(`la mejor jugada cambió ${changes} veces`); }
    const caps = now.moves({ verbose: true }).filter((m) => m.captured).length;
    if (now.inCheck() || caps >= 3) { c += 0.15; reasons.push('posición tensa'); }
    const phase = snapshot(now, BOT).fase;
    if (phase > 0.35 && phase < 0.9) c += 0.15;
    if (Math.abs(s1) > 500) { c *= 0.5; reasons.push('la partida está decidida'); }
    let ms = Math.round(900 + 8100 * clamp(c, 0, 1));
    const theory = (masters?.moves?.[0]?.games ?? 0) >= 200 || (book.length && ply < 16);
    if (theory && gap < 60) {
      ms = Math.min(ms, 1500);
      reasons.unshift('teoría conocida');
    }
    if (!reasons.length) reasons.push('posición tranquila');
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
    // Sólo es una amenaza real si captura, da jaque o lleva a mate.
    const real = !!m.captured || /[+#]/.test(m.san) || Math.abs(l.score) >= MATE;
    return { move: l.move, san: m.san, from: m.from, to: m.to, score: l.score, gain: 0, real, pv: pvToSan(nullFen, l.pv, 5) };
  }

  judge(now, base, c, intent, threat, masters, book) {
    const fen = now.fen();
    const after = new Chess(fen);
    const mv = play(after, c.move);
    c.san = mv.san;
    c.isCheck = after.inCheck();
    c.repeats = (this.seen?.get(after.fen().split(' ').slice(0, 4).join(' ')) || 0) > 0;
    const snapAfter = snapshot(after, BOT);
    const reply = new Chess(after.fen());
    if (c.pv[1]) play(reply, c.pv[1]);
    const snapReply = snapshot(reply, BOT);

    // Sacrificio: tras tu respuesta quedo abajo y no lo recupero en la jugada siguiente.
    const path = materialPath(fen, c.pv, BOT, 9);
    let deficit = 0;
    for (let i = 1; i < Math.min(path.length, 7); i += 2) {
      const d = Math.max(path[i], path[i + 1] ?? path[i]);
      if (d <= -2) deficit = Math.max(deficit, -d);
    }
    c.sacrifice = deficit;
    c.recovers = deficit && (path.at(-1) ?? 0) >= -0.5;

    const checks = countChecks(fen, c.pv, BOT, 7);
    c.atq = clamp((snapReply.ataque - base.ataque) * 1.4 + checks * 0.12 + (c.sacrifice ? 0.35 : 0) + (c.isCheck ? 0.1 : 0));
    c.estr = clamp(
      (snapAfter.centro - base.centro) * 0.7 + (snapAfter.movilidad - base.movilidad) * 0.9 +
      (snapAfter.defensa - base.defensa) * 0.9 + strategicFit(now, after, mv, BOT),
    );

    // Memoria: qué tan jugada y qué tan exitosa es entre maestros.
    const mm = masters?.moves.find((m) => m.uci === c.move);
    if (mm) {
      c.mem = clamp(0.5 * Math.min(1, Math.log10(mm.games + 1) / 3) + 2 * (mm.score - 0.45));
      c.memInfo = mm;
    } else if (book.includes(c.move)) c.mem = 0.3;
    else c.mem = masters && masters.total > 500 ? -0.1 : 0;

    // Lector: ¿la jugada desarma tu plan?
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

  arbitrate(fen, cands, intent, threat) {
    const P = this.params ?? GP; // cada instancia puede tener los suyos (La Cabra contra su mutante)
    const verified = cands.filter((c) => c.verified);
    const best = Math.max(...verified.map((c) => c.eval));
    const top = verified.find((c) => c.eval === best);
    const W = { ...P.w, lect: P.w.lect + P.w.lectConf * intent.confidence };
    // Chances de ganar y perder (modelo WDL de Stockfish, en milésimas) de la mejor jugada.
    const topW = top?.wdl?.[0] ?? null;
    const topL = top?.wdl?.[2] ?? null;
    for (const c of cands) {
      const w = c.wdl?.[0];
      const l = c.wdl?.[2];
      // Ambición: cuánto más (o menos) gana esta jugada que la mejor por evaluación.
      c.amb = w != null && topW != null ? clamp(((w - l) - (topW - topL)) / 150) : 0;
      let ok = c.eval >= best - P.margin;
      if (!ok && w != null && topW != null && c.eval >= best - P.ambMargin && w >= topW + P.ambitionMinW && l <= topL + 5) {
        ok = true;
        c.ambitious = true;
      }
      if (!ok && c.sacrifice && c.eval > -60 && c.eval >= best - P.sacMargin && (w == null || topW == null || w >= topW)) ok = true;
      c.eligible = c.verified && (best >= MATE ? c.eval === best : ok);
      const sacBonus = c.sacrifice && c.eval > -60 ? W.sac * Math.min(1, c.sacrifice / 3) : 0;
      // Anti-tablas: si no estoy peor, no repito; si estoy perdido, busco la repetición.
      const rep = c.repeats ? (best > -40 ? -P.repetition : best < -80 ? P.repetition : 0) : 0;
      c.bonus = W.atq * c.atq + W.estr * c.estr + W.lect * c.lect + W.mem * c.mem + W.orac * (c.orac || 0) + W.amb * c.amb + sacBonus + rep;
      c.total = c.eval + (best >= MATE ? 0 : c.bonus);
    }
    const pool = cands.filter((c) => c.eligible).sort((a, b) => b.total - a.total);
    const exact = cands.find((c) => c.tablebase);
    const chosen = exact || pool[0];
    const byEval = [...verified].sort((a, b) => b.eval - a.eval);
    const second = byEval.find((c) => c !== chosen);

    let tag = '';
    let reason;
    const mateIn = chosen.eval >= MATE ? 100000 - chosen.eval : null;
    if (chosen.tablebase) {
      reason = 'Tablas de finales: juego perfecto en esta posición.';
    } else if (chosen.sacrifice && chosen.eval > -50) {
      tag = '!!';
      reason = `Sacrificio: entrego ${chosen.sacrifice} punto${chosen.sacrifice > 1 ? 's' : ''} de material ` +
        (mateIn ? `y es mate en ${mateIn}.` : chosen.recovers ? 'y la línea lo recupera con intereses.' : 'a cambio de iniciativa sobre tu rey.');
    } else if (mateIn) {
      reason = `Veo mate en ${mateIn}.`;
    } else if (second && chosen.eval - second.eval > 150 && chosen.eval > -200) {
      tag = '!';
      reason = 'Es la única jugada que sostiene la posición.';
    } else if (chosen !== byEval[0] && chosen.amb > 0.05 && chosen.wdl && top?.wdl) {
      reason = `Juega a ganar: elige la línea con más chances de victoria (${Math.round(chosen.wdl[0] / 10)}% contra ${Math.round(top.wdl[0] / 10)}%).`;
    } else if (chosen.memInfo && chosen.memInfo.games >= 50) {
      reason = `Teoría: la jugaron ${fmtInt(chosen.memInfo.games)} maestros (puntúan ${Math.round(chosen.memInfo.score * 100)}%).`;
    } else if (chosen !== byEval[0]) {
      reason = `${topAgent(chosen)} desempató entre jugadas equivalentes.`;
    } else {
      reason = 'Todas las inteligencias coinciden.';
    }
    if (threat && threat.gain > 120 && chosen.lect > 0.15) reason += ` Desarma tu idea ${threat.san}.`;

    return { move: chosen.move, san: chosen.san, tag, reason, eval: chosen.eval, wdl: chosen.wdl, pv: pvToSan(fen, chosen.pv, 10), candidates: cands, chosen, weights: W };
  }
}

function topAgent(c) {
  return [
    { name: 'El Atacante', v: c.atq },
    { name: 'El Estratega', v: c.estr },
    { name: 'El Lector', v: c.lect },
    { name: 'La Memoria', v: c.mem },
    { name: 'Los absorbidos', v: (c.orac || 0) * 1.2 },
    { name: 'La ambición', v: (c.amb || 0) * 1.5 },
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

export const fmtInt = (n) => n.toLocaleString('es-AR');

// Lee tu forma de jugar comparándola con la teoría, con partidas de maestros y con patrones conocidos.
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

    // Teoría y maestros.
    const { opening, lastBookPly, outOfBook } = this.openings.identify(game);
    const plan = planFor(opening?.name);
    const lastMine = hist.filter((m) => m.color === HUMAN).at(-1);
    let mastersNote = null;
    if (lastMine && mastersPrev) {
      const mm = mastersPrev.moves.find((m) => m.uci === lastMine.lan);
      if (mm) mastersNote = `${lastMine.san} la eligió el ${Math.round(mm.share * 100)}% de los maestros (${fmtInt(mm.games)} partidas, puntuaron ${Math.round(mm.score * 100)}%).`;
      else if (mastersPrev.total > 0) mastersNote = `${lastMine.san} no aparece en ${fmtInt(mastersPrev.total)} partidas de maestros: saliste de la teoría.`;
    }
    const similar = masters?.topGames?.slice(0, 3) || [];
    const patterns = detectPatterns(now, hist.length);

    const plans = [
      {
        label: 'Ataque a mi rey',
        s: 0.18 * (pressureNow - pressurePast) + 0.08 * pressureNow + 0.25 * pawnStorm + (Math.abs(avgFile - kingFile) < 1.6 ? 0.25 : 0),
        targets: hottest(now, zone, HUMAN),
      },
      { label: 'Dominar el centro', s: 0.3 * centerMoves, targets: ['d5', 'e5', 'd4', 'e4'] },
      { label: 'Simplificar cambiando piezas', s: 0.35 * captures, targets: [] },
      { label: avgFile < 3 ? 'Juego en el flanco de dama' : 'Juego en el flanco de rey', s: Math.abs(avgFile - 3.5) > 1.2 ? 0.45 : 0, targets: [] },
    ];
    if (plan && hist.length < 30) {
      plans.push({ label: `Plan típico: ${plan[HUMAN]}`, s: outOfBook ? 0.5 : 0.8, targets: plan.breaks[HUMAN] });
    }
    for (const p of patterns) {
      if (p.id === 'opposite') plans.push({ label: 'Tormenta de peones contra mi rey (enroques opuestos)', s: 0.5 + 0.2 * pawnStorm, targets: hottest(now, zone, HUMAN) });
      if (p.id === `passed-${HUMAN}`) plans.push({ label: 'Empujar tu peón pasado', s: 0.7, targets: p.squares });
      if (p.id === `king-center-${BOT}`) plans.push({ label: 'Abrir el centro contra mi rey sin enrocar', s: 0.7, targets: ['e5', 'd5', 'e6'] });
    }
    if (threat && threat.gain > 100) {
      plans.push({ label: `Amenaza concreta: ${threat.san}`, s: 0.6 + Math.min(1.2, threat.gain / 300), targets: [threat.to] });
    }
    plans.sort((a, b) => b.s - a.s);
    const top = plans[0];
    const total = plans.reduce((a, p) => a + Math.max(0, p.s), 0) || 1;
    const confidence = clamp(mine.length < 2 ? 0.1 : (Math.max(0, top.s) / total) * Math.min(1, top.s) + (plan ? 0.1 : 0), 0, 1);

    this.last = {
      label: mine.length < 2 && !plan ? 'Todavía no se ve tu plan' : top.label,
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
