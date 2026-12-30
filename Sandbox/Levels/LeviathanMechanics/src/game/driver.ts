/**
 * Rival (and autopilot) driver: scores a fan of lanes a short way ahead against rock, props,
 * other vehicles and exposed leviathan bodies, then steers for the cheapest one.
 */
import { clamp, damp, lerp, Rng, wrapA } from "../specimens/core/util";
import type { Block } from "./pack";
import type { Input, Vehicle } from "./vehicle";
import type { World } from "./world";

export interface Hazard {
  x: number;
  z: number;
  r: number;
}

export class Driver {
  private u = 0;
  private lane = 0;
  private stuck = 0;
  private backing = 0;
  private think = 0;
  private danger = 0;
  private markZ = 0;
  private markT = 0;
  private readonly pref: number;
  readonly cruise: number;
  /** false: this one misreads a fork and dives at the blocked side */
  private readonly sharp: boolean;

  constructor(
    seed: string,
    private car: Vehicle,
  ) {
    const r = new Rng(seed);
    this.pref = r.range(-18, 18);
    this.cruise = car.player ? 28 : r.range(25.5, 31.5);
    this.sharp = car.player || r.next() > 0.15;
    this.think = r.int(0, 5);
  }

  reset() {
    this.u = this.lane = this.car.x;
    this.markZ = this.car.z;
  }

  private cost(world: World, hazards: Hazard[], cars: Vehicle[], block: Block | null, u: number) {
    const c = this.car;
    let cost = Math.abs(u - this.pref) * 0.02 + Math.abs(u - this.lane) * 0.06;
    const cur = c.x - world.cx(c.z);
    // walk the path it would actually drive: easing from where it is to the candidate lane
    for (const [d, weight] of [[6, 1.3], [12, 1.4], [19, 1.2], [28, 1], [20 + c.speed, 0.8], [26 + c.speed * 1.6, 0.5]]) {
      const z = c.z + d;
      const eu = lerp(cur, u, Math.min(1, d / 24));
      const x = world.cx(z) + eu;
      for (const side of [-1.6, 1.6])
        if (world.base(x + side, z) - world.floor(x + side, z) > 0.8 || Math.abs(eu) > world.width(z) - 3) {
          cost += 9 * weight;
          break;
        }
      for (let cell = Math.floor((z - 5) / 40); cell <= Math.floor((z + 5) / 40); cell++)
        for (const p of world.propsIn(cell)) {
          if (p.kind === "shrub" || world.smashed.has(p.id)) continue;
          if (Math.abs(p.z - z) < p.r + 4 && Math.abs(p.x - x) < p.r + 2.4) cost += (p.mass > 2500 ? 8 : 3) * weight;
        }
      for (const h of hazards) {
        const dx = h.x - x,
          dz = h.z - z;
        const need = h.r + 3;
        if (dx * dx + dz * dz < need * need) {
          cost += 6 * weight;
          break;
        }
      }
      if (block && this.sharp && z > block.z0 - 40 && z < block.z1 && eu * block.side > -6) cost += 10 * weight;
    }
    for (const o of cars) {
      if (o === c || !o.alive) continue;
      const dz = o.z - c.z;
      if (dz > -2 && dz < 14 && Math.abs(o.x - world.cx(o.z) - u) < 3.6) cost += 2.5;
    }
    return cost;
  }

  drive(dt: number, world: World, hazards: Hazard[], cars: Vehicle[], block: Block | null): Input {
    const c = this.car;
    if (--this.think <= 0) {
      this.think = 6;
      const near = hazards.filter((h) => h.z > c.z - 10 && h.z < c.z + 90 && Math.abs(h.x - c.x) < 40);
      const cur = c.x - world.cx(c.z);
      let best = this.u,
        bc = this.cost(world, near, cars, block, this.u) - 0.6; // hysteresis
      for (let off = -28; off <= 28; off += 4) {
        const u = clamp(cur + off, -68, 68);
        const k = this.cost(world, near, cars, block, u);
        if (k < bc) {
          bc = k;
          best = u;
        }
      }
      this.u = best;
      this.danger = bc;
    }
    this.lane = damp(this.lane, this.u, 3.5, dt);
    const ahead = 12 + c.speed * 0.6;
    const tz = c.z + ahead;
    const tx = world.cx(tz) + this.lane;
    const err = wrapA(Math.atan2(tx - c.x, tz - c.z) - c.yaw);
    // pinned against rock or a body: back out on opposite lock, then carry on
    this.stuck = c.speed < 3 ? this.stuck + dt : 0;
    // wriggling without getting anywhere counts as stuck too
    if (this.backing > 0) {
      this.markT = 0;
      this.markZ = c.z;
    } else this.markT += dt;
    if (this.markT > 4) {
      if (c.z - this.markZ < 5 && c.speed < 8) this.stuck = 2;
      this.markZ = c.z;
      this.markT = 0;
    }
    if (this.stuck > 1) {
      this.backing = 1.6;
      this.stuck = 0;
      // try a different way out, favouring the middle of the corridor
      const cur = c.x - world.cx(c.z);
      this.u = cur + (cur > 0 ? -13 : 13);
      this.think = 150;
    }
    if (this.backing > 0) {
      this.backing -= dt;
      return { steer: clamp(err * 2, -1, 1), throttle: -1, brake: false };
    }
    const target = this.danger > 14 ? this.cruise * 0.7 : this.cruise;
    return { steer: clamp(-err * 2.6, -1, 1), throttle: c.speed < target ? 1 : c.speed > target + 6 ? -0.4 : 0, brake: false };
  }
}
