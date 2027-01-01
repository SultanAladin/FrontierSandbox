import * as THREE from "three";
import { clamp, rand, smooth, gust } from "./util";
import { buildCascades, CpuOcean, WakeSim } from "./waves";
import { GpuOcean, createWater } from "./ocean";
import { buildVariants, World, type Rock } from "./rocks";
import { Particles } from "./particles";
import { Pipeline } from "./renderer";
import { Vehicle, type Env } from "./vehicle";
import { Shark } from "./shark";
import { sharkGeometry } from "./models";
import { Sound } from "./audio";

export interface Hud {
  mode: "menu" | "race" | "shot";
  shot: number;
  speed: number;
  distance: number;
  best: number;
  health: number;
  place: number;
  alive: boolean;
  respawn: number;
  cause: string;
  threat: number; // metres to nearest shark
  breach: boolean;
  paused: boolean;
  fps: number;
  muted: boolean;
  standings: { name: string; gap: number; alive: boolean; you: boolean }[];
}

export class Game {
  private pipe: Pipeline;
  private cpu: CpuOcean;
  private gpu: GpuOcean;
  private wake = new WakeSim();
  private water: ReturnType<typeof createWater>;
  private world: World;
  private parts = new Particles();
  private vehicles: Vehicle[];
  private sharks: Shark[];
  private env: Env;
  sound = new Sound();
  keys = new Set<string>();
  mode: Hud["mode"] = "menu";
  shot = 0;
  paused = false;
  private time = 20;
  private gpuDt = 0.016;
  private raf = 0;
  private last = 0;
  private hudT = 0;
  private fps = 60;
  private camMode = 0;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private shake = 0;
  private calm = 0;
  private dirty = true;
  private renderScale = 1;
  private rocks: Rock[] = [];
  private cleanup: (() => void)[] = [];

  constructor(private canvas: HTMLCanvasElement, private quality: number, private onHud: (h: Hud) => void) {
    this.pipe = new Pipeline(canvas, quality);
    const cascades = buildCascades();
    this.cpu = new CpuOcean(cascades);
    this.gpu = new GpuOcean(this.pipe.renderer, cascades);
    const shared = this.pipe.shared;
    this.water = createWater(shared, quality);
    this.pipe.waterScene.add(this.water.mesh);
    this.world = new World(buildVariants(quality), shared);
    this.pipe.solid.add(this.world.group);
    this.pipe.addParticles(this.parts);

    this.vehicles = [
      new Vehicle("You", [0.55, 0.035, 0.012], [0.9, 0.42, 0.02], shared, 0.94),
      new Vehicle("Marlin", [0.012, 0.11, 0.42], [0.02, 0.55, 0.62], shared, 0.86),
      new Vehicle("Petrel", [0.75, 0.55, 0.02], [0.03, 0.035, 0.04], shared, 0.9),
      new Vehicle("Orca", [0.02, 0.022, 0.028], [0.42, 0.62, 0.05], shared, 0.83),
    ];
    this.vehicles.forEach((v) => this.pipe.solid.add(v.group));
    const geo = sharkGeometry();
    this.sharks = [11, 17, 27].map((l) => new Shark(l, geo, shared));
    this.sharks.forEach((s) => this.pipe.solid.add(s.mesh));

    this.env = {
      height: (x, z) => this.cpu.height(x, z, 2) + this.wake.height(x, z),
      waterVy: (x, z) => this.cpu.verticalVelocity(x, z),
      swell: (x, z) => this.cpu.height(x, z, 2),
      craft: this.vehicles,
      world: this.world,
      wake: this.wake,
      parts: this.parts,
    };

    const kd = (e: KeyboardEvent) => {
      if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      if (e.repeat) return;
      if (e.code === "Enter" && this.mode !== "race") this.start();
      if (e.code === "Escape" || e.code === "Digit0") this.menu();
      if (/^Digit[1-4]$/.test(e.code)) this.setShot(Number(e.code.slice(5)));
      if (e.code === "KeyC") this.camMode = (this.camMode + 1) % 3;
      if (e.code === "KeyP" && this.mode === "race") this.paused = !this.paused;
      if (e.code === "KeyM") this.sound.setMuted(!this.sound.muted);
      if (e.code === "KeyR" && this.mode === "race") this.player.kill("RESET");
    };
    const ku = (e: KeyboardEvent) => this.keys.delete(e.code);
    const blur = () => this.keys.clear();
    const rs = () => this.resize();
    addEventListener("keydown", kd);
    addEventListener("keyup", ku);
    addEventListener("blur", blur);
    addEventListener("resize", rs);
    this.cleanup.push(() => {
      removeEventListener("keydown", kd);
      removeEventListener("keyup", ku);
      removeEventListener("blur", blur);
      removeEventListener("resize", rs);
    });
    this.resize();
    this.reset();
  }

