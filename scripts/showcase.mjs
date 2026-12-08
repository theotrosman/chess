// Gruff TV: the most interesting Arena games ever played, replayed nonstop on tv.html.
// Every hourly merge offers the latest games (arena.recent); this keeps the best ones in
// data/showcase.json. Run it by hand with --backfill to mine the whole git history of arena.json.
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { Chess } from '../vendor/chess.js';

const FILE = 'data/showcase.json';
const KEEP = 240;
const PER_RIVAL = 26;
const TOP = { sfdev: 5, sf19: 5, sf18: 4, sf171: 3, cloud: 3, cdb: 3, plenty: 2, reckless: 2, obsidian: 2, berserk: 2, alexandria: 2, integral: 2 };

// How much a game is worth watching.
export function scoreGame(g) {
  let s = 0;
  if (g.result === 'cabra') s += 10;
  else if (g.result === 'rival') s += 4;
  if (g.reason === 'jaque mate') s += 3;
  s += 3 * Math.min(2, g.brilliants || 0);
  s += TOP[g.rival] ?? 1;
  if (g.rival === 'mutant') s -= 6;
  if (String(g.rival).startsWith('web-')) s -= 2;
  const p = g.plies || 0;
  if (p >= 30 && p <= 90) s += 3;
  else if (p <= 140) s += 1;
  else if (p > 180) s -= 4;
  const ev = (g.evals || []).filter((x) => x != null);
  if (g.result === 'cabra' && ev.length > 6 && Math.min(...ev) < -120) s += 5; // comeback
  return s;
}

function slim(g) {
  try {
    const c = new Chess();
    c.loadPgn(g.pgn);
    const san = c.history();
    if (san.length < 10) return null;
    return {
      rival: g.rival, c: g.cabraColor, r: g.result, why: g.reason, o: g.opening, b: g.brilliants || 0,
      date: g.date, m: san.join(' '), ev: (g.evals || []).map((x) => (x == null ? null : Math.round(x))), sc: scoreGame({ ...g, plies: san.length }),
    };
  } catch { return null; }
}

export function updateShowcase(games, file = FILE) {
  const cur = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { games: [] };
  const seen = new Set(cur.games.map((g) => g.m));
  for (const g of games) {
    if (!g?.pgn || g.result == null) continue;
    const s = slim(g);
    if (s && !seen.has(s.m)) { seen.add(s.m); cur.games.push(s); }
  }
  cur.games.sort((a, b) => b.sc - a.sc || String(b.date).localeCompare(String(a.date)));
  const per = {};
  cur.games = cur.games.filter((g) => (per[g.rival] = (per[g.rival] || 0) + 1) <= PER_RIVAL).slice(0, KEEP);
  cur.updated = new Date().toISOString();
  fs.writeFileSync(file, JSON.stringify(cur));
  return cur.games.length;
}

if (process.argv[1]?.endsWith('showcase.mjs') && process.argv.includes('--backfill')) {
  const shas = execSync('git log --format=%H -- data/arena.json', { maxBuffer: 1 << 26 }).toString().trim().split('\n');
  const all = [];
  for (const sha of shas) {
    try { all.push(...(JSON.parse(execSync(`git show ${sha}:data/arena.json`, { maxBuffer: 1 << 28 }).toString()).recent || [])); } catch {}
  }
  console.log(`${shas.length} versions, ${all.length} games seen, kept ${updateShowcase(all)}`);
}
