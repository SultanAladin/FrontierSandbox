import * as THREE from "three";
import { barkColor, barkRadius, blob, broad, gradient, horn, merge, mesh, petal, pointed, staticTube, PetalSpec } from "./geo";
import { MAT } from "./materials";
import { C, V, fbm, lerp, ramp, rng } from "./util";

export const windUniform = { value: 0 };

function swaying(base: THREE.MeshPhysicalMaterial, amp: number) {
  const m = base.clone();
  const sss = base.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    sss.call(m, sh, r);
    sh.uniforms.uTime = windUniform;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
        float ph = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.9;
        float h = max(position.y, 0.0);
        transformed.x += sin(uTime * 1.6 + ph) * h * h * ${amp.toFixed(3)};
        transformed.z += cos(uTime * 1.2 + ph * 1.3) * h * h * ${(amp * 0.6).toFixed(3)};
        #endif`
      );
  };
  m.customProgramCacheKey = () => "sway" + base.uuid + amp;
  return m;
}

/** Extract a single baked geometry from a petal (no morph), transformed into place. */
function leafGeo(spec: PetalSpec, pos: THREE.Vector3, az: number, tilt = 0) {
  const p = petal({ segU: 8, segV: 4, ...spec }, null, MAT.leaf());
  const g = (p.children[0] as THREE.Mesh).geometry;
  g.applyMatrix4(new THREE.Matrix4().compose(pos, new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, az, 0, "YXZ")), V(1, 1, 1)));
  return g;
}

const stemGeo = (pts: THREE.Vector3[], r: number, col: number) => {
  const g = staticTube(pts, { radius: (t) => r * (1 - t * 0.6), color: gradient(col, col, 0.2), segs: 14, radial: 6 }, MAT.leaf()).geometry;
  return g;
};

function flowerGeo(seed: number, petals: number, len: number, wid: number, base: number, tip: number, closed: number, height: number) {
  const R = rng(seed);
  const parts: THREE.BufferGeometry[] = [];
  const stems: [number, number, number][] = [[0, height, 0], [0.22, height * 0.65, 0.12], [-0.2, height * 0.45, -0.1]];
  stems.forEach(([x, y, z], s) => {
    parts.push(stemGeo([V(0, 0, 0), V(x * 0.4, y * 0.6, z * 0.4), V(x, y, z)], 0.028, 0x36561c));
    const k = s ? 0.6 : 1;
    for (let i = 0; i < petals; i++)
      parts.push(
        leafGeo(
          { len: len * k, wid: wid * k, thick: 0.02, bend: closed > 0.5 ? [0.55, -0.9] : [1.05, 0.2], cup: 0.5, shape: broad, color: (u) => ramp([[0, C(base)], [1, C(tip)]], u + R() * 0.02) },
          V(x, y, z), (i / petals) * Math.PI * 2 + s
        )
      );
  });
  for (let i = 0; i < 7; i++)
    parts.push(leafGeo({ len: 0.34 + R() * 0.2, wid: 0.15, thick: 0.015, bend: [0.7, 1.0], cup: 0.4, color: (u) => ramp([[0, C(0x1c3410)], [1, C(0x5a7c2a)]], u) }, V(0, 0.02, 0), i * 2.4));
  return merge(parts);
}

function fernGeo() {
  const R = rng(3);
  const parts: THREE.BufferGeometry[] = [];
  for (let f = 0; f < 8; f++) {
    const a = (f / 8) * Math.PI * 2 + R() * 0.4;
    const L = 1 + R() * 0.5, H = 0.55 + R() * 0.4;
    const curve = new THREE.CatmullRomCurve3([V(0, 0, 0), V(Math.sin(a) * L * 0.25, H, Math.cos(a) * L * 0.25), V(Math.sin(a) * L * 0.65, H * 1.15, Math.cos(a) * L * 0.65), V(Math.sin(a) * L, H * 0.55, Math.cos(a) * L)]);
    parts.push(stemGeo(curve.getPoints(10), 0.022, 0x2c4a18));
    for (let i = 2; i < 13; i++) {
      const u = i / 13.5;
      const p = curve.getPointAt(u);
      for (const s of [-1, 1])
        parts.push(leafGeo({ len: 0.28 * (1 - u * 0.65), wid: 0.075 * (1 - u * 0.5), thick: 0.01, bend: [1.45, 0.5], cup: 0.4, segU: 4, segV: 2, color: (q) => ramp([[0, C(0x1c4018)], [1, C(0x58903a)]], q * 0.7 + u * 0.3) }, p, a + s * 1.25));
    }
  }
  return merge(parts);
}

