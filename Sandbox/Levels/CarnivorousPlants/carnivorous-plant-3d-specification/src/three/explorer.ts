import * as THREE from "three";
import { mesh, tubeGeo, blobGeo } from "./geo";
import { V } from "./util";

/** the prey: a small armoured explorer with a lantern */
export function makeExplorer() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const armor = new THREE.MeshPhysicalMaterial({ color: "#56646e", metalness: 0.55, roughness: 0.38, clearcoat: 0.4 });
  const cloth = new THREE.MeshStandardMaterial({ color: "#3a3028", roughness: 0.9 });
  const trim = new THREE.MeshStandardMaterial({ color: "#c07828", metalness: 0.4, roughness: 0.4 });
  const lamp = new THREE.MeshStandardMaterial({ color: "#ffd080", emissive: "#ffb040", emissiveIntensity: 3 });
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, p: THREE.Object3D = body) => {
    const o = mesh(g, m);
    o.position.set(x, y, z);
    p.add(o);
    return o;
  };
  const limb = (x: number, y: number, len: number, r: number, m: THREE.Material) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    body.add(pivot);
    add(new THREE.CapsuleGeometry(r, len, 6, 14), m, 0, -len / 2 - r * 0.4, 0, pivot);
    add(new THREE.SphereGeometry(r * 1.25, 14, 10), armor, 0, -len - r, 0.02, pivot);
    return pivot;
  };
  const legs = [limb(-0.12, 0.55, 0.36, 0.085, cloth), limb(0.12, 0.55, 0.36, 0.085, cloth)];
  const arms = [limb(-0.29, 0.98, 0.32, 0.065, armor), limb(0.29, 0.98, 0.32, 0.065, armor)];
  add(new THREE.CapsuleGeometry(0.19, 0.24, 8, 20), armor, 0, 0.82, 0);
  add(new THREE.TorusGeometry(0.19, 0.035, 10, 28), trim, 0, 0.66, 0).rotation.x = Math.PI / 2;
  add(new THREE.SphereGeometry(0.16, 24, 18), armor, 0, 1.23, 0);
  add(new THREE.CapsuleGeometry(0.038, 0.13, 6, 12), lamp, 0, 1.23, 0.145).rotation.z = Math.PI / 2;
  for (const s of [-1, 1]) add(blobGeo(0.11, 0.05, 3, 2), trim, s * 0.27, 1.02, 0);
  add(new THREE.CapsuleGeometry(0.13, 0.2, 6, 14), cloth, 0, 0.87, -0.23);
  add(mesh(tubeGeo((s, o) => o.copy(V(0.29, 0.62, 0.02)).add(V(0, -s * 0.16, 0)), () => 0.012, 4, 8), trim).geometry, trim, 0, 0, 0);
  add(new THREE.SphereGeometry(0.055, 14, 10), lamp, 0.31, 0.43, 0.03);
  const light = new THREE.PointLight("#ffb860", 2.5, 4, 1.8);
  light.position.set(0.35, 0.9, 0.35);
  root.add(light);
  return {
    root,
    animate(phase: number, moving: number, held: boolean, t: number) {
      const sw = Math.sin(phase) * 0.7 * moving;
      legs[0].rotation.x = held ? Math.sin(t * 13) * 0.8 : sw;
      legs[1].rotation.x = held ? -Math.sin(t * 13) * 0.8 : -sw;
      arms[0].rotation.set(held ? Math.sin(t * 11) * 0.6 : -sw, 0, held ? -2.4 : -0.15);
      arms[1].rotation.set(held ? Math.cos(t * 12) * 0.6 : sw, 0, held ? 2.4 : 0.15);
      body.rotation.z = held ? Math.sin(t * 7) * 0.25 : 0;
      body.position.y = held ? 0 : Math.abs(Math.cos(phase)) * 0.04 * moving;
    },
  };
}
