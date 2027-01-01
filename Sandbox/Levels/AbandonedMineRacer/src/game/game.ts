import * as THREE from 'three';
import { clamp, damp, hash2, lerp, noise3, Rng, smooth } from './rng';
import { loadTextures, makeUberMaterial, shared } from './materials';
import { PropPool } from './props';
import { World } from './world';
import { Physics } from './physics';
import { Particles } from './particles';
import { Post } from './post';
import { Sound } from './audio';
import { Director } from './hazards';
import { Swarm, type GiantSpider } from './spider';
import { CARS, driveAI, Vehicle, type CarSpec } from './vehicle';
import { edgeAt, type Edge } from './track';
import { PIT, THEMES } from './themes';

export type Quality = 'low' | 'medium' | 'high';
export interface Settings { motionBlur: boolean; quality: Quality; volume: number; shake: number }
export interface Alert { id: number; text: string; level: 'danger' | 'warn' | 'good'; until: number; side: number }
export interface ForkLane { pts: [number, number][]; label: string; risk: number; blocked: boolean; sealed: boolean }
export interface Hud {
  speed: number; temp: number; power: number; hull: number; hullMax: number; boost: number; boosting: boolean; dist: number; rank: number; total: number; score: number;
  alerts: Alert[]; prompt: string; fork: { lanes: ForkLane[]; dist: number } | null; train: { gap: number; side: number } | null; cocoon: { stage: string; tear: number; prog: number } | null;
  zone: string; place: string; placeT: number; danger: number; spiders: number; cooling: boolean; surf: string; stuck: boolean; rivals: { name: string; gap: number; color: string }[]; seed: string; over: boolean; why: string; fps: number;
}
const RIVALS: [string, number, number][] = [['Okoro', 0x2c4c66, 1], ['Lindqvist', 0x5c6630, 0], ['Varga', 0x54405c, 1], ['Petrie', 0x6f6b62, 2]];
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

const Q = {
  low: { lights: 5, view: 190, samples: 0, shadow: 768, scale: 0.7, ao: false, tex: 512, dust: 0.5 },
  medium: { lights: 7, view: 235, samples: 0, shadow: 1024, scale: 0.9, ao: true, tex: 1024, dust: 0.8 },
  high: { lights: 10, view: 275, samples: 4, shadow: 2048, scale: 1, ao: true, tex: 1024, dust: 1 },
};

export class Engine {
  renderer: THREE.WebGLRenderer;
  sound = new Sound();
  texSize = 0;
  game: Game | null = null;
  settings: Settings;
  canvas: HTMLCanvasElement;
  env!: THREE.Texture;
  private raf = 0;
  private last = 0;
  onHud: (h: Hud) => void = () => {};
  onError: (m: string) => void = () => {};

  constructor(canvas: HTMLCanvasElement, settings: Settings) {
    this.canvas = canvas; this.settings = settings;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
  }
  async init(progress: (p: number, t: string) => void) {
    progress(0.02, 'Waking the physics');
    await Physics.init();
    progress(0.08, 'Surveying rock faces');
    this.texSize = Q[this.settings.quality].tex;
    await loadTextures(this.texSize, Math.min(8, this.renderer.capabilities.getMaxAnisotropy()), (p) => progress(0.08 + p * 0.5, 'Surveying rock faces'));
    // reflections: a small lamp-lit gallery captured once
    const s = new THREE.Scene(); s.background = new THREE.Color(0x0b0a09);
    const room = new THREE.Mesh(new THREE.BoxGeometry(16, 7, 40), new THREE.MeshBasicMaterial({ color: 0x1c1814, side: THREE.BackSide })); s.add(room);
    for (let i = 0; i < 5; i++) { const l = new THREE.Mesh(new THREE.SphereGeometry(0.35, 10, 8), new THREE.MeshBasicMaterial()); (l.material as THREE.MeshBasicMaterial).color.setRGB(14, 10, 6.5); l.position.set(i % 2 ? 3 : -3, 2.4, -14 + i * 7); s.add(l); }
    const fl = new THREE.Mesh(new THREE.PlaneGeometry(16, 40), new THREE.MeshBasicMaterial({ color: 0x2a221a })); fl.rotation.x = -Math.PI / 2; fl.position.y = -3.4; s.add(fl);
    const pm = new THREE.PMREMGenerator(this.renderer); this.env = pm.fromScene(s, 0.02).texture; pm.dispose();
    progress(0.62, 'Cutting the first tunnels');
  }
  async newGame(seed: string, car: CarSpec, attract: boolean, progress: (p: number, t: string) => void) {
    this.stop();
    this.game?.dispose();
    const g = (this.game = new Game(this, seed, car, attract));
    g.resize();
    let n = 0; const t0 = performance.now();
    for (;;) {
      g.world.update(g.player.dist, 12);
      let have = 0, want = 0;
      for (const c of g.world.chunks.values()) if (c.d0 < g.player.dist + 120) { want++; if (c.state === 2) have++; }
      n = want ? have / want : 0;
      progress(0.62 + n * 0.34, 'Cutting the first tunnels');
      if ((n >= 1 && want > 10) || performance.now() - t0 > 25000) break;
      await new Promise((r) => setTimeout(r, 12));
    }
    for (let i = 0; i < 16; i++) g.world.update(g.player.dist, 12);
    progress(0.98, 'Lighting lamps');
    await new Promise((r) => setTimeout(r, 30));
    g.frame(1 / 60);
    progress(1, '');
  }
  run() { this.stop(); this.last = performance.now(); const f = (t: number) => { this.raf = requestAnimationFrame(f); const dt = Math.min(0.05, Math.max(0.001, (t - this.last) / 1000)); this.last = t; const g = this.game; if (g) { g.perf((t - this.lastReal) / 1000); this.lastReal = t; g.frame(dt); } }; this.lastReal = this.last; this.raf = requestAnimationFrame(f); }
  private lastReal = 0;
  stop() { cancelAnimationFrame(this.raf); }
  dispose() { this.stop(); this.game?.dispose(); this.renderer.dispose(); }
}

