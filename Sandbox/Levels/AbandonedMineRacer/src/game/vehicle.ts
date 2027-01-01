import * as THREE from 'three';
import { clamp, damp, lerp, Rng } from './rng';
import { BLACK, GB, IRON, RUST, STEEL, type Surf } from './props';
import { L_PLAIN } from './materials';
import { edgeAt, project, type Edge, type Track } from './track';
import type { World } from './world';

export interface CarSpec { id: string; name: string; note: string; vmax: number; acc: number; grip: number; mass: number; hull: number; cool: number; color: number }
export const CARS: CarSpec[] = [
  { id: 'wasp', name: 'Wasp', note: 'Tube-frame scout. Quick and nimble, dents easily.', vmax: 54, acc: 25, grip: 1.12, mass: 700, hull: 85, cool: 1, color: 0xa8741f },
  { id: 'mule', name: 'Mule', note: 'Survey 4x4. Balanced, with a good radiator.', vmax: 51, acc: 22, grip: 1, mass: 1100, hull: 115, cool: 1.25, color: 0x70281b },
  { id: 'anvil', name: 'Anvil', note: 'Armoured hauler. Shrugs off rock, slow to turn.', vmax: 49, acc: 19, grip: 0.9, mass: 1700, hull: 155, cool: 0.9, color: 0x364c41 },
];
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export function buildCar(spec: CarSpec, color: number): { body: THREE.BufferGeometry; wheel: THREE.BufferGeometry; wr: number; pos: [number, number, number][] } {
  const b = new GB();
  const P: Surf = { l: L_PLAIN, c: color, r: 0.42, m: 0.35 }, D: Surf = { l: L_PLAIN, c: 0x2a2c2e, r: 0.6, m: 0.5 };
  const lampW: Surf = { l: L_PLAIN, c: 0xfff1d6, e: 2.2, r: 0.2 }, lampR: Surf = { l: L_PLAIN, c: 0xff2414, e: 0.8, r: 0.3 };
  const heavy = spec.id === 'anvil', light = spec.id === 'wasp';
  const w = heavy ? 0.92 : 0.8, h0 = 0.5;
  b.box(0, h0, 0, w * 1.5, 0.2, 3.3, D, undefined, 0.04); // chassis
  for (const s of [-1, 1]) b.rod(V(s * w * 0.72, h0 - 0.05, -1.7), V(s * w * 0.72, h0 - 0.05, 1.75), 0.06, IRON);
  if (heavy) {
    b.box(0, 0.98, 1.15, 1.66, 0.62, 1.15, P, undefined, 0.06).box(0, 1.34, 0.05, 1.7, 0.95, 1.3, P, undefined, 0.07).box(0, 1.0, -1.15, 1.76, 0.5, 1.2, P, undefined, 0.05);
    b.box(0, 1.52, 0.73, 1.45, 0.42, 0.04, { l: L_PLAIN, c: 0x0b1012, r: 0.06 }, [-0.14, 0, 0]); for (const s of [-1, 1]) b.box(s * 0.86, 1.5, 0.05, 0.03, 0.4, 0.85, { l: L_PLAIN, c: 0x0b1012, r: 0.06 });
    b.box(0, 0.72, 1.86, 1.9, 0.5, 0.16, D, [-0.22, 0, 0], 0.03); for (let i = -4; i <= 4; i++) b.box(i * 0.2, 0.72, 1.97, 0.05, 0.5, 0.05, IRON, [-0.22, 0, 0]);
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) b.cyl(s * 0.86, 1.02 + (i % 2) * 0.5, -0.4 + Math.floor(i / 2) * 0.42, 0.025, 0.03, STEEL, [0, 0, 1.57], 6);
    b.box(0, 1.35, -1.15, 1.5, 0.3, 0.9, D, undefined, 0.03);
  } else {
    b.box(0, 0.86, 1.22, w * 1.35, 0.34, 1.05, P, [0.1, 0, 0], 0.07).box(0, 0.74, 0.0, w * 1.8, 0.34, 1.35, P, undefined, 0.06).box(0, 0.8, -1.3, w * 1.5, 0.3, 0.8, P, undefined, 0.05);
    if (!light) b.box(0, 1.04, 1.0, 0.7, 0.12, 0.5, D, undefined, 0.03).box(0, 1.02, -1.32, w * 1.55, 0.2, 0.78, P, undefined, 0.04);
    // roll cage
    const c: Surf = light ? { l: L_PLAIN, c: 0x1d1f21, r: 0.45, m: 0.6 } : P, r = 0.045;
    for (const s of [-1, 1]) { b.tube([V(s * w * 0.86, 0.85, 0.72), V(s * w * 0.74, 1.62, 0.22), V(s * w * 0.72, 1.7, -0.5), V(s * w * 0.8, 0.95, -1.5)], r, c, 18, 7); b.rod(V(s * w * 0.72, 1.7, -0.5), V(s * w * 0.9, 0.85, -0.55), r, c).rod(V(s * w * 0.9, 1.12, 0.5), V(s * w * 0.9, 1.1, -0.7), r * 0.8, c); }
    b.rod(V(-w * 0.74, 1.62, 0.22), V(w * 0.74, 1.62, 0.22), r, c).rod(V(-w * 0.72, 1.7, -0.5), V(w * 0.72, 1.7, -0.5), r, c).rod(V(-w * 0.72, 1.7, -0.5), V(w * 0.8, 0.95, -1.5), r * 0.8, c);
    for (let i = 0; i < 4; i++) b.cyl(-0.45 + i * 0.3, 1.72, 0.2, 0.085, 0.09, D, [1.57, 0, 0]).cyl(-0.45 + i * 0.3, 1.72, 0.25, 0.07, 0.02, lampW, [1.57, 0, 0]);
    // driver
    b.box(0, 0.98, -0.28, 0.46, 0.6, 0.16, BLACK, [-0.2, 0, 0], 0.05).box(0, 1.08, -0.08, 0.4, 0.46, 0.26, { l: L_PLAIN, c: 0x6a4a22, r: 0.9 }, undefined, 0.09).sph(0, 1.44, -0.05, 0.15, { l: L_PLAIN, c: 0xb98d2a, r: 0.45 }).box(0, 1.42, 0.07, 0.2, 0.08, 0.06, { l: L_PLAIN, c: 0x0b1012, r: 0.1 });
    for (const s of [-1, 1]) b.rod(V(s * 0.2, 1.22, -0.05), V(s * 0.16, 1.02, 0.36), 0.05, { l: L_PLAIN, c: 0x6a4a22, r: 0.9 });
    b.torus(0, 1.02, 0.4, 0.16, 0.02, BLACK, [0.5, 0, 0]);
    b.rod(V(-w * 0.8, 0.66, 1.9), V(w * 0.8, 0.66, 1.9), 0.06, c).rod(V(-w * 0.6, 0.9, 1.86), V(w * 0.6, 0.9, 1.86), 0.045, c); for (const s of [-1, 1]) b.rod(V(s * w * 0.6, 0.5, 1.6), V(s * w * 0.6, 0.92, 1.88), 0.045, c);
  }
  // engine, radiator, exhausts
  b.box(0, 0.98, -1.5, 0.62, 0.42, 0.5, IRON, undefined, 0.03); for (let i = 0; i < 6; i++) b.box(0, 1.2, -1.68 + i * 0.07, 0.5, 0.06, 0.03, STEEL);
  for (const s of [-1, 1]) { b.tube([V(s * 0.3, 1, -1.5), V(s * 0.5, 1.05, -1.8), V(s * 0.52, 1.35, -1.95)], 0.06, RUST, 12, 8); b.box(s * w * 0.72, 0.84, -1.78, 0.18, 0.1, 0.05, lampR); b.cyl(s * w * 0.56, 0.92, 1.76, 0.13, 0.12, D, [1.57, 0, 0], 16).cyl(s * w * 0.56, 0.92, 1.83, 0.11, 0.02, lampW, [1.57, 0, 0], 16); }
  const wr = heavy ? 0.54 : light ? 0.44 : 0.48, ww = heavy ? 0.42 : 0.33, tx = w + 0.12;
  const pos: [number, number, number][] = [[tx, wr, 1.22], [-tx, wr, 1.22], [tx, wr, -1.2], [-tx, wr, -1.2]];
  for (const [x, y, z] of pos) { const s = Math.sign(x); b.rod(V(s * 0.3, 0.45, z - 0.15), V(x - s * 0.2, y, z), 0.035, IRON).rod(V(s * 0.3, 0.45, z + 0.15), V(x - s * 0.2, y, z), 0.035, IRON).rod(V(s * 0.45, 0.95, z), V(x - s * 0.24, y + 0.02, z), 0.05, { l: L_PLAIN, c: 0xb8952c, r: 0.5, m: 0.4 }); }
  const k = new GB(), rub: Surf = { l: L_PLAIN, c: 0x151515, r: 0.95, m: 0 };
  k.cyl(0, 0, 0, wr * 0.9, ww, rub, [0, 0, 1.57], 22).cyl(0, 0, 0, wr * 0.55, ww + 0.02, { l: L_PLAIN, c: 0x77726a, r: 0.5, m: 0.7 }, [0, 0, 1.57], 16).cyl(0, 0, 0, wr * 0.2, ww + 0.08, IRON, [0, 0, 1.57], 10);
  for (let i = 0; i < 18; i++) { const a = (i / 18) * 6.283; for (const s of [-1, 1]) k.box(s * ww * 0.27, Math.cos(a + s * 0.09) * wr * 0.95, Math.sin(a + s * 0.09) * wr * 0.95, ww * 0.44, 0.07, 0.1, rub, [a + s * 0.09, 0, 0]); }
  return { body: b.build(), wheel: k.build(), wr, pos };
}

