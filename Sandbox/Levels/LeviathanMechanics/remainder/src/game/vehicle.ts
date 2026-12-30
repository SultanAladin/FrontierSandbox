/**
 * Vehicle physics for the "Mule 6x6" (model lives in fleet.ts).
 * Grounded arcade-sim: tyre grip with slip, weight transfer, damped suspension, and hard
 * clamps on every collision impulse so nothing ever launches it.
 */
import { clamp, damp, lerp, wrapA } from "../specimens/core/util";
import type { Leviathan } from "./leviathan";
import type { Prop, World } from "./world";

export const MASS = 4200;
export const MAX_SPEED = 35;
/** Largest velocity change (m/s) any single glance can deliver. */
export const MAX_DV = 7;
export const MAX_UP = 4;
const RIDE = 0.72;
/** wheel radius including the tread blocks */
export const WHEEL_R = 0.72;
/** travel of a wheel relative to the body */
const DROOP = 0.45;
const BUMP = 0.35;
/** points under and around the hull that must stay out of the ground: local x, y, z */
const BELLY: [number, number, number][] = [
  [-1.1, -0.2, 2.8], [1.1, -0.2, 2.8], [-1.1, -0.2, -2.7], [1.1, -0.2, -2.7], [0, -0.22, 0.6], [0, -0.22, -1.2],
];
const CORNERS: [number, number][] = [[-1.45, 2.6], [1.45, 2.6], [-1.45, -2.5], [1.45, -2.5]];

export interface Input {
  throttle: number;
  steer: number;
  brake: boolean;
  boost?: boolean;
}
export interface Hit {
  x: number;
  y: number;
  z: number;
  force: number;
  prop?: Prop;
}

export const WHEELS: [number, number][] = [
  [-1.25, 1.75], [1.25, 1.75], [-1.25, -0.55], [1.25, -0.55], [-1.25, -1.9], [1.25, -1.9],
];

export class Vehicle {
  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  vx = 0;
  vz = 20;
  vy = 0;
  yawRate = 0;
  pitch = 0;
  roll = 0;
  integrity = 100;
  hurt = 0;
  alive = true;
  /** true while in a leviathan's jaws */
  held = false;
  private hitCool = 0;
  grounded = true;
  spin = 0;
  steerVis = 0;
  /** nitro charge 0..1; tunnels and arches refill it */
  boost = 0.5;
  boosting = false;
  /** seconds of protection after a respawn */
  shield = 0;
  /** last place it was driving normally */
  safeZ = 0;
  /** suspension travel per wheel, for rendering */
  readonly wheelY = new Float32Array(6);

  constructor(
    readonly id: number,
    readonly player: boolean,
    readonly color: number,
  ) {}

  get speed() {
    return Math.hypot(this.vx, this.vz);
  }

  reset(x: number, z: number, world: World, level = 0) {
    this.x = x;
    this.z = z;
    this.safeZ = z;
    this.y = world.surface(x, z, world.floor(x, z) + level + 1) + RIDE;
    this.yawRate = this.pitch = this.roll = 0;
    this.hitCool = 0;
    this.grounded = true;
    this.boosting = false;
    this.wheelY.fill(0);
    const t = world.tangent(z);
    this.yaw = Math.atan2(t[0], t[1]);
    this.vx = t[0] * 18;
    this.vz = t[1] * 18;
    this.vy = 0;
    this.integrity = 100;
    this.alive = true;
    this.held = false;
    this.hurt = 0;
  }

