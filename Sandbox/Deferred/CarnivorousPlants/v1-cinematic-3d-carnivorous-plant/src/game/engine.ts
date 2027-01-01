import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { Audio } from "./audio";
import { FX } from "./fx";
import { Plant, type AttackKind } from "./plant";
import { damp, groundHeight, rand, V } from "./utils";
import { Victim, type Input } from "./victims";
import { createWorld } from "./world";

export type Mode = "cinematic" | "orbit" | "drive";
export interface HudState {
  age: number;
  meals: number;
  message: string;
  grabbed: boolean;
  struggle: number;
}

const Grade = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float time; varying vec2 vUv;
    void main(){
      vec2 d=vUv-.5; vec2 o=d*dot(d,d)*.006;
      vec3 c=vec3(texture2D(tDiffuse,vUv+o).r,texture2D(tDiffuse,vUv).g,texture2D(tDiffuse,vUv-o).b);
      float l=dot(c,vec3(.3,.6,.1));
      c=mix(vec3(l),c,1.1);
      c*=1.-dot(d,d)*.85;
      c+=(fract(sin(dot(vUv*(time+1.),vec2(12.9898,78.233)))*43758.5453)-.5)*.035;
      gl_FragColor=vec4(c,1.);
    }`,
};

export function createEngine(host: HTMLElement, onHud: (s: HudState) => void) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 900);
  camera.position.set(6, 5, 52);
  const updateWorld = createWorld(scene);
  const fx = new FX();
  const audio = new Audio();
  const plant = new Plant(fx, audio);
  scene.add(fx.group, plant.group);

  const victims = [
    new Victim("jeep", "#6f7d3c"),
    new Victim("truck", "#a4562a"),
    new Victim("jeep", "#b79a4a"),
    new Victim("truck", "#4f6a5a"),
    new Victim("jeep", "#5d6f86"),
  ];
  victims.forEach((v) => scene.add(v.group));

  let message = "Something stirs beneath the soil…";
  let msgT = 5;
  plant.onEvent = (m) => {
    message = m;
    msgT = 3.5;
  };

  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.55, 0.6, 0.86);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(Grade);
  composer.addPass(grade);

  const resize = () => {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    renderer.setSize(w, h);
    composer.setSize(w, h);
    camera.aspect = w / h;
    // keep the whole creature framed on tall screens
    camera.fov = camera.aspect < 1 ? 66 : 42;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.target.set(0, 6, 0);
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.minDistance = 8;
  controls.maxDistance = 90;
  controls.enabled = false;

  let mode: Mode = "cinematic";
  let player: Victim | null = null;
  let slow = false;
  const keys = new Set<string>();
  const touch: Input = { x: 0, y: 0, boost: false };

  const setMode = (m: Mode) => {
    mode = m;
    controls.enabled = m === "orbit";
    const kind = m === "drive" ? "jeep" : null;
    if (player && player.kind !== kind) {
      scene.remove(player.group);
      plant.hunters.forEach((h) => {
        if (h.victim === player) h.victim = null;
        if (!h.victim && h.phase !== "idle") h.phase = "retract";
      });
      victims.splice(victims.indexOf(player), 1);
      player = null;
    }
    if (kind && !player) {
      player = new Victim(kind, "#d8342c");
      player.isPlayer = true;
      player.spawn();
      victims.push(player);
      scene.add(player.group);
      plant.onEvent("WASD / arrows to drive · Shift to boost");
    }
  };

  const down = (e: KeyboardEvent) => {
    if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) plant.mash();
    }
    if (e.code.startsWith("Arrow")) e.preventDefault();
    keys.add(e.code);
  };
  const up = (e: KeyboardEvent) => keys.delete(e.code);
  const blur = () => keys.clear();
  addEventListener("keydown", down);
  addEventListener("keyup", up);
  addEventListener("blur", blur);

  const camPos = camera.position.clone();
  const camLook = V(0, 6, 0);
  const wantPos = V(), wantLook = V(), tmp = V();
  let orbitT = 0;
  let closeness = 0;

  function updateCamera(dt: number, time: number) {
    if (mode === "orbit") {
      controls.update();
      camLook.copy(controls.target);
      camPos.copy(camera.position);
      return;
    }
    if (player) {
      const back = 13;
      const held = player.state !== "free";
      wantPos.set(
        player.pos.x - Math.sin(player.yaw) * back,
        Math.max(player.pos.y, 0) + (held ? 7.5 : 6.5),
        player.pos.z - Math.cos(player.yaw) * back,
      );
      if (held) wantPos.x += 9;
      wantLook.copy(player.pos).lerp(plant.head, held ? 0.2 : 0.1);
      wantLook.y += 0.8;
    } else {
      orbitT += dt;
      const f = plant.focus(tmp);
      const intro = Math.max(0, 1 - plant.age / 12);
      closeness += ((f && f.phase !== "windup" ? 1 : 0) - closeness) * damp(1.2, dt);
      const a = Math.sin(orbitT * 0.085) * 1.05 + Math.sin(orbitT * 0.031) * 0.5;
      const dist = 57 - intro * 9 - closeness * 7;
      wantPos.set(plant.core.x * 0.5 + Math.sin(a) * dist, 14 + Math.sin(orbitT * 0.13) * 4 - intro * 7, plant.core.z * 0.5 + Math.cos(a) * dist);
      wantLook.set(plant.core.x - 1, 2 + Math.min(plant.age, 10) * 0.66, plant.core.z);
      if (f) wantLook.lerp(f.point, 0.25 + closeness * 0.25);
    }
    camPos.lerp(wantPos, damp(player ? 3.5 : 1.2, dt));
    camLook.lerp(wantLook, damp(player ? 5 : 2, dt));
    camPos.y = Math.max(camPos.y, groundHeight(camPos.x, camPos.z) + 1.5);
    camera.position.copy(camPos);
    const s = fx.shake * 0.35;
    camera.position.x += rand(-s, s) + Math.sin(time * 0.7) * 0.08;
    camera.position.y += rand(-s, s) + Math.sin(time * 0.9) * 0.08;
    camera.lookAt(camLook);
  }

  let raf = 0;
  let last = performance.now();
  let acc = 0;
  let time = 0;
  let hudT = 0;
  const STEP = 1 / 60;

  function step(dt: number) {
    time += dt;
    let input: Input | undefined;
    if (player) {
      const k = (a: string, b: string) => (keys.has(a) || keys.has(b) ? 1 : 0);
      input = {
        x: k("KeyD", "ArrowRight") - k("KeyA", "ArrowLeft") + touch.x,
        y: k("KeyW", "ArrowUp") - k("KeyS", "ArrowDown") + touch.y,
        boost: touch.boost || !!k("ShiftLeft", "ShiftRight"),
      };
    }
    plant.viewer.copy(camera.position);
    plant.update(dt, time, victims);
    victims.forEach((v) => v.update(dt, time, plant.core, v.isPlayer ? input : undefined));
    victims.forEach((v, i) => {
      if (v.state !== "free") return;
      for (const o of victims.slice(i + 1)) {
        if (o.state !== "free") continue;
        const dx = v.pos.x - o.pos.x, dz = v.pos.z - o.pos.z, d = Math.hypot(dx, dz) || 1, push = (4 - d) / 2 / d;
        if (push > 0) {
          v.pos.x += dx * push; v.pos.z += dz * push;
          o.pos.x -= dx * push; o.pos.z -= dz * push;
        }
      }
      plant.pushOut(v);
    });
    fx.update(dt);
    updateWorld(time, plant.age);
    // drifting pollen
    if (Math.random() < 0.25) fx.spark(tmp.set(rand(-22, 22), rand(0.5, 16), rand(-18, 22)), Math.random() < 0.5 ? MOTE_A : MOTE_B, rand(0.08, 0.22), 4, 0.4);
    const pl = player;
    if (pl && pl.state === "free" && Math.abs(pl.speed) > 7 && Math.random() < 0.3) fx.dust(pl.pos, 0.8);
    msgT -= dt;
  }

  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    const real = Math.min(0.1, (now - last) / 1000);
    last = now;
    acc += real * (slow ? 0.3 : 1);
    let n = 0;
    while (acc >= STEP && n < 4) {
      step(STEP);
      acc -= STEP;
      n++;
    }
    if (n === 4) acc = 0;
    if (n) plant.skin(time);
    updateCamera(real, time);
    grade.uniforms.time.value = time % 10;
    composer.render();
    hudT -= real;
    if (hudT <= 0) {
      hudT = 0.08;
      onHud({ age: plant.age, meals: plant.meals, message: msgT > 0 ? message : "", grabbed: plant.grabbedPlayer(), struggle: plant.struggle });
    }
  }
  raf = requestAnimationFrame(frame);

  return {
    setMode,
    attack(kind: AttackKind) {
      if (!plant.attack(kind, victims, player ?? undefined)) plant.onEvent(plant.ready ? "No prey in reach, or that limb is busy" : "Still growing…");
    },
    regrow() {
      plant.regrow();
      plant.onEvent("Something stirs beneath the soil…");
    },
    setSlow: (v: boolean) => (slow = v),
    setSound: (v: boolean) => audio.setEnabled(v),
    setAutoHunt: (v: boolean) => (plant.autoHunt = v),
    setStalk: (v: boolean) => (plant.stalk = v),
    mash: () => plant.mash(),
    touch,
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
      removeEventListener("blur", blur);
      audio.setEnabled(false);
      composer.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

const MOTE_A = new THREE.Color("#ff77b8");
const MOTE_B = new THREE.Color("#6fffe0");

export type Engine = ReturnType<typeof createEngine>;
