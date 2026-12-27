import type { Manifold } from 'manifold-3d';
import { faceNormal } from './area';
import { bounds } from './mesh';
import { Body, kernel, toBody, toPart } from './solid';
import { Part, TeiloError } from './types';

export interface ConnectOptions {
  /** pin: grows out of one part. dowel: a loose piece between two holes. */
  kind: 'pin' | 'dowel';
  shape: 'round' | 'square' | 'triangle';
  diameter: number;
  /** How far it reaches into the other part. */
  length: number;
  gap: number;
  /** Wanted number per pair of parts. */
  count: number;
}
export interface Connected { /** same order as the input; untouched parts are the same objects */ parts: Part[]; dowels: Part[]; placed: number; touching: number; notes: string[] }

type V = [number, number, number];
const add = (a: V, b: V, s: number): V => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dist2 = (a: V, b: V) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

const REACH = 0.7;   // parts this close to each other count as touching
const LEAD = 1.5;    // how far the surface may curve away under a connector
const FLOOR = 0.3;   // free space at the end of a hole
const SAMPLES = 2400, SPOTS = 200;

interface Work { part: Part; body: Body; solid: Manifold; box: { min: number[]; max: number[] }; volume: number; changed: boolean }
interface Spot { p: V }

/** Joins parts that touch. With `hub` only pairs that include that part are joined. */
export function connect(parts: Part[], opt: ConnectOptions, hub?: number): Connected {
  const trash: Manifold[] = [];
  const own = (m: Manifold) => { trash.push(m); return m; };
  const out: Connected = { parts: [...parts], dowels: [], placed: 0, touching: 0, notes: [] };
  const small = new Set<string>(), none: string[] = [];
  try {
    const all = parts.map((part): Work => {
      const body = toBody(part);
      own(body.solid);
      return { part, body, solid: body.solid, box: bounds([body]), volume: body.solid.volume(), changed: false };
    });
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      if (hub !== undefined && i !== hub && j !== hub) continue;
      const [a, b] = all[i].volume <= all[j].volume ? [all[i], all[j]] : [all[j], all[i]];
      if ([0, 1, 2].some((k) => a.box.min[k] > b.box.max[k] + REACH || b.box.min[k] > a.box.max[k] + REACH)) continue;
      const c = contact(a, b);
      if (!c) continue;
      out.touching++;
      // Prefer the pin on the smaller part, otherwise try it the other way round.
      const back: Contact = { dir: [-c.dir[0], -c.dir[1], -c.dir[2]], spots: c.spots };
      const ways: [Work, Work, Contact][] = opt.kind === 'pin' ? [[a, b, c], [b, a, back]] : [[a, b, c]];
      const hit = ways.map(([from, to, k]) => ({ from, to, k, plan: plan(from.solid, to.solid, k, opt) })).find((x) => x.plan);
      if (!hit) { none.push(`„${a.part.name}“ und „${b.part.name}“`); continue; }
      const { from, to, k } = hit, pl = hit.plan!;
      if (pl.r * 2 < opt.diameter - 0.01 || pl.len < opt.length - 0.01) small.add(a.part.name);
      const solids = (f: (s: Spot) => Manifold) => own(kernel().Manifold.union(pl.spots.map((s) => own(f(s)))));
      const hole = pl.r + opt.gap / inner(opt.shape), tip = Math.min(0.8, pl.r * 0.35, pl.len * 0.25);
      to.solid = own(to.solid.subtract(solids((s) => prism(opt.shape, s.p, k.dir, [[-LEAD, hole], [pl.len + FLOOR, hole]]))));
      to.changed = true;
      if (opt.kind === 'pin') {
        from.solid = own(from.solid.add(solids((s) => prism(opt.shape, s.p, k.dir, [[-pl.root, pl.r], [pl.len - tip, pl.r], [pl.len, pl.r - tip * 0.6]]))));
      } else {
        from.solid = own(from.solid.subtract(solids((s) => prism(opt.shape, s.p, k.dir, [[-pl.len - FLOOR, hole], [LEAD, hole]]))));
        for (const s of pl.spots) {
          const d = own(prism(opt.shape, s.p, k.dir, [[-pl.len, pl.r - tip * 0.6], [tip - pl.len, pl.r], [pl.len - tip, pl.r], [pl.len, pl.r - tip * 0.6]]));
          out.dowels.push(toPart(d, a.part, `Dübel ${out.dowels.length + 1}`, a.part.slot));
        }
      }
      from.changed = true;
      out.placed += pl.spots.length;
    }
    all.forEach((w, i) => { if (w.changed) out.parts[i] = toPart(w.solid, w.part, w.part.name, w.part.slot, w.body); });
  } finally {
    trash.forEach((m) => m.delete());
  }
  if (small.size) out.notes.push('Wo wenig Platz war, sind die Verbinder kleiner geworden.');
  if (none.length) out.notes.push(`Zwischen ${none.slice(0, 2).join(' sowie ')}${none.length > 2 ? ` und an ${none.length - 2} weiteren Stellen` : ''} war kein Platz für einen Verbinder.`);
  return out;
}

