import * as THREE from "three";
import { G, clamp, rand, lerp } from "./util";
import { sharkMaterial } from "./models";
import type { Env, Vehicle } from "./vehicle";

type State = "cruise" | "stalk" | "air" | "recover";
const SAMPLES = [0.45, 0.24, 0.0, -0.26, -0.5];
const GIRTH = [0.04, 0.085, 0.1, 0.045, 0.02];
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();

export class Shark {
  pos = new THREE.Vector3();
  vel = new THREE.Vector3(0, 0, 8);
  dir = new THREE.Vector3(0, 0, 1);
  state: State = "cruise";
  t = 0;
  cooldown: number;
  mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private phase = Math.random() * 6;
  private open = 0;
  private above = [false, false, false, false, false];
  private orbit = Math.random() * 6.28;
  private p0 = new THREE.Vector3();
  private m0 = new THREE.Vector3();
  breach = new THREE.Vector3();
  private bv = new THREE.Vector3();
  private dur = 1.7;
  private bit = false;

  constructor(public length: number, geo: THREE.BufferGeometry, shared: Record<string, THREE.IUniform>) {
    this.mat = sharkMaterial(shared);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.scale.setScalar(length);
    this.mesh.rotation.order = "YXZ";
    this.mesh.frustumCulled = false;
    this.cooldown = rand(5, 10) + length * 0.2;
  }

  spawn(x: number, z: number, env: Env) {
    this.pos.set(x, env.height(x, z) - this.length * 0.14, z);
    this.vel.set(0, 0, 9);
    this.dir.set(0, 0, 1);
    this.state = "cruise";
    this.above = [false, false, false, false, false];
  }

  /** Commit to a ballistic ambush: aim at where the target will be when the body is airborne. */
  attack(target: Vehicle, dur = 2.0, side?: number, hitAt?: number) {
    const L = this.length;
    this.state = "stalk";
    this.t = 0;
    this.dur = dur;
    this.bit = false;
    const vy = Math.sqrt(2 * G * (L * 0.3 + L * 0.2));
    // by default the jaws reach the surface at the aim point just as the body breaks out
    const tHit = hitAt ?? 0.12;
    const pred = _a.copy(target.pos).addScaledVector(target.vel, dur + tHit);
    pred.x += rand(-2.8, 2.8);
    pred.z += rand(-2.8, 2.8);
    target.forward(_c);
    const s = side ?? (this.pos.x > target.pos.x ? 1 : -1);
    const dirx = -_c.z * s, dirz = _c.x * s;
    const vh = 6 + L * 0.3;
    this.bv.set(dirx * vh, vy, dirz * vh);
    const reach = hitAt === undefined ? (L * 0.32 * vh) / Math.hypot(vh, vy) : 0;
    this.breach.set(pred.x - dirx * (vh * tHit + reach), -L * 0.22, pred.z - dirz * (vh * tHit + reach));
    this.p0.copy(this.pos);
    this.m0.set(this.vel.x, -L * 0.45, this.vel.z);
  }

