/**
 * Vehicle physics for the "Mule 6x6" (model lives in fleet.ts).
 * Grounded arcade-sim: tyre grip with slip, weight transfer, damped suspension, and hard
 * clamps on every collision impulse so nothing ever launches it.
 */
import { clamp, damp, lerp, wrapA } from "../specimens/core/util";
import type { Leviathan } from "./leviathan";
import { nearestOn } from "./geology";
import { DECK_END, DECK_HW, DECK_SPAN, type Prop, type World } from "./world";

export const MASS = 4200;
export const MAX_SPEED = 35;
/** Largest velocity change (m/s) any single glance can deliver. */
export const MAX_DV = 7;
export const MAX_UP = 4;
const RIDE = 0.72;
const WHEEL_R = 0.66;
/** how far a wheel may travel up into its arch */
const TRAVEL = 0.26;
/** low points of the hull: [right, forward, height] */
const BELLY: [number, number, number][] = [
  [0, 2.75, 0.12], [-1, 2.4, 0.05], [1, 2.4, 0.05], [0, 1, -0.18], [0, -0.55, -0.18], [-1, -2.6, 0.05], [1, -2.6, 0.05],
];

export interface Input {
  throttle: number;
  steer: number;
  brake: boolean;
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
  /** seconds of protection left after a respawn */
  ghost = 0;
  private inv = false;
  private wheelH = [0, 0, 0, 0, 0, 0];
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

  reset(x: number, z: number, world: World) {
    this.x = x;
    this.z = z;
    this.y = world.surface(x, z, -1e9) + RIDE;
    const t = world.tangent(z);
    this.yaw = Math.atan2(t[0], t[1]);
    this.vx = t[0] * 18;
    this.vz = t[1] * 18;
    this.vy = 0;
    this.integrity = 100;
    this.alive = true;
    this.held = false;
    this.hurt = 0;
    this.ghost = 0;
    this.yawRate = 0;
    this.pitch = 0;
    this.roll = 0;
    this.grounded = true;
    this.wheelY.fill(-0.06);
    this.unsink(world);
  }

  /** Hard limit: nothing (bumps, jaws, bodies) can ever shove a truck into the rock. */
  contain(world: World) {
    const d = world.sdf(this.x, this.z);
    if (d <= -0.8) return;
    const i = world.nearestLane(this.x, this.z);
    const side = world.cx(this.z) + world.lane_(this.z, i).c > this.x ? 1 : -1;
    this.x += side * (d + 0.8);
  }

  /** Falling rock: a shove and dents, clamped like any other impact. */
  impact = (vx: number, vz: number, size: number) => {
    if (this.ghost > 0 || this.held) return;
    this.vx = this.vx * 0.8 + clamp(vx * 0.3, -4, 4);
    this.vz = this.vz * 0.8 + clamp(vz * 0.3, -4, 4);
    this.damage(size * 7, this.inv);
  };

  /** Ground under a point; anything far above the body is a wall to collide with, not to stand on. */
  private ground(world: World, x: number, z: number) {
    const h = world.surface(x, z, this.y);
    return h - this.y > 1.6 ? this.y - RIDE : h;
  }

  /** Lowest height the body centre may take with no wheel or hull point inside the ground. */
  private floorY(world: World) {
    const fx = Math.sin(this.yaw),
      fz = Math.cos(this.yaw);
    const rx = -fz,
      rz = fx;
    const sr = Math.sin(this.roll),
      cr = Math.cos(this.roll),
      sp = Math.sin(this.pitch),
      cp = Math.cos(this.pitch);
    let low = -1e9;
    const at = (u: number, f: number) => this.ground(world, this.x - rx * u + fx * f, this.z - rz * u + fz * f);
    for (let i = 0; i < 6; i++) {
      const [u, f] = WHEELS[i];
      const h = (this.wheelH[i] = at(u, f));
      low = Math.max(low, h + WHEEL_R - TRAVEL - (u * sr * cp - f * sp));
    }
    for (const [u, f, b] of BELLY) low = Math.max(low, at(u, f) + 0.04 - ((u * sr + b * cr) * cp - f * sp));
    return low;
  }

