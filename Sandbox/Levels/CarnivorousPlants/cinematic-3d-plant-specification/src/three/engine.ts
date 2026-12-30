import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { buildField, buildStage, skyDome, windUniform } from "./environment";
import { makeExplorer } from "./explorer";
import { Predator } from "./predator";
import { Snapper } from "./species/snapper";
import { Honeyneedle } from "./species/honeyneedle";
import { Burrower } from "./species/burrower";
import { Lily } from "./species/lily";
import { Orchid } from "./species/orchid";
import { Runner } from "./species/runner";
import { V, clamp01, easeOutBack, lerp, smooth } from "./util";

export const SPECIES = [Snapper, Honeyneedle, Burrower, Lily, Orchid, Runner];
export type Mode = "field" | "lab" | "proof";
export type ViewName = "front" | "side" | "rear" | "top" | "close";
export const VIEWS: ViewName[] = ["front", "side", "rear", "top", "close"];
export type PlantState = "disguised" | "alert" | "strike" | "holding" | "retract";

export interface Hud {
  states: PlantState[];
  grabbedBy: number | null;
  struggle: number;
  pull: number;
  devoured: number;
  escaped: number;
  message: string;
  tour: boolean;
}

interface Prey {
  obj: THREE.Object3D;
  torso: THREE.Vector3;
  vel: number;
  held: Hunter | null;
  isPlayer: boolean;
  life: number;
  vy: THREE.Vector3;
}

interface Hunter {
  plant: Predator;
  state: PlantState;
  time: number;
  cool: number;
  open: number;
  reach: number;
  aim: THREE.Vector3;
  prey: Prey | null;
  from: THREE.Vector3;
}

const LAB_TARGET = V(0, 0.92, 3.1);

export class Engine {
  renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private renderPass: RenderPass;
  private camera = new THREE.PerspectiveCamera(46, 1, 0.1, 250);
  private controls: OrbitControls;
  private field = new THREE.Scene();
  private lab = new THREE.Scene();
  private labRig = new THREE.Group();
  private env: ReturnType<typeof buildField>;
  private explorer = makeExplorer();
  private dummy = makeExplorer();
  private hunters: Hunter[] = [];
  private lures: Prey[] = [];
  private player: Prey;
  private keys = new Set<string>();
  private walkTo: THREE.Vector3 | null = null;
  private clock = new THREE.Clock();
  private time = 0;
  private raf = 0;
  private struggle = 0;
  private devoured = 0;
  private escaped = 0;
  private message = "";
  private messageT = 0;
  private hudT = 0;
  private tour: { i: number; leg: number; wait: number } | null = null;
  private labPlants: (Predator | null)[] = SPECIES.map(() => null);
  private labIndex = 0;
  private labAttack = false;
  private labK = 0;
  private labOpen = 0;
  private proofJob = 0;
  private useClay = false;
  private clayMat = new THREE.MeshStandardMaterial({ color: 0xc8c2b6, roughness: 0.6 });
  mode: Mode = "field";
  onHud: (h: Hud) => void = () => {};

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    host.appendChild(this.renderer.domElement);

    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.renderPass = new RenderPass(this.field, this.camera);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(
      new ShaderPass({
        uniforms: { tDiffuse: { value: null } },
        vertexShader: "varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
        // a single over-bright or NaN pixel must never smear across the frame through bloom
        fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
          void main(){ vec3 c=texture2D(tDiffuse,vUv).rgb;
            if(!(c.r>=0.&&c.g>=0.&&c.b>=0.)) c=vec3(0.);
            gl_FragColor=vec4(min(c,vec3(5.)),1.); }`,
      })
    );
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(512, 512), 0.42, 0.55, 0.92));
    this.composer.addPass(new OutputPass());
    this.composer.addPass(
      new ShaderPass({
        uniforms: { tDiffuse: { value: null } },
        vertexShader: "varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
        fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
          void main(){ vec4 c=texture2D(tDiffuse,vUv);
            float l=dot(c.rgb,vec3(.299,.587,.114));
            c.rgb=mix(vec3(l),c.rgb,1.12);
            c.rgb+=vec3(-.008,.006,.012)*(1.-l);
            float d=distance(vUv,vec2(.5));
            c.rgb*=1.-smoothstep(.38,.85,d)*.55;
            gl_FragColor=c; }`,
      })
    );

