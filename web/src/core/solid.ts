import Module, { Manifold, ManifoldToplevel } from 'manifold-3d';
import { compact, flip, Mesh, weld } from './mesh';
import { Part, TeiloError } from './types';

let wasm: ManifoldToplevel;

export async function initSolid(wasmUrl?: string): Promise<void> {
  if (wasm) return;
  const m = await Module(wasmUrl ? { locateFile: () => wasmUrl } : undefined);
  m.setup();
  wasm = m;
}

export interface Result { parts: Part[]; notes: string[] }
export interface ColorOptions { /** 0 = colour with the largest area */ base: number; depth: number; clearance: number }

interface Body { solid: Manifold; pos: Float32Array; tri: Uint32Array; paint: Uint8Array | null; id: number; repaired: boolean }

const LEAKY = 'hat Löcher, die sich nicht automatisch schließen lassen. Bitte repariere das Modell zuerst im Slicer.';

// ---------- closed bodies ----------

/** Directed edges that lack an opposite partner. */
function openEdges(tri: Uint32Array): [number, number][] {
  const K = 67108864;
  const fwd = new Float64Array(tri.length), rev = new Float64Array(tri.length);
  for (let i = 0; i < tri.length; i++) {
    const a = tri[i], b = tri[i % 3 === 2 ? i - 2 : i + 1];
    fwd[i] = a * K + b;
    rev[i] = b * K + a;
  }
  fwd.sort(); rev.sort();
  const out: [number, number][] = [];
  let i = 0, j = 0;
  while (i < fwd.length) {
    if (j >= rev.length || fwd[i] < rev[j]) { out.push([Math.floor(fwd[i] / K), fwd[i] % K]); i++; }
    else if (fwd[i] > rev[j]) j++;
    else { i++; j++; }
  }
  return out;
}

function filterFaces(m: Mesh, paint: Uint8Array | null, keep: (i: number, a: number, b: number, c: number) => boolean) {
  const t: number[] = [], p: number[] = [];
  for (let i = 0; i < m.tri.length; i += 3) {
    if (!keep(i / 3, m.tri[i], m.tri[i + 1], m.tri[i + 2])) continue;
    t.push(m.tri[i], m.tri[i + 1], m.tri[i + 2]);
    if (paint) p.push(paint[i / 3]);
  }
  return { mesh: { pos: m.pos, tri: new Uint32Array(t) }, paint: paint && new Uint8Array(p) };
}

function snap(pos: Float32Array, step: number): Float32Array {
  return pos.map((x) => Math.round(x / step) * step);
}

/** Makes neighbouring faces agree on what is outside. */
function orient(tri: Uint32Array): Uint32Array {
  const t = tri.slice(), n = t.length / 3;
  const edges = new Map<number, number[]>();
  const key = (a: number, b: number) => Math.min(a, b) * 67108864 + Math.max(a, b);
  for (let i = 0; i < t.length; i++) {
    const k = key(t[i], t[i % 3 === 2 ? i - 2 : i + 1]);
    const l = edges.get(k);
    if (l) l.push(Math.floor(i / 3)); else edges.set(k, [Math.floor(i / 3)]);
  }
  const seen = new Uint8Array(n);
  const has = (f: number, a: number, b: number) => [0, 1, 2].some((k) => t[f * 3 + k] === a && t[f * 3 + ((k + 1) % 3)] === b);
  for (let s = 0; s < n; s++) {
    if (seen[s]) continue;
    seen[s] = 1;
    const stack = [s];
    while (stack.length) {
      const f = stack.pop()!;
      for (let k = 0; k < 3; k++) {
        const a = t[f * 3 + k], b = t[f * 3 + ((k + 1) % 3)], l = edges.get(key(a, b))!;
        if (l.length !== 2) continue;
        const g = l[0] === f ? l[1] : l[0];
        if (seen[g]) continue;
        seen[g] = 1;
        if (has(g, a, b)) [t[g * 3 + 1], t[g * 3 + 2]] = [t[g * 3 + 2], t[g * 3 + 1]];
        stack.push(g);
      }
    }
  }
  return t;
}

