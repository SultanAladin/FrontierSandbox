import * as THREE from "three";
import { G, rand, clamp } from "./util";
import { COMMON, SHADOW } from "./shaders";
import { WIND_DIR, type WakeSim } from "./waves";

export type Height = (x: number, z: number) => number;

/* kinds: 0 = ligament / sheet liquid, 1 = droplet, 2 = aerosol mist */
const MAXS = 26000;
const MAXF = 22000;

export class Particles {
  // spray state
  private p = new Float32Array(MAXS * 3);
  private v = new Float32Array(MAXS * 3);
  private s = new Float32Array(MAXS * 5); // size, age, life, kind, aeration
  n = 0;
  private cursor = 0;
  // foam state: x, z, vx, vz, size, age, life, y
  private f = new Float32Array(MAXF * 8);
  nf = 0;
  private fcursor = 0;
  private frame = 0;

  spray: THREE.InstancedBufferGeometry;
  foamGeo: THREE.InstancedBufferGeometry;
  private a0 = new THREE.InstancedBufferAttribute(new Float32Array(MAXS * 4), 4);
  private a1 = new THREE.InstancedBufferAttribute(new Float32Array(MAXS * 4), 4);
  private fa = new THREE.InstancedBufferAttribute(new Float32Array(MAXF * 4), 4);
  private fb = new THREE.InstancedBufferAttribute(new Float32Array(MAXF), 1);

  constructor() {
    const ico = new THREE.IcosahedronGeometry(1, 0);
    ico.computeVertexNormals();
    const nn = ico.attributes.position.clone();
    ico.setAttribute("normal", nn); // smooth radial normals
    this.spray = new THREE.InstancedBufferGeometry();
    this.spray.setAttribute("position", ico.attributes.position);
    this.spray.setAttribute("normal", ico.attributes.normal);
    this.a0.setUsage(THREE.DynamicDrawUsage);
    this.a1.setUsage(THREE.DynamicDrawUsage);
    this.spray.setAttribute("iPos", this.a0);
    this.spray.setAttribute("iVel", this.a1);
    const dome = new THREE.SphereGeometry(1, 6, 2, 0, Math.PI * 2, 0, Math.PI / 2);
    this.foamGeo = new THREE.InstancedBufferGeometry();
    this.foamGeo.setIndex(dome.index);
    this.foamGeo.setAttribute("position", dome.attributes.position);
    this.foamGeo.setAttribute("normal", dome.attributes.normal);
    this.fa.setUsage(THREE.DynamicDrawUsage);
    this.foamGeo.setAttribute("iPos", this.fa);
    this.foamGeo.setAttribute("iFade", this.fb);
  }

  clear() {
    this.n = this.nf = this.cursor = this.fcursor = 0;
    this.spray.instanceCount = 0;
    this.foamGeo.instanceCount = 0;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, kind: number, aer: number) {
    let i: number;
    if (this.n < MAXS) i = this.n++;
    else i = this.cursor = (this.cursor + 1) % MAXS;
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z;
    this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    const s = this.s, j = i * 5;
    s[j] = size; s[j + 1] = 0; s[j + 2] = life; s[j + 3] = kind; s[j + 4] = aer;
  }

  foam(x: number, z: number, size: number, life: number, vx = 0, vz = 0) {
    let i: number;
    if (this.nf < MAXF) i = this.nf++;
    else i = this.fcursor = (this.fcursor + 1) % MAXF;
    const f = this.f, j = i * 8;
    f[j] = x; f[j + 1] = z; f[j + 2] = vx; f[j + 3] = vz; f[j + 4] = size; f[j + 5] = 0; f[j + 6] = life; f[j + 7] = 0;
  }

