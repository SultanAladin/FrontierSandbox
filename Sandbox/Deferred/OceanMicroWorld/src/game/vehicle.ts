import * as THREE from "three";
import { G, RHO, clamp, rand, smooth } from "./util";
import { vehicleGeometry, litMaterial } from "./models";
import { channelX, type World } from "./rocks";
import type { Particles } from "./particles";
import type { WakeSim } from "./waves";

export interface Env {
  height(x: number, z: number): number; // swell + simulated wake
  swell(x: number, z: number): number;
  craft: Vehicle[];
  waterVy(x: number, z: number): number;
  world: World;
  wake: WakeSim;
  parts: Particles;
}

const MASS = 420;
const INERTIA = new THREE.Vector3(430, 460, 140); // pitch, yaw, roll
const AREA = 0.2;

/* hull sample points (body frame: +z bow, +x port) */
const HULL: THREE.Vector3[] = [];
for (const [z, y, x] of [[1.3, -0.17, 0.25], [0.45, -0.31, 0.44], [-0.45, -0.35, 0.46], [-1.35, -0.35, 0.46]]) {
  HULL.push(new THREE.Vector3(x, y + 0.09, z), new THREE.Vector3(0, y, z), new THREE.Vector3(-x, y + 0.09, z));
}
const BUMPERS = [[0, 0, 1.75], [0.55, 0, 0.8], [-0.55, 0, 0.8], [0.66, 0, -0.6], [-0.66, 0, -0.6], [0, 0, -1.7]].map((a) => new THREE.Vector3(...(a as [number, number, number])));

const _p = new THREE.Vector3(), _r = new THREE.Vector3(), _v = new THREE.Vector3(), _f = new THREE.Vector3();
const _F = new THREE.Vector3(), _T = new THREE.Vector3(), _qi = new THREE.Quaternion(), _q = new THREE.Quaternion();
const _n = new THREE.Vector3(), _a = new THREE.Vector3();

export class Vehicle {
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  quat = new THREE.Quaternion();
  w = new THREE.Vector3();
  throttle = 0;
  steer = 0;
  lean = 0;
  health = 100;
  alive = true;
  respawnT = 0;
  invuln = 3;
  capsizeT = 0;
  deaths = 0;
  best = 0;
  cause = "";
  group = new THREE.Group();
  private rider: THREE.Mesh;
  private airTime = 0;
  wetness = 1;
  private jetWet = true;
  private foamAcc = 0;
  private aiT = 0;
  private aiDir = 0;
  lane = 0;
  private stuckT = 0;
  private aiClear = 60;
  private markZ = 0;
  private markT = 0;

  constructor(public name: string, body: [number, number, number], accent: [number, number, number], shared: Record<string, THREE.IUniform>, public skill: number) {
    const g = vehicleGeometry(body, accent);
    const mat = litMaterial(shared);
    this.group.add(new THREE.Mesh(g.boat, mat));
    this.rider = new THREE.Mesh(g.rider, mat);
    this.group.add(this.rider);
  }

  get speed() {
    return Math.hypot(this.vel.x, this.vel.z);
  }
  forward(out: THREE.Vector3) {
    return out.set(0, 0, 1).applyQuaternion(this.quat);
  }

  place(x: number, z: number, env: Env, speed = 0) {
    const yaw = Math.atan2(channelX(z + 30) - channelX(z), 30);
    this.pos.set(x, env.height(x, z) + 0.15, z);
    this.quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.vel.set(Math.sin(yaw) * speed, 0, Math.cos(yaw) * speed);
    this.w.set(0, 0, 0);
    this.health = 100;
    this.alive = true;
    this.capsizeT = 0;
    this.invuln = 3;
    this.markT = 0;
    this.markZ = z;
    this.rider.visible = true;
    this.sync();
  }

  kill(cause: string) {
    if (!this.alive) return;
    this.alive = false;
    this.health = 0;
    this.cause = cause;
    this.deaths++;
    this.respawnT = 3;
    this.rider.visible = false;
  }

  damage(d: number, cause: string) {
    if (!this.alive || this.invuln > 0) return;
    this.health -= d;
    if (this.health <= 0) this.kill(cause);
  }

