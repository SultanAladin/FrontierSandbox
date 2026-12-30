import * as THREE from "three";
import { Stage, lights, sky } from "./stage";
import { buildWorld, groundHeight } from "./world";
import { makeExplorer } from "./explorer";
import { SPECIES, SPECIES_INFO } from "./plants";
import type { Plant, Prey } from "./plants/base";
import { Burrower } from "./plants/burrower";
import { blobGeo, instanced, mesh, placeInstance, petalGeo } from "./geo";
import { organic, petalMaterial, skinTextures } from "./materials";
import { V, clamp, rng } from "./util";

export type Mode = "field" | "lab";
export type View = "front" | "side" | "rear" | "top" | "close";

export interface HudState {
  near: number;
  phases: string[];
  held: number;
  struggle: number;
  catches: number;
  tour: boolean;
}

const SPOTS = [V(-7.5, 0, -3.5), V(7.8, 0, -3), V(0, 0, -10), V(-8.5, 0, 6.5), V(8.8, 0, 6.5), V(0.5, 0, 13)];

export class Game {
  stage: Stage;
  mode: Mode = "field";
  onHud: (h: HudState) => void = () => {};
  private field = new THREE.Scene();
  private lab = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(48, 1, 0.1, 200);
  private plants: Plant[] = [];
  private labPlants: (Plant | null)[] = SPECIES.map(() => null);
  private explorer = makeExplorer();
  private dummy = makeExplorer();
  private lure: THREE.Mesh;
  private lureVel = V();
  private lureLife = 0;
  private sun: THREE.DirectionalLight;
  private worldTick: (t: number) => void;
  private pos = V(0, 0, 3.5);
  private heading = Math.PI;
  private walk = 0;
  private moving = 0;
  private dest: THREE.Vector3 | null = null;
  private keys = new Set<string>();
  private prey: Prey = { pos: V(), speed: 0, heldBy: null, immune: 0 };
  private lurePrey: Prey = { pos: V(), speed: 0, heldBy: null, immune: 0, bait: true };
  private orbit = { yaw: 0, pitch: 0.36, dist: 9.5 };
  private labOrbit = { yaw: 0.5, pitch: 0.25, dist: 6, target: V(0, 1.3, 0) };
  private labGoal = { yaw: 0.5, pitch: 0.25, dist: 6, target: V(0, 1.3, 0) };
  labIndex = 0;
  labState: "rest" | "attack" | "cycle" = "rest";
  labView: View = "front";
  private catches = 0;
  private struggle = 0;
  tour = false;
  private tourIndex = 0;
  private tourTimer = 0;
  private shake = 0;
  private clock = 0;
  private last = performance.now();
  private raf = 0;
  private hudT = 0;
  busy = false;
  private disposers: (() => void)[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    this.stage = new Stage(canvas);
    // field
    this.field.fog = new THREE.FogExp2("#1d4438", 0.021);
    this.field.add(sky("#9ad8c0", "#1d4438", "#0a1408"));
    this.sun = lights(this.field, this.stage.env, 16);
    this.worldTick = buildWorld(this.field, SPOTS);
    SPECIES.forEach((S, i) => {
      const p = new S();
      p.group.position.copy(SPOTS[i]);
      p.group.position.y = groundHeight(SPOTS[i].x, SPOTS[i].z);
      p.group.rotation.y = Math.atan2(-SPOTS[i].x, 3 - SPOTS[i].z);
      p.group.updateMatrixWorld(true);
      this.plants.push(p);
      this.field.add(p.group);
    });
    this.field.add(this.explorer.root);
    this.lure = mesh(blobGeo(0.18, 0.2, 4, 3), organic("#ffd050", { emissive: "#ff9a10", emissiveIntensity: 1.6, rough: 0.3 }));
    this.lure.visible = false;
    this.field.add(this.lure);
    this.buildStudio(this.lab);
    this.lab.add(this.dummy.root);
    this.bind();
    this.resize();
    this.loop();
  }

