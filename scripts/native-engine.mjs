// Un motor UCI nativo (proceso) con la misma interfaz que el motor del navegador.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { Engine } from '../src/engine.js';

export function nativeEngine(bin, opts = { hash: 64, threads: 1 }) {
  if (!bin || !fs.existsSync(bin)) return null;
  const proc = spawn(bin, [], { stdio: ['pipe', 'pipe', 'ignore'] });
  const t = { onmessage: null, postMessage: (c) => proc.stdin.write(`${c}\n`), terminate: () => proc.kill() };
  let buf = '';
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) t.onmessage?.({ data: line });
    }
  });
  return new Engine(t, opts);
}
