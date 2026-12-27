import { writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { write3mf } from '../src/core/write';
import { sphere } from '../tests/helpers';
/** FIXTURE=path writes a small painted model for the device test. */
test.runIf(process.env.FIXTURE)('write fixture', () => {
  const m = sphere(20, 40), paint = Uint8Array.from({ length: m.tri.length / 3 }, (_, i) => { const z = m.pos[m.tri[i * 3] * 3 + 2]; return z > 10 ? 2 : z < -10 ? 3 : 0; });
  writeFileSync(process.env.FIXTURE!, write3mf('Kugel', [{ id: 1, name: 'Kugel', slot: 1, visible: true, ...m, paint }], false));
});
