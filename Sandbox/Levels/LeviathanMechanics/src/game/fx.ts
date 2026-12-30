/**
 * Hybrid dust: short-lived GPU burst plumes + debris on impact, and a bounded, low-resolution
 * raymarched volume (tight ray/ellipsoid bounds, temporal reprojection) for lingering haze.
 */
import * as THREE from "three";
import { patch, G } from "../specimens/render/shared";
import type { World } from "./world";

const MAXP = 2600;
export const MAX_PUFFS = 16;

export class Particles {
  readonly mesh: THREE.Mesh;
  private a = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 4), 4);
  private b = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 4), 4);
  private c = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 4), 4);
  private head = 0;
  private dirty = false;
  readonly uCol = { value: new THREE.Color() };
  constructor() {
    const q = new THREE.PlaneGeometry(2, 2);
    const g = new THREE.InstancedBufferGeometry();
    g.index = q.index;
    g.setAttribute("position", q.attributes.position);
    for (const [n, at] of [["iP", this.a], ["iV", this.b], ["iM", this.c]] as const) {
      at.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(n, at);
    }
    for (let i = 0; i < MAXP; i++) this.c.setXYZW(i, -100, 0.1, 0, 0);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: { uTime: G.uTime, uCol: this.uCol },
        vertexShader: `attribute vec4 iP, iV, iM; uniform float uTime; varying vec2 q; varying float al, seed;
          void main(){ float t = uTime - iM.x; float k = t / iM.y;
            if (t < 0. || k > 1.) { gl_Position = vec4(2.,2.,2.,1.); return; }
            float drag = 1.6; vec3 p = iP.xyz + iV.xyz * (1. - exp(-drag*t)) / drag;
            p.y += -iP.w * t * t * .5 + .25 * t;
            float s = mix(iM.z, iM.w, 1. - pow(1. - k, 2.));
            vec4 mv = viewMatrix * vec4(p, 1.); mv.xy += position.xy * s; q = position.xy; seed = iV.w;
            al = smoothstep(0., .08, k) * pow(1. - k, 1.4) * smoothstep(1., 7., -mv.z);
            gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform vec3 uCol; varying vec2 q; varying float al, seed;
          float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 4375.85); }
          float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+1.), f.x), f.y); }
          void main(){ float r = length(q); if (r > 1.) discard;
            float m = n(q * 2.3 + seed) * .65 + n(q * 5. + seed * 3.) * .35;
            float a = smoothstep(1., .1, r + (m - .5) * .8) * al * .55;
            gl_FragColor = vec4(uCol * (.75 + .35 * q.y + .25 * m), a); }`,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, gravity: number, life: number, s0: number, s1: number) {
    const i = this.head;
    this.head = (this.head + 1) % MAXP;
    this.a.setXYZW(i, x, y, z, gravity);
    this.b.setXYZW(i, vx, vy, vz, Math.random() * 50);
    this.c.setXYZW(i, G.uTime.value, life, s0, s1);
    this.dirty = true;
  }
  flush() {
    if (!this.dirty) return;
    this.a.needsUpdate = this.b.needsUpdate = this.c.needsUpdate = true;
    this.dirty = false;
  }
}

const MAXD = 320;
interface Chunk {
  p: THREE.Vector3;
  v: THREE.Vector3;
  r: THREE.Euler;
  w: number;
  s: number;
  life: number;
  rest: boolean;
}

export class Debris {
  readonly mesh: THREE.InstancedMesh;
  chunks: Chunk[] = [];
  private d = new THREE.Object3D();
  constructor(color: number) {
    const g = new THREE.TetrahedronGeometry(1, 0).scale(1, 0.55, 1.2);
    const m = patch(new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 1 }), { key: "debris" });
    this.mesh = new THREE.InstancedMesh(g, m, MAXD);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.count = 0;
  }
  burst(x: number, y: number, z: number, n: number, speed: number, size: number, fx = 0, fz = 0) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2,
        r = Math.random() * speed;
      this.chunks.push({
        p: new THREE.Vector3(x + Math.cos(a) * 2, y + 0.5, z + Math.sin(a) * 2),
        v: new THREE.Vector3(Math.cos(a) * r + fx, 4 + Math.random() * speed, Math.sin(a) * r + fz),
        r: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
        w: (Math.random() - 0.5) * 8,
        s: size * (0.4 + Math.random() * Math.random() * 1.4),
        life: 6 + Math.random() * 6,
        rest: false,
      });
    }
    if (this.chunks.length > MAXD) this.chunks.splice(0, this.chunks.length - MAXD);
  }
  update(dt: number, world: World) {
    let n = 0;
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i];
      c.life -= dt;
      if (c.life <= 0) {
        this.chunks.splice(i, 1);
        continue;
      }
      if (!c.rest) {
        c.v.y -= 18 * dt;
        c.p.addScaledVector(c.v, dt);
        c.r.x += c.w * dt;
        c.r.z += c.w * 0.6 * dt;
        const h = world.height(c.p.x, c.p.z) + c.s * 0.25;
        if (c.p.y < h) {
          c.p.y = h;
          if (c.v.y > -3) c.rest = true;
          c.v.set(c.v.x * 0.45, -c.v.y * 0.25, c.v.z * 0.45);
          c.w *= 0.4;
        }
      }
      this.d.position.copy(c.p);
      this.d.rotation.copy(c.r);
      this.d.scale.setScalar(c.s * Math.min(1, c.life));
      this.d.updateMatrix();
      this.mesh.setMatrixAt(n++, this.d.matrix);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export interface Puff {
  x: number;
  y: number;
  z: number;
  r: number;
  density: number;
  age: number;
  life: number;
}

