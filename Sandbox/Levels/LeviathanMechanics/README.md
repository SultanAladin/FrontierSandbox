# Leviathan Chase: the gorge run

Three.js (WebGL2) + React/Vite. Specimen bodies come from Demo 1 (`egoistinbox-hue/Frontier`,
`03_LeviathanSpecimens`) and live in `src/specimens/`; their geometry is unchanged.

## Secondary animation

Leviathans require secondary animation.

## Where things are

| What | File |
| --- | --- |
| Attack director: chase, ambush, fork herding, ring trap, grab/crush, open lane, avoidance | `src/game/pack.ts` |
| Head locomotion (turn radius, roll limit, forward-only) | `src/game/leviathan.ts` |
| Game state without rendering (20 vehicles, grabs, collisions) | `src/game/sim.ts`, `vehicle.ts`, `driver.ts` |
| Corridor, Y forks, trap bowls, ambush rock stacks | `src/game/world.ts` |
| Vehicle model (instanced), cube dissolve | `src/game/fleet.ts`, `shatter.ts` |
| Synthesised audio | `src/game/audio.ts` |
| Rendering, camera, surface breaches | `src/game/engine.ts`, `scenery.ts`, `fx.ts` |

Attacks are fully automatic. Press G for gizmos.

## Headless behaviour check

    npm exec -- esbuild scripts/sim-check.ts --bundle --platform=node --outfile=/tmp/sim.cjs && node /tmp/sim.cjs all 150

## Known limits

- Body clearance is enforced by steering plus a bounded correction; it is not proven. Jaws, legs and fins are
  not collision shapes.
- The open lane is kept by arching chasers over it; avoidance and turn limits can still leave a few percent of
  body samples low in it. Forks and trap rings close lanes on purpose.
- Rival drivers can still snag on islands and boulders.
- Not profiled on real GPU hardware.
