import { strFromU8 } from 'fflate';
import { checkMesh, weld } from './mesh';
import { read3mf } from './read3mf';
import { DEFAULT_COLORS, MAX_SLOT, Model, TeiloError } from './types';

export function readModel(fileName: string, data: Uint8Array): Model {
  const name = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '') || 'Modell';
  const ext = /\.([^.]+)$/.exec(fileName)?.[1].toLowerCase();
  // Files shared from other apps often lose their extension, so look at the content too.
  if (ext === '3mf' || (data[0] === 0x50 && data[1] === 0x4b)) return read3mf(name, data);
  if (ext === 'stl') return single(name, readStl(data), null);
  if (ext === 'obj') return readObj(name, data);
  throw new TeiloError('Teilo öffnet nur Dateien mit der Endung 3MF, STL oder OBJ.');
}

function single(name: string, pos: Float32Array, paint: Uint8Array | null, tri?: Uint32Array, notes: string[] = []): Model {
  const t = tri ?? Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
  if (!t.length) throw new TeiloError('In dieser Datei steckt kein 3D-Modell.');
  checkMesh(pos, t);
  return { parts: [{ id: 1, name, slot: 1, visible: true, ...weld(pos, t), paint }], colors: [...DEFAULT_COLORS], notes };
}

function readStl(data: Uint8Array): Float32Array {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const n = data.length >= 84 ? view.getUint32(80, true) : 0;
  if (n > 0 && data.length >= 84 + n * 50) {
    const pos = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) pos[i * 9 + k] = view.getFloat32(84 + i * 50 + 12 + k * 4, true);
    return pos;
  }
  const s = strFromU8(data);
  if (!/^\s*solid/i.test(s) || !s.includes('facet')) throw new TeiloError('Die STL-Datei ist beschädigt oder unvollständig.');
  const out: number[] = [];
  const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi;
  for (let m; (m = re.exec(s)); ) out.push(+m[1], +m[2], +m[3]);
  if (!out.length || out.length % 9) throw new TeiloError('Die STL-Datei ist beschädigt oder unvollständig.');
  return new Float32Array(out);
}

function readObj(name: string, data: Uint8Array): Model {
  const pos: number[] = [], tri: number[] = [], paint: number[] = [];
  const slots = new Map<string, number>();
  let slot = 0;
  for (const raw of strFromU8(data).replace(/\\\r?\n/g, ' ').split('\n')) {
    const w = raw.trim().split(/\s+/);
    if (w[0] === 'v') pos.push(+w[1], +w[2], +w[3]);
    else if (w[0] === 'usemtl') {
      const key = w.slice(1).join(' ');
      if (!slots.has(key)) slots.set(key, Math.min(slots.size + 1, MAX_SLOT));
      slot = slots.get(key)!;
    } else if (w[0] === 'f') {
      const f = w.slice(1).map((x) => { const i = parseInt(x, 10); return i < 0 ? pos.length / 3 + i : i - 1; });
      if (f.some((i) => !(i >= 0))) throw new TeiloError('Die OBJ-Datei ist beschädigt.');
      for (let i = 2; i < f.length; i++) { tri.push(f[0], f[i - 1], f[i]); paint.push(slot); }
    }
  }
  const notes = slots.size > MAX_SLOT ? ['Das Modell hat mehr als 16 Materialien. Die übrigen wurden zusammengelegt.'] : [];
  return single(name, new Float32Array(pos), slots.size > 1 ? new Uint8Array(paint) : null, new Uint32Array(tri), notes);
}
