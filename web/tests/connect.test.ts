import { beforeAll, expect, test } from 'vitest';
import { cutPart, initSolid, splitByColor } from '../src/core/solid';
import { connect, ConnectOptions } from '../src/core/connect';
import { splitPieces } from '../src/core/pieces';
import { Part } from '../src/core/types';
import { bounds } from '../src/core/mesh';
import { cube, openEdges, sphere, volume } from './helpers';

beforeAll(() => initSolid());

type M = { pos: Float32Array; tri: Uint32Array };
const part = (m: M, name = 'P', slot = 1): Part => ({ id: 1, name, slot, visible: true, paint: null, ...m });
const opt = (o: Partial<ConnectOptions> = {}): ConnectOptions => ({ kind: 'pin', shape: 'round', diameter: 5, length: 5, gap: 0.15, count: 2, ...o });
const closed = (ps: Part[]) => ps.forEach((p) => { expect(openEdges(p.tri)).toBe(0); expect(volume(p)).toBeGreaterThan(0); });
const merge = (a: M, b: M): M => {
  const tri = new Uint32Array(a.tri.length + b.tri.length), pos = new Float32Array(a.pos.length + b.pos.length);
  pos.set(a.pos); pos.set(b.pos, a.pos.length); tri.set(a.tri);
  b.tri.forEach((v, i) => { tri[a.tri.length + i] = v + a.pos.length / 3; });
  return { pos, tri };
};

test('a cut cube gets two pins with matching holes', () => {
  const halves = cutPart(part(cube(30)), [0, 0, 1], 15).parts;
  const r = connect(halves, opt());
  expect(r.placed).toBe(2);
  closed(r.parts);
  const [a, b] = r.parts, [a0, b0] = halves;
  const pins = volume(a) - volume(a0), holes = volume(b0) - volume(b);
  expect(pins).toBeGreaterThan(2 * Math.PI * 2.5 ** 2 * 5 * 0.88);
  expect(pins).toBeLessThan(2 * Math.PI * 2.5 ** 2 * 5);
  expect(holes).toBeGreaterThan(2 * Math.PI * 2.65 ** 2 * 5.2 * 0.98);
  // The pin crosses the cut by its length and stays inside the other half.
  const za = bounds([a]), zb = bounds([b]);
  expect(Math.max(za.max[2] - 15, 15 - za.min[2] - 15 + 0)).toBeGreaterThan(4.9);
  expect([zb.min[2], zb.max[2]]).toEqual([bounds([b0]).min[2], bounds([b0]).max[2]]);
});

test.each(['round', 'square', 'triangle'] as const)('loose dowels, %s: both halves get holes, dowels are own parts', (shape) => {
  const halves = cutPart(part(cube(30)), [1, 0, 0.4], 15).parts;
  const r = connect(halves, opt({ kind: 'dowel', shape }));
  expect(r.dowels).toHaveLength(2);
  closed([...r.parts, ...r.dowels]);
  expect(volume(r.parts[0])).toBeLessThan(volume(halves[0]) - 50);
  expect(volume(r.parts[1])).toBeLessThan(volume(halves[1]) - 50);
});

test('pins shrink to fit a slim part and never break through', () => {
  const m = cube(1); const pos = m.pos.map((x, i) => x * [6, 6, 40][i % 3]);
  const halves = cutPart(part({ pos, tri: m.tri }), [0, 0, 1], 20).parts;
  const r = connect(halves, opt({ diameter: 8, count: 1 }));
  expect(r.placed).toBe(1);
  expect(r.notes.join()).toMatch(/kleiner/);
  closed(r.parts);
  for (const p of r.parts) { const b = bounds([p]); expect(b.min[0]).toBeCloseTo(0); expect(b.max[0]).toBeCloseTo(6); }
});

test('no room: parts stay as they are and the reason is given', () => {
  const m = cube(1); const pos = m.pos.map((x, i) => x * [2, 2, 40][i % 3]);
  const halves = cutPart(part({ pos, tri: m.tri }), [0, 0, 1], 20).parts;
  const r = connect(halves, opt());
  expect(r.placed).toBe(0);
  expect(r.parts[0]).toBe(halves[0]);
  expect(r.notes.join()).toMatch(/kein Platz/);
});

test('parts that do not touch are left alone', () => {
  const r = connect([part(cube(10)), part(cube(10, [20, 0, 0]))], opt());
  expect([r.placed, r.touching]).toEqual([0, 0]);
});

test('two legs each get a pin', () => {
  const a = part(merge(cube(12), cube(12, [40, 0, 0])), 'Beine');
  const m = cube(1); const b = part({ pos: m.pos.map((x, i) => x * [52, 12, 12][i % 3] + (i % 3 === 2 ? 12 : 0)), tri: m.tri }, 'Rumpf');
  const r = connect([a, b], opt());
  expect(r.placed).toBe(2);
  closed(r.parts);
  // a and b touch with a tiny gap too
  const c = connect([a, { ...b, pos: b.pos.map((x, i) => (i % 3 === 2 ? x + 0.3 : x)) }], opt());
  expect(c.placed).toBe(2);
});

test('colour inlay on a round body gets a pin into the base', () => {
  const m = sphere(25, 48), paint = Uint8Array.from({ length: m.tri.length / 3 }, (_, i) => (m.pos[m.tri[i * 3] * 3 + 2] > 18 && m.pos[m.tri[i * 3 + 1] * 3 + 2] > 18 ? 2 : 0));
  const r0 = splitByColor({ ...part(m), paint }, { base: 0, depth: 2, clearance: 0.1 }).parts;
  const r = connect(r0, opt({ count: 1, diameter: 6 }), 0);
  expect(r.placed).toBe(1);
  closed(r.parts);
  expect(volume(r.parts[1])).toBeGreaterThan(volume(r0[1]) + 60); // the pin sits on the inlay
  expect(volume(r.parts[0])).toBeLessThan(volume(r0[0]) - 60);
});

test('paint survives', () => {
  const m = cube(30), p: Part = { ...part(m), paint: Uint8Array.from({ length: 12 }, (_, i) => (i < 2 || i === 6 ? 4 : 0)) };
  const r = connect(cutPart(p, [0, 0, 1], 15).parts, opt());
  expect(r.parts.some((x) => x.paint?.includes(4))).toBe(true);
  r.parts.forEach((x) => x.paint && expect(x.paint.length).toBe(x.tri.length / 3));
});

test('loose pieces are separated, a cavity stays with its body', () => {
  const inner = cube(4, [3, 3, 3]);
  const hollow = merge(cube(10), { pos: inner.pos, tri: inner.tri.map((_, i, t) => t[i - (i % 3) + [0, 2, 1][i % 3]]) });
  const r = splitPieces(part(merge(hollow, cube(5, [20, 0, 0]))));
  expect(r.parts.map((x) => Math.round(volume(x))).sort((a, b) => a - b)).toEqual([125, 936]);
});

test('painted shells that overlap can be split by colour', () => {
  const a = sphere(20, 40), e = sphere(5, 24), eye = { ...e, pos: e.pos.map((x, i) => x + [0, -18, 5][i % 3]) };
  const m = merge(a, eye), paint = new Uint8Array(m.tri.length / 3).fill(3, a.tri.length / 3);
  const r = splitByColor({ ...part(m), paint }, { base: 0, depth: 2, clearance: 0 }).parts;
  expect(r.map((x) => x.slot)).toEqual([1, 3]);
  closed(r);
});
