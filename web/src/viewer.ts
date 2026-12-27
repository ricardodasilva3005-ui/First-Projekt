import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { bounds } from './core/mesh';
import type { Dab } from './core/brush';
import { Part } from './core/types';

export interface Plane { normal: THREE.Vector3; point: THREE.Vector3 }

export class Viewer {
  private renderer = new THREE.WebGLRenderer({ antialias: true });
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 0.1, 10000);
  private controls: OrbitControls;
  private meshes = new Map<number, { mesh: THREE.Mesh; part: Part; look: string }>();
  private bed = new THREE.Group();
  private cut: THREE.Mesh;
  private queued = false;
  private cutSize = 1;
  onPick: (id: number | null, face: number) => void = () => {};
  /** While set, a finger on the model paints instead of turning the view. */
  brush: { radius: number; color: string } | null = null;
  onStroke: (id: number, dabs: Dab[]) => void = () => {};
  private dabs: THREE.InstancedMesh | null = null;
  private apart = 0;
  /** Called with the distance in mm the plane was dragged along its normal. */
  onDragPlane: (mm: number) => void = () => {};

  constructor(private box: HTMLElement) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor('#c5d0d1');
    this.renderer.domElement.setAttribute('aria-label', '3D-Ansicht des Modells');
    box.append(this.renderer.domElement);
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener('change', () => this.draw());
    const sun = new THREE.DirectionalLight('#ffffff', 2.2);
    sun.position.set(-0.6, 0.9, 1);
    this.camera.add(sun);
    this.scene.add(this.camera, new THREE.HemisphereLight('#ffffff', '#8c9a9c', 1.7), this.bed);
    this.cut = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: '#f2813a', transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false }));
    this.cut.add(new THREE.LineSegments(new THREE.EdgesGeometry(this.cut.geometry), new THREE.LineBasicMaterial({ color: '#b04a0c' })));
    this.cut.visible = false;
    this.scene.add(this.cut);
    new ResizeObserver(() => this.resize()).observe(box);
    document.addEventListener('visibilitychange', () => this.draw());
    this.renderer.domElement.addEventListener('webglcontextrestored', () => this.draw());
    this.pointer();
  }

  private resize() {
    const w = this.box.clientWidth, h = this.box.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera); // no blank frame while unfolding
  }

  draw() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.renderer.render(this.scene, this.camera); });
  }

  private ray(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const c = new THREE.Raycaster();
    c.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera);
    return c;
  }

  private pointer() {
    const el = this.renderer.domElement;
    let start: { x: number; y: number; t: number } | null = null;
    let drag: { id: number; x: number; y: number; dir: THREE.Vector2 } | null = null;
    let stroke: { pointer: number; id: number; mesh: THREE.Object3D; dabs: Dab[] } | null = null;
    const active = new Set<number>();
    const hits = (e: PointerEvent, on = [...this.meshes.values()].map((m) => m.mesh as THREE.Object3D).filter((m) => m.visible)) => this.ray(e).intersectObjects(on, false)[0];
    const dab = (e: PointerEvent, h = hits(e, stroke ? [stroke.mesh] : [])) => {
      if (!stroke || !h?.face) return;
      const p = h.point.clone().sub(stroke.mesh.position), last = stroke.dabs[stroke.dabs.length - 1];
      if (last && p.distanceTo(new THREE.Vector3(...last.p)) < this.brush!.radius / 4) return;
      stroke.dabs.push({ p: p.toArray(), n: h.face.normal.toArray() });
      this.preview(h.point, h.face.normal, stroke.dabs.length);
    };
    const endStroke = () => { stroke = null; this.controls.enabled = true; this.preview(null); };
    // Capture phase: decides before OrbitControls sees the event.
    el.addEventListener('pointerdown', (e) => {
      active.add(e.pointerId);
      start = active.size === 1 ? { x: e.clientX, y: e.clientY, t: e.timeStamp } : null;
      if (stroke) return endStroke(); // second finger: not a stroke after all
      if (this.brush && active.size === 1) {
        const h = hits(e);
        if (!h) return;
        stroke = { pointer: e.pointerId, id: h.object.userData.id, mesh: h.object, dabs: [] };
        this.controls.enabled = false;
        el.setPointerCapture(e.pointerId);
        return dab(e, h);
      }
      if (!this.cut.visible || active.size > 1) { if (drag) { drag = null; this.controls.enabled = true; } return; }
      if (!this.ray(e).intersectObject(this.cut, false).length) return;
      // Screen direction and length of one millimetre along the normal.
      const n = new THREE.Vector3(0, 0, 1).applyQuaternion(this.cut.quaternion);
      const a = this.cut.position.clone().project(this.camera), b = this.cut.position.clone().addScaledVector(n, this.cutSize / 10).project(this.camera);
      const dir = new THREE.Vector2((b.x - a.x) * el.clientWidth / 2, -(b.y - a.y) * el.clientHeight / 2).divideScalar(this.cutSize / 10);
      if (dir.length() * this.cutSize < 40) return; // seen head-on: rotate the view instead
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dir };
      this.controls.enabled = false;
      el.setPointerCapture(e.pointerId);
    }, true);
    el.addEventListener('pointermove', (e) => {
      if (stroke?.pointer === e.pointerId) return dab(e);
      if (drag?.id !== e.pointerId) return;
      const d = new THREE.Vector2(e.clientX - drag.x, e.clientY - drag.y);
      drag.x = e.clientX; drag.y = e.clientY;
      this.onDragPlane(d.dot(drag.dir) / drag.dir.lengthSq());
    });
    const end = (e: PointerEvent) => {
      active.delete(e.pointerId);
      if (stroke?.pointer === e.pointerId) {
        const s = stroke;
        endStroke(); start = null;
        if (e.type === 'pointerup' && s.dabs.length) this.onStroke(s.id, s.dabs);
        return;
      }
      const wasDrag = drag?.id === e.pointerId;
      if (wasDrag) { drag = null; this.controls.enabled = true; }
      if (e.type === 'pointerup' && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 8 && e.timeStamp - start.t < 400) {
        const hit = hits(e);
        this.onPick(hit ? (hit.object.userData.id as number) : null, hit?.faceIndex ?? 0);
      }
      start = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  show(parts: Part[], colors: string[], selected: Set<number>) {
    const ids = new Set(parts.map((p) => p.id));
    for (const [id, m] of this.meshes) if (!ids.has(id)) this.remove(id, m.mesh);
    for (const p of parts) {
      const used = p.paint ? colors.join() : colors[p.slot - 1];
      const look = `${p.slot}|${used}`;
      let m = this.meshes.get(p.id);
      if (m && (m.look !== look || m.part.pos !== p.pos || m.part.paint !== p.paint)) { this.remove(p.id, m.mesh); m = undefined; }
      if (!m) {
        const mesh = build(p, colors);
        mesh.userData.id = p.id;
        this.scene.add(mesh);
        this.meshes.set(p.id, (m = { mesh, part: p, look }));
      }
      m.mesh.visible = p.visible;
      const mat = m.mesh.material as THREE.MeshStandardMaterial;
      const dim = selected.size > 0 && !selected.has(p.id);
      mat.transparent = dim;
      mat.opacity = dim ? 0.35 : 1;
      mat.needsUpdate = true;
    }
    this.explode(this.apart);
  }

  /** Moves the parts away from their common centre, for viewing only. */
  explode(f: number) {
    this.apart = f;
    const all = [...this.meshes.values()], mid = (p: { pos: Float32Array }[]) => { const b = bounds(p); return b.min.map((x, i) => (x + b.max[i]) / 2); };
    const c = f && all.length > 1 ? mid(all.map((m) => m.part)) : null;
    for (const m of all) {
      if (!c) { m.mesh.position.set(0, 0, 0); continue; }
      const k = (m.mesh.userData.mid ??= mid([m.part])) as number[];
      m.mesh.position.set((k[0] - c[0]) * f, (k[1] - c[1]) * f, (k[2] - c[2]) * f);
    }
    this.draw();
  }

  /** Shows the running stroke as discs until it becomes paint. */
  private preview(at: THREE.Vector3 | null, normal?: THREE.Vector3, count = 0) {
    if (!at) {
      if (this.dabs) { this.scene.remove(this.dabs); this.dabs.geometry.dispose(); (this.dabs.material as THREE.Material).dispose(); this.dabs.dispose(); this.dabs = null; }
      return this.draw();
    }
    const max = 600, { radius, color } = this.brush!;
    if (!this.dabs) {
      this.dabs = new THREE.InstancedMesh(new THREE.CircleGeometry(radius, 28), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), max);
      this.dabs.frustumCulled = false;
      this.scene.add(this.dabs);
    }
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal!);
    this.dabs.setMatrixAt((count - 1) % max, new THREE.Matrix4().compose(at.clone().addScaledVector(normal!, radius * 0.02), q, new THREE.Vector3(1, 1, 1)));
    this.dabs.count = Math.min(count, max);
    this.dabs.instanceMatrix.needsUpdate = true;
    this.draw();
  }

  private remove(id: number, mesh: THREE.Mesh) {
    this.scene.remove(mesh);
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
    this.meshes.delete(id);
  }

  fit(parts: Part[]) {
    if (!parts.length) return;
    const b = bounds(parts);
    const c = new THREE.Vector3(...b.min).add(new THREE.Vector3(...b.max)).multiplyScalar(0.5);
    const size = Math.max(new THREE.Vector3(...b.max).distanceTo(new THREE.Vector3(...b.min)), 0.01);
    const narrow = Math.min(1, this.camera.aspect);
    const dist = (size * 0.56) / Math.tan(THREE.MathUtils.degToRad(17.5)) / narrow;
    this.camera.position.copy(c).add(new THREE.Vector3(-0.55, -1, 0.6).normalize().multiplyScalar(dist));
    this.camera.near = size / 100;
    this.camera.far = dist * 20;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(c);
    this.controls.minDistance = size / 20;
    this.controls.maxDistance = dist * 6;
    this.controls.update();
    // Bed: 10 mm squares below the model
    this.bed.traverse((o) => { if (o instanceof THREE.LineSegments) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
    this.bed.clear();
    const step = 10 ** Math.max(0, Math.ceil(Math.log10(size / 40))) * 1;
    const cells = Math.max(6, Math.ceil((size * 1.6) / step / 2) * 2);
    const grid = new THREE.GridHelper(cells * step, cells, '#7e9194', '#a9b8ba');
    grid.rotation.x = Math.PI / 2;
    grid.position.set(c.x, c.y, b.min[2] - size * 0.0015);
    this.bed.add(grid);
    this.draw();
  }

  plane(p: Plane | null, size = 1) {
    this.cut.visible = !!p;
    if (p) {
      this.cutSize = size;
      this.cut.scale.setScalar(size * 1.15);
      this.cut.position.copy(p.point);
      this.cut.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), p.normal);
    }
    this.draw();
  }
}

function build(p: Part, colors: string[]): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  const mat = new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.75, metalness: 0 });
  if (p.paint) {
    const pos = new Float32Array(p.tri.length * 3), col = new Uint8Array(p.tri.length * 3);
    const lin = colors.map((c) => { const k = new THREE.Color(c); return [k.r, k.g, k.b].map((x) => Math.round(x * 255)); });
    for (let i = 0; i < p.tri.length; i++) {
      const c = lin[(p.paint[Math.floor(i / 3)] || p.slot) - 1];
      for (let k = 0; k < 3; k++) { pos[i * 3 + k] = p.pos[p.tri[i] * 3 + k]; col[i * 3 + k] = c[k]; }
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
    mat.vertexColors = true;
  } else {
    g.setAttribute('position', new THREE.BufferAttribute(p.pos, 3));
    g.setIndex(new THREE.BufferAttribute(p.tri, 1));
    mat.color.set(colors[p.slot - 1]);
  }
  return new THREE.Mesh(g, mat);
}