  drive(dt: number, world: World) {
    this.aiT -= dt;
    this.forward(_f);
    const heading = Math.atan2(_f.x, _f.z);
    if (this.aiT <= 0) {
      this.aiT = 0.1;
      const look = 24 + this.speed * 1.2;
      const tz = this.pos.z + look;
      const want = Math.atan2(channelX(tz) + this.lane - this.pos.x, look);
      const reach = 16 + this.speed * 2.6;
      let best = want, bestScore = -1e9;
      for (const o of [0, 0.18, -0.18, 0.38, -0.38, 0.62, -0.62, 0.9, -0.9, 1.25, -1.25]) {
        const a = want + o;
        const sx = Math.sin(a), cz = Math.cos(a);
        let clear = 0;
        // probe the full width of the hull, not just its centre line
        probe: for (let d = 5; d <= reach; d += 5) {
          for (const side of [-3, 0, 3])
            if (world.distance(this.pos.x + sx * d + cz * side, 0.6, this.pos.z + cz * d - sx * side) < 2.5) break probe;
          clear = d;
        }
        const turn = Math.abs(Math.atan2(Math.sin(a - heading), Math.cos(a - heading)));
        const score = Math.min(clear, reach) - Math.abs(o) * 9 - turn * 7;
        if (score > bestScore) { bestScore = score; best = a; this.aiClear = clear; }
      }
      this.aiDir = best;
    }
    const diff = Math.atan2(Math.sin(this.aiDir - heading), Math.cos(this.aiDir - heading));
    this.steer = clamp(diff * 2.4 - this.w.y * 0.35, -1, 1);
    const safe = 6 + this.aiClear * 0.55;
    this.throttle = this.speed > safe ? 0.15 : this.skill * (1 - Math.min(0.5, Math.abs(diff) * 0.55));
    this.lean = 0.15;
    // pinned against a wall: back off with the nozzle reversed, give up after a while
    this.stuckT = this.speed < 3 ? this.stuckT + dt : Math.max(0, this.stuckT - dt * 2);
    if (this.stuckT > 1.5) {
      this.throttle = -1;
      this.steer = -this.steer;
    }
    this.markT += dt;
    if (this.markT > 7) {
      if (this.pos.z - this.markZ < 12 && this.alive) { this.stuckT = 0; this.kill("STRANDED"); }
      this.markT = 0;
      this.markZ = this.pos.z;
    }
  }

  /** Water felt by this hull: the swell plus the Kelvin wakes (19.5 degree arms) of the other craft. */
  private sea(env: Env, x: number, z: number) {
    let h = env.swell(x, z);
    for (const o of env.craft) {
      if (o === this) continue;
      const dx = x - o.pos.x, dz = z - o.pos.z;
      if (dx * dx + dz * dz > 2000) continue;
      const sp = o.speed;
      if (sp < 5) continue;
      const vx = o.vel.x / sp, vz = o.vel.z / sp;
      const behind = -(dx * vx + dz * vz);
      if (behind < 1.5) continue;
      const off = Math.abs(dx * vz - dz * vx) - behind * 0.354;
      h += 0.2 * Math.min(1, sp / 20) * Math.exp(-behind / 28 - (off * off) / 2.2) * Math.cos(off * 2.2);
    }
    return h;
  }

