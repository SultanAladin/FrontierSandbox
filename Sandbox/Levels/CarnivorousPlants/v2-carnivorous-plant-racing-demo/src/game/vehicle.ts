import * as THREE from "three";
import { World } from "./world";
import { V3, Vec3, clamp, damp, lerp, smooth } from "./util";
import type { Hull } from "./rope";

export interface Controls { throttle: number; brake: number; steer: number; hand: boolean; boost: boolean }
export interface Wheel { local: Vec3; comp: number; prev: number; spin: number; rate: number; steer: number; ground: boolean; slip: number; contact: Vec3; dust: number }

const M = 1350, IX = 2700, IY = 3000, IZ = 1050, REST = 0.5;
export const WR = 0.47;
const K = 46000, C = 4300;
const BODY = { c: new V3(0, 0.12, 0), h: new V3(0.96, 0.46, 2.12) };
const CAB = { c: new V3(0, 0.86, -0.25), h: new V3(0.72, 0.42, 0.95) };

/** Rigid-body rally car. Local axes: +Z forward, +Y up, +X left. */
export class Vehicle implements Hull {
  pos = new V3(); quat = new THREE.Quaternion(); vel = new V3(); ang = new V3();
  wheels: Wheel[]; ctl: Controls = { throttle: 0, brake: 0, steer: 0, hand: false, boost: false };
  steer = 0; boost = 1; boosting = false; rpm = 0.2; gear = 1; airTime = 0; impact = 0; load = 0;
  captured = false; hidden = false; hold = 0; grip = 0; // hold: number of plants attached; grip: strongest hold 0..1
  struggle = 0; will = 1; private lastSteer = 0; stuckTime = 0; honey = 0;
  trackI = 0; lap = 0; progress = 0; private lastS = 0; finished = 0;
  fwd = new V3(0, 0, 1); up = new V3(0, 1, 0); left = new V3(1, 0, 0);
  private F = new V3(); private T = new V3(); extF = new V3(); extT = new V3();
  inv = new THREE.Quaternion();
  constructor(public world: World, public isPlayer: boolean) {
    this.wheels = [[0.95, 1.42], [-0.95, 1.42], [0.95, -1.38], [-0.95, -1.38]].map(([x, z]) => ({ local: new V3(x, 0.12, z), comp: 0, prev: 0, spin: 0, rate: 0, steer: 0, ground: false, slip: 0, contact: new V3(), dust: 0 }));
  }
  get speed() { return this.vel.length(); }
  get fwdSpeed() { return this.vel.dot(this.fwd); }
  toWorld(l: Vec3, out: Vec3) { return out.copy(l).applyQuaternion(this.quat).add(this.pos); }
  toLocal(w: Vec3, out: Vec3) { return out.copy(w).sub(this.pos).applyQuaternion(this.inv); }
  velAt(p: Vec3, out: Vec3) { return out.subVectors(p, this.pos).cross(this.ang).negate().add(this.vel); }
  applyForce(f: Vec3, at: Vec3) { this.extF.add(f); this.extT.add(_r.subVectors(at, this.pos).cross(f)); }
  impulse(j: Vec3, at: Vec3) { this.vel.addScaledVector(j, 1 / M); this.addAng(_r.subVectors(at, this.pos).cross(j)); }
  private addAng(t: Vec3) { t.applyQuaternion(this.inv); t.set(t.x / IX, t.y / IY, t.z / IZ).applyQuaternion(this.quat); this.ang.add(t); }