  private get player() {
    return this.vehicles[0];
  }

  resize() {
    const base = this.quality > 0 ? Math.min(devicePixelRatio, 1.25) : 0.75;
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    const k = Math.min(base * this.renderScale, Math.sqrt(2.6e6 / (w * h)));
    this.pipe.resize(Math.round(w * k), Math.round(h * k));
    this.dirty = true;
  }

  private reset() {
    this.parts.clear();
    this.wake.h.fill(0); this.wake.prev.fill(0); this.wake.foam.fill(0);
    this.world.update(0);
    this.wake.recenter(0, 0);
    this.cpu.update(this.time);
    const lanes = [0, -9, 9, -17];
    this.vehicles.forEach((v, i) => {
      v.lane = lanes[i];
      v.deaths = 0;
      v.place(lanes[i] * 0.9, i === 0 ? 0 : 4 + i * 2, this.env);
    });
    this.sharks.forEach((s, i) => {
      s.spawn(i === 1 ? 38 : -34 + i * 8, 30 + i * 45, this.env);
      s.cooldown = 7 + i * 6;
    });
    const p = this.player;
    this.camPos.set(p.pos.x + 3, 4, p.pos.z - 11);
    this.camLook.copy(p.pos);
    this.paused = false;
    this.shake = 0;
    this.calm = 0;
  }

  start() {
    this.sound.start();
    this.reset();
    this.mode = "race";
    this.shot = 0;
    this.canvas.focus();
  }

  menu() {
    if (this.mode === "shot") this.reset();
    this.mode = "menu";
    this.shot = 0;
    this.paused = false;
    this.pipe.hurt = 0;
  }

  toggleMute() {
    this.sound.setMuted(!this.sound.muted);
  }

  /* ---------------- simulation ---------------- */
  private simulate(dt: number) {
    this.time += dt;
    this.gpuDt += dt;
    this.cpu.update(this.time);
    const p = this.player;
    this.world.update(p.pos.z);
    this.wake.recenter(p.pos.x, p.pos.z + 25);

    const k = this.keys;
    if (this.mode === "race") {
      p.throttle = (k.has("KeyW") || k.has("ArrowUp") ? 1 : 0) - (k.has("KeyS") || k.has("ArrowDown") ? 1 : 0);
      const target = (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0) - (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0);
      p.steer += clamp(target - p.steer, -dt * 4.5, dt * 4.5);
      p.lean = (k.has("Space") ? 1 : 0) - (k.has("ShiftLeft") || k.has("ShiftRight") ? 1 : 0);
    } else if (this.mode === "menu") p.drive(dt, this.world);

    this.vehicles.forEach((v, i) => {
      if (i > 0) v.drive(dt, this.world);
      if (!v.alive) {
        v.throttle = 0;
        v.respawnT -= dt;
        if (v.respawnT <= 0) {
          // stranded craft are recovered further up the course so they don't return to the same dead end
          const z = v.cause === "STRANDED" ? v.pos.z + 45 : v.pos.z - 8;
          v.place(this.world.safeX(z), z, this.env, 6);
        }
      }
    });
    const SUB = Math.max(2, Math.ceil(dt * 220)); // hold ~240 Hz physics at any frame rate
    for (let s = 0; s < SUB; s++)
      for (const v of this.vehicles) {
        // distant rivals run at a reduced physics rate
        if (Math.abs(v.pos.z - p.pos.z) > 260) { if (s === 0) { v.step(dt / 2, this.env); v.step(dt / 2, this.env); v.collide(this.env); } continue; }
        v.step(dt / SUB, this.env);
        v.collide(this.env);
      }
    // craft-to-craft contact
    for (let i = 0; i < this.vehicles.length; i++)
      for (let j = i + 1; j < this.vehicles.length; j++) {
        const a = this.vehicles[i], b = this.vehicles[j];
        const d = a.pos.distanceTo(b.pos);
        if (d > 2.2 || d < 1e-3) continue;
        const n = a.pos.clone().sub(b.pos).divideScalar(d);
        const rv = a.vel.clone().sub(b.vel).dot(n);
        a.pos.addScaledVector(n, (2.2 - d) / 2);
        b.pos.addScaledVector(n, -(2.2 - d) / 2);
        if (rv < 0) {
          a.vel.addScaledVector(n, -rv * 0.65);
          b.vel.addScaledVector(n, rv * 0.65);
        }
      }
    for (const v of this.vehicles) {
      v.effects(dt, this.env, v.pos.distanceToSquared(this.pipe.camera.position) < 180 * 180);
      v.sync();
    }

    // one hunter at a time, with breathing room between ambushes
    const hunting = this.sharks.some((s) => s.state === "stalk" || s.state === "air");
    this.calm = hunting ? 9 : Math.max(0, this.calm - dt);
    const busy = hunting || this.calm > 0;
    this.sharks.forEach((s) => {
      const prev = s.state;
      if (s.update(dt, this.env, p, !busy && this.mode !== "shot")) {
        this.shake = 1;
        this.sound.burst(1.2, 260, 1.2);
      }
      const dist = s.pos.distanceTo(p.pos);
      if (prev === "stalk" && s.state === "air") {
        this.shake = Math.max(this.shake, clamp(1.3 - dist / 90, 0, 1));
        this.sound.burst(clamp(1.6 - dist / 80, 0, 1.4), 600, 2);
      }
      if (prev === "air" && s.state === "recover") {
        this.shake = Math.max(this.shake, clamp(1.1 - dist / 90, 0, 0.8));
        this.sound.burst(clamp(1.7 - dist / 80, 0, 1.6), 420, 2.6);
      }
    });

    this.ambient(dt);
    this.wake.step(dt);
    const env = this.env;
    this.parts.update(dt, (x, z) => this.cpu.height(x, z, 1) + env.wake.height(x, z), this.wake, this.pipe.camera.position);
  }

