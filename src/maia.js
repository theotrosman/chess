// Maia: neural nets trained on millions of human Lichess games to predict the move a person
// of a given rating will play (McIlroy-Young, Sen, Kleinberg, Anderson; CSSLab, 2020).
// Gruff uses it to read you: what you will probably play, and which near-equal move of its own
// is most likely to make you slip. Everything runs here, in plain JavaScript: the lc0 weights
// file (protobuf, 16-bit) is decoded and the residual tower is evaluated with no libraries.
import { Chess } from '../vendor/chess.js';
import { POLICY } from './maia-policy.js';

// ---------- lc0 weights file (protobuf) ----------
function readProto(buf) {
  const out = {};
  let i = 0;
  const varint = () => { let r = 0, s = 0, b; do { b = buf[i++]; r += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80); return r; };
  while (i < buf.length) {
    const key = varint(), field = Math.floor(key / 8), type = key & 7;
    let val;
    if (type === 0) val = varint();
    else if (type === 1) { val = buf.subarray(i, i + 8); i += 8; }
    else if (type === 5) { val = new DataView(buf.buffer, buf.byteOffset + i, 4).getFloat32(0, true); i += 4; }
    else if (type === 2) { const n = varint(); val = buf.subarray(i, i + n); i += n; }
    else throw new Error(`protobuf: unknown wire type ${type}`);
    (out[field] ||= []).push(val);
  }
  return out;
}
// Layer { min_val = 1; max_val = 2; params = 3 (uint16, linear) }
function layer(bytes) {
  if (!bytes) return null;
  const p = readProto(bytes);
  const min = p[1]?.[0] ?? 0, max = p[2]?.[0] ?? 0, raw = p[3]?.[0];
  if (!raw) return new Float32Array(0);
  const n = raw.length / 2, dv = new DataView(raw.buffer, raw.byteOffset, raw.length), out = new Float32Array(n);
  for (let k = 0; k < n; k++) out[k] = (dv.getUint16(k * 2, true) / 0xffff) * (max - min) + min;
  return out;
}
// ConvBlock { weights 1; biases 2; bn_means 3; bn_stddivs 4; bn_gammas 5; bn_betas 6 }
// Batch norm is folded into the convolution: y = w'·x + b'.
function convBlock(bytes) {
  const p = readProto(bytes);
  const w = layer(p[1]?.[0]), bias = layer(p[2]?.[0]), mean = layer(p[3]?.[0]), vari = layer(p[4]?.[0]);
  const gamma = layer(p[5]?.[0]), beta = layer(p[6]?.[0]);
  // Without batch norm (the last policy convolution) only the biases are there.
  if (!mean?.length) return { W: w, B: bias, outC: bias.length };
  const outC = mean.length, per = w.length / outC;
  const W = new Float32Array(w.length), B = new Float32Array(outC);
  for (let o = 0; o < outC; o++) {
    const g = (gamma?.length ? gamma[o] : 1) / Math.sqrt(vari[o] + 1e-5);
    for (let k = 0; k < per; k++) W[o * per + k] = w[o * per + k] * g;
    B[o] = ((bias?.length ? bias[o] : 0) - mean[o]) * g + (beta?.length ? beta[o] : 0);
  }
  return { W, B, outC };
}

export function parseNet(bytes) {
  const net = readProto(bytes);
  const fmt = readProto(net[4][0]);
  const nf = fmt[2] ? readProto(fmt[2][0]) : {};
  const wts = readProto(net[10][0]);
  const input = convBlock(wts[1][0]);
  const blocks = (wts[2] || []).map((r) => {
    const rp = readProto(r);
    const se = rp[3] ? readProto(rp[3][0]) : null;
    return {
      c1: convBlock(rp[1][0]), c2: convBlock(rp[2][0]),
      se: se && { w1: layer(se[1][0]), b1: layer(se[2][0]), w2: layer(se[3][0]), b2: layer(se[4][0]) },
    };
  });
  const conv = nf[4]?.[0] === 2; // POLICY_CONVOLUTION (Maia) vs POLICY_CLASSICAL
  return {
    format: { input: nf[1]?.[0], network: nf[3]?.[0], policy: nf[4]?.[0], value: nf[5]?.[0] },
    filters: input.outC, input, blocks, conv,
    policy1: conv ? convBlock(wts[11][0]) : null, policy: convBlock(wts[3][0]),
    polW: conv ? null : layer(wts[4][0]), polB: conv ? null : layer(wts[5][0]),
  };
}

