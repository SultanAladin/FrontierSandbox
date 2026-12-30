/**
 * Headless course check: stalls, ground penetration, respawns, arch collapses.
 *   npm exec -- esbuild scripts/course-check.ts --bundle --platform=node --outfile=/tmp/course.cjs && node /tmp/course.cjs [biome] [seconds] [seeds]
 */
import { DEFAULTS, type Biome } from "../src/game/config";
import { Sim } from "../src/game/sim";
import { WHEELS } from "../src/game/vehicle";

const biomes = (process.argv[2] ? [process.argv[2]] : ["canyon", "forest", "dunes"]) as Biome[];
const seconds = Number(process.argv[3] ?? 150);
const seeds = Number(process.argv[4] ?? 2);

for (const biome of biomes)
  for (let s = 0; s < seeds; s++) {
    const sim = new Sim({ ...DEFAULTS, biome }, "course" + s);
    const w = sim.world;
    const mark = sim.cars.map((c) => c.z);
    const stalls: string[] = [];
    let where = "",
      worst = 0,
      nStall = 0;
    const causes: Record<string, number> = {};
    sim.onShatter = (c, cause) => c.player && (causes[cause] = (causes[cause] ?? 0) + 1);
    for (let i = 1; i <= seconds * 60; i++) {
      sim.step(null);
      for (const c of sim.cars) {
        if (!c.alive || c.held) continue;
        const sr = Math.sin(c.roll), sp = Math.sin(c.pitch), cp = Math.cos(c.pitch);
        const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
        WHEELS.forEach(([u, f], k) => {
          const x = c.x + fz * u + fx * f, z = c.z - fx * u + fz * f;
          const bottom = c.y + (u * sr * cp - f * sp) + c.wheelY[k] - 0.66;
          const pen = w.surface(x, z, c.y) - bottom;
          if (pen > worst) {
            worst = pen;
            where = `z${c.z.toFixed(0)} ${w.sectionAt(c.z).kind}+${(c.z % 520).toFixed(0)} sdf(centre ${w.sdf(c.x, c.z).toFixed(1)}, wheel ${w.sdf(x, z).toFixed(1)}) wheel-floor ${(w.surface(x, z, c.y) - w.floor(x, z)).toFixed(1)}`;
          }
        });
      }
      if (i % 480) continue;
      for (const c of sim.cars) {
        if (c.alive && !c.held && c.z - mark[c.id] < 25) {
          nStall++;
          const u = c.x - w.cx(c.z);
          const sec = w.sectionAt(c.z);
          const obs = w.geo.obstacles(c.z, 8).filter((o) => Math.abs(o.x - c.x) < o.r + 4).length;
          if (stalls.length < 8)
            stalls.push(`  t${(i / 60) | 0} car${c.id} z${c.z.toFixed(0)} ${sec.kind}+${(c.z - sec.z0).toFixed(0)} u${u.toFixed(1)} sdf${w.sdf(c.x, c.z).toFixed(1)} path${sim.drivers[c.id].path} lanes ${w.lanes(c.z).map((l) => `${l.c.toFixed(0)}±${l.hw.toFixed(0)}`).join(" ")} rocks${obs} y-floor ${(c.y - w.floor(c.x, c.z)).toFixed(1)}`);
        }
        mark[c.id] = c.z;
      }
    }
    const zs = sim.cars.filter((c) => c.alive).map((c) => c.z).sort((a, b) => a - b);
    console.log(`${biome} seed${s}: player ${(sim.player.z / 1000).toFixed(2)}km median ${((zs[zs.length >> 1] ?? 0) / 1000).toFixed(2)}km alive ${sim.remaining}/20 respawns ${sim.respawns} ${JSON.stringify(causes)} collapses ${w.geo.collapses} rams ${sim.pack.stats.ram} rubble ${w.geo.rubble.length} stalls ${nStall} worstPenetration ${worst.toFixed(2)}m (${where})`);
    console.log(stalls.join("\n"));
  }