  /** Breaking crests and surf exploding against the cliffs. */
  private ambient(dt: number) {
    const cam = this.pipe.camera.position;
    this.pipe.camera.getWorldDirection(_d);
    const tries = Math.floor(dt * 1500 + Math.random());
    for (let i = 0; i < tries; i++) {
      const r = rand(8, 110), a = Math.atan2(_d.x, _d.z) + rand(-0.9, 0.9);
      const x = cam.x + Math.sin(a) * r, z = cam.z + Math.cos(a) * r;
      const h = this.cpu.height(x, z, 1);
      if (h < 0.68 / gust(1, x, z) || this.cpu.verticalVelocity(x, z) < 0.1) continue;
      for (let j = 0; j < 9; j++) this.parts.foam(x + rand(-1.2, 1.2), z + rand(-0.5, 0.5), rand(0.05, 0.15), rand(1.5, 4.5), 1, -2);
      this.wake.addFoam(x, z, 1.5, 0.22);
      for (let j = 0; j < 4; j++) this.parts.emit(x + rand(-1, 1), h, z + rand(-0.5, 0.5), rand(0, 3), rand(0.5, 2.5), rand(-4, -1), rand(0.03, 0.08), rand(0.4, 1.1), 1, 0.8);
    }
    for (const rk of this.world.near(cam.x + _d.x * 45, cam.z + _d.z * 45, 55, this.rocks)) {
      const sh = rk.v.shore, n = sh.length / 4;
      const count = Math.floor(dt * Math.min(n, 500) * 0.55 + Math.random());
      for (let i = 0; i < count; i++) {
        const j = Math.floor(Math.random() * n) * 4;
        const lx = sh[j] * rk.s, lz = sh[j + 1] * rk.s;
        const x = rk.x + lx * rk.cos + lz * rk.sin, z = rk.z - lx * rk.sin + lz * rk.cos;
        if ((x - cam.x) ** 2 + (z - cam.z) ** 2 > 140 * 140) continue;
        const nx = sh[j + 2] * rk.cos + sh[j + 3] * rk.sin, nz = -sh[j + 2] * rk.sin + sh[j + 3] * rk.cos;
        const h = this.cpu.height(x, z, 1), vy = this.cpu.verticalVelocity(x, z);
        this.parts.foam(x + nx * rand(0.2, 2), z + nz * rand(0.2, 2), rand(0.06, 0.2), rand(2, 6), nx * rand(0, 1.5), nz * rand(0, 1.5));
        this.wake.addFoam(x + nx, z + nz, 1.4, 0.055);
        if (vy > 0.28 && h > 0.12 && Math.random() < 0.16) {
          const power = 2 + vy * 5 + h * 3;
          for (let q = 0; q < 26; q++)
            this.parts.emit(x + nx * 0.6 + rand(-0.8, 0.8), h, z + nz * 0.6 + rand(-0.8, 0.8),
              nx * rand(-0.5, 2) + rand(-1, 1), rand(0.4, 1.3) * power, nz * rand(-0.5, 2) + rand(-1, 1),
              rand(0.04, 0.14), rand(0.8, 2), q < 17 ? 0 : 1, 0.7);
          this.parts.emit(x + nx, h + 0.5, z + nz, nx, power * 0.4, nz, rand(0.5, 1.1), 1.6, 2, 1);
        }
      }
    }
  }

