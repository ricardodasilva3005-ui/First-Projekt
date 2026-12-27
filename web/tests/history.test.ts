import { expect, test } from 'vitest';
import { History } from '../src/history';
import { Part } from '../src/core/types';
const p = (id: number): Part => ({ id, name: '', slot: 1, visible: true, pos: new Float32Array(25), tri: new Uint32Array(0), paint: null });

test('undo, redo, and a new step drops the redo branch', () => {
  const h = new History();
  h.reset([p(1)]); h.push([p(2)]); h.push([p(3)]);
  h.undo(); expect(h.parts[0].id).toBe(2);
  h.redo(); expect(h.parts[0].id).toBe(3);
  h.undo(); h.push([p(4)]);
  expect(h.canRedo).toBe(false);
  h.undo(); h.undo(); h.undo();
  expect(h.parts[0].id).toBe(1);
});

test('memory limit drops old steps but always keeps one undo', () => {
  const h = new History(250);
  h.reset([p(1)]); h.push([p(2)]); h.push([p(3)]); h.push([p(4)]);
  h.undo(); expect(h.parts[0].id).toBe(3);
  expect(h.canUndo).toBe(false);
});
