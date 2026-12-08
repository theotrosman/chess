// Sends the games an Arena job is playing to the public live channel, so anyone can watch them
// on live.html. It reads the files arena-node.mjs writes (--live) and posts one message every
// 15 seconds with the full move list of each game (whoever joins late gets the whole game).
// ntfy.sh allows a few hundred messages a day per IP and 4 KB per message: one message every
// 15 s for 45 minutes stays under that, and only when something changed.
// Usage: node scripts/live-publisher.mjs live/ sf19   (stops when live/STOP exists)
//        --dry prints the messages instead of sending them.
import fs from 'node:fs';
import path from 'node:path';

export const LIVE_CHANNEL = 'https://ntfy.sh/gruff-live-arena-7f3k9x';
const dir = process.argv[2] || 'live';
const job = process.argv[3] || 'local';
const dry = process.argv.includes('--dry');
const run = process.env.GITHUB_RUN_ID || 'local';
const EVERY = 15000;
const MAX = 3900;

let last = '';
let wait = EVERY;
for (;;) {
  const stop = fs.existsSync(path.join(dir, 'STOP'));
  const games = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; } }).filter(Boolean)
    : [];
  const body = { v: 1, run, job, t: Date.now(), games: games.map((g) => ({ s: g.slot, n: g.n, c: g.cabraColor, o: g.opening, m: g.moves, e: g.ev, r: g.result || null, why: g.reason || null })) };
  if (stop) body.end = true;
  // Very long games: drop the oldest moves until the message fits (viewers already have them).
  let text = JSON.stringify(body);
  for (const g of body.games) if (text.length > MAX) { const mv = g.m.split(' '); g.m = mv.slice(-Math.floor(mv.length / 2)).join(' '); g.cut = mv.length - g.m.split(' ').length; text = JSON.stringify(body); }
  const key = JSON.stringify(body.games);
  if ((key !== last && body.games.length) || stop) {
    if (dry) { console.log(text.length, text.slice(0, 300)); last = key; }
    else {
      const r = await fetch(LIVE_CHANNEL, { method: 'POST', body: text }).catch(() => null);
      if (r?.ok) { last = key; wait = EVERY; }
      else { wait = Math.min(120000, wait * 2); console.log(`live: ${r ? r.status : 'network error'}, retrying in ${wait / 1000}s`); }
    }
  }
  if (stop) break;
  await new Promise((r) => setTimeout(r, wait));
}
