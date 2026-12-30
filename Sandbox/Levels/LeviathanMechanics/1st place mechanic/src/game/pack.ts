/**
 * Pack director and leviathan brains. Everything here is automatic: the player never picks an attack.
 *
 *  hunt   patterned chase (zig-zag, spiral, double helix) with curvature-limited lunges
 *  ambush lurk beside a rock stack / under the road ahead, then leap on the race leader
 *  herd   snake across one branch of a Y fork so the field has to take the other
 *  trap   circle a bowl on nested rings just under the surface, erupt, and close the ring
 *
 * Interpenetration argument: bodies replay their head's trail exactly, so a segment can only
 * end up inside another body if a head first entered occupied space. Keeping every HEAD clear
 * of every body (own included) therefore keeps the whole spines clear.
 *
 * Fairness argument: non-attacking bodies never run low through the "open lane" (they arch over
 * it), so there is always a way through; walls only close on purpose (forks, trap rings).
 */
import { clamp, damp, lerp, Noise, Rng, smooth, TAU, wrapA } from "../specimens/core/util";
import type { Formation, Settings } from "./config";
import { Leviathan, MIN_FORWARD, type Command, type Mode } from "./leviathan";
import type { Structure } from "./geology";
import type { Fork, World } from "./world";

export interface Prey {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  alive: boolean;
  /** already in somebody's jaws */
  held: boolean;
  player: boolean;
  /** respawn protection */
  ghost: number;
}

export interface Ring {
  x: number;
  z: number;
  r: number;
}
export interface Ray {
  pts: number[];
  chosen: boolean;
}
export interface Block {
  id: number;
  z0: number;
  z1: number;
  /** index of the blocked path */
  path: number;
}
interface Trap {
  id: number;
  x: number;
  z: number;
  r0: number;
  shrink: number;
  sprung: boolean;
  t: number;
  age: number;
  members: Leviathan[];
  finished: boolean;
}

const CANDIDATES: [number, number][] = [
  [0, 0], [0.6, 0], [-0.6, 0], [0, 0.55], [0, -0.55], [0.6, 0.5], [-0.6, 0.5], [0.7, -0.45], [-0.7, -0.45], [1.4, 0], [-1.4, 0], [0, 1.2], [0, -1.2], [1.4, 0.8], [-1.4, 0.8],
];
const PATTERNS: Formation[] = ["zigzag", "spiral", "helix"];
const LUNGE_TIME = 1.6;
/** seconds at the start of a run before any mouth can catch a vehicle */
export const GRACE = 12;
/** the player cannot be caught before this many seconds */
export const PLAYER_GRACE = 25;

export class Pack {
  tactic: Formation = "zigzag";
  time = 0;
  private tick = 0;
  private noise: Noise;
  private rng: Rng;
  private nextId: number;
  private ambushCd = 6;
  private ambushCount = 0;
  private lastFork = -1;
  private lastTrap = -1;
  private retargetT = 0;
  private tacticT = 0;
  block: Block | null = null;
  private fork: Fork | null = null;
  trap: Trap | null = null;
  /** active leviathans (the rest wait, dormant and undrawn) */
  live: Leviathan[] = [];
  private prey: Prey[] = [];
  /** after a catch the pack needs a moment before the next one, so a field thins out instead of vanishing */
  private sated = 0;
  private alive: Prey[] = [];
  private leader!: Prey;
  private player!: Prey;
  rings: Ring[] = [];
  rays = new Map<number, Ray[]>();
  minClear = 99;
  contacts = 0;
  stats = { ambush: 0, leap: 0, trap: 0, spring: 0, herd: 0, grab: 0, crush: 0, lunge: 0, ram: 0 };
  private ramCd = 4;
  private lastRam = -1;

  /** no catches for a while (after the player respawns) */
  mercy(seconds: number) {
    this.sated = Math.max(this.sated, this.time + seconds);
  }
  get leadZ() {
    return this.leader.z;
  }

  onLunge: (l: Leviathan) => void = () => {};
  onCatch: (l: Leviathan, prey: Prey, kind: "grab" | "crush") => void = () => {};
  /** the ring erupts */
  onSpring: (x: number, z: number) => void = () => {};

  constructor(
    readonly levs: Leviathan[],
    private world: World,
    seed: string,
    private cfg: Settings,
  ) {
    this.rng = new Rng(seed + "/pack");
    this.noise = new Noise(this.rng.fork("n"));
    this.nextId = levs.reduce((m, l) => Math.max(m, l.id), 0) + 1;
  }

