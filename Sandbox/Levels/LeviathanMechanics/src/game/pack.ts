/**
 * Pack coordinator: traversal patterns, tactical roles, predictive avoidance, lunges.
 *
 * Interpenetration argument: bodies replay their head's trail exactly, so a segment can only
 * end up inside another body if a head first entered occupied space. Keeping every HEAD clear
 * of every body (own included) therefore keeps the whole spines clear.
 */
import { clamp, damp, Noise, Rng, TAU, wrapA, lerp, smooth } from "../specimens/core/util";
import type { Formation, Settings } from "./config";
import { Leviathan, MIN_FORWARD, type Command, type Role } from "./leviathan";
import type { World } from "./world";

export interface CarState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
}

export interface Ring {
  x: number;
  z: number;
  r: number;
  kind: "sentinel" | "encircle";
}
export interface Ray {
  pts: number[];
  chosen: boolean;
}

const CANDIDATES: [number, number][] = [
  [0, 0], [0.6, 0], [-0.6, 0], [0, 0.55], [0, -0.55], [0.6, 0.5], [-0.6, 0.5], [0.7, -0.45], [-0.7, -0.45], [1.4, 0], [-1.4, 0], [0, 1.2], [0, -1.2], [1.4, 0.8], [-1.4, 0.8],
];
const AUTO: Formation[] = ["helix", "herd", "spiral", "sentinel", "zigzag", "encircle"];
const LUNGE_TIME = 1.5;

export class Pack {
  formation: Formation = "helix";
  private autoIndex = 0;
  private formT = 0;
  private slowT = 0;
  private tick = 0;
  time = 0;
  private noise: Noise;
  private rng: Rng;
  /** sentinel ring */
  private sx = 0;
  private sz = 0;
  private sr = 30;
  private trig = 0;
  /** encirclement */
  private ex = 0;
  private ez = 0;
  private eT = 0;
  private theta = 0;
  private laneU = 0;
  private laneT = 0;
  rings: Ring[] = [];
  /** latest rollouts per leviathan id (debug only) */
  rays = new Map<number, Ray[]>();
  minClear = 99;
  contacts = 0;
  /** called when a leviathan commits to a lunge */
  onLunge: (l: Leviathan) => void = () => {};

  constructor(
    readonly levs: Leviathan[],
    private world: World,
    seed: string,
    private cfg: Settings,
  ) {
    this.rng = new Rng(seed + "/pack");
    this.noise = new Noise(this.rng.fork("n"));
  }

  spawn(car: CarState) {
    const n = this.levs.length;
    this.levs.forEach((l, i) => {
      const u = (i - (n - 1) / 2) * 18;
      const z = car.z + 22 + i * 14;
      const x = this.world.cx(z) + u;
      l.place(x, this.world.floor(x, z) - l.genome.R * 2.2 - i * 2, z, 0);
      l.slot = i;
      l.speed = 24;
      l.recover = 6 + i * 3;
      l.orbitDir = 1;
    });
    this.ex = car.x;
    this.ez = car.z;
    this.setFormation(this.cfg.formation === "auto" ? "helix" : this.cfg.formation, car);
  }

  setFormation(f: Formation, car: CarState) {
    this.formation = f;
    this.formT = 0;
    this.eT = 0;
    this.trig = 0;
    if (f === "sentinel") this.newRing(car);
    if (f === "encircle") {
      this.ex = car.x;
      this.ez = car.z;
      const a = this.levs[0];
      this.theta = Math.atan2(a.z - car.z, a.x - car.x);
    }
    for (const l of this.levs) {
      let role: Role = "hunter";
      if (f === "helix") role = "helix";
      else if (f === "herd") role = l.slot % 2 === 0 ? "blocker" : "hunter";
      else if (f === "sentinel") role = "sentinel";
      else if (f === "encircle") role = "encircler";
      l.role = role;
      l.triggered = 0;
    }
  }

  private newRing(car: CarState) {
    this.sz = car.z + this.rng.range(150, 230);
    this.sx = this.world.cx(this.sz) + this.rng.range(-8, 8);
    this.sr = Math.max(30, ...this.levs.map((l) => l.minRadius * 1.7));
    this.trig = 0;
  }

