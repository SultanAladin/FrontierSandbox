import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { V, clamp, lerp, smooth, blob, rng } from "./geo";
import { uTime, M, mesh } from "./materials";
import { Predator } from "./parts";
import { buildEnvironment, groundHeight } from "./environment";
import { Explorer } from "./explorer";
import { Snapper } from "./species/snapper";
import { Honeyneedle } from "./species/honeyneedle";
import { Burrower } from "./species/burrower";
import { TendrilLily } from "./species/lily";
import { SnapOrchid } from "./species/orchid";
import { VineRunner } from "./species/runner";

export const FACTORIES: (() => Predator)[] = [
  () => new Snapper(),
  () => new Honeyneedle(),
  () => new Burrower(),
  () => new TendrilLily(),
  () => new SnapOrchid(),
  () => new VineRunner(),
];

export type View = "front" | "side" | "rear" | "top" | "close";
export const VIEWS: View[] = ["front", "side", "rear", "close", "top"];
export type Mode = "field" | "studio";
type Phase = "rest" | "wake" | "strike" | "hold" | "linger" | "retract" | "cool";

export interface HudState {
  phases: Phase[];
  held: string | null;
  struggle: number;
  pull: number;
  message: string;
  caught: number;
  escaped: number;
}

interface Victim {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  held: Hunter | null;
  isPlayer: boolean;
  obj: THREE.Object3D;
  dead: boolean;
  life: number;
}

interface Hunter {
  p: Predator;
  phase: Phase;
  t: number;
  a: number;
  victim: Victim | null;
  aim: THREE.Vector3;
  home: THREE.Vector3;
  grabFrom: THREE.Vector3;
}

const PLACES: [number, number][] = [
  [-7.5, -9],
  [8, -9.5],
  [0, -18],
  [-13.5, 2.5],
  [13, 3],
  [2.5, 13],
];

/** scrubs any invalid / runaway HDR texel before it can smear through bloom */
const Sanitize = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
  void main(){
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    if (!(c.r >= 0.0 && c.g >= 0.0 && c.b >= 0.0) || isinf(c.r + c.g + c.b)) c = vec3(0.0);
    gl_FragColor = vec4(min(c, vec3(6.0)), 1.0);
  }`,
};

const Grade = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uDanger: { value: 0 } },
  vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime; uniform float uDanger; varying vec2 vUv;
  void main(){
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    float d = distance(vUv, vec2(.5));
    c *= mix(1.0, .5, smoothstep(.34, .85, d));
    c = mix(c, c * vec3(1.5,.45,.45), uDanger * smoothstep(.2,.75,d));
    float l = dot(c, vec3(.299,.587,.114));
    c += mix(vec3(-.004,.006,.012), vec3(.014,.004,-.008), smoothstep(.05,.7,l));
    c += (fract(sin(dot(vUv*(1.0+fract(uTime)), vec2(12.9898,78.233)))*43758.5453)-.5) * .006;
    gl_FragColor = vec4(c,1.);
  }`,
};

