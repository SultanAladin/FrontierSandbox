/** The plant field: ordinary (harmless) vegetation, all real geometry. */
import * as THREE from "three";
import { V, col, lerp, smooth, rng, petalGeo, merge, staticTube, curvePath, blob, spikeGeo, placed, noise3, orient } from "./geo";
import { M, mesh, uTime } from "./materials";
import { grad } from "./parts";

export function groundHeight(x: number, z: number) {
  return (noise3(x * 0.16, 0, z * 0.16) - 0.5) * 0.14;
}

function windy(base: THREE.Material, amp: number) {
  const m = base.clone();
  const prev = base.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    s.uniforms.uTime = uTime;
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float ph = instanceMatrix[3].x * 0.6 + instanceMatrix[3].z * 0.43;
          float h = max(position.y, 0.0);
          transformed.x += sin(uTime * 1.4 + ph) * h * h * ${amp.toFixed(3)};
          transformed.z += cos(uTime * 1.1 + ph * 1.3) * h * h * ${(amp * 0.7).toFixed(3)};
        #endif`,
      );
  };
  m.customProgramCacheKey = () => "wind" + amp;
  return m;
}

function scatter(
  scene: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  spots: { p: THREE.Vector3; s: number; r: number; tint?: number }[],
  shadow = false,
) {
  // split into spatial sectors so off-screen vegetation is frustum-culled
  const cells = new Map<string, typeof spots>();
  for (const sp of spots) {
    const key = `${Math.floor(sp.p.x / 17)},${Math.floor(sp.p.z / 17)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(sp);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  for (const list of cells.values()) {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((sp, i) => {
      q.setFromAxisAngle(V(0, 1, 0), sp.r);
      m.compose(sp.p, q, V(sp.s, sp.s, sp.s));
      im.setMatrixAt(i, m);
      im.setColorAt(i, c.setScalar(sp.tint ?? 1));
    });
    im.castShadow = shadow;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    scene.add(im);
  }
}

export function buildEnvironment(predators: THREE.Vector3[]) {
  const env = new THREE.Group();
  const r = rng(999);
  const RADIUS = 34;

  // ---- ground
  const g = new THREE.PlaneGeometry(120, 120, 220, 220);
  g.rotateX(-Math.PI / 2);
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, groundHeight(x, z) - 0.03);
    c.set(0x141e0c).lerp(col(0x2a3c14), noise3(x * 0.35, 1, z * 0.35)).lerp(col(0x2c1e12), smooth(0.55, 0.8, noise3(x * 0.6, 4, z * 0.6)));
    c.multiplyScalar(0.7 + noise3(x * 3, 2, z * 3) * 0.6);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.computeVertexNormals();
  const ground = mesh(g, M.rock, false);
  ground.name = "ground";
  env.add(ground);

  const nearPlant = (p: THREE.Vector3, d: number) => predators.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < d);
  const spot = (minPlant: number, rMin = 0, rMax = RADIUS) => {
    for (let k = 0; k < 40; k++) {
      const a = r() * Math.PI * 2, rr = Math.sqrt(lerp(rMin * rMin, rMax * rMax, r()));
      const p = V(Math.cos(a) * rr, 0, Math.sin(a) * rr);
      if (!nearPlant(p, minPlant)) {
        p.y = groundHeight(p.x, p.z) - 0.03;
        return p;
      }
    }
    return V(rMax, 0, 0);
  };
  const spots = (n: number, minPlant: number, s0: number, s1: number, rMin = 0, rMax = RADIUS) =>
    Array.from({ length: n }, () => ({ p: spot(minPlant, rMin, rMax), s: lerp(s0, s1, r()), r: r() * 6.28, tint: 0.7 + r() * 0.6 }));

  // ---- grass clumps (solid triangular-section blades)
  const clumpGeo = (seed: number, h: number) => {
    const rr = rng(seed);
    const list: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++) {
      const a = rr() * 6.28, lean = 0.1 + rr() * 0.35, hh = h * (0.5 + rr() * 0.7);
      const b = V(Math.cos(a) * rr() * 0.14, 0, Math.sin(a) * rr() * 0.14);
      list.push(staticTube(
        curvePath([b, b.clone().add(V(Math.cos(a) * lean * 0.3, hh * 0.65, Math.sin(a) * lean * 0.3)), b.clone().add(V(Math.cos(a) * lean, hh * (0.95 - lean * 0.4), Math.sin(a) * lean))]),
        4, 3, (t) => 0.016 * (1 - t) + 0.0012, grad(0x18300c, 0x3f6a1c, 0x8aa83c), 1,
      ));
    }
    return merge(list);
  };
  const grassMat = windy(M.foliage, 0.16);
  scatter(env, clumpGeo(1, 0.42), grassMat, spots(1500, 0.9, 0.6, 1.3));
  scatter(env, clumpGeo(2, 0.68), grassMat, spots(700, 1.8, 0.6, 1.3));
  scatter(env, clumpGeo(3, 0.3), grassMat, spots(900, 0.5, 0.7, 1.2, 0, 22));

  // ---- ferns
  const fern = () => {
    const list: THREE.BufferGeometry[] = [];
    const leaflet = petalGeo({ len: 0.3, width: 0.09, a0: 0.15, curl: -0.6, cup: 0.3, serr: 0.4, serrN: 6, tip: 1.4 }, (_u, v, s, cc) => void cc.set(0x1c4a18).lerp(col(0x6aa030), v).multiplyScalar(s > 0 ? 1 : 0.7), 0.016, 2, 5);
    for (let f = 0; f < 7; f++) {
      const a = (f / 7) * 6.28 + f * 0.2, d = V(Math.cos(a), 0, Math.sin(a));
      const path = curvePath([V(), d.clone().multiplyScalar(0.35).setY(0.7), d.clone().multiplyScalar(0.85).setY(0.82), d.clone().multiplyScalar(1.3).setY(0.4)]);
      list.push(staticTube(path, 9, 4, (t) => 0.022 * (1 - t) + 0.004, grad(0x2a3a12, 0x5a8028), 1));
      for (let i = 1; i < 14; i++) {
        const t = i / 15, p = path(t, V()), tan = path(t + 0.02, V()).sub(p).normalize();
        for (const s of [-1, 1]) {
          const side = V().crossVectors(tan, V(0, 1, 0)).normalize().multiplyScalar(s).addScaledVector(tan, 0.7).normalize();
          const q = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), side);
          list.push(leaflet.clone().applyMatrix4(new THREE.Matrix4().compose(p, q, V(1, 1, 1).multiplyScalar(1.1 - t * 0.8))));
        }
      }
    }
    leaflet.dispose();
    return merge(list);
  };
  scatter(env, fern(), windy(M.foliage, 0.045), spots(130, 2.6, 0.5, 1.25, 3), true);

  // ---- broad-leaf shrubs
  const shrub = (c0: number, c1: number) => {
    const list: THREE.BufferGeometry[] = [];
    const leaf = petalGeo({ len: 0.5, width: 0.3, a0: 0.3, curl: -0.9, cup: 0.25, tip: 1.3, baseW: 0.1 }, (u, v, s, cc) => void cc.set(c0).lerp(col(c1), v).multiplyScalar((s > 0 ? 1 : 0.65) * (1 + 0.5 * Math.exp(-u * u * 80))), 0.022, 4, 8);
    const rr = rng(c0);
    for (let st = 0; st < 6; st++) {
      const a = rr() * 6.28, d = V(Math.cos(a), 0, Math.sin(a));
      const path = curvePath([V(), d.clone().multiplyScalar(0.15).setY(0.5), d.clone().multiplyScalar(0.3 + rr() * 0.4).setY(0.7 + rr() * 0.5)]);
      list.push(staticTube(path, 10, 5, (t) => 0.025 * (1 - t) + 0.006, grad(0x3a2c1c, 0x3f5a22), 1));
      for (let i = 0; i < 7; i++) {
        const l = leaf.clone();
        l.rotateY(rr() * 6.28);
        const p = path(0.3 + i * 0.116, V());
        l.translate(p.x, p.y, p.z);
        list.push(l);
      }
    }
    leaf.dispose();
    return merge(list);
  };
  const leafWind = windy(M.foliage, 0.05);
  scatter(env, shrub(0x183c18, 0x4a7a2a), leafWind, spots(100, 3, 0.6, 1.5, 4), true);
  scatter(env, shrub(0x2a2038, 0x6a5a30), leafWind, spots(45, 3, 0.6, 1.3, 5), true);

  // dense undergrowth ring that closes off the horizon
  scatter(env, shrub(0x0e2816, 0x2c5a2a), leafWind, spots(260, 3, 1.8, 4.2, 27, 46));
  scatter(env, fern(), grassMat, spots(70, 3, 1.6, 3.2, 26, 42));

  // ---- ordinary flowers: the camouflage the predators hide among
  const flower = (petal: number, tip: number, n: number, len: number, wid: number, h: number, a0: number) => {
    const list: THREE.BufferGeometry[] = [];
    const leafs: THREE.BufferGeometry[] = [];
    for (let k = 0; k < 4; k++) {
      const x = (r() - 0.5) * 0.6, z = (r() - 0.5) * 0.6, hh = h * (0.6 + r() * 0.6);
      const top = V(x * 1.4, hh, z * 1.4);
      list.push(staticTube(curvePath([V(x, 0, z), V(x * 1.1, hh * 0.6, z * 1.1), top]), 6, 4, () => 0.014, grad(0x254014, 0x4a7022), 1));
      const p = petalGeo({ len, width: wid, a0, curl: -0.4, cup: 0.35, tip: 1.1 }, (u, v, _s, cc) => void cc.set(petal).lerp(col(tip), smooth(0.4, 1, v)).multiplyScalar(1 - 0.3 * Math.exp(-u * u * 50) * (1 - v)), 0.014, 2, 6);
      for (let i = 0; i < n; i++) {
        const q = p.clone().rotateY((i / n) * 6.28 + k);
        q.translate(top.x, top.y, top.z);
        list.push(q);
      }
      p.dispose();
      list.push(blob(len * 0.22, 4, 0.3, 4, (_p, nn, cc) => cc.set(0xe8a818).multiplyScalar(0.6 + nn)).translate(top.x, top.y + 0.02, top.z));
      const lf = petalGeo({ len: 0.35, width: 0.1, a0: 0.8, curl: -1.2, cup: 0.3 }, (_u, v, _s, cc) => void cc.set(0x1e4416).lerp(col(0x5a8a2a), v), 0.012, 2, 5);
      lf.rotateY(r() * 6.28);
      lf.translate(x, 0.05, z);
      leafs.push(lf);
    }
    return merge([...list, ...leafs]);
  };
  const fm = windy(M.foliage, 0.09);
  const types = [
    flower(0x2448e0, 0x78b0ff, 6, 0.14, 0.09, 0.45, 0.5), // blue clusters
    flower(0xc83c8a, 0xff9ac8, 8, 0.22, 0.12, 0.65, 0.35), // pink (mimics lily / runner)
    flower(0xf0e4e8, 0xe890c8, 5, 0.26, 0.18, 0.8, 0.55), // white-pink (mimics snapper / orchid)
    flower(0xd84a50, 0xffb048, 6, 0.24, 0.17, 0.55, 0.25), // salmon (mimics honeyneedle)
    flower(0x7a1cb0, 0xd850e0, 7, 0.3, 0.13, 0.9, 0.3),
  ];
  const counts = [110, 55, 45, 40, 40];
  types.forEach((t, i) => scatter(env, t, fm, spots(counts[i], 2.4, 0.6, 1.25, 1.5, 28)));
  // dense decoy beds right around each predator
  const match = [2, 3, 1, 2, 2, 1];
  predators.forEach((q, i) => {
    const bed = Array.from({ length: 11 }, (_, k) => {
      const a = (k / 11) * 6.28 + r() * 0.4, rr = 2.3 + r() * 1.6;
      const p = V(q.x + Math.cos(a) * rr, -0.04, q.z + Math.sin(a) * rr);
      return { p, s: 0.7 + r() * 0.7, r: r() * 6.28 };
    });
    scatter(env, types[match[i]], fm, bed);
  });

  // ---- rocks & mushrooms
  const rockG = blob(0.5, 18, 0.55, 2.2, (p, n, cc) => cc.set(0x34342c).multiplyScalar(0.5 + n).lerp(col(0x2c4818), smooth(0.15, 0.4, p.y)));
  rockG.scale(1, 0.65, 1);
  scatter(env, rockG, M.rock, spots(70, 3, 0.2, 1.4, 3), true);
  const shroomList: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 6; k++) {
    const x = (r() - 0.5) * 0.7, z = (r() - 0.5) * 0.7, h = 0.1 + r() * 0.22;
    shroomList.push(staticTube(curvePath([V(x, 0, z), V(x + 0.02, h * 0.5, z), V(x, h, z)]), 8, 7, (t) => 0.025 - t * 0.008, grad(0xb0a080, 0xe8dcc0), 1));
    const cap = new THREE.SphereGeometry(0.05 + h * 0.25, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
    const under = new THREE.CircleGeometry((0.05 + h * 0.25) * Math.sin(Math.PI * 0.55), 14);
    under.rotateX(Math.PI / 2);
    under.translate(0, (0.05 + h * 0.25) * Math.cos(Math.PI * 0.55), 0);
    for (const part of [cap, under]) {
      const n = part.getAttribute("position").count;
      const arr = new Float32Array(n * 3);
      const cc = col(part === cap ? 0x3ab8b0 : 0xc8d8c0);
      for (let i = 0; i < n; i++) arr.set([cc.r, cc.g, cc.b], i * 3);
      part.setAttribute("color", new THREE.BufferAttribute(arr, 3));
      part.translate(x, h, z);
      shroomList.push(part);
    }
  }
  scatter(env, merge(shroomList), M.foliage, spots(60, 2, 0.7, 1.6, 4));

  // ---- giant background growth: curling toothed leaves, trunks, hanging lianas
  const giantLeaf = () => {
    const path = curvePath([V(), V(0.5, 3, 0), V(1.8, 4.8, 0.2), V(3.6, 4.6, 0), V(4.3, 3.2, -0.2)]);
    const list = [staticTube(path, 50, 10, (t) => 0.36 * (1 - t) + 0.02, grad(0x0c1c12, 0x1c3a22, 0x3a5a28), 6)];
    const tooth = spikeGeo(0.55, 0.11, 0.35, 0x14301c, 0x90a860, 7, 6);
    for (let i = 0; i < 18; i++) {
      const t = 0.12 + i * 0.048, p = path(t, V()), tan = path(Math.min(1, t + 0.01), V()).sub(p).normalize();
      const out = V(-tan.y, tan.x, 0).normalize();
      for (const s of [-0.5, 0.5]) list.push(placed(tooth, p.clone().addScaledVector(out, 0.2 * (1 - t)), out.clone().add(V(0, 0, s)).addScaledVector(tan, 0.6), 1.2 - t * 0.7));
    }
    tooth.dispose();
    return merge(list);
  };
  scatter(env, giantLeaf(), windy(M.foliage, 0.006), Array.from({ length: 44 }, (_, i) => {
    const a = (i / 44) * 6.28 + r() * 0.1, rr = 21 + r() * 10;
    return { p: V(Math.cos(a) * rr, -0.3, Math.sin(a) * rr), s: 0.7 + r() * 0.9, r: r() * 6.28, tint: 0.6 + r() * 0.5 };
  }));
  const trunkPath = curvePath([V(), V(0.3, 4, 0.1), V(-0.3, 9, -0.2), V(0.2, 15, 0)]);
  const trunkParts = [staticTube(trunkPath, 40, 16, (t, a) => lerp(1.15, 0.45, smooth(0, 0.3, t)) * (1 + 0.16 * Math.sin(a * 7 + t * 9)), grad(0x141810, 0x252a1a, 0x1c2416), 8)];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * 6.28, d = V(Math.cos(a), 0, Math.sin(a));
    trunkParts.push(staticTube(curvePath([V(0, 1.3, 0), d.clone().multiplyScalar(1.2).setY(0.3), d.clone().multiplyScalar(2.6).setY(-0.2)]), 14, 8, (t) => 0.4 * (1 - t) + 0.05, grad(0x181a10, 0x262c18), 2));
  }
  scatter(env, merge(trunkParts), M.bark, Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * 6.28 + r() * 0.15, rr = 30 + r() * 16;
    return { p: V(Math.cos(a) * rr, -0.2, Math.sin(a) * rr), s: 0.7 + r() * 0.8, r: r() * 6.28 };
  }));
  const liana: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 40; i++) {
    const a = r() * 6.28, rr = 22 + r() * 14, p = V(Math.cos(a) * rr, 8 + r() * 6, Math.sin(a) * rr);
    const q = p.clone().add(V((r() - 0.5) * 9, r() * 2, (r() - 0.5) * 9));
    liana.push(staticTube(curvePath([p, p.clone().lerp(q, 0.5).add(V(0, -3 - r() * 4, 0)), q]), 30, 5, () => 0.05 + r() * 0.0, grad(0x102014, 0x24401c), 6));
  }
  env.add(mesh(merge(liana), M.bark, false));

  // ---- drifting spores (tiny solid polyhedra)
  const sporeGeo = new THREE.IcosahedronGeometry(0.018, 0);
  const sporeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 2.4, 1.6) });
  const spores = new THREE.InstancedMesh(sporeGeo, sporeMat, 320);
  const base = Array.from({ length: 320 }, () => ({ p: V((r() - 0.5) * 44, 0.3 + r() * 5, (r() - 0.5) * 44), ph: r() * 6.28, s: 0.4 + r() * 1.1 }));
  spores.frustumCulled = false;
  env.add(spores);
  const m4 = new THREE.Matrix4();
  const update = (time: number) => {
    base.forEach((b, i) => {
      orient(V(b.p.x + Math.sin(time * 0.2 + b.ph) * 0.8, b.p.y + Math.sin(time * 0.5 + b.ph * 2) * 0.35, b.p.z + Math.cos(time * 0.17 + b.ph) * 0.8), V(0, 1, 0), b.s * (0.7 + 0.3 * Math.sin(time * 2 + b.ph)), undefined, m4);
      spores.setMatrixAt(i, m4);
    });
    spores.instanceMatrix.needsUpdate = true;
  };
  return { group: env, ground, update };
}
