import * as THREE from "three";
import { G, windAt, patch } from "./materials";
import { bendMaterial } from "./parts";
import { NODES, Path, Rope, resample, separate } from "./rope";
import { Species, Weapon } from "./species";
import { Spring, SpringV, TAU, V3, Vec3, clamp, damp, lerp, smooth } from "./util";
import { GroundFx, Ridge } from "./ground";
import { Vehicle } from "./vehicle";
import { World } from "./world";
import { Particles } from "./particles";

export interface Ctx {
  world: World; fx: GroundFx; parts: Particles; scene: THREE.Object3D;
  heads: Record<string, THREE.BufferGeometry>; tips: Record<string, THREE.BufferGeometry>;
  sound: (kind: "reveal" | "strike" | "hit" | "tear" | "eat" | "burst" | "rumble", at: Vec3, k?: number) => void;
  onEat: (v: Vehicle, sp: Species) => void;
}
export type Phase = "idle" | "reveal" | "hunt" | "hold" | "eat" | "swallow" | "retract" | "sink" | "tunnel" | "breach" | "home" | "rise";

const UP = new V3(0, 1, 0);
const t6b = new V3(), t1 = new V3(), t2 = new V3(), t3 = new V3(), t4 = new V3(), t5 = new V3(), t6 = new V3(), t7 = new V3();
const m1 = new THREE.Matrix4(), q1 = new THREE.Quaternion(), w2 = new THREE.Vector2();
export const hash1 = (x: number, y: number) => {
  const fr = (a: number) => a - Math.floor(a);
  let a = fr(x * 0.1031), b = fr(y * 0.103); const d = a * (b + 33.33) + b * (a + 33.33); a += d; b += d; return fr((a + b) * a);
};

// ---- glue strands between a bulb and the bodywork
const strandGeo = (() => {
  const P: number[] = [], I: number[] = []; const n = 7, R = 10, S = 5;
  for (let k = 0; k < n; k++) for (let i = 0; i <= R; i++) for (let j = 0; j <= S; j++) P.push(k + 0.01, i / R, (j / S) * TAU);
  for (let k = 0; k < n; k++) for (let i = 0; i < R; i++) for (let j = 0; j < S; j++) { const a = k * (R + 1) * (S + 1) + i * (S + 1) + j, b = a + 1, c = a + S + 1, d = c + 1; I.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(P.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setIndex(I); return g;
})();
class Strands {
  a = new V3(); b = new V3(); n = new V3(0, 1, 0); u; mesh: THREE.Mesh;
  constructor() {
    this.u = { uA: { value: this.a }, uB: { value: this.b }, uN: { value: this.n }, uT: { value: 0 } };
    this.mesh = new THREE.Mesh(strandGeo, patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), {
      key: "strand", uniforms: this.u, vPars: "uniform vec3 uA,uB,uN; uniform float uT; varying float vU;",
      vMain: `float k=floor(position.x),u=position.y,a=position.z; vec3 ax=normalize(uA-uB+vec3(1e-4)); vec3 s=normalize(cross(ax,vec3(.3,.8,.5))),t=cross(ax,s);
        float an=k*2.4; vec3 o=s*cos(an)+t*sin(an); float sp=.10+.24*fract(k*.618); vec3 A=uA-ax*.25+o*sp*.9, B=uB+o*sp*1.5; float L=distance(A,B); vec3 C=mix(B,A,u); C.y-=.16*L*sin(3.1416*u)*(1.-uT*.7);
        float th=(.018+.09*pow(abs(u*2.-1.),4.))/(1.+L*.55); vec3 dr=s*cos(a)+t*sin(a); P=C+dr*th; N=dr; vU=u;`,
      fPars: "varying float vU;", fMain: "alb=vec3(.55,.75,.45); rough=.05; sss=vec3(.5,.9,.4); emis=vec3(.02,.09,.035);",
    }));
    this.mesh.frustumCulled = false; this.mesh.visible = false;
  }
}

type ArmState = "hidden" | "burrow" | "wind" | "strike" | "held" | "retract";
/** One tongue, stalk, tendril, filament or root. */
class Arm {
  rope: Rope; state: ArmState = "hidden"; t = 0; delay = 0; aim = new V3(); lp = new V3(); ln = new V3(); turn = 1; a0 = 0; path = new Path(); tip?: THREE.Mesh; tipU?: any;
  jaw = new Spring(0, 16, 0.55); strands?: Strands; phi: number; side: number; front = new V3(); fdir = new V3(); ridge?: Ridge; hole = new V3(); reel = 0; miss = 0; speed = 0;
  constructor(public pl: Predator, public w: Weapon, public i: number) {
    this.rope = new Rope(w.rope!); this.phi = ((i + 0.35) / w.count) * TAU; this.side = i % 2 ? 1 : -1;
    const c = pl.ctx; c.scene.add(this.rope.mesh); this.rope.scl = pl.scale; this.rope.ground = c.world.baseHeight.bind(c.world); this.rope.mesh.visible = false;
    if (w.type === "root") { this.rope.wBase = 17; this.rope.wTip = 6.5; this.rope.groundFrom = 7; this.rope.grav = 7; }
    if (w.tip) {
      const m = bendMaterial(pl.sp.tipPal!, "HERO", { uOpenH: { value: new THREE.Vector4() }, uBite: { value: 0 }, uSeed: { value: i * 0.17 }, uStingOut: { value: 0 }, uAcc: { value: new V3() }, uGulp: { value: new V3(0, 1, 0) } });
      this.tip = new THREE.Mesh(c.tips[w.tip], m.mat); this.tipU = m.u; this.tip.customDepthMaterial = m.depth; this.tip.matrixAutoUpdate = false; this.tip.frustumCulled = false; this.tip.castShadow = true; this.tip.visible = false; c.scene.add(this.tip);
    }
    if (w.type === "stick") { this.strands = new Strands(); c.scene.add(this.strands.mesh); }
  }
  dispose() { const s = this.pl.ctx.scene; s.remove(this.rope.mesh); if (this.tip) s.remove(this.tip); if (this.strands) s.remove(this.strands.mesh); }
  base(out: Vec3, dir: Vec3) {
    const r = this.pl.sp.mouthR * (this.w.ring ?? 0.42), D = this.pl.sp.rim;
    out.set(Math.cos(this.phi) * r, D * 0.5, Math.sin(this.phi) * r).applyMatrix4(this.pl.headM);
    dir.set(Math.cos(this.phi) * 0.28, 1, Math.sin(this.phi) * 0.28).transformDirection(this.pl.headM);
  }
  launch(delay: number) {
    this.inside = this.unwind = false; this.delay = delay; this.t = 0; this.miss = 0; this.speed = 0;
    if (this.w.type === "root") {
      this.state = "burrow"; const p = this.pl, car = p.car!;
      // all roots commit together, to a spot up the road on the plant's side of the lane; swerve and they miss
      const near = Math.sign(t5.subVectors(p.pos, car.pos).dot(car.left)) || 1; this.across.copy(car.left).multiplyScalar(-near); car.predict(0.9, this.aim).addScaledVector(car.left, near * (1.6 + (this.i % 2) * 0.7)).addScaledVector(car.fwd, 8 - this.i * 1.8);
      const a = Math.atan2(p.car!.pos.z - p.pos.z, p.car!.pos.x - p.pos.x) + (this.i - 1.5) * 0.45;
      this.front.set(p.pos.x + Math.cos(a) * 0.9, 0, p.pos.z + Math.sin(a) * 0.9); this.fdir.set(Math.cos(a), 0, Math.sin(a)); this.ridge = p.ctx.fx.ridge(0.95 * p.scale, 0.55 * p.scale); this.rope.len = 0;
    } else { this.state = "wind"; this.base(t1, t2); if (this.rope.len < 0.05) { this.rope.len = 0; this.rope.collapse(t1); } }
  }
  /** Slide back down the throat while the petals close over it. */
  inside = false; private shape: Vec3[] = []; private across = new V3(1, 0, 0);
  withdraw() { if (this.w.type === "root") { this.release(); return; } if (!this.inside) this.shape = this.rope.p.map((q) => q.clone()); this.inside = true; if (this.state !== "hidden") this.state = "retract"; }
  release() { if (this.state === "held" || this.state === "strike" || this.state === "wind") { this.state = "retract"; this.t = 0; } else if (this.state === "burrow") { this.state = "hidden"; this.ridge?.finish(); } }

