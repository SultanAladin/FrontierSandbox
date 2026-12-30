/**
 * Headless check of the route and mechanics: ground penetration with the drawn pose, stuck
 * vehicles, respawns, collapses and rockfalls.
 *   npm exec -- esbuild scripts/route-check.ts --bundle --platform=node --outfile=/tmp/route.cjs && node /tmp/route.cjs [seconds]
 */
import * as THREE from "three";
import { DEFAULTS } from "../src/game/config";
import { Sim } from "../src/game/sim";
import { WHEELS, WHEEL_R } from "../src/game/vehicle";

const seconds = Number(process.argv[2] ?? 150);
for (const biome of ["canyon", "forest", "dunes"] as const)
  for (const seed of ["a", "b"]) {
    const sim = new Sim({ ...DEFAULTS, biome }, seed + biome);
    const w = sim.world;
    let worstWheel = 0,
      bad = 0,
      samples = 0,
      deckTicks = 0,
      tunnelTicks = 0,
      stuck = 0,
      stuckP = 0;
    const mark = sim.cars.map((c) => c.z);
    const where: string[] = [];
    const e = new THREE.Euler(),
      v = new THREE.Vector3();
    const t0 = Date.now();
    for (let i = 0; i < seconds * 60; i++) {
      sim.step(null);
      const p = sim.player;
      if (p.alive) {
        if (w.deck(p.x, p.z) !== null && p.y > w.floor(p.x, p.z) + 6) deckTicks++;
        if (w.tunnelAt(p.x, p.z)) tunnelTicks++;
      }
      if (i % 6 === 0)
        for (const c of sim.cars) {
          if (!c.alive || c.held || !c.grounded) continue;
          e.set(c.pitch, c.yaw, c.roll, "YXZ");
          let pen = 0;
          WHEELS.forEach(([u, f], k) => {
            v.set(u, c.wheelY[k], f).applyEuler(e);
            const g = w.surface(c.x + v.x, c.z + v.z, c.y);
            // ignore walls beside the truck
            if (g - w.surface(c.x, c.z, c.y) < 1.4) pen = Math.max(pen, g - (c.y + v.y - WHEEL_R));
          });
          samples++;
          if (pen > 0.25) bad++;
          worstWheel = Math.max(worstWheel, pen);
        }
      if (i && i % 600 === 0)
        for (const c of sim.cars) {
          if (c.alive && !c.held && c.z - mark[c.id] < 15) {
            stuck++;
            if (c.player) stuckP++;
            const s = w.sectionAt(c.z);
            if (where.length < 6) where.push(`${s.kind}@${(c.z - s.z0).toFixed(0)} u${(c.x - w.cx(c.z)).toFixed(0)} y${(c.y - w.floor(c.x, c.z)).toFixed(1)}`);
          }
          mark[c.id] = c.z;
        }
    }
    console.log(
      `${biome.padEnd(6)} ${seed} | player ${(sim.player.z / 1000).toFixed(2)}km respawns ${sim.respawns} alive ${sim.remaining} | penetration>25cm ${((100 * bad) / samples).toFixed(2)}% worst ${worstWheel.toFixed(2)}m | deck ${(deckTicks / 60).toFixed(1)}s tunnel ${(tunnelTicks / 60).toFixed(1)}s | charges ${sim.pack.stats.ram} collapses ${sim.stats.collapse} rockfalls ${sim.stats.rockfall} | stuck10s ${stuck} (player ${stuckP}) recovered ${sim.unstuck} ${where.join("; ")} | ${((Date.now() - t0) / (seconds * 60)).toFixed(2)}ms/tick`,
    );
  }
