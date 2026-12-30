/**
 * A destroyed vehicle comes apart into cubes: the truck is rebuilt as voxels in place, which
 * then let go from nose to tail, fall, tumble on the ground and wear away.
 */
import * as THREE from "three";
import { patch } from "../specimens/render/shared";
import { WHEELS, type Vehicle } from "./vehicle";
import type { World } from "./world";

const MAX = 4200;
const S = 0.42;

/** local x, y, z, colour (-1 = body paint) */
function voxels() {
  const out: [number, number, number, number][] = [];
  const box = (cx: number, cy: number, cz: number, w: number, h: number, d: number, col: number) => {
    const nx = Math.max(1, Math.round(w / S)),
      ny = Math.max(1, Math.round(h / S)),
      nz = Math.max(1, Math.round(d / S));
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++)
        for (let k = 0; k < nz; k++) {
          // hollow shell: inner cubes are never seen
          if (i > 0 && i < nx - 1 && j > 0 && j < ny - 1 && k > 0 && k < nz - 1) continue;
          out.push([cx - w / 2 + ((i + 0.5) * w) / nx, cy - h / 2 + ((j + 0.5) * h) / ny, cz - d / 2 + ((k + 0.5) * d) / nz, col]);
        }
  };
  box(0, 0.08, -0.1, 1.5, 0.3, 5, 0x23241f); // frame
  box(0, 0.62, 1.8, 1.75, 0.75, 1.5, -1); // hood
  box(0, 0.75, 0.25, 2.1, 1.1, 1.6, -1); // cab
  box(0, 1.55, 0.1, 2, 0.6, 1.2, 0x1b262c); // glazing
  box(0, 0.55, -1.75, 2.2, 0.5, 2, -1); // bed
  box(0, 0.45, 2.8, 2.2, 0.4, 0.3, 0x23241f); // bull bar
  for (const [u, f] of WHEELS) box(u, 0, f, 0.5, 1.2, 1.2, 0x141414);
  return out;
}
const VOXELS = voxels();

interface Cube {
  p: THREE.Vector3;
  v: THREE.Vector3;
  r: THREE.Euler;
  spin: THREE.Vector3;
  wait: number;
  life: number;
  col: THREE.Color;
  rest: boolean;
}

export class Shatter {
  readonly mesh: THREE.InstancedMesh;
  private cubes: Cube[] = [];
  private d = new THREE.Object3D();

  constructor() {
    const m = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0.3, flatShading: true }), { key: "cubes" });
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(S * 0.94, S * 0.94, S * 0.94), m, MAX);
    this.mesh.setColorAt(0, new THREE.Color());
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.count = 0;
  }

  add(car: Vehicle) {
    const rot = new THREE.Euler(car.pitch, car.yaw, car.roll, "YXZ");
    const q = new THREE.Quaternion().setFromEuler(rot);
    for (const [x, y, z, col] of VOXELS) {
      const local = new THREE.Vector3(x, y, z).applyQuaternion(q);
      const out = local.clone().normalize();
      this.cubes.push({
        p: local.add(new THREE.Vector3(car.x, car.y, car.z)),
        // carries the truck's momentum and sags apart: no blast
        v: new THREE.Vector3(car.vx * 0.4 + out.x * 2.2 * Math.random(), Math.random() * 2.4, car.vz * 0.4 + out.z * 2.2 * Math.random()),
        r: rot.clone(),
        spin: new THREE.Vector3((Math.random() - 0.5) * 7, (Math.random() - 0.5) * 7, (Math.random() - 0.5) * 7),
        wait: ((3.2 - z) / 6.2) * 0.55 + Math.random() * 0.12,
        life: 4.5 + Math.random() * 4,
        col: new THREE.Color(col < 0 ? car.color : col),
        rest: false,
      });
    }
    if (this.cubes.length > MAX) this.cubes.splice(0, this.cubes.length - MAX);
  }

  update(dt: number, world: World) {
    let n = 0;
    let keep = 0;
    for (const c of this.cubes) {
      c.life -= dt;
      if (c.life <= 0) continue;
      this.cubes[keep++] = c;
      if (c.wait > 0) c.wait -= dt;
      else {
        if (!c.rest) {
          c.v.y -= 17 * dt;
          c.p.addScaledVector(c.v, dt);
          c.r.x += c.spin.x * dt;
          c.r.y += c.spin.y * dt;
          c.r.z += c.spin.z * dt;
        }
        // the ground may be cratering or heaving under it
        const h = world.height(c.p.x, c.p.z) + S * 0.4;
        if (c.p.y < h) {
          c.p.y = h;
          if (c.v.y > -2) c.rest = true;
          c.v.set(c.v.x * 0.55, -c.v.y * 0.22, c.v.z * 0.55);
          c.spin.multiplyScalar(0.5);
        } else if (c.rest && c.p.y > h + 0.3) {
          c.rest = false;
          c.v.set(0, 0, 0);
        }
      }
      this.d.position.copy(c.p);
      this.d.rotation.copy(c.r);
      this.d.scale.setScalar(Math.min(1, c.life / 1.8));
      this.d.updateMatrix();
      this.mesh.setMatrixAt(n, this.d.matrix);
      this.mesh.setColorAt(n, c.col);
      n++;
    }
    this.cubes.length = keep;
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear() {
    this.cubes.length = 0;
    this.mesh.count = 0;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