  /** Impact: crown sheet, central Worthington jet, secondary droplets, mist and a foam patch. */
  splash(x: number, y: number, z: number, radius: number, speed: number, bvx = 0, bvz = 0, density = 1) {
    const sp = clamp(speed, 2, 24);
    const size = clamp(Math.sqrt(radius) * 0.09, 0.05, 0.3);
    const crown = Math.floor(clamp(radius * 150, 40, 1100) * density);
    const lobes = 9 + Math.floor(Math.random() * 6), ph = Math.random() * 6.28;
    for (let i = 0; i < crown; i++) {
      const a = Math.random() * Math.PI * 2;
      const finger = 0.62 + 0.38 * Math.pow(Math.abs(Math.sin(a * lobes * 0.5 + ph)), 3) + rand(-0.12, 0.12);
      const r = radius * rand(0.75, 1.05);
      const up = sp * rand(0.3, 0.95) * finger, out = sp * rand(0.18, 0.42) * finger;
      this.emit(x + Math.cos(a) * r, y + rand(-0.2, 0.3), z + Math.sin(a) * r,
        Math.cos(a) * out + bvx * 0.5, up, Math.sin(a) * out + bvz * 0.5,
        size * rand(0.5, 1.5), rand(1.2, 3), 0, rand(0.25, 0.7));
    }
    const jet = Math.floor(crown * 0.35);
    for (let i = 0; i < jet; i++) {
      const t = Math.random();
      this.emit(x + rand(-0.35, 0.35) * radius, y, z + rand(-0.35, 0.35) * radius,
        rand(-1, 1) + bvx * 0.4, sp * (0.35 + t * 0.9), rand(-1, 1) + bvz * 0.4,
        size * rand(0.8, 1.7) * (1.1 - t * 0.5), rand(1.5, 3.2), 0, rand(0.4, 0.9));
    }
    for (let i = 0; i < crown * 0.8; i++) {
      const a = Math.random() * 6.28, o = sp * rand(0.05, 0.7);
      this.emit(x + Math.cos(a) * radius * rand(0.3, 1.2), y, z + Math.sin(a) * radius * rand(0.3, 1.2),
        Math.cos(a) * o + bvx * 0.45, sp * rand(0.2, 1.15), Math.sin(a) * o + bvz * 0.45,
        size * rand(0.15, 0.45), rand(1, 3), 1, 0.35);
    }
    for (let i = 0; i < crown * 0.22; i++) {
      this.emit(x + rand(-1, 1) * radius, y + rand(0, radius), z + rand(-1, 1) * radius,
        rand(-2, 2) + bvx * 0.3, rand(0, sp * 0.45), rand(-2, 2) + bvz * 0.3, size * rand(2.5, 5), rand(1, 2.6), 2, 1);
    }
    for (let i = 0; i < Math.min(crown * 1.2, 900); i++) {
      const a = Math.random() * 6.28, r = radius * Math.sqrt(Math.random()) * 1.5;
      this.foam(x + Math.cos(a) * r, z + Math.sin(a) * r, rand(0.04, 0.15) * (1 + radius * 0.12), rand(2.5, 9),
        Math.cos(a) * rand(0.3, 2.5), Math.sin(a) * rand(0.3, 2.5));
    }
  }

