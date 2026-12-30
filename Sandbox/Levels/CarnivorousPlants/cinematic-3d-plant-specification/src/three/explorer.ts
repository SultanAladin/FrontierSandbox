import * as THREE from "three";
import { V } from "./util";

/** Armoured field explorer – the prey. */
export function makeExplorer() {
  const root = new THREE.Group();
  const armor = new THREE.MeshPhysicalMaterial({ color: 0xc8b890, metalness: 0.6, roughness: 0.38, clearcoat: 0.3 });
  const cloth = new THREE.MeshStandardMaterial({ color: 0x4a3c2c, roughness: 0.9 });
  const leather = new THREE.MeshStandardMaterial({ color: 0x6a3c1c, roughness: 0.7 });
  const visor = new THREE.MeshStandardMaterial({ color: 0x80f0ff, emissive: 0x40d0ff, emissiveIntensity: 2.2 });
  const part = (g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = root) => {
    const o = new THREE.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = true;
    parent.add(o);
    return o;
  };
  const cap = (r: number, l: number) => new THREE.CapsuleGeometry(r, l, 6, 14);
  part(cap(0.17, 0.26), armor, 0, 0.9, 0);
  part(cap(0.14, 0.06), cloth, 0, 0.68, 0);
  part(new THREE.TorusGeometry(0.165, 0.03, 8, 24), leather, 0, 0.72, 0).rotation.x = Math.PI / 2;
  part(new THREE.SphereGeometry(0.14, 24, 18), armor, 0, 1.3, 0);
  part(new THREE.TorusGeometry(0.105, 0.024, 8, 20, Math.PI), visor, 0, 1.31, 0.045).rotation.x = Math.PI / 2;
  part(new THREE.BoxGeometry(0.26, 0.34, 0.14), leather, 0, 0.93, -0.21);
  part(cap(0.06, 0.22), cloth, 0, 1.14, -0.22).rotation.z = Math.PI / 2;
  const limbs: THREE.Group[] = [];
  for (const [x, y, arm] of [[-0.095, 0.66, 0], [0.095, 0.66, 0], [-0.25, 1.08, 1], [0.25, 1.08, 1]] as const) {
    const g = new THREE.Group();
    g.position.set(x, y, 0);
    if (arm) {
      part(new THREE.SphereGeometry(0.095, 16, 12), armor, 0, 0, 0, g);
      part(cap(0.05, 0.36), cloth, 0, -0.23, 0, g);
      part(cap(0.062, 0.1), armor, 0, -0.34, 0, g);
    } else {
      part(cap(0.072, 0.4), cloth, 0, -0.27, 0, g);
      part(cap(0.085, 0.14), leather, 0, -0.52, 0.02, g);
    }
    root.add(g);
    limbs.push(g);
  }
  part(new THREE.IcosahedronGeometry(0.05, 1), new THREE.MeshStandardMaterial({ color: 0xffd080, emissive: 0xffa030, emissiveIntensity: 3 }), 0.2, 0.68, 0.14);

  let phase = 0;
  const animate = (dt: number, speed: number, flail: number, t: number) => {
    phase += dt * speed * 3.4;
    const s = Math.sin(phase) * Math.min(1, speed / 2) * 0.75;
    limbs[0].rotation.x = s + Math.sin(t * 17) * 0.8 * flail;
    limbs[1].rotation.x = -s - Math.sin(t * 17) * 0.8 * flail;
    limbs[2].rotation.x = -s * 0.8;
    limbs[3].rotation.x = s * 0.8;
    limbs[2].rotation.z = -0.1 - flail * (2.2 + Math.sin(t * 13) * 0.5);
    limbs[3].rotation.z = 0.1 + flail * (2.2 + Math.cos(t * 11) * 0.5);
  };
  animate(0, 0, 0, 0);
  return { root, animate, torso: () => root.position.clone().add(V(0, 0.92, 0)) };
}