  /** Push the body (and wheels) back above ground; safe to call after terrain moves under it. */
  unsink(world: World) {
    const low = this.floorY(world);
    if (this.y < low) {
      this.y = low;
      this.vy = Math.max(0, this.vy);
    }
    const sr = Math.sin(this.roll),
      sp = Math.sin(this.pitch),
      cp = Math.cos(this.pitch);
    for (let i = 0; i < 6; i++) {
      const [u, f] = WHEELS[i];
      this.wheelY[i] = clamp(this.wheelH[i] + WHEEL_R - this.y - (u * sr * cp - f * sp), -0.35, TRAVEL);
    }
  }

  update(dt: number, input: Input, world: World, levs: Leviathan[], invulnerable: boolean, onHit: (h: Hit) => void) {
    this.hitCool = Math.max(0, this.hitCool - dt);
    this.ghost = Math.max(0, this.ghost - dt);
    this.inv = invulnerable || this.ghost > 0;
    invulnerable = this.inv;
    this.hurt = Math.max(0, this.hurt - dt * 1.4);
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
    if (this.ghost === 0) this.collideLeviathans(world, levs, invulnerable, onHit);

    this.contain(world);

    // ---- suspension
    fx = Math.sin(this.yaw);
    fz = Math.cos(this.yaw);
    rx = -fz;
    rz = fx;
    const hs = WHEELS.map(([u, f]) => this.ground(world, this.x - rx * u + fx * f, this.z - rz * u + fz * f));
    const mean = hs.reduce((a, b) => a + b, 0) / hs.length;
    const front = (hs[0] + hs[1]) / 2,
      rear = (hs[4] + hs[5]) / 2;
    // wheel pairs are [-u, +u]
    const neg = (hs[0] + hs[2] + hs[4]) / 3,
      pos = (hs[1] + hs[3] + hs[5]) / 3;
    const pitchT = clamp(-Math.atan2(front - rear, 3.65) - al * 0.0035, -0.5, 0.5);
    const rollT = clamp(Math.atan2(pos - neg, 2.5) + lat * 0.0055, -0.45, 0.45);
    const k = this.grounded ? 12 : 1.5;
    this.pitch = damp(this.pitch, pitchT, k, dt);
    this.roll = damp(this.roll, rollT, k, dt);

    // resting on a ledge with one wheel still counts as traction
    const target = Math.max(mean + RIDE, this.floorY(world));
    this.grounded = this.y < target + 0.55;
    if (this.grounded) this.vy += ((target - this.y) * 90 - this.vy * 14) * dt;
    else this.vy -= 20 * dt;
    this.vy = clamp(this.vy, -24, this.grounded ? 9 : MAX_UP);
    this.y += this.vy * dt;

    this.spin += (vf / WHEEL_R) * dt;
    this.steerVis = damp(this.steerVis, -steer, 10, dt);
    // hard floor last: nothing is ever allowed to sit inside the ground
    this.unsink(world);
  }

  private damage(amount: number, inv: boolean) {
    if (inv) return;
    amount *= 0.55;
    this.integrity = Math.max(0, this.integrity - amount);
    this.hurt = Math.min(1, this.hurt + amount / 18);
  }

