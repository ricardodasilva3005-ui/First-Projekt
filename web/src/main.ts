import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import './style.css';
import * as THREE from 'three';
import { bounds } from './core/mesh';
import { brush, fill } from './core/brush';
import type { ConnectOptions } from './core/connect';
import { slotAreas } from './core/area';
import { DEFAULT_COLORS, MAX_SLOT, Part } from './core/types';
import { History } from './history';
import { canShare, deliver } from './host';
import { cancel, Cancelled, run } from './run';
import { Viewer } from './viewer';
import type { Changes, Format } from './worker';

// ---------- state ----------

type Tool = 'list' | 'paint' | 'join' | 'color' | 'cut' | 'save' | 'slot' | 'about';
const history = new History();
const S = {
  title: '',
  colors: [...DEFAULT_COLORS],
  selected: new Set<number>(),
  tool: 'list' as Tool,
  slotFor: 0,
  nextId: 1,
  saved: null as Part[] | null,
  color: { base: 0, depth: 2, clearance: 0.15 },
  paint: { mode: 'face' as 'face' | 'color' | 'brush', slot: 2, angle: 20, size: 6 },
  /** Connectors for cutting and splitting by colour; the settings are shared with the separate tool. */
  withJoin: true,
  join: { kind: 'pin', shape: 'round', diameter: 5, length: 5, gap: 0.15, count: 2 } as ConnectOptions,
  apart: 0,
  cut: { axis: 2, at: 0, tilt1: 0, tilt2: 0 },
  format: '3mf-together' as Format,
};
const parts = () => history.parts;
/** What a tool works on: the selection, or everything visible. */
const targets = () => parts().filter((p) => p.visible && (!S.selected.size || S.selected.has(p.id)));
const dirty = () => parts().length > 0 && S.saved !== parts();

// ---------- small DOM helpers ----------

type Child = Node | string | null | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'value') (e as unknown as HTMLInputElement).value = String(v);
    else if (k === 'style') e.setAttribute('style', String(v));
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...kids.filter((x): x is Node | string => !!x || x === ''));
  return e;
}
const ICON: Record<string, string> = {
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', redo: 'm15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  open: 'M3 7v11a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-7l-2-3H5a2 2 0 0 0-2 2z', fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6', hidden: 'M4 4l16 16M9.5 5.4A10 10 0 0 1 12 5c6 0 10 7 10 7a18 18 0 0 1-3 3.6M6 7.4A17 17 0 0 0 2 12s4 7 10 7a10 10 0 0 0 4.4-1',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 11v5M12 8v.01',
};
function icon(name: string) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = `<path d="${ICON[name]}"/>`;
  return s;
}
const iconButton = (name: string, label: string, onclick: () => void, disabled = false) =>
  h('button', { class: 'icon', 'aria-label': label, title: label, onclick, disabled }, icon(name));

