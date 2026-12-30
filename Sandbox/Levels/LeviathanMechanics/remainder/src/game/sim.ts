/**
 * The whole game state without any rendering or audio, so it can be run headless.
 */
import { clamp, Rng } from "../specimens/core/util";
import { FIXED_DT, type Settings } from "./config";
import { Driver, type Hazard } from "./driver";
import { Leviathan, makePackGenomes } from "./leviathan";
import { Pack, type Prey } from "./pack";
import { cliffFall, collapse, stepRubble } from "./rockfall";
import { MAX_DV, Vehicle, type Hit, type Input } from "./vehicle";
import { World, type Formation } from "./world";

/** seconds between a wreck and the player's new truck */
export const RESPAWN_DELAY = 1.4;
export const SHIELD_TIME = 3.5;

/** Permanent chasers plus this many for ambush, herd and trap duty (renderer limit: 10). */
const RESERVE = 6;
const COLORS = [0x6f3a2a, 0x3f5a68, 0x8d7b4a, 0x4e5a3a, 0x6a6560, 0x9b5a2c, 0x2f3b45, 0x7d2f2a, 0xa89e88, 0x55485a];

export type Cause = "crush" | "swallowed" | "wrecked";

export class Sim {
  readonly world: World;
  readonly levs: Leviathan[];
  readonly pack: Pack;
  readonly cars: Vehicle[];
  readonly player: Vehicle;
  readonly drivers: Driver[];
  private holders = new Map<number, { lev: Leviathan; id: number; t: number }>();
  private hazards: Hazard[] = [];
  private tick = 0;
  lastInput: Input = { throttle: 0, steer: 0, brake: false };
  private respawnT = 0;
  private fallCd = 8;
  private smashCd = 4;
  respawns = 0;
  unstuck = 0;
  private marks: number[] = [];
  private idle: number[] = [];
  stats = { collapse: 0, rockfall: 0 };

  onHit: (h: Hit, car: Vehicle) => void = () => {};
  onShatter: (car: Vehicle, cause: Cause) => void = () => {};
  onGrab: (car: Vehicle) => void = () => {};
  onRespawn: (car: Vehicle) => void = () => {};
  /** a formation came down / cliff rock let go / a rammer is charging */
  onCollapse: (f: Formation) => void = () => {};
  onRockfall: (x: number, z: number) => void = () => {};
  onCharge: (f: Formation) => void = () => {};

  constructor(
    readonly cfg: Settings,
    seed: string,
  ) {
    this.world = new World(cfg.biome, seed);
    const total = Math.min(10, cfg.pack + RESERVE);
    const genomes = makePackGenomes(cfg.species, total, cfg.lengthScale, seed);
    this.levs = genomes.map((g, i) => new Leviathan(i + 1, g));
    this.pack = new Pack(this.levs, this.world, seed, cfg);

    const rng = new Rng(seed + "/grid");
    const n = Math.max(1, cfg.racers);
    const me = Math.min(n - 1, 9);
    this.cars = [];
    for (let i = 0; i < n; i++) {
      const car = new Vehicle(i, i === me, i === me ? 0xd8cfae : COLORS[rng.int(0, COLORS.length - 1)]);
      const row = Math.floor(i / 4),
        col = i % 4;
      const z = 40 - row * 11 - rng.range(0, 3);
      car.reset(this.world.cx(z) + (col - 1.5) * 9 + rng.range(-1.5, 1.5), z, this.world);
      this.cars.push(car);
    }
    this.player = this.cars[me];
    this.drivers = this.cars.map((c) => new Driver(`${seed}/drv/${c.id}`, c));
    for (const d of this.drivers) d.reset(this.world);
    this.marks = this.cars.map((c) => c.z);
    this.idle = this.cars.map(() => 0);
    this.pack.spawn(this.cars);
    this.pack.onCatch = (l, prey, kind) => this.caught(l, prey, kind);
    this.pack.onRam = (l, f) => this.bringDown(f, l);
    this.pack.onCharge = (f) => this.onCharge(f);
  }

  private caught(l: Leviathan, prey: Prey, kind: "grab" | "crush") {
    const car = this.cars[prey.id];
    if (!car.alive || car.held || car.shield > 0) return;
    if (kind === "crush") return this.destroy(car, "crush");
    car.held = true;
    this.holders.set(car.id, { lev: l, id: l.id, t: 0 });
    this.onGrab(car);
  }

  private destroy(car: Vehicle, cause: Cause) {
    if (car.player) this.respawnT = RESPAWN_DELAY;
    car.alive = false;
    car.held = false;
    this.holders.delete(car.id);
    this.onShatter(car, cause);
  }

  private bringDown(f: Formation, l: Leviathan) {
    if (!collapse(this.world, f, l.x, l.z, l.dx, l.dz)) return;
    this.stats.collapse++;
    this.onCollapse(f);
  }