  update(dt: number, input: Input, world: World, levs: Leviathan[], invulnerable: boolean, onHit: (h: Hit) => void) {
    this.hitCool = Math.max(0, this.hitCool - dt);
    this.hurt = Math.max(0, this.hurt - dt * 1.4);
    this.shield = Math.max(0, this.shield - dt);
    invulnerable ||= this.shield > 0;
    let fx = Math.sin(this.yaw),
      fz = Math.cos(this.yaw);
    // right-hand axis
    let rx = -fz,
      rz = fx;
    let vf = this.vx * fx + this.vz * fz;
    let vl = this.vx * rx + this.vz * rz;
    const power = this.integrity < 35 ? 0.78 : 1;
    let al = 0;
    if (this.grounded) {
      if (input.throttle > 0) al = input.throttle * 13 * power * Math.max(0, 1 - Math.pow(Math.max(0, vf) / (MAX_SPEED * power), 2));
      else if (input.throttle < 0) al = vf > 1 ? -20 : vf > -9 ? -6 : 0;
      al -= vf * 0.045 + Math.sign(vf) * (world.def.sand ? 0.9 : 0.4);
      if (input.brake) al -= Math.sign(vf) * 9;
    }
    this.boosting = !!input.boost && this.boost > 0.02 && !input.brake;
    if (this.boosting) {
      this.boost = Math.max(0, this.boost - dt * 0.34);
      if (vf < MAX_SPEED + 13) al += 15;
    } else this.boost = Math.min(1, this.boost + dt * (this.covered(world) ? 0.45 : 0.03));
    vf += al * dt;

    const grip = !this.grounded ? 0 : input.brake ? 1.7 : world.def.sand ? 5.2 : 7.5;
    const maxLat = input.brake ? 9 : world.def.sand ? 15 : 19;
    const lat = clamp(-vl * grip, -maxLat, maxLat);
    vl += lat * dt;

    const steer = input.steer * lerp(0.56, 0.17, Math.min(1, Math.abs(vf) / MAX_SPEED));
    let wr = -(vf / 3.6) * Math.tan(steer) * (input.brake ? 1.45 : 1);
    const wMax = 17 / Math.max(6, Math.abs(vf));
    wr = clamp(wr, -wMax * (input.brake ? 1.6 : 1), wMax * (input.brake ? 1.6 : 1));
    if (this.grounded) this.yawRate = damp(this.yawRate, wr, 8, dt);
    this.yaw = wrapA(this.yaw + this.yawRate * dt);
    this.vx = fx * vf + rx * vl;
    this.vz = fz * vf + rz * vl;

    this.x += this.vx * dt;
    this.z += this.vz * dt;

    this.collideTerrain(world, invulnerable, onHit);
    this.collideProps(world, invulnerable, onHit);
    this.collideRocks(world, invulnerable, onHit);
    this.collideLeviathans(world, this.shield > 0 ? [] : levs, invulnerable, onHit);
    this.deckRails(world);

    // ---- suspension
    fx = Math.sin(this.yaw);
    fz = Math.cos(this.yaw);
    rx = -fz;
    rz = fx;
    const here = world.surface(this.x, this.z, this.y);
    // anything far above the ground under the middle is a wall, not something to stand on
    const at = (u: number, f: number) => Math.min(here + 1.6, world.surface(this.x - rx * u + fx * f, this.z - rz * u + fz * f, this.y));
    const hs = WHEELS.map(([u, f]) => at(u, f));
    const mean = hs.reduce((a, b) => a + b, 0) / hs.length;
    const target = mean + RIDE;
    this.grounded = this.y < target + 0.55;
    if (this.grounded) this.vy += ((target - this.y) * 90 - this.vy * 13) * dt;
    else this.vy -= 20 * dt;
    this.vy = clamp(this.vy, -24, MAX_UP * 2);
    this.y += this.vy * dt;
    const front = (hs[0] + hs[1]) / 2,
      rear = (hs[4] + hs[5]) / 2;
    // local -x wheels are 0, 2, 4; a positive roll raises local +x
    const minus = (hs[0] + hs[2] + hs[4]) / 3,
      plus = (hs[1] + hs[3] + hs[5]) / 3;
    const pitchT = clamp(-Math.atan2(front - rear, 3.65) - al * 0.0055, -0.6, 0.6);
    const rollT = clamp(Math.atan2(plus - minus, 2.5) + lat * 0.0045, -0.5, 0.5);
    const k = this.grounded ? 12 : 1.5;
    this.pitch = damp(this.pitch, pitchT, k, dt);
    this.roll = damp(this.roll, rollT, k, dt);

    // hard constraint: with the pose as drawn, neither a wheel nor the hull may be below ground
    const cp = Math.cos(this.pitch),
      sp = Math.sin(this.pitch),
      cr = Math.cos(this.roll),
      sr = Math.sin(this.roll);
    let floor = -Infinity;
    for (let i = 0; i < 6; i++) {
      const [u, f] = WHEELS[i];
      floor = Math.max(floor, hs[i] + WHEEL_R - cp * (u * sr + BUMP * cr) + f * sp);
    }
    for (const [u, ly, f] of BELLY) floor = Math.max(floor, at(u, f) + 0.06 - cp * (u * sr + ly * cr) + f * sp);
    if (this.y < floor) {
      this.y = floor;
      this.vy = Math.max(0, this.vy);
      this.grounded = true;
    }
    if (this.grounded) this.safeZ = this.z;

    this.spin += (vf / 0.66) * dt;
    this.steerVis = damp(this.steerVis, -steer, 10, dt);
    // put each wheel on its contact point, solving in the tilted frame of the body
    for (let i = 0; i < 6; i++) {
      const [u, f] = WHEELS[i];
      const wy = ((hs[i] + WHEEL_R - this.y + f * sp) / cp - u * sr) / cr;
      this.wheelY[i] = clamp(wy, -DROOP, BUMP);
    }
  }

