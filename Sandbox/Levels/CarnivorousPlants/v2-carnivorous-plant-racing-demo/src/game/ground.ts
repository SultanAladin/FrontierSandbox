import * as THREE from "three";
import { G, patch, depthFor } from "./materials";
import { GROUND_GLSL, HALF, SIZE, World } from "./world";
import { TAU, V3, Vec3, clamp, rng, smooth } from "./util";

/** Soil heaved up by something moving underneath. Grows behind a moving front, then stays. */
export class Ridge {
  mesh: THREE.Mesh; private pts: Vec3[] = []; private n = 0; private s = 0;
  private pos: THREE.BufferAttribute; private inf: THREE.BufferAttribute; private front = { value: 0 };
  static ROWS = 150; static COLS = 13;
  constructor(private world: World, public width: number, public amp: number) {
    const R = Ridge.ROWS, C = Ridge.COLS, g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(R * C * 3), 3); this.inf = new THREE.BufferAttribute(new Float32Array(R * C * 3), 3);
    const idx: number[] = [];
    for (let i = 0; i < R - 1; i++) for (let j = 0; j < C - 1; j++) { const a = i * C + j, b = a + 1, c = a + C, d = c + 1; idx.push(a, b, c, b, d, c); }
    g.setAttribute("position", this.pos); g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(R * C * 3).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setAttribute("aInf", this.inf); g.setIndex(idx);
    g.setDrawRange(0, 0);
    const o = {
      key: "ridge", uniforms: { uFront: this.front, uAmp: { value: amp }, uW: { value: width }, uMaskT: G.uMask },
      vPars: `attribute vec3 aInf; uniform float uFront,uAmp,uW; varying vec3 vI;
        float prof(float v,float s,vec2 w){ float n=texture2D(uNoise,w*.23).r, m=texture2D(uNoise,w*.9).r; float r=smoothstep(uFront+.3,uFront-1.6,s)*smoothstep(-.2,1.2,s); float head=1.+.55*exp(-pow((uFront-1.5-s)/1.3,2.));
          float a=max(0.,1.-pow(abs(v),1.7)); return r*head*uAmp*(a*(.55+.75*n)+a*(m-.5)*.45-.32*exp(-pow((v+(n-.5)*.4)*7.,2.))*smoothstep(uFront-.6,uFront-2.6,s)); }`,
      vMain: `float v=aInf.x,s=aInf.y; float h0=prof(v,s,P.xz); float hx=prof(v,s,P.xz+vec2(.12,0.)), hz=prof(v,s,P.xz+vec2(0.,.12)); float dv=(prof(v+.1,s,P.xz)-prof(v-.1,s,P.xz))/(.2*uW);
        vec2 lat=vec2(cos(aInf.z),sin(aInf.z)); N=normalize(vec3(-dv*lat.x-(hx-h0)/.12,1.,-dv*lat.y-(hz-h0)/.12)); P.y+=h0-.10*smoothstep(.72,1.,abs(v))-.03; vI=vec3(v,s,h0);`,
      fPars: `varying vec3 vI; uniform float uFront,uAmp; uniform sampler2D uMaskT; ${GROUND_GLSL}`,
      fMain: `if(vI.y>uFront+.4||vI.z<.03) discard; vec4 m=texture2D(uMaskT,(vWP.xz+${HALF}.+.5)/${SIZE}.); groundSurface(vWP,vec4(max(m.r,.0),m.gba),alb,rough,hgt,ao);
        vec4 n=texture2D(uNoise,vWP.xz*.42), n2=texture2D(uNoise,vWP.xz*1.3); float in_=1.-smoothstep(.55,.95,abs(vI.x)+(n.r-.5)*.5);
        vec3 fresh=mix(alb*.55,mix(vec3(.055,.034,.02),vec3(.26,.14,.08),smoothstep(.45,.8,m.g)),.6)*(.55+.9*n2.r); alb=mix(alb,fresh,in_*.85);
        float ck=1.-smoothstep(.02,.16,n.g+abs(vI.x)*.05); float mid=exp(-pow((vI.x+(n.r-.5)*.5)*6.,2.)); float cc=max(ck*in_,mid*smoothstep(uFront-.8,uFront-2.6,vI.y)); alb*=1.-.86*cc; hgt=hgt*.5+n2.r*.03*in_-cc*.06; rough=.96; ao=1.-.6*cc;`,
    };
    this.mesh = new THREE.Mesh(g, patch(new THREE.MeshStandardMaterial(), o)); this.mesh.customDepthMaterial = depthFor(o);
    this.mesh.frustumCulled = false; this.mesh.receiveShadow = this.mesh.castShadow = true;
  }
  get length() { return this.s; }
  /** Push the front to p. */
  extend(p: Vec3) {
    const last = this.pts[this.n - 1];
    if (last) { const d = Math.hypot(p.x - last.x, p.z - last.z); if (d < 0.32 || this.n >= Ridge.ROWS) { this.front.value = this.s + d; return; } this.s += d; }
    this.pts.push(p.clone()); this.n++;
    const C = Ridge.COLS, write = (i: number, S: number) => {
      const a = this.pts[Math.max(0, i - 1)], b = this.pts[Math.min(this.n - 1, i + 1)], q = this.pts[i];
      let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      for (let j = 0; j < C; j++) {
        const v = (j / (C - 1)) * 2 - 1, x = q.x - tz * v * this.width, z = q.z + tx * v * this.width, k = i * C + j;
        this.pos.setXYZ(k, x, this.world.baseHeight(x, z), z); this.inf.setXYZ(k, v, S, Math.atan2(tx, -tz));
      }
    };
    if (this.n > 1) write(this.n - 2, this.inf.getY((this.n - 2) * C) || 0);
    write(this.n - 1, this.s);
    this.pos.needsUpdate = this.inf.needsUpdate = true; this.front.value = this.s;
    this.mesh.geometry.setDrawRange(0, Math.max(0, this.n - 1) * (C - 1) * 6);
    if (this.n % 4 === 0) this.world.bumps.push({ x: p.x, z: p.z, r: this.width * 0.9, h: this.amp * 0.6 });
  }
  finish() { this.front.value = this.s + 3; }
}