function fillHoles(m: Mesh, open: [number, number][]): Uint32Array | null {
  const next = new Map<number, number[]>();
  for (const [a, b] of open) { const l = next.get(b); if (l) l.push(a); else next.set(b, [a]); }
  const add: number[] = [];
  for (const start of [...next.keys()]) while (next.get(start)?.length) {
    const loop = [start];
    for (let v = next.get(start)!.pop(); v !== start; v = next.get(v)?.pop()) {
      if (v === undefined) return null;
      loop.push(v);
    }
    if (loop.length < 3) continue;
    add.push(...triangulateLoop(m.pos, loop));
  }
  const t = new Uint32Array(m.tri.length + add.length);
  t.set(m.tri); t.set(add, m.tri.length);
  return t;
}

function triangulateLoop(pos: Float32Array, loop: number[]): number[] {
  if (loop.length === 3) return loop;
  const n = [0, 0, 0]; // Newell normal
  loop.forEach((v, i) => {
    const w = loop[(i + 1) % loop.length];
    for (let k = 0; k < 3; k++) {
      const a = (k + 1) % 3, b = (k + 2) % 3;
      n[k] += (pos[v * 3 + a] - pos[w * 3 + a]) * (pos[v * 3 + b] + pos[w * 3 + b]);
    }
  });
  const ax = n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs)));
  let [u, v] = [(ax + 1) % 3, (ax + 2) % 3];
  if (n[ax] < 0) [u, v] = [v, u];
  try {
    const t = wasm.triangulate([loop.map((i) => [pos[i * 3 + u], pos[i * 3 + v]] as [number, number])]);
    if (t.length === loop.length - 2) return t.flatMap((x) => [loop[x[0]], loop[x[1]], loop[x[2]]]);
  } catch { /* fall through to a fan */ }
  const out: number[] = [];
  for (let i = 2; i < loop.length; i++) out.push(loop[0], loop[i - 1], loop[i]);
  return out;
}

function toBody(part: Part): Body {
  const usable = (_: number, a: number, b: number, c: number) => a !== b && b !== c && c !== a;
  let { mesh, paint }: { mesh: Mesh; paint: Uint8Array | null } = filterFaces(weld(part.pos, part.tri), part.paint, usable);
  let open = openEdges(mesh.tri), repaired = false;
  if (open.length) {
    repaired = true;
    let size = 0;
    for (const x of mesh.pos) size = Math.max(size, Math.abs(x));
    ({ mesh, paint } = filterFaces(weld(snap(mesh.pos, Math.max(1e-4, size * 1e-6)), mesh.tri), paint, usable));
    const seen = new Set<string>();
    ({ mesh, paint } = filterFaces(mesh, paint, (_, a, b, c) => {
      const k = [a, b, c].sort((x, y) => x - y).join();
      return !seen.has(k) && !!seen.add(k);
    }));
    mesh = { pos: mesh.pos, tri: orient(mesh.tri) };
    open = openEdges(mesh.tri);
    if (open.length) {
      const filled = fillHoles(mesh, open);
      if (!filled || openEdges(filled).length) throw new TeiloError(`„${part.name}“ ${LEAKY}`);
      if (paint) { const p = new Uint8Array(filled.length / 3); p.set(paint); paint = p; }
      mesh = { pos: mesh.pos, tri: filled };
    }
  }
  if (!mesh.tri.length) throw new TeiloError(`„${part.name}“ ist flach und hat kein Volumen.`);
  mesh = compact(mesh.pos, mesh.tri);
  const id = wasm.Manifold.reserveIDs(1);
  let solid = build(mesh, id, part.name);
  if (solid.volume() < 0) {
    solid.delete();
    mesh = { pos: mesh.pos, tri: flip(mesh.tri) };
    solid = build(mesh, id, part.name);
  }
  if (solid.isEmpty() || !(solid.volume() > 1e-9)) { solid.delete(); throw new TeiloError(`„${part.name}“ ist flach und hat kein Volumen.`); }
  return { solid, ...mesh, paint, id, repaired };
}

function build(m: Mesh, id: number, name: string): Manifold {
  try {
    const s = new wasm.Manifold(new wasm.Mesh({
      numProp: 3, vertProperties: m.pos, triVerts: m.tri,
      runIndex: new Uint32Array([0, m.tri.length]), runOriginalID: new Uint32Array([id]),
      faceID: Uint32Array.from({ length: m.tri.length / 3 }, (_, i) => i),
    }));
    if (s.status() === 'NoError') return s;
    s.delete();
  } catch { /* reported below */ }
  throw new TeiloError(`„${name}“ ${LEAKY}`);
}

