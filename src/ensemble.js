// El ensemble: nueve inteligencias opinan sobre cada candidata y un árbitro decide.
// Regla de oro: el estilo sólo desempata. Nunca se elige una jugada que la búsqueda profunda
// considere peor que la mejor por más de unos pocos centipeones (salvo que un análisis
// externo mucho más profundo, como la nube de Lichess, diga lo contrario).
import { Chess } from '../vendor/chess.js';
import {
  snapshot, play, pvToSan, kingZone, kingSquare, pressure, fileOf, clamp, pieceSacrifice, mobility,
} from './features.js';
import { planFor, detectPatterns, strategicFit, ANTI_ENGINE } from './knowledge.js';
import { CHALLENGERS, getAbsorbed, consult } from './oracles.js';

export const AGENTS = [
  { id: 'calc', name: 'Calculador', desc: 'Stockfish NNUE, una línea a fondo' },
  { id: 'prof', name: 'Profeta', desc: 'Verifica en profundidad las candidatas' },
  { id: 'mem', name: 'Memoria', desc: '1,4 M de partidas de maestros y 3.866 aperturas' },
  { id: 'lect', name: 'Lector', desc: 'Lee tu intención y tus amenazas' },
  { id: 'atq', name: 'Atacante', desc: 'Ataques al rey y sacrificios' },
  { id: 'estr', name: 'Estratega', desc: 'Patrones, estructura y finales' },
  { id: 'orac', name: 'Absorbidos', desc: 'Nube de Lichess, ChessDB, tablas de finales y los modelos absorbidos en la Arena' },
  { id: 'pres', name: 'Presión', desc: 'Imagina la partida varias veces en paralelo y mide cuánto le cuesta al rival acertar' },
  { id: 'boa', name: 'Boa', desc: 'Estrategia Karpov/Mittens: restringir, no apurarse a comer peones, alargar' },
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
  repetition: 45, // cp: castigo por repetir posición cuando no estoy peor (anti-tablas)
  repMargin: 50, // cp: hasta cuánto peor puede ser una jugada que corta una repetición (si sigue ganando)
  oracleMargin: 30, // cp: tolerancia si un análisis externo de profundidad ≥ 30 prefiere la jugada
  w: { atq: 5, estr: 5, lect: 3, lectConf: 4, mem: 6, sac: 6, orac: 8, amb: 12, pres: 10, boa: 6, rep: 5, nov: 10 },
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
  // `imagination`: un segundo motor opcional para imaginar partidas en paralelo (Presión).
  constructor(engine, { openings, explorer, imagination = null, stats = null, errors = null }, emit) {
    this.engine = engine;
    this.errors = errors; // libro de errores: posiciones donde ya perdió (data/errors.json)
    this.imagination = imagination;
    this.stats = stats; // estadísticas de la Arena (aperturas que mejor le funcionan contra motores)
    // Anti-libro (0 a 1): cuánto busca sacar al rival de su base de datos con jugadas poco jugadas.
    // En la Arena es alto contra la nube de Lichess y ChessDB (fuera de su base juegan con Stockfish).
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
    // La nube de Lichess, ChessDB y las tablas de finales votan siempre; los absorbidos se suman.
    const absorbed = [...new Set(['cloud', 'cdb', 'tb', ...getAbsorbed()])].filter((id) => id !== 'sf' && id !== 'sf18');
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
      this.emit({ type: 'phase', agent: 'orac', text: 'Consultando la nube de Lichess, ChessDB y las tablas de finales' });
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

    // Libro de errores: si en esta posición ya perdió, la jugada buena entra sí o sí a verificarse.
    const errBook = (this.errors || globalThis.CABRA_ERRORS)?.[fen.split(' ').slice(0, 4).join(' ')] || null;
    if (errBook) {
      if (legal.find((x) => x.lan === errBook.best) && !cands.find((c) => c.move === errBook.best)) {
        cands.push({ move: errBook.best, calc: null, eval: -Infinity, pv: [errBook.best], depth: 0, fromErrors: true, verified: false });
      }
      const bads = Object.entries(errBook.bad).map(([u, b]) => `${b.san || u} (−${(b.loss / 100).toFixed(1)})`).join(', ');
      this.emit({ type: 'log', kind: 'info', text: `Libro de errores: acá ya perdí con ${bads}. Pruebo ${pvToSan(fen, [errBook.best], 1)[0]}.` });
    }
    this.errBook = errBook;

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
    const deep = [...new Set([...cands.slice(0, 4), ...cands.filter((c) => c.fromErrors)].map((c) => c.move))].slice(0, 5);
    this.emit({ type: 'phase', agent: 'prof', text: `Verificando ${deep.length} candidatas en profundidad` });
    // Presión: mientras el Profeta verifica, otro motor imagina la partida desde cada candidata.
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
    // Si el Profeta no llegó a mirar la jugada principal, manda la búsqueda principal.
    if (!cands.find((c) => c.main)?.verified) {
      for (const c of cands) c.verified = !!c.main;
    }
    // Anti-repetición: si la jugada principal repite una posición estando mejor,
    // se buscan a fondo las jugadas que NO repiten, para tener con qué cortar el patrón.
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
        this.emit({ type: 'phase', agent: 'estr', text: 'Patrón de repetición: busco cómo cortarlo' });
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
    this.lastTrace = { main, prof: prof.lines[0], oracles, masters, imagined, budget, book };

    // 5. Memoria, Atacante, Estratega y Lector opinan.
    this.emit({ type: 'phase', agent: 'atq', text: 'Midiendo ataque, sacrificios, patrones y teoría' });
    for (const c of live) {
      this.judge(now, base, c, intent, threat, masters, book);
      // Voto de los absorbidos, pesado por la profundidad de su análisis.
      const votes = oracles.filter((o) => o.move === c.move);
      c.orac = clamp(votes.reduce((a, o) => a + (o.exact ? 1 : Math.min(1, (o.depth || 20) / 40)), 0));
      c.deepOracle = votes.some((o) => o.exact || (o.depth || 0) >= 30);
      const im = imagined?.[c.move];
      c.pres = im ? im.pressure : 0;
      c.imag = im || null;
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
    c.knownError = this.errBook?.bad?.[c.move]?.loss || 0;
    c.repeatCount = this.seen?.get(after.fen().split(' ').slice(0, 4).join(' ')) || 0;
    c.repeats = c.repeatCount > 0;
    const snapAfter = snapshot(after, BOT);
    const reply = new Chess(after.fen());
    if (c.pv[1]) play(reply, c.pv[1]);
    const snapReply = snapshot(reply, BOT);

    // Sacrificio de pieza (criterio chess.com: caballo, alfil, torre o dama; los peones no cuentan).
    const sac = pieceSacrifice(fen, c.pv, BOT, 9);
    c.sacrifice = sac ? sac.deficit : 0;
    c.sacPiece = sac?.piece || null;
    c.recovers = false;

    // Boa (Karpov, Mittens): con ventaja, quitarle jugadas al rival y no apurarse a comer peones.
    const opp = HUMAN;
    const mobBefore = mobility(fen, opp) ?? 20;
    const mobAfter = mobility(after.fen(), opp) ?? 20;
    c.boa = clamp((mobBefore - mobAfter) / 10 - (mv.captured === 'p' ? 0.35 : 0));

    // Repertorio: aperturas cerradas que incomodan a los motores, y las que mejor le funcionan en la Arena.
    const fams = this.openings.families?.(after.fen()) || [];
    const anti = fams.some((n) => ANTI_ENGINE[BOT].test(n));
    const learned = this.stats?.openings || {};
    const bestLearned = Math.max(0, ...fams.map((n) => {
      const st = learned[n.split(':')[0].trim()];
      return st && st.n >= 4 ? st.score - 0.5 : 0;
    }));
    // Repertorio propio (Arena): promedio bayesiano del puntaje de esta jugada en esta posición
    // (con una partida ganada y una perdida "de prior", para no confiarse con pocas partidas).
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

    // Memoria: qué tan jugada y qué tan exitosa es entre maestros.
    const mm = masters?.moves.find((m) => m.uci === c.move);
    if (mm) {
      c.mem = clamp(0.5 * Math.min(1, Math.log10(mm.games + 1) / 3) + 2 * (mm.score - 0.45));
      c.memInfo = mm;
    } else if (book.includes(c.move)) c.mem = 0.3;
    else c.mem = masters && masters.total > 500 ? -0.1 : 0;
    // Novedad: jugadas que casi nadie jugó llevan a posiciones que las bases de datos no conocen.
    const ply = (now.history?.() || []).length;
    c.novelty = !masters || !masters.total ? 0 : !mm ? 1 : mm.games < 5 ? 0.7 : mm.games < 50 ? 0.2 : -0.3;
    if (!masters && !book.length) c.novelty = 0;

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
    // Una jugada que completa la triple repetición vale exactamente tablas (0).
    for (const c of cands) if (c.repeatCount >= 2 && c.eval < MATE) { c.evalRaw = c.eval; c.eval = 0; }
    const verified = cands.filter((c) => c.verified);
    const best = Math.max(...verified.map((c) => c.eval));
    const top = verified.find((c) => c.eval === best);
    // ¿La mejor jugada entra en un patrón de repetición estando mejor? Entonces se puede cortar.
    const repPattern = top && best > 15 && best < MATE && (top.repeats || top.loopsBack);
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
      // Presión: una jugada casi igual que le deja al rival una sola respuesta buena.
      if (!ok && c.pres >= 0.5 && c.eval >= best - P.ambMargin && (w == null || topW == null || w >= topW - 10)) ok = true;
      // Cortar la repetición: si estoy mejor, una jugada que no repite y sigue siendo positiva es válida
      // aunque sea un poco peor (repetir sería conformarse con 0).
      if (!ok && repPattern && !c.repeats && !c.loopsBack && c.eval >= Math.max(15, best - P.repMargin)) { ok = true; c.cutsRep = true; }
      // Un análisis externo mucho más profundo (nube de Lichess a profundidad 30+) pesa más que el nuestro.
      if (!ok && c.deepOracle && c.eval >= best - P.oracleMargin) ok = true;
      c.eligible = c.verified && (best >= MATE ? c.eval === best : ok);
      // Una jugada que ya le hizo perder (análisis profundo posterior) no se repite.
      if (c.knownError) c.eligible = false;
      const sacBonus = c.sacrifice && c.eval > -60 ? W.sac * Math.min(1, c.sacrifice / 3) : 0;
      // Anti-tablas: si no estoy peor, no repito; si estoy perdido, busco la repetición.
      // Anti-tablas: castigo por repetir (o por una línea que vuelve a una posición vista) si no estoy peor;
      // si estoy perdido, la repetición es buena.
      const repHit = c.repeats ? 1 : c.loopsBack ? 0.5 : 0;
      const rep = repHit ? (best > -40 ? -P.repetition * repHit * (repPattern ? 2 : 1) : best < -80 ? P.repetition * repHit : 0) : 0;
      const ahead = best >= 50 && best < MATE;
      const ab = this.antiBook ?? 0;
      c.bonus = W.atq * c.atq + W.estr * c.estr + W.lect * c.lect + W.mem * c.mem * (1 - 0.8 * ab) + W.nov * ab * (c.novelty || 0) + W.orac * (c.orac || 0) + W.amb * c.amb +
        W.pres * (c.pres || 0) + (ahead ? W.boa * (c.boa || 0) : 0) + W.rep * (c.rep || 0) + sacBonus + rep;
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
      reason = `Libro de errores: en esta posición ya perdí con ${avoidedError.san}; ahora juego otra cosa.`;
    } else if (avoidedThreefold) {
      reason = `Evita la triple repetición: ${avoidedThreefold.san} serían tablas y estoy mejor.`;
    } else if (repPattern && !chosen.repeats && !chosen.loopsBack && chosen !== top) {
      reason = `Corta la repetición: ${top.san} repetía la posición y con ventaja no me conformo con tablas.`;
    } else if (chosen.tablebase) {
      reason = 'Tablas de finales: juego perfecto en esta posición.';
    } else if (chosen.sacPiece && chosen.eval > -50 && (second ? second.eval < 600 : best < 600)) {
      tag = '!!';
      reason = `Sacrificio de ${{ n: 'caballo', b: 'alfil', r: 'torre', q: 'dama' }[chosen.sacPiece]}: entrego ${chosen.sacrifice} puntos de material ` +
        (mateIn ? `y es mate en ${mateIn}.` : chosen.recovers ? 'y la línea lo recupera con intereses.' : 'a cambio de iniciativa sobre tu rey.');
    } else if (mateIn) {
      reason = `Veo mate en ${mateIn}.`;
    } else if (second && chosen.eval - second.eval > 150 && chosen.eval > -200) {
      tag = '!';
      reason = 'Es la única jugada que sostiene la posición.';
    } else if (chosen !== byEval[0] && chosen.pres >= 0.4) {
      reason = `Presión: ${chosen.imag?.note || 'le deja al rival pocas respuestas buenas'}.`;
    } else if (chosen !== byEval[0] && chosen.amb > 0.05 && chosen.wdl && top?.wdl) {
      reason = `Juega a ganar: elige la línea con más chances de victoria (${Math.round(chosen.wdl[0] / 10)}% contra ${Math.round(top.wdl[0] / 10)}%).`;
    } else if ((this.antiBook ?? 0) >= 0.5 && chosen.novelty >= 0.7 && chosen !== byEval[0]) {
      reason = 'Novedad: casi nadie jugó esto; saca al rival de su base de datos.';
    } else if (chosen.memInfo && chosen.memInfo.games >= 50) {
      reason = `Teoría: la jugaron ${fmtInt(chosen.memInfo.games)} maestros (puntúan ${Math.round(chosen.memInfo.score * 100)}%).`;
    } else if (chosen !== byEval[0]) {
      reason = `${topAgent(chosen)} desempató entre jugadas equivalentes.`;
    } else {
      reason = 'Todas las inteligencias coinciden.';
    }
    if (threat && threat.gain > 120 && chosen.lect > 0.15) reason += ` Desarma tu idea ${threat.san}.`;

    const trace = this.buildTrace(fen, chosen, cands);
    return { move: chosen.move, san: chosen.san, tag, reason, eval: chosen.eval, wdl: chosen.wdl, pv: pvToSan(fen, chosen.pv, 10), candidates: cands, chosen, weights: W, trace };
  }

  // Imaginación: para cada candidata, el rival responde varias veces eligiendo al azar entre sus
  // mejores respuestas (como podría equivocarse un rival real) y medimos cómo termina.
  // Corre en otro motor, en paralelo con el Profeta.
  async imagine(fen, moves, budgetMs) {
    const eng = this.imagination;
    if (!eng || budgetMs < 600 || !moves.length) return {};
    // Cuantas más partidas imaginadas, mejor la estimación: entre 2 y 6 por candidata según el tiempo.
    const playouts = Math.max(2, Math.min(6, Math.round(budgetMs / 700)));
    const per = Math.max(50, Math.round((budgetMs * 0.6) / (moves.length * (2 + playouts))));
    const out = {};
    for (const mv of moves) {
      const after = new Chess(fen);
      if (!play(after, mv)) continue;
      if (after.isGameOver()) continue;
      // 1) ¿cuántas respuestas buenas tiene el rival?
      const r = await eng.analyze(after.fen(), { multipv: 3, movetime: per * 2 });
      const ls = r.lines;
      if (!ls.length) continue;
      const s1 = ls[0].score;
      const good = ls.filter((l) => s1 - l.score <= 40).length;
      const gap = ls[1] ? clamp((s1 - ls[1].score) / 150, 0, 1) : 1;
      // 2) partidas imaginadas: el rival elige con probabilidad proporcional a la calidad de cada respuesta.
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
        note: good <= 1 ? 'el rival tiene una sola respuesta buena' : `${good} respuestas buenas para el rival`,
        errs,
      };
      this.emit({ type: 'imagine', move: pvToSan(fen, [mv], 1)[0], data: out[mv] });
    }
    return out;
  }

  // Las fuentes de cada decisión, para mostrarlas en el panel.
  buildTrace(fen, chosen, cands) {
    const t = this.lastTrace || {};
    const src = [];
    if (t.main) src.push({ k: 'Stockfish (búsqueda principal)', v: `prof. ${t.main.depth} · ${fmtEval(t.main.score)}`, ref: 'Nasu 2018 (NNUE)' });
    if (t.prof) src.push({ k: 'Profeta (verificación)', v: `prof. ${t.prof.depth} sobre ${cands.filter((c) => c.verified).length} candidatas` });
    if (chosen.wdl) src.push({ k: 'Modelo WDL', v: `gana ${Math.round(chosen.wdl[0] / 10)}% · tablas ${Math.round(chosen.wdl[1] / 10)}% · pierde ${Math.round(chosen.wdl[2] / 10)}%` });
    for (const o of t.oracles || []) {
      const name = { cloud: 'Nube de Lichess', cdb: 'ChessDB', tb: 'Tablas Syzygy', sf: 'Contraste' }[o.source] || o.source;
      src.push({ k: name, v: `${pvToSan(fen, [o.move], 1)[0]}${o.exact ? ' (exacto)' : ` · prof. ${o.depth}`}${o.move === chosen.move ? ' ✓' : ''}` });
    }
    if (t.masters?.total) {
      const mm = t.masters.moves.find((m) => m.uci === chosen.move);
      src.push({ k: 'Partidas de maestros', v: mm ? `${fmtInt(mm.games)} de ${fmtInt(t.masters.total)} · puntúan ${Math.round(mm.score * 100)}%` : `${fmtInt(t.masters.total)} partidas, jugada nueva`, ref: 'Lichess masters' });
    }
    const im = t.imagined || {};
    const nImag = Object.values(im).reduce((a, x) => a + x.games, 0);
    if (nImag) src.push({ k: 'Partidas imaginadas', v: `${nImag} en paralelo · ${chosen.imag ? chosen.imag.note : 'sin datos de esta jugada'}`, ref: 'Monte Carlo' });
    if (chosen.sacPiece) src.push({ k: 'Sacrificio de pieza', v: `${chosen.sacrifice} puntos`, ref: 'criterio chess.com' });
    if (chosen.repData?.n >= 3) src.push({ k: 'Repertorio propio', v: `${chosen.repData.n} partidas en la Arena · puntúa ${Math.round(chosen.repData.score * 100)}%`, ref: 'promedio bayesiano' });
    else if (chosen.rep) src.push({ k: 'Repertorio', v: 'lleva a una apertura que incomoda a los motores' });
    if (this.errBook) src.push({ k: 'Libro de errores', v: `acá ya perdió con ${Object.values(this.errBook.bad).map((b) => b.san).join(', ')}`, ref: 'aprendido de sus derrotas' });
    return src;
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
    { name: 'La Presión', v: (c.pres || 0) * 1.6 },
    { name: 'La Boa', v: (c.boa || 0) },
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
const fmtEval = (sc) => (Math.abs(sc) >= MATE ? (sc > 0 ? `M${100000 - sc}` : `-M${100000 + sc}`) : `${sc >= 0 ? '+' : ''}${(sc / 100).toFixed(2)}`);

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