  /** Put the player back on the road where they were lost, clear of rock and mouths. */
  respawnPlayer() {
    this.place(this.player);
    this.player.shield = SHIELD_TIME;
    this.respawns++;
    this.onRespawn(this.player);
  }

  /** AI trucks that get wedged are lifted back onto the road. */
  private unstick(human: boolean) {
    for (const c of this.cars) {
      if (!c.alive || c.held || (c.player && human) || c.z - this.marks[c.id] > 14) {
        this.marks[c.id] = c.z;
        this.idle[c.id] = 0;
        continue;
      }
      if (++this.idle[c.id] < 6) continue;
      this.place(c);
      c.shield = 1.5;
      this.marks[c.id] = c.z;
      this.idle[c.id] = 0;
      this.unstuck++;
    }
  }

  private place(car: Vehicle) {
    const w = this.world;
    if (car.held) this.holders.delete(car.id);
    let z = car.safeZ;
    // never on the steep part of the bridge ramp or halfway across it
    const s = w.sectionAt(z);
    if (s.kind === "flyover" && z > s.z0 + 90 && z < s.z0 + s.len - 90) z = s.z0 + 90;
    const clear = (x: number, zz: number) => {
      for (const p of w.rubble) if (Math.hypot(p.x - x, p.z - zz) < p.r + 4) return false;
      for (const f of w.formationsBetween(zz - 25, zz + 25)) for (const c of f.colliders) if (Math.hypot(c.x - x, c.z - zz) < c.r + 3.5) return false;
      for (const h of this.hazards) if (Math.hypot(h.x - x, h.z - zz) < h.r + 6) return false;
      for (const o of this.cars) if (o !== car && o.alive && Math.hypot(o.x - x, o.z - zz) < 7) return false;
      return true;
    };
    const u = car.x - w.cx(car.z);
    const i = w.pathIndex(u, z);
    let spot: [number, number, number] | null = null;
    for (let back = 0; back < 40 && !spot; back += 7) {
      const zz = z - back;
      const P = w.paths(zz);
      const road = P[Math.min(i, P.length - 1)];
      for (const k of [0, 0.35, -0.35, 0.65, -0.65]) {
        const x = w.cx(zz) + road.off + road.w * k;
        if (clear(x, zz)) {
          spot = [x, zz, road.lift];
          break;
        }
      }
    }
    if (!spot) {
      const road = w.paths(z)[Math.min(i, w.paths(z).length - 1)];
      spot = [w.cx(z) + road.off, z, road.lift];
    }
    car.alive = true;
    car.reset(spot[0], spot[1], w, spot[2]);
    car.boost = Math.max(car.boost, 0.5);
    // drop the props it would have appeared inside
    for (const p of w.propsAround(car.z, 8, 8)) if (Math.hypot(p.x - car.x, p.z - car.z) < p.r + 4) w.smashed.add(p.id);
    this.drivers[car.id].reset(w);
  }

  /** Arches struck by a passing body shatter; heads ploughing into a cliff shake rock loose. */
  private destruction(dt: number) {
    const w = this.world;
    this.smashCd -= dt;
    this.fallCd -= dt;
    stepRubble(w, dt, this.player.z - 160);
    if (this.tick % 4) return;
    const pz = this.player.z;
    if (this.smashCd <= 0) {
      for (const f of w.formationsBetween(pz - 40, pz + 190)) {
        if (!f.breakable || w.broken.has(f.id)) continue;
        const hit = this.pack.live.find((l) => {
          if (Math.hypot(l.bx - f.x, l.bz - f.z) > l.br + f.reach) return false;
          const O = l.occ;
          for (let i = 0; i < l.occN; i += 2) {
            const k = i * 5;
            if (Math.hypot(O[k] - f.x, O[k + 2] - f.z) > f.reach + O[k + 3]) continue;
            for (const o of f.rocks) {
              const need = O[k + 3] * 0.8 + o.sy;
              if ((O[k] - o.x) ** 2 + (O[k + 1] - o.y) ** 2 + (O[k + 2] - o.z) ** 2 < need * need && o.y - w.floor(o.x, o.z) > 2) return true;
            }
          }
          return false;
        });
        if (hit) {
          this.bringDown(f, hit);
          this.smashCd = 3.5;
          break;
        }
      }
    }
    if (this.fallCd > 0) return;
    for (const l of this.pack.live) {
      const dz = l.z - pz;
      if (dz < 15 || dz > 130 || l.y < w.floor(l.x, l.z) - 6) continue;
      const u = l.x - w.cx(l.z);
      const i = w.pathIndex(u, l.z);
      const road = w.paths(l.z)[i];
      const rel = u - road.off;
      if (Math.abs(rel) < road.w - 1 || Math.abs(rel) > road.w + 14 || road.lift > 0.2) continue;
      // loose rock comes off the wall just ahead of the field
      const z = Math.max(l.z, pz + 55);
      const ahead = w.paths(z)[Math.min(i, w.paths(z).length - 1)];
      const side = Math.sign(rel);
      const x = w.cx(z) + ahead.off + side * (ahead.w + 3);
      if (w.tunnelAt(x, z)) continue;
      cliffFall(w, x, z, -side, Math.min(13, ahead.w * 0.85));
      this.stats.rockfall++;
      this.fallCd = 7;
      this.onRockfall(x, z);
      break;
    }
  }

