import * as THREE from "three";
import { clamp, damp, lerp, sat, wrapA } from "../specimens/core/util";
import { LeviathanView } from "../specimens/render/leviathans";
import { G } from "../specimens/render/shared";
import type { GroundProbe } from "../specimens/creatures/rig";
import { LevAudio, type Source } from "./audio";
import { FIXED_DT, type Settings } from "./config";
import { Fleet } from "./fleet";
import { GeoView } from "./geoview";
import { Debris, Particles, PostPipeline } from "./fx";
import { Gizmos } from "./gizmos";
import type { Leviathan } from "./leviathan";
import { Shatter } from "./shatter";
import { Sim, type Cause } from "./sim";
import { makeSky, Props, Terrain } from "./scenery";
import type { Hit, Input, Vehicle } from "./vehicle";
import { DECK_HW, MAX_BULGES, SEC, type Bulge } from "./world";

export interface Telemetry {
  speed: number;
  distance: number;
  integrity: number;
  dead: boolean;
  cause: Cause | null;
  grabbed: boolean;
  auto: boolean;
  position: number;
  finishedAt: number;
  remaining: number;
  total: number;
  camera: string;
  name: string;
  strain: string;
  length: number;
  turnRadius: number;
  range: number;
  depth: number;
  bearing: number;
  minClear: number;
  contacts: number;
  minForward: number;
  active: number;
  fps: number;
  puffs: number;
  lunge: boolean;
  respawning: boolean;
  respawns: number;
  place: string;
  warning: string;
  map: MapData;
}

/** Top-down strip of the course ahead, straightened: x is the offset from the course centre. */
export interface MapData {
  z0: number;
  step: number;
  rows: [number, number][][];
  marks: { z: number; u: number; w: number; kind: "arch" | "fallen" | "tunnel" | "bridge" | "deck"; len: number }[];
  dots: { z: number; u: number; kind: "me" | "car" | "lev" }[];
}

const CAMS = ["chase", "low", "leviathan", "overhead"];
const STRIDE = 5;

