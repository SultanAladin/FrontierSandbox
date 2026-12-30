# Leviathan Chase: the gorge run

Three.js (WebGL2) + React/Vite. Specimen bodies come from Demo 1 (`egoistinbox-hue/Frontier`,
`03_LeviathanSpecimens`) and live in `src/specimens/`; their geometry is unchanged.

## 1st place mechanic

This is the 1st place mechanic. It goes to the 1st place player — or to the players in front — because
it has been done here the best.

It requires that leviathans leave gaps so players can pass. Vehicles sometimes get trapped between
leviathans, and when that happens they can only wait.

## Where things are

| What | File |
| --- | --- |
| Attack director: chase, ambush, fork herding, ring trap, grab/crush, open lane, avoidance | `src/game/pack.ts` |
| Head locomotion (turn radius, roll limit, forward-only) | `src/game/leviathan.ts` |
| Game state without rendering (20 vehicles, grabs, collisions) | `src/game/sim.ts`, `vehicle.ts`, `driver.ts` |
| Course: 2/3-way splits, crossover bridge, tunnels, narrows, basins | `src/game/world.ts` |
| Arches, hoodoos, natural bridges, rockfall, rubble barriers | `src/game/geology.ts` |
| Rock, bridge-deck and tunnel rendering | `src/game/geoview.ts` |
| Route minimap | `src/MiniMap.tsx` |
| Vehicle model (instanced), cube dissolve | `src/game/fleet.ts`, `shatter.ts` |
| Synthesised audio | `src/game/audio.ts` |
| Rendering, camera, surface breaches | `src/game/engine.ts`, `scenery.ts`, `fx.ts` |

Attacks are fully automatic. Press G for gizmos.

## Headless behaviour check

    npm exec -- esbuild scripts/sim-check.ts --bundle --platform=node --outfile=/tmp/sim.cjs && node /tmp/sim.cjs all 150

    npm exec -- esbuild scripts/course-check.ts --bundle --platform=node --outfile=/tmp/course.cjs && node /tmp/course.cjs

## Known limits

- Leviathan bodies pass through tunnel vaults, bridges and divider rock; only arches react to them.
- Jaws, legs and fins are not collision shapes.
- Rival drivers can still snag briefly on rocks and rubble.
- Wheels can clip slightly at the edge of the crossover bridge deck.
- Not profiled on real GPU hardware.