// ---------- Forward pass on an 8x8 board ----------
function conv3(x, inC, blk) {
  const { W, B, outC } = blk;
  const y = new Float32Array(outC * 64);
  for (let o = 0; o < outC; o++) {
    const yo = o * 64;
    for (let s = 0; s < 64; s++) y[yo + s] = B[o];
    for (let c = 0; c < inC; c++) {
      const xc = c * 64, wb = (o * inC + c) * 9;
      for (let ky = 0; ky < 3; ky++) {
        for (let kx = 0; kx < 3; kx++) {
          const wv = W[wb + ky * 3 + kx];
          if (wv === 0) continue;
          const dy = ky - 1, dx = kx - 1;
          const r0 = Math.max(0, -dy), r1 = Math.min(8, 8 - dy), c0 = Math.max(0, -dx), c1 = Math.min(8, 8 - dx);
          for (let r = r0; r < r1; r++) {
            const yr = yo + r * 8, xr = xc + (r + dy) * 8 + dx;
            for (let col = c0; col < c1; col++) y[yr + col] += wv * x[xr + col];
          }
        }
      }
    }
  }
  return y;
}
function conv1(x, inC, blk) {
  const { W, B, outC } = blk;
  const y = new Float32Array(outC * 64);
  for (let o = 0; o < outC; o++) {
    const yo = o * 64;
    for (let s = 0; s < 64; s++) y[yo + s] = B[o];
    for (let c = 0; c < inC; c++) { const wv = W[o * inC + c], xc = c * 64; for (let s = 0; s < 64; s++) y[yo + s] += wv * x[xc + s]; }
  }
  return y;
}
const relu = (a) => { for (let k = 0; k < a.length; k++) if (a[k] < 0) a[k] = 0; return a; };

// Average activation per square: what each layer "lights up" (for the site's visualization).
function heat(x, C) {
  const h = new Float32Array(64);
  for (let c = 0; c < C; c++) for (let q = 0; q < 64; q++) h[q] += x[c * 64 + q];
  return h;
}
function forward(net, planes, layers = null) {
  const C = net.filters;
  let x = relu(conv3(planes, 112, net.input));
  layers?.push(heat(x, C));
  for (const b of net.blocks) {
    const h = relu(conv3(x, C, b.c1));
    const y = conv3(h, C, b.c2);
    if (b.se) {
      // Squeeze-and-excitation: per-channel average → FC → ReLU → FC → (scale, bias).
      const se = b.se.b1.length, pool = new Float32Array(C);
      for (let c = 0; c < C; c++) { let s = 0; for (let q = 0; q < 64; q++) s += y[c * 64 + q]; pool[c] = s / 64; }
      const hid = new Float32Array(se);
      for (let o = 0; o < se; o++) { let s = b.se.b1[o]; for (let c = 0; c < C; c++) s += b.se.w1[o * C + c] * pool[c]; hid[o] = s > 0 ? s : 0; }
      for (let c = 0; c < C; c++) {
        let zs = b.se.b2[c], zb = b.se.b2[C + c];
        for (let o = 0; o < se; o++) { zs += b.se.w2[c * se + o] * hid[o]; zb += b.se.w2[(C + c) * se + o] * hid[o]; }
        const g = 1 / (1 + Math.exp(-zs));
        for (let q = 0; q < 64; q++) y[c * 64 + q] = y[c * 64 + q] * g + zb;
      }
    }
    for (let k = 0; k < y.length; k++) { const v = y[k] + x[k]; y[k] = v > 0 ? v : 0; }
    x = y;
    layers?.push(heat(x, C));
  }
  // Convolutional policy head (AlphaZero style): 3x3 conv → 3x3 conv to 80 planes of 64 squares.
  // Plane = kind of move (direction × distance, knight jump, underpromotion), square = from.
  if (net.conv) return conv3(relu(conv3(x, C, net.policy1)), C, net.policy);
  // Classical policy head: 1x1 conv → flatten → fully connected to the 1858 moves.
  const p = relu(conv1(x, C, net.policy));
  const n = p.length, logits = new Float32Array(net.polB.length);
  for (let o = 0; o < logits.length; o++) { let s = net.polB[o]; const wo = o * n; for (let k = 0; k < n; k++) s += net.polW[wo + k] * p[k]; logits[o] = s; }
  return logits;
}

// ---------- Position → 112 input planes (lc0 "classical" format) ----------
const ORDER = 'pnbrqk';
// history: FENs from oldest to newest (the last one is the position to play).
export function encode(history) {
  const planes = new Float32Array(112 * 64);
  const cur = new Chess(history[history.length - 1]);
  const me = cur.turn();
  const flip = me === 'b';
  const sqIdx = (sq) => { const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1; return (flip ? 7 - r : r) * 8 + f; };
  const keyOf = (fen) => fen.split(' ').slice(0, 4).join(' ');
  const keys = history.map(keyOf);
  for (let t = 0; t < 8 && t < history.length; t++) {
    const fen = history[history.length - 1 - t];
    const c = new Chess(fen);
    const base = t * 13;
    for (const row of c.board()) for (const p of row) {
      if (!p) continue;
      const plane = base + (p.color === me ? 0 : 6) + ORDER.indexOf(p.type);
      planes[plane * 64 + sqIdx(p.square)] = 1;
    }
    const k = keys[history.length - 1 - t];
    if (keys.slice(0, history.length - 1 - t).includes(k)) planes.fill(1, (base + 12) * 64, (base + 13) * 64);
  }
  const cast = cur.fen().split(' ')[2];
  const has = (ch) => cast.includes(ch);
  const [usQ, usK, thQ, thK] = me === 'w' ? ['Q', 'K', 'q', 'k'] : ['q', 'k', 'Q', 'K'];
  const fill = (pl, v = 1) => planes.fill(v, pl * 64, pl * 64 + 64);
  if (has(usQ)) fill(104);
  if (has(usK)) fill(105);
  if (has(thQ)) fill(106);
  if (has(thK)) fill(107);
  if (flip) fill(108);
  fill(109, +cur.fen().split(' ')[4] || 0);
  fill(111);
  return { planes, cur, flip };
}