  update(dt: number) {
    const pl = this.pl, car = pl.car, W = pl.ctx.world, rope = this.rope, sc = pl.scale; this.t += dt;
    if (this.state === "hidden") { rope.len = 0; rope.mesh.visible = false; if (this.tip) this.tip.visible = false; if (this.strands) this.strands.mesh.visible = false; return; }
    const root = this.w.type === "root", B = t1, E = t2;
    if (this.state === "burrow") {
      if (this.t < this.delay || !car) return;
      t3.copy(this.aim);
      t4.subVectors(t3, this.front).setY(0); const d = t4.length(); t4.normalize();
      this.fdir.lerp(t4, 1 - Math.exp(-6 * dt)).normalize(); this.speed = Math.min(this.w.speed, this.speed + 130 * dt);
      const st = Math.min(this.speed * dt, d); this.front.addScaledVector(this.fdir, st);
      const out = Math.hypot(this.front.x - pl.pos.x, this.front.z - pl.pos.z); this.front.y = W.baseHeight(this.front.x, this.front.z);
      this.ridge!.extend(this.front); if (Math.random() < dt * 26) pl.ctx.fx.burst(this.front, 1, 2.6); pl.ctx.parts.dust(this.front, 0.7, 1);
      if (d < 0.9 || out > pl.reach * 0.93 || this.t > 2.6) {
        this.hole.copy(this.front); this.ridge!.finish(); pl.ctx.fx.hole(this.front.x, this.front.z, 0.62 * sc); pl.ctx.fx.burst(this.front, 26, 7.5); for (let k = 0; k < 9; k++) pl.ctx.parts.dust(this.front, 2.2, 1.6); pl.ctx.sound("burst", this.front);
        this.state = "wind"; this.t = 0; this.delay = 0; rope.len = 0.1; rope.collapse(t5.copy(this.hole).setY(this.hole.y - 1.6));
      }
      return;
    }
    if (root) { B.copy(this.hole).setY(this.hole.y - 1.6 * sc); E.copy(UP); } else this.base(B, E);
    const p = this.path.clear();
    const L0 = root ? 5.2 * sc : 4.2 * sc;
    const windPath = () => {
      t3.crossVectors(E, UP); if (t3.lengthSq() < 0.05) t3.crossVectors(E, pl.toCar); t3.normalize();
      if (root) { p.bezier(B, t4.copy(B).addScaledVector(E, L0 * 0.75), t5.copy(B).addScaledVector(E, L0 * 0.95).addScaledVector(this.across, 1.6), t6.copy(B).addScaledVector(E, L0 * 0.48).addScaledVector(this.across, 3.8)); return; } // a hurdle thrown across the lane, open on the far side
      // a loose spiral: lead out of the throat, then curl inwards, drifting sideways so no turn crosses another
      // lanes are handed out in the order the roots of the tongues sit, so neighbours never swap sides
      const n = this.w.count, mine = B.dot(t3); let rank = 0; for (const o of pl.arms) if (o !== this && o.w === this.w || (o !== this && o.w.type === this.w.type)) { o.base(_hc, _bz); const d = _hc.dot(t3); if (d < mine || (d === mine && o.i < this.i)) rank++; }
      const lane = (rank - (n - 1) / 2) * (n > 3 ? 0.55 : 0.8), C = t4.copy(B).addScaledVector(E, 1.3 * sc);
      p.add(B); p.add(t5.copy(B).lerp(C, 0.5).addScaledVector(t3, lane * 0.4)); p.add(t5.copy(C).addScaledVector(t3, lane * 0.8));
      const F = t7.copy(E).addScaledVector(UP, -E.dot(UP)); if (F.lengthSq() < 0.05) F.copy(pl.toCar); F.normalize();
      const R0 = 1.75 * sc, unfurl = 1 + 0.08 * Math.sin(G.uTime.value * 3 + this.i);
      for (let k = 1; k <= 30; k++) {
        const u = k / 30, ang = -Math.PI / 2 + u * TAU * 1.3, R = R0 * (1 - 0.56 * u) * unfurl;
        p.add(t5.copy(C).addScaledVector(UP, R0 + Math.sin(ang) * R).addScaledVector(F, Math.cos(ang) * R).addScaledVector(t3, lane + u * 0.75 * (this.i % 2 ? 1 : -1) * (n > 1 ? 0.25 : 1)));
      }
    };
    let jawT = 0;
    if (this.state === "wind") {
      windPath(); if (this.t > this.delay) rope.len = Math.min(p.len, rope.len + dt * (root ? 30 : 17) * smooth(0, root ? 0.12 : 0.35, this.t - this.delay + 0.08));
      jawT = 0.8; if (root && car && this.t > 2.4) { this.state = "retract"; this.t = 0; } // stands as a barrier until the car reaches it
      if (rope.len > p.len * 0.93 && this.t > this.delay + 0.62 && car && (!root || car.pos.distanceTo(this.hole) < 4) && pl.phase !== "retract") {
        this.state = "strike"; this.t = 0; this.speed = 7; const d = B.distanceTo(car.pos); car.predict(clamp(d / this.w.speed, 0.1, 0.6), this.aim); pl.ctx.sound("strike", B, 0.6);
      }
    } else if (this.state === "strike" && car) {
      const d = B.distanceTo(car.pos), left = Math.max(0, d - rope.len) / this.w.speed; car.predict(clamp(left + 0.05, 0.02, 0.55), t3);
      if (this.w.count > 1) { pl.mouthPos(t4, -pl.sp.rim * 0.5); t5.subVectors(B, t4); t6.subVectors(t3, B).normalize(); t5.addScaledVector(t6, -t5.dot(t6)); t3.addScaledVector(t5, this.w.count > 3 ? 1.5 : 1.9); } if (root) t3.y += 0.9;
      this.aim.lerp(t3, 1 - Math.exp(-(this.t < 0.18 ? 14 : 5.5) * dt)); // limited homing: a hard swerve beats it
      t4.subVectors(this.aim, pl.pos); const out = t4.length(); if (out > pl.reach) this.aim.copy(pl.pos).addScaledVector(t4, pl.reach / out);
      const D = B.distanceTo(this.aim); t3.subVectors(this.aim, B).normalize();
      const c1 = t4.copy(B).addScaledVector(E, D * 0.34).addScaledVector(UP, D * 0.08), c2 = t5.copy(this.aim).addScaledVector(t3, -D * 0.3).addScaledVector(UP, D * (root ? 0.5 : 0.17) + 0.4);
      // corkscrew lash: a shared twist, each arm on its own phase, so they braid instead of crossing
      const n1 = t6.crossVectors(t3, UP).normalize(), n2 = t7.crossVectors(n1, t3).normalize(), amp = (root ? 0 : this.w.count > 3 ? 0.6 : 1.25) * sc * smooth(2, 7, D), spin = G.uTime.value * 5.5;
      for (let k = 0; k <= 34; k++) {
        const u = k / 34, v = 1 - u, env = Math.pow(Math.sin(Math.PI * u), 0.8) * (1 - 0.4 * u) * amp, th = this.phi + u * TAU * 1.6 - spin;
        _bz.set(0, 0, 0).addScaledVector(B, v * v * v).addScaledVector(c1, 3 * v * v * u).addScaledVector(c2, 3 * v * u * u).addScaledVector(this.aim, u * u * u);
        p.add(_bz.addScaledVector(n1, Math.cos(th) * env).addScaledVector(n2, Math.sin(th) * env));
      }
      this.speed = Math.min(this.w.speed, this.speed + this.w.speed * 4.5 * dt);
      rope.len = Math.min(Math.max(p.len + 0.4, rope.len - 10 * dt), rope.len + this.speed * dt, this.w.rope!.maxLen * sc * 0.98); jawT = 1;
      const tip = rope.p[NODES - 1], cd = car.closest(tip, t6);
      if (cd < (this.w.type === "stick" ? 0.75 : 0.5) && !car.captured) this.latch(car, t6, B);
      else if (rope.len >= p.len - 0.1) { this.miss += dt; if (this.miss > 0.4) { this.state = "retract"; this.t = 0; } }
      if (this.t > 1.4 || pl.pos.distanceTo(car.pos) > pl.reach + 7) { this.state = "retract"; this.t = 0; }
    } else if (this.state === "held" && car) {
      const con = car.toWorld(this.lp, t3), D = Math.max(0.5, B.distanceTo(con));
      if (this.w.type === "wrap") {
        this.wrapPath(car, B, E, D, con);
        rope.len = Math.min(p.len, rope.len + 17 * dt); if (rope.len > p.len) rope.len = p.len;
      } else {
        const n = t4.copy(this.ln).applyQuaternion(car.quat), gap = this.w.type === "stick" ? 1.0 * sc + 0.75 * smooth(0, 9000, this.pull) : root ? 0 : 0.42 * sc;
        const end = t5.copy(con).addScaledVector(n, gap);
        if (root) p.bezier(B, t6.copy(B).addScaledVector(UP, 3.4 + D * 0.4), t7.copy(con).addScaledVector(n, 1.5).addScaledVector(UP, 1.9), end);
        else p.bezier(B, t6.copy(B).addScaledVector(E, D * 0.34), t7.copy(end).addScaledVector(n, 0.25 * D + 0.3), end);
        rope.len += clamp(p.len - rope.len, -22 * dt, 22 * dt); jawT = 0;
        if (this.strands) { this.strands.b.copy(con); this.strands.a.copy(rope.p[NODES - 1]).addScaledVector(rope.tipT, 0.75 * sc); this.strands.u.uT.value = clamp(this.pull / 9000); this.strands.mesh.visible = true; }
      }
      // tension
      const dir = t6.subVectors(B, con); if (root) { dir.y -= 0.6; } const dist = dir.length(); dir.multiplyScalar(1 / dist);
      this.reel = Math.min(this.reel, dist); if (this.t > 0.25) this.reel = Math.max(1.2, this.reel - dt * (root ? 1.2 : 3.6));
      const share = 1 / Math.sqrt(pl.heldCount || 1), vr = -car.velAt(con, t4).dot(dir);
      this.pull = clamp((dist - this.reel) * 9500 + vr * 2300, 0, 21000 * share) * smooth(0, 0.3, this.t) * (0.35 + 0.65 * pl.gripV);
      dir.multiplyScalar(this.pull); if (!root) dir.y += this.pull * 0.12; car.applyForce(dir, con);
      if (this.w.type === "stick") car.honey = Math.max(car.honey, 0.55);
      if (dist > pl.reach + 9) this.release();
    } else {
      const D = car ? Math.max(0.5, B.distanceTo(car.toWorld(this.lp, t3))) : 0;
      if (this.inside && this.shape.length) { // reel back along the shape it already has, into the throat
        const shift = t4.subVectors(B, this.shape[0]); for (const q of this.shape) p.add(t5.copy(q).add(shift)); rope.len = Math.max(0, Math.min(rope.len, p.len) - dt * 22);
      } else if (this.unwind && car && !car.hidden) { this.wrapPath(car, B, E, D, t3); rope.len = Math.min(p.len, rope.len - dt * 22); if (rope.len < this.free + 0.2) this.unwind = false; } // tip slides back round the cage
      else { windPath(); rope.len = Math.max(0, rope.len - dt * lerp(4, root ? 9 : 15, smooth(0, 0.5, this.t))); } this.pull = 0;
      if (this.strands) this.strands.mesh.visible = false;
      if (rope.len < 0.12) { this.state = "hidden"; if (root) pl.ctx.parts.dust(this.hole, 1.2, 1); }
    }
    // muscles stiffen while holding, relax while recovering
    rope.wBase = this.state === "strike" ? 26 : this.state === "held" ? 26 : 15; rope.wTip = this.state === "strike" ? 13 : this.state === "held" ? 24 : 5.5; rope.zTip = this.state === "held" ? 0.9 : 0.4; rope.grav = this.state === "retract" ? 9 : 4;
    if (root && this.state === "wind") { rope.wBase = 24; rope.wTip = 19; rope.zBase = 0.95; rope.zTip = 0.75; rope.grav = 1; } // a standing hurdle is stiff wood
    rope.hull = car && !car.captured ? car : null; if (this.inside) { rope.wBase = 24; rope.wTip = 10; rope.zTip = 0.9; } rope.ref.copy(E).cross(UP).normalize(); if (rope.ref.lengthSq() < 0.1) rope.ref.set(1, 0, 0);
    rope.wrapped = this.state === "held"; if (rope.wrapped) { rope.stickFrom = this.w.type === "wrap" ? clamp(this.free / Math.max(rope.len, 0.1)) : 0.93; rope.stickK = 0.34 * smooth(0, 0.5, this.t); } else if (this.state === "retract" && this.unwind && !this.inside) { rope.wrapped = true; rope.stickFrom = clamp(this.free / Math.max(rope.len, 0.1)); rope.stickK = 0.35; } else rope.stickK = 0; rope.aim(p); rope.step(dt);
    if (root && car && this.state !== "held") this.block(car);
    this.jawT = jawT;
  }
  private jawT = 0;
  get out() { return this.state !== "hidden" && this.state !== "burrow" && this.rope.len > 0.3; }
  finish(dt: number) {
    if (!this.out) return;
    const pl = this.pl, rope = this.rope, sc = pl.scale, jawT = this.jawT;
    rope.upload(); rope.u.uGlow.value = damp(rope.u.uGlow.value, this.state === "retract" ? 0 : pl.open.x, 5, dt);
    if (this.tip) {
      const vis = rope.len > 0.9; this.tip.visible = vis; const sl = smooth(0.9, 2.4, rope.len);
      rope.tipMatrix(this.tip.matrix, sc * (this.w.tip === "jaws" ? 1.55 : 1) * lerp(0.35, 1, sl)); const j = this.jaw.step(jawT, dt);
      this.tipU.uOpenH.value.setScalar(j); this.tipU.uBite.value = this.state === "held" ? clamp(1 - j) : 0; this.tipU.uGlowK.value = rope.u.uGlow.value * (0.8 + 0.2 * Math.sin(G.uTime.value * 3 + this.i));
    }
  }
  /** Free span from the throat, then a belt around the cage. */
  private wrapPath(car: Vehicle, B: Vec3, E: Vec3, D: number, con: Vec3) {
    const p = this.path, rope = this.rope, sc = this.pl.scale; void con;
    const n = this.w.count, turns = n > 1 ? 0.9 : 1.8, gap = n > 3 ? 0.25 : 0.36, y = (n > 1 ? 0.62 : 0.66) + this.i * gap, r = rope.spec.tipR * 2.1 * sc;
    const s0 = car.belt(this.a0, r, y, t4), tan = t5.copy(car.belt(this.a0 + this.turn * 0.12, r, y, t6)).sub(s0).normalize();
    p.bezier(B, t6.copy(B).addScaledVector(E, D * 0.35), t7.copy(s0).addScaledVector(tan, -Math.min(1.8, D * 0.4)).addScaledVector(UP, 0.12 * D), t6b.copy(s0)); this.free = p.len;
    for (let k = 1; k <= 26; k++) p.add(car.belt(this.a0 + (this.turn * k * turns * TAU) / 26, r, y + (k / 26) * turns * (n > 1 ? 0.1 : 0.34), t6));
  }
  private unwind = false;
  pull = 0; private free = 0;
  latch(car: Vehicle, l: Vec3, B: Vec3) {
    this.state = "held"; this.unwind = this.w.type === "wrap"; this.t = 0; this.lp.copy(l); this.ln.set(0, 0, 0);
    if (this.w.type === "bite") { // each mouth bites where its place in the fan leads, so stalks never cross
      const c = car.toWorld(t6.set(0, 0.35, 0), _hc), off = t5.subVectors(B, this.pl.mouthPos(_bz, -this.pl.sp.rim * 0.5)), dir = t6.subVectors(c, B).normalize(); off.addScaledVector(dir, -off.dot(dir));
      if (off.lengthSq() > 0.01) { car.closest(_bz.copy(c).addScaledVector(off.normalize(), 3.2), this.lp); }
    }
    for (let k = 0; k < 2; k++) for (const o of this.pl.arms) if (o !== this && o.state === "held") { const d = t6.subVectors(this.lp, o.lp), m = d.length(); if (m < 0.8) { if (m < 0.05) d.set(Math.cos(this.phi), 0.2, Math.sin(this.phi)); this.lp.addScaledVector(d.normalize(), 0.8 - m); } } // mouths never share a bite
    l = this.lp;
    const w = car.toWorld(l, t4), n = t5.subVectors(B, w).normalize(); if (this.w.type === "root") n.lerp(UP, 0.5).normalize(); this.ln.copy(n).applyQuaternion(car.inv);
    this.a0 = Math.atan2(l.z + 0.25, l.x) + 0.0; const vside = car.toLocal(B, t6); if (!this.pl.turnDir) this.pl.turnDir = Math.sin(Math.atan2(vside.z, vside.x) - this.a0) > 0 ? -1 : 1; this.turn = this.pl.turnDir;
    this.reel = B.distanceTo(w) + 0.6; car.impulse(t6.copy(n).multiplyScalar(-750), w); this.pl.ctx.sound("hit", w, 0.8); this.pl.ctx.parts.goo(w, this.w.type === "stick" ? 10 : 5, this.w.type === "stick" ? 1 : 0);
  }
  /** Raised roots are solid: they shove the car and the car shoves them. */
  private block(car: Vehicle) {
    const rope = this.rope; for (let i = 8; i < NODES; i++) {
      const d = car.closest(rope.p[i], t6), r = 0.36 * this.pl.scale;
      if (d < r + 0.12) { const w = car.toWorld(t6, t3), n = t4.subVectors(w, rope.p[i]).setY(0); if (n.lengthSq() < 1e-4) n.copy(car.fwd).negate(); n.normalize(); const vn = car.velAt(w, t5).dot(n); if (vn < 1) { const f = clamp(2600 - vn * 900, 0, 13000); car.applyForce(n.multiplyScalar(f), w); rope.v[i].addScaledVector(n, -2); if (vn < -6) car.impact = Math.max(car.impact, 0.5); } }
    }
  }
}

