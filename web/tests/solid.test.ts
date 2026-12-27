import { beforeAll, expect, test } from 'vitest';
import { cutPart, initSolid, splitByColor } from '../src/core/solid';
import { slotAreas } from '../src/core/area';
import { Part, TeiloError } from '../src/core/types';
import { bounds } from '../src/core/mesh';
import { cube, openEdges, sphere, volume } from './helpers';

beforeAll(() => initSolid());

const part = (m: { pos: Float32Array; tri: Uint32Array }, paint: (c: number[], i: number) => number = () => 0, slot = 1): Part => {
  const p = new Uint8Array(m.tri.length / 3);
  for (let i = 0; i < p.length; i++) {
    const c = [0, 1, 2].map((k) => (m.pos[m.tri[i * 3] * 3 + k] + m.pos[m.tri[i * 3 + 1] * 3 + k] + m.pos[m.tri[i * 3 + 2] * 3 + k]) / 3);
    p[i] = paint(c, i);
  }
  return { id: 1, name: 'P', slot, visible: true, ...m, paint: p.some((x) => x) ? p : null };
};
const sum = (ps: Part[]) => ps.reduce((s, p) => s + volume(p), 0);
const closed = (ps: Part[]) => ps.forEach((p) => { expect(openEdges(p.tri)).toBe(0); expect(volume(p)).toBeGreaterThan(0); });
const grid = (s: number, n: number) => { // cube with n*n quads per side
  const p: number[] = [], t: number[] = [];
  for (let ax = 0; ax < 3; ax++) for (const side of [0, 1]) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const q = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([u, v]) => { const r = [0, 0, 0]; r[ax] = side * s; r[(ax + 1) % 3] = (u * s) / n; r[(ax + 2) % 3] = (v * s) / n; return r; });
    if (!side) q.reverse();
    const b = p.length / 3;
    q.forEach((r) => p.push(...r));
    t.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  return { pos: new Float32Array(p), tri: new Uint32Array(t) };
};

test('one coloured cube face becomes an inlay that ends at the edges', () => {
  const p = part(cube(20), (c) => (c[2] === 20 ? 2 : 0));
  const r = splitByColor(p, { base: 0, depth: 2, clearance: 0 }).parts;
  expect(r.map((x) => x.slot).sort()).toEqual([1, 2]);
  closed(r);
  expect(sum(r)).toBeCloseTo(8000, 1);
  const top = r.find((x) => x.slot === 2)!;
  expect(bounds([top]).min[2]).toBeCloseTo(18, 3);
  expect(volume(top)).toBeCloseTo((400 + 256 + Math.sqrt(400 * 256)) / 3 * 2, 1); // mitred at 45 degrees
  expect(r.every((x) => x.paint === null)).toBe(true);
});

test('flat patch in the middle of a face', () => {
  const p = part(grid(20, 10), (c) => (c[2] === 20 && Math.abs(c[0] - 10) < 4 && Math.abs(c[1] - 10) < 4 ? 5 : 0));
  const r = splitByColor(p, { base: 0, depth: 2, clearance: 0 }).parts;
  closed(r);
  expect(volume(r.find((x) => x.slot === 5)!)).toBeCloseTo(8 * 8 * 2, 1);
  expect(sum(r)).toBeCloseTo(8000, 1);
});

test('clearance widens the pocket only', () => {
  const p = part(grid(20, 10), (c) => (c[2] === 20 && Math.abs(c[0] - 10) < 4 && Math.abs(c[1] - 10) < 4 ? 5 : 0));
  const r = splitByColor(p, { base: 0, depth: 2, clearance: 0.2 }).parts;
  closed(r);
  expect(volume(r.find((x) => x.slot === 5)!)).toBeCloseTo(128, 1);
  const pocket = 8000 - volume(r.find((x) => x.slot === 1)!);
  expect(pocket).toBeGreaterThan(8.35 * 8.35 * 2.19);
  expect(pocket).toBeLessThan(8.41 * 8.41 * 2.21);
});