export class Engine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(64, 1, 0.5, 1400);
  private view = new LeviathanView();
  private sun = new THREE.DirectionalLight(0xffffff, 3);
  private hemi = new THREE.HemisphereLight(0xffffff, 0x443322, 1);
  private gizmos = new Gizmos();
  private particles = new Particles();
  private post!: PostPipeline;
  private terrain!: Terrain;
  private props!: Props;
  private debris!: Debris;
  private sky!: THREE.Mesh;
  private sim!: Sim;
  private fleet: Fleet | null = null;
  private shatter = new Shatter();
  private geoView: GeoView | null = null;
  private falls: { z: number; t: number }[] = [];
  private audio: LevAudio | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private keys = new Set<string>();
  private auto = true;
  private paused = false;
  private cam = 0;
  private camYaw = 0;
  private shake = 0;
  private raf = 0;
  private last = 0;
  private acc = 0;
  private fps = 60;
  private telT = 0;
  private run = 0;
  private above = new Map<number, Uint8Array>();
  private deadT = 0;
  private cause: Cause | null = null;
  private deathPos = 1;
  private emitT = 0;
  private ground: GroundProbe = { heightAt: (x, z) => this.sim.world.height(x, z), water: -1e9 };
  private ro: ResizeObserver;
  touch: Input = { throttle: 0, steer: 0, brake: false };
  onTelemetry: (t: Telemetry) => void = () => {};

  constructor(
    private el: HTMLElement,
    public cfg: Settings,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    el.appendChild(this.renderer.domElement);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const s = this.sun.shadow.camera;
    s.left = s.bottom = -75;
    s.right = s.top = 75;
    s.far = 320;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.6;
    this.restart();
    // synthesise the sound bank while loading, not on the first key press
    try {
      this.audio = new LevAudio();
      this.audio.setBiome(this.sim.world.def.sand);
      this.audio.mute(!this.cfg.audio);
    } catch {
      this.audio = null;
    }
    window.addEventListener("keydown", this.onKey);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    window.addEventListener("pointerdown", this.unlockAudio);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(el);
    this.resize();
    this.raf = requestAnimationFrame(this.frame);
  }

  /** Apply settings; structural changes rebuild the run (one species per run). */
  apply(next: Settings) {
    const c = this.cfg;
    const rebuild = next.species !== c.species || next.biome !== c.biome || next.pack !== c.pack || next.racers !== c.racers || next.lengthScale !== c.lengthScale;
    Object.assign(this.cfg, next);
    this.audio?.mute(!next.audio);
    if (rebuild) this.restart();
  }

  restart() {
    const cfg = this.cfg;
    this.run++;
    const seed = `run${this.run}-${Math.floor(Math.random() * 1e6)}`;
    // free the previous run's world geometry (car, specimens and particles are reused)
    this.fleet?.dispose();
    this.geoView?.dispose();
    this.falls = [];
    for (const o of [this.terrain?.mesh, this.props?.group, this.debris?.mesh, this.sky])
      o?.traverse((n) => {
        if (!(n instanceof THREE.Mesh)) return;
        n.geometry.dispose();
        (n.material as THREE.Material).dispose();
      });
    this.scene.clear();
    this.sim = new Sim(cfg, seed);
    const world = this.sim.world;
    const def = world.def;
    const sunDir = new THREE.Vector3(0.62, 0.48, 0.42).normalize();
    G.uSunDir.value.copy(sunDir);
    G.uFogCol.value.set(def.horizon);
    G.uFogSun.value.set(def.sun);
    G.uFogDen.value = cfg.biome === "forest" ? 0.0052 : 0.0034;
    G.uFogFall.value = 0.028;
    G.uDust.value.set(def.dust);
    this.sun.color.set(def.sun);
    this.hemi.color.set(def.sky).lerp(new THREE.Color(0xffffff), 0.35);
    this.hemi.groundColor.set(def.floor).multiplyScalar(0.6);
    this.hemi.intensity = 1.5;
    this.sky = makeSky(def.sky, def.horizon, def.sun, sunDir);
    // image-based light so the specimens' metal reads under an overcast sky
    const envScene = new THREE.Scene();
    envScene.add(makeSky(def.sky, def.horizon, def.sun, sunDir));
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT?.dispose();
    this.envRT = pmrem.fromScene(envScene, 0.04, 1, 1200);
    pmrem.dispose();
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.75;

    this.terrain = new Terrain(world);
    this.props = new Props(world);
    this.debris = new Debris(cfg.biome === "dunes" ? 0x9a7a50 : def.wall);
    this.post?.dispose();
    this.post = new PostPipeline(new THREE.Color(def.dust).multiplyScalar(0.9));
    this.particles.uCol.value.set(def.dust);

    this.view.clearRigs();
    this.view.retain(new Set(this.sim.levs.map((l) => l.genome.strain.key)));
    this.above.clear();
    this.shatter.clear();
    this.fleet = new Fleet(this.sim.cars);
    this.geoView = new GeoView(world);
    this.deadT = 0;
    this.cause = null;
    this.camYaw = this.sim.player.yaw;
    this.camera.position.set(0, 0, 0);
    this.audio?.setBiome(def.sand);

    const sim = this.sim;
    sim.onHit = this.carHit;
    sim.onShatter = this.wreck;
    sim.onRespawn = (car) => {
      this.deadT = 0;
      this.cause = null;
      this.shake = 0;
      this.camYaw = car.yaw;
      this.camera.position.set(0, 0, 0);
      this.plume(car.x, car.y - 0.5, car.z, 12, 4, 4, 1.4);
    };
    sim.onGrab = (car) => {
      this.audio?.grab(this.distTo(car.x, car.y, car.z), this.panOf(car.x, car.z));
      if (car.player) this.shake = 1;
    };
    sim.pack.onLunge = (l) => this.audio?.jaw(this.distTo(l.x, l.y, l.z), this.panOf(l.x, l.z), l.genome.R);
    sim.pack.onSpring = (x, z) => {
      const d = this.distTo(x, world.floor(x, z), z);
      this.audio?.roar(d, this.panOf(x, z));
      this.shake = Math.min(1.2, this.shake + 1 / (1 + (d / 90) ** 2));
    };

    this.scene.add(this.sky, this.sun, this.sun.target, this.hemi, this.terrain.mesh, this.props.group, this.view.group, this.fleet.group, this.shatter.mesh, this.geoView.group, this.particles.mesh, this.debris.mesh, this.gizmos.lines);
    this.resize();
  }

  /** New attempt on the same species, keeping settings. */
  newRun() {
    this.restart();
  }
  /** Put the truck back on the road (when stuck). */
  resetTruck() {
    const p = this.sim.player;
    if (p.alive && !p.held && p.ghost <= 0) this.sim.respawn();
  }

  private resize() {
    const w = this.el.clientWidth || 1,
      h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const pr = this.renderer.getPixelRatio();
    this.post?.setSize(Math.round(w * pr), Math.round(h * pr));
  }

  private unlockAudio = () => {
    if (!this.audio) {
      try {
        this.audio = new LevAudio();
        this.audio.setBiome(this.sim.world.def.sand);
        this.audio.mute(!this.cfg.audio);
      } catch {
        return;
      }
    }
    this.audio.resume();
  };

  private onKey = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
    this.unlockAudio();
    const k = e.code;
    if (k.startsWith("Arrow") || k === "Space") e.preventDefault();
    if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(k)) this.auto = false;
    this.keys.add(k);
    if (e.repeat) return;
    if (k === "KeyC") this.cycleCamera();
    if (k === "KeyP") this.toggleAuto();
    if (k === "KeyR") this.resetTruck();
    if (k === "KeyN") this.newRun();
    if (k === "Escape") {
      this.paused = !this.paused;
      if (this.paused) this.audio?.suspend();
      else this.audio?.resume();
      this.el.style.opacity = this.paused ? "0.5" : "1";
    }
  };
  private onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.code);
  private onBlur = () => this.keys.clear();
  cycleCamera() {
    this.cam = (this.cam + 1) % CAMS.length;
  }
  toggleAuto() {
    this.auto = !this.auto;
  }
  takeWheel() {
    this.auto = false;
    this.unlockAudio();
  }

  /** null hands the wheel to the autopilot. */
  private input(): Input | null {
    if (this.auto) return null;
    const k = this.keys,
      t = this.touch;
    const on = (a: string, b: string) => (k.has(a) || k.has(b) ? 1 : 0);
    return {
      throttle: clamp(on("KeyW", "ArrowUp") - on("KeyS", "ArrowDown") + t.throttle, -1, 1),
      steer: clamp(on("KeyD", "ArrowRight") - on("KeyA", "ArrowLeft") + t.steer, -1, 1),
      brake: k.has("Space") || t.brake,
    };
  }

  private distTo(x: number, y: number, z: number) {
    const c = this.camera.position;
    return Math.hypot(x - c.x, y - c.y, z - c.z);
  }
  private panOf(x: number, z: number) {
    const e = this.camera.matrixWorld.elements;
    const dx = x - this.camera.position.x,
      dz = z - this.camera.position.z;
    return clamp((dx * e[0] + dz * e[2]) / (Math.hypot(dx, dz) || 1), -0.9, 0.9);
  }

  private plume(x: number, y: number, z: number, n: number, spread: number, up: number, size: number, vx = 0, vz = 0) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2,
        r = Math.random() * spread;
      this.particles.emit(
        x + Math.cos(a) * r * 0.25, y + Math.random(), z + Math.sin(a) * r * 0.25,
        Math.cos(a) * r + vx, Math.random() * up, Math.sin(a) * r + vz,
        this.sim.world.def.sand ? 4 : 2.2, 1.4 + Math.random() * 2.2, size * 0.35, size * (0.8 + Math.random()),
      );
    }
  }

  private carHit = (h: Hit, car: Vehicle) => {
    const d = this.distTo(h.x, h.y, h.z);
    if (car.player) {
      this.audio?.impact(h.force);
      this.shake = Math.min(1.2, this.shake + h.force / 10);
    } else if (d < 40) this.audio?.impact(h.force * 0.4);
    if (d < 160) this.plume(h.x, h.y - 0.5, h.z, 5, 5, 4, 1.6);
    if (h.prop) {
      this.debris.burst(h.x, h.y - 0.8, h.z, h.prop.kind === "shrub" ? 4 : 10, 6, 0.35, car.vx * 0.4, car.vz * 0.4);
      this.props.dirty();
    }
  };

  private wreck = (car: Vehicle, cause: Cause) => {
    this.shatter.add(car);
    const d = this.distTo(car.x, car.y, car.z);
    this.audio?.crunch(d, this.panOf(car.x, car.z));
    this.plume(car.x, car.y - 0.5, car.z, 18, 7, 7, 2.4);
    this.post.addPuff(car.x, car.y + 1, car.z, 6, 0.4, 7);
    if (car.player) {
      this.shake = 1.2;
      this.cause = cause;
      this.deathPos = this.sim.position;
    }
  };

  /** Entry/exit detection with hysteresis, plus smashing of props in the way. */
  private surfaces() {
    const w = this.sim.world;
    const me = this.camera.position;
    const tmp = [0, 0, 0, 0, 0, 0];
    this.emitT += FIXED_DT;
    const trickle = this.emitT > 0.09;
    if (trickle) this.emitT = 0;
    for (const l of this.sim.pack.live) {
      let st = this.above.get(l.id);
      const fresh = !st;
      if (!st) {
        st = new Uint8Array(Math.ceil(l.genome.segs / STRIDE) + 1);
        this.above.set(l.id, st);
      }
      // bodies that are waiting or circling just under the skin give themselves away
      const stalking = l.mode === "trap" || l.mode === "lurk" || l.mode === "herd";
      for (let k = 0; k < st.length; k++) {
        const seg = k * STRIDE;
        if (seg >= l.genome.segs) break;
        let x = l.x,
          y = l.y,
          z = l.z,
          r = l.headRadius;
        if (k > 0) {
          l.trail.at(l.offsets[seg], tmp);
          [x, y, z] = tmp;
          r = l.radii[seg];
        }
        const h = w.base(x, z);
        const d = y - h;
        const was = st[k];
        const now = d > r * 0.15 ? 1 : d < -r * 0.45 ? 0 : was;
        const near = Math.abs(z - me.z) < 230;
        if (!fresh && now !== was && near) {
          if (k === 0) this.breach(l, x, h, z, r, now === 1);
          else {
            this.plume(x, h, z, 4, 4 + r, 7, r * 1.2);
            if (k % 3 === 0) this.post.addPuff(x, h + 1.5, z, r * 2.2, 0.35, 8);
            if (!w.def.sand && k % 3 === 0) this.debris.burst(x, h, z, 3, 6, 0.55);
          }
        } else if (trickle && near) {
          if (Math.abs(d) < r && Math.random() < 0.3) this.plume(x, h, z, 1, 3, 3, r * 0.9);
          else if (stalking && d < 0 && d > -2.2 * r && Math.random() < 0.2) this.plume(x, h, z, 1, 2.5, 4.5, r * 0.8);
        }
        st[k] = now;
        if (k === 0) {
          l.above = now === 1;
          l.depth = h - (y + r);
        }
      }
      l.breaching = l.above;
      // the head ploughs through vegetation and loose rock
      if (l.depth < 0.5 && l.y - w.base(l.x, l.z) < l.headRadius * 2) {
        for (const p of this.props.list) {
          if (w.smashed.has(p.id) || Math.abs(p.z - l.z) > 8) continue;
          if (Math.hypot(p.x - l.x, p.z - l.z) < l.headRadius + p.r) {
            w.smashed.add(p.id);
            this.props.dirty();
            this.debris.burst(p.x, p.y, p.z, p.kind === "boulder" ? 14 : 6, 9, p.kind === "boulder" ? 0.8 : 0.35, l.dx * 6, l.dz * 6);
          }
        }
      }
    }
    if (this.above.size > 40) this.above.delete(this.above.keys().next().value!);
  }

  private breach(l: Leviathan, x: number, h: number, z: number, r: number, exit: boolean) {
    const sand = this.sim.world.def.sand;
    this.sim.world.addCrater(x, z, clamp(r * 2.1, 3.5, 8), sand ? clamp(r * 0.65, 0.8, 2) : 0.4);
    this.plume(x, h, z, 46, 7 + r * 2, exit ? 15 : 9, r * 1.7, l.dx * l.speed * 0.2, l.dz * l.speed * 0.2);
    this.debris.burst(x, h, z, sand ? 8 : 30, sand ? 7 : 11, sand ? 0.3 : 0.8, l.dx * l.speed * 0.25, l.dz * l.speed * 0.25);
    this.post.addPuff(x, h + 2.5, z, r * 3.2, sand ? 0.75 : 0.6, 14);
    const d = this.distTo(x, h, z);
    this.audio?.breach(d, this.panOf(x, z), exit);
    this.shake = Math.min(1.2, this.shake + 0.8 / (1 + (d / 30) ** 2));
  }

  /** Depth-proportional surface mounds; nothing at all past hideThreshold. */
  private bulges() {
    const w = this.sim.world,
      car = this.sim.player,
      hide = this.cfg.hideThreshold,
      out: (Bulge & { d: number })[] = [];
    const tmp = [0, 0, 0, 0, 0, 0];
    for (const l of this.sim.pack.live) {
      for (let seg = -1; seg < l.genome.segs; seg += 4) {
        let x = l.x,
          y = l.y,
          z = l.z,
          r = l.headRadius;
        if (seg >= 0) {
          l.trail.at(l.offsets[seg], tmp);
          [x, y, z] = tmp;
          r = l.radii[seg];
        }
        const d = Math.abs(z - car.z - 30) + Math.abs(x - car.x);
        if (d > 230) continue;
        const depth = w.base(x, z) - (y + r);
        if (depth >= hide) continue;
        const near = Math.pow(1 - Math.max(0, depth) / hide, 1.5);
        const emerged = sat(1 + depth / (r * 2.2));
        const h = Math.min(1.7, r * 0.75) * near * emerged;
        if (h > 0.04) out.push({ x, z, r: r * 2.7, h, d });
      }
    }
    out.sort((a, b) => a.d - b.d);
    w.bulges = out.slice(0, MAX_BULGES);
  }

  /** Dust, noise and shake for collapses and landing blocks. */
  private rockfall(dt: number) {
    const geo = this.sim.world.geo;
    for (const f of this.falls) f.t -= dt;
    this.falls = this.falls.filter((f) => f.t > 0);
    let landed = 0;
    for (const e of geo.events) {
      const d = this.distTo(e.x, e.y, e.z);
      if (e.type === "break") {
        this.falls.push({ z: e.z, t: 25 });
        if (d > 320) continue;
        this.audio?.breach(d, this.panOf(e.x, e.z), true);
        this.audio?.crunch(d, this.panOf(e.x, e.z));
        this.plume(e.x, e.y - 3, e.z, 40, 9, 6, 3);
        this.debris.burst(e.x, e.y - 3, e.z, 30, 11, 0.55);
        this.post.addPuff(e.x, e.y * 0.6, e.z, 11, 0.6, 9);
        this.shake = Math.min(1.2, this.shake + 1 / (1 + (d / 60) ** 2));
      } else if (d < 220 && landed++ < 6) {
        this.plume(e.x, e.y, e.z, 7, 4 + e.size * 2, 4, e.size * 1.5);
        if (landed < 3) this.post.addPuff(e.x, e.y + 2, e.z, 5 + e.size * 2, 0.45, 7);
        this.audio?.impact(e.size * 5 * Math.max(0, 1 - d / 160));
      }
    }
    geo.events.length = 0;
  }

  private step() {
    this.sim.step(this.input());
    this.surfaces();
    if (!this.sim.player.alive) this.deadT += FIXED_DT;
  }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const raw = this.last ? (now - this.last) / 1000 : FIXED_DT;
    this.last = now;
    this.fps = this.fps * 0.95 + (1 / Math.max(1e-3, raw)) * 0.05;
    const dt = Math.min(0.1, raw);
    if (!this.paused) {
      this.acc += dt;
      let n = 0;
      while (this.acc >= FIXED_DT && n++ < 5) {
        this.step();
        this.acc -= FIXED_DT;
      }
      if (n >= 5) this.acc = 0;
      G.uTime.value += dt;
      this.bulges();
      // the ground may just have risen under a truck: never let it stay inside
      for (const c of this.sim.cars) if (c.alive && !c.held) c.unsink(this.sim.world);
      this.rockfall(dt);
      this.debris.update(dt, this.sim.world);
      this.shatter.update(dt, this.sim.world);
    }
    const focus = this.focus();
    this.props.update(focus.z);
    this.terrain.update(focus.z);
    this.fleet!.update();
    this.geoView!.update(focus.z);
    this.particles.flush();
    this.updateCamera(dt);
    this.sky.position.copy(this.camera.position);
    this.sun.target.position.set(focus.x, 0, focus.z + 25);
    this.sun.position.copy(this.sun.target.position).addScaledVector(G.uSunDir.value, 140);
    G.uFogBase.value = 0;
    this.view.update(this.sim.pack.live, this.paused ? 0 : dt, this.camera, this.ground, -1);
    this.gizmos.update(this.cfg.gizmos, this.sim.pack, this.sim.world);
    this.post.render(this.renderer, this.scene, this.camera, this.paused ? 0 : dt, this.cfg.DustResolutionScale, this.cfg.RaymarchStepCount, this.sim.player.alive ? this.sim.player.hurt : 0.5);
    this.sound();
    this.telemetry(dt);
  };

  /** What the camera follows: the player, or the leading survivor once the player is gone. */
  private focus(): Vehicle {
    const p = this.sim.player;
    if (p.alive || this.deadT < 3.5) return p;
    let best: Vehicle | null = null;
    for (const c of this.sim.cars) if (c.alive && (!best || c.z > best.z)) best = c;
    return best ?? p;
  }

  private nearest(): [Leviathan | null, number] {
    const c = this.focus();
    let best: Leviathan | null = null,
      bd = 1e9;
    for (const l of this.sim.pack.live) {
      const d = Math.hypot(l.x - c.x, l.y - c.y, l.z - c.z);
      if (d < bd) {
        bd = d;
        best = l;
      }
    }
    return [best, bd];
  }

  private updateCamera(dt: number) {
    const c = this.focus(),
      cam = this.camera;
    if (!c.held) this.camYaw = wrapA(this.camYaw + wrapA(c.yaw - this.camYaw) * (1 - Math.exp(-4 * dt)));
    const fx = Math.sin(this.camYaw),
      fz = Math.cos(this.camYaw);
    const mode = CAMS[this.cam];
    let px: number, py: number, pz: number, lx: number, ly: number, lz: number;
    if (c.held) {
      // pull out wide so the jaws and what they are holding are both in frame
      px = c.x - fx * 20 + fz * 17;
      pz = c.z - fz * 20 - fx * 17;
      py = Math.max(c.y, this.sim.world.height(c.x, c.z)) + 10;
      lx = c.x;
      ly = c.y + 1;
      lz = c.z;
    } else if (mode === "low") {
      px = c.x - fx * 8 + fz * 5;
      pz = c.z - fz * 8 - fx * 5;
      py = c.y + 1.2;
      lx = c.x + fx * 16;
      ly = c.y + 4;
      lz = c.z + fz * 16;
    } else if (mode === "leviathan" && this.nearest()[0]) {
      const l = this.nearest()[0]!;
      const gy = this.sim.world.height(l.x, l.z);
      px = l.x + Math.cos(l.yaw) * 34 - l.dx * 10;
      pz = l.z - Math.sin(l.yaw) * 34 - l.dz * 10;
      py = Math.max(l.y, gy) + 14;
      lx = l.x - l.dx * 14;
      ly = Math.max(l.y, gy);
      lz = l.z - l.dz * 14;
    } else if (mode === "overhead") {
      px = c.x - fx * 45;
      pz = c.z - fz * 45;
      py = c.y + 92;
      lx = c.x + fx * 25;
      ly = c.y;
      lz = c.z + fz * 25;
    } else {
      px = c.x - fx * 13.5;
      pz = c.z - fz * 13.5;
      py = c.y + 5.6;
      lx = c.x + fx * 14;
      ly = c.y + 2.6;
      lz = c.z + fz * 14;
    }
    const world = this.sim.world;
    const roof = world.roofAt(c.x, c.z, c.y);
    const covered = roof < Infinity || world.roofAt(px, pz, c.y) < Infinity;
    if (mode !== "overhead" || covered) {
      // the eye never leaves the path it is looking down: pull in rather than sink into rock
      for (let k = 0; k < 8 && world.sdf(px, pz) > 0.6; k++) {
        px = lerp(px, c.x, 0.22);
        pz = lerp(pz, c.z, 0.08);
      }
    }
    if (covered) {
      // duck under tunnel vaults and bridges
      px = c.x - fx * 11.5;
      pz = c.z - fz * 11.5;
      for (let k = 0; k < 8 && world.sdf(px, pz) > -0.5; k++) px = lerp(px, c.x, 0.25);
      py = Math.min(c.y + 3.9, world.roofAt(px, pz, c.y) - 1, roof - 1);
      lx = c.x + fx * 12;
      ly = c.y + 1.9;
      lz = c.z + fz * 12;
    }
    py = Math.max(py, world.surface(px, pz, c.y) + 1.4);
    if (mode === "chase" || mode === "low" || covered) {
      cam.position.set(px, damp(cam.position.y || py, py, 8, dt), pz);
    } else {
      cam.position.x = damp(cam.position.x, px, 3, dt);
      cam.position.y = damp(cam.position.y, py, 3, dt);
      cam.position.z = damp(cam.position.z, pz, 6, dt) ;
    }
    this.shake = Math.max(0, this.shake - dt * 1.8);
    const [l, d] = this.nearest();
    const rumble = l && l.depth < 6 ? 0.12 / (1 + (d / 20) ** 2) : 0;
    const a = this.paused ? 0 : (this.shake * 0.35 + rumble) * 0.8;
    const t = G.uTime.value;
    cam.position.x += Math.sin(t * 47) * a * 0.4;
    cam.position.y += Math.sin(t * 61) * a * 0.4;
    cam.lookAt(lx, ly, lz);
  }

  private sound() {
    if (!this.audio || this.paused) return;
    const e = this.camera.matrixWorld.elements;
    const w = this.sim.world;
    const sources: Source[] = this.sim.pack.live.map((l) => {
      // a long body is heard from whichever part of it is closest to the camera
      let x = l.x,
        y = l.y,
        z = l.z,
        r = l.genome.R,
        best = this.distTo(x, y, z);
      for (let i = 0; i < l.occN; i += 3) {
        const k = i * 5;
        const d = this.distTo(l.occ[k], l.occ[k + 1], l.occ[k + 2]);
        if (d < best) {
          best = d;
          x = l.occ[k];
          y = l.occ[k + 1];
          z = l.occ[k + 2];
        }
      }
      const h = y - w.base(x, z);
      return { id: l.id, x, y, z, vx: l.dx * l.speed, vy: l.dy * l.speed, vz: l.dz * l.speed, depth: -h - r, height: h, radius: r, attack: l.lunge > 0 || l.mode === "strike" || l.mode === "drag" ? 1 : 0 };
    });
    const c = this.focus();
    const i = this.sim.lastInput;
    this.audio.update(
      { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z, vx: c.vx, vz: c.vz, rx: e[0], rz: e[2] },
      sources,
      this.sim.player.alive ? this.sim.player.speed : 0,
      i.throttle,
    );
  }

  private telemetry(dt: number) {
    this.telT -= dt;
    if (this.telT > 0) return;
    this.telT = 0.12;
    const [l, d] = this.nearest();
    const sim = this.sim,
      c = sim.player,
      pack = sim.pack;
    this.onTelemetry({
      speed: c.speed * 3.6,
      distance: Math.max(0, c.z),
      integrity: c.integrity,
      dead: !c.alive,
      cause: this.cause,
      grabbed: c.held,
      auto: this.auto,
      position: sim.position,
      finishedAt: this.deathPos,
      remaining: sim.remaining,
      total: sim.cars.length,
      camera: CAMS[this.cam],
      name: l?.genome.name ?? "",
      strain: l?.genome.strain.label ?? "",
      length: l?.length ?? 0,
      turnRadius: l?.minRadius ?? 0,
      range: d,
      depth: l?.depth ?? 99,
      bearing: l ? wrapA(Math.atan2(l.x - c.x, l.z - c.z) - c.yaw) : 0,
      minClear: pack.minClear,
      contacts: pack.contacts,
      minForward: pack.live.length ? Math.min(...pack.live.map((q) => q.speed)) : 0,
      active: pack.live.length,
      fps: this.fps,
      puffs: this.post.active,
      lunge: pack.live.some((q) => q.lunge > 0 || q.mode === "strike"),
      respawning: !c.alive,
      respawns: sim.respawns,
      place: this.placeName(c),
      warning: this.warning(c),
      map: this.map(c),
    });
  }

  private placeName(c: Vehicle) {
    const w = this.sim.world;
    const s = w.sectionAt(c.z);
    const names = { split2: "Two-way split", split3: "Three-way split", cross: "Bridge crossover", bowl: "Amphitheatre", open: "" };
    if (s.tunnel && c.z > s.tunnel.z0 && c.z < s.tunnel.z1 && w.roofAt(c.x, c.z, c.y) < Infinity) return "Tunnel";
    if (w.deckTop(c.x, c.z) !== -Infinity && c.y > w.floor(c.x, c.z) + 3) return "On the rock bridge";
    if (w.roofAt(c.x, c.z, c.y) < Infinity) return "Underpass";
    if (s.offs.length > 1) {
      if (c.z < s.a + 55) return `${names[s.kind]} in ${Math.max(0, s.a + 55 - c.z).toFixed(0)} m`;
      const l = w.lanes(c.z);
      if (l.length > 1 && c.z < s.b - 55) {
        const i = w.nearestLane(c.x, c.z);
        const order = l.map((q) => q.c).sort((a, b) => a - b);
        const rank = order.indexOf(l[i].c);
        // +x is on the driver's left when heading up the course
        const label = rank === order.length - 1 ? "left" : rank === 0 ? "right" : "middle";
        return `${names[s.kind]}: ${label} path`;
      }
    }
    if (s.kind === "bowl" && Math.abs(c.z - s.z0 - 260) < 110) return names.bowl;
    const k = w.width(c.z) / w.def.halfWidth;
    return k < 0.72 ? "Narrows" : k > 1.2 ? "Open basin" : w.biome === "forest" ? "Forest run" : w.biome === "dunes" ? "Dunes" : "Gorge";
  }

  private warning(c: Vehicle) {
    if (!c.alive) return "";
    if (this.falls.some((f) => f.z > c.z + 8 && f.z < c.z + 190)) return "Rockfall ahead: take the open side";
    if (c.speed < 2 && this.sim.pack.time > 8 && !c.held) return "Stuck? Press R to reset";
    return "";
  }

  private map(c: Vehicle): MapData {
    const w = this.sim.world;
    const step = 10,
      z0 = c.z - 50;
    const rows: [number, number][][] = [];
    for (let i = 0; i <= 40; i++) rows.push(w.lanes(z0 + i * step).map((l) => [l.c - l.hw, l.c + l.hw]));
    const marks: MapData["marks"] = [];
    const z1 = z0 + 400;
    const u = (x: number, z: number) => x - w.cx(z);
    for (let id = Math.max(0, Math.floor(z0 / SEC)); id <= Math.floor(z1 / SEC); id++) {
      const s = w.section(id);
      for (const g of w.geo.section(id))
        if (g.z > z0 && g.z < z1 && (g.kind === "arch" || g.kind === "bridge")) marks.push({ z: g.z, u: u(g.x, g.z), w: g.span, len: 0, kind: g.kind === "bridge" ? "bridge" : g.broken ? "fallen" : "arch" });
      if (s.tunnel) {
        const zc = (s.tunnel.z0 + s.tunnel.z1) / 2;
        const l = w.lane_(zc, s.tunnel.path);
        marks.push({ z: s.tunnel.z0, u: l.c, w: l.hw, len: s.tunnel.z1 - s.tunnel.z0, kind: "tunnel" });
      }
      if (!Number.isNaN(s.zm)) marks.push({ z: s.zm - 40, u: 0, w: DECK_HW, len: 80, kind: "deck" });
    }
    const dots: MapData["dots"] = [];
    const push = (x: number, z: number, kind: "me" | "car" | "lev") => z > z0 && z < z1 && dots.push({ z, u: u(x, z), kind });
    for (const o of this.sim.cars) if (o.alive && o !== c) push(o.x, o.z, "car");
    for (const l of this.sim.pack.live) if (l.depth < 4) push(l.x, l.z, "lev");
    push(c.x, c.z, "me");
    return { z0, step, rows, marks, dots };
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    window.removeEventListener("keydown", this.onKey);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    window.removeEventListener("pointerdown", this.unlockAudio);
    this.audio?.dispose();
    this.fleet?.dispose();
    this.geoView?.dispose();
    this.shatter.dispose();
    this.post.dispose();
    this.envRT?.dispose();
    this.view.retain(new Set());
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
