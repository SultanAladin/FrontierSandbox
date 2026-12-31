import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { LeafSite, Plant } from "../sim/plant";
import { type LeafBridge, leafOutline, makePoint } from "../sim/surface";

// ------------------------------------------------------------------ material
// Leaves carry no image maps. Veins are modelled into the mesh: every row of
// vertices follows a side vein from the midrib to the rim. Light that enters
// the far side of the blade glows through it, except where veins block it.

export const leafTime = { value: 0 };

export function leafMaterial(opts: { wind: boolean }) {
  const m = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.56,
    specularIntensity: 0.4,
    clearcoat: 0.1,
    clearcoatRoughness: 0.42,
    envMapIntensity: 0.7,
  });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = leafTime;
    s.vertexShader = s.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute float aVein; varying float vVein; uniform float uTime;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vVein = aVein;
        ${
          opts.wind
            ? `#ifdef USE_INSTANCING
              float ph = instanceMatrix[3].x * 0.21 + instanceMatrix[3].y * 0.13;
              float k = max(0.0, position.z - 0.15);
              transformed.y += k * k * 0.045 * sin(uTime * 1.7 + ph);
              transformed.y += position.x * k * 0.05 * sin(uTime * 2.6 + ph * 1.7);
            #endif`
            : ""
        }`,
      );
    // a blade this thin should not shade itself, only be shaded by others
    s.vertexShader = s.vertexShader.replace(
      "#include <shadowmap_vertex>",
      `#include <shadowmap_vertex>
      #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
        vDirectionalShadowCoord[ 0 ].z -= 0.0042;
      #endif`,
    );
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying float vVein;`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        // hair-thin triangles can overshoot when edges are smoothed
        diffuseColor.rgb = clamp(diffuseColor.rgb, vec3(0.008), vec3(0.62));
        float vein = clamp(vVein, 0.0, 1.0);
        vec3 leafCore = diffuseColor.rgb;
        if (!gl_FrontFacing) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.17, 0.27, 0.11), 0.5);`,
      )
      .replace(
        "#include <lights_fragment_begin>",
        `#include <lights_fragment_begin>
        {
          float through = saturate(dot(-geometryNormal, directLight.direction) * 0.85 + 0.15);
          float toward = pow(saturate(dot(-geometryViewDir, directLight.direction)), 5.0);
          vec3 glow = vec3(0.21, 0.32, 0.028) * (0.32 + leafCore * 3.4);
          glow = mix(glow, vec3(0.07, 0.11, 0.02), vein * 0.85);
          reflectedLight.directDiffuse += directLight.color * glow * through * (0.17 + toward * 0.5);
        }`,
      );
  };
  m.customProgramCacheKey = () => `leaf${opts.wind}`;
  return m;
}

// ------------------------------------------------------------------ geometry

const C = (hex: number) => new THREE.Color(hex);
const deep = C(0x23501f);
const mid = C(0x3d7429);
const young = C(0x6d9836);
const veinC = C(0xa9c070);

interface Detail {
  rows: number[]; // positions between one side vein and the next
  cols: number[]; // positions from midrib to rim
}
const ULTRA: Detail = {
  rows: [0, 0.03, 0.08, 0.17, 0.3, 0.44, 0.58, 0.72, 0.84, 0.92, 0.97],
  cols: [
    0, 0.012, 0.035, 0.07, 0.11, 0.155, 0.2, 0.245, 0.29, 0.335, 0.38, 0.425,
    0.47, 0.515, 0.56, 0.605, 0.65, 0.695, 0.74, 0.785, 0.83, 0.875, 0.92, 0.965, 1,
  ],
};
const HIGH: Detail = {
  rows: [0, 0.045, 0.13, 0.3, 0.5, 0.7, 0.87, 0.955],
  cols: [0, 0.022, 0.07, 0.18, 0.32, 0.47, 0.62, 0.76, 0.88, 0.96, 1],
};
const MID: Detail = { rows: [0, 0.13, 0.5, 0.87], cols: [0, 0.05, 0.3, 0.65, 1] };
const LOW: Detail = { rows: [0, 0.5], cols: [0, 0.5, 1] };

interface Blade {
  width: number;
  veins: number;
  fold: number;
  droop: number;
  wave: number;
  heart: number;
  seed: number;
}

