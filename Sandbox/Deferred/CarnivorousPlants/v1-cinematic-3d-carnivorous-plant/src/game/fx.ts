import * as THREE from "three";
import { groundHeight, rand, V } from "./utils";

class ParticlePool {
  points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private dat: Float32Array; // size, alpha
  private p: { v: THREE.Vector3; life: number; max: number; size: number; grow: number; g: number; a: number }[] = [];
  private next = 0;
  private n: number;

  constructor(n: number, blending: THREE.Blending) {
    this.n = n;
    this.pos = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    this.dat = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) this.p.push({ v: V(), life: 0, max: 1, size: 0, grow: 0, g: 0, a: 0 });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute("dat", new THREE.BufferAttribute(this.dat, 2));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending,
      vertexColors: true,
      uniforms: { scale: { value: 600 } },
      vertexShader: `attribute vec2 dat; varying vec3 vC; varying float vA; uniform float scale;
        void main(){ vC=color; vA=dat.y; vec4 mv=modelViewMatrix*vec4(position,1.);
        gl_PointSize=min(512., dat.x*scale/-mv.z); gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `varying vec3 vC; varying float vA;
        void main(){ float d=length(gl_PointCoord-.5)*2.; float a=smoothstep(1.,0.1,d)*vA;
        if(a<.003) discard; gl_FragColor=vec4(vC,a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  emit(at: THREE.Vector3, vel: THREE.Vector3, color: THREE.Color, size: number, life: number, grow = 0, gravity = 0, alpha = 1) {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    const q = this.p[i];
    q.v.copy(vel);
    q.life = q.max = life;
    q.size = size;
    q.grow = grow;
    q.g = gravity;
    q.a = alpha;
    this.pos.set([at.x, at.y, at.z], i * 3);
    this.col.set([color.r, color.g, color.b], i * 3);
  }

  update(dt: number) {
    for (let i = 0; i < this.n; i++) {
      const q = this.p[i];
      if (q.life <= 0) {
        this.dat[i * 2 + 1] = 0;
        continue;
      }
      q.life -= dt;
      q.v.y -= q.g * dt;
      q.v.multiplyScalar(1 - dt * (q.grow ? 1.6 : 0.1));
      this.pos[i * 3] += q.v.x * dt;
      this.pos[i * 3 + 1] += q.v.y * dt;
      this.pos[i * 3 + 2] += q.v.z * dt;
      const t = 1 - q.life / q.max;
      this.dat[i * 2] = q.size + q.grow * t;
      this.dat[i * 2 + 1] = q.a * Math.max(0, Math.min(1, t * 8) * (1 - t));
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = a.color.needsUpdate = a.dat.needsUpdate = true;
  }
}

const DUST = new THREE.Color("#8d7b80");
const DRIP = new THREE.Color("#ff7fb4");

export class FX {
  group = new THREE.Group();
  private soft = new ParticlePool(700, THREE.NormalBlending);
  private glow = new ParticlePool(700, THREE.AdditiveBlending);
  private clods: THREE.InstancedMesh;
  private clod: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; s: number; life: number }[] = [];
  private nc = 0;
  shake = 0;

  constructor() {
    this.clods = new THREE.InstancedMesh(
      new THREE.DodecahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({ color: "#4a3b41", roughness: 1, flatShading: true }),
      260,
    );
    this.clods.castShadow = true;
    this.clods.frustumCulled = false;
    for (let i = 0; i < 260; i++) {
      this.clod.push({ p: V(0, -99, 0), v: V(), r: new THREE.Euler(), s: 0, life: 0 });
      this.clods.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
    }
    this.group.add(this.soft.points, this.glow.points, this.clods);
  }

  burst(at: THREE.Vector3, power = 1) {
    const p = V(), v = V();
    for (let i = 0; i < 14 * power; i++) {
      p.set(at.x + rand(-1, 1) * power, groundHeight(at.x, at.z) + rand(0, 0.6), at.z + rand(-1, 1) * power);
      v.set(rand(-3, 3), rand(0.5, 3), rand(-3, 3));
      this.soft.emit(p, v, DUST, rand(0.8, 1.8) * power, rand(1.2, 2.6), 3 * power, 0, 0.5);
    }
    for (let i = 0; i < 12 * power; i++) {
      const c = this.clod[this.nc];
      this.nc = (this.nc + 1) % this.clod.length;
      c.p.set(at.x + rand(-0.8, 0.8), groundHeight(at.x, at.z) + 0.2, at.z + rand(-0.8, 0.8));
      c.v.set(rand(-4, 4), rand(4, 11) * Math.sqrt(power), rand(-4, 4));
      c.s = rand(0.07, 0.32);
      c.life = rand(2, 4);
    }
  }

  dust(at: THREE.Vector3, size = 1) {
    this.soft.emit(at, V(rand(-0.5, 0.5), rand(0.1, 0.8), rand(-0.5, 0.5)), DUST, size, rand(0.8, 1.6), size * 2, 0, 0.35);
  }

  drip(at: THREE.Vector3) {
    this.glow.emit(at, V(0, -0.2, 0), DRIP, rand(0.12, 0.24), rand(0.9, 1.5), 0, 5, 0.9);
  }

  spark(at: THREE.Vector3, color: THREE.Color, size: number, life = 0.5, spread = 0.2) {
    this.glow.emit(at, V(rand(-spread, spread), rand(-spread, spread), rand(-spread, spread)), color, size, life, 0, 0, 0.8);
  }

  splatter(at: THREE.Vector3) {
    for (let i = 0; i < 45; i++)
      this.glow.emit(at, V(rand(-6, 6), rand(-2, 7), rand(-6, 6)), DRIP, rand(0.15, 0.6), rand(0.5, 1.1), 0, 14);
  }

  update(dt: number) {
    this.soft.update(dt);
    this.glow.update(dt);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = V();
    this.clod.forEach((c, i) => {
      if (c.life <= 0) return;
      c.life -= dt;
      c.v.y -= 18 * dt;
      c.p.addScaledVector(c.v, dt);
      const h = groundHeight(c.p.x, c.p.z);
      if (c.p.y < h) {
        c.p.y = h;
        c.v.multiplyScalar(0.4);
        c.v.y = Math.abs(c.v.y) * 0.5;
      } else {
        c.r.x += dt * 5;
        c.r.z += dt * 3;
      }
      const k = c.life <= 0 ? 0 : c.s * Math.min(1, c.life);
      m.compose(c.p, q.setFromEuler(c.r), s.set(k, k, k));
      this.clods.setMatrixAt(i, m);
    });
    this.clods.instanceMatrix.needsUpdate = true;
    this.shake *= Math.exp(-4 * dt);
  }
}
