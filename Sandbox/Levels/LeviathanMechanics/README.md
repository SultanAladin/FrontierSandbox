# Leviathan Chase: base locomotion prototype

Target engine/renderer: **Three.js (WebGL2) + React/Vite**, not Unreal/Unity/Godot.

Specimen bodies come from Demo 1 (`egoistinbox-hue/Frontier`, `03_LeviathanSpecimens`) and live in
`src/specimens/`. Head, segment, tail and rig geometry are unchanged. Changes to the copies: procedural
textures replaced by neutral maps, bone capacity raised for length scaling, search-beam lamps stubbed.

## Where things are

| Deliverable | File |
| --- | --- |
| Species-selectable controller (turn radius, roll limit, forward-only) | `src/game/leviathan.ts` |
| Patterns, roles, encirclement, avoidance, hard clearance, lunges | `src/game/pack.ts` |
| Breach detection, depth mounds, dust/debris triggers | `src/game/engine.ts` |
| Craters, cracks, biomes (terrain and props are placeholders) | `src/game/scenery.ts`, `src/game/world.ts` |
| GPU plumes, debris, bounded raymarched dust | `src/game/fx.ts` |
| Vehicle and impulse clamps | `src/game/vehicle.ts` |
| Audio | `src/game/audio.ts` |
| Gizmos (press G) | `src/game/gizmos.ts` |

## Dust budget

Cost of raymarching grows with pixels x steps x volumes, so full-screen full-resolution fog is normally
dearer than selective plumes. Plumes get dearer through overdraw when many large sprites linger.
So: short-lived sprites for the burst, and at most 16 ellipsoid volumes (rays that miss are skipped),
rendered at `DustResolutionScale` with `RaymarchStepCount` steps and temporal reprojection, for the haze.
The Low preset is plumes only. This has not been profiled on real GPU hardware.

## Headless checks

    npm exec -- esbuild scripts/sim-check.ts --bundle --platform=node --outfile=/tmp/sim.cjs && node /tmp/sim.cjs
    npm exec -- esbuild scripts/drive-check.ts --bundle --platform=node --outfile=/tmp/drive.cjs && node /tmp/drive.cjs

## Known limits

- Clearance is enforced by steering plus a bounded correction, not proven. With default settings the check
  shows no overlap above 15% of summed radii. With 4 bodies at 2x length, about 0.13% of samples exceed it (worst 46%).
- Overlap is measured with spheres along the body; jaws, legs and fins are not collision shapes.
- "Forward-only" means speed along the body's own heading stays positive. Orbiting roles do circle in world space.
- The canyon and forest ground is treated as rock; there is no separate concrete surface.
- No species-specific abilities yet.
