// Streams the mine around the player: carving, meshing (in workers), dressing, lights, and all spatial queries.
import * as THREE from 'three';
import MesherWorker from './mesher.worker?worker&inline';
import { clamp, damp, noise3 } from './rng';
import { CHS, evalSDF, LMP, meshChunk, N, PIL, SEG, SPH, type MeshJob, type MeshOut, type Prims } from './sdf';
import { LAVA, PIT, THEMES } from './themes';
import { decorate, type Deco, type Hazard, type Item, type Lamp } from './decorate';
import { Track, type Block, type Edge, type Sample } from './track';
import { makeLiquidMaterial, makeRockMaterial, shared } from './materials';
import { mat, PropPool, type Inst } from './props';

interface ChunkRec { key: string; cx: number; cy: number; cz: number; d0: number; d1: number; state: 0 | 1 | 2; mesh: THREE.Mesh | null; geo: MeshOut | null; ver: number; job: number; sent: number; top: number }
export interface LiveItem extends Item { inst: Inst | null; gone: boolean; spin?: number }
export interface LiveBlock { b: Block; deco: Deco; items: LiveItem[]; cursor: number; placed: boolean; meshes: THREE.Object3D[]; byEdge: Map<number, LiveItem[]> }
interface LampRT extends Lamp { on: number; burst: boolean; lb: LiveBlock; li?: LiveItem }

export interface Ground { y: number; road: boolean; edge: Edge | null; i: number; t: number; lat: number; hw: number }
const key3 = (x: number, y: number, z: number) => `${x},${y},${z}`;

export class World {
  track: Track;
  scene: THREE.Scene;
  pool: PropPool;
  rockMat: THREE.MeshStandardMaterial;
  waterMat: THREE.MeshStandardMaterial;
  lavaMat: THREE.MeshStandardMaterial;
  shaftMat: THREE.ShaderMaterial;
  blocks: LiveBlock[] = [];
  chunks = new Map<string, ChunkRec>();
  hazards: Hazard[] = [];
  lamps: LampRT[] = [];
  lights: { l: THREE.PointLight; lamp: LampRT | null; k: number }[] = [];
  view = 250;
  pending = 0;
  spheres: number[] = [];
  onChunk?: (c: ChunkRec) => void;
  private nextBlockI = 0;
  private segCells = new Map<string, { e: Edge; a: number }[]>();
  private fine = new Map<string, { e: Edge; i: number }[]>();
  private prims = new Map<string, Prims>();
  private workers: { w: Worker; busy: number }[] = [];
  private jobs = new Map<number, ChunkRec>();
  private jobId = 1;
  private group = new THREE.Group();
  private gr: Ground = { y: 0, road: false, edge: null, i: 0, t: 0, lat: 0, hw: 0 };

