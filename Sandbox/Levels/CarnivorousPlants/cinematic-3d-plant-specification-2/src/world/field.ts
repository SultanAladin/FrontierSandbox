import * as THREE from "three";
import { V, blob, mesh, merge, mix, petal, ramp, rng, smooth, tubeGeo, noise, C, orient, horn, paint } from "../engine/geo";
import { petalMat, surfaceMat, maps } from "../engine/materials";

export function groundHeight(x: number, z: number) {
  const d = Math.hypot(x, z);
  return (noise(x * 0.22, 0, z * 0.22) - 0.5) * 0.45 * smooth(2, 6, d) + smooth(22, 38, d) * 3.2 * noise(x * 0.1, 3, z * 0.1);
}

const wind = { value: 0 };
/** vertex sway proportional to height above the plant base */
function sway<T extends THREE.Material>(m: T, amp: number): T {
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey.bind(m);
  const key = prevKey();
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    s.uniforms.uWind = wind;
    s.vertexShader = "uniform float uWind;\n" + s.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec2 ip = instanceMatrix[3].xz;
        float h = max(position.y, 0.0);
        transformed.x += sin(uWind * 1.6 + ip.x * 0.7 + ip.y * 0.4) * h * h * ${amp.toFixed(3)};
        transformed.z += cos(uWind * 1.2 + ip.y * 0.6) * h * h * ${(amp * 0.6).toFixed(3)};
      #endif`,
    );
  };
  m.customProgramCacheKey = () => key + "sway" + amp;
  return m;
}

export class Field {
  group = new THREE.Group();
  private motes: THREE.InstancedMesh;
  private moteSeed: number[][] = [];

