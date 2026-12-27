# Teilo Stufe 1 Implementation Plan

> Execution: native, in one session (the user approved the design and said to start). Test first per task.

**Goal:** An offline Android app that opens 3MF/STL/OBJ, splits by colour, cuts with a plane and saves for Anycubic Slicer Next.

**Architecture:** `web/` holds a framework-free TypeScript app: a pure core (`src/core`), a Web Worker running the core, and a three.js UI. `android/` is a Kotlin WebView shell that bundles the built web app and provides files, save and share.

**Tech Stack:** TypeScript, Vite, Vitest, three.js, manifold-3d (WASM), fflate; Kotlin, androidx.webkit; Gradle.

**Spec:** `docs/superpowers/specs/2026-12-27-teilo-design.md`

## Global Constraints
- No INTERNET permission; no request leaves `https://appassets.androidplatform.net`.
- Package `app.teilo.mobile`, minSdk 29. UI text in German.
- Slots are 1..16; triangle slot 0 means "uses the part's slot".
- Colour depth default 2 mm; clearance 0..0.5 mm, default 0.
- No code copied from AnycubicSlicerNext (AGPL); format facts only.
- The signing key never enters the repository.

## Review Focus
- Zip/XML with hostile sizes or truncated data -> readable error, no hang.
- Colour patch on thin wall -> depth limited, does not break through to the other side.
- Two patches of one colour touching at one vertex -> still closed solids.
- Mirrored transforms in 3MF -> outward normals after loading.
- Cut plane missing the part -> message, nothing changed.

## Shared types (`web/src/core/types.ts`)
```ts
interface Part { id: number; name: string; slot: number; visible: boolean;
  pos: Float32Array; tri: Uint32Array; paint: Uint8Array | null } // paint: slot per triangle
interface Model { parts: Part[]; colors: string[]; notes: string[] } // colors[slot-1] = '#rrggbb'
```

### Task 1: Paint codes — `core/paint.ts`, `tests/paint.test.ts`
- [ ] `decodePaint(code: string): Leaf[]` with leaves as barycentric corners and state; `encodeSlot(n: number): string`
- [ ] `conform(pos, tri, codes): {pos, tri, paint}` subdivides and removes T-junctions
- [ ] Tests: "4"->1, "8"->2, "0C"->3, "DC"->16; every split kind keeps area; closed cube with one split triangle stays closed

### Task 2: Reading — `core/read3mf.ts`, `core/readMesh.ts`, `tests/read.test.ts`
- [ ] `readModel(name: string, data: Uint8Array): Model`; errors are `TeiloError` with German text
- [ ] Tests: units, nested components, `p:path`, mirrored transform, part extruder, Bambu and Prusa paint, colorgroup, basematerials, binary STL whose header starts with "solid", ASCII STL, OBJ with n-gons and negative indices, broken files

### Task 3: Writing — `core/write.ts`, `tests/write.test.ts`
- [ ] `write3mf(parts, colors): Uint8Array`, `writeStl(part): Uint8Array`
- [ ] Tests: round trip keeps part count, names, slots, triangle paint

### Task 4: Solids — `core/solid.ts`, `tests/solid.test.ts`
- [ ] `toSolid(part)`, `cutPart(part, normal, offset): Part[]`, `splitByColor(part, {base, depth, clearance}): Part[]`, `slotAreas(part)`
- [ ] Repair: weld, drop degenerate faces, orient, fill holes, else `TeiloError`
- [ ] Tests: closed results, volume conserved to 0.1 %, thin wall, cube with one coloured face, three colours meeting, vertex-touching patches, clearance reduces volume, cut keeps paint and gives caps the part slot

### Task 5: Worker, history, UI — `worker.ts`, `history.ts`, `viewer.ts`, `main.ts`, `style.css`, `index.html`
- [ ] Undo/redo limited by bytes; cancel terminates the worker and keeps the model
- [ ] Playwright run at 412x1000 and 900x1000 through open -> split -> cut -> undo -> save

### Task 6: Android shell and build — `android/`, `.github/workflows/apk.yml`
- [ ] Open dialog, VIEW/SEND intents, save dialog, share sheet, no recreate on fold/unfold
- [ ] CI runs tests, builds the APK and fails if INTERNET permission is present
- [ ] Licences page generated from the bundled packages