/** A filament spool seen from the side, with its slot number in the hub. */
function spool(slot: number) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 44 44'); s.setAttribute('class', 'spool'); s.setAttribute('aria-hidden', 'true');
  const c = S.colors[slot - 1];
  s.innerHTML = `<circle cx="22" cy="22" r="20.5" fill="${c}" stroke="#16292e" stroke-opacity=".35"/><g fill="none" stroke="#16292e" stroke-opacity=".16"><circle cx="22" cy="22" r="17.8"/><circle cx="22" cy="22" r="15"/></g><circle cx="22" cy="22" r="11.5" fill="#f7f9f8" stroke="#16292e" stroke-opacity=".3"/><text x="22" y="27" text-anchor="middle">${slot}</text>`;
  return s;
}
const nf = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Slider plus number field for the same value. */
function amount(label: string, unit: string, o: { min: number; max: number; step: number; value: number }, on: (v: number) => void) {
  const id = 'f' + Math.random().toString(36).slice(2);
  const clamp = (v: number) => Math.min(o.max, Math.max(o.min, v));
  const show = (v: number) => String(+v.toFixed(2)).replace('.', ',');
  const range = h('input', { type: 'range', min: o.min, max: o.max, step: o.step, 'aria-label': label, oninput: () => { box.value = show(+range.value); on(+range.value); } });
  const box = h('input', { id, type: 'text', inputmode: 'decimal', enterkeyhint: 'done',
    onchange: () => { const v = parseFloat(box.value.replace(',', '.')); if (Number.isFinite(v)) { on(clamp(v)); set(clamp(v)); } else set(+range.value); },
    onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') box.blur(); } });
  const set = (v: number) => { range.value = String(v); box.value = show(v); };
  set(o.value);
  return { el: h('div', { class: 'amount' }, h('label', { for: id }, label), h('span', { class: 'num' }, box, unit), range), set };
}
function choice<T extends string | number>(label: string, value: T, options: [T, Node | string][], on: (v: T) => void, cls = '') {
  const name = 'r' + Math.random().toString(36).slice(2);
  return h('fieldset', { class: 'choice ' + cls }, h('legend', {}, label), h('div', {}, ...options.map(([v, text]) =>
    h('label', {}, h('input', { type: 'radio', name, checked: v === value, onchange: () => on(v) }), h('span', {}, text)))));
}

// ---------- frame ----------

const view = h('div', { class: 'view' });
const bar = h('div', { class: 'bar', role: 'toolbar', 'aria-label': 'Ansicht' });
const panel = h('section', { class: 'panel' });
const toast = h('div', { class: 'toast', role: 'status' });
const busy = h('div', { class: 'busy', role: 'alertdialog', 'aria-live': 'assertive', hidden: true });
const picker = h('input', { type: 'file', class: 'file', 'aria-label': 'Modell öffnen', tabindex: -1, onchange: async () => {
  const f = picker.files?.[0];
  picker.value = '';
  if (f) await open(f.name, async () => new Uint8Array(await f.arrayBuffer()));
} });
document.getElementById('app')!.append(h('main', {}, view, panel), picker, toast, busy);
const viewer = new Viewer(view);
const emblem = h('img', { class: 'emblem', src: './spule.svg', alt: '' });
const spreader = h('input', { type: 'range', min: 0, max: 1.2, step: 0.02, value: 0, oninput: () => { S.apart = +spreader.value; viewer.explode(S.apart); } });
const spreadBox = h('label', { class: 'apart' }, 'Auseinander', spreader);
view.append(bar, emblem, spreadBox);

let toastTimer = 0;
function say(text: string, error = false) {
  toast.textContent = text;
  toast.className = `toast on${error ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toast.className = 'toast'), 3500 + text.length * 45);
}
toast.addEventListener('click', () => (toast.className = 'toast'));

let working = false;
async function work<T>(text: string, f: () => Promise<T>): Promise<T | undefined> {
  if (working) return;
  working = true;
  const stop = h('button', { class: 'plain', onclick: cancel }, 'Abbrechen');
  busy.replaceChildren(h('div', {}, h('i', { class: 'spin' }), h('p', {}, text), stop));
  busy.hidden = false;
  stop.focus();
  try {
    return await f();
  } catch (e) {
    if (!(e instanceof Cancelled)) say((e as Error).message, true);
  } finally {
    busy.hidden = true;
    working = false;
  }
}

function ask(text: string, yes: string): Promise<boolean> {
  return new Promise((done) => {
    const d = h('dialog', { onclose: () => { done(d.returnValue === 'yes'); d.remove(); } },
      h('p', {}, text), h('form', { method: 'dialog', class: 'actions' }, h('button', { class: 'plain', value: 'no' }, 'Zurück'), h('button', { class: 'main', value: 'yes' }, yes)));
    document.body.append(d);
    d.showModal();
  });
}

// ---------- actions ----------

async function open(name: string, read: () => Promise<Uint8Array>) {
  if (working) return;
  if (dirty() && history.canUndo && !(await ask('Deine Änderungen am aktuellen Modell sind noch nicht gespeichert.', 'Trotzdem öffnen'))) return;
  const m = await work('Modell wird geöffnet', async () => run('open', { name, data: await read() }));
  if (!m) return;
  S.title = name.replace(/\.[^.]*$/, '') || 'Modell';
  S.colors = m.colors;
  S.selected.clear();
  S.apart = 0;
  S.nextId = 1;
  history.reset(m.parts.map((p) => ({ ...p, id: S.nextId++ })));
  S.saved = parts();
  S.tool = 'list';
  render();
  viewer.fit(parts());
  if (m.notes.length) say(m.notes.join(' '));
}

async function change(text: string, f: (t: Part[]) => Promise<Changes>) {
  const t = targets();
  if (!t.length) return say('Blende zuerst mindestens ein Teil ein.', true);
  const r = await work(text, () => f(t));
  if (!r) return;
  const by = new Map(r.replaced.map((x) => [t[x.index].id, x.parts]));
  const fresh = new Set<number>();
  const next = parts().flatMap((p) => by.get(p.id)?.map((n) => { fresh.add(S.nextId); return { ...n, id: S.nextId++ }; }) ?? [p]);
  next.push(...(r.added ?? []).map((n) => ({ ...n, id: S.nextId++ })));
  history.push(next);
  if (S.apart < 0.5) S.apart = 0.5;
  if (r.placed) S.format = '3mf-separate';
  S.selected.clear();
  S.tool = 'list';
  render();
  say([
    fresh.size > r.replaced.length && `${plural(r.replaced.length, 'Teil', 'Teile')} in ${fresh.size} geteilt.`,
    r.placed && (S.join.kind === 'pin' ? `${r.placed} Zapfen gesetzt.` : `${plural(r.placed, 'Dübel', 'Dübel')} mit Löchern gesetzt.`), ...r.notes].filter((x) => x).join(' '));
}

async function save(share: boolean) {
  const t = targets(), all = t.length === parts().length, before = parts();
  if (!t.length) return say('Blende zuerst mindestens ein Teil ein.', true);
  const title = t.length === 1 ? t[0].name : `${S.title} Teilo`;
  const ok = await work('Datei wird erstellt', async () => {
    const f = await run('save', { title, parts: t, format: S.format });
    return deliver(f, share);
  });
  if (!ok) return;
  if (all) S.saved = before;
  S.tool = 'list';
  render();
  if (!share) say('Gespeichert.');
}

function update(id: number, p: Partial<Part>, undoable: boolean) {
  const next = parts().map((x) => (x.id === id ? { ...x, ...p } : x));
  const clean = S.saved === parts();
  if (undoable) history.push(next); else history.amend(next);
  if (!undoable && clean) S.saved = next;
}
function go(tool: Tool) { S.tool = tool; toast.className = 'toast'; if (tool === 'cut') resetCut(); render(); panel.querySelector<HTMLElement>('h2')?.focus(); }

// ---------- cut plane ----------

const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
function resetCut() {
  S.cut.tilt1 = S.cut.tilt2 = 0;
  const b = bounds(targets());
  S.cut.at = Number.isFinite(b.min[0]) ? (b.max[S.cut.axis] - b.min[S.cut.axis]) / 2 : 0;
}
function cutPlane() {
  const b = bounds(targets()), { axis, at } = S.cut;
  const point = new THREE.Vector3(...b.min).add(new THREE.Vector3(...b.max)).multiplyScalar(0.5).setComponent(axis, b.min[axis] + at);
  const rad = THREE.MathUtils.degToRad;
  const normal = AXES[axis].clone().applyAxisAngle(AXES[(axis + 1) % 3], rad(S.cut.tilt1)).applyAxisAngle(AXES[(axis + 2) % 3], rad(S.cut.tilt2)).normalize();
  return { point, normal, size: new THREE.Vector3(...b.max).distanceTo(new THREE.Vector3(...b.min)), length: b.max[axis] - b.min[axis] };
}
function showCut() {
  const on = S.tool === 'cut' && targets().length > 0;
  if (on) { const p = cutPlane(); viewer.plane(p, p.size); } else viewer.plane(null);
}
let moveCutField: ((v: number) => void) | null = null;
viewer.onDragPlane = (mm) => {
  const p = cutPlane();
  // Dragging along a tilted normal still changes the position along the chosen axis.
  S.cut.at = Math.min(p.length, Math.max(0, S.cut.at + mm / Math.max(0.2, p.normal.getComponent(S.cut.axis))));
  moveCutField?.(S.cut.at);
  showCut();
};
viewer.onPick = (id, face) => {
  if (S.tool === 'paint') {
    const p = parts().find((x) => x.id === id);
    if (p) painted(p, fill(p, face, S.paint.slot, S.paint.mode === 'color' ? null : S.paint.angle));
    return;
  }
  if (S.tool === 'about' || S.tool === 'slot') return;
  if (id === null) { if (!S.selected.size) return; S.selected.clear(); } else toggle(id);
  if (S.tool === 'cut') resetCut();
  render();
};
viewer.onStroke = (id, dabs) => { const p = parts().find((x) => x.id === id)!; painted(p, brush(p, dabs, S.paint.size / 2, S.paint.slot)); };
function painted(was: Part, now: Part) {
  if (now === was) return;
  update(was.id, now, true);
  render();
}
function toggle(id: number) { if (!S.selected.delete(id)) S.selected.add(id); }

// ---------- panels ----------

const scope = () => {
  const t = targets();
  return S.selected.size ? (t.length === 1 ? `Ausgewählt: ${t[0].name}` : `${t.length} ausgewählte Teile`) : t.length === 1 ? t[0].name : `Alle ${t.length} sichtbaren Teile`;
};
const toolPanel = (title: string, body: Child[], actions: Child[]) => [
  h('header', {}, h('h2', { tabindex: -1 }, title), h('p', { class: 'scope' }, scope())),
  h('div', { class: 'scroll' }, ...body), h('div', { class: 'actions' }, h('button', { class: 'plain', onclick: () => go('list') }, 'Zurück'), ...actions)];

function startPanel() {
  return [h('div', { class: 'start' },
    h('h1', {}, 'Teilo'),
    h('p', {}, 'Zerlegt 3D-Modelle in druckbare Teile, nach Farbe oder mit einem Schnitt. Alles bleibt auf deinem Handy.'),
    h('button', { class: 'main', onclick: () => picker.click() }, 'Modell öffnen'),
    h('p', { class: 'hint' }, 'Öffnet 3MF, STL und OBJ. Farben stecken nur in 3MF- und manchen OBJ-Dateien.')),
  h('div', { class: 'foot' }, h('button', { class: 'link', onclick: () => go('about') }, 'Über Teilo'))];
}

function listPanel() {
  const all = parts();
  return [
    h('header', {}, h('h2', { tabindex: -1 }, S.title),
      h('p', { class: 'scope' }, S.selected.size ? `${plural(S.selected.size, 'Teil', 'Teile')} ausgewählt` : plural(all.length, 'Teil', 'Teile'),
        S.selected.size > 0 && h('button', { class: 'link', onclick: () => { S.selected.clear(); render(); } }, 'Auswahl aufheben'))),
    h('ul', { class: 'scroll parts' }, ...all.map((p) => {
      const b = bounds([p]), size = b.max.map((x, i) => nf.format(x - b.min[i])).join(' × ');
      return h('li', { class: `${S.selected.has(p.id) ? 'sel' : ''} ${p.visible ? '' : 'off'}` },
        h('button', { class: 'swatch', 'aria-label': `${p.name}: Filament ${p.slot}, ändern`, onclick: () => { S.slotFor = p.id; go('slot'); } }, spool(p.slot)),
        h('button', { class: 'name', 'aria-pressed': String(S.selected.has(p.id)), onclick: () => { toggle(p.id); render(); } }, h('b', {}, p.name), h('span', {}, `${size} mm${p.paint ? ', bemalt' : ''}`)),
        iconButton(p.visible ? 'eye' : 'hidden', p.visible ? `${p.name} ausblenden` : `${p.name} einblenden`, () => { S.selected.delete(p.id); update(p.id, { visible: !p.visible }, false); render(); }));
    })),
    h('div', { class: 'tools' },
      h('button', { class: 'tool', onclick: () => go('color') }, 'Nach Farbe teilen'),
      h('button', { class: 'tool', onclick: () => go('cut') }, 'Schneiden'),
      h('button', { class: 'tool', onclick: () => go('paint') }, 'Bemalen'),
      h('button', { class: 'tool', onclick: () => go('join') }, 'Zapfen setzen'),
      h('button', { class: 'main', onclick: () => go('save') }, 'Speichern'))];
}

/** Fields for pins and dowels. `optional` offers to go without. */
function joinFields(optional: boolean): Child[] {
  const j = S.join, on = !optional || S.withJoin;
  const kinds: ['pin' | 'dowel' | 'none', string][] = [['pin', 'Zapfen'], ['dowel', 'Dübel']];
  if (optional) kinds.push(['none', 'Keine']);
  return [
    choice('Verbindung', on ? j.kind : 'none', kinds, (v) => { S.withJoin = v !== 'none'; if (v !== 'none') j.kind = v; render(); }, 'segments'),
    on && h('p', { class: 'hint' }, j.kind === 'pin' ? 'Ein Teil bekommt den Zapfen, das andere das passende Loch.' : 'Beide Teile bekommen Löcher. Die Dübel werden eigene Teile und einzeln gedruckt.'),
    on && choice('Form', j.shape, [['round', 'Rund'], ['square', 'Viereck'], ['triangle', 'Dreieck']], (v) => (j.shape = v), 'segments'),
    on && amount('Durchmesser', 'mm', { min: 2, max: 20, step: 0.5, value: j.diameter }, (v) => (j.diameter = v)).el,
    on && amount('Länge', 'mm', { min: 2, max: 20, step: 0.5, value: j.length }, (v) => (j.length = v)).el,
    on && amount('Anzahl je Verbindung', '', { min: 1, max: 6, step: 1, value: j.count }, (v) => (j.count = Math.round(v))).el,
    on && amount('Spiel im Loch', 'mm', { min: 0, max: 0.5, step: 0.05, value: j.gap }, (v) => (j.gap = v)).el,
    on && h('p', { class: 'hint' }, 'Eng 0,1. Normal 0,15. Locker 0,25. Mach vor dem großen Druck eine kleine Probe. Wo wenig Platz ist, werden die Verbinder automatisch kleiner.'),
  ];
}

function joinPanel() {
  const t = targets();
  return toolPanel('Zapfen setzen', [
    t.length < 2 && h('p', { class: 'note' }, 'Dafür braucht es mindestens zwei Teile, die sich berühren. Teile das Modell zuerst nach Farbe oder mit „Schneiden“.'),
    ...joinFields(false),
  ], [h('button', { class: 'main', disabled: t.length < 2, onclick: () => change('Verbinder werden gesetzt', (p) => run('join', { parts: p, options: { ...S.join } })) }, 'Setzen')]);
}

function paintPanel() {
  const q = S.paint;
  return toolPanel('Bemalen', [
    choice('Farbe', q.slot, S.colors.map((_, i): [number, Node] => [i + 1, spool(i + 1)]), (v) => { q.slot = v; showBrush(); }, 'spools strip'),
    choice('Werkzeug', q.mode, [['face', 'Fläche'], ['brush', 'Pinsel'], ['color', 'Farbe']], (v) => { q.mode = v; render(); }, 'segments'),
    h('p', { class: 'hint' }, { face: 'Tippe auf das Modell. Gefüllt wird bis zur nächsten Kante.', brush: 'Male mit einem Finger auf dem Modell. Zum Drehen neben dem Modell ansetzen, zum Zoomen zwei Finger nehmen.', color: 'Tippe auf eine Farbe. Der ganze zusammenhängende Bereich wird umgefärbt.' }[q.mode]),
    q.mode === 'face' && amount('Kante ab', '°', { min: 2, max: 80, step: 1, value: q.angle }, (v) => (q.angle = v)).el,
    q.mode === 'face' && h('p', { class: 'hint' }, 'Wird zu viel gefüllt, nimm einen kleineren Wert. Wird zu wenig gefüllt, einen größeren.'),
    q.mode === 'brush' && amount('Pinselgröße', 'mm', { min: 0.5, max: 40, step: 0.5, value: q.size }, (v) => { q.size = v; showBrush(); }).el,
  ], [h('button', { class: 'main', onclick: () => go('color') }, 'Nach Farbe teilen')]);
}
function showBrush() {
  viewer.brush = S.tool === 'paint' && S.paint.mode === 'brush' ? { radius: S.paint.size / 2, color: S.colors[S.paint.slot - 1] } : null;
}

/** Splitting by colour without paint: say why and lead on. */
function noPaintPanel() {
  const t = targets(), split = new Set(t.map((p) => p.slot)).size > 1;
  return toolPanel('Nach Farbe teilen', split ? [
    h('p', { class: 'note' }, 'Hier ist jede Farbe schon ein eigenes Teil. Du musst nichts mehr teilen.'),
    h('p', {}, 'Du kannst die Teile mit Zapfen verbinden oder unter „Speichern“ einzeln ablegen.'),
    h('button', { class: 'tool wide', onclick: () => go('join') }, 'Zapfen setzen'),
    h('button', { class: 'tool wide', onclick: () => go('save') }, 'Speichern'),
  ] : [
    h('p', { class: 'note' }, 'In diesem Modell sind keine Farben gespeichert.'),
    h('p', {}, 'Male sie auf, dann teilt Teilo das Modell genau an den Farbgrenzen.'),
    h('button', { class: 'tool wide', onclick: () => go('paint') }, 'Bemalen'),
    h('p', {}, 'Oder besteht das Modell aus mehreren losen Stücken, zum Beispiel Körper und Augen? Dann trenne sie.'),
    h('button', { class: 'tool wide', onclick: () => change('Lose Stücke werden getrennt', (p) => run('pieces', { parts: p })) }, 'Lose Stücke trennen'),
  ], []);
}

function colorPanel() {
  if (!targets().some((p) => p.paint)) return noPaintPanel();
  const sum = new Map<number, number>();
  for (const p of targets()) for (const a of slotAreas(p)) sum.set(a.slot, (sum.get(a.slot) ?? 0) + a.area);
  const slots = [...sum].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  if (!slots.includes(S.color.base)) S.color.base = 0;
  return toolPanel('Nach Farbe teilen', [
    choice('Farbe des Grundkörpers', S.color.base || slots[0], slots.map((s): [number, Node] => [s, spool(s)]), (v) => (S.color.base = v), 'spools'),
    h('p', { class: 'hint' }, 'Der Grundkörper bleibt massiv. Alle anderen Farben werden eigene Teile, die genau hineinpassen.'),
    amount('Farbtiefe', 'mm', { min: 0.4, max: 10, step: 0.2, value: S.color.depth }, (v) => (S.color.depth = v)).el,
    h('p', { class: 'hint' }, 'So dick wird jedes Farbteil. An dünnen Wänden automatisch weniger.'),
    amount('Spiel rundum', 'mm', { min: 0, max: 0.5, step: 0.05, value: S.color.clearance }, (v) => (S.color.clearance = v)).el,
    h('p', { class: 'hint' }, 'Etwa 0,15, wenn du die Teile einzeln druckst und zusammensteckst. 0 für Mehrfarbdruck in einem Stück, dann auch ohne Verbindung.'),
    ...joinFields(true),
  ], [h('button', { class: 'main', onclick: () => change('Modell wird nach Farbe geteilt', (t) => run('color', { parts: t, options: { ...S.color }, join: S.withJoin ? { ...S.join } : null })) }, 'Teilen')]);
}

function cutPanel() {
  const p = cutPlane();
  const at = amount(['Abstand von links', 'Abstand von vorn', 'Höhe über dem Boden'][S.cut.axis], 'mm', { min: 0, max: +p.length.toFixed(2), step: 0.1, value: S.cut.at }, (v) => { S.cut.at = v; showCut(); });
  moveCutField = at.set;
  const tilt = (k: 'tilt1' | 'tilt2', label: string) => amount(label, '°', { min: -80, max: 80, step: 1, value: S.cut[k] }, (v) => { S.cut[k] = v; showCut(); }).el;
  return toolPanel('Schneiden', [
    choice('Schnittrichtung', S.cut.axis, [[2, 'Waagerecht'], [0, 'Seitlich'], [1, 'Vorn/hinten']], (v) => { S.cut.axis = v; resetCut(); render(); }, 'segments'),
    at.el, h('p', { class: 'hint' }, 'Du kannst die orange Ebene auch direkt im Modell ziehen.'),
    tilt('tilt1', 'Neigen'), tilt('tilt2', 'Kippen'),
    ...joinFields(true),
  ], [h('button', { class: 'main', onclick: () => change('Modell wird geschnitten', (t) => {
    const c = cutPlane();
    return run('cut', { parts: t, normal: c.normal.toArray(), offset: c.normal.dot(c.point), join: S.withJoin ? { ...S.join } : null });
  }) }, 'Schneiden')]);
}

function savePanel() {
  const many = targets().length > 1;
  const opts: [Format, Node][] = ([
    ['3mf-together', '3MF, alles zusammen', 'Ein Objekt aus mehreren Teilen. Für Mehrfarbdruck.'],
    ['3mf-separate', '3MF, Teile einzeln', 'Jedes Teil lässt sich im Slicer frei platzieren.'],
    ['stl', 'STL', many ? 'Eine ZIP-Datei mit einer STL pro Teil. Ohne Farben.' : 'Ohne Farben.'],
  ] as [Format, string, string][]).filter(([f]) => many || f !== '3mf-separate').map(([f, a, b]) => [f, h('span', {}, h('b', {}, many ? a : a.split(',')[0]), h('small', {}, many || f === 'stl' ? b : 'Mit Filamentnummer für deinen Slicer.'))]);
  if (!many && S.format === '3mf-separate') S.format = '3mf-together';
  const max = Math.max(...targets().flatMap((p) => [p.slot, ...(p.paint ? slotAreas(p).map((a) => a.slot) : [])]));
  return toolPanel('Speichern', [
    choice('Format', S.format, opts, (v) => { S.format = v; render(); }, 'rows'),
    S.format !== 'stl' && max > 1 && h('p', { class: 'hint' }, `Lege in Slicer Next vor dem Öffnen mindestens ${max} Filamente an. Die Nummern auf den Spulen entsprechen den Plätzen dort.`),
  ], [canShare() && h('button', { class: 'tool', onclick: () => save(true) }, 'Senden'), h('button', { class: 'main', onclick: () => save(false) }, 'Speichern')]);
}

function slotPanel() {
  const p = parts().find((x) => x.id === S.slotFor)!;
  return [
    h('header', {}, h('h2', { tabindex: -1 }, 'Filament wählen'), h('p', { class: 'scope' }, p.name)),
    h('div', { class: 'scroll' }, h('div', { class: 'rack' }, ...Array.from({ length: MAX_SLOT }, (_, i) =>
      h('button', { class: 'swatch', 'aria-label': `Filament ${i + 1}`, 'aria-pressed': String(p.slot === i + 1), onclick: () => { if (p.slot !== i + 1) update(p.id, { slot: i + 1 }, true); go('list'); } }, spool(i + 1)))),
      h('label', { class: 'tint' }, `Anzeigefarbe von Filament ${p.slot}`, h('input', { type: 'color', value: S.colors[p.slot - 1], onchange: (e: Event) => { S.colors = S.colors.map((c, i) => (i === p.slot - 1 ? (e.target as HTMLInputElement).value : c)); render(); } })),
      h('p', { class: 'hint' }, 'Gespeichert wird die Nummer. Welche Farbe wirklich gedruckt wird, legst du im Slicer fest.')),
    h('div', { class: 'actions' }, h('button', { class: 'plain', onclick: () => go('list') }, 'Zurück'))];
}

function aboutPanel() {
  const text = h('pre', {}, 'Lizenzen werden geladen');
  fetch('./lizenzen.txt').then((r) => r.text()).then((t) => (text.textContent = t), () => (text.textContent = 'Die Lizenztexte fehlen in dieser Version.'));
  return [
    h('header', {}, h('h2', { tabindex: -1 }, 'Über Teilo')),
    h('div', { class: 'scroll' },
      h('p', {}, 'Teilo arbeitet ohne Internet. Die App hat keine Internet-Berechtigung und sammelt keine Daten.'),
      h('p', {}, 'Die 3MF-Dateien sind für Anycubic Slicer Next gedacht. Teilo ist ein eigenständiges Projekt und gehört nicht zu Anycubic.'), text),
    h('div', { class: 'actions' }, h('button', { class: 'plain', onclick: () => go('list') }, 'Zurück'))];
}

function render() {
  const empty = !parts().length;
  if (empty && S.tool !== 'about') S.tool = 'list';
  if ((S.tool === 'cut' || S.tool === 'save' || S.tool === 'color' || S.tool === 'join') && !targets().length) { S.tool = 'list'; if (!empty) say('Blende zuerst mindestens ein Teil ein.', true); }
  document.body.classList.toggle('empty', empty);
  moveCutField = null;
  const scroll = S.tool === panel.dataset.tool ? panel.querySelector('.scroll')?.scrollTop ?? 0 : 0;
  panel.dataset.tool = S.tool;
  panel.replaceChildren(...((S.tool === 'about' ? aboutPanel() : empty ? startPanel() : { list: listPanel, color: colorPanel, paint: paintPanel, join: joinPanel, cut: cutPanel, save: savePanel, slot: slotPanel }[S.tool]()) as Child[]).filter((x): x is Node => !!x));
  const strip = panel.querySelector('.strip > div'), chosen = strip?.querySelector<HTMLElement>('label:has(:checked)');
  if (strip && chosen) strip.scrollLeft = chosen.offsetLeft - strip.clientWidth / 2;
  const sc = panel.querySelector('.scroll');
  if (sc) sc.scrollTop = scroll;
  const step = (f: () => void) => () => { f(); S.selected.clear(); if (S.tool !== 'paint') S.tool = 'list'; render(); };
  bar.replaceChildren(
    iconButton('open', 'Anderes Modell öffnen', () => picker.click()),
    iconButton('undo', 'Rückgängig', step(() => history.undo()), !history.canUndo),
    iconButton('redo', 'Wiederholen', step(() => history.redo()), !history.canRedo),
    iconButton('fit', 'Ganzes Modell zeigen', () => viewer.fit(parts().filter((p) => p.visible))),
    iconButton('info', 'Über Teilo', () => go('about')));
  viewer.show(parts(), S.colors, S.selected);
  spreadBox.hidden = empty || parts().length < 2 || S.tool === 'cut';
  spreader.value = String(S.apart);
  viewer.explode(spreadBox.hidden ? 0 : S.apart);
  showBrush();
  showCut();
}

// ---------- Android shell ----------

window.teiloOpen = (url, name) => { void open(name, async () => {
  const r = await fetch(url);
  if (!r.ok) throw new Error('Die Datei konnte nicht gelesen werden.');
  return new Uint8Array(await r.arrayBuffer());
}); };
window.teiloBack = () => {
  const d = document.querySelector('dialog');
  if (d) d.close();
  else if (working) cancel();
  else if (S.tool !== 'list') go('list');
  else if (S.selected.size) { S.selected.clear(); render(); }
  else return false;
  return true;
};
window.addEventListener('beforeunload', (e) => { if (!window.TeiloNative && dirty()) e.preventDefault(); });
render();