const _bz = new V3(), _hc = new V3();
function pushSphere(p: Vec3, c: Vec3, r: number) {
  const dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z, d2 = dx * dx + dy * dy + dz * dz;
  if (d2 >= r * r || d2 < 1e-6) return;
  const d = Math.sqrt(d2), k = Math.min(r - d, 0.14) / d; p.x += dx * k; p.y += dy * k; p.z += dz * k; // eased out, never snapped
}
export class Predator {
  phase: Phase = "idle"; t = 0; cool = 0; car: Vehicle | null = null; live = false;
  stem: Rope; head: THREE.Mesh; hu: any; headM = new THREE.Matrix4(); arms: Arm[] = [];
  open = new Spring(0, 9, 0.62); bite = new Spring(0, 11, 0.8); sting = new Spring(0, 14, 0.7); w = 0; gripV = 1; reach: number;
  rest: Vec3[] = []; restLen: number; tipPos = new SpringV(new V3(), 7, 0.72); face = new SpringV(new V3(0, 1, 0), 7, 0.75); toCar = new V3(1, 0, 0);
  turnDir = 0; seed: number; protected hist: number[] = []; private lastHead = new V3(); private lastVel = new V3(); private acc = new V3(); protected path = new Path(); private coil = new Spring(0, 7, 0.6);
  protected eq = 0; private p0 = new V3(); private r0 = new THREE.Quaternion(); private noseIn = 1; private tries = 0; private stung = false; private lp = new V3(); forced = false; private reel = 0;
  constructor(public ctx: Ctx, public sp: Species, public pos: Vec3, public yaw: number, public scale: number) {
    this.seed = hash1(pos.x, pos.z); this.reach = sp.reach * Math.min(1.08, scale); this.stem = new Rope(sp.stem); this.stem.scl = scale;
    const r = resample(sp.rest, NODES); q1.setFromAxisAngle(UP, yaw);
    this.rest = r.nodes.map((p) => p.multiplyScalar(scale).applyQuaternion(q1).add(pos)); this.restLen = r.len * scale; this.stem.len = this.restLen; this.stem.ref.set(1, 0, 0).applyQuaternion(q1);
    const m = bendMaterial(sp.pal, "HERO", { uOpenH: { value: new THREE.Vector4() }, uBite: { value: 0 }, uSeed: { value: this.seed }, uStingOut: { value: 0 }, uDrape: { value: 0 }, uAcc: { value: this.acc }, uGulp: { value: new V3(0, 1, 0) } });
    this.hu = m.u; this.head = new THREE.Mesh(ctx.heads[sp.id], m.mat); this.head.customDepthMaterial = m.depth; this.head.matrixAutoUpdate = false; this.head.frustumCulled = false; this.head.castShadow = this.head.receiveShadow = true;
    ctx.scene.add(this.stem.mesh, this.head); this.idleTargets(0); this.stem.direct(0); this.stem.upload(); this.lastHead.copy(this.stem.p[NODES - 1]);
  }
  /** Weapons are built while the plant is still far away, so waking costs nothing. */
  arm() { if (!this.arms.length) for (const w of this.sp.weapons) if (w.rope) { const n = this.sp.id === "lure" ? 1 + Math.floor(this.seed * 2.99) : w.count; for (let i = 0; i < n; i++) this.arms.push(new Arm(this, { ...w, count: n }, i)); } return this; }
  reveal(on: boolean) { for (const o of [this.stem.mesh, this.head]) o.visible = on; for (const a of this.arms) for (const o of [a.rope.mesh, a.tip, a.strands?.mesh]) if (o) o.visible = on; }
  dispose() { this.ctx.scene.remove(this.stem.mesh, this.head); this.arms.forEach((a) => a.dispose()); this.arms = []; }
  get active() { return this.phase !== "idle"; }
  get heldCount() { let n = 0; for (const a of this.arms) if (a.state === "held") n++; return n + (this.stung ? 1 : 0); }
  mouthPos(out: Vec3, d = 0) { return out.set(0, this.sp.rim + d, 0).applyMatrix4(this.headM); }
  protected headY(out: Vec3) { return out.setFromMatrixColumn(this.headM, 1).normalize(); }