export interface Input { throttle: number; brake: number; steer: number; drift: boolean; boost: boolean }

export class Vehicle {
  pos = V(0, 0, 0); vel = V(0, 0, 0);
  yaw = 0; yawRate = 0; pitch = 0; roll = 0; steer = 0;
  group = new THREE.Group(); body: THREE.Mesh; wheels: THREE.Mesh[] = [];
  onGround = true; air = 0; vf = 0; vr = 0;
  hull: number; temp = 72; boost = 60; boosting = false; drifting = false;
  edge: Edge; s = 0; lat = 0; hint = 0; dist = 0;
  input: Input = { throttle: 0, brake: 0, steer: 0, drift: false, boost: false };
  held = false; // gripped by something else (spider, respawn)
  offTime = 0; stuck = 0; invuln = 0; grip = 1; drag = 0; surf: 'dry' | 'mud' | 'water' | 'silk' = 'dry';
  quat = new THREE.Quaternion();
  wall = 0; impact = 0; landed = 0; slowK = 1;
  /** AI only */
  ai: { lane: number; laneT: number; next: number | null; skill: number; rng: Rng; stun: number; swerve: number } | null = null;
  name: string; spec: CarSpec; id: number;
  private wspin = 0; private bob = 0; private bobV = 0; private tiltP = 0; private tiltR = 0; private wr: number;
  private n = V(0, 1, 0);

