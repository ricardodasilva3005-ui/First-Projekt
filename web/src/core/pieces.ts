import { bounds, compact, weld } from './mesh';
import type { Result } from './solid';
import { Part, TeiloError } from './types';

/** Separates a part into the shells that are not joined to each other. Cavities stay with the body around them. */
export function splitPieces(part: Part): Result {
  const { pos, tri } = weld(part.pos, part.tri);
  const up = Int32Array.from({ length: pos.length / 3 }, (_, i) => i);
  const find = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let i = 0; i < tri.length; i += 3) { const a = find(tri[i]); up[find(tri[i + 1])] = a; up[find(tri[i + 2])] = a; }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < tri.length; i += 3) { const r = find(tri[i]), g = groups.get(r); if (g) g.push(i / 3); else groups.set(r, [i / 3]); }

  const shells = [...groups.values()].map((faces) => {
    const t = new Uint32Array(faces.length * 3);
    faces.forEach((f, i) => t.set(tri.subarray(f * 3, f * 3 + 3), i * 3));
    const m = compact(pos, t);
    let v = 0;
    for (let i = 0; i < m.tri.length; i += 3) {
      const [a, b, c] = [m.tri[i] * 3, m.tri[i + 1] * 3, m.tri[i + 2] * 3], p = m.pos;
      v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    }
    return { faces, volume: v / 6, box: bounds([m]) };
  }).sort((a, b) => Math.abs(b.volume) - Math.abs(a.volume));

  const bodies = shells.filter((s) => s.volume >= 0);
  if (bodies.length < 2) throw new TeiloError(`„${part.name}“ besteht aus einem einzigen Stück.`);
  if (bodies.length > 200) throw new TeiloError(`„${part.name}“ besteht aus über 200 losen Stücken. Das ist zu viel zum Trennen.`);
  for (const s of shells) if (s.volume < 0) {
    const around = bodies.filter((b) => [0, 1, 2].every((k) => b.box.min[k] <= s.box.min[k] && b.box.max[k] >= s.box.max[k])).pop() ?? bodies[0];
    around.faces.push(...s.faces);
  }
  return {
    notes: [],
    parts: bodies.map((b, n) => {
      const t = new Uint32Array(b.faces.length * 3);
      b.faces.forEach((f, i) => t.set(tri.subarray(f * 3, f * 3 + 3), i * 3));
      let slot = part.slot, paint = part.paint && Uint8Array.from(b.faces, (f) => part.paint![f]);
      if (paint) { const c = paint[0] || slot; if (paint.every((x) => (x || slot) === c)) { slot = c; paint = null; } }
      return { id: 0, name: `${part.name} ${n + 1}`, slot, visible: part.visible, ...compact(pos, t), paint };
    }),
  };
}