  protected idleTargets(time: number) {
    windAt(this.pos.x, this.pos.z, time, this.seed, w2).multiplyScalar(this.sp.flex * this.scale); const H = this.sp.rest[this.sp.rest.length - 1].y * this.scale;
    for (let i = 0; i < NODES; i++) { const t = i / (NODES - 1), k = t * t; this.stem.tgt[i].set(this.rest[i].x + w2.x * k, this.rest[i].y - (w2.lengthSq() * k * k * 0.5) / H, this.rest[i].z + w2.y * k); }
  }
  /** Would this vehicle pass close enough to be worth waking for? */
  sense(v: Vehicle) {
    const dx = v.pos.x - this.pos.x, dz = v.pos.z - this.pos.z, d = Math.hypot(dx, dz), sp = v.speed;
    if (d > this.reach + sp * 1.5) return false; let best = 1e9; for (const t of [0.4, 0.8, 1.2, 1.5]) { v.predict(t, t1); best = Math.min(best, Math.hypot(t1.x - this.pos.x, t1.z - this.pos.z)); }
    return best < this.reach * 0.8 && (dx * v.vel.x + dz * v.vel.z < 0 || d < this.reach * 0.5);
  }
  wake(v: Vehicle, forced = false) {
    if (this.phase !== "idle") return; this.car = v; v.will = v.isPlayer ? 1 : 0.25 + Math.random() * 0.75; this.phase = "reveal"; this.t = 0; this.gripV = 1; this.tries = 0; this.forced = forced; this.stung = false; this.turnDir = 0;
    this.tipPos.x.copy(this.stem.p[NODES - 1]); this.tipPos.v.copy(this.stem.v[NODES - 1]); this.face.x.copy(this.stem.tipT); this.face.v.set(0, 0, 0);
    this.ctx.sound("reveal", this.pos);
  }
  protected set(p: Phase) { this.phase = p; this.t = 0; }
  protected letGo(torn: boolean) {
    const c = this.car; if (torn && c) { this.ctx.sound("tear", c.pos); this.ctx.parts.goo(c.pos, 16, this.sp.id === "sticky" ? 1 : 0); }
    this.stung = false; this.arms.forEach((a) => { if (torn && a.state === "held") for (let i = NODES >> 1; i < NODES; i++) a.rope.v[i].addScaledVector(t1.subVectors(this.pos, a.rope.p[i]).normalize(), 6 * (i / NODES)); a.release(); }); this.set("retract");
  }

  update(dt: number, time: number) {
    this.t += dt; this.cool = Math.max(0, this.cool - dt); const car = this.car;
    if (this.phase === "idle") {
      this.idleTargets(time); this.stem.len = this.restLen; this.stem.direct(dt); this.w = 0;
    } else this.act(dt, time, car);
    this.stem.upload(); this.stem.tipMatrix(this.headM, this.scale); this.finishHead(dt, time);
    for (const a of this.arms) a.update(dt);
    if (this.phase !== "idle") this.declash();
    for (const a of this.arms) a.finish(dt);
    if (car && this.phase === "hold") { car.hold++; car.grip = Math.max(car.grip, this.gripV); }
  }

