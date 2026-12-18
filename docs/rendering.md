# Rendering proof (phases 02 and 15)

## Status

- **Assets:** no robot GLB exists anywhere on this machine (searched `/`), so the lodge uses **synthetic
  fixtures**: capsule bodies, box heads, box eyes, box gifts. Every page that shows them says so.
- **Stack verified:** Threlte `@threlte/core` 8.7.0 + `@threlte/extras` 9.25.1 over `three` 0.187.0 on Svelte 5.
  `useGltf` from extras is the loader API for when models arrive (DRACO/meshopt/KTX2 options exist); nothing
  loads a GLB yet because there is none to inspect.
- **SSR:** the lodge is imported dynamically on the client (`/lodge-dev` and the room page); the server never
  touches three.js. Without WebGL the page says so and the 2D board and roster remain the controls.
- **Ownership rule:** each seat gets one slot (group or instance index) for the component's lifetime; a slot is
  never reparented to another seat. Geometry and materials are shared and disposed on unmount.

## Modes

| mode | what is animated | draw calls at 64 seats |
|---|---|---|
| active | every robot is a group (body, head, 2 eyes, ring) | 256 |
| crowd | two InstancedMeshes (bodies, heads) + one for gifts; only mine/acting/selected are groups | 15 |
| mixed | crowd + the 6 nearest seats as groups | 31 |

Blink: active robots blink on independent random clocks (eye scale); crowd heads blink via per-instance
colour. Acting seat: pulsing ember ring; selected: gold ring; mine: pine ring. Gifts glide to their holder.

## Measurements (EMULATION, 2026-12-18)

Browser: headless Chromium 1260 under Playwright with the Pixel 7 profile (380×285 canvas at dpr 2),
**software GL (SwiftShader), no GPU**, production build, lights + bobbing + blinking active.
Software GL quantises frame time to ~16.7 ms steps, so the time columns show cost ordering only, not phone
performance. Raw rows: `reports/lodge-metrics.json` (gitignored; regenerate with `npx playwright test e2e/lodge.spec.ts`).

| mode | seats | draw calls | triangles | median ms | p95 ms | startup ms | geometries | programs |
|---|---|---|---|---|---|---|---|---|
| active | 4 | 21 | 1184 | 50 | 67 | 15 | 11 | 5 |
| active | 64 | 256 | 13964 | 67 | 100 | 31 | 71 | 5 |
| crowd | 4 | 15 | 1136 | 50 | 67 | 20 | 10 | 4 |
| crowd | 64 | 15 | 13376 | 67 | 83 | 15 | 11 | 4 |
| mixed | 8 | 31 | 2048 | 50 | 83 | 16 | 13 | 4 |
| mixed | 64 | 31 | 13472 | 67 | 100 | 14 | 13 | 4 |

Mount/unmount × 5 at 32 seats (mixed): geometries 13 → 13, programs 4 → 4 (no growth).

Acceptance checks: two copies blink independently (independent phases per slot; eye scale per group) — seen
in the dev scene, not machine-asserted; selected seat stays identifiable across re-renders and actor rotation
(e2e); production build (yes); real phone (**not available**; design question); emulation labelled (yes).

## Target and bottleneck

Initial target: 30 FPS (≤ 33 ms median) on a representative phone at 64 seats. Not measurable here. Draw calls
are the known bottleneck of the naive approach (256 at 64 seats); crowd/mixed hold them at 15–31, so the
default in the room is **mixed**. If a phone misses the target, the accessible roster and board remain the
primary interface and the lodge stays optional.

## Next steps when the GLBs arrive

1. Put them under `static/models/robots/{crowd,active}/<Name>.glb`; inspect nodes, materials, clips, bounds
   with `useGltf` in `/lodge-dev` before wiring.
2. Replace the synthetic body/head with the crowd model's merged geometry for the instanced tier and the active
   model (separate mixers, Head/Eyes clips) for the group tier; attach gifts at `Hand_L`/`Hand_R`.
3. Re-run `e2e/lodge.spec.ts` and a real-phone pass; update this file.
