// Giant spiders (IK legs, planted feet, physical grab / wrap / hoist / swing / tear sequence) and the small swarm.
// Wrapping follows real orb-weavers: front legs turn the prey like a spit while the hind legs draw silk from the spinnerets.
import * as THREE from 'three';
import { clamp, damp, lerp, noise3, smooth } from './rng';
import { L_CHITIN, L_PLAIN, L_SILK, makeUberMaterial } from './materials';
import { GB, type Surf } from './props';
import type { Game } from './game';
import type { Vehicle } from './vehicle';
import { edgeAt, type Edge } from './track';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const CH: Surf = { l: L_CHITIN, c: 0xffffff, r: 0.62 }, CH2: Surf = { l: L_CHITIN, c: 0xc99f7c, r: 0.5 };
const SHINE: Surf = { l: L_PLAIN, c: 0x0c0807, r: 0.16 };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion();

function lump(r: [number, number, number], seed: number, f: Surf): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(1, 30, 22), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + 0.07 * noise3(x * 2.3 + seed, y * 2.3, z * 2.3) + 0.03 * noise3(x * 7, y * 7, z * 7 + seed); p.setXYZ(i, x * r[0] * k, y * r[1] * k, z * r[2] * k); }
  g.computeVertexNormals();
  return new GB().add(g, null, f, 'keep', 9, 6).build();
}
function legSeg(r0: number, r1: number, bulge: number, f: Surf, spikes: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r1, r0, 1, 10, 8), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const t = p.getY(i) + 0.5, k = 1 + bulge * Math.sin(t * Math.PI) + (t < 0.08 || t > 0.92 ? 0.16 : 0); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
  g.computeVertexNormals();
  const b = new GB().add(g, null, f, 'keep', 2, 5);
  for (let i = 0; i < spikes; i++) { const a = i * 2.4, t = 0.08 + (i / spikes) * 0.86, r = lerp(r0, r1, t) * (1 + bulge * Math.sin(t * Math.PI)); const c = new THREE.ConeGeometry(0.024, 0.42, 4); c.translate(0, 0.2, 0);
    // the segment is stretched ~7x along its length, so bristles are pre-squashed on that axis
    const rad = V(Math.cos(a), 0, Math.sin(a)), tan = V(-Math.sin(a), 0, Math.cos(a)), m = new THREE.Matrix4().makeBasis(tan, rad, V(0, 1 / 7, 0)).setPosition(rad.x * r * 0.9, t - 0.5, rad.z * r * 0.9); b.add(c, m, { l: L_CHITIN, c: 0x9a7a60, r: 0.9 }, 'keep'); }
  return b.build();
}

interface Leg { side: number; i: number; hip: THREE.Vector3; rest: THREE.Vector3; foot: THREE.Vector3; from: THREE.Vector3; to: THREE.Vector3; t: number; over: THREE.Vector3 | null; k: number; grp: number }
type State = 'wait' | 'idle' | 'wind' | 'strike' | 'hold' | 'lift' | 'wrap' | 'hoist' | 'hang' | 'retreat';

export class GiantSpider {
  g = new THREE.Group(); thorax: THREE.Mesh; abd = new THREE.Group();
  pos = V(); yaw = 0; height = 6.6; pitch = 0; k: number;
  state: State = 'wait'; t = 0; cool = 1.2; attacks = 0; grabs = 0;
  legs: Leg[] = [];
  private segs: THREE.InstancedMesh[] = [];
  private goal = V(); private goalYaw = 0; private abdA = 0; private abdT = 0; private jaw: THREE.Mesh[] = [];
  private target = V(); private kind: 'stab' | 'grab' = 'stab'; private strikeLeg = 0; private ring: THREE.Mesh;
  // prey handling
  prey: Vehicle | null = null;
  private shells: THREE.Mesh[] = []; private shellU: { uProg: THREE.IUniform; uTear: THREE.IUniform; uLay: THREE.IUniform }[] = [];
  private strands: THREE.InstancedMesh; private grabFrom = V(); private grabQ = new THREE.Quaternion(); private phi = 0; prog = 0; tear = 0;
  private anchor = V(); private L = 8; private sw = new THREE.Vector2(); private swV = new THREE.Vector2(); private twist = 0; private preyEdge!: Edge; private preyS = 0; private lineTop = V(); private snapT = -1;
  private hangYaw = 0; private guys: THREE.Vector3[] = [];
  game: Game; home: THREE.Vector3; done = false; edge: Edge; s: number;

