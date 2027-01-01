import * as THREE from "three";
import type { Audio } from "./audio";
import { LimbCollider, type Body } from "./collide";
import { FlowerHead } from "./flower";
import type { FX } from "./fx";
import { barkTexture } from "./textures";
import { Limb } from "./tube";
import type { Victim } from "./victims";
import { bezier, clamp, damp, easeOut, groundHeight, lerp, rand, smooth, V } from "./utils";

export type AttackKind = "vine" | "whip" | "tongue" | "root";
type Phase = "idle" | "windup" | "strike" | "wrap" | "drag" | "feed" | "retract";

interface Hunter {
  kind: AttackKind;
  limb: Limb;
  phase: Phase;
  t: number;
  stuck: number;
  victim: Victim | null;
  reach: number;
  angle: number;
  coil: number; // fraction of the limb that wraps
  turns: number;
  aim: THREE.Vector3;
  from: THREE.Vector3;
  grab: THREE.Vector3;
  base: THREE.Vector3;
  rest: THREE.Vector3; // where the tip was when released
}

/** A rope of three roots twisting round each other, planted as one foot. */
interface Bundle {
  strands: Limb[];
  angle: number;
  reach: number;
  height: number;
  turns: number;
  foot: THREE.Vector3;
  from: THREE.Vector3;
  to: THREE.Vector3;
  step: number; // <0 planted
  born: number;
}

const BUNDLES = 5;
const HUB = 4; // radius of the ring where the roots leave the soil
const ROOT_R = 0.56;
const ROOT_TIP = 0.13;
const SCALE = 1.15;
/** every root and vine shares this spiral, so neighbours never cross */
const spiral = (r: number) => Math.log(r / HUB) * 0.55;

const Q = new THREE.Quaternion();
const A = V(), B = V(), C = V(), D = V(), E = V(), F = V(), AIM = V();
const GLOW = new THREE.Color("#5dffe4");
const PINK = new THREE.Color("#ff4f9e");
const LABEL: Record<AttackKind, string> = { vine: "Thorn vine", whip: "Feeler whip", tongue: "Tongue", root: "Root ambush" };

export class Plant {
  group = new THREE.Group();
  core = V(1, 0, -1);
  head = V(-5, 16.7, 1);
  age = 0;
  bite = 0;
  private bloom = 0;
  struggle = 0;
  meals = 0;
  stalk = true;
  viewer = V(0, 10, 45);
  autoHunt = true;
  moving = false;
  hunters: Hunter[] = [];
  onEvent: (msg: string) => void = () => {};
  private bundles: Bundle[] = [];
  private bodies: Body[] = [];
  private line = Array.from({ length: 42 }, () => V());
  private collider = new LimbCollider();
  private stem: Limb;
  private stamens: Limb[] = [];
  private tips: THREE.Mesh[] = [];
  private flower = new FlowerHead();
  private cooldown = 3;
  private dripT = 0;
  private headVel = V();
  private look = V(0, 5, 30);
  private fx: FX;
  private audio: Audio;