  step(dt: number, env: Env) {
    this.invuln = Math.max(0, this.invuln - dt);
    const { quat, pos, vel, w } = this;
    _qi.copy(quat).invert();
    _F.set(0, -MASS * G, 0);
    _T.set(0, 0, 0);
    let wetSum = 0;
    const speed = vel.length();
    const upY = _a.set(0, 1, 0).applyQuaternion(quat).y;
    for (const h of HULL) {
      _r.copy(h).applyQuaternion(quat);
      _p.copy(pos).add(_r);
      const water = this.sea(env, _p.x, _p.z);
      const depth = water - _p.y;
      if (depth <= 0) continue;
      const wet = clamp(depth / 0.1, 0, 1);
      wetSum += wet;
      // Archimedes: displaced volume of this hull column
      const lift = RHO * G * (1.0 / HULL.length) * clamp(depth / 0.55, 0, 1);
      _F.y += lift;
      // hydrostatic moment taken about the metacentre (above the centre of mass), which is what makes a hull stable
      _a.set(h.x, 0.24, h.z).applyQuaternion(quat);
      _T.x -= _a.z * lift;
      _T.z += _a.x * lift;
      _f.set(0, 0, 0);
      // flared bow and foredeck: once buried they are forced back up by the oncoming water
      if (h.z > 1 && upY > 0.2) {
        const bury = clamp((depth - 0.12) * 2.2, 0, 1);
        const noseLow = clamp((0.12 - _a.set(0, 0, 1).applyQuaternion(quat).y) * 5, 0, 1);
        const flare = bury * noseLow * Math.min(1500, 0.5 * RHO * 0.008 * speed * speed);
        _F.y += flare;
        _T.x -= _r.z * flare;
        _T.z += _r.x * flare;
      }
      // hydrodynamics in the hull frame, relative to the moving water
      _v.copy(w).cross(_r).add(vel);
      _v.y -= env.waterVy(_p.x, _p.z);
      _v.applyQuaternion(_qi);
      const vy = _v.y, vz = _v.z, vx = _v.x;
      // heave damping: water resists the hull both entering and leaving
      let fy = -vy * 900;
      // planing lift + slamming act only on the wetted underside of an upright hull near the surface
      if (vy < 0 && upY > 0.2) fy += 0.5 * RHO * AREA * (0.18 * Math.min(Math.abs(vz), 26) * -vy + 0.4 * vy * vy) * clamp(1.8 - depth * 2, 0, 1);
      const rear = h.z < 0 ? 1.25 : 0.55;
      const fx = -(290 * vx + 0.5 * RHO * 0.07 * vx * Math.abs(vx)) * rear;
      const fz = -0.27 * vz * Math.abs(vz) - 7 * vz;
      _a.set(0, clamp(fy, -1500, 1100), clamp(fz, -2000, 2000)).multiplyScalar(wet).applyQuaternion(quat);
      _f.add(_a);
      _F.add(_f);
      _T.add(_a.copy(_r).cross(_f));
      // side force from the deadrise hull and sponsons acts close to the centre of mass height
      _a.set(clamp(fx, -3500, 3500) * wet, 0, 0).applyQuaternion(quat);
      _F.add(_a);
      _r.set(h.x, -0.04, h.z).applyQuaternion(quat);
      _T.add(_r.cross(_a));
    }
    this.wetness = wetSum / HULL.length;

    // a fully immersed hull and rider meet the full form drag of water, so a nose dive stops quickly
    const immersed = clamp((this.sea(env, pos.x, pos.z) - pos.y - 0.3) * 1.8, 0, 1);
    if (immersed > 0) {
      _v.copy(vel).applyQuaternion(_qi);
      const k = 0.5 * RHO * immersed;
      const lim = MASS * 45;
      _a.set(
        clamp(-k * 1.3 * _v.x * Math.abs(_v.x), -lim, lim),
        clamp(-k * 2.2 * _v.y * Math.abs(_v.y), -lim, lim),
        clamp(-k * 0.3 * _v.z * Math.abs(_v.z), -lim, lim),
      ).applyQuaternion(quat);
      _F.add(_a);
      _F.y += immersed * 1200;
    }

    // water jet: only produces thrust while the intake is submerged
    _r.set(0, -0.28, -1.6).applyQuaternion(quat);
    _p.copy(pos).add(_r);
    this.jetWet = this.sea(env, _p.x, _p.z) - _p.y > -0.2;
    const th = this.alive ? this.throttle : 0;
    if (this.jetWet && th !== 0) {
      const T = th > 0 ? th * Math.min(5400, 128000 / Math.max(speed, 6)) : th * 1500;
      const d = (-this.steer * 0.36) / (1 + speed * 0.025);
      _f.set(Math.sin(d) * T, 0, Math.cos(d) * T).applyQuaternion(quat);
      _F.add(_f);
      _T.add(_a.copy(_r).cross(_f));
    }
    // aerodynamic drag
    _F.addScaledVector(vel, -0.36 * speed);

    // torques in hull frame: water damping, off-throttle skeg, rider weight shift
    const wb = _v.copy(w).applyQuaternion(_qi);
    const tb = _a.copy(_T).applyQuaternion(_qi);
    const wet = Math.min(1, this.wetness * 2);
    tb.x -= wb.x * (80 + wet * 650);
    tb.y -= wb.y * (30 + wet * 620);
    tb.z -= wb.z * (80 + wet * 620);
    if (this.alive) {
      _f.set(0, 0, 1).applyQuaternion(quat);
      const fwdY = _f.y, fs = vel.dot(_f);
      tb.y += this.steer * wet * clamp(fs * 110, -600, 1900);
      _f.set(1, 0, 0).applyQuaternion(quat);
      const lean = this.steer * smooth(3, 16, speed) * 0.45;
      tb.z += clamp((-Math.sin(lean) - _f.y) * 1700 - wb.z * 180, -1100, 1100);
      // rider shifts weight to hold trim, much more urgently when flying off a crest
      const air = 1 - wet;
      tb.x += -this.lean * 330 + clamp((fwdY - 0.05) * (500 + air * 900) - wb.x * (90 + air * 500), -950, 950);
    }
    // Euler's equations
    const I = INERTIA;
    const ax = (tb.x - (I.z - I.y) * wb.y * wb.z) / I.x;
    const ay = (tb.y - (I.x - I.z) * wb.z * wb.x) / I.y;
    const az = (tb.z - (I.y - I.x) * wb.x * wb.y) / I.z;
    w.add(_f.set(ax, ay, az).applyQuaternion(quat).multiplyScalar(dt));
    if (w.lengthSq() > 36) w.setLength(6);
    vel.addScaledVector(_F, dt / MASS);
    pos.addScaledVector(vel, dt);
    const wl = w.length();
    if (wl > 1e-6) quat.premultiply(_q.setFromAxisAngle(_f.copy(w).divideScalar(wl), wl * dt)).normalize();
  }

