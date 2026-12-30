# Leviathan Chase: split gorge run

Three.js (WebGL2) + React/Vite. Specimen bodies come from Demo 1 (`egoistinbox-hue/Frontier`,
`03_LeviathanSpecimens`) and live in `src/specimens/`; their geometry is unchanged.

## Remainder mechanic

This is the remainder mechanic. It is for the middle and the end — the last, the rest of the group
behind the leaders.

The other remaining things here are a proper canyon: rock formations and tunnels.

## Where things are

| What | File |
| --- | --- |
| Attack director: chase, ambush, fork herding, ring trap, grab/crush, open lane, avoidance | `src/game/pack.ts` |
| Head locomotion (turn radius, roll limit, forward-only) | `src/game/leviathan.ts` |
| Game state without rendering (20 vehicles, grabs, collisions) | `src/game/sim.ts`, `vehicle.ts`, `driver.ts` |
| Route: variable width, 2/3-way splits, tunnels, flyover bridge, mesh-exact ground | `src/game/world.ts` |
| Spline-built arches, hoodoos, fins, chockstones, portals, bridge rocks | `src/game/formations.ts` |
| Shattering arches, cliff rockfall, rubble physics | `src/game/rockfall.ts` |
| Rock, rubble, tunnel vault and bridge deck rendering | `src/game/rockview.ts` |
| Vehicle model (instanced), cube dissolve | `src/game/fleet.ts`, `shatter.ts` |
| Synthesised audio | `src/game/audio.ts` |
| Rendering, camera, surface breaches | `src/game/engine.ts`, `scenery.ts`, `fx.ts` |

Attacks are fully automatic. Press G for gizmos.

## Headless behaviour check

    npm exec -- esbuild scripts/sim-check.ts --bundle --platform=node --outfile=/tmp/sim.cjs && node /tmp/sim.cjs all 150

## Mechanics

- The player's truck respawns 1.4 s after it is destroyed, with a 3.5 s shield. `T` resets a stuck truck.
- `Shift` burns nitro; it refills quickly under arches, the bridge and tunnel roofs.
- Leviathans charge arches ahead of the field; bodies and heads also break them. Debris blocks about half the road.
- Heads ploughing into a cliff shake rock loose (a red ring marks the landing).
- AI trucks that make no progress for 6 s are put back on the road.

    npm exec -- esbuild scripts/route-check.ts --bundle --platform=node --outfile=/tmp/route.cjs && node /tmp/route.cjs 120

## Known limits

- Body clearance is enforced by steering plus a bounded correction; it is not proven. Jaws, legs and fins are
  not collision shapes.
- The open lane is kept by arching chasers over it; avoidance and turn limits can still leave a few percent of
  body samples low in it. Forks and trap rings close lanes on purpose.
- Rival drivers can still snag on rock and rubble; the recovery step above hides it.
- Leviathans pass through the rock between split roads and through tunnel roofs (they are burrowers).
- Not profiled on real GPU hardware.