  spawn(prey: Prey[]) {
    this.prey = prey;
    this.refreshPrey();
    const n = Math.min(this.cfg.pack, this.levs.length);
    const rear = Math.min(...prey.map((p) => p.z));
    for (let i = 0; i < n; i++) {
      const l = this.levs[i];
      const z = rear - 50 - i * 28;
      const x = this.world.cx(z) + (i - (n - 1) / 2) * 20;
      this.activate(l, "hunt");
      l.place(x, this.world.floor(x, z) - l.genome.R * 2.2 - i * 2, z, 0);
      l.slot = i;
      l.speed = 26;
      l.recover = 5 + i * 3;
    }
    this.retarget();
  }

  // ------------------------------------------------------------------ pool
  private activate(l: Leviathan, mode: Mode) {
    l.active = true;
    l.id = this.nextId++; // a fresh id gives the renderer a fresh rig (no smoothing across a relocation)
    this.setMode(l, mode);
    l.lunge = 0;
    l.biting = false;
    l.recover = 2;
    l.job = -1;
    l.gape = 0.06;
    l.reach = 0;
    l.clench = 0;
    this.relist();
  }
  private deactivate(l: Leviathan) {
    l.active = false;
    l.occN = 0;
    l.biting = false;
    this.rays.delete(l.id);
    this.relist();
  }
  private relist() {
    this.live = this.levs.filter((l) => l.active);
  }
  setMode(l: Leviathan, mode: Mode) {
    l.mode = mode;
    l.modeT = 0;
    if (mode !== "strike" && mode !== "hunt" && mode !== "herd") l.biting = false;
  }

  /** True when nothing of the body can be seen, so it may be moved elsewhere. */
  private hidden(l: Leviathan) {
    if (l.bz + l.br < this.player.z - 110) return true;
    const O = l.occ;
    for (let i = 0; i < l.occN; i++) {
      const k = i * 5;
      if (O[k + 1] + O[k + 3] > this.world.floor(O[k], O[k + 2]) - 0.5) return false;
    }
    return true;
  }
  /** Take up to n leviathans that can be repositioned without anyone seeing them vanish. */
  private acquire(n: number) {
    const out: Leviathan[] = this.levs.filter((l) => !l.active).slice(0, n);
    if (out.length < n) {
      const spare = this.live
        .filter((l) => (l.mode === "sink" || l.mode === "hunt") && l.lunge === 0 && l.z < this.player.z - 90 && this.hidden(l))
        .sort((a, b) => a.z - b.z);
      for (const l of spare) if (out.length < n) out.push(l);
    }
    return out;
  }
  private count(...m: Mode[]) {
    let n = 0;
    for (const l of this.live) if (m.includes(l.mode)) n++;
    return n;
  }

  private refreshPrey() {
    this.alive = this.prey.filter((p) => p.alive && !p.held);
    this.player = this.prey.find((p) => p.player) ?? this.prey[0];
    let lead = this.alive[0] ?? this.player;
    for (const p of this.alive) if (p.z > lead.z) lead = p;
    this.leader = lead;
  }
  private preyById(id: number) {
    const p = this.prey[id];
    return p && p.alive && !p.held ? p : this.leader;
  }
  private retarget() {
    for (const l of this.live) {
      if (l.mode !== "hunt") continue;
      const m = l.slot % 3;
      if (m === 0) l.prey = this.leader.id;
      else if (m === 1 && this.player.alive && this.rng.chance(0.4)) l.prey = this.player.id;
      else if (this.alive.length) l.prey = this.alive[this.rng.int(0, this.alive.length - 1)].id;
    }
  }

