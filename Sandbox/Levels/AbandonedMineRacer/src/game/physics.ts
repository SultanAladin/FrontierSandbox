// Rigid-body world (Rapier) for debris, timbers, loose props and blast effects. Collides with the real carved mesh.
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { N } from './sdf';
import type { ChunkRec, World } from './world';
import type { PropPool, Inst } from './props';
import type { Edge } from './track';

export interface Body { rb: RAPIER.RigidBody; inst: Inst; r: number; scale: THREE.Vector3; kind: 'rock' | 'beam' | 'prop'; mass: number; born: number; hitCd: number; heavy: boolean; loud: number }
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion();

// collision groups: 1 world, 2 debris, 4 vehicles, 8 escape-gap guards (debris only)
const grp = (member: number, filter: number) => (member << 16) | filter;

export class Physics {
  w!: RAPIER.World;
  bodies: Body[] = [];
  time = 0;
  onHit?: (p: THREE.Vector3, v: number, b: Body) => void;
  private statics = new Map<string, RAPIER.Collider>();
  private decks = new Map<number, RAPIER.Collider>();
  private movers: { rb: RAPIER.RigidBody; id: number }[] = [];
  private acc = 0;
  private pool: PropPool;
  private hull = new Map<string, Float32Array>();

  constructor(pool: PropPool) { this.pool = pool; }

  static async init() { await RAPIER.init(); }

  start() {
    this.w = new RAPIER.World({ x: 0, y: -17, z: 0 });
    this.w.timestep = 1 / 60;
    this.w.numSolverIterations = 3;
    for (const t of ['rockA', 'rockB', 'rockC']) {
      const g = this.pool.geos[t].attributes.position, a: number[] = [];
      for (let i = 0; i < g.count; i += 5) a.push(g.getX(i), g.getY(i), g.getZ(i));
      this.hull.set(t, new Float32Array(a));
    }
  }