test('thin wall: colour does not reach the other side', () => {
  const m = grid(20, 6);
  for (let i = 2; i < m.pos.length; i += 3) m.pos[i] *= 0.05; // 1 mm thick
  const p = part(m, (c) => (c[2] === 1 ? 2 : 0));
  const r = splitByColor(p, { base: 0, depth: 2, clearance: 0 }).parts;
  closed(r);
  expect(bounds([r.find((x) => x.slot === 2)!]).min[2]).toBeGreaterThan(0.3);
  expect(sum(r)).toBeCloseTo(400, 1);
});

test('three colours meeting on a sphere do not overlap', () => {
  const p = part(sphere(15, 32), (c) => (c[2] > 3 ? (c[0] > 0 ? 2 : 3) : 0));
  const v = volume(p);
  const r = splitByColor(p, { base: 0, depth: 3, clearance: 0 }).parts;
  expect(r).toHaveLength(3);
  closed(r);
  expect(Math.abs(sum(r) - v) / v).toBeLessThan(0.001);
});

test('patches touching in one point', () => {
  const p = part(grid(20, 4), (c) => (c[2] === 20 && ((c[0] < 10 && c[1] < 10) || (c[0] > 10 && c[1] > 10)) ? 2 : 0));
  const r = splitByColor(p, { base: 0, depth: 2, clearance: 0 }).parts;
  closed(r);
  expect(sum(r)).toBeCloseTo(8000, 1);
});

test('the base colour can be chosen; by default it is the largest', () => {
  const p = part(cube(10), (c) => (c[2] === 10 ? 2 : 0));
  expect(slotAreas(p)).toEqual([{ slot: 1, area: 500 }, { slot: 2, area: 100 }]);
  const r = splitByColor(p, { base: 2, depth: 1, clearance: 0 }).parts;
  expect(r[0].slot).toBe(2);
  expect(volume(r[0])).toBeGreaterThan(volume(r[1]));
});

test('a single colour cannot be split', () => {
  expect(() => splitByColor(part(cube(5)), { base: 0, depth: 2, clearance: 0 })).toThrow(TeiloError);
});

test('straight cut closes both halves and keeps paint', () => {
  const p = part(cube(10), (c) => (c[0] === 10 ? 3 : 0), 2);
  const { parts: r } = cutPart(p, [0, 0, 2], 4);
  expect(r.map((x) => Math.round(volume(x)))).toEqual([600, 400]);
  closed(r);
  for (const x of r) {
    expect(x.slot).toBe(2);
    expect(slotAreas(x).find((s) => s.slot === 3)!.area).toBeCloseTo(volume(x) / 10, 2);
  }
});

test('slanted cut keeps the volume', () => {
  const r = cutPart(part(sphere(10)), [1, 2, 3], 1.7).parts;
  closed(r);
  expect(sum(r)).toBeCloseTo(volume(sphere(10)), 1);
});

test('a plane beside the part changes nothing', () => {
  expect(() => cutPart(part(cube(10)), [0, 0, 1], 50)).toThrow(/trifft/);
  expect(() => cutPart(part(cube(10)), [0, 0, 1], 10)).toThrow(/trifft/);
});

test('holes, wrong orientation and inside-out meshes are repaired', () => {
  const hole = cube(10); hole.tri = hole.tri.slice(3);
  const swapped = cube(10); [swapped.tri[1], swapped.tri[2]] = [swapped.tri[2], swapped.tri[1]];
  const inside = cube(10); for (let i = 0; i < 36; i += 3) [inside.tri[i], inside.tri[i + 1]] = [inside.tri[i + 1], inside.tri[i]];
  for (const m of [hole, swapped, inside]) {
    const { parts: r } = cutPart(part(m), [0, 0, 1], 5);
    closed(r);
    expect(sum(r)).toBeCloseTo(1000, 1);
  }
  expect(cutPart(part(hole), [0, 0, 1], 5).notes).toHaveLength(1);
  expect(cutPart(part(cube(10)), [0, 0, 1], 5).notes).toHaveLength(0);
});

test('a flat sheet is refused with a readable error', () => {
  const sheet = { pos: new Float32Array([0, 0, 0, 9, 0, 0, 0, 9, 0]), tri: new Uint32Array([0, 1, 2]) };
  expect(() => cutPart(part(sheet), [1, 0, 0], 3)).toThrow(TeiloError);
});
