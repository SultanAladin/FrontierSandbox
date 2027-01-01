import * as THREE from "three";
import { clamp, groundHeight, rand, V } from "./utils";

export type VictimKind = "jeep" | "truck";
export interface Input { x: number; y: number; boost: boolean }

const std = (color: string, rough = 0.6, metal = 0.1) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
const dark = std("#17161a", 0.85);
const glass = std("#162a36", 0.08, 0.8);
const lamp = new THREE.MeshStandardMaterial({ color: "#fff4cc", emissive: "#ffd98a", emissiveIntensity: 4 });
const tail = new THREE.MeshStandardMaterial({ color: "#ff2a1a", emissive: "#ff1500", emissiveIntensity: 3 });

function box(g: THREE.Object3D, m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.rotation.x = rx;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  g.add(mesh);
  return mesh;
}

function buildVehicle(kind: "jeep" | "truck", color: string) {
  const g = new THREE.Group();
  const paint = std(color, 0.45, 0.35);
  const wheels: THREE.Object3D[] = [];
  const truck = kind === "truck";
  const L = truck ? 4.6 : 3.3;
  box(g, dark, 1.6, 0.25, L, 0, 0.65, 0);
  if (truck) {
    box(g, paint, 1.9, 1.35, 1.35, 0, 1.45, 1.35);
    box(g, glass, 1.7, 0.55, 0.06, 0, 1.75, 2.04);
    box(g, std("#6a6250", 0.95), 2, 1.5, 2.9, 0, 1.65, -0.85);
    for (let i = 0; i < 4; i++) box(g, dark, 2.06, 1.52, 0.07, 0, 1.66, 0.4 - i * 0.82);
  } else {
    box(g, paint, 1.8, 0.65, 3.2, 0, 1.05, 0);
    box(g, paint, 1.7, 0.18, 1.1, 0, 1.44, 0.95);
    box(g, glass, 1.6, 0.6, 0.08, 0, 1.75, 0.35, -0.25);
    for (const x of [-0.78, 0.78]) {
      box(g, dark, 0.1, 0.85, 0.1, x, 1.8, -0.95);
      box(g, dark, 0.1, 0.1, 1.3, x, 2.18, -0.35);
    }
    box(g, dark, 1.65, 0.1, 0.1, 0, 2.18, -0.95);
    box(g, std("#3d4a2a"), 0.5, 0.5, 0.4, 0.4, 1.65, -1.2);
    const sp = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.16, 8, 16), dark);
    sp.position.set(0, 1.25, -1.75);
    g.add(sp);
  }
  box(g, dark, 1.9, 0.22, 0.25, 0, 0.75, L / 2 + 0.05);
  for (const x of [-0.6, 0.6]) {
    box(g, lamp, 0.3, 0.2, 0.08, x, 1.05, truck ? 2.08 : 1.62);
    box(g, tail, 0.24, 0.14, 0.08, x, 1.0, -L / 2 - 0.03);
  }
  const tyre = new THREE.CylinderGeometry(0.52, 0.52, 0.42, 18);
  tyre.rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.23, 0.23, 0.45, 6);
  hub.rotateZ(Math.PI / 2);
  for (const x of [-0.98, 0.98])
    for (const z of truck ? [1.45, -0.6, -1.65] : [1.08, -1.08]) {
      const w = new THREE.Group();
      w.add(new THREE.Mesh(tyre, dark), new THREE.Mesh(hub, std("#8c8c90", 0.35, 0.8)));
      w.children[0].castShadow = true;
      w.position.set(x, 0.52, z);
      g.add(w);
      wheels.push(w);
    }
  return { g, wheels };
}

export class Victim {
  kind: VictimKind;
  group: THREE.Group;
  pos = V();
  yaw = 0;
  speed = 0;
  state: "free" | "held" | "falling" | "gone" = "free";
  claimed = false;
  isPlayer = false;
  respawn = 0;
  height: number;
  halfW = 1.22;
  coilLen: number;
  private wheels: THREE.Object3D[] = [];
  private wanderAngle = rand(0, 7);
  private wanderR: number;
  private phase = rand(0, 7);
  private vy = 0;

  constructor(kind: VictimKind, color: string) {
    this.kind = kind;
    const v = buildVehicle(kind, color);
    this.group = v.g;
    this.wheels = v.wheels;
    this.height = kind === "truck" ? 1.22 : 1.15;
    this.coilLen = kind === "truck" ? 2.4 : 1.8;
    this.wanderR = (kind === "truck" ? 32 : 28) + rand(-0.8, 0.8);
    this.group.rotation.order = "YXZ";
    this.spawn();
  }

