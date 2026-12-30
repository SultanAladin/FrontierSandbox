/**
 * Rival (and autopilot) driver: scores a fan of lanes a short way ahead against rock, props,
 * other vehicles and exposed leviathan bodies, then steers for the cheapest one.
 */
import { clamp, damp, lerp, Rng, wrapA } from "../specimens/core/util";
import { nearestOn } from "./geology";
import type { Block } from "./pack";
import type { Input, Vehicle } from "./vehicle";
import type { World } from "./world";

export interface Hazard {
  x: number;
  z: number;
  r: number;
}

export class Driver {
  /** target and smoothed lateral offset from the centre of the chosen path */
  private u = 0;
  private lane = 0;
  private stuck = 0;
  private backing = 0;
  private tries = 0;
  private think = 0;
  private danger = 0;
  private markZ = 0;
  private markT = 0;
  private readonly pref: number;
  readonly cruise: number;
  /** false: this one misreads a blocked path and dives straight at it */
  private readonly sharp: boolean;
  private rng: Rng;
  /** chosen path through the current split */
  path = 0;
  private sectionId = -1;

  constructor(
    seed: string,
    private car: Vehicle,
  ) {
    const r = new Rng(seed);
    this.rng = r;
    this.pref = r.range(-10, 10);
    this.cruise = car.player ? 28 : r.range(25.5, 31.5);
    this.sharp = car.player || r.next() > 0.15;
    this.think = r.int(0, 5);
  }

  reset(world: World) {
    const c = this.car;
    this.path = world.nearestLane(c.x, c.z);
    this.sectionId = -1;
    this.u = this.lane = c.x - world.cx(c.z) - world.lane_(c.z, this.path).c;
    this.markZ = c.z;
    this.stuck = this.backing = this.markT = 0;
  }

  private choose(world: World, block: Block | null) {
    const c = this.car;
    const sec = world.sectionAt(c.z + 70);
    const n = sec.offs.length;
    if (n > 1 && sec.id !== this.sectionId) {
      this.sectionId = sec.id;
      // drivers already well to one side mostly keep that side
      const u = c.x - world.cx(c.z);
      const natural = Math.min(n - 1, Math.max(0, Math.floor((u / (world.width(c.z) * 2) + 0.5) * n)));
      this.path = this.rng.chance(0.45) ? natural : this.rng.int(0, n - 1);
    }
    if (n > 1 && block && this.sharp && block.id === sec.id && this.path === block.path) this.path = (this.path + 1) % n;
    // once the rock has come between the paths there is no changing your mind
    const l = world.lanes(c.z);
    if (l.length > 1) {
      const near = world.nearestLane(c.x, c.z);
      const want = l[Math.min(this.path, l.length - 1)];
      if (near !== this.path && Math.abs(want.c - l[near].c) > want.hw + l[near].hw - 2) this.path = near;
    }
  }

  private cost(world: World, hazards: Hazard[], cars: Vehicle[], v: number) {
    const c = this.car;
    let cost = Math.abs(v - this.pref) * 0.02 + Math.abs(v - this.lane) * 0.06;
    const cur = c.x - world.cx(c.z) - world.lane_(c.z, this.path).c;
    const rocks = world.geo.obstacles(c.z + 35, 45);
    // walk the path it would actually drive: easing from where it is to the candidate offset
    for (const [d, weight] of [[5, 1.3], [10, 1.4], [16, 1.3], [23, 1.1], [31, 1], [20 + c.speed, 0.8], [26 + c.speed * 1.6, 0.5]]) {
      const z = c.z + d;
      const p = world.lane_(z, this.path);
      const eu = p.c + lerp(cur, v, Math.min(1, d / 24));
      const x = world.cx(z) + eu;
      if (world.sdf(x - 1.6, z) > -0.8 || world.sdf(x + 1.6, z) > -0.8) cost += 9 * weight;
      for (let cell = Math.floor((z - 5) / 40); cell <= Math.floor((z + 5) / 40); cell++)
        for (const q of world.propsIn(cell)) {
          if (q.kind === "shrub" || world.smashed.has(q.id)) continue;
          if (Math.abs(q.z - z) < q.r + 4 && Math.abs(q.x - x) < q.r + 2.4) cost += (q.mass > 2500 ? 8 : 3) * weight;
        }
      for (const o of rocks) {
        const [ox, oz] = nearestOn(o, x, z);
        if (Math.abs(oz - z) < o.r + 3.5 && Math.abs(ox - x) < o.r + 2.4) {
          cost += 9 * weight;
          break;
        }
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
    }
    for (const o of cars) {
      if (o === c || !o.alive) continue;
      const dz = o.z - c.z;
      if (dz > -2 && dz < 14 && Math.abs(o.x - world.cx(o.z) - world.lane_(o.z, this.path).c - v) < 3.6) cost += 2.5;
    }
    return cost;
  }

  drive(dt: number, world: World, hazards: Hazard[], cars: Vehicle[], block: Block | null): Input {
    const c = this.car;
    if (--this.think <= 0) {
      this.think = 6;
      this.choose(world, block);
      const near = hazards.filter((h) => h.z > c.z - 10 && h.z < c.z + 90 && Math.abs(h.x - c.x) < 40);
      const hw = Math.max(2, Math.min(world.lane_(c.z + 20, this.path).hw, world.lane_(c.z + 40, this.path).hw) - 2.6);
      let best = clamp(this.u, -hw, hw),
        bc = this.cost(world, near, cars, best) - 0.6; // hysteresis
      const step = Math.max(2.5, hw / 6);
      for (let v = -hw; v <= hw + 0.01; v += step) {
        const k = this.cost(world, near, cars, v);
        if (k < bc) {
          bc = k;
          best = v;
        }
      }
      this.u = best;
      this.danger = bc;
    }
    this.lane = damp(this.lane, this.u, 3.5, dt);
    const ahead = 10 + c.speed * 0.55;
    const tz = c.z + ahead;
    const tx = world.cx(tz) + world.lane_(tz, this.path).c + this.lane;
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
      // alternate: if reversing did not free it (rock behind), pull forward instead
      this.backing = this.tries++ % 2 === 0 ? 1.6 : 0;
      this.stuck = 0;
      // try a different way out, favouring the middle of the path
      this.u = this.u > 0 ? -5 : 5;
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
