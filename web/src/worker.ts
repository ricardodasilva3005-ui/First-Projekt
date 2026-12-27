import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { strToU8, zipSync } from 'fflate';
import { readModel } from './core/read';
import { ColorOptions, cutPart, initSolid, Result, splitByColor } from './core/solid';
import { slotAreas } from './core/area';
import { Model, Part, TeiloError } from './core/types';
import { write3mf, writeStl } from './core/write';

export type Format = '3mf-together' | '3mf-separate' | 'stl';
export interface Ops {
  open(a: { name: string; data: Uint8Array }): Model;
  color(a: { parts: Part[]; options: ColorOptions }): Changes;
  cut(a: { parts: Part[]; normal: [number, number, number]; offset: number }): Changes;
  save(a: { title: string; parts: Part[]; format: Format }): { name: string; mime: string; data: Uint8Array };
}
/** Replacement parts by index of the input part. Parts that stay as they are have no entry. */
export interface Changes { replaced: { index: number; parts: Part[] }[]; notes: string[] }

const fileName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 80) || 'Modell';

const ops: { [K in keyof Ops]: Ops[K] } = {
  open: ({ name, data }) => readModel(name, data),
  color: ({ parts, options }) => each(parts, (p) => (slotAreas(p).length > 1 ? splitByColor(p, options) : null), 'Diese Teile haben nur eine Farbe.'),
  cut: ({ parts, normal, offset }) => {
    const l = Math.hypot(...normal);
    return each(parts, (p) => {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < p.pos.length; i += 3) {
        const d = (p.pos[i] * normal[0] + p.pos[i + 1] * normal[1] + p.pos[i + 2] * normal[2]) / l;
        lo = Math.min(lo, d); hi = Math.max(hi, d);
      }
      return offset > lo + 1e-4 && offset < hi - 1e-4 ? cutPart(p, normal, offset) : null;
    }, 'Die Ebene trifft kein Teil. Verschiebe sie, bis sie durch das Modell geht.');
  },
  save: ({ title, parts, format }) => {
    const t = fileName(title);
    if (format !== 'stl') return { name: `${t}.3mf`, mime: 'model/3mf', data: write3mf(title, parts, format === '3mf-separate') };
    if (parts.length === 1) return { name: `${fileName(parts[0].name)}.stl`, mime: 'model/stl', data: writeStl(parts[0]) };
    const files: Record<string, Uint8Array> = {};
    parts.forEach((p, i) => { files[`${i + 1} ${fileName(p.name)}.stl`] = writeStl(p); });
    files['Info.txt'] = strToU8('Gespeichert mit Teilo. STL-Dateien enthalten keine Farben.\n');
    return { name: `${t} STL.zip`, mime: 'application/zip', data: zipSync(files, { level: 4 }) };
  },
};

function each(parts: Part[], f: (p: Part) => Result | null, none: string): Changes {
  const out: Changes = { replaced: [], notes: [] };
  parts.forEach((p, index) => {
    const r = f(p);
    if (r) { out.replaced.push({ index, parts: r.parts }); out.notes.push(...r.notes); }
  });
  if (!out.replaced.length) throw new TeiloError(none);
  return out;
}

self.onmessage = async (e: MessageEvent<{ op: keyof Ops; args: never }>) => {
  try {
    await initSolid(wasmUrl);
    self.postMessage({ ok: ops[e.data.op](e.data.args) });
  } catch (err) {
    console.error(err);
    const memory = err instanceof RangeError || /memory|alloc/i.test(String(err));
    self.postMessage({
      error: err instanceof TeiloError ? err.message
        : memory ? 'Der Speicher des Handys reicht für dieses Modell nicht aus.'
        : 'Das hat nicht geklappt. Dein Modell ist unverändert.',
    });
  }
};