  /** A plant's own parts are solid to each other: tongues, stalks, neck and flower head. */
  private declash() {
    const out = this.arms.filter((a) => a.out), st = this.stem;
    for (let it = 0; it < 2; it++) for (let i = 0; i < out.length; i++) {
      const a = out[i].rope;
      separate(st, a, 0, 7, 0, NODES - 6);
      for (let j = i + 1; j < out.length; j++) separate(a, out[j].rope, 5, 5);
    }
    // the flower head itself: nothing folds back through the throat
    const R = this.sp.mouthR * this.scale; this.mouthPos(_hc, -this.sp.rim * 0.6);
    for (const a of out) { const seg = a.rope.len / (NODES - 1), end = a.state === "held" ? Math.floor((NODES - 1) * 0.6) : NODES; for (let i = Math.ceil(2.4 * this.scale / Math.max(seg, 0.01)); i < end; i++) pushSphere(a.rope.p[i], _hc, R * 0.95 + a.rope.rad(i)); }
    const clear = NODES - 1 - Math.ceil((R * 2.2) / (st.len / (NODES - 1))); // only neck that is well clear of its own flower
    for (let i = 3; i < clear; i++) pushSphere(st.p[i], _hc, R * 1.05 + st.rad(i));
    if (out.length) st.upload();
  }

  protected act(dt: number, time: number, car: Vehicle | null) {
    const sp = this.sp, st = this.stem, S = this.scale, restTip = this.rest[NODES - 1]; if (!car) { this.set("retract"); }
    const base = this.rest[0]; let openT = 1, biteT = 0, stingT = 0, coilT = 0, wT = 1, grow = 9; const H = t1.copy(restTip), F = t2.set(0, 1, 0);
    if (car) { this.toCar.subVectors(car.pos, this.pos).setY(0); if (this.toCar.lengthSq() > 0.01) this.toCar.normalize(); }
    const dist = car ? Math.hypot(car.pos.x - this.pos.x, car.pos.z - this.pos.z) : 99, needle = sp.id === "needle"; let maxL = needle ? sp.stem.maxLen * S * 0.95 : Math.min(sp.stem.maxLen * S * 0.95, this.restLen * 1.45);
    this.tipPos.w = 6; this.tipPos.z = 0.7; this.face.w = 7;
    const lost = !car || car.captured || (dist > this.reach + 10 && !this.forced);
    switch (this.phase) {
      case "reveal": { // gather: sink back, turn, peel
        const k = smooth(0, 0.9, this.t); car!.predict(0.4, t3); F.subVectors(t3, H).normalize(); F.lerp(UP, 0.25 * (1 - k)).normalize();
        H.addScaledVector(this.toCar, -1.1 * k * S).addScaledVector(UP, 0.35 * S * k); openT = 1; coilT = 0.5; stingT = needle ? smooth(0.5, 0.9, this.t) : 0;
        if (this.t > 0.35 && !this.arms.some((a) => a.state !== "hidden")) this.arms.forEach((a, i) => a.launch(a.w.type === "root" ? 0.02 + i * 0.07 : 0.12 + (i % 6) * 0.13 + (a.w.type === "wrap" && sp.id === "lily" ? 0.5 : 0)));
        if (this.t > (needle ? 0.75 : 0.95)) this.set("hunt"); break;
      }
      case "hunt": {
        car!.predict(0.25, t3); F.subVectors(t3, H).normalize(); if (lost) { this.letGo(false); break; }
        if (needle) {
          stingT = 1; const wind = 0.42;
          if (this.t < wind) { H.addScaledVector(this.toCar, -2.2 * S).addScaledVector(UP, 1.2 * S); coilT = 1; this.tipPos.w = 8; }
          else { // the neck feeds out and drives the stinger at the predicted point
            const lead = clamp((dist - 4) / 26, 0.05, 0.5); car!.predict(this.t - wind < 0.3 ? lead : 0.05, t3); t4.subVectors(t3, base).setY(0); const o = t4.length(); if (o > this.reach) t3.copy(base).addScaledVector(t4, this.reach / o).setY(t3.y);
            F.subVectors(t3, t5.copy(base).setY(base.y + 5.5 * S)).normalize(); H.copy(t3).addScaledVector(F, -3.7 * S); coilT = 0; grow = 34; this.tipPos.w = 10.5; this.tipPos.z = 0.78; this.face.w = 15;
            t5.set(0, sp.rim * 0 + 0.7 + 3.55, 0).applyMatrix4(this.headM);
            if (this.t > wind + 0.12 && car!.closest(t5, t6) < 0.55) { this.stung = true; this.lp.copy(t6); const w = car!.toWorld(t6, t5); car!.impulse(t4.copy(F).multiplyScalar(2600), w); car!.honey = 1; this.reel = t5.distanceTo(base); this.ctx.sound("hit", w, 1); this.ctx.parts.goo(w, 18, 2); this.set("hold"); }
            else if (this.t > wind + 1.05) { if (++this.tries < 2 && dist < this.reach * 0.9) this.t = 0; else this.letGo(false); }
          }
        } else {
          H.addScaledVector(this.toCar, 1.5 * S).addScaledVector(UP, -0.5 * S);
          if (this.heldCount) this.set("hold"); else if (this.t > 0.4 && this.arms.every((a) => a.state === "hidden" || a.state === "retract")) { if (++this.tries < 2 && dist < this.reach * 0.85) { this.arms.forEach((a, i) => a.launch(i * 0.08)); this.t = 0; } else this.letGo(false); }
        } break;
      }
      case "hold": {
        if (lost || !this.heldCount) { this.letGo(false); break; }
        const c = car!, effort = (c.ctl.throttle > 0.3 ? 0.13 : 0) + (c.boosting ? 0.34 : 0) + c.struggle * 0.33; this.gripV -= effort * dt * c.will; if (this.gripV <= 0) { this.letGo(true); c.vel.addScaledVector(c.fwd, 3); break; }
        F.subVectors(c.pos, H).normalize();
        if (needle) { // stinger stays seated: the neck drags, lifts and tips
          stingT = 1; const w = c.toWorld(this.lp, t3); t4.subVectors(w, t5.copy(base).setY(base.y + 4 * S)).normalize(); F.copy(t4); H.copy(w).addScaledVector(F, -3.6 * S); this.tipPos.w = 22; this.tipPos.z = 1; this.face.w = 20; grow = 30;
          this.reel = Math.max(5, this.reel - dt * 3); const d = t5.subVectors(base, w); d.y += 5; const l = d.length(); d.multiplyScalar(1 / l); const pull = clamp((l - this.reel) * 9000 - c.velAt(w, t6).dot(d) * 2300, 0, 20500) * smooth(0, 0.35, this.t) * (0.3 + 0.7 * this.gripV); c.applyForce(d.multiplyScalar(pull), w); c.honey = Math.max(c.honey, 0.5);
          if (dist < 8.2 * S && this.t > 2.1) this.startEat(); break;
        }
        if (this.t > 1.9) for (const a of this.arms) if (a.w.type === "root" && this.arms.some((o) => o.w.type === "wrap" && o.state === "held")) a.release(); // roots hand over to the tongue
        // lean down to meet the catch
        const near = smooth(this.reach, 6, dist) * smooth(0.9, 2.6, this.t), want = t3.copy(c.pos).addScaledVector(this.toCar, -(5.0 * S)).addScaledVector(UP, 1.9 * S); H.lerp(want, near * 0.9); const o = t4.subVectors(H, base); if (o.length() > maxL * 0.92) H.copy(base).addScaledVector(o.normalize(), maxL * 0.92);
        this.tipPos.w = 4.5; F.subVectors(c.pos, H).normalize(); this.mouthPos(t5, 0.8); if (t5.distanceTo(c.pos) < 4.3 * S && this.t > 2.1) this.startEat(); break;
      }
      case "eat": {
        const c = car!; this.eq += dt; const q = this.eq; biteT = smooth(0.95, 1.35, q); this.tipPos.w = 6;
        H.copy(this.p0).addScaledVector(this.toCar, -3.1 * S).addScaledVector(UP, 1.4 * S + 2.2 * smooth(0.5, 1.5, q) * S); const o = t4.subVectors(H, base); if (o.length() > maxL * 0.95) H.copy(base).addScaledVector(o.normalize(), maxL * 0.95);
        F.subVectors(t3.copy(this.p0).addScaledVector(UP, 5 * smooth(0.4, 1.4, q)), H).normalize(); this.carry(c, q); this.arms.forEach((a) => { if (q > (a.w.type === "wrap" ? 0.32 : 0.1)) a.withdraw(); });
        if (q > 1.75 && !c.hidden) { c.hidden = true; this.arms.forEach((a) => a.release()); this.ctx.sound("eat", c.pos); this.ctx.parts.goo(this.mouthPos(t5), 22, 0); this.ctx.onEat(c, sp); this.set("swallow"); } break;
      }
      case "swallow": { biteT = 1 - 0.75 * smooth(1.6, 2.4, this.t); H.addScaledVector(UP, 1.3 * S * (1 - smooth(1.4, 2.4, this.t))); F.copy(UP).addScaledVector(this.toCar, 0.3).normalize(); this.tipPos.w = 4; if (this.t > 2.5) this.set("retract"); break; }
      default: { // retract: fold away, become a plant again
        openT = 1 - smooth(0.5, 1.8, this.t); wT = 1 - smooth(0.7, 2.6, this.t); coilT = 0.3 * wT; this.tipPos.w = 3.6; F.copy(UP).addScaledVector(this.toCar, 0.4).normalize(); H.addScaledVector(UP, 0.6 * wT);
        if (this.t > 3.1 && this.arms.every((a) => a.state === "hidden") && Math.abs(st.len - this.restLen) < 0.05) { this.phase = "idle"; this.cool = 9 + this.seed * 6; this.car = null; this.open.x = 0; this.open.v = 0; }
      }
    }
    this.open.w = this.phase === "retract" ? 5 : 8.5; this.open.step(openT, dt); this.bite.step(biteT, dt); this.sting.step(stingT, dt); const cl = this.coil.step(coilT, dt); this.w = damp(this.w, wT, this.phase === "retract" ? 3 : 7, dt);
    const gy = this.ctx.world.baseHeight(H.x, H.z) + 1.5 * S; if (H.y < gy) H.y = gy;
    const T = this.tipPos.step(H, dt), D = this.face.step(F, dt); t3.copy(D).normalize();
    // stem path: rise from the root, S-coil while winding up, arrive facing the prey
    const span = T.distanceTo(base), side = t4.crossVectors(this.toCar, UP).normalize(), a = cl * (needle ? 2.6 : 1.1) * S; this.path.clear().bezier(base, t5.copy(base).addScaledVector(UP, span * 0.48 + 0.6).addScaledVector(side, a).addScaledVector(this.toCar, -a * 0.5), t6.copy(T).addScaledVector(t3, -span * 0.34).addScaledVector(side, -a).addScaledVector(UP, a * 0.6), T, 30);
    const want = clamp(lerp(this.restLen, this.path.len, clamp(this.w * 1.05)), this.restLen * 0.92, maxL); st.len += clamp(want - st.len, -(this.phase === "retract" ? 6 : 12) * dt, grow * dt);
    this.idleTargets(time); const sx = t7.crossVectors(this.toCar, UP).normalize(), amp = (needle ? 0.35 : 1.05) * S * this.w * smooth(0, 1, this.coil.x + 0.6); for (let i = 1; i < NODES; i++) { const u = i / (NODES - 1); this.path.at(u * st.len, t5); const wv = Math.sin(u * TAU * 1.25 - time * 3.6 + this.seed * 6) * Math.sin(Math.PI * u) * amp; t5.addScaledVector(sx, wv); t5.y += Math.cos(u * TAU * 1.25 - time * 3.6 + this.seed * 6) * Math.sin(Math.PI * u) * amp * 0.35; st.tgt[i].lerp(t5, this.w); }
    st.wBase = 24; st.wTip = lerp(16, needle && this.phase === "hunt" ? 15 : 11, this.w); st.zTip = this.phase === "retract" ? 0.9 : 0.6; st.grav = 3 * this.w; st.hull = car && !car.captured && needle ? car : null; st.step(dt);
    // gulp travelling down the throat and stem
    const g = this.phase === "swallow" ? this.t : -1; const gv = this.hu.uGulp.value as Vec3; const sg = st.u.uGulp.value as Vec3;
    if (this.phase === "eat") { /* set by distend() */ } else if (g >= 0) { gv.set(-0.1, 1.7, 1 - smooth(0.1, 0.9, g)); const k = smooth(0.1, 2.2, g); sg.set(lerp(0.3, st.len + 1.5, k), lerp(1.35, 1.0, k), lerp(1.4 / sp.stem.tipR - 1, 0.75, smooth(0.1, 0.8, g))); } else { gv.z = damp(gv.z, 0, 6, dt); sg.z = damp(sg.z, 0, 6, dt); }
  }