export class Game {
  e: Engine; scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(70, 1.7, 0.12, 620);
  world: World; pool: PropPool; phys: Physics; fx: Particles; sound: Sound; post: Post; dir: Director; swarm: Swarm;
  player: Vehicle; cars: Vehicle[] = []; spiderMat: THREE.Material;
  time = 0; paused = false; over = false; why = ''; attract: boolean;
  keys = new Set<string>(); touch = { steer: 0, throttle: 0, brake: 0, boost: false, drift: false };
  history: Edge[] = []; cinematic: GiantSpider | null = null; flash = 0;
  score = 0; seed: string; camMode = 0;
  private alerts: Alert[] = []; private aid = 1; private trauma = 0; private hudT = 0;
  private spot: THREE.SpotLight; private fill: THREE.PointLight; private hemi: THREE.HemisphereLight; private sun: THREE.DirectionalLight; private sky: THREE.Mesh;
  private camPos = V(); private camYaw = 0; private camLook = V(); private camD = 6.6; private expo = 1.1; private fogC = new THREE.Color(0.05, 0.045, 0.036); private fogD = 0.008; private ambC = new THREE.Color(); private ambI = 0.5; private heatA = 18;
  private safe = { e: null as Edge | null, s: 0 }; private zone = ''; private place = ''; private placeT = 0; private curChamber = -1;
  private ft = 1 / 60; private scale = 1; private scaleT = 0; private hurtV = 0; private cineA = 0; private orphan: { m: THREE.Object3D }[] = [];
  private calm = 0; private looseT = 0; private clinging = 0; private smokeT = 0;

