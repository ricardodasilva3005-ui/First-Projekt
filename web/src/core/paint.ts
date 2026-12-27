import { MAX_SLOT } from './types';

/*
 * Slicers store paint per triangle as a hex string, read right to left.
 * Low two bits of a digit: number of split sides (0 = leaf).
 * High two bits: slot (3 = slot follows in the next digit, minus 3) or the side the split starts at.
 * Children follow last to first.
 */

type Corner = [number, number, number];
export interface Leaf { corners: [Corner, Corner, Corner]; slot: number }

const MAX_DEPTH = 24;

/** Returns false if the code is malformed. */
function walk<V>(code: string, root: [V, V, V], mid: (a: V, b: V) => V, leaf: (a: V, b: V, c: V, slot: number) => void): boolean {
  let at = code.length;
  const next = () => (at > 0 ? parseInt(code[--at], 16) : NaN);
  const visit = (t: [V, V, V], depth: number): boolean => {
    const d = next();
    if (Number.isNaN(d) || depth > MAX_DEPTH) return false;
    const sides = d & 3, high = d >> 2;
    if (sides === 0) {
      const slot = high === 3 ? next() + 3 : high;
      if (Number.isNaN(slot)) return false;
      leaf(t[0], t[1], t[2], slot <= MAX_SLOT ? slot : 0);
      return true;
    }
    if (high > 2) return false;
    const a = t[high], b = t[(high + 1) % 3], c = t[(high + 2) % 3];
    let kids: [V, V, V][];
    if (sides === 1) {
      const m = mid(b, c);
      kids = [[a, b, m], [m, c, a]];
    } else if (sides === 2) {
      const ab = mid(a, b), ca = mid(c, a);
      kids = [[a, ab, ca], [ab, b, ca], [b, c, ca]];
    } else {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      kids = [[a, ab, ca], [ab, b, bc], [bc, c, ca], [ab, bc, ca]];
    }
    for (let i = kids.length - 1; i >= 0; i--) if (!visit(kids[i], depth + 1)) return false;
    return true;
  };
  return visit(root, 0);
}

export function decodePaint(code: string): Leaf[] {
  const out: Leaf[] = [];
  const root: [Corner, Corner, Corner] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const ok = walk<Corner>(code, root,
    (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
    (a, b, c, slot) => out.push({ corners: [a, b, c], slot }));
  return ok ? out : [{ corners: root, slot: 0 }];
}

export function encodeSlot(slot: number): string {
  if (slot <= 0) return '';
  if (slot < 3) return (slot << 2).toString(16).toUpperCase();
  return (slot - 3).toString(16).toUpperCase() + 'C';
}

/**
 * Turns paint codes into real triangles. Neighbours of split triangles are split along
 * the shared edge too, so a closed mesh stays closed. Expects shared vertices.
 */
export function conform(pos: Float32Array, tri: Uint32Array, codes: (string | undefined)[]): { pos: Float32Array; tri: Uint32Array; paint: Uint8Array } {
  const count = tri.length / 3;
  const whole = new Uint8Array(count);
  let anySplit = false;
  for (let i = 0; i < count; i++) {
    const c = codes[i];
    if (!c) continue;
    const l = decodePaint(c);
    if (l.length === 1) whole[i] = l[0].slot;
    else { whole[i] = 255; anySplit = true; }
  }
  if (!anySplit) return { pos, tri, paint: whole };

  const p: number[] = Array.from(pos);
  const mids = new Map<number, number>();
  const key = (a: number, b: number) => (a < b ? a * 67108864 + b : b * 67108864 + a);
  const mid = (a: number, b: number) => {
    const k = key(a, b);
    let m = mids.get(k);
    if (m === undefined) {
      m = p.length / 3;
      for (let i = 0; i < 3; i++) p.push((p[a * 3 + i] + p[b * 3 + i]) / 2);
      mids.set(k, m);
    }
    return m;
  };
  const leaves: number[] = [];
  for (let i = 0; i < count; i++) {
    const t: [number, number, number] = [tri[i * 3], tri[i * 3 + 1], tri[i * 3 + 2]];
    if (whole[i] === 255) walk<number>(codes[i]!, t, mid, (a, b, c, s) => leaves.push(a, b, c, s));
    else leaves.push(t[0], t[1], t[2], whole[i]);
  }

  const out: number[] = [], paint: number[] = [];
  const edge = (a: number, b: number, ring: number[]) => {
    const m = mids.get(key(a, b));
    if (m === undefined) ring.push(a);
    else { edge(a, m, ring); edge(m, b, ring); }
  };
  for (let i = 0; i < leaves.length; i += 4) {
    const [a, b, c, s] = [leaves[i], leaves[i + 1], leaves[i + 2], leaves[i + 3]];
    const ring: number[] = [];
    edge(a, b, ring); edge(b, c, ring); edge(c, a, ring);
    if (ring.length === 3) { out.push(a, b, c); paint.push(s); continue; }
    const centre = p.length / 3;
    for (let k = 0; k < 3; k++) p.push((p[a * 3 + k] + p[b * 3 + k] + p[c * 3 + k]) / 3);
    for (let k = 0; k < ring.length; k++) { out.push(ring[k], ring[(k + 1) % ring.length], centre); paint.push(s); }
  }
  return { pos: new Float32Array(p), tri: new Uint32Array(out), paint: new Uint8Array(paint) };
}
