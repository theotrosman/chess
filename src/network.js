// Draws the ensemble's "network": position features → intelligences → candidates.
import { AGENTS, INPUTS } from './ensemble.js?v=75';

// How much each intelligence listens to each feature.
const RELEVANCE = {
  pres: { material: 0.3, ataque: 0.7, defensa: 0.4, centro: 0.3, movilidad: 0.8, fase: 0.5, memoria: 0.1, 'intención': 0.6, amenaza: 0.5 },
  boa: { material: 0.8, ataque: 0.2, defensa: 0.5, centro: 0.4, movilidad: 1, fase: 0.6, memoria: 0.1, 'intención': 0.2, amenaza: 0.2 },
  orac: { material: 0.5, ataque: 0.3, defensa: 0.3, centro: 0.2, movilidad: 0.2, fase: 0.6, memoria: 0.6, 'intención': 0.1, amenaza: 0.4 },
  mem: { material: 0.1, ataque: 0.1, defensa: 0.1, centro: 0.4, movilidad: 0.1, fase: 0.8, memoria: 1, 'intención': 0.4, amenaza: 0.1 },
  calc: { material: 0.9, ataque: 0.4, defensa: 0.4, centro: 0.3, movilidad: 0.3, fase: 0.3, 'intención': 0.1, amenaza: 0.4, memoria: 0.1 },
  prof: { material: 0.7, ataque: 0.6, defensa: 0.6, centro: 0.2, movilidad: 0.2, fase: 0.3, 'intención': 0.1, amenaza: 0.5, memoria: 0.1 },
  lect: { material: 0.1, ataque: 0.2, defensa: 0.6, centro: 0.2, movilidad: 0.1, fase: 0.1, 'intención': 1, amenaza: 1, memoria: 0.5 },
  atq: { material: 0.4, ataque: 1, defensa: 0.3, centro: 0.2, movilidad: 0.4, fase: 0.6, 'intención': 0.2, amenaza: 0.2, memoria: 0.1 },
  estr: { material: 0.2, ataque: 0.1, defensa: 0.8, centro: 1, movilidad: 1, fase: 0.5, 'intención': 0.1, amenaza: 0.1, memoria: 0.3 },
};

// Feature names on screen (the internal data keys stay in Spanish).
const IN_EN = { material: 'material', ataque: 'attack', defensa: 'defense', centro: 'center', movilidad: 'mobility', fase: 'phase', memoria: 'memory', 'intención': 'intent', amenaza: 'threat' };

