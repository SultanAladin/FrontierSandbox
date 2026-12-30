import * as THREE from "three";
import { V, merge, mesh, orient, horn, petal, type PetalOpts } from "../engine/geo";

/** petal radiating in the XY plane of a forward-facing bloom (upper face toward +Z) */
export function facingPetal(o: PetalOpts) {
  return petal(o).rotateX(-Math.PI / 2).rotateY(Math.PI);
}

/** hinge: pivot holds the radial angle, hinge child is tilted to open/close */
export function hinge(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, angle: number, axis: "y" | "z", offset = V()) {
  const pivot = new THREE.Group();
  pivot.rotation[axis] = angle;
  const h = new THREE.Group();
  h.position.copy(offset);
  pivot.add(h);
  mesh(geo, mat, h);
  parent.add(pivot);
  return h;
}

/** many small tapered hairs / anthers on a dome */
export function hairDome(n: number, radius: number, len: number, r: number, base: number, tip: number, spread = 1, rand: () => number = Math.random) {
  const list: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996;
    const d = Math.sqrt((i + 0.5) / n) * radius;
    const p = V(Math.cos(a) * d, Math.sqrt(Math.max(0, radius * radius - d * d)) * 0.35, Math.sin(a) * d);
    const dir = V((p.x / radius) * spread, 1, (p.z / radius) * spread);
    const l = len * (0.6 + rand() * 0.6);
    list.push(orient(horn(l, r, rand() - 0.5, base, tip, 3, 5), p, dir, rand() * 6));
    list.push(orient(new THREE.SphereGeometry(r * 0.9, 6, 4).toNonIndexed(), V(0, 0, 0), V(0, 1, 0)));
    const ball = list.pop()!;
    ball.dispose();
    const s = new THREE.SphereGeometry(r * 0.85, 6, 4);
    const c = new THREE.Color(tip);
    const col = new Float32Array(s.attributes.position.count * 3);
    for (let k = 0; k < col.length; k += 3) col.set([c.r, c.g, c.b], k);
    s.setAttribute("color", new THREE.BufferAttribute(col, 3));
    s.translate(...p.clone().addScaledVector(dir.normalize(), l * 0.92).toArray());
    list.push(s);
  }
  return merge(list);
}