  update(dt: number, height: Height, wake: WakeSim, cam: THREE.Vector3) {
    this.frame++;
    const p = this.p, v = this.v, s = this.s;
    const wx = WIND_DIR.x * 7, wz = WIND_DIR.z * 7;
    let n = this.n;
    const a0 = this.a0.array as Float32Array, a1 = this.a1.array as Float32Array;
    let out = 0;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3, j = i * 5;
      const kind = s[j + 3];
      s[j + 1] += dt;
      let dead = s[j + 1] > s[j + 2];
      // quadratic air drag relative to wind: small drops decelerate much faster than sheets
      const rx = v[i3] - wx, ry = v[i3 + 1], rz = v[i3 + 2] - wz;
      const rs = Math.sqrt(rx * rx + ry * ry + rz * rz);
      const cd = kind === 2 ? 0.45 : kind === 1 ? 0.035 : 0.014;
      const k = 1 / (1 + cd * rs * dt);
      v[i3] = wx + rx * k;
      v[i3 + 1] = ry * k - (kind === 2 ? 1.2 : G) * dt;
      v[i3 + 2] = wz + rz * k;
      p[i3] += v[i3] * dt;
      p[i3 + 1] += v[i3 + 1] * dt;
      p[i3 + 2] += v[i3 + 2] * dt;
      // Plateau-Rayleigh style breakup of sheets into secondary droplets
      if (kind === 0 && s[j + 1] > 0.45 && Math.random() < dt * 1.6) {
        s[j + 3] = 1;
        s[j] *= 0.55;
        if (Math.random() < 0.5)
          this.emit(p[i3], p[i3 + 1], p[i3 + 2], v[i3] + rand(-1, 1), v[i3 + 1] + rand(-0.5, 1), v[i3 + 2] + rand(-1, 1), s[j] * 0.8, rand(0.8, 2), 1, 0.4);
      }
      if (!dead && p[i3 + 1] < 3.5 && v[i3 + 1] < 0) {
        const h = height(p[i3], p[i3 + 2]);
        if (p[i3 + 1] < h) {
          dead = true;
          if (kind !== 2 && Math.random() < 0.22) {
            this.foam(p[i3], p[i3 + 2], rand(0.04, 0.12), rand(1.5, 5), v[i3] * 0.08, v[i3 + 2] * 0.08);
            wake.addFoam(p[i3], p[i3 + 2], 0.7, 0.06);
          }
        }
      }
      if (dead) {
        n--;
        p.copyWithin(i3, n * 3, n * 3 + 3);
        v.copyWithin(i3, n * 3, n * 3 + 3);
        s.copyWithin(j, n * 5, n * 5 + 5);
        i--;
        continue;
      }
      const age = s[j + 1] / s[j + 2];
      const size = s[j] * (kind === 2 ? 0.5 + age * 1.6 : 1) * (1 - age * age * age) * Math.min(1, 0.45 + s[j + 1] * 6);
      const o = out * 4;
      a0[o] = p[i3]; a0[o + 1] = p[i3 + 1]; a0[o + 2] = p[i3 + 2]; a0[o + 3] = size;
      a1[o] = v[i3]; a1[o + 1] = v[i3 + 1]; a1[o + 2] = v[i3 + 2]; a1[o + 3] = kind === 2 ? -(1 - age) : s[j + 4];
      out++;
    }
    this.n = n;
    this.spray.instanceCount = out;
    this.a0.clearUpdateRanges(); this.a1.clearUpdateRanges();
    this.a0.addUpdateRange(0, out * 4); this.a1.addUpdateRange(0, out * 4);
    this.a0.needsUpdate = this.a1.needsUpdate = true;

    const f = this.f;
    let nf = this.nf, fo = 0;
    const fa = this.fa.array as Float32Array, fb = this.fb.array as Float32Array;
    for (let i = 0; i < nf; i++) {
      const j = i * 8;
      f[j + 5] += dt;
      const dx = f[j] - cam.x, dz = f[j + 1] - cam.z;
      const d2 = dx * dx + dz * dz;
      if (f[j + 5] > f[j + 6] || d2 > 200 * 200) {
        nf--;
        f.copyWithin(j, nf * 8, nf * 8 + 8);
        i--;
        continue;
      }
      const drag = Math.exp(-dt * 1.8);
      f[j + 2] *= drag; f[j + 3] *= drag;
      // surface drift: wind plus local wake slope pushes bubbles off crests
      f[j] += (f[j + 2] + WIND_DIR.x * 0.35) * dt;
      f[j + 1] += (f[j + 3] + WIND_DIR.z * 0.35) * dt;
      if (((i + this.frame) & 1) === 0 || f[j + 5] <= dt * 1.5) f[j + 7] = height(f[j], f[j + 1]);
      if (((i + this.frame) & 7) === 0) wake.addFoam(f[j], f[j + 1], 0.6, 0.016);
      const life = f[j + 5] / f[j + 6];
      const o = fo * 4;
      fa[o] = f[j]; fa[o + 1] = f[j + 7]; fa[o + 2] = f[j + 1];
      fa[o + 3] = f[j + 4] * (1 - life * 0.45);
      fb[fo] = clamp((1 - life) * 1.6, 0, 1);
      fo++;
    }
    this.nf = nf;
    this.foamGeo.instanceCount = fo;
    this.fa.clearUpdateRanges(); this.fb.clearUpdateRanges();
    this.fa.addUpdateRange(0, fo * 4); this.fb.addUpdateRange(0, fo);
    this.fa.needsUpdate = this.fb.needsUpdate = true;
  }
}