  protected startEat() { const c = this.car!; if (c.captured) return; this.set("eat"); this.eq = 0; this.stung = false; c.captured = true; c.hold = 0; this.p0.copy(c.pos); this.r0.copy(c.quat); this.noseIn = c.fwd.dot(this.headY(t1)) < 0 ? 1 : -1; this.ctx.sound("eat", c.pos, 0.6); }
  /** Throat and upper stem stretch around the catch. */
  protected distend(k: number) { (this.hu.uGulp.value as Vec3).set(-0.1, 1.7, k); (this.stem.u.uGulp.value as Vec3).set(0.3, 1.35, k * (1.4 / this.sp.stem.tipR - 1)); }
  /** Swallow: the vehicle follows the throat axis nose- or tail-first. */
  protected carry(c: Vehicle, q: number) {
    const k = smooth(0, 0.75, q), y = this.headY(t1), s = this.scale; this.mouthPos(t3, 0).addScaledVector(y, (lerp(3.6, 2.45 - this.sp.rim, smooth(0.2, 0.85, q)) - 1.55 * smooth(0.85, 1.35, q)) * s); this.distend(smooth(0.6, 1.0, q)); // held at the throat floor, then the stem swells and takes the rest
    const f = t4.copy(y).multiplyScalar(-this.noseIn), x = t5.crossVectors(UP, f); if (x.lengthSq() < 0.02) x.set(1, 0, 0); x.normalize(); m1.makeBasis(x, t6.crossVectors(f, x), f); q1.setFromRotationMatrix(m1);
    c.pos.lerpVectors(this.p0, t3, k); c.quat.slerpQuaternions(this.r0, q1, k); c.vel.set(0, 0, 0); c.ang.set(0, 0, 0); c.axes(); if (q > 0.5) c.impact = Math.max(c.impact, 0.25);
  }

  protected finishHead(dt: number, time: number) {
    const h = t1.setFromMatrixPosition(this.headM);
    if (dt > 0) {
      t2.subVectors(h, this.lastHead).multiplyScalar(1 / dt); t3.subVectors(t2, this.lastVel).multiplyScalar(1 / dt).clampLength(0, 160); this.lastVel.copy(t2); this.lastHead.copy(h); m1.copy(this.headM).invert();
      if (this.phase === "idle") { windAt(this.pos.x, this.pos.z, time, this.seed, w2); const a = w2.x, b = w2.y; windAt(this.pos.x, this.pos.z, time - 0.35, this.seed, w2); t3.set((w2.x - a) * -1.2, 0, (w2.y - b) * -1.2).applyAxisAngle(UP, -this.yaw); } else t3.multiplyScalar(0.011).addScaledVector(t2, 0.012).transformDirectionKeep(m1, this.scale);
      this.acc.lerp(t3, 1 - Math.exp(-(this.phase === "idle" ? 60 : 13) * dt)); this.hist.unshift(this.open.x); if (this.hist.length > 24) this.hist.pop();
    }
    const at = (s: number) => this.hist[Math.min(this.hist.length - 1, Math.round(s / Math.max(dt, 0.008)))] ?? 0;
    if (this.phase === "idle") this.hu.uOpenH.value.setScalar(0); else this.hu.uOpenH.value.set(at(0), at(0.08), at(0.16), at(0.24)); this.hu.uDrape.value = damp(this.hu.uDrape.value, this.sp.id === "serpent" ? (this.phase === "hold" || this.phase === "eat" ? 1 : 0) : this.phase === "idle" ? 0 : 1, 6, dt); this.hu.uBite.value = this.phase === "idle" ? 0 : clamp(this.bite.x, 0, 1.08); this.hu.uStingOut.value = this.phase === "idle" ? 0 : clamp(this.sting.x, 0, 1.03); this.head.matrix.copy(this.headM); this.head.matrixWorldNeedsUpdate = true;
  }
}
// rotate a vector by the inverse head orientation without renormalising
declare module "three" { interface Vector3 { transformDirectionKeep(m: THREE.Matrix4, s: number): THREE.Vector3 } }
THREE.Vector3.prototype.transformDirectionKeep = function (m, s) { const l = this.length(); return l < 1e-6 ? this : this.transformDirection(m).multiplyScalar(l * (s > 0 ? 1 : 1)); };