  /** Where the vehicle will be in t seconds if the driver holds this line. */
  predict(t: number, out: Vec3) {
    const w = clamp(this.ang.y, -1.2, 1.2) * t * 0.5, c = Math.cos(w), s = Math.sin(w);
    out.set(this.pos.x + (this.vel.x * c + this.vel.z * s) * t, 0, this.pos.z + (-this.vel.x * s + this.vel.z * c) * t);
    out.y = this.world.baseHeight(out.x, out.z) + 0.75;
    return out;
  }
  place(i: number, lat = 0) {
    const n = this.world.track.length, q = this.world.track[((i % n) + n) % n];
    this.pos.copy(q.p).addScaledVector(q.n, lat); this.pos.y = this.world.baseHeight(this.pos.x, this.pos.z) + 0.95;
    this.quat.setFromUnitVectors(new V3(0, 0, 1), q.t); this.vel.set(0, 0, 0); this.ang.set(0, 0, 0); this.steer = 0; this.stuckTime = 0; this.captured = this.hidden = false; this.honey = 0;
    this.trackI = ((i % n) + n) % n; this.lastS = q.s; this.axes();
  }
  axes() {
    this.quat.normalize(); this.inv.copy(this.quat).invert();
    this.fwd.set(0, 0, 1).applyQuaternion(this.quat); this.up.set(0, 1, 0).applyQuaternion(this.quat); this.left.set(1, 0, 0).applyQuaternion(this.quat);
  }

  step(dt: number) {
    this.updateProgress();
    this.impact = Math.max(0, this.impact - dt * 3);
    if (this.captured) { this.axes(); this.extF.set(0, 0, 0); this.extT.set(0, 0, 0); this.wheels.forEach((w) => { w.spin += w.rate * dt; w.rate *= 1 - dt; w.comp = damp(w.comp, 0, 8, dt); }); return; }
    const c = this.ctl;
    if (Math.sign(c.steer) !== Math.sign(this.lastSteer) && Math.abs(c.steer) > 0.4) { this.struggle = Math.min(1.5, this.struggle + 0.5); this.lastSteer = c.steer; }
    this.struggle = Math.max(0, this.struggle - dt * 0.8); this.honey = Math.max(0, this.honey - dt * 0.25);
    this.boosting = c.boost && this.boost > 0.02 && c.throttle > 0;
    this.boost = clamp(this.boost + (this.boosting ? -dt * 0.3 : dt * 0.09));
    const n = 3, h = dt / n;
    for (let i = 0; i < n; i++) this.sub(h);
    this.extF.set(0, 0, 0); this.extT.set(0, 0, 0);
    const kmh = Math.abs(this.fwdSpeed) * 3.6, g = [0, 38, 68, 100, 138, 190];
    if (kmh > g[this.gear] && this.gear < 5) this.gear++; else if (this.gear > 1 && kmh < g[this.gear - 1] * 0.82) this.gear--;
    const lo = g[this.gear - 1] * 0.55; this.rpm = damp(this.rpm, clamp(0.22 + 0.78 * ((kmh - lo) / (g[this.gear] - lo)) + (this.load > 0.2 ? c.throttle * 0.2 : 0)), 9, dt);
    if (this.speed < 1.2 && this.hold === 0 && (c.throttle > 0.2 || this.up.y < 0.4)) this.stuckTime += dt; else this.stuckTime = Math.max(0, this.stuckTime - dt * 2);
    if (this.pos.y < this.world.baseHeight(this.pos.x, this.pos.z) - 3 || Number.isNaN(this.pos.x)) this.place(this.trackI);
  }

