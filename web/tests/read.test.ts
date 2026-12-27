import { expect, test } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { readModel } from '../src/core/read';
import { TeiloError } from '../src/core/types';
import { cube, openEdges, volume } from './helpers';

const NS = 'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06"';
const mesh = (s: number, a: (i: number) => string = () => '') => {
  const c = cube(s);
  let x = '<mesh><vertices>';
  for (let i = 0; i < 8; i++) x += `<vertex x="${c.pos[i * 3]}" y="${c.pos[i * 3 + 1]}" z="${c.pos[i * 3 + 2]}"/>`;
  x += '</vertices><triangles>';
  for (let i = 0; i < 12; i++) x += `<triangle v1="${c.tri[i * 3]}" v2="${c.tri[i * 3 + 1]}" v3="${c.tri[i * 3 + 2]}" ${a(i)}/>`;
  return x + '</triangles></mesh>';
};
const doc = (res: string, build: string, attrs = '') => `<?xml version="1.0"?><!-- <object id="9"> --><model ${attrs} ${NS}><resources>${res}</resources><build>${build}</build></model>`;
const pack = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
const simple = (res: string, build: string, attrs = '') => pack({ '3D/3dmodel.model': doc(res, build, attrs) });

test('3mf in inches is converted', () => {
  const m = readModel('a.3mf', simple(`<object id="1" name="W&amp;L">${mesh(1)}</object>`, '<item objectid="1"/>', 'unit="inch"'));
  expect(m.parts).toHaveLength(1);
  expect(m.parts[0].name).toBe('W&L');
  expect(volume(m.parts[0])).toBeCloseTo(25.4 ** 3, 0);
});

test('mirrored placement keeps normals outward', () => {
  const m = readModel('a.3mf', simple(`<object id="1">${mesh(2)}</object>`, '<item objectid="1" transform="-1 0 0 0 1 0 0 0 1 5 0 0"/>'));
  expect(volume(m.parts[0])).toBeCloseTo(8);
  expect(Math.min(...m.parts[0].pos)).toBe(0);
  expect(Math.max(...m.parts[0].pos)).toBe(5);
});

test('Bambu/Anycubic project: external parts, slots, colours, paint', () => {
  const m = readModel('p.3mf', pack({
    '3D/3dmodel.model': doc('<object id="5"><components><component p:path="/3D/Objects/o.model" objectid="1" transform="1 0 0 0 1 0 0 0 1 10 0 0"/><component p:path="/3D/Objects/o.model" objectid="2"/><component p:path="/3D/Objects/o.model" objectid="3"/></components></object>', '<item objectid="5" transform="1 0 0 0 1 0 0 0 1 0 0 3"/>'),
    '3D/Objects/o.model': doc(`<object id="1">${mesh(2)}</object><object id="2">${mesh(3, (i) => (i === 0 ? 'paint_color="0C"' : i === 1 ? 'paint_color="48443"' : ''))}</object><object id="3">${mesh(1)}</object>`, ''),
    'Metadata/model_settings.config': '<config><object id="5"><metadata key="name" value="Figur"/><metadata key="extruder" value="2"/><part id="1" subtype="normal_part"><metadata key="name" value="Kopf"/><metadata key="extruder" value="4"/></part><part id="2" subtype="normal_part"><metadata key="name" value="Rumpf"/></part><part id="3" subtype="modifier_part"/></object></config>',
    'Metadata/project_settings.config': '{"filament_colour":["#FF0000","#00FF00FF","#0000FF","#FFFFFF"]}',
  }));
  expect(m.parts.map((p) => [p.name, p.slot])).toEqual([['Kopf', 4], ['Rumpf', 2]]);
  expect(m.parts[0].pos[0]).toBe(10);
  expect(m.parts[0].pos[2]).toBe(3);
  expect(m.parts[0].paint).toBeNull();
  expect(new Set(m.parts[1].paint)).toEqual(new Set([0, 1, 2, 3]));
  expect(openEdges(m.parts[1].tri)).toBe(0);
  expect(m.colors.slice(0, 4)).toEqual(['#ff0000', '#00ff00', '#0000ff', '#ffffff']);
  expect(m.notes).toHaveLength(1);
});

test('Prusa project: volumes and paint', () => {
  const m = readModel('p.3mf', pack({
    '3D/3dmodel.model': doc(`<object id="1">${mesh(2, (i) => (i === 3 ? 'slic3rpe:mmu_segmentation="8"' : ''))}</object>`, '<item objectid="1"/>'),
    'Metadata/Slic3r_PE_model.config': '<config><object id="1"><metadata type="object" key="extruder" value="3"/><volume firstid="0" lastid="11"><metadata type="volume" key="name" value="Teil"/><metadata type="volume" key="extruder" value="0"/></volume></object></config>',
    'Metadata/Slic3r_PE.config': '; extruder_colour = #112233;#445566;#778899\n',
  }));
  expect(m.parts[0].slot).toBe(3);
  expect(m.parts[0].paint![3]).toBe(2);
  expect(m.colors[1]).toBe('#445566');
});

