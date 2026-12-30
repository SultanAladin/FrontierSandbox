/**
 * The "Mule 6x6": an original six-wheeled recovery truck, authored from primitives, merged per
 * material and instanced so a field of twenty costs a handful of draw calls.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { patch } from "../specimens/render/shared";
import { WHEELS, type Vehicle } from "./vehicle";

function template() {
  const hull = new THREE.Group();
  const wheel = new THREE.Group();
    const mat = (color: number, rough = 0.75, metal = 0.25) => patch(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, flatShading: true }), { key: "car" });
    const paint = mat(0xffffff),
      dark = mat(0x23241f, 0.85),
      steel = mat(0x77787a, 0.45, 0.8),
      rubber = mat(0x141414, 0.95, 0),
      glass = mat(0x111b20, 0.15, 0.6),
      stripe = mat(0xa4552a),
      tail = new THREE.MeshBasicMaterial({ color: 0x8a1c10 }),
      lamp = new THREE.MeshBasicMaterial({ color: 0xd9cfae });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, to: THREE.Object3D = hull) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      to.add(mesh);
    };
    const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
    const cyl = (r: number, h: number, s = 8) => new THREE.CylinderGeometry(r, r, h, s);
    /** side-profile extrusion, used for the sloped cab and hood */
    const prism = (pts: [number, number][], width: number) => {
      const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
      return new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1 }).translate(0, 0, -width / 2).rotateY(-Math.PI / 2);
    };
    // ladder frame and skid plate
    for (const s of [-0.65, 0.65]) add(box(0.18, 0.28, 5), dark, s, 0.05, -0.1);
    add(box(1.7, 0.12, 1.4), steel, 0, -0.12, 1.9, -0.18);
    // hood, cab, bed
    add(prism([[1.0, 0.2], [2.55, 0.2], [2.62, 0.72], [1.0, 1.05]], 1.75), paint, 0, 0, 0);
    add(prism([[-0.55, 0.2], [1.05, 0.2], [1.05, 1.05], [0.6, 1.95], [-0.55, 1.95]], 2.1), paint, 0, 0, 0);
    add(box(1.9, 0.68, 0.06), glass, 0, 1.52, 0.85, -0.47);
    for (const s of [-1.11, 1.11]) {
      add(box(0.04, 0.55, 0.85), glass, s, 1.48, 0.05);
      add(box(0.05, 0.14, 1.5), stripe, s, 0.82, 0.2);
      add(box(0.3, 0.55, 2), paint, s * 0.93, 0.52, -1.65);
      // fenders
      for (const z of [1.75, -0.55, -1.9]) add(box(0.55, 0.12, 1.15), dark, s * 1.15, 0.62, z);
      add(box(0.5, 0.1, 1.2), steel, s * 1.08, 0.05, 0.6);
    }
    add(box(2.2, 0.18, 2.3), dark, 0, 0.3, -1.6);
    add(box(2.2, 0.6, 0.14), paint, 0, 0.6, -2.72);
    // roll hoop, winch crane, spare wheel, fuel drums
    for (const s of [-0.95, 0.95]) {
      add(cyl(0.07, 1.6, 6), steel, s, 1.2, -0.75);
      add(cyl(0.06, 1.9, 6), steel, s, 1.45, -1.55, -1.05);
    }
    add(cyl(0.07, 2, 6), steel, 0, 2.02, -0.75, 0, 0, Math.PI / 2);
    add(box(0.2, 0.2, 1.7), dark, 0.35, 1.35, -2.1, -0.35);
    add(cyl(0.22, 0.5), steel, 0.35, 0.65, -1.35, 0, 0, Math.PI / 2);
    add(new THREE.TorusGeometry(0.45, 0.2, 6, 10), rubber, -0.45, 0.9, -1.7, Math.PI / 2 - 0.25);
    add(cyl(0.3, 0.8), stripe, 0.55, 0.8, -2.25);
    // bull bar, lamps, stacks, roof rack
    for (const y of [0.25, 0.6]) add(cyl(0.07, 2.2, 6), dark, 0, y, 2.82, 0, 0, Math.PI / 2);
    for (const s of [-0.75, -0.25, 0.25, 0.75]) add(cyl(0.05, 0.55, 6), dark, s, 0.42, 2.8);
    for (const s of [-0.68, 0.68]) {
      add(box(0.3, 0.16, 0.08), lamp, s, 0.56, 2.66);
      add(box(0.22, 0.14, 0.05), tail, s, 0.65, -2.81);
      add(cyl(0.11, 1.5, 6), dark, s * 1.5, 1.55, -0.62);
    }
    add(box(1.7, 0.08, 0.9), dark, 0, 2.08, 0);
    for (const s of [-0.55, 0, 0.55]) add(box(0.34, 0.14, 0.12), lamp, s, 2.18, 0.45);
    add(cyl(0.015, 1.6, 4), dark, -0.9, 2.8, -0.4);
    // one wheel, instanced six times per vehicle
    add(cyl(0.66, 0.52, 11), rubber, 0, 0, 0, 0, 0, Math.PI / 2, wheel);
    add(cyl(0.34, 0.56, 6), steel, 0, 0, 0, 0, 0, Math.PI / 2, wheel);
    for (let i = 0; i < 6; i++) add(box(0.54, 0.12, 0.2), rubber, 0, Math.cos(i * 1.047) * 0.66, Math.sin(i * 1.047) * 0.66, i * 1.047, 0, 0, wheel);
  return { hull, wheel, paint };
}