  constructor(id: number, spec: CarSpec, color: number, name: string, mat: THREE.Material, edge: Edge) {
    this.id = id; this.spec = spec; this.name = name; this.hull = spec.hull; this.edge = edge;
    const g = buildCar(spec, color);
    this.wr = g.wr;
    this.body = new THREE.Mesh(g.body, mat); this.body.castShadow = true; this.body.receiveShadow = true;
    this.group.add(this.body);
    for (const p of g.pos) { const w = new THREE.Mesh(g.wheel, mat); w.position.set(...p); w.castShadow = true; w.rotation.order = 'YXZ'; this.wheels.push(w); this.group.add(w); }
    this.group.rotation.order = 'YXZ';
  }

  place(e: Edge, s: number, lat = 0) {
    const a = edgeAt(e, s);
    this.edge = e; this.s = s; this.lat = lat; this.hint = a.i;
    this.pos.set(a.x - Math.cos(a.h) * lat, a.y + 0.1, a.z + Math.sin(a.h) * lat);
    this.yaw = a.h; this.vel.set(0, 0, 0); this.yawRate = 0; this.dist = a.dist; this.offTime = 0; this.stuck = 0;
  }
  fwd(o = V(0, 0, 0)) { return o.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
  get speed() { return Math.hypot(this.vel.x, this.vel.z); }

  locate(t: Track) {
    let best: { e: Edge; s: number; lat: number; i: number; d: number } | null = null;
    const test = (e: Edge | undefined, hint: number) => { if (!e || e.kind === 'adit') return; const p = project(e, this.pos.x, this.pos.y, this.pos.z, hint); const d = p.d - (e === this.edge ? 0.6 : 0); if (!best || d < best.d) best = { e, s: p.s, lat: p.lat, i: p.i, d }; };
    test(this.edge, this.hint);
    if (this.s > this.edge.len - 14) for (const id of t.nodes.get(this.edge.to)?.out ?? []) test(t.edges.get(id), 0);
    if (this.s < 60) for (const id of t.nodes.get(this.edge.from)?.out ?? []) if (id !== this.edge.id) test(t.edges.get(id), Math.max(0, this.hint - 2));
    if (this.s < 8) for (const id of t.nodes.get(this.edge.from)?.into ?? []) test(t.edges.get(id), -1);
    const b = best as unknown as { e: Edge; s: number; lat: number; i: number };
    if (b.e !== this.edge && this.ai) this.ai.next = null;
    this.edge = b.e; this.s = b.s; this.lat = b.lat; this.hint = b.i;
    this.dist = edgeAt(b.e, b.s).dist;
  }

  power() { return this.temp > 112 ? clamp(1 - (this.temp - 112) / 46, 0.52, 1) : 1; }

  step(w: World, dt: number) {
    this.impact = 0; this.landed = 0; this.wall = 0;
    if (this.held) return;
    const I = this.input, sp = this.spec;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    let vf = this.vel.x * sy + this.vel.z * cy, vr = -this.vel.x * cy + this.vel.z * sy; // right-hand component
    const pow = this.power();
    this.boosting = I.boost && this.boost > 1 && I.throttle > 0 && this.surf !== 'mud';
    if (this.boosting) this.boost = Math.max(0, this.boost - 24 * dt); else this.boost = Math.min(100, this.boost + (this.drifting && this.onGround ? 15 : 2.8) * dt);
    const vmax = (sp.vmax * (this.boosting ? 1.24 : 1)) * lerp(0.72, 1, pow) * this.slowK;
    this.drifting = I.drift && this.onGround && Math.abs(vf) > 9;
    if (this.onGround) {
      const a = I.throttle * sp.acc * pow * (this.boosting ? 1.9 : 1) * Math.max(-0.4, 1 - (vf / vmax) ** 2);
      vf += a * dt;
      if (vf > vmax) vf = damp(vf, vmax, 1.4, dt);
      if (I.brake > 0) vf = vf > 0.5 ? Math.max(0, vf - 36 * I.brake * this.grip * dt) : Math.max(-9, vf - 11 * I.brake * dt);
      if (!I.throttle && !I.brake) vf = damp(vf, 0, 0.35, dt);
      vf = damp(vf, 0, this.drag, dt);
      vr = damp(vr, 0, (this.drifting ? 2.1 : 8.5) * this.grip * sp.grip, dt);
    }
    this.steer = damp(this.steer, I.steer, 9, dt);
    const latA = (this.drifting ? 46 : 33) * sp.grip * lerp(0.45, 1, this.grip), lim = Math.min(2.7, latA / Math.max(5, Math.abs(vf)));
    const want = -this.steer * lim * clamp(vf / 7, -1, 1);
    this.yawRate = damp(this.yawRate, this.onGround ? want : want * 0.25, this.onGround ? 11 : 2, dt);
    this.yaw += this.yawRate * dt;
    const s2 = Math.sin(this.yaw), c2 = Math.cos(this.yaw);
    // keep momentum direction while the nose turns, grip pulls it round
    const vx = sy * vf - cy * vr, vz = cy * vf + sy * vr;
    this.vel.x = vx; this.vel.z = vz;
    const nf = vx * s2 + vz * c2, nr = -vx * c2 + vz * s2;
    const hold = this.onGround ? 1 - Math.exp(-(this.drifting ? 3.2 : 12) * this.grip * dt) : 0;
    const nr2 = nr * (1 - hold), nf2 = nf + Math.sign(nf) * (Math.hypot(nf, nr) - Math.hypot(nf, nr2)) * 0.86;
    this.vel.x = s2 * nf2 - c2 * nr2; this.vel.z = c2 * nf2 + s2 * nr2;
    this.vf = nf2; this.vr = nr2;
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt;

    // suspension rides the surface; leave it when it falls away faster than gravity
    const fx = this.pos.x + s2 * 1.25, fz = this.pos.z + c2 * 1.25, bx = this.pos.x - s2 * 1.25, bz = this.pos.z - c2 * 1.25;
    const gc = w.ground(this.pos.x, this.pos.y, this.pos.z), gy = gc.y, road = gc.road, glat = gc.lat, ghw = gc.hw, ge = gc.edge, gi = gc.i;
    const ga = w.ground(fx, this.pos.y, fz).y, gb = w.ground(bx, this.pos.y, bz).y;
    const y0 = this.pos.y;
    const bal = y0 + this.vel.y * dt - 11 * dt * dt;
    if (bal <= gy + 0.03 && gy - y0 < 2.4) {
      const vn = (gy - y0) / dt;
      if (!this.onGround) { const hit = vn - this.vel.y; this.landed = Math.max(0, hit); this.bobV -= Math.min(hit, 9) * 0.35; }
      this.pos.y = gy; this.vel.y = clamp(vn, -26, Math.abs(this.vf) * 0.5 + 0.8); /* a step up is a bump, not a launch ramp */ this.onGround = true; this.air = 0;
    } else {
      this.onGround = false; this.air += dt; this.pos.y = bal; this.vel.y -= 22 * dt;
    }
    // bridge parapets keep honest drivers on the deck
    if (road && ge && ge.S[gi].sup && Math.abs(glat) > ghw - 1.0) {
      const over = Math.abs(glat) - (ghw - 1.0), sgn = Math.sign(glat), A = ge.S[gi], rx = -Math.cos(A.h), rz = Math.sin(A.h);
      this.pos.x -= rx * sgn * over; this.pos.z -= rz * sgn * over;
      const vn = (this.vel.x * rx + this.vel.z * rz) * sgn;
      if (vn > 0) { this.vel.x -= rx * sgn * vn * 1.1; this.vel.z -= rz * sgn * vn * 1.1; this.wall = Math.max(this.wall, 0.5); this.impact = Math.max(this.impact, vn * 0.7); }
    }
    // rock walls: the same volume that was meshed
    const g = this.n;
    for (const o of [1.25, -1.15]) {
      const px = this.pos.x + s2 * o, py = this.pos.y + 1.25, pz = this.pos.z + c2 * o, R = 1.05;
      const d = -w.sdf(px, py, pz);
      if (d >= R) continue;
      w.grad(px, py, pz, g);
      if (Math.abs(g.y) > 0.86) continue;
      g.y = 0; g.normalize();
      const push = Math.min(0.6, R - d);
      this.pos.x += g.x * push; this.pos.z += g.z * push;
      const vn = this.vel.x * g.x + this.vel.z * g.z;
      if (vn < 0) {
        this.vel.x -= g.x * vn * 1.18; this.vel.z -= g.z * vn * 1.18;
        this.vel.x *= 1 - Math.min(0.12, -vn * 0.004); this.vel.z *= 1 - Math.min(0.12, -vn * 0.004);
        this.impact = Math.max(this.impact, -vn);
        // glance off: ease the nose along the wall
        const tx = -g.z, tz = g.x, along = Math.sign(this.vel.x * tx + this.vel.z * tz) || 1, ty = Math.atan2(tx * along, tz * along);
        let dy = ty - this.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        if (Math.abs(dy) < 1.5) this.yaw += clamp(dy, -0.5, 0.5) * Math.min(1, 7 * dt + 0.03);
      }
      this.wall = Math.max(this.wall, 1);
    }

    // attitude
    const tp = this.onGround ? -Math.atan2(ga - gb, 2.5) : clamp(-this.vel.y * 0.014, -0.25, 0.4);
    this.pitch = damp(this.pitch, clamp(tp, -0.8, 0.8), this.onGround ? 14 : 2.5, dt);
    this.roll = damp(this.roll, 0, 8, dt);
    const acc = (I.throttle * (this.boosting ? 1.7 : 1) - I.brake * 1.5) * (this.onGround ? 1 : 0);
    this.tiltP = damp(this.tiltP, -acc * 0.03, 7, dt); this.tiltR = damp(this.tiltR, clamp(-this.yawRate * Math.abs(vf) * 0.0035, -0.13, 0.13), 7, dt);
    const rough = this.onGround ? (Math.sin(this.dist * 2.7) + Math.sin(this.dist * 4.9 + 1)) * 0.0035 * Math.min(1, Math.abs(vf) / 20) : 0;
    this.bobV += (-this.bob * 130 - this.bobV * 13) * dt; this.bob += this.bobV * dt;
    this.body.position.y = clamp(this.bob, -0.16, 0.12) + rough * 3; this.body.rotation.set(this.tiltP + rough, 0, this.tiltR);
    this.wspin += (nf2 / this.wr) * dt;
    this.invuln = Math.max(0, this.invuln - dt);
  }

  sync() {
    if (!this.held) { this.group.position.copy(this.pos); this.group.rotation.set(this.pitch, this.yaw, this.roll); }
    this.group.updateMatrixWorld(true); this.group.getWorldQuaternion(this.quat);
    this.wheels.forEach((m, i) => { m.rotation.set(this.wspin, i < 2 ? -this.steer * 0.42 : 0, 0); });
  }

  heat(amb: number, cooling: number, dt: number) {
    const load = this.input.throttle * 9 + (this.boosting ? 50 : 0), tgt = 62 + amb * 0.86 + load;
    this.temp = damp(this.temp, tgt, (tgt > this.temp ? 0.145 : 0.16) / (tgt > this.temp ? this.spec.cool : 1), dt);
    if (cooling > 0) this.temp = Math.max(62, this.temp - cooling * dt);
    this.temp = clamp(this.temp, 20, 150);
  }
}

// ------------------------------------------------------------------ rivals
export interface Avoid { x: number; y: number; z: number; r: number }
export function driveAI(v: Vehicle, t: Track, playerDist: number, obstacles: Avoid[], dt: number) {
  const a = v.ai!;
  const I = v.input;
  a.stun = Math.max(0, a.stun - dt);
  a.laneT -= dt;
  if (a.laneT <= 0) { a.laneT = a.rng.range(1.5, 4); a.lane = a.rng.range(-0.55, 0.55); }
  // choose a route once per junction, never a blocked one
  if (a.next !== null && t.edges.get(a.next)?.from !== v.edge.to) a.next = null;
  if (a.next === null) {
    const outs = (t.nodes.get(v.edge.to)?.out ?? []).map((i) => t.edges.get(i)!).filter((e) => !e.blocked);
    if (outs.length) a.next = a.rng.pick(outs).id;
  } else if (t.edges.get(a.next)?.blocked) a.next = null;
  const look = 9 + Math.abs(v.vf) * 0.5;
  const nx = a.next !== null ? t.edges.get(a.next) : undefined;
  const at = (d: number) => { const s = v.s + d; return s > v.edge.len && nx ? edgeAt(nx, s - v.edge.len) : edgeAt(v.edge, Math.min(s, v.edge.len)); };
  const p = at(look);
  let lane = a.lane * (p.hw - 1.6);
  let dodge = 0, near = 99;
  for (const o of obstacles) {
    const dx = o.x - v.pos.x, dz = o.z - v.pos.z, f = dx * Math.sin(v.yaw) + dz * Math.cos(v.yaw);
    if (f < 1 || f > look + 14 || Math.abs(o.y - v.pos.y) > 4) continue;
    const q = project(v.edge, o.x, o.y, o.z, v.hint);
    if (Math.abs(q.lat - v.lat) < o.r + 1.7 && f < near) { near = f; dodge = q.lat > 0 ? -1 : 1; lane = clamp(q.lat + dodge * (o.r + 1.9), -p.hw + 1.3, p.hw - 1.3); if (Math.abs(lane - q.lat) < o.r + 1.1) { dodge = -dodge; lane = clamp(q.lat + dodge * (o.r + 1.9), -p.hw + 1.3, p.hw - 1.3); } }
  }
  const tx = p.x - Math.cos(p.h) * lane, tz = p.z + Math.sin(p.h) * lane;
  let da = Math.atan2(tx - v.pos.x, tz - v.pos.z) - v.yaw; da = Math.atan2(Math.sin(da), Math.cos(da));
  I.steer = clamp(-da * 2.6 - (at(3).k * v.vf * v.vf) / (33 * v.spec.grip), -1, 1); // lean into the bend before drifting wide
  let k = 0;
  for (let d = 4; d < look * 1.9; d += 7) k = Math.max(k, Math.abs(at(d).k));
  let vt = Math.min(v.spec.vmax, Math.sqrt(25 / Math.max(k, 0.004)));
  const gap = v.dist - playerDist;
  vt *= a.skill * clamp(1 - gap * 0.0028, 0.7, 1.24);
  if (near < 16) vt = Math.min(vt, 24);
  if (a.stun > 0) vt = Math.min(vt, 7);
  I.throttle = v.vf < vt ? 1 : 0; I.brake = v.vf > vt + 4 ? 0.9 : 0; I.drift = false;
  I.boost = gap < -25 && k < 0.008 && a.stun <= 0;
}
