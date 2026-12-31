import * as THREE from "three";
import type { Car } from "../sim/car";
import { type Plant, SUN } from "../sim/plant";
import { makeFrame } from "../sim/surface";

type Shot = "chase" | "low" | "side" | "lead" | "crane" | "tip" | "flyby";

// The sequence always returns to the chase view between set pieces.
const REEL: [Shot, number][] = [
  ["chase", 8],
  ["crane", 6.5],
  ["low", 5],
  ["tip", 6],
  ["chase", 7],
  ["lead", 4.5],
  ["flyby", 4.5],
  ["chase", 6],
  ["side", 5.5],
  ["tip", 5],
];
export const VIEWS: Shot[] = ["chase", "low", "side", "lead", "crane", "tip"];

const f = makeFrame();
const v = new THREE.Vector3();
const side = new THREE.Vector3();
const eye = new THREE.Vector3();
const look = new THREE.Vector3();
const up = new THREE.Vector3();
const m = new THREE.Matrix4();
const q = new THREE.Quaternion();

export class Director {
  cam: THREE.PerspectiveCamera;
  shot: Shot = "chase";
  /** index into VIEWS when the viewer has chosen a camera, otherwise null */
  pinned: number | null = null;
  yaw = 0;
  pitch = 0;
  dragging = false;
  calm = false;
  private step = 0;
  private t = 0;
  private n = new THREE.Vector3(0, 1, 0);
  private d = new THREE.Vector3(0, 0, -1);
  private fixed = new THREE.Vector3();
  private blocked = 0;
  private fresh = true;
  private spin = 0;
  private crane = new THREE.Vector3();

  constructor(cam: THREE.PerspectiveCamera) {
    this.cam = cam;
  }

  reset(car: Car) {
    this.n.copy(car.nrm);
    this.d.copy(car.fwd);
    this.pinned = null;
    this.step = 0;
    this.t = 0;
    this.shot = "chase";
    this.fresh = true;
  }

  private cut(s: Shot) {
    this.shot = s;
    this.t = 0;
    this.fresh = true;
    this.blocked = 0;
    this.spin = Math.random() < 0.5 ? 1 : -1;
  }

  next() {
    this.pinned = this.pinned === null ? 0 : (this.pinned + 1) % (VIEWS.length + 1);
    if (this.pinned === VIEWS.length) this.pinned = null;
    this.cut(this.pinned === null ? "chase" : VIEWS[this.pinned]);
  }