  /** Under a tunnel roof, a bridge or an arch. */
  private covered(world: World) {
    if (world.ceiling(this.x, this.z, this.y) < Infinity) return true;
    for (const f of world.formationsBetween(this.z - 3.5, this.z + 3.5))
      if ((f.kind === "arch" || f.kind === "chock") && f.road && !world.broken.has(f.id) && Math.abs(this.x - f.road.x) < f.road.w - 1) return true;
    return false;
  }

  private damage(amount: number, inv: boolean) {
    if (inv) return;
    amount *= 0.55;
    this.integrity = Math.max(0, this.integrity - amount);
    this.hurt = Math.min(1, this.hurt + amount / 18);
  }

  /** Height of the road this vehicle is on above the natural floor (bridge ramps). */
  private level(world: World) {
    const d = world.deck(this.x, this.z);
    if (d !== null && this.y > d - 2.8) return world.paths(this.z)[0].lift;
    const p = world.paths(this.z)[world.pathIndex(this.x - world.cx(this.z), this.z)];
    return p.lift > 0 && this.y - world.floor(this.x, this.z) > p.lift - 3 ? p.lift : 0;
  }

  private collideTerrain(world: World, inv: boolean, onHit: (h: Hit) => void) {
    const s = this.speed || 1;
    const nx0 = this.x + (this.vx / s) * 2,
      nz0 = this.z + (this.vz / s) * 2;
    const level = this.level(world);
    // only rock counts as a wall (canyon sides, massifs); dune faces are drivable
    const rock = (x: number, z: number) => Math.max(0, world.surface(x, z, this.y) - world.floor(x, z) - level);
    const gx = (rock(nx0 + 0.8, nz0) - rock(nx0 - 0.8, nz0)) / 1.6;
    const gz = (rock(nx0, nz0 + 0.8) - rock(nx0, nz0 - 0.8)) / 1.6;
    const g = Math.hypot(gx, gz);
    const u = this.x - world.cx(this.z);
    const road = world.paths(this.z)[world.pathIndex(u, this.z)];
    const out = Math.abs(u - road.off) > road.w + 1.5;
    if (g >= 0.7 || out) {
      let nx: number, nz: number;
      if (g >= 0.7) {
        nx = -gx / g;
        nz = -gz / g;
      } else {
        nx = -Math.sign(u - road.off);
        nz = 0;
      }
      const vn = this.vx * nx + this.vz * nz;
      if (vn < 0) {
        this.x -= this.vx / 60;
        this.z -= this.vz / 60;
        this.vx -= nx * vn * 1.15;
        this.vz -= nz * vn * 1.15;
        // scrub speed in proportion to the impact only: grazing a wall must never stall the truck
        const scrub = 1 - Math.min(0.03, -vn * 0.003);
        this.vx *= scrub;
        this.vz *= scrub;
        // swing the nose along the obstruction instead of bouncing off it
        const along = Math.atan2(this.vx, this.vz);
        if (this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw) > 0) this.yaw += clamp(wrapA(along - this.yaw), -0.09, 0.09);
        if (-vn > 6 && this.hitCool === 0) {
          this.hitCool = 0.4;
          this.damage((-vn - 5) * 0.4, inv);
          onHit({ x: this.x - nx * 2, y: this.y + 0.5, z: this.z - nz * 2, force: -vn });
        }
      }
      this.x += nx * 0.12;
      this.z += nz * 0.12;
    }
    // corners and flanks are pushed out too, so the hull never sinks into a rock face
    const fx = Math.sin(this.yaw),
      fz = Math.cos(this.yaw);
    for (const [cu, cf] of CORNERS) {
      const ox = fz * cu + fx * cf,
        oz = -fx * cu + fz * cf;
      if (rock(this.x + ox, this.z + oz) < 1.1) continue;
      const l = Math.hypot(ox, oz);
      this.x -= (ox / l) * 0.14;
      this.z -= (oz / l) * 0.14;
      const vn = (this.vx * ox + this.vz * oz) / l;
      if (vn > 0) {
        this.vx -= (ox / l) * vn;
        this.vz -= (oz / l) * vn;
      }
    }
  }

  /** Parapet boulders keep you on the flyover once you are up there. */
  private deckRails(world: World) {
    const d = world.deck(this.x, this.z);
    if (d === null || this.y < d - 1.5) return;
    const A = world.paths(this.z)[0];
    const rel = this.x - world.cx(this.z) - A.off;
    const lim = A.w - 1.5;
    if (Math.abs(rel) <= lim) return;
    this.x -= rel - Math.sign(rel) * lim;
    const t = world.tangent(this.z);
    this.vx = damp(this.vx, t[0] * this.speed, 6, 1 / 60);
  }

  /** Solid obstacle: bounce off and glance to whichever side the nose already favours. */
  private glance(x: number, y: number, z: number, r: number, inv: boolean, onHit: (h: Hit) => void) {
    const dx = this.x - x,
      dz = this.z - z;
    const d = Math.hypot(dx, dz) || 1,
      need = r + 1.6;
    if (d >= need) return;
    const nx = dx / d,
      nz = dz / d;
    const vn = this.vx * nx + this.vz * nz;
    this.x += nx * Math.min(0.5, need - d);
    this.z += nz * Math.min(0.5, need - d);
    if (vn >= 0) return;
    this.vx -= nx * vn * 1.12;
    this.vz -= nz * vn * 1.12;
    const scrub = 1 - Math.min(0.07, -vn * 0.006);
    this.vx *= scrub;
    this.vz *= scrub;
    const side = nx * Math.cos(this.yaw) - nz * Math.sin(this.yaw) >= 0 ? 1 : -1;
    this.yaw = wrapA(this.yaw + side * 0.035);
    if (-vn > 5 && this.hitCool === 0) {
      this.hitCool = 0.4;
      this.damage((-vn - 4) * 0.5, inv);
      onHit({ x: x + nx * r, y: y + 1, z: z + nz * r, force: -vn });
    }
  }

  /** Arch legs and rock columns, plus whatever has fallen off them. */
  private collideRocks(world: World, inv: boolean, onHit: (h: Hit) => void) {
    for (const f of world.formationsBetween(this.z - 24, this.z + 24))
      for (const c of f.colliders) if (this.y > c.y0 && this.y < c.y1 && Math.abs(c.z - this.z) < c.r + 3) this.glance(c.x, this.y, c.z, c.r, inv, onHit);
    for (const p of world.rubble) {
      if (p.wait > 0 || Math.abs(p.z - this.z) > 7 || Math.abs(p.x - this.x) > 7) continue;
      if (p.y - p.r > this.y + 1.8 || p.y + p.r < this.y - 0.6) continue;
      const dx = this.x - p.x,
        dz = this.z - p.z;
      const d = Math.hypot(dx, dz) || 1;
      if (d >= p.r + 1.6) continue;
      const fall = Math.hypot(p.vx, p.vy, p.vz);
      if (!p.rest && fall > 7) {
        // struck by falling rock
        if (this.hitCool === 0) {
          this.hitCool = 0.6;
          this.damage(Math.min(34, fall * p.r * 0.9), inv);
          this.vx = this.vx * 0.75 + (dx / d) * 4;
          this.vz = this.vz * 0.75 + (dz / d) * 4;
          onHit({ x: p.x, y: p.y, z: p.z, force: 9 });
        }
        p.vx *= 0.3;
        p.vz *= 0.3;
      } else if (p.r < 0.95) {
        // small pieces get shoved aside at a little cost in speed
        p.vx = this.vx * 0.7 - (dx / d) * 5;
        p.vz = this.vz * 0.7 - (dz / d) * 5;
        p.vy = 3;
        p.rest = false;
        this.vx *= 0.96;
        this.vz *= 0.96;
      } else {
        this.glance(p.x, p.y, p.z, p.r * 0.85, inv, onHit);
        // a truck leaning on a block slowly bulldozes it, so nothing wedges for good
        if (this.speed < 8) {
          p.x -= (dx / d) * 0.07;
          p.z -= (dz / d) * 0.07;
          p.rest = false;
        }
      }
    }
  }

  private collideProps(world: World, inv: boolean, onHit: (h: Hit) => void) {
    const c0 = Math.floor((this.z - 6) / 40),
      c1 = Math.floor((this.z + 6) / 40);
    for (let c = c0; c <= c1; c++) for (const p of world.propsIn(c)) {
      if (world.smashed.has(p.id) || Math.abs(p.z - this.z) > 6 || Math.abs(p.y - this.y) > 4) continue;
      const dx = this.x - p.x,
        dz = this.z - p.z;
      const d = Math.hypot(dx, dz) || 1,
        need = p.r + 1.7;
      if (d >= need) continue;
      const nx = dx / d,
        nz = dz / d;
      const vn = this.vx * nx + this.vz * nz;
      if (vn >= 0) continue;
      if (p.mass < 2500 && -vn > 0.5) {
        // momentum exchange: light props give way and cost a little speed
        const dv = Math.min(MAX_DV, (-vn * p.mass) / (MASS + p.mass)) * (-vn > 4 ? 1.15 : 0.6);
        this.vx += nx * dv;
        this.vz += nz * dv;
        world.smashed.add(p.id);
        if (p.kind !== "shrub") this.damage(dv * 0.5, inv);
        onHit({ x: p.x, y: p.y + 1, z: p.z, force: dv * 2, prop: p });
      } else {
        const dv = -vn * 1.12;
        this.vx += nx * dv;
        this.vz += nz * dv;
        const scrub = 1 - Math.min(0.07, -vn * 0.006);
        this.vx *= scrub;
        this.vz *= scrub;
        this.x += nx * (need - d);
        this.z += nz * (need - d);
        // glance off to whichever side the nose already favours, instead of stopping dead
        const side = nx * Math.cos(this.yaw) - nz * Math.sin(this.yaw) >= 0 ? 1 : -1;
        this.yaw = wrapA(this.yaw + side * 0.025);
        if (-vn > 5 && this.hitCool === 0) {
          this.hitCool = 0.4;
          this.damage((-vn - 4) * 0.5, inv);
          onHit({ x: p.x + nx * p.r, y: p.y + 1, z: p.z + nz * p.r, force: -vn });
        }
      }
    }
  }

  private collideLeviathans(world: World, levs: Leviathan[], inv: boolean, onHit: (h: Hit) => void) {
    const cy = this.y + 0.9;
    for (const l of levs) {
      if (Math.hypot(this.x - l.bx, this.z - l.bz) > l.br + 4) continue;
      const O = l.occ;
      for (let i = 0; i < l.occN; i++) {
        const k = i * 5;
        const r = O[k + 3];
        const dx = this.x - O[k],
          dy = cy - O[k + 1],
          dz = this.z - O[k + 2];
        const need = r * 0.95 + 1.5;
        const d = Math.hypot(dx, dy, dz);
        if (d >= need || d < 1e-3) continue;
        if (O[k + 1] + r < world.height(O[k], O[k + 2])) continue; // fully buried
        const h = Math.hypot(dx, dz) || 1;
        let nx = dx / h,
          nz = dz / h;
        // never pin a vehicle between a body and rock: slide it along the corridor instead
        const px = this.x + nx * 3,
          pz = this.z + nz * 3;
        if (world.base(px, pz) - world.floor(px, pz) - this.level(world) > 0.8) {
          const t = world.tangent(this.z);
          const s = dx * t[0] + dz * t[1] >= 0 ? 1 : -1;
          nx = t[0] * s;
          nz = t[1] * s;
        }
        // glance: only part of the body's speed transfers
        const rv = (this.vx - l.dx * l.speed * 0.35) * nx + (this.vz - l.dz * l.speed * 0.35) * nz;
        const before = this.speed;
        const bite = i === 0 && l.lunge > 0;
        if (rv < 0) {
          const dv = Math.min(bite ? MAX_DV + 2 : MAX_DV, -rv * 1.1);
          this.vx += nx * dv;
          this.vz += nz * dv;
          // never gain more than a modest amount of speed from a hit
          const cap = Math.max(before, 10) + 3;
          const s = this.speed;
          if (s > cap) {
            this.vx *= cap / s;
            this.vz *= cap / s;
          }
          if (this.hitCool === 0) {
            this.hitCool = bite ? 1 : 0.45;
            this.vy = Math.min(MAX_UP, this.vy + Math.min(2.2, dv * 0.3));
            this.vx *= 0.9;
            this.vz *= 0.9;
            this.yawRate += clamp((Math.random() - 0.5) * dv * 0.25, -0.8, 0.8);
            this.damage(bite ? 12 : 1 + dv * 0.4, inv);
            onHit({ x: this.x - nx * 1.5, y: cy, z: this.z - nz * 1.5, force: dv + (bite ? 6 : 0) });
          }
        }
        const push = Math.min(0.3, (need - d) * 0.5);
        this.x += nx * push;
        this.z += nz * push;
        break;
      }
    }
  }
}
