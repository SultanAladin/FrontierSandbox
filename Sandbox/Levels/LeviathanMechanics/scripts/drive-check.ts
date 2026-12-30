// Headless vehicle check: autopilot + pack for 4 minutes per biome. Reports launch height, climb rate, damage.
import { DEFAULTS, type Biome } from "../src/game/config";
import { Leviathan, makePackGenomes } from "../src/game/leviathan";
import { Pack } from "../src/game/pack";
import { Vehicle } from "../src/game/vehicle";
import { World } from "../src/game/world";

for (const biome of ["canyon", "forest", "dunes"] as Biome[]) {
  const cfg = { ...DEFAULTS, biome };
  const world = new World(biome, "drive");
  const levs = makePackGenomes("titan", 3, 1.35, "d").map((g, i) => new Leviathan(i, g));
  const pack = new Pack(levs, world, "drive", cfg);
  const car = new Vehicle();
  car.reset(world.cx(0), 0, world);
  pack.spawn(car);
  let maxVy = -99, maxAir = 0, hits = 0, deaths = 0, maxSpeed = 0, slow = 0, near = 0, n = 0;
  for (let s = 0; s < 60 * 240; s++) {
    const props = world.propsAround(car.z, 60, 120);
    car.update(1 / 60, car.autopilot(world, props), world, levs, props, false, () => hits++);
    pack.update(1 / 60, car);
    maxVy = Math.max(maxVy, car.vy);
    maxAir = Math.max(maxAir, car.y - world.height(car.x, car.z));
    maxSpeed = Math.max(maxSpeed, car.speed);
    if (car.speed < 3) slow++;
    for (const l of levs) { n++; if (Math.hypot(l.x - car.x, l.z - car.z) < 90) near++; }
    if (car.dead > 0) { deaths++; car.reset(world.cx(car.z + 20), car.z + 20, world); }
  }
  console.log(biome, `km ${(car.z / 1000).toFixed(2)} maxVy ${maxVy.toFixed(1)} maxHeight ${maxAir.toFixed(1)} maxSpeed ${maxSpeed.toFixed(0)} stalled ${(slow / 60).toFixed(0)}s hits ${hits} disabled ${deaths} levsWithin90m ${((near / n) * 100).toFixed(0)}%`);
}