/** source: body whose paint is carried over by face id */
function toPart(solid: Manifold, from: Part, name: string, slot: number, source?: Body): Part {
  const m = solid.getMesh();
  const map = Uint32Array.from({ length: m.vertProperties.length / m.numProp }, (_, i) => i);
  m.mergeFromVert?.forEach((v, i) => { map[v] = m.mergeToVert[i]; });
  const tri = m.triVerts.map((v) => map[v]);
  let paint: Uint8Array | null = null;
  if (source?.paint) {
    paint = new Uint8Array(tri.length / 3);
    for (let r = 0; r < m.runOriginalID.length; r++) if (m.runOriginalID[r] === source.id)
      for (let t = m.runIndex[r] / 3; t < m.runIndex[r + 1] / 3; t++) paint[t] = source.paint[m.faceID[t]];
    if (!paint.some((x) => x !== 0 && x !== slot)) paint = null;
  }
  return { id: 0, name, slot, visible: from.visible, ...compact(m.vertProperties, tri), paint };
}

const repairNote = (b: Body, p: Part) => (b.repaired ? [`„${p.name}“ war nicht ganz geschlossen und wurde repariert. Bitte sieh dir das Ergebnis an.`] : []);

// ---------- straight cut ----------

export function cutPart(part: Part, normal: [number, number, number], offset: number): Result {
  const l = Math.hypot(...normal);
  const body = toBody(part);
  const halves = body.solid.splitByPlane([normal[0] / l, normal[1] / l, normal[2] / l], offset);
  try {
    if (halves.some((h) => h.isEmpty() || h.volume() < 1e-6)) throw new TeiloError(`Die Ebene trifft „${part.name}“ nicht.`);
    return { parts: halves.map((h, i) => toPart(h, part, `${part.name} ${'AB'[i]}`, part.slot, body)), notes: repairNote(body, part) };
  } finally {
    halves.forEach((h) => h.delete());
    body.solid.delete();
  }
}

// ---------- split by colour ----------

export function slotAreas(part: Part): { slot: number; area: number }[] {
  const sum = new Map<number, number>();
  for (let i = 0; i < part.tri.length; i += 3) {
    const n = faceNormal(part.pos, part.tri, i), s = part.paint?.[i / 3] || part.slot;
    sum.set(s, (sum.get(s) ?? 0) + Math.hypot(...n) / 2);
  }
  return [...sum].map(([slot, area]) => ({ slot, area })).sort((a, b) => b.area - a.area);
}

function faceNormal(pos: Float32Array, tri: Uint32Array, i: number): [number, number, number] {
  const a = tri[i] * 3, b = tri[i + 1] * 3, c = tri[i + 2] * 3;
  const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
  const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

/**
 * Paint has no thickness, so each colour becomes a layer: the painted surface plus a copy
 * moved inwards. Both sides of a colour border move identically, so neighbouring layers
 * share their walls and end exactly where the paint ends.
 */
export function splitByColor(part: Part, opt: ColorOptions): Result {
  if (slotAreas(part).length < 2) throw new TeiloError(`„${part.name}“ hat nur eine Farbe.`);
  const body = toBody(part);
  const trash: Manifold[] = [body.solid];
  const own = <T extends Manifold>(m: T) => { trash.push(m); return m; };
  try {
    const count = body.tri.length / 3;
    const slot = Uint8Array.from({ length: count }, (_, i) => body.paint?.[i] || part.slot);
    const areas = slotAreas({ ...part, pos: body.pos, tri: body.tri, paint: slot });
    const base = areas.some((a) => a.slot === opt.base) ? opt.base : areas[0].slot;
    const inward = inwardMoves(body, slot, base, opt.depth);
    const total = body.solid.volume();

    const notes = repairNote(body, part);
    for (let shrink = 1; shrink > 0.1; shrink /= 2) {
      const r = carve(shrink);
      if (r) {
        if (shrink < 1) notes.push('An engen Stellen wurde die Farbtiefe verkleinert, damit alle Teile sauber bleiben.');
        return { parts: r, notes };
      }
    }
    throw new TeiloError(`„${part.name}“ lässt sich mit dieser Farbtiefe nicht sauber teilen. Bitte wähle eine kleinere Tiefe.`);

    function carve(shrink: number): Part[] | null {
      let rest = body.solid, volume = 0;
      const out: Part[] = [];
      for (const { slot: s } of areas) {
        if (s === base) continue;
        const faces: number[] = [];
        for (let i = 0; i < count; i++) if (slot[i] === s) faces.push(i);
        const layer = buildLayer(body, faces, inward, shrink);
        const solid = own(new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: layer.pos, triVerts: layer.tri })));
        if (solid.status() !== 'NoError') return null;
        // split() yields both sides in one pass; a widened pocket needs its own subtraction.
        const [piece, remaining] = opt.clearance > 0
          ? [own(rest.intersect(solid)), own(rest.subtract(own(widen(solid, layer, opt.clearance))))]
          : rest.split(solid).map(own);
        if (piece.isEmpty()) return null;
        volume += piece.volume();
        out.push(toPart(piece, part, `${part.name} Farbe ${s}`, s));
        rest = remaining;
      }
      if (rest.isEmpty()) return null;
      const all = volume + rest.volume();
      if (opt.clearance > 0 ? all > total * 1.001 : Math.abs(all - total) > total * 0.001) return null;
      return [toPart(rest, part, part.name, base), ...out];
    }
  } finally {
    trash.forEach((m) => m.delete());
  }
}

