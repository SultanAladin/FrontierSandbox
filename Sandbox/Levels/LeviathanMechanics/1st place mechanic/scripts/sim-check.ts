/**
 * Headless behaviour check: runs the full simulation with AI drivers and reports what happened.
 *   npm exec -- esbuild scripts/sim-check.ts --bundle --platform=node --outfile=/tmp/sim.cjs && node /tmp/sim.cjs [species] [seconds]
 */
import { DEFAULTS } from "../src/game/config";
import { MIN_FORWARD } from "../src/game/leviathan";
import { GRACE } from "../src/game/pack";
import { Sim } from "../src/game/sim";
import { SPECIES_IDS, type SpeciesId } from "../src/specimens/creatures/species";

const arg = process.argv[2];
const seconds = Number(process.argv[3] ?? 120);
const list: SpeciesId[] = arg && arg !== "all" ? [arg as SpeciesId] : SPECIES_IDS;

for (const species of list) {
  for (const biome of species === "reaver" ? (["canyon", "forest", "dunes"] as const) : (["canyon"] as const)) {
    const sim = new Sim({ ...DEFAULTS, species, biome, invulnerable: true }, "check-" + species);
    const causes: Record<string, number> = {};
    sim.onShatter = (_c, cause) => (causes[cause] = (causes[cause] ?? 0) + 1);
    let minSpeed = 99,
      deep = 0,
      samples = 0,
      lane = 0,
      laneN = 0,
      maxLive = 0,
      maxInside = 0,
      forkOpen = 0,
      forkShut = 0;
    const before = new Float32Array(sim.cars.length);
    const t0 = Date.now();
    for (let i = 0; i < seconds * 60; i++) {
      for (const c of sim.cars) before[c.id] = c.z;
      sim.step(null);
      const P = sim.pack;
      const B = P.block;
      // which branch each vehicle actually takes at a blocked fork
      if (B)
        for (const c of sim.cars)
          if (c.alive && before[c.id] < B.z0 + 60 && c.z >= B.z0 + 60) {
            if (sim.world.nearestLane(c.x, c.z) === B.path) forkShut++;
            else forkOpen++;
          }
      maxLive = Math.max(maxLive, P.live.length);
      if (P.trap?.sprung) maxInside = Math.max(maxInside, sim.cars.filter((c) => c.alive && Math.hypot(c.x - P.trap!.x, c.z - P.trap!.z) < P.trap!.r0).length);
      for (const l of P.live) minSpeed = Math.min(minSpeed, l.speed);
      if (i % 20) continue;
      for (const a of P.live) {
        // interpenetration: a head inside any body sphere (not its own neck)
        let worst = 0;
        for (const b of P.live) {
          for (let k = 0; k < b.occN; k++) {
            const o = k * 5;
            if (a === b && b.occ[o + 4] < a.headRadius * 6) continue;
            const need = a.headRadius + b.occ[o + 3];
            const d = Math.hypot(a.x - b.occ[o], a.y - b.occ[o + 1], a.z - b.occ[o + 2]);
            worst = Math.max(worst, 1 - d / need);
          }
        }
        samples++;
        if (worst > 0.2) deep++;
        // open lane: fraction of near-vehicle, non-attacking body samples that sit low in it
        if (a.mode !== "hunt" || a.lunge > 0) continue;
        for (let k = 0; k < a.occN; k++) {
          const o = k * 5,
            x = a.occ[o],
            y = a.occ[o + 1],
            z = a.occ[o + 2],
            r = a.occ[o + 3];
          if (!sim.cars.some((c) => c.alive && Math.abs(c.z - z) < 60)) continue;
          laneN++;
          const h = y - sim.world.floor(x, z);
          if (Math.abs(x - sim.world.cx(z) - P.openLane(z, x - sim.world.cx(z))) < 4 && h - r < 3 && h + r > 0) lane++;
        }
      }
    }
    const P = sim.pack;
    const s = P.stats;
    console.log(
      `${species.padEnd(9)} ${biome.padEnd(6)} len ${sim.levs[0].length.toFixed(0)}m | ambush ${s.ambush} leap ${s.leap} herd ${s.herd} trap ${s.trap}/${s.spring} sprung (max ${maxInside} inside) lunge ${s.lunge} | grab ${s.grab} crush ${s.crush} ${JSON.stringify(causes)} left ${sim.remaining}/${sim.cars.length} | player ${(sim.player.z / 1000).toFixed(2)}km pos ${sim.position} | minFwd ${minSpeed.toFixed(1)}${minSpeed < MIN_FORWARD - 1e-6 ? " FAIL" : ""} overlap>20% ${((100 * deep) / samples).toFixed(2)}% lane-blocked ${((100 * lane) / Math.max(1, laneN)).toFixed(2)}% forks: ${forkOpen} took open / ${forkShut} took blocked maxActive ${maxLive} | ${((Date.now() - t0) / (seconds * 60)).toFixed(2)}ms/tick (grace ${GRACE}s)`,
    );
  }
}
