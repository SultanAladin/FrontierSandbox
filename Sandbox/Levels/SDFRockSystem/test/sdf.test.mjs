/**
 * Headless checks for the SDF rock system. Run:  node test/sdf.test.mjs
 * (also runs the whole showcase field + a mini surface-nets mesh in Node,
 *  so builders.js / mesher.js are exercised exactly as in the browser.)
 */
import assert from "assert";
import {
  catmullRom, lerp, makeRng, profileAt, sdCapsule, sdEllipsoid, sdRoundBox,
  smin, smoothSubtract,
} from "../src/sdf.js";
import { DOMAIN, PRESETS, createWorld } from "../src/builders.js";
import { makeGrid, meshSurfaceNets, sampleFieldSync } from "../src/mesher.js";

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; console.log("  ✓", msg); };

console.log("sdf primitives");
ok(sdCapsule(0, 0, 0, -2, 0, 0, 1, 2, 0, 0, 1) < 0, "point on capsule axis is inside");
ok(sdCapsule(0, 3, 0, -2, 0, 0, 1, 2, 0, 0, 1) > 0, "point beside capsule is outside");
ok(sdEllipsoid(0, 0, 0, 0, 0, 0, 3, 1, 2) < 0, "ellipsoid centre inside");
ok(sdEllipsoid(0, 2.2, 0, 0, 0, 0, 3, 1, 2) > 0, "ellipsoid above short axis outside");
ok(sdRoundBox(0, 0, 0, 0, 0, 0, 2, 2, 2, 0.4) < 0, "round box centre inside");
ok(Math.abs(smin(1, 1, 2) - (1 - 0.5)) < 1e-9, "smin blends by k at the midpoint");
ok(smoothSubtract(-1, -1, 0.5) > 0, "subtracting a solid from inside it leaves void");
ok(Math.abs(profileAt([[0, 2], [1, 4]], 0.5) - 3) < 0.6, "profileAt interpolates keyframes");

console.log("splines + rng");
const rngA = makeRng("frontier-7"), rngB = makeRng("frontier-7");
ok(rngA.next() === rngB.next() && rngA.range(0, 10) === rngB.range(0, 10), "seeded RNG is reproducible");
const spline = catmullRom([[0, 0, 0], [5, 2, 0], [10, 0, 5]], 8);
ok(spline.length >= 17 && spline[0][0] === 0 && spline.at(-1)[2] === 5, "catmull-rom samples endpoints");

console.log("showcase world field (boolean structure)");
const world = createWorld({ ...PRESETS.showcase.opts, seed: 7, erosion: 0.75, strata: 1, canyonWidthScale: 1, caveScale: 1, snowline: 29 });
const F = world.field;
const L = world.landmarks;
const meta = world.meta;

// plateau solid, canyon void
ok(F(30, 18, 40) < 0, "plateau interior is solid");
const gorge = meta.river[Math.floor(meta.river.length * 0.45)];
ok(F(gorge.x, gorge.y + 4, gorge.z) > 0, "gorge air above the river is void");
ok(F(gorge.x, 22, gorge.z) > 0, "gorge cuts all the way to the rim");

// arch: crown solid, the opening under it void
const arch = meta.archSamples[Math.floor(meta.archSamples.length / 2)];
ok(F(arch.x, arch.y, arch.z) < 0, "arch crown is solid rock");
ok(F(arch.x, arch.y - arch.r - 2.5, arch.z) > 0, "under-arch opening is void");

// bridge: deck solid, below-deck void
const deck = meta.bridgeSamples[Math.floor(meta.bridgeSamples.length / 2)];
ok(F(deck[0], deck[1], deck[2]) < 0, "bridge deck is solid");
ok(F(deck[0], deck[1] - 4.5, deck[2]) > 0, "under the bridge is void");

// cave: tube centre void, wall beside it solid, chamber void
const cs = meta.caveSamples[Math.floor(meta.caveSamples.length * 0.55)];
ok(F(cs.p[0], cs.p[1], cs.p[2]) > 0, "cave tube centreline is void (a real tunnel)");
const aboveCaveY = world.plateauHeight(cs.p[0] + 3, cs.p[2]) - 4;
ok(F(cs.p[0] + 3, aboveCaveY, cs.p[2]) < 0, "rock above the cave (below plateau surface) is solid");
ok(F(cs.p[0], cs.p[1] + cs.r + 2.5, cs.p[2]) < 0, "cave ceiling rock is solid");
const ch = world.opts ? meta.chamberB : null;
ok(F(ch[0], ch[1], ch[2]) > 0, "cave chamber centre is void");