/** Per vertex: vector to the inner side of a colour layer. */
function inwardMoves(body: Body, slot: Uint8Array, base: number, depth: number): Float64Array {
  const { pos, tri } = body, n = pos.length / 3;
  const normal = new Float64Array(n * 3), used = new Uint8Array(n);
  const unit: Float64Array = new Float64Array(tri.length);
  for (let i = 0; i < tri.length; i += 3) {
    const f = faceNormal(pos, tri, i), l = Math.hypot(...f) || 1;
    for (let k = 0; k < 3; k++) unit[i + k] = f[k] / l;
    for (let k = 0; k < 3; k++) {
      const v = tri[i + k], a = tri[i + ((k + 1) % 3)], b = tri[i + ((k + 2) % 3)];
      let d = 0, la = 0, lb = 0;
      for (let c = 0; c < 3; c++) { const x = pos[a * 3 + c] - pos[v * 3 + c], y = pos[b * 3 + c] - pos[v * 3 + c]; d += x * y; la += x * x; lb += y * y; }
      const angle = Math.acos(Math.max(-1, Math.min(1, d / (Math.sqrt(la * lb) || 1))));
      for (let c = 0; c < 3; c++) normal[v * 3 + c] += unit[i + c] * angle;
      if (slot[i / 3] !== base) used[v] = 1;
    }
  }
  for (let v = 0; v < n; v++) {
    const l = Math.hypot(normal[v * 3], normal[v * 3 + 1], normal[v * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) normal[v * 3 + k] /= l;
  }
  // Slanted against its faces, a vertex has to travel further to reach the same depth.
  const slant = new Float64Array(n).fill(1);
  for (let i = 0; i < tri.length; i++) {
    const v = tri[i], f = i - (i % 3);
    const c = normal[v * 3] * unit[f] + normal[v * 3 + 1] * unit[f + 1] + normal[v * 3 + 2] * unit[f + 2];
    slant[v] = Math.min(slant[v], Math.max(0.5, c));
  }
  const out = new Float64Array(n * 3);
  for (let v = 0; v < n; v++) {
    if (!used[v]) continue;
    const at = (d: number): [number, number, number] => [0, 1, 2].map((k) => pos[v * 3 + k] - normal[v * 3 + k] * d) as [number, number, number];
    let len = depth / slant[v];
    // Stay clear of the opposite surface. RayHit.distance is a fraction of the ray.
    const skip = Math.min(0.01, len * 0.01), reach = len * 2.5;
    for (const h of body.solid.rayCast(at(skip), at(reach))) len = Math.min(len, 0.45 * (skip + h.distance * (reach - skip)));
    for (let k = 0; k < 3; k++) out[v * 3 + k] = -normal[v * 3 + k] * len;
  }
  return out;
}

interface Layer { pos: Float32Array; tri: Uint32Array; /** border edges a->b; vertex v has its inner twin at v + half */ border: [number, number][]; half: number }

function buildLayer(body: Body, faces: number[], inward: Float64Array, shrink: number): Layer {
  // Corners that are connected through painted faces share a vertex; patches that only touch in a point do not.
  const parent = Int32Array.from({ length: faces.length * 3 }, (_, i) => i);
  const find = (i: number) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const corner = (c: number) => body.tri[faces[Math.floor(c / 3)] * 3 + (c % 3)];
  const nxt = (c: number) => (c % 3 === 2 ? c - 2 : c + 1);
  const K = 67108864, half = new Map<number, number[]>();
  for (let c = 0; c < parent.length; c++) { const k = corner(c) * K + corner(nxt(c)), l = half.get(k); if (l) l.push(c); else half.set(k, [c]); }
  const borderCorners: number[] = [];
  for (let c = 0; c < parent.length; c++) {
    const a = corner(c), b = corner(nxt(c));
    const mine = half.get(a * K + b)!, other = half.get(b * K + a);
    const twin = other?.[mine.indexOf(c)];
    if (twin === undefined) { borderCorners.push(c); continue; }
    parent[find(c)] = find(nxt(twin));
    parent[find(nxt(c))] = find(twin);
  }
  const index = new Map<number, number>(), src: number[] = [];
  const vert = (c: number) => { const r = find(c); let i = index.get(r); if (i === undefined) { index.set(r, (i = src.length)); src.push(corner(c)); } return i; };
  const top = Array.from(parent, (_, c) => vert(c));
  const h = src.length, pos = new Float32Array(h * 6);
  src.forEach((v, i) => { for (let k = 0; k < 3; k++) { pos[i * 3 + k] = body.pos[v * 3 + k]; pos[(h + i) * 3 + k] = body.pos[v * 3 + k] + inward[v * 3 + k] * shrink; } });
  const tri: number[] = [];
  for (let c = 0; c < top.length; c += 3) tri.push(top[c], top[c + 1], top[c + 2], h + top[c], h + top[c + 2], h + top[c + 1]);
  const border = borderCorners.map((c): [number, number] => [top[c], top[nxt(c)]]);
  for (const [a, b] of border) tri.push(b, a, h + a, b, h + a, h + b);
  return { pos, tri: new Uint32Array(tri), border, half: h };
}

/** The layer plus `gap` on its inner side and along its border. */
function widen(solid: Manifold, l: Layer, gap: number): Manifold {
  type V = [number, number, number];
  const at = (v: number): V => [l.pos[v * 3], l.pos[v * 3 + 1], l.pos[v * 3 + 2]];
  const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const unit = (a: V): V => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
  const add = (a: V, b: V, s: number): V => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
  const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

  const deep = l.pos.slice();
  for (let v = 0; v < l.half; v++) {
    const d = unit(sub(at(l.half + v), at(v)));
    for (let k = 0; k < 3; k++) deep[(l.half + v) * 3 + k] += d[k] * gap;
  }
  // Sideways direction per border vertex: mean of its border edges, lengthened at corners.
  const side = new Map<number, V[]>();
  l.border.forEach(([a, b]) => {
    const s = unit(cross(sub(at(b), at(a)), add(sub(at(a), at(l.half + a)), sub(at(b), at(l.half + b)), 1)));
    for (const v of [a, b]) { const x = side.get(v); if (x) x.push(s); else side.set(v, [s]); }
  });
  const out = new Map<number, V>();
  for (const [v, s] of side) {
    const m = unit(s.reduce((x, y) => add(x, y, 1), [0, 0, 0] as V));
    const c = Math.max(0.5, Math.min(...s.map((x) => x[0] * m[0] + x[1] * m[1] + x[2] * m[2])));
    out.set(v, [(m[0] * gap) / c, (m[1] * gap) / c, (m[2] * gap) / c]);
  }
  const pieces: Manifold[] = [solid];
  const grown = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: deep, triVerts: l.tri }));
  if (grown.status() === 'NoError') pieces.push(grown);
  for (const [a, b] of l.border) {
    const pts: V[] = [];
    for (const v of [a, b]) {
      const up = unit(sub(at(v), at(l.half + v)));
      const hi = add(at(v), up, 0.05), lo: V = [deep[(l.half + v) * 3], deep[(l.half + v) * 3 + 1], deep[(l.half + v) * 3 + 2]];
      pts.push(hi, lo, add(hi, out.get(v)!, 1), add(lo, out.get(v)!, 1));
    }
    const h = wasm.Manifold.hull(pts);
    if (h.isEmpty()) h.delete(); else pieces.push(h);
  }
  const all = wasm.Manifold.union(pieces);
  pieces.slice(1).forEach((p) => p.delete());
  return all;
}
