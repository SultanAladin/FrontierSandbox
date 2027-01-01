import * as THREE from "three";
import { clamp, damp, rand, smooth, V } from "./utils";

export interface TubeOpts {
  nodes?: number;
  rings?: number;
  radial?: number;
  radius: number;
  tip?: number;
  colors: string[];
  thorns?: number;
  thornSize?: number;
  ridge?: number;
  paddle?: number; // flattened glowing pad at the end
  material?: THREE.MeshStandardMaterial;
}

let thornGeo: THREE.BufferGeometry;
function getThornGeo() {
  if (!thornGeo) {
    thornGeo = new THREE.ConeGeometry(0.28, 1, 6, 4);
    thornGeo.translate(0, 0.5, 0);
    const p = thornGeo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + p.getY(i) * p.getY(i) * 0.55); // hooked
    thornGeo.computeVertexNormals();
  }
  return thornGeo;
}

const _t = V(), _n = V(), _b = V(), _d = V(), _p = V(), _s = V(), _x = V(), _y = V();
const _m = new THREE.Matrix4();

/** A living, deformable limb: spring-driven node chain skinned by a tube. */
export class Limb {
  group = new THREE.Group();
  mesh: THREE.Mesh;
  pos: THREE.Vector3[] = [];
  vel: THREE.Vector3[] = [];
  goal: THREE.Vector3[] = [];
  growth = 1;
  private rings: number;
  private radial: number;
  private o: TubeOpts;
  private centers: THREE.Vector3[];
  private normals: THREE.Vector3[];
  private tangents: THREE.Vector3[];
  private radii: number[] = [];
  private thorns?: THREE.InstancedMesh;
  private thornData: { u: number; a: number; s: number }[] = [];
  private initialised = false;

  constructor(o: TubeOpts) {
    this.o = o;
    const N = o.nodes ?? 24;
    this.rings = o.rings ?? 70;
    this.radial = o.radial ?? 10;
    for (let i = 0; i < N; i++) {
      this.pos.push(V());
      this.vel.push(V());
      this.goal.push(V());
    }
    this.centers = Array.from({ length: this.rings }, () => V());
    this.normals = Array.from({ length: this.rings }, () => V());
    this.tangents = Array.from({ length: this.rings }, () => V());

    const count = this.rings * (this.radial + 1);
    const geo = new THREE.BufferGeometry();
    const uv = new Float32Array(count * 2);
    const col = new Float32Array(count * 3);
    const idx: number[] = [];
    const stops = o.colors.map((c) => new THREE.Color(c));
    const c = new THREE.Color();
    for (let i = 0; i < this.rings; i++) {
      const u = i / (this.rings - 1);
      const f = u * (stops.length - 1);
      const k = Math.min(Math.floor(f), stops.length - 2);
      for (let j = 0; j <= this.radial; j++) {
        const v = i * (this.radial + 1) + j;
        uv[v * 2] = j / this.radial;
        uv[v * 2 + 1] = u * 4;
        c.copy(stops[k]).lerp(stops[k + 1], f - k);
        // darker belly, lighter back
        c.multiplyScalar(0.82 + 0.3 * Math.sin((j / this.radial) * Math.PI * 2 + u * 5));
        col.set([c.r, c.g, c.b], v * 3);
        if (i < this.rings - 1 && j < this.radial) {
          const a = v, b = v + this.radial + 1;
          idx.push(a, a + 1, b, a + 1, b + 1, b);
        }
      }
    }
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(geo, o.material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);

    if (o.thorns) {
      const mat = new THREE.MeshStandardMaterial({ color: "#d9a7a0", roughness: 0.45 });
      this.thorns = new THREE.InstancedMesh(getThornGeo(), mat, o.thorns);
      this.thorns.castShadow = true;
      this.thorns.frustumCulled = false;
      for (let i = 0; i < o.thorns; i++)
        this.thornData.push({ u: 0.04 + (i / o.thorns) * 0.88 + rand(-0.02, 0.02), a: rand(-1.3, 1.3) + (i % 4 === 0 ? 3 : 0), s: rand(0.5, 1.25) });
      this.group.add(this.thorns);
    }
  }

  /** forget the current pose; the next simulate starts from its goal shape */
  reset() {
    this.initialised = false;
    this.vel.forEach((v) => v.set(0, 0, 0));
  }

  /** stiffness falls off toward the tip so motion travels like a wave */
  simulate(dt: number, stiffBase: number, stiffTip: number, lockFrom = 2, lock = 0) {
    const N = this.pos.length;
    if (!this.initialised) {
      for (let i = 0; i < N; i++) this.pos[i].copy(this.goal[i]);
      this.initialised = true;
    }
    this.pos[0].copy(this.goal[0]);
    for (let i = 1; i < N; i++) {
      const u = i / (N - 1);
      const k = stiffBase + (stiffTip - stiffBase) * u;
      const p = this.pos[i], v = this.vel[i], g = this.goal[i];
      const drag = Math.exp(-1.35 * Math.sqrt(k) * dt);
      v.x = (v.x + (g.x - p.x) * k * dt) * drag;
      v.y = (v.y + (g.y - p.y) * k * dt) * drag;
      v.z = (v.z + (g.z - p.z) * k * dt) * drag;
      p.addScaledVector(v, dt);
      if (lock > 0 && i >= lockFrom) p.lerp(g, damp(lock * 30, dt));
    }
  }