  /** Rigid contact against rock (impulse with restitution and friction). */
  collide(env: Env) {
    for (const b of BUMPERS) {
      _r.copy(b).applyQuaternion(this.quat);
      _p.copy(this.pos).add(_r);
      const d = env.world.distance(_p.x, _p.y, _p.z);
      if (d >= 0.15) continue;
      env.world.gradient(_p.x, _p.y, _p.z, _n);
      _n.y *= 0.3;
      _n.normalize();
      this.pos.addScaledVector(_n, Math.min(0.15 - d, 0.6));
      _v.copy(this.w).cross(_r).add(this.vel);
      const vn = _v.dot(_n);
      if (vn >= 0) continue;
      _a.copy(_r).cross(_n);
      const k = 1 / MASS + (_a.x * _a.x) / INERTIA.x + (_a.y * _a.y) / INERTIA.y + (_a.z * _a.z) / 300;
      const j = (-1.3 * vn) / k;
      this.vel.addScaledVector(_n, j / MASS);
      this.w.addScaledVector(_a, j / 420);
      _v.addScaledVector(_n, -vn);
      this.vel.addScaledVector(_v, -0.04);
      const impact = -vn;
      if (impact > 4) {
        for (let i = 0; i < impact * 5; i++)
          env.parts.emit(_p.x, _p.y, _p.z, _n.x * rand(1, 6) + rand(-2, 2), rand(0, 5), _n.z * rand(1, 6) + rand(-2, 2), rand(0.03, 0.12), rand(0.5, 1.5), 1, 0.6);
      }
      if (impact > 19 && this.invuln <= 0) this.kill("SMASHED ON THE ROCKS");
      else if (impact > 5) this.damage((impact - 5) * 5.5, "HULL BROKEN ON THE ROCKS");
    }
  }