interface Contact { /** out of the first part, into the second */ dir: V; spots: V[] }

/** Points where a touches b, spread evenly over the shared area. */
function contact(a: Work, b: Work): Contact | null {
  const { pos, tri } = a.body, lo = [0, 1, 2].map((k) => b.box.min[k] - REACH), hi = [0, 1, 2].map((k) => b.box.max[k] + REACH);
  const faces: number[] = [], sum: number[] = [];
  let area = 0;
  for (let i = 0; i < tri.length; i += 3) {
    let near = true;
    for (let k = 0; k < 3 && near; k++) {
      const x = pos[tri[i] * 3 + k], y = pos[tri[i + 1] * 3 + k], z = pos[tri[i + 2] * 3 + k];
      near = Math.max(x, y, z) >= lo[k] && Math.min(x, y, z) <= hi[k];
    }
    if (near) { area += Math.hypot(...faceNormal(pos, tri, i)); faces.push(i); sum.push(area); }
  }
  if (!area) return null;
  const pts: V[] = [], ns: V[] = [];
  for (let s = 0, f = 0; s < SAMPLES; s++) {
    while (f < sum.length - 1 && sum[f] < ((s + 0.5) / SAMPLES) * area) f++;
    let u = (0.5 + s * 0.7548776662) % 1, v = (0.5 + s * 0.5698402909) % 1; // low-discrepancy points
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const i = faces[f], p = [0, 1, 2].map((k) => pos[tri[i] * 3 + k] * (1 - u - v) + pos[tri[i + 1] * 3 + k] * u + pos[tri[i + 2] * 3 + k] * v) as V;
    if (p.some((x, k) => x < lo[k] || x > hi[k])) continue;
    const n = unit(faceNormal(pos, tri, i));
    if (b.solid.rayCast(add(p, n, -0.02), add(p, n, REACH)).some((h) => h.crossing > 0 && dot(h.normal as V, n) < -0.7)) { pts.push(p); ns.push(n); }
  }
  if (pts.length < 3) return null;
  const mean = (l: V[]) => l.reduce((x, y) => add(x, y, 1), [0, 0, 0] as V);
  let dir = mean(ns);
  if (Math.hypot(...dir) / ns.length < 0.8) { // bent around the part: use the side with the most contact
    let best = -1;
    for (let i = 0; i < ns.length; i += Math.ceil(ns.length / 40)) {
      const side = ns.filter((n) => dot(n, ns[i]) > 0.85);
      if (side.length > best) { best = side.length; dir = mean(side); }
    }
  }
  dir = unit(dir);
  const spots = pts.filter((_, i) => dot(ns[i], dir) > 0.85), step = Math.max(1, spots.length / SPOTS);
  return { dir, spots: Array.from({ length: Math.floor(spots.length / step) }, (_, i) => spots[Math.floor(i * step)]) };
}