  private buildStudio(scene: THREE.Scene) {
    scene.fog = new THREE.Fog("#10201e", 16, 45);
    scene.add(sky("#5c8a84", "#122624", "#060a08"));
    lights(scene, this.stage.env, 8);
    const key = new THREE.DirectionalLight("#fff2e4", 0.8);
    key.position.set(1, 4, 9);
    scene.add(key);
    const soil = skinTextures("soil", "#2c2418", "#6a5436", "#3c5022", 4);
    soil.map.repeat.set(16, 16);
    soil.bump.repeat.set(16, 16);
    const floor = mesh(new THREE.CircleGeometry(30, 72), new THREE.MeshStandardMaterial({ map: soil.map, bumpMap: soil.bump, bumpScale: 3, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.03;
    floor.castShadow = false;
    scene.add(floor);
    const r = rng(5);
    const leaf = petalGeo({ length: 0.45, width: 0.1, lift: 1.1, curl: -1.4, cup: 0.5, thick: 0.015, nu: 10, nv: 5 });
    const tuft = instanced(leaf, petalMaterial({ inner: [[0, "#102008"], [1, "#4a7028"]], outer: [[0, "#102008"], [1, "#3a5820"]] }, { sss: 0.4 }), 500);
    for (let i = 0; i < 500; i++) {
      const a = r() * 7,
        d = 3 + r() * 7;
      placeInstance(tuft, i, V(Math.cos(a) * d, -0.04, Math.sin(a) * d), V(0, 1, 0), 0.5 + r(), r() * 7);
    }
    scene.add(tuft);
  }

  /* ---------------- input ---------------- */
  private bind() {
    const on = <K extends keyof WindowEventMap>(t: EventTarget, k: K, f: (e: WindowEventMap[K]) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(k, f as EventListener, o);
      this.disposers.push(() => t.removeEventListener(k, f as EventListener, o));
    };
    on(window, "keydown", (e) => {
      const k = e.key.toLowerCase();
      if ([" ", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) e.preventDefault();
      this.keys.add(k);
      if (k === " " && !e.repeat) this.fight();
      if (k === "f" && !e.repeat) this.throwLure();
    });
    on(window, "keyup", (e) => this.keys.delete(e.key.toLowerCase()));
    on(window, "blur", () => this.keys.clear());
    on(window, "resize", () => this.resize());
    let down: { x: number; y: number; moved: number } | null = null;
    on(this.canvas, "pointerdown", (e) => {
      down = { x: e.clientX, y: e.clientY, moved: 0 };
      this.canvas.setPointerCapture(e.pointerId);
    });
    on(this.canvas, "pointermove", (e) => {
      if (!down) return;
      const dx = e.clientX - down.x,
        dy = e.clientY - down.y;
      down.moved += Math.abs(dx) + Math.abs(dy);
      down.x = e.clientX;
      down.y = e.clientY;
      const o = this.mode === "field" ? this.orbit : this.labGoal;
      o.yaw -= dx * 0.006;
      o.pitch = clamp(o.pitch + dy * 0.005, -0.05, 1.45);
    });
    on(this.canvas, "pointerup", (e) => {
      if (down && down.moved < 6 && this.mode === "field") {
        const rect = this.canvas.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), this.camera);
        const hit = V();
        if (ray.ray.intersectPlane(new THREE.Plane(V(0, 1, 0), 0), hit)) {
          this.dest = hit.clampLength(0, 18);
          this.tour = false;
        }
      }
      down = null;
    });
    on(
      this.canvas,
      "wheel",
      (e) => {
        e.preventDefault();
        const o = this.mode === "field" ? this.orbit : this.labGoal;
        o.dist = clamp(o.dist * Math.exp(e.deltaY * 0.001), 1.2, 22);
      },
      { passive: false },
    );
  }

  press(key: string, down: boolean) {
    if (down) this.keys.add(key);
    else this.keys.delete(key);
  }

  fight() {
    if (this.prey.heldBy) {
      this.struggle += 1 / 6;
      this.shake = 0.12;
      if (this.struggle >= 0.99) {
        this.prey.heldBy = null;
        this.prey.immune = 3;
      }
    }
  }

  throwLure() {
    if (this.mode !== "field") return;
    const fwd = V(Math.sin(this.heading), 0, Math.cos(this.heading));
    this.lure.position.copy(this.pos).add(V(0, 1.1, 0));
    this.lureVel.copy(fwd).multiplyScalar(4.5).setY(3.6);
    this.lureLife = 6;
    this.lurePrey.heldBy = null;
    this.lurePrey.immune = 0;
    this.lure.visible = true;
  }

  setTour(v: boolean) {
    this.tour = v;
    this.tourTimer = 0;
    this.dest = null;
  }

  visit(i: number) {
    // walk toward a specimen in the field
    const s = SPOTS[i];
    this.tour = false;
    const toward = V(-s.x, 0, 3 - s.z).normalize();
    this.pos.copy(s).addScaledVector(toward, this.plants[i].detect + 1.3).setY(0);
    this.heading = Math.atan2(-toward.x, -toward.z);
    this.orbit.yaw = Math.atan2(toward.x, toward.z) + 0.25;
    this.dest = s.clone().addScaledVector(toward, 3.2);
    this.prey.heldBy = null;
  }

  resize() {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    this.stage.resize(w, h, this.ratio);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.disposers.forEach((d) => d());
    this.stage.renderer.dispose();
  }

  /* ---------------- lab ---------------- */
  private labPlant(i: number) {
    let p = this.labPlants[i];
    if (!p) {
      p = new SPECIES[i]();
      this.labPlants[i] = p;
    }
    return p;
  }

  setMode(m: Mode) {
    this.mode = m;
    if (m === "lab") this.showLab(this.labIndex);
  }

  showLab(i: number) {
    this.labIndex = i;
    this.labPlants.forEach((p) => p && this.lab.remove(p.group));
    const p = this.labPlant(i);
    this.lab.add(p.group);
    this.setLabView(this.labView, true);
  }

  setLabState(s: "rest" | "attack" | "cycle") {
    this.labState = s;
    this.setLabView(this.labView);
  }

  setLabView(view: View, instant = false) {
    this.labView = view;
    const p = this.labPlant(this.labIndex);
    const attack = this.labState !== "rest";
    // measure the target pose, then restore
    const keep = [p.wake, p.reach, p.snap];
    this.pose(p, attack, this.clock);
    const f = this.frame(p, view, attack, this.camera.aspect);
    [p.wake, p.reach, p.snap] = keep;
    const d = f.position.clone().sub(f.target);
    this.labGoal = {
      yaw: view === "top" ? 0 : Math.atan2(d.x, d.z),
      pitch: Math.asin(clamp(d.y / d.length(), -1, 1)),
      dist: d.length(),
      target: f.target,
    };
    while (this.labGoal.yaw - this.labOrbit.yaw > Math.PI) this.labOrbit.yaw += Math.PI * 2;
    while (this.labGoal.yaw - this.labOrbit.yaw < -Math.PI) this.labOrbit.yaw -= Math.PI * 2;
    if (instant) this.labOrbit = { ...this.labGoal, target: this.labGoal.target.clone() };
  }

  private pose(p: Plant, attack: boolean, t: number) {
    p.wake = attack ? 1 : 0;
    p.reach = attack ? 1 : 0;
    p.snap = attack ? 0.2 : 0;
    p.target.copy(p.labTarget);
    p.animate(t);
    if (p instanceof Burrower) {
      p.freezeBurst(attack ? 0.38 : 10);
      p.animate(t);
    }
    p.group.updateMatrixWorld(true);
  }

  /** bounding box of the visible part of a specimen, above ground */
  private bounds(p: Plant) {
    const box = new THREE.Box3(),
      b = new THREE.Box3();
    p.group.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || o.name === "dew") return;
      if ((m as THREE.InstancedMesh).isInstancedMesh) {
        const im = m as THREE.InstancedMesh;
        im.computeBoundingBox();
        b.copy(im.boundingBox!);
      } else {
        // measure the actual pose, including the morph state
        const pos = m.geometry.attributes.position as THREE.BufferAttribute;
        const morph = m.geometry.morphAttributes.position?.[0] as THREE.BufferAttribute | undefined;
        const k = morph ? (m.morphTargetInfluences?.[0] ?? 0) : 0;
        const v = V(),
          q = V();
        b.makeEmpty();
        for (let i = 0; i < pos.count; i += 3) {
          v.fromBufferAttribute(pos, i);
          if (k) v.lerp(q.fromBufferAttribute(morph!, i), k);
          b.expandByPoint(v);
        }
      }
      b.applyMatrix4(m.matrixWorld);
      if (b.max.y < 0) return;
      b.min.y = Math.max(0, b.min.y);
      box.union(b);
    });
    return box;
  }

  private frame(p: Plant, view: View, attack: boolean, aspect: number) {
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const origin = p.group.position;
    if (view === "close") {
      const c = attack ? p.closeUp : p.restCloseUp;
      const target = c.at.clone().add(origin);
      const dist = c.dist * Math.max(1, 1.15 / aspect);
      return { target, position: target.clone().addScaledVector(c.dir.clone().normalize(), dist) };
    }
    const box = this.bounds(p);
    if (attack) box.expandByPoint(p.labTarget.clone().add(V(0, 0.4, 0)).add(origin));
    const target = box.getCenter(V());
    const dir = {
      front: V(0, 0.16, 1),
      side: V(1, 0.16, 0),
      rear: V(0, 0.24, -1),
      top: V(0, 1, 0.02),
    }[view].normalize();
    const right = V().crossVectors(V(0, 1, 0), dir).normalize();
    const up = V().crossVectors(dir, right);
    const ty = Math.tan(fov / 2),
      tx = ty * aspect;
    let dist = 1;
    for (let i = 0; i < 8; i++) {
      const c = V(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(target);
      dist = Math.max(dist, c.dot(dir) * 0.8 + Math.max(Math.abs(c.dot(right)) / tx, Math.abs(c.dot(up)) / ty) * 0.98);
    }
    return { target, position: target.clone().addScaledVector(dir, dist) };
  }

  /** renders every species × view × state for the acceptance sheet */
  async renderProofs(onImage: (key: string, url: string) => void, cancelled: () => boolean, width = 640, height = 480) {
    this.busy = true;
    const scene = new THREE.Scene();
    this.buildStudio(scene);
    const dummy = makeExplorer();
    scene.add(dummy.root);
    const cam = new THREE.PerspectiveCamera(this.camera.fov, width / height, 0.1, 200);
    this.stage.resize(width, height, 1);
    this.stage.grade.uniforms.uDanger.value = 0;
    try {
      for (let i = 0; i < SPECIES.length; i++) {
        const p = new SPECIES[i]();
        scene.add(p.group);
        for (const attack of [false, true]) {
          for (const view of ["front", "side", "rear", "close"] as View[]) {
            await new Promise((r) => setTimeout(r, 16));
            if (cancelled()) return;
            this.pose(p, attack, 2.4);
            dummy.root.visible = attack;
            dummy.root.position.copy(p.labTarget).setY(Math.max(0, p.labTarget.y - 0.85));
            dummy.root.lookAt(0, dummy.root.position.y, 0);
            dummy.animate(0, 0, attack, 1.3);
            const f = this.frame(p, view, attack, width / height);
            cam.position.copy(f.position);
            cam.lookAt(f.target);
            this.stage.resize(width, height, 1);
            this.stage.render(scene, cam);
            onImage(`${SPECIES_INFO[i].id}-${attack ? "attack" : "rest"}-${view}`, this.canvas.toDataURL("image/jpeg", 0.92));
          }
        }
        scene.remove(p.group);
      }
    } finally {
      this.busy = false;
      this.resize();
    }
  }

  /* ---------------- simulation ---------------- */
  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (this.busy) return;
    this.adapt(now);
    this.clock += dt;
    if (this.mode === "field") this.stepField(dt);
    else this.stepLab(dt);
  };

  private frames = 0;
  private since = 0;
  private ratio = Math.min(window.devicePixelRatio, 1.6);
  /** trade resolution (never geometry) for frame rate on slower GPUs */
  private adapt(now: number) {
    if (!this.since) this.since = now;
    this.frames++;
    const span = now - this.since;
    if (span < 2500) return;
    const fps = (this.frames * 1000) / span;
    this.frames = 0;
    this.since = now;
    const max = Math.min(window.devicePixelRatio, 1.6);
    let next = this.ratio;
    if (fps < 32) next = Math.max(0.7, this.ratio - 0.2);
    else if (fps > 56) next = Math.min(max, this.ratio + 0.1);
    if (next !== this.ratio) {
      this.ratio = next;
      this.stage.resize(this.canvas.clientWidth, this.canvas.clientHeight, next);
    }
  }

  /** advance without waiting for real time (also used for testing) */
  simulate(seconds: number) {
    for (let t = 0; t < seconds; t += 1 / 30) {
      this.clock += 1 / 30;
      if (this.mode === "field") this.stepField(1 / 30, false);
      else this.stepLab(1 / 30, false);
    }
  }

  private stepField(dt: number, render = true) {
    const t = this.clock;
    const prey = this.prey;
    prey.immune -= dt;
    this.lurePrey.immune -= dt;
    const move = V();
    const k = this.keys;
    const ix = (k.has("d") || k.has("arrowright") ? 1 : 0) - (k.has("a") || k.has("arrowleft") ? 1 : 0);
    const iz = (k.has("s") || k.has("arrowdown") ? 1 : 0) - (k.has("w") || k.has("arrowup") ? 1 : 0);
    if (ix || iz) {
      this.dest = null;
      this.tour = false;
      move.set(ix, 0, iz).normalize().applyAxisAngle(V(0, 1, 0), this.orbit.yaw);
    }
    if (this.tour && !prey.heldBy) {
      // only count time once we have arrived, so every specimen gets its turn
      const near = Math.hypot(this.pos.x - SPOTS[this.tourIndex].x, this.pos.z - SPOTS[this.tourIndex].z) < 5.2;
      if (near) this.tourTimer += dt;
      const s = SPOTS[this.tourIndex];
      const toward = V(-s.x, 0, 3 - s.z).normalize();
      const goal = s.clone().addScaledVector(toward, 3.4);
      // pace in front of the specimen so the movement trigger fires
      goal.x += Math.sin(t * 1.4) * 0.9 * toward.z;
      goal.z -= Math.sin(t * 1.4) * 0.9 * toward.x;
      this.dest = goal;
      if (this.tourTimer > 8) {
        this.tourTimer = 0;
        this.tourIndex = (this.tourIndex + 1) % SPOTS.length;
      }
      const yaw = Math.atan2(toward.x, toward.z) + 0.65;
      this.orbit.yaw += Math.atan2(Math.sin(yaw - this.orbit.yaw), Math.cos(yaw - this.orbit.yaw)) * Math.min(1, dt * 0.9);
    }
    if (this.dest && !prey.heldBy) {
      move.subVectors(this.dest, this.pos).setY(0);
      const d = move.length();
      if (d < 0.15) {
        move.set(0, 0, 0);
        this.dest = null;
      } else move.multiplyScalar(Math.min(1, d * 2) / d);
    }
    const speed = (k.has("shift") ? 5.5 : 3.2) * (prey.heldBy ? 0 : 1);
    const sneaking = k.has("c");
    const v = speed * move.length() * (sneaking ? 0.3 : 1);
    if (v > 0.05) {
      this.pos.addScaledVector(move, speed * (sneaking ? 0.3 : 1) * dt);
      this.heading = Math.atan2(move.x, move.z);
      this.walk += dt * v * 3.3;
      // don't walk through trunks
      SPOTS.forEach((s) => {
        const dx = this.pos.x - s.x,
          dz = this.pos.z - s.z,
          d = Math.hypot(dx, dz);
        if (d < 1.4 && d > 0.001) {
          this.pos.x = s.x + (dx / d) * 1.4;
          this.pos.z = s.z + (dz / d) * 1.4;
        }
      });
      if (Math.hypot(this.pos.x, this.pos.z) > 18) this.pos.setLength(18);
    }
    this.moving += ((v > 0.05 ? 1 : 0) - this.moving) * Math.min(1, dt * 10);

    if (prey.heldBy) {
      const tip = prey.heldBy.tipWorld(V()).add(V(0, -0.85, 0));
      tip.y = Math.max(groundHeight(tip.x, tip.z), tip.y);
      this.explorer.root.position.lerp(tip, Math.min(1, dt * 12));
      this.pos.set(this.explorer.root.position.x, 0, this.explorer.root.position.z);
      this.dest = null;
    } else {
      const gy = groundHeight(this.pos.x, this.pos.z);
      const y = Math.max(gy, this.explorer.root.position.y - dt * 6);
      this.explorer.root.position.set(this.pos.x, y, this.pos.z);
      this.struggle = 0;
    }
    this.explorer.root.rotation.y = this.heading;
    this.explorer.animate(this.walk, this.moving, !!prey.heldBy, t);
    prey.pos.copy(this.explorer.root.position).add(V(0, 0.85, 0));
    prey.speed = sneaking ? 0 : v;

    // thrown lure
    if (this.lureLife > 0) {
      this.lureLife -= dt;
      const held = this.lurePrey.heldBy;
      const before = this.lure.position.clone();
      if (held) this.lure.position.lerp(held.tipWorld(V()), Math.min(1, dt * 14));
      else {
        this.lureVel.y -= 9.8 * dt;
        this.lure.position.addScaledVector(this.lureVel, dt);
        const gy = groundHeight(this.lure.position.x, this.lure.position.z) + 0.18;
        if (this.lure.position.y < gy) {
          this.lure.position.y = gy;
          this.lureVel.y = Math.abs(this.lureVel.y) * 0.4;
          this.lureVel.x *= 0.6;
          this.lureVel.z *= 0.6;
        }
      }
      this.lure.rotation.x += dt * 4;
      this.lurePrey.pos.copy(this.lure.position);
      this.lurePrey.speed = before.distanceTo(this.lure.position) / Math.max(dt, 0.001);
      if (this.lureLife <= 0) {
        this.lure.visible = false;
        this.lurePrey.heldBy = null;
      }
    }

    let near = -1,
      nd = 9;
    let danger = 0;
    this.plants.forEach((p, i) => {
      const dp = Math.hypot(p.group.position.x - prey.pos.x, p.group.position.z - prey.pos.z);
      if (dp < nd) {
        nd = dp;
        near = i;
      }
      const dl = this.lureLife > 0 ? p.group.position.distanceTo(this.lure.position) : Infinity;
      // whichever is moving and closest gets its attention
      const bait = this.lurePrey.heldBy === p || (dl < p.detect && (dl < dp || prey.speed < 0.4) && prey.heldBy !== p);
      const ev = p.update(dt, t, bait ? this.lurePrey : prey);
      if (ev === "strike" && dp < 11) this.shake = p instanceof Burrower ? 0.45 : 0.15;
      if (ev === "grab" && !bait) {
        this.catches++;
        this.struggle = 0;
        this.shake = 0.3;
      }
      if (ev === "release" && this.tour && i === this.tourIndex) this.tourTimer = Math.max(this.tourTimer, 7);
      if (ev === "release" && !bait && dp < 5) this.pos.addScaledVector(V(prey.pos.x - p.group.position.x, 0, prey.pos.z - p.group.position.z).normalize(), 0.8);
      if (p.phase !== "disguised" && dp < p.detect + 1) danger = Math.max(danger, p.reach * 0.35);
    });
    if (prey.heldBy) danger = 0.6 + Math.sin(t * 8) * 0.1;
    this.worldTick(t);

    // camera
    const focus = this.explorer.root.position.clone().add(V(0, 1.2, 0));
    let dist = this.orbit.dist;
    if (near >= 0 && this.plants[near].phase !== "disguised") {
      const c = this.plants[near].group.position.clone().add(V(0, 2, 0));
      focus.lerp(c, 0.45 * this.plants[near].wake);
      dist += 1.2 * this.plants[near].wake;
    }
    if (this.camera.aspect < 1) dist *= 1.35;
    const { yaw, pitch } = this.orbit;
    const want = V(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(dist).add(focus);
    want.y = Math.max(0.5, want.y);
    this.camera.position.lerp(want, render ? Math.min(1, dt * 5) : 0.2);
    this.camFocus.lerp(focus, render ? Math.min(1, dt * 5) : 0.2);
    this.camera.lookAt(this.camFocus);
    this.shake *= Math.exp(-dt * 4);
    this.camera.position.x += Math.sin(t * 61) * this.shake * 0.25;
    this.camera.position.y += Math.sin(t * 47) * this.shake * 0.25;
    this.sun.position.set(focus.x + 6, 12, focus.z + 7);
    this.sun.target.position.set(focus.x, 0, focus.z);

    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.1;
      this.onHud({
        near: nd < 9 ? near : -1,
        phases: this.plants.map((p) => p.phase),
        held: prey.heldBy ? this.plants.indexOf(prey.heldBy) : -1,
        struggle: this.struggle,
        catches: this.catches,
        tour: this.tour,
      });
    }
    if (render) {
      this.stage.grade.uniforms.uDanger.value = danger * 0.6;
      this.stage.render(this.field, this.camera);
    }
  }
  private camFocus = V(0, 1.2, 0);

  private stepLab(dt: number, render = true) {
    const p = this.labPlant(this.labIndex);
    const t = this.clock;
    let attack = this.labState === "attack";
    if (this.labState === "cycle") attack = t % 6.5 > 2;
    const to = (v: number, g: number, r: number) => (v < g ? Math.min(g, v + r * dt) : Math.max(g, v - r * dt));
    if (attack) {
      p.wake = to(p.wake, 1, 1.3);
      if (p.wake > 0.7) p.reach = to(p.reach, 1, 1.1);
      p.snap = to(p.snap, p.reach > 0.95 ? 0.2 : 0, 1);
    } else {
      p.reach = to(p.reach, 0, 1.1);
      p.snap = to(p.snap, 0, 1);
      if (p.reach < 0.2) p.wake = to(p.wake, 0, 1);
    }
    p.target.copy(p.labTarget);
    if (this.labState === "cycle") {
      p.target.x += Math.sin(t * 1.7) * 0.5;
      p.target.y += Math.sin(t * 2.3) * 0.25;
    }
    p.animate(t);
    this.dummy.root.visible = attack;
    this.dummy.root.position.copy(p.target).setY(Math.max(0, p.target.y - 0.85));
    this.dummy.root.lookAt(0, this.dummy.root.position.y, 0);
    this.dummy.animate(0, 0, p.reach > 0.9, t);

    const o = this.labOrbit,
      g = this.labGoal,
      a = Math.min(1, dt * 5);
    o.yaw += (g.yaw - o.yaw) * a;
    o.pitch += (g.pitch - o.pitch) * a;
    o.dist += (g.dist - o.dist) * a;
    o.target.lerp(g.target, a);
    this.camera.position.set(Math.sin(o.yaw) * Math.cos(o.pitch), Math.sin(o.pitch), Math.cos(o.yaw) * Math.cos(o.pitch)).multiplyScalar(o.dist).add(o.target);
    this.camera.position.y = Math.max(0.25, this.camera.position.y);
    this.camera.lookAt(o.target);
    if (render) {
      this.stage.grade.uniforms.uDanger.value = 0;
      this.stage.render(this.lab, this.camera);
    }
  }
}
