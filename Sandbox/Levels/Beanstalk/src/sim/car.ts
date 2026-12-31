import { Matrix4, Quaternion, Vector3 } from "three";
import { HALF_W, wrapU } from "./profile";
import type { Plant } from "./plant";
import {
  type LeafBridge,
  makeFrame,
  makePoint,
  Stem,
  type Surface,
} from "./surface";

export interface Drive {
  throttle: number;
  brake: number;
  steer: number;
}

export interface Obstacle {
  stem: Stem;
  s: number;
  u: number;
  r: number;
}

const G = 9.81;
const POWER = 860; // W per kg
// Speed at which each gear runs out. The first ones are very short, so the
// car can pull away on a vertical or overhanging stalk.
const GEARS = [8, 14, 21, 29, 38, 49, 64];
const MAX_PULL = 34; // m/s^2, tyre-limited
const HOLD_SPEED = 0.35; // below this the adhesive tread lets go

const clamp = (x: number, a: number, b: number) =>
  x < a ? a : x > b ? b : x;

const UP = new Vector3(0, 1, 0);
const a = makePoint();
const b = makePoint();
const c = makePoint();
const fr = makeFrame();
const fr2 = makeFrame();
const lat = new Vector3();
const tmp = new Vector3();
const m4 = new Matrix4();
const q1 = new Quaternion();

export class Car {
  plant: Plant;
  surf: Surface;
  s = 16;
  u = 0;
  psi = 0;
  v = 0;
  gear = 0;
  mode: "grip" | "fall" | "reel" = "grip";
  pos = new Vector3();
  quat = new Quaternion();
  nrm = new Vector3(0, 1, 0);
  fwd = new Vector3(0, 0, -1);
  vel = new Vector3();
  spin = new Vector3();
  steerAngle = 0;
  braking = 0;
  pull = 0;
  jolt = 0;
  wheelTurn = 0;
  still = 0;
  fallTime = 0;
  anchor = new Vector3();
  auto = true;
  hold = true; // waits at the root until the stalk is under way
  bridgesUsed = 0;
  /** largest correction ever needed when changing surface, in metres */
  worstStep = 0;
  releases = 0;
  private offset = new Vector3();
  private last: { surf: Surface; s: number; u: number };
  private choice = new Map<Stem, boolean>();
  private reelFrom = new Vector3();
  private reelQ = new Quaternion();
  private time = 0;
  private rnd: () => number;

  constructor(plant: Plant, rnd: () => number = Math.random) {
    this.plant = plant;
    this.surf = plant.leader;
    this.last = { surf: this.surf, s: this.s, u: 0 };
    this.rnd = rnd;
    this.pose(1);
  }

  /** Progress expressed as a distance along the main stalk. */
  get along(): number {
    const f = this.surf;
    if (f === this.plant.leader) return this.s;
    if (f instanceof Stem) {
      const i = clamp(Math.floor(this.s), 0, f.count - 1);
      return f.polar[i * 3] ?? f.forkS;
    }
    const l = f as LeafBridge;
    if (l.to === this.plant.leader) return l.toS - (l.full - this.s) + 8;
    const i = clamp(Math.floor(l.toS), 0, l.to.count - 1);
    return l.to.polar[i * 3];
  }

  /** Metres of road that exist ahead before a live tip. */
  get roadAhead(): number {
    const f = this.surf;
    if (f instanceof Stem) {
      if (f.exit && f.exit.open > 0.6) return 999;
      return f.length - this.s;
    }
    return 999;
  }

