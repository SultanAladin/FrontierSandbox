import * as THREE from "three";
import { V, col, staticTube, curvePath } from "./geo";
import { M, mesh } from "./materials";

function tint(g: THREE.BufferGeometry, hex: number) {
  const n = g.getAttribute("position").count;
  const c = col(hex);
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
  return g;
}

/** small armoured field explorer, ~1.7 units tall */
export class Explorer {
  group = new THREE.Group();
  body = new THREE.Group();
  legs: THREE.Group[] = [];
  arms: THREE.Group[] = [];
  phase = 0;

  constructor() {
    const part = (g: THREE.BufferGeometry, hex: number, x: number, y: number, z: number, parent: THREE.Object3D = this.body) => {
      const m = mesh(tint(g, hex), M.chitin);
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };
    const armor = 0x56636a, cloth = 0x2a2e30, trim = 0xc08a3a;
    part(new THREE.CapsuleGeometry(0.22, 0.3, 8, 18), armor, 0, 1.08, 0).scale.z = 0.75;
    part(new THREE.CapsuleGeometry(0.18, 0.08, 6, 16), cloth, 0, 0.85, 0).scale.z = 0.75;
    part(new THREE.TorusGeometry(0.175, 0.035, 8, 24), trim, 0, 0.85, 0).rotation.x = Math.PI / 2;
    part(new THREE.SphereGeometry(0.17, 24, 18), armor, 0, 1.55, 0);
    const visor = mesh(tint(new THREE.CapsuleGeometry(0.045, 0.14, 6, 12), 0x88f0ff), new THREE.MeshStandardMaterial({ color: 0x102830, emissive: 0x50e8ff, emissiveIntensity: 1.6 }));
    visor.position.set(0, 1.56, 0.145);
    visor.rotation.z = Math.PI / 2;
    this.body.add(visor);
    part(new THREE.BoxGeometry(0.3, 0.38, 0.16, 2, 2, 2), 0x6a5230, 0, 1.13, -0.23);
    part(new THREE.CylinderGeometry(0.06, 0.06, 0.38, 14), trim, 0, 1.37, -0.25).rotation.z = Math.PI / 2;
    for (const s of [-1, 1]) {
      part(new THREE.SphereGeometry(0.12, 18, 12), trim, s * 0.28, 1.31, 0).scale.y = 0.75;
      const arm = new THREE.Group();
      arm.position.set(s * 0.3, 1.27, 0);
      part(new THREE.CapsuleGeometry(0.065, 0.45, 6, 12), cloth, s * 0.03, -0.27, 0, arm);
      part(new THREE.SphereGeometry(0.08, 12, 10), armor, s * 0.04, -0.57, 0, arm);
      this.body.add(arm);
      this.arms.push(arm);
      const leg = new THREE.Group();
      leg.position.set(s * 0.12, 0.82, 0);
      part(new THREE.CapsuleGeometry(0.085, 0.5, 6, 12), cloth, 0, -0.33, 0, leg);
      part(new THREE.CapsuleGeometry(0.1, 0.16, 6, 12), armor, 0, -0.55, 0.01, leg);
      part(new THREE.BoxGeometry(0.17, 0.11, 0.3, 2, 2, 2), 0x3a2c1c, 0, -0.75, 0.05, leg);
      this.body.add(leg);
      this.legs.push(leg);
    }
    this.body.add(mesh(staticTube(curvePath([V(0.14, 1.25, -0.28), V(0.3, 1.0, -0.22), V(0.24, 0.8, 0.1)]), 20, 8, () => 0.018, (_t, _a, c) => void c.set(0x20180c)), M.bark));
    this.group.add(this.body);
  }

  animate(dt: number, speed: number, grabbed: boolean, time: number) {
    this.phase += dt * speed * 2.4;
    const sw = grabbed ? Math.sin(time * 14) * 0.7 : Math.sin(this.phase) * Math.min(1, speed / 3) * 0.75;
    this.legs[0].rotation.x = sw;
    this.legs[1].rotation.x = -sw;
    this.arms[0].rotation.x = grabbed ? -2.4 + Math.sin(time * 11) * 0.5 : -sw * 0.8;
    this.arms[1].rotation.x = grabbed ? -2.4 + Math.cos(time * 13) * 0.5 : sw * 0.8;
    this.body.position.y = Math.abs(Math.cos(this.phase)) * Math.min(1, speed / 3) * 0.06;
  }
}