  // ------------------------------------------------------------------ patterns
  /** Lateral offset from corridor centre (u) and height above floor (h) at world distance s. */
  pattern(l: Leviathan, kind: Formation | "block", s: number): [number, number] {
    const R = l.genome.R;
    const W = this.world.def.halfWidth;
    const n1 = this.noise.s(s / 130, l.slot * 7.3 + 1);
    const n2 = this.noise.s(s / 170, l.slot * 3.1 + 40);
    const n3 = this.noise.s(s / 95, l.slot * 5.7 + 80);
    const A = Math.min(W - 9, 15) * (1 + 0.3 * n1);
    const Rm = l.minRadius;
    const B = R * 3 + 4 + n3 * 2;
    if (kind === "spiral" || kind === "helix") {
      const lam = Math.max(kind === "helix" ? 105 : 95, TAU * Math.sqrt(Math.max(A, B) * Rm) * 1.12);
      // helix partners share a clock and sit half a turn apart, so one dives as the other breaches
      const off = kind === "helix" ? l.slot * Math.PI + Math.floor(l.slot / 2) * 1.2 : (l.slot / this.levs.length) * TAU + l.genome.phase;
      const phaseNoise = this.noise.s(s / 150, kind === "helix" ? 11 : 11 + l.slot) * 1.5;
      const ph = (TAU * s) / lam + off + phaseNoise;
      const amp = A * (1 + 0.15 * n2);
      return [amp * Math.cos(ph), R * 1.1 + B * Math.sin(ph)];
    }
    if (kind === "block") {
      return [this.world.lane(this.laneU + 6 * Math.sin((TAU * s) / 62 + l.slot * 2) + n1 * 2), R * 0.55 + Math.sin(s / 27 + l.slot) * R * 0.45];
    }
    // zig-zag: flattened triangle wave with a ballistic breach on every diagonal
    const lam = Math.max(130, TAU * Math.sqrt(A * Rm) * 1.3);
    const ph = (TAU * s) / lam + l.slot * 2.1 + n2 * 1.3;
    const u = (A * Math.asin(0.94 * Math.sin(ph))) / 1.22;
    const H = R * 3.2 + 4 + n3 * 2.5;
    // occasionally the dive goes past the hide threshold: silent ambush
    const d0 = R * 1.8 + 2 + smooth(0.2, 0.5, n1) * (this.cfg.hideThreshold + 2);
    const span = Math.max(lam * 0.34, Math.sqrt(8 * (H + d0) * Rm) * 1.05);
    const period = Math.max(lam / 2, span * 1.25);
    let p = (s / period + l.slot * 0.37 + n2 * 0.18) % 1;
    if (p < 0) p += 1;
    const q = (p * period) / span;
    const h = q < 1 ? -d0 + (H + d0) * (1 - (2 * q - 1) * (2 * q - 1)) : -d0;
    return [u, h];
  }

  // ------------------------------------------------------------------ update
  update(dt: number, car: CarState) {
    this.time += dt;
    this.formT += dt;
    this.tick++;
    this.slowT = car.speed < 8 ? this.slowT + dt : Math.max(0, this.slowT - dt * 2);
    if (this.cfg.formation === "auto") {
      // a parked or crawling vehicle gets surrounded: forward-only bodies circle, they never back up
      if (this.slowT > 3.5 && this.formation !== "encircle") this.setFormation("encircle", car);
      else if (this.formT > 26 && !(this.formation === "encircle" && this.slowT > 0.5)) {
        this.autoIndex = (this.autoIndex + 1) % AUTO.length;
        this.setFormation(AUTO[this.autoIndex], car);
      }
    } else if (this.cfg.formation !== this.formation) this.setFormation(this.cfg.formation, car);

    // herding lane with hysteresis: retarget at most every 4 s
    this.laneT -= dt;
    if (this.laneT <= 0) {
      this.laneT = 4;
      const u = car.x - this.world.cx(car.z);
      const isle = this.world.islandsNear(car.z + 80)[0];
      const side = isle ? (u > isle.off ? 1 : -1) : u >= 0 ? 1 : -1;
      this.laneU = (isle ? isle.off : 0) + side * 12;
    }

    // encirclement bookkeeping
    this.rings.length = 0;
    const encircling = this.formation === "encircle";
    let ringR = 0;
    if (encircling) {
      this.eT += dt;
      if (this.eT > 24) this.eT = 0;
      this.ex += car.vx * dt + (car.x - this.ex) * 1.2 * dt;
      this.ez += car.vz * dt + (car.z - this.ez) * 1.2 * dt;
      const minR = Math.max(24, ...this.levs.map((l) => l.minRadius * 1.5));
      ringR = lerp(68, minR, smooth(3, 21, this.eT));
      this.theta += (17 / ringR) * dt;
      this.rings.push({ x: this.ex, z: this.ez, r: ringR, kind: "encircle" });
    }
    if (this.formation === "sentinel") {
      this.rings.push({ x: this.sx, z: this.sz, r: this.sr, kind: "sentinel" });
      if (!this.trig && Math.hypot(car.x - this.sx, car.z - this.sz) < this.sr + 34) this.trig = this.time;
      if (car.z > this.sz + 90) this.newRing(car);
    }

    for (const l of this.levs) l.sampleBody();

    for (const l of this.levs) {
      const cmd = this.command(l, car, dt, ringR);
      l.dbgTarget = [cmd.tx, cmd.ty, cmd.tz];
      if ((this.tick + l.id) % 3 === 0) this.plan(l, cmd);
      if (l.yielding) {
        cmd.speed = Math.max(MIN_FORWARD + 2, cmd.speed * 0.6);
        cmd.accel = 12;
      }
      l.step(dt, cmd);
    }
    this.constrain(dt);
    for (const l of this.levs) l.commit();
  }

