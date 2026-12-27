import { strFromU8, unzipSync } from 'fflate';
import { checkMesh, compact, flip, weld } from './mesh';
import { conform } from './paint';
import { DEFAULT_COLORS, MAX_SLOT, Model, Part, TeiloError } from './types';
import { Attrs, scanXml, unescapeXml } from './xml';

const MAX_BYTES = 700e6;
const MAX_TRIANGLES = 6e6;
const UNIT: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

type Mat = number[]; // 3MF order: rows of a 4x3 matrix applied to row vectors
const ID: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

interface Obj {
  id: string; name: string; type: string; pid?: string; pindex: number;
  pos: number[]; tri: number[]; codes: (string | undefined)[]; colors: (string | undefined)[];
  painted: boolean; colored: boolean;
  components: { path: string; id: string; mat: Mat }[];
}
interface Doc { objects: Map<string, Obj>; items: { path: string; id: string; mat: Mat }[]; palettes: Map<string, (string | undefined)[]>; textured: boolean; scale: number }
interface Volume { name?: string; extruder?: number; skip: boolean; first: number; last: number }
interface Settings { name?: string; extruder?: number; parts: Map<string, Volume>; volumes: Volume[] }

const hex = (s: string | undefined) => {
  const m = /^#?([0-9a-f]{6})/i.exec((s ?? '').trim());
  return m ? '#' + m[1].toLowerCase() : undefined;
};
const mat = (s?: string): Mat => {
  if (!s) return ID;
  const m = s.trim().split(/\s+/).map(Number);
  if (m.length !== 12 || m.some((x) => !Number.isFinite(x))) throw new TeiloError('Die 3MF-Datei enthält eine ungültige Platzierung.');
  return m;
};
const mul = (a: Mat, b: Mat): Mat => {
  const r: Mat = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++)
    r.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j] + (i === 3 ? b[9 + j] : 0));
  return r;
};
const slotOf = (v: string | undefined) => { const n = parseInt(v ?? '', 10); return n >= 1 && n <= MAX_SLOT ? n : undefined; };
const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();

function parseModel(xml: string): Doc {
  const d: Doc = { objects: new Map(), items: [], palettes: new Map(), textured: false, scale: 1 };
  let o: Obj | undefined, palette: (string | undefined)[] | undefined, layers: (string | undefined)[][] = [];
  scanXml(xml, (name, a) => {
    switch (name) {
      case 'vertex':
        o?.pos.push(+a.x, +a.y, +a.z);
        break;
      case 'triangle': {
        if (!o) break;
        o.tri.push(+a.v1, +a.v2, +a.v3);
        const code = a.paint_color ?? a.mmu_segmentation;
        if (code) o.painted = true;
        o.codes.push(code || undefined);
        const c = a.p1 !== undefined ? d.palettes.get(a.pid ?? o.pid ?? '')?.[+a.p1] : undefined;
        if (c) o.colored = true;
        o.colors.push(c);
        break;
      }
      case 'model': d.scale = UNIT[a.unit ?? 'millimeter'] ?? 1; break;
      case 'object':
        o = { id: a.id, name: unescapeXml(a.name ?? ''), type: a.type ?? 'model', pid: a.pid, pindex: +(a.pindex ?? 0), pos: [], tri: [], codes: [], colors: [], painted: false, colored: false, components: [] };
        d.objects.set(a.id, o);
        break;
      case 'component': o?.components.push({ path: a.path ?? '', id: a.objectid, mat: mat(a.transform) }); break;
      case 'item': if (a.printable !== '0') d.items.push({ path: a.path ?? '', id: a.objectid, mat: mat(a.transform) }); break;
      case 'basematerials': case 'colorgroup': d.palettes.set(a.id, (palette = [])); break;
      case 'texture2dgroup': d.textured = true; break;
      // Several properties per corner: the last one that is a colour wins, as it lies on top.
      case 'multiproperties':
        layers = (a.pids ?? '').trim().split(/\s+/).map((id) => d.palettes.get(id) ?? []);
        d.palettes.set(a.id, (palette = []));
        break;
      case 'multi': {
        const at = (a.pindices ?? '').trim().split(/\s+/);
        palette?.push(layers.map((l, i) => l[+(at[i] || 0)]).filter((c) => c).pop());
        break;
      }
      case 'base': palette?.push(hex(a.displaycolor) ?? '#cccccc'); break;
      case 'color': palette?.push(hex(a.color) ?? '#cccccc'); break;
    }
  }, (name) => {
    if (name === 'object') o = undefined;
    if (name === 'basematerials' || name === 'colorgroup' || name === 'multiproperties') palette = undefined;
  });
  return d;
}

