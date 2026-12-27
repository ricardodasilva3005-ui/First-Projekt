export type Attrs = Record<string, string>;

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const unescapeXml = (s: string) =>
  s.includes('&')
    ? s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
        if (e[0] !== '#') return ENT[e] ?? all;
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
      })
    : s;
export const escapeXml = (s: string) =>
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const local = (s: string) => { const i = s.indexOf(':'); return i < 0 ? s : s.slice(i + 1); };

/** Minimal streaming reader: 3MF files can hold millions of tags, so no DOM is built. Prefixes are dropped. */
export function scanXml(src: string, open: (name: string, attrs: Attrs) => void, close: (name: string) => void): void {
  let i = 0;
  for (;;) {
    i = src.indexOf('<', i);
    if (i < 0) return;
    const c = src.charCodeAt(i + 1);
    if (c === 33) { // <!
      const comment = src.startsWith('<!--', i), cdata = src.startsWith('<![CDATA[', i);
      const e = src.indexOf(comment ? '-->' : cdata ? ']]>' : '>', i);
      if (e < 0) return;
      i = e + 1;
      continue;
    }
    if (c === 63) { i = src.indexOf('?>', i); if (i < 0) return; continue; }
    if (c === 47) {
      const e = src.indexOf('>', i);
      if (e < 0) return;
      close(local(src.slice(i + 2, e).trim()));
      i = e + 1;
      continue;
    }
    let j = i + 1;
    while (j < src.length && !isBreak(src.charCodeAt(j))) j++;
    const name = local(src.slice(i + 1, j));
    const attrs: Attrs = {};
    let selfClose = false;
    for (;;) {
      while (src.charCodeAt(j) <= 32) j++;
      const ch = src.charCodeAt(j);
      if (Number.isNaN(ch)) return;
      if (ch === 62) { j++; break; }
      if (ch === 47) { selfClose = true; j++; continue; }
      const eq = src.indexOf('=', j);
      if (eq < 0) return;
      let q = eq + 1;
      while (src.charCodeAt(q) <= 32) q++;
      const quote = src[q];
      if (quote !== '"' && quote !== "'") return;
      const end = src.indexOf(quote, q + 1);
      if (end < 0) return;
      attrs[local(src.slice(j, eq).trim())] = src.slice(q + 1, end);
      j = end + 1;
    }
    open(name, attrs);
    if (selfClose) close(name);
    i = j;
  }
}
const isBreak = (c: number) => c <= 32 || c === 62 || c === 47;