  update(dt: number, input: Drive, obstacles: Obstacle[]) {
    this.time += dt;
    this.jolt *= Math.exp(-3.2 * dt);
    if (this.mode === "fall") return this.fall(dt);
    if (this.mode === "reel") return this.reel(dt);

    let { throttle, brake, steer } = input;
    this.surf.surfaceAt(this.s, this.u, a);
    lat.crossVectors(a.tan, a.nrm);
    const slope = a.tan.y * Math.cos(this.psi) + lat.y * Math.sin(this.psi);

    let psiGoal: number;
    if (this.auto) {
      const goal = this.hold ? 0 : this.targetSpeed(obstacles);
      const need = (goal - this.v) * 2.4 + G * slope;
      const avail = this.available();
      throttle = this.hold ? 0 : clamp(need / avail, 0, 1);
      brake = this.hold ? 1 : clamp((this.v - goal - 1.5) * 0.12, 0, 1);
      const ut = this.lane(obstacles);
      let e = ut - this.u;
      if (this.surf instanceof Stem) e = wrapU(e, this.scaleHere());
      psiGoal = clamp(e * 0.075, -0.24, 0.24);
      steer = psiGoal / 0.24;
    } else {
      const most = 0.16 + 0.42 * Math.exp(-this.v / 22);
      psiGoal = steer * most;
    }

    // Engine through short gears, gravity, drag, rolling resistance.
    let g = 0;
    while (g < GEARS.length - 1 && this.v > GEARS[g] * 0.93) g++;
    this.gear = g;
    const pull = throttle * this.available();
    this.pull += (pull / MAX_PULL - this.pull) * Math.min(1, dt * 8);
    let acc = pull - G * slope - 0.0034 * this.v * this.v;
    const resist = 0.35 + brake * 32;
    const nv = this.v + acc * dt;
    if (nv > 0) this.v = Math.max(0, nv - resist * dt);
    else if (this.auto || a.nrm.y < 0.45) this.v = 0;
    else {
      // rolls gently backward on ordinary ground only
      acc = Math.min(0, acc + resist);
      this.v = Math.max(-4, this.v + acc * dt);
    }
    this.braking += (brake - this.braking) * Math.min(1, dt * 12);

    // A live tip is a dead end: ease off before running out of stalk.
    const room = this.roadAhead - 7;
    if (room < 900) this.v = Math.min(this.v, Math.sqrt(Math.max(0, room) * 46) + 1.2);

    // Steering, with the tread self-aligning to the direction of growth.
    this.psi += (psiGoal - this.psi) * Math.min(1, dt * (this.auto ? 5 : 7));
    this.steerAngle +=
      (clamp((psiGoal - this.psi) * 2.2 + steer * 0.12, -0.5, 0.5) -
        this.steerAngle) *
      Math.min(1, dt * 12);

    this.s += (this.v * Math.cos(this.psi) * dt) / a.stretch;
    this.u += this.v * Math.sin(this.psi) * dt;
    this.wheelTurn += (this.v * dt) / 0.42;

    // Gecko tread: holds in any attitude while rolling, lets go when stopped.
    if (Math.abs(this.v) < HOLD_SPEED && !this.hold) {
      this.still += dt;
      if (this.still > 0.3 && a.nrm.y < 0.45) {
        this.release();
        return;
      }
    } else this.still = 0;

    this.route();
    this.pose(dt);
    this.last.surf = this.surf;
    this.last.s = this.s;
    this.last.u = this.u;
  }

  private available() {
    let g = 0;
    while (g < GEARS.length - 1 && this.v > GEARS[g] * 0.93) g++;
    return Math.min(MAX_PULL, POWER / Math.max(GEARS[g] * 0.62, this.v, 3));
  }

  private scaleHere() {
    return this.surf instanceof Stem
      ? this.surf.frameAt(this.s, fr).scale
      : 1;
  }

  private targetSpeed(obstacles: Obstacle[]) {
    let v = 46;
    if (this.surf instanceof Stem) {
      for (const d of [4, 16, 30, 44]) {
        if (this.s + d + 8 > this.surf.length) break;
        this.surf.frameAt(this.s + d, fr);
        this.surf.frameAt(this.s + d + 8, fr2);
        const k = fr.t.angleTo(fr2.t) / 8;
        v = Math.min(v, Math.sqrt(48 / Math.max(k, 0.004)));
      }
      const room = this.roadAhead;
      if (room < 60) v = Math.min(v, Math.max(3, (room - 14) * 0.9));
    } else v = 34;
    if (this.blocked) v = Math.min(v, 20);
    if (obstacles.length === 0) this.blocked = false;
    return Math.max(4, v);
  }

  private blocked = false;

  /** Pick a clear line around whatever is on the road. */
  private lane(obstacles: Obstacle[]) {
    if (!(this.surf instanceof Stem)) return 0;
    let best = 0;
    let cost = 1e9;
    this.blocked = false;
    for (let x = -4; x <= 4.01; x += 0.5) {
      let k = Math.abs(x) * 0.35 + Math.abs(x - this.u) * 0.3;
      for (const o of obstacles) {
        if (o.stem !== this.surf) continue;
        const ahead = o.s - this.s;
        if (ahead < -3 || ahead > 75) continue;
        const gap = Math.abs(o.u - x) - o.r - 1.15;
        if (gap < 0.5) k += (0.5 - gap) * 14 * (1 - ahead / 95);
      }
      if (k < cost) {
        cost = k;
        best = x;
      }
    }
    if (cost > 14) this.blocked = true;
    return best + Math.sin(this.time * 0.35) * 0.3;
  }