function parseSettings(xml: string): Map<string, Settings> {
  const out = new Map<string, Settings>();
  let s: Settings | undefined, v: Volume | undefined;
  const meta = (a: Attrs) => {
    const t = v ?? s;
    if (!t) return;
    if (a.key === 'name') t.name = unescapeXml(a.value ?? '');
    if (a.key === 'extruder') t.extruder = slotOf(a.value);
    if (v && ((a.key === 'modifier' && a.value === '1') || (a.key === 'volume_type' && a.value !== 'ModelPart'))) v.skip = true;
  };
  scanXml(xml, (name, a) => {
    if (name === 'object') out.set(a.id, (s = { parts: new Map(), volumes: [] }));
    else if (name === 'part' && s) s.parts.set(a.id, (v = { skip: !!a.subtype && a.subtype !== 'normal_part', first: 0, last: 0 }));
    else if (name === 'volume' && s) s.volumes.push((v = { skip: false, first: +a.firstid, last: +a.lastid }));
    else if (name === 'metadata') meta(a);
  }, (name) => {
    if (name === 'part' || name === 'volume') v = undefined;
    if (name === 'object') s = undefined;
  });
  return out;
}

export function read3mf(name: string, data: Uint8Array): Model {
  let total = 0;
  let zip: Record<string, Uint8Array>;
  try {
    zip = unzipSync(data, {
      filter: (f) => {
        if (!/\.(model|config|rels)$|custom_gcode_per_layer\.xml$/i.test(f.name)) return false;
        total += f.originalSize;
        if (total > MAX_BYTES) throw new TeiloError('Diese Datei ist zu groß für das Handy.');
        return true;
      },
    });
  } catch (e) {
    if (e instanceof TeiloError) throw e;
    throw new TeiloError('Die 3MF-Datei ist beschädigt oder unvollständig.');
  }
  const files = new Map(Object.entries(zip).map(([k, v]) => [norm(k), v]));
  const text = (p: string) => { const f = files.get(norm(p)); return f && strFromU8(f); };

  let root = '3d/3dmodel.model';
  scanXml(text('_rels/.rels') ?? '', (n, a) => { if (n === 'Relationship' && /3dmodel$/i.test(a.Type ?? '') && a.Target) root = norm(a.Target); }, () => {});
  if (!files.has(root)) throw new TeiloError('In dieser 3MF-Datei steckt kein 3D-Modell.');

  const docs = new Map<string, Doc>();
  const load = (path: string): Doc => {
    let d = docs.get(path);
    if (!d) {
      const xml = text(path);
      if (xml === undefined) throw new TeiloError('Der 3MF-Datei fehlt ein Teil des Modells.');
      docs.set(path, (d = parseModel(xml)));
      files.delete(path);
    }
    return d;
  };

  const bambu = text('Metadata/model_settings.config'), prusa = text('Metadata/Slic3r_PE_model.config');
  const settings = parseSettings(bambu ?? prusa ?? '');
  const notes: string[] = [];
  const colors = readColors(text('Metadata/project_settings.config'), text('Metadata/Slic3r_PE.config'));
  const main = load(root);
  const filaments = colors.length;

  // Standard 3MF colours: use the filament that looks the same, otherwise the next free slot.
  const slots = new Map<string, number>();
  const slotForColor = (c: string) => {
    let s = slots.get(c);
    if (!s) {
      const like = filaments ? nearest(c, colors.slice(0, filaments), 40) : 0;
      if (like) s = like;
      else if (colors.length < MAX_SLOT) s = colors.push(c);
      else {
        s = nearest(c, colors);
        if (!notes.includes(MANY)) notes.push(MANY);
      }
      slots.set(c, s);
    }
    return s;
  };

  const parts: Part[] = [];
  let triangles = 0, skipped = 0;
  const emit = (o: Obj, m: Mat, scale: number, d: Doc, label: string, slot: number | undefined, first = 0, last = o.tri.length / 3 - 1) => {
    if (o.tri.length === 0 || last < first) return;
    triangles += last - first + 1;
    if (triangles > MAX_TRIANGLES) throw new TeiloError('Dieses Modell ist zu groß für das Handy.');
    const pos = new Float32Array(o.pos.length);
    for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++)
      pos[i + k] = (o.pos[i] * m[k] + o.pos[i + 1] * m[3 + k] + o.pos[i + 2] * m[6 + k] + m[9 + k]) * scale;
    const tri = new Uint32Array(o.tri.slice(first * 3, (last + 1) * 3));
    checkMesh(pos, tri);
    const w = compact(...(Object.values(weld(pos, tri)) as [Float32Array, Uint32Array]));
    let paint: Uint8Array | null = null, mesh = w;
    if (o.painted) {
      const c = conform(w.pos, w.tri, o.codes.slice(first, last + 1));
      mesh = c; paint = c.paint;
    } else {
      const own = o.pid !== undefined ? d.palettes.get(o.pid)?.[o.pindex] : undefined;
      if (own && (slot === undefined || o.colored)) slot = slotForColor(own);
      if (o.colored) paint = Uint8Array.from(o.colors.slice(first, last + 1), (c) => (c ? slotForColor(c) : 0));
    }
    const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    // One colour all over is the part's colour, not paint.
    if (paint) {
      const first = paint[0] || (slot ?? 1);
      if (paint.every((x) => (x || (slot ?? 1)) === first)) { slot = first; paint = null; }
    }
    const id = parts.length + 1;
    parts.push({ id, name: label || `Teil ${id}`, slot: slot ?? 1, visible: true, pos: mesh.pos, tri: det < 0 ? flip(mesh.tri) : mesh.tri, paint });
  };

  const visit = (path: string, id: string, m: Mat, top: Settings | undefined, depth: number, name: string) => {
    if (depth > 16) throw new TeiloError('Die 3MF-Datei ist fehlerhaft: Teile verweisen im Kreis aufeinander.');
    const d = load(path), o = d.objects.get(id);
    if (!o) throw new TeiloError('Der 3MF-Datei fehlt ein Teil des Modells.');
    if (o.type === 'support' || o.type === 'other') return;
    const cfg = top?.parts.get(id);
    if (cfg?.skip) { skipped++; return; }
    const label = cfg?.name || o.name || name;
    if (top?.volumes.length && o.tri.length) {
      for (const v of top.volumes) {
        if (v.skip) skipped++;
        else emit(o, m, d.scale, d, v.name || label, v.extruder ?? top.extruder, Math.max(0, v.first), Math.min(o.tri.length / 3 - 1, v.last));
      }
    } else emit(o, m, d.scale, d, label, cfg?.extruder ?? top?.extruder);
    for (const c of o.components) visit(c.path ? norm(c.path) : path, c.id, mul(c.mat, m), top, depth + 1, label);
  };
  for (const it of main.items) {
    const s = settings.get(it.id);
    visit(it.path ? norm(it.path) : root, it.id, it.mat, s, 0, s?.name ?? '');
  }
  if (!parts.length) throw new TeiloError('In dieser 3MF-Datei steckt kein druckbares Teil.');
  if (parts.length === 1 && /^Teil \d+$/.test(parts[0].name)) parts[0].name = name;
  const changes = colourChanges(text('Metadata/custom_gcode_per_layer.xml'));
  if (changes.length) notes.push(`Diese Datei wechselt die Farbe nach Höhe, bei ${changes.join(', ')}. Teile sie dort mit „Schneiden“, waagerecht.`);
  if ([...docs.values()].some((d) => d.textured)) notes.push('Die Farben stecken in einem Bild auf der Oberfläche. Das kann Teilo nicht lesen. Male sie mit „Bemalen“ auf.');
  if (skipped) notes.push('Modifikatoren, Negativ-Teile und Stützen aus der Datei wurden weggelassen.');
  return { parts, colors: DEFAULT_COLORS.map((c, i) => colors[i] ?? c), notes };
}