  // ------------------------------------------------------------------ director
  private direct(dt: number) {
    const w = this.world;
    // The set pieces follow the race leader, unless the player is so far back they'd never see them.
    const focus = this.leader.z - this.player.z > 170 && this.player.alive ? this.player : this.leader;

    this.tacticT += dt;
    if (this.tacticT > 17) {
      this.tacticT = 0;
      this.tactic = PATTERNS[(PATTERNS.indexOf(this.tactic) + 1 + (this.rng.chance(0.35) ? 1 : 0)) % PATTERNS.length];
    }
    this.retargetT -= dt;
    if (this.retargetT <= 0) {
      this.retargetT = 7;
      this.retarget();
    }
    if (this.block && focus.z > this.block.z1 + 30) this.block = null;
    this.updateTrap(dt, focus);
    if (this.time < 5) return;

    // --- rammers: one erupts through a standing arch just ahead of the field
    this.ramCd -= dt;
    if (this.ramCd <= 0) {
      const ref = this.player.alive && Math.abs(this.leader.z - this.player.z) < 160 ? this.player : focus;
      const speed = Math.max(16, ref.vz);
      const a = w.geo.archBetween(ref.z + speed * 2, ref.z + speed * 2 + 40);
      if (a && a.id !== this.lastRam) {
        const [l] = this.acquire(1);
        if (l) {
          this.spawnRam(l, a);
          this.ramCd = this.rng.range(7, 13);
        }
      }
    }

    // --- forks: put a body across one branch before the field arrives
    const f = w.nextFork(focus.z);
    const df = f ? f.z0 - focus.z : 1e9;
    if (f && !this.block && f.id !== this.lastFork && df < 250 && df > 85) {
      const [l] = this.acquire(1);
      if (l) this.spawnHerder(l, f, focus);
    }

    // --- bowls: lay the ring well ahead so it is already turning when the field gets there
    const b = w.nextBowl(focus.z);
    const db = b.z - focus.z;
    if (!this.trap && b.id !== this.lastTrap && db < 340 && db > 120) this.spawnTrap(b.id, b.z);

    // --- ambushers: the further the field pulls ahead of the chasers, the more wait in front
    let chaserZ = -Infinity;
    for (const l of this.live) if (l.mode === "hunt") chaserZ = Math.max(chaserZ, l.z);
    const lag = focus.z - chaserZ;
    this.ambushCd -= dt * (lag > 45 ? 1.8 : 1);
    const attackers = this.count("lurk", "leap", "strike");
    const busy = this.trap && Math.abs(this.trap.z - focus.z) < 110;
    if (this.ambushCd <= 0 && !busy && attackers < (lag > 90 ? 3 : 2)) {
      const [l] = this.acquire(1);
      if (l) {
        this.spawnAmbush(l, focus);
        this.ambushCd = this.rng.range(5, 8.5);
      } else this.ambushCd = 1;
    }

    // --- keep the chase pack topped up from behind
    if (this.count("hunt") < this.cfg.pack && this.tick % 45 === 0) {
      const [l] = this.levs.filter((o) => !o.active);
      if (l && this.levs.filter((o) => !o.active).length > 3) {
        const z = this.player.z - this.rng.range(70, 110);
        const x = w.cx(z) + this.rng.range(-18, 18);
        this.activate(l, "hunt");
        l.place(x, w.floor(x, z) - this.cfg.hideThreshold - l.genome.R - 4, z, 0);
        l.slot = l.id % 4;
        l.speed = 44;
        l.prey = this.player.id;
      }
    }
  }

  private spawnRam(l: Leviathan, a: Structure) {
    const w = this.world;
    const dir = this.rng.sign();
    const x = a.x - dir * 34;
    this.activate(l, "ram");
    l.place(x, w.floor(x, a.z) - l.genome.R - 1.5, a.z, (dir * Math.PI) / 2);
    l.pitch = 0.45;
    l.side = dir;
    l.job = a.id;
    l.ax = a.x;
    l.az = a.z;
    l.speed = 30;
    this.ramArch.set(l.id, a);
    this.lastRam = a.id;
    this.stats.ram++;
    this.onLunge(l);
  }
  private ramArch = new Map<number, Structure>();

  /** Anything that hits a standing arch hard brings it down. */
  private smashArches() {
    const geo = this.world.geo;
    for (const l of this.live) {
      if (l.mode === "lurk" || l.mode === "trap") continue;
      if (l.z < this.leader.z - 80 && l.z < this.player.z - 40) continue;
      const a = geo.archBetween(l.z - 14, l.z + 14);
      if (!a || a.z > this.leader.z + 190) continue;
      let hit = geo.touches(a, l.x, l.y, l.z, l.headRadius);
      // bodies knock arches over too, but only now and then
      if (!hit && (this.tick + l.id) % 20 === 0 && this.rng.chance(0.12))
        for (let i = 1; i < l.occN && !hit; i += 2) {
          const k = i * 5;
          hit = geo.touches(a, l.occ[k], l.occ[k + 1], l.occ[k + 2], l.occ[k + 3]);
        }
      if (hit) geo.shatter(a, l.dx >= 0 ? 1 : -1);
    }
  }

  private spawnHerder(l: Leviathan, f: Fork, focus: Prey) {
    const w = this.world;
    const path = this.rng.int(0, f.n - 1);
    const z = Math.max(focus.z + 55, f.z0 - 45);
    const x = w.cx(z) + w.lane_(z, path).c;
    this.activate(l, "herd");
    l.place(x, w.floor(x, z) - l.genome.R - 2, z, 0);
    l.pitch = 0.3;
    l.side = path;
    l.job = f.id;
    l.speed = 18;
    this.fork = f;
    this.lastFork = f.id;
    this.block = { id: f.id, z0: f.z0, z1: f.z0 + f.len, path };
    this.stats.herd++;
  }

