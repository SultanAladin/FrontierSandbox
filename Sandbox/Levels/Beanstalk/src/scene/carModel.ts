import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Car } from "../sim/car";

interface Rib {
  z: number;
  w: number;
  y0: number;
  y1: number;
  e?: number; // squareness of the section
  x?: number;
}

/** Skin a smooth body over a row of cross-sections. */
function loft(ribs: Rib[], sub = 7, ring = 32) {
  const key = (k: "z" | "w" | "y0" | "y1" | "e" | "x", i: number) => {
    const r = ribs[Math.max(0, Math.min(ribs.length - 1, i))];
    return r[k] ?? (k === "e" ? 0.62 : 0);
  };
  const cr = (k: "z" | "w" | "y0" | "y1" | "e" | "x", i: number, t: number) => {
    const a = key(k, i - 1);
    const b = key(k, i);
    const c = key(k, i + 1);
    const d = key(k, i + 2);
    return (
      0.5 *
      (2 * b +
        (c - a) * t +
        (2 * a - 5 * b + 4 * c - d) * t * t +
        (3 * b - a - 3 * c + d) * t * t * t)
    );
  };
  const pos: number[] = [];
  const idx: number[] = [];
  let rows = 0;
  const emit = (i: number, t: number, shrink: number, dz = 0) => {
    const z = cr("z", i, t) + dz;
    const w = Math.max(0.004, cr("w", i, t)) * shrink;
    const y0 = cr("y0", i, t);
    const y1 = cr("y1", i, t);
    const e = cr("e", i, t);
    const x0 = cr("x", i, t);
    const h = (Math.max(0.01, y1 - y0) / 2) * shrink;
    const m = (y0 + y1) / 2;
    for (let k = 0; k < ring; k++) {
      const a = (k / ring) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pos.push(
        x0 + w * Math.sign(c) * Math.pow(Math.abs(c), e),
        m + h * Math.sign(s) * Math.pow(Math.abs(s), e),
        z,
      );
    }
    rows++;
  };
  const nose = Math.min(ribs[0].w, (ribs[0].y1 - ribs[0].y0) / 2) * 0.8;
  const last = ribs[ribs.length - 1];
  const heel = Math.min(last.w, (last.y1 - last.y0) / 2) * 0.8;
  for (const k of [0.02, 0.4, 0.7, 0.9]) emit(0, 0, k, -nose * Math.sqrt(1 - k * k));
  for (let i = 0; i < ribs.length - 1; i++)
    for (let j = 0; j < sub; j++) emit(i, j / sub, 1);
  emit(ribs.length - 2, 1, 1);
  for (const k of [0.9, 0.7, 0.4, 0.02]) emit(ribs.length - 2, 1, k, heel * Math.sqrt(1 - k * k));
  for (let r = 0; r < rows - 1; r++)
    for (let k = 0; k < ring; k++) {
      const a = r * ring + k;
      const b = r * ring + ((k + 1) % ring);
      idx.push(a, b, a + ring, b, b + ring, a + ring);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return outward(g);
}

/** Make sure a closed shape's faces point away from its inside. */
function outward(g: THREE.BufferGeometry) {
  const p = g.getAttribute("position");
  const i = g.index!;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let vol = 0;
  for (let k = 0; k < i.count; k += 3) {
    a.fromBufferAttribute(p, i.getX(k));
    b.fromBufferAttribute(p, i.getX(k + 1));
    c.fromBufferAttribute(p, i.getX(k + 2));
    vol += a.dot(b.cross(c));
  }
  if (vol < 0)
    for (let k = 0; k < i.count; k += 3) {
      const t = i.getX(k);
      i.setX(k, i.getX(k + 1));
      i.setX(k + 1, t);
    }
  g.computeVertexNormals();
  return g;
}

const mirror = (g: THREE.BufferGeometry) => {
  const m = g.clone().scale(-1, 1, 1);
  return outward(m);
};

export const WHEEL_R = 0.42;

export class CarModel {
  group = new THREE.Group();
  private body = new THREE.Group();
  private wheels: { pivot: THREE.Group; spin: THREE.Group; front: boolean }[] = [];
  private fan: THREE.Mesh;
  private shade: THREE.Mesh;
  private tail: THREE.MeshStandardMaterial;
  private flap: THREE.Mesh;
  private lean = 0;
  private squat = 0;
  private lastV = 0;
  private disposables: { dispose(): void }[] = [];
  tether: THREE.Mesh;

  constructor() {
    const paint = new THREE.MeshPhysicalMaterial({
      color: 0xc01d06,
      roughness: 0.4,
      metalness: 0,
      clearcoat: 0.75,
      clearcoatRoughness: 0.05,
      envMapIntensity: 0.62,
      specularIntensity: 0.6,
    });
    const dark = new THREE.MeshStandardMaterial({
      color: 0x15181a,
      roughness: 0.5,
      metalness: 0.35,
    });
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x0a1216,
      roughness: 0.06,
      metalness: 0.2,
      clearcoat: 1,
      envMapIntensity: 1.8,
    });
    const metal = new THREE.MeshStandardMaterial({
      color: 0x9ea3a2,
      roughness: 0.36,
      metalness: 0.95,
      envMapIntensity: 0.7,
    });
    const rubber = new THREE.MeshStandardMaterial({
      color: 0x1b201a,
      roughness: 0.82,
    });
    const pad = new THREE.MeshStandardMaterial({
      color: 0x323c22,
      roughness: 0.95,
    });
    const lamp = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff0d0,
      emissiveIntensity: 4,
    });
    this.tail = new THREE.MeshStandardMaterial({
      color: 0x500804,
      emissive: 0xff1a08,
      emissiveIntensity: 2,
    });
    this.disposables.push(paint, dark, glass, metal, rubber, pad, lamp, this.tail);

    const add = (g: THREE.BufferGeometry, m: THREE.Material, to: THREE.Object3D = this.body) => {
      const x = new THREE.Mesh(g, m);
      x.castShadow = true;
      x.receiveShadow = true;
      to.add(x);
      this.disposables.push(g);
      return x;
    };

    // main shell
    add(
      loft([
        { z: -2.3, w: 0.3, y0: 0.27, y1: 0.4 },
        { z: -1.95, w: 0.5, y0: 0.22, y1: 0.52 },
        { z: -1.3, w: 0.58, y0: 0.2, y1: 0.66 },
        { z: -0.55, w: 0.66, y0: 0.19, y1: 0.76 },
        { z: 0.25, w: 0.74, y0: 0.19, y1: 0.86 },
        { z: 1.05, w: 0.7, y0: 0.2, y1: 0.88 },
        { z: 1.7, w: 0.52, y0: 0.27, y1: 0.78 },
        { z: 2.12, w: 0.36, y0: 0.38, y1: 0.66 },
      ]),
      paint,
    );
    // cockpit bubble
    add(
      loft([
        { z: -0.98, w: 0.16, y0: 0.62, y1: 0.72, e: 0.85 },
        { z: -0.55, w: 0.37, y0: 0.62, y1: 0.98, e: 0.85 },
        { z: 0.0, w: 0.45, y0: 0.62, y1: 1.18, e: 0.85 },
        { z: 0.55, w: 0.4, y0: 0.62, y1: 1.16, e: 0.85 },
        { z: 1.1, w: 0.2, y0: 0.62, y1: 0.98, e: 0.85 },
      ]),
      glass,
    );
    // spine from cockpit to fan
    add(
      loft([
        { z: 0.5, w: 0.07, y0: 0.8, y1: 1.22 },
        { z: 1.0, w: 0.09, y0: 0.8, y1: 1.14 },
        { z: 1.7, w: 0.06, y0: 0.6, y1: 0.98 },
        { z: 2.1, w: 0.03, y0: 0.5, y1: 0.78 },
      ]),
      paint,
    );
    // fenders
    const arch = (z: number, r: number, w: number) =>
      loft([
        { z: z - r - 0.22, w: w * 0.5, y0: 0.3, y1: 0.44, x: 0.83 },
        { z: z - r * 0.72, w: w * 0.95, y0: 0.52, y1: 0.76, x: 0.85 },
        { z, w, y0: 0.82, y1: 0.97, x: 0.86 },
        { z: z + r * 0.72, w: w * 0.95, y0: 0.56, y1: 0.82, x: 0.85 },
        { z: z + r + 0.3, w: w * 0.45, y0: 0.38, y1: 0.54, x: 0.8 },
      ]);
    const fA = arch(-1.36, 0.52, 0.21);
    const rA = arch(1.28, 0.54, 0.25);
    add(mergeGeometries([fA, mirror(fA), rA, mirror(rA)])!, paint);
    // side pods with open intakes
    const pod = loft([
      { z: -0.62, w: 0.17, y0: 0.24, y1: 0.58, x: 0.78, e: 0.5 },
      { z: -0.1, w: 0.2, y0: 0.2, y1: 0.64, x: 0.8, e: 0.5 },
      { z: 0.5, w: 0.17, y0: 0.2, y1: 0.6, x: 0.74, e: 0.5 },
      { z: 0.95, w: 0.1, y0: 0.24, y1: 0.5, x: 0.64, e: 0.5 },
    ]);
    add(mergeGeometries([pod, mirror(pod)])!, paint);
    const mouth = new THREE.CapsuleGeometry(0.1, 0.16, 6, 14)
      .scale(1.25, 1, 0.3)
      .translate(0.79, 0.41, -0.68);
    add(mergeGeometries([mouth, mirror(mouth)])!, dark);

    // floor, splitter, diffuser and suction skirt
    const slab = (w: number, h: number, d: number, x: number, y: number, z: number) =>
      new THREE.BoxGeometry(w, h, d, 1, 1, 1).translate(x, y, z).toNonIndexed();
    const floor = [
      slab(1.62, 0.035, 3.1, 0, 0.17, 0.1),
      slab(1.78, 0.03, 0.42, 0, 0.17, -2.2),
      slab(1.3, 0.03, 0.6, 0, 0.24, 1.95).applyMatrix4(new THREE.Matrix4()),
    ];
    for (let i = -3; i <= 3; i++) floor.push(slab(0.018, 0.17, 0.62, i * 0.18, 0.27, 1.98));
    for (const s of [-1, 1]) {
      floor.push(slab(0.03, 0.11, 2.5, s * 0.8, 0.13, 0));
      floor.push(slab(0.02, 0.16, 0.4, s * 0.88, 0.25, -2.2));
    }
    add(mergeGeometries(floor)!, dark);

    // rear wing on swan-neck stays
    const foil = (chord: number, span: number, thick: number) => {
      const sh = new THREE.Shape();
      const n = 22;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const y = thick * 2.4 * Math.sqrt(t) * (1 - t) - 0.05 * Math.sin(t * Math.PI);
        if (i === 0) sh.moveTo(t * chord, y);
        else sh.lineTo(t * chord, y);
      }
      for (let i = n; i >= 0; i--) {
        const t = i / n;
        sh.lineTo(t * chord, -thick * 0.9 * Math.sqrt(t) * (1 - t) - 0.05 * Math.sin(t * Math.PI));
      }
      return new THREE.ExtrudeGeometry(sh, { depth: span, bevelEnabled: false })
        .translate(0, 0, -span / 2)
        .rotateY(-Math.PI / 2);
    };
    add(foil(0.42, 1.86, 0.07).rotateX(-0.12).translate(0, 1.24, 1.72), dark);
    this.flap = add(foil(0.2, 1.84, 0.05).translate(0, 0, 0), paint);
    this.flap.position.set(0, 1.31, 2.13);
    const plate = loft([
      { z: 1.62, w: 0.014, y0: 1.1, y1: 1.3, x: 0.94 },
      { z: 1.9, w: 0.018, y0: 0.98, y1: 1.42, x: 0.94 },
      { z: 2.36, w: 0.014, y0: 1.06, y1: 1.46, x: 0.94 },
    ]);
    const stay = loft([
      { z: 1.42, w: 0.02, y0: 0.7, y1: 0.86, x: 0.3 },
      { z: 1.6, w: 0.02, y0: 0.84, y1: 1.32, x: 0.3 },
      { z: 1.84, w: 0.018, y0: 1.2, y1: 1.33, x: 0.3 },
    ]);
    add(mergeGeometries([plate, mirror(plate), stay, mirror(stay)])!, dark);

    // suction fan
    const duct = new THREE.TorusGeometry(0.27, 0.045, 12, 40).translate(0, 0.54, 2.16);
    add(duct, metal);
    const blades: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 9; i++)
      blades.push(
        new THREE.BoxGeometry(0.07, 0.22, 0.012)
          .rotateY(0.6)
          .translate(0, 0.14, 0)
          .rotateZ((i / 9) * Math.PI * 2),
      );
    blades.push(new THREE.SphereGeometry(0.055, 14, 10));
    this.fan = add(mergeGeometries(blades.map((b) => b.toNonIndexed()))!, metal);
    this.fan.position.set(0, 0.54, 2.15);

    // lamps
    const eye = new THREE.CapsuleGeometry(0.035, 0.2, 6, 12)
      .rotateZ(Math.PI / 2 - 0.22)
      .translate(0.82, 0.63, -1.92);
    const eyes = add(mergeGeometries([eye, mirror(eye)])!, lamp);
    eyes.castShadow = false;
    const bar = new THREE.CapsuleGeometry(0.022, 0.3, 6, 10)
      .rotateZ(Math.PI / 2 + 0.12)
      .translate(0.72, 0.62, 2.0);
    add(mergeGeometries([bar, mirror(bar)])!, this.tail);

    // wheels with adhesive tread pads
    const prof: THREE.Vector2[] = [];
    const W = 0.36;
    for (const [r, y] of [
      [0.27, -0.5], [0.34, -0.5], [0.39, -0.46], [0.412, -0.38], [0.42, -0.2],
      [0.42, 0.2], [0.412, 0.38], [0.39, 0.46], [0.34, 0.5], [0.27, 0.5],
    ])
      prof.push(new THREE.Vector2(r, y * W));
    const tyre = new THREE.LatheGeometry(prof, 48).rotateZ(Math.PI / 2);
    const pads: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 30; i++)
      for (let j = -2; j <= 2; j++)
        pads.push(
          new THREE.CapsuleGeometry(0.013, 0.034, 2, 5)
            .rotateZ(Math.PI / 2)
            .translate(j * 0.066, WHEEL_R - 0.003, 0)
            .rotateX(((i + (j & 1) * 0.5) / 30) * Math.PI * 2),
        );
    const padG = mergeGeometries(pads)!;
    const rim: THREE.BufferGeometry[] = [
      new THREE.CylinderGeometry(0.28, 0.28, W * 0.92, 36, 1, true).rotateZ(Math.PI / 2).toNonIndexed(),
      new THREE.CylinderGeometry(0.07, 0.09, 0.12, 20).rotateZ(Math.PI / 2).translate(W * 0.42, 0, 0).toNonIndexed(),
    ];
    for (let i = 0; i < 10; i++)
      rim.push(
        new THREE.BoxGeometry(0.03, 0.22, 0.026)
          .rotateY(0.3)
          .translate(W * 0.4, 0.17, 0)
          .rotateX((i / 10) * Math.PI * 2)
          .toNonIndexed(),
      );
    const rimG = mergeGeometries(rim)!;
    const disc = new THREE.CylinderGeometry(0.2, 0.2, 0.03, 28).rotateZ(Math.PI / 2);
    this.disposables.push(tyre, padG, rimG, disc);
    for (const [x, z] of [
      [-0.87, -1.36],
      [0.87, -1.36],
      [-0.86, 1.28],
      [0.86, 1.28],
    ]) {
      const pivot = new THREE.Group();
      pivot.position.set(x, WHEEL_R, z);
      const spin = new THREE.Group();
      pivot.add(spin);
      if (x < 0) pivot.scale.x = -1;
      for (const [g, m] of [
        [tyre, rubber],
        [padG, pad],
        [rimG, metal],
        [disc, dark],
      ] as const) {
        const k = new THREE.Mesh(g, m);
        k.castShadow = true;
        spin.add(k);
      }
      this.group.add(pivot);
      this.wheels.push({ pivot, spin, front: z < 0 });
    }
    // suspension arms
    const arms: THREE.BufferGeometry[] = [];
    for (const z of [-1.36, 1.28])
      for (const s of [-1, 1])
        for (const y of [0.3, 0.5])
          arms.push(slab(0.36, 0.025, 0.05, s * 0.62, y, z), slab(0.36, 0.025, 0.05, s * 0.62, y, z + 0.18));
    add(mergeGeometries(arms)!, metal);

    this.group.add(this.body);

    // the soft darkening right under the car where no light reaches
    const under = new THREE.CircleGeometry(1, 40);
    const up = under.getAttribute("position");
    const shade = new Float32Array(up.count * 4);
    for (let i = 0; i < up.count; i++) shade[i * 4 + 3] = i === 0 ? 0.9 : 0;
    under.setAttribute("color", new THREE.BufferAttribute(shade, 4));
    under.scale(1.45, 3.0, 1).rotateX(-Math.PI / 2);
    this.shade = new THREE.Mesh(
      under,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
        fog: false,
      }),
    );
    this.shade.position.y = 0.03;
    this.shade.renderOrder = 1;
    this.group.add(this.shade);
    this.disposables.push(under, this.shade.material as THREE.Material);

    const line = new THREE.CylinderGeometry(0.035, 0.035, 1, 8).translate(0, 0.5, 0);
    this.disposables.push(line);
    this.tether = new THREE.Mesh(line, metal);
    this.tether.visible = false;
    this.tether.frustumCulled = false;
  }

  update(car: Car, dt: number, now: number) {
    const g = this.group;
    g.position.copy(car.pos).addScaledVector(car.nrm, 0.045);
    this.shade.visible = car.mode === "grip";
    g.quaternion.copy(car.quat);
    const acc = (car.v - this.lastV) / Math.max(dt, 1e-3);
    this.lastV = car.v;
    this.squat += (THREE.MathUtils.clamp(acc * 0.0022, -0.035, 0.03) - this.squat) * Math.min(1, dt * 7);
    this.lean += (-car.steerAngle * 0.16 - this.lean) * Math.min(1, dt * 7);
    const buzz = Math.sin(now * 61) * 0.0035 * Math.min(1, car.v / 30);
    this.body.rotation.set(
      this.squat + car.jolt * Math.sin(now * 34) * 0.05,
      0,
      this.lean + car.jolt * Math.sin(now * 27) * 0.08,
    );
    this.body.position.y = 0.035 + buzz + car.jolt * 0.09 * Math.abs(Math.sin(now * 22));
    for (const w of this.wheels) {
      w.spin.rotation.x = -car.wheelTurn;
      const s = w.pivot.scale.x;
      w.pivot.rotation.y = w.front ? -car.steerAngle * s * s : 0;
    }
    this.fan.rotation.z += dt * (12 + car.v * 0.8);
    this.flap.rotation.x = -0.35 - car.braking * 0.75;
    this.tail.emissiveIntensity = 1.6 + car.braking * 9;
    this.tether.visible = car.mode === "reel";
    if (this.tether.visible) {
      const d = new THREE.Vector3().subVectors(car.anchor, car.pos);
      const l = d.length();
      this.tether.position.copy(car.pos);
      this.tether.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(l || 1));
      this.tether.scale.set(1, l * Math.min(1, car.fallTime / 0.3), 1);
    }
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