  constructor(game: Game, mat: THREE.Material, edge: Edge, s: number, scale: number) {
    this.game = game; this.k = scale; this.edge = edge; this.s = s;
    const a = edgeAt(edge, s);
    this.home = V(a.x, a.y, a.z); this.pos.copy(this.home); this.yaw = this.goalYaw = a.h + Math.PI; this.goal.copy(this.home);
    const th = new GB();
    th.add(lump([1.55, 0.95, 1.95], 1, CH), null, CH, 'keep').sph(0, 0.55, 1.05, 0.72, CH2, [1, 0.8, 1], 18);
    for (const sx of [-1, 1]) { // eyes: two large, six small, glossy
      for (const [x, y, z, r] of [[0.28, 0.9, 1.72, 0.2], [0.62, 0.86, 1.5, 0.12], [0.24, 1.18, 1.48, 0.1], [0.6, 1.12, 1.2, 0.1]]) th.sph(sx * x, y, z, r, SHINE, [1, 1, 1], 12).sph(sx * x * 0.96, y + r * 0.3, z + r * 0.72, r * 0.22, { l: L_PLAIN, c: 0xffb060, e: 0.5 }, [1, 1, 1], 6);
      th.tube([V(sx * 0.75, 0, 1.6), V(sx * 1.05, 0.4, 2.5), V(sx * 0.8, -0.5, 3.1)], 0.17, CH2, 14, 8, 0.5);
    }
    this.thorax = new THREE.Mesh(th.build(), mat); this.thorax.castShadow = true;
    for (const sx of [-1, 1]) { const j = new GB().sph(0, -0.15, 0.25, 0.42, CH2, [0.8, 1.2, 1], 14).tube([V(0, -0.5, 0.35), V(sx * -0.05, -1.05, 0.55), V(sx * -0.16, -1.5, 0.25)], 0.13, SHINE, 12, 8, 0.85); const m = new THREE.Mesh(j.build(), mat); m.position.set(sx * 0.4, 0.05, 1.85); m.castShadow = true; this.thorax.add(m); this.jaw.push(m); }
    const ab = new GB().add(lump([2.0, 1.75, 2.75], 5, CH), new THREE.Matrix4().makeTranslation(0, 0.5, -2.7), CH, 'keep');
    for (let i = 0; i < 4; i++) for (const sx of [-1, 1]) ab.sph(sx * (0.55 + i * 0.08), 2.1 - i * 0.18, -1.9 - i * 0.75, 0.3, { l: L_CHITIN, c: 0xffc890, r: 0.6 }, [1, 0.25, 1.3], 10);
    for (const [x, y, l] of [[-0.3, -0.1, 0.7], [0.3, -0.1, 0.7], [-0.16, 0.28, 0.5], [0.16, 0.28, 0.5]]) ab.rod(V(x, y, -5.2), V(x * 1.3, y - 0.15, -5.2 - l), 0.17, CH2, 0.07);
    const am = new THREE.Mesh(ab.build(), mat); am.castShadow = true; this.abd.add(am); this.abd.position.set(0, 0.1, -1.5);
    this.thorax.add(this.abd); this.g.add(this.thorax);
    const geo = [legSeg(0.34, 0.27, 0.35, CH, 46), legSeg(0.27, 0.16, 0.2, CH2, 40), legSeg(0.16, 0.05, 0.05, CH, 24)];
    for (const q of geo) { const m = new THREE.InstancedMesh(q, mat, 8); m.castShadow = true; m.frustumCulled = false; this.segs.push(m); this.g.add(m); }
    const ang = [0.62, 1.22, 1.9, 2.55];
    for (let i = 0; i < 4; i++) for (const sd of [-1, 1]) {
      const R = [11, 10.2, 9.6, 11][i] * scale;
      this.legs.push({ side: sd, i, hip: V(sd * 1.15, 0, [1.05, 0.4, -0.25, -0.9][i]), rest: V(sd * Math.sin(ang[i]) * R, 0, Math.cos(ang[i]) * R), foot: V(), from: V(), to: V(), t: 1, over: null, k: 0, grp: (i + (sd > 0 ? 1 : 0)) % 2 });
    }
    this.strands = new THREE.InstancedMesh(new GB().add(new THREE.CylinderGeometry(1, 1, 1, 5, 1, true), null, { l: L_SILK, c: 0xffffff, r: 0.5, e: 0.03 }, 'keep').build(), mat, 14); this.strands.frustumCulled = false; this.strands.count = 0; this.g.add(this.strands);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 40), new THREE.MeshBasicMaterial({ color: 0xff3a1c, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide })); this.ring.rotation.x = -Math.PI / 2; this.ring.visible = false; this.ring.renderOrder = 6; this.g.add(this.ring);
    for (const l of this.legs) { this.restPos(l, l.foot); l.from.copy(l.foot); l.to.copy(l.foot); }
    game.scene.add(this.g);
  }
  dispose() { this.game.scene.remove(this.g); this.g.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); this.release(true); }

  private restPos(l: Leg, out: THREE.Vector3) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    out.set(this.pos.x + l.rest.x * c + l.rest.z * s, this.pos.y, this.pos.z - l.rest.x * s + l.rest.z * c);
    out.y = clamp(this.game.world.ground(out.x, this.pos.y + 2, out.z).y, this.pos.y - 3, this.pos.y + 4);
    return out;
  }

  private buildShells(v: Vehicle) {
    for (let i = 0; i < 3; i++) {
      const g = new THREE.CylinderGeometry(1, 1, 1, 34, 26, false), p = g.attributes.position;
      g.rotateX(Math.PI / 2);
      for (let q = 0; q < p.count; q++) {
        const z = p.getZ(q) * 2, a = Math.atan2(p.getX(q), p.getY(q)), rr = Math.hypot(p.getX(q), p.getY(q));
        const taper = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(z), 5)), 0.36), c = Math.cos(a), s = Math.sin(a), sq = 1 / Math.pow(Math.pow(Math.abs(c), 3.2) + Math.pow(Math.abs(s), 3.2), 1 / 3.2);
        const n = 1 + 0.05 * noise3(c * 2 + i * 3, s * 2, z * 3), e = i * 0.055;
        p.setXYZ(q, s * sq * (1.16 + e) * taper * rr * n, 0.9 + c * sq * (0.98 + e) * taper * rr * n, z * (2.25 + e));
      }
      g.computeVertexNormals();
      const geo = new GB().add(g, null, { l: L_SILK, c: i === 2 ? 0xffffff : 0xe6e2d6, r: 0.72 }, 'box').build();
      { const q = geo.attributes.uv; for (let k = 0; k < q.count; k++) q.setXY(k, q.getX(k) * 1.9, q.getY(k) * 1.9); }
      const u = { uProg: { value: 0 }, uTear: { value: 0 }, uLay: { value: i } };
      const m = new THREE.Mesh(geo, makeUberMaterial({
        uniforms: u, side: THREE.DoubleSide, fragmentPars: 'uniform float uProg; uniform float uTear; uniform float uLay;',
        fragment: `{ float th=atan(vO.x,vO.y-.9)/6.2832+.5; float zz=clamp(vO.z/4.7+.5,0.,1.); float al=mod(uLay,2.)<.5?zz:1.-zz;
 float cov=(uLay+al*.84+th*.16)/3.; if(cov>uProg) discard;
 float fresh=smoothstep(.0,.05,uProg-cov);
 float tw=uLay<.5?1.:-1.3; float th2=texture(uAlb,vec3(vec2(th*4.+vO.z*.5*tw,vO.z*.5-th*1.5*tw),7.)).a; float band=.5+.5*sin((vO.z*7.+th*6.2832*3.*tw));
 float thr=uLay<.5?.66:uLay<1.5?.56:.36; if(th2*.8+band*.34*fresh<thr*(1.6-.6*fresh)) discard;
 float tn=vn(vec2(th*9.,vO.z*1.6)+uLay*5.)*.7+vn(vec2(th*23.,vO.z*5.))*.3; if(tn<uTear*1.15-(2.-uLay)*.04) discard; }`,
      }));
      m.castShadow = true; m.frustumCulled = false;
      v.group.add(m); this.shells.push(m); this.shellU.push(u);
    }
  }
  private release(now = false) {
    void now;
    for (const m of this.shells) { m.parent?.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    this.shells = []; this.shellU = [];
  }

  private strand(i: number, a: THREE.Vector3, b: THREE.Vector3, r: number) {
    const d = b.clone().sub(a), L = d.length() || 0.01;
    _m.compose(a.clone().add(b).multiplyScalar(0.5), _q.setFromUnitVectors(UP, d.divideScalar(L)), V(r, L, r));
    this.strands.setMatrixAt(i, _m);
  }

  private go(s: State) { this.state = s; this.t = 0; }

  update(dt: number) {
    const G = this.game, P = G.player, W = G.world;
    this.t += dt; this.cool -= dt;
    const to = V().subVectors(P.pos, this.pos); to.y = 0;
    const dist = to.length();
    const ahead = P.dist < edgeAt(this.edge, this.s).dist + 6;
    let nStr = 0, bodyPitch = 0, bodyH = 6.4 * this.k, shakeBody = 0;
    const fl = this.legs[0], fr = this.legs[1];
    for (const l of this.legs) l.over = null;

    if (this.state === 'wait') { if (dist < 120) this.go('idle'); }
    else if (this.state === 'idle') {
      this.goalYaw = Math.atan2(to.x, to.z);
      // edge sideways to block, but always leaves a lane between its legs
      const a = edgeAt(this.edge, this.s), sway = Math.sin(G.time * 0.5) * 2;
      this.goal.set(a.x - Math.cos(a.h) * sway, a.y, a.z + Math.sin(a.h) * sway);
      const can = !G.cinematic && !P.held && P.invuln <= 0;
      if (can && this.cool <= 0 && dist < 58 && dist > 7 && P.vf > 3) {
        this.kind = ahead && this.grabs === 0 && (this.attacks >= 1 || dist < 34) ? 'grab' : 'stab';
        this.attacks++; this.go('wind'); G.sound.play('spider', dist * 0.4); G.alert(this.kind === 'grab' ? 'SPIDER — SWERVE NOW' : 'SPIDER STRIKE — DODGE', 'danger', 1.4); G.shake(0.25);
        this.strikeLeg = this.attacks % 2;
      }
      if (!ahead && dist > 70) this.done = true;
    } else if (this.state === 'wind') {
      const T = this.kind === 'grab' ? 1.25 : 0.95, q = clamp(this.t / T, 0, 1);
      bodyPitch = -0.42 * smooth(0, 0.5, q); shakeBody = q * 0.06;
      // aim ahead of the car, then commit: the last stretch is the dodge window
      if (q < 0.66) { const lead = (1 - q) * T + 0.2; this.target.copy(P.pos).addScaledVector(P.vel, lead); this.target.y = P.pos.y; }
      this.goalYaw = Math.atan2(this.target.x - this.pos.x, this.target.z - this.pos.z);
      const f = V(Math.sin(this.yaw), 0, Math.cos(this.yaw)), r = V(f.z, 0, -f.x);
      const up = (l: Leg, s: number) => { l.over = V().copy(this.pos).addScaledVector(f, 6.5 * this.k).addScaledVector(r, l.side * 3.4 * this.k).add(V(0, (9 + 3.5 * smooth(0, 1, q) + Math.sin(G.time * 31 + s) * 0.12) * this.k, 0)); };
      if (this.kind === 'grab') { up(fl, 0); up(fr, 2); } else up(this.strikeLeg ? fr : fl, 0);
      this.ring.visible = true; const rs = this.kind === 'grab' ? 3.3 : 2.4; this.ring.scale.setScalar(rs * (1.9 - 0.9 * q)); this.ring.position.copy(this.target); this.ring.position.y = W.ground(this.target.x, this.target.y + 1, this.target.z).y + 0.14;
      if (Math.random() < dt * 30) G.fx.emit('chip', this.target.x, this.target.y + 7, this.target.z, { spread: 1.4, size: 0.7, life: 1 });
      if (q >= 1) { this.go('strike'); G.sound.play('whoosh'); }
    } else if (this.state === 'strike') {
      const q = clamp(this.t / 0.2, 0, 1), e = q * q; bodyPitch = lerp(-0.42, 0.24, e); bodyH -= 1.3 * e * this.k;
      const tgt = V().copy(this.target); tgt.y = this.ring.position.y;
      const f = V(Math.sin(this.yaw), 0, Math.cos(this.yaw)), r = V(f.z, 0, -f.x);
      const dn = (l: Leg, o: number) => { const top = V().copy(this.pos).addScaledVector(f, 6.5 * this.k).addScaledVector(r, l.side * 3.4 * this.k).add(V(0, 12.5 * this.k, 0)); l.over = top.lerp(tgt.clone().addScaledVector(r, o), e); };
      if (this.kind === 'grab') { dn(fl, -1.5); dn(fr, 1.5); } else dn(this.strikeLeg ? fr : fl, 0);
      if (q >= 1) {
        this.ring.visible = false;
        G.sound.play('leg', dist * 0.3); G.shake(0.6); G.fx.emit('dust', tgt.x, tgt.y + 0.3, tgt.z, { n: 14, spread: 4, size: 0.8, life: 1.1 }); G.fx.emit('chip', tgt.x, tgt.y + 0.3, tgt.z, { n: 20, spread: 5, v: [0, 5, 0], life: 0.9 });
        const hit = Math.hypot(P.pos.x - this.target.x, P.pos.z - this.target.z), R = this.kind === 'grab' ? 3.1 : 2.3;
        if (hit < R && !P.held && P.invuln <= 0) {
          if (this.kind === 'grab') { this.seize(P); return; }
          G.hurt(P, 15, 'Spider strike'); const s = Math.sign(P.lat || 1); P.vel.x += Math.cos(P.yaw) * s * 7; P.vel.z -= Math.sin(P.yaw) * s * 7; P.vel.multiplyScalar(0.62); P.yawRate = s * 2.5;
        } else if (hit < 7) G.nearMiss('Dodged the spider');
        this.cool = this.kind === 'grab' ? 1.9 : 1.1; this.go('hold');
      }
    } else if (this.state === 'hold') {
      const l = this.kind === 'grab' ? [fl, fr] : [this.strikeLeg ? fr : fl];
      for (const q of l) q.over = V(this.target.x + (this.kind === 'grab' ? q.side * 1.4 : 0), this.ring.position.y, this.target.z);
      bodyPitch = 0.2; if (this.t > 0.34) this.go('idle');
    } else if (this.prey) {
      const v = this.prey, f = V(Math.sin(this.yaw), 0, Math.cos(this.yaw)), r = V(f.z, 0, -f.x);
      const hold = V().copy(this.pos).addScaledVector(f, 4.6 * this.k).add(V(0, 5.2 * this.k, 0));
      const axisQ = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), r); // long axis across the spider
      if (this.state === 'lift') {
        const q = smooth(0, 1, this.t / 1.15); bodyPitch = -0.3 * q; bodyH += 1.2 * q * this.k;
        v.group.position.lerpVectors(this.grabFrom, hold, q); v.group.position.y += Math.sin(q * Math.PI) * 0.8 + Math.sin(G.time * 37) * 0.05;
        v.group.quaternion.slerpQuaternions(this.grabQ, axisQ, q);
        this.grip4(v, r, 0);
        if (q >= 1) { this.go('wrap'); this.phi = 0; }
      } else if (this.state === 'wrap') {
        const T = 4.8, q = clamp(this.t / T, 0, 1); this.prog = smooth(0.06, 1, q) * 1.02;
        bodyPitch = -0.55; bodyH += 2.4 * this.k; this.abdT = 1.95;
        const w = 2.2 + 4.6 * smooth(0, 0.25, q) - 2.5 * smooth(0.9, 1, q); this.phi += w * dt;
        const rot = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), this.phi);
        v.group.quaternion.copy(axisQ).multiply(rot);
        const ctr = V(0, 0.9, 0).applyQuaternion(v.group.quaternion);
        v.group.position.copy(hold).sub(ctr).add(V(0, 0.9 + Math.sin(this.phi) * 0.07, 0));
        for (const u of this.shellU) u.uProg.value = this.prog;
        this.grip4(v, r, this.phi);
        // silk runs from the spinnerets to the point currently being covered
        const sweep = (this.prog * 3) % 1, lay = Math.min(2, Math.floor(this.prog * 3)), zz = (lay % 2 ? 1 - sweep : sweep) * 4.4 - 2.2;
        this.thorax.updateMatrixWorld(true);
        const spin = V(0, 0, -5.7).applyMatrix4(this.abd.matrixWorld), mid = hold.clone().add(V(0, 0.9, 0));
        const hit = mid.clone().addScaledVector(r, zz), dir = spin.clone().sub(hit).normalize(); hit.addScaledVector(dir, 1.12);
        // hind legs alternate pulling the swathe
        this.legs.filter((l) => l.i === 3).forEach((l, i) => { const c = (G.time * 2.3 + i * 0.5) % 1; l.over = spin.clone().lerp(hit, smooth(0, 0.7, c)).addScaledVector(r, l.side * 0.5).add(V(0, Math.sin(c * Math.PI) * 0.9, 0)); });
        for (let i = 0; i < 7; i++) { const o = (i - 3) * 0.16; this.strand(nStr++, spin.clone().addScaledVector(r, o * 0.5), hit.clone().addScaledVector(r, o * 1.8).add(V(0, Math.sin(G.time * 13 + i) * 0.08, 0)), 0.022 + (i % 3) * 0.008); }
        if (Math.random() < dt * 9) { G.sound.play('silk'); G.fx.emit('silk', hit.x, hit.y, hit.z, { n: 2, spread: 1.4, life: 0.9 }); }
        v.input.steer && (this.prog -= 0);
        if (q >= 1) { this.startHoist(v); this.go('hoist'); }
      } else if (this.state === 'hoist') {
        this.abdT = lerp(1.95, 0, smooth(0, 1, this.t / 1.1));
        const q = smooth(0, 1, this.t / 1.9), end = this.anchor.clone().add(V(0, -this.L, 0));
        v.group.position.lerpVectors(this.grabFrom, end, q); v.group.quaternion.slerpQuaternions(this.grabQ, new THREE.Quaternion().setFromAxisAngle(UP, this.hangYaw), smooth(0, 0.8, q));
        if (this.t < 0.7) this.grip4(v, r, 0); // hands it off to the line, then lets go
        const at = V(0, 1.95, 0).applyQuaternion(v.group.quaternion).add(v.group.position);
        this.strand(nStr++, at, this.anchor, 0.07); this.strand(nStr++, at.clone().add(V(0.14, -0.1, 0.1)), this.anchor.clone().add(V(0.2, 0, 0)), 0.04);
        bodyPitch = -0.3 * (1 - q); if (this.t > 0.8) this.back(f);
        if (q >= 1) { this.go('hang'); this.sw.set(0.12, 0.05); this.swV.set(0.5, 0.2); G.alert('ROCK A/D + BOOST TO TEAR FREE', 'warn', 4); }
      } else if (this.state === 'hang') {
        this.back(f); this.abdT = 0;
        // driven, damped pendulum on the silk line
        const I = v.input, w2 = 17 / this.L;
        const kick = I.boost ? 1 : 0;
        this.swV.x += (-w2 * Math.sin(this.sw.x) - this.swV.x * 0.16 + I.steer * 1.75 + kick * Math.sin(G.time * 29) * 1.1) * dt;
        this.swV.y += (-w2 * Math.sin(this.sw.y) - this.swV.y * 0.2 + (I.throttle - I.brake) * 1.3 + kick * 0.9) * dt;
        this.sw.addScaledVector(this.swV, dt); this.sw.x = clamp(this.sw.x, -0.8, 0.8); this.sw.y = clamp(this.sw.y, -0.6, 0.6);
        { const gp = v.group.position; if (G.world.sdf(gp.x, gp.y + 1, gp.z, false) > -2.2) { this.swV.multiplyScalar(-0.5); this.sw.multiplyScalar(0.94); } }
        this.twist = damp(this.twist, I.steer * 0.35 + Math.sin(G.time * 0.9) * 0.12, 2, dt);
        const work = Math.abs(this.swV.x) * 0.1 + Math.abs(this.swV.y) * 0.05 + kick * 0.15 + (Math.abs(I.steer) > 0.2 ? 0.07 : 0);
        const was = this.tear; this.tear = Math.min(1, this.tear + (0.04 + work * 0.72) * dt);
        if (Math.floor(was * 9) !== Math.floor(this.tear * 9)) { G.sound.play('tear'); G.fx.emit('silk', v.group.position.x, v.group.position.y + 1, v.group.position.z, { n: 16, spread: 3, size: 1.4, life: 1.4, jitter: 1.1 }); G.shake(0.25); }
        for (const u of this.shellU) u.uTear.value = this.tear * 0.78;
        const s = Math.sin(this.hangYaw), c = Math.cos(this.hangYaw), rx = V(-c, 0, s), fz = V(s, 0, c);
        const d = V(0, -Math.cos(this.sw.x) * Math.cos(this.sw.y), 0).addScaledVector(rx, Math.sin(this.sw.x)).addScaledVector(fz, Math.sin(this.sw.y)).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(V(0, -1, 0), d).multiply(new THREE.Quaternion().setFromAxisAngle(UP, this.hangYaw + this.twist));
        v.group.quaternion.copy(q);
        const top = this.anchor.clone().addScaledVector(d, this.L - 1.95); v.group.position.copy(top).add(V(0, -1.95, 0).applyQuaternion(q));
        this.strand(nStr++, top, this.anchor, 0.07 * (1 - this.tear * 0.5)); if (this.tear < 0.66) this.strand(nStr++, top.clone().add(V(0.1, 0, 0.12)), this.anchor.clone().add(V(0.25, 0, 0.1)), 0.035); if (this.tear < 0.33) this.strand(nStr++, top.clone().add(V(-0.12, 0, 0)), this.anchor.clone().add(V(-0.3, 0, -0.1)), 0.03);
        if (this.tear >= 1) this.drop(v, rx, fz);
      }
      if (this.prey) { v.pos.copy(v.group.position); v.group.updateMatrixWorld(true); }
    } else if (this.state === 'retreat') {
      // torn shell falls away, the loose line whips back up
      const q = this.t / 0.7;
      if (this.shells.length) { for (const u of this.shellU) u.uTear.value = 0.78 + q * 0.5; if (q > 1) this.release(); }
      if (this.snapT >= 0 && this.t < 1.2) { const e = this.anchor.clone().add(V(Math.sin(this.t * 14) * 1.4 * (1 - this.t), -this.L * 0.6 * (1 - this.t * 0.6), Math.cos(this.t * 11) * (1 - this.t))); this.strand(nStr++, e, this.anchor, 0.05); }
      this.back(V(Math.sin(this.yaw), 0, Math.cos(this.yaw)));
      if (dist > 90 && this.t > 3) this.done = true;
    }

    if (this.state === 'hoist' || this.state === 'hang' || (this.state === 'retreat' && this.snapT >= 0)) for (const q of this.guys) this.strand(nStr++, this.anchor, q, 0.05);
    this.strands.count = nStr; if (nStr) this.strands.instanceMatrix.needsUpdate = true;
    this.pose(dt, bodyH, bodyPitch, shakeBody);
  }

  private back(f: THREE.Vector3) { const a = edgeAt(this.edge, this.s), side = 1; this.goal.set(a.x + Math.cos(a.h) * side * (a.hw + 11), a.y, a.z - Math.sin(a.h) * side * (a.hw + 11)); void f; }

  private grip4(v: Vehicle, r: THREE.Vector3, phi: number) {
    for (const l of this.legs) if (l.i < 2) {
      const a = phi * 0.0 + (l.i ? -0.5 : 1.0) + Math.sin(phi + l.i * 2 + l.side) * 0.55;
      const c = V(0, 0.9, 0).applyQuaternion(v.group.quaternion).add(v.group.position), f = V(-r.z, 0, r.x);
      l.over = c.addScaledVector(r, l.side * (l.i ? 1.0 : 1.75)).addScaledVector(f, Math.cos(a) * 1.05).add(V(0, Math.sin(a) * 1.05, 0));
    }
  }

  private seize(v: Vehicle) {
    const G = this.game;
    this.prey = v; this.grabs++; v.held = true; v.vel.set(0, 0, 0); v.yawRate = 0; v.boosting = false; v.group.rotation.order = 'YXZ';
    this.preyEdge = v.edge; this.preyS = v.s; this.grabFrom.copy(v.group.position); this.grabQ.copy(v.group.quaternion);
    this.prog = this.tear = 0; this.go('lift'); this.buildShells(v);
    G.startCocoon(this); G.sound.play('hit'); G.sound.play('spider'); G.hurt(v, 8, 'Seized');
  }
  private startHoist(v: Vehicle) {
    const W = this.game.world, a = edgeAt(this.preyEdge, clamp(this.preyS + 3, 4, this.preyEdge.len - 4));
    this.grabFrom.copy(v.group.position); this.grabQ.copy(v.group.quaternion);
    const top = W.probe(a.x, a.y + 5, a.z, 1, 44), knot = Math.min(top + 0.3, a.y + 17);
    // in tall chambers the line hangs from a knot held by guy strands to the roof
    this.anchor.set(a.x, knot, a.z); this.hangYaw = a.h; this.L = Math.max(4.5, knot - a.y - 6.5); this.guys = [];
    if (top > knot + 1) for (let i = 0; i < 5; i++) { const q = i * 1.257 + 0.4, x = a.x + Math.sin(q) * 9, z = a.z + Math.cos(q) * 9; if (W.sdf(x, knot, z, false) < -1) this.guys.push(V(x, W.probe(x, knot, z, 1, 40) + 0.4, z)); } this.lineTop.copy(this.anchor);
  }
  private drop(v: Vehicle, rx: THREE.Vector3, fz: THREE.Vector3) {
    const G = this.game;
    v.pos.copy(v.group.position); v.vel.set(0, -1, 0).addScaledVector(rx, clamp(this.swV.x * this.L * 0.4, -4, 4)).addScaledVector(fz, 7 + Math.abs(this.swV.y) * 2);
    v.yaw = this.hangYaw; v.pitch = 0.1; v.roll = clamp(this.sw.x, -0.4, 0.4); v.held = false; v.onGround = false; v.invuln = 3.5; v.edge = this.preyEdge; v.boost = Math.max(v.boost, 45);
    this.prey = null; this.snapT = 0; this.go('retreat'); this.cool = 99;
    G.sound.play('tear'); G.sound.play('crack'); G.fx.emit('silk', v.pos.x, v.pos.y + 1, v.pos.z, { n: 60, spread: 5, size: 1.8, life: 2, jitter: 1.6 }); G.endCocoon();
  }

  private pose(dt: number, h: number, pitch: number, sh: number) {
    const G = this.game, mv = V().subVectors(this.goal, this.pos), L = Math.hypot(mv.x, mv.z), sp = Math.min(L * 1.4, 9);
    if (L > 0.1) { this.pos.x += (mv.x / L) * sp * dt; this.pos.z += (mv.z / L) * sp * dt; }
    this.pos.y = damp(this.pos.y, this.goal.y, 3, dt);
    let dy = this.goalYaw - this.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); this.yaw += clamp(dy, -1.3 * dt, 1.3 * dt);
    this.height = damp(this.height, h + Math.sin(G.time * 1.7) * 0.25, 6, dt); this.pitch = damp(this.pitch, pitch, 8, dt);
    this.abdA = damp(this.abdA, this.abdT + Math.sin(G.time * 2.1) * 0.03, 3.4, dt); if (this.state === 'idle') this.abdT = 0;
    const T = this.thorax;
    T.scale.setScalar(this.k);
    T.position.set(this.pos.x + Math.sin(G.time * 41) * sh, this.pos.y + this.height, this.pos.z + Math.cos(G.time * 37) * sh);
    T.rotation.set(this.pitch, this.yaw, Math.sin(G.time * 1.1) * 0.03, 'YXZ');
    this.abd.rotation.x = -0.12 + this.abdA * -1; // curls under the body, spinnerets swing forward
    this.jaw.forEach((j, i) => { j.rotation.z = (i ? -1 : 1) * (0.1 + 0.16 * Math.sin(G.time * 6 + i)) * (this.state === 'idle' ? 0.5 : 1.4); });
    T.updateMatrixWorld(true);

    const f = V(Math.sin(this.yaw), 0, Math.cos(this.yaw)), rp = V();
    const stepping = [0, 0]; for (const l of this.legs) if (l.t < 1) stepping[l.grp]++;
    this.legs.forEach((l, ix) => {
      this.restPosLazy(l, rp);
      if (l.over) { l.k = damp(l.k, 1, 16, dt); l.foot.lerp(l.over, 1 - Math.exp(-26 * dt)); l.t = 1; l.to.copy(l.foot); l.from.copy(l.foot); }
      else {
        const d = Math.hypot(rp.x - l.to.x, rp.z - l.to.z);
        if (l.t >= 1 && (d > 2.6 * this.k || Math.abs(l.to.y - rp.y) > 2.5) && stepping[1 - l.grp] === 0) { l.from.copy(l.foot); this.restPos(l, l.to).addScaledVector(mv.lengthSq() > 1 ? V(mv.x / (L || 1), 0, mv.z / (L || 1)) : V(), 1.1); l.t = 0; stepping[l.grp]++; }
        if (l.t < 1) { l.t = Math.min(1, l.t + dt / 0.24); l.foot.lerpVectors(l.from, l.to, smooth(0, 1, l.t)); l.foot.y += Math.sin(l.t * Math.PI) * 2.2 * this.k; if (l.t >= 1) { G.sound.play('leg', this.pos.distanceTo(G.player.pos), 0.5); G.fx.emit('dust', l.foot.x, l.foot.y + 0.1, l.foot.z, { n: 2, size: 0.5, spread: 1 }); } }
      }
      // IK: hip -> knee -> ankle, tarsus hangs to the foot
      const hip = l.hip.clone().applyMatrix4(T.matrixWorld), L1 = 7.0 * this.k, L2 = 7.0 * this.k, L3 = 3.3 * this.k;
      const out = V().subVectors(l.foot, hip); out.y = 0; out.normalize();
      const ank = l.foot.clone().addScaledVector(out, -0.28 * L3).add(V(0, L3 * 0.94, 0));
      const d = V().subVectors(ank, hip), D = clamp(d.length(), 1, (L1 + L2) * 0.995), n = d.clone().normalize();
      const tuck = l.over && this.prey ? 1 : 0, side = V(Math.cos(this.yaw) * l.side, 0, -Math.sin(this.yaw) * l.side);
      const ca = clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1), pd = V(out.x * 0.35, 1, out.z * 0.35).addScaledVector(side, tuck * 2.1), pole = pd.addScaledVector(n, -pd.dot(n)).normalize();
      const knee = hip.clone().addScaledVector(n, ca * L1).addScaledVector(pole, Math.sqrt(Math.max(0, 1 - ca * ca)) * L1);
      const end = hip.clone().addScaledVector(n, D);
      this.seg(0, ix, hip, knee); this.seg(1, ix, knee, end); this.seg(2, ix, end, l.foot);
    });
    for (const s of this.segs) s.instanceMatrix.needsUpdate = true;
    void f;
  }
  private restPosLazy(l: Leg, out: THREE.Vector3) { const s = Math.sin(this.yaw), c = Math.cos(this.yaw); out.set(this.pos.x + l.rest.x * c + l.rest.z * s, l.to.y, this.pos.z - l.rest.x * s + l.rest.z * c); }
  private seg(k: number, i: number, a: THREE.Vector3, b: THREE.Vector3) { const d = V().subVectors(b, a), L = d.length() || 0.01; _m.compose(V().addVectors(a, b).multiplyScalar(0.5), _q.setFromUnitVectors(UP, d.divideScalar(L)), V(this.k, L, this.k)); this.segs[k].setMatrixAt(i, _m); }
}