    // environment reflections from a little procedural sky with soft boxes
    const pm = new THREE.PMREMGenerator(this.renderer);
    const es = new THREE.Scene();
    es.add(skyDome(0x6a9aa8, 0x6a8878, 0x1a140c, 20));
    for (const [x, y, z, c] of [[8, 8, 6, 0xfff0d8], [-9, 5, -5, 0x60d0ff], [0, 12, -3, 0xffffff]] as const) {
      const panel = new THREE.Mesh(new THREE.SphereGeometry(2.2, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(3) }));
      panel.position.set(x, y, z);
      es.add(panel);
    }
    const envTex = pm.fromScene(es, 0.03).texture;
    for (const s of [this.field, this.lab]) {
      s.environment = envTex;
      s.environmentIntensity = 0.55;
    }

    // field
    const spots = SPECIES.map((_, i) => {
      const a = (i / SPECIES.length) * Math.PI * 2 + Math.PI;
      return V(Math.sin(a) * 10.5, 0, Math.cos(a) * 10.5);
    });
    this.env = buildField(spots);
    this.field.add(this.env.root);
    this.field.fog = new THREE.FogExp2(0x1d463e, 0.021);
    this.addLights(this.field, this.field, 17);

    SPECIES.forEach((S, i) => {
      const plant = new S();
      plant.root.position.copy(spots[i]);
      plant.root.rotation.y = Math.atan2(-spots[i].x, -spots[i].z);
      this.field.add(plant.root);
      const h: Hunter = { plant, state: "disguised", time: 0, cool: 0, open: 0, reach: 0, aim: V(0, 0.9, 3), prey: null, from: V() };
      plant.pose({ t: 0, open: 0, reach: 0, target: h.aim });
      this.hunters.push(h);
    });

    this.field.add(this.explorer.root);
    this.explorer.root.rotation.y = Math.PI;
    this.player = { obj: this.explorer.root, torso: this.explorer.torso(), vel: 0, held: null, isPlayer: true, life: Infinity, vy: V() };

    // specimen lab
    this.lab.add(skyDome(0x0c1c20, 0x3a625a, 0x16241e, 80));
    this.lab.fog = new THREE.Fog(0x27443e, 24, 60);
    const disk = buildStage();
    this.lab.add(disk, this.labRig, this.dummy.root);
    this.addLights(this.lab, this.labRig, 7);
    this.dummy.root.position.set(LAB_TARGET.x, 0, LAB_TARGET.z);
    this.dummy.root.rotation.y = Math.PI;

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.resetCamera();

    window.addEventListener("resize", this.resize);
    window.addEventListener("keydown", this.keydown);
    window.addEventListener("keyup", this.keyup);
    window.addEventListener("blur", this.blur);
    this.renderer.domElement.addEventListener("pointerdown", this.pointerdown);
    this.renderer.domElement.addEventListener("pointerup", this.pointerup);
    this.resize();
    this.say("Walk up to a flower… if you dare.", 5);
    this.loop();
  }

  private addLights(scene: THREE.Scene, parent: THREE.Object3D, extent: number) {
    const key = new THREE.DirectionalLight(0xffedd2, 2.5);
    key.position.set(7, 13, 8);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, near: 1, far: 50 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.03;
    const rim = new THREE.DirectionalLight(0x58d8ff, 1.5);
    rim.position.set(-8, 6, -9);
    const fill = new THREE.DirectionalLight(0xff9ad8, 0.45);
    fill.position.set(-9, 2, 6);
    parent.add(key, rim, fill);
    scene.add(new THREE.HemisphereLight(0xa8e0d0, 0x2a1c10, 0.85));
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.proofJob++;
    window.removeEventListener("resize", this.resize);
    window.removeEventListener("keydown", this.keydown);
    window.removeEventListener("keyup", this.keyup);
    window.removeEventListener("blur", this.blur);
    this.controls.dispose();
    this.renderer.dispose();
    this.host.innerHTML = "";
  }

  /* -------------------------------------------------- input */

  private resize = () => {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.fov = w < h ? 62 : 46;
    this.camera.updateProjectionMatrix();
  };
  private keydown = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    if (k === " " || k.startsWith("arrow")) e.preventDefault();
    if (e.repeat) return;
    this.keys.add(k);
    if (this.mode !== "field") return;
    if (k === " ") this.fight();
    if (k === "f") this.throwLure();
  };
  private keyup = (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase());
  private blur = () => this.keys.clear();
  private down = V();
  private pointerdown = (e: PointerEvent) => this.down.set(e.clientX, e.clientY, performance.now());
  private pointerup = (e: PointerEvent) => {
    if (this.mode !== "field" || Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 6 || performance.now() - this.down.z > 400) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hit = ray.ray.intersectPlane(new THREE.Plane(V(0, 1, 0), 0), V());
    if (hit) {
      this.walkTo = hit.setLength(Math.min(hit.length(), 15));
      this.tour = null;
    }
  };

  fight() {
    if (this.player.held) this.struggle += 0.16;
  }

  throwLure() {
    if (this.lures.length > 4) return;
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 2), new THREE.MeshStandardMaterial({ color: 0xffc860, emissive: 0xff8a20, emissiveIntensity: 2.5 }));
    m.castShadow = true;
    const fwd = V(0, 0, 1).applyQuaternion(this.explorer.root.quaternion);
    m.position.copy(this.player.torso).addScaledVector(fwd, 0.4);
    this.field.add(m);
    this.lures.push({ obj: m, torso: m.position.clone(), vel: 8, held: null, isPlayer: false, life: 9, vy: fwd.multiplyScalar(6).add(V(0, 3.5, 0)) });
  }

  setTour(on: boolean) {
    this.tour = on ? { i: 0, leg: 0, wait: 0 } : null;
    this.walkTo = null;
  }

  /** place the explorer just outside a species' trigger range */
  visit(i: number) {
    if (this.player.held) return;
    const p = this.hunters[i].plant.root.position;
    this.tour = null;
    this.explorer.root.position.copy(p).multiplyScalar(0.46);
    this.explorer.root.rotation.y = Math.atan2(p.x, p.z);
    this.walkTo = p.clone().multiplyScalar(0.66);
    const n = p.clone().normalize(), s = V(-n.z, 0, n.x);
    this.controls.target.copy(this.explorer.root.position).add(V(0, 1.4, 0));
    this.camera.position.copy(this.controls.target).addScaledVector(n, -5.5).addScaledVector(s, 3).add(V(0, 1.8, 0));
    this.controls.update();
  }

  private say(m: string, s = 2.6) {
    this.message = m;
    this.messageT = s;
  }

  private resetCamera() {
    this.controls.target.set(0, 1.4, 0);
    this.camera.position.set(2.5, 4.2, 9);
    this.controls.minDistance = 2.5;
    this.controls.maxDistance = 26;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.update();
  }

  /* -------------------------------------------------- modes */

  setMode(m: Mode) {
    this.mode = m;
    this.proofJob++;
    this.keys.clear();
    if (m === "field") {
      this.renderPass.scene = this.field;
      this.controls.autoRotate = false;
      this.resetCamera();
      this.controls.target.copy(this.explorer.root.position).add(V(0, 1.4, 0));
      this.camera.position.copy(this.controls.target).add(V(2.5, 2.8, 9));
    } else {
      this.renderPass.scene = this.lab;
      this.setLab(this.labIndex, this.labAttack, "front");
    }
    this.resize();
  }

  private labPlant(i: number) {
    if (!this.labPlants[i]) {
      const p = new SPECIES[i]();
      this.lab.add(p.root);
      this.labPlants[i] = p;
    }
    this.labPlants.forEach((p, k) => p && (p.root.visible = k === i));
    return this.labPlants[i]!;
  }

  private labPose(i: number, k: number, open: number, t: number) {
    this.labPlant(i).pose({ t, open, reach: k, target: LAB_TARGET });
  }

  /** `snap` jumps straight to the pose; otherwise the attack animates while the camera reframes for it. */
  setLab(i: number, attack: boolean, view: ViewName | null, snap = true) {
    const changed = i !== this.labIndex;
    this.labIndex = i;
    this.labAttack = attack;
    const k = attack ? 1 : 0;
    if (changed || snap) this.labK = this.labOpen = k;
    this.dummy.root.visible = attack;
    if (view) {
      this.labPose(i, k, k, 1.3);
      this.frame(view);
    }
    this.labPose(i, this.labK, this.labOpen, 1.3);
    this.applyRender();
  }

  setTurntable(on: boolean) {
    this.controls.autoRotate = on;
    this.controls.autoRotateSpeed = 2.4;
  }

  setRender(wire: boolean, clay: boolean) {
    this.clayMat.wireframe = wire;
    this.useClay = wire || clay;
    this.applyRender();
  }

  /** Clay / wireframe inspection swaps materials on the specimen only, never the stage or sky. */
  private applyRender(on = this.useClay) {
    for (const plant of this.labPlants)
      plant?.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const original = (m.userData.mat ??= m.material) as THREE.Material;
        m.material = on ? this.clayMat : original;
      });
  }

  /** Fit the camera to the specimen's real geometry from a named direction. */
  private frame(view: ViewName) {
    const plant = this.labPlant(this.labIndex);
    this.lab.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    const include = (root: THREE.Object3D) =>
      root.traverseVisible((o) => {
        const m = o as THREE.Mesh & THREE.InstancedMesh;
        if (!m.isMesh) return;
        if (m.isInstancedMesh) {
          if (!m.boundingBox) m.computeBoundingBox();
          tmp.copy(m.boundingBox!);
        } else {
          if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
          tmp.copy(m.geometry.boundingBox!);
        }
        box.union(tmp.applyMatrix4(m.matrixWorld));
      });
    include(plant.root);
    if (this.labAttack) include(this.dummy.root);
    box.min.y = Math.max(box.min.y, -0.05);
    const dirs: Record<ViewName, THREE.Vector3> = { front: V(0, 0.2, 1), side: V(1, 0.14, 0), rear: V(0, 0.22, -1), top: V(0, 1, 0.02), close: V(0.45, 0.35, 0.82) };
    const f = plant.focus(this.labAttack);
    const dir = (view === "close" && f.dir ? f.dir : dirs[view]).clone().normalize();
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const tanH = tanV * this.camera.aspect;
    let center: THREE.Vector3, dist: number;
    if (view === "close") {
      center = f.center;
      dist = f.radius / Math.min(tanV, tanH);
    } else {
      center = box.getCenter(V());
      const right = V(0, 1, 0).cross(dir).normalize(), up = dir.clone().cross(right);
      dist = 1;
      for (let i = 0; i < 8; i++) {
        const c = V(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center);
        dist = Math.max(dist, c.dot(dir) + Math.max(Math.abs(c.dot(right)) / tanH, Math.abs(c.dot(up)) / tanV) * 0.9);
      }
    }
    this.controls.minDistance = 0.8;
    this.controls.maxDistance = 40;
    this.controls.maxPolarAngle = Math.PI * 0.55;
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, dist);
    this.labRig.rotation.y = Math.atan2(dir.x, dir.z) * (view === "top" ? 0 : 1);
    this.controls.update();
  }

  /** Render proof stills of one species straight from its live 3D meshes. */
  async renderProof(i: number, onShot: (attack: boolean, view: ViewName, url: string) => void, w = 640, h = 540) {
    const job = ++this.proofJob;
    for (const attack of [false, true]) {
      for (const view of VIEWS) {
        await new Promise((r) => setTimeout(r, 30));
        if (job !== this.proofJob) return;
        this.renderPass.scene = this.lab;
        this.renderer.setPixelRatio(1);
        this.renderer.setSize(w, h, false);
        this.composer.setPixelRatio(1);
        this.composer.setSize(w, h);
        this.camera.aspect = w / h;
        this.camera.fov = 46;
        this.camera.updateProjectionMatrix();
        this.labIndex = i;
        this.labAttack = attack;
        this.labK = this.labOpen = attack ? 1 : 0;
        this.labPose(i, this.labK, this.labOpen, 1.3);
        this.dummy.root.visible = attack;
        this.dummy.animate(0, 0, attack ? 1 : 0, 0.4);
        this.applyRender(false);
        this.frame(view);
        if (view === "close") this.dummy.root.visible = false;
        this.composer.render();
        onShot(attack, view, this.renderer.domElement.toDataURL("image/jpeg", 0.9));
      }
    }
  }

  /* -------------------------------------------------- simulation */

  private updateHunter(h: Hunter, dt: number) {
    const { plant } = h;
    const local = (w: THREE.Vector3) => plant.root.worldToLocal(w.clone());
    plant.root.updateMatrixWorld();
    h.time += dt;
    h.cool -= dt;
    const preys = [...this.lures, this.player];
    const dist = (p: Prey) => Math.hypot(p.torso.x - plant.root.position.x, p.torso.z - plant.root.position.z);
    const go = (s: PlantState) => {
      h.state = s;
      h.time = 0;
    };

    if (h.state === "disguised") {
      plant.root.rotation.z = Math.sin(this.time * 0.9 + plant.root.position.x) * 0.006;
      if (h.cool > 0) return;
      const found = preys.find((p) => !p.held && p.vel > 0.35 && dist(p) < plant.detect);
      if (!found) return;
      h.prey = found;
      h.aim.copy(local(found.torso));
      go("alert");
      return;
    }

    const prey = h.prey;
    if (prey && h.state !== "retract") {
      const l = local(prey.torso);
      const d = Math.hypot(l.x, l.z);
      if (d > plant.maxReach) l.multiply(V(plant.maxReach / d, 1, plant.maxReach / d));
      if (d < 0.9) l.z += 0.9 - d;
      h.aim.lerp(l, 1 - Math.exp(-dt * (h.state === "holding" ? 30 : 7)));
    }

    if (h.state === "alert") {
      plant.root.rotation.z = Math.sin(h.time * 60) * 0.025 * (h.time / 0.4);
      if (h.time > 0.4) {
        plant.root.rotation.z = 0;
        go("strike");
      }
    } else if (h.state === "strike") {
      h.open = Math.min(1.04, easeOutBack(clamp01(h.time / 0.8)));
      h.reach = smooth(0.35, 1.15, h.time);
      if (h.reach > 0.985 && prey) {
        if (!prey.held && prey.life > 0 && dist(prey) <= plant.maxReach) {
          prey.held = h;
          h.from.copy(prey.obj.position);
          if (prey.isPlayer) {
            this.struggle = 0;
            this.walkTo = null;
            this.say(`${plant.info.name} has you! Hammer SPACE to break free.`, 3);
          }
          go("holding");
        } else if (h.time > 2.4) go("retract");
      }
    } else if (h.state === "holding" && prey) {
      h.open = 1;
      h.reach = 1;
      const k = smooth(0.7, prey.isPlayer ? 5.5 : 2.6, h.time);
      const mouth = plant.root.localToWorld(plant.mouth.clone());
      const off = prey.isPlayer ? 0.92 : 0;
      const goal = mouth.clone().add(V(0, -off, 0));
      prey.obj.position.lerpVectors(h.from, goal, k);
      prey.obj.position.y += Math.sin(Math.min(1, h.time / 0.8) * Math.PI * 0.5) * 0.45 * (1 - k);
      if (prey.isPlayer) {
        prey.obj.position.x += Math.sin(this.time * 23) * 0.015;
        this.struggle = Math.max(0, this.struggle - dt * 0.22);
        if (this.tour) this.struggle += dt * 0.55;
        if (this.struggle >= 1) {
          this.escaped++;
          this.say("You tore free! Run.");
          this.release(h, true);
          go("retract");
          return;
        }
      }
      if (k >= 1) {
        if (prey.isPlayer) {
          this.devoured++;
          this.say("Devoured… the field spits you back to camp.");
          prey.held = null;
          prey.obj.position.set(0, 0, 0);
          this.tour = null;
        } else {
          prey.life = 0;
          prey.held = null;
        }
        h.prey = null;
        go("retract");
      }
    } else if (h.state === "retract") {
      h.reach = Math.min(h.reach, 1 - smooth(0, 1.1, h.time));
      h.open = Math.min(h.open, 1 - smooth(0.6, 2, h.time));
      if (h.time > 2.05) {
        h.open = h.reach = 0;
        h.prey = null;
        h.cool = 2.5;
        go("disguised");
      }
    }
    plant.pose({ t: this.time, open: h.open, reach: h.reach, target: h.aim });
  }

  private release(h: Hunter, fling: boolean) {
    const p = h.prey!;
    p.held = null;
    h.prey = null;
    if (fling) {
      // shove the escapee back toward camp
      const away = h.plant.root.position.clone().negate().normalize();
      p.obj.position.addScaledVector(away, 1.6);
      p.obj.position.y = 0;
    }
  }

  private updatePlayer(dt: number) {
    const pl = this.explorer.root;
    const before = pl.position.clone();
    const move = V();
    if (!this.player.held) {
      const f = V();
      this.camera.getWorldDirection(f).setY(0).normalize();
      const r = V(-f.z, 0, f.x);
      const k = this.keys;
      if (k.has("w") || k.has("arrowup")) move.add(f);
      if (k.has("s") || k.has("arrowdown")) move.sub(f);
      if (k.has("d") || k.has("arrowright")) move.add(r);
      if (k.has("a") || k.has("arrowleft")) move.sub(r);
      if (move.lengthSq() > 0) {
        this.walkTo = null;
        this.tour = null;
      } else if (this.tour) {
        // alternate: walk into a plant's range, linger, then retreat to the middle ring
        const t = this.tour;
        const p = this.hunters[t.i].plant.root.position;
        const goal = p.clone().multiplyScalar(t.leg === 0 ? 0.67 : 0.36);
        const d = goal.sub(pl.position).setY(0);
        if (d.length() > 0.2) move.copy(d);
        else {
          t.wait += dt;
          if (t.wait > (t.leg === 0 ? 1.2 : 0.1)) {
            t.wait = 0;
            if (t.leg === 0) t.leg = 1;
            else {
              t.leg = 0;
              t.i = (t.i + 1) % this.hunters.length;
            }
          }
        }
      } else if (this.walkTo) {
        const d = this.walkTo.clone().sub(pl.position).setY(0);
        if (d.length() > 0.15) move.copy(d);
        else this.walkTo = null;
      }
      if (move.lengthSq() > 0) {
        move.normalize();
        pl.position.addScaledVector(move, dt * 2.7);
        if (pl.position.length() > 16) pl.position.setLength(16);
        const want = Math.atan2(move.x, move.z);
        let diff = want - pl.rotation.y;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        pl.rotation.y += diff * Math.min(1, dt * 12);
      }
      pl.position.y = lerp(pl.position.y, 0, Math.min(1, dt * 8));
    }
    this.player.vel = dt > 0 ? pl.position.distanceTo(before) / dt : 0;
    this.player.torso.copy(this.explorer.torso());
    this.explorer.animate(dt, this.player.held ? 0 : this.player.vel, this.player.held ? 1 : 0, this.time);

    // camera follows
    const want = this.player.torso.clone().add(V(0, 0.5, 0));
    const delta = want.sub(this.controls.target).multiplyScalar(Math.min(1, dt * 4));
    this.controls.target.add(delta);
    this.camera.position.add(delta);
    if (this.tour) {
      const p = this.hunters[this.tour.i].plant.root.position;
      const n = p.clone().normalize(), s = V(-n.z, 0, n.x);
      const cam = this.controls.target.clone().addScaledVector(n, -4.6).addScaledVector(s, 4.2).add(V(0, 1.6, 0));
      this.camera.position.lerp(cam, Math.min(1, dt * 1.6));
    }
  }

  private updateLures(dt: number) {
    for (let i = this.lures.length - 1; i >= 0; i--) {
      const l = this.lures[i];
      l.life -= dt;
      if (!l.held) {
        l.vy.y -= 9 * dt;
        l.obj.position.addScaledVector(l.vy, dt);
        if (l.obj.position.y < 0.6) {
          // will-o'-wisp: hovers and keeps drifting
          l.obj.position.y = 0.6;
          l.vy.y = 2.2;
          l.vy.x *= 0.86;
          l.vy.z *= 0.86;
        }
        l.vel = l.vy.length();
      }
      l.torso.copy(l.obj.position);
      if (l.life <= 0 && !l.held) {
        this.field.remove(l.obj);
        this.lures.splice(i, 1);
      }
    }
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta());
    this.step(dt);
  };

  step(dt: number) {
    this.time += dt;
    if (this.mode === "proof") return;
    if (this.mode === "field") {
      this.env.animate(this.time);
      this.updatePlayer(dt);
      this.updateLures(dt);
      for (const h of this.hunters) this.updateHunter(h, dt);
      this.messageT -= dt;
      this.hudT -= dt;
      if (this.hudT <= 0) {
        this.hudT = 0.08;
        const holder = this.player.held;
        this.onHud({
          states: this.hunters.map((h) => h.state),
          grabbedBy: holder ? this.hunters.indexOf(holder) : null,
          struggle: Math.min(1, this.struggle),
          pull: holder ? smooth(0.7, 5.5, holder.time) : 0,
          devoured: this.devoured,
          escaped: this.escaped,
          message: this.messageT > 0 ? this.message : "",
          tour: !!this.tour,
        });
      }
    } else {
      windUniform.value = this.time;
      const goal = this.labAttack ? 1 : 0;
      const moving = Math.abs(goal - this.labK) > 0.001 || Math.abs(goal - this.labOpen) > 0.001;
      const toward = (a: number, rate: number) => a + Math.sign(goal - a) * Math.min(Math.abs(goal - a), dt * rate);
      this.labOpen = toward(this.labOpen, 1.3);
      if (this.labAttack ? this.labOpen > 0.45 : true) this.labK = toward(this.labK, 1.2);
      if (moving || this.labAttack) this.labPose(this.labIndex, this.labK, this.labOpen, this.time);
      this.dummy.animate(dt, 0, this.labK > 0.9 ? 1 : 0, this.time);
    }
    this.controls.update();
    this.composer.render();
  }
}