  private command(l: Leviathan, car: CarState, dt: number, ringR: number): Command {
    const w = this.world;
    const R = l.genome.R;
    const gap = l.z - car.z;
    const surfaceMax = 33 + (l.sp.speed[0] - 16) * 0.5 + (l.genome.speed - 1) * 8;
    const deepY = -(this.cfg.hideThreshold + R + 3);
    const look = Math.max(13, l.minRadius * 1.15);
    const toCar = Math.hypot(car.x - l.x, car.y - l.y, car.z - l.z);

    l.lunge = Math.max(0, l.lunge - dt);
    if (l.lunge === 0) l.recover = Math.max(0, l.recover - dt);

    let out: Command;
    if (l.role === "encircler") {
      const a = this.theta + (l.slot / this.levs.length) * TAU;
      const om = 17 / ringR;
      const px = this.ex + ringR * Math.cos(a),
        pz = this.ez + ringR * Math.sin(a);
      const vx = car.vx - ringR * om * Math.sin(a),
        vz = car.vz + ringR * om * Math.cos(a);
      const err = (px - l.x) * l.dx + (pz - l.z) * l.dz;
      const lead = 0.7;
      const tx = this.ex + car.vx * lead + ringR * Math.cos(a + om * lead);
      const tz = this.ez + car.vz * lead + ringR * Math.sin(a + om * lead);
      // rolling dips open timed escape windows in the wall of bodies
      const h = R * 0.5 + Math.sin(a * 2 + this.time * 0.55) * (R * 2.4 + 1.5);
      out = { tx, ty: w.floor(tx, tz) + h, tz, speed: clamp(Math.hypot(vx, vz) + err * 0.5, MIN_FORWARD + 3, 47), accel: 13, trackYaw: null };
    } else if (l.role === "sentinel" || gap > 135 || (this.slowT > 4 && gap > 25)) {
      // Sentinel / waiter: circle deep around a ring ahead, then breach together.
      const isSentinel = l.role === "sentinel";
      const cz = isSentinel ? this.sz : car.z + 75;
      const cx = isSentinel ? this.sx : w.cx(cz);
      const r = isSentinel ? this.sr : Math.max(30, l.minRadius * 1.7);
      const since = this.trig && isSentinel ? this.time - this.trig - l.slot * 0.7 : -1;
      if (since >= 0 && since < 3.2) {
        const tx = car.x + car.vx * 0.9 + (l.slot - (this.levs.length - 1) / 2) * 12,
          tz = car.z + car.vz * 0.9 + 8;
        out = { tx, ty: w.floor(tx, tz) + R * 3 + 5 + (l.slot % 2) * R * 2, tz, speed: surfaceMax, accel: 15, trackYaw: null };
      } else {
        if (since >= 3.2 && l.role === "sentinel") l.role = "hunter";
        const ang = Math.atan2(l.z - cz, l.x - cx);
        const d = Math.hypot(l.x - cx, l.z - cz);
        const a = ang + l.orbitDir * clamp(look / r, 0.35, 0.9);
        const far = d > r + 45;
        const tx = far ? cx + Math.cos((l.slot / 4) * TAU) * r : cx + Math.cos(a) * r;
        const tz = far ? cz + Math.sin((l.slot / 4) * TAU) * r : cz + Math.sin(a) * r;
        out = { tx, ty: w.floor(tx, tz) + deepY - l.slot * (R * 2.2), tz, speed: far ? 40 : 19 + l.slot, accel: 10, trackYaw: null };
      }
    } else {
      const tz = l.z + look;
      let kind: Formation | "block" = this.formation === "helix" ? "helix" : this.formation === "spiral" ? "spiral" : "zigzag";
      let want = [20, 6, 36, -6][l.slot % 4];
      if (l.role === "helix") want = 34 + Math.floor(l.slot / 2) * 42;
      if (l.role === "blocker") {
        kind = "block";
        want = 62 + l.slot * 14;
        // once the vehicle slips past, the blocker joins the chase
        if (gap < -6) l.role = "hunter";
      }
      if (this.formation === "herd" && l.role === "hunter") want = -4;
      const [u, h] = this.pattern(l, kind, tz);
      const tx = w.cx(tz) + u;
      const t = w.tangent(tz);
      let ty = w.floor(tx, tz) + h;
      let speed = clamp(car.vz + (want - gap) * 0.45, MIN_FORWARD + 3, l.role === "blocker" ? surfaceMax - 6 : surfaceMax);
      let accel = 9;
      if (gap < -48) {
        // Far behind: go deep (no surface trace) and tunnel ahead to erupt later. No teleporting.
        ty = w.floor(tx, tz) + deepY - l.slot * R * 2.3;
        speed = 49;
        accel = 14;
      }
      if (l.recover > 3.5) speed *= 0.92;
      out = { tx, ty, tz, speed, accel, trackYaw: Math.atan2(t[0], t[1]) };
    }

    // ---- lunge: committed, curvature-limited, followed by a recovery window
    const facing = (l.dx * (car.x - l.x) + l.dy * (car.y - l.y) + l.dz * (car.z - l.z)) / (toCar || 1);
    if (l.lunge === 0 && l.recover === 0 && toCar > 9 && toCar < 36 && facing > 0.45 && l.y > w.floor(l.x, l.z) - R * 1.5 && !this.levs.some((o) => o.lunge > 0)) {
      l.lunge = LUNGE_TIME;
      l.recover = 8 + this.rng.range(0, 5);
      this.onLunge(l);
    }
    if (l.lunge > 0) {
      // short, fixed lead: a driver who brakes or swerves late beats it
      out = { tx: car.x + car.vx * 0.3, ty: car.y + 1, tz: car.z + car.vz * 0.3, speed: Math.min(surfaceMax + 5, l.speed + 8), accel: 13, trackYaw: null };
    }

    const k = l.lunge > 0 ? 1 - Math.abs(l.lunge / LUNGE_TIME - 0.45) * 1.6 : 0;
    l.gape = damp(l.gape, l.lunge > 0 ? 1 : l.above ? 0.28 : 0.06, 6, dt);
    l.reach = damp(l.reach, clamp(k, 0, 1), 8, dt);
    l.threat = damp(l.threat, l.lunge > 0 ? 1 : toCar < 60 ? 0.6 : 0.15, 3, dt);
    l.clench = l.lunge > 0 && toCar < 7 ? 1 : damp(l.clench, 0, 3, dt);
    l.spin += dt * (2 + l.threat * 9);
    l.flare = damp(l.flare, l.lunge > 0 ? 0.55 : 0, 3, dt);
    l.tuck = damp(l.tuck, l.above ? 0 : 1, 4, dt);
    l.gazeYaw = damp(l.gazeYaw, clamp(wrapA(Math.atan2(car.x - l.x, car.z - l.z) - l.yaw), -0.3, 0.3) * (toCar < 55 ? 1 : 0), 3, dt);
    return out;
  }