/* ---------------- foam bubble clusters (3D domes riding the surface) ---------------- */
export function foamMaterial(shared: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { ...shared },
    vertexShader: /* glsl */ `
      in vec4 iPos; in float iFade;
      out vec3 vW; out vec3 vN; out float vFade; out vec3 vL;
      void main(){
        float a = fract(iPos.w*917.31)*6.283;
        mat2 r = mat2(cos(a), -sin(a), sin(a), cos(a));
        float ang = atan(position.z, position.x);
        float ragged = 1.0 + 0.6*sin(ang*2.0 + iPos.w*1900.0) + 0.35*sin(ang*3.0 + iPos.w*5300.0);
        vec3 p = position*vec3(iPos.w*0.85*ragged, iPos.w*0.28, iPos.w*0.5*ragged);
        p.xz = r*p.xz;
        vec3 w = iPos.xyz + p + vec3(0.0, 0.012, 0.0);
        vW = w; vN = normal; vFade = iFade; vL = position*1.6 + fract(iPos.w*311.7)*13.0;
        gl_Position = projectionMatrix*viewMatrix*vec4(w,1.0);
      }`,
    fragmentShader: /* glsl */ `
      precision highp float; precision highp sampler3D;
      in vec3 vW; in vec3 vN; in float vFade; in vec3 vL;
      out vec4 outColor;
      ${COMMON}
      ${SHADOW}
      void main(){
        float bubbles = nz(vL*5.5) * 0.65 + nz(vL*13.0)*0.35;
        if(bubbles > 0.27 + vFade*0.3) discard;
        vec3 N = normalize(vN + (vec3(nz(vL*9.0), 0.5, nz(vL*9.0+7.0))-0.5)*1.3);
        float sh = sunShadow(vW + vec3(0,0.15,0));
        vec3 col = vec3(0.86,0.9,0.92)*(vec3(0.3,0.39,0.49) + SUN_COL*0.19*(max(dot(N,uSunDir),0.0)*0.6+0.4)*sh);
        vec3 V = normalize(uCam-vW);
        col += SUN_COL*pow(max(dot(N, normalize(V+uSunDir)),0.0), 60.0)*0.35*sh;
        outColor = vec4(skyFog(col, vW), 1.0);
      }`,
  });
}

/* ---------------- screen-space fluid passes for spray ---------------- */
const SPRAY_VERT = /* glsl */ `
in vec4 iPos; in vec4 iVel;
out vec3 vN; out vec3 vView; out float vAer; out float vSize; out float vStretch;
uniform float uThick;
void main(){
  vec3 vel = iVel.xyz;
  float sp = length(vel);
  vec3 dir = sp > 0.01 ? vel/sp : vec3(0,1,0);
  float mist = step(iVel.w, 0.0);
  float stretch = 1.0 + min(sp*0.085, 2.2)*(1.0-mist);
  float thin = 1.0/sqrt(stretch);
  vec3 p = position*iPos.w*(uThick > 0.5 ? 1.35 : 1.0);
  float along = dot(p, dir);
  p = (p - dir*along)*thin + dir*along*stretch;
  vec3 n = normal;
  float na = dot(n, dir);
  n = normalize((n - dir*na)/thin + dir*na/stretch);
  vec4 mv = viewMatrix*vec4(iPos.xyz + p, 1.0);
  vN = mat3(viewMatrix)*n; vView = mv.xyz; vAer = iVel.w; vSize = iPos.w; vStretch = stretch;
  gl_Position = projectionMatrix*mv;
}`;

