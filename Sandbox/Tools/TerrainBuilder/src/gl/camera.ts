import { add, clamp, cross, dot, mul, norm, sub } from "../terrain/math";
import type { Vec3 } from "../terrain/types";

export const FOV_Y = (58 * Math.PI) / 180;

export type CameraMode = "orbit" | "explore";

/**
 * A single camera model for both modes: yaw/pitch/dist around `target`.
 * In orbit mode dragging pivots around the target, in explore mode the eye
 * stays still and the view direction turns (good for walking through caves).
 */
export class Camera {
  target: Vec3 = [0, 6, -4];
  yaw = 0.6;
  pitch = 0.5;
  dist = 90;
  mode: CameraMode = "orbit";

  get position(): Vec3 {
    const cp = Math.cos(this.pitch);
    return add(this.target, mul([Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp], this.dist));
  }

  basis() {
    const forward = norm(sub(this.target, this.position));
    const right = norm(cross(forward, [0, 1, 0]));
    const up = cross(right, forward);
    return { forward, right, up };
  }

  lookFrom(pos: Vec3, target: Vec3, mode: CameraMode) {
    const d = sub(pos, target);
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    this.target = [...target];
    this.dist = l;
    this.pitch = Math.asin(clamp(d[1] / l, -0.999, 0.999));
    this.yaw = Math.atan2(d[0], d[2]);
    this.mode = mode;
  }

  rotate(dx: number, dy: number) {
    const eye = this.position;
    this.yaw -= dx * 0.005;
    this.pitch = clamp(this.pitch + dy * 0.005, -1.45, 1.52);
    if (this.mode === "explore") {
      // keep the eye fixed, swing the target around it
      const cp = Math.cos(this.pitch);
      this.target = sub(eye, mul([Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp], this.dist));
    }
  }

  pan(dx: number, dy: number) {
    const { right, up } = this.basis();
    const k = this.mode === "orbit" ? this.dist * 0.0016 : 0.025;
    this.target = add(this.target, add(mul(right, -dx * k), mul(up, dy * k)));
  }

  zoom(delta: number) {
    if (this.mode === "orbit") {
      this.dist = clamp(this.dist * Math.exp(delta * 0.001), 3, 220);
    } else {
      this.move(-delta * 0.012, 0, 0);
    }
  }

  move(forwardAmt: number, rightAmt: number, upAmt: number) {
    const { forward, right } = this.basis();
    this.target = add(this.target, add(add(mul(forward, forwardAmt), mul(right, rightAmt)), [0, upAmt, 0]));
  }

  /** world → screen in CSS pixels; null when behind the camera */
  project(p: Vec3, width: number, height: number): [number, number, number] | null {
    const { forward, right, up } = this.basis();
    const d = sub(p, this.position);
    const z = dot(d, forward);
    if (z < 0.3) return null;
    const f = height / 2 / Math.tan(FOV_Y / 2);
    return [width / 2 + (dot(d, right) / z) * f, height / 2 - (dot(d, up) / z) * f, z];
  }
}

export const VIEW_PRESETS: { id: string; label: string; pos: Vec3; target: Vec3; mode: CameraMode; cutY?: number }[] = [
  { id: "overview", label: "Overview", pos: [58, 60, 80], target: [9, 2, 1], mode: "orbit" },
  { id: "gorge", label: "Gorge", pos: [-27, 6.5, 14], target: [2, 6, 15.5], mode: "explore" },
  { id: "cliffs", label: "Cliffs", pos: [18, 23, 31], target: [-7, 14, -10], mode: "orbit" },
  { id: "entrance", label: "Cave Mouth", pos: [-4, 16, 11], target: [-10, 14.5, -14], mode: "explore" },
  { id: "chamber", label: "Cavern", pos: [-8.6, 14.6, -24.4], target: [-18, 12.6, -28.5], mode: "explore" },
  { id: "tunnel", label: "Tunnel", pos: [-20.2, 3.6, 7], target: [-14, 3.2, -2], mode: "explore" },
  { id: "formations", label: "Formations", pos: [-8, 27, 66], target: [-18, 13, 31], mode: "orbit" },
  { id: "section", label: "Cave Section", pos: [2, 78, 34], target: [-8, 9, -16], mode: "orbit", cutY: 13.6 },
];
