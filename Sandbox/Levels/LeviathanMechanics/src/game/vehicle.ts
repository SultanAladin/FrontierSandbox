/**
 * "Mule 6x6": an original six-wheeled recovery truck, authored from primitives.
 * Grounded arcade-sim: tyre grip with slip, weight transfer, damped suspension, and hard
 * clamps on every collision impulse so nothing ever launches it.
 */
import * as THREE from "three";
import { clamp, damp, lerp, wrapA } from "../specimens/core/util";
import { patch } from "../specimens/render/shared";
import type { Leviathan } from "./leviathan";
import type { Prop, World } from "./world";

export const MASS = 4200;
export const MAX_SPEED = 35;
/** Largest velocity change (m/s) any single glance can deliver. */
export const MAX_DV = 7;
export const MAX_UP = 4;
const RIDE = 0.72;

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

const WHEELS: [number, number][] = [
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
  private yawRate = 0;
  pitch = 0;
  roll = 0;
  integrity = 100;
  hurt = 0;
  dead = 0;
  private hitCool = 0;
  grounded = true;
  private spin = 0;
  private steerVis = 0;
  private lane = 0;
  private stuck = 0;
  private backing = 0;

  readonly group = new THREE.Group();
  private wheels: THREE.Group[] = [];

  constructor() {
    this.build();
  }

  get speed() {
    return Math.hypot(this.vx, this.vz);
  }

  reset(x: number, z: number, world: World) {
    this.x = x;
    this.z = z;
    this.y = world.height(x, z) + RIDE;
    const t = world.tangent(z);
    this.yaw = Math.atan2(t[0], t[1]);
    this.vx = t[0] * 18;
    this.vz = t[1] * 18;
    this.vy = 0;
    this.integrity = 100;
    this.dead = 0;
    this.hurt = 0;
  }

  /** Simple lane-keeping driver used until the player touches the controls. */
  autopilot(world: World, props: Prop[]): Input {
    const ahead = 16 + this.speed * 0.7;
    const tz = this.z + ahead;
    let u = 0;
    for (const i of world.islandsNear(tz)) {
      if (tz > i.z0 - 30 && this.z < i.z0 + i.len && Math.abs(this.lane - i.off) < i.w + 5) u = i.off + (this.lane >= i.off ? 1 : -1) * (i.w + 7);
    }
    for (const p of props) {
      if (p.kind === "shrub" || p.z < this.z + 3 || p.z > this.z + 38) continue;
      const pu = p.x - world.cx(p.z);
      if (Math.abs(pu - u) < p.r + 3) u = pu + (u >= pu ? 1 : -1) * (p.r + 4);
    }
    this.lane = damp(this.lane, u, 3, 1 / 60);
    const tx = world.cx(tz) + world.lane(this.lane);
    const err = wrapA(Math.atan2(tx - this.x, tz - this.z) - this.yaw);
    // pinned against rock: back out on opposite lock, then carry on
    this.stuck = this.speed < 3 ? this.stuck + 1 / 60 : 0;
    if (this.stuck > 1) {
      this.backing = 1.6;
      this.stuck = 0;
    }
    if (this.backing > 0) {
      this.backing -= 1 / 60;
      return { steer: clamp(err * 2, -1, 1), throttle: -1, brake: false };
    }
    return { steer: clamp(-err * 2.6, -1, 1), throttle: this.speed < 27 ? 1 : 0, brake: false };
  }

  update(dt: number, input: Input, world: World, levs: Leviathan[], props: Prop[], invulnerable: boolean, onHit: (h: Hit) => void) {
    this.hitCool = Math.max(0, this.hitCool - dt);
    this.hurt = Math.max(0, this.hurt - dt * 1.4);
    if (this.dead > 0) {
      this.dead += dt;
      input = { throttle: 0, steer: 0, brake: true };
    }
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
    this.collideProps(world, props, invulnerable, onHit);
    this.collideLeviathans(world, levs, invulnerable, onHit);

    // ---- suspension
    fx = Math.sin(this.yaw);
    fz = Math.cos(this.yaw);
    rx = -fz;
    rz = fx;
    const hs = WHEELS.map(([u, f]) => world.height(this.x - rx * u + fx * f, this.z - rz * u + fz * f));
    const mean = hs.reduce((a, b) => a + b, 0) / hs.length;
    const target = mean + RIDE;
    this.grounded = this.y < target + 0.55;
    if (this.grounded) this.vy += ((target - this.y) * 70 - this.vy * 11) * dt;
    else this.vy -= 20 * dt;
    this.vy = clamp(this.vy, -24, MAX_UP);
    this.y += this.vy * dt;
    if (this.y < target - 0.4) {
      this.y = target - 0.4;
      this.vy = Math.max(0, this.vy);
    }
    const front = (hs[0] + hs[1]) / 2,
      rear = (hs[4] + hs[5]) / 2;
    const left = (hs[0] + hs[2] + hs[4]) / 3,
      right = (hs[1] + hs[3] + hs[5]) / 3;
    const pitchT = clamp(-Math.atan2(front - rear, 3.65) - al * 0.0055, -0.45, 0.45);
    const rollT = clamp(Math.atan2(left - right, 2.5) + lat * 0.0065, -0.4, 0.4);
    const k = this.grounded ? 9 : 1.5;
    this.pitch = damp(this.pitch, pitchT, k, dt);
    this.roll = damp(this.roll, rollT, k, dt);

    this.spin += (vf / 0.66) * dt;
    this.steerVis = damp(this.steerVis, -steer, 10, dt);
    this.group.position.set(this.x, this.y, this.z);
    this.group.rotation.set(this.pitch, this.yaw, this.roll, "YXZ");
    this.wheels.forEach((w, i) => {
      w.position.y = clamp(hs[i] + 0.66 - this.y, -0.35, 0.3);
      w.rotation.y = i < 2 ? this.steerVis : 0;
      w.children[0].rotation.x = this.spin;
    });
  }

  private damage(amount: number, inv: boolean) {
    if (inv || this.dead > 0) return;
    this.integrity = Math.max(0, this.integrity - amount);
    this.hurt = Math.min(1, this.hurt + amount / 18);
    if (this.integrity === 0) this.dead = 0.001;
  }

  private collideTerrain(world: World, inv: boolean, onHit: (h: Hit) => void) {
    const s = this.speed || 1;
    const nx0 = this.x + (this.vx / s) * 2,
      nz0 = this.z + (this.vz / s) * 2;
    // only rock counts as a wall (canyon sides, islands); dune faces are drivable
    const rock = (x: number, z: number) => world.base(x, z) - world.floor(x, z);
    const gx = (rock(nx0 + 0.8, nz0) - rock(nx0 - 0.8, nz0)) / 1.6;
    const gz = (rock(nx0, nz0 + 0.8) - rock(nx0, nz0 - 0.8)) / 1.6;
    const g = Math.hypot(gx, gz);
    const u = this.x - world.cx(this.z);
    const out = Math.abs(u) > world.def.halfWidth + 1.5;
    if (g < 0.7 && !out) return;
    let nx: number, nz: number;
    if (g >= 0.7) {
      nx = -gx / g;
      nz = -gz / g;
    } else {
      nx = -Math.sign(u);
      nz = 0;
    }
    const vn = this.vx * nx + this.vz * nz;
    if (vn < 0) {
      this.x -= this.vx / 60;
      this.z -= this.vz / 60;
      this.vx -= nx * vn * 1.15;
      this.vz -= nz * vn * 1.15;
      this.vx *= 0.97;
      this.vz *= 0.97;
      // swing the nose along the obstruction instead of bouncing off it
      const along = Math.atan2(this.vx, this.vz);
      this.yaw += clamp(wrapA(along - this.yaw), -0.06, 0.06);
      if (-vn > 6 && this.hitCool === 0) {
        this.hitCool = 0.4;
        this.damage((-vn - 5) * 0.4, inv);
        onHit({ x: this.x - nx * 2, y: this.y + 0.5, z: this.z - nz * 2, force: -vn });
      }
    }
    this.x += nx * 0.12;
    this.z += nz * 0.12;
  }

  private collideProps(world: World, props: Prop[], inv: boolean, onHit: (h: Hit) => void) {
    for (const p of props) {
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
      if (p.mass < 2500 && -vn > 4) {
        // momentum exchange: light props give way and cost a little speed
        const dv = Math.min(MAX_DV, (-vn * p.mass) / (MASS + p.mass)) * 1.15;
        this.vx += nx * dv;
        this.vz += nz * dv;
        world.smashed.add(p.id);
        if (p.kind !== "shrub") this.damage(dv * 0.5, inv);
        onHit({ x: p.x, y: p.y + 1, z: p.z, force: dv * 2, prop: p });
      } else {
        const dv = -vn * 1.12;
        this.vx += nx * dv;
        this.vz += nz * dv;
        this.vx *= 0.93;
        this.vz *= 0.93;
        this.x += nx * (need - d);
        this.z += nz * (need - d);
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
        const nx = dx / h,
          nz = dz / h;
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

  // ------------------------------------------------------------------ model
  private build() {
    const mat = (color: number, rough = 0.75, metal = 0.25) => patch(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, flatShading: true }), { key: "car" });
    const paint = mat(0x8a8268),
      dark = mat(0x23241f, 0.85),
      steel = mat(0x77787a, 0.45, 0.8),
      rubber = mat(0x141414, 0.95, 0),
      glass = mat(0x111b20, 0.15, 0.6),
      stripe = mat(0xa4552a),
      tail = new THREE.MeshBasicMaterial({ color: 0x8a1c10 }),
      lamp = new THREE.MeshBasicMaterial({ color: 0xd9cfae });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, to: THREE.Object3D = this.group) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      to.add(mesh);
      return mesh;
    };
    const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
    const cyl = (r: number, h: number, s = 8) => new THREE.CylinderGeometry(r, r, h, s);
    /** side-profile extrusion, used for the sloped cab and hood */
    const prism = (pts: [number, number][], width: number) => {
      const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
      return new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1 }).translate(0, 0, -width / 2).rotateY(-Math.PI / 2);
    };
    // ladder frame and skid plate
    for (const s of [-0.65, 0.65]) add(box(0.18, 0.28, 5), dark, s, 0.05, -0.1);
    add(box(1.7, 0.12, 1.4), steel, 0, -0.12, 1.9, -0.18);
    // hood, cab, bed
    add(prism([[1.0, 0.2], [2.55, 0.2], [2.62, 0.72], [1.0, 1.05]], 1.75), paint, 0, 0, 0);
    add(prism([[-0.55, 0.2], [1.05, 0.2], [1.05, 1.05], [0.6, 1.95], [-0.55, 1.95]], 2.1), paint, 0, 0, 0);
    add(box(1.9, 0.68, 0.06), glass, 0, 1.52, 0.85, -0.47);
    for (const s of [-1.11, 1.11]) {
      add(box(0.04, 0.55, 0.85), glass, s, 1.48, 0.05);
      add(box(0.05, 0.14, 1.5), stripe, s, 0.82, 0.2);
      add(box(0.3, 0.55, 2), paint, s * 0.93, 0.52, -1.65);
      // fenders
      for (const z of [1.75, -0.55, -1.9]) add(box(0.55, 0.12, 1.15), dark, s * 1.15, 0.62, z);
      add(box(0.5, 0.1, 1.2), steel, s * 1.08, 0.05, 0.6);
    }
    add(box(2.2, 0.18, 2.3), dark, 0, 0.3, -1.6);
    add(box(2.2, 0.6, 0.14), paint, 0, 0.6, -2.72);
    // roll hoop, winch crane, spare wheel, fuel drums
    for (const s of [-0.95, 0.95]) {
      add(cyl(0.07, 1.6, 6), steel, s, 1.2, -0.75);
      add(cyl(0.06, 1.9, 6), steel, s, 1.45, -1.55, -1.05);
    }
    add(cyl(0.07, 2, 6), steel, 0, 2.02, -0.75, 0, 0, Math.PI / 2);
    add(box(0.2, 0.2, 1.7), dark, 0.35, 1.35, -2.1, -0.35);
    add(cyl(0.22, 0.5), steel, 0.35, 0.65, -1.35, 0, 0, Math.PI / 2);
    add(new THREE.TorusGeometry(0.45, 0.2, 6, 10), rubber, -0.45, 0.9, -1.7, Math.PI / 2 - 0.25);
    add(cyl(0.3, 0.8), stripe, 0.55, 0.8, -2.25);
    // bull bar, lamps, stacks, roof rack
    for (const y of [0.25, 0.6]) add(cyl(0.07, 2.2, 6), dark, 0, y, 2.82, 0, 0, Math.PI / 2);
    for (const s of [-0.75, -0.25, 0.25, 0.75]) add(cyl(0.05, 0.55, 6), dark, s, 0.42, 2.8);
    for (const s of [-0.68, 0.68]) {
      add(box(0.3, 0.16, 0.08), lamp, s, 0.56, 2.66);
      add(box(0.22, 0.14, 0.05), tail, s, 0.65, -2.81);
      add(cyl(0.11, 1.5, 6), dark, s * 1.5, 1.55, -0.62);
    }
    add(box(1.7, 0.08, 0.9), dark, 0, 2.08, 0);
    for (const s of [-0.55, 0, 0.55]) add(box(0.34, 0.14, 0.12), lamp, s, 2.18, 0.45);
    add(cyl(0.015, 1.6, 4), dark, -0.9, 2.8, -0.4);
    // wheels
    WHEELS.forEach(([u, f]) => {
      const steerG = new THREE.Group();
      steerG.position.set(u, 0, f);
      const spinG = new THREE.Group();
      steerG.add(spinG);
      add(cyl(0.66, 0.52, 11), rubber, 0, 0, 0, 0, 0, Math.PI / 2, spinG);
      add(cyl(0.34, 0.56, 6), steel, 0, 0, 0, 0, 0, Math.PI / 2, spinG);
      for (let i = 0; i < 6; i++) add(box(0.54, 0.12, 0.2), rubber, 0, Math.cos(i * 1.047) * 0.66, Math.sin(i * 1.047) * 0.66, i * 1.047, 0, 0, spinG);
      this.group.add(steerG);
      this.wheels.push(steerG);
    });
  }
}