  private sub(h: number) {
    const W = this.world, c = this.ctl, F = this.F.copy(this.extF), T = this.T.copy(this.extT);
    F.y -= M * 14; // slightly heavy gravity keeps landings planted
    const v = this.fwdSpeed, av = Math.abs(v);
    const maxS = lerp(0.58, 0.13, smooth(3, 36, av));
    this.steer += clamp(c.steer * maxS - this.steer, -2.6 * h, 2.6 * h);
    let grounded = 0; this.load = 0;
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i], front = i < 2, at = this.toWorld(w.local, _a);
      const gy = W.heightAt(at.x, at.z), uy = Math.max(0.35, this.up.y);
      const comp = clamp(REST + WR - (at.y - gy) / uy, 0, 0.62);
      w.prev = w.comp; w.comp = comp; w.steer = front ? this.steer : 0; w.ground = comp > 0 && this.up.y > 0.2;
      if (!w.ground) { w.rate = damp(w.rate, c.throttle * 60, 1.2, h); w.spin += w.rate * h; w.slip = 0; continue; }
      grounded++;
      const nrm = W.normalAt(at.x, at.z, _n), N = clamp(K * comp + C * ((comp - w.prev) / h) + (comp > 0.42 ? (comp - 0.42) * 190000 : 0), 0, 38000);
      this.load += N / 38000;
      const cp = w.contact.set(at.x, gy, at.z); _f.copy(nrm).multiplyScalar(N);
      const vel = this.velAt(cp, _v), fd = _d.copy(this.fwd).applyAxisAngle(this.up, w.steer); fd.addScaledVector(nrm, -fd.dot(nrm)).normalize();
      const sd = _s.crossVectors(nrm, fd), vl = vel.dot(fd), vs = vel.dot(sd);
      const road = W.roadDist(at.x, at.z) < 7.5, mu = (road ? 1.18 : 0.9) * (front ? 1.06 : 1) * (1 - 0.4 * this.honey);
      const Nt = Math.min(N, 15000), lock = c.hand && !front, sa = Math.atan2(vs, Math.abs(vl) + 0.8);
      let fs = -mu * Nt * Math.sin(1.45 * Math.atan(7.5 * sa)) * (lock ? 0.5 : 1);
      let fl = 0;
      const P = this.boosting ? 520000 : 300000, Fm = this.boosting ? 15500 : 10800;
      fl += (c.throttle * Math.min(Fm, P / Math.max(av, 4)) * (front ? 0.42 : 0.58)) / 2;
      if (c.brake > 0) fl += v > 1.2 ? -c.brake * mu * Nt * 0.85 : (-c.brake * 6500) / 4;
      if (lock) fl -= Math.sign(vl) * mu * Nt * 0.75 * clamp(Math.abs(vl));
      if (c.throttle === 0 && c.brake === 0) fl -= vl * 45;
      const lim = mu * Nt * 1.05, tot = Math.hypot(fs, fl);
      if (tot > lim) { const k = lim / tot; fs *= k; fl *= k; }
      w.slip = clamp(Math.abs(vs) / 7 + Math.max(0, tot / lim - 1) * 1.2 + (lock ? 0.6 : 0)); w.dust = (road ? 1 : 0.7) * clamp(av / 26);
      _f.addScaledVector(sd, fs).addScaledVector(fd, fl);
      F.add(_f); T.add(_r.subVectors(cp, this.pos).addScaledVector(this.up, 0.18).cross(_f));
      const tr = lock ? 0 : vl / WR + c.throttle * w.slip * 12; w.rate = damp(w.rate, tr, 24, h); w.spin += w.rate * h;
    }
    this.airTime = grounded ? 0 : this.airTime + h;
    const drag = 0.55 + (W.roadDist(this.pos.x, this.pos.z) > 8 ? 0.5 : 0) + this.honey * 6;
    F.addScaledVector(this.vel, -drag * this.speed - 40);
    if (grounded > 1) { F.addScaledVector(this.up, -1.1 * av * av); T.y -= this.ang.y * 1500; }
    // hull against the ground
    for (let i = 0; i < 10; i++) {
      const p = this.toWorld(_c.copy(HP[i]), _a), d = W.soilAt(p.x, p.z) - p.y; // vines meet the bodywork in barriers()
      if (d > 0) {
        const nv = this.velAt(p, _v); const fn = clamp(d * 160000 - Math.min(nv.y, 0) * 7500, 0, 60000);
        const sp = Math.hypot(nv.x, nv.z) + 0.3; _f.set((-nv.x / sp) * fn * 0.5, fn, (-nv.z / sp) * fn * 0.5); F.add(_f); T.add(_r.subVectors(p, this.pos).cross(_f));
        if (nv.y < -4) this.impact = Math.max(this.impact, clamp(-nv.y / 10));
      }
    }
    this.vel.addScaledVector(F, h / M);
    T.applyQuaternion(this.inv); T.set(T.x / IX, T.y / IY, T.z / IZ).applyQuaternion(this.quat);
    this.ang.addScaledVector(T, h).multiplyScalar(1 - (grounded ? 1.1 : 0.7) * h); this.ang.clampLength(0, 7);
    if (this.up.y < 0.45 && this.hold === 0 && this.speed < 7) { _r.crossVectors(this.up, Y).addScaledVector(this.fwd, 0.5); this.ang.addScaledVector(_r, 13 * h); this.vel.y += 9 * h; } // crew rocks it back over
    if (!grounded && this.hold === 0) { _r.crossVectors(this.up, Y); this.ang.addScaledVector(_r, 2.4 * h); }
    this.vel.clampLength(0, 62); this.pos.addScaledVector(this.vel, h);
    const a = this.ang.length(); if (a > 1e-5) this.quat.premultiply(_q.setFromAxisAngle(_r.copy(this.ang).multiplyScalar(1 / a), a * h));
    this.axes();
    this.barriers(h);
    // trees, rocks, stems
    W.collidersNear(this.pos.x, this.pos.z, (o) => {
      for (const z of [1.45, 0, -1.45]) {
        const cx = this.pos.x + this.fwd.x * z, cz = this.pos.z + this.fwd.z * z, dx = cx - o.x, dz = cz - o.z, d = Math.hypot(dx, dz), R = o.r + 0.95;
        if (d < R && d > 1e-3 && this.pos.y < W.baseHeight(o.x, o.z) + o.h) {
          const nx = dx / d, nz = dz / d; this.pos.x += nx * (R - d); this.pos.z += nz * (R - d);
          _r.set(o.x + nx * o.r, this.pos.y, o.z + nz * o.r); const vn = this.velAt(_a.copy(_r), _v); const s = vn.x * nx + vn.z * nz;
          if (s < 0) { this.impact = Math.max(this.impact, clamp(-s / 14)); this.impulse(_f.set(nx, 0.05, nz).multiplyScalar(-s * M * 0.75), _a); }
        }
      }
    });
  }
  /** Thick vines are walls; thin ones are skidded over. Either way they drag. */
  private barriers(h: number) {
    for (const b of this.world.barriers) {
      if ((this.pos.x - b.x) ** 2 + (this.pos.z - b.z) ** 2 > (b.R + 5) ** 2) continue;
      for (const z of [1.8, 0.65, -0.65, -1.8]) {
        const px = this.pos.x + this.fwd.x * z, py = this.pos.y + this.fwd.y * z + 0.15, pz = this.pos.z + this.fwd.z * z;
        let depth = 0, nx = 0, nz = 0, top = 0, cap: (typeof b.caps)[number] | null = null;
        for (let i = 0; i < b.n; i++) {
          const c = b.caps[i], ux = c.bx - c.ax, uy = c.by - c.ay, uz = c.bz - c.az;
          const t = clamp(((px - c.ax) * ux + (py - c.ay) * uy + (pz - c.az) * uz) / (ux * ux + uy * uy + uz * uz || 1e-6));
          const dx = px - c.ax - ux * t, dz = pz - c.az - uz * t, R = c.r + 0.8, d2 = dx * dx + dz * dz;
          if (d2 >= R * R) continue;
          const cy = c.ay + uy * t;
          if (cy + c.r < py - 0.42 || cy - c.r > py + 1.1) continue;
          const d = Math.sqrt(d2);
          if (R - d > depth) { depth = R - d; cap = c; top = cy + c.r; if (d > 0.02) { nx = dx / d; nz = dz / d; } else { nx = -this.fwd.x; nz = -this.fwd.z; } }
        }
        if (!cap) continue;
        const over = top - (py - 0.42);
        if (over < 0.3) { if (this.vel.y < 1.5) this.vel.y += over * 30 * h; this.vel.x *= 1 - 1.2 * h; this.vel.z *= 1 - 1.2 * h; continue; }
        const push = Math.min(depth, 0.07); this.pos.x += nx * push; this.pos.z += nz * push;
        _a.set(px - nx * 0.8, py, pz - nz * 0.8);
        const v = this.velAt(_a, _v), vn = v.x * nx + v.z * nz;
        if (vn < 0) {
          const lin = this.vel.x * nx + this.vel.z * nz;
          if (lin < 0) { this.vel.x -= nx * lin * 0.5; this.vel.z -= nz * lin * 0.5; }
          this.impulse(_f.set(nx, 0.1, nz).multiplyScalar(-vn * M * 0.22), _a);
          this.impact = Math.max(this.impact, clamp(-vn / 14));
          if (vn < -2.5) b.hit(cap, -nx, 0, -nz, -vn);
        }
        this.vel.x *= 1 - 1.6 * h; this.vel.z *= 1 - 1.6 * h; // rough bark catches the bodywork
      }
    }
  }
  collideWith(o: Vehicle) {
    if (this.captured || o.captured) return;
    for (const a of [1.2, -1.2]) for (const b of [1.2, -1.2]) {
      const dx = this.pos.x + this.fwd.x * a - o.pos.x - o.fwd.x * b, dz = this.pos.z + this.fwd.z * a - o.pos.z - o.fwd.z * b, d = Math.hypot(dx, dz), R = 2.25;
      if (d < R && d > 1e-3 && Math.abs(this.pos.y - o.pos.y) < 1.6) {
        const nx = dx / d, nz = dz / d, e = (R - d) * 0.5; this.pos.x += nx * e; this.pos.z += nz * e; o.pos.x -= nx * e; o.pos.z -= nz * e;
        const s = (this.vel.x - o.vel.x) * nx + (this.vel.z - o.vel.z) * nz;
        if (s < 0) { const j = -s * M * 0.6; const at = _a.set((this.pos.x + o.pos.x) / 2, this.pos.y, (this.pos.z + o.pos.z) / 2); this.impulse(_f.set(nx * j, 0, nz * j), at); o.impulse(_f.set(-nx * j, 0, -nz * j), at); this.impact = Math.max(this.impact, clamp(-s / 14)); o.impact = this.impact; }
      }
    }
  }
  private updateProgress() {
    this.trackI = this.world.nearest(this.pos.x, this.pos.z, this.trackI);
    const s = this.world.track[this.trackI].s, L = this.world.length; let d = s - this.lastS;
    if (d < -L / 2) { d += L; this.lap++; } else if (d > L / 2) { d -= L; this.lap--; }
    this.lastS = s; this.progress = this.lap * L + s;
  }

  // ---- contact surface used by tongues, roots and jaws
  pushOut(p: Vec3, r: number) {
    let hit = false;
    for (const b of [BODY, CAB]) {
      const l = this.toLocal(p, _l).sub(b.c), hx = b.h.x + r, hy = b.h.y + r, hz = b.h.z + r;
      const dx = hx - Math.abs(l.x), dy = hy - Math.abs(l.y), dz = hz - Math.abs(l.z);
      if (dx > 0 && dy > 0 && dz > 0) {
        if (dy <= dx && dy <= dz) l.y = (l.y < 0 ? -1 : 1) * hy; else if (dx <= dz) l.x = (l.x < 0 ? -1 : 1) * hx; else l.z = (l.z < 0 ? -1 : 1) * hz;
        this.toWorld(l.add(b.c), p); hit = true;
      }
    }
    return hit;
  }
  /** Closest point on the bodywork (local space) and its distance. */
  closest(p: Vec3, out: Vec3) {
    let bd = 1e9;
    for (const b of [BODY, CAB]) {
      const l = this.toLocal(p, _l).sub(b.c); _c.set(clamp(l.x, -b.h.x, b.h.x), clamp(l.y, -b.h.y, b.h.y), clamp(l.z, -b.h.z, b.h.z));
      const d = _c.distanceTo(l); if (d < bd) { bd = d; out.copy(_c).add(b.c); }
    }
    return bd;
  }
  /** Belt around the cage for wrapping tongues, a = turns so far. */
  belt(a: number, r: number, y: number, out: Vec3) {
    const c = Math.cos(a), s = Math.sin(a), k = Math.pow(Math.pow(Math.abs(c), 3.2) + Math.pow(Math.abs(s), 3.2), -1 / 3.2);
    return this.toWorld(_l.set(c * k * (CAB.h.x + 0.1 + r), y, CAB.c.z + s * k * (CAB.h.z + 0.1 + r)), out);
  }
}
const Y = new V3(0, 1, 0);
const HP = [[0.95, -0.3, 2.05], [-0.95, -0.3, 2.05], [0.95, -0.3, -2.05], [-0.95, -0.3, -2.05], [0.7, 1.25, 0.5], [-0.7, 1.25, 0.5], [0.7, 1.25, -1.1], [-0.7, 1.25, -1.1], [0, -0.34, 0.7], [0, -0.34, -0.7]].map((a) => new V3(...a));
const _a = new V3(), _r = new V3(), _n = new V3(), _f = new V3(), _v = new V3(), _d = new V3(), _s = new V3(), _c = new V3(), _l = new V3(), _q = new THREE.Quaternion();

