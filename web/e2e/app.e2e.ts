// Drives the built app in Chromium with a stand-in for the Android shell. Run: npm run e2e
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { preview, PreviewServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { readModel } from '../src/core/read';
import { initSolid, splitByColor } from '../src/core/solid';
import { write3mf, writeStl } from '../src/core/write';
import { Part } from '../src/core/types';
import { openEdges, sphere, volume } from '../tests/helpers';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const SHOTS = process.env.SHOTS;
let server: PreviewServer, browser: any, url = '';

function figure(): Part {
  const m = sphere(25, 60);
  for (let i = 0; i < m.pos.length; i += 3) { const z = m.pos[i + 2]; m.pos[i + 2] = z * 1.25 + 31; const f = 1 + 0.18 * Math.sin(z / 5); m.pos[i] *= f; m.pos[i + 1] *= f; }
  const paint = new Uint8Array(m.tri.length / 3);
  for (let i = 0; i < paint.length; i++) {
    const v = m.tri[i * 3] * 3, [x, y, z] = [m.pos[v], m.pos[v + 1], m.pos[v + 2]];
    paint[i] = z > 50 ? 3 : y < 0 && Math.hypot(Math.abs(x) - 9, z - 40) < 5 ? 6 : z < 14 ? 2 : 0;
  }
  return { id: 1, name: 'Eierkopf', slot: 4, visible: true, ...m, paint };
}
const file = () => ({ name: 'Eierkopf.3mf', mimeType: 'model/3mf', buffer: Buffer.from(write3mf('Eierkopf', [figure()], false)) });

beforeAll(async () => {
  await initSolid();
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  server = await preview({ preview: { port: 4179 } });
  url = 'http://localhost:4179/';
  browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
}, 30000);
afterAll(async () => { await browser?.close(); await server?.close(); });

async function start(size: { width: number; height: number }, native = true) {
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2, hasTouch: true });
  const outside: string[] = [], errors: string[] = [];
  page.on('request', (r: any) => { if (!/^(http:\/\/localhost:4179|data:|blob:)/.test(r.url())) outside.push(r.url()); });
  page.on('pageerror', (e: Error) => errors.push(String(e)));
  page.on('console', (m: any) => { if (m.type() === 'error') errors.push(m.text()); });
  if (native) await page.addInitScript(() => {
    const w = window as any; let c: string[] = [], name = '';
    w.saved = [];
    w.TeiloNative = { begin: (n: string) => { c = []; name = n; }, append: (b: string) => c.push(b), finish: (share: boolean) => { w.saved.push({ name, share, data: c.join('') }); setTimeout(() => w.teiloSaved(true)); } };
  });
  await page.goto(url);
  const shot = async (n: string) => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${n}.png` }); } };
  const tap = (name: string | RegExp) => page.getByRole('button', { name, exact: true }).click();
  const load = async (f: object) => { await page.locator('input.file').setInputFiles(f); await page.locator('.parts li').first().waitFor(); };
  const saved = async () => { await page.waitForFunction(() => (window as any).saved.length); const s = await page.evaluate(() => (window as any).saved.pop()); return { ...s, data: new Uint8Array(Buffer.from(s.data, 'base64')) }; };
  return { page, outside, errors, shot, tap, load, saved };
}

const FOLDS = [['zu', { width: 412, height: 960 }], ['auf', { width: 832, height: 750 }]] as const;

test.each(FOLDS)('open, split, cut, undo, save (%s)', async (n, size) => {
  const t = await start(size);
  await t.shot(`${n}-1-start`);
  await t.load(file());
  await t.shot(`${n}-2-liste`);
  await t.tap('Nach Farbe teilen');
  await t.shot(`${n}-3-farbe`);
  await t.tap('Teilen');
  await expect.poll(() => t.page.locator('.parts li').count(), { timeout: 15000 }).toBe(4);
  await t.page.getByText(/\d Zapfen gesetzt/).waitFor();
  await t.shot(`${n}-4-geteilt`);
  await t.tap(/^Eierkopf \d/);
  await t.tap('Schneiden');
  await t.page.getByRole('textbox', { name: 'Neigen' }).fill('12,5');
  await t.page.getByRole('textbox', { name: 'Neigen' }).press('Enter');
  await t.shot(`${n}-5-schnitt`);
  await t.tap('Schneiden');
  await expect.poll(() => t.page.locator('.parts li').count()).toBe(5);
  await t.tap('Rückgängig');
  expect(await t.page.locator('.parts li').count()).toBe(4);
  await t.tap('Wiederholen');
  await t.tap('Speichern');
  await t.shot(`${n}-6-speichern`);
  await t.tap('Speichern');
  const s = await t.saved();
  const m = readModel(s.name, s.data);
  expect(s.name).toBe('Eierkopf Teilo.3mf');
  expect(m.parts.map((p) => p.slot).sort()).toEqual([2, 3, 4, 4, 6]);
  const f = figure();
  expect(Math.abs(m.parts.reduce((a, p) => a + volume(p), 0) / volume(f) - 1)).toBeLessThan(0.03); // clearance
  m.parts.forEach((p) => expect(openEdges(p.tri)).toBe(0));
  await t.page.getByRole('button', { name: /Filament 6, ändern/ }).click();
  await t.shot(`${n}-7-spulen`);
  await t.tap('Filament 9');
  expect(await t.page.getByRole('button', { name: /Filament 9, ändern/ }).count()).toBe(1);
  // Folding must not lose work.
  await t.page.setViewportSize(n === 'zu' ? FOLDS[1][1] : FOLDS[0][1]);
  expect(await t.page.locator('.parts li').count()).toBe(5);
  await t.shot(`${n}-8-umgeklappt`);
  // Nothing overflows sideways.
  expect(await t.page.evaluate(() => [...document.querySelectorAll('.panel *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);
  expect(t.errors).toEqual([]);
  expect(t.outside).toEqual([]);
}, 60000);

test('stl has no colours; dragging the plane, sharing, broken files, back key', async () => {
  const t = await start(FOLDS[0][1]);
  await t.load({ name: 'Kugel.stl', mimeType: 'model/stl', buffer: Buffer.from(writeStl({ ...figure(), paint: null })) });
  await t.tap('Nach Farbe teilen');
  await t.page.getByText('sind keine Farben gespeichert').waitFor();
  await t.tap('Zurück');
  await t.tap('Schneiden');
  const field = t.page.getByRole('textbox', { name: 'Höhe über dem Boden' });
  const before = parseFloat((await field.inputValue()).replace(',', '.'));
  const box = (await t.page.locator('.view').boundingBox())!;
  await t.page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.72);
  // Find the visible rim of the plane in front of the model.
  let moved = before;
  for (const y of [0.6, 0.64, 0.68, 0.56]) {
    await t.page.mouse.move(box.width / 2, box.y + box.height * y);
    await t.page.mouse.down();
    await t.page.mouse.move(box.width / 2, box.y + box.height * y - 40, { steps: 5 });
    await t.page.mouse.up();
    moved = parseFloat((await field.inputValue()).replace(',', '.'));
    if (moved !== before) break;
  }
  expect(moved).toBeGreaterThan(before);
  expect(await t.page.evaluate(() => (window as any).teiloBack())).toBe(true);
  expect(await t.page.evaluate(() => (window as any).teiloBack())).toBe(false);
  await t.tap('Speichern');
  await t.page.getByText('STL', { exact: true }).click();
  await t.tap('Senden');
  const s = await t.saved();
  expect([s.name, s.share]).toEqual(['Kugel.stl', true]);
  await t.page.locator('input.file').setInputFiles({ name: 'x.3mf', mimeType: 'x/y', buffer: Buffer.from('kaputt') });
  await t.page.getByText('beschädigt').waitFor();
  expect(await t.page.locator('.parts li').count()).toBe(1);
}, 60000);

test('file handed over by another app; cancelling keeps the model', async () => {
  const t = await start(FOLDS[1][1]);
  await t.page.route('**/inbox/1', (r: any) => r.fulfill({ body: file().buffer }));
  await t.page.evaluate(() => (window as any).teiloOpen('./inbox/1', 'Von WhatsApp.3mf'));
  await t.page.getByRole('heading', { name: 'Von WhatsApp' }).waitFor();
  await t.tap('Nach Farbe teilen');
  await t.page.evaluate(() => { [...document.querySelectorAll('button')].find((b) => b.textContent === 'Teilen')!.click(); [...document.querySelectorAll('button')].find((b) => b.textContent === 'Abbrechen')!.click(); });
  await expect.poll(() => t.page.locator('.busy').isHidden()).toBe(true);
  await t.tap('Teilen');
  await expect.poll(() => t.page.locator('.parts li').count(), { timeout: 15000 }).toBe(4);
  expect(t.errors).toEqual([]);
}, 60000);

test.each(FOLDS)('no colours: paint, split, connect (%s)', async (n, size) => {
  const t = await start(size);
  await t.load({ name: 'Kugel.stl', mimeType: 'model/stl', buffer: Buffer.from(writeStl({ ...figure(), paint: null })) });
  await t.tap('Nach Farbe teilen');
  await t.shot(`${n}-10-ohne-farbe`);
  await t.tap('Bemalen');
  await t.page.getByText('Pinsel', { exact: true }).click();
  await t.page.getByRole('textbox', { name: 'Pinselgröße' }).fill('12');
  await t.page.getByRole('textbox', { name: 'Pinselgröße' }).press('Enter');
  const b = (await t.page.locator('.view').boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height * 0.5;
  await t.page.mouse.move(x - 30, y);
  await t.page.mouse.down();
  await t.page.mouse.move(x + 30, y - 10, { steps: 8 });
  await t.shot(`${n}-11-pinsel`);
  await t.page.mouse.up();
  await t.shot(`${n}-12-bemalt`);
  await t.tap('Rückgängig');
  await t.page.getByRole('heading', { name: 'Bemalen' }).waitFor();
  await t.tap('Wiederholen');
  await t.tap('Nach Farbe teilen');
  await t.shot(`${n}-13-teilen`);
  await t.tap('Teilen');
  await expect.poll(() => t.page.locator('.parts li').count(), { timeout: 15000 }).toBe(2);
  await t.shot(`${n}-14-fertig`);
  await t.tap(/^Kugel \d/);
  await t.tap('Schneiden');
  await t.page.getByText('Dübel', { exact: true }).click();
  await t.tap('Schneiden');
  await expect.poll(() => t.page.locator('.parts li').count(), { timeout: 15000 }).toBeGreaterThan(3);
  await t.page.getByRole('button', { name: /^Dübel 1 \d/ }).waitFor();
  await t.shot(`${n}-15-duebel`);
  await t.tap('Zapfen setzen');
  await t.shot(`${n}-16-zapfen`);
  await t.tap('Zurück');
  await t.tap('Speichern');
  await t.tap('Speichern');
  const s = await t.saved(), m = readModel(s.name, s.data);
  m.parts.forEach((p) => expect(openEdges(p.tri)).toBe(0));
  expect(await t.page.evaluate(() => [...document.querySelectorAll('.panel *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);
  expect(t.errors).toEqual([]);
  expect(t.outside).toEqual([]);
}, 60000);

test('colours that are separate parts already: explained, and pins can be added', async () => {
  const t = await start(FOLDS[0][1]);
  const parts = splitByColor(figure(), { base: 0, depth: 2, clearance: 0 }).parts.map((p, i) => ({ ...p, id: i + 1 }));
  await t.load({ name: 'Getrennt.3mf', mimeType: 'model/3mf', buffer: Buffer.from(write3mf('Getrennt', parts, false)) });
  await t.tap('Nach Farbe teilen');
  await t.page.getByText('schon ein eigenes Teil').waitFor();
  await t.shot('zu-17-schon-getrennt');
  await t.page.locator('.scroll').getByRole('button', { name: 'Zapfen setzen' }).click();
  await t.tap('Setzen');
  await t.page.getByText(/Zapfen gesetzt/).waitFor({ timeout: 15000 });
  await t.shot('zu-18-verbunden');
  expect(t.errors).toEqual([]);
}, 60000);