function bushGeo(seed: number, dark: number, light: number, size: number, serr: number) {
  const R = rng(seed);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 26; i++) {
    const low = i < 12;
    parts.push(
      leafGeo(
        {
          len: size * (0.5 + R() * 0.45), wid: size * 0.28, thick: 0.02, bend: [low ? 0.7 : 0.15 + R() * 0.4, 0.9], cup: 0.45, shape: pointed, jag: serr ? { count: 6, depth: serr } : undefined,
          color: (u, v) => ramp([[0, C(dark)], [1, C(light)]], u + fbm(u * 6, v * 6, i) * 0.3 - 0.15).offsetHSL(0, 0, Math.abs(v) < 0.1 ? 0.07 : 0),
        },
        V((R() - 0.5) * 0.25, low ? 0 : R() * size * 0.3, (R() - 0.5) * 0.25), i * 2.39996
      )
    );
  }
  return merge(parts);
}

function grassClump(seed: number) {
  const R = rng(seed);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) {
    const a = R() * 6.28, r = R() * 0.22, h = 0.16 + R() * 0.34, lean = 0.05 + R() * 0.18;
    const P = (k: number, y: number) => V(Math.cos(a) * (r + k), y, Math.sin(a) * (r + k));
    parts.push(horn([P(0, 0), P(lean * 0.3, h * 0.65), P(lean, h)], 0.018, C(0x163014), C(i % 4 ? 0x659a34 : 0xa8b850), 3, 4));
  }
  return merge(parts);
}

function scatter(geo: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[], shadows = true) {
  // one instanced mesh per compass sector so the camera can cull what it cannot see
  const sectors: THREE.Matrix4[][] = Array.from({ length: 8 }, () => []);
  list.forEach((x) => sectors[Math.min(7, Math.floor(((Math.atan2(x.elements[14], x.elements[12]) + Math.PI) / (Math.PI * 2)) * 8))].push(x));
  const group = new THREE.Group();
  for (const part of sectors) {
    if (!part.length) continue;
    const m = new THREE.InstancedMesh(geo, mat, part.length);
    part.forEach((x, i) => m.setMatrixAt(i, x));
    m.castShadow = shadows;
    m.receiveShadow = true;
    m.computeBoundingSphere();
    group.add(m);
  }
  return group;
}

export function skyDome(top: number, mid: number, bottom: number, radius = 90) {
  const g = new THREE.SphereGeometry(radius, 32, 20);
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / radius;
    const glow = Math.pow(Math.max(0, 1 - Math.abs(y - 0.18) * 3), 2) * fbm(p.getX(i) * 0.07, y * 3, p.getZ(i) * 0.07);
    ramp([[-0.1, C(bottom)], [0.15, C(mid)], [0.8, C(top)]], y).lerp(C(0x8fd8b0), glow * 0.45).toArray(col, i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false }));
}

