import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Plant } from "../sim/plant";
import { PERIMETER, profileAt, SEG } from "../sim/profile";
import { makeFrame, makePoint, type Stem } from "../sim/surface";
import { budLeaf, leafMaterial, tendrilGeometry } from "./leaves";

const RINGS = 32;
const FAR = 1250;

function indexFor(rs: number, cs: number) {
  const a: number[] = [];
  for (let r = 0; r < RINGS; r += rs)
    for (let c = 0; c < SEG; c += cs) {
      const p = r * SEG + c;
      const q = r * SEG + ((c + cs) % SEG);
      const p2 = (r + rs) * SEG + c;
      const q2 = (r + rs) * SEG + ((c + cs) % SEG);
      a.push(p, q, p2, q, q2, p2);
    }
  return new THREE.BufferAttribute(new Uint16Array(a), 1);
}

const col = (h: number) => new THREE.Color(h);
const face = col(0x567838);
const belly = col(0x294f22);
const shoulder = col(0x3c662d);
const bark = col(0x66523a);
const cool = col(0x2f6a48);
const warm = col(0x7c8a30);

const hash = (x: number, y: number) => {
  const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
function mottle(x: number, y: number) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const f = x - i;
  const g = y - j;
  const u = f * f * (3 - 2 * f);
  const v = g * g * (3 - 2 * g);
  const a = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * u;
  const b = hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * u;
  return a + (b - a) * v;
}

const HAIRS_PER_M = 16;

interface Chunk {
  hairs?: Float32Array;
  mesh: THREE.Mesh;
  rings: number;
  mid: THREE.Vector3;
}

export class StalkMeshes {
  group = new THREE.Group();
  material: THREE.MeshPhysicalMaterial;
  private leafMat = leafMaterial({ wind: false });
  private full = indexFor(1, 1);
  private low = indexFor(4, 2);
  private chunks: Map<number, Chunk>[] = [];
  private buds: { g: THREE.Group; bracts: THREE.Mesh[]; tendril: THREE.Mesh }[] = [];
  private budGeo: THREE.BufferGeometry;
  private bractGeo = budLeaf();
  private tendrilGeo = tendrilGeometry();
  private budMat: THREE.MeshPhysicalMaterial;
  private hairs: THREE.InstancedMesh;
  private hairKey = -1;

