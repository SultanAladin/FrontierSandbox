# Frontier SDF Rock System

A complete, reusable **signed-distance-field (SDF) rock/cave terrain system** —
one mathematical field for the whole landscape, meshed with Surface Nets and
presented as a cinematic HTML demo you can also export (OBJ) into an engine.

```
field = plateau
      − gorge spline            (carves canyon + gorge + river channel)
      − slot tributary spline   (side slot canyon)
      − cave tube + chambers    (real walkable caves inside the cliff)
      − trail capsules          (rim trail + cliff switchbacks)
      + arch spline rocks       (thick feet, thin crown)
      + bridge deck + parapets  (rock overpass)
      + hoodoos / fin / chockstones / talus / boulder arrays
      + stalactites / stalagmites / columns
      ∩ domain box              (watertight)
ice formations are a second field, meshed separately (translucent material)
```

Everything you asked for is in the one showcase valley: **cave system,
canyon, gorge, slot canyon, natural arch, rock bridge/overpass, pathways
(rim trail + switchbacks + deck), hoodoos, fin, chockstones, talus cones,
buttes, stalactites/columns, frozen waterfall, ice bridge and icicles.**

---

## Where this came from (GitHub check)

You asked me to check the repo for an existing terrain editor/studio. Findings:

* **`main`** (default branch) has a single commit — the initial
  `README.md` only. There is no terrain tool on `main`.