/* crisp 3D beads of water: the torn-off droplets that give spray its grain and sparkle */
export function beadMaterial(shared: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { ...shared, uSceneDepth: { value: null }, uRes: { value: new THREE.Vector2() }, uNear: { value: 0.3 }, uFar: { value: 12000 } },
    vertexShader: /* glsl */ `
      in vec4 iPos; in vec4 iVel;
      out vec3 vN; out vec3 vW; out float vZ;
      void main(){
        vec3 vel = iVel.xyz; float sp = length(vel);
        vec3 dir = sp > 0.01 ? vel/sp : vec3(0,1,0);
        float h = fract(sin(dot(vec2(gl_InstanceID, gl_InstanceID/7), vec2(12.9898,78.233)))*43758.5453);
        vec3 off = (vec3(fract(h*13.1), fract(h*71.7), fract(h*133.3))-0.5)*iPos.w*3.2;
        float s = iVel.w <= 0.0 ? 0.0 : min(iPos.w, 0.12)*(0.12 + 0.3*h*h);
        float stretch = 1.0 + min(sp*0.11, 2.4);
        vec3 p = position*s;
        p += dir*dot(p,dir)*(stretch-1.0);
        vW = iPos.xyz + off + p; vN = normal;
        vec4 mv = viewMatrix*vec4(vW,1.0); vZ = -mv.z;
        gl_Position = projectionMatrix*mv;
      }`,
    fragmentShader: /* glsl */ `
      precision highp float; precision highp sampler3D;
      uniform sampler2D uSceneDepth; uniform vec2 uRes; uniform float uNear, uFar;
      in vec3 vN; in vec3 vW; in float vZ;
      out vec4 o;
      ${COMMON}
      void main(){
        float d = texture(uSceneDepth, gl_FragCoord.xy/uRes).r;
        if(vZ > uNear*uFar/(uFar - d*(uFar-uNear)) || vZ < 1.0) discard;
        vec3 N = normalize(vN), V = normalize(uCam - vW);
        float fres = pow(clamp(1.0-dot(N,V),0.0,1.0), 2.0);
        vec3 col = texture(uSkyCube, reflect(-V,N)).rgb*(0.45+fres*0.6) + vec3(0.25,0.3,0.34);
        col += SUN_COL*(pow(max(dot(N, normalize(V+uSunDir)),0.0), 40.0)*1.6 + pow(max(dot(-V,uSunDir),0.0),5.0)*0.35);
        o = vec4(col, 0.5 + 0.4*fres);
      }`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
}

export function sprayMaterials() {
  const depth = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uThick: { value: 0 }, uSceneDepth: { value: null }, uRes: { value: new THREE.Vector2() }, uNear: { value: 0.3 }, uFar: { value: 12000 } },
    vertexShader: SPRAY_VERT,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D uSceneDepth; uniform vec2 uRes; uniform float uNear, uFar;
      in vec3 vN; in vec3 vView; in float vAer; in float vSize;
      out vec4 o;
      void main(){
        if(vAer <= 0.0) discard;
        float z = -vView.z;
        float d = texture(uSceneDepth, gl_FragCoord.xy/uRes).r;
        float sz = uNear*uFar/(uFar - d*(uFar-uNear));
        if(z > sz + 0.05) discard;
        o = vec4(z, 0.0, 0.0, 1.0);
      }`,
  });
  const thick = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { uThick: { value: 1 }, uSceneDepth: { value: null }, uRes: { value: new THREE.Vector2() }, uNear: { value: 0.3 }, uFar: { value: 12000 } },
    vertexShader: SPRAY_VERT,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D uSceneDepth; uniform vec2 uRes; uniform float uNear, uFar;
      in vec3 vN; in vec3 vView; in float vAer; in float vSize; in float vStretch;
      out vec4 o;
      void main(){
        float z = -vView.z;
        float d = texture(uSceneDepth, gl_FragCoord.xy/uRes).r;
        float sz = uNear*uFar/(uFar - d*(uFar-uNear));
        float soft = clamp((sz - z)*2.0 + 0.2, 0.0, 1.0);
        float nv = abs(dot(normalize(vN), normalize(-vView)));
        float mist = step(vAer, 0.0);
        float t = mist > 0.5 ? nv*nv*nv*nv*0.06*(-vAer) : nv*nv*min(vSize*4.6, 0.95)/sqrt(vStretch);
        t *= soft * smoothstep(0.6, 3.0, z);
        float aer = mist > 0.5 ? 1.0 : vAer;
        o = vec4(t, t*aer, 0.0, 1.0);
      }`,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
  return { depth, thick };
}