  private spawnAmbush(l: Leviathan, focus: Prey) {
    const w = this.world;
    // aim at first place; now and then at the player if they are right up there
    const target = this.player.alive && focus.z - this.player.z < 45 && this.rng.chance(0.25) ? this.player : focus;
    const rock = this.ambushCount++ % 2 === 0 ? w.pillarBetween(target.z + 140, target.z + 300) : null;
    const ar = Math.max(31, l.minRadius * 1.8);
    let ax: number, az: number, theta: number;
    if (rock) {
      ax = rock.x + rock.side * ar * 0.55;
      az = rock.z + 12;
      theta = rock.side > 0 ? Math.PI : 0;
    } else {
      az = target.z + this.rng.range(130, 190);
      ax = w.cx(az) + w.lane(this.rng.range(-14, 14), az, 6, this.rng.int(0, w.lanes(az).length - 1));
      theta = this.rng.range(0, TAU);
    }
    this.activate(l, "lurk");
    l.ax = ax;
    l.az = az;
    l.ar = ar;
    l.prey = target.id;
    l.speed = 21;
    const deep = this.cfg.hideThreshold + l.genome.R + 3;
    l.placeArc(ax, az, ar, theta, 1, (x, z) => w.floor(x, z) - deep);
    this.stats.ambush++;
  }

  private spawnTrap(id: number, z: number) {
    const w = this.world;
    const free = this.acquire(3);
    if (free.length < 2) return;
    this.lastTrap = id;
    const x = w.cx(z);
    const r0 = Math.min(55, w.width(z) - 7);
    const sep = 2 * Math.max(...free.map((l) => l.headRadius)) + 1.5;
    const members: Leviathan[] = [];
    let shrink = 40;
    free.forEach((l, k) => {
      const r = r0 - k * sep;
      if (r < l.minRadius * 1.25) return;
      this.activate(l, "trap");
      l.slot = k;
      l.job = id;
      l.ax = x;
      l.az = z;
      l.ar = r;
      l.speed = 22;
      const deep = this.cfg.hideThreshold + l.genome.R + 3;
      l.placeArc(x, z, r, (k * TAU) / free.length, 1, (px, pz) => w.floor(px, pz) - deep);
      shrink = Math.min(shrink, r - l.minRadius * 1.15);
      members.push(l);
    });
    if (!members.length) return;
    this.trap = { id, x, z, r0, shrink: Math.max(0, shrink), sprung: false, t: 0, age: 0, members, finished: false };
    this.stats.trap++;
  }

  private updateTrap(dt: number, focus: Prey) {
    this.rings.length = 0;
    const T = this.trap;
    if (!T) return;
    T.age += dt;
    T.members = T.members.filter((l) => l.active && l.job === T.id && (l.mode === "trap" || l.mode === "strike" || l.mode === "drag"));
    let inside = 0;
    for (const p of this.alive) if (Math.hypot(p.x - T.x, p.z - T.z) < T.r0 - 3) inside++;
    if (!T.sprung) {
      const playerIn = this.player.alive && Math.hypot(this.player.x - T.x, this.player.z - T.z) < T.r0 * 0.72;
      const enough = inside >= Math.min(5, this.alive.length) && inside > 0;
      // spring when a cluster is inside, the player is well in, or the front-runner reaches the middle
      if (playerIn || enough || (inside > 0 && focus.z > T.z - 12 && focus.z < T.z + T.r0)) {
        T.sprung = true;
        this.stats.spring++;
        this.onSpring(T.x, T.z);
      } else if (focus.z > T.z + T.r0 + 30 || T.age > 40) return this.endTrap();
    } else {
      T.t += dt;
      const s = smooth(2, 8.5, T.t);
      for (const l of T.members) if (l.mode === "trap") this.rings.push({ x: T.x, z: T.z, r: l.ar - T.shrink * s });
      // one head breaks from the wall to take whoever is still inside
      if (!T.finished && T.t > 4.5) {
        const l = T.members[T.members.length - 1];
        let best: Prey | null = null;
        for (const p of this.alive) if (Math.hypot(p.x - T.x, p.z - T.z) < T.r0 && (!best || p.player)) best = p;
        if (l && best) {
          T.finished = true;
          l.prey = best.id;
          l.lunge = 0;
          this.setMode(l, "strike");
          this.onLunge(l);
        }
      }
      if (T.t > 10.5 || (T.t > 4 && inside === 0 && focus.z > T.z + T.r0 + 15) || !T.members.length) this.endTrap();
      return;
    }
    for (const l of T.members) this.rings.push({ x: T.x, z: T.z, r: l.ar });
  }
  private endTrap() {
    for (const l of this.trap?.members ?? []) if (l.mode === "trap") this.setMode(l, "sink");
    this.trap = null;
  }

