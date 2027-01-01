/**
 * Headless checks for the SDF rock system. Run:  node test/sdf.test.mjs
 * Covers the field toolkit, the mesher, and the boolean structure of each
 * of the five separate systems (canyon, cave, arch-bridge, ice, formations)
 * exactly as they are built in the browser.
 */
import assert from "assert";
import {
  catmullRom, makeRng, profileAt, sdCapsule, sdEllipsoid, sdRoundBox,
  smin, smoothSubtract,
} from "../src/sdf.js";
import { DOMAIN } from "../src/terrain.js";
import { makeGrid, meshSurfaceNets, sampleFieldSync } from "../src/mesher.js";
import canyon from "../src/systems/canyon.js";
import cave from "../src/systems/cave.js";
import arch from "../src/systems/arch.js";
import ice from "../src/systems/ice.js";
import formations from "../src/systems/formations.js";

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; console.log("  ✓", msg); };
const mk = (sys) => sys.createWorld({ ...(sys.defaultOpts || {}), seed: 7 });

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

console.log("system: canyon & gorge");
const cw = mk(canyon), CF = cw.field, CL = cw.landmarks;
const riv = cw.meta.river[Math.floor(cw.meta.river.length * 0.45)];
ok(CF(riv.x, riv.y + 4, riv.z) > 0, "gorge air above the river is void");
ok(CF(riv.x, riv.y - 2.5, riv.z) < 0, "rock below the river floor is solid");
ok(CF(CL.slot.p[0], CL.slot.p[1], CL.slot.p[2]) < 0, "chockstone wedged in the slot is solid");
ok(CF(CL.fin.p[0], CL.fin.p[1] - 4, CL.fin.p[2]) < 0, "fin blade is solid");
ok(!CL.caveMouth && !CL.arch && !CL.bridge && cw.meta.caveSamples.length === 0, "canyon system has no cave/arch/bridge (separate systems)");

console.log("system: cave");
const vw = mk(cave), VF = vw.field, VM = vw.meta;
const cs = VM.caveSamples[Math.floor(VM.caveSamples.length * 0.55)];
ok(VF(cs.p[0], cs.p[1], cs.p[2]) > 0, "cave tube centreline is void (a real tunnel)");
ok(VF(VM.chamberB[0], VM.chamberB[1], VM.chamberB[2]) > 0, "back chamber centre is void");
ok(VF(cs.p[0], cs.p[1] + cs.r + 2.5, cs.p[2]) < 0, "cave ceiling rock is solid");
const chB = VM.chamberB;
ok(VF(chB[0], vw.plateauHeight(chB[0], chB[2]) - 1.5, chB[2]) > 0, "entrance shaft is void up to the plateau surface");
ok(VF(chB[0] - 4, chB[1] + 7, chB[2] + 3) < 0, "rock cover over the back chamber is solid");
ok(!vw.landmarks.arch && !vw.landmarks.bridge, "cave system has no arch/bridge");

console.log("system: arch & bridge");
const aw = mk(arch), AF = aw.field, AM = aw.meta;
const a0 = AM.archSamples[Math.floor(AM.archSamples.length / 2)];
ok(AF(a0.x, a0.y, a0.z) < 0, "main arch crown is solid rock");
ok(AF(a0.x, a0.y - a0.r - 2.5, a0.z) > 0, "under-arch opening is void");
const a2 = AM.archList[1].samples[Math.floor(AM.archList[1].samples.length / 2)];
ok(AF(a2.x, a2.y, a2.z) < 0, "second arch crown is solid rock");
const deck = AM.bridgeSamples[Math.floor(AM.bridgeSamples.length / 2)];
ok(AF(deck[0], deck[1], deck[2]) < 0, "bridge deck is solid");
ok(AF(deck[0], deck[1] - 4.5, deck[2]) > 0, "under the bridge is void");

console.log("system: ice gorge");
const iw = mk(ice), IF2 = iw.field, II = iw.iceField, IL = iw.landmarks;
ok(iw.meta.hasIce, "ice field has formations");
{
  const fp = IL.frozenFall.p; let best = 99;
  for (let y = fp[1] - 9; y <= fp[1] + 9; y += 1.5) best = Math.min(best, II(fp[0] + 0.8, y, fp[2]));
  ok(best < 0, "frozen waterfall sheet is solid ice against the wall");
}
{
  const ip = IL.iceBridge.p;
  ok(II(ip[0], ip[1] - 1.2, ip[2]) < 0, "ice bridge is solid ice");
  ok(IF2(ip[0], ip[1] - 1.2, ip[2]) > 0, "ice bridge spans air in the rock field");
}
{
  const sp = IL.slot.p, ip = IL.iceBridge.p;
  const sep = Math.hypot(ip[0] - sp[0], ip[1] - sp[1], ip[2] - sp[2]);
  ok(IF2(sp[0], sp[1], sp[2]) < 0 && sep > 4, `chockstone solid and clear of the ice bridge (${sep.toFixed(1)} m)`);
}

console.log("system: rock formations");
const fw = mk(formations), FF = fw.field, FL = fw.landmarks;
ok(fw.meta.river.length === 0, "formations system has no river (dry wash instead)");
ok(FF(FL.hoodoo.p[0], FL.hoodoo.p[1] - 2, FL.hoodoo.p[2]) < 0, "hoodoo column is solid");
ok(FF(FL.fin.p[0], FL.fin.p[1] - 4, FL.fin.p[2]) < 0, "fin blade is solid");
ok(FF(FL.slot.p[0], FL.slot.p[1], FL.slot.p[2]) < 0, "chockstone wedged in the slot is solid");
const gw = FL.gorge.p;
ok(FF(gw[0], gw[1] - 6, gw[2]) > 0, "dry wash is a shallow air-filled swale");

console.log("all systems: finite fields");
for (const sys of [canyon, cave, arch, ice, formations]) {
  const w = mk(sys); let finite = true;
  for (let x = -40; x <= 40 && finite; x += 10)
    for (let y = -4; y <= 36 && finite; y += 10)
      for (let z = -52; z <= 52 && finite; z += 10)
        if (!Number.isFinite(w.field(x, y, z)) || !Number.isFinite(w.iceField(x, y, z))) finite = false;
  ok(finite, `${sys.id}: fields finite across the domain`);
}

console.log("paint");
{
  const out = [0, 0, 0];
  vw.paint(0, 20, 0, 0, 1, 0, 1, out);
  ok(out.every((v) => v >= 0 && v <= 1.01), "paint returns linear RGB in [0,1]");
  const o2 = [0, 0, 0];
  iw.paint(-30, 34, 0, 0, 1, 0, 1, o2);
  ok(o2[2] > 0.55 && o2[0] > 0.55, "ice climate paints bright snow high up");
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
