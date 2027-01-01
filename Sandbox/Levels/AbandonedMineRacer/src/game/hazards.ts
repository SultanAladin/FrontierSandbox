// Runs the scripted hazards. Rule for every one of them: it is announced, and a way past always remains.
import * as THREE from 'three';
import { clamp, hash2, lerp, noise3, Rng, smooth } from './rng';
import type { Hazard } from './decorate';
import { edgeAt, project, type Edge } from './track';
import type { Game } from './game';
import type { LiveItem } from './world';
import { BLACK, GB, IRON, mat, RUST, STEEL, type Inst } from './props';
import { L_PLAIN } from './materials';
import { GiantSpider } from './spider';
import type { Avoid, Vehicle } from './vehicle';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const GAP = 3.9; // guaranteed clear width beside any fall

interface Car { mesh: THREE.Object3D | null; inst: Inst | null; off: number; len: number; p: THREE.Vector3; yaw: number }
interface Mover { chain: Edge[]; base: number; s: number; v: number; dir: 1 | -1; lane: number; cars: Car[]; hw: number; lit: boolean; train: boolean; warned: number; hit: Set<number>; life: number; loop: boolean }
interface Shiver { items: LiveItem[]; until: number; amp: number }

export class Director {
  g: Game;
  movers: Mover[] = [];
  spiders: GiantSpider[] = [];
  danger = 0;
  prompt = '';
  powerOut = 0;
  train: Mover | null = null;
  trainGap = 0;
  trainSide = 0;
  escape: { e: Edge; w: number; end: number; next: number } | null = null;
  avoid: Avoid[] = [];
  cooling = 0;
  private q: { t: number; f: () => void }[] = [];
  private shiver: Shiver[] = [];
  private falls: { e: Edge; f: number; end: number; t: number }[] = [];
  private buckets: { A: THREE.Vector3; B: THREE.Vector3; L: number; it: Inst[]; ph: number; id: string }[] = [];
  private ambT = 3; private clang = 0;
  private loco: THREE.BufferGeometry; private wagon: THREE.BufferGeometry;
  light: THREE.PointLight;

  constructor(g: Game) {
    this.g = g;
    const b = new GB();
    b.box(0, 0.75, 0, 2.3, 0.4, 7.6, IRON).cyl(0, 1.75, 0.9, 0.95, 4.8, { l: L_PLAIN, c: 0x1f2a28, r: 0.45, m: 0.6 }, [Math.PI / 2, 0, 0], 24).box(0, 2.1, -2.4, 2.35, 2.3, 2.2, { l: L_PLAIN, c: 0x5c1f16, r: 0.5, m: 0.3 }, undefined, 0.08).box(0, 3.35, -2.4, 2.6, 0.14, 2.6, IRON);
    for (const z of [-0.9, 0.5, 1.9, 3.1]) b.torus(0, 1.75, z, 0.96, 0.05, IRON, undefined, 24);
    b.cyl(0, 2.95, 2.4, 0.24, 0.8, IRON, undefined, 14, 0.34).cyl(0, 2.85, 0.6, 0.3, 0.5, RUST).cyl(0, 1.75, 3.34, 0.9, 0.1, IRON, [Math.PI / 2, 0, 0], 24).cyl(0, 2.3, 3.5, 0.3, 0.3, BLACK, [Math.PI / 2, 0, 0], 18).cyl(0, 2.3, 3.68, 0.26, 0.04, { l: L_PLAIN, c: 0xfff0cc, e: 4, r: 0.2 }, [Math.PI / 2, 0, 0], 18);
    for (const s of [-1, 1]) { b.cyl(s * 0.85, 1.0, 3.9, 0.07, 0.06, { l: L_PLAIN, c: 0xff3010, e: 2 }, [Math.PI / 2, 0, 0]); for (const z of [-2.6, -1.1, 0.5, 2.1]) b.cyl(s * 0.72, 0.62, z, 0.6, 0.16, IRON, [0, 0, Math.PI / 2], 22); b.box(s * 0.9, 0.62, 0.4, 0.1, 0.16, 3.6, STEEL); b.box(s * 1.19, 2.3, -2.4, 0.03, 0.8, 1.2, { l: L_PLAIN, c: 0xffb45a, e: 0.35 }); }
    for (let i = -4; i <= 4; i++) b.rod(V(i * 0.1, 0.95, 4.2), V(i * 0.27, 0.15, 4.0), 0.05, IRON);
    b.box(0, 0.16, 4.0, 2.3, 0.14, 0.16, IRON); this.loco = b.build();
    const w = new GB().box(0, 0.75, 0, 2.1, 0.25, 4.6, IRON).box(0, 1.1, 0, 2.2, 0.1, 4.6, RUST);
    for (const s of [-1, 1]) { w.box(s * 1.1, 1.7, 0, 0.1, 1.4, 4.7, RUST, [0, 0, -s * 0.1]).box(0, 1.7, s * 2.3, 2.1, 1.4, 0.1, RUST); for (let i = -2; i <= 2; i++) w.box(s * 1.19, 1.7, i * 1.05, 0.08, 1.4, 0.12, IRON, [0, 0, -s * 0.1]); for (const z of [-1.5, 1.5]) w.cyl(s * 0.72, 0.5, z, 0.48, 0.14, IRON, [0, 0, Math.PI / 2], 18); }
    const r = new Rng(3); for (let i = 0; i < 26; i++) w.add(g.pool.geos.rockA, mat(r.range(-0.8, 0.8), r.range(2.1, 2.5), r.range(-2, 2), [i, i * 2, 0], r.range(0.3, 0.55)), { l: 0, c: i % 3 ? 0x9a948c : 0xc08a4c });
    this.wagon = w.build();
    this.light = new THREE.PointLight(0xffe2b0, 0, 90, 1.5); g.scene.add(this.light);
  }

  after(t: number, f: () => void) { this.q.push({ t: this.g.time + t, f }); }
  at(e: Edge, s: number, lat: number, v: number) { const a = edgeAt(e, s); return V(a.x - Math.cos(a.h) * lat, a.y + v, a.z + Math.sin(a.h) * lat); }
  private edge(id: number) { return this.g.world.track.edges.get(id)!; }