  constructor(e: Engine, seed: string, car: CarSpec, attract: boolean) {
    this.e = e; this.seed = seed; this.attract = attract; this.sound = e.sound;
    const q = Q[e.settings.quality], n = seedNum(seed);
    this.pool = new PropPool(); this.scene.add(this.pool.group);
    this.world = new World(this.scene, this.pool, n, q.lights, q.view);
    this.phys = new Physics(this.pool); this.phys.start();
    this.world.onChunk = (c) => this.phys.dropStatic(c);
    this.phys.onHit = (p, v, b) => { const d = p.distanceTo(this.cam.position); this.sound.play(b.kind === 'rock' ? 'rock' : b.kind === 'beam' ? 'crack' : 'clang', d, clamp(v / 14, 0.15, 1) * (b.mass > 60 ? 1 : 0.5)); if (b.kind === 'rock' && b.r > 0.35) { this.fx.emit('dust', p.x, p.y - b.r * 0.5, p.z, { n: 2, spread: 2, size: b.r * 0.9, life: 1.3 }); if (b.r > 0.8 && d < 40) this.shake(0.2); } };
    this.fx = new Particles(this.scene); this.fx.density = q.dust;
    this.spiderMat = this.pool.uber;
    this.post = new Post(q.samples); this.post.useAO = q.ao;
    this.scene.environment = e.env; this.scene.environmentIntensity = 0.5;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x40362c, 0.5); this.scene.add(this.hemi);
    this.spot = new THREE.SpotLight(0xfff0d8, 170, 170, 0.58, 0.7, 0.95); this.spot.castShadow = true; this.spot.shadow.mapSize.set(q.shadow, q.shadow); this.spot.shadow.camera.near = 1.2; this.spot.shadow.camera.far = 110; this.spot.shadow.bias = -0.0006; this.spot.shadow.normalBias = 0.05; this.scene.add(this.spot, this.spot.target);
    this.fill = new THREE.PointLight(0xffe6c8, 26, 20, 1.6); this.scene.add(this.fill);
    this.sun = new THREE.DirectionalLight(0xfff0d4, 0); this.sun.castShadow = true; this.sun.shadow.mapSize.set(q.shadow, q.shadow); const sc = this.sun.shadow.camera; sc.left = sc.bottom = -62; sc.right = sc.top = 62; sc.near = 10; sc.far = 260; this.sun.shadow.bias = -0.0008; this.sun.shadow.normalBias = 0.12; this.scene.add(this.sun, this.sun.target);
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(560, 24, 14), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: true, uniforms: { uTime: shared.uTime }, vertexShader: 'varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.); gl_Position=p.xyww; }', fragmentShader: `varying vec3 vD; uniform float uTime; float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);} float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
void main(){ vec3 d=normalize(vD); float e=max(d.y,0.); vec3 c=mix(vec3(1.5,1.55,1.5),vec3(.34,.66,1.35),pow(e,.55)); vec2 q=d.xz/(d.y+.16)*1.3+uTime*.004; float k=n(q)*.5+n(q*2.3)*.27+n(q*5.1)*.15+n(q*11.)*.08; c=mix(c,vec3(2.2,2.15,2.05)*(.75+.5*k),smoothstep(.5,.78,k)*smoothstep(0.,.2,d.y)); vec3 s=normalize(vec3(.36,.9,.26)); c+=vec3(30.,27.,21.)*smoothstep(.9994,.9997,dot(d,s)); gl_FragColor=vec4(c,1.); }` }));
    this.sky.renderOrder = -5; this.sky.frustumCulled = false; this.scene.add(this.sky);

    this.world.track.ensure(900);
    const first = this.world.track.edges.get(this.world.track.blocks[0].first)!;
    const carMat = makeUberMaterial();
    this.player = new Vehicle(0, car, car.color, 'You', carMat, first);
    this.player.place(first, 26, 0); this.cars.push(this.player);
    RIVALS.forEach(([name, col, c], i) => { const v = new Vehicle(i + 1, CARS[c], col, name, carMat, first); v.ai = { lane: 0, laneT: 0, next: null, skill: 0.9 + i * 0.03, rng: new Rng(hash2(n, 50 + i)), stun: 0, swerve: 0 }; v.place(first, 14 + Math.floor(i / 2) * 9 + (i > 1 ? 14 : 0), i % 2 ? 2.7 : -2.7); this.cars.push(v); });
    if (attract) this.player.ai = { lane: 0, laneT: 0, next: null, skill: 0.72, rng: new Rng(5), stun: 0, swerve: 0 };
    for (const v of this.cars) { this.scene.add(v.group); v.sync(); }
    this.history.push(first);
    this.dir = new Director(this); this.swarm = new Swarm(this);
    this.safe = { e: first, s: 26 };
    this.camYaw = this.player.yaw; this.camPos.copy(this.player.pos).add(V(0, 2.6, -7)); this.world.onChunk = (c) => this.phys.dropStatic(c);
  }

  dispose() {
    this.world.dispose(); this.dir.reset(); this.phys.dispose(); this.sound.hushLoops(); this.sound.engine(0, 0, false);
    this.scene.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); });
    for (const t of [this.post.rt, this.post.half, this.post.aoT, this.post.hdr, this.post.ldr]) t?.dispose();
    this.spot.shadow.map?.dispose(); this.sun.shadow.map?.dispose(); void this.orphan;
  }

  // ------------------------------------------------------------------ feedback
  shake(k: number) { this.trauma = Math.min(1.5, Math.max(this.trauma, k)); }
  alert(text: string, level: Alert['level'], dur = 2, side = 0) { if (this.attract) return; this.alerts = this.alerts.filter((a) => a.text !== text).slice(-2); this.alerts.push({ id: this.aid++, text, level, until: this.time + dur, side }); }
  nearMiss(text: string) { this.score += 150; this.player.boost = Math.min(100, this.player.boost + 14); this.alert(text + ' +150', 'good', 1.2); this.shake(0.3); }
  impactFx(v: Vehicle, k: number) { const s = Math.sin(v.yaw), c = Math.cos(v.yaw); this.fx.emit('spark', v.pos.x + s, v.pos.y + 0.8, v.pos.z + c, { n: 8 + k * 26, spread: 7, life: 0.6 }); if (v === this.player) { this.shake(0.3 + k * 0.8); this.sound.play('hit', 0, 0.4 + k * 0.6); } }
  hurt(v: Vehicle, d: number, why: string) {
    if (d <= 0 || v.invuln > 0 && !v.held) return;
    v.hull -= d * (1000 / (v.spec.mass * 0.5 + 500)); if (v === this.player) this.calm = 0;
    if (v === this.player) {
      if (this.attract) { v.hull = v.spec.hull; return; }
      this.hurtV = Math.min(1, this.hurtV + d / 30);
      if (v.hull <= 0 && !this.over) { this.over = true; this.why = why; v.hull = 0; this.dir.explode(v.pos.clone(), v.edge, 7); this.sound.engine(0, 0, false); }
    } else if (v.hull <= 0) { v.hull = v.spec.hull; v.ai!.stun = 7; this.alert(`${v.name} wrecked`, 'good', 1.6); this.score += 400; this.fx.emit('fire', v.pos.x, v.pos.y + 1, v.pos.z, { n: 20, spread: 5 }); this.sound.play('boom', v.pos.distanceTo(this.player.pos) + 25); }
  }
  startCocoon(s: GiantSpider) { this.cinematic = s; this.cineA = this.camYaw + Math.PI * 0.8; this.alert('CAUGHT', 'danger', 2); }
  endCocoon() { this.cinematic = null; this.alert('FREE — GO', 'good', 1.6); this.camYaw = this.player.yaw; this.score += 300; }

  resize() { const w = this.e.canvas.clientWidth || innerWidth, h = this.e.canvas.clientHeight || innerHeight, k = Q[this.e.settings.quality].scale * this.scale * Math.min(devicePixelRatio || 1, 1.5); const W = Math.max(320, Math.round(w * k)), H = Math.max(180, Math.round(h * k)); this.e.renderer.setPixelRatio(1); this.e.renderer.setSize(W, H, false); this.post.size(W, H); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); }
  /** hold frame rate by trading resolution */
  perf(dt: number) { if (dt > 0.5) return; this.ft = damp(this.ft, dt, 1.2, dt); this.scaleT += dt; if (this.scaleT > 2.5) { this.scaleT = 0; const s = this.scale; if (this.ft > 1 / 44) this.scale = Math.max(0.5, s * 0.86); else if (this.ft < 1 / 57 && s < 1) this.scale = Math.min(1, s * 1.07); if (Math.abs(s - this.scale) > 0.01) this.resize(); } }

  key(c: string, down: boolean) {
    if (!down) { this.keys.delete(c); return; }
    if (this.keys.has(c)) return;
    this.keys.add(c);
    if (this.paused || this.over || this.attract) return;
    if (c === 'KeyE' || c === 'KeyF') this.dir.doAction();
    if (c === 'KeyR' && !this.player.held) this.respawn(this.player, false);
    if (c === 'KeyC') this.camMode = (this.camMode + 1) % 3;
  }
  private input() {
    const k = this.keys, I = this.player.input, on = (...c: string[]) => c.some((x) => k.has(x));
    let st = (on('KeyD', 'ArrowRight') ? 1 : 0) - (on('KeyA', 'ArrowLeft') ? 1 : 0), th = on('KeyW', 'ArrowUp') ? 1 : 0, br = on('KeyS', 'ArrowDown') ? 1 : 0, bo = on('ShiftLeft', 'ShiftRight'), dr = on('Space');
    const t = this.touch; st = clamp(st + t.steer, -1, 1); th = Math.max(th, t.throttle); br = Math.max(br, t.brake); bo = bo || t.boost; dr = dr || t.drift;
    for (const p of navigator.getGamepads?.() ?? []) if (p?.connected) { const a = p.axes[0] ?? 0; if (Math.abs(a) > 0.12) st = a; th = Math.max(th, p.buttons[7]?.value ?? 0); br = Math.max(br, p.buttons[6]?.value ?? 0); bo = bo || !!p.buttons[0]?.pressed; dr = dr || !!p.buttons[1]?.pressed || !!p.buttons[5]?.pressed; if (p.buttons[2]?.pressed) { if (!k.has('pad2')) { k.add('pad2'); this.dir.doAction(); } } else k.delete('pad2'); break; }
    // spiders on the bodywork drag at the steering
    I.steer = clamp(st + (this.clinging > 3 ? noise3(this.time * 2.2, 3, 7) * clamp(this.clinging * 0.022, 0, 0.35) : 0), -1, 1); I.throttle = th; I.brake = br; I.boost = bo; I.drift = dr;
    if (this.over) { I.throttle = I.steer = 0; I.brake = 0.6; I.boost = false; }
  }

  respawn(v: Vehicle, penalty: boolean) {
    const T = this.world.track; let e = v.edge, s = v === this.player && this.safe.e === e ? this.safe.s : Math.max(5, v.s - 4);
    if (e.blocked || e.brokenTo > 0) { const sib = (T.nodes.get(e.from)?.out ?? []).map((i) => T.edges.get(i)!).filter((q) => !q.blocked); if (sib.length) { e = sib[0]; s = clamp(v.s, 8, e.len * 0.45); } }
    while (s > 4 && e.S[edgeAt(e, s).i].sup) s -= 2;
    v.held = false; v.place(e, s, 0); const a = edgeAt(e, s); v.vel.set(Math.sin(a.h) * 12, 0, Math.cos(a.h) * 12); v.invuln = 2.2; v.drag = 0;
    if (v.ai) v.ai.next = null;
    if (v === this.player) { this.camYaw = v.yaw; if (penalty) { v.invuln = 0; this.hurt(v, 16, 'Lost to the chasm'); v.invuln = 2.2; this.alert('RECOVERED', 'warn', 1.4); } }
  }

  // ------------------------------------------------------------------ one frame
  frame(dt: number) {
    if (this.paused) { this.render(0); return; }
    this.time += dt; shared.uTime.value = this.time;
    const P = this.player, W = this.world;
    if (!this.attract) this.input();
    this.dir.update(dt);
    for (const v of this.cars) if (v.ai) { driveAI(v, W.track, v === P ? v.dist : P.dist, this.dir.avoid, dt); if (this.over) v.ai.stun = 0; }
    const n = dt > 0.02 ? 2 : 1;
    for (let i = 0; i < n; i++) for (const v of this.cars) v.step(W, dt / n);
    // bodywork contact between racers
    for (let i = 0; i < this.cars.length; i++) for (let j = i + 1; j < this.cars.length; j++) {
      const a = this.cars[i], b = this.cars[j]; if (a.held || b.held) continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d = Math.hypot(dx, dz); if (d > 2.5 || Math.abs(a.pos.y - b.pos.y) > 2) continue;
      const nx = dx / (d + 0.01), nz = dz / (d + 0.01), ov = 2.5 - d, ma = b.spec.mass / (a.spec.mass + b.spec.mass); a.pos.x -= nx * ov * ma; a.pos.z -= nz * ov * ma; b.pos.x += nx * ov * (1 - ma); b.pos.z += nz * ov * (1 - ma);
      const vn = (b.vel.x - a.vel.x) * nx + (b.vel.z - a.vel.z) * nz; if (vn < 0) { a.vel.x += nx * vn * ma * 1.2; a.vel.z += nz * vn * ma * 1.2; b.vel.x -= nx * vn * (1 - ma) * 1.2; b.vel.z -= nz * vn * (1 - ma) * 1.2; if (vn < -3 && (a === P || b === P)) { this.impactFx(P, clamp(-vn / 30, 0.1, 0.8)); this.hurt(P, -vn * 0.25, 'Collision'); } }
    }
    for (const v of this.cars) {
      if (!v.held) v.locate(W.track);
      if (v.impact > 5) { this.hurt(v, (v.impact - 4) * 0.62, 'Hit the wall'); if (v === P) this.impactFx(v, clamp(v.impact / 26, 0.1, 1)); }
      if (v.wall > 0 && Math.abs(v.vf) > 8 && Math.random() < 0.6) { const s = Math.sign(v.lat); this.fx.emit('spark', v.pos.x - Math.cos(v.yaw) * s * 1.05, v.pos.y + 0.6, v.pos.z + Math.sin(v.yaw) * s * 1.05, { n: 3, spread: 3, v: [v.vel.x * 0.3, 2, v.vel.z * 0.3], life: 0.5 }); }
      if (v.landed > 5) { if (v === P) { this.shake(clamp(v.landed / 22, 0.15, 0.8)); this.sound.play('hit', 0, clamp(v.landed / 20, 0.2, 1)); if (v.landed > 15) this.hurt(v, (v.landed - 15) * 0.8, 'Hard landing'); } this.fx.emit('dust', v.pos.x, v.pos.y + 0.2, v.pos.z, { n: 8, spread: 3.5, size: 0.7, life: 1.2 }); }
      const ey = edgeAt(v.edge, v.s).y;
      if (!v.held && (v.pos.y < ey - 7 && v.onGround || v.pos.y < ey - 24 || v.pos.y > ey + 16)) this.respawn(v, v === P && v.pos.y < ey);
      if (!v.held && v.input.throttle > 0 && Math.abs(v.vf) < 2) v.stuck += dt; else v.stuck = Math.max(0, v.stuck - dt * 3);
      if (v.ai && (v.stuck > 2.6 || (v.edge.blocked && !v.edge.brokenTo && v.stuck > 1))) this.respawn(v, false);
      if (v.ai && v !== P) {
        const gap = v.dist - P.dist;
        if (gap < -120) { const h = P.s > 75 ? { e: P.edge, s: P.s - 70 } : this.history.length > 1 ? { e: this.history[this.history.length - 2], s: Math.max(4, this.history[this.history.length - 2].len - 60) } : null; if (h && !h.e.blocked && h.e.brokenTo < 0) { v.place(h.e, h.s, 0); v.vel.set(Math.sin(v.yaw) * 30, 0, Math.cos(v.yaw) * 30); v.ai.next = null; } }
        if (gap > 210) { v.vel.multiplyScalar(0.96); }
      }
      if (v.onGround && !v.held && v.surf === 'dry' && Math.random() < dt * Math.abs(v.vf) * (v.drifting ? 1.6 : 0.45)) this.fx.emit('dust', v.pos.x - Math.sin(v.yaw) * 1.5 + (Math.random() - 0.5) * 1.6, v.pos.y + 0.25, v.pos.z - Math.cos(v.yaw) * 1.5, { v: [v.vel.x * 0.25, 1, v.vel.z * 0.25], spread: 0.8, size: v.drifting ? 0.75 : 0.45, life: 1.1, alpha: 0.6 });
      if (v.boosting && Math.random() < dt * 60) for (const q of [-0.5, 0.5]) this.fx.emit('fire', v.pos.x - Math.sin(v.yaw) * 2 - Math.cos(v.yaw) * q, v.pos.y + 1.3, v.pos.z - Math.cos(v.yaw) * 2 + Math.sin(v.yaw) * q, { v: [v.vel.x * 0.75, 0.5, v.vel.z * 0.75], spread: 0.5, size: 0.16, life: 0.16, jitter: 0.03 });
      v.sync(); this.phys.vehicle(v.id, v.pos, v.quat);
    }
    // limp-home repairs once things settle
    this.calm += dt; if (this.calm > 5 && !this.over) P.hull = Math.min(P.spec.hull, P.hull + 1.8 * dt);
    // heat
    const S = P.edge.S[edgeAt(P.edge, P.s).i], th = W.sampleTheme(S);
    this.heatA = damp(this.heatA, th.heat, 0.8, dt); P.heat(this.heatA, this.dir.cooling, dt);
    for (const v of this.cars) if (v.ai && v !== P) v.heat(20, 0, dt);
    if (P.temp > 112) { this.smokeT -= dt; if (this.smokeT < 0) { this.smokeT = 0.07; this.fx.emit('steam', P.pos.x - Math.sin(P.yaw) * 1.5, P.pos.y + 1.3, P.pos.z - Math.cos(P.yaw) * 1.5, { v: [P.vel.x * 0.5, 2, P.vel.z * 0.5], size: 0.4, spread: 0.6, life: 0.9 }); } if (P.temp > 132 && !this.attract) this.hurt(P, 2.2 * dt, 'Engine burned out'); }
    if (P.edge !== this.history[this.history.length - 1]) { this.history.push(P.edge); if (this.history.length > 9) this.history.shift(); }
    if (P.onGround && !P.edge.S[P.hint].sup && !P.edge.blocked && !P.held) this.safe = { e: P.edge, s: P.s };
    this.clinging = this.swarm.update(dt); if (this.clinging > 0 && !P.held) { P.drag = Math.max(P.drag, this.clinging * 0.006); if (!this.attract && this.clinging > 6) this.hurt(P, this.clinging * 0.02 * dt, 'Overrun by spiders'); }

    W.update(P.dist);
    W.spin(dt, P.dist);
    if ((this.looseT -= dt) < 0) { this.looseT = 0.1; this.wakeProps(); }
    this.phys.syncStatics(W, P.pos.x, P.pos.y, P.pos.z, [P.edge]);
    if (this.time % 1 < dt && this.dir.avoid.length) this.phys.syncStatics(W, P.pos.x + P.vel.x, P.pos.y, P.pos.z + P.vel.z, []);
    this.phys.step(dt, P.pos);
    this.camera(dt); this.atmosphere(dt, th);
    this.audio(th);
    this.fx.update(dt, this.cam.position, this.e.canvas.height);
    this.pool.flush();
    this.render(dt);
    this.alerts = this.alerts.filter((a) => a.until > this.time); this.hurtV = Math.max(0, this.hurtV - dt * 1.4);
    if ((this.hudT -= dt) < 0) { this.hudT = 0.06; this.e.onHud(this.hud()); }
  }

  /** loose props become rigid bodies just before anyone can reach them */
  private wakeProps() {
    const P = this.player;
    for (const lb of this.world.blocks) {
      if (lb.b.d0 > P.dist + 60 || lb.b.d1 < P.dist - 20) continue;
      for (const i of lb.items) if (i.mass > 0 && i.inst && !i.gone) {
        const x = i.m.elements[12] - P.pos.x, z = i.m.elements[14] - P.pos.z, y = i.m.elements[13] - P.pos.y, d = x * x + z * z;
        if (d < 42 * 42 && Math.abs(y) < 14 && this.world.chunks.get(`${Math.floor(i.m.elements[12] / 20)},${Math.floor((i.m.elements[13] - 0.2) / 20)},${Math.floor(i.m.elements[14] / 20)}`)?.state === 2) { this.world.take(i); const m = i.m.clone(); m.elements[13] += 0.06; this.phys.spawn(i.type, m, { kind: 'prop', mass: i.mass, color: i.color, sleep: true }); }
      }
    }
  }

  private camera(dt: number) {
    const P = this.player, W = this.world, c = this.cam;
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    const k = this.trauma * this.trauma * this.e.settings.shake, t = this.time;
    if (this.cinematic) {
      const s = this.cinematic, tgt = P.group.position.clone().add(V(0, 1, 0)); this.cineA += dt * 0.26;
      let R = (s.state === 'hang' || s.state === 'hoist' ? 11.5 : 12.5) * s.k; const h = s.state === 'hang' ? -1.5 : 2.5;
      const dir = V(Math.sin(this.cineA), h / R, Math.cos(this.cineA)); let d = 1.5; for (let i = 0; i < 24 && d < R; i++) { const q = -W.sdf(tgt.x + dir.x * d, tgt.y + dir.y * d, tgt.z + dir.z * d, false); if (q < 0.7) break; d += Math.max(0.3, q * 0.7); } R = Math.min(R, d);
      const want = tgt.clone().addScaledVector(dir, R); this.camPos.lerp(want, 1 - Math.exp(-3.4 * dt)); this.camLook.lerp(tgt, 1 - Math.exp(-7 * dt)); c.fov = damp(c.fov, 62, 3, dt);
      c.position.copy(this.camPos);
    } else {
      const sp = P.speed, back = this.keys.has('KeyB') || this.keys.has('KeyQ');
      const va = sp > 6 ? Math.atan2(P.vel.x, P.vel.z) : P.yaw; let ty = P.yaw + Math.atan2(Math.sin(va - P.yaw), Math.cos(va - P.yaw)) * 0.45; if (P.vf < -1) ty = P.yaw;
      let dy = ty - this.camYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); this.camYaw += dy * (1 - Math.exp(-7.5 * dt));
      const yaw = this.camYaw + (back ? Math.PI : 0), s = Math.sin(yaw), q = Math.cos(yaw);
      const mode = this.camMode, D = mode === 0 ? 6.9 + sp * 0.02 : mode === 1 ? 4.9 : -0.5, H = mode === 0 ? 2.65 : mode === 1 ? 1.95 : 1.55;
      const o = P.pos.clone().add(V(0, 1.5, 0));
      let d = D; if (D > 0) { d = 0.8; for (let i = 0; i < 14 && d < D; i++) { const r = d / D, g = -W.sdf(o.x - s * d, o.y + (H - 1.5) * r, o.z - q * d, false); if (g < 0.5) break; d += Math.max(0.25, g * 0.8); } d = Math.min(D, d); }
      this.camD = d < this.camD ? damp(this.camD, d, 22, dt) : damp(this.camD, d, 3.5, dt);
      const pitch = P.onGround ? P.pitch : 0;
      const px = P.pos.x - s * this.camD, pz = P.pos.z - q * this.camD;
      this.camPos.set(px, damp(this.camPos.y, P.pos.y + H + Math.sin(pitch) * this.camD * 0.7, 16, dt), pz); if (Math.abs(this.camPos.y - P.pos.y - H) > 5) this.camPos.y = P.pos.y + H;
      this.camLook.set(P.pos.x + s * 12, P.pos.y + 1.35 - Math.sin(pitch) * 9, P.pos.z + q * 12);
      c.position.copy(this.camPos);
      c.fov = damp(c.fov, 67 + clamp(sp / 55, 0, 1.2) * 15 + (P.boosting ? 5 : 0), 4, dt);
      P.body.visible = mode !== 2;
    }
    for (const v of this.cars) if (v !== P) v.group.visible = v.pos.distanceTo(c.position) > 3.4 || this.camMode === 2;
    c.up.set(noise3(t * 11, 0, 5) * k * 0.05 + (this.cinematic ? 0 : -P.yawRate * 0.0), 1, 0);
    c.position.x += noise3(t * 14, 1, 0) * k * 0.28; c.position.y += noise3(t * 15, 4, 0) * k * 0.24; c.position.z += noise3(t * 13, 7, 0) * k * 0.28;
    c.lookAt(this.camLook.x + noise3(t * 12, 9, 0) * k * 0.5, this.camLook.y + noise3(t * 12, 13, 0) * k * 0.4, this.camLook.z); c.updateProjectionMatrix(); c.updateMatrixWorld();
  }

  private atmosphere(dt: number, th: ReturnType<World['sampleTheme']>) {
    const P = this.player, W = this.world, D = this.dir, c = this.cam.position, k = 1 - Math.exp(-2.2 * dt);
    const fwd = V(); this.cam.getWorldDirection(fwd);
    let pit = 0; const pits = shared.uPit.value; let pi = 0; pits[0].w = pits[1].w = 0;
    for (const lb of W.blocks) for (const ch of lb.b.chambers) if (ch.type === 14 && lb.b.theme === PIT && pi < 2) { const R = Math.max(ch.sx, ch.sz) * 1.12, d = Math.hypot(ch.x - c.x, ch.z - c.z); if (d < R + 300) { pits[pi++].set(ch.x, ch.z, R, 1); pit = Math.max(pit, smooth(R + 4, R - 14, d)); } }
    const near = pi > 0;
    this.sun.intensity = near ? 13 : 0; this.sun.shadow.autoUpdate = near; this.sky.visible = near; if (near) { this.sky.position.copy(c); const q = P.pos; this.sun.target.position.copy(q); this.sun.position.set(q.x + 46, q.y + 116, q.z + 33); }
    const pow = D.powerOut > 0 ? (noise3(this.time * 17, 0, 0) > 0.28 ? 0.45 : 0.05) : 1;
    W.updateLights(c, fwd, dt, this.time, pow); shared.uGI.value = damp(shared.uGI.value, D.powerOut > 0 ? 0.22 : 1, 6, dt);
    const esc = D.escape || D.trainGap > 0 && D.train ? 1 : 0, dng = Math.max(D.danger * 0.7, esc), pul = 0.5 + 0.5 * Math.sin(this.time * 6.2);
    const em = (dng * 0.16 + (D.powerOut > 0 ? 0.11 : 0)) * (0.35 + 0.65 * pul) * (1 - pit); shared.uEmerg.value.setRGB(em * 1.9, em * 0.2, em * 0.1);
    this.fogC.lerp(new THREE.Color(...th.fog), k); if (pit > 0.4) this.fogC.lerp(new THREE.Color(0.42, 0.5, 0.6), k * 2); this.fogD = damp(this.fogD, pit > 0.4 ? 0.0016 : th.fogD * (D.escape ? 1.7 : 1), 2, dt);
    this.ambC.lerp(new THREE.Color(...th.amb), k); this.ambI = damp(this.ambI, lerp(th.ambI, 6.5, pit), 3, dt);
    this.hemi.color.copy(this.ambC); this.hemi.groundColor.copy(this.ambC).multiplyScalar(0.42); this.hemi.intensity = this.ambI * 0.5;
    this.scene.environmentIntensity = 0.42 + pit * 1.2; this.expo = damp(this.expo, lerp(1.35, 0.98, pit), pit > 0.5 ? 1.5 : 2.4, dt);
    this.fx.amb.setRGB(this.ambC.r * 0.1 + pit * 0.3 + em * 0.3, this.ambC.g * 0.1 + pit * 0.3, this.ambC.b * 0.1 + pit * 0.3);
    // headlights
    const q = P.quat, lp = V(0, 1.45, 1.6).applyQuaternion(q).add(P.group.position), lt = V(0, -0.9, 26).applyQuaternion(q).add(P.group.position); this.spot.position.copy(lp); this.spot.target.position.copy(lt); this.spot.intensity = (this.over ? 0 : 175) * (1 - pit * 0.8);
    this.fill.position.copy(P.group.position).add(V(-Math.sin(P.yaw) * 2.4, 3.1, -Math.cos(P.yaw) * 2.4)); this.fill.intensity = this.cinematic ? 90 : 15; if (this.cinematic) this.fill.position.copy(c).add(V(0, 2, 0)); this.fill.distance = this.cinematic ? 55 : 15;

    const po = this.post; (po.fog.uniforms.uFog.value as THREE.Color).copy(this.fogC).multiplyScalar(0.75); po.fog.uniforms.uDen.value = this.fogD; po.fog.uniforms.uFloor.value = P.pos.y; (po.fog.uniforms.uEm.value as THREE.Color).copy(shared.uEmerg.value);
    this.flash = Math.max(0, this.flash - dt * 2.4);
    const b = po.blur.uniforms; b.uExp.value = this.expo * (1 + this.flash * 2.2); b.uHurt.value = this.hurtV * 0.5;
    // forward travel only, measured along the view axis, shutter of ~1/50 s
    const f = this.cinematic || P.held ? 0 : Math.max(0, P.vel.dot(fwd)); b.uFwd.value = this.e.settings.motionBlur ? Math.max(0, f - 14) * 0.016 : 0;
    (b.uCar.value as THREE.Matrix4).copy(P.group.matrixWorld).invert().multiply(this.cam.matrixWorld);
    const kp = b.uKeep.value as THREE.Vector4[], list: { p: THREE.Vector3; r: number; d: number }[] = [];
    for (const v of this.cars) if (v !== P) list.push({ p: v.pos.clone().add(V(0, 0.9, 0)), r: 2.4, d: v.pos.distanceTo(c) }); for (const a of D.avoid) { const d = Math.hypot(a.x - c.x, a.z - c.z); if (d < 45) list.push({ p: V(a.x, a.y, a.z), r: a.r + 0.5, d }); }
    list.sort((x, y) => x.d - y.d); for (let i = 0; i < 6; i++) { const o = list[i]; if (o) { const v = o.p.applyMatrix4(this.cam.matrixWorldInverse); kp[i].set(v.x, v.y, v.z, o.r); } else kp[i].w = 0; }
  }

  private audio(th: ReturnType<World['sampleTheme']>) {
    const P = this.player, s = this.sound, v = Math.abs(P.vf), gear = v < 12 ? v / 12 : v < 24 ? (v - 8) / 16 : v < 38 ? (v - 18) / 20 : (v - 28) / 30;
    s.engine(clamp(0.18 + gear * 0.8 + (P.onGround ? 0 : 0.2), 0, 1.25), P.input.throttle * 0.8 + (P.boosting ? 0.5 : 0), !this.attract && !this.over);
    const a = this.attract ? 0.35 : 1; s.loop('wind', 320 + v * 17, 0.5, clamp(v / 60, 0, 1) ** 2 * 0.28 * a); s.loop('tyre', 190 + v * 6, 0.8, P.onGround ? clamp(v / 50, 0, 1) * 0.16 * a : 0, 'lowpass'); s.loop('scrape', 2100, 1.6, P.wall > 0 ? clamp(v / 30, 0, 1) * 0.3 * a : 0);
    s.loop('skid', 980, 5, P.drifting ? 0.14 * a : 0); s.loop('water', 2400, 0.5, P.surf === 'water' ? 0.25 * a : th.wet > 0.8 ? 0.035 : 0.006); s.loop('boost', 760, 0.7, P.boosting ? 0.34 * a : 0); s.loop('lava', 55, 1, th.lava * 0.45 * a, 'lowpass');
    s.loop('esc', 75, 0.9, this.dir.escape ? 1.3 * a : 0, 'lowpass');
    const ch = this.world.blocks.find((b) => b.b.d0 <= P.dist && b.b.d1 > P.dist)?.b.chambers[0]; s.setSpace(ch && ch.theme !== PIT ? 0.9 : th.pit ? 0 : 0.32);
    if (ch && ch.id !== this.curChamber && Math.hypot(ch.x - P.pos.x, ch.z - P.pos.z) < Math.max(ch.sx, ch.sz)) { this.curChamber = ch.id; this.place = ch.name; this.placeT = this.time + 3.2; }
    this.zone = THEMES[P.edge.S[P.hint].mix > 0.5 ? P.edge.S[P.hint].thB : P.edge.S[P.hint].thA].name;
  }

  private hud(): Hud {
    const P = this.player, T = this.world.track, rk = 1 + this.cars.filter((v) => v !== P && v.dist > P.dist).length;
    let fork: Hud['fork'] = null; const left = P.edge.len - P.s, o = T.nodes.get(P.edge.to)?.out ?? [];
    if (o.length > 1 && left < 175) { const nd = T.nodes.get(P.edge.to)!; fork = { dist: left, lanes: o.map((i) => { const e = T.edges.get(i)!, pts: [number, number][] = []; for (let q = 0; q <= 9; q++) { const a = edgeAt(e, (q / 9) * Math.min(e.len, 230)), dx = a.x - nd.x, dz = a.z - nd.z; pts.push([-dx * Math.cos(nd.h) + dz * Math.sin(nd.h), dx * Math.sin(nd.h) + dz * Math.cos(nd.h)]); } return { pts, label: e.label, risk: e.risk, blocked: e.blocked && !e.sealed, sealed: e.sealed }; }) }; }
    const s = this.cinematic, D = this.dir;
    return {
      speed: Math.abs(P.vf) * 3.6, temp: P.temp, power: P.power(), hull: Math.max(0, P.hull), hullMax: P.spec.hull, boost: P.boost, boosting: P.boosting, dist: Math.max(0, P.dist - 26), rank: rk, total: this.cars.length, score: Math.round(this.score + Math.max(0, P.dist)),
      alerts: this.alerts, prompt: D.prompt, fork, train: D.train && D.trainGap > 0 ? { gap: D.trainGap, side: D.trainSide } : null, cocoon: s ? { stage: s.state, tear: s.tear, prog: s.prog } : null,
      zone: this.zone, place: this.place, placeT: this.placeT - this.time, danger: D.danger, spiders: this.clinging, cooling: D.cooling > 0, surf: P.surf, stuck: P.stuck > 1.2, rivals: this.cars.filter((v) => v !== P).map((v) => ({ name: v.name, gap: v.dist - P.dist, color: '#' + RIVALS[v.id - 1][1].toString(16).padStart(6, '0') })).sort((a, b) => b.gap - a.gap), seed: this.seed, over: this.over, why: this.why, fps: 1 / this.ft,
    };
  }
  render(dt: number) { void dt; this.e.renderer.info.reset(); this.post.render(this.e.renderer, this.scene, this.cam, this.time); }

  /** jump to the nth block of a kind (used by automated checks) */
  debugJump(kind: string, nth = 0, back = 20) {
    const T = this.world.track; let b; for (let d = 2000; d < 40000 && !b; d += 2000) { T.ensure(d); b = T.blocks.filter((q) => q.kind === kind || q.layout === kind)[nth]; }
    if (!b) return null; const e = T.edges.get(b.first)!; this.player.place(e, Math.max(3, Math.min(back, e.len - 5)), 0); this.safe = { e, s: 10 }; this.history = [e]; this.camYaw = this.player.yaw; this.camPos.copy(this.player.pos); for (const v of this.cars) if (v !== this.player) { v.place(e, 4, 0); v.ai!.next = null; }
    return { index: b.index, layout: b.layout, theme: b.theme, d0: b.d0 };
  }
}
export function seedNum(s: string): number { let h = 2166136261 >>> 0; for (const ch of s.trim().toUpperCase()) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
