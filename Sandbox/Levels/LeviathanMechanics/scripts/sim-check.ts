// Headless invariant check for the locomotion/pack controller. Run: npm exec -- esbuild scripts/sim-check.ts --bundle --platform=node --outfile=/tmp/sim.cjs && node /tmp/sim.cjs
import { SPECIES_IDS } from "../src/specimens/creatures/species";
import { DEFAULTS, type Biome, type Formation } from "../src/game/config";
import { Leviathan, makePackGenomes } from "../src/game/leviathan";
import { Pack } from "../src/game/pack";
import { World } from "../src/game/world";

const forms: Formation[] = ["helix", "spiral", "zigzag", "herd", "sentinel", "encircle", "auto"];
const dt = 1 / 60;
let worstAll = 0;
for (const sp of SPECIES_IDS) {
  const line: string[] = [];
  let minSpeed = 99, maxBend = 0, maxTwist = 0, worstPen = 0, frames = 0, penFrames = 0, breaches = 0, lunges = 0, under = 0;
  for (const f of forms) {
    const cfg = { ...DEFAULTS, species: sp, formation: f, pack: f === "encircle" ? 3 : 2 };
    const world = new World("canyon" as Biome, "t-" + sp + f);
    const levs = makePackGenomes(sp, cfg.pack, cfg.lengthScale, "s" + sp).map((g, i) => new Leviathan(i, g));
    const pack = new Pack(levs, world, "seed" + f, cfg);
    pack.onLunge = () => lunges++;
    const car = { x: world.cx(0), y: 1, z: 0, vx: 0, vz: 25, speed: 25 };
    pack.spawn(car);
    const up = levs.map(() => false);
    for (let s = 0; s < 60 * 90; s++) {
      const v = s > 60 * 70 ? 0 : 25; // car parks for the last 20 s
      const z = car.z + v * dt, x = world.cx(z);
      car.vx = (x - car.x) / dt; car.vz = v; car.speed = v; car.x = x; car.z = z; car.y = world.floor(x, z) + 1;
      pack.update(dt, car);
      levs.forEach((l, i) => {
        minSpeed = Math.min(minSpeed, l.speed);
        const d = l.y - world.floor(l.x, l.z);
        if (d > 3 && !up[i]) { up[i] = true; breaches++; }
        if (d < -1) up[i] = false;
        if (d < -cfg.hideThreshold) under++;
      });
      if (s % 12 === 0 && s > 120) {
        frames++;
        let pen = 0;
        for (const a of levs) {
          a.sampleBody();
          // joint bend + twist along the replayed spine
          const p: number[][] = [];
          for (let i = 0; i < a.genome.segs; i++) { const t = [0, 0, 0, 0, 0, 0]; a.trail.at(a.offsets[i], t); p.push(t); }
          for (let i = 1; i < p.length - 1; i++) {
            const u = [p[i - 1][0] - p[i][0], p[i - 1][1] - p[i][1], p[i - 1][2] - p[i][2]];
            const w = [p[i][0] - p[i + 1][0], p[i][1] - p[i + 1][1], p[i][2] - p[i + 1][2]];
            const c = (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w));
            const deg = Math.acos(Math.min(1, c)) * 57.3;
            maxBend = Math.max(maxBend, deg);
            const A = p[i].slice(3), B = p[i + 1].slice(3);
            const tg = w.map((q) => q / Math.hypot(...w));
            const proj = (q: number[]) => { const d = q[0] * tg[0] + q[1] * tg[1] + q[2] * tg[2]; return q.map((v, k) => v - tg[k] * d); };
            const PA = proj(A), PB = proj(B);
            const n = (PA[0] * PB[0] + PA[1] * PB[1] + PA[2] * PB[2]) / (Math.hypot(...PA) * Math.hypot(...PB));
            maxTwist = Math.max(maxTwist, Math.acos(Math.min(1, n)) * 57.3);
          }
        }
        // penetration: fraction of the summed radii, between bodies and non-adjacent own segments
        for (let i = 0; i < levs.length; i++)
          for (let j = i; j < levs.length; j++) {
            const a = levs[i], b = levs[j];
            for (let m = 0; m < a.occN; m++)
              for (let n = 0; n < b.occN; n++) {
                const A = a.occ.subarray(m * 5, m * 5 + 5), B = b.occ.subarray(n * 5, n * 5 + 5);
                if (i === j && Math.abs(A[4] - B[4]) < a.headRadius * 7) continue;
                const d = Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]);
                pen = Math.max(pen, 1 - d / (A[3] + B[3]));
              }
          }
        worstPen = Math.max(worstPen, pen);
        if (pen > 0.15) penFrames++;
      }
      for (const l of levs) if (!isFinite(l.x + l.y + l.z)) throw new Error("NaN " + sp + f);
    }
    line.push(`${f}:${Math.round(Math.max(...levs.map((l) => Math.abs(l.z - car.z))))}`);
  }
  worstAll = Math.max(worstAll, worstPen);
  console.log(sp.padEnd(10), `minSpd ${minSpeed.toFixed(1)} bend ${maxBend.toFixed(1)}° twist ${maxTwist.toFixed(1)}° worstPen ${(worstPen * 100).toFixed(0)}% penFrames ${penFrames}/${frames} breaches ${breaches} lunges ${lunges} deepTicks ${under} | end dist ${line.join(" ")}`);
}
