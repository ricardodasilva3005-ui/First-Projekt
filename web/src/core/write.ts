import { strToU8, zipSync } from 'fflate';
import { encodeSlot } from './paint';
import { Part } from './types';
import { escapeXml } from './xml';

const num = (x: number) => String(+x.toPrecision(9));

/**
 * One 3MF for Anycubic Slicer Next, OrcaSlicer and Bambu Studio.
 * separate=false: one object made of parts that stay together (multi-colour print).
 * separate=true: one object per part that can be placed on its own.
 */
export function write3mf(title: string, parts: Part[], separate: boolean): Uint8Array {
  const chunks: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="de-DE" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n<metadata name="Application">Teilo</metadata>\n<resources>\n',
  ];
  parts.forEach((p, n) => {
    chunks.push(`<object id="${n + 1}" type="model" name="${escapeXml(p.name)}"><mesh><vertices>\n`);
    for (let i = 0; i < p.pos.length; i += 3) chunks.push(`<vertex x="${num(p.pos[i])}" y="${num(p.pos[i + 1])}" z="${num(p.pos[i + 2])}"/>\n`);
    chunks.push('</vertices><triangles>\n');
    for (let i = 0; i < p.tri.length; i += 3) {
      const s = p.paint?.[i / 3] ?? 0;
      chunks.push(`<triangle v1="${p.tri[i]}" v2="${p.tri[i + 1]}" v3="${p.tri[i + 2]}"${s && s !== p.slot ? ` paint_color="${encodeSlot(s)}"` : ''}/>\n`);
    }
    chunks.push('</triangles></mesh></object>\n');
  });
  const groups = separate ? parts.map((_, i) => [i]) : [parts.map((_, i) => i)];
  const groupId = (g: number) => parts.length + 1 + g;
  groups.forEach((g, i) => chunks.push(`<object id="${groupId(i)}" type="model"><components>${g.map((n) => `<component objectid="${n + 1}"/>`).join('')}</components></object>\n`));
  chunks.push('</resources>\n<build>\n', ...groups.map((_, i) => `<item objectid="${groupId(i)}"/>\n`), '</build>\n</model>\n');

  let cfg = '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n';
  const meta = (k: string, v: string | number) => `<metadata key="${k}" value="${escapeXml(String(v))}"/>`;
  groups.forEach((g, i) => {
    cfg += `<object id="${groupId(i)}">${meta('name', separate ? parts[g[0]].name : title)}${meta('extruder', parts[g[0]].slot)}\n`;
    for (const n of g) cfg += `<part id="${n + 1}" subtype="normal_part">${meta('name', parts[n].name)}${meta('extruder', parts[n].slot)}</part>\n`;
    cfg += '</object>\n';
  });
  cfg += '</config>\n';

  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="config" ContentType="text/xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(chunks.join('')),
    'Metadata/model_settings.config': strToU8(cfg),
  }, { level: 4 });
}

export function writeStl(p: Part): Uint8Array {
  const n = p.tri.length / 3;
  const out = new Uint8Array(84 + n * 50), v = new DataView(out.buffer);
  out.set(strToU8('Teilo'));
  v.setUint32(80, n, true);
  for (let i = 0; i < n; i++) {
    const [a, b, c] = [0, 1, 2].map((k) => p.tri[i * 3 + k] * 3);
    const q = p.pos;
    const ux = q[b] - q[a], uy = q[b + 1] - q[a + 1], uz = q[b + 2] - q[a + 2];
    const wx = q[c] - q[a], wy = q[c + 1] - q[a + 1], wz = q[c + 2] - q[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, l = Math.hypot(nx, ny, nz) || 1;
    let o = 84 + i * 50;
    for (const x of [nx / l, ny / l, nz / l, q[a], q[a + 1], q[a + 2], q[b], q[b + 1], q[b + 2], q[c], q[c + 1], q[c + 2]]) { v.setFloat32(o, x, true); o += 4; }
  }
  return out;
}
