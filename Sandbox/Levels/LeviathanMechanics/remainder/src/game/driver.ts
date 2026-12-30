/**
 * Rival (and autopilot) driver: picks one of the routes at every split, then scores a fan of
 * lanes a short way ahead against rock, props, rubble, other vehicles and exposed leviathan
 * bodies, and steers for the cheapest one. Lane positions are relative to the road, so the
 * same code follows a curving split, a tunnel or the flyover.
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
  /** chosen lane and smoothed lane, metres from the centre of the chosen road */
  private u = 0;
  private lane = 0;
  private stuck = 0;
  private backing = 0;
  private think = 0;
  private danger = 0;
  private markZ = 0;
  private markT = 0;
  private route = 0;
  private routeSec = -1;
  private readonly rng: Rng;
  private readonly pref: number;
  readonly cruise: number;
  /** false: this one misreads a fork and dives at the blocked side */
  private readonly sharp: boolean;

  constructor(
    seed: string,
    private car: Vehicle,
  ) {
    const r = (this.rng = new Rng(seed));
    this.pref = r.range(-12, 12);
    this.cruise = car.player ? 28 : r.range(25.5, 31.5);
    this.sharp = car.player || r.next() > 0.15;
    this.think = r.int(0, 5);
  }

  reset(world: World) {
    const c = this.car;
    const u = c.x - world.cx(c.z);
    this.route = world.pathIndex(u, c.z);
    this.u = this.lane = u - world.paths(c.z)[this.route].off;
    this.markZ = c.z;
    this.stuck = this.backing = this.markT = 0;
    this.routeSec = -1;
  }

  private road(world: World, z: number) {
    const P = world.paths(z);
    return P[Math.min(this.route, P.length - 1)];
  }

  /** Commit to a branch before the mouth of a split; follow reality once inside it. */
  private chooseRoute(world: World, block: Block | null) {
    const c = this.car;
    const here = world.sectionAt(c.z);
    const next = here.spec.length && c.z < here.z0 + 40 ? here : world.nextSplit(c.z);
    if (next && next.z0 - c.z < 110 && next.id !== this.routeSec) {
      this.routeSec = next.id;
      const open = next.spec.map((_, i) => i).filter((i) => !(block && block.id === next.id && this.sharp && next.spec[i].off * block.side > 6));
      // cars keep roughly to their side of the road so the field fans out without crossing
      const u = c.x - world.cx(c.z) + this.rng.range(-18, 18);
      open.sort((a, b) => Math.abs(next.spec[a].off - u) - Math.abs(next.spec[b].off - u));
      this.route = this.rng.chance(0.7) ? open[0] : open[this.rng.int(0, open.length - 1)];
    }
    if (here.spec.length && world.splitAmount(c.z) > 0.75) {
      const u = c.x - world.cx(c.z);
      const i = world.pathIndex(u, c.z);
      const p = world.paths(c.z)[i];
      if (i !== this.route && Math.abs(u - p.off) < p.w) {
        this.route = i;
        this.routeSec = here.id;
      }
    } else if (!here.spec.length && (!next || next.z0 - c.z >= 110)) this.route = 0;
    const d = world.deck(c.x, c.z);
    if (d !== null && c.y > d - 2.8) this.route = 0;
    // missed the ramp: from down here the upper road is a cliff, so take the one below
    const up = world.paths(c.z)[0].lift;
    if (this.route === 0 && up > 3 && c.y - world.floor(c.x, c.z) < up - 3) this.route = 1;
  }

  private cost(world: World, hazards: Hazard[], cars: Vehicle[], block: Block | null, u: number) {
    const c = this.car;
    const now = this.road(world, c.z);
    const cur = c.x - world.cx(c.z) - now.off;
    let cost = Math.abs(u - (now.w > 24 ? this.pref : 0)) * 0.02 + Math.abs(u - this.lane) * 0.06;
    const level = Math.max(0, c.y - 0.72 - world.floor(c.x, c.z));
    // walk the path it would actually drive: easing from where it is to the candidate lane
    for (const [d, weight] of [[6, 1.3], [12, 1.4], [19, 1.2], [28, 1], [18 + c.speed, 0.8], [24 + c.speed * 1.5, 0.5]]) {
      const z = c.z + d;
      const road = this.road(world, z);
      const eu = lerp(cur, u, Math.min(1, d / 24));
      const x = world.cx(z) + road.off + eu;
      if (Math.abs(eu) > road.w - 2.5) cost += 9 * weight;
      else
        for (const side of [-1.6, 1.6])
          if (world.base(x + side, z) - world.floor(x + side, z) - Math.max(road.lift, level > 3 ? level : 0) > 1.2) {
            cost += 9 * weight;
            break;
          }
      for (let cell = Math.floor((z - 5) / 40); cell <= Math.floor((z + 5) / 40); cell++)
        for (const p of world.propsIn(cell)) {
          if (p.kind === "shrub" || world.smashed.has(p.id)) continue;
          if (Math.abs(p.z - z) < p.r + 4 && Math.abs(p.x - x) < p.r + 2.4) cost += (p.mass > 2500 ? 8 : 3) * weight;
        }
      for (const f of world.formationsBetween(z - 20, z + 20))
        for (const k of f.colliders) if (Math.abs(k.z - z) < k.r + 3.5 && Math.abs(k.x - x) < k.r + 2.2 && c.y < k.y1) cost += 8 * weight;
      for (const p of world.rubble) if (p.r > 0.9 && Math.abs(p.z - z) < p.r + 3.5 && Math.abs(p.x - x) < p.r + 2.2) cost += 4 * weight;
      for (const h of hazards) {
        const dx = h.x - x,
          dz = h.z - z;
        const need = h.r + 3;
        if (dx * dx + dz * dz < need * need) {
          cost += 6 * weight;
          break;
        }
      }
      if (block && this.sharp && z > block.z0 - 40 && z < block.z1 && (road.off + eu) * block.side > 8) cost += 10 * weight;
    }
    for (const o of cars) {
      if (o === c || !o.alive) continue;
      const dz = o.z - c.z;
      if (dz > -2 && dz < 14 && Math.abs(o.x - world.cx(o.z) - this.road(world, o.z).off - u) < 3.6) cost += 2.5;
    }
    return cost;
  }

  drive(dt: number, world: World, hazards: Hazard[], cars: Vehicle[], block: Block | null): Input {
    const c = this.car;
    if (--this.think <= 0) {
      this.think = 6;
      this.chooseRoute(world, block);
      const near = hazards.filter((h) => h.z > c.z - 10 && h.z < c.z + 90 && Math.abs(h.x - c.x) < 40);
      const road = this.road(world, c.z);
      const lim = Math.max(2, road.w - 3);
      const cur = clamp(c.x - world.cx(c.z) - road.off, -lim, lim);
      this.u = clamp(this.u, -lim, lim);
      let best = this.u,
        bc = this.cost(world, near, cars, block, this.u) - 0.6; // hysteresis
      for (let off = -24; off <= 24; off += 4) {
        const u = clamp(cur + off, -lim, lim);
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
    const split = world.splitAmount(c.z + 20) > 0.05;
    const ahead = split ? 10 + c.speed * 0.4 : 12 + c.speed * 0.6;
    const tz = c.z + ahead;
    const tx = world.cx(tz) + this.road(world, tz).off + this.lane;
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
      // try a different way out, favouring the middle of the road
      const road = this.road(world, c.z);
      const cur = c.x - world.cx(c.z) - road.off;
      this.u = clamp(cur + (cur > 0 ? -11 : 11), -road.w + 3, road.w - 3);
      this.think = 150;
    }
    if (this.backing > 0) {
      this.backing -= dt;
      return { steer: clamp(err * 2, -1, 1), throttle: -1, brake: false };
    }
    const target = this.danger > 14 ? this.cruise * 0.7 : this.cruise;
    return { steer: clamp(-err * 2.6, -1, 1), throttle: c.speed < target ? 1 : c.speed > target + 6 ? -0.4 : 0, brake: false, boost: c.boost > 0.9 && this.danger < 3 };
  }
}