  update(plant: Plant, car: Car, dt: number, now: number) {
    this.t += dt;
    const k = 1 - Math.exp(-(car.mode === "grip" ? 5.5 : 2) * dt);
    if (car.mode === "grip") {
      this.n.lerp(car.nrm, k).normalize();
      this.d.lerp(car.fwd, k).normalize();
    }
    if (this.n.lengthSq() < 0.1) this.n.copy(car.nrm);

    if (this.pinned === null) {
      if (!car.auto || car.mode !== "grip") {
        if (this.shot !== "chase") this.cut("chase");
      } else if (this.t > REEL[this.step][1] || (this.blocked > 0.4 && this.shot !== "chase")) {
        this.step = this.blocked > 0.4 && this.shot !== "chase" ? 0 : (this.step + 1) % REEL.length;
        this.cut(REEL[this.step][0]);
      }
    }

    side.crossVectors(this.d, this.n).normalize();
    up.copy(this.n);
    let fov = 58;
    let ease = 1;
    const tall = this.cam.aspect < 0.8;
    switch (this.shot) {
      case "chase": {
        const back = (tall ? 12.5 : 9.6) + car.v * 0.03;
        eye.copy(car.pos).addScaledVector(this.d, -back).addScaledVector(this.n, tall ? 5.2 : 4.2);
        look.copy(car.pos).addScaledVector(this.d, 9).addScaledVector(this.n, tall ? 1.4 : 1.7);
        fov = 60 + car.v * 0.2;
        break;
      }
      case "low":
        eye.copy(car.pos).addScaledVector(this.d, -5.2).addScaledVector(side, -2.5).addScaledVector(this.n, 0.85);
        look.copy(car.pos).addScaledVector(this.d, 7).addScaledVector(this.n, 1.0);
        fov = 66;
        break;
      case "side": {
        const w = this.spin * 8.5;
        eye.copy(car.pos).addScaledVector(side, w).addScaledVector(this.n, 3.6).addScaledVector(this.d, 2.5 - this.t * 0.9);
        look.copy(car.pos).addScaledVector(this.d, 1.5).addScaledVector(this.n, 0.4);
        fov = 46;
        break;
      }
      case "lead":
        eye.copy(car.pos).addScaledVector(this.d, 8.5 + this.t * 0.8).addScaledVector(this.n, 1.9).addScaledVector(side, this.spin * 3.1);
        look.copy(car.pos).addScaledVector(this.n, 0.7);
        fov = 44;
        break;
      case "crane": {
        plant.leader.frameAt(car.along + 26, f);
        if (this.fresh) {
          // stand off on the sunny side of the stalk
          this.crane.copy(this.n).addScaledVector(side, 0.7 * this.spin);
          this.crane.addScaledVector(f.t, -this.crane.dot(f.t)).normalize();
        }
        v.copy(this.crane).applyAxisAngle(f.t, this.t * 0.1 * this.spin);
        eye.copy(car.pos).lerp(f.p, 0.5).addScaledVector(v, tall ? 96 : 70).addScaledVector(f.t, -26 + this.t * 2);
        look.copy(car.pos).lerp(f.p, 0.65).addScaledVector(f.t, 10);
        up.set(0, 1, 0);
        ease = 2.5;
        fov = 52;
        break;
      }
      case "tip": {
        const L = plant.leader;
        L.frameAt(L.length, f);
        v.copy(SUN).addScaledVector(f.t, -SUN.dot(f.t)).normalize();
        v.applyAxisAngle(f.t, this.spin * 0.7);
        v.applyAxisAngle(f.t, Math.sin(now * 0.2) * 0.4);
        eye.copy(f.p).addScaledVector(v, tall ? 44 : 31).addScaledVector(f.t, 15);
        look.copy(f.p).addScaledVector(f.t, -8);
        up.set(0, 1, 0);
        if (Math.abs(f.t.y) < 0.6) up.lerp(f.n, 0.3).normalize();
        ease = 3;
        fov = 56;
        break;
      }
      case "flyby": {
        if (this.fresh) {
          const s = car.s + car.v * 2.1;
          const st = car.surf.kind === "stem" ? car.surf : null;
          if (!st || s > st.length - 20) {
            this.fixed.copy(car.pos).addScaledVector(this.d, car.v * 2).addScaledVector(this.n, 5).addScaledVector(side, 6 * this.spin);
          } else {
            const p = { pos: new THREE.Vector3(), nrm: new THREE.Vector3(), tan: new THREE.Vector3(), stretch: 1 };
            st.surfaceAt(s, 3.5 * this.spin, p);
            this.fixed.copy(p.pos).addScaledVector(p.nrm, 2.1);
            this.fixed.addScaledVector(v.crossVectors(p.tan, p.nrm), 3 * this.spin);
          }
        }
        eye.copy(this.fixed);
        look.copy(car.pos).addScaledVector(this.n, 0.6);
        const dist = eye.distanceTo(car.pos);
        fov = THREE.MathUtils.clamp(900 / (dist + 6), 16, 62);
        break;
      }
    }

    // free look around the car by dragging
    if (!this.dragging) {
      const r = Math.exp(-0.9 * dt);
      this.yaw *= r;
      this.pitch *= r;
    }
    if (Math.abs(this.yaw) + Math.abs(this.pitch) > 0.002 && this.shot !== "tip") {
      v.subVectors(eye, car.pos).applyAxisAngle(up, this.yaw);
      side.crossVectors(v, up).normalize();
      v.applyAxisAngle(side, this.pitch);
      eye.copy(car.pos).add(v);
      look.lerp(car.pos, Math.min(1, Math.abs(this.yaw) + Math.abs(this.pitch)));
    }

    if (car.mode !== "grip") {
      // hang back and watch the drop
      eye.copy(this.cam.position).lerp(v.copy(car.pos).addScaledVector(this.n, 9).addScaledVector(this.d, -13), Math.min(1, dt * 1.6));
      look.copy(car.pos);
      up.copy(this.cam.up);
      fov = 60;
    }

    const j = this.calm ? 0 : car.jolt * 0.16 + Math.max(0, car.v - 30) * 0.0006;
    if (j > 0 && this.shot !== "crane" && this.shot !== "tip") {
      eye.addScaledVector(up, Math.sin(now * 41) * j).addScaledVector(side, Math.sin(now * 33 + 1) * j);
    }

    // never look at the action through a stalk, or from inside one
    if (this.shot !== "chase" && this.shot !== "low") {
      const target = this.shot === "tip" ? f.p : car.pos;
      let bad = plant.clearance(eye, 14) < 1.2;
      const span = eye.distanceTo(target);
      const stopAt = this.shot === "tip" ? 9 : 5;
      for (let i = 1; i < 9 && !bad; i++) {
        const x = (i / 9) * (span - stopAt);
        v.copy(target).lerp(eye, 1 - x / span);
        if (plant.clearance(v, 9) < 0.15) bad = true;
      }
      this.blocked = bad ? this.blocked + dt : 0;
      if (this.fresh && bad) this.blocked = 1;
    }

    this.cam.up.copy(up);
    m.lookAt(eye, look, up);
    q.setFromRotationMatrix(m);
    if (this.fresh || ease === 1) {
      this.cam.position.copy(eye);
      this.cam.quaternion.copy(q);
    } else {
      const e = 1 - Math.exp(-ease * dt);
      this.cam.position.lerp(eye, e);
      this.cam.quaternion.slerp(q, e);
    }
    const ff = tall ? fov * 1.16 : fov;
    this.cam.fov = this.fresh ? ff : this.cam.fov + (ff - this.cam.fov) * (1 - Math.exp(-4 * dt));
    this.cam.updateProjectionMatrix();
    this.fresh = false;
  }
}
