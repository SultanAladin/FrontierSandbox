/**
 * The whole game state without any rendering or audio, so it can be run headless.
 */
import { clamp, Rng } from "../specimens/core/util";
import { FIXED_DT, type Settings } from "./config";
import { Driver, type Hazard } from "./driver";
import { Leviathan, makePackGenomes } from "./leviathan";
import { Pack, type Prey } from "./pack";
import { MAX_DV, Vehicle, type Hit, type Input } from "./vehicle";
import { World } from "./world";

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

  onHit: (h: Hit, car: Vehicle) => void = () => {};
  onShatter: (car: Vehicle, cause: Cause) => void = () => {};
  onGrab: (car: Vehicle) => void = () => {};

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
    for (const d of this.drivers) d.reset();
    this.pack.spawn(this.cars);
    this.pack.onCatch = (l, prey, kind) => this.caught(l, prey, kind);
  }

  private caught(l: Leviathan, prey: Prey, kind: "grab" | "crush") {
    const car = this.cars[prey.id];
    if (!car.alive || car.held) return;
    if (kind === "crush") return this.destroy(car, "crush");
    car.held = true;
    this.holders.set(car.id, { lev: l, id: l.id, t: 0 });
    this.onGrab(car);
  }

  private destroy(car: Vehicle, cause: Cause) {
    car.alive = false;
    car.held = false;
    this.holders.delete(car.id);
    this.onShatter(car, cause);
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