/** Nudge a lane choice to the open side of anything growing across the road just ahead. */
export function openLane(W: World, i: number, want: number) {
  let lat = want, careful = 0;
  for (const b of W.barriers) {
    if (b.hi <= b.lo) continue;
    let ds = b.s0 - W.track[i].s; if (ds < -W.length / 2) ds += W.length; else if (ds > W.length / 2) ds -= W.length;
    if (ds > 60 || ds + (b.s1 - b.s0) < -2) continue;
    careful = 1;
    if (lat > b.lo - 1.8 && lat < b.hi + 1.8) lat = 6 - b.hi > b.lo + 6 ? Math.min(b.hi + 2.2, 5.3) : Math.max(b.lo - 2.2, -5.3);
  }
  return { lat, careful };
}

/** Line-following rival with imperfect reflexes. */
export class Driver {
  skill: number; lane: number; private wob: number; private clock = -4; private mark = 0; private tries = 0; private back = 0;
  constructor(public v: Vehicle, i: number) { this.skill = 0.86 + i * 0.045; this.lane = [-2.2, 2.4, 0.4, -1][i % 4]; this.wob = i * 2.1; }
  update(t: number, dt: number, player: Vehicle) {
    const v = this.v, W = v.world, n = W.track.length, c = v.ctl;
    const look = Math.round((7 + v.speed * 0.42) / 2), q = W.track[(v.trackI + look) % n];
    const open = openLane(W, v.trackI, this.lane * 0.8 + Math.sin(t * 0.3 + this.wob) * 1.6), lat = open.lat, careful = open.careful;
    const tx = q.p.x + q.n.x * lat - v.pos.x, tz = q.p.z + q.n.z * lat - v.pos.z;
    const lx = tx * v.left.x + tz * v.left.z, lz = tx * v.fwd.x + tz * v.fwd.z; const ang = Math.atan2(lx, lz);
    let mc = 0; for (let k = 2; k < 26; k += 3) mc = Math.max(mc, Math.abs(W.track[(v.trackI + k) % n].curv));
    const band = clamp((player.progress - v.progress) / 160, -0.13, 0.16);
    const vt = Math.min(careful ? 27 : 38, Math.sqrt(10.5 / Math.max(mc, 0.004))) * (this.skill + band);
    c.steer = clamp(ang * 2.6, -1, 1); c.hand = false; c.brake = 0;
    if (v.hold > 0) { c.throttle = 1; c.boost = true; c.steer = Math.sin(t * 7 + this.wob) > 0 ? 1 : -1; }
    else { c.boost = band > 0.1 && mc < 0.01; if (v.fwdSpeed < vt) c.throttle = 1; else { c.throttle = 0; if (v.fwdSpeed > vt + 4) c.brake = 0.7; } }
    // no ground gained: back out, line up again; if that fails twice, rejoin further on
    this.clock += dt;
    if (this.clock > 1.6) {
      const moved = v.progress - this.mark; this.mark = v.progress; this.clock = 0;
      if (moved < 5 && moved > -30 && v.hold === 0 && !v.captured && v.ctl.throttle > 0) {
        if (++this.tries > 2) { const i = v.trackI + 14; v.lap += Math.floor(i / n); v.place(i, openLane(W, i % n, this.lane).lat); this.tries = 0; } else this.back = 1.4;
      } else if (moved > 14) this.tries = 0;
    }
    if (this.back > 0) { this.back -= dt; c.throttle = 0; c.brake = 1; c.boost = false; c.steer = -clamp(ang * 2.6, -1, 1); }
  }
}
