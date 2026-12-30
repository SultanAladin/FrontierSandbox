import * as THREE from "three";
import { Stage } from "./engine/stage";
import { V, clamp, blob, C } from "./engine/geo";
import { Creature } from "./plants/base";
import { Snapper } from "./plants/snapper";
import { Honeyneedle } from "./plants/honeyneedle";
import { Burrower } from "./plants/burrower";
import { Lily } from "./plants/lily";
import { Orchid } from "./plants/orchid";
import { VineRunner } from "./plants/runner";
import { Field, groundHeight } from "./world/field";
import { Explorer } from "./world/explorer";

export type Mode = "explore" | "studio";
export type View = "front" | "side" | "rear" | "close" | "top";
export interface Hud {
  grabbed: string | null;
  struggle: number;
  hunting: string[];
  notice: string;
  escapes: number;
  caught: number;
}

const PLACES: [number, number, number][] = [
  [-9.5, -3.5, 1.15], // snapper
  [9.5, -3, -1.15], // honeyneedle
  [0, -13.5, 0], // burrower
  [-9.5, 9, 2.25], // lily
  [9.5, 9.5, -2.3], // orchid
  [0, 16, Math.PI], // runner
];
const START = V(0, 0, 3);
const BG = new THREE.Color(0x35584c);
const STUDIO_BG = new THREE.Color(0x26343a);

export class Game {
  stage: Stage;
  creatures: Creature[];
  field: Field;
  explorer = new Explorer();
  mode: Mode = "explore";
  selected = 0;
  attack = false;
  view: View = "front";
  onHud: (h: Hud) => void = () => {};

  private sky: THREE.Mesh;
  private pedestal = new THREE.Group();
  private lure: THREE.Mesh;
  private lureVel = V();
  private lureLife = 0;
  private pos = START.clone();
  private heading = Math.PI;
  private goal: THREE.Vector3 | null = null;
  private keys = new Set<string>();
  private yaw = 0;
  private pitch = 0.3;
  private dist = 8.5;
  private orbit = { yaw: 0, pitch: 0.2, dist: 8, focus: V() };
  private grab: { c: Creature; t: number; from: THREE.Vector3 } | null = null;
  private hud: Hud = { grabbed: null, struggle: 0, hunting: [], notice: "", escapes: 0, caught: 0 };
  private noticeT = 0;
  private immune = 0;
  private time = 0;
  private studioE = 0;
  private studioS = 0;
  private last = 0;
  private raf = 0;
  paused = false;
  private cleanup: (() => void)[] = [];