/** Merge a template into one instanced mesh per material. */
function instanced(src: THREE.Object3D, count: number) {
  const by = new Map<THREE.Material, THREE.BufferGeometry[]>();
  src.updateMatrixWorld(true);
  src.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()) as THREE.BufferGeometry;
    g.deleteAttribute("uv");
    g.clearGroups();
    g.applyMatrix4(o.matrixWorld);
    const m = o.material as THREE.Material;
    let list = by.get(m);
    if (!list) by.set(m, (list = []));
    list.push(g);
    o.geometry.dispose();
  });
  return [...by].map(([m, list]) => {
    const mesh = new THREE.InstancedMesh(mergeGeometries(list)!, m, count);
    list.forEach((g) => g.dispose());
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  });
}

export class Fleet {
  readonly group = new THREE.Group();
  private hulls: THREE.InstancedMesh[];
  private wheels: THREE.InstancedMesh[];
  private d = new THREE.Object3D();
  private w = new THREE.Object3D();
  private m = new THREE.Matrix4();
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(private cars: Vehicle[]) {
    const t = template();
    this.hulls = instanced(t.hull, cars.length);
    this.wheels = instanced(t.wheel, cars.length * 6);
    const c = new THREE.Color();
    for (const h of this.hulls) if (h.material === t.paint) cars.forEach((car, i) => h.setColorAt(i, c.set(car.color)));
    this.group.add(...this.hulls, ...this.wheels);
  }

  update() {
    const d = this.d,
      w = this.w;
    this.cars.forEach((c, i) => {
      // a freshly respawned truck blinks while it is shielded
      if (!c.alive || (c.shield > 0 && (c.shield * 9) % 2 < 0.7)) {
        for (const h of this.hulls) h.setMatrixAt(i, this.zero);
        for (const h of this.wheels) for (let k = 0; k < 6; k++) h.setMatrixAt(i * 6 + k, this.zero);
        return;
      }
      d.position.set(c.x, c.y, c.z);
      d.rotation.set(c.pitch, c.yaw, c.roll, "YXZ");
      d.updateMatrix();
      for (const h of this.hulls) h.setMatrixAt(i, d.matrix);
      WHEELS.forEach(([u, f], k) => {
        w.position.set(u, c.wheelY[k], f);
        w.rotation.set(c.spin, k < 2 ? c.steerVis : 0, 0, "YXZ");
        w.updateMatrix();
        this.m.multiplyMatrices(d.matrix, w.matrix);
        for (const h of this.wheels) h.setMatrixAt(i * 6 + k, this.m);
      });
    });
    for (const h of [...this.hulls, ...this.wheels]) h.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const h of [...this.hulls, ...this.wheels]) {
      h.geometry.dispose();
      (h.material as THREE.Material).dispose();
      h.dispose();
    }
  }
}
