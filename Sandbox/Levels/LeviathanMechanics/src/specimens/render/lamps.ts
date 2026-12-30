import * as THREE from "three";
import type { SpineRig } from "../creatures/rig";
import type { Actor } from "./leviathans";

/** Demo 1's search beams/eye-shine sprites are intentionally disabled (no glow stacks). */
export class Lamps {
  readonly group = new THREE.Group();
  push(_a: Actor, _rig: SpineRig) {}
  flush(_cam: THREE.Camera) {}
}