  private updateCamera(dt: number) {
    const cam = this.pipe.camera, p = this.player;
    p.forward(_d);
    _d.y = 0;
    _d.normalize();
    const modes = [[8.2, 3.0, 62], [5.2, 1.7, 68], [17, 8.5, 56]];
    let [dist, h, fov] = modes[this.camMode];
    if (this.mode === "menu") {
      const a = Math.sin(this.time * 0.13) * 1.1;
      _d.applyAxisAngle(_up, a);
      dist = 12; h = 3.4;
    }
    fov += smooth(8, 30, p.speed) * 9;
    _t.copy(p.pos).addScaledVector(_d, -dist);
    _t.y = p.pos.y * 0.5 + h;
    const k = 1 - Math.exp(-dt * 6);
    // follow horizontal motion exactly, smooth only the offset
    this.camPos.addScaledVector(p.vel, p.alive ? dt : 0).lerp(_t, k);
    _t.copy(p.pos).addScaledVector(_d, 7);
    _t.y = p.pos.y * 0.6 + 1.0;
    this.camLook.addScaledVector(p.vel, p.alive ? dt : 0).lerp(_t, 1 - Math.exp(-dt * 9));
    const wd = this.world.distance(this.camPos.x, this.camPos.y, this.camPos.z);
    if (wd < 2) {
      this.world.gradient(this.camPos.x, this.camPos.y, this.camPos.z, _t);
      this.camPos.addScaledVector(_t, 2 - wd);
    }
    this.camPos.y = Math.max(this.camPos.y, this.env.height(this.camPos.x, this.camPos.z) + 0.9);
    cam.position.copy(this.camPos);
    this.shake *= Math.exp(-dt * 2.4);
    const s = this.shake * 0.35;
    cam.position.x += rand(-s, s);
    cam.position.y += rand(-s, s);
    cam.lookAt(this.camLook);
    cam.fov = fov;
    cam.updateProjectionMatrix();
  }

  /* ---------------- scripted proof shots ---------------- */
  setShot(n: number) {
    this.mode = "shot";
    this.shot = n;
    this.paused = false;
    this.time = 41;
    this.reset();
    const cam = this.pipe.camera;
    const [p, a, b] = this.vehicles;
    const showCraft = n !== 1;
    const hide = () => {
      this.vehicles.forEach((v) => (v.group.visible = showCraft));
      this.world.group.visible = n !== 1;
      this.sharks.forEach((s, i) => (s.mesh.visible = n === 4 ? i === 1 : n === 3 ? i === 0 : false));
    };
    const look = (fov: number, px: number, py: number, pz: number, tx: number, ty: number, tz: number) => {
      cam.fov = fov;
      cam.position.set(px, py, pz);
      cam.lookAt(tx, ty, tz);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
    };
    const warm = (steps: number, each: (i: number) => void) => {
      for (let i = 0; i < steps; i++) {
        each(i);
        this.simulate(1 / 60);
        if (steps - i <= 48 && i % 4 === 0) {
          this.gpu.update(this.time, this.gpuDt);
          this.gpuDt = 0;
        }
      }
    };
    const straight = (v: Vehicle, th: number) => {
      v.throttle = th;
      v.invuln = 1;
    };
    this.vehicles.forEach((v, i) => i > 0 && (v.pos.x += 400));
    this.sharks.forEach((s) => s.spawn(500, -200, this.env));

    if (n === 1) {
      look(60, 0, 74, -40, -85, 0, 165);
      this.world.group.visible = false;
      warm(90, () => straight(p, 0));
    } else if (n === 2) {
      p.place(channelSpot, -40, this.env, 18);
      const frameIt = () => {
        const f = p.forward(_d);
        look(50, p.pos.x + f.x * 6 - f.z * 7.2, 2.9, p.pos.z + f.z * 6 + f.x * 7.2, p.pos.x - f.x * 1.6, 0.5, p.pos.z - f.z * 1.6);
      };
      warm(150, () => {
        straight(p, 1);
        frameIt();
      });
      // ease into a turn and freeze with the hull seated and fast, spray sheets fully developed
      for (let i = 0; i < 220; i++) {
        straight(p, 1);
        p.steer = 0.22;
        frameIt();
        this.simulate(1 / 60);
        if (i % 6 === 0) {
          this.gpu.update(this.time, this.gpuDt);
          this.gpuDt = 0;
        }
        if (i > 20 && p.wetness > 0.7 && p.speed > 19) break;
      }
      frameIt();
    } else if (n === 3) {
      p.place(3, 40, this.env, 16);
      a.place(-9, 68, this.env, 16);
      b.place(10, 88, this.env, 16);
      this.sharks[0].spawn(-19, 66, this.env);
      look(62, 9, 4.6, 30, -2, 11, 130);
      warm(75, () => {
        [p, a, b].forEach((v) => straight(v, 0.75));
        this.sharks[0].cooldown = 99;
      });
    } else {
      p.place(channelSpot, 0, this.env, 17);
      const s = this.sharks[1];
      let fired = false;
      const dur = 1.2, tApex = Math.sqrt(2 * 9.81 * s.length * 0.5) / 9.81;
      const steps = Math.round((dur + tApex * 0.82) * 60);
      s.spawn(p.pos.x + 24, 14, this.env);
      look(55, p.pos.x - 16, 4, 14, p.pos.x + 4, 3, 36);
      warm(steps, () => {
        straight(p, 0.85);
        if (!fired) {
          s.attack(p, dur, 1, tApex * 0.85);
          fired = true;
        }
        s.cooldown = 99;
        const m = s.breach;
        const cx = (p.pos.x + m.x) / 2, cz = (p.pos.z + m.z) / 2 + 6;
        look(58, cx - 9, 3.4, cz - 30, cx + 3, 4.5, cz);
      });
    }
    hide();
    this.shake = 0;
    this.paused = true;
    this.dirty = true;
  }