/** Soil plinth with sparse turf for the specimen lab. */
export function buildStage() {
  const g = new THREE.Group();
  const geo = new THREE.CylinderGeometry(7, 6.4, 0.6, 128, 1, true);


  const rings = new THREE.RingGeometry(0.01, 7, 128, 60).rotateX(-Math.PI / 2);
  const p = rings.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    ramp([[0.3, C(0x241a10)], [0.5, C(0x2a3418)], [0.7, C(0x40562a)]], fbm(x * 0.8, z * 0.8, 3)).multiplyScalar(0.75 + fbm(x * 6, z * 6, 1) * 0.5).toArray(col, i * 3);
  }
  rings.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const floor = new THREE.Mesh(rings, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
  floor.position.y = -0.02;
  floor.receiveShadow = true;
  const side = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x1a120c, roughness: 1 }));
  side.position.y = -0.34;
  const R = rng(5);
  const list: THREE.Matrix4[] = [];
  for (let i = 0; i < 90; i++) {
    const a = R() * 6.28, r = 2.8 + Math.sqrt(R()) * 3.8, s = 0.35 + R() * 0.45;
    list.push(new THREE.Matrix4().compose(V(Math.cos(a) * r, -0.03, Math.sin(a) * r), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), R() * 6), V(s, s, s)));
  }
  const turf = MAT.leaf().clone();
  turf.map = turf.bumpMap = null;
  g.add(floor, side, scatter(grassClump(3), turf, list, false));

  return g;
}