  constructor(private canvas: HTMLCanvasElement) {
    this.stage = new Stage(canvas);
    const scene = this.stage.scene;
    scene.fog = new THREE.FogExp2(BG.getHex(), 0.021);
    scene.background = BG.clone();

    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(180, 32, 20),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
        vertexShader: `varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
        fragmentShader: `varying vec3 vP; void main(){ vec3 d=normalize(vP); float h=d.y;
          vec3 c=mix(vec3(0.036,0.098,0.072), vec3(0.16,0.34,0.27), smoothstep(0.0,0.18,h)*(1.0-smoothstep(0.2,0.7,h)));
          c=mix(c, vec3(0.015,0.045,0.06), smoothstep(0.25,0.9,h));
          c+=vec3(0.5,0.62,0.4)*pow(max(dot(d,normalize(vec3(-0.35,0.3,-0.9))),0.0),14.0)*0.55;
          gl_FragColor=vec4(c,1.0);} `,
      }),
    );
    scene.add(this.sky);

    this.creatures = [new Snapper(), new Honeyneedle(), new Burrower(), new Lily(), new Orchid(), new VineRunner()];
    this.creatures.forEach((c, i) => {
      const [x, z, ry] = PLACES[i];
      c.group.position.set(x, groundHeight(x, z), z);
      c.group.rotation.y = ry;
      scene.add(c.group);
      c.apply(0);
    });
    this.field = new Field(PLACES.map(([x, z]) => ({ x, z, r: 2.5 })).concat({ x: 0, z: 3, r: 1.6 }));
    scene.add(this.field.group, this.explorer.group);

    const disc = new THREE.Mesh(new THREE.CylinderGeometry(7, 7.3, 0.3, 96), new THREE.MeshStandardMaterial({ color: 0x1a1a12, roughness: 1, envMapIntensity: 0.25 }));
    disc.position.y = -0.17;
    disc.receiveShadow = true;
    this.pedestal.add(disc);
    this.pedestal.visible = false;
    scene.add(this.pedestal);

    this.lure = new THREE.Mesh(blob(0.14, 0.5, 14, () => C(0xffd070), 16, 12), new THREE.MeshStandardMaterial({ vertexColors: true, emissive: 0xff9020, emissiveIntensity: 2 }));
    this.lure.visible = false;
    scene.add(this.lure);

    this.bind();
    this.resize();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.cleanup.forEach((f) => f());
    this.stage.renderer.dispose();
  }

  private listen<K extends keyof WindowEventMap>(el: Window | HTMLElement, type: K, fn: (e: WindowEventMap[K]) => void, opt?: AddEventListenerOptions) {
    el.addEventListener(type, fn as EventListener, opt);
    this.cleanup.push(() => el.removeEventListener(type, fn as EventListener));
  }

  private bind() {
    this.listen(window, "resize", () => this.resize());
    this.listen(window, "keydown", (e) => {
      if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === "Space") this.struggle();
      if (e.code === "KeyF") this.throwLure();
    });
    this.listen(window, "keyup", (e) => this.keys.delete(e.code));
    this.listen(window, "blur", () => this.keys.clear());
    let down: { x: number; y: number; moved: number } | null = null;
    this.listen(this.canvas, "pointerdown", (e) => {
      down = { x: e.clientX, y: e.clientY, moved: 0 };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.listen(this.canvas, "pointermove", (e) => {
      if (!down) return;
      const dx = e.clientX - down.x, dy = e.clientY - down.y;
      down.x = e.clientX;
      down.y = e.clientY;
      down.moved += Math.abs(dx) + Math.abs(dy);
      if (this.mode === "explore") {
        this.yaw -= dx * 0.005;
        this.pitch = clamp(this.pitch + dy * 0.004, 0.05, 1.2);
      } else {
        this.orbit.yaw -= dx * 0.007;
        this.orbit.pitch = clamp(this.orbit.pitch + dy * 0.005, -0.05, 1.54);
      }
    });
    this.listen(this.canvas, "pointerup", (e) => {
      if (down && down.moved < 6 && this.mode === "explore") {
        const r = this.canvas.getBoundingClientRect();
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.stage.camera);
        const hit = ray.ray.intersectPlane(new THREE.Plane(V(0, 1, 0), 0), V());
        if (hit) this.goal = hit;
      }
      down = null;
    });
    this.listen(
      this.canvas,
      "wheel",
      (e) => {
        e.preventDefault();
        const f = Math.exp(e.deltaY * 0.001);
        if (this.mode === "explore") this.dist = clamp(this.dist * f, 3.5, 22);
        else this.orbit.dist = clamp(this.orbit.dist * f, 1.2, 24);
      },
      { passive: false },
    );
  }

  resize() {
    const p = this.canvas.parentElement!;
    const ratio = Math.min(window.devicePixelRatio, [1.6, 1, 0.75][this.quality] ?? 1);
    this.stage.resize(p.clientWidth || 800, p.clientHeight || 600, ratio);
  }

  struggle() {
    if (this.grab) this.hud.struggle = Math.min(1, this.hud.struggle + 0.14);
  }

  throwLure() {
    if (this.mode !== "explore" || this.grab) return;
    const f = V(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.heading = Math.atan2(f.x, f.z);
    this.lure.position.copy(this.pos).add(V(0, 1.4, 0));
    this.lureVel.copy(f).multiplyScalar(8).add(V(0, 4, 0));
    this.lureLife = 4.5;
    this.lure.visible = true;
  }

  private say(msg: string) {
    this.hud.notice = msg;
    this.noticeT = 3;
  }

  setKey(code: string, down: boolean) {
    if (down) this.keys.add(code);
    else this.keys.delete(code);
  }

  /** teleport just outside a creature's trigger radius, facing it */
  visit(i: number) {
    const c = this.creatures[i].group.position;
    const inward = V(-c.x, 0, 3 - c.z).normalize();
    this.release();
    this.pos.copy(c).addScaledVector(inward, this.creatures[i].info.trigger + 1.2).setY(0);
    this.yaw = Math.atan2(inward.x, inward.z);
    this.heading = this.yaw + Math.PI;
    this.goal = null;
    this.say(`${this.creatures[i].info.name} is somewhere ahead — walk closer`);
  }

  /* ---------------- studio ---------------- */
  setMode(mode: Mode) {
    this.mode = mode;
    this.release();
    this.goal = null;
    this.creatures.forEach((c) => {
      c.e = c.s = c.w = c.memory = 0;
      c.group.visible = true;
    });
    if (mode === "studio") {
      this.studioE = this.studioS = this.attack ? 1 : 0;
      this.select(this.selected);
    } else {
      this.environmentFor(false);
      this.stage.shadowFocus(V(), 24);
      this.lure.visible = false;
      this.lureLife = 0;
    }
  }

  private environmentFor(studio: boolean) {
    const scene = this.stage.scene;
    this.field.group.visible = !studio;
    this.sky.visible = !studio;
    this.pedestal.visible = studio;
    (scene.background as THREE.Color).copy(studio ? STUDIO_BG : BG);
    (scene.fog as THREE.FogExp2).density = studio ? 0 : 0.021;
  }

  select(i: number) {
    this.selected = i;
    if (this.mode !== "studio") return;
    this.environmentFor(true);
    this.creatures.forEach((c, k) => {
      c.group.visible = k === i;
      c.e = c.s = c.w = 0;
      if (k !== i) c.apply(this.time);
    });
    const c = this.creatures[i];
    this.pedestal.position.copy(c.group.position);
    this.stage.shadowFocus(c.group.position, 8);
    this.setView(this.view);
  }

  setAttack(a: boolean) {
    this.attack = a;
    this.setView(this.view);
  }

  private victimLocal(c: Creature) {
    return V(0, 1.15, c.info.reach);
  }

  /** pose selected creature fully and frame it */
  private frame(c: Creature, view: View, attack: boolean, aspect: number) {
    const prev = [c.e, c.s, c.w];
    c.e = c.s = c.w = attack ? 1 : 0;
    c.aim.copy(this.victimLocal(c));
    c.apply(this.time);
    c.group.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const corners: THREE.Vector3[] = [];
    c.group.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox!;
      for (let k = 0; k < 8; k++) {
        const q = V(k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.y : b.min.y, k & 4 ? b.max.z : b.min.z).applyMatrix4(m.matrixWorld);
        q.y = Math.max(q.y, c.group.position.y);
        corners.push(q);
        box.expandByPoint(q);
      }
    });
    if (attack) {
      // keep the victim in frame
      const v = c.group.localToWorld(V(0, 0, c.info.reach));
      for (const y of [0, 1.8]) {
        corners.push(v.clone().setY(v.y + y));
        box.expandByPoint(corners[corners.length - 1]);
      }
    }
    [c.e, c.s, c.w] = prev;
    const ry = c.group.rotation.y;
    const yaw = ry + { front: attack ? 0.42 : 0, side: Math.PI / 2, rear: Math.PI, close: 0.5, top: 0 }[view];
    const pitch = { front: 0.14, side: 0.14, rear: 0.2, close: 0.22, top: 1.52 }[view];
    const fov = (this.stage.camera.fov * Math.PI) / 360;
    if (view === "close") {
      const f = attack ? c.closeAttack : c.closeRest;
      const focus = c.group.localToWorld(f.p.clone());
      return { focus, yaw, pitch, dist: (f.r / Math.tan(fov) / Math.min(1, aspect)) * 1.12 };
    }
    const focus = box.getCenter(V());
    const right = V(Math.cos(yaw), 0, -Math.sin(yaw));
    const toCam = V(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const up = V().crossVectors(toCam, right);
    let dist = 1;
    for (const p of corners) {
      const q = p.clone().sub(focus);
      const need = Math.max(Math.abs(q.dot(right)) / (Math.tan(fov) * aspect), Math.abs(q.dot(up)) / Math.tan(fov)) + q.dot(toCam);
      dist = Math.max(dist, need);
    }
    return { focus, yaw, pitch, dist: dist * 1.02 };
  }

  setView(view: View) {
    this.view = view;
    if (this.mode !== "studio") return;
    const c = this.creatures[this.selected];
    const f = this.frame(c, view, this.attack, this.stage.camera.aspect);
    this.orbit = { yaw: f.yaw, pitch: f.pitch, dist: f.dist * 1.08, focus: f.focus };
  }

  private placeCamera(focus: THREE.Vector3, yaw: number, pitch: number, dist: number) {
    const cam = this.stage.camera;
    cam.position.set(focus.x + Math.sin(yaw) * Math.cos(pitch) * dist, focus.y + Math.sin(pitch) * dist, focus.z + Math.cos(yaw) * Math.cos(pitch) * dist);
    cam.lookAt(focus);
    this.rimFrom(yaw);
  }

  private rimFrom(yaw: number) {
    this.stage.rimLight.position.set(-Math.sin(yaw + 0.6) * 12, 7, -Math.cos(yaw + 0.6) * 12);
    if (this.mode === "studio") {
      // key light travels with the camera so every side is readable
      this.stage.sun.position.copy(this.stage.sun.target.position).add(V(Math.sin(yaw - 0.7) * 11, 15, Math.cos(yaw - 0.7) * 11));
    }
  }

  /* ---------------- proofs ---------------- */
  renderProof(i: number, view: View, attack: boolean, w = 640, h = 520): string {
    const wasMode = this.mode, wasSel = this.selected, wasAttack = this.attack;
    this.paused = true;
    this.mode = "studio";
    this.stage.resize(w, h, 1);
    this.environmentFor(true);
    this.creatures.forEach((c, k) => (c.group.visible = k === i));
    const c = this.creatures[i];
    const t = 2.2;
    const keepT = this.time;
    this.time = t;
    this.pedestal.position.copy(c.group.position);
    this.stage.shadowFocus(c.group.position, 8);
    const f = this.frame(c, view, attack, w / h);
    c.e = c.s = c.w = attack ? 1 : 0;
    c.aim.copy(this.victimLocal(c));
    c.apply(t);
    this.explorer.group.visible = attack && view !== "close";
    if (attack) {
      this.explorer.group.position.copy(c.group.localToWorld(V(0, 0, c.info.reach)));
      this.explorer.group.rotation.y = c.group.rotation.y + Math.PI;
      this.explorer.animate(0, 0, true, t);
    }
    this.placeCamera(f.focus, f.yaw, f.pitch, f.dist);
    this.stage.danger = 0;
    this.stage.render();
    const url = this.canvas.toDataURL("image/jpeg", 0.92);
    c.e = c.s = c.w = 0;
    this.time = keepT;
    this.explorer.group.visible = true;
    this.mode = wasMode;
    this.selected = wasSel;
    this.attack = wasAttack;
    this.resize();
    this.paused = false;
    this.setMode(wasMode);
    return url;
  }

  /** frame of the whole living field (used for captures) */
  renderField(w: number, h: number, cam: [number, number, number], look: [number, number, number], seconds: number, at?: [number, number]) {
    this.paused = true;
    this.setMode("explore");
    if (at) this.pos.set(at[0], 0, at[1]);
    for (let k = 0; k < seconds * 30; k++) this.stepExplore(1 / 30);
    this.stage.resize(w, h, 1);
    this.stage.camera.position.set(...cam);
    this.stage.camera.lookAt(...look);
    this.stage.render();
    return this.canvas.toDataURL("image/jpeg", 0.92);
  }

  /* ---------------- simulation ---------------- */
  private release() {
    if (this.grab) {
      this.grab.c.cooldown = 4;
      this.grab = null;
    }
    this.hud.grabbed = null;
    this.hud.struggle = 0;
    this.explorer.group.rotation.set(0, this.heading, 0);
    this.stage.danger = 0;
  }

  private stepExplore(dt: number) {
    this.time += dt;
    const t = this.time;
    this.immune = Math.max(0, this.immune - dt);
    let speed = 0;
    if (!this.grab) {
      const k = this.keys;
      const f = (k.has("KeyW") || k.has("ArrowUp") ? 1 : 0) - (k.has("KeyS") || k.has("ArrowDown") ? 1 : 0);
      const r = (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0) - (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0);
      const move = V(-Math.sin(this.yaw) * f + Math.cos(this.yaw) * r, 0, -Math.cos(this.yaw) * f - Math.sin(this.yaw) * r);
      if (f || r) this.goal = null;
      else if (this.goal) {
        move.copy(this.goal).sub(this.pos).setY(0);
        if (move.length() < 0.2) {
          this.goal = null;
          move.set(0, 0, 0);
        }
      }
      if (move.lengthSq() > 0.001) {
        const creep = k.has("KeyC");
        speed = creep ? 1.2 : k.has("ShiftLeft") || k.has("ShiftRight") ? 6 : 3.4;
        move.normalize();
        this.pos.addScaledVector(move, speed * dt);
        const d = Math.hypot(this.pos.x, this.pos.z);
        if (d > 24) this.pos.multiplyScalar(24 / d);
        const want = Math.atan2(move.x, move.z);
        this.heading += Math.atan2(Math.sin(want - this.heading), Math.cos(want - this.heading)) * Math.min(1, dt * 10);
      }
      // bodies of the plants are solid
      for (const c of this.creatures) {
        const d = V(this.pos.x - c.group.position.x, 0, this.pos.z - c.group.position.z);
        const l = d.length();
        if (l < 1.5) this.pos.addScaledVector(d.normalize(), 1.5 - l);
      }
      this.pos.y = groundHeight(this.pos.x, this.pos.z);
      this.explorer.group.position.copy(this.pos);
      this.explorer.group.rotation.set(0, this.heading, 0);
    }

    const lureOn = this.lureLife > 0;
    if (lureOn) {
      this.lureLife -= dt;
      this.lureVel.y -= 7 * dt;
      this.lure.position.addScaledVector(this.lureVel, dt);
      const gy = groundHeight(this.lure.position.x, this.lure.position.z) + 0.14;
      if (this.lure.position.y < gy) {
        this.lure.position.y = gy;
        this.lureVel.y = Math.abs(this.lureVel.y) * 0.55;
        this.lureVel.multiplyScalar(0.75);
      }
      this.lure.rotation.x += dt * 6;
    }
    this.lure.visible = lureOn;

    this.hud.hunting = [];
    for (const c of this.creatures) {
      c.cooldown = Math.max(0, c.cooldown - dt);
      const origin = c.group.position;
      const dPlayer = Math.hypot(this.pos.x - origin.x, this.pos.z - origin.z);
      const dLure = lureOn ? Math.hypot(this.lure.position.x - origin.x, this.lure.position.z - origin.z) : 99;
      const holding = this.grab?.c === c;
      // motion sensing: moving prey in range, or anything brushing close
      const sensesPlayer = !this.grab && this.immune <= 0 && ((dPlayer < c.info.trigger && speed > 1.5) || dPlayer < c.info.trigger * 0.5);
      const sensesLure = dLure < c.info.trigger && this.lureVel.lengthSq() > 0.3;
      if (c.cooldown <= 0 && (sensesPlayer || sensesLure)) c.memory = 2.2;
      else c.memory = Math.max(0, c.memory - dt);
      const lureTarget = dLure < c.info.trigger && (sensesLure || dLure < dPlayer);
      const aroused = holding || (c.cooldown <= 0 && c.memory > 0 && (lureTarget || dPlayer < c.info.trigger + 1.5));

      const world = lureTarget && !holding ? this.lure.position.clone() : this.pos.clone().add(V(0, 1.12, 0));
      c.group.updateMatrixWorld();
      const local = c.group.worldToLocal(world);
      // prey behind the plant: turn toward it
      if (c.e < 0.05 && !aroused) {
        c.group.rotation.y = PLACES[this.creatures.indexOf(c)][2];
      } else if (aroused && !holding) {
        const want = Math.atan2(local.x, local.z);
        c.group.rotation.y += clamp(want, -1, 1) * Math.min(1, dt * 2.5);
      }
      c.aim.lerp(local, holding ? 1 : Math.min(1, dt * 6));

      c.e = clamp(c.e + (aroused ? dt / 0.85 : -dt / 1.8));
      const striking = aroused && c.e > 0.75;
      c.s = clamp(c.s + (striking ? dt / 0.75 : -dt / 0.9));
      c.w = clamp(c.w + (holding ? dt / 0.55 : -dt / 0.5));
      // far-off dormant plants update at a lower rate
      // dormant plants only sway, so they can update less often
      this.frameNo++;
      if (c.e > 0 || this.frameNo % (dPlayer < 11 ? 2 : 5) === 0) c.apply(t);
      if (c.e > 0.2) this.hud.hunting.push(c.info.name);

      if (!this.grab && striking && c.s > 0.97) {
        const inReach = Math.hypot(c.aim.x, c.aim.z) < c.info.trigger + 0.5;
        if (lureTarget && inReach) {
          this.lureLife = 0;
          c.memory = 0;
          c.cooldown = 2.5;
          this.say(`${c.info.name} snatched your lure!`);
        } else if (!lureTarget && inReach && this.immune <= 0) {
          this.grab = { c, t: 0, from: this.pos.clone() };
          this.hud.grabbed = c.info.name;
          this.hud.struggle = 0.15;
          this.goal = null;
          this.hud.notice = "";
        }
      }
    }

    if (this.grab) {
      const g = this.grab;
      g.t += dt;
      const maw = g.c.group.localToWorld(g.c.maw.clone());
      const pull = clamp((g.t - 0.8) / 5.2);
      const lift = clamp(g.t / 0.8);
      this.pos.copy(g.from).lerp(V(maw.x, g.from.y, maw.z), pull * 0.82);
      this.pos.y = groundHeight(this.pos.x, this.pos.z) + lift * 0.45 + pull * Math.max(0, maw.y - 1.6);
      this.explorer.group.position.copy(this.pos);
      this.explorer.group.rotation.set(Math.sin(t * 8) * 0.18, this.heading + Math.sin(t * 5) * 0.4, Math.sin(t * 9) * 0.2);
            this.stage.danger = 0.3 + pull * 0.6 + Math.sin(t * 6) * 0.08;
      if (this.hud.struggle < 1) this.hud.struggle = Math.max(0, this.hud.struggle - dt * 0.12);
      if (this.hud.struggle >= 1) {
        const away = this.pos.clone().sub(g.c.group.position).setY(0).normalize();
        this.pos.addScaledVector(away, 2.8);
        this.say("You tore free! Run!");
        this.hud.escapes++;
        this.immune = 2.5;
        this.release();
      } else if (g.t > 6.2) {
        // (meter is checked before it decays)
        this.hud.caught++;
        this.say(`Devoured by the ${g.c.info.name}…`);
        this.release();
        g.c.cooldown = 7;
        this.pos.copy(START);
        this.immune = 2;
        this.yaw = 0;
      }
    }
    this.explorer.animate(dt, speed, !!this.grab, t);
    this.field.update(t);
  }

  private stepStudio(dt: number) {
    this.time += dt;
    const c = this.creatures[this.selected];
    const want = this.attack ? 1 : 0;
    this.studioE = clamp(this.studioE + (want ? dt / 0.9 : this.studioS > 0.3 ? 0 : -dt / 1.2));
    this.studioS = clamp(this.studioS + (want && this.studioE > 0.75 ? dt / 0.9 : want ? 0 : -dt / 0.8));
    c.e = this.studioE;
    c.s = this.studioS;
    c.w = clamp((this.studioS - 0.55) / 0.45);
    c.aim.copy(this.victimLocal(c));
    c.apply(this.time);
    this.explorer.group.visible = this.attack && this.view !== "close";
    this.explorer.group.position.copy(c.group.localToWorld(V(0, 0, c.info.reach)));
    this.explorer.group.rotation.set(0, c.group.rotation.y + Math.PI, 0);
    this.explorer.animate(dt, 0, this.studioS > 0.9, this.time);
    this.field.update(this.time);
  }

  private hudT = 0;
  private frameNo = 0;
  private slow = 0;
  private quality = 0;
  /** step resolution and shadow detail down on slower GPUs; geometry is never reduced */
  private adapt(dt: number) {
    if (this.quality >= 2) return;
    this.slow = dt > 0.028 ? this.slow + dt : Math.max(0, this.slow - dt * 0.5);
    if (this.slow < 3) return;
    this.slow = 0;
    this.quality++;
    this.resize();
    if (this.quality === 2) {
      this.stage.sun.shadow.mapSize.set(1024, 1024);
      this.stage.sun.shadow.map?.dispose();
      this.stage.sun.shadow.map = null;
    }
  }
  private loop(now: number) {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - (this.last || now)) / 1000);
    this.last = now;
    if (this.paused) return;
    if (this.mode === "explore") {
      this.explorer.group.visible = true;
      this.stepExplore(dt);
      const focus = this.pos.clone().add(V(0, 1.7, 0));
      this.placeCamera(focus, this.yaw, this.pitch, this.dist);
      const cam = this.stage.camera.position;
      const cr = Math.hypot(cam.x, cam.z);
      if (cr > 23) {
        cam.x *= 23 / cr;
        cam.z *= 23 / cr;
        this.stage.camera.lookAt(focus);
      }
      this.adapt(dt);
      this.stage.camera.position.y = Math.max(this.stage.camera.position.y, groundHeight(this.stage.camera.position.x, this.stage.camera.position.z) + 0.5);
      this.noticeT -= dt;
      if (this.noticeT <= 0) this.hud.notice = "";
      this.hudT += dt;
      if (this.hudT > 0.1) {
        this.hudT = 0;
        this.onHud({ ...this.hud });
      }
    } else {
      this.stepStudio(dt);
      this.stage.danger = 0;
      this.placeCamera(this.orbit.focus, this.orbit.yaw, this.orbit.pitch, this.orbit.dist);
    }
    this.stage.render();
  }
}
