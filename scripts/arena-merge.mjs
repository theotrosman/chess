// Junta los resultados de todas las tareas de la Arena, aplica las reglas de absorción
// y de autoajuste, y actualiza data/arena.json y data/params.json.
import fs from 'node:fs';
import path from 'node:path';
import { RIVALS } from './rivals.mjs';

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const arena = readJson('data/arena.json', {});
arena.core ||= 'sf19';
arena.rivals ||= {};
arena.absorbed ||= [];
arena.recent ||= [];
arena.history ||= [];
arena.runs = (arena.runs || 0) + 1;
let params = readJson('data/params.json', {});

const dir = process.argv[2] || 'results';
const files = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.json')) : [];
let total = 0;
const events = [];

for (const f of files) {
  const r = readJson(path.join(dir, String(f)), null);
  if (!r?.rival || !RIVALS[r.rival]) continue;
  const id = r.rival;
  const s = (arena.rivals[id] ||= { name: RIVALS[id].name, kind: RIVALS[id].kind, n: 0, w: 0, d: 0, l: 0 });
  s.name = RIVALS[id].name;
  let rw = 0, rd = 0, rl = 0; // de esta corrida, desde el rival
  for (const g of r.games) {
    s.n++;
    total++;
    if (g.result === 'rival') { s.w++; rw++; } else if (g.result === 'draw') { s.d++; rd++; } else { s.l++; rl++; }
    arena.recent.unshift({ rival: id, ...g });
  }
  s.last = r.finished || r.started;

  if (id === 'mutant') {
    // Autoajuste: si el mutante le saca ventaja clara a La Cabra, sus parámetros pasan a ser los nuevos.
    const n = rw + rd + rl;
    if (n >= 6 && rw - rl >= 2 && r.params) {
      params = r.params;
      events.push(`Autoajuste: el mutante ganó ${rw}-${rl} (${rd} tablas); La Cabra adopta sus parámetros.`);
    } else if (n) {
      events.push(`Autoajuste: el mutante no mejoró a La Cabra (${rw}-${rl}, ${rd} tablas).`);
    }
    continue;
  }

  // Absorción con muestra suficiente: 12+ partidas y le saca ventaja a La Cabra
  // (55 % para un motor, 50 % y más victorias que derrotas para una API).
  const score = s.n ? (s.w + s.d / 2) / s.n : 0;
  const isEngine = RIVALS[id].kind === 'engine';
  const beats = s.n >= 12 && (isEngine ? score >= 0.55 : score >= 0.5 && s.w > s.l);
  if (!arena.absorbed.includes(id) && beats) {
    arena.absorbed.push(id);
    events.push(isEngine
      ? `${RIVALS[id].name} le gana a La Cabra (${Math.round(score * 100)}% en ${s.n} partidas): candidato a motor.`
      : `${RIVALS[id].name} queda absorbido (${Math.round(score * 100)}% en ${s.n} partidas): ahora vota en cada jugada.`);
  }
}

// El motor de La Cabra pasa a ser el motor absorbido que mejor le juega.
const engines = arena.absorbed.filter((id) => RIVALS[id]?.kind === 'engine');
if (engines.length) {
  const sc = (id) => { const s = arena.rivals[id]; return (s.w + s.d / 2) / s.n; };
  const best = engines.sort((a, b) => sc(b) - sc(a))[0];
  if (best !== arena.core) {
    events.push(`La Cabra cambia de motor: ${RIVALS[arena.core]?.name || arena.core} → ${RIVALS[best].name}.`);
    arena.core = best;
  }
}

arena.recent = arena.recent.slice(0, 120);
arena.updated = new Date().toISOString();
arena.totalGames = Object.values(arena.rivals).reduce((a, s) => a + s.n, 0);
for (const e of events) arena.history.unshift({ date: arena.updated, text: e });
arena.history = arena.history.slice(0, 60);

fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/arena.json', JSON.stringify(arena, null, 1));
fs.writeFileSync('data/params.json', JSON.stringify(params, null, 1));
console.log(`Partidas nuevas: ${total}. ${events.join(' ')}`);