  syncStatics(world: World, x: number, y: number, z: number, edges: Edge[]) {
    let made = 0;
    const cx = Math.floor(x / N), cy = Math.floor(y / N), cz = Math.floor(z / N);
    for (let i = -2; i <= 2; i++) for (let j = -1; j <= 1; j++) for (let k = -2; k <= 2; k++) {
      const key = `${cx + i},${cy + j},${cz + k}`, c = world.chunks.get(key);
      if (!c?.geo || this.statics.has(key) || made >= 2) continue;
      made++;
      const d = RAPIER.ColliderDesc.trimesh(c.geo.pos, c.geo.idx).setTranslation(c.cx * N, c.cy * N, c.cz * N).setFriction(0.9).setRestitution(0.12).setCollisionGroups(grp(1, 2));
      this.statics.set(key, this.w.createCollider(d));
    }
    for (const [key, col] of this.statics) { const [a, b, c] = key.split(',').map(Number); if (Math.abs(a - cx) > 4 || Math.abs(c - cz) > 4 || Math.abs(b - cy) > 3) { this.w.removeCollider(col, false); this.statics.delete(key); } }
    for (const id of this.decks.keys()) if (!world.blocks.some((b) => b.b.edges.includes(id))) this.dropDeck(id);
    for (const e of edges) if (e.bridge && !this.decks.has(e.id)) {
      const v: number[] = [], ix: number[] = [];
      let n = 0;
      for (const s of e.S) { if (!s.sup) { n = 0; continue; } const rx = -Math.cos(s.h) * (s.hw + 0.3), rz = Math.sin(s.h) * (s.hw + 0.3); v.push(s.x + rx, s.y, s.z + rz, s.x - rx, s.y, s.z - rz); const k = v.length / 3; if (n++) ix.push(k - 4, k - 3, k - 2, k - 2, k - 3, k - 1); }
      if (ix.length) this.decks.set(e.id, this.w.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(v), new Uint32Array(ix)).setFriction(0.8).setCollisionGroups(grp(1, 2))));
    }
  }
  dropStatic(c: ChunkRec) { const s = this.statics.get(c.key); if (s) { this.w.removeCollider(s, false); this.statics.delete(c.key); } }
  dropDeck(id: number) { const d = this.decks.get(id); if (d) { this.w.removeCollider(d, true); this.decks.delete(id); } }

  /** invisible guard that only debris feels: keeps a promised escape gap physically clear */
  guard(a: THREE.Vector3, b: THREE.Vector3, h: number, life: number) {
    const m = a.clone().add(b).multiplyScalar(0.5), d = b.clone().sub(a), L = d.length();
    _q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize());
    const c = this.w.createCollider(RAPIER.ColliderDesc.cuboid(0.15, h / 2, L / 2).setTranslation(m.x, m.y + h / 2, m.z).setRotation(_q).setFriction(0.1).setCollisionGroups(grp(8, 2)));
    this.guards.push({ c, t: this.time + life });
  }
  private guards: { c: RAPIER.Collider; t: number }[] = [];

  spawn(type: string, m: THREE.Matrix4, o: { kind: Body['kind']; mass: number; vel?: THREE.Vector3; spin?: number; color?: THREE.Color; sleep?: boolean; guard?: boolean }): Body | null {
    if (this.bodies.length > 230) { const i = this.bodies.findIndex((b) => b.kind !== 'prop'); if (i >= 0) this.kill(i); }
    const inst = this.pool.add(type, m, o.color);
    if (!inst) return null;
    m.decompose(_p, _q, new THREE.Vector3());
    const scale = new THREE.Vector3().setFromMatrixScale(m);
    const d = RAPIER.RigidBodyDesc.dynamic().setTranslation(_p.x, _p.y, _p.z).setRotation(_q).setLinearDamping(0.05).setAngularDamping(0.35).setCcdEnabled(false);
    if (o.vel) d.setLinvel(o.vel.x, o.vel.y, o.vel.z);
    const s = o.spin ?? 0;
    if (s) d.setAngvel({ x: (Math.random() - 0.5) * s, y: (Math.random() - 0.5) * s, z: (Math.random() - 0.5) * s });
    const rb = this.w.createRigidBody(d);
    let cd: RAPIER.ColliderDesc, r = 0.6;
    if (o.kind === 'rock') {
      const h = this.hull.get(type)!, v = new Float32Array(h.length);
      for (let i = 0; i < h.length; i += 3) { v[i] = h[i] * scale.x; v[i + 1] = h[i + 1] * scale.y; v[i + 2] = h[i + 2] * scale.z; }
      cd = RAPIER.ColliderDesc.convexHull(v) ?? RAPIER.ColliderDesc.ball(scale.x * 0.8); r = (scale.x + scale.y + scale.z) / 3 * 0.85;
    } else if (type === 'barrel') { cd = RAPIER.ColliderDesc.cylinder(0.57 * scale.y, 0.42 * scale.x); r = 0.55; }
    else if (type === 'helmet') { cd = RAPIER.ColliderDesc.ball(0.17); r = 0.2; }
    else if (type === 'spool') { cd = RAPIER.ColliderDesc.cuboid(0.45, 0.6, 0.6); cd.setTranslation(0, 0.62, 0); }
    else if (type === 'drill') { cd = RAPIER.ColliderDesc.cuboid(0.3, 0.6, 0.5); cd.setTranslation(0, 0.7, 0.2); }
    else if (o.kind === 'prop') { cd = RAPIER.ColliderDesc.cuboid(0.5 * scale.x, 0.5 * scale.y, 0.5 * scale.z); }
    else { cd = RAPIER.ColliderDesc.cuboid(Math.max(0.05, scale.x / 2), scale.y / 2, Math.max(0.05, scale.z / 2)); r = 0.35; }
    cd.setMass(o.mass).setFriction(o.kind === 'rock' ? 0.85 : 0.6).setRestitution(0.1).setCollisionGroups(grp(2, 1 | 2 | 4 | (o.guard === false ? 0 : 8)));
    this.w.createCollider(cd, rb);
    if (o.sleep) rb.sleep();
    const b: Body = { rb, inst, r, scale, kind: o.kind, mass: o.mass, born: this.time, hitCd: 0, heavy: o.mass > 180, loud: 0 };
    this.bodies.push(b);
    return b;
  }

  private kill(i: number) { const b = this.bodies[i]; this.pool.remove(b.inst); this.w.removeRigidBody(b.rb); this.bodies.splice(i, 1); }

  /** vehicles push through the debris as kinematic bodies */
  vehicle(id: number, p: THREE.Vector3, q: THREE.Quaternion) {
    let m = this.movers.find((v) => v.id === id);
    if (!m) {
      const rb = this.w.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(p.x, p.y + 0.85, p.z));
      this.w.createCollider(RAPIER.ColliderDesc.cuboid(0.95, 0.6, 1.9).setFriction(0.3).setCollisionGroups(grp(4, 2)), rb);
      m = { rb, id }; this.movers.push(m);
    }
    const t = m.rb.translation();
    const np = { x: p.x, y: p.y + 0.85, z: p.z };
    if (Math.hypot(t.x - np.x, t.y - np.y, t.z - np.z) > 6) m.rb.setTranslation(np, false); else m.rb.setNextKinematicTranslation(np);
    m.rb.setNextKinematicRotation(q);
  }

  blast(p: THREE.Vector3, R: number, v: number) {
    for (const b of this.bodies) {
      const t = b.rb.translation(), dx = t.x - p.x, dy = t.y - p.y + 1, dz = t.z - p.z, d = Math.hypot(dx, dy, dz);
      if (d > R) continue;
      const k = (v * (1 - d / R)) / (d + 0.3), m = b.rb.mass() * Math.min(1, 400 / (b.mass + 100));
      b.rb.applyImpulse({ x: dx * k * m, y: (dy + 1.5) * k * m, z: dz * k * m }, true);
    }
  }

  step(dt: number, eye: THREE.Vector3) {
    this.time += dt;
    this.acc = Math.min(this.acc + dt, 0.05);
    while (this.acc >= 1 / 60) { this.w.step(); this.acc -= 1 / 60; }
    for (let i = this.guards.length - 1; i >= 0; i--) if (this.time > this.guards[i].t) { this.w.removeCollider(this.guards[i].c, false); this.guards.splice(i, 1); }
    for (let i = this.bodies.length - 1; i >= 0; i--) {
      const b = this.bodies[i], t = b.rb.translation();
      const far = Math.hypot(t.x - eye.x, t.y - eye.y, t.z - eye.z);
      if (far > 130 || t.y < eye.y - 70) { this.kill(i); continue; }
      if (b.rb.isSleeping()) continue;
      const v = b.rb.linvel(), sp = Math.hypot(v.x, v.y, v.z);
      if (b.loud - sp > 4.5 && this.time > b.hitCd) { b.hitCd = this.time + 0.4; this.onHit?.(_p.set(t.x, t.y, t.z), b.loud, b); }
      b.loud = sp;
      const q = b.rb.rotation();
      _m.compose(_p.set(t.x, t.y, t.z), _q.set(q.x, q.y, q.z, q.w), b.scale);
      this.pool.set(b.inst, _m);
    }
  }
  dispose() { this.w.free(); }
}