* All previous level work lives on the **unmerged** branch
  `arena/8b3bdf98-frontiersandbox` (last commit `57f2d82` *"Add beanstalk
  level"*, 2026-12-31). Searched the full tree + code: **no terrain
  editor/studio app exists** (the only "studio" hits are the plant-inspect
  studio in CarnivorousPlants).
* The closest existing system — and clearly the "rock formation" work you
  meant — is **`Sandbox/Levels/LeviathanMechanics/remainder/`**:
  * `src/game/formations.ts` — low-poly formations built by distributing
    instanced rock chunks along splines/arcs: arches, hoodoos, fins,
    chockstones, tunnel portals, the rock flyover.
  * `src/game/world.ts` — heightfield canyon corridor (pure function of z),
    split paths, tunnels/underpasses as data tags.
  * `src/game/scenery.ts` / `rockview.ts` — streaming terrain ring, instanced
    chunk renderer, strata-band shader, tunnel vault meshes.
  (An older iteration of the same ideas is in `1st place mechanic/src/game/geology.ts`.)

This system **rebuilds those same formations as merged SDF solids**, which fixes
their structural limits:

| Old (`formations.ts`) | New (SDF) |
|---|---|
| Instanced chunks along a spline — seams, gaps, floating rocks | Spheres/slabs **smooth-unioned into the field** along the spline — one solid |
| Heightfield corridor; caves impossible | True 3D field; cave tube/chambers are **genuine voids** you can enter |
| Tunnels = separate vault meshes + portal rocks | subtracted tube + portal brow, fully connected |
| Flyover deck drawn by renderer tricks | deck slabs + parapet array unioned in the field |
| No ice, no speleothems | stalactites/columns, frozen falls, ice bridge, icicles |

The old profile shapes were kept and improved: the arch spline uses the same
squared-off ellipse (`pow(sin, 0.62)`) with thick feet/thin crown, hoodoos keep
alternating pinched soft strata under a harder caprock, chockstones still wedge
across the slot, the flyover is still a parapet-lined deck.

> Note: this work is on branch `arena/cc4f010b-frontiersandbox` (based on
> `main`), so it sits **beside** `Sandbox/Levels/` rather than inside the
> unmerged `arena/8b3bdf98` tree. Merge either branch first, then drop this
> folder under `Sandbox/Levels/SDFRockSystem/` if you want it alongside the
> other levels.

## Run the demo

No build step and no `npm install` needed (Three.js is vendored in `vendor/`,
MIT — see `vendor/THREE-LICENSE.txt`). It must be served over HTTP because it
uses ES modules/import maps:

```bash
cd Sandbox/Levels/SDFRockSystem
python3 -m http.server 8000 --bind 0.0.0.0
# open http://localhost:8000   (or use `npm start`)
```

### In the demo

* **Preset worlds** — Showcase (everything), Canyon & Gorge (desert),
  Cave System (bigger caves, camera at the mouth), Ice Gorge (snowline,
  frozen falls, ice bridge).
* **Landscape sliders** — seed, erosion detail, strata band frequency,
  canyon width, cave size, snowline. Rebuild applies them.
* **Sun azimuth/elevation** — live, no rebuild.
* **Section slice** — drag the X slice plane through the valley. This is the
  money shot: it proves the caves/arch are real volumes in the field, not a
  shell. Put it through the cave chambers (X ≈ 18…30).
* **Camera tours** — Hero vista, Canyon floor, Across the bridge, Cave mouth,
  Inside the cave, Aerial.
* **Cameras** — Orbit mode zooms **to your cursor** (smooth stop at the
  1–420 m limits), double-click any rock face to move the focus point there,
  and an **Unreal-style WASD fly camera** (`V` toggles, `Esc` exits): drag to
  look, `WASD` + `Q`/`E` to move, `Shift` to boost, wheel sets fly speed.
  Fly mode goes anywhere Orbit can't — right inside the cave.
* **Export OBJ** — downloads the baked rock (and ice) mesh with vertex
  colours, ready to drop into Blender/Unity/Godot/Unreal as a starting asset.
  `world.field(x,y,z)` also works directly as **collision/query** in code:
  negative = inside rock.

## Performance (measured, Node)

| Resolution | Cell | Grid | Field+mesh+paint | Triangles |
|---|---|---|---|---|
| Draft | 1.6 m | 61×34×77 | ~0.6 s | 38k |
| **Balanced** | **1.05 m** | **93×51×116** | **~1.2 s** | **90k** |
| Cinematic | 0.72 m | 135×74×169 | ~3.2 s | 195k |

Ice is baked on its own finer cropped grid (0.55× cell) so icicles survive
meshing (~4k tris). Rendering is one 90k-tri mesh + shadows — comfortable.

## Reusing the system in your own code

Three pure-JS modules, no DOM/Three.js dependencies (they run in Node too):

* **`src/sdf.js`** — field toolkit: `-`/`+` booleans with smooth blends
  (`smin`, `smoothSubtract`), primitives (sphere, ellipsoid, round box,
  tapered capsule, noise-deformed rock), Catmull-Rom splines, value-noise/
  fbm/ridged noise, seeded RNG.
* **`src/builders.js`** — `createWorld(opts)` returns
  `{ field(x,y,z), iceField(x,y,z), paint(...), plateauHeight(x,z), landmarks, meta }`.
  Compose your own landscape the same way:

  ```js
  import { createWorld } from "./src/builders.js";
  const world = createWorld({ seed: 42, climate: "desert", erosion: 0.9,
                              cave: true, arch: true, bridge: true, ice: false });
  const solid = world.field(x, y, z) < 0;   // <-- use as collision / gameplay query
  ```

  Options: `seed, erosion, strata, snowline, climate ("desert"|"ice"|"mixed"),
  canyonWidthScale, caveScale, cave, arch, bridge, ice, hoodoos, boulderDensity`.
  Placements are **derived from the splines** (`Channel.sampleAtZ/sampleAtT`,
  `wallPointAt`, `plateauHeight`) — move the river spline and the arch feet,
  cave mouth, trails, talus and frozen fall all follow automatically.
* **`src/mesher.js`** — `makeGrid`, `sampleFieldAsync` (chunked, with progress),
  `meshSurfaceNets` (auto-oriented winding), `colorize` (+ baked AO from the
  field), `meshToOBJ`.

### Geology notes baked into the field

* **Strata + ledges** — sedimentary bands in the paint *and* in the geometry:
  channel width is modulated by height (`Channel.widthAt`), so canyon walls
  step in/out in soft bands; plateau top is terraced (`plateauHeight`).
* **Talus** — cones banked at cliff bases plus big-block/small-scree arrays,
  kept out of the river.
* **Hoodoos** — soft layers pinch, hard layer stands proud, dark caprock slab
  (differential erosion), with scree at the foot.
* **Arch** — eroded-fin profile: buttressed feet, thinned crown, caprock slabs
  on the crown, scree at the feet.
* **Caves** — tube spline with varying radius (mouth → crawl → chambers),
  vertical oval mouth carve, lintel brow, stalactites/stalagmites where the
  corridor is tall enough, columns where they meet, a blind fissure branch.
* **Ice** — icicles root *inside* the rock they hang from (arch underside,
  bridge soffit, cave mouth arc), frozen fall sheet hugs the true wall
  (`wallPointAt`), ice bridge wedges across the slot downstream of the
  chockstones, frozen pool in the back chamber.

## Tests

```bash
node test/sdf.test.mjs    # 40 checks: primitives, booleans, spline/cave/arch/
                          # bridge solidity+voids, all presets, surface-nets mesh
npm test                  # same thing
```

## Known limitations / next steps

* Single 110×120 m diorama tile. For an infinite/streaming world, chunk the
  field (sample per-tile with a skirt) — the pure-function design makes that
  straightforward; the old `world.ts` corridor logic could drive tile layout.
* Surface Nets only (smooth organic rock). A marching-cubes variant would
  give crisper strata edges at the cost of case tables.
* OBJ export is the quick path; a glTF exporter (positions/normals/colours)
  is the natural next step for engine use.
* Erosion is band-limited noise displacement near the surface — good rock
  roughness, but no hydraulic/thermal erosion simulation.