  /** Move between stems and leaves wherever they join. */
  private route() {
    const f = this.surf;
    if (f instanceof Stem) {
      this.s = Math.max(1.5, this.s);
      this.u = wrapU(this.u, this.scaleHere());
      for (const ch of f.children) {
        const d = this.s - ch.forkS;
        if (d < 2 || d > 42 || ch.length < d + 26) continue;
        if (this.auto) {
          let want = this.choice.get(ch);
          if (want === undefined) {
            want = this.rnd() < 0.62;
            this.choice.set(ch, want);
          }
          if (want && d < 14) {
            this.change(ch, d);
            return;
          }
        } else if (d > 14 && d < 40) {
          // steer to the side the branch leaves on, and the car takes it
          ch.frameAt(d, fr);
          f.frameAt(this.s, fr2);
          const off = tmp.subVectors(fr.p, fr2.p).dot(fr2.b);
          if (Math.sign(off) === Math.sign(this.u) && Math.abs(this.u) > Math.abs(off) * 0.5) {
            this.change(ch, d);
            return;
          }
        }
      }
      if (f.exit && f.exit.open > 0.9 && this.s > f.exit.fromS + 2) {
        this.bridgesUsed++;
        this.change(f.exit, this.s - f.exit.fromS);
      }
    } else {
      const l = f as LeafBridge;
      this.s = Math.max(0.5, this.s);
      // cupped rim turns the tyres back in, so nothing slides off the edge
      const w = l.drivable(this.s);
      if (Math.abs(this.u) > w) {
        this.u = Math.sign(this.u) * (w + (Math.abs(this.u) - w) * 0.93);
        this.psi *= 0.6;
      }
      if (this.s > l.full - 8.5) this.change(l.to, l.toS);
    }
  }

  private change(to: Surface, guess: number) {
    this.surf.surfaceAt(this.s, this.u, a);
    const from = a.pos.clone();
    const p = to.project(from, guess);
    this.surf = to;
    this.s = p.s;
    this.u = p.u;
    to.surfaceAt(this.s, this.u, b);
    const gap = from.sub(b.pos);
    this.worstStep = Math.max(this.worstStep, gap.length());
    this.offset.add(gap);
  }

  /**
   * Where a fork's two stems still overlap, the tyres ride on whichever
   * surface stands higher.
   */
  private overlap(): number {
    const f = this.surf;
    if (!(f instanceof Stem)) return 0;
    let best = 0;
    const test = (o: Stem, s: number) => {
      if (s < 1 || s > o.length - 1) return;
      o.frameAt(s, fr);
      const at = s + tmp.subVectors(a.pos, fr.p).dot(fr.t);
      o.frameAt(at, fr);
      const x = tmp.subVectors(a.pos, fr.p).dot(fr.b);
      const w = 1 - clamp((Math.abs(x) / (HALF_W * fr.scale) - 0.74) / 0.22, 0, 1);
      if (w <= 0) return;
      o.surfaceAt(at, x, b);
      const h = tmp.subVectors(b.pos, a.pos).dot(a.nrm);
      if (h > 0 && h < 2.5 && b.nrm.dot(a.nrm) > 0.7) best = Math.max(best, h * w);
    };
    if (f.parent && this.s < 80) test(f.parent, f.forkS + this.s);
    for (const ch of f.children) {
      const d = this.s - ch.forkS;
      if (d > 0 && d < 80) test(ch, d);
    }
    return best;
  }
  private lift = 0;

  private pose(dt: number) {
    this.surf.surfaceAt(this.s, this.u, a);
    const over = this.overlap();
    this.lift += (over - this.lift) * Math.min(1, dt * (over > this.lift ? 12 : 6));
    this.surf.surfaceAt(this.s + 1.4, this.u, b);
    this.surf.surfaceAt(this.s - 1.4, this.u, c);
    this.offset.multiplyScalar(Math.exp(-7 * dt));
    this.pos.copy(a.pos).add(this.offset).addScaledVector(a.nrm, this.lift);
    this.nrm.copy(a.nrm).add(b.nrm).add(c.nrm).normalize();
    tmp.copy(a.tan).addScaledVector(this.nrm, -a.tan.dot(this.nrm)).normalize();
    lat.crossVectors(tmp, this.nrm);
    this.fwd
      .copy(tmp)
      .multiplyScalar(Math.cos(this.psi))
      .addScaledVector(lat, Math.sin(this.psi));
    lat.crossVectors(this.fwd, this.nrm);
    m4.makeBasis(lat, this.nrm, tmp.copy(this.fwd).negate());
    q1.setFromRotationMatrix(m4);
    this.quat.slerp(q1, dt >= 1 ? 1 : 1 - Math.exp(-20 * dt));
    this.vel.copy(this.fwd).multiplyScalar(this.v);
  }