  /** Slide along an obstruction whose outward normal is (nx, nz). */
  private deflect(nx: number, nz: number, inv: boolean, onHit: (h: Hit) => void) {
    const vn = this.vx * nx + this.vz * nz;
    if (vn >= 0) return;
    this.x -= this.vx / 60;
    this.z -= this.vz / 60;
    this.vx -= nx * vn * 1.12;
    this.vz -= nz * vn * 1.12;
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

  private collideTerrain(world: World, inv: boolean, onHit: (h: Hit) => void) {
    const s = this.speed || 1;
    const nose = world.sdf(this.x + (this.vx / s) * 2, this.z + (this.vz / s) * 2);
    const here = world.sdf(this.x, this.z);
    const depth = Math.max(nose, here) + 1.1;
    if (depth > 0) {
      // the normal always points across the nearest path, so a divider's tip can never stall you
      const i = world.nearestLane(this.x, this.z);
      const z = this.z + 2;
      const c0 = world.cx(z - 3) + world.lane_(z - 3, i).c,
        c1 = world.cx(z + 3) + world.lane_(z + 3, i).c;
      const slope = (c1 - c0) / 6,
        l = Math.hypot(slope, 1);
      const side = world.cx(this.z) + world.lane_(this.z, i).c > this.x ? 1 : -1;
      const nx = side / l,
        nz = (-side * slope) / l;
      this.deflect(nx, nz, inv, onHit);
      const push = Math.min(0.3, 0.04 + Math.max(0, here + 1.1) * 0.3);
      this.x += nx * push;
      this.z += nz * push;
    }
    // crossover bridge: ramp sides are solid, the raised deck has a stone parapet
    const sec = world.sectionAt(this.z);
    const dz = Math.abs(this.z - sec.zm);
    if (!(dz < DECK_END)) return;
    const c = world.cx(this.z) + world.lane_(this.z, 0).c;
    const u = this.x - c;
    const rise = world.deckTop(c, this.z) - world.floor(c, this.z);
    if (rise < 1.2) return;
    const onDeck = this.y > world.deckTop(c, this.z) - 1.4;
    const au = Math.abs(u),
      side = Math.sign(u) || 1;
    if (onDeck) {
      if (au > DECK_HW - 1.4 && au < DECK_HW + 1) {
        this.deflect(-side, 0, inv, onHit);
        this.x = c + side * (DECK_HW - 1.4);
      }
    } else if (dz > DECK_SPAN - 2.6 && au < DECK_HW + 1.5) {
      const inZ = dz - (DECK_SPAN - 2.6),
        inU = DECK_HW + 1.5 - au;
      if (inZ < inU && inZ < 2.5) {
        // nose into the ramp face from under the span: back out along the road
        const back = this.z < sec.zm ? 1 : -1;
        this.deflect(0, back, inv, onHit);
        this.z += back * Math.min(0.5, inZ);
        this.x += side * 0.12;
      } else {
        this.deflect(side, 0, inv, onHit);
        this.x += side * Math.min(0.5, inU);
      }
    }
  }

  /** Arch feet, hoodoos and fallen rubble: immovable circles. */
  private collideRocks(world: World, inv: boolean, onHit: (h: Hit) => void) {
    if (this.ghost > 0) return;
    for (const o of world.geo.obstacles(this.z, 10)) {
      if (this.y - 0.4 > o.top) continue;
      const [ox, oz] = nearestOn(o, this.x, this.z);
      const dx = this.x - ox,
        dz = this.z - oz;
      const need = o.r + 1.5;
      if (dx > need || dx < -need || dz > need || dz < -need) continue;
      const d = Math.hypot(dx, dz) || 1;
      if (d >= need) continue;
      const nx = dx / d,
        nz = dz / d;
      const vn = this.vx * nx + this.vz * nz;
      if (vn < 0) {
        this.deflect(nx, nz, inv, onHit);
        const side = nx * Math.cos(this.yaw) - nz * Math.sin(this.yaw) >= 0 ? 1 : -1;
        this.yaw = wrapA(this.yaw + side * 0.02);
      }
      this.x += nx * Math.min(0.5, need - d);
      this.z += nz * Math.min(0.5, need - d);
    }
  }

  private collideProps(world: World, inv: boolean, onHit: (h: Hit) => void) {
    const c0 = Math.floor((this.z - 6) / 40),
      c1 = Math.floor((this.z + 6) / 40);
    for (let c = c0; c <= c1; c++) for (const p of world.propsIn(c)) {
      if (world.smashed.has(p.id) || Math.abs(p.z - this.z) > 6) continue;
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
        if (world.sdf(px, pz) > 0) {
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