const QUAD_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

export class PostPipeline {
  private scene: THREE.WebGLRenderTarget;
  private hist: THREE.WebGLRenderTarget[] = [];
  private flip = 0;
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private qs = new THREE.Scene();
  private qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private march: THREE.ShaderMaterial;
  private comp: THREE.ShaderMaterial;
  private prevVP = new THREE.Matrix4();
  private hasHist = false;
  private w = 1;
  private h = 1;
  private scale = -1;
  puffs: Puff[] = [];
  active = 0;

  constructor(dust: THREE.Color) {
    const depth = new THREE.DepthTexture(1, 1);
    depth.type = THREE.UnsignedIntType;
    this.scene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture: depth, samples: 4 });
    for (let i = 0; i < 2; i++) this.hist.push(new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
    this.march = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: depth },
        tHist: { value: null },
        uInvVP: { value: new THREE.Matrix4() },
        uPrevVP: { value: new THREE.Matrix4() },
        uCam: { value: new THREE.Vector3() },
        uPuffs: { value: Array.from({ length: MAX_PUFFS }, () => new THREE.Vector4()) },
        uDens: { value: new Float32Array(MAX_PUFFS) },
        uCount: { value: 0 },
        uSteps: { value: 22 },
        uTime: G.uTime,
        uCol: { value: dust },
        uSun: G.uSunDir,
        uSunCol: G.uFogSun,
        uBlend: { value: 0 },
      },
      vertexShader: QUAD_VS,
      depthTest: false,
      depthWrite: false,
      fragmentShader: `
        uniform sampler2D tDepth, tHist; uniform mat4 uInvVP, uPrevVP; uniform vec3 uCam, uCol, uSun, uSunCol;
        uniform vec4 uPuffs[${MAX_PUFFS}]; uniform float uDens[${MAX_PUFFS}]; uniform int uCount, uSteps; uniform float uTime, uBlend; varying vec2 vUv;
        float h3(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
          return mix(mix(mix(h3(i), h3(i+vec3(1,0,0)), f.x), mix(h3(i+vec3(0,1,0)), h3(i+vec3(1,1,0)), f.x), f.y),
                     mix(mix(h3(i+vec3(0,0,1)), h3(i+vec3(1,0,1)), f.x), mix(h3(i+vec3(0,1,1)), h3(i+vec3(1,1,1)), f.x), f.y), f.z); }
        void main(){
          float z = texture2D(tDepth, vUv).x;
          vec4 wp = uInvVP * vec4(vUv * 2. - 1., z * 2. - 1., 1.); vec3 P = wp.xyz / wp.w;
          vec3 rd = P - uCam; float far = length(rd); rd /= far;
          float tmin = 1e5, tmax = 0.;
          for (int i = 0; i < ${MAX_PUFFS}; i++) { if (i >= uCount) break;
            vec3 oc = (uCam - uPuffs[i].xyz) * vec3(1., 1.7, 1.), d = rd * vec3(1., 1.7, 1.);
            float a = dot(d,d), b = dot(oc,d), c = dot(oc,oc) - uPuffs[i].w * uPuffs[i].w, disc = b*b - a*c;
            if (disc <= 0.) continue; float s = sqrt(disc);
            float t1 = (-b + s) / a; if (t1 <= 0.) continue;
            tmin = min(tmin, max((-b - s) / a, 0.)); tmax = max(tmax, t1); }
          tmax = min(tmax, far);
          vec4 acc = vec4(0.);
          if (tmax > tmin) {
            float dt = (tmax - tmin) / float(uSteps);
            float jit = fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(.06711, .00584))) + uTime * 7.31);
            float t = tmin + dt * jit;
            for (int s = 0; s < 64; s++) { if (s >= uSteps || acc.a > .9) break;
              vec3 p = uCam + rd * t; float d = 0.;
              for (int i = 0; i < ${MAX_PUFFS}; i++) { if (i >= uCount) break;
                vec3 q = (p - uPuffs[i].xyz) * vec3(1., 1.7, 1.) / uPuffs[i].w; float r2 = dot(q,q);
                if (r2 < 1.) d += (1. - r2) * uDens[i]; }
              if (d > .001) {
                vec3 np = p * .23 + vec3(uTime * .12, -uTime * .2, uTime * .07);
                float n = n3(np) * .65 + n3(np * 2.9) * .35;
                d *= smoothstep(.3, .75, n) * 1.7;
                float a = 1. - exp(-d * dt * .17);
                float light = .6 + .4 * clamp((n3(np + uSun * .9) - n) * -2. + .5, 0., 1.);
                vec3 col = uCol * light + uSunCol * .12 * pow(max(dot(rd, uSun), 0.), 4.);
                acc.rgb += (1. - acc.a) * a * col; acc.a += (1. - acc.a) * a; }
              t += dt; }
          }
          if (uBlend > 0.) {
            float tr = tmax > tmin ? mix(tmin, tmax, .3) : min(far, 80.);
            vec4 pc = uPrevVP * vec4(uCam + rd * tr, 1.); vec2 puv = pc.xy / pc.w * .5 + .5;
            if (pc.w > 0. && puv.x > 0. && puv.x < 1. && puv.y > 0. && puv.y < 1.) acc = mix(acc, texture2D(tHist, puv), uBlend);
          }
          gl_FragColor = acc; }`,
    });
    this.comp = new THREE.ShaderMaterial({
      uniforms: { tScene: { value: this.scene.texture }, tDust: { value: null }, uUse: { value: 0 }, uHurt: { value: 0 } },
      vertexShader: QUAD_VS,
      depthTest: false,
      depthWrite: false,
      fragmentShader: `uniform sampler2D tScene, tDust; uniform float uUse, uHurt; varying vec2 vUv;
        vec3 aces(vec3 x){ return clamp((x * (2.51*x + .03)) / (x * (2.43*x + .59) + .14), 0., 1.); }
        void main(){ vec3 c = texture2D(tScene, vUv).rgb;
          if (uUse > .5) { vec4 d = texture2D(tDust, vUv); c = c * (1. - d.a) + d.rgb; }
          c = aces(c * .92);
          float v = length(vUv - .5); c *= 1. - .32 * smoothstep(.35, .85, v);
          c = mix(c, vec3(.22, .02, .01), uHurt * smoothstep(.2, .75, v));
          gl_FragColor = vec4(pow(c, vec3(1./2.2)), 1.); }`,
    });
    this.quad.frustumCulled = false;
    this.qs.add(this.quad);
  }

  addPuff(x: number, y: number, z: number, r: number, density: number, life: number) {
    // merge with a young neighbour to keep the volume count bounded
    for (const p of this.puffs)
      if (p.age < 1 && Math.hypot(p.x - x, p.z - z) < p.r * 0.6) {
        p.r = Math.min(14, p.r + r * 0.12);
        p.density = Math.min(1.2, p.density + density * 0.3);
        return;
      }
    this.puffs.push({ x, y, z, r, density, age: 0, life });
    if (this.puffs.length > 48) this.puffs.shift();
  }

  setSize(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.scene.setSize(w, h);
    this.scale = -1;
  }

  render(renderer: THREE.WebGLRenderer, world: THREE.Scene, cam: THREE.PerspectiveCamera, dt: number, scale: number, steps: number, hurt: number) {
    renderer.setRenderTarget(this.scene);
    renderer.render(world, cam);

    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.age += dt;
      p.y += 0.35 * dt;
      p.r += (p.age < 2 ? 2 : 0.25) * dt;
      if (p.age > p.life) this.puffs.splice(i, 1);
    }

    const use = scale > 0 && steps > 0;
    if (use) {
      if (scale !== this.scale) {
        this.scale = scale;
        for (const t of this.hist) t.setSize(Math.max(2, Math.round(this.w * scale)), Math.max(2, Math.round(this.h * scale)));
        this.hasHist = false;
      }
      const u = this.march.uniforms;
      // nearest volumes only
      const near = [...this.puffs].sort((a, b) => Math.hypot(a.x - cam.position.x, a.z - cam.position.z) - a.r * 2 - (Math.hypot(b.x - cam.position.x, b.z - cam.position.z) - b.r * 2)).slice(0, MAX_PUFFS);
      this.active = near.length;
      near.forEach((p, i) => {
        u.uPuffs.value[i].set(p.x, p.y, p.z, p.r);
        u.uDens.value[i] = p.density * Math.min(1, p.age * 2) * Math.min(1, (p.life - p.age) / (p.life * 0.6));
      });
      u.uCount.value = near.length;
      u.uSteps.value = Math.min(64, steps);
      u.uCam.value.copy(cam.position);
      u.uInvVP.value.multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse);
      u.uPrevVP.value.copy(this.prevVP);
      u.uBlend.value = this.hasHist ? 0.8 : 0;
      u.tHist.value = this.hist[this.flip].texture;
      this.flip ^= 1;
      this.quad.material = this.march;
      renderer.setRenderTarget(this.hist[this.flip]);
      renderer.render(this.qs, this.qc);
      this.hasHist = true;
    } else {
      this.active = 0;
      this.hasHist = false;
    }
    this.prevVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);

    this.comp.uniforms.tDust.value = this.hist[this.flip].texture;
    this.comp.uniforms.uUse.value = use ? 1 : 0;
    this.comp.uniforms.uHurt.value = hurt;
    this.quad.material = this.comp;
    renderer.setRenderTarget(null);
    renderer.render(this.qs, this.qc);
  }

  dispose() {
    this.scene.dispose();
    for (const t of this.hist) t.dispose();
    this.march.dispose();
    this.comp.dispose();
  }
}