  constructor(fx: FX, audio: Audio) {
    this.fx = fx;
    this.audio = audio;
    const bark = barkTexture();
    const skin = new THREE.MeshStandardMaterial({ map: bark, bumpMap: bark, bumpScale: 2.5, vertexColors: true, roughness: 0.58, metalness: 0.08 });
    const slick = new THREE.MeshPhysicalMaterial({ vertexColors: true, map: bark, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.15, emissive: "#3a0830", emissiveIntensity: 0.6 });

    this.stem = new Limb({ nodes: 20, rings: 70, radial: 16, radius: 0.95, tip: 0.6, ridge: 0.1, colors: ["#3b1538", "#7c2a56", "#7a4a4c", "#647a32"], thorns: 46, thornSize: 0.7, material: skin });
    this.group.add(this.stem.group, this.flower.group);

    // the great arching roots that double as legs
    const palette = [
      ["#2b0e2b", "#6d1f4e", "#a14466", "#55602c"],
      ["#1f1030", "#4b2060", "#8a3464", "#7c3a58"],
      ["#36122c", "#842a52", "#b4566a", "#6e7836"],
    ];
    for (let i = 0; i < BUNDLES; i++) {
      const strands = [0, 1, 2].map((k) => new Limb({ nodes: 42, rings: 88, radial: 10, radius: ROOT_R, tip: ROOT_TIP, ridge: 0.12, colors: palette[(i + k) % 3], thorns: 30, thornSize: 0.42, material: skin }));
      const b: Bundle = { strands, angle: (i / BUNDLES) * Math.PI * 2 + 0.3, reach: rand(17, 21.5), height: [6.2, 4, 5.6, 3.6, 5][i], turns: rand(2, 2.8), foot: V(), from: V(), to: V(), step: -1, born: 0.5 + ((i * 3) % 5) * 0.5 };
      this.idealFoot(b, b.foot);
      this.bundles.push(b);
      strands.forEach((l) => {
        this.group.add(l.group);
        this.bodies.push({ limb: l, mass: 4 });
      });
    }
    this.bodies.push({ limb: this.stem, mass: 12 });

    const add = (kind: AttackKind, limb: Limb, angle: number, reach: number, coil: number, turns: number) => {
      this.hunters.push({ kind, limb, phase: "idle", t: 0, stuck: 0, victim: null, reach, angle, coil, turns, aim: V(), from: V(), grab: V(), base: V(), rest: V() });
      limb.growth = 0;
      this.group.add(limb.group);
      this.bodies.push({ limb, mass: 1 });
    };
    for (let i = 0; i < 5; i++)
      add("vine", new Limb({ nodes: 56, rings: 150, radial: 9, radius: 0.4, tip: 0.07, colors: ["#3a1236", "#8c2660", "#b0486c", "#8aa044"], thorns: 40, thornSize: 0.34, material: skin }), ((i + 0.5) / BUNDLES) * Math.PI * 2 + 0.3, 38, 0.42, 2);
    for (let i = 0; i < 2; i++)
      add("whip", new Limb({ nodes: 52, rings: 150, radial: 8, radius: 0.21, tip: 0.08, ridge: 0.02, paddle: 0.36, colors: ["#5a1458", "#5b4aa8", "#a02a86", "#ff3f8c"], material: slick }), i ? -1 : 1, 40, 0.4, 2);
    add("tongue", new Limb({ nodes: 46, rings: 120, radial: 10, radius: 0.34, tip: 0.12, ridge: 0.03, paddle: 0.4, colors: ["#5c0a3e", "#c4186a", "#ff4f8f", "#ff8fb0"], material: slick }), 0, 36, 0.38, 1.5);
    for (let i = 0; i < 3; i++)
      add("root", new Limb({ nodes: 50, rings: 130, radial: 10, radius: 0.56, tip: 0.08, ridge: 0.15, colors: ["#241418", "#4e2430", "#87385a", "#b85a70"], thorns: 34, thornSize: 0.42, material: skin }), i * 2.1, 40, 0.42, 1.5);

    const tipMat = new THREE.MeshStandardMaterial({ color: "#bffff2", emissive: "#3dffd8", emissiveIntensity: 3 });
    for (let i = 0; i < 4; i++) {
      const l = new Limb({ nodes: 16, rings: 40, radial: 6, radius: 0.085, tip: 0.035, ridge: 0, colors: ["#5a2a8a", "#4aa8b8", "#9dfff0"], material: slick });
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), tipMat);
      this.stamens.push(l);
      this.bodies.push({ limb: l, mass: 0.5 });
      this.tips.push(bulb);
      this.group.add(l.group, bulb);
    }
  }

  regrow() {
    this.age = 0;
    this.hunters.forEach((h) => {
      if (h.victim && h.victim.state === "held") h.victim.release();
      else if (h.victim) h.victim.claimed = false;
      h.victim = null;
      h.phase = "idle";
      h.limb.growth = 0;
    });
    this.core.set(1, 0, -1);
    this.head.set(-5, 16.7, 1);
    this.headVel.set(0, 0, 0);
    this.bodies.forEach((b) => b.limb.reset());
    this.bundles.forEach((l) => {
      this.idealFoot(l, l.foot);
      l.step = -1;
    });
  }

  private idealFoot(l: Bundle, out: THREE.Vector3) {
    const a = l.angle + spiral(l.reach);
    return out.set(this.core.x + Math.cos(a) * l.reach, 0, this.core.z + Math.sin(a) * l.reach);
  }

  get ready() {
    return this.age > 11;
  }

  grabbedPlayer() {
    return this.hunters.some((h) => h.victim?.isPlayer && (h.phase === "wrap" || h.phase === "drag"));
  }

  mash() {
    if (this.grabbedPlayer()) this.struggle += 0.11;
  }

  /** returns false when nothing suitable is available */
  attack(kind: AttackKind, victims: Victim[], preferred?: Victim) {
    if (!this.ready) return false;
    const idle = this.hunters.filter((x) => x.kind === kind && x.phase === "idle");
    let h = idle[0];
    if (!h) return false;
    const origin = kind === "vine" || kind === "root" ? this.core : this.head;
    const options = victims
      .filter((v) => v.state === "free" && !v.claimed && v.pos.distanceTo(origin) < h.reach)
      .sort((a, b) => a.pos.distanceTo(origin) - b.pos.distanceTo(origin));
    const v = preferred && options.includes(preferred) ? preferred : options[Math.floor(Math.random() * Math.min(3, options.length))];
    if (!v) return false;
    if (kind === "vine") {
      // the vine already facing the prey strikes, so it needn't cross the others
      const a = Math.atan2(v.pos.z - this.core.z, v.pos.x - this.core.x);
      const off = (x: Hunter) => Math.cos(x.angle + 0.5 - a);
      h = idle.reduce((m, x) => (off(x) > off(m) ? x : m));
    }
    h.victim = v;
    v.claimed = true;
    h.phase = "windup";
    h.t = 0;
    h.limb.tipPos(h.from);
    if (kind === "root") {
      // burrow out of the soil beside the prey
      const a = Math.atan2(v.pos.z - this.core.z, v.pos.x - this.core.x) + rand(-0.8, 0.8);
      h.base.set(v.pos.x + Math.cos(a) * 6, 0, v.pos.z + Math.sin(a) * 6);
      h.base.y = groundHeight(h.base.x, h.base.z) - 1;
      h.limb.growth = 0;
      h.from.copy(h.base);
      this.limbReset(h);
      this.audio.rumble();
    } else this.audio.growl();
    this.onEvent(`${LABEL[kind]} is hunting ${v.isPlayer ? "YOU" : "a " + v.kind}`);
    return true;
  }

  private limbReset(h: Hunter) {
    h.limb.pos.forEach((p, i) => {
      p.copy(h.base).y += i * 0.01;
      h.limb.vel[i].set(0, 0, 0);
    });
  }

  private mouth(out: THREE.Vector3) {
    return out.set(0, 0, 1.6).applyQuaternion(this.flower.group.quaternion).add(this.head);
  }

  private finish(h: Hunter) {
    h.phase = "retract";
    h.t = 0;
    h.stuck = 0;
    h.limb.tipPos(h.rest);
    h.victim = null;
  }

  update(dt: number, time: number, victims: Victim[]) {
    this.age += dt;
    const age = this.age;
    if (age < 5 && Math.random() < 0.5) {
      A.set(this.core.x + rand(-9, 9), 0, this.core.z + rand(-9, 9));
      this.fx.burst(A, 0.35);
      this.fx.shake = Math.max(this.fx.shake, 0.18);
    }

    this.locomote(dt, time, victims);
    this.updateHead(dt, time, victims);
    this.updateRoots(dt, time);

    // stem: thick neck from the crown of roots up into the blossom
    const stemG = easeOut((age - 2.5) / 4.5);
    const back = B.set(0, 0, -1.6).applyQuaternion(this.flower.group.quaternion).add(this.head);
    A.set(this.core.x, groundHeight(this.core.x, this.core.z) - 1, this.core.z);
    C.set(this.core.x + 1 + Math.sin(time * 0.7) * 0.5, this.head.y * 0.75, this.core.z - 1.5);
    D.set(0, -0.5, -7).applyQuaternion(this.flower.group.quaternion).add(back);
    const sn = this.stem.goal.length;
    for (let i = 0; i < sn; i++) {
      const p = bezier(this.stem.goal[i], A, C, D, back, i / (sn - 1));
      // stay upright inside the ring of roots, bend only once above them
      const free = smooth((p.y - 7) / 5);
      p.x = lerp(this.core.x, p.x, free);
      p.z = lerp(this.core.z, p.z, free);
    }
    this.stem.growth = stemG;
    this.stem.simulate(dt, 160, 90, 16, 1);

    // blossom
    const fg = this.flower.group;
    const headScale = easeOut((age - 4.5) / 3.5) * SCALE;
    this.stem.tipPos(E);
    fg.position.copy(stemG < 0.995 ? E : this.head);
    fg.scale.setScalar(Math.max(0.001, headScale));
    fg.visible = age > 4.5;
    const bloom = smooth((age - 7) / 4) * (0.93 + Math.sin(time * 1.1) * 0.07);
    this.bloom = bloom;
    this.bite = Math.max(0, this.bite - dt * 1.4);

    this.updateStamens(dt, time);
    this.hunters.forEach((h, i) => this.updateHunter(h, i, dt, time));
    this.struggle = Math.max(0, this.struggle - dt * 0.22);

    // nothing may pass through anything else: resolve contacts, then skin
    this.clearFlower();
    this.collider.solve(this.bodies);


    // director
    this.cooldown -= dt;
    if (this.autoHunt && this.ready && this.cooldown <= 0) {
      const busy = this.hunters.filter((h) => h.phase !== "idle" && h.phase !== "retract").length;
      if (busy < 2) {
        const player = victims.find((v) => v.isPlayer);
        const kinds: AttackKind[] = ["vine", "root", "whip", "tongue"];
        const kind = kinds[Math.floor(Math.random() * 4)];
        if (!this.attack(kind, victims, player && Math.random() < 0.6 ? player : undefined)) this.attack("root", victims);
      }
      this.cooldown = rand(2.5, 5);
    }

    // slime dripping off the petals
    this.dripT -= dt;
    if (this.dripT <= 0 && bloom > 0.5) {
      const a = rand(0, Math.PI * 2);
      A.set(Math.cos(a) * rand(4, 8), Math.sin(a) * rand(4, 8), rand(0, 1.5)).applyQuaternion(fg.quaternion).add(this.head);
      this.fx.drip(A);
      this.dripT = 0.07;
    }
  }

  /** rebuild the visible surfaces; once per drawn frame is enough */
  skin(time: number) {
    this.flower.update(this.bloom, this.bite, time);
    this.bodies.forEach((b) => b.limb.rebuild(time));
    this.stamens.forEach((l, i) => l.tipPos(this.tips[i].position));
  }

  private locomote(dt: number, time: number, victims: Victim[]) {
    this.moving = false;
    if (!this.stalk || !this.ready || this.hunters.some((h) => h.phase !== "idle" && h.phase !== "retract" && h.kind !== "root")) return;
    const prey = victims.find((v) => v.isPlayer && v.state === "free") ?? victims.find((v) => v.state === "free" && v.kind === "truck");
    if (!prey) return;
    A.copy(prey.pos).setY(0);
    const r = A.length();
    if (r > 11) A.multiplyScalar(11 / r);
    A.sub(B.copy(this.core).setY(0));
    const d = A.length();
    if (d < 6) return;
    this.moving = true;
    // lurching gait
    this.core.addScaledVector(A.normalize(), dt * 1.5 * (0.7 + 0.3 * Math.sin(time * 3)));
  }

  private updateHead(dt: number, time: number, victims: Victim[]) {
    const active = this.hunters.find((h) => h.victim && h.phase !== "idle");
    const player = victims.find((v) => v.isPlayer);
    // show its face to the watcher, turning toward prey when it hunts
    const focus = C.copy(this.viewer);
    if (active?.victim) focus.lerp(active.victim.pos, active.phase === "drag" ? 0.35 : 0.55);
    else if (player) focus.copy(player.pos);
    else { focus.x += 20; focus.y -= 4; }
    this.look.lerp(focus, damp(2, dt));
    A.set(
      this.core.x - 6 + Math.sin(time * 0.63) * 0.9,
      (16.2 + Math.sin(time * 0.91) * 0.55 + (this.moving ? 1.4 : 0)) + 0.5,
      this.core.z + 2 + Math.cos(time * 0.47) * 0.8,
    );
    // lunge toward whatever holds its attention
    B.subVectors(this.look, A).setY(0).normalize();
    const feeding = active && (active.phase === "drag" || active.phase === "feed");
    A.addScaledVector(B, active ? (feeding ? 1 : 3) : 0.5);
    if (active?.phase === "windup") A.y += 1.5;
    this.headVel.addScaledVector(A.sub(this.head), 14 * dt).multiplyScalar(Math.exp(-4.5 * dt));
    this.head.addScaledVector(this.headVel, dt);

    const q = this.flower.group.quaternion.clone();
    B.copy(this.look).sub(this.head);
    B.y = clamp(B.y, -Math.hypot(B.x, B.z) * 0.45, 20);
    this.flower.group.position.copy(this.head);
    this.flower.group.lookAt(C.copy(this.head).add(B));
    const target = this.flower.group.quaternion.clone();
    this.flower.group.quaternion.copy(q).slerp(target, damp(2.5, dt));
  }

  private updateRoots(dt: number, time: number) {
    let budget = 2 - this.bundles.filter((b) => b.step >= 0).length;
    this.bundles.forEach((b, i) => {
      this.idealFoot(b, D);
      if (b.step < 0 && budget > 0 && this.ready && Math.hypot(D.x - b.foot.x, D.z - b.foot.z) > 2.4) {
        budget--;
        b.step = 0;
        b.from.copy(b.foot);
        b.to.copy(D).addScaledVector(A.subVectors(D, b.foot), 0.6);
        this.fx.burst(b.foot, 0.9);
      }
      let lift = 0;
      if (b.step >= 0) {
        b.step += dt * 0.95;
        b.foot.lerpVectors(b.from, b.to, smooth(b.step));
        lift = Math.sin(clamp(b.step) * Math.PI) * 3;
        if (b.step >= 1) {
          b.step = -1;
          this.fx.burst(b.foot, 1.1);
          this.fx.shake = Math.max(this.fx.shake, 0.22);
        }
      }
      // planted feet lag behind the moving core; that shear is spread down the rope
      const shiftX = b.foot.x - D.x, shiftZ = b.foot.z - D.z;
      const sway = Math.sin(time * 0.5 + i * 1.3) * 0.07;
      const centre = (u: number, out: THREE.Vector3) => {
        const r = HUB + (b.reach - HUB) * Math.pow(u, 1.35);
        const a = b.angle + spiral(r) + (sway + Math.sin(u * 9 - time * 1.1 + i) * 0.05) * u;
        const w = smooth(u);
        out.set(this.core.x + Math.cos(a) * r + shiftX * w, 0, this.core.z + Math.sin(a) * r + shiftZ * w);
        // one tall arch, a dive under the soil, then a smaller hump
        const big = Math.sin(Math.PI * clamp(Math.pow(u / 0.7, 0.72)));
        const small = Math.sin(Math.PI * clamp((u - 0.7) / 0.3));
        const breathe = 1 + Math.sin(time * 0.8 + i * 1.7) * 0.06;
        out.y = groundHeight(out.x, out.z) - 1 + (big * (b.height + 1) + small * 2.9) * breathe + lift * smooth(u * 1.4);
        return out;
      };
      const line = this.line, L = line.length;
      for (let k = 0; k < L; k++) centre(k / (L - 1), line[k]);
      b.strands.forEach((l, s) => {
        const g = easeOut((this.age - b.born - s * 0.45) / 5);
        const n = l.goal.length;
        for (let k = 0; k < n; k++) {
          const u = k / (n - 1);
          A.copy(line[k]);
          B.subVectors(line[Math.min(L - 1, k + 1)], line[Math.max(0, k - 1)]).normalize();
          C.set(-B.z, 0, B.x).normalize();
          E.crossVectors(B, C);
          // helix radius always exceeds what three touching strands need
          const thick = ROOT_R * Math.pow(1 - u, 0.75) + ROOT_TIP;
          const rad = thick * 1.45 + 0.08 + smooth((u - 0.55) / 0.45) * 1.5;
          const ph = (s / 3) * Math.PI * 2 + u * b.turns * Math.PI * 2 + Math.sin(time * 0.35 + i) * 0.35 * u;
          l.goal[k].copy(A).addScaledVector(C, Math.cos(ph) * rad).addScaledVector(E, Math.sin(ph) * rad);
        }
        l.growth = g;
        l.simulate(dt, 150, 80, 30, 0.5);
        if (g > 0.01 && g < 0.95 && Math.random() < 0.1) {
          l.tipPos(D);
          if (D.y < groundHeight(D.x, D.z) + 0.8) this.fx.burst(D, 0.45);
        }
      });
    });
  }

  /** ground-level root points, used to stop vehicles driving through them */
  pushOut(v: Victim) {
    for (const b of this.bundles)
      for (const l of b.strands) {
        const N = l.pos.length, last = Math.floor(l.growth * (N - 1));
        for (let i = 0; i < last; i++) {
          const p = l.pos[i], r = l.radiusAt(i / (N - 1));
          if (p.y - r > v.pos.y + 2.5 || p.y + r < v.pos.y + 0.1) continue;
          const dx = v.pos.x - p.x, dz = v.pos.z - p.z, d = Math.hypot(dx, dz), min = r + 1.7;
          if (d < min && d > 0.01) {
            v.pos.x += (dx / d) * (min - d);
            v.pos.z += (dz / d) * (min - d);
          }
        }
      }
  }

  /** keep limbs off the petals: feelers stay in front, everything else goes round */
  private clearFlower() {
    const fg = this.flower.group;
    const s = fg.scale.x / SCALE;
    if (!fg.visible || s < 0.05) return;
    const q = fg.quaternion, inv = q.clone().invert();
    const visit = (l: Limb, front: boolean, until: number) => {
      const N = l.pos.length;
      for (let i = 1; i < N; i++) {
        if (i / (N - 1) > until) break;
        A.copy(l.pos[i]).sub(fg.position).applyQuaternion(inv);
        const rho = Math.hypot(A.x, A.y) || 0.01;
        if (front) {
          const z = (rho < 8 ? Math.min(rho * 0.95, 4.4) : 4.4 - (rho - 8) * 2) * s;
          if (rho < 10 && A.z < z && A.z > -5) A.z = z;
          else continue;
        } else {
          const k = (A.z - 1) / (5.5 * s);
          if (Math.abs(k) >= 1) continue;
          const lim = 9 * s * Math.sqrt(1 - k * k);
          if (rho >= lim) continue;
          A.x *= lim / rho;
          A.y *= lim / rho;
        }
        l.pos[i].copy(A.applyQuaternion(q).add(fg.position));
      }
    };
    this.bundles.forEach((b) => b.strands.forEach((l) => visit(l, false, 1)));
    this.hunters.forEach((h) => {
      if (h.limb.growth > 0.02) visit(h.limb, h.kind === "whip" || h.kind === "tongue", h.phase === "drag" ? 1 - h.coil : 1);
    });
  }

  /** point on a rounded box hugging the vehicle's body, th = angle round its length axis */
  private coilPoint(v: Victim, th: number, q: number, pad: number, out: THREE.Vector3) {
    const c = Math.cos(th), s = Math.sin(th);
    out.set(
      Math.sign(c) * Math.pow(Math.abs(c), 0.6) * (v.halfW + pad),
      v.height + Math.sign(s) * Math.pow(Math.abs(s), 0.6) * (v.height + pad),
      (q - 0.5) * v.coilLen,
    );
    return out.applyQuaternion(v.group.quaternion).add(v.pos);
  }

  private updateStamens(dt: number, time: number) {
    const fg = this.flower.group;
    const g = easeOut((this.age - 9) / 2.5);
    this.stamens.forEach((l, i) => {
      const a = (i / 4) * Math.PI * 2 + 0.785;
      const wave = time * 1.7 + i * 1.9;
      A.set(Math.cos(a) * 0.95, Math.sin(a) * 0.95, 0.5);
      B.set(Math.cos(a) * 1.3, Math.sin(a) * 1.3, 3.8);
      C.set(Math.cos(a) * 2.4 + Math.sin(wave) * 0.9, Math.sin(a) * 2.4 + 0.6, 4.8 + Math.cos(wave * 0.8) * 0.7);
      D.set(Math.cos(a) * 3.5 + Math.sin(wave * 1.3) * 1.2, Math.sin(a) * 3.2 + Math.cos(wave) * 0.9, 4.5 + Math.sin(wave * 0.7));
      [A, B, C, D].forEach((p) => p.multiplyScalar(fg.scale.x).applyQuaternion(fg.quaternion).add(fg.position));
      const n = l.goal.length;
      for (let k = 0; k < n; k++) bezier(l.goal[k], A, B, C, D, k / (n - 1));
      l.growth = g;
      l.simulate(dt, 260, 45);
      const tip = this.tips[i];
      tip.visible = g > 0.05;
      l.tipPos(tip.position);
      if (tip.visible && Math.random() < 0.06) this.fx.spark(tip.position, GLOW, rand(0.15, 0.4), 1.2, 0.5);
    });
  }

  /** idle pose control points: A anchor, B, C handles, D tip */
  private idlePose(h: Hunter, i: number, time: number) {
    const t = time * 0.55 + i * 2.3;
    if (h.kind === "vine") {
      const r = HUB + 2.5;
      A.set(this.core.x + Math.cos(h.angle) * r, 0, this.core.z + Math.sin(h.angle) * r);
      A.y = groundHeight(A.x, A.z) - 1;
    } else if (h.kind === "whip") {
      const s = h.angle, q = this.flower.group.quaternion;
      A.set(s * 0.95, -0.1, 0.5).multiplyScalar(SCALE).applyQuaternion(q).add(this.head);
      B.set(s * 2.5, 1, 12 + Math.sin(t) * 1.5).applyQuaternion(q).add(this.head);
      C.set(s * (16 + Math.sin(t * 1.2) * 2), 7 + Math.sin(t * 0.9) * 2.5, 8).applyQuaternion(q).add(this.head);
      D.set(s * (13.5 + Math.cos(t * 1.5) * 2), -9 + Math.sin(t * 1.4) * 2, 6 + Math.sin(t) * 2).applyQuaternion(q).add(this.head);
    } else if (h.kind === "tongue") {
      const q = this.flower.group.quaternion;
      A.set(0, 0, 0.5).applyQuaternion(q).add(this.head);
      B.set(Math.sin(t * 2) * 0.8, 0, 4.5).applyQuaternion(q).add(this.head);
      C.set(-Math.sin(t * 2.4) * 1.2, -1, 8).applyQuaternion(q).add(this.head);
      D.set(Math.sin(t * 3), -4 + Math.cos(t * 2), 6.5).applyQuaternion(q).add(this.head);
    }
  }

  private updateHunter(h: Hunter, i: number, dt: number, time: number) {
    const limb = h.limb;
    const n = limb.goal.length;
    h.t += dt;
    const v = h.victim;
    const grown = easeOut((this.age - (h.kind === "vine" ? 6 + i * 0.4 : 9)) / 3);

    if (h.kind === "root") {
      if (h.phase === "idle") {
        limb.growth = 0;
        limb.group.visible = false;
        return;
      }
      A.copy(h.base);
    } else this.idlePose(h, i, time);
    const anchor = E.copy(h.kind === "root" ? h.base : A);

    if (h.phase === "idle" || (h.phase === "retract" && h.kind !== "root")) {
      let wound = h.angle;
      for (let k = 0; k < n; k++) {
        const u = k / (n - 1);
        const p = limb.goal[k];
        const back = h.phase === "retract" ? Math.sin(Math.PI * clamp(h.t / 2)) * 5 * Math.sin(Math.PI * Math.min(u * 1.2, 1)) : 0;
        if (h.kind === "vine") {
          // ride the open lane between two root ropes, rearing up at the tip
          const r0 = HUB + 2.5;
          const r = r0 + Math.pow(u, 0.9) * 12;
          const a = h.angle + spiral(r) - spiral(r0) * (1 - u) + Math.sin(u * 7 - time * 1.3 + i) * 0.16 * u;
          p.set(this.core.x + Math.cos(a) * r, 0, this.core.z + Math.sin(a) * r);
          const wave = Math.sin(u * 6.5 - time * 1.1 + i * 2) * 1.1 * u;
          p.y = groundHeight(p.x, p.z) + lerp(-1, 1.6, smooth(u * 7)) + Math.sin(u * Math.PI) * 1.4 + wave + Math.pow(u, 4) * 3.5 + back;
          if (u > 0.1) p.y = Math.max(p.y, groundHeight(p.x, p.z) + 0.5);
          if (h.phase === "retract" && k > 0) {
            // swing home around the stem, above the roots, never straight through them
            const c = limb.pos[k];
            const cx = c.x - this.core.x, cz = c.z - this.core.z;
            const cr = Math.hypot(cx, cz);
            // follow the winding node by node, so the whole vine unwinds the same way
            const turn = Math.atan2(cz, cx) - wound;
            wound += Math.atan2(Math.sin(turn), Math.cos(turn));
            const ca = wound, da = a - ca;
            const far = clamp((Math.abs(da) * cr - 1.5) / 4);
            const na = ca + clamp(da, -0.55, 0.55);
            const nr = Math.max(r0, lerp(cr, r, 0.4), 7 * far);
            p.x = lerp(p.x, this.core.x + Math.cos(na) * nr, far);
            p.z = lerp(p.z, this.core.z + Math.sin(na) * nr, far);
            p.y = lerp(p.y, 8.5, far * smooth(u * 5));
          }
          continue;
        }
        bezier(p, A, B, C, D, u);
        const w = u * (h.kind === "tongue" ? 0.3 : 0.8);
        p.x += Math.sin(u * 11 - time * 2.4 + i) * 0.7 * w;
        p.y += Math.sin(u * 8 - time * 1.9 + i * 2) * 0.6 * w + back * 0.5;
        p.z += Math.cos(u * 10 - time * 2.1 + i) * 0.7 * w;
        p.y = Math.max(p.y, groundHeight(p.x, p.z) + 0.4);
      }
      const full = grown * (h.kind === "tongue" ? 0.8 : 1);
      limb.growth = this.age < 13 ? full : Math.min(full, limb.growth + dt * 0.45);
      if (h.phase === "retract") {
        h.stuck += dt;
        if (h.stuck > 4.5) {
          // hopelessly tangled: slip back into the soil (or throat) and sprout afresh
          limb.growth = Math.max(0, limb.growth - dt * 1.3);
          if (limb.growth <= 0) {
            limb.pos.forEach((p, k) => {
              p.copy(limb.goal[k]);
              limb.vel[k].set(0, 0, 0);
            });
            h.phase = "idle";
          }
          limb.simulate(dt, 55, 22);
          return;
        }
        // if it snagged on something, lift over it again before settling
        if (h.t > 2) {
          const snag = limb.pos.some((p, k) => p.distanceTo(limb.goal[k]) > 3.5);
          if (snag) h.t = 0;
          else h.phase = "idle";
        }
        limb.simulate(dt, 55, 22);
      } else limb.simulate(dt, 110, 34);
      return;
    }

    if (h.phase === "retract") {
      // root sinks back under the soil
      limb.growth = Math.max(0, limb.growth - dt * 0.8);
      if (limb.growth <= 0) h.phase = "idle";
      else if (Math.random() < 0.15) this.fx.burst(h.base, 0.4);
      limb.simulate(dt, 80, 40);
      return;
    }

    if (!v || v.state === "gone" || (v.state === "falling" && h.phase !== "feed")) {
      this.finish(h);
      return;
    }

    let coilW = 0;
    let lock = 0;
    const tip = F;

    switch (h.phase) {
      case "windup": {
        // coil back like a snake before striking
        const dur = h.kind === "tongue" ? 0.8 : h.kind === "root" ? 1.0 : 0.75;
        const p = smooth(h.t / dur);
        this.aimAt(h, v, anchor);
        if (h.kind === "root") {
          if (Math.random() < 0.4) this.fx.burst(h.base, 0.4);
          this.fx.shake = Math.max(this.fx.shake, 0.15);
          tip.copy(h.base).y += p * 2.5;
          limb.growth = p * 0.25;
        } else {
          C.lerpVectors(anchor, h.aim, h.kind === "tongue" ? 0.08 : 0.12);
          C.y += h.kind === "tongue" ? 1 : 7;
          tip.lerpVectors(h.from, C, p);
          limb.growth = lerp(limb.growth, h.kind === "tongue" ? 0.6 : 1, damp(6, dt));
        }
        if (h.t > dur) {
          h.phase = "strike";
          h.t = 0;
          limb.tipPos(h.from);
          this.audio.whoosh();
          if (h.kind === "root") this.fx.burst(h.base, 1.6);
        }
        break;
      }
      case "strike": {
        const dur = h.kind === "root" ? 0.6 : 0.55;
        const p = clamp(h.t / dur);
        if (p < 0.6) this.aimAt(h, v, anchor); // commits late – a fast driver can dodge
        const e = p * p * (2.2 - 1.2 * p);
        tip.lerpVectors(h.from, h.aim, e);
        tip.y += Math.sin(p * Math.PI) * (h.kind === "tongue" ? 0.8 : 4);
        limb.growth = lerp(limb.growth, 1, damp(12, dt));
        lock = p * 0.5;
        if (p >= 1) {
          v.center(C);
          if (v.state === "free" && C.distanceTo(h.aim) < 5) {
            h.phase = "wrap";
            h.t = 0;
            v.state = "held";
            h.grab.copy(v.pos);
            if (v.isPlayer) this.struggle = 0;
            this.fx.burst(v.pos, 1.1);
            this.fx.shake = Math.max(this.fx.shake, 0.6);
            this.audio.crunch();
            this.onEvent(v.isPlayer ? "GRABBED! Mash SPACE to tear free!" : `${LABEL[h.kind]} seized its prey`);
          } else {
            this.fx.burst(h.aim, 1.3);
            this.fx.shake = Math.max(this.fx.shake, 0.4);
            v.claimed = false;
            if (v.isPlayer) this.onEvent("Dodged it!");
            this.finish(h);
            return;
          }
        }
        break;
      }
      case "wrap": {
        coilW = smooth((h.t - 0.2) / 0.9);
        lock = 0.7;
        v.pos.y = h.grab.y + smooth(h.t / 0.45) * 1.9; // hoisted so the coil can pass beneath
        if (h.t > 1.2) {
          h.phase = "drag";
          h.t = 0;
          h.grab.copy(v.pos);
          this.audio.growl();
        }
        break;
      }
      case "drag": {
        coilW = 1;
        lock = 0.85;
        const dur = v.isPlayer ? 4.5 : 3.2;
        const p = smooth(h.t / dur);
        this.mouth(D).y -= v.height;
        B.copy(h.grab).y += 10;
        C.set(0, 1, 15).applyQuaternion(this.flower.group.quaternion).add(this.head); // enter from the front
        bezier(v.pos, h.grab, B, C, D, p);
        // thrash
        const amp = Math.sin(p * Math.PI) * 1.3;
        v.pos.x += Math.sin(time * 6 + i) * amp;
        v.pos.z += Math.cos(time * 4.7) * amp;
        if (h.t > dur) {
          h.phase = "feed";
          h.t = 0;
          this.bite = 1.5;
          this.audio.crunch();
          this.fx.splatter(this.mouth(A));
          this.fx.shake = 1;
          this.meals++;
          this.onEvent(v.isPlayer ? "You were devoured…" : "Devoured.");
          v.eat();
          h.victim = null;
          return;
        }
        break;
      }
    }

    if (v.isPlayer && this.struggle >= 1 && (h.phase === "wrap" || h.phase === "drag")) {
      this.struggle = 0;
      v.release();
      this.fx.splatter(v.center(A));
      this.onEvent("You broke free!");
      this.cooldown = 5;
      this.finish(h);
      return;
    }

    // pose the striking limb
    const holding = h.phase === "wrap" || h.phase === "drag";
    const coilStart = holding ? 1 - h.coil : 1;
    const pad = limb.radiusAt(1 - h.coil * 0.8) + 0.12;
    const side = i % 2 ? 1 : -1;
    AIM.copy(anchor).sub(v.pos).applyQuaternion(Q.copy(v.group.quaternion).invert());
    const th0 = Math.atan2(AIM.y - v.height, AIM.x);
    const entry = this.coilPoint(v, th0, 0, pad + 0.1, D);
    const end = holding ? entry : tip;
    const dist = anchor.distanceTo(end);
    // control points shape the serpentine arc
    B.lerpVectors(anchor, end, 0.25);
    C.lerpVectors(anchor, end, 0.72);
    const arch = h.kind === "tongue" ? 1.5 : h.kind === "root" ? 5 + dist * 0.25 : 3 + dist * 0.2;
    B.y += arch * (h.kind === "root" ? 1.3 : 1);
    C.y += arch * (h.phase === "windup" ? -0.3 : 0.8);
    const sx = -(end.z - anchor.z) / (dist || 1), sz = (end.x - anchor.x) / (dist || 1);
    const bend = side * (h.kind === "tongue" ? 0.8 : 3.5);
    B.x += sx * bend; B.z += sz * bend;
    C.x -= sx * bend * 0.6; C.z -= sz * bend * 0.6;

    if (h.kind === "tongue" || h.kind === "whip") {
      // leave the throat straight ahead, clear of the petals
      B.set(0, 0, Math.min(11, 4 + dist * 0.3)).applyQuaternion(this.flower.group.quaternion).add(anchor);
    }

    for (let k = 0; k < n; k++) {
      const u = k / (n - 1);
      const p = limb.goal[k];
      if (u <= coilStart) {
        const s = u / coilStart;
        bezier(p, anchor, B, C, end, s);
        const w = Math.sin(s * Math.PI) * (h.phase === "strike" ? 0.4 : 0.8);
        p.x += Math.sin(s * 10 - time * 7) * sx * w;
        p.z += Math.sin(s * 10 - time * 7) * sz * w;
        p.y += Math.cos(s * 9 - time * 6) * w * 0.5;
      } else {
        const q = (u - coilStart) / h.coil;
        const th = th0 + Math.min(q, coilW * 1.1) * h.turns * Math.PI * 2 * side;
        this.coilPoint(v, th, q, pad + (1 - coilW) * 0.9 + Math.max(0, q - coilW * 1.1) * 1.5, p);
      }
      if (h.kind !== "tongue") p.y = Math.max(p.y, groundHeight(p.x, p.z) + (h.kind === "root" && u < 0.08 ? -1 : 0.2));
    }
    const strikeK = h.phase === "windup" ? 60 : 230;
    limb.simulate(dt, strikeK, h.phase === "windup" ? 40 : 190, Math.floor(coilStart * (n - 1)) - (holding ? 0 : 5), lock);

    limb.tipPos(A);
    if ((h.kind === "whip" || h.kind === "tongue") && h.phase === "strike") this.fx.spark(A, PINK, 0.6, 0.4);
    if (h.kind === "root" && Math.random() < 0.1) this.fx.burst(h.base, 0.4);
  }

  /** nearest side of the bodywork, so a strike lands on the vehicle rather than inside it */
  private aimAt(h: Hunter, v: Victim, anchor: THREE.Vector3) {
    v.center(h.aim);
    const dx = anchor.x - h.aim.x, dz = anchor.z - h.aim.z, d = Math.hypot(dx, dz) || 1;
    h.aim.x += (dx / d) * 2.3;
    h.aim.z += (dz / d) * 2.3;
  }

  /** what the cinematic camera should be watching */
  focus(out: THREE.Vector3) {
    const h = this.hunters.find((x) => x.victim && x.phase !== "idle" && x.phase !== "retract");
    if (!h?.victim) return null;
    return { point: h.victim.center(out), phase: h.phase };
  }
}