// ------------------------------------------------------------------ the swarm
interface Small { p: THREE.Vector3; yaw: number; sp: number; on: Vehicle | null; off: THREE.Vector3; n: THREE.Vector3; ph: number; life: number; vy: number }
export class Swarm {
  mesh: THREE.InstancedMesh; L: Small[] = [];
  game: Game;
  constructor(game: Game) {
    this.game = game;
    const b = new GB().sph(0, 0.2, 0.08, 0.13, CH2, [1, 0.8, 1.2], 8).sph(0, 0.24, -0.24, 0.21, CH, [1, 0.9, 1.2], 10);
    const uTime = { value: 0 }; void uTime;
    for (let i = 0; i < 4; i++) for (const s of [-1, 1]) { const a = 0.6 + i * 0.62, x = s * Math.sin(a), z = Math.cos(a); b.rod(V(x * 0.08, 0.2, z * 0.08 + 0.04), V(x * 0.36, 0.46, z * 0.36), 0.026, CH, 0.02, 4).rod(V(x * 0.36, 0.46, z * 0.36), V(x * 0.62, 0, z * 0.62), 0.02, CH2, 0.008, 4); }
    const mat = makeUberMaterial({ vertex: 'float lg=smoothstep(.16,.5,length(position.xz)); float ph=instanceMatrix[3].x*3.+instanceMatrix[3].z*2.+position.z*9.+sign(position.x)*1.6; transformed.y+=lg*max(0.,sin(uTime*30.+ph))*.14; transformed.z+=lg*cos(uTime*30.+ph)*.12;' });
    this.mesh = new THREE.InstancedMesh(b.build(), mat, 90); this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.castShadow = true;
    game.scene.add(this.mesh);
  }
  spawn(e: Edge, s: number, n: number) {
    const a = edgeAt(e, s);
    for (let i = 0; i < n && this.L.length < 90; i++) { const l = (i % 2 ? 1 : -1) * (a.hw + Math.random() * 5), f = (Math.random() - 0.4) * 24; const p = V(a.x - Math.cos(a.h) * l + Math.sin(a.h) * f, a.y, a.z + Math.sin(a.h) * l + Math.cos(a.h) * f); this.L.push({ p, yaw: Math.random() * 6, sp: 5 + Math.random() * 7, on: null, off: V(), n: V(0, 1, 0), ph: Math.random() * 9, life: 0, vy: 0 }); }
  }
  /** returns how many are clinging to the vehicle */
  update(dt: number): number {
    const G = this.game, P = G.player; let on = 0;
    for (let i = this.L.length - 1; i >= 0; i--) {
      const q = this.L[i]; q.life += dt;
      if (q.on) {
        const v = q.on; on++;
        q.off.x = clamp(q.off.x + Math.sin(G.time * 1.3 + q.ph * 3) * dt * 0.7, -0.85, 0.85); q.off.z = clamp(q.off.z + Math.cos(G.time * 1.1 + q.ph * 5) * dt * 0.9, -1.6, 1.6);
        q.off.y = 1.05 + 0.55 * smooth(1.3, 0.3, Math.abs(q.off.z + 0.2)) * (Math.abs(q.off.x) < 0.7 ? 1 : 0.5);
        q.p.copy(q.off).applyQuaternion(v.quat).add(v.group.position); q.yaw = v.yaw + Math.sin(G.time + q.ph) * 2;
        if (!v.held && ((v.boosting && Math.random() < dt * 1.9) || (v.drifting && Math.random() < dt * 1.5) || v.impact > 8 || Math.random() < dt * 0.07)) { q.on = null; q.vy = 4; q.life = 20; G.fx.emit('chip', q.p.x, q.p.y, q.p.z, { n: 3, c: [0.2, 0.15, 0.1] }); }
      } else {
        const ringR = P.held ? 4 + (q.ph % 3) * 2.2 : 0, d = V().subVectors(P.pos, q.p).add(V(Math.sin(q.ph * 7 + G.time * 0.3) * ringR, 0, Math.cos(q.ph * 7 + G.time * 0.3) * ringR)), D = Math.hypot(d.x, d.z);
        if (q.vy !== 0) { q.vy -= 16 * dt; q.p.y += q.vy * dt; q.p.x -= Math.sin(P.yaw) * 5 * dt; if (q.vy < -5) q.vy = 0; }
        const ty = Math.atan2(d.x + P.vel.x * clamp(D / 30, 0, 0.7), d.z + P.vel.z * clamp(D / 30, 0, 0.7)) + Math.sin(G.time * 3 + q.ph * 7) * 0.7; let dy = ty - q.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); q.yaw += clamp(dy, -6 * dt, 6 * dt);
        const go = q.sp * (D < 60 ? 1 : 0); q.p.x += Math.sin(q.yaw) * go * dt; q.p.z += Math.cos(q.yaw) * go * dt;
        if (q.vy === 0) q.p.y = damp(q.p.y, D < 70 ? G.world.ground(q.p.x, q.p.y + 0.6, q.p.z).y : q.p.y, 18, dt);
        if (D < 2.3 && Math.abs(d.y) < 2.4 && !P.held && q.life < 20) { if (Math.abs(P.vf) > 14 && Math.random() < 0.45) { G.fx.emit('chip', q.p.x, q.p.y + 0.2, q.p.z, { n: 8, spread: 3, c: [0.25, 0.3, 0.1] }); this.L.splice(i, 1); continue; } q.on = P; q.off.set((Math.random() - 0.5) * 1.5, 1, (Math.random() - 0.5) * 2.6); G.sound.play('leg', 0, 0.25); }
        if (D > 95 || q.life > 40) { this.L.splice(i, 1); continue; }
      }
      const s = 0.9 + (q.ph % 1) * 0.7;
      _m.compose(q.p, _q.setFromAxisAngle(UP, q.yaw), V(s, s, s));
      this.mesh.setMatrixAt(Math.min(i, 89), _m);
    }
    this.mesh.count = this.L.length; if (this.L.length) this.mesh.instanceMatrix.needsUpdate = true;
    return on;
  }
}
