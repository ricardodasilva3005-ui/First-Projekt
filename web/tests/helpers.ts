type M = { pos: Float32Array; tri: Uint32Array };

export function cube(s: number, o: [number, number, number] = [0, 0, 0]): M {
  const pos = new Float32Array(24);
  for (let i = 0; i < 8; i++) {
    pos[i * 3] = o[0] + (i & 1 ? s : 0);
    pos[i * 3 + 1] = o[1] + (i & 2 ? s : 0);
    pos[i * 3 + 2] = o[2] + (i & 4 ? s : 0);
  }
  // order: bottom, top, front(y0), back(y1), left(x0), right(x1)
  const tri = new Uint32Array([
    0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4,
    2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5,
  ]);
  return { pos, tri };
}

export function sphere(r: number, n = 24): M {
  const p: number[] = [0, 0, r];
  const t: number[] = [];
  const rings = n / 2;
  for (let i = 1; i < rings; i++) for (let j = 0; j < n; j++) {
    const a = (Math.PI * i) / rings, b = (2 * Math.PI * j) / n;
    p.push(r * Math.sin(a) * Math.cos(b), r * Math.sin(a) * Math.sin(b), r * Math.cos(a));
  }
  p.push(0, 0, -r);
  const last = p.length / 3 - 1, v = (i: number, j: number) => 1 + (i - 1) * n + (j % n);
  for (let j = 0; j < n; j++) {
    t.push(0, v(1, j), v(1, j + 1));
    for (let i = 1; i < rings - 1; i++) t.push(v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j), v(i + 1, j + 1), v(i, j + 1));
    t.push(last, v(rings - 1, j + 1), v(rings - 1, j));
  }
  return { pos: new Float32Array(p), tri: new Uint32Array(t) };
}

export function area({ pos, tri }: M): number {
  let s = 0;
  for (let i = 0; i < tri.length; i += 3) {
    const [a, b, c] = [tri[i] * 3, tri[i + 1] * 3, tri[i + 2] * 3];
    const u = [0, 1, 2].map((k) => pos[b + k] - pos[a + k]), v = [0, 1, 2].map((k) => pos[c + k] - pos[a + k]);
    s += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  return s;
}

export function volume({ pos, tri }: M): number {
  let s = 0;
  for (let i = 0; i < tri.length; i += 3) {
    const [a, b, c] = [tri[i] * 3, tri[i + 1] * 3, tri[i + 2] * 3];
    s += pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1])
       + pos[a + 1] * (pos[b + 2] * pos[c] - pos[b] * pos[c + 2])
       + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
  }
  return s / 6;
}

/** Directed edges without an opposite partner. 0 = closed. */
export function openEdges(tri: Uint32Array): number {
  const m = new Map<string, number>();
  for (let i = 0; i < tri.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = tri[i + k], b = tri[i + ((k + 1) % 3)];
    m.set(`${a},${b}`, (m.get(`${a},${b}`) ?? 0) + 1);
  }
  let open = 0;
  for (const [k, n] of m) {
    const [a, b] = k.split(',');
    open += Math.max(0, n - (m.get(`${b},${a}`) ?? 0));
  }
  return open;
}
