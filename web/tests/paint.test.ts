import { expect, test } from 'vitest';
import { conform, decodePaint, encodeSlot } from '../src/core/paint';
import { area, cube, openEdges } from './helpers';

test('whole-triangle codes', () => {
  for (const [code, slot] of [['4', 1], ['8', 2], ['0C', 3], ['DC', 16]] as const) {
    const l = decodePaint(code);
    expect(l).toHaveLength(1);
    expect(l[0].slot).toBe(slot);
    expect(encodeSlot(slot)).toBe(code);
  }
  expect(encodeSlot(0)).toBe('');
});

test('children are stored last to first', () => {
  // Three-way split: root nibble 3, then children 3,2,1,0. Written right to left.
  const l = decodePaint('48' + '0C' + '1C' + '3');
  const at = (slot: number) => l.find((x) => x.slot === slot)!.corners;
  expect(l).toHaveLength(4);
  expect(at(1)[0]).toEqual([1, 0, 0]);          // child 0 sits at corner 0
  expect(at(4).every((c) => Math.max(...c) === 0.5)).toBe(true); // child 3 is the centre
});

test.each(['481', '485', '489', '4482', '4486', '448A', '48443'])('split %s covers the triangle', (code) => {
  const pos = new Float32Array([0, 0, 0, 4, 0, 0, 0, 3, 0]);
  const r = conform(pos, new Uint32Array([0, 1, 2]), [code]);
  expect(area(r)).toBeCloseTo(6, 5);
  expect(r.tri.length).toBeGreaterThan(3);
});

test('a split triangle does not open a closed mesh', () => {
  const c = cube(10);
  for (const code of ['481', '4482', '48443', '4' + '48443' + '443']) {
    const codes = new Array(12).fill('');
    codes[0] = code;
    const r = conform(c.pos, c.tri, codes);
    expect(openEdges(r.tri)).toBe(0);
    expect(area(r)).toBeCloseTo(600, 3);
  }
});

test('garbage codes are ignored instead of hanging', () => {
  expect(decodePaint('zz')).toEqual(decodePaint(''));
  expect(decodePaint('3')).toEqual(decodePaint(''));
  expect(decodePaint('3'.repeat(5000))).toEqual(decodePaint(''));
});
