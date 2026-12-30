/**
 * Draws the geology: instanced low-poly blocks (arches, hoodoos, bridges, portals, talus and
 * live rockfall), tunnel vaults and the crossover rock bridge.
 */
import * as THREE from "three";
import { Rng, smooth } from "../specimens/core/util";
import { patch } from "../specimens/render/shared";
import type { Rock } from "./geology";
import { DECK_END, DECK_HW, DECK_SPAN, SEC, type World } from "./world";

const MAX_STATIC = 9000;
const MAX_LIVE = 2400;

/** Faceted boulder with position-keyed jitter so shared corners stay welded. */
function boulder(seed: number) {
  const base = seed === 1 ? new THREE.DodecahedronGeometry(1.08, 0) : new THREE.IcosahedronGeometry(1.1, 0);
  const g = base.index ? base.toNonIndexed() : base;
  g.deleteAttribute("uv");
  const p = g.attributes.position as THREE.BufferAttribute;
  const seen = new Map<string, number>();
  const r = new Rng("rock" + seed);
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(2)},${p.getY(i).toFixed(2)},${p.getZ(i).toFixed(2)}`;
    let k = seen.get(key);
    if (k === undefined) seen.set(key, (k = r.range(0.72, 1.22)));
    // squared-off blocks: sandstone breaks along its beds
    p.setXYZ(i, THREE.MathUtils.clamp(p.getX(i) * k * 1.15, -1, 1), THREE.MathUtils.clamp(p.getY(i) * k, -0.85, 0.85), THREE.MathUtils.clamp(p.getZ(i) * k * 1.15, -1, 1));
  }
  g.computeVertexNormals();
  return g;
}

const hash = (a: number, b: number) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export class GeoView {
  readonly group = new THREE.Group();
  private fixed: THREE.InstancedMesh[] = [];
  private live: THREE.InstancedMesh[] = [];
  private tones: THREE.Color[];
  private d = new THREE.Object3D();
  private c = new THREE.Color();
  private key = "";
  private sections = new Map<number, { group: THREE.Group; extra: Rock[] }>();
  private vaultMat: THREE.Material;
  private crystalMat: THREE.Material;
  private geos = [boulder(0), boulder(1), boulder(2)];
  private crystalGeo = new THREE.OctahedronGeometry(0.5, 0).scale(0.7, 1.7, 0.7);

  constructor(private world: World) {
    const def = world.def;
    const forest = world.biome === "forest";
    this.tones = [
      new THREE.Color(def.wall).multiplyScalar(1.08),
      new THREE.Color(def.wallB),
      forest ? new THREE.Color(0x3d4a2c) : new THREE.Color(def.wall).multiplyScalar(0.66),
    ];
    const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.97, metalness: 0 }), { key: "geo" });
    this.vaultMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.97, side: THREE.DoubleSide }), { key: "vault" });
    this.crystalMat = new THREE.MeshBasicMaterial({ color: world.biome === "forest" ? 0x9fe8a0 : 0xffc36b });
    for (const [list, max] of [[this.fixed, MAX_STATIC], [this.live, MAX_LIVE]] as const)
      for (const g of this.geos) {
        const m = new THREE.InstancedMesh(g, mat, max);
        m.setColorAt(0, this.tones[0]);
        m.count = 0;
        m.frustumCulled = false;
        m.castShadow = m.receiveShadow = true;
        list.push(m);
        this.group.add(m);
      }
  }

  private put(meshes: THREE.InstancedMesh[], r: Rock, n: number[]) {
    const m = meshes[r.geo];
    const i = n[r.geo];
    if (i >= m.instanceMatrix.count) return;
    this.d.position.set(r.x, r.y, r.z);
    this.d.rotation.set(r.rx, r.ry, r.rz);
    this.d.scale.set(r.sx, r.sy, r.sz);
    this.d.updateMatrix();
    m.setMatrixAt(i, this.d.matrix);
    this.c.copy(this.tones[r.tone]).multiplyScalar(0.88 + hash(r.sx * 13, r.ry) * 0.24);
    m.setColorAt(i, this.c);
    n[r.geo] = i + 1;
  }
  private commit(meshes: THREE.InstancedMesh[], n: number[]) {
    meshes.forEach((m, i) => {
      m.count = n[i];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
  }

  private mesh(pos: number[], col: number[]) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, this.vaultMat);
    m.castShadow = m.receiveShadow = true;
    return m;
  }

  private buildSection(id: number) {
    const w = this.world;
    const s = w.section(id);
    const group = new THREE.Group();
    const extra: Rock[] = [];
    const r = new Rng(`${w.seed}/view/${id}`);
    const rock = (x: number, y: number, z: number, sx: number, sy: number, sz: number, tone = 0, tilt = 0.25): Rock => ({ x, y, z, sx, sy, sz, rx: r.range(-tilt, tilt), ry: r.range(0, 6.28), rz: r.range(-tilt, tilt), geo: r.int(0, 2), tone });
    let pos: number[] = [],
      col: number[] = [];
    const quad = (a: number[], b: number[], c: number[], d: number[], tone: number, shade = 1) => {
      this.c.copy(this.tones[tone]).multiplyScalar(shade * (0.86 + hash(a[0] + c[1], a[2] + b[0]) * 0.28));
      for (const p of [a, b, c, a, c, d]) {
        pos.push(p[0], p[1], p[2]);
        col.push(this.c.r, this.c.g, this.c.b);
      }
    };

    if (s.tunnel) {
      const { path, z0, z1 } = s.tunnel;
      const SEG = 14;
      const height = w.biome === "forest" ? 16 : 20;
      const ring = (z: number, outer: boolean) => {
        const l = w.lane_(z, path);
        const x0 = w.cx(z) + l.c,
          floor = w.floor(x0, z);
        const out: number[][] = [];
        for (let i = 0; i <= SEG; i++) {
          const a = (i / SEG) * Math.PI;
          const sn = Math.max(0, Math.sin(a));
          const j = hash(i * 3.1 + (outer ? 40 : 0), Math.round(z) * 0.77) - 0.5;
          const rx = l.hw + (outer ? 8.5 : 3.8) + j * 1.6;
          const y = outer ? floor - 1 + height * Math.pow(sn, 0.3) + j * 3 : floor - 1 + 12 * Math.pow(sn, 0.55) + j * 1.1;
          out.push([x0 + rx * Math.cos(a), y, z + (hash(z, i) - 0.5) * 1.4]);
        }
        return out;
      };
      const n = Math.ceil((z1 - z0) / 4.5);
      let pi = ring(z0, false),
        po = ring(z0, true);
      for (const [a, b] of [[pi, po]]) for (let i = 0; i < SEG; i++) quad(a[i], b[i], b[i + 1], a[i + 1], i % 3 === 0 ? 1 : 0, 0.95);
      for (let k = 1; k <= n; k++) {
        const z = z0 + ((z1 - z0) * k) / n;
        const ci = ring(z, false),
          co = ring(z, true);
        for (let i = 0; i < SEG; i++) {
          quad(pi[i], ci[i], ci[i + 1], pi[i + 1], (i + (k >> 1)) % 4 === 0 ? 1 : 0, 1.15);
          quad(po[i], po[i + 1], co[i + 1], co[i], i > 4 && i < 9 ? 2 : i & 1);
        }
        pi = ci;
        po = co;
      }
      for (let i = 0; i < SEG; i++) quad(pi[i], pi[i + 1], po[i + 1], po[i], i % 3 === 0 ? 1 : 0, 0.95);
      group.add(this.mesh(pos, col));
      // loose blocks on top so the massif reads as stacked rock
      for (let z = z0 + 4; z < z1 - 3; z += 3.2) {
        const l = w.lane_(z, path);
        const x0 = w.cx(z) + l.c;
        const q = r.range(1.4, 3.4);
        extra.push(rock(x0 + r.range(-l.hw - 4, l.hw + 4), w.floor(x0, z) + height - 1, z, q, q * 0.7, q, r.int(0, 2), 0.45));
      }
      // crystals light the walls
      for (let z = z0 + 8, k = 0; z < z1 - 4; z += 9, k++) {
        const l = w.lane_(z, path);
        const side = k & 1 ? 1 : -1;
        const x = w.cx(z) + l.c + side * (l.hw + 1.6);
        for (let j = 0; j < 3; j++) {
          const m = new THREE.Mesh(this.crystalGeo, this.crystalMat);
          m.position.set(x + r.range(-0.3, 0.3), w.floor(x, z) + 2.4 + r.range(-0.6, 1.4), z + r.range(-1, 1));
          m.rotation.set(r.range(-0.6, 0.6), r.range(0, 6), side * r.range(0.2, 0.9));
          m.scale.setScalar(r.range(0.6, 1.3));
          group.add(m);
        }
      }
    }

    if (!Number.isNaN(s.zm)) {
      pos = [];
      col = [];
      const at = (z: number) => {
        const x = w.cx(z) + w.lane_(z, 0).c;
        const dz = Math.abs(z - s.zm);
        const floor = w.floor(x, z);
        const top = floor + 9 * smooth(DECK_END, DECK_SPAN, dz) + 0.04;
        const under = dz > DECK_SPAN ? floor - 1 : top - 1.4 - 1.6 * Math.pow(dz / DECK_SPAN, 6);
        return { x, z, top, under, dz };
      };
      let p = at(s.zm - DECK_END);
      for (let z = s.zm - DECK_END + 2; z <= s.zm + DECK_END; z += 2) {
        const q = at(z);
        // paving slabs
        for (let k = 0; k < 6; k++) {
          const u0 = -DECK_HW + (k * DECK_HW) / 3,
            u1 = u0 + DECK_HW / 3;
          quad([p.x + u0, p.top, p.z], [q.x + u0, q.top, q.z], [q.x + u1, q.top, q.z], [p.x + u1, p.top, p.z], hash(k * 7.3, Math.floor(z / 6) + k) > 0.86 ? 0 : 1, 0.98 + 0.1 * hash(k, Math.floor(z / 4)));
        }
        for (const side of [-1, 1]) {
          const e = side * DECK_HW;
          quad([p.x + e, p.top, p.z], [p.x + e, p.under, p.z], [q.x + e, q.under, q.z], [q.x + e, q.top, q.z], Math.floor(z / 6) & 1, 0.9);
        }
        quad([p.x - DECK_HW, p.under, p.z], [p.x + DECK_HW, p.under, p.z], [q.x + DECK_HW, q.under, q.z], [q.x - DECK_HW, q.under, q.z], 0, 0.75);
        p = q;
      }
      // end faces of the two ramps under the span
      for (const dz of [-DECK_SPAN, DECK_SPAN]) {
        const q = at(s.zm + dz + Math.sign(dz) * 0.1);
        const floor = w.floor(q.x, q.z) - 1;
        quad([q.x - DECK_HW, q.top - 0.05, q.z], [q.x - DECK_HW, floor, q.z], [q.x + DECK_HW, floor, q.z], [q.x + DECK_HW, q.top - 0.05, q.z], 0, 0.85);
      }
      group.add(this.mesh(pos, col));
      // parapet stones, voussoirs under the span, and rough blocks facing the ramps
      for (let dz = -DECK_END + 14; dz <= DECK_END - 14; dz += 3.4) {
        const q = at(s.zm + dz);
        for (const side of [-1, 1]) {
          extra.push(rock(q.x + side * (DECK_HW + 0.1), q.top + 0.45, q.z, 0.7, 0.75, 1.15, r.chance(0.3) ? 2 : 1, 0.15));
          if (Math.abs(dz) < DECK_SPAN) {
            extra.push(rock(q.x + side * (DECK_HW - 0.2), q.under + 0.1, q.z, 1.2, 1, 1.9, r.int(0, 1), 0.2));
          } else {
            for (let y = w.floor(q.x, q.z) + 0.6; y < q.top - 1; y += 2.3) extra.push(rock(q.x + side * (DECK_HW + 0.4), y, q.z + r.range(-0.8, 0.8), 1.1, 1.35, 1.9, r.int(0, 1), 0.25));
          }
        }
      }
      // piers
      for (const dz of [-DECK_SPAN - 1, DECK_SPAN + 1]) {
        const q = at(s.zm + dz);
        for (const u of [-1, -0.45, 0.45, 1])
          for (let y = w.floor(q.x, q.z) + 1; y < q.top - 1.5; y += 2.1) extra.push(rock(q.x + u * DECK_HW, y, q.z, 2, 1.45, 1.8, Math.floor(y / 2) & 1, 0.2));
      }
    }
    this.group.add(group);
    return { group, extra };
  }

  private drop(id: number) {
    const v = this.sections.get(id)!;
    this.group.remove(v.group);
    v.group.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry !== this.crystalGeo) o.geometry.dispose();
    });
    this.sections.delete(id);
  }

  update(focusZ: number) {
    const geo = this.world.geo;
    const key = `${Math.floor(focusZ / 40)}:${geo.version}`;
    if (key !== this.key) {
      this.key = key;
      const lo = Math.floor((focusZ - 120) / SEC),
        hi = Math.floor((focusZ + 460) / SEC);
      for (const id of [...this.sections.keys()]) if (id < lo || id > hi) this.drop(id);
      const n = [0, 0, 0];
      for (let id = lo; id <= hi; id++) {
        if (id < 0) continue;
        let v = this.sections.get(id);
        if (!v) this.sections.set(id, (v = this.buildSection(id)));
        for (const s of geo.section(id)) for (const r of s.rocks) if (r.z > focusZ - 130 && r.z < focusZ + 450) this.put(this.fixed, r, n);
        for (const r of v.extra) if (r.z > focusZ - 130 && r.z < focusZ + 450) this.put(this.fixed, r, n);
      }
      this.commit(this.fixed, n);
    }
    const n = [0, 0, 0];
    for (const f of geo.falling) if (f.delay <= 0 || f.y > -100) this.put(this.live, f, n);
    for (const f of geo.rubble) this.put(this.live, f, n);
    this.commit(this.live, n);
  }

  dispose() {
    for (const id of [...this.sections.keys()]) this.drop(id);
    for (const g of this.geos) g.dispose();
    this.crystalGeo.dispose();
    (this.fixed[0].material as THREE.Material).dispose();
    this.vaultMat.dispose();
    this.crystalMat.dispose();
    for (const m of [...this.fixed, ...this.live]) m.dispose();
  }
}