  constructor() {
    this.material = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.64,
      specularIntensity: 0.55,
      sheen: 0.35,
      sheenRoughness: 0.5,
      sheenColor: new THREE.Color(0xb9cf86),
      envMapIntensity: 0.8,
    });
    this.material.onBeforeCompile = (s) => {
      // light creeping into the flesh of the stalk past the shadow line
      s.fragmentShader = s.fragmentShader.replace(
        "#include <lights_fragment_begin>",
        `#include <lights_fragment_begin>
        {
          float wrap = saturate(dot(geometryNormal, directLight.direction) * 0.6 + 0.4);
          float lit = saturate(dot(geometryNormal, directLight.direction));
          float rim = pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 3.0);
          reflectedLight.directDiffuse += directionalLights[0].color * diffuseColor.rgb * vec3(0.9, 1.0, 0.4) * ((wrap - lit) * 0.10 + rim * 0.05);
        }`,
      );
    };
    this.budMat = this.material.clone();
    this.budMat.onBeforeCompile = this.material.onBeforeCompile;
    this.budGeo = this.makeBud();
    const strand = new THREE.ConeGeometry(0.013, 1, 4, 3).translate(0, 0.5, 0);
    const hp = strand.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < hp.count; i++) hp.setZ(i, hp.getZ(i) - 0.3 * hp.getY(i) ** 2);
    strand.computeVertexNormals();
    this.hairs = new THREE.InstancedMesh(
      strand,
      new THREE.MeshStandardMaterial({
        color: 0xdfe8b4,
        roughness: 0.5,
        emissive: 0x9fae5a,
        emissiveIntensity: 0.18,
      }),
      9000,
    );
    this.hairs.frustumCulled = false;
    this.hairs.count = 0;
    this.group.add(this.hairs);
  }

  private makeBud() {
    const pos: number[] = [];
    const colr: number[] = [];
    const idx: number[] = [];
    const pr = { b: 0, n: 0, nb: 0, nn: 0 };
    const rows = 22;
    const c = new THREE.Color();
    const tip = col(0x9dbb48);
    for (let r = 0; r <= rows; r++) {
      const t = r / rows;
      const z = -2.1 + t * 8.6;
      const x = Math.max(0, (z - 0.2) / 6.3);
      const k = z < 0.2 ? 1.035 + 0.03 * Math.sin(((z + 2.1) / 2.3) * Math.PI) : 1.035 * Math.sqrt(Math.max(0, 1 - x * x));
      for (let i = 0; i < SEG; i++) {
        profileAt((i / SEG) * PERIMETER, 1, 0.45 * (1 - x), pr);
        const round = x * 0.6;
        const a = Math.atan2(pr.n, pr.b);
        const R = 3.9;
        pos.push(
          (pr.b * (1 - round) + Math.cos(a) * R * round) * k,
          (pr.n * (1 - round) + Math.sin(a) * R * round) * k,
          -z,
        );
        c.copy(face).lerp(belly, pr.n < 0 ? 0.5 : 0).lerp(tip, 0.7 * x);
        colr.push(c.r, c.g, c.b);
        if (r < rows) {
          const p = r * SEG + i;
          const q = r * SEG + ((i + 1) % SEG);
          idx.push(p, q, p + SEG, q, q + SEG, p + SEG);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(colr, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return mergeGeometries([g])!;
  }

  private write(st: Stem, ch: Chunk, id: number, from: number, to: number) {
    const g = ch.mesh.geometry;
    const P = g.getAttribute("position") as THREE.BufferAttribute;
    const N = g.getAttribute("normal") as THREE.BufferAttribute;
    const K = g.getAttribute("color") as THREE.BufferAttribute;
    const f = makeFrame();
    const pr = { b: 0, n: 0, nb: 0, nn: 0 };
    const c = new THREE.Color();
    const main = st.parent === null;
    for (let r = from; r < to; r++) {
      const s = id * RINGS + r;
      st.sample(s, f);
      const drift = 0.5 + 0.5 * Math.sin(s * 0.013 + st.tone * 9);
      const blend = main ? 0 : Math.min(1, Math.max(0, (s - 14) / 46));
      for (let i = 0; i < SEG; i++) {
        profileAt((i / SEG) * PERIMETER * f.scale, f.scale, f.lip, pr);
        const k = r * SEG + i;
        P.setXYZ(
          k,
          f.p.x + f.b.x * pr.b + f.n.x * pr.n,
          f.p.y + f.b.y * pr.b + f.n.y * pr.n,
          f.p.z + f.b.z * pr.b + f.n.z * pr.n,
        );
        N.setXYZ(
          k,
          f.b.x * pr.nb + f.n.x * pr.nn,
          f.b.y * pr.nb + f.n.y * pr.nn,
          f.b.z * pr.nb + f.n.z * pr.nn,
        );
        const top = Math.max(0, pr.nn);
        c.copy(belly)
          .lerp(shoulder, Math.min(1, Math.abs(pr.nb) * 1.1))
          .lerp(face, top * top);
        c.lerp(cool, 0.26 * drift);
        // the living skin is never one flat tone: it mottles gently as it grows
        const a = (i / SEG) * Math.PI * 2;
        const mott =
          mottle(s * 0.19 + Math.cos(a) * 1.3, Math.sin(a) * 2.1 + st.tone * 40) * 0.7 +
          mottle(s * 0.72 + 9, Math.sin(a) * 4 + Math.cos(a) * 3) * 0.3;
        c.multiplyScalar(0.74 + 0.5 * mott);
        c.lerp(warm, 0.16 * mottle(s * 0.33 + 31, Math.sin(a) * 1.7));
        if (pr.nn < 0.75) c.multiplyScalar(0.93 + 0.1 * Math.cos(a * 30));
        if (blend > 0) c.lerp(st.tone > 0.5 ? warm : cool, blend * 0.34);
        if (main && s < 120) c.lerp(bark, Math.pow(1 - s / 120, 1.4) * 0.85);
        K.setXYZ(k, c.r, c.g, c.b);
      }
    }
    P.needsUpdate = N.needsUpdate = K.needsUpdate = true;
  }

  /** Fine plant hairs on the flanks and belly, never on the driving face. */
  private grow(st: Stem, id: number) {
    const n = RINGS * HAIRS_PER_M;
    const out = new Float32Array(n * 16);
    const sp = makePoint();
    const m = new THREE.Matrix4();
    const x = new THREE.Vector3();
    const y = new THREE.Vector3();
    const z = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const s = id * RINGS + (i + hash(i, id)) / HAIRS_PER_M;
      const a = hash(i * 1.7, id + st.index * 13.1);
      const b = hash(i * 2.3 + 5, id * 1.9);
      const half = st.halfPerimeter(s);
      const u = (a < 0.5 ? -1 : 1) * (5.3 + (half - 5.3) * Math.pow(b, 1.5));
      st.surfaceAt(s, u, sp);
      y.copy(sp.nrm).addScaledVector(sp.tan, (hash(i, 3) - 0.35) * 0.7);
      x.crossVectors(sp.tan, sp.nrm);
      y.addScaledVector(x, (hash(i, 7) - 0.5) * 0.6).normalize();
      z.crossVectors(x, y).normalize();
      x.crossVectors(y, z);
      const h = 0.22 + 0.62 * hash(i, 11) ** 2;
      m.makeBasis(x, y.multiplyScalar(h), z).setPosition(sp.pos);
      m.toArray(out, i * 16);
    }
    return out;
  }

  update(plant: Plant, focus: THREE.Vector3, now: number) {
    const f = makeFrame();
    let hairs = 0;
    let key = 0;
    const shown: Float32Array[] = [];
    const cap = this.hairs.instanceMatrix.count;
    for (const st of plant.stems) {
      let map = this.chunks[st.index];
      if (!map) this.chunks[st.index] = map = new Map();
      // only whole, finished rings are ever shown behind the bud
      const rings = Math.floor(st.length) + 1;
      const last = Math.floor((rings - 1) / RINGS);
      for (let id = 0; id <= last; id++) {
        let ch = map.get(id);
        const want = Math.min(RINGS + 1, rings - id * RINGS);
        if (ch && ch.rings === RINGS + 1) {
          const d = ch.mid.distanceTo(focus);
          if (d > FAR + 100) {
            ch.mesh.geometry.dispose();
            this.group.remove(ch.mesh);
            map.delete(id);
            continue;
          }
          const ix = d > 190 ? this.low : this.full;
          if (ch.mesh.geometry.index !== ix) {
            ch.mesh.geometry.setIndex(ix);
            ch.mesh.geometry.setDrawRange(0, Infinity);
          }
          ch.mesh.castShadow = d < 260;
          if (d < 88) {
            const h = (ch.hairs ??= this.grow(st, id));
            const n = Math.min(h.length / 16, cap - hairs);
            shown.push(h);
            key = (key * 31 + st.index * 4099 + id + 1) % 1000000007;
            hairs += n;
          } else if (d > 200) ch.hairs = undefined;
          continue;
        }
        if (!ch) {
          const mid = new THREE.Vector3();
          st.sample(Math.min(st.count - 1, id * RINGS + 16), f);
          mid.copy(f.p);
          if (mid.distanceTo(focus) > FAR) continue;
          const g = new THREE.BufferGeometry();
          const n = (RINGS + 1) * SEG;
          for (const a of ["position", "normal", "color"])
            g.setAttribute(
              a,
              new THREE.BufferAttribute(new Float32Array(n * 3), 3),
            );
          g.setIndex(this.full);
          g.boundingSphere = new THREE.Sphere(mid, 46);
          const mesh = new THREE.Mesh(g, this.material);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          this.group.add(mesh);
          ch = { mesh, rings: 0, mid };
          map.set(id, ch);
        }
        if (want > ch.rings) {
          this.write(st, ch, id, ch.rings, want);
          ch.rings = want;
          ch.mesh.geometry.setDrawRange(0, Math.max(0, want - 1) * SEG * 6);
        }
      }
      this.bud(st, focus, now);
    }
    this.hairs.count = hairs;
    if (key !== this.hairKey) {
      this.hairKey = key;
      let at = 0;
      for (const h of shown) {
        const n = Math.min(h.length / 16, cap - at);
        this.hairs.instanceMatrix.array.set(h.subarray(0, n * 16), at * 16);
        at += n;
      }
      this.hairs.instanceMatrix.needsUpdate = true;
    }
  }

  private bud(st: Stem, focus: THREE.Vector3, now: number) {
    let b = this.buds[st.index];
    if (!b) {
      const g = new THREE.Group();
      const dome = new THREE.Mesh(this.budGeo, this.budMat);
      dome.castShadow = true;
      dome.receiveShadow = true;
      g.add(dome);
      const bracts: THREE.Mesh[] = [];
      for (let i = 0; i < 7; i++) {
        const m = new THREE.Mesh(this.bractGeo, this.leafMat);
        m.castShadow = true;
        bracts.push(m);
        g.add(m);
      }
      const tendril = new THREE.Mesh(this.tendrilGeo, this.leafMat);
      g.add(tendril);
      this.group.add(g);
      this.buds[st.index] = b = { g, bracts, tendril };
    }
    const f = makeFrame();
    st.frameAt(st.length, f);
    b.g.visible = st.length > 3 && f.p.distanceTo(focus) < 900;
    if (!b.g.visible) return;
    const m = new THREE.Matrix4().makeBasis(f.b, f.n, f.t.clone().negate());
    m.setPosition(f.p);
    m.scale(new THREE.Vector3(f.scale, f.scale, 1));
    b.g.matrixAutoUpdate = false;
    b.g.matrix.copy(m);
    b.g.matrixWorldNeedsUpdate = true;
    // young leaves wrap the live tip; they fold away once it has stopped
    const target = st.growing ? 1 : 0;
    const cur = (b.g.userData.k ?? 1) as number;
    const k = cur + (target - cur) * 0.05;
    b.g.userData.k = k;
    b.bracts.forEach((q, i) => {
      const a = (i / 7) * Math.PI * 2 + 0.5;
      const open = 0.2 + 0.14 * Math.sin(now * 1.5 + i * 1.9) + (i % 2) * 0.22;
      q.visible = k > 0.03;
      q.position.set(Math.cos(a) * 4.4, Math.sin(a) * 2.9, -1.4);
      const out = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
      const z = new THREE.Vector3(0, 0, -1).addScaledVector(out, open).normalize();
      const y = out.clone().addScaledVector(z, -out.dot(z)).normalize().negate();
      const x = new THREE.Vector3().crossVectors(y, z);
      q.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
      q.scale.setScalar((9 + (i % 3) * 2.4) * k);
    });
    b.tendril.visible = k > 0.03;
    b.tendril.position.set(2.5, 1.5, -3);
    b.tendril.rotation.set(0.4 + Math.sin(now) * 0.1, Math.PI - 0.5, now * 0.4);
    b.tendril.scale.setScalar(10 * k);
  }

  dispose() {
    for (const m of this.chunks) if (m) for (const c of m.values()) c.mesh.geometry.dispose();
    this.budGeo.dispose();
    this.bractGeo.dispose();
    this.tendrilGeo.dispose();
    this.material.dispose();
    this.budMat.dispose();
    this.hairs.geometry.dispose();
    (this.hairs.material as THREE.Material).dispose();
    this.leafMat.dispose();
  }
}