export class NetView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.inputs = Object.fromEntries(INPUTS.map((k) => [k, 0]));
    this.active = null; // inteligencia trabajando ahora
    this.activity = Object.fromEntries(AGENTS.map((a) => [a.id, 0.15]));
    this.outputs = [];
    this.particles = [];
    this.t = 0;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    const loop = (ts) => {
      this.t = ts / 1000;
      this.step();
      this.draw();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.w = r.width;
    this.h = r.height;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  setInputs(inputs) {
    Object.assign(this.inputs, inputs);
  }

  setActive(id) {
    this.active = id;
  }

  // outputs: [{ label, value, chosen, eligible, scores: { calc, prof, lect, atq, estr } }]
  setOutputs(outputs) {
    this.outputs = outputs.slice(0, 5);
  }

  pulse(id, amount = 0.25) {
    if (id in this.activity) this.activity[id] = Math.min(1, this.activity[id] + amount);
  }

  layout() {
    const padX = 64;
    const colX = [padX, this.w * 0.42, this.w - padX - 6];
    const ys = (n, top = 10, bottom = 10) =>
      Array.from({ length: n }, (_, i) => top + ((this.h - top - bottom) * (i + 0.5)) / n);
    const iy = ys(INPUTS.length);
    const ay = ys(AGENTS.length);
    const oy = ys(Math.max(1, this.outputs.length));
    return {
      inputs: INPUTS.map((k, i) => ({ k, x: colX[0], y: iy[i] })),
      agents: AGENTS.map((a, i) => ({ ...a, x: colX[1], y: ay[i] })),
      outputs: this.outputs.map((o, i) => ({ ...o, x: colX[2], y: oy[i] })),
    };
  }

  step() {
    for (const id in this.activity) {
      const target = id === this.active ? 1 : 0.15;
      this.activity[id] += (target - this.activity[id]) * 0.06;
    }
    const L = this.layout();
    // Particles: they travel from the features to the active intelligence and from there to the candidates.
    if (this.active && this.active !== 'arb' && Math.random() < 0.55) {
      const a = L.agents.find((x) => x.id === this.active);
      if (a) {
        const inp = L.inputs[Math.floor(Math.random() * L.inputs.length)];
        const w = RELEVANCE[a.id][inp.k] * (0.3 + Math.abs(this.inputs[inp.k]));
        if (Math.random() < w) this.particles.push({ x0: inp.x, y0: inp.y, x1: a.x, y1: a.y, p: 0, v: 0.018 + Math.random() * 0.02 });
        if (L.outputs.length && Math.random() < 0.5) {
          const o = L.outputs[Math.floor(Math.random() * L.outputs.length)];
          this.particles.push({ x0: a.x, y0: a.y, x1: o.x, y1: o.y, p: 0, v: 0.02 + Math.random() * 0.02 });
        }
      }
    }
    if (this.active === 'arb' && L.outputs.length && Math.random() < 0.7) {
      const a = L.agents[Math.floor(Math.random() * L.agents.length)];
      const o = L.outputs.find((x) => x.chosen) || L.outputs[0];
      this.particles.push({ x0: a.x, y0: a.y, x1: o.x, y1: o.y, p: 0, v: 0.03 });
    }
    this.particles = this.particles.filter((p) => (p.p += p.v) < 1).slice(-220);
  }

  draw() {
    const { ctx } = this;
    const css = getComputedStyle(this.canvas);
    const col = (n) => css.getPropertyValue(n).trim();
    const pos = col('--pos');
    const neg = col('--neg');
    const ink = col('--ink');
    const muted = col('--muted');
    const line = col('--line');
    const accent = col('--accent');
    ctx.clearRect(0, 0, this.w, this.h);
    const L = this.layout();

    // Aristas rasgo → inteligencia
    for (const a of L.agents) {
      for (const i of L.inputs) {
        const v = this.inputs[i.k];
        const w = RELEVANCE[a.id][i.k] * Math.abs(v) * this.activity[a.id];
        ctx.strokeStyle = v >= 0 ? pos : neg;
        ctx.globalAlpha = 0.06 + w * 0.7;
        ctx.lineWidth = 0.5 + w * 2.2;
        bezier(ctx, i.x, i.y, a.x, a.y);
      }
    }
    // Intelligence → candidate edges (weight = that intelligence's opinion)
    for (const o of L.outputs) {
      for (const a of L.agents) {
        const s = o.scores?.[a.id] ?? 0;
        ctx.strokeStyle = s >= 0 ? pos : neg;
        ctx.globalAlpha = 0.05 + Math.min(1, Math.abs(s)) * 0.6 * (0.4 + this.activity[a.id]);
        ctx.lineWidth = 0.5 + Math.min(1, Math.abs(s)) * 2.5;
        bezier(ctx, a.x, a.y, o.x, o.y);
      }
    }
    ctx.globalAlpha = 1;

    // Particles
    ctx.fillStyle = accent;
    for (const p of this.particles) {
      const e = p.p;
      const x = p.x0 + (p.x1 - p.x0) * e;
      const y = p.y0 + (p.y1 - p.y0) * (e * e * (3 - 2 * e));
      ctx.globalAlpha = Math.sin(Math.PI * e);
      ctx.beginPath();
      ctx.arc(x, y, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Labels shrink with the canvas so short screens never overlap them (9 rows of intelligences).
    const fs = Math.max(7.5, Math.min(11, this.h / 10.5));
    const font = (px, w = '') => `${w}${(px * fs / 11).toFixed(1)}px "American Typewriter", "Courier New", monospace`;
    ctx.font = font(11);
    ctx.textBaseline = 'middle';

    // Nodos de entrada
    for (const i of L.inputs) {
      const v = this.inputs[i.k];
      node(ctx, i.x, i.y, 5 + Math.abs(v) * 4, v >= 0 ? pos : neg, Math.abs(v), line);
      ctx.fillStyle = muted;
      ctx.textAlign = 'right';
      ctx.fillText(IN_EN[i.k] ?? i.k, i.x - 12, i.y);
    }
    // Inteligencias
    for (const a of L.agents) {
      const act = this.activity[a.id];
      const r = 7 + act * 5 + (a.id === this.active ? Math.sin(this.t * 6) * 1.5 : 0);
      node(ctx, a.x, a.y, r, accent, act, line);
      ctx.fillStyle = a.id === this.active ? ink : muted;
      ctx.textAlign = 'left';
      ctx.fillText(a.name, a.x + r + 6, a.y);
      // What this intelligence thought of the chosen move.
      const chosen = this.outputs.find((o) => o.chosen);
      const v = chosen?.scores?.[a.id];
      // On narrow canvases the scores would run into the move names (they are in the bars below anyway).
      if (v != null && Math.abs(v) >= 0.01 && this.w >= 400) {
        const w = ctx.measureText(a.name).width;
        ctx.fillStyle = v >= 0 ? pos : neg;
        ctx.font = font(10.5, '600 ');
        ctx.fillText(`${v >= 0 ? '+' : ''}${v.toFixed(2)}`, a.x + r + 10 + w, a.y);
        ctx.font = font(11);
      }
    }
    // Candidatas
    for (const o of L.outputs) {
      const alpha = o.eligible === false ? 0.35 : 1;
      ctx.globalAlpha = alpha;
      node(ctx, o.x, o.y, o.chosen ? 10 : 7, o.chosen ? accent : ink, o.chosen ? 1 : 0.35, line);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = o.chosen ? ink : muted;
      ctx.textAlign = 'right';
      ctx.font = o.chosen ? font(12, '600 ') : font(11);
      ctx.fillText(o.label, o.x - 14, o.y);
      ctx.globalAlpha = 1;
      ctx.font = font(11);
    }
    if (!L.outputs.length) {
      ctx.fillStyle = muted;
      ctx.textAlign = 'right';
      ctx.fillText('candidates', this.w - 16, this.h / 2);
    }
  }
}

function bezier(ctx, x0, y0, x1, y1) {
  const mx = (x0 + x1) / 2;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.bezierCurveTo(mx, y0, mx, y1, x1, y1);
  ctx.stroke();
}

function node(ctx, x, y, r, color, fill, ring) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = ring;
  ctx.fill();
  ctx.globalAlpha *= 0.25 + 0.75 * Math.min(1, fill);
  ctx.beginPath();
  ctx.arc(x, y, r - 1.5, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.globalAlpha = 1;
}
