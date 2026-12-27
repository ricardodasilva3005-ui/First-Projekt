import { expect, test } from 'vitest';
import { brush, fill } from '../src/core/brush';
import { slotAreas } from '../src/core/area';
import { Part } from '../src/core/types';
import { cube, openEdges, sphere, volume } from './helpers';

const part = (m: { pos: Float32Array; tri: Uint32Array }): Part => ({ id: 1, name: 'P', slot: 1, visible: true, paint: null, ...m });
const area = (p: Part, slot: number) => slotAreas(p).find((a) => a.slot === slot)?.area ?? 0;

test('fill stops at sharp edges', () => {
  const p = fill(part(cube(10)), 2, 3, 20); // triangle 2 lies on top
  expect(area(p, 3)).toBeCloseTo(100);
  expect(area(p, 1)).toBeCloseTo(500);
});
test('fill by colour takes the connected region of that colour', () => {
  const p = fill(fill(part(cube(10)), 2, 3, 20), 2, 5, null);
  expect(area(p, 5)).toBeCloseTo(100);
  expect(area(fill(p, 0, 2, null), 2)).toBeCloseTo(500);
});
test('a wide angle fills a round body completely and leaves plain colour, not paint', () => {
  const p = fill(part(sphere(10)), 0, 4, 40);
  expect([p.paint, p.slot]).toEqual([null, 4]);
});
test('painting with the part colour removes paint', () => {
  const p = fill(fill(part(cube(10)), 2, 3, 20), 2, 1, 20);
  expect([p.paint, p.slot]).toEqual([null, 1]);
});
test('brush draws a round dot on a coarse cube and keeps the mesh closed', () => {
  const p = brush(part(cube(40)), [{ p: [20, 20, 40], n: [0, 0, 1] }], 5, 2);
  expect(area(p, 2)).toBeGreaterThan(Math.PI * 25 * 0.85);
  expect(area(p, 2)).toBeLessThan(Math.PI * 25 * 1.15);
  expect(openEdges(p.tri)).toBe(0);
  expect(volume(p)).toBeCloseTo(64000, 0);
  expect(p.tri.length / 3).toBeLessThan(3000);
});
test('a stroke is continuous, keeps earlier paint and skips the back of a thin wall', () => {
  const m = cube(1), wall = part({ pos: m.pos.map((x, i) => x * [60, 60, 1][i % 3]), tri: m.tri });
  let p = fill(wall, 0, 7, 20); // bottom
  p = brush(p, [{ p: [10, 30, 1], n: [0, 0, 1] }, { p: [50, 30, 1], n: [0, 0, 1] }], 3, 2);
  expect(area(p, 2)).toBeCloseTo(40 * 6 + Math.PI * 9, -2);
  expect(area(p, 7)).toBeCloseTo(3600, 0);
  p = brush(p, [{ p: [30, 30, 1], n: [0, 0, 1] }], 6, 1); // erase the middle
  expect(Math.abs(area(p, 2) - (40 * 6 + Math.PI * 9 - 70))).toBeLessThan(8);
  expect(openEdges(p.tri)).toBe(0);
});