/** Open burrow: the terrain shader cuts the ground away; this mesh is the torn rim and shaft. */
class Hole {
  mesh: THREE.Mesh; grow = 0;
  constructor(world: World, public p: Vec3, public r: number, mat: THREE.Material) {
    const g = new THREE.BufferGeometry(), P: number[] = [], I: number[] = [], V: number[] = [], S = 40, rnd = rng(Math.round(p.x * 31 + p.z * 17));
    const prof: [number, number][] = [[1.95, -0.06], [1.65, 0.05], [1.38, 0.26], [1.16, 0.34], [1.0, 0.2], [0.9, -0.15], [0.84, -0.6], [0.78, -1.3], [0.7, -2.4], [0.4, -3.4]];
    const j1 = Array.from({ length: S + 1 }, () => rnd()); j1[S] = j1[0];
    prof.forEach(([a, y], i) => {
      for (let j = 0; j <= S; j++) {
        const an = (j / S) * TAU, lob = 1 + 0.07 * Math.sin(an * 5 + p.x) + 0.05 * Math.sin(an * 9 + p.z), jag = i > 0 && i < 6 ? (j1[j] - 0.5) * 0.16 : 0;
        const x = Math.cos(an) * r * (a * lob + jag * 0.5), z = Math.sin(an) * r * (a * lob + jag * 0.5);
        P.push(x, world.baseHeight(p.x + x, p.z + z) - p.y + y * Math.min(1.4, r) * (1 + jag * 3), z); V.push(a, y);
      }
    });
    for (let i = 0; i < prof.length - 1; i++) for (let j = 0; j < S; j++) { const a = i * (S + 1) + j, b = a + 1, c = a + S + 1, d = c + 1; I.push(a, c, b, b, c, d); }
    g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("aV", new THREE.Float32BufferAttribute(V, 2)); g.setIndex(I); g.computeVertexNormals();
    const nn = g.attributes.normal; if (nn.getY(S + 5) < 0) for (let i = 0; i < nn.count; i++) nn.setXYZ(i, -nn.getX(i), -nn.getY(i), -nn.getZ(i));
    this.mesh = new THREE.Mesh(g, mat); this.mesh.position.copy(p); this.mesh.receiveShadow = true; this.mesh.castShadow = true;
  }
}