  constructor(scene: THREE.Scene, pool: PropPool, seed: number, nLights: number, view: number) {
    this.scene = scene;
    this.pool = pool;
    this.view = view;
    this.track = new Track(seed);
    this.rockMat = makeRockMaterial();
    this.waterMat = makeLiquidMaterial(false);
    this.lavaMat = makeLiquidMaterial(true);
    this.shaftMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uTime: shared.uTime },
      vertexShader: 'varying vec3 vP; varying vec3 vN; varying vec3 vV; varying vec2 vU; attribute vec3 color; varying vec3 vC; void main(){ vU=uv; vC=color; vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; vN=normalize(mat3(modelMatrix)*normal); vV=normalize(cameraPosition-w.xyz); gl_Position=projectionMatrix*viewMatrix*w; }',
      fragmentShader: `varying vec3 vP; varying vec3 vN; varying vec3 vV; varying vec2 vU; varying vec3 vC; uniform float uTime;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);} float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
void main(){ float e=pow(abs(dot(normalize(vN.xz+1e-4),normalize(vV.xz+1e-4))),1.6); float d=.55+.45*n(vec2(vP.x*1.3+vP.z*.9+uTime*.12,vP.y*.13-uTime*.1)); gl_FragColor=vec4(vC*e*d*smoothstep(0.,.25,vU.y)*.13,1.); }`,
    });
    for (let i = 0; i < nLights; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 30, 1.7);
      scene.add(l);
      this.lights.push({ l, lamp: null, k: 0 });
    }
    scene.add(this.group);
    try {
      for (let i = 0; i < Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 4) - 1)); i++) {
        const w = new MesherWorker();
        const rec = { w, busy: 0 };
        w.onmessage = (e: MessageEvent<MeshOut>) => { rec.busy--; this.done(e.data); };
        w.onerror = () => { this.workers = this.workers.filter((q) => q !== rec); for (const c of this.jobs.values()) c.state = 0; this.jobs.clear(); };
        this.workers.push(rec);
      }
    } catch { this.workers = []; }
  }

  dispose() { for (const w of this.workers) w.w.terminate(); }

  // ------------------------------------------------------------------ registration
  private register(b: Block) {
    const rt = this.track;
    for (const id of b.edges) {
      const e = rt.edges.get(id)!;
      for (let i = 0; i < e.S.length; i++) {
        const s = e.S[i];
        if (i % 2 === 0 && i < e.S.length - 1) {
          const k = `${Math.floor(s.x / 20)},${Math.floor(s.z / 20)}`;
          let a = this.segCells.get(k); if (!a) this.segCells.set(k, (a = [])); a.push({ e, a: i });
        }
        if (i < e.S.length - 1) {
          const k = `${Math.floor(s.x / 16)},${Math.floor(s.z / 16)}`;
          let a = this.fine.get(k); if (!a) this.fine.set(k, (a = [])); a.push({ e, i });
        }
      }
      if (e.sealed) for (const p of e.plugs) this.spheres.push(p[0], p[1], p[2], p[3], 1);
    }
    this.prims.clear();
    // chunks this block needs
    const want = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, d: number, top: number) => {
      for (let i = Math.floor(x0 / N); i <= Math.floor(x1 / N); i++) for (let j = Math.floor(y0 / N); j <= Math.floor(y1 / N); j++) for (let k = Math.floor(z0 / N); k <= Math.floor(z1 / N); k++) {
        const key = key3(i, j, k), c = this.chunks.get(key);
        if (c) { c.d0 = Math.min(c.d0, d); c.d1 = Math.max(c.d1, d); if (c.state === 2) c.state = 0; c.ver++; c.top = Math.min(c.top, top); }
        else this.chunks.set(key, { key, cx: i, cy: j, cz: k, d0: d, d1: d, state: 0, mesh: null, geo: null, ver: 0, job: 0, sent: 0, top });
      }
    };
    for (const id of b.edges) for (const s of rt.edges.get(id)!.S) { const m = s.hw + 3.5; want(s.x - m, s.x + m, s.y - 2, s.y + s.ht + 3.5, s.z - m, s.z + m, s.dist, 1e9); }
    for (const c of b.chambers) {
      const R = Math.max(c.sx, c.sz) * (c.type2 >= 0 ? 1.45 : c.type === 14 ? 1.42 : 1.2) + 4, mid = (b.d0 + b.d1) / 2;
      const top = c.type === 14 ? c.y + 46 : 1e9;
      for (let x = c.x - R; x < c.x + R; x += N) for (let z = c.z - R; z < c.z + R; z += N) {
        const w = (x - c.x) * Math.sin(c.h) + (z - c.z) * Math.cos(c.h);
        want(x, x + 0.1, c.y - c.drop - 4, c.y + (c.type === 14 ? 46 : c.sy + 4), z, z + 0.1, mid + clamp(w, -c.sz, c.sz) * 0.8 - 12, top);
      }
    }
  }

  private gather(cx: number, cy: number, cz: number): Prims {
    const k = key3(cx, cy, cz);
    let p = this.prims.get(k);
    if (p) return p;
    const M = 15, x0 = cx * N - M, x1 = cx * N + N + M, y0 = cy * N - 30, y1 = cy * N + N + 12, z0 = cz * N - M, z1 = cz * N + N + M;
    const segs: number[] = [];
    for (let i = Math.floor((x0 - 5) / 20); i <= Math.floor((x1 + 5) / 20); i++) for (let j = Math.floor((z0 - 5) / 20); j <= Math.floor((z1 + 5) / 20); j++) {
      const a = this.segCells.get(`${i},${j}`);
      if (a) for (const q of a) {
        const S = q.e.S, s = S[q.a], n = S[Math.min(q.a + 2, S.length - 1)];
        if (Math.max(s.x, n.x) + 8 < x0 || Math.min(s.x, n.x) - 8 > x1 || Math.max(s.z, n.z) + 8 < z0 || Math.min(s.z, n.z) - 8 > z1 || Math.max(s.y, n.y) < y0 || Math.min(s.y, n.y) > y1) continue;
        segs.push(s.x, s.y, s.z, s.hw, s.ht, n.x, n.y, n.z, n.hw, n.ht, s.arch, s.rough, s.thA, s.thB, s.mix, n.mix, s.sup, q.e.id);
      }
    }
    const chs: number[] = [], pils: number[] = [], sph: number[] = [];
    for (const lb of this.blocks) for (const c of lb.b.chambers) {
      const R = Math.max(c.sx, c.sz) * 1.7 + 10;
      if (c.x + R < x0 || c.x - R > x1 || c.z + R < z0 || c.z - R > z1 || c.y - c.drop - 12 > y1 || c.y + c.sy + 40 < y0) continue;
      chs.push(c.type, c.x, c.y, c.z, Math.cos(c.h), Math.sin(c.h), c.sx, c.sy, c.sz, c.drop, c.theme, c.rough, c.p0, c.p1, c.type2, c.ou, c.ow, c.sc2, c.deep ? 1 : 0, c.id);
      for (const q of c.pils) if (q.x > x0 - 8 && q.x < x1 + 8 && q.z > z0 - 8 && q.z < z1 + 8) pils.push(q.x, q.z, q.rb, q.rw, q.wy, q.ht, c.id);
    }
    for (let i = 0; i < this.spheres.length; i += SPH) { const r = this.spheres[i + 3] + 6; if (this.spheres[i] + r > x0 && this.spheres[i] - r < x1 && this.spheres[i + 2] + r > z0 && this.spheres[i + 2] - r < z1 && Math.abs(this.spheres[i + 1] - cy * N - 10) < r + 30) for (let q = 0; q < SPH; q++) sph.push(this.spheres[i + q]); }
    p = { segs: new Float32Array(segs), chs: new Float32Array(chs), pils: new Float32Array(pils), sph: new Float32Array(sph) };
    if (this.prims.size > 900) this.prims.clear();
    this.prims.set(k, p);
    void SEG; void CHS; void PIL;
    return p;
  }

  /** signed distance to rock. negative in open air */
  sdf(x: number, y: number, z: number, detail = true): number {
    return evalSDF(this.gather(Math.floor(x / N), Math.floor(y / N), Math.floor(z / N)), x, y, z, detail);
  }
  grad(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const e = 0.35;
    out.set(this.sdf(x + e, y, z) - this.sdf(x - e, y, z), this.sdf(x, y + e, z) - this.sdf(x, y - e, z), this.sdf(x, y, z + e) - this.sdf(x, y, z - e));
    return out.multiplyScalar(-1).normalize();
  }
  /** march up/down from open air until rock */
  probe = (x: number, y: number, z: number, dir: 1 | -1, max: number): number => {
    let t = 0;
    for (let i = 0; i < 70; i++) {
      const d = -this.sdf(x, y + dir * t, z);
      if (d < 0.06) break;
      t += Math.max(0.12, d * 0.8);
      if (t > max) { t = max; break; }
    }
    return y + dir * t;
  };

  /** what would a wheel at x,z (body height y) stand on */
  ground(x: number, y: number, z: number): Ground {
    const g = this.gr;
    g.road = false; g.edge = null; g.y = -1e9;
    let bestLat = 1e9;
    const ci = Math.floor(x / 16), cj = Math.floor(z / 16);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const c = this.fine.get(`${ci + a},${cj + b}`);
      if (!c) continue;
      for (const q of c) {
        const A = q.e.S[q.i], B = q.e.S[q.i + 1];
        const dx = B.x - A.x, dz = B.z - A.z, px = x - A.x, pz = z - A.z, L2 = dx * dx + dz * dz;
        const t = (px * dx + pz * dz) / L2;
        if (t < -0.3 || t > 1.3) continue;
        const tt = clamp(t, 0, 1), L = Math.sqrt(L2), lat = (-px * dz + pz * dx) / L;
        const hw = A.hw + (B.hw - A.hw) * tt, ry = A.y + (B.y - A.y) * tt;
        if (Math.abs(lat) > hw + 0.7 || ry > y + 2.2 || ry < y - 5) continue;
        if (q.e.brokenTo > 0 && A.s >= q.e.brokenFrom && A.s <= q.e.brokenTo) continue;
        const score = Math.abs(lat) + Math.abs(ry - y) * 2;
        if (score < bestLat) { bestLat = score; g.road = true; g.edge = q.e; g.i = q.i; g.t = tt; g.lat = lat; g.hw = hw; g.y = ry; }
      }
    }
    if (g.road) return g;
    // starting inside rock: hold level and let the wall push us out, never ride up through it
    g.y = this.sdf(x, y + 1.3, z) > 0 ? y - 0.01 : this.probe(x, y + 1.3, z, -1, 46);
    return g;
  }

  // ------------------------------------------------------------------ carving at runtime
  /** solid > 0 plugs the tunnel with rock, otherwise blasts a hole. Affected chunks are re-meshed. */
  carve(x: number, y: number, z: number, r: number, solid: boolean) {
    this.spheres.push(x, y, z, r, solid ? 1 : -1);
    this.touch(x, y, z, r);
  }
  removePlug(p: [number, number, number, number]) {
    for (let i = 0; i < this.spheres.length; i += SPH) if (Math.hypot(this.spheres[i] - p[0], this.spheres[i + 1] - p[1], this.spheres[i + 2] - p[2]) < 0.5) { this.spheres.splice(i, SPH); break; }
    this.touch(p[0], p[1], p[2], p[3]);
  }
  private touch(x: number, y: number, z: number, r: number) {
    this.prims.clear();
    const m = r + 4;
    for (const c of this.chunks.values()) {
      if (c.cx * N - m < x && c.cx * N + N + m > x && c.cy * N - m < y && c.cy * N + N + m > y && c.cz * N - m < z && c.cz * N + N + m > z) { c.ver++; if (c.state === 2) { c.state = 0; this.dispatch(c); } }
    }
  }

  // ------------------------------------------------------------------ meshing
  private job(c: ChunkRec): MeshJob {
    const P = this.gather(c.cx, c.cy, c.cz), L: number[] = [];
    const x = c.cx * N + N / 2, y = c.cy * N + N / 2, z = c.cz * N + N / 2;
    for (const l of this.lamps) if (!l.burst && Math.abs(l.x - x) < l.R + 10 && Math.abs(l.y - y) < l.R + 10 && Math.abs(l.z - z) < l.R + 10) { const k = Math.min(1.3, 0.42 * Math.sqrt(l.I)); L.push(l.x, l.y, l.z, l.c[0] * k, l.c[1] * k, l.c[2] * k, l.R); }
    void LMP;
    return { id: this.jobId++, cx: c.cx, cy: c.cy, cz: c.cz, segs: P.segs.slice(), chs: P.chs.slice(), pils: P.pils.slice(), sph: P.sph.slice(), lamps: new Float32Array(L), top: c.top };
  }
  private dispatch(c: ChunkRec) {
    const j = this.job(c);
    c.state = 1; c.job = j.id; c.sent = c.ver;
    this.jobs.set(j.id, c);
    if (this.workers.length) {
      const w = this.workers.reduce((a, b) => (a.busy <= b.busy ? a : b));
      w.busy++; w.w.postMessage(j);
    } else this.done(meshChunk(j));
  }
  private done(o: MeshOut) {
    const c = this.jobs.get(o.id);
    this.jobs.delete(o.id);
    if (!c || c.job !== o.id || !this.chunks.has(c.key)) return;
    c.state = c.ver === c.sent ? 2 : 0; // changed while it was being cut: go round again
    if (c.mesh) { this.group.remove(c.mesh); c.mesh.geometry.dispose(); c.mesh = null; }
    c.geo = o.idx.length ? o : null;
    if (c.geo) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(o.pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(o.nor, 3));
      g.setAttribute('aCol', new THREE.BufferAttribute(o.col, 4, true));
      g.setAttribute('aMat', new THREE.BufferAttribute(o.mat, 4, true));
      g.setAttribute('aMat2', new THREE.BufferAttribute(o.mat2, 4, true));
      g.setAttribute('aGI', new THREE.BufferAttribute(o.gi, 4, true));
      g.setIndex(new THREE.BufferAttribute(o.idx, 1));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(N / 2, N / 2, N / 2), 19);
      const m = new THREE.Mesh(g, this.rockMat);
      m.position.set(c.cx * N, c.cy * N, c.cz * N);
      m.receiveShadow = m.castShadow = true;
      m.matrixAutoUpdate = false; m.updateMatrix(); m.updateMatrixWorld(true);
      c.mesh = m; this.group.add(m);
    }
    this.onChunk?.(c);
  }

  // ------------------------------------------------------------------ per frame
  update(dist: number, maxInflight = 8) {
    this.track.ensure(dist + this.view + 700);
    const T = this.track;
    // one block of generation per frame at most
    if (this.nextBlockI < T.blocks.length && T.blocks[this.nextBlockI].d0 < dist + this.view + 190) this.activate(T.blocks[this.nextBlockI++]);
    while (this.blocks.length && this.blocks[0].b.d1 < dist - 110) this.release(this.blocks.shift()!);

    let budget = 260;
    for (const lb of this.blocks) {
      if (lb.b.d0 > dist + this.view + 30) break;
      while (budget > 0 && lb.cursor < lb.items.length) {
        const it = lb.items[lb.cursor++];
        if (!it.gone) it.inst = this.pool.add(it.type, it.m, it.color);
        budget--;
      }
      if (!lb.placed) { lb.placed = true; for (const m of lb.meshes) this.scene.add(m); }
    }

    let inflight = this.jobs.size;
    this.pending = inflight;
    if (inflight < maxInflight || !this.workers.length) {
      const list: ChunkRec[] = [];
      for (const c of this.chunks.values()) {
        if (c.d1 < dist - 120) { if (c.mesh) { this.group.remove(c.mesh); c.mesh.geometry.dispose(); } this.chunks.delete(c.key); this.onChunk?.({ ...c, geo: null }); continue; }
        if (c.state === 0 && c.d0 < dist + this.view) list.push(c);
      }
      this.pending += list.length;
      list.sort((a, b) => a.d0 - b.d0);
      const max = this.workers.length ? maxInflight - inflight : 2;
      for (let i = 0; i < Math.min(list.length, max); i++) { this.dispatch(list[i]); inflight++; }
    }
  }

  private activate(b: Block) {
    const lb: LiveBlock = { b, deco: null as unknown as Deco, items: [], cursor: 0, placed: false, meshes: [], byEdge: new Map() };
    this.blocks.push(lb);
    this.register(b);
    const deco = (lb.deco = decorate(this.track, b, this.track.seed, this.probe));
    lb.items = deco.items.map((i) => ({ ...i, inst: null, gone: false }));
    const index = new Map<Item, LiveItem>();
    deco.items.forEach((o, i) => index.set(o, lb.items[i]));
    for (const i of lb.items) { let a = lb.byEdge.get(i.edge); if (!a) lb.byEdge.set(i.edge, (a = [])); a.push(i); }
    for (const l of deco.lamps) this.lamps.push({ ...l, on: 1, burst: false, lb, li: l.item ? index.get(l.item) : undefined });
    this.hazards.push(...deco.hazards);
    for (const l of deco.liquids) {
      const mt = l.kind === 'lava' ? this.lavaMat : this.waterMat;
      let g: THREE.BufferGeometry;
      if (l.disc) { g = new THREE.CircleGeometry(l.disc.r, 40); g.rotateX(-Math.PI / 2); g.translate(l.disc.x, l.disc.y, l.disc.z); }
      else {
        const p: number[] = [], n: number[] = [], ix: number[] = [];
        l.pts!.forEach((q, i) => { p.push(q.x + q.rx * q.w, q.y, q.z + q.rz * q.w, q.x - q.rx * q.w, q.y, q.z - q.rz * q.w); n.push(0, 1, 0, 0, 1, 0); if (i) { const k = i * 2; ix.push(k - 2, k, k - 1, k - 1, k, k + 1); } });
        g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setIndex(ix);
      }
      const m = new THREE.Mesh(g, mt); m.receiveShadow = true; lb.meshes.push(m);
    }
    for (const s of deco.shafts) {
      const g = new THREE.CylinderGeometry(s.r, s.r * 1.9, s.h, 28, 1, true); g.translate(0, -s.h / 2, 0);
      const c = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < c.length; i += 3) { c[i] = s.c[0]; c[i + 1] = s.c[1]; c[i + 2] = s.c[2]; }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      const m = new THREE.Mesh(g, this.shaftMat); m.position.set(s.x, s.y, s.z); m.rotation.set(0.1, 0, 0.14); m.renderOrder = 5; lb.meshes.push(m);
    }
  }

  private release(lb: LiveBlock) {
    for (const i of lb.items) if (i.inst) this.pool.remove(i.inst);
    for (const m of lb.meshes) { this.scene.remove(m); (m as THREE.Mesh).geometry?.dispose(); }
    for (const id of lb.b.edges) {
      const drop = (M: Map<string, { e: Edge }[]>) => { for (const [k, a] of M) { const f = a.filter((q) => q.e.id !== id); if (!f.length) M.delete(k); else if (f.length !== a.length) M.set(k, f as never); } };
      drop(this.segCells); drop(this.fine);
    }
    this.lamps = this.lamps.filter((l) => l.lb !== lb);
    for (const s of this.lights) if (s.lamp && s.lamp.lb === lb) s.lamp = null;
    const ids = new Set(lb.deco.hazards.map((h) => h.id));
    this.hazards = this.hazards.filter((h) => !ids.has(h.id));
    this.prims.clear();
  }

  itemsNear(edge: number, s0: number, s1: number, roles?: string[]): LiveItem[] {
    const out: LiveItem[] = [];
    for (const lb of this.blocks) { const a = lb.byEdge.get(edge); if (a) for (const i of a) if (!i.gone && i.s >= s0 && i.s <= s1 && (!roles || roles.includes(i.role))) out.push(i); }
    return out;
  }
  take(i: LiveItem) { if (i.inst) this.pool.remove(i.inst); i.inst = null; i.gone = true; }

  burstLamp(l: LampRT) { l.burst = true; l.on = 0; if (l.li?.inst) this.pool.color(l.li.inst, 0.02, 0.02, 0.02); }

  /** pooled real lights follow the lamps that matter most to the camera */
  updateLights(cam: THREE.Vector3, fwd: THREE.Vector3, dt: number, time: number, power: number) {
    const c: { l: LampRT; s: number }[] = [];
    for (const l of this.lamps) {
      if (l.burst) continue;
      const dx = l.x - cam.x, dy = l.y - cam.y, dz = l.z - cam.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > 135) continue;
      // failing lamps stutter on a fixed rhythm; emergency lamps pulse
      let on = 1;
      if (l.red) on = 0.3 + 0.7 * Math.pow(0.5 + 0.5 * Math.sin(time * (5.2 + l.ph * 0.01) + l.ph), 2);
      if (l.flick > 0) { const n = noise3(time * 9 + l.ph, l.ph, 0) + 0.6 * noise3(time * 27, l.ph, 3); if (n > 0.75 - l.flick * 0.75) on *= 0.08; }
      if (!l.red) on *= power;
      l.on = on;
      if (l.li?.inst && (l.red || l.flick > 0 || power < 1)) { const q = 0.06 + on; this.pool.color(l.li.inst, l.c[0] * q, l.c[1] * q, l.c[2] * q); }
      const f = (dx * fwd.x + dy * fwd.y + dz * fwd.z) / (d + 0.1);
      c.push({ l, s: d - 30 * f - l.I * 4 + (f < -0.3 ? 40 : 0) });
    }
    c.sort((a, b) => a.s - b.s);
    const want = new Set(c.slice(0, this.lights.length).map((q) => q.l));
    const used = new Set<LampRT>();
    for (const s of this.lights) {
      if (s.lamp && want.has(s.lamp)) { s.k = damp(s.k, 1, 7, dt); used.add(s.lamp); } else { s.k = damp(s.k, 0, 14, dt); if (s.k < 0.04) s.lamp = null; }
    }
    for (const s of this.lights) if (!s.lamp) for (const l of want) if (!used.has(l)) { s.lamp = l; s.k = 0.05; used.add(l); s.l.color.setRGB(l.c[0], l.c[1], l.c[2]); s.l.position.set(l.x, l.y - 0.3, l.z); s.l.distance = l.R * 1.9; break; }
    for (const s of this.lights) s.l.intensity = s.lamp ? s.k * s.lamp.on * s.lamp.I * 95 : 0;
  }

  spin(dt: number, dist: number) {
    for (const lb of this.blocks) {
      if (lb.b.d0 > dist + 160) break;
      for (const i of lb.items) if (i.type === 'blades' && i.inst) { i.m.multiply(mat(0, 0, 0, [0, 0, dt * 5])); this.pool.set(i.inst, i.m); }
    }
  }

  sampleTheme(s: Sample): { fog: [number, number, number]; fogD: number; amb: [number, number, number]; ambI: number; heat: number; lava: number; wet: number; pit: number } {
    const a = THEMES[s.thA], b = THEMES[s.thB], t = s.mix, L = (x: number, y: number) => x + (y - x) * t, L3 = (x: [number, number, number], y: [number, number, number]) => [L(x[0], y[0]), L(x[1], y[1]), L(x[2], y[2])] as [number, number, number];
    return { fog: L3(a.fog, b.fog), fogD: L(a.fogD, b.fogD), amb: L3(a.amb, b.amb), ambI: L(a.ambI, b.ambI), heat: L(a.heat, b.heat), lava: L(+(a.id === LAVA), +(b.id === LAVA)), wet: L(a.wet, b.wet), pit: L(+(a.id === PIT), +(b.id === PIT)) };
  }
}
export type { LampRT, ChunkRec };