  // ------------------------------------------------------------------ rock and timber
  /** break a structural member into two physical halves with splinters */
  snap(i: LiveItem, push: THREE.Vector3, split = true) {
    const G = this.g, m = i.m, p = V(), q = new THREE.Quaternion(), s = V();
    if (i.gone) return;
    m.decompose(p, q, s);
    G.world.take(i);
    const wood = i.type === 'beam', ax = V(0, 1, 0).applyQuaternion(q);
    const long = s.y > 1.2 && split;
    for (const k of long ? [-1, 1] : [0]) {
      const L = long ? s.y * 0.48 : s.y, pp = p.clone().addScaledVector(ax, k * s.y * 0.25);
      const qq = q.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(k * 0.06, 0, k * 0.05)));
      const b = G.phys.spawn(i.type, new THREE.Matrix4().compose(pp, qq, V(s.x, L, s.z)), { kind: 'beam', mass: wood ? 30 + L * 8 : 70 + L * 14, vel: push.clone().add(V((Math.random() - 0.5) * 2, Math.random() * 1.5, (Math.random() - 0.5) * 2)), spin: 2.4, color: i.color });
      void b;
    }
    if (long && wood) {
      for (let k = 0; k < 5; k++) { const a = Math.random() * 6.28; G.phys.spawn('splinter', new THREE.Matrix4().compose(p.clone().add(V(Math.cos(a) * 0.1, 0, Math.sin(a) * 0.1)), q.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random(), a, Math.random()))), V(0.06, 0.4 + Math.random() * 0.7, 0.05)), { kind: 'beam', mass: 2, vel: push.clone().add(V((Math.random() - 0.5) * 7, 2 + Math.random() * 3, (Math.random() - 0.5) * 7)), spin: 16 }); }
      G.fx.emit('chip', p.x, p.y, p.z, { n: 18, spread: 4.5, life: 1, c: [0.85, 0.7, 0.48] });
    }
    G.sound.play(wood ? 'crack' : 'clang', p.distanceTo(G.player.pos));
  }

  rock(p: THREE.Vector3, r: number, vel: THREE.Vector3) {
    const G = this.g, t = ['rockA', 'rockB', 'rockC'][Math.floor(Math.random() * 3)];
    const m = new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, 0)), V(r * (0.85 + Math.random() * 0.3), r * (0.8 + Math.random() * 0.3), r * (0.85 + Math.random() * 0.4)));
    return G.phys.spawn(t, m, { kind: 'rock', mass: 620 * r * r * r + 20, vel, spin: 3 });
  }

  /**
   * Roof fall. Groan and trickling dust first, then timbers crack, then beams and rock come down.
   * side: which wall the pile is against; the opposite side keeps a guarded gap.
   */
  collapse(e: Edge, s: number, side: number, o: { n?: number; warn?: number; span?: number; full?: boolean; big?: number; quiet?: boolean } = {}) {
    const G = this.g, a = edgeAt(e, s), warn = o.warn ?? 1.5, span = o.span ?? 5, hw = a.hw;
    const top = a.ht, inner = o.full ? -hw * 0.95 : -hw + GAP; // in "side" units
    const seed = new Rng(hash2(e.id, Math.round(s)));
    const lat = () => side * seed.range(inner + 0.9, hw * 0.92);
    const c = this.at(e, s, 0, 0), dd = () => c.distanceTo(G.player.pos);
    if (!o.quiet) { G.sound.play('groan', dd() * 0.6); }
    G.sound.play('creak', dd() * 0.6);
    const frames = G.world.itemsNear(e.id, s - span * 1.1, s + span * 1.1, ['post', 'cap', 'brace', 'plank', 'support']);
    this.shiver.push({ items: frames, until: G.time + warn + 0.25, amp: 0.035 });
    const n0 = Math.ceil(warn / 0.1);
    for (let i = 0; i < n0; i++) this.after(i * 0.1, () => {
      const k = i / n0, p = this.at(e, s + (Math.random() - 0.5) * span * 2, side * lerp(inner, hw * 0.9, Math.random()), top * 0.92);
      G.fx.emit('dust', p.x, p.y, p.z, { n: 1 + k * 2, v: [0, -2.5, 0], spread: 0.6, size: 0.35 + k * 0.4, life: 1.6, jitter: 0.6 });
      G.fx.emit('chip', p.x, p.y, p.z, { n: 2 + k * 6, v: [0, -2, 0], spread: 0.8, size: 0.6 + k * 0.6, life: 1.2, jitter: 0.5 });
      if (Math.random() < 0.16 + k * 0.3) G.sound.play(Math.random() < 0.5 ? 'creak' : 'crack', dd());
    });
    // the roof itself opens: re-carved and re-meshed in the background, ready as the rock lets go
    this.after(warn * 0.72, () => { const p = this.at(e, s, side * (inner + hw) * 0.4, top + 0.6); G.world.carve(p.x, p.y, p.z, 2.7 + (o.big ?? 0), false); });
    if (!o.full) { const A = this.at(e, s - span - 5, side * (inner + 0.1), -0.5), B = this.at(e, s + span + 5, side * (inner + 0.1), -0.5); this.after(warn - 0.05, () => G.phys.guard(A, B, top + 4, 7)); }
    this.after(warn, () => {
      G.sound.play('collapse', dd()); G.shake(clamp(1.3 - dd() / 60, 0, 1));
      for (const i of frames) { if (i.gone) continue; const keep = i.lat * side < 0 && !o.full && i.role === 'post'; if (keep && Math.random() < 0.75) continue; this.snap(i, V(0, -1.5, 0)); }
      for (const l of G.world.lamps) if (!l.burst && l.fragile && l.edge === e.id && Math.abs(l.s - s) < span + 5) { G.world.burstLamp(l); G.sound.play('glass', dd()); G.fx.emit('spark', l.x, l.y, l.z, { n: 16, spread: 5, life: 0.7 }); }
    });
    const N = Math.round((o.n ?? 15) * clamp(hw / 5, 0.8, 1.4));
    for (let i = 0; i < N; i++) {
      const r = (i < 4 ? seed.range(0.9, 1.35) : seed.range(0.32, 0.85)) * (1 + (o.big ?? 0) * 0.12), l = lat(), sz = s + seed.range(-span, span) * 0.8;
      this.after(warn + 0.05 + (i / N) * 0.75, () => { const p = this.at(e, sz, clamp(Math.abs(l) * Math.sign(l), -hw + r, hw - r), top + 0.3 + Math.random()); this.rock(p, r, V((Math.random() - 0.5) * 1.5, -6 - Math.random() * 3, (Math.random() - 0.5) * 1.5)); });
    }
    for (let i = 0; i < 9; i++) this.after(warn + i * 0.13, () => { const p = this.at(e, s + (Math.random() - 0.5) * span * 1.6, lat(), i < 4 ? top * 0.7 : 0.7); G.fx.emit('dust', p.x, p.y, p.z, { n: 6, spread: 4.2, size: 1.1, life: 2.6, alpha: 0.85, jitter: 1.4 }); G.fx.emit('chip', p.x, p.y, p.z, { n: 8, spread: 5, life: 1 }); });
  }

  explode(p: THREE.Vector3, e: Edge, R = 12) {
    const G = this.g, d = p.distanceTo(G.player.pos);
    G.sound.play('boom', d * 0.5); G.shake(clamp(2 - d / 35, 0.1, 1.6)); G.flash = Math.max(G.flash, clamp(1 - d / 60, 0, 0.8));
    G.fx.emit('fire', p.x, p.y + 1, p.z, { n: 26, spread: 7, size: 1.1, life: 0.55, jitter: 0.8 });
    G.fx.emit('spark', p.x, p.y + 1, p.z, { n: 70, spread: 17, v: [0, 5, 0], size: 1.4, life: 1.1 });
    G.fx.emit('dust', p.x, p.y + 1.2, p.z, { n: 34, spread: 9, size: 1.6, life: 3, jitter: 1.5 });
    G.fx.emit('chip', p.x, p.y + 1, p.z, { n: 50, spread: 12, v: [0, 6, 0], size: 1.5, life: 1.5 });
    G.world.carve(p.x, p.y + 1.6, p.z, 3.4, false);
    for (const i of G.world.itemsNear(e.id, -1, 1e9)) {
      const q = V().setFromMatrixPosition(i.m), dq = q.distanceTo(p);
      if (dq > 9 || i.type === 'rail') continue;
      if (i.role === 'boom') { if (dq > 0.5 && dq < 9) G.world.take(i); continue; }
      const push = q.clone().sub(p).normalize().multiplyScalar(13 * (1 - dq / 11)).add(V(0, 4, 0));
      if (['post', 'cap', 'brace', 'plank', 'support'].includes(i.role)) this.snap(i, push); else if (i.mass > 0 && i.inst) { G.world.take(i); G.phys.spawn(i.type, i.m, { kind: 'prop', mass: i.mass, vel: push, spin: 12 }); }
    }
    G.phys.blast(p, R, 17);
    for (let i = 0; i < 12; i++) { const a = Math.random() * 6.28; this.rock(p.clone().add(V(Math.cos(a) * 1.4, 1.2 + Math.random(), Math.sin(a) * 1.4)), 0.2 + Math.random() * 0.4, V(Math.cos(a) * 8, 7 + Math.random() * 5, Math.sin(a) * 8)); }
    for (const l of G.world.lamps) if (!l.burst && Math.hypot(l.x - p.x, l.y - p.y, l.z - p.z) < 15) { G.world.burstLamp(l); G.fx.emit('spark', l.x, l.y, l.z, { n: 10, spread: 4 }); }
    for (const v of G.cars) { const dv = v.pos.distanceTo(p); if (dv < R && !v.held) { const k = 1 - dv / R; G.hurt(v, 34 * k, 'Blast'); const u = v.pos.clone().sub(p).setY(0).normalize(); v.vel.addScaledVector(u, 12 * k); v.vel.y += 5 * k; v.onGround = false; if (v.ai) v.ai.stun = Math.max(v.ai.stun, 2.5 * k); } }
    for (const h of G.world.hazards) if (!h.done && (h.kind === 'boom' || h.kind === 'unseal')) { const e2 = this.edge(h.edge); if (e2 && this.at(e2, h.s, h.lat, 0).distanceTo(p) < 11) this.fuse(h, 0.25); }
  }

  private fuse(h: Hazard, t: number) {
    if (h.done) return;
    h.done = true;
    const G = this.g, e = this.edge(h.edge), p = this.at(e, h.s, h.kind === 'unseal' ? 0 : h.lat, 0.4);
    for (let i = 0; i < t * 22; i++) this.after(i / 22, () => { G.fx.emit('spark', p.x, p.y + 0.4, p.z, { n: 4, spread: 2, v: [0, 2, 0], size: 0.7, life: 0.4 }); if (i % 6 === 0) G.sound.play('tick'); });
    this.after(t, () => {
      this.explode(p, e, h.kind === 'unseal' ? 10 : 12);
      if (h.kind === 'unseal') {
        for (const q of e.plugs) G.world.removePlug(q);
        for (let i = 0; i < 16; i++) { const k = this.at(e, h.s + 2 + Math.random() * 7, (Math.random() - 0.5) * 7, 1 + Math.random() * 4); this.rock(k, 0.25 + Math.random() * 0.5, V((Math.random() - 0.5) * 9, 4 + Math.random() * 4, (Math.random() - 0.5) * 9)); }
        e.blocked = false; e.sealed = false; e.label = 'OPENED'; G.alert('SHORTCUT OPENED', 'good', 2.6); G.sound.play('rock');
      } else this.after(0.1, () => this.collapse(e, h.s + 3, h.side, { warn: 0.45, n: 12, quiet: true }));
    });
  }

  /** player's action button: yank a marked prop or set off powder within reach */
  action() {
    const G = this.g, P = G.player;
    let best: Hazard | null = null, bd = 62;
    for (const h of G.world.hazards) {
      if (h.done || (h.kind !== 'support' && h.kind !== 'boom' && h.kind !== 'unseal')) continue;
      const e = this.edge(h.edge), p = this.at(e, h.s, h.kind === 'unseal' ? 0 : h.lat, 0), f = V().subVectors(p, P.pos), d = f.length();
      const ah = f.x * Math.sin(P.yaw) + f.z * Math.cos(P.yaw);
      const reach = h.kind === 'support' ? 20 : 62;
      if (d < Math.min(bd, reach) && ah > -7 && Math.abs(f.y) < 8) { bd = d; best = h; }
    }
    return best;
  }
  doAction() { const h = this.action(); if (!h) return; if (h.kind === 'support') this.pull(h); else { this.fuse(h, 0.35); this.g.alert('DETONATED', 'warn', 1); } }

  private pull(h: Hazard) {
    if (h.done) return; h.done = true;
    const G = this.g, e = this.edge(h.edge), P = G.player, a = edgeAt(e, h.s);
    for (const i of G.world.itemsNear(e.id, h.s - 2, h.s + 2, ['support'])) this.snap(i, V(Math.sin(P.yaw) * 7 - Math.cos(a.h) * -h.side * 3, 2, Math.cos(P.yaw) * 7 + Math.sin(a.h) * -h.side * 3));
    G.sound.play('crack'); G.sound.play('groan'); G.shake(0.4); P.boost = Math.min(100, P.boost + 22);
    G.alert('SUPPORT DOWN — ROOF FALLING BEHIND', 'good', 2);
    this.collapse(e, Math.max(4, h.s - 1), h.side, { warn: 0.55, n: 20, span: 6, quiet: true });
  }

  // ------------------------------------------------------------------ moving stock
  private spawnMover(chain: Edge[], base: number, s: number, v: number, dir: 1 | -1, lane: number, kind: 'cart' | 'carts' | 'train', lit: boolean): Mover {
    const G = this.g, m: Mover = { chain, base, s, v, dir, lane, cars: [], hw: kind === 'train' ? 1.35 : 0.95, lit, train: kind === 'train', warned: 0, hit: new Set(), life: 0, loop: false };
    const n = kind === 'train' ? 6 : kind === 'carts' ? 3 : 1;
    let off = 0;
    for (let i = 0; i < n; i++) {
      const len = kind === 'train' ? (i ? 5.2 : 8.2) : 3;
      let mesh: THREE.Object3D | null = null, inst: Inst | null = null;
      if (kind === 'train') { mesh = new THREE.Mesh(i ? this.wagon : this.loco, G.pool.uber); mesh.castShadow = true; G.scene.add(mesh); }
      else inst = G.pool.add(i % 2 ? 'cart' : 'cartOre', new THREE.Matrix4());
      m.cars.push({ mesh, inst, off: off + len / 2, len, p: V(0, -999, 0), yaw: 0 }); off += len + 0.3;
      if (lit && i === 0 && kind !== 'train') { const l = G.pool.add('cage', new THREE.Matrix4(), new THREE.Color(1, 0.85, 0.55)); m.cars.push({ mesh: null, inst: l, off: -999, len: 0, p: V(), yaw: 0 }); }
    }
    this.movers.push(m);
    return m;
  }
  private chainAt(m: Mover, s: number): { e: Edge; s: number } | null {
    let q = s + m.base;
    for (let i = 0; i < m.chain.length; i++) { if (q <= m.chain[i].len) return q < 0 ? null : { e: m.chain[i], s: q }; q -= m.chain[i].len; }
    if (!m.train || m.chain.length > 12) return null;
    const last = m.chain[m.chain.length - 1], o = this.g.world.track.nodes.get(last.to)?.out.map((i) => this.edge(i)).filter((e) => !e.blocked); if (!o?.length) return null;
    m.chain.push(o[0]); return this.chainAt(m, s);
  }
  private removeMover(m: Mover) { for (const c of m.cars) { if (c.mesh) this.g.scene.remove(c.mesh); if (c.inst) this.g.pool.remove(c.inst); } this.movers.splice(this.movers.indexOf(m), 1); if (this.train === m) this.train = null; }

  private updateMovers(dt: number) {
    const G = this.g, P = G.player, _q = new THREE.Quaternion(); let lit: Mover | null = null, ld = 1e9, nearest = 1e9, tr = 0;
    for (const m of [...this.movers]) {
      m.life += dt; m.s += m.v * m.dir * dt;
      let any = false, lead: Car | null = null;
      for (const c of m.cars) {
        if (c.off === -999) { if (lead) { const f = V(Math.sin(lead.yaw), 0, Math.cos(lead.yaw)).multiplyScalar(1.75 * m.dir).add(lead.p); G.pool.set(c.inst!, new THREE.Matrix4().makeTranslation(f.x, f.y + 1.35, f.z)); } continue; }
        const at = this.chainAt(m, m.s - c.off * m.dir);
        if (!at) { c.p.y = -999; if (c.mesh) c.mesh.visible = false; else if (c.inst) G.pool.set(c.inst, new THREE.Matrix4().makeTranslation(0, -999, 0)); continue; }
        any = true;
        const a = edgeAt(at.e, at.s), lane = Math.sign(m.lane) * Math.min(Math.abs(m.lane), Math.max(0, a.hw - m.hw - 0.3));
        c.p.set(a.x - Math.cos(a.h) * lane, a.y + 0.16 + Math.abs(noise3(m.life * 9, c.off, 0)) * 0.04, a.z + Math.sin(a.h) * lane); c.yaw = a.h;
        _q.setFromEuler(new THREE.Euler(-Math.atan(a.slope), a.h + (m.dir < 0 ? Math.PI : 0), noise3(m.life * 5, c.off, 9) * 0.03, 'YXZ'));
        if (c.mesh) { c.mesh.visible = true; c.mesh.position.copy(c.p); c.mesh.quaternion.copy(_q); } else G.pool.set(c.inst!, new THREE.Matrix4().compose(c.p, _q, V(1, 1, 1)));
        if (!lead) lead = c;
        // contact, oriented box against each vehicle
        for (const v of G.cars) {
          if (v.held) continue;
          const dx = v.pos.x - c.p.x, dz = v.pos.z - c.p.z; if (Math.abs(v.pos.y - c.p.y) > 3) continue;
          const lx = -dx * Math.cos(c.yaw) + dz * Math.sin(c.yaw), lz = dx * Math.sin(c.yaw) + dz * Math.cos(c.yaw);
          const ox = m.hw + 0.98 - Math.abs(lx), oz = c.len / 2 + 1.7 - Math.abs(lz);
          if (v === P && oz > 0 && ox < 0 && ox > -1.5 && !m.hit.has(-1) && Math.abs(P.vf - m.v * m.dir) > 12) { m.hit.add(-1); G.nearMiss(m.train ? 'Cleared the train' : 'Threaded past'); G.sound.play('whoosh'); G.shake(m.train ? 0.7 : 0.3); }
          if (ox <= 0 || oz <= 0) continue;
          const sg = Math.sign(lx) || 1, rx = -Math.cos(c.yaw), rz = Math.sin(c.yaw);
          const rel = Math.abs(v.vel.x * Math.sin(c.yaw) + v.vel.z * Math.cos(c.yaw) - m.v * m.dir);
          if (!m.hit.has(v.id)) {
            m.hit.add(v.id); G.hurt(v, m.train ? 46 : clamp(rel * 0.7, 6, 30), m.train ? 'Hit by the train' : 'Struck a cart');
            G.sound.play('hit', c.p.distanceTo(P.pos)); G.sound.play('clang', c.p.distanceTo(P.pos)); G.fx.emit('spark', v.pos.x, v.pos.y + 0.9, v.pos.z, { n: 40, spread: 9, life: 0.8 }); if (v === P) G.shake(1.1); if (v.ai) v.ai.stun = 2.2;
            if (ox > oz || m.train) { const k = m.train ? 0.9 : 0.35; v.vel.x = lerp(v.vel.x, Math.sin(c.yaw) * m.v * m.dir, k); v.vel.z = lerp(v.vel.z, Math.cos(c.yaw) * m.v * m.dir, k); }
            v.yawRate += sg * 1.8; this.after(1.4, () => m.hit.delete(v.id));
          }
          v.pos.x += rx * sg * Math.min(ox, 0.4); v.pos.z += rz * sg * Math.min(ox, 0.4); v.vel.x += rx * sg * 9 * dt * 8; v.vel.z += rz * sg * 9 * dt * 8;
        }
      }
      if (!lead) { if (!any && m.life > 2 && (m.s + m.base > 30 || m.dir < 0 || m.life > 14)) this.removeMover(m); continue; }
      const d = lead.p.distanceTo(P.pos), f = V().subVectors(lead.p, P.pos), ah = f.x * Math.sin(P.yaw) + f.z * Math.cos(P.yaw);
      if (m.lit && d < ld && (m.train || ah > -10)) { ld = d; lit = m; this.light.position.copy(lead.p).add(V(Math.sin(lead.yaw) * m.dir * (m.train ? 6 : 2.5), 2.4, Math.cos(lead.yaw) * m.dir * (m.train ? 6 : 2.5))); }
      nearest = Math.min(nearest, d);
      if (!m.train && m.dir < 0 && ah > 0) { if (m.lit && !(m.warned & 1) && d < 130) { m.warned |= 1; G.sound.play('tram', d * 0.5); G.alert('ONCOMING CART', 'warn', 1.5); } if (!(m.warned & 2) && d < 62) { m.warned |= 2; G.sound.play('screech', d * 0.5); } }
      if (m.train) {
        tr = Math.max(tr, clamp(1 - d / 170, 0, 1));
        if (Math.random() < dt * 26) for (const q of [-0.7, 0.7]) { const c = m.cars[Math.floor(Math.random() * m.cars.length)]; if (c.p.y > -900) G.fx.emit('spark', c.p.x - Math.cos(c.yaw) * q, c.p.y + 0.1, c.p.z + Math.sin(c.yaw) * q, { n: 5, spread: 2.4, v: [-Math.sin(c.yaw) * 7, 2, -Math.cos(c.yaw) * 7], life: 0.5 }); }
        if (Math.random() < dt * 9) G.fx.emit('steam', lead.p.x + Math.sin(lead.yaw) * 2.4, lead.p.y + 3.5, lead.p.z + Math.cos(lead.yaw) * 2.4, { n: 2, spread: 0.8, size: 0.9, life: 1.5 });
        if (m.life - m.warned > 2.4 && ah < 20) { m.warned = m.life; G.sound.play('horn', d * 0.5); G.sound.play('screech', d * 0.6); }
        m.v = ah < 0 ? clamp(Math.max(P.vf, 20) + (d > 60 ? 13 : 9), 30, 66) : 52;
        this.trainGap = -ah; this.trainSide = m.lane;
        if (ah > 125 || m.life > 40) { this.removeMover(m); continue; }
      } else if (ah < -45 || d > 190 || m.life > 60) { this.removeMover(m); continue; }
      if (!m.train && Math.random() < dt * 3) G.fx.emit('spark', lead.p.x, lead.p.y + 0.1, lead.p.z, { n: 3, spread: 1.6, life: 0.35 });
    }
    this.light.intensity = lit ? (lit.train ? 1500 : 320) : 0;
    G.sound.loop('rails', 170, 0.9, clamp(1 - nearest / 70, 0, 1) * 0.5); G.sound.loop('train', 62, 1.1, tr * 1.5, 'lowpass');
    if (tr > 0.25) { G.shake(tr * 0.3); this.danger = Math.max(this.danger, 0.9); }
  }

  // ------------------------------------------------------------------ triggers
  private tick(h: Hazard, dt: number) {
    const G = this.g, P = G.player, e = this.edge(h.edge); if (!e) { h.done = true; return; }
    const same = P.edge.id === e.id, d = same ? h.s - P.s : edgeAt(e, h.s).dist - P.dist;
    const inBlock = same || P.edge.to === e.from;
    switch (h.kind) {
      case 'rockfall': if (inBlock && d > 20 && d < P.vf * 2.5 + 16) { h.done = true; G.alert('ROOF FAILING — KEEP ' + (h.side > 0 ? 'LEFT' : 'RIGHT'), 'danger', 2.2, -h.side); this.collapse(e, h.s, h.side, { warn: 1.35 }); this.danger = 0.7; } break;
      case 'support': case 'boom': case 'unseal': {
        if (!same && !inBlock) break;
        // some old rockfalls let go on their own and reveal the way through
        if (h.kind === 'unseal' && h.a === 1 && !same && P.edge.len - P.s < 85) { G.alert('OLD ROCKFALL SHIFTING', 'warn', 1.6); this.fuse(h, 0.6); break; }
        for (const v of G.cars) if (v.edge.id === e.id && Math.abs(v.s - h.s) < 2.6 && !v.held && (h.kind === 'unseal' || Math.abs(v.lat - h.lat) < 1.9)) { if (h.kind === 'support') { if (v === P) { G.sound.play('hit'); P.vel.multiplyScalar(0.9); this.pull(h); } } else this.fuse(h, v === P ? 0.75 : 0.5); break; }
        break;
      }
      case 'close': {
        const t = this.edge(h.target!), lead = P.edge.id !== t.id && P.edge.to === t.from, left = P.edge.len - P.s;
        if (P.edge.id === t.id) { h.done = true; break; }
        if (lead && left < 105 && left > 38) { h.done = true; t.blocked = true; t.label = 'CLOSED'; G.alert('ROUTE COLLAPSING', 'danger', 2.2); const s0 = t.S.find((q) => Math.hypot(q.x - t.plugs[0][0], q.z - t.plugs[0][2]) < 1)?.s ?? 20; this.collapse(t, s0 - 2, 1, { full: true, n: 22, warn: 0.9, big: 0.6 }); this.after(1.75, () => { for (const p of t.plugs) G.world.carve(p[0], p[1], p[2], p[3], true); }); this.danger = 0.7; }
        break;
      }
      case 'bridgefall': {
        const sib = !same && P.edge.from === e.from && P.s > P.edge.len * 0.3;
        if ((same && P.s > h.a + 5) || sib) { h.done = true; e.blocked = true; e.label = 'DOWN'; G.sound.play('groan'); G.sound.play('creak'); G.shake(0.5); if (same) G.alert('BRIDGE GIVING WAY — DO NOT STOP', 'danger', 3); this.danger = 1; this.shiver.push({ items: G.world.itemsNear(e.id, h.a, h.b, ['deck', 'truss']).slice(0, 160), until: G.time + 1.3, amp: 0.05 }); this.falls.push({ e, f: h.a - 3, end: h.b + 1, t: G.time + (same ? 1.1 : 0.4) }); this.after(1.1, () => G.phys.dropDeck(e.id)); }
        break;
      }
      case 'oncoming': if (same && d < 20 && d > -40) { h.done = true; const s0 = Math.min(e.len - 4, P.s + 165); if (s0 - P.s > 85) this.spawnMover([e], 0, s0, h.a, -1, h.lat, e.len % 3 > 1.5 ? 'carts' : 'cart', h.lit); } break;
      case 'slow': if (inBlock && d < 150) { h.done = true; this.spawnMover([e], 0, h.s, h.a, 1, h.lat, 'cart', h.lit); } break;
      case 'crossing': {
        if (!inBlock) break;
        if (h.lit && d > 0 && d < 120) { if (Math.sin(G.time * 11) > 0.7) G.sound.play('bell', d * 0.4); for (const l of G.world.itemsNear(e.id, h.s, h.s, [''])) if (l.type === 'signal' && l.inst) { const k = Math.sin(G.time * 11) > 0 ? 1 : 0.1; G.pool.color(l.inst, k, k, k); } }
        const eta = d / Math.max(12, P.vf), half = 36 / h.a;
        if (d > 0 && eta < half + 0.15) { h.done = true; const t = this.edge(h.target!); const dir = h.side > 0 ? 1 : -1; this.spawnMover([t], 0, dir > 0 ? 1 : t.len - 1, h.a, dir as 1 | -1, 0, 'cart', h.lit); G.sound.play(h.lit ? 'tram' : 'screech', 40); G.alert(h.lit ? 'CART CROSSING' : 'SOMETHING ON THE SIDE TRACK', 'warn', 1.5); }
        break;
      }
      case 'train': if (same && P.s > h.s) {
        h.done = true;
        const hist = [...G.history.filter((q) => q.id !== e.id).slice(-4), e]; let back = 0; for (const q of hist) if (q.id !== e.id) back += q.len;
        const m = this.spawnMover(hist, back, P.s - 150, h.a, 1, h.lat, 'train', true); this.train = m; m.warned = -2;
        G.sound.play('rumble'); G.sound.play('horn', 40); G.alert(`RUNAWAY TRAIN BEHIND — TAKE ${h.lat > 0 ? 'LEFT' : 'RIGHT'} TRACK`, 'danger', 4, -h.lat);
        for (const v of G.cars) if (v.ai) { v.ai.lane = -Math.sign(h.lat) * 0.55; v.ai.laneT = 14; }
      } break;
      case 'steam': {
        if (!(inBlock || same) || d > 130 || d < -25) break;
        const c = (G.time + h.b) % h.a, on = c < 1.15, pre = c > h.a - 0.5, p = this.at(e, h.s, h.lat, 0.3);
        if (pre && Math.random() < 0.5) G.fx.emit('steam', p.x, p.y, p.z, { v: [0, 2, 0], spread: 0.5, size: 0.3, life: 0.6 });
        if (on) { if (c < dt * 1.5) G.sound.play('hiss', Math.abs(d)); G.fx.emit('steam', p.x, p.y, p.z, { n: 2.2, v: [0, 12, 0], spread: 1.1, size: 0.55, life: 1.1 }); for (const v of G.cars) if (!v.held && Math.hypot(v.pos.x - p.x, v.pos.z - p.z) < 1.9) { v.temp += 55 * dt; v.vel.y += 10 * dt; if (v === P && Math.random() < dt * 6) { G.hurt(v, 3, 'Scalded'); } } }
        break;
      }
      case 'leak': {
        if (d > 110 || d < -25 || !(inBlock || same)) break;
        const a = edgeAt(e, h.s);
        for (let i = 0; i < 3; i++) { const l = h.side * (a.hw - 0.5) * (1 - i * 0.18), p = this.at(e, h.s + (Math.random() - 0.5) * 7, l, Math.min(a.ht * 0.6, 3.6)); const k = -h.side; G.fx.emit('drop', p.x, p.y, p.z, { n: 2, v: [-Math.cos(a.h) * k * 5, 1, Math.sin(a.h) * k * 5], spread: 1.7, size: 0.8, life: 0.9, floor: a.y }); if (Math.random() < 0.08) G.fx.emit('steam', p.x, p.y - 1.5, p.z, { size: 0.9, spread: 0.7, life: 1.4, alpha: 0.5 }); }
        for (const v of G.cars) if (v.edge.id === e.id && Math.abs(v.s - h.s) < 6.5) { if (v === P) { this.cooling = Math.max(this.cooling, 42); G.sound.play('splash', 0, 0.5); } else v.temp -= 30 * dt; }
        break;
      }
      case 'roots': for (const v of G.cars) if (v.edge.id === e.id && Math.abs(v.s - h.s) < 1.3 && v.lat * h.side > -0.2 * edgeAt(e, h.s).hw && v.onGround) { v.drag = Math.max(v.drag, 2.6); v.grip = Math.min(v.grip, 0.7); if (v === P && Math.abs(P.vf) > 9) { G.sound.play('crack', 0, 0.6); G.shake(0.18); if (h.a === 0) { h.a = 1; G.hurt(P, clamp(P.vf * 0.14, 0, 7), 'Roots'); } const p = v.pos; G.fx.emit('chip', p.x, p.y + 0.4, p.z, { n: 6, spread: 4, v: [0, 3, 0], c: [0.5, 0.42, 0.28] }); } } break;
      case 'mud': case 'water': for (const v of G.cars) if (v.edge.id === e.id && v.s > h.a && v.s < h.b && v.onGround) {
        const mud = h.kind === 'mud'; v.surf = mud ? 'mud' : 'water'; v.grip = Math.min(v.grip, mud ? 0.42 : 0.68); v.drag = Math.max(v.drag, mud ? 0.5 : 0.3); if (!mud && v === P) this.cooling = Math.max(this.cooling, 9);
        const sp = Math.abs(v.vf) / 40; if (Math.random() < dt * 55 * sp) for (const q of [-0.9, 0.9]) { const x = v.pos.x - Math.cos(v.yaw) * q - Math.sin(v.yaw) * 1.2, z = v.pos.z + Math.sin(v.yaw) * q - Math.cos(v.yaw) * 1.2; if (mud) G.fx.emit('chip', x, v.pos.y + 0.2, z, { n: 3, v: [v.vel.x * 0.3, 4, v.vel.z * 0.3], spread: 2, c: [0.34, 0.24, 0.14] }); else { G.fx.emit('drop', x, v.pos.y + 0.3, z, { n: 7, v: [v.vel.x * 0.35 - Math.cos(v.yaw) * q * 5, 4.5, v.vel.z * 0.35 + Math.sin(v.yaw) * q * 5], spread: 2, size: 1.2, life: 0.8 }); if (Math.random() < 0.3) G.fx.emit('steam', x, v.pos.y + 0.4, z, { size: 0.7, spread: 1, life: 0.7, alpha: 0.5 }); } }
        if (v === P && Math.abs(v.s - h.a) < 2) G.sound.play('splash');
      } break;
      case 'spike': if (inBlock && d > 8 && d < P.vf * 1.55 + 8) {
        h.done = true; const a = edgeAt(e, h.s), r = new Rng(hash2(e.id, Math.round(h.s))), L = [r.range(-0.7, -0.2), r.range(0.25, 0.75)].slice(0, r.int(1, 2)).map((q) => q * h.side * a.hw); G.sound.play('crack', d * 0.5);
        L.forEach((l, i) => { const p = this.at(e, h.s + i * 6, l, a.ht * 0.95); for (let k = 0; k < 8; k++) this.after(k * 0.08, () => G.fx.emit('chip', p.x, p.y, p.z, { n: 4, v: [0, -3, 0], spread: 0.6, life: 1 })); this.after(0.62 + i * 0.12, () => { const H = r.range(1.9, 2.8); G.phys.spawn('stalactite', new THREE.Matrix4().compose(p, new THREE.Quaternion(), V(H * 0.34, H, H * 0.34)), { kind: 'beam', mass: 260, vel: V(0, -9, 0), spin: 0.5 }); G.sound.play('crack', d * 0.5); this.after(0.5, () => { G.sound.play('rock', d * 0.4); const q = this.at(e, h.s + i * 6, l, 0.3); G.fx.emit('dust', q.x, q.y, q.z, { n: 8, spread: 3, size: 0.7 }); for (let k = 0; k < 4; k++) this.rock(q.clone().add(V(0, 0.6, 0)), r.range(0.22, 0.45), V((Math.random() - 0.5) * 5, 3, (Math.random() - 0.5) * 5)); }); }); });
        G.alert('FALLING ROCK', 'warn', 1.1);
      } break;
      case 'swarm': if (inBlock && d < 42 && d > -5) { h.done = true; G.swarm.spawn(e, h.s, 30); G.alert('NEST DISTURBED', 'warn', 1.6); G.sound.play('spider', 10, 0.6); } break;
      case 'spider': if (d < 190 && h.chamber) { h.done = true; const r = new Rng(hash2(e.id, 5)); this.spiders.push(new GiantSpider(G, G.spiderMat, e, h.s, r.range(0.88, 1.16))); } break;
      case 'escape': if (same && P.s > h.s) { h.done = true; this.escape = { e, w: P.s - 42, end: h.b, next: 0 }; G.alert('THE WHOLE LEVEL IS COMING DOWN — RUN', 'danger', 3.5); G.sound.play('collapse'); G.sound.play('groan'); G.shake(1); } break;
      case 'power': if (same && d < 30) { h.done = true; this.powerOut = 4.2; G.sound.play('buzz'); G.sound.play('glass'); G.alert('POWER FAILURE', 'warn', 1.8); G.world.lamps.filter((l) => l.edge === e.id && l.s > h.s - 20 && l.s < h.s + 90 && l.fragile && !l.red && !l.burst).forEach((l, i) => this.after(0.15 + i * 0.3, () => { G.world.burstLamp(l); G.sound.play('glass', V(l.x, l.y, l.z).distanceTo(P.pos)); G.fx.emit('spark', l.x, l.y, l.z, { n: 22, spread: 5, life: 0.8 }); })); } break;
      case 'grit': if (inBlock && d < 50 && d > 0) { h.done = true; G.sound.play('rumble'); G.shake(0.3); for (let i = 0; i < 26; i++) this.after(i * 0.09, () => { const a = edgeAt(e, h.s + (Math.random() - 0.4) * 34), p = this.at(e, h.s + (Math.random() - 0.4) * 34, (Math.random() - 0.5) * a.hw * 1.6, a.ht * 0.92); G.fx.emit('dust', p.x, p.y, p.z, { v: [0, -3, 0], spread: 0.5, size: 0.4, life: 1.5 }); G.fx.emit('chip', p.x, p.y, p.z, { n: 3, v: [0, -2, 0], life: 1 }); }); } break;
      case 'repair': if (same && Math.abs(d) < 2.6 && Math.abs(P.lat - h.lat * 0.6) < 2.1) { h.done = true; for (const i of G.world.itemsNear(e.id, h.s, h.s, ['repair'])) G.world.take(i); P.hull = Math.min(P.spec.hull, P.hull + 40); P.temp = Math.max(70, P.temp - 20); P.boost = Math.min(100, P.boost + 30); G.sound.play('repair'); G.alert('FIELD REPAIR +40', 'good', 1.5); } break;
      case 'buckets': if (h.chamber && !this.buckets.some((b) => b.id === h.id) && Math.abs(edgeAt(e, 0).dist - P.dist) < 240) { const c = h.chamber, A = V(c.ou, c.y + 1, c.ow), B = V(c.x, c.y + 1, c.z), it: Inst[] = []; for (let i = 0; i < 5; i++) { const q = G.pool.add('bucket', new THREE.Matrix4()); if (q) it.push(q); } this.buckets.push({ A, B, L: A.distanceTo(B), it, ph: 0, id: h.id }); } break;
    }
  }

  update(dt: number) {
    const G = this.g, P = G.player;
    for (let i = this.q.length - 1; i >= 0; i--) if (G.time >= this.q[i].t) { const f = this.q[i].f; this.q.splice(i, 1); f(); }
    this.danger = Math.max(0, this.danger - dt * 0.28); this.cooling = 0; this.powerOut = Math.max(0, this.powerOut - dt);
    for (const v of G.cars) { v.grip = 1; v.drag = 0; v.surf = 'dry'; }
    for (const h of G.world.hazards) if (!h.done || h.kind === 'roots') this.tick(h, dt);

    for (let i = this.shiver.length - 1; i >= 0; i--) {
      const s = this.shiver[i], end = G.time > s.until;
      for (const it of s.items) if (it.inst && !it.gone) { if (end) G.pool.set(it.inst, it.m); else { const m = it.m.clone(), k = s.amp; m.elements[12] += (Math.random() - 0.5) * k; m.elements[13] -= Math.random() * k; m.elements[14] += (Math.random() - 0.5) * k; const keep = it.m.clone(); G.pool.set(it.inst, m); it.m.copy(keep); } }
      if (end) this.shiver.splice(i, 1);
    }
    for (let i = this.falls.length - 1; i >= 0; i--) {
      const b = this.falls[i]; if (G.time < b.t) continue;
      const was = b.f; b.f = Math.min(b.end, b.f + 31 * dt);
      b.e.brokenFrom = 0.01; b.e.brokenFrom = Math.max(0.01, b.e.S.find((s) => s.sup)!.s - 1); b.e.brokenTo = b.f;
      let n = 0; for (const it of G.world.itemsNear(b.e.id, was - 1, b.f, ['deck', 'truss'])) { if (n++ > 7 && it.role === 'truss') { G.world.take(it); continue; } this.snap(it, V(0, -1 - Math.random() * 2, 0), it.role === 'truss'); }
      const p = this.at(b.e, Math.max(0, b.f), 0, 0); if (Math.random() < 0.4) { G.fx.emit('dust', p.x, p.y, p.z, { n: 4, spread: 3, size: 0.8, life: 1.6 }); G.sound.play('crack', p.distanceTo(P.pos)); G.sound.play('rock', p.distanceTo(P.pos)); }
      if (P.edge.id === b.e.id) { G.shake(0.35); this.danger = 1; }
      if (b.f >= b.end) this.falls.splice(i, 1);
    }
    if (this.escape) {
      const E = this.escape; this.danger = 1; G.shake(0.22);
      const d = P.edge.id === E.e.id ? P.s - E.w : 60;
      E.w += clamp(d > 70 ? 46 : d > 40 ? 37 : 31, 25, P.edge.id === E.e.id ? 60 : 40) * dt;
      if (E.w > E.next) {
        E.next = E.w + 6.5; const a = edgeAt(E.e, E.w), side = hash2(E.e.id, Math.round(E.w / 7)) % 2 ? -1 : 1;
        this.collapse(E.e, clamp(E.w, 3, E.e.len - 3), side, { warn: 0.3, n: 7, span: 4, quiet: true });
        if (P.edge.id === E.e.id && Math.random() < 0.6) { const s = P.s + P.vf * 1.5 + 10 + Math.random() * 8; if (s < E.e.len - 16) { const q = (Math.random() < 0.5 ? -1 : 1) * a.hw * 0.62, p = this.at(E.e, s, q, a.ht); for (let k = 0; k < 6; k++) this.after(k * 0.09, () => G.fx.emit('chip', p.x, p.y, p.z, { n: 6, v: [0, -4, 0], spread: 0.9 })); this.after(0.55, () => { this.rock(p, 0.95, V(0, -9, 0)); G.sound.play('rock', 20); }); } }
      }
      if (d < 3 && P.edge.id === E.e.id) { G.hurt(P, 9 * dt * 3, 'Caught by the collapse'); P.drag = Math.max(P.drag, 0.4); }
      if (E.w > E.end || P.edge.id !== E.e.id) { if (P.edge.id !== E.e.id || P.s > E.end - 30) { this.collapse(E.e, E.end - 8, 1, { full: true, n: 24, warn: 0.3, big: 0.8 }); G.alert('CLEAR', 'good', 1.6); P.boost = 100; } this.escape = null; }
    }
    this.updateMovers(dt);
    for (const b of this.buckets) { b.ph += dt * 4.2; b.it.forEach((it, i) => { const s = (b.ph + (i * b.L) / b.it.length) % b.L, p = b.A.clone().lerp(b.B, s / b.L), m = new THREE.Matrix4().compose(p.add(V(0, -2.6, 0)), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(G.time * 1.3 + i) * 0.08, Math.atan2(b.B.x - b.A.x, b.B.z - b.A.z), Math.sin(G.time * 1.7 + i) * 0.06)), V(1, 1, 1)); G.pool.set(it, m); }); }
    for (let i = this.buckets.length - 1; i >= 0; i--) if (this.buckets[i].A.distanceTo(P.pos) > 320) { for (const q of this.buckets[i].it) G.pool.remove(q); this.buckets.splice(i, 1); }
    for (let i = this.spiders.length - 1; i >= 0; i--) { const s = this.spiders[i]; s.update(dt); if (s.done && !s.prey) { s.dispose(); this.spiders.splice(i, 1); } }

    // clipping a timber set breaks it; steel shrugs the car off
    for (const v of G.cars) {
      if (v.held || Math.abs(v.vf) < 7) continue;
      for (const i of G.world.itemsNear(v.edge.id, v.s - 1.2, v.s + 1.7, ['post'])) {
        if (Math.abs(i.lat - v.lat) > 1.12 || !i.inst) continue;
        if (i.type === 'beam') {
          this.snap(i, V(v.vel.x * 0.45, 2.5, v.vel.z * 0.45));
          for (const b of G.world.itemsNear(v.edge.id, i.s - 0.1, i.s + 0.1, ['brace', 'cap'])) if (b.frame === i.frame) { if (b.role === 'cap') this.after(0.35, () => this.snap(b, V(0, -1, 0))); else this.snap(b, V(v.vel.x * 0.2, 1, v.vel.z * 0.2)); }
          v.vel.multiplyScalar(0.94); if (v === P) { G.shake(0.35); G.hurt(P, 2, 'Hit a timber'); } const q = v.pos; this.after(0.4, () => G.fx.emit('dust', q.x, q.y + 4, q.z, { n: 5, v: [0, -3, 0], size: 0.7, life: 1.6, jitter: 1.5 }));
        } else { const a = edgeAt(v.edge, v.s), k = Math.sign(i.lat); v.pos.x += Math.cos(a.h) * k * 0.3; v.pos.z -= Math.sin(a.h) * k * 0.3; if (v === P && G.time > this.clang) { this.clang = G.time + 0.5; G.sound.play('clang'); G.impactFx(P, 0.25); G.hurt(P, 2, 'Hit a steel rib'); } }
      }
    }
    // heavy debris against vehicles, and the avoid list for rivals
    this.avoid.length = 0;
    for (const b of G.phys.bodies) {
      if (b.mass < 60) continue;
      const t = b.rb.translation();
      if (b.kind === 'rock' && b.r > 0.5) this.avoid.push({ x: t.x, y: t.y, z: t.z, r: b.r });
      for (const v of G.cars) {
        if (v.held) continue;
        const dx = v.pos.x - t.x, dz = v.pos.z - t.z, dy = v.pos.y + 0.9 - t.y, R = b.r + (b.kind === 'rock' ? 1.05 : 0.7), dh = Math.hypot(dx, dz);
        if (dh > R || Math.abs(dy) > b.r + 1) continue;
        const lv = b.rb.linvel(), nx = dx / (dh + 0.01), nz = dz / (dh + 0.01), vn = (v.vel.x - lv.x) * nx + (v.vel.z - lv.z) * nz, w = clamp(b.mass / 700, 0.08, 1);
        const over = dy < -b.r * 0.2 && lv.y < -3; // rock landing on the roof
        if (G.phys.time > b.hitCd) {
          if (over) { b.hitCd = G.phys.time + 0.5; G.hurt(v, clamp(-lv.y * w * 1.1, 1, 16), 'Falling rock'); v.vel.multiplyScalar(0.86); G.impactFx(v, 0.7); }
          else if (vn < -4) { b.hitCd = G.phys.time + 0.4; G.hurt(v, clamp(-vn * w * 0.55, 0, 20), 'Hit debris'); G.impactFx(v, clamp(-vn / 30, 0.2, 1)); if (v.ai) v.ai.stun = Math.max(v.ai.stun, w); }
        }
        const push = (R - dh) * w; v.pos.x += nx * push * 0.5; v.pos.z += nz * push * 0.5;
        if (vn < 0) { v.vel.x -= nx * vn * w * 0.55; v.vel.z -= nz * vn * w * 0.55; b.rb.applyImpulse({ x: nx * vn * b.mass * 0.4, y: -vn * b.mass * 0.12, z: nz * vn * b.mass * 0.4 }, true); }
      }
    }
    // fixed heavy props
    for (const lb of G.world.blocks) {
      if (lb.b.d0 > P.dist + 70 || lb.b.d1 < P.dist - 70) continue;
      for (const i of lb.items) {
        if (i.gone || i.solid <= 0) continue;
        const x = i.m.elements[12], y = i.m.elements[13], z = i.m.elements[14];
        if (Math.abs(x - P.pos.x) > 70 || Math.abs(z - P.pos.z) > 70) continue;
        if (Math.hypot(x - P.pos.x, z - P.pos.z) < 60) this.avoid.push({ x, y, z, r: i.solid * 0.7 });
        for (const v of G.cars) { const dx = v.pos.x - x, dz = v.pos.z - z, d = Math.hypot(dx, dz), R = i.solid + 0.95; if (d < R && Math.abs(v.pos.y - y) < 4 && !v.held) { const nx = dx / (d + 0.01), nz = dz / (d + 0.01), vn = v.vel.x * nx + v.vel.z * nz; v.pos.x += nx * (R - d); v.pos.z += nz * (R - d); if (Math.abs(v.vf) < 9 && v.edge.id === i.edge) { const a = edgeAt(v.edge, v.s), k = Math.sign(i.lat) * 4.5 * dt; v.pos.x += Math.cos(a.h) * k; v.pos.z -= Math.sin(a.h) * k; } if (vn < 0) { v.vel.x -= nx * vn * 1.25; v.vel.z -= nz * vn * 1.25; if (vn < -5) { G.hurt(v, clamp(-vn * 0.4, 0, 14), 'Hit machinery'); G.impactFx(v, clamp(-vn / 30, 0.2, 1)); G.sound.play('clang', d); } } } }
      }
    }
    for (const m of this.movers) if (!m.train) for (const c of m.cars) if (c.len) this.avoid.push({ x: c.p.x, y: c.p.y, z: c.p.z, r: 1.3 });

    const a = this.action(); this.prompt = a ? (a.kind === 'support' ? 'PULL SUPPORT' : a.kind === 'unseal' ? 'BLAST SHORTCUT' : 'DETONATE') : '';
    this.ambT -= dt;
    if (this.ambT <= 0) { this.ambT = 2.5 + Math.random() * 5; for (const l of G.world.lamps) if (l.flick > 0.4 && !l.burst && Math.hypot(l.x - P.pos.x, l.z - P.pos.z) < 30) { G.sound.play('buzz', 20); break; } G.sound.play(Math.random() < 0.5 ? 'drip' : Math.random() < 0.5 ? 'creak' : 'rumble', 45); if (Math.random() < 0.5) { const e = P.edge, s = P.s + 20 + Math.random() * 30; if (s < e.len) { const q = edgeAt(e, s), p = this.at(e, s, (Math.random() - 0.5) * q.hw, q.ht * 0.95); G.fx.emit('dust', p.x, p.y, p.z, { n: 3, v: [0, -2, 0], size: 0.3, life: 1.6 }); G.fx.emit('chip', p.x, p.y, p.z, { n: 6, v: [0, -1, 0], spread: 0.5, life: 1.3 }); } } }
    void smooth; void project;
  }
  reset() { for (const s of this.spiders) s.dispose(); }
  isTarget(v: Vehicle) { return this.spiders.some((s) => s.prey === v); }
}