// hoodoo + fin landmarks sit in solid rock
ok(F(L.hoodoo.p[0], L.hoodoo.p[1] - 2, L.hoodoo.p[2]) < 0, "hoodoo column is solid");
ok(F(L.fin.p[0], L.fin.p[1] - 4, L.fin.p[2]) < 0, "fin blade is solid");
ok(F(L.slot.p[0], L.slot.p[1], L.slot.p[2]) < 0, "chockstone wedged in the slot is solid");

// field is (mostly) finite across the domain
let finite = true;
for (let x = -40; x <= 40 && finite; x += 8)
  for (let y = -4; y <= 36 && finite; y += 8)
    for (let z = -52; z <= 52 && finite; z += 8)
      if (!Number.isFinite(F(x, y, z))) finite = false;
ok(finite, "field finite across domain");

console.log("ice field");
ok(Number.isFinite(world.iceField(arch.x, arch.y - 3, arch.z)), "ice field finite under arch");
const iceUnderArch = world.iceField(arch.x, arch.y - arch.r - 0.9, arch.z);
ok(iceUnderArch < 2.5, "ice exists under the arch crown area (icicles)");
ok(world.iceField(40, 30, 50) > 0, "no ice floating over the far plateau");

console.log("paint produces sane colours");
{
  const out = [0, 0, 0];
  world.paint(0, 20, 0, 0, 1, 0, 1, out);
  ok(out.every((v) => v >= 0 && v <= 1.01), "paint returns linear RGB in [0,1]");
  const snowWorld = createWorld({ ...PRESETS.ice.opts, seed: 3 });
  const o2 = [0, 0, 0];
  snowWorld.paint(-30, 34, 0, 0, 1, 0, 1, o2); // high + flat in ice climate
  ok(o2[2] > 0.55 && o2[0] > 0.55, "ice climate paints bright snow high up");
}

console.log("presets");
for (const [k, p] of Object.entries(PRESETS)) {
  const w = createWorld({ ...p.opts, seed: 11 });
  ok(Number.isFinite(w.field(0, 10, 0)), `preset ${k} builds a finite field`);
}

console.log("surface nets (mini sphere field)");
{
  const grid = makeGrid([-6, -6, -6], [6, 6, 6], 0.75);
  const data = sampleFieldSync((x, y, z) => Math.hypot(x, y, z) - 3, grid);
  const mesh = meshSurfaceNets(data, grid);
  ok(mesh.vertexCount > 200, `sphere meshed: ${mesh.vertexCount} verts`);
  ok(mesh.triangleCount > 300, `sphere meshed: ${mesh.triangleCount} tris`);
  let maxR = 0, minR = 99;
  for (let i = 0; i < mesh.vertexCount; i++) {
    const r = Math.hypot(mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]);
    maxR = Math.max(maxR, r); minR = Math.min(minR, r);
  }
  ok(minR > 2.5 && maxR < 3.6, `verts hug r=3 sphere (min ${minR.toFixed(2)}, max ${maxR.toFixed(2)})`);
  // outward normals: dot(normal, position) > 0 for most verts
  let good = 0;
  for (let i = 0; i < mesh.vertexCount; i++) {
    const d = mesh.normals[i * 3] * mesh.positions[i * 3] + mesh.normals[i * 3 + 1] * mesh.positions[i * 3 + 1] + mesh.normals[i * 3 + 2] * mesh.positions[i * 3 + 2];
    if (d > 0) good++;
  }
  ok(good / mesh.vertexCount > 0.95, "normals point outward");
  // signed volume positive => winding outward
  let vol = 0;
  const P = mesh.positions, I = mesh.indices;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    vol += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1])
      - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c])
      + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
  }
  ok(vol > 0 && Math.abs(vol - (4 / 3) * Math.PI * 27) < 22, `signed volume ~113 (got ${vol.toFixed(1)})`);
}

console.log("domain sanity");
ok(DOMAIN.max[2] - DOMAIN.min[2] > 100, "domain covers the gorge length");
console.log(`\nAll ${passed} checks passed.`);
