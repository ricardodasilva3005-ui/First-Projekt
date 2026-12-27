import { TeiloError } from './types';

export interface Mesh { pos: Float32Array; tri: Uint32Array }

/** Merges vertices with identical coordinates. Triangle order is unchanged. */
export function weld(pos: Float32Array, tri: Uint32Array): Mesh {
  const n = pos.length / 3;
  let size = 16;
  while (size < n * 2) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const clean = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i++) clean[i] = pos[i] + 0; // -0 -> 0
  const bits = new Uint32Array(clean.buffer);
  const map = new Uint32Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const a = bits[i * 3], b = bits[i * 3 + 1], c = bits[i * 3 + 2];
    let h = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    let s = (h ^ (h >>> 13)) & (size - 1);
    for (;;) {
      const e = table[s];
      if (e < 0) {
        // Compacting in place is safe: count <= i.
        bits[count * 3] = a; bits[count * 3 + 1] = b; bits[count * 3 + 2] = c;
        table[s] = count; map[i] = count++;
        break;
      }
      if (bits[e * 3] === a && bits[e * 3 + 1] === b && bits[e * 3 + 2] === c) { map[i] = e; break; }
      s = (s + 1) & (size - 1);
    }
  }
  const t = new Uint32Array(tri.length);
  for (let i = 0; i < tri.length; i++) t[i] = map[tri[i]];
  return { pos: clean.slice(0, count * 3), tri: t };
}

/** Drops vertices no triangle uses. */
export function compact(pos: Float32Array, tri: Uint32Array): Mesh {
  const map = new Int32Array(pos.length / 3).fill(-1);
  const t = new Uint32Array(tri.length);
  let n = 0;
  for (let i = 0; i < tri.length; i++) {
    if (map[tri[i]] < 0) map[tri[i]] = n++;
    t[i] = map[tri[i]];
  }
  const p = new Float32Array(n * 3);
  for (let i = 0; i < map.length; i++) if (map[i] >= 0) for (let k = 0; k < 3; k++) p[map[i] * 3 + k] = pos[i * 3 + k];
  return { pos: p, tri: t };
}

export function flip(tri: Uint32Array): Uint32Array {
  const t = tri.slice();
  for (let i = 0; i < t.length; i += 3) { t[i + 1] = tri[i + 2]; t[i + 2] = tri[i + 1]; }
  return t;
}

export function checkMesh(pos: Float32Array, tri: Uint32Array): void {
  const n = pos.length / 3;
  for (let i = 0; i < pos.length; i++) if (!Number.isFinite(pos[i])) throw new TeiloError('Die Datei enthält ungültige Koordinaten.');
  for (let i = 0; i < tri.length; i++) if (!(tri[i] < n)) throw new TeiloError('Die Datei ist beschädigt: Ein Dreieck verweist auf einen fehlenden Punkt.');
}

export function bounds(meshes: { pos: Float32Array }[]): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const { pos } of meshes) for (let i = 0; i < pos.length; i++) {
    const k = i % 3;
    if (pos[i] < min[k]) min[k] = pos[i];
    if (pos[i] > max[k]) max[k] = pos[i];
  }
  return { min, max };
}
