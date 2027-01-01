import * as THREE from "three";
import { petalTexture } from "./textures";
import { lerp, smooth, V } from "./utils";

interface PetalOpts {
  count: number;
  offset: number;
  length: number;
  width: number;
  open: [number, number]; // pitch at base, pitch change to tip (radians toward flower axis)
  closed: [number, number];
  cup: number;
  jag: number;
  depth: number;
  teeth?: number;
  material: THREE.Material;
}

const COLS = 14;
const ROWS = 24;

class Whorl {
  group = new THREE.Group();
  private petals: THREE.BufferGeometry[] = [];
  private teeth: THREE.InstancedMesh[] = [];
  private o: PetalOpts;

  constructor(o: PetalOpts) {
    this.o = o;
    const toothGeo = new THREE.ConeGeometry(0.07, 0.42, 5);
    toothGeo.translate(0, 0.21, 0);
    const toothMat = new THREE.MeshStandardMaterial({ color: "#f3ead8", roughness: 0.25 });
    for (let i = 0; i < o.count; i++) {
      const geo = new THREE.BufferGeometry();
      const uv: number[] = [];
      const idx: number[] = [];
      for (let r = 0; r <= ROWS; r++)
        for (let c = 0; c <= COLS; c++) {
          uv.push(c / COLS, r / ROWS);
          if (r < ROWS && c < COLS) {
            const a = r * (COLS + 1) + c, b = a + COLS + 1;
            idx.push(a, a + 1, b, a + 1, b + 1, b);
          }
        }
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((ROWS + 1) * (COLS + 1) * 3), 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      this.petals.push(geo);
      const holder = new THREE.Group();
      holder.rotation.z = o.offset + (i / o.count) * Math.PI * 2;
      const m = new THREE.Mesh(geo, o.material);
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      holder.add(m);
      if (o.teeth) {
        const t = new THREE.InstancedMesh(toothGeo, toothMat, o.teeth * 2);
        t.frustumCulled = false;
        holder.add(t);
        this.teeth.push(t);
      }
      this.group.add(holder);
    }
  }

  update(bloom: number, time: number) {
    const o = this.o;
    const line: [number, number, number][] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = V(), s = V(), dir = V(), up = V(0, 1, 0);
    this.petals.forEach((geo, pi) => {
      const P = geo.attributes.position.array as Float32Array;
      const ph = pi * 2.17 + o.offset * 3;
      const len = o.length * (1 + Math.sin(ph * 5.3) * 0.12);
      let y = 0.45, z = o.depth;
      for (let r = 0; r <= ROWS; r++) {
        const v = r / ROWS;
        const openP = o.open[0] + o.open[1] * v * (1 + Math.sin(ph * 2) * 0.35) + Math.pow(v, 5) * 0.9;
        const closedP = o.closed[0] + o.closed[1] * v;
        const pitch = lerp(closedP, openP, bloom) + Math.sin(time * 1.5 + ph - v * 3.5) * 0.13 * v * bloom;
        const twist = Math.sin(time * 0.9 + ph) * 0.25 * v + Math.sin(ph * 3) * 0.6 * v * v;
        line[r] = [y, z, pitch];
        y += (Math.cos(pitch) * len) / ROWS;
        z += (Math.sin(pitch) * len) / ROWS;
        const base = Math.pow(Math.sin(Math.PI * Math.min(1, Math.pow(v, 0.72) * 0.94 + 0.06)), 0.8);
        const saw = 1 - o.jag * ((v * 9 + pi * 0.3) % 1) * (v > 0.2 ? 1 : 0);
        const w = o.width * base * saw * lerp(0.75, 1, bloom);
        for (let c = 0; c <= COLS; c++) {
          const u = (c / COLS) * 2 - 1;
          const cup = o.cup * u * u * w - Math.exp(-u * u * 30) * 0.16 * base;
          const ruffle = Math.sin(v * 16 + ph + u * 2) * 0.09 * Math.abs(u) * u * u * o.width;
          const i = (r * (COLS + 1) + c) * 3;
          const off = cup + ruffle + u * twist;
          P[i] = u * w;
          P[i + 1] = y - Math.sin(pitch) * off;
          P[i + 2] = z + Math.cos(pitch) * off;
        }
      }
      geo.attributes.position.needsUpdate = true;
      geo.computeVertexNormals();

      const t = this.teeth[pi];
      if (t) {
        let k = 0;
        for (let side = -1; side <= 1; side += 2)
          for (let j = 0; j < o.teeth!; j++) {
            const r = Math.round(((j + 1) / (o.teeth! + 1)) * ROWS * 0.85);
            const c = side < 0 ? 1 : COLS - 1;
            const i = (r * (COLS + 1) + c) * 3;
            p.set(P[i], P[i + 1], P[i + 2]);
            const pitch = line[r][2];
            dir.set(-side * 0.7, -Math.sin(pitch) * 0.8, Math.cos(pitch) * 0.8).normalize();
            const sc = 1 - j * 0.1;
            m.compose(p, q.setFromUnitVectors(up, dir), s.set(sc, sc, sc));
            t.setMatrixAt(k++, m);
          }
        t.instanceMatrix.needsUpdate = true;
      }
    });
  }
}