  /* ---------------- frame ---------------- */
  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const raw = (now - this.last) / 1000;
    const dt = clamp(raw, 0, 1 / 30);
    this.last = now;
    if (dt <= 0) return;
    this.fps += (1 / Math.max(raw, 1e-3) - this.fps) * 0.05;
    if (this.mode !== "shot") {
      this.vehicles.forEach((v) => v.sync());
      this.sharks.forEach((s) => (s.mesh.visible = true));
      this.world.group.visible = true;
    }
    if (!this.paused) {
      this.simulate(dt);
      this.updateCamera(dt);
      this.dirty = true;
    }
    if (this.dirty) this.draw();
    this.sound.update(this.player.speed, this.player.throttle, this.mode === "race" && !this.paused && this.player.alive);
    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.1;
      this.hud();
      // adaptive resolution keeps the frame rate playable on slower GPUs
      if (this.mode !== "shot" && this.time > 24) {
        const next = this.fps < 38 ? Math.max(0.55, this.renderScale - 0.05) : this.fps > 56 ? Math.min(1, this.renderScale + 0.03) : this.renderScale;
        if (Math.abs(next - this.renderScale) > 0.02 && Math.random() < 0.15) {
          this.renderScale = next;
          this.resize();
        }
      }
    }
  };

  draw() {
    if (this.gpuDt > 0 || !this.gpu.disp.length) {
      this.gpu.update(this.time, this.gpuDt);
      this.gpuDt = 0;
    }
    const cam = this.pipe.camera;
    this.water.update(this.gpu, this.wake, cam.position.x, cam.position.z);
    this.pipe.hurt = this.mode === "race" ? (this.player.alive ? clamp((45 - this.player.health) / 60, 0, 0.6) : 0.8) : 0;
    _t.copy(cam.position).addScaledVector(cam.getWorldDirection(_d), this.shot === 1 ? 150 : 45);
    this.pipe.render(this.water.u, _t, this.time);
    this.dirty = false;
  }

  private hud() {
    const p = this.player;
    const order = [...this.vehicles].sort((a, b) => b.pos.z - a.pos.z);
    p.best = Math.max(p.best, p.pos.z);
    this.onHud({
      mode: this.mode,
      shot: this.shot,
      speed: p.speed * 3.6,
      distance: Math.max(0, p.pos.z),
      best: p.best,
      health: Math.max(0, p.health),
      place: order.indexOf(p) + 1,
      alive: p.alive,
      respawn: p.respawnT,
      cause: p.cause,
      threat: Math.min(...this.sharks.map((s) => s.pos.distanceTo(p.pos))),
      breach: this.sharks.some((s) => (s.state === "stalk" || s.state === "air") && s.pos.distanceTo(p.pos) < 90),
      paused: this.paused,
      fps: this.fps,
      muted: this.sound.muted,
      standings: order.map((v) => ({ name: v.name, gap: v.pos.z - p.pos.z, alive: v.alive, you: v === p })),
    });
  }

  run() {
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.cleanup.forEach((f) => f());
    this.sound.dispose();
    this.pipe.renderer.dispose();
  }
}

const channelSpot = 0;
const _d = new THREE.Vector3(), _t = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
