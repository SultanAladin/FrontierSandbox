import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { Car, type Drive, growthRate, openLeaves } from "../sim/car";
import { Plant, SUN, type Variant } from "../sim/plant";
import { makeClouds, makeGround, makeSky, patchFog, skyEnvironment } from "./atmosphere";
import { CarModel } from "./carModel";
import { Director } from "./director";
import { GradeShader } from "./grade";
import { Hazards } from "./hazards";
import { BridgeLeaf, Foliage, leafMaterial, leafTime } from "./leaves";
import { StalkMeshes } from "./stalks";

const IDLE = 6; // seconds without input before the car drives itself again

export class Engine {
  plant!: Plant;
  car!: Car;
  director: Director;
  onChange: (() => void) | null = null;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(60, 1.6, 0.3, 3000);
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private grade: ShaderPass;
  private sun: THREE.DirectionalLight;
  private sky = makeSky();
  private clouds = makeClouds(64);
  private ground: THREE.Group | null = null;
  private model = new CarModel();
  private stalks!: StalkMeshes;
  private foliage!: Foliage;
  private hazards!: Hazards;
  private bridgeMat = leafMaterial({ wind: false });
  private bridges: BridgeLeaf[] = [];
  private env: THREE.WebGLRenderTarget;
  private keys = new Set<string>();
  private touch: { id: number; x: number; y: number; sx: number; sy: number; type: string }[] = [];
  private idle = IDLE;
  private raf = 0;
  private last = 0;
  private now = 0;
  private visible = true;
  private host: HTMLElement;
  private ro: ResizeObserver;
  private io: IntersectionObserver;
  private ratio: number;
  private slow = 0;
  private fast = 0;
  private revision = -1;
  private stamp = 0;
  private disposed = false;

