import { expect, test } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { readModel } from '../src/core/read';
import { write3mf, writeStl } from '../src/core/write';
import { DEFAULT_COLORS, Part } from '../src/core/types';
import { cube, volume } from './helpers';

const part = (id: number, name: string, slot: number, x: number, paint: Uint8Array | null = null): Part =>
  ({ id, name, slot, visible: true, paint, ...cube(2, [x, 0, 0]) });

test.each([false, true])('3mf round trip, separate=%s', (separate) => {
  const paint = new Uint8Array(12); paint[4] = 11; paint[5] = 2;
  const zip = write3mf('Test & Co', [part(1, 'A <1>', 3, 0), part(2, 'B "ü"', 16, 1 / 3, paint)], separate);
  const m = readModel('x.3mf', zip);
  expect(m.parts.map((p) => [p.name, p.slot])).toEqual([['A <1>', 3], ['B "ü"', 16]]);
  expect(Array.from(m.parts[1].paint!)).toEqual([0, 0, 0, 0, 11, 2, 0, 0, 0, 0, 0, 0]);
  expect(m.parts[0].paint).toBeNull();
  expect(volume(m.parts[1])).toBeCloseTo(8, 4);
  const xml = strFromU8(unzipSync(zip)['3D/3dmodel.model']);
  expect(xml.match(/<item /g)).toHaveLength(separate ? 2 : 1);
  expect(xml).toContain('unit="millimeter"');
});

test('every slot is written explicitly, so the slicer cannot guess', () => {
  const cfg = strFromU8(unzipSync(write3mf('x', [part(1, 'A', 1, 0)], false))['Metadata/model_settings.config']);
  expect(cfg.match(/key="extruder" value="1"/g)).toHaveLength(2);
});

test('stl round trip', () => {
  const p = readModel('t.stl', writeStl(part(1, 'A', 1, 0))).parts[0];
  expect(volume(p)).toBeCloseTo(8);
  expect(DEFAULT_COLORS).toHaveLength(16);
});