  // ------------------------------------------------------------------ avoidance
  private clearanceCost(l: Leviathan, px: number, py: number, pz: number, t: number) {
    const hr = l.headRadius;
    let cost = 0;
    for (const o of this.levs) {
      const self = o === l;
      if (Math.hypot(px - o.bx, py - o.by, pz - o.bz) > o.br + hr + 4 + (self ? 0 : o.speed * t)) continue;
      const O = o.occ;
      for (let i = 0; i < o.occN; i++) {
        const k = i * 5;
        if (self && O[k + 4] < hr * 5) continue;
        const need = (hr + O[k + 3]) * 1.25;
        const dx = px - O[k],
          dy = py - O[k + 1],
          dz = pz - O[k + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < need * need) cost = Math.max(cost, 1 - Math.sqrt(d2) / need + 0.25);
      }
      if (!self) {
        // other heads keep moving, and their bodies will fill the space they sweep
        const sx = o.dx * o.speed * t,
          sy = o.dy * o.speed * t,
          sz = o.dz * o.speed * t;
        const u = clamp(((px - o.x) * sx + (py - o.y) * sy + (pz - o.z) * sz) / (sx * sx + sy * sy + sz * sz || 1), 0, 1);
        const d = Math.hypot(px - o.x - sx * u, py - o.y - sy * u, pz - o.z - sz * u);
        const need = (hr + o.headRadius) * 1.35;
        if (d < need) cost = Math.max(cost, (1 - d / need + 0.3) * (0.45 + 0.55 * u));
      }
    }
    return cost;
  }