  constructor(private clearings: { x: number; z: number; r: number }[]) {
    const rand = rng(97);
    this.ground();

    const scatter = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      n: number,
      o: { rMin?: number; rMax?: number; s?: [number, number]; keep?: number; clump?: number; cast?: boolean; tint?: number; tilt?: number },
    ) => {
      const im = new THREE.InstancedMesh(geo, mat, n);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), col = new THREE.Color();
      let placed = 0, tries = 0;
      let cx = 0, cz = 0;
      while (placed < n && tries++ < n * 30) {
        if (!o.clump || placed % o.clump === 0 || tries % 17 === 0) {
          const a = rand() * Math.PI * 2;
          const d = Math.sqrt(mix((o.rMin ?? 0) ** 2, (o.rMax ?? 26) ** 2, rand()));
          cx = Math.cos(a) * d;
          cz = Math.sin(a) * d;
        }
        const x = cx + (o.clump ? (rand() - 0.5) * 1.3 : 0);
        const z = cz + (o.clump ? (rand() - 0.5) * 1.3 : 0);
        if (this.clearings.some((c) => Math.hypot(x - c.x, z - c.z) < c.r * (o.keep ?? 1))) continue;
        const [lo, hi] = o.s ?? [0.7, 1.3];
        const s = mix(lo, hi, rand());
        const tl = o.tilt ?? 0.12;
        q.setFromEuler(e.set((rand() - 0.5) * tl, rand() * 6.28, (rand() - 0.5) * tl));
        m.compose(V(x, groundHeight(x, z) - 0.02, z), q, V(s, s * (0.85 + rand() * 0.3), s));
        im.setMatrixAt(placed, m);
        const t = o.tint ?? 0.3;
        im.setColorAt(placed, col.setRGB(1 - rand() * t, 1 - rand() * t * 0.5, 1 - rand() * t));
        placed++;
      }
      im.count = placed;
      im.castShadow = o.cast ?? true;
      im.receiveShadow = true;
      this.group.add(im);
      return im;
    };

    /* grass: real three-sided tapered blades */
    const gc = ramp([[0, 0x14240c], [0.55, 0x3f6a20], [1, 0x9ac04a]]);
    const tuft = (seed: number, n: number, H: number) => {
      const r = rng(seed);
      const list: THREE.BufferGeometry[] = [];
      for (let i = 0; i < n; i++) {
        const a = r() * 6.28, d = r() * 0.14, h = H * (0.5 + r() * 0.7), lean = 0.1 + r() * 0.35;
        const bx = Math.cos(a) * d, bz = Math.sin(a) * d;
        list.push(tubeGeo([V(bx, 0, bz), V(bx + Math.cos(a) * lean * h * 0.3, h * 0.55, bz + Math.sin(a) * lean * h * 0.3), V(bx + Math.cos(a) * lean * h, h * (1 - lean * 0.4), bz + Math.sin(a) * lean * h)], (t) => 0.013 * (1 - t) + 0.001, 4, 3, (t) => gc(t).clone()));
      }
      return merge(list);
    };
    const grassM = sway(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }), 0.22);
    scatter(tuft(1, 10, 0.34), grassM, 2200, { rMax: 27, keep: 0.45, cast: false, s: [0.7, 1.3] });
    scatter(tuft(2, 10, 0.62), grassM, 500, { rMin: 4, rMax: 29, keep: 0.8, cast: false, clump: 5 });

    /* ferns */
    const fernC = ramp([[0, 0x17300f], [0.6, 0x3c6e26], [1, 0x86ac3c]]);
    const fern: THREE.BufferGeometry[] = [];
    for (let f = 0; f < 8; f++) {
      const a = (f / 8) * 6.28 + rand() * 0.4;
      const L = 0.9 + rand() * 0.5, H = 0.5 + rand() * 0.45;
      const pts = [V(0, 0, 0), V(0, H * 0.85, L * 0.3), V(0, H, L * 0.65), V(0, H * 0.65, L)];
      const curve = new THREE.CatmullRomCurve3(pts);
      const frond: THREE.BufferGeometry[] = [tubeGeo(pts, (t) => 0.022 * (1 - t) + 0.004, 12, 5, () => C(0x2c4a18))];
      for (let k = 0; k < 11; k++) {
        const u = 0.14 + (k / 11) * 0.84;
        const p = curve.getPointAt(u), tn = curve.getTangentAt(u);
        for (const sx of [-1, 1]) {
          const leaf = petal({ len: 0.3 * (1 - u * 0.65), wid: 0.1 * (1 - u * 0.5), thick: 0.014, curl: (w) => -w * w * 0.7, cup: 0.4, color: (w) => fernC(u * 0.6 + w * 0.4).clone(), nu: 4, nv: 2 });
          leaf.rotateY(sx * 1.2).rotateX(Math.atan2(-tn.y, Math.hypot(tn.x, tn.z))).translate(p.x, p.y, p.z);
          frond.push(leaf);
        }
      }
      fern.push(merge(frond).rotateY(a));
    }
    const leafM = sway(petalMat(0x90d040, 0.25, { sheen: 0, roughness: 0.6 }), 0.05);
    const fernGeo = merge(fern);
    scatter(fernGeo, leafM, 120, { rMin: 3.5, rMax: 27, keep: 1.05, s: [0.6, 1.35] });
    this.screen(fernGeo, leafM, 4, 2.7, [0.55, 0.9], rand);

    /* broad-leaf bushes: the same vocabulary as the hunters' foliage */
    const bush = (seed: number, cols: [number, number][], n: number, len: number) => {
      const r = rng(seed), c = ramp(cols);
      const list: THREE.BufferGeometry[] = [];
      for (let i = 0; i < n; i++) {
        const tier = i / n;
        const g = petal({ len: len * (0.7 + r() * 0.5), wid: len * 0.42, thick: 0.03, lift: 0.3 + tier * 1.0, curl: (u) => -u * u * 1.1, cup: 0.4, color: (u, _v, under) => c(u).clone().multiplyScalar(under ? 0.7 : 1), nu: 8, nv: 4 });
        g.rotateY(i * 2.4).translate(0, 0.05 + tier * 0.35, 0);
        list.push(g);
      }
      return merge(list);
    };
    const shrub = bush(5, [[0, 0x14260e], [0.7, 0x2f5a24], [1, 0x6a9438]], 18, 0.8);
    this.screen(shrub, leafM, 3, 2.5, [0.55, 0.85], rand);
    scatter(shrub, leafM, 110, { rMin: 4, rMax: 28, keep: 1.1, s: [0.7, 1.5] });
    scatter(bush(6, [[0, 0x1c2a14], [0.6, 0x46542a], [1, 0x8c2c48]], 24, 0.85), leafM, 34, { rMin: 5, rMax: 24, keep: 1.0 });

    /* ordinary flowers, deliberately echoing the predators' colours */
    const flowerM = sway(petalMat(0xffc0e0, 0.3), 0.08);
    const flower = (col: [number, number][], n: number, len: number, wid: number, stem: number, tilt: number) => {
      const c = ramp(col);
      const list: THREE.BufferGeometry[] = [tubeGeo([V(0, 0, 0), V(0.05, stem * 0.5, 0), V(0, stem, 0)], () => 0.018, 8, 6, () => C(0x2f5420))];
      for (let i = 0; i < n; i++) list.push(petal({ len, wid, thick: 0.022, lift: tilt, curl: (u) => -u * u * 0.6, cup: 0.45, color: (u) => c(u).clone(), nu: 8, nv: 4 }).rotateY((i / n) * 6.28).translate(0, stem, 0));
      list.push(blob(len * 0.2, 0.3, 30, () => C(0xe8a820), 10, 8).translate(0, stem + 0.02, 0));
      for (let i = 0; i < 3; i++) list.push(petal({ len: stem * 0.7, wid: 0.11, thick: 0.02, lift: 0.8, curl: (u) => -u * u, cup: 0.5, color: (u) => C(0x1e3c14).lerp(C(0x5a8a30), u), nu: 7, nv: 4 }).rotateY(i * 2.1 + 0.3));
      return merge(list);
    };
    scatter(flower([[0, 0x8a2060], [0.4, 0xf8e8f0], [1, 0xd070a8]], 6, 0.24, 0.16, 0.5, 0.55), flowerM, 90, { rMin: 3, rMax: 23, clump: 4, keep: 0.95 });
    scatter(flower([[0, 0x4a0830], [0.4, 0xf080b8], [1, 0xb02870]], 8, 0.22, 0.1, 0.62, 0.3), flowerM, 90, { rMin: 3, rMax: 23, clump: 5, keep: 0.95 });
    scatter(flower([[0, 0x100850], [0.5, 0x2858e0], [1, 0x88c8ff]], 5, 0.12, 0.09, 0.3, 0.6), flowerM, 150, { rMin: 2, rMax: 22, clump: 7, keep: 0.8, cast: false });
    scatter(flower([[0, 0x802000], [0.5, 0xf08018], [1, 0xffd040]], 7, 0.11, 0.06, 0.34, 0.4), flowerM, 90, { rMin: 3, rMax: 22, clump: 6, keep: 0.8, cast: false });
    scatter(flower([[0, 0x5a0818], [0.45, 0xc22a4a], [1, 0xf07a4c]], 9, 0.42, 0.2, 0.08, 0.1), flowerM, 24, { rMin: 4, rMax: 22, keep: 1.0 });

    /* mushrooms & rocks */
    const shroom: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 5; i++) {
      const x = (rand() - 0.5) * 0.45, z = (rand() - 0.5) * 0.45, h = 0.08 + rand() * 0.2;
      shroom.push(tubeGeo([V(x, 0, z), V(x + 0.02, h, z)], () => 0.022, 4, 7, () => C(0xcab8a0)));
      shroom.push(paint(new THREE.SphereGeometry(0.05 + h * 0.2, 16, 8, 0, 6.3, 0, 1.8).scale(1, 0.7, 1), () => C(0xb8622c)).translate(x + 0.02, h, z));
    }
    scatter(merge(shroom), surfaceMat("pore", { roughness: 0.4, side: THREE.DoubleSide }), 40, { rMin: 4, rMax: 22 });
    scatter(blob(0.4, 0.7, 4, (p) => C(0x4a4c44).lerp(C(0x3a5a1c), smooth(0.05, 0.35, p.y)), 18, 12, 4).scale(1, 0.65, 1), surfaceMat("bark"), 46, { rMin: 4, rMax: 28, s: [0.4, 1.9], tilt: 0.4 });

    this.forest(rand, scatter);

    /* drifting pollen motes */
    this.motes = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.014, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xd8ffa0).multiplyScalar(2.2) }), 260);
    for (let i = 0; i < 260; i++) this.moteSeed.push([(rand() - 0.5) * 34, rand() * 4 + 0.2, (rand() - 0.5) * 34, rand() * 6.28]);
    this.motes.frustumCulled = false;
    this.group.add(this.motes);
    this.update(0);
  }

  /** ordinary foliage crowding each predator so it blends in; the side facing the trail stays open */
  private screen(geo: THREE.BufferGeometry, mat: THREE.Material, per: number, radius: number, size: [number, number], rand: () => number) {
    const spots = this.clearings.filter((c) => c.r > 2);
    const im = new THREE.InstancedMesh(geo, mat, spots.length * per);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    let n = 0;
    for (const c of spots) {
      const toStart = Math.atan2(3 - c.z, -c.x);
      for (let i = 0; i < per; i++) {
        const a = toStart + 1.0 + ((i + rand() * 0.7) / per) * (Math.PI * 2 - 2.0);
        const d = radius + rand() * 0.6;
        const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
        const s = mix(size[0], size[1], rand());
        q.setFromAxisAngle(V(0, 1, 0), rand() * 6.28);
        im.setMatrixAt(n++, m.compose(V(x, groundHeight(x, z) - 0.03, z), q, V(s, s, s)));
      }
    }
    im.castShadow = im.receiveShadow = true;
    this.group.add(im);
  }

  private ground() {
    const g = new THREE.PlaneGeometry(110, 110, 180, 180).rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, groundHeight(p.getX(i), p.getZ(i)));
    g.computeVertexNormals();
    paint(g, (v) => C(0x1c1a0e).lerp(C(0x2c4214), smooth(0.35, 0.65, noise(v.x * 0.5, 1, v.z * 0.5))).multiplyScalar(0.75 + noise(v.x * 4, 2, v.z * 4) * 0.55));
    const t = maps().pore.clone();
    t.repeat.set(30, 30);
    t.needsUpdate = true;
    mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, normalMap: t }), this.group, false);
  }

  private forest(rand: () => number, scatter: (g: THREE.BufferGeometry, m: THREE.Material, n: number, o: any) => THREE.InstancedMesh) {
    const bark = surfaceMat("bark");
    const trunkG: THREE.BufferGeometry[] = [];
    const tc = (t: number, a: number) => C(0x2a241a).lerp(C(0x3c4a24), noise(a * 2, t * 9, 1));
    trunkG.push(tubeGeo([V(0, -0.3, 0), V(0.1, 2.5, 0.05), V(-0.25, 5.5, -0.1), V(0.2, 9.5, 0.2)], (t, a) => mix(0.7, 0.28, t) * (1 + Math.sin(a * 6 + t * 9) * 0.1 + (1 - smooth(0, 0.14, t)) * 0.8 * Math.max(0, Math.sin(a * 5))), 26, 20, tc, 5));
    for (let i = 0; i < 6; i++) {
      const a = i * 1.1;
      trunkG.push(tubeGeo([V(Math.cos(a) * 0.4, 0.7, Math.sin(a) * 0.4), V(Math.cos(a) * 1.3, 0.2, Math.sin(a) * 1.3), V(Math.cos(a + 0.3) * 2.2, -0.2, Math.sin(a + 0.3) * 2.2)], (t) => 0.24 * (1 - t * 0.85), 12, 8, tc));
    }
    const canopy: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 46; i++) {
      const a = rand() * 6.28, r = rand() * 3.4;
      const c = V(Math.cos(a) * r, 8 + rand() * 3.2 - r * 0.35, Math.sin(a) * r);
      for (let k = 0; k < 5; k++)
        canopy.push(petal({ len: 1.1, wid: 0.6, thick: 0.04, lift: -0.1, curl: (u) => -u * u * 0.8, cup: 0.35, color: (u) => C(0x0e2410).lerp(C(0x376028), u * rand() + 0.2), nu: 5, nv: 2 }).rotateY(k * 1.26 + i).translate(c.x, c.y, c.z));
    }
    const ring = { rMin: 24.5, rMax: 42, tilt: 0.15, cast: false };
    const trunks = scatter(merge(trunkG), bark, 56, { ...ring, s: [0.8, 1.4] });
    const cm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
    // every crown sits on its own trunk
    const crowns = new THREE.InstancedMesh(merge(canopy), cm, trunks.count);
    crowns.instanceMatrix.copyArray(trunks.instanceMatrix.array as Float32Array);
    this.group.add(crowns);

    // great barbed coils looming at the edge of the clearing
    const coil: THREE.BufferGeometry[] = [];
    const pts = [V(-1.6, -0.5, 0), V(-1.8, 2.2, 0.2), V(-0.3, 3.9, 0), V(1.6, 3.2, -0.3), V(1.7, 1.6, 0), V(0.6, 1.3, 0.3), V(0.2, 2.1, 0.2)];
    const curve = new THREE.CatmullRomCurve3(pts);
    const rad = (t: number) => 0.34 * (1 - t * 0.9) + 0.02;
    const cc = ramp([[0, 0x0e2014], [1, 0x3a6a30]]);
    coil.push(tubeGeo(pts, rad, 60, 12, (t) => cc(t).clone()));
    for (let i = 0; i < 26; i++) {
      const u = 0.05 + (i / 26) * 0.9;
      const p = curve.getPointAt(u), tn = curve.getTangentAt(u);
      const n = V(-tn.y, tn.x, 0).normalize();
      coil.push(orient(horn(0.55 * (1 - u * 0.6), 0.09 * (1 - u * 0.5), 0.5, 0x1a3418, 0x8ab060), p.clone().addScaledVector(n, rad(u) * 0.8), n.clone().addScaledVector(tn, 0.5)));
    }
    scatter(merge(coil), surfaceMat("skin"), 24, { rMin: 17.5, rMax: 24, s: [0.8, 1.7], keep: 1.6 });
  }

  update(t: number) {
    wind.value = t;
    const m = new THREE.Matrix4();
    this.moteSeed.forEach(([x, y, z, p], i) => {
      m.makeTranslation(x + Math.sin(t * 0.3 + p) * 0.8, y + Math.sin(t * 0.7 + p * 2) * 0.35, z + Math.cos(t * 0.25 + p) * 0.8);
      this.motes.setMatrixAt(i, m);
    });
    this.motes.instanceMatrix.needsUpdate = true;
  }
}