  update(dt: number, env: Env, target: Vehicle, canAttack: boolean) {
    const L = this.length;
    this.t += dt;
    let openTarget = 0.12, swim = 1;
    if (this.state === "cruise") {
      this.cooldown -= dt;
      this.orbit += dt * 0.23;
      target.forward(_c);
      const r = 18 + L * 1.1;
      _a.set(
        target.pos.x + _c.x * 28 + Math.cos(this.orbit) * r,
        0,
        target.pos.z + _c.z * 28 + Math.sin(this.orbit) * r,
      );
      const dist = Math.hypot(this.pos.x - target.pos.x, this.pos.z - target.pos.z);
      // lost contact: resurface ahead, well outside the player's immediate view
      if (dist > 260 || this.pos.z < target.pos.z - 110) {
        const x = env.world.safeX(target.pos.z + 150) + rand(-20, 20);
        this.spawn(x, target.pos.z + 150 + rand(0, 60), env);
      }
      _b.copy(_a).sub(this.pos);
      _b.y = 0;
      const want = Math.atan2(_b.x, _b.z);
      let yaw = Math.atan2(this.vel.x, this.vel.z);
      let turn = Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw));
      const look = L * 0.9 + 8;
      const ahead = env.world.distance(this.pos.x + Math.sin(yaw) * look, -1, this.pos.z + Math.cos(yaw) * look);
      if (ahead < L * 0.25 + 4) turn = 1.5;
      yaw += clamp(turn, -0.9, 0.9) * dt;
      const sp = clamp(target.speed * 0.9 + (dist - 40) * 0.12, 8, 25);
      const cur = Math.hypot(this.vel.x, this.vel.z);
      const ns = lerp(cur, sp, 1 - Math.exp(-dt));
      this.vel.set(Math.sin(yaw) * ns, 0, Math.cos(yaw) * ns);
      this.pos.addScaledVector(this.vel, dt);
      // cruise just under the surface: back awash, dorsal fin cutting through
      const depth = env.height(this.pos.x, this.pos.z) - L * (0.118 + 0.035 * Math.sin(this.orbit * 2.3));
      const vy = (depth - this.pos.y) * 2.2;
      this.pos.y += vy * dt;
      this.dir.set(this.vel.x, vy * 0.3, this.vel.z).normalize();
      if (canAttack && this.cooldown <= 0 && target.alive && target.invuln <= 0 && dist < 85 + L) this.attack(target);
    } else if (this.state === "stalk") {
      const s = Math.min(1, this.t / this.dur);
      const s2 = s * s, s3 = s2 * s;
      const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
      const d = this.dur;
      _a.copy(this.pos);
      this.pos.set(0, 0, 0)
        .addScaledVector(this.p0, h00).addScaledVector(this.m0, h10 * d)
        .addScaledVector(this.breach, h01).addScaledVector(this.bv, h11 * d * 0.85);
      this.vel.copy(this.pos).sub(_a).divideScalar(Math.max(dt, 1e-3));
      if (s < 0.75) this.pos.y = Math.min(this.pos.y, -L * 0.16);
      if (this.vel.lengthSq() > 1) this.dir.copy(this.vel).normalize();
      openTarget = s;
      swim = 2.2;
      // boil on the surface above the rising animal
      if (Math.random() < dt * (20 + s * 120)) {
        const bx = this.pos.x + rand(-2, 2) * L * 0.12, bz = this.pos.z + rand(-2, 2) * L * 0.12;
        const y = env.height(bx, bz);
        env.parts.foam(bx, bz, rand(0.08, 0.2), rand(1, 3));
        env.wake.addFoam(bx, bz, 1.6, 0.12);
        if (s > 0.55) env.parts.emit(bx, y, bz, rand(-1, 1), rand(1, 4), rand(-1, 1), rand(0.04, 0.12), 1, 1, 0.8);
      }
      env.wake.push(this.pos.x, this.pos.z, L * 0.16, Math.sin(this.t * 22) * 0.05 * s);
      if (s >= 1) {
        this.state = "air";
        this.t = 0;
        this.vel.copy(this.bv);
      }
    } else if (this.state === "air") {
      const water = env.height(this.pos.x, this.pos.z);
      if (this.pos.y < water) {
        // still driven by the tail while partly submerged
        if (this.vel.y < 0) this.vel.multiplyScalar(Math.exp(-1.6 * dt));
      }
      if (this.pos.y > water - L * 0.06 || this.vel.y < 0) this.vel.y -= G * dt;
      this.pos.addScaledVector(this.vel, dt);
      this.dir.copy(this.vel).normalize();
      openTarget = this.vel.y > -4 ? 1 : 0.2;
      swim = 1.6;
      if (this.vel.y < 0 && this.pos.y < water - L * 0.28) {
        this.state = "recover";
        this.t = 0;
      }
    } else {
      this.vel.multiplyScalar(Math.exp(-0.7 * dt));
      this.vel.y += (-L * 0.3 - this.pos.y) * 1.8 * dt;
      this.vel.y *= Math.exp(-1.6 * dt);
      this.pos.addScaledVector(this.vel, dt);
      this.dir.lerp(_a.set(this.vel.x, this.vel.y * 0.4, this.vel.z).normalize(), 1 - Math.exp(-3 * dt)).normalize();
      if (this.t > 2.6) {
        this.state = "cruise";
        this.cooldown = rand(8, 15);
      }
    }

    // never pass through rock
    if (this.state === "cruise" || this.state === "recover") {
      const d = env.world.distance(this.pos.x, -1, this.pos.z);
      if (d < L * 0.16) {
        env.world.gradient(this.pos.x, -1, this.pos.z, _a);
        this.pos.x += _a.x * (L * 0.16 - d);
        this.pos.z += _a.z * (L * 0.16 - d);
      }
    }

    this.surfaceEffects(dt, env);
    this.open += (openTarget - this.open) * (1 - Math.exp(-6 * dt));
    this.phase += dt * (1.2 + (Math.min(this.vel.length(), 24) / L) * 5.5) * swim;
    this.mat.uniforms.uPhase.value = this.phase;
    this.mat.uniforms.uOpen.value = this.open;
    this.mat.uniforms.uAmp.value = 0.038 * swim;
    this.sync();
    return this.hit(target);
  }

  sync() {
    this.mesh.position.copy(this.pos);
    const d = this.dir;
    this.mesh.rotation.set(-Math.asin(clamp(d.y, -0.99, 0.99)), Math.atan2(d.x, d.z), 0);
  }

  private surfaceEffects(dt: number, env: Env) {
    const L = this.length;
    const sp = this.vel.length();
    for (let i = 0; i < SAMPLES.length; i++) {
      const x = this.pos.x + this.dir.x * SAMPLES[i] * L;
      const y = this.pos.y + this.dir.y * SAMPLES[i] * L;
      const z = this.pos.z + this.dir.z * SAMPLES[i] * L;
      const water = env.height(x, z);
      const top = y + GIRTH[i] * L;
      const isAbove = y > water;
      const violent = this.state === "air" || this.state === "stalk" || this.state === "recover";
      // breach / re-entry: the body crosses the interface
      if (violent && isAbove !== this.above[i] && Math.abs(this.vel.y) > 3) {
        const entering = !isAbove;
        const r = GIRTH[i] * L * 1.7 + 0.6;
        env.parts.splash(x, water, z, r, Math.abs(this.vel.y) * (entering ? 1.25 : 0.95) + r * 0.7, this.vel.x, this.vel.z, entering ? 1.0 : 0.85);
        env.wake.push(x, z, r * 1.6, entering ? -0.55 : 0.5);
        env.wake.addFoam(x, z, r * 2, 0.9);
      }
      this.above[i] = isAbove;
      // water streaming off the airborne body
      if (this.state === "air" && y > water + 0.5 && Math.random() < dt * 9 * L) {
        const g = GIRTH[i] * L;
        env.parts.emit(x + rand(-g, g), y + rand(-g, g * 0.4), z + rand(-g, g),
          this.vel.x * rand(0.55, 0.9), this.vel.y * rand(0.3, 0.8), this.vel.z * rand(0.55, 0.9),
          rand(0.05, 0.16), rand(0.8, 2), Math.random() < 0.6 ? 0 : 1, 0.45);
      }
      if (this.state === "cruise" && i > 0 && i < 4 && top > water - 0.3) env.wake.push(x, z, L * 0.07 + 0.5, -0.012 * sp * dt * 2);
    }
    if (this.state === "cruise") {
      // dorsal fin slicing the surface
      const fx = this.pos.x - this.dir.x * L * 0.01, fz = this.pos.z - this.dir.z * L * 0.01;
      const water = env.height(fx, fz);
      if (this.pos.y + L * 0.21 > water) {
        const px = this.dir.z, pz = -this.dir.x;
        const n = Math.floor(sp * 7 * dt + Math.random());
        for (let i = 0; i < n; i++) {
          const s = Math.random() < 0.5 ? -1 : 1;
          const lead = L * 0.075;
          env.parts.emit(fx + this.dir.x * lead, water, fz + this.dir.z * lead,
            this.vel.x * 0.6 + px * s * rand(0.5, 2.5), rand(0.6, 2.2), this.vel.z * 0.6 + pz * s * rand(0.5, 2.5), rand(0.03, 0.09), rand(0.4, 0.9), 0, 0.45);
        }
        for (let i = 0; i < n * 2; i++) {
          const s = rand(-1, 1);
          env.parts.foam(fx + px * s * 0.3, fz + pz * s * 0.3, rand(0.04, 0.12), rand(1.5, 4), px * s * 2, pz * s * 2);
        }
        env.wake.addFoam(fx, fz, 0.8, sp * dt * 0.3);
      }
    }
  }

  private hit(v: Vehicle) {
    if (!v.alive || v.invuln > 0) return false;
    const L = this.length;
    for (const s of [0.45, 0.32, 0.18, 0.0]) {
      _a.copy(this.pos).addScaledVector(this.dir, s * L);
      const r = L * (s > 0.4 ? 0.045 : 0.07) + 0.6;
      if (_a.distanceToSquared(v.pos) < r * r) {
        if (this.state === "stalk" && this.t < this.dur * 0.82) return false;
        if (this.state === "air" || this.state === "stalk") {
          if (this.bit) return false;
          this.bit = true;
          v.kill("TAKEN BY A SHARK");
          return true;
        }
        _b.copy(v.pos).sub(_a).normalize();
        v.vel.addScaledVector(_b, 7);
        v.vel.y += 3;
        v.w.x += rand(-2, 2);
        v.damage(34, "RAMMED BY A SHARK");
        v.invuln = Math.max(v.invuln, 1.2);
        return true;
      }
    }
    return false;
  }
}