/** Shared vertex grid. `put` turns leaf coordinates into a position. */
function bladeGrid(
  d: Detail,
  veins: number,
  put: (side: number, q: number, b: number, bulge: number, out: number[]) => void,
) {
  const pos: number[] = [];
  const col: number[] = [];
  const vein: number[] = [];
  const idx: number[] = [];
  const qs: number[] = [];
  for (let v = 0; v < veins; v++)
    for (const p of d.rows) qs.push((v + p) / veins);
  qs.push(1);
  const nc = d.cols.length;
  const fine = nc > 20;
  const c = new THREE.Color();
  const p3: number[] = [0, 0, 0];
  for (const side of [-1, 1]) {
    const base = pos.length / 3;
    qs.forEach((q0, i) => {
      // veins crowd together toward the tip
      const q = 1 - Math.pow(1 - q0, 1.18);
      const p = i === qs.length - 1 ? 0 : d.rows[i % d.rows.length];
      const edge = Math.min(p, 1 - p);
      const isVein = Math.exp(-((edge / 0.036) ** 2));
      const pillow = Math.pow(Math.sin(Math.PI * p), 0.7);
      for (const b of d.cols) {
        const env = Math.min(1, b * 7) * (1 - 0.55 * b);
        // fine cross-veins bridge one side vein to the next like rungs
        const rung = fine
          ? Math.pow(0.5 + 0.5 * Math.cos(b * 69.8 + Math.sin(p * 9 + i) * 0.8), 5) *
            pillow * Math.min(1, b * 9)
          : 0;
        put(side, q, b, pillow * env - rung * 0.16, p3);
        pos.push(p3[0], p3[1], p3[2]);
        const rib = Math.exp(-((b / 0.03) ** 2));
        const k = Math.min(1, Math.max(isVein * (1 - 0.55 * b), rib, rung * 0.3));
        vein.push(k);
        c.copy(deep).lerp(mid, 0.25 + 0.5 * pillow * env + 0.18 * q);
        c.lerp(young, 0.5 * b * b * b + 0.16 * q);
        c.lerp(veinC, k * 0.62);
        col.push(c.r, c.g, c.b);
      }
      if (i < qs.length - 1)
        for (let j = 0; j < nc - 1; j++) {
          const a = base + i * nc + j;
          if (side > 0) idx.push(a, a + nc, a + 1, a + 1, a + nc, a + nc + 1);
          else idx.push(a, a + 1, a + nc, a + 1, a + nc + 1, a + nc);
        }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("aVein", new THREE.Float32BufferAttribute(vein, 1));
  g.setIndex(idx);
  return g;
}

function weldMidrib(g: THREE.BufferGeometry, cols: number) {
  // both halves share the midrib, so give them one common normal there
  g.computeVertexNormals();
  const n = g.getAttribute("normal") as THREE.BufferAttribute;
  const half = n.count / 2;
  for (let i = 0; i < half; i += cols) {
    const x = n.getX(i) + n.getX(i + half);
    const y = n.getY(i) + n.getY(i + half);
    const z = n.getZ(i) + n.getZ(i + half);
    const l = Math.hypot(x, y, z) || 1;
    n.setXYZ(i, x / l, y / l, z / l);
    n.setXYZ(i + half, x / l, y / l, z / l);
  }
}

/** One blade: base at the origin, pointing along +z, upper face toward +y. */
function blade(o: Blade, d: Detail) {
  const g = bladeGrid(d, o.veins, (side, q, b, bulge, out) => {
    const peak = 0.17;
    const f =
      q < peak
        ? Math.pow(Math.sin((Math.PI / 2) * (q / peak)), 0.72)
        : Math.pow(1 - Math.pow((q - peak) / (1 - peak), 1.9), 1.9);
    const lobe = o.heart * (q / 0.045) * Math.exp(1 - q / 0.045);
    const yEnd = 1 - (1 - q) * (1 - q) - lobe;
    const ripple =
      Math.sin(q * 23 + side * 1.3 + o.seed) * 0.6 +
      Math.sin(q * 41 + side + o.seed * 2) * 0.4;
    const x = o.width * f * b * (1 + 0.02 * ripple * b * b);
    const z = q + (yEnd - q) * Math.pow(b, 1.25);
    const y =
      o.fold * x * 0.9 -
      0.5 * x * x -
      o.droop * z * z +
      0.018 * bulge +
      o.wave * ripple * b * b * b * f;
    out[0] = side * x;
    out[1] = y;
    out[2] = z;
  });
  weldMidrib(g, d.cols.length);
  return g;
}

function tube(
  pts: THREE.Vector3[],
  r0: number,
  r1: number,
  seg: number,
  rad: number,
  color: THREE.Color,
) {
  const curve = new THREE.CatmullRomCurve3(pts);
  const g = new THREE.TubeGeometry(curve, seg, 1, rad, false);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const c = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= seg; i++) {
    curve.getPointAt(i / seg, c);
    const r = r0 + (r1 - r0) * (i / seg);
    for (let j = 0; j <= rad; j++) {
      const k = i * (rad + 1) + j;
      v.fromBufferAttribute(p, k).sub(c).multiplyScalar(r).add(c);
      p.setXYZ(k, v.x, v.y, v.z);
    }
  }
  g.deleteAttribute("uv");
  const n = p.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([color.r, color.g, color.b], i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setAttribute(
    "aVein",
    new THREE.BufferAttribute(new Float32Array(n).fill(1), 1),
  );
  return g;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function leafVariant(shape: number, d: Detail) {
  const thin = d === LOW ? 3 : d === MID ? 5 : 8;
  const steps = d === LOW ? 2 : 6;
  const parts: THREE.BufferGeometry[] = [];
  const stalk = C(0x6f9a3a);
  if (shape === 1) {
    // three leaflets, the way a real bean carries them
    const mk = (seed: number) =>
      blade(
        { width: 0.36, veins: 8, fold: 0.34, droop: 0.2, wave: 0.02, heart: 0.05, seed },
        d,
      );
    parts.push(
      tube([V(0, -0.02, 0), V(0, 0.05, 0.16), V(0, 0.06, 0.36), V(0, 0.05, 0.44)], 0.02, 0.011, steps, thin, stalk),
      mk(1).scale(0.62, 0.62, 0.62).translate(0, 0.05, 0.43),
      mk(3).scale(0.52, 0.52, 0.52).rotateY(1.16).translate(0.02, 0.055, 0.33),
      mk(5).scale(0.52, 0.52, 0.52).rotateY(-1.16).translate(-0.02, 0.055, 0.33),
    );
  } else {
    const o: Blade =
      shape === 0
        ? { width: 0.36, veins: 9, fold: 0.42, droop: 0.24, wave: 0.024, heart: 0.05, seed: 2 }
        : { width: 0.46, veins: 9, fold: 0.26, droop: 0.32, wave: 0.032, heart: 0.1, seed: 7 };
    parts.push(
      tube([V(0, -0.03, 0), V(0, 0.05, 0.12), V(0, 0.07, 0.24), V(0, 0.06, 0.3)], 0.024, 0.012, steps, thin, stalk),
      blade(o, d).scale(0.86, 0.86, 0.86).translate(0, 0.06, 0.29),
    );
  }
  return mergeGeometries(parts)!;
}

function tendrilGeometry() {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 90; i++) {
    const t = i / 90;
    const coil = Math.max(0, t - 0.32) / 0.68;
    const r = 0.13 * Math.sin(Math.min(1, coil * 3) * 1.57) * (1 - coil * 0.55);
    const a = coil * 26;
    pts.push(V(Math.cos(a) * r - r, Math.sin(a) * r + 0.12 * Math.sin(t * 2.4), t * 0.95));
  }
  return tube(pts, 0.02, 0.005, 150, 6, C(0x9dbb4c));
}

// ------------------------------------------------------------------ foliage

const LIMITS = [22, 95, 330, 1300];
const RANGE = [42, 120, 340, 1000];

export class Foliage {
  group = new THREE.Group();
  private sets: THREE.InstancedMesh[][] = [];
  private tendrils: THREE.InstancedMesh;
  private seen = new Map<LeafSite, { t: number; m: THREE.Matrix4; c: THREE.Color; fold: number }>();
  private mat = leafMaterial({ wind: true });
  private counts = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];

  constructor() {
    for (let s = 0; s < 3; s++) {
      this.sets.push(
        [ULTRA, HIGH, MID, LOW].map((d, l) => {
          const im = new THREE.InstancedMesh(leafVariant(s, d), this.mat, LIMITS[l]);
          im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          im.setColorAt(0, new THREE.Color(1, 1, 1));
          im.count = 0;
          im.frustumCulled = false;
          im.castShadow = l < 3;
          im.receiveShadow = l < 3;
          this.group.add(im);
          return im;
        }),
      );
    }
    this.tendrils = new THREE.InstancedMesh(tendrilGeometry(), this.mat, 160);
    this.tendrils.setColorAt(0, new THREE.Color(1, 1, 1));
    this.tendrils.count = 0;
    this.tendrils.frustumCulled = false;
    this.tendrils.castShadow = true;
    this.group.add(this.tendrils);
  }

  update(plant: Plant, cam: THREE.Vector3, now: number, dt: number) {
    for (const c of this.counts) c.fill(0);
    let nt = 0;
    const m = new THREE.Matrix4();
    const sc = new THREE.Matrix4();
    const x = new THREE.Vector3();
    for (let i = 0; i < plant.leafSites.length; i++) {
      const l = plant.leafSites[i];
      const dist = l.pos.distanceTo(cam);
      if (dist > RANGE[3]) continue;
      if (l.stem.length < l.s + 3) continue;
      let e = this.seen.get(l);
      if (!e) {
        x.crossVectors(l.up, l.dir).normalize();
        const mm = new THREE.Matrix4().makeBasis(x, l.up, l.dir);
        mm.setPosition(l.pos);
        const k = (Math.sin(l.s * 12.9 + l.size * 7) + 1) / 2;
        e = {
          t: dist > 420 ? now - 10 : now,
          m: mm,
          c: new THREE.Color().setRGB(0.8 + k * 0.42, 0.84 + k * 0.3, 0.72 + k * 0.3),
          fold: 1,
        };
        this.seen.set(l, e);
      }
      if (l.folded && e.fold > 0) e.fold = Math.max(0, e.fold - dt * 2.2);
      if (e.fold <= 0) continue;
      const a = Math.min(1, (now - e.t) / 1.9);
      const grow = 1 - Math.pow(1 - a, 3);
      const k = l.size * grow * e.fold;
      if (k < 0.05) continue;
      let lod = RANGE.findIndex((x) => dist < x);
      while (lod < 3 && this.counts[l.shape][lod] >= LIMITS[lod]) lod++;
      const n = this.counts[l.shape][lod];
      if (n < LIMITS[lod]) {
        // a young blade is narrow and lifts as it opens
        sc.makeScale(k * (0.35 + 0.65 * a), k, k);
        m.multiplyMatrices(e.m, sc);
        const im = this.sets[l.shape][lod];
        im.setMatrixAt(n, m);
        im.setColorAt(n, e.c);
        this.counts[l.shape][lod]++;
      }
      if (i % 5 === 0 && lod < 3 && nt < 160) {
        sc.makeRotationZ(l.s).multiply(
          new THREE.Matrix4().makeScale(k * 0.8, k * 0.8, k * 0.8),
        );
        m.multiplyMatrices(e.m, new THREE.Matrix4().makeRotationY(0.9)).multiply(sc);
        this.tendrils.setMatrixAt(nt, m);
        this.tendrils.setColorAt(nt, e.c);
        nt++;
      }
    }
    for (let s = 0; s < 3; s++)
      for (let l = 0; l < 4; l++) {
        const im = this.sets[s][l];
        im.count = this.counts[s][l];
        im.instanceMatrix.needsUpdate = true;
        im.instanceColor!.needsUpdate = true;
      }
    this.tendrils.count = nt;
    this.tendrils.instanceMatrix.needsUpdate = true;
    this.tendrils.instanceColor!.needsUpdate = true;
  }

  dispose() {
    for (const s of this.sets) for (const m of s) m.geometry.dispose();
    this.tendrils.geometry.dispose();
    this.mat.dispose();
  }
}

// ------------------------------------------------------------------ bridges

const BRIDGE = ULTRA;

/** The giant leaf that grows where a branch stops. Its mesh is the road. */
export class BridgeLeaf {
  mesh: THREE.Mesh;
  private shown = -1;
  private uv: { side: number; q: number; b: number; bulge: number }[] = [];
  private leaf: LeafBridge;
  constructor(leaf: LeafBridge, mat: THREE.Material) {
    this.leaf = leaf;
    const g = bladeGrid(BRIDGE, 13, (side, q, b, bulge, out) => {
      this.uv.push({ side, q, b, bulge });
      out[0] = out[1] = out[2] = 0;
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.update(0);
  }

  update(_now: number) {
    const l = this.leaf;
    if (this.shown === l.open) return;
    this.shown = l.open;
    const e = 1 - Math.pow(1 - l.open, 2.4);
    const long = 0.06 + 0.94 * e;
    const wide = 0.05 + 0.95 * Math.pow(e, 1.6);
    const roll = 1 - e;
    const g = this.mesh.geometry;
    const p = g.getAttribute("position") as THREE.BufferAttribute;
    const sp = makePoint();
    this.uv.forEach((v, i) => {
      const yEnd = 1 - (1 - v.q) * (1 - v.q);
      const a = v.q + (yEnd - v.q) * Math.pow(v.b, 1.25);
      const w = leafOutline(yEnd) * l.half;
      const ripple =
        Math.sin(v.q * 21 + v.side * 1.7 + l.toS) * 0.6 +
        Math.sin(v.q * 37 + v.side) * 0.4;
      const u = v.side * w * v.b * wide;
      l.surfaceAt(a * l.full * long, u, sp);
      const rim = Math.max(0, v.b - 0.74) / 0.26;
      const h =
        0.02 * v.bulge * w +
        0.3 * ripple * rim * rim * Math.min(1, w / 4) +
        roll * v.b * v.b * 3.2;
      p.setXYZ(
        i,
        sp.pos.x + sp.nrm.x * h,
        sp.pos.y + sp.nrm.y * h,
        sp.pos.z + sp.nrm.z * h,
      );
    });
    p.needsUpdate = true;
    weldMidrib(g, BRIDGE.cols.length);
    g.getAttribute("normal").needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
  }
}

export function budLeaf() {
  return blade(
    { width: 0.3, veins: 7, fold: 0.7, droop: -0.5, wave: 0.02, heart: 0, seed: 4 },
    HIGH,
  );
}
export { tendrilGeometry };