  /** Roll out turn-radius-feasible arcs and bias steering toward the clearest one. */
  private plan(l: Leviathan, c: Command) {
    const wMax = l.speed / l.minRadius;
    const yawT = Math.atan2(c.tx - l.x, c.tz - l.z);
    const pitchT = clamp(Math.atan2(c.ty - l.y, Math.hypot(c.tx - l.x, c.tz - l.z)), -0.9, 0.9);
    let best = 0,
      bestCost = Infinity;
    const trails: number[][] = [];
    for (let ci = 0; ci < CANDIDATES.length; ci++) {
      const [oy, op] = CANDIDATES[ci];
      let x = l.x,
        y = l.y,
        z = l.z,
        yaw = l.yaw,
        pitch = l.pitch,
        cost = (Math.abs(oy) + Math.abs(op)) * 0.16 + Math.hypot(oy - l.avoidYaw, op - l.avoidPitch) * 0.05;
      const pts = [x, y, z];
      const step = 0.17;
      for (let s = 1; s <= 12; s++) {
        yaw += clamp(wrapA(yawT + oy - yaw), -wMax * step, wMax * step);
        pitch += clamp(pitchT + op - pitch, -wMax * step, wMax * step);
        const d = l.speed * step;
        x += Math.sin(yaw) * Math.cos(pitch) * d;
        y += Math.sin(pitch) * d;
        z += Math.cos(yaw) * Math.cos(pitch) * d;
        pts.push(x, y, z);
        cost += this.clearanceCost(l, x, y, z, s * step) * (1.7 - s * 0.11) * 4;
      }
      trails.push(pts);
      if (cost < bestCost) {
        bestCost = cost;
        best = ci;
      }
      // fast path: the intended line is clear
      if (ci === 0 && cost < 0.1) break;
    }
    const [oy, op] = CANDIDATES[best];
    const urgent = bestCost > 1;
    l.avoidYaw = lerp(l.avoidYaw, oy, urgent ? 1 : 0.55);
    l.avoidPitch = lerp(l.avoidPitch, op, urgent ? 1 : 0.55);
    // Right of way: when even the best line is contested, the junior body eases off (never stops).
    l.yielding = bestCost > 0.7 && this.levs.some((o) => o.id < l.id && Math.hypot(o.bx - l.x, o.by - l.y, o.bz - l.z) < o.br + 20);
    if (this.cfg.gizmos) this.rays.set(l.id, trails.map((pts, i) => ({ pts, chosen: i === best })));
  }

  /**
   * Last line of defence: heads may slide around occupied volume but never enter it.
   * Probes at the skull and jaws act on contact; two probes a fraction of a second ahead
   * start a bounded turn early enough that crossing courses resolve without a kink.
   */
  private constrain(dt: number) {
    this.minClear = 99;
    for (const l of this.levs) {
      const hr = l.headRadius;
      // [distance ahead, clearance factor]
      const probes = [
        [0, 1],
        [hr * 0.9, 0.85],
        [l.speed * 0.3, 0.95],
        [l.speed * 0.55, 0.85],
      ];
      let worst = 0,
        wx = 0,
        wy = 0,
        wz = 0,
        bias = 0.35,
        touching = false;
      for (const o of this.levs) {
        const self = o === l;
        if (Math.hypot(l.x - o.bx, l.y - o.by, l.z - o.bz) > o.br + hr * 3 + l.speed * 0.55) continue;
        const O = o.occ;
        for (let i = 0; i < o.occN; i++) {
          const k = i * 5;
          if (self && O[k + 4] < hr * 6) continue;
          const need = hr + O[k + 3];
          for (let q = 0; q < probes.length; q++) {
            const [ahead, f] = probes[q];
            const dx = l.x + l.dx * ahead - O[k],
              dy = l.y + l.dy * ahead - O[k + 1],
              dz = l.z + l.dz * ahead - O[k + 2];
            const d = Math.hypot(dx, dy, dz);
            const clear = d - need * f;
            if (q < 2 && !self) this.minClear = Math.min(this.minClear, clear);
            // predicted conflicts weigh less than real ones
            const weight = q < 2 ? -clear : -clear * 0.35;
            if (weight > worst && d > 1e-3) {
              worst = weight;
              wx = dx / d;
              wy = dy / d;
              wz = dz / d;
              bias = self || l.id > o.id ? 0.55 : -0.35;
              touching = q < 2;
            }
          }
        }
      }
      if (worst > 0) {
        if (touching) this.contacts++;
        l.nudge(wx, wy, wz, worst, dt, bias);
      }
    }
  }
}
