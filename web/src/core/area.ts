import { Part } from './types';

export function faceNormal(pos: Float32Array, tri: Uint32Array, i: number): [number, number, number] {
  const a = tri[i] * 3, b = tri[i + 1] * 3, c = tri[i + 2] * 3;
  const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
  const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

/** Painted area per slot, largest first. */
export function slotAreas(part: Part): { slot: number; area: number }[] {
  const sum = new Map<number, number>();
  for (let i = 0; i < part.tri.length; i += 3) {
    const n = faceNormal(part.pos, part.tri, i), s = part.paint?.[i / 3] || part.slot;
    sum.set(s, (sum.get(s) ?? 0) + Math.hypot(...n) / 2);
  }
  return [...sum].map(([slot, area]) => ({ slot, area })).sort((a, b) => b.area - a.area);
}