// Where each move lives in the 80x64 output of the convolutional head (lc0_az_policy_map).
const DIRS = { N: [0, 1], NE: [1, 1], E: [1, 0], SE: [1, -1], S: [0, -1], SW: [-1, -1], W: [-1, 0], NW: [-1, 1] };
const KNIGHT = { N: [1, 2], NE: [2, 1], E: [2, -1], SE: [1, -2], S: [-1, -2], SW: [-2, -1], W: [-2, 1], NW: [-1, 2] };
const sqName = (f, r) => 'abcdefgh'[f] + (r + 1);
const CONV_INDEX = (() => {
  const m = new Map(), D = Object.keys(DIRS);
  D.forEach((d, di) => { for (let st = 1; st < 8; st++) for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const tf = f + DIRS[d][0] * st, tr = r + DIRS[d][1] * st;
    if (tf >= 0 && tf < 8 && tr >= 0 && tr < 8) m.set(sqName(f, r) + sqName(tf, tr), (di * 7 + st - 1) * 64 + r * 8 + f);
  } });
  D.forEach((d, di) => { for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const tf = f + KNIGHT[d][0], tr = r + KNIGHT[d][1];
    if (tf >= 0 && tf < 8 && tr >= 0 && tr < 8) m.set(sqName(f, r) + sqName(tf, tr), (56 + di) * 64 + r * 8 + f);
  } });
  ['NW', 'N', 'NE'].forEach((d, di) => [...'rbq'].forEach((pr, pi) => { for (let f = 0; f < 8; f++) {
    const tf = f + DIRS[d][0];
    if (tf >= 0 && tf < 8) m.set(sqName(f, 6) + sqName(tf, 7) + pr, (64 + di * 3 + pi) * 64 + 6 * 8 + f);
  } }));
  return m;
})();
const CLASSIC_INDEX = new Map(POLICY.map((m, k) => [m, k]));

const mirror = (u) => u.replace(/[1-8]/g, (d) => String(9 - +d));

// Probability of each legal move for a human of the net's rating.
// With trace = true it also returns the average activation of every layer, square by square
// (a1..h8 from White's side), to draw the net thinking.
export function predict(net, history, trace = false) {
  const { planes, cur, flip } = encode(history);
  const layers = trace ? [] : null;
  const logits = forward(net, planes, layers);
  const idx = net.conv ? CONV_INDEX : CLASSIC_INDEX;
  const legal = cur.moves({ verbose: true });
  const scored = legal.map((m) => {
    let u = m.from + m.to;
    if (m.promotion && m.promotion !== 'n') u += m.promotion;
    const keys = [flip ? mirror(u.slice(0, 4)) + u.slice(4) : u];
    // Castling: lc0 nets may use king-to-g1/c1 or king-takes-rook; we take the best of both.
    if (m.flags.includes('k') || m.flags.includes('q')) keys.push((flip ? mirror : (s) => s)(m.from + (m.flags.includes('k') ? 'h' : 'a') + m.from[1]));
    const l = Math.max(...keys.map((k) => (idx.has(k) ? logits[idx.get(k)] : -Infinity)));
    return { uci: m.from + m.to + (m.promotion || ''), san: m.san, l };
  });
  const mx = Math.max(...scored.map((s) => s.l));
  let sum = 0;
  for (const s of scored) { s.p = Math.exp(s.l - mx); sum += s.p; }
  for (const s of scored) { s.p /= sum; delete s.l; }
  scored.sort((a, b) => b.p - a.p);
  if (!trace) return scored;
  // The net sees the board from the mover's side: flip back to White's view.
  const unflip = (h) => (flip ? Float32Array.from({ length: 64 }, (_, q) => h[(7 - (q >> 3)) * 8 + (q & 7)]) : h);
  return { moves: scored, layers: layers.map(unflip) };
}

// Loads a net (browser: fetch + gunzip; Node: pass the gunzipped bytes to parseNet).
export async function loadMaia(url) {
  const res = await fetch(url);
  const stream = res.body.pipeThrough(new DecompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  return parseNet(bytes);
}