  /** point along the limb, u in 0..1 of the grown portion */
  sample(u: number, out: THREE.Vector3) {
    const N = this.pos.length;
    const f = clamp(u) * (N - 1);
    const i = Math.min(Math.floor(f), N - 2);
    const t = f - i;
    const p0 = this.pos[Math.max(0, i - 1)], p1 = this.pos[i], p2 = this.pos[i + 1], p3 = this.pos[Math.min(N - 1, i + 2)];
    const t2 = t * t, t3 = t2 * t;
    const w0 = -0.5 * t3 + t2 - 0.5 * t, w1 = 1.5 * t3 - 2.5 * t2 + 1,
      w2 = -1.5 * t3 + 2 * t2 + 0.5 * t, w3 = 0.5 * t3 - 0.5 * t2;
    return out.set(
      p0.x * w0 + p1.x * w1 + p2.x * w2 + p3.x * w3,
      p0.y * w0 + p1.y * w1 + p2.y * w2 + p3.y * w3,
      p0.z * w0 + p1.z * w1 + p2.z * w2 + p3.z * w3,
    );
  }

  /** collision radius at u (0..1 of the full limb), including ridges */
  radiusAt(u: number) {
    const g = this.growth, q = clamp(u / Math.max(g, 0.01));
    const { radius, tip = 0.04, ridge = 0.09, paddle = 0 } = this.o;
    const girth = smooth(g * 1.6) * 0.75 + 0.25;
    return ((radius * Math.pow(1 - q, 0.75) + tip) * (1.07 + ridge) + (q > 0.86 ? paddle : 0)) * girth + 0.04;
  }

  tipPos(out: THREE.Vector3) {
    return this.sample(this.growth, out);
  }

  rebuild(time: number) {
    const g = this.growth;
    this.group.visible = g > 0.005;
    if (!this.group.visible) return;
    const R = this.rings;
    const { radius, tip = 0.04, ridge = 0.09, paddle = 0 } = this.o;
    for (let i = 0; i < R; i++) this.sample((i / (R - 1)) * g, this.centers[i]);
    // parallel transport frames
    for (let i = 0; i < R; i++) {
      const t = this.tangents[i];
      t.subVectors(this.centers[Math.min(R - 1, i + 1)], this.centers[Math.max(0, i - 1)]);
      if (t.lengthSq() < 1e-10) t.copy(i ? this.tangents[i - 1] : _y.set(0, 1, 0));
      t.normalize();
      const n = this.normals[i];
      if (i === 0) n.set(0.31, 0.2, 0.93);
      else n.copy(this.normals[i - 1]);
      n.addScaledVector(t, -n.dot(t));
      if (n.lengthSq() < 1e-8) n.set(1, 0, 0).addScaledVector(t, -t.x);
      n.normalize();
    }
    const P = this.mesh.geometry.attributes.position.array as Float32Array;
    const Nn = this.mesh.geometry.attributes.normal.array as Float32Array;
    const girth = smooth(g * 1.6) * 0.75 + 0.25;
    for (let i = 0; i < R; i++) {
      const u = i / (R - 1);
      let r = (radius * Math.pow(1 - u, 0.75) + tip) * girth;
      r *= 1 + Math.sin(u * 40 - time * 2.2) * 0.025 + Math.sin(u * 17) * 0.05; // knots + pulse
      let flat = 1;
      if (paddle && u > 0.86) {
        const q = (u - 0.86) / 0.14;
        const s = Math.sin(Math.PI * Math.min(0.97, q * 0.9 + 0.05));
        r += paddle * s * girth;
        flat = 1 - 0.65 * s;
      }
      if (i === R - 1) r = 0.005;
      this.radii[i] = r;
      const c = this.centers[i], n = this.normals[i];
      _b.crossVectors(this.tangents[i], n);
      for (let j = 0; j <= this.radial; j++) {
        const a = (j / this.radial) * Math.PI * 2;
        const cs = Math.cos(a), sn = Math.sin(a) * flat;
        const rr = r * (1 + ridge * Math.cos(a * 5 + u * 14));
        const o = (i * (this.radial + 1) + j) * 3;
        P[o] = c.x + (n.x * cs + _b.x * sn) * rr;
        P[o + 1] = c.y + (n.y * cs + _b.y * sn) * rr;
        P[o + 2] = c.z + (n.z * cs + _b.z * sn) * rr;
        const ny = Math.sin(a);
        Nn[o] = n.x * cs + _b.x * ny;
        Nn[o + 1] = n.y * cs + _b.y * ny;
        Nn[o + 2] = n.z * cs + _b.z * ny;
      }
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.normal.needsUpdate = true;

    if (this.thorns) {
      const size = this.o.thornSize ?? radius * 1.1;
      for (let k = 0; k < this.thornData.length; k++) {
        const d = this.thornData[k];
        const vis = smooth((g - d.u) * 7);
        const i = Math.round(clamp(d.u / Math.max(g, 0.001)) * (R - 1));
        const t = this.tangents[i], n = this.normals[i];
        _b.crossVectors(t, n);
        _d.copy(n).multiplyScalar(Math.cos(d.a)).addScaledVector(_b, Math.sin(d.a));
        _y.copy(_d).addScaledVector(t, 0.55).normalize();
        _n.copy(t).addScaledVector(_y, -t.dot(_y)).normalize();
        _x.crossVectors(_y, _n);
        _p.copy(this.centers[i]).addScaledVector(_d, this.radii[i] * 0.85);
        const s = size * d.s * vis * (1 - d.u * 0.55);
        _m.makeBasis(_x, _y, _n);
        _m.scale(_s.set(s, s, s));
        _m.setPosition(_p);
        this.thorns.setMatrixAt(k, _m);
      }
      this.thorns.instanceMatrix.needsUpdate = true;
    }
    _t.set(0, 0, 0);
  }
}
