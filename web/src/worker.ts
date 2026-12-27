import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { strToU8, zipSync } from 'fflate';
import { readModel } from './core/read';
import { ColorOptions, cutPart, initSolid, Result, splitByColor } from './core/solid';
import { connect, Connected, ConnectOptions, mustTouch } from './core/connect';
import { splitPieces } from './core/pieces';
import { slotAreas } from './core/area';
import { Model, Part, TeiloError } from './core/types';
import { write3mf, writeStl } from './core/write';

export type Format = '3mf-together' | '3mf-separate' | 'stl';
export interface Ops {
  open(a: { name: string; data: Uint8Array }): Model;
  color(a: { parts: Part[]; options: ColorOptions; join: ConnectOptions | null }): Changes;
  cut(a: { parts: Part[]; normal: [number, number, number]; offset: number; join: ConnectOptions | null }): Changes;
  join(a: { parts: Part[]; options: ConnectOptions }): Changes;
  pieces(a: { parts: Part[] }): Changes;
  save(a: { title: string; parts: Part[]; format: Format }): { name: string; mime: string; data: Uint8Array };
}
/** Replacement parts by index of the input part. Parts that stay as they are have no entry. */
export interface Changes { replaced: { index: number; parts: Part[] }[]; /** new parts that replace nothing */ added?: Part[]; /** connectors placed */ placed?: number; notes: string[] }

const fileName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 80) || 'Modell';

const ops: { [K in keyof Ops]: Ops[K] } = {
  open: ({ name, data }) => readModel(name, data),
  color: ({ parts, options, join }) => joined(each(parts, (p) => (slotAreas(p).length > 1 ? splitByColor(p, options) : null), 'Diese Teile haben nur eine Farbe.'), join, 0),
  cut: ({ parts, normal, offset, join }) => {
    const l = Math.hypot(...normal);
    return joined(each(parts, (p) => {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < p.pos.length; i += 3) {
        const d = (p.pos[i] * normal[0] + p.pos[i + 1] * normal[1] + p.pos[i + 2] * normal[2]) / l;
        lo = Math.min(lo, d); hi = Math.max(hi, d);
      }
      return offset > lo + 1e-4 && offset < hi - 1e-4 ? cutPart(p, normal, offset) : null;
    }, 'Die Ebene trifft kein Teil. Verschiebe sie, bis sie durch das Modell geht.'), join);
  },
  join: ({ parts, options }) => {
    const r = mustTouch(connect(parts, options));
    return { replaced: r.parts.flatMap((p, index) => (p === parts[index] ? [] : [{ index, parts: [p] }])), added: r.dowels, placed: r.placed, notes: r.notes };
  },
  pieces: ({ parts }) => {
    if (parts.length === 1) return { replaced: [{ index: 0, parts: splitPieces(parts[0]).parts }], notes: [] };
    return each(parts, (p) => { try { return splitPieces(p); } catch (e) { if (e instanceof TeiloError) return null; throw e; } }, 'Alle Teile bestehen schon aus einem einzigen Stück.');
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

/** Adds connectors between the pieces each part was split into. The split stands even if that fails. */
function joined(c: Changes, options: ConnectOptions | null, hub?: number): Changes {
  if (!options) return c;
  const out: Changes = { replaced: [], added: [], placed: 0, notes: [...c.notes] };
  for (const r of c.replaced) {
    let k: Connected;
    try { k = connect(r.parts, options, hub); } catch (e) {
      if (!(e instanceof TeiloError)) throw e;
      out.replaced.push(r); out.notes.push('Verbinder ließen sich hier nicht setzen.');
      continue;
    }
    out.replaced.push({ index: r.index, parts: k.parts });
    out.added!.push(...k.dowels); out.placed! += k.placed; out.notes.push(...k.notes);
  }
  out.added!.forEach((d, i) => { d.name = `Dübel ${i + 1}`; });
  out.notes = [...new Set(out.notes)];
  return out;
}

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
