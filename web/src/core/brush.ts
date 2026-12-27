import { faceNormal } from './area';
import { compact } from './mesh';
import { conform } from './paint';
import { Part } from './types';

type V = [number, number, number];
export interface Dab { /** point on the surface */ p: V; /** its direction outwards */ n: V }

function withPaint(part: Part, mesh: { pos: Float32Array; tri: Uint32Array }, paint: Uint8Array): Part {
  for (let i = 0; i < paint.length; i++) if (paint[i] === part.slot) paint[i] = 0;
  const first = paint[0] || part.slot;
  if (paint.every((x) => (x || part.slot) === first)) return { ...part, ...mesh, slot: first, paint: null };
  return { ...part, ...mesh, paint };
}

/** Colours the connected area around a triangle: up to edges sharper than `angle` degrees, or (null) everything of the same colour. */
export function fill(part: Part, face: number, slot: number, angle: number | null): Part {
  const { pos, tri } = part, n = tri.length / 3;
  const paint = part.paint?.slice() ?? new Uint8Array(n);
  const next = new Map<number, number>(), key = (a: number, b: number) => a * 67108864 + b;
  for (let i = 0; i < tri.length; i++) next.set(key(tri[i], tri[i % 3 === 2 ? i - 2 : i + 1]), Math.floor(i / 3));
  const normal = (f: number) => { const v = faceNormal(pos, tri, f * 3), l = Math.hypot(...v); return l > 1e-12 ? v.map((x) => x / l) : null; };
  const limit = angle === null ? 0 : Math.cos((angle * Math.PI) / 180), was = paint[face];
  const seen = new Uint8Array(n), stack: { f: number; n: number[] | null }[] = [{ f: face, n: normal(face) }];
  seen[face] = 1;
  while (stack.length) {
    const c = stack.pop()!;
    paint[c.f] = slot;
    for (let k = 0; k < 3; k++) {
      const g = next.get(key(tri[c.f * 3 + ((k + 1) % 3)], tri[c.f * 3 + k]));
      if (g === undefined || seen[g]) continue;
      // Slivers have no direction of their own; they pass on the one they were reached from.
      const m = angle === null ? null : normal(g);
      if (angle === null ? part.paint !== null && part.paint[g] !== was : m && c.n && m[0] * c.n[0] + m[1] * c.n[1] + m[2] * c.n[2] < limit) continue;
      seen[g] = 1;
      stack.push({ f: g, n: m ?? c.n });
    }
  }
  return withPaint(part, { pos, tri }, paint);
}

/** Paints a stroke. Triangles larger than the brush are divided along its rim. */
export function brush(part: Part, dabs: Dab[], radius: number, slot: number): Part {
  const { pos, tri } = part, n = tri.length / 3, r2 = radius * radius;
  const line: Dab[] = [];
  dabs.forEach((d, i) => {
    const e = dabs[i + 1];
    const steps = e ? Math.max(1, Math.ceil(Math.hypot(e.p[0] - d.p[0], e.p[1] - d.p[1], e.p[2] - d.p[2]) / (radius / 3))) : 1;
    for (let s = 0; s < steps; s++) line.push({ p: d.p.map((x, k) => (e ? x + ((e.p[k] - x) * s) / steps : x)) as V, n: d.n });
  });
  const lo = [0, 1, 2].map((k) => Math.min(...line.map((d) => d.p[k])) - radius), hi = [0, 1, 2].map((k) => Math.max(...line.map((d) => d.p[k])) + radius);
  const d2 = (a: V, b: V) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const mid = (a: V, b: V): V => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  // Codes in reading order; see paint.ts. The stored string runs backwards.
  const leaf = (s: number) => (s < 3 ? (s << 2).toString(16) : `c${(s - 3).toString(16)}`);

  const fine = Math.max(radius / 14, 0.1); // size of the steps along the rim, mm
  const codes: (string | undefined)[] = new Array(n);
  let touched = false;
  for (let i = 0; i < n; i++) {
    const old = part.paint?.[i] ?? 0;
    codes[i] = [...leaf(old)].reverse().join('');
    if ((old || part.slot) === slot) continue;
    const [a, b, c] = [0, 1, 2].map((k) => { const v = tri[i * 3 + k] * 3; return [pos[v], pos[v + 1], pos[v + 2]] as V; });
    if ([0, 1, 2].some((k) => Math.max(a[k], b[k], c[k]) < lo[k] || Math.min(a[k], b[k], c[k]) > hi[k])) continue;
    const f = faceNormal(pos, tri, i * 3), l = Math.hypot(...f) || 1;
    const near = line.filter((d) => (d.n[0] * f[0] + d.n[1] * f[1] + d.n[2] * f[2]) / l > -0.2);
    if (!near.length) continue;
    const visit = (a: V, b: V, c: V, from: Dab[], depth: number): string => {
      const m: V = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
      const reach = Math.sqrt(Math.max(d2(a, m), d2(b, m), d2(c, m)));
      const close = from.filter((d) => d2(d.p, m) < (radius + reach) ** 2);
      if (!close.length) return leaf(old);
      if (close.some((d) => d2(d.p, a) <= r2 && d2(d.p, b) <= r2 && d2(d.p, c) <= r2)) { touched = true; return leaf(slot); }
      if (depth >= 18 || reach < fine) {
        if (!close.some((d) => d2(d.p, m) <= r2)) return leaf(old);
        touched = true;
        return leaf(slot);
      }
      const flat = leaf(old), full = leaf(slot);
      const join = (digit: number, kids: string[]) => (kids.every((k) => k === flat) ? flat : kids.every((k) => k === full) ? full : digit.toString(16) + kids.reverse().join(''));
      // Long triangles are halved across their longest side, others divided into four.
      const t = [a, b, c], side = [d2(b, c), d2(c, a), d2(a, b)], long = side.indexOf(Math.max(...side));
      if (side[long] > 3 * Math.min(...side)) {
        const [x, y, z] = [t[long], t[(long + 1) % 3], t[(long + 2) % 3]], h = mid(y, z);
        return join((long << 2) | 1, [visit(x, y, h, close, depth + 1), visit(h, z, x, close, depth + 1)]);
      }
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      return join(3, [visit(a, ab, ca, close, depth + 1), visit(ab, b, bc, close, depth + 1), visit(bc, c, ca, close, depth + 1), visit(ab, bc, ca, close, depth + 1)]);
    };
    codes[i] = [...visit(a, b, c, near, 0)].reverse().join('');
  }
  if (!touched) return part;
  const r = conform(pos, tri, codes);
  return withPaint(part, compact(r.pos, r.tri), r.paint);
}