  /** Carried in the jaws until the head has taken it underground. */
  private drag(car: Vehicle, dt: number) {
    const h = this.holders.get(car.id)!;
    const l = h.lev;
    h.t += dt;
    if (!l.active || l.id !== h.id) return this.destroy(car, "swallowed");
    const r = l.headRadius;
    car.x = l.x + l.dx * r * 0.95;
    car.y = l.y + l.dy * r * 0.95 - 0.6;
    car.z = l.z + l.dz * r * 0.95;
    car.vx = l.dx * l.speed;
    car.vz = l.dz * l.speed;
    car.yaw = l.yaw + 1.2;
    car.pitch = clamp(-l.pitch, -0.9, 0.9);
    car.roll = Math.sin(h.t * 9) * 0.25 + l.roll;
    const ground = this.world.base(car.x, car.z);
    if ((car.y < ground - 0.4 && h.t > 0.4) || h.t > 2.2) {
      car.y = Math.max(car.y, ground + 0.4);
      this.destroy(car, "swallowed");
    }
  }

  private gatherHazards() {
    const out = this.hazards;
    out.length = 0;
    const w = this.world;
    for (const l of this.pack.live) {
      const O = l.occ;
      for (let i = 0; i < l.occN; i++) {
        const k = i * 5;
        const x = O[k],
          y = O[k + 1],
          z = O[k + 2],
          r = O[k + 3];
        const h = y - w.floor(x, z);
        if (h - r < 2.6 && h + r > 0.2) out.push({ x, z, r });
      }
      // drivers see an open mouth coming and swerve out of its path
      if (l.biting) for (const t of [0.15, 0.4]) out.push({ x: l.x + l.dx * l.speed * t, z: l.z + l.dz * l.speed * t, r: l.headRadius + 1 });
    }
  }

  /** Momentum exchange between vehicles, clamped like every other impact. */
  private bump() {
    const cars = this.cars;
    for (let i = 0; i < cars.length; i++) {
      const a = cars[i];
      if (!a.alive || a.held) continue;
      for (let j = i + 1; j < cars.length; j++) {
        const b = cars[j];
        if (!b.alive || b.held || Math.abs(a.z - b.z) > 7 || Math.abs(a.x - b.x) > 7) continue;
        // two circles each: nose and tail
        for (const sa of [-1.5, 1.5])
          for (const sb of [-1.5, 1.5]) {
            const dx = a.x + Math.sin(a.yaw) * sa - b.x - Math.sin(b.yaw) * sb,
              dz = a.z + Math.cos(a.yaw) * sa - b.z - Math.cos(b.yaw) * sb;
            const d = Math.hypot(dx, dz);
            if (d >= 2.8 || d < 1e-3) continue;
            const nx = dx / d,
              nz = dz / d;
            const rv = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
            const push = (2.8 - d) * 0.25;
            a.x += nx * push;
            a.z += nz * push;
            b.x -= nx * push;
            b.z -= nz * push;
            if (rv < 0) {
              const dv = Math.min(MAX_DV, -rv * 0.6);
              a.vx += nx * dv;
              a.vz += nz * dv;
              b.vx -= nx * dv;
              b.vz -= nz * dv;
            }
          }
      }
    }
  }

  /** input: the human's controls, or null to let the autopilot drive the player's truck. */
  step(input: Input | null) {
    const dt = FIXED_DT;
    if (this.tick++ % 3 === 0) this.gatherHazards();
    for (const car of this.cars) {
      if (!car.alive) continue;
      if (car.held) {
        this.drag(car, dt);
        continue;
      }
      const i = car.player && input ? input : this.drivers[car.id].drive(dt, this.world, this.hazards, this.cars, this.pack.block);
      if (car.player) this.lastInput = i;
      car.update(dt, i, this.world, this.pack.live, car.player && this.cfg.invulnerable, (h) => this.onHit(h, car));
      if (car.integrity <= 0) this.destroy(car, "wrecked");
    }
    this.bump();
    this.pack.update(dt);
    this.destruction(dt);
    if (this.tick % 60 === 0) this.unstick(input !== null);
    if (!this.player.alive) {
      this.respawnT -= dt;
      if (this.respawnT <= 0) this.respawnPlayer();
    }
  }

  get remaining() {
    let n = 0;
    for (const c of this.cars) if (c.alive) n++;
    return n;
  }
  /** 1 = leading. */
  get position() {
    let n = 1;
    for (const c of this.cars) if (c.alive && c !== this.player && c.z > this.player.z) n++;
    return n;
  }
}