/** Dune Monarch: a flower on the end of twenty-odd metres of buried serpent. */
export class Serpent extends Predator {
  private trail: Vec3[] = []; private hp = new V3(); private hv = new V3(); private ridge: Ridge | null = null; private under = true; private passes = 0; private lat = new V3(); private spd = 0;
  constructor(ctx: Ctx, sp: Species, pos: Vec3, yaw: number, scale: number) { super(ctx, sp, pos, yaw, scale); this.stem.len = 23 * scale; this.homeTrail(); this.follow(0); this.stem.upload(); }
  private homeTrail() { // tail lies deep below the bloom
    const b = this.rest[0], n = this.rest[NODES - 1]; this.trail.length = 0; q1.setFromAxisAngle(UP, this.yaw);
    for (let i = 0; i < 60; i++) { const s = 1 - i / 59; this.trail.push(new V3(Math.sin(s * 5) * 3.4 * s, -1.2 - s * 9, Math.cos(s * 5) * 3.4 * s - 3.4 * s).applyQuaternion(q1).add(b)); }
    const k = this.trail.length; for (let i = 0; i < NODES; i += 3) this.trail.push(this.rest[i].clone()); this.trail.push(n.clone()); void k; this.hp.copy(n);
  }
  private follow(dt: number) { // body retraces the head's own path, so it slides like a snake
    const L = this.stem.len; this.path.clear(); if (this.arched) { for (let i = 0; i < Math.min(this.exit, this.trail.length); i++) this.path.add(this.trail[i]); if (!this.path.n) this.path.add(this.root); this.archPath(this.path); } else { for (const p of this.trail) this.path.add(p); this.path.add(this.hp); } const off = this.path.len - L; for (let i = 0; i < NODES; i++) this.path.at(Math.max(0, off + (i / (NODES - 1)) * L), this.stem.tgt[i]);
    if (this.blend < 1 && this.from.length) { this.blend = Math.min(1, this.blend + dt / 0.6); const k = 1 - smooth(0, 1, this.blend); for (let i = 0; i < NODES; i++) this.stem.tgt[i].lerp(this.from[i], k); } // ease from the leap into the arch
    const a = this.stem.tgt; for (let k = 0; k < 2; k++) for (let i = 1; i < NODES - 1; i++) a[i].lerp(t1.addVectors(a[i - 1], a[i + 1]).multiplyScalar(0.5), 0.35); this.stem.direct(dt);
  }
  private from: Vec3[] = []; private blend = 1; private deep = false; private exit = 0; private root = new V3(); private hs = new SpringV(new V3(), 12, 0.7); private fs = new SpringV(new V3(0, 1, 0), 9, 0.8); private arched = false;
  private rootTop(o: Vec3) { return o.copy(this.root).setY(this.ctx.world.baseHeight(this.root.x, this.root.z)); }
  /** Pose the free part of the body as an arch from its burrow to the head. */
  private arch(h: Vec3, f: Vec3, w: number, dt: number) { this.hs.w = w; this.hs.step(h, dt); this.fs.step(f, dt); this.hp.copy(this.hs.x); this.arched = true; }
  private archPath(p: Path) { const s = this.scale, f = t2.copy(this.fs.x).normalize(), b = this.root, d = b.distanceTo(this.hp), o = t7.subVectors(this.hp, b).setY(0); if (o.lengthSq() < 4) o.addScaledVector(this.toCar, 2.5); o.normalize(); p.bezier(b, t3.copy(b).addScaledVector(UP, 4 * s + d * 0.55).addScaledVector(o, -5.5 * s), t4.copy(this.hp).addScaledVector(f, -(2.8 * s + d * 0.32)).addScaledVector(o, 4 * s).addScaledVector(UP, 0.8 * s), this.hp, 28); }
  /** Turn the current arch into trail so the head can slither on from here. */
  private bake() { this.trail.length = Math.max(2, Math.min(this.trail.length, this.exit)); this.path.clear(); this.archPath(this.path); for (let s = 0.4; s < this.path.len; s += 0.4) this.trail.push(this.path.at(s, new V3())); this.exit = this.trail.length; }
  private move(dt: number) { this.hp.addScaledVector(this.hv, dt); const l = this.trail[this.trail.length - 1]; if (l.distanceTo(this.hp) > 0.35) { this.trail.push(this.hp.clone()); if (this.trail.length > 260) { this.trail.splice(0, 60); this.exit = Math.max(0, this.exit - 60); } } }
  protected idleTargets() { for (let i = 0; i < NODES; i++) this.stem.tgt[i]?.copy(this.rest[i]); }
  sense(v: Vehicle) { const d = Math.hypot(v.pos.x - this.pos.x, v.pos.z - this.pos.z); return d < 40 && d > 8 && v.speed > 6 && super.sense(v) || (d < 34 && d > 9 && v.speed > 6 && (v.pos.x - this.pos.x) * v.vel.x + (v.pos.z - this.pos.z) * v.vel.z < 0); }
  wake(v: Vehicle, f = false) { super.wake(v, f); this.set("sink"); this.passes = 0; this.hv.set(0, 0, 0); this.under = false; }
  update(dt: number, time: number) {
    this.t += dt; this.cool = Math.max(0, this.cool - dt); if (this.phase !== "idle") this.act(dt, time, this.car); this.stem.upload(); this.stem.tipMatrix(this.headM, this.scale); this.finishHead(dt, time); if (this.car && this.phase === "hold") { this.car.hold++; this.car.grip = Math.max(this.car.grip, this.gripV); }
  }
  protected act(dt: number, _time: number, car: Vehicle | null) {
    const W = this.ctx.world, S = this.scale, fx = this.ctx.fx, gy = W.baseHeight(this.hp.x, this.hp.z); let openT = 0, biteT = 0; const c = car!; this.arched = false;
    switch (this.phase) {
      case "sink": { // petals fold; the flower draws itself under
        biteT = 1; const k = smooth(0.25, 0.8, this.t); this.hv.set(0, -13 * k, 0); this.hp.addScaledVector(this.hv, dt); while (this.trail.length > 8 && this.trail[this.trail.length - 1].y > this.hp.y - 0.3) this.trail.pop();
        if (this.t > 0.45 && this.t - dt <= 0.45) { fx.hole(this.pos.x, this.pos.z, 1.5 * S); fx.burst(this.pos, 20, 4); this.ctx.sound("rumble", this.pos); } if (this.t > 0.3) this.ctx.parts.dust(this.pos, 2, 1.2);
        if (this.hp.y < W.baseHeight(this.pos.x, this.pos.z) - 5.2 * S) { this.set("tunnel"); this.spd = 6; this.ridge = null; this.hv.copy(this.toCar.subVectors(c.pos, this.hp).setY(0).normalize()).multiplyScalar(6); } break;
      }
      case "tunnel": case "home": { // steer below ground; the surface heaves above it
        const home = this.phase === "home"; let tx: Vec3; biteT = 1;
        if (home) tx = t3.copy(this.pos); else { const behind = this.passes % 2 === 1 || this.seed > 0.7; const lead = behind ? 0.12 : clamp(this.hp.distanceTo(c.pos) / 30 + 0.42, 0.45, 1.2); tx = c.predict(lead, t3); if (!behind) tx.addScaledVector(c.fwd, 2.5); else tx.addScaledVector(c.fwd, -5); }
        t4.subVectors(tx, this.hp).setY(0); const d = t4.length(); t4.normalize(); this.spd = Math.min(home ? 17 : 34, this.spd + 40 * dt); const depth = gy - 3.3 * S; t5.copy(this.hv).setY(0).normalize().lerp(t4, 1 - Math.exp(-5.5 * dt)).normalize(); const sp = Math.min(this.spd, home ? Math.max(4, d * 3) : 99); this.hv.set(t5.x * sp, clamp((depth - this.hp.y) * 4, -9, 9), t5.z * sp); this.move(dt);
        t5.copy(this.hp).setY(gy); if (!this.deep && this.hp.y < gy - 1.6 && this.hp.y > gy - 5) { if (!this.ridge) this.ridge = fx.ridge(1.75 * S, 0.85 * S); this.ridge.extend(t5); } if (!this.deep) { this.ctx.parts.dust(t5, 1.4, 1.4); if (Math.random() < dt * 22) fx.burst(t5, 2, 3.4); }
        if (home && (d < 1.2 || this.deep)) { // keep sliding down until the last coil is out of sight, then turn back up
          if (!this.deep) { this.deep = true; this.ridge?.finish(); } this.hp.y += Math.min(0, -14 * dt - this.hv.y * dt); let vis = false; for (const p of this.stem.p) if (p.y > W.baseHeight(p.x, p.z) - 0.9 * S) { vis = true; break; } if (!vis) { this.deep = false; this.set("rise"); this.homeTrail(); this.hp.y -= 4.6 * S; while (this.trail.length > 8 && this.trail[this.trail.length - 1].y > this.hp.y - 0.4) this.trail.pop(); } break; } if (home) break;
        const out = Math.hypot(this.hp.x - this.pos.x, this.hp.z - this.pos.z); if (d < 6.5) { this.breach(c); break; } if (out > this.reach || this.t > 3.2 || c.captured) { this.ridge?.finish(); this.ridge = null; this.set("home"); } break;
      }
      case "breach": { // leaps out, hangs, then falls jaws-first on the predicted point
        openT = 1; const up = this.hp.y > gy; this.hv.y -= 21 * dt; const drop = Math.max(0, this.hv.y * this.hv.y + 42 * (this.hp.y - c.pos.y - 1.2)), left = Math.max(0.08, (this.hv.y + Math.sqrt(drop)) / 21);
        if (this.passes < 5 && !c.captured) { c.predict(left, t3); t4.subVectors(t3, this.hp).setY(0).multiplyScalar(1 / left).clampLength(0, 17); const k = this.t < 0.6 ? 5 : 1.8; this.hv.x = damp(this.hv.x, t4.x, k, dt); this.hv.z = damp(this.hv.z, t4.z, k, dt); }
        this.move(dt); const now = this.hp.y > W.baseHeight(this.hp.x, this.hp.z); if (now && this.under) { this.under = false; this.eruption(1); this.exit = this.trail.length; }
        if (up && this.hv.y < 2 && this.passes < 5) { this.mouthPos(t5, 0.6); if (!c.captured && c.closest(t5, t6) < 1.35 * S) { this.lat.copy(t6).setY(Math.max(t6.y, 0.5)); c.impulse(t4.copy(this.hv).setLength(4200), t5); this.ctx.sound("hit", t5, 1); this.ctx.parts.goo(t5, 12, 0); this.set("hold"); this.gripV = 1; this.hs.x.copy(this.hp); this.hs.v.copy(this.hv).multiplyScalar(0.3); this.fs.x.copy(this.stem.tipT); this.fs.x.y = Math.min(this.fs.x.y, -0.6); this.fs.x.normalize(); this.fs.v.set(0, 0, 0); this.root.copy(this.trail[Math.max(0, this.exit - 1)]); this.from = this.stem.p.map((q) => q.clone()); this.blend = 0; break; } }
        if (!now && !this.under && this.hv.y < 0) { this.under = true; this.eruption(0.7); this.ridge = null; this.set("tunnel"); this.spd = 18; if (++this.passes >= 2 || this.pos.distanceTo(c.pos) > this.reach * 0.9) this.set("home"); } break;
      }
      case "hold": { // the body arches from its burrow down onto the car, hauling and shaking it
        openT = 1; biteT = 0.3; const w = c.toWorld(this.lat, t3), sh = Math.sin(this.t * 4.4), sw = Math.sin(this.t * 2.3 + 1); t4.subVectors(this.root, w).setY(0); if (t4.lengthSq() < 0.1) t4.copy(c.fwd); t4.normalize();
        const F = t5.copy(t4).multiplyScalar(-0.55).addScaledVector(c.left, sw * 0.3).setY(-1).normalize(); this.arch(t6.copy(w).addScaledVector(F, -2.0 * S), F, 13, dt);
        this.ctx.parts.dust(this.rootTop(t6), 1.4, 1.6); const pull = 15500 * smooth(0, 0.4, this.t) * (0.35 + 0.65 * this.gripV); t7.copy(t4).multiplyScalar(pull * 0.62).setY(pull * (0.52 + 0.4 * sh)).addScaledVector(c.left, pull * 0.35 * sw).addScaledVector(c.vel, -650); c.applyForce(t7.clampLength(0, 22000), w);
        this.gripV -= dt * c.will * ((c.ctl.throttle > 0.3 ? 0.13 : 0) + (c.boosting ? 0.34 : 0) + c.struggle * 0.33);
        if (this.gripV <= 0) { this.ctx.sound("tear", w); this.ctx.parts.goo(w, 14, 0); this.bake(); this.hv.copy(t4).multiplyScalar(5).setY(8); this.set("breach"); this.t = 1; this.passes = 5; c.vel.addScaledVector(c.fwd, 3); } else if (this.t > 2.8 && !c.captured) this.startEat(); break;
      }
      case "eat": { openT = 1; this.eq += dt; biteT = smooth(0.95, 1.35, this.eq); const k = smooth(0.2, 1.5, this.eq); this.arch(t6.copy(this.root).setY(gy).addScaledVector(this.toCar, 1.5).lerp(this.hs.x, 0.45 * (1 - k)).setY(gy + lerp(3, 7.5 * S, k)), t5.copy(this.toCar).multiplyScalar(1 - k * 0.7).setY(lerp(-1, 1.2, k)).normalize(), 6, dt); this.carry(c, this.eq); if (this.eq > 1.75) { c.hidden = true; this.ctx.sound("eat", c.pos); this.ctx.onEat(c, this.sp); this.set("swallow"); } break; }
      case "swallow": { biteT = 1; const g = this.stem.u.uGulp.value as Vec3; g.set(lerp(0.3, 15, smooth(0.1, 2.2, this.t)), 1.35, lerp(1.26, 0.55, smooth(0, 0.8, this.t))); (this.hu.uGulp.value as Vec3).z = 1 - smooth(0.1, 0.9, this.t);
        if (this.t < 1.0) { this.arch(t6.copy(this.root).setY(gy + 7.8 * S).addScaledVector(this.toCar, 1), t5.copy(this.toCar).multiplyScalar(0.3).setY(1).normalize(), 5, dt); if (this.t + dt >= 1.0) { this.bake(); this.hv.set(this.toCar.x * 5, 4, this.toCar.z * 5); this.under = false; } break; }
        this.hv.y -= 17 * dt; this.move(dt); if (this.hp.y < W.baseHeight(this.hp.x, this.hp.z) && !this.under) { this.under = true; this.eruption(0.8); } if (this.hp.y < gy - 2.2) { this.ridge = null; this.set("home"); this.spd = 8; } break; }
      case "rise": { biteT = 1 - smooth(0.5, 1.7, this.t); (this.stem.u.uGulp.value as Vec3).z = 0; const n = this.rest[NODES - 1]; this.hp.lerpVectors(t3.copy(n).setY(n.y - 4.6 * S), n, smooth(0, 1.6, this.t)); if (this.t < 1.2) this.ctx.parts.dust(this.pos, 1.6, 1); if (this.t > 2.4) { this.phase = "idle"; this.cool = 12; this.car = null; this.open.x = this.bite.x = 0; } break; }
      default: this.set("home");
    }
    this.open.step(openT, dt); this.bite.step(biteT, dt); this.follow(dt);
    // coils above ground are solid
    if (car && !car.captured && this.phase !== "hold") for (let i = 2; i < NODES - 1; i++) { const p = this.stem.p[i]; if (p.y > gy - 0.8 && car.closest(p, t6) < 0.95 * S) { const w = car.toWorld(t6, t3), n = t4.subVectors(w, p).setY(0.2).normalize(), vn = car.velAt(w, t5).dot(n); if (vn < 2) { car.applyForce(n.multiplyScalar(clamp(5000 - vn * 2200, 0, 30000)), w); if (vn < -5) car.impact = Math.max(car.impact, 0.7); } } }
  }
  protected finishHead(dt: number, time: number) { super.finishHead(dt, time); if (this.phase !== "idle") this.hu.uBite.value = clamp(this.bite.x, 0, 1.05); }
  private breach(c: Vehicle) { this.ridge?.finish(); this.ridge = null; this.set("breach"); this.under = true; c.predict(1.4, t3); t4.subVectors(t3, this.hp).setY(0).multiplyScalar(0.85).clampLength(0, 15); this.hv.set(t4.x, 19.5 * Math.sqrt(this.scale), t4.z); }
  private eruption(k: number) { const p = t5.copy(this.hp).setY(this.ctx.world.baseHeight(this.hp.x, this.hp.z)); this.ctx.fx.hole(p.x, p.z, 1.45 * this.scale); this.ctx.fx.burst(p, Math.round(70 * k), 11 * k + 2); for (let i = 0; i < 24 * k; i++) this.ctx.parts.dust(p, 4, 2.6); this.ctx.sound("burst", p, 1.2); }
}