export function buildField(spots: THREE.Vector3[]) {
  const root = new THREE.Group();
  const R = rng(99);
  root.add(skyDome(0x071a1c, 0x2c6258, 0x0c201a));

  // terrain
  const gg = new THREE.PlaneGeometry(130, 130, 220, 220);
  gg.rotateX(-Math.PI / 2);
  const p = gg.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), d = Math.hypot(x, z);
    p.setY(i, -0.04 + (fbm(x * 0.5, z * 0.5, 0) - 0.5) * 0.09 + Math.max(0, d - 24) * 0.16 * fbm(x * 0.1, z * 0.1, 2));
    ramp([[0.3, C(0x1f1a0e)], [0.5, C(0x243d16)], [0.68, C(0x46692a)]], fbm(x * 0.35, z * 0.35, 5)).multiplyScalar(0.8 + fbm(x * 3, z * 3, 1) * 0.4).toArray(col, i * 3);
  }
  gg.setAttribute("color", new THREE.BufferAttribute(col, 3));
  gg.computeVertexNormals();
  const ground = new THREE.Mesh(gg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
  ground.receiveShadow = true;
  root.add(ground);

  const M = (x: number, z: number, s: number, ry = R() * 6.28, y = -0.03) => new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), ry), V(s, s, s));
  const clear = (x: number, z: number, r: number) => spots.every((s) => Math.hypot(x - s.x, z - s.z) > r);
  const field = (n: number, rMin: number, rMax: number, keep: number, s0: number, s1: number) => {
    const out: THREE.Matrix4[] = [];
    let guard = 0;
    while (out.length < n && guard++ < n * 20) {
      const a = R() * 6.28, r = Math.sqrt(lerp(rMin * rMin, rMax * rMax, R()));
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (clear(x, z, keep)) out.push(M(x, z, lerp(s0, s1, R())));
    }
    return out;
  };

  const leafSway = swaying(MAT.leaf(), 0.09);
  const grassMat = swaying(MAT.leaf(), 0.45);
  grassMat.map = null;
  grassMat.bumpMap = null;
  root.add(scatter(grassClump(1), grassMat, field(900, 0, 24, 0.9, 0.7, 1.15), false));
  root.add(scatter(grassClump(2), grassMat, field(900, 3, 30, 1.6, 0.8, 1.5), false));
  root.add(scatter(fernGeo(), leafSway, field(34, 6, 24, 3.6, 0.55, 1.15)));
  root.add(scatter(bushGeo(4, 0x17300f, 0x4f7c2c, 0.9, 0), leafSway, field(30, 8, 25, 3.8, 0.6, 1.3)));
  root.add(scatter(bushGeo(8, 0x2a1026, 0x7a3458, 0.8, 0.25), leafSway, field(12, 9, 24, 3.6, 0.6, 1.1)));

  // ordinary flowers that mimic each predator's colours: the camouflage
  const decoys: [THREE.BufferGeometry, number][] = [
    [flowerGeo(1, 5, 0.34, 0.2, 0xe8e4d0, 0xd870b0, 1, 1.15), 0],
    [flowerGeo(2, 6, 0.24, 0.2, 0xa01868, 0xf07a80, 0, 0.95), 1],
    [flowerGeo(3, 8, 0.3, 0.14, 0xf06a28, 0xe02c6a, 0, 0.18), 2],
    [flowerGeo(4, 6, 0.3, 0.17, 0x8a1c60, 0xf4a0cc, 0, 0.8), 3],
    [flowerGeo(5, 4, 0.34, 0.26, 0xffffff, 0xe070b8, 1, 1.3), 4],
    [flowerGeo(6, 5, 0.3, 0.18, 0x6a2a90, 0xff4a86, 1, 0.65), 5],
  ];
  const flowerMat = swaying(MAT.petal(), 0.07);
  decoys.forEach(([geo, i]) => {
    const list: THREE.Matrix4[] = [];
    const s = spots[i];
    // companions beside and behind each predator, never in front of it
    const back = s.clone().setY(0).normalize();
    const side = V(-back.z, 0, back.x);
    for (let k = 0; k < 7; k++) {
      const q = s.clone().addScaledVector(side, (k % 2 ? 1 : -1) * (1.7 + R() * 1.6)).addScaledVector(back, -0.4 + R() * 2.6);
      list.push(M(q.x, q.z, 0.7 + R() * 0.5));
    }
    for (let k = 0; k < 4; k++) {
      const a = R() * 6.28, r = 3 + R() * 18;
      if (clear(Math.cos(a) * r, Math.sin(a) * r, 3.4)) list.push(M(Math.cos(a) * r, Math.sin(a) * r, 0.6 + R() * 0.5));
    }
    root.add(scatter(geo, flowerMat, list));
  });
  root.add(scatter(flowerGeo(7, 5, 0.11, 0.1, 0x1a2a9a, 0x58b0ff, 0, 0.36), flowerMat, field(70, 3, 22, 2.8, 0.6, 1.2), false));
  root.add(scatter(flowerGeo(8, 5, 0.1, 0.09, 0xc06a00, 0xffd850, 0, 0.3), flowerMat, field(45, 3, 22, 2.8, 0.6, 1.2), false));

  // cover: each hunter sits inside a thicket of ordinary growth, open only toward the middle of the field
  const nearFern: THREE.Matrix4[] = [], nearBush: THREE.Matrix4[] = [], nearTuft: THREE.Matrix4[] = [], nearPlum: THREE.Matrix4[] = [];
  spots.forEach((s, i) => {
    const inward = Math.atan2(-s.z, -s.x);
    const ring = (list: THREE.Matrix4[], n: number, r0: number, r1: number, s0: number, s1: number, gap: number) => {
      for (let k = 0; k < n; k++) {
        const a = inward + gap + (k / Math.max(1, n - 1)) * (Math.PI * 2 - gap * 2) + (R() - 0.5) * 0.25;
        const r = lerp(r0, r1, R());
        list.push(M(s.x + Math.cos(a) * r, s.z + Math.sin(a) * r, lerp(s0, s1, R())));
      }
    };
    ring(nearFern, 9, 2.2, 3.3, 0.55, 1.0, 0.95);
    ring(i === 1 || i === 5 ? nearPlum : nearBush, 6, 2.7, 3.7, 0.7, 1.25, 1.25);
    ring(nearTuft, i === 2 ? 26 : 34, i === 2 ? 1.2 : 0.9, 2.4, 0.9, 1.6, 0.35);
  });
  root.add(scatter(fernGeo(), leafSway, nearFern));
  root.add(scatter(bushGeo(21, 0x17300f, 0x5a8a30, 0.95, 0.15), leafSway, nearBush));
  root.add(scatter(bushGeo(22, 0x2a1026, 0x8a3a60, 0.85, 0.2), leafSway, nearPlum));
  root.add(scatter(grassClump(5), grassMat, nearTuft, false));

  // mossy rocks and mushrooms
  const rock = blob(0.5, 0.34, 0.45, 0.8, 2.2, (n, d) => C(0x3c423c).lerp(C(0x3f5c20), Math.max(0, n.y + d - 0.25)), 28);
  root.add(scatter(rock, MAT.bark(), field(40, 5, 27, 3.2, 0.25, 1.2)));
  const shroom = merge([
    horn([V(0, 0, 0), V(0.02, 0.18, 0), V(0, 0.3, 0)], 0.055, C(0xd8ccb0), C(0xe8e0c8), 8, 6),
    blob(0.14, 0.08, 0.14, 0.2, 3, (n) => (n.y < 0 ? C(0xe0d0b0) : C(0x9a3418).offsetHSL(0, 0, fbm(n.x * 6, n.z * 6, 1) > 0.62 ? 0.35 : 0)), 16).translate(0, 0.26, 0),
  ]);
  root.add(scatter(shroom, MAT.wet(), field(60, 4, 24, 2.4, 0.4, 1.1), false));

  // trees: twisted trunks, buttress roots, canopy of real leaves
  const trunkParts: THREE.BufferGeometry[] = [];
  const bark = barkColor(0x14100c, 0x5a4c3a, 0x2c4a1c, 1.3);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * 6.28;
    trunkParts.push(staticTube([V(Math.cos(a) * 1.7, -0.2, Math.sin(a) * 1.7), V(Math.cos(a) * 0.65, 0.45, Math.sin(a) * 0.65), V(Math.cos(a + 0.8) * 0.3, 2, Math.sin(a + 0.8) * 0.3), V(Math.cos(a + 2) * 0.3, 5, Math.sin(a + 2) * 0.3), V(Math.cos(a + 2.6) * 1.6, 9, Math.sin(a + 2.6) * 1.6)], { radius: barkRadius(0.36, 0.2, k), color: bark, segs: 40, radial: 12, uvLen: 2 }, MAT.bark()).geometry);
  }
  const trees: THREE.Matrix4[] = [];
  for (let i = 0; i < 34; i++) {
    const a = (i / 34) * 6.28 + R() * 0.12, r = 20 + R() * 13;
    trees.push(M(Math.cos(a) * r, Math.sin(a) * r, 0.7 + R() * 0.8, R() * 6, -0.1));
  }
  root.add(scatter(merge(trunkParts), MAT.bark(), trees, false));
  const canopy: THREE.Matrix4[] = [];
  trees.forEach((t) => {
    const at = V().setFromMatrixPosition(t), s = V().setFromMatrixScale(t).x;
    for (let k = 0; k < 4; k++) canopy.push(M(at.x + (R() - 0.5) * 6 * s, at.z + (R() - 0.5) * 6 * s, 1.8 + R() * 1.6, R() * 6, (5.5 + R() * 3.5) * s));
  });
  root.add(scatter(bushGeo(12, 0x0c2410, 0x2c5a28, 1.3, 0), leafSway, canopy, false));
  // giant serrated curling fronds behind the field
  const giant = bushGeo(15, 0x0e2614, 0x3c6c30, 2.2, 0.3);
  const giants: THREE.Matrix4[] = [];
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * 6.28 + 0.14, r = 17 + R() * 3;
    giants.push(M(Math.cos(a) * r, Math.sin(a) * r, 1 + R() * 0.8));
  }
  root.add(scatter(giant, leafSway, giants, false));

  // drifting spores: tiny solid beads
  const motes = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.014, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 3.2, 1.8) }), 260);
  const seeds = Array.from({ length: 260 }, () => [(R() - 0.5) * 40, 0.3 + R() * 4, (R() - 0.5) * 40, R() * 6.28]);
  const mm = new THREE.Matrix4();
  const animate = (t: number) => {
    windUniform.value = t;
    seeds.forEach(([x, y, z, ph], i) => {
      mm.makeTranslation(x + Math.sin(t * 0.3 + ph) * 0.8, y + Math.sin(t * 0.7 + ph * 2) * 0.25, z + Math.cos(t * 0.25 + ph) * 0.8);
      motes.setMatrixAt(i, mm);
    });
    motes.instanceMatrix.needsUpdate = true;
  };
  motes.frustumCulled = false;
  root.add(motes);
  animate(0);
  void mesh;
  return { root, animate, ground };
}