const MANY = 'Das Modell hat mehr als 16 Farben. Ähnliche Farben wurden zusammengelegt.';

/** Heights at which the slicer switches filament. */
function colourChanges(xml?: string): string[] {
  const at = new Set<number>();
  scanXml(xml ?? '', (n, a) => {
    if (n === 'layer' && (a.type === '0' || a.type === '2' || a.gcode === 'tool_change') && +a.top_z > 0) at.add(Math.round(+a.top_z * 100) / 100);
  }, () => {});
  const l = [...at].sort((x, y) => x - y).map((z) => `${String(z).replace('.', ',')} mm`);
  return l.length > 5 ? [...l.slice(0, 5), 'weiteren Höhen'] : l;
}

function readColors(project?: string, prusa?: string): string[] {
  try {
    const c = JSON.parse(project ?? '{}').filament_colour;
    if (Array.isArray(c)) return c.slice(0, MAX_SLOT).map((x, i) => hex(String(x)) ?? DEFAULT_COLORS[i]);
  } catch { /* unreadable settings only cost us the preview colours */ }
  const m = /^; (?:extruder|filament)_colour = (.*)$/m.exec(prusa ?? '');
  return m ? m[1].split(';').slice(0, MAX_SLOT).map((x, i) => hex(x) ?? DEFAULT_COLORS[i]) : [];
}

/** Slot of the most similar colour, 0 if none is within `limit`. */
function nearest(c: string, list: string[], limit = Infinity): number {
  const rgb = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  const a = rgb(c);
  let best = -1, dist = limit ** 2;
  list.forEach((x, i) => {
    const d = rgb(x).reduce((s, v, k) => s + (v - a[k]) ** 2, 0);
    if (d < dist) { dist = d; best = i; }
  });
  return best + 1;
}