  constructor(host: HTMLElement, variant: Variant, seed: number) {
    patchFog();
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: "high-performance",
      stencil: false,
    });
    const r = this.renderer;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.NoToneMapping;
    r.info.autoReset = true;
    const small = Math.min(window.innerWidth, window.innerHeight) < 600;
    this.ratio = Math.min(window.devicePixelRatio || 1, small ? 1.4 : 1.6);
    r.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:pan-y;outline:none";
    r.domElement.tabIndex = 0;
    r.domElement.setAttribute("role", "img");
    r.domElement.setAttribute(
      "aria-label",
      "A red car climbing a giant beanstalk that is still growing ahead of it",
    );
    host.appendChild(r.domElement);

    this.scene.fog = new THREE.FogExp2(0xcfd8c0, 0.00135);
    this.env = skyEnvironment(r);
    this.scene.environment = this.env.texture;
    this.scene.environmentIntensity = 0.62;
    this.sun = new THREE.DirectionalLight(0xffe3ba, 4.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(small ? 1536 : 2048, small ? 1536 : 2048);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -62;
    sc.right = sc.top = 62;
    sc.near = 1;
    sc.far = 420;
    this.sun.shadow.bias = -0.0007;
    this.sun.shadow.normalBias = 0.14;
    this.sun.shadow.radius = 2.2;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(new THREE.HemisphereLight(0xc2dbe8, 0xa3b070, 1.75));
    this.scene.add(this.sky, this.clouds, this.model.group, this.model.tether);

    const rt = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(r, rt);
    this.composer.addPass(new RenderPass(this.scene, this.cam));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.2, 0.7, 1.25);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    if (small) this.grade.uniforms.uTaps.value = 14;
    this.composer.addPass(this.grade);

    this.director = new Director(this.cam);
    this.director.calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.load(variant, seed);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.io = new IntersectionObserver(([e]) => {
      this.visible = e.isIntersecting;
      if (this.visible) this.last = 0;
    });
    this.io.observe(host);

    window.addEventListener("keydown", this.down);
    window.addEventListener("keyup", this.up);
    window.addEventListener("blur", this.clear);
    const el = r.domElement;
    el.addEventListener("pointerdown", this.pdown);
    el.addEventListener("pointermove", this.pmove);
    el.addEventListener("pointerup", this.pup);
    el.addEventListener("pointercancel", this.pup);
    this.raf = requestAnimationFrame(this.frame);
  }

  load(variant: Variant, seed: number) {
    if (this.stalks) {
      this.scene.remove(this.stalks.group, this.foliage.group, this.hazards.group);
      this.stalks.dispose();
      this.foliage.dispose();
      this.hazards.dispose();
      for (const b of this.bridges) {
        this.scene.remove(b.mesh);
        b.dispose();
      }
    }
    if (this.ground) {
      this.scene.remove(this.ground);
      this.ground.traverse((o) => {
        const x = o as THREE.Mesh;
        if (x.isMesh) {
          x.geometry.dispose();
          (x.material as THREE.Material).dispose();
        }
      });
    }
    this.bridges = [];
    this.plant = new Plant(variant, seed);
    this.plant.advance(40);
    this.car = new Car(this.plant);
    this.stalks = new StalkMeshes();
    this.foliage = new Foliage();
    this.hazards = new Hazards();
    const dir = this.plant.leader.sample(0, {
      p: new THREE.Vector3(), t: new THREE.Vector3(), n: new THREE.Vector3(), b: new THREE.Vector3(), scale: 1, lip: 1,
    }).t;
    this.ground = makeGround(dir);
    this.scene.add(this.ground, this.stalks.group, this.foliage.group, this.hazards.group);
    this.idle = IDLE;
    this.director.reset(this.car);
    this.revision = -1;
    this.last = 0;
    this.onChange?.();
  }

  /** Run the world forward without drawing (used for testing long climbs). */
  skip(seconds: number) {
    for (let t = 0; t < seconds; t += 1 / 60) this.step(1 / 60);
  }

  private step(dt: number) {
    const { plant, car } = this;
    this.now += dt;
    if (car.hold && plant.leader.length - car.along > 118) car.hold = false;
    plant.advance((car.hold ? 34 : growthRate(plant, car)) * dt);
    openLeaves(plant, car, dt);

    const drive = this.input();
    this.idle = drive.active ? 0 : this.idle + dt;
    const auto = this.idle >= IDLE;
    if (car.auto && !auto) this.director.pinned ??= null;
    car.auto = auto;
    if (!auto) car.hold = false;
    this.hazards.update(plant, car, dt, this.now);
    car.update(dt, drive, this.hazards.obstacles);
  }

  private input(): Drive & { active: boolean } {
    const k = this.keys;
    const on = (...n: string[]) => n.some((x) => k.has(x));
    let throttle = on("KeyW", "ArrowUp") ? 1 : 0;
    let brake = on("KeyS", "ArrowDown", "Space") ? 1 : 0;
    let steer = (on("KeyD", "ArrowRight") ? 1 : 0) - (on("KeyA", "ArrowLeft") ? 1 : 0);
    let active = throttle + brake + Math.abs(steer) > 0;
    const fingers = this.touch.filter((t) => t.type !== "mouse");
    if (fingers.length) {
      active = true;
      if (fingers.length > 1) brake = 1;
      else {
        throttle = 1;
        steer = THREE.MathUtils.clamp((fingers[0].x - fingers[0].sx) / 70, -1, 1);
      }
    }
    return { throttle, brake, steer, active };
  }

  private frame = (t: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    if (!this.visible || document.hidden) {
      this.last = 0;
      return;
    }
    const raw = this.last ? (t - this.last) / 1000 : 1 / 60;
    this.last = t;
    this.adapt(raw);
    let left = Math.min(raw, 0.1);
    while (left > 1e-5) {
      const dt = Math.min(left, 1 / 50);
      this.step(dt);
      left -= dt;
    }
    this.draw(Math.min(raw, 0.1));
  };

  draw(dt: number) {
    const { plant, car, cam } = this;
    this.director.update(plant, car, dt, this.now);
    leafTime.value = this.now;
    (this.clouds.material as THREE.ShaderMaterial).uniforms.uTime.value = this.now;
    this.model.update(car, dt, this.now);
    this.stalks.update(plant, cam.position, this.now);
    this.foliage.update(plant, cam.position, this.now, dt);
    while (this.bridges.length < plant.bridges.length) {
      const b = new BridgeLeaf(plant.bridges[this.bridges.length], this.bridgeMat);
      this.bridges.push(b);
      this.scene.add(b.mesh);
    }
    this.bridges.forEach((b, i) => {
      const near = plant.bridges[i].pos[36].distanceTo(cam.position) < 1100;
      b.mesh.visible = near;
      if (near) b.update(this.now);
    });
    if (this.ground) this.ground.visible = cam.position.y < 900;

    // shadows follow whatever the shot is about
    const focus = this.director.shot === "tip" ? plant.leader.sample(plant.leader.count - 8, this.tmpFrame).p : car.pos;
    const g = 124 / this.sun.shadow.mapSize.x;
    const inv = this.sun.shadow.camera;
    void inv;
    const ax = new THREE.Vector3().crossVectors(SUN, new THREE.Vector3(0, 1, 0)).normalize();
    const ay = new THREE.Vector3().crossVectors(ax, SUN);
    const px = Math.round(focus.dot(ax) / g) * g;
    const py = Math.round(focus.dot(ay) / g) * g;
    const c = new THREE.Vector3()
      .addScaledVector(ax, px)
      .addScaledVector(ay, py)
      .addScaledVector(SUN, focus.dot(SUN));
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(SUN, 210);

    // where the sun sits on screen, for the light shafts
    cam.updateMatrixWorld();
    const s = new THREE.Vector3().copy(cam.position).addScaledVector(SUN, 1000).project(cam);
    const facing = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).dot(SUN);
    const u = this.grade.uniforms;
    const edge = Math.max(Math.abs(s.x), Math.abs(s.y));
    u.uSun.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5, facing > 0 ? THREE.MathUtils.smoothstep(1.9 - edge, 0, 0.9) : 0);
    u.uTime.value = this.now;
    this.composer.render(dt);

    this.stamp += dt;
    if (plant.revision !== this.revision || this.stamp > 0.5) {
      this.revision = plant.revision;
      this.stamp = 0;
      this.onChange?.();
    }
  }
  private tmpFrame = {
    p: new THREE.Vector3(), t: new THREE.Vector3(), n: new THREE.Vector3(), b: new THREE.Vector3(), scale: 1, lip: 1,
  };

  /** Trade sharpness for smoothness on slower machines. */
  private adapt(dt: number) {
    if (dt > 0.5) return;
    this.slow = dt > 1 / 42 ? this.slow + dt : Math.max(0, this.slow - dt * 2);
    this.fast = dt < 1 / 57 ? this.fast + dt : 0;
    if (this.slow > 1.4 && this.ratio > 0.6) {
      this.ratio = Math.max(0.6, this.ratio * 0.82);
      this.slow = 0;
      this.resize();
    }
  }

  private resize() {
    const w = Math.max(2, this.host.clientWidth);
    const h = Math.max(2, this.host.clientHeight);
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.ratio);
    this.composer.setSize(w, h);
    this.cam.aspect = w / h;
    this.grade.uniforms.uAspect.value = w / h;
    this.cam.updateProjectionMatrix();
  }

  private inScene() {
    const r = this.host.getBoundingClientRect();
    return r.bottom > window.innerHeight * 0.5;
  }

  private down = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || !this.inScene()) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "BUTTON" || t.tagName === "A") && (e.code === "Space" || e.code === "Enter")) return;
    const drive = ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"];
    if (drive.includes(e.code)) {
      e.preventDefault();
      this.keys.add(e.code);
    } else if (e.code === "KeyC" && !e.repeat) this.director.next();
  };
  private up = (e: KeyboardEvent) => this.keys.delete(e.code);
  private clear = () => this.keys.clear();

  private pdown = (e: PointerEvent) => {
    this.touch.push({ id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, type: e.pointerType });
    if (e.pointerType === "mouse") {
      this.director.dragging = true;
      this.renderer.domElement.setPointerCapture(e.pointerId);
    }
  };
  private pmove = (e: PointerEvent) => {
    const t = this.touch.find((x) => x.id === e.pointerId);
    if (!t) return;
    if (t.type === "mouse") {
      this.director.yaw -= (e.clientX - t.x) * 0.006;
      this.director.pitch = THREE.MathUtils.clamp(this.director.pitch - (e.clientY - t.y) * 0.004, -0.5, 1.2);
    }
    t.x = e.clientX;
    t.y = e.clientY;
  };
  private pup = (e: PointerEvent) => {
    this.touch = this.touch.filter((x) => x.id !== e.pointerId);
    if (!this.touch.length) this.director.dragging = false;
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.io.disconnect();
    window.removeEventListener("keydown", this.down);
    window.removeEventListener("keyup", this.up);
    window.removeEventListener("blur", this.clear);
    this.stalks.dispose();
    this.foliage.dispose();
    this.hazards.dispose();
    for (const b of this.bridges) b.dispose();
    this.model.dispose();
    this.bridgeMat.dispose();
    this.env.dispose();
    this.bloom.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