export class FlowerHead {
  group = new THREE.Group();
  private whorls: { w: Whorl; lag: number; min: number }[];
  private throat: THREE.Mesh;
  private light: THREE.PointLight;

  constructor() {
    const mat = (map: THREE.Texture, glow: number, extra: THREE.MeshPhysicalMaterialParameters = {}) =>
      new THREE.MeshPhysicalMaterial({
        map,
        emissiveMap: map,
        emissive: new THREE.Color("#ffffff"),
        emissiveIntensity: glow,
        roughness: 0.48,
        clearcoat: 0.55,
        clearcoatRoughness: 0.3,
        side: THREE.DoubleSide,
        ...extra,
      });
    const pink = mat(petalTexture([[0, "#ffb27a"], [0.3, "#ff5d86"], [0.62, "#e0186f"], [1, "#8c0b55"]], "#a2004e", "rgba(255,215,190,1)"), 0.12);
    const blue = mat(petalTexture([[0, "#31185f"], [0.35, "#7a4bd0"], [0.7, "#3c8ee0"], [1, "#1d3c8f"]], "#14104a", "rgba(140,255,240,1)"), 0.22);
    const green = mat(petalTexture([[0, "#2c3a16"], [0.5, "#78983a"], [0.85, "#a8a044"], [1, "#8a2750"]], "#263008", "rgba(230,255,150,1)"), 0.05);

    const sepals = new Whorl({ count: 7, offset: 0.35, length: 5.4, width: 0.85, open: [0.15, -0.6], closed: [0.7, 1.15], cup: 0.5, jag: 0.35, depth: -0.55, material: green });
    const outer = new Whorl({ count: 6, offset: 0.1, length: 7.4, width: 2.05, open: [0.85, -1.5], closed: [0.85, 1.05], cup: 0.48, jag: 0.06, depth: -0.15, material: pink });
    const mid = new Whorl({ count: 8, offset: 0.5, length: 3.3, width: 0.78, open: [0.55, -0.45], closed: [1.15, 0.9], cup: 0.55, jag: 0.28, depth: 0.25, teeth: 5, material: blue });
    const inner = new Whorl({ count: 5, offset: 0.2, length: 1.9, width: 0.48, open: [1.0, -0.4], closed: [1.4, 0.8], cup: 0.6, jag: 0.3, depth: 0.45, teeth: 4, material: blue });
    this.whorls = [
      { w: sepals, lag: 0.25, min: 0 },
      { w: outer, lag: 0.12, min: 0 },
      { w: mid, lag: 0, min: 0 },
      { w: inner, lag: 0, min: 0 },
    ];
    this.whorls.forEach((x) => this.group.add(x.w.group));

    this.throat = new THREE.Mesh(
      new THREE.SphereGeometry(0.75, 24, 16),
      new THREE.MeshStandardMaterial({ color: "#2a0430", emissive: "#6a0d72", emissiveIntensity: 0.5, roughness: 0.2 }),
    );
    this.throat.scale.z = 0.6;
    this.throat.position.z = 0.2;
    this.group.add(this.throat);

    const fang = new THREE.ConeGeometry(0.11, 0.75, 6);
    const fangMat = new THREE.MeshStandardMaterial({ color: "#fff0e0", roughness: 0.2 });
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const f = new THREE.Mesh(fang, fangMat);
      f.position.set(Math.cos(a) * 0.68, Math.sin(a) * 0.68, 0.65);
      f.quaternion.setFromUnitVectors(V(0, 1, 0), V(-Math.cos(a), -Math.sin(a), 0.75).normalize());
      this.group.add(f);
    }

    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(1.25, 20, 14),
      new THREE.MeshStandardMaterial({ color: "#5d6b2c", roughness: 0.7 }),
    );
    bulb.position.z = -0.9;
    bulb.scale.set(1, 1, 1.25);
    bulb.castShadow = true;
    this.group.add(bulb);

    this.light = new THREE.PointLight("#ff4fa8", 40, 18, 1.8);
    this.light.position.z = 2.4;
    this.group.add(this.light);
  }

  /** bloom 0 = bud, 1 = fully open. bite 0..1 snaps the inner jaws */
  update(bloom: number, bite: number, time: number) {
    this.whorls.forEach(({ w, lag }, i) => {
      let b = smooth((bloom - lag) / (1 - lag));
      b *= 1 - bite * (i >= 2 ? 0.95 : 0.45);
      w.update(b, time);
    });
    this.throat.scale.setScalar(1 + Math.sin(time * 3) * 0.06 + bite * 0.25);
    this.throat.scale.z *= 0.6;
    this.light.intensity = 40 * bloom * (1 + Math.sin(time * 2) * 0.2);
  }
}