  /** Wake, spray sheets, rooster tail, landing impacts and capsize detection. */
  effects(dt: number, env: Env, near: boolean) {
    const speed = this.speed;
    const { pos, quat, vel } = this;
    this.forward(_f);
    const fx = _f.x, fz = _f.z;
    const fl = Math.hypot(fx, fz) || 1;
    const dx = fx / fl, dz = fz / fl, px = dz, pz = -dx;

    if (this.wetness > 0.02) {
      if (this.airTime > 0.35 && vel.y < -1) {
        const vy = -vel.y + 3;
        env.parts.splash(pos.x, env.height(pos.x, pos.z), pos.z, 1.2 + this.airTime, vy * 1.3, vel.x, vel.z, near ? 0.8 : 0.3);
        env.wake.push(pos.x, pos.z, 2.2, -0.3);
      }
      this.airTime = 0;
      // hull displaces water: a moving depression radiates a real wake
      const k = Math.min(speed, 30) * dt;
      env.wake.push(pos.x + dx * 0.7, pos.z + dz * 0.7, 1.2, -0.065 * k);
      env.wake.push(pos.x - dx * 1.7, pos.z - dz * 1.7, 1.1, 0.033 * k);
      if (speed > 4) {
        env.wake.addFoam(pos.x - dx * 1.8, pos.z - dz * 1.8, 1.0, speed * dt * 1.15);
      }
    } else this.airTime += dt;

    if (!near) return;
    const s = smooth(5, 26, speed);
    // sheets leave from the waterline, never from below it
    const line = env.height(pos.x, pos.z) + 0.04;
    if (this.wetness > 0.02 && speed > 5) {
      // bow sheets: thin liquid thrown out from the chines
      for (const side of [-1, 1]) {
        const slip = Math.max(0, side * (vel.x * px + vel.z * pz) * -0.35);
        const n = Math.floor((s * 700 + slip * 320) * dt + Math.random());
        for (let i = 0; i < n; i++) {
          const along = rand(-0.5, 0.75);
          const out = rand(1.5, 3.8) + speed * 0.09 + slip;
          env.parts.emit(
            pos.x + dx * along + px * side * 0.62, Math.max(pos.y - 0.14, line), pos.z + dz * along + pz * side * 0.62,
            vel.x * rand(0.45, 0.72) + px * side * out, rand(1.2, 3) + speed * 0.13 + slip * 0.6, vel.z * rand(0.45, 0.72) + pz * side * out,
            rand(0.045, 0.12), rand(0.6, 1.4), 0, 0.4);
        }
        if (Math.random() < s * 0.5)
          env.parts.emit(pos.x + px * side, pos.y, pos.z + pz * side, vel.x * 0.4 + px * side * 2, rand(0.5, 2), vel.z * 0.4 + pz * side * 2, rand(0.25, 0.5), rand(0.5, 1.1), 2, 1);
      }
      this.foamAcc += dt * (s * 520 + 40);
      while (this.foamAcc > 1) {
        this.foamAcc--;
        const l = rand(-1, 1);
        env.parts.foam(pos.x - dx * rand(1.6, 2.6) + px * l * 0.6, pos.z - dz * rand(1.6, 2.6) + pz * l * 0.6,
          rand(0.025, 0.1), rand(2, 6.5), px * l * rand(0.5, 3) + vel.x * 0.06, pz * l * rand(0.5, 3) + vel.z * 0.06);
      }
    }
    // rooster tail from the jet nozzle
    if (this.jetWet && this.alive && this.throttle > 0.1 && speed > 2) {
      _r.set(0, -0.18, -1.95).applyQuaternion(quat).add(pos);
      _r.y = Math.max(_r.y, env.height(_r.x, _r.z) + 0.08);
      const n = Math.floor(this.throttle * (100 + s * 650) * dt + Math.random());
      const jet = 7 + speed * 0.28;
      for (let i = 0; i < n; i++) {
        const t = Math.random();
        const bx = -dx * jet + px * this.steer * -4, bz = -dz * jet + pz * this.steer * -4;
        env.parts.emit(
          _r.x + vel.x * dt * t + rand(-0.1, 0.1), _r.y, _r.z + vel.z * dt * t + rand(-0.1, 0.1),
          vel.x * 0.72 + bx + rand(-0.8, 0.8), 3.2 + s * 6 * this.throttle + rand(-0.8, 1.2), vel.z * 0.72 + bz + rand(-0.8, 0.8),
          rand(0.05, 0.13), rand(0.9, 1.9), Math.random() < 0.75 ? 0 : 1, rand(0.35, 0.8));
      }
      if (Math.random() < s * 0.6)
        env.parts.emit(_r.x, _r.y + 0.5, _r.z, vel.x * 0.4 - dx * 3, rand(1.5, 4), vel.z * 0.4 - dz * 3, rand(0.3, 0.65), rand(0.7, 1.4), 2, 1);
    }

    _a.set(0, 1, 0).applyQuaternion(quat);
    this.capsizeT = _a.y < 0.15 && this.wetness > 0 ? this.capsizeT + dt : 0;
    if (this.capsizeT > 1.8) this.kill("CAPSIZED");
  }

  sync() {
    this.group.position.copy(this.pos);
    this.group.quaternion.copy(this.quat);
    this.group.visible = !(this.alive && this.invuln > 0 && Math.sin(this.invuln * 22) > 0.55);
  }
}