  // ------------------------------------------------------------------ patterns
  /** Lateral offset from corridor centre (u) and height above floor (h) at world distance s. */
  pattern(l: Leviathan, kind: Formation, s: number): [number, number] {
    const R = l.genome.R;
    const W = this.world.width(s);
    const n1 = this.noise.s(s / 130, l.slot * 7.3 + 1);
    const n2 = this.noise.s(s / 170, l.slot * 3.1 + 40);
    const n3 = this.noise.s(s / 95, l.slot * 5.7 + 80);
    const A = Math.max(7, Math.min(W - 9, 17)) * (1 + 0.3 * n1);
    const Rm = l.minRadius;
    const B = R * 3 + 4 + n3 * 2;
    if (kind === "spiral" || kind === "helix") {
      const lam = Math.max(kind === "helix" ? 110 : 100, TAU * Math.sqrt(Math.max(A, B) * Rm) * 1.12);
      // helix partners share a clock and sit half a turn apart, so one dives as the other breaches
      const off = kind === "helix" ? l.slot * Math.PI + Math.floor(l.slot / 2) * 1.2 : (l.slot / 3) * TAU + l.genome.phase;
      const phaseNoise = this.noise.s(s / 150, kind === "helix" ? 11 : 11 + l.slot) * 1.5;
      const ph = (TAU * s) / lam + off + phaseNoise;
      const amp = A * (1 + 0.15 * n2);
      return [amp * Math.cos(ph), R * 1.1 + B * Math.sin(ph)];
    }
    // zig-zag: flattened triangle wave with a ballistic breach on every diagonal
    const lam = Math.max(135, TAU * Math.sqrt(A * Rm) * 1.3);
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

  /** Lateral centre of the lane that must stay passable at z. */
  openLane(z: number, ref = 0) {
    const w = this.world;
    const lanes = w.lanes(z);
    let i = 0,
      bd = 1e9;
    for (let k = 0; k < lanes.length; k++) {
      if (lanes.length > 1 && this.block && this.block.path === k && z < this.block.z1 + 10) continue;
      const d = Math.abs(lanes[k].c - ref);
      if (d < bd) {
        bd = d;
        i = k;
      }
    }
    return lanes[i].c + this.noise.s(z / 260, 200) * lanes[i].hw * 0.4;
  }

  // ------------------------------------------------------------------ update
  update(dt: number) {
    this.time += dt;
    this.tick++;
    this.refreshPrey();
    this.direct(dt);
    for (const l of this.live) l.sampleBody();
    // snapshot: brains may retire bodies while we iterate
    for (const l of this.live.slice()) {
      const cmd = this.think(l, dt);
      if (!l.active) continue;
      l.dbgTarget = [cmd.tx, cmd.ty, cmd.tz];
      if ((this.tick + l.id) % 3 === 0) this.plan(l, cmd);
      if (l.mode === "strike" || l.mode === "ram") {
        l.avoidYaw *= 0.5;
        l.avoidPitch *= 0.5;
      }
      if (l.yielding) {
        cmd.speed = Math.max(MIN_FORWARD + 2, cmd.speed * 0.6);
        cmd.accel = 12;
      }
      l.step(dt, cmd);
    }
    this.constrain(dt);
    for (const l of this.live) l.commit();
    this.smashArches();
    this.attack();
  }

  /** Orbit (ax, az) at radius r, counter-clockwise. */
  private orbit(l: Leviathan, r: number): [number, number, number] {
    const a = Math.atan2(l.z - l.az, l.x - l.ax);
    const d = Math.hypot(l.x - l.ax, l.z - l.az);
    const look = Math.max(11, l.minRadius * 0.9);
    const aim = a + clamp(look / r, 0.2, 0.9);
    const ar = r + clamp(r - d, -5, 5) * 0.9;
    return [l.ax + Math.cos(aim) * ar, l.az + Math.sin(aim) * ar, aim];
  }

  private think(l: Leviathan, dt: number): Command {
    const w = this.world;
    const R = l.genome.R;
    const deep = this.cfg.hideThreshold + R + 3;
    const look = Math.max(13, l.minRadius * 1.15);
    const surfaceMax = 36 + (l.sp.speed[0] - 16) * 0.5 + (l.genome.speed - 1) * 8;
    l.modeT += dt;
    l.lunge = Math.max(0, l.lunge - dt);
    if (l.lunge === 0) l.recover = Math.max(0, l.recover - dt);

    let p = this.preyById(l.prey);
    let toCar = Math.hypot(p.x - l.x, p.y - l.y, p.z - l.z);
    let out: Command;

    switch (l.mode) {
      case "trap": {
        const T = this.trap;
        if (!T || l.job !== T.id) {
          this.setMode(l, "sink");
          return this.think(l, 0);
        }
        const s = T.sprung ? smooth(2, 8.5, T.t) : 0;
        const r = l.ar - T.shrink * s;
        const [tx, tz, aim] = this.orbit(l, r);
        let h: number;
        if (!T.sprung) {
          // silent while the field is far off, then just under the skin: the ring churns visibly
          h = T.z - this.leader.z < 210 ? -(R + 0.7) + Math.sin(aim * 5 + l.slot) * 0.5 : -deep;
        } else if (T.t < 1.7) h = R * 3 + 6;
        else {
          // the closed wall, with two arches that wheel round the ring: drive under them
          const window = Math.cos(2 * aim - T.t * 0.45 + l.slot * 0.35);
          h = window > 0.5 ? R * 2 + 5.5 : R * 0.45;
        }
        out = { tx, ty: w.floor(tx, tz) + h, tz, speed: T.sprung ? clamp(r * 0.62, 16, 32) : clamp(r * 0.45, 14, 25), accel: T.sprung ? 20 : 12, trackYaw: null };
        break;
      }
      case "ram": {
        const a = this.ramArch.get(l.id);
        if (!a) {
          this.setMode(l, "sink");
          return this.think(l, 0);
        }
        const floor = w.floor(a.x, a.z);
        const past = (l.x - a.x) * l.side;
        const tx = past < -5 ? a.x : a.x + l.side * 40;
        out = { tx, ty: past < -5 ? floor + 12.5 : floor - deep, tz: a.z, speed: 38, accel: 24, trackYaw: null };
        // the blow lands even if the head passes a metre wide of the stone
        if (!a.broken && (past > -6 || l.modeT > 1.7)) this.world.geo.shatter(a, l.side);
        if (past > 24 || l.modeT > 3.2) {
          this.ramArch.delete(l.id);
          this.setMode(l, "sink");
        }
        break;
      }
      case "lurk": {
        const ahead = l.az - p.z;
        const [tx, tz] = this.orbit(l, l.ar);
        const h = ahead < 150 ? -(R + 0.6) : -deep;
        out = { tx, ty: w.floor(tx, tz) + h, tz, speed: 22, accel: 10, trackYaw: null };
        const eta = ahead / Math.max(14, p.vz);
        if (eta < 2.4 && ahead > -25 && toCar < 125 && l.modeT > 0.5) {
          this.setMode(l, "leap");
          this.stats.leap++;
          this.onLunge(l);
        } else if (ahead < -45 || l.modeT > 16) this.setMode(l, "sink");
        break;
      }
      case "leap": {
        const tau = clamp(toCar / 60, 0.2, 1.6);
        const px = p.x + p.vx * tau,
          pz = p.z + p.vz * tau;
        const mx = (l.x + px) / 2,
          mz = (l.z + pz) / 2;
        out = { tx: mx, ty: w.floor(mx, mz) + R * 2.5 + 8, tz: mz, speed: 46, accel: 24, trackYaw: null };
        if (l.modeT > 1.6 || toCar < 34 || (l.y > w.floor(l.x, l.z) + R * 1.2 && l.modeT > 0.35)) this.setMode(l, "strike");
        break;
      }
      case "strike": {
        const lead = clamp(toCar / 70, 0.05, 0.45);
        out = { tx: p.x + p.vx * lead, ty: p.y + 0.3, tz: p.z + p.vz * lead, speed: Math.min(48, Math.max(surfaceMax + 4, p.speed + 12)), accel: 22, trackYaw: null };
        l.biting = true;
        const facing = (l.dx * (p.x - l.x) + l.dz * (p.z - l.z)) / (toCar || 1);
        if (l.modeT > 2.8 || (facing < -0.1 && toCar > 16) || (l.modeT > 0.6 && l.y < w.floor(l.x, l.z) - R * 1.3)) {
          l.recover = 7;
          this.setMode(l, "sink");
        }
        break;
      }
      case "drag": {
        const tx = l.x + Math.sin(l.yaw) * 22,
          tz = l.z + Math.cos(l.yaw) * 22;
        out = { tx, ty: w.floor(tx, tz) - deep - 3, tz, speed: 25, accel: 12, trackYaw: null };
        if (l.modeT > 3) this.setMode(l, "sink");
        break;
      }
      case "sink": {
        const tz = l.z + 45;
        const tx = w.cx(tz) + clamp(l.x - w.cx(l.z), -20, 20);
        out = { tx, ty: w.floor(tx, tz) - deep - 2, tz, speed: 30, accel: 10, trackYaw: null };
        if (l.modeT > 3.5) {
          if (this.count("hunt") < this.cfg.pack && l.z < this.player.z + 40) {
            this.setMode(l, "hunt");
            l.slot = l.slot % 4;
            l.prey = this.leader.id;
          } else if (this.hidden(l)) this.deactivate(l);
        }
        break;
      }
      case "herd": {
        const f = this.fork;
        if (!f || f.id !== l.job) {
          this.setMode(l, "sink");
          return this.think(l, 0);
        }
        const tz = l.z + look;
        const lane = w.lane_(tz, l.side);
        const amp = Math.max(3, lane.hw - R - 1);
        const lam = Math.max(78, TAU * Math.sqrt(amp * l.minRadius) * 1.1);
        const u = lane.c + amp * Math.sin((TAU * (tz - f.z0)) / lam);
        const h = R * 0.5 + Math.sin(tz / 23 + l.genome.phase) * R * 0.3;
        const d = l.z - this.leader.z;
        const tx = w.cx(tz) + u;
        out = { tx, ty: w.floor(tx, tz) + h, tz, speed: d > 110 ? 10 : d > 45 ? 14.5 : d > -30 ? 19 : 26, accel: 9, trackYaw: null };
        if (l.z > f.z0 + f.len - 15 || l.modeT > 26) this.setMode(l, "sink");
        else {
          // anyone who forces the blocked branch gets snapped at
          for (const c of this.alive) {
            if (w.lanes(c.z).length < 2 || w.nearestLane(c.x, c.z) !== l.side) continue;
            const dist = Math.hypot(c.x - l.x, c.z - l.z);
            if (dist < 30 && (l.dx * (c.x - l.x) + l.dz * (c.z - l.z)) / (dist || 1) > 0.5 && l.lunge === 0 && l.recover === 0) {
              l.prey = c.id;
              l.lunge = LUNGE_TIME;
              l.recover = 6;
              this.stats.lunge++;
              this.onLunge(l);
              break;
            }
          }
        }
        break;
      }
      default: {
        // hunt
        const gap = l.z - p.z;
        const tz = l.z + look;
        const [u, h] = this.pattern(l, this.tactic, tz);
        const path = w.lanes(p.z).length > 1 ? w.nearestLane(p.x, p.z) : w.lanes(tz).length > 1 ? (l.slot + l.genome.segs) % w.lanes(tz).length : 0;
        const tx = w.cx(tz) + w.lane(u, tz, R + 3, path);
        const t = w.tangent(tz);
        let ty = w.floor(tx, tz) + h;
        const want = [18, -5, 34, 6][l.slot % 4];
        let speed = clamp(p.vz + (want - gap) * 0.5, MIN_FORWARD + 3, surfaceMax);
        let accel = 10;
        if (gap < -55) {
          // Left behind: go deep (no surface trace) and tunnel to catch up. No teleporting.
          ty = w.floor(tx, tz) - deep - l.slot * 2;
          speed = 50;
          accel = 17;
        }
        // well ahead of everyone: snake along slowly in front and let them come
        if (gap > 120) speed = 13;
        if (l.recover > 4) speed *= 0.94;
        out = { tx, ty, tz, speed, accel, trackYaw: Math.atan2(t[0], t[1]) };
        if (l.z < this.player.z - 190 && l.lunge === 0 && this.hidden(l)) {
          this.deactivate(l);
          return out;
        }
        const facing = (l.dx * (p.x - l.x) + l.dy * (p.y - l.y) + l.dz * (p.z - l.z)) / (toCar || 1);
        if (this.time > GRACE - 2 && l.lunge === 0 && l.recover === 0 && toCar > 8 && toCar < 40 && facing > 0.4 && l.y > w.floor(l.x, l.z) - R * 1.5 && this.live.filter((o) => o.lunge > 0).length < 2) {
          l.lunge = LUNGE_TIME;
          l.recover = 6 + this.rng.range(0, 4);
          this.stats.lunge++;
          this.onLunge(l);
        }
      }
    }

    // a mode switch may have changed the target
    p = this.preyById(l.prey);
    toCar = Math.hypot(p.x - l.x, p.y - l.y, p.z - l.z);

    // ---- committed lunge: short fixed lead, so a late swerve or brake beats it
    if (l.lunge > 0 && (l.mode === "hunt" || l.mode === "herd")) {
      out = { tx: p.x + p.vx * 0.28, ty: p.y + 0.6, tz: p.z + p.vz * 0.28, speed: Math.min(surfaceMax + 8, l.speed + 10), accel: 17, trackYaw: null };
      l.biting = true;
    } else if (l.mode === "hunt" || l.mode === "herd") l.biting = false;

    if ((l.mode === "hunt" && l.lunge === 0) || l.mode === "sink") this.keepLaneOpen(l, out);
    this.animate(l, toCar, p, dt);
    return out;
  }

  /** Low bodies never run along the open lane near vehicles: they arch over it instead. */
  private keepLaneOpen(l: Leviathan, c: Command) {
    const w = this.world;
    const R = l.genome.R;
    let near = false;
    for (const p of this.alive)
      if (p.z > l.z - 70 && p.z < l.z + 90) {
        near = true;
        break;
      }
    if (!near) return;
    const half = 8.5 + R * 0.6;
    const tu = c.tx - w.cx(c.tz),
      hu = l.x - w.cx(l.z);
    const blockedTarget = Math.abs(tu - this.openLane(c.tz, tu)) < half;
    const blockedHead = Math.abs(hu - this.openLane(l.z, hu)) < half;
    if (!blockedTarget && !blockedHead) return;
    const h = c.ty - w.floor(c.tx, c.tz);
    const arch = R * 2 + 5.5;
    if (h > -R * 0.8 && h < arch) c.ty += arch - h;
  }

  private animate(l: Leviathan, toCar: number, p: Prey, dt: number) {
    const striking = l.mode === "strike" || l.mode === "leap" || l.lunge > 0;
    const hold = l.mode === "drag";
    l.gape = damp(l.gape, hold ? 0.35 : striking ? 1 : l.above ? 0.28 : 0.06, hold ? 12 : 6, dt);
    l.reach = damp(l.reach, striking && toCar < 26 ? 1 : 0, 8, dt);
    l.threat = damp(l.threat, striking ? 1 : toCar < 60 ? 0.6 : 0.15, 3, dt);
    l.clench = hold ? 1 : damp(l.clench, 0, 3, dt);
    l.spin += dt * (2 + l.threat * 9);
    l.flare = damp(l.flare, striking ? 0.55 : 0, 3, dt);
    l.tuck = damp(l.tuck, l.above ? 0 : 1, 4, dt);
    l.gazeYaw = damp(l.gazeYaw, clamp(wrapA(Math.atan2(p.x - l.x, p.z - l.z) - l.yaw), -0.3, 0.3) * (toCar < 55 ? 1 : 0), 3, dt);
  }

  /** Jaws versus vehicles. */
  private attack() {
    if (this.time < GRACE || this.time < this.sated) return;
    for (const l of this.live) {
      // the wind-up is visible and audible: no catch in the first moments of a lunge
      if (!l.biting || (l.lunge > 0 ? l.lunge > LUNGE_TIME - 0.45 : l.modeT < 0.3)) continue;
      const hr = l.headRadius;
      const mx = l.x + l.dx * hr * 0.8,
        my = l.y + l.dy * hr * 0.8,
        mz = l.z + l.dz * hr * 0.8;
      if (l.y < this.world.floor(l.x, l.z) - hr * 0.4) continue;
      for (const p of this.alive) {
        if (p.held || p.ghost > 0 || (p.player && (this.cfg.invulnerable || this.time < PLAYER_GRACE))) continue;
        const d = Math.hypot(mx - p.x, (my - p.y - 0.6) * 0.8, mz - p.z);
        if (d > hr * 0.6 + 1.5) continue;
        // coming down on top of it crushes; meeting it level picks it up
        const kind = l.dy < -0.34 ? "crush" : "grab";
        this.stats[kind]++;
        // the thinner the field, the longer between catches
        this.sated = this.time + this.rng.range(6, 9.5) * (1 + Math.max(0, this.prey.length - this.alive.length) / 9);
        l.biting = false;
        l.lunge = 0;
        l.recover = 9;
        this.setMode(l, kind === "grab" ? "drag" : "sink");
        this.onCatch(l, p, kind);
        break;
      }
    }
  }

  // ------------------------------------------------------------------ avoidance
  private clearanceCost(l: Leviathan, px: number, py: number, pz: number, t: number) {
    const hr = l.headRadius;
    let cost = 0;
    for (const o of this.live) {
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
      const pts = this.cfg.gizmos ? [x, y, z] : null;
      const step = 0.17;
      for (let s = 1; s <= 10 && cost < bestCost; s++) {
        yaw += clamp(wrapA(yawT + oy - yaw), -wMax * step, wMax * step);
        pitch += clamp(pitchT + op - pitch, -wMax * step, wMax * step);
        const d = l.speed * step;
        x += Math.sin(yaw) * Math.cos(pitch) * d;
        y += Math.sin(pitch) * d;
        z += Math.cos(yaw) * Math.cos(pitch) * d;
        pts?.push(x, y, z);
        cost += this.clearanceCost(l, x, y, z, s * step) * (1.7 - s * 0.11) * 4;
      }
      if (pts) trails.push(pts);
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
    l.yielding = bestCost > 0.7 && this.live.some((o) => o.id < l.id && Math.hypot(o.bx - l.x, o.by - l.y, o.bz - l.z) < o.br + 20);
    if (this.cfg.gizmos) this.rays.set(l.id, trails.map((pts, i) => ({ pts, chosen: i === best })));
  }

  /**
   * Last line of defence: heads may slide around occupied volume but never enter it.
   * Probes at the skull and jaws act on contact; two probes a fraction of a second ahead
   * start a bounded turn early enough that crossing courses resolve without a kink.
   */
  private constrain(dt: number) {
    this.minClear = 99;
    for (const l of this.live) {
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
      for (const o of this.live) {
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