interface Chunk { p: Vec3; v: Vec3; q: THREE.Quaternion; w: Vec3; s: number; life: number; rest: boolean; c: number }

export class GroundFx {
  group = new THREE.Group(); private ridges: Ridge[] = []; private holes: Hole[] = []; private hmat: THREE.Material;
  private chunks: Chunk[] = []; private inst: THREE.InstancedMesh; private ci = 0; static MAX = 420;
  constructor(private world: World) {
    this.hmat = patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), {
      key: "hole", uniforms: { uMaskT: G.uMask }, vPars: "attribute vec2 aV; varying vec2 vV;", vMain: "vV=aV;",
      fPars: `varying vec2 vV; uniform sampler2D uMaskT; ${GROUND_GLSL}`,
      fMain: `vec4 m=texture2D(uMaskT,(vWP.xz+${HALF}.+.5)/${SIZE}.); groundSurface(vWP,m,alb,rough,hgt,ao); vec4 n=texture2D(uNoise,vec2(vWP.x+vWP.z,vWP.y)*.5), n2=texture2D(uNoise,vWP.xz*1.1);
        float in_=smoothstep(1.9,1.35,vV.x+(n2.r-.5)*.4); vec3 fresh=mix(vec3(.055,.034,.02),vec3(.25,.135,.075),smoothstep(.45,.8,m.g))*(.45+1.1*n2.r); alb=mix(alb,fresh,in_);
        alb*=mix(1.,.55+.6*n.b,in_); float dp=smoothstep(.1,-2.6,vV.y); alb*=1.-dp*.94; ao=1.-dp*.95; hgt=mix(hgt,n2.r*.08+n.g*.04,in_); rough=.97;`,
    });
    const g = new THREE.IcosahedronGeometry(1, 2), p = g.attributes.position, v = new V3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const k = 0.82 + 0.13 * Math.sin(v.x * 3.1 + 1) * Math.cos(v.y * 2.7) + 0.1 * Math.sin(v.z * 3.9 + v.x * 2); p.setXYZ(i, v.x * k, v.y * k * 0.75, v.z * k); }
    g.computeVertexNormals();
    const cm = patch(new THREE.MeshStandardMaterial(), { key: "clod", vPars: "attribute float aC; varying vec2 vC;", vMain: "vC=vec2(aC,P.y);", fPars: "varying vec2 vC;", fMain: "vec4 n=texture2D(uNoise,vWP.xz*1.1+vWP.y*.7); alb=mix(vec3(.085,.055,.034),vec3(.36,.21,.125),vC.x)*(.5+1.*n.r); hgt=n.r*.05; rough=.97;" });
    this.inst = new THREE.InstancedMesh(g, cm, GroundFx.MAX); this.inst.frustumCulled = false; this.inst.castShadow = this.inst.receiveShadow = true; this.inst.count = 0;
    g.setAttribute("aC", new THREE.InstancedBufferAttribute(new Float32Array(GroundFx.MAX), 1));
    this.group.add(this.inst);
  }
  ridge(width: number, amp: number) {
    const r = new Ridge(this.world, width, amp); this.ridges.push(r); this.group.add(r.mesh);
    if (this.ridges.length > 40) { const o = this.ridges.shift()!; this.group.remove(o.mesh); o.mesh.geometry.dispose(); }
    return r;
  }
  /** Fresh ground for a new race. */
  clear() { for (const r of this.ridges) { this.group.remove(r.mesh); r.mesh.geometry.dispose(); } for (const h of this.holes) { this.group.remove(h.mesh); h.mesh.geometry.dispose(); } this.ridges.length = this.holes.length = this.chunks.length = this.world.bumps.length = 0; this.ci = 0; }
  hole(x: number, z: number, r: number) {
    for (const h of this.holes) if ((h.p.x - x) ** 2 + (h.p.z - z) ** 2 < (r * 1.6) ** 2) return;
    const h = new Hole(this.world, new V3(x, this.world.baseHeight(x, z), z), r, this.hmat);
    h.mesh.scale.setScalar(0.3); this.holes.push(h); this.group.add(h.mesh);
    this.world.bumps.push({ x, z, r: r * 1.7, h: 0.4 });
    if (this.world.bumps.length > 260) this.world.bumps.splice(0, 60);
  }
  burst(p: Vec3, n: number, power: number, dir?: Vec3) {
    const b = this.world.biome(p.x, p.z);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, u = Math.random(), c: Chunk = {
        p: new V3(p.x + Math.cos(a) * u * 0.9, p.y + 0.1, p.z + Math.sin(a) * u * 0.9),
        v: new V3(Math.cos(a) * u * power * 0.55, power * (0.45 + Math.random() * 0.75), Math.sin(a) * u * power * 0.55),
        q: new THREE.Quaternion().random(), w: new V3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(14),
        s: 0.05 + Math.pow(Math.random(), 3) * 0.32, life: 0, rest: false, c: smooth(0.25, 0.6, b),
      };
      if (dir) c.v.addScaledVector(dir, power * 0.4);
      if (this.chunks.length < GroundFx.MAX) this.chunks.push(c); else { this.chunks[this.ci] = c; this.ci = (this.ci + 1) % GroundFx.MAX; }
    }
  }
  update(dt: number, focus: Vec3) {
    for (const h of this.holes) if (h.grow < 1) { h.grow = Math.min(1, h.grow + dt * 5); h.mesh.scale.setScalar(0.3 + 0.7 * smooth(0, 1, h.grow)); }
    const near = this.holes.map((h) => ({ h, d: h.p.distanceToSquared(focus) })).sort((a, b) => a.d - b.d);
    this.world.holes.forEach((v, i) => { const e = near[i]; if (e) v.set(e.h.p.x, e.h.p.z, e.h.r * h2(e.h.grow), 0); else v.set(0, 0, 0, 0); });
    this.holes.forEach((h) => (h.mesh.visible = h.p.distanceToSquared(focus) < 160 * 160));
    const m = new THREE.Matrix4(), s = new V3(), q = new THREE.Quaternion(), ca = this.inst.geometry.attributes.aC as THREE.BufferAttribute;
    let k = 0; this.chunks.forEach((c) => {
      if (!c.rest) {
        c.v.y -= 15 * dt; c.v.multiplyScalar(1 - 0.25 * dt); c.p.addScaledVector(c.v, dt); c.life += dt;
        const w = c.w.length(); if (w > 0.01) c.q.premultiply(q.setFromAxisAngle(s.copy(c.w).multiplyScalar(1 / w), w * dt));
        const y = this.world.baseHeight(c.p.x, c.p.z) + c.s * 0.4;
        if (c.p.y < y && c.v.y < 0) { c.p.y = y; c.v.y *= -0.28; c.v.x *= 0.55; c.v.z *= 0.55; c.w.multiplyScalar(0.5); if (c.v.lengthSq() < 0.5) c.rest = true; }
      }
      m.compose(c.p, c.q, s.setScalar(c.s)); if (c.p.distanceToSquared(focus) > 4900 || (c.s < 0.12 && c.p.distanceToSquared(focus) > 900)) return; this.inst.setMatrixAt(k, m); ca.setX(k++, c.c);
    });
    this.inst.count = k; this.inst.instanceMatrix.needsUpdate = true; ca.needsUpdate = true;
  }
}
const h2 = (g: number) => 0.3 + 0.7 * smooth(0, 1, clamp(g));
