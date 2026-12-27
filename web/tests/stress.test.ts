import { beforeAll, expect, test } from 'vitest';
import { cutPart, initSolid, splitByColor } from '../src/core/solid';
import { connect } from '../src/core/connect';
import { Part } from '../src/core/types';
import { readModel } from '../src/core/read';
import { write3mf } from '../src/core/write';
import { openEdges, sphere, volume } from './helpers';
beforeAll(() => initSolid());

/** Bumpy organic blob with colour spots, similar to a painted figure. */
function blob(n: number): Part {
  const m = sphere(30, n);
  for (let i = 0; i < m.pos.length; i += 3) {
    const [x, y, z] = [m.pos[i] / 30, m.pos[i + 1] / 30, m.pos[i + 2] / 30];
    const f = 1 + 0.22 * Math.sin(5 * x) * Math.cos(6 * y) + 0.08 * Math.sin(17 * z + 9 * x) + 0.03 * Math.sin(40 * y);
    for (let k = 0; k < 3; k++) m.pos[i + k] *= f;
  }
  const paint = new Uint8Array(m.tri.length / 3);
  for (let i = 0; i < paint.length; i++) {
    const v = m.tri[i * 3] * 3, q = Math.sin(m.pos[v] / 4) + Math.sin(m.pos[v + 1] / 5) + Math.sin(m.pos[v + 2] / 3);
    paint[i] = q > 1.2 ? 2 : q < -1.2 ? 3 : m.pos[v + 2] > 24 ? 4 : 0;
  }
  return { id: 1, name: 'B', slot: 1, visible: true, ...m, paint };
}

test.each([[64, 0], [64, 0.2], [200, 0], [200, 0.2], [700, 0]])('blob n=%i, clearance %d', (n, clearance) => {
  const p = blob(n), v = volume(p);
  const t = performance.now();
  const r = splitByColor(p, { base: 0, depth: 2, clearance });
  const ms = performance.now() - t;
  const total = r.parts.reduce((s, x) => s + volume(x), 0);
  process.stderr.write([n, p.tri.length / 3, 'tris', clearance, Math.round(ms), 'ms', ((total - v) / v).toExponential(2), r.notes].join(" ") + "\n");
  r.parts.forEach((x) => expect(openEdges(x.tri)).toBe(0));
  if (!clearance) expect(Math.abs(total - v) / v).toBeLessThan(0.001);
  const t2 = performance.now();
  const c = connect(r.parts, { kind: 'pin', shape: 'round', diameter: 5, length: 5, gap: 0.15, count: 2 }, 0);
  process.stderr.write(`   ${c.placed} Zapfen, ${Math.round(performance.now() - t2)} ms ${c.notes}\n`);
  expect(c.placed).toBeGreaterThan(0);
  c.parts.forEach((x) => { expect(openEdges(x.tri)).toBe(0); });
  // What we save must be readable and cuttable again.
  const again = readModel('x.3mf', write3mf('x', r.parts, false));
  for (const x of again.parts) {
    const mid = (Math.min(...slice(x, 2)) + Math.max(...slice(x, 2))) / 2;
    cutPart(x, [0, 0, 1], mid);
  }
}, 180000);
const slice = (p: Part, k: number) => { let a = Infinity, b = -Infinity; for (let i = k; i < p.pos.length; i += 3) { a = Math.min(a, p.pos[i]); b = Math.max(b, p.pos[i]); } return [a, b]; };
