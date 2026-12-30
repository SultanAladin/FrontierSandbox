import * as THREE from "three";
import { mesh } from "../engine/geo";

/** small armoured explorer, ~1.7 units tall, origin at feet */
export class Explorer {
  group = new THREE.Group();
  private legs: THREE.Group[] = [];
  private arms: THREE.Group[] = [];
  private body = new THREE.Group();
  private phase = 0;

  constructor() {
    const std = (color: number, roughness = 0.6, metalness = 0.1) => new THREE.MeshPhysicalMaterial({ color, roughness, metalness });
    const suit = std(0x6a5a3c, 0.85), armor = std(0x9aa4a8, 0.35, 0.75), dark = std(0x22201c, 0.7), pack = std(0x8a4a22, 0.8);
    const cap = (r: number, l: number, m: THREE.Material, parent: THREE.Object3D, y: number, x = 0, z = 0) => {
      const o = mesh(new THREE.CapsuleGeometry(r, l, 8, 16), m, parent);
      o.position.set(x, y, z);
      return o;
    };
    this.group.add(this.body);
    cap(0.21, 0.34, suit, this.body, 1.07);
    cap(0.215, 0.12, armor, this.body, 1.17, 0, 0.025).scale.z = 0.92;
    const belt = mesh(new THREE.TorusGeometry(0.2, 0.04, 10, 28), dark, this.body);
    belt.rotation.x = Math.PI / 2;
    belt.position.y = 0.9;
    const head = mesh(new THREE.SphereGeometry(0.17, 28, 20), std(0xc99772, 0.6), this.body);
    head.position.y = 1.56;
    const helm = mesh(new THREE.SphereGeometry(0.205, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.55), armor, this.body);
    helm.position.y = 1.58;
    helm.rotation.x = -0.18;
    const visor = mesh(new THREE.TorusGeometry(0.15, 0.028, 10, 24, Math.PI), new THREE.MeshStandardMaterial({ color: 0x103040, emissive: 0x40d0ff, emissiveIntensity: 1.3 }), this.body);
    visor.rotation.x = Math.PI / 2;
    visor.position.set(0, 1.57, 0.045);
    cap(0.14, 0.22, pack, this.body, 1.15, 0, -0.25).scale.x = 1.3;
    cap(0.07, 0.3, std(0x4a5a3a, 0.9), this.body, 1.44, 0, -0.27).rotation.z = Math.PI / 2;
    for (const sx of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(sx * 0.12, 0.86, 0);
      cap(0.09, 0.56, suit, leg, -0.36);
      cap(0.1, 0.12, dark, leg, -0.74, 0, 0.04);
      cap(0.1, 0.06, armor, leg, -0.45, 0, 0.02);
      this.group.add(leg);
      this.legs.push(leg);
      const arm = new THREE.Group();
      arm.position.set(sx * 0.3, 1.33, 0);
      cap(0.11, 0.04, armor, arm, 0);
      cap(0.065, 0.46, suit, arm, -0.3, sx * 0.02);
      cap(0.07, 0.03, dark, arm, -0.61, sx * 0.02);
      this.body.add(arm);
      this.arms.push(arm);
    }
  }

  animate(dt: number, speed: number, held: boolean, t: number) {
    this.phase += dt * (held ? 14 : speed * 2.4);
    const amp = held ? 0.7 : Math.min(speed / 4, 1) * 0.75;
    const sw = Math.sin(this.phase) * amp;
    this.legs[0].rotation.x = sw;
    this.legs[1].rotation.x = -sw;
    this.arms[0].rotation.set(-sw * 0.8, 0, held ? -1.9 + Math.sin(t * 13) * 0.4 : -0.08);
    this.arms[1].rotation.set(sw * 0.8, 0, held ? 1.9 + Math.sin(t * 11) * 0.4 : 0.08);
    this.body.position.y = Math.abs(Math.cos(this.phase)) * amp * 0.05;
  }
}