/** Finds size and places so that nothing sticks out: neither the hole nor the foot of the pin. */
function plan(a: Manifold, b: Manifold, c: Contact, opt: ConnectOptions): { spots: Spot[]; r: number; len: number; root: number } | null {
  const [u, v] = frame(c.dir);
  for (const scale of [1, 0.8, 0.6, 0.45, 0.35]) for (const short of [1, 0.7, 0.5]) {
    const r = (opt.diameter / 2) * scale, len = opt.length * short;
    if (r < 0.75 || (len < 1.5 && short < 1)) continue;
    const wall = r < 2 ? 0.6 : 1, root = opt.kind === 'pin' ? 0.6 : len + FLOOR + wall;
    const outer = r + opt.gap / inner(opt.shape) + wall;
    const solid = (m: Manifold, p: V, radius: number, dir: V, depth: number) => {
      for (let i = 0; i < 9; i++) {
        const t = 0.12 + (i * Math.PI) / 4, q = i ? add(add(p, u, radius * Math.cos(t)), v, radius * Math.sin(t)) : p;
        // Exactly one surface, and it leads inside: solid from there on.
        const h = m.rayCast(add(q, dir, -LEAD), add(q, dir, depth));
        if (h.length !== 1 || h[0].crossing <= 0) return false;
      }
      return true;
    };
    const back: V = [-c.dir[0], -c.dir[1], -c.dir[2]];
    const fits = c.spots.filter((p) => solid(b, p, outer, c.dir, len + FLOOR + wall) && solid(a, p, opt.kind === 'pin' ? r : outer, back, root));
    if (fits.length) return { spots: spread(fits, opt.count, r * 4.4).map((p) => ({ p })), r, len, root };
  }
  return null;
}

/** One: the middle. More: as far apart as possible. */
function spread(l: V[], n: number, apart: number): V[] {
  const m = l.reduce((a, b) => add(a, b, 1 / l.length), [0, 0, 0] as V);
  const by = (f: (p: V) => number) => l.reduce((a, b) => (f(b) > f(a) ? b : a));
  const middle = by((p) => -dist2(p, m));
  if (n <= 1) return [middle];
  const out = [by((p) => dist2(p, m))], near = (p: V) => Math.min(...out.map((q) => dist2(p, q)));
  while (out.length < n) {
    const p = by(near);
    if (near(p) < apart ** 2) break;
    out.push(p);
  }
  return out.length > 1 ? out : [middle];
}

function frame(d: V): [V, V] {
  const u = unit(cross(Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], d));
  return [u, cross(d, u)];
}
const SIDES = { round: 40, square: 4, triangle: 3 };
/** Distance from centre to side for a corner distance of 1. */
const inner = (s: ConnectOptions['shape']) => Math.cos(Math.PI / SIDES[s]);

/** Convex rod along d; each ring is [position along d, radius]. */
function prism(shape: ConnectOptions['shape'], p: V, d: V, rings: [number, number][]): Manifold {
  const [u, v] = frame(d), n = SIDES[shape];
  return kernel().Manifold.hull(rings.flatMap(([z, r]) => Array.from({ length: n }, (_, i) => {
    const t = (2 * Math.PI * (i + 0.5)) / n;
    return add(add(add(p, d, z), u, r * Math.cos(t)), v, r * Math.sin(t));
  })));
}

export function mustTouch(r: Connected): Connected {
  if (!r.touching) throw new TeiloError('Diese Teile berühren sich nicht. Verbinder brauchen zwei Teile, die aneinanderliegen.');
  if (!r.placed) throw new TeiloError(`${r.notes.join(' ')} Versuche einen kleineren Durchmesser oder eine kürzere Länge.`);
  return r;
}
