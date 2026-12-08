// Runs the Maia nets off the main thread, so the board never stutters while Gruff reads you.
import { loadMaia, predict } from './maia.js';

export const LEVELS = [1100, 1500, 1900];
const nets = {};
const loading = {};
const get = (lv) => (loading[lv] ||= loadMaia(`../vendor/maia/maia-${lv}.pb.gz`).then((n) => (nets[lv] = n)));

self.onmessage = async ({ data }) => {
  const { id, history, levels, trace } = data;
  try {
    const out = {};
    for (const lv of levels) {
      await get(lv);
      const t0 = performance.now();
      const r = predict(nets[lv], history, trace);
      out[lv] = trace ? { ...r, ms: performance.now() - t0 } : { moves: r, ms: performance.now() - t0 };
    }
    self.postMessage({ id, out });
  } catch (e) {
    self.postMessage({ id, error: String(e?.message || e) });
  }
};
get(1500).then(() => self.postMessage({ id: 0, ready: true }), (e) => self.postMessage({ id: 0, error: String(e) }));