  spawn() {
    this.wanderAngle = rand(0, Math.PI * 2);
    if (this.isPlayer) this.pos.set(rand(-8, 8), 0, 36);
    else this.pos.set(Math.cos(this.wanderAngle) * this.wanderR, 0, Math.sin(this.wanderAngle) * this.wanderR);
    this.yaw = this.isPlayer ? Math.PI : 0;
    this.speed = 0;
    this.state = "free";
    this.claimed = false;
    this.group.visible = true;
    this.group.rotation.set(0, this.yaw, 0);
  }

  center(out: THREE.Vector3) {
    return out.copy(this.pos).setY(this.pos.y + this.height);
  }

  eat() {
    this.state = "gone";
    this.group.visible = false;
    this.respawn = this.isPlayer ? 3 : rand(4, 8);
    this.claimed = false;
  }

  release() {
    this.state = "falling";
    this.vy = 3;
    this.claimed = false;
  }

  update(dt: number, time: number, threat: THREE.Vector3, input?: Input) {
    if (this.state === "gone") {
      this.respawn -= dt;
      if (this.respawn <= 0) this.spawn();
      return;
    }
    if (this.state === "held") {
      this.group.rotation.z = Math.sin(time * 9 + this.phase) * 0.22;
      this.group.rotation.x = Math.sin(time * 6.3) * 0.18;
      this.wheels.forEach((w) => (w.rotation.x += dt * 25));
    } else if (this.state === "falling") {
      this.vy -= 20 * dt;
      this.pos.y += this.vy * dt;
      const h = groundHeight(this.pos.x, this.pos.z);
      if (this.pos.y <= h) {
        this.pos.y = h;
        this.state = "free";
        this.speed = 0;
      }
    } else if (input) {
      const max = input.boost ? 19 : 12;
      this.speed += (input.y * max * (input.y < 0 ? 0.5 : 1) - this.speed) * Math.min(1, dt * 2);
      const grip = clamp(this.speed / 5, -1, 1) * 2;
      this.yaw -= input.x * grip * dt;
      this.pos.x += Math.sin(this.yaw) * this.speed * dt;
      this.pos.z += Math.cos(this.yaw) * this.speed * dt;
      const r = Math.hypot(this.pos.x, this.pos.z);
      if (r > 48) this.pos.multiplyScalar(48 / r);
      // don't drive through the plant's heart
      const dx = this.pos.x - threat.x, dz = this.pos.z - threat.z, d = Math.hypot(dx, dz);
      if (d < 5 && d > 0.01) {
        this.pos.x = threat.x + (dx / d) * 5;
        this.pos.z = threat.z + (dz / d) * 5;
      }
    } else {
      const td = Math.hypot(this.pos.x - threat.x, this.pos.z - threat.z);
      const v = td < 26 ? 9 : 6.5;
      // circle the creature, steering from wherever we actually are
      this.wanderAngle = Math.atan2(this.pos.z - threat.z, this.pos.x - threat.x);
      const wr = this.wanderR;
      const tx = threat.x + Math.cos(this.wanderAngle + 0.22) * wr, tz = threat.z + Math.sin(this.wanderAngle + 0.22) * wr;
      let diff = Math.atan2(tx - this.pos.x, tz - this.pos.z) - this.yaw;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      this.yaw += clamp(diff, -2.5 * dt, 2.5 * dt);
      this.speed += (v - this.speed) * Math.min(1, dt * 2);
      this.pos.x += Math.sin(this.yaw) * this.speed * dt;
      this.pos.z += Math.cos(this.yaw) * this.speed * dt;
    }

    if (this.state === "free") {
      const gy = groundHeight(this.pos.x, this.pos.z);
      this.pos.y = gy;
      const sx = Math.sin(this.yaw), sz = Math.cos(this.yaw);
      const pitch = Math.atan2(groundHeight(this.pos.x - sx, this.pos.z - sz) - groundHeight(this.pos.x + sx, this.pos.z + sz), 2);
      this.group.rotation.x = pitch;
      this.group.rotation.z = Math.sin(time * 19 + this.phase) * 0.008 * Math.min(1, Math.abs(this.speed));
      this.wheels.forEach((w) => (w.rotation.x += (this.speed * dt) / 0.52));
    }
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
  }
}