function sky(top: number, horizon: number, glow: number) {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { a: { value: new THREE.Color(top) }, b: { value: new THREE.Color(horizon) }, g: { value: new THREE.Color(glow) } },
    vertexShader: "varying vec3 d; void main(){ d=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
    fragmentShader: `uniform vec3 a; uniform vec3 b; uniform vec3 g; varying vec3 d;
      void main(){ vec3 c = mix(b,a,smoothstep(0.,.6,d.y)); c += g*pow(max(dot(d, normalize(vec3(-.3,.35,-1.))),0.),5.); gl_FragColor=vec4(c,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(90, 32, 16), m);
}

function lights(scene: THREE.Scene, studio: boolean) {
  const sun = new THREE.DirectionalLight(0xfff0d8, studio ? 2.6 : 2.5);
  sun.position.set(5, 11, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = studio ? 9 : 20;
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: 45 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  const rim = new THREE.DirectionalLight(studio ? 0x9ad0ff : 0x70ffd0, studio ? 1.8 : 1.5);
  rim.position.set(-6, 5, -8);
  const hemi = new THREE.HemisphereLight(studio ? 0xc0d0e8 : 0x9ad8c8, studio ? 0x2a2018 : 0x1a1408, studio ? 1.1 : 0.95);
  scene.add(sun, sun.target, rim, hemi);
  return sun;
}

/** bounding box of what is actually visible (handles morphs and instances) */
export function visibleBounds(root: THREE.Object3D, box = new THREE.Box3()) {
  root.updateMatrixWorld(true);
  const v = V(), ib = new THREE.Box3();
  root.traverseVisible((o) => {
    if (o instanceof THREE.InstancedMesh) {
      o.computeBoundingBox();
      ib.copy(o.boundingBox!).applyMatrix4(o.matrixWorld);
      box.union(ib);
    } else if (o instanceof THREE.Mesh) {
      const pos = o.geometry.getAttribute("position");
      const step = Math.max(1, Math.floor(pos.count / 400));
      for (let i = 0; i < pos.count; i += step) {
        o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld);
        if (v.y > -0.12) box.expandByPoint(v);
      }
    }
  });
  return box;
}

export class Game {
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  renderPass: RenderPass;
  bloom: UnrealBloomPass;
  grade: ShaderPass;
  camera = new THREE.PerspectiveCamera(46, 1, 0.1, 200);
  scene = new THREE.Scene();
  studio = new THREE.Scene();
  sun: THREE.DirectionalLight;
  env: ReturnType<typeof buildEnvironment>;
  hunters: Hunter[] = [];
  player = new Explorer();
  victims: Victim[] = [];
  me: Victim;
  studioPlants: (Predator | null)[] = FACTORIES.map(() => null);
  dummy = new Explorer();

  mode: Mode = "field";
  studioIndex = 0;
  studioAttack = 0;
  studioTarget = 0;
  studioAuto = false;
  view: View = "front";
  yaw = 0;
  pitch = 0.36;
  dist = 8.5;
  sOrbit = { yaw: 0, pitch: 0.15, dist: 9, target: V(0, 1.6, 1) };

  keys = new Set<string>();
  walkTo: THREE.Vector3 | null = null;
  struggle = 0;
  pull = 0;
  caught = 0;
  escaped = 0;
  message = "";
  messageT = 0;
  time = 0;
  frame = 0;
  raf = 0;
  last = 0;
  paused = false;
  onHud: (s: HudState) => void = () => {};
  canvas: HTMLCanvasElement;
  private cleanup: (() => void)[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const R = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" }));
    R.shadowMap.enabled = true;
    R.shadowMap.type = THREE.PCFSoftShadowMap;
    R.toneMapping = THREE.ACESFilmicToneMapping;
    R.toneMappingExposure = 1.05;

    // environment reflections for wet, glossy tissue
    const pm = new THREE.PMREMGenerator(R);
    const envScene = new THREE.Scene();
    envScene.add(sky(0x5a7890, 0x1a2a20, 0xfff0d0));
    for (const [x, y, z, i] of [[30, 40, 20, 6], [-40, 20, -30, 3], [0, 50, -10, 2]] as const) {
      const panel = new THREE.Mesh(new THREE.SphereGeometry(8, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(i, i, i) }));
      panel.position.set(x, y, z);
      envScene.add(panel);
    }
    const envMap = pm.fromScene(envScene, 0.04, 0.1, 120).texture;
    pm.dispose();

    this.scene.environment = this.studio.environment = envMap;
    this.scene.environmentIntensity = 0.3;
    this.studio.environmentIntensity = 0.45;

    // ---- field
    this.scene.fog = new THREE.FogExp2(0x163a34, 0.026);
    this.scene.add(sky(0x0a1c24, 0x1c4a40, 0x2a6a50));
    this.sun = lights(this.scene, false);
    const spots = PLACES.map(([x, z]) => V(x, 0, z));
    this.env = buildEnvironment(spots);
    this.scene.add(this.env.group);
    FACTORIES.forEach((make, i) => {
      const p = make();
      const home = spots[i].clone().setY(groundHeight(spots[i].x, spots[i].z) - 0.03);
      p.group.position.copy(home);
      p.group.rotation.y = Math.atan2(-home.x, -home.z);
      this.scene.add(p.group);
      this.hunters.push({ p, phase: "rest", t: 0, a: 0, victim: null, aim: V(), home, grabFrom: V() });
    });
    this.scene.add(this.player.group);
    this.me = { pos: this.player.group.position, vel: V(), held: null, isPlayer: true, obj: this.player.group, dead: false, life: 1e9 };
    this.victims.push(this.me);

    // ---- proof studio
    this.studio.fog = null;
    this.studio.add(sky(0x0c1218, 0x2a343a, 0x202830));
    lights(this.studio, true);
    const disc = new THREE.CylinderGeometry(7, 7.3, 0.3, 80);
    const n = disc.getAttribute("position").count;
    const dc = new Float32Array(n * 3);
    const rr = rng(4);
    for (let i = 0; i < n; i++) dc.set([0.025 + rr() * 0.004, 0.022, 0.019], i * 3);
    disc.setAttribute("color", new THREE.BufferAttribute(dc, 3));
    const floor = mesh(disc, M.rock, false);
    floor.position.y = -0.19;
    this.studio.add(floor, this.dummy.group);

    this.composer = new EffectComposer(R, new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 4 }));
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.42, 0.55, 0.92);
    this.grade = new ShaderPass(Grade);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(new ShaderPass(Sanitize));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.composer.addPass(this.grade);

    this.bindInput();
    this.resize();
    this.say("Walk with WASD. Movement wakes them — Shift to creep.");
  }

  private listen<K extends keyof WindowEventMap>(el: Window | HTMLElement, type: K, fn: (e: WindowEventMap[K]) => void, opt?: AddEventListenerOptions) {
    el.addEventListener(type, fn as EventListener, opt);
    this.cleanup.push(() => el.removeEventListener(type, fn as EventListener, opt));
  }

  private bindInput() {
    this.listen(window, "resize", () => this.resize());
    this.listen(window, "keydown", (e) => {
      if (e.code === "Space") {
        e.preventDefault();
        if (!e.repeat) this.fight();
      }
      if (e.code === "KeyF" && !e.repeat) this.throwProbe();
      this.keys.add(e.code);
    });
    this.listen(window, "keyup", (e) => this.keys.delete(e.code));
    this.listen(window, "blur", () => this.keys.clear());
    const c = this.canvas;
    let down: { x: number; y: number; moved: number } | null = null;
    const pts = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    this.listen(c, "pointerdown", (e) => {
      c.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      down = { x: e.clientX, y: e.clientY, moved: 0 };
    });
    this.listen(c, "pointermove", (e) => {
      const prev = pts.get(e.pointerId);
      if (!prev || !down) return;
      const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      down.moved += Math.abs(dx) + Math.abs(dy);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch) this.zoom(pinch / d);
        pinch = d;
        return;
      }
      const o = this.mode === "studio" ? this.sOrbit : this;
      o.yaw -= dx * 0.006;
      o.pitch = clamp(o.pitch + dy * 0.005, this.mode === "studio" ? -0.1 : 0.05, 1.5);
    });
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      pinch = 0;
      if (down && down.moved < 6 && this.mode === "field" && e.type === "pointerup") this.clickGround(e);
      down = null;
    };
    this.listen(c, "pointerup", up);
    this.listen(c, "pointercancel", up);
    this.listen(c, "wheel", (e) => {
      e.preventDefault();
      this.zoom(Math.exp(e.deltaY * 0.001));
    }, { passive: false });
  }

  zoom(k: number) {
    if (this.mode === "studio") this.sOrbit.dist = clamp(this.sOrbit.dist * k, 1.2, 30);
    else this.dist = clamp(this.dist * k, 3, 20);
  }

  private clickGround(e: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), this.camera);
    const hit = V();
    if (ray.ray.intersectPlane(new THREE.Plane(V(0, 1, 0), 0), hit)) this.walkTo = hit;
  }

  say(m: string, t = 3.5) {
    this.message = m;
    this.messageT = t;
  }

  fight() {
    if (this.me.held) this.struggle = Math.min(1, this.struggle + 0.13);
  }

  /** throw a glowing seed-pod: a moving object the plants will snatch */
  throwProbe() {
    if (this.mode !== "field" || this.victims.length > 4) return;
    let best = this.hunters[0], bd = 1e9;
    for (const h of this.hunters) {
      const d = h.home.distanceTo(this.me.pos) + (h.phase === "rest" ? 0 : 100);
      if (d < bd) (bd = d), (best = h);
    }
    const obj = mesh(blob(0.2, 12, 0.35, 3, (_p, n, c) => c.set(0xffa020).multiplyScalar(0.4 + n)), new THREE.MeshStandardMaterial({ vertexColors: true, emissive: 0xff8a10, emissiveIntensity: 0.9 }));
    obj.position.copy(this.me.pos).add(V(0, 1.4, 0));
    this.scene.add(obj);
    const to = best.home.clone().sub(obj.position).setY(0);
    const d = to.length();
    const travel = clamp(d - 3.6, 2, 9);
    const vel = to.normalize().multiplyScalar(travel / 1.1).setY(5);
    this.victims.push({ pos: obj.position, vel, held: null, isPlayer: false, obj, dead: false, life: 9 });
    this.say(`Lure thrown toward the ${best.p.name}.`);
  }

  /** teleport near a species (outside sense range) and walk in */
  visit(i: number) {
    if (this.me.held) return;
    const h = this.hunters[i];
    const f = V(0, 0, 1).applyQuaternion(h.p.group.quaternion);
    const side = V(f.z, 0, -f.x);
    this.me.pos.copy(h.home).addScaledVector(f, h.p.sense + 1.6).addScaledVector(side, 1.2);
    this.me.vel.set(0, 0, 0);
    this.walkTo = h.home.clone().addScaledVector(f, h.p.sense - 1.6).addScaledVector(side, 0.4);
    this.yaw = Math.atan2(f.x, f.z) + 0.55;
    this.pitch = 0.3;
    this.dist = 9.5;
    this.say(`Approaching the ${h.p.name}…`);
  }

  setMode(m: Mode) {
    this.mode = m;
    this.renderPass.scene = m === "field" ? this.scene : this.studio;
    this.keys.clear();
    if (m === "studio") this.setStudio(this.studioIndex, this.view);
  }

  private studioPlant(i: number) {
    let p = this.studioPlants[i];
    if (!p) {
      p = this.studioPlants[i] = FACTORIES[i]();
      this.studio.add(p.group);
    }
    this.studioPlants.forEach((q, k) => q && (q.group.visible = k === i));
    return p;
  }

  private poseStudio(i: number, a: number, time: number) {
    const p = this.studioPlant(i);
    p.pose(a, p.demoTarget, time);
    this.dummy.group.visible = a > 0.02;
    this.dummy.group.position.set(p.demoTarget.x, Math.max(0, p.demoTarget.y - 1.05), p.demoTarget.z);
    this.dummy.group.rotation.y = Math.atan2(-p.demoTarget.x, -p.demoTarget.z);
    this.dummy.animate(0, 0, a > 0.9, time);
    return p;
  }

  /** compute camera placement for a named view */
  private fit(p: Predator, view: View, a: number, aspect: number) {
    const tan = Math.tan((this.camera.fov * Math.PI) / 360);
    if (view === "close") {
      const c = p.closeUp(a);
      const dir = c.dir.clone().normalize();
      const d = c.radius / tan / Math.min(1, aspect);
      return { pos: c.target.clone().addScaledVector(dir, d), target: c.target };
    }
    const box = visibleBounds(p.group);
    if (this.dummy.group.visible) visibleBounds(this.dummy.group, box);
    const center = box.getCenter(V());
    const dir = { front: V(0, 0.16, 1), side: V(1, 0.16, 0), rear: V(0, 0.22, -1), top: V(0, 1, 0.02) }[view].normalize();
    const right = V().crossVectors(V(0, 1, 0), dir).normalize();
    const up = V().crossVectors(dir, right);
    let d = 0;
    for (let k = 0; k < 8; k++) {
      const q = V(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z).sub(center);
      d = Math.max(d, q.dot(dir) + Math.max(Math.abs(q.dot(up)) / tan, Math.abs(q.dot(right)) / (tan * aspect)) * 0.97);
    }
    return { pos: center.clone().addScaledVector(dir, d), target: center };
  }

  setStudio(i: number, view: View, attack = this.studioTarget) {
    this.studioIndex = i;
    this.view = view;
    this.studioTarget = attack;
    this.studioAuto = false;
    const p = this.poseStudio(i, attack, this.time);
    const f = this.fit(p, view, attack, this.camera.aspect);
    const off = f.pos.clone().sub(f.target);
    this.sOrbit.dist = off.length();
    this.sOrbit.yaw = Math.atan2(off.x, off.z);
    this.sOrbit.pitch = Math.asin(clamp(off.y / off.length(), -1, 1));
    this.sOrbit.target.copy(f.target);
    this.poseStudio(i, this.studioAttack, this.time);
  }

  /** render one proof image of a species from a given view and state */
  capture(i: number, view: View, attack: boolean, w = 640, h = 480) {
    const size = this.renderer.getSize(new THREE.Vector2());
    const ratio = this.renderer.getPixelRatio();
    const prevScene = this.renderPass.scene;
    const prevAspect = this.camera.aspect;
    const prevPos = this.camera.position.clone(), prevQ = this.camera.quaternion.clone();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(1);
    this.composer.setSize(w, h);
    this.camera.clearViewOffset();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const a = attack ? 1 : 0;
    const p = this.poseStudio(i, a, 2.4);
    const f = this.fit(p, view, a, w / h);
    this.camera.position.copy(f.pos);
    this.camera.lookAt(f.target);
    this.renderPass.scene = this.studio;
    this.grade.uniforms.uDanger.value = 0;
    this.composer.render();
    const url = this.canvas.toDataURL("image/jpeg", 0.9);
    this.renderPass.scene = prevScene;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(size.x, size.y, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(size.x, size.y);
    this.camera.aspect = prevAspect;
    this.camera.position.copy(prevPos);
    this.camera.quaternion.copy(prevQ);
    this.camera.updateProjectionMatrix();
    return url;
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    const ratio = Math.min(window.devicePixelRatio, this.quality);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private release(h: Hunter) {
    if (h.victim) h.victim.held = null;
    h.victim = null;
  }

  private removeVictim(v: Victim) {
    v.dead = true;
    this.scene.remove(v.obj);
  }

  private step(dt: number) {
    const me = this.me;
    // ---- player movement
    const creep = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight");
    const input = V(
      (this.keys.has("KeyD") || this.keys.has("ArrowRight") ? 1 : 0) - (this.keys.has("KeyA") || this.keys.has("ArrowLeft") ? 1 : 0),
      0,
      (this.keys.has("KeyS") || this.keys.has("ArrowDown") ? 1 : 0) - (this.keys.has("KeyW") || this.keys.has("ArrowUp") ? 1 : 0),
    );
    let move = V();
    if (input.lengthSq()) {
      this.walkTo = null;
      move = input.normalize().applyAxisAngle(V(0, 1, 0), this.yaw);
    } else if (this.walkTo) {
      move = this.walkTo.clone().sub(me.pos).setY(0);
      if (move.length() < 0.25) (this.walkTo = null), move.set(0, 0, 0);
      else move.normalize();
    }
    const speed = creep ? 1.1 : 4.2;
    if (!me.held) {
      me.vel.lerp(move.multiplyScalar(speed), 1 - Math.exp(-dt * 10));
      me.pos.addScaledVector(me.vel, dt);
      for (const h of this.hunters) {
        const d = V(me.pos.x - h.home.x, 0, me.pos.z - h.home.z);
        if (d.length() < 1.6) me.pos.addScaledVector(d.normalize(), 1.6 - d.length());
      }
      const flat = Math.hypot(me.pos.x, me.pos.z);
      if (flat > 24) me.pos.multiplyScalar(24 / flat);
      me.pos.y = lerp(me.pos.y, Math.max(0, groundHeight(me.pos.x, me.pos.z) - 0.03), 1 - Math.exp(-dt * 8));
      if (Math.hypot(me.vel.x, me.vel.z) > 0.3) {
        const want = Math.atan2(me.vel.x, me.vel.z);
        const cur = this.player.group.rotation.y;
        this.player.group.rotation.y = cur + Math.atan2(Math.sin(want - cur), Math.cos(want - cur)) * Math.min(1, dt * 12);
      }
    }
    this.player.animate(dt, Math.hypot(me.vel.x, me.vel.z), !!me.held, this.time);

    // ---- thrown lures
    for (const v of this.victims) {
      if (v.isPlayer || v.held) continue;
      v.vel.y -= 9 * dt;
      v.pos.addScaledVector(v.vel, dt);
      v.obj.rotation.x += dt * 6;
      if (v.pos.y < 0.2) {
        v.pos.y = 0.2;
        v.vel.y = Math.abs(v.vel.y) * 0.55;
        v.vel.x *= 0.8;
        v.vel.z *= 0.8;
      }
      v.life -= dt;
      if (v.life < 0) this.removeVictim(v);
    }

    // ---- predators
    const chest = (v: Victim) => v.pos.clone().add(V(0, v.isPlayer ? 1.05 : 0, 0));
    let danger = 0;
    for (const h of this.hunters) {
      const p = h.p;
      h.t += dt;
      const flatDist = (v: Victim) => Math.hypot(v.pos.x - h.home.x, v.pos.z - h.home.z);
      const goTo = (ph: Phase) => ((h.phase = ph), (h.t = 0));
      if (h.victim?.dead) (h.victim = null), goTo("retract");
      const aimAt = (world: THREE.Vector3, rate: number) => {
        p.group.updateMatrixWorld();
        const local = p.group.worldToLocal(world.clone());
        const flat = Math.hypot(local.x, local.z);
        if (flat > p.reach) (local.x *= p.reach / flat), (local.z *= p.reach / flat);
        if (flat < 2.2) (local.x *= 2.2 / Math.max(flat, 0.1)), (local.z *= 2.2 / Math.max(flat, 0.1));
        h.aim.lerp(local, rate >= 1e3 ? 1 : 1 - Math.exp(-dt * rate));
      };
      switch (h.phase) {
        case "rest": {
          h.a = 0;
          const v = this.victims.find((v) => !v.dead && !v.held && flatDist(v) < p.sense * (v.isPlayer && creep ? 0.45 : 1) && v.vel.length() > (v.isPlayer ? 0.5 : 0.8));
          if (v) {
            h.victim = v;
            aimAt(chest(v), 1e4);
            goTo("wake");
          }
          break;
        }
        case "wake":
          h.a = 0.03 * smooth(0, 0.4, h.t);
          aimAt(chest(h.victim!), 8);
          if (h.t > 0.45) goTo("strike");
          break;
        case "strike": {
          h.a = Math.min(1, h.a + dt / 0.85);
          aimAt(chest(h.victim!), lerp(7, 3.2, h.a));
          if (h.a >= 1) {
            const v = h.victim!;
            p.group.updateMatrixWorld();
            const tip = p.group.localToWorld(h.aim.clone());
            if (!v.held && tip.distanceTo(chest(v)) < 1.25) {
              v.held = h;
              h.grabFrom.copy(v.pos);
              goTo("hold");
              if (v.isPlayer) {
                this.struggle = 0.12;
                this.pull = 0;
                this.walkTo = null;
                this.say(`${p.name} has you! Mash SPACE to tear free!`, 5);
              }
            } else {
              if (v.isPlayer) this.say("It missed!");
              h.victim = null;
              goTo("linger");
            }
          }
          break;
        }
        case "linger":
          if (h.t > 0.7) goTo("retract");
          break;
        case "hold": {
          const v = h.victim!;
          const k = smooth(0.5, v.isPlayer ? 6 : 2.6, h.t);
          const free = v.isPlayer && this.struggle >= 0.999;
          p.group.updateMatrixWorld();
          const mouth = p.group.localToWorld(p.mouth.clone());
          const dest = mouth.clone().add(V(0, v.isPlayer ? -1.05 : 0, 0));
          dest.y = Math.max(0, dest.y);
          v.pos.lerpVectors(h.grabFrom, dest, k);
          v.pos.y += smooth(0, 0.5, h.t) * 0.55 * (1 - k * 0.5);
          if (v.isPlayer) {
            v.pos.x += Math.sin(this.time * 17) * 0.05 * this.struggle;
            v.obj.rotation.z = Math.sin(this.time * 9) * 0.25;
            this.struggle = Math.max(0, this.struggle - dt * 0.2);
            this.pull = k;
          }
          aimAt(chest(v), 1e4);
          if (free || k >= 1) {
            this.release(h);
            v.obj.rotation.z = 0;
            if (!v.isPlayer) this.removeVictim(v);
            else if (free) {
              this.escaped++;
              const away = v.pos.clone().sub(h.home).setY(0).normalize();
              v.pos.addScaledVector(away, 1.4);
              v.vel.copy(away.multiplyScalar(6));
              this.say("You ripped free — run!");
            } else {
              this.caught++;
              v.pos.set(0, 0, 0);
              v.vel.set(0, 0, 0);
              this.say(`Devoured by the ${p.name}. You wake back at the clearing.`, 5);
            }
            goTo("retract");
          }
          break;
        }
        case "retract":
          h.a = Math.max(0, h.a - dt / 1.7);
          if (h.a <= 0) goTo("cool");
          break;
        case "cool":
          if (h.t > 2.5) goTo("rest");
          break;
      }
      const near = flatDist(me) < p.sense + 2;
      if (h.phase !== "rest" && h.phase !== "cool" && near) danger = Math.max(danger, me.held === h ? 1 : h.a * 0.5);
      // tremble while waking
      p.group.rotation.z = h.phase === "wake" ? Math.sin(this.time * 55) * 0.018 : 0;
      const active = h.phase !== "rest" && h.phase !== "cool";
      if (active || (this.frame + this.hunters.indexOf(h)) % 4 === 0) p.pose(h.a, h.aim.lengthSq() ? h.aim : p.demoTarget, this.time);
    }
    this.victims = this.victims.filter((v) => !v.dead);
    this.grade.uniforms.uDanger.value = lerp(this.grade.uniforms.uDanger.value, danger, 1 - Math.exp(-dt * 5));
  }

  private cameraUpdate(dt: number) {
    // lift the framed subject clear of the inspector's control bar
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (this.mode === "studio") this.camera.setViewOffset(w, h, 0, h * 0.11, w, h);
    else if (this.camera.view) this.camera.clearViewOffset();
    if (this.mode === "studio") {
      const o = this.sOrbit;
      this.camera.position.set(Math.sin(o.yaw) * Math.cos(o.pitch), Math.sin(o.pitch), Math.cos(o.yaw) * Math.cos(o.pitch)).multiplyScalar(o.dist).add(o.target);
      this.camera.lookAt(o.target);
      return;
    }
    const held = this.me.held;
    const focus = this.me.pos.clone().add(V(0, 1.3, 0));
    if (held) focus.lerp(held.home.clone().add(V(0, 1.6, 0)), 0.42);
    const d = held ? Math.max(this.dist, 9.5) : this.dist;
    const want = V(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch)).multiplyScalar(d).add(focus);
    want.y = Math.max(0.5, want.y);
    this.camera.position.lerp(want, this.frame < 2 ? 1 : 1 - Math.exp(-dt * 7));
    this.camera.lookAt(focus);
    this.sun.target.position.copy(this.me.pos);
    this.sun.position.copy(this.me.pos).add(V(5, 11, 6));
  }

  tick(dt: number) {
    this.time += dt;
    this.frame++;
    uTime.value = this.time;
    this.grade.uniforms.uTime.value = this.time;
    if (this.mode === "field") {
      this.env.update(this.time);
      this.step(dt);
    } else {
      this.grade.uniforms.uDanger.value = 0;
      const goal = this.studioAuto ? (Math.sin(this.time * 0.9) > -0.2 ? 1 : 0) : this.studioTarget;
      this.studioAttack = goal > this.studioAttack ? Math.min(goal, this.studioAttack + dt / 0.9) : Math.max(goal, this.studioAttack - dt / 1.4);
      this.poseStudio(this.studioIndex, this.studioAttack, this.time);
    }
    this.cameraUpdate(dt);
    if (this.messageT > 0) this.messageT -= dt;
    if (this.frame % 4 === 0)
      this.onHud({
        phases: this.hunters.map((h) => h.phase),
        held: this.me.held?.p.name ?? null,
        struggle: this.struggle,
        pull: this.pull,
        message: this.messageT > 0 ? this.message : "",
        caught: this.caught,
        escaped: this.escaped,
      });
  }

  private slow = 0;
  private samples = 0;
  private quality = 1.5;
  /** drop render resolution on slower GPUs; geometry is never reduced */
  private adapt(dt: number) {
    this.slow += dt;
    if (++this.samples < 90) return;
    const avg = this.slow / this.samples;
    this.slow = this.samples = 0;
    if (avg > 0.03 && this.quality > 0.75) {
      this.quality = Math.max(0.75, this.quality - 0.25);
      this.resize();
    }
  }

  start() {
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - (this.last || now)) / 1000);
      this.last = now;
      if (this.paused) return;
      this.adapt(dt);
      this.tick(dt);
      this.composer.render();
    };
    this.raf = requestAnimationFrame(loop);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.cleanup.forEach((f) => f());
    this.composer.dispose();
    this.renderer.dispose();
  }
}