test('standard 3mf colours become slots', () => {
  const m = readModel('c.3mf', simple(
    `<basematerials id="7"><base name="a" displaycolor="#AA0000"/><base name="b" displaycolor="#00BB00FF"/></basematerials><m:colorgroup id="8"><m:color color="#0000CC"/></m:colorgroup><object id="1" pid="7" pindex="0">${mesh(2, (i) => (i < 2 ? 'pid="7" p1="1"' : i < 4 ? 'pid="8" p1="0"' : ''))}</object>`,
    '<item objectid="1"/>'));
  const p = m.parts[0], col = (i: number) => m.colors[(p.paint![i] || p.slot) - 1];
  expect([col(0), col(2), col(5)]).toEqual(['#00bb00', '#0000cc', '#aa0000']);
});

const stl = (head: string) => {
  const c = cube(3), b = new Uint8Array(84 + 12 * 50), d = new DataView(b.buffer);
  b.set(strToU8(head));
  d.setUint32(80, 12, true);
  for (let i = 0; i < 36; i++) for (let k = 0; k < 3; k++) d.setFloat32(84 + Math.floor(i / 3) * 50 + 12 + (i % 3) * 12 + k * 4, c.pos[c.tri[i] * 3 + k], true);
  return b;
};

test('binary stl, even if its header says solid', () => {
  const p = readModel('Teil.STL', stl('solid foo')).parts[0];
  expect(p.name).toBe('Teil');
  expect(p.pos.length).toBe(24);
  expect(volume(p)).toBeCloseTo(27);
  expect(p.paint).toBeNull();
});

test('ascii stl', () => {
  const c = cube(3);
  let s = 'solid x\n';
  for (let i = 0; i < 12; i++) s += 'facet normal 0 0 0\nouter loop\n' + [0, 1, 2].map((k) => { const v = c.tri[i * 3 + k] * 3; return `vertex ${c.pos[v]} ${c.pos[v + 1].toExponential(3)} ${c.pos[v + 2]}\n`; }).join('') + 'endloop\nendfacet\n';
  expect(volume(readModel('x.stl', strToU8(s + 'endsolid x')).parts[0])).toBeCloseTo(27);
});

test('obj with quads, negative indices and materials', () => {
  const o = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1\nusemtl rot\nf 4 3 2 1\nf 5/1/1 6/2/2 7 8\nusemtl blau\nf 1 2 6 5\nf 2 3 7 6\nf -6 -5 -1 -2\nf 4 1 5 8\n';
  const p = readModel('w.obj', strToU8(o)).parts[0];
  expect(volume(p)).toBeCloseTo(1);
  expect(Array.from(p.paint!)).toEqual([1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2]);
});

test('unusable files give a readable error', () => {
  const bad: [string, Uint8Array][] = [
    ['a.3mf', strToU8('nope')], ['a.stl', strToU8('solid nix')], ['a.obj', strToU8('# leer')], ['a.gcode', strToU8('G1')],
    ['a.stl', stl('x').slice(0, 300)], ['a.3mf', pack({ 'foo.txt': 'x' })],
    ['a.3mf', simple(`<object id="1">${mesh(1)}</object>`, '<item objectid="1"/>').slice(0, 200)],
    ['a.3mf', simple('<object id="1"><components><component objectid="1"/></components></object>', '<item objectid="1"/>')],
    ['a.3mf', simple('<object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/></vertices><triangles><triangle v1="0" v2="5" v3="9"/></triangles></mesh></object>', '<item objectid="1"/>')],
  ];
  for (const [n, d] of bad) expect(() => readModel(n, d), n).toThrow(TeiloError);
});

test('slicer project whose colours are stored the standard way', () => {
  const m = readModel('c.3mf', pack({
    '3D/3dmodel.model': doc(`<m:colorgroup id="8"><m:color color="#FF0000"/><m:color color="#0000FE"/></m:colorgroup><object id="1" pid="8" pindex="0">${mesh(2, (i) => (i < 2 ? 'pid="8" p1="1"' : ''))}</object>`, '<item objectid="1"/>'),
    'Metadata/model_settings.config': '<config><object id="1"><metadata key="extruder" value="1"/></object></config>',
    'Metadata/project_settings.config': '{"filament_colour":["#FF0000","#00FF00","#0000FF"]}',
  }));
  expect(m.parts[0].slot).toBe(1);
  expect(Array.from(m.parts[0].paint!.slice(0, 3))).toEqual([3, 3, 0]); // nearest filament
});

test('colours behind multiproperties', () => {
  const m = readModel('c.3mf', simple(
    `<basematerials id="7"><base name="a" displaycolor="#AA0000"/></basematerials><m:colorgroup id="8"><m:color color="#0000CC"/><m:color color="#00CC00"/></m:colorgroup><m:multiproperties id="9" pids="7 8"><m:multi pindices="0 0"/><m:multi pindices="0 1"/></m:multiproperties><object id="1" pid="9" pindex="0">${mesh(2, (i) => (i < 2 ? 'pid="9" p1="1"' : ''))}</object>`,
    '<item objectid="1"/>'));
  const p = m.parts[0], col = (i: number) => m.colors[(p.paint![i] || p.slot) - 1];
  expect([col(0), col(5)]).toEqual(['#00cc00', '#0000cc']);
});

test('colour change by height is explained', () => {
  const m = readModel('h.3mf', pack({
    '3D/3dmodel.model': doc(`<object id="1">${mesh(2)}</object>`, '<item objectid="1"/>'),
    'Metadata/custom_gcode_per_layer.xml': '<custom_gcodes_per_layer><plate><layer top_z="1.2" type="2" extruder="2" color="#00FF00" extra="" gcode="tool_change"/></plate></custom_gcodes_per_layer>',
  }));
  expect(m.notes.join()).toMatch(/1,2 mm/);
});