  hit(strength: number, push: number) {
    if (this.mode !== "grip") return;
    this.jolt = Math.min(1, this.jolt + strength);
    this.v = Math.max(5, this.v * (1 - 0.5 * strength));
    this.psi += push * 0.25;
  }

  release() {
    this.releases++;
    this.mode = "fall";
    this.fallTime = 0;
    this.still = 0;
    this.vel.copy(this.nrm).multiplyScalar(1.6);
    this.spin.set(this.rnd() - 0.5, this.rnd() - 0.5, this.rnd() - 0.5);
  }

  private grab(surf: Surface, s: number, u: number, v: number) {
    this.mode = "grip";
    this.surf = surf;
    this.s = s;
    this.u = u;
    this.v = v;
    this.psi = 0;
    surf.surfaceAt(s, u, a);
    this.offset.subVectors(this.pos, a.pos);
  }

  private fall(dt: number) {
    this.fallTime += dt;
    this.vel.y -= G * dt;
    this.vel.multiplyScalar(1 - 0.08 * dt);
    this.pos.addScaledVector(this.vel, dt);
    q1.setFromAxisAngle(
      tmp.copy(this.spin).normalize(),
      this.spin.length() * 1.6 * dt,
    );
    this.quat.premultiply(q1).normalize();
    this.fwd.set(0, 0, -1).applyQuaternion(this.quat);
    this.nrm.copy(UP).applyQuaternion(this.quat);

    // another stalk underneath catches the car if the tyres touch it
    if (this.fallTime > 0.45) {
      const near = this.plant.nearest(this.pos, 10);
      if (near) {
        const p = near.stem.project(this.pos, near.s);
        near.stem.surfaceAt(p.s, p.u, a);
        const h = tmp.subVectors(this.pos, a.pos).dot(a.nrm);
        const away = near.stem !== this.last.surf || this.fallTime > 1.0;
        if (h < 0.8 && away && p.s < near.stem.length - 12 && a.nrm.y > -0.2) {
          this.jolt = 0.6;
          this.grab(near.stem, p.s, p.u, 9);
          return;
        }
      }
    }
    if (this.fallTime > 1.7 || this.pos.y < 2) {
      this.mode = "reel";
      this.fallTime = 0;
      this.reelFrom.copy(this.pos);
      this.reelQ.copy(this.quat);
    }
  }

  /** Anti-fall line: fired at the last good stretch of stalk, then wound in. */
  private reel(dt: number) {
    this.fallTime += dt;
    const l = this.last;
    l.surf.surfaceAt(l.s, l.u, a);
    this.anchor.copy(a.pos);
    const wait = 0.35;
    const x = clamp((this.fallTime - wait) / 1.25, 0, 1);
    if (x === 0) {
      this.vel.multiplyScalar(Math.exp(-6 * dt));
      this.reelFrom.addScaledVector(this.vel, dt);
      this.pos.copy(this.reelFrom);
      return;
    }
    const k = x * x * (3 - 2 * x);
    tmp.copy(a.pos).addScaledVector(a.nrm, 7 * (1 - k) * Math.min(1, k * 5));
    this.pos.lerpVectors(this.reelFrom, tmp, k);
    lat.crossVectors(a.tan, a.nrm);
    m4.makeBasis(lat, a.nrm, tmp.copy(a.tan).negate());
    q1.setFromRotationMatrix(m4);
    this.quat.slerpQuaternions(this.reelQ, q1, k);
    this.fwd.set(0, 0, -1).applyQuaternion(this.quat);
    this.nrm.copy(UP).applyQuaternion(this.quat);
    if (x >= 1) this.grab(l.surf, l.s, l.u, 12);
  }
}

/** How fast the plant should grow, in metres of main stalk per second. */
export function growthRate(plant: Plant, car: Car): number {
  const lead = plant.leader.length - car.along;
  let r = car.v * 0.75 + (235 - lead) * 0.8;
  const f = car.surf;
  if (f instanceof Stem && f !== plant.leader && !(f.exit && f.exit.open > 0)) {
    const left = f.length - car.s;
    if (left < 130) r = Math.max(r, 24 + (130 - left) * 0.9);
  }
  return clamp(r, lead > 1200 ? 1.2 : 3.5, 120);
}

export function openLeaves(plant: Plant, car: Car, dt: number) {
  for (const l of plant.bridges) {
    if (l.open >= 1) continue;
    const urgent = car.surf === l.from && l.fromS - car.s < 70;
    l.open = Math.min(1, l.open + dt / (urgent ? 0.8 : 2.6));
  }
}
