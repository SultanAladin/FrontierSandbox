import * as THREE from 'three';
import { shared } from './materials';

export type PKind = 'dust' | 'steam' | 'spark' | 'drop' | 'chip' | 'fire' | 'silk';
const CAP = 1500;
interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; s0: number; s1: number; r: number; g: number; b: number; a: number; rot: number; vr: number; k: number; grav: number; drag: number; floor: number }

/** one instanced quad system for dust, steam, sparks, water and splinters; plus wrapped dust motes */
export class Particles {
  mesh: THREE.InstancedMesh;
  motes: THREE.Points;
  amb = new THREE.Color(0.1, 0.09, 0.08);
  density = 1;
  private L: P[] = [];
  private pos: THREE.InstancedBufferAttribute; private vel: THREE.InstancedBufferAttribute; private col: THREE.InstancedBufferAttribute; private mis: THREE.InstancedBufferAttribute;
  private moteU = { uCam: { value: new THREE.Vector3() }, uTime: shared.uTime, uCol: { value: new THREE.Color() }, uH: { value: 700 } };

  constructor(scene: THREE.Scene) {
    const g = new THREE.PlaneGeometry(1, 1);
    const at = (n: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(CAP * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
    this.pos = at(4); this.vel = at(3); this.col = at(4); this.mis = at(2);
    g.setAttribute('iPos', this.pos); g.setAttribute('iVel', this.vel); g.setAttribute('iCol', this.col); g.setAttribute('iMis', this.mis);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation,
      vertexShader: `attribute vec4 iPos; attribute vec3 iVel; attribute vec4 iCol; attribute vec2 iMis; varying vec2 vU; varying vec4 vC; varying float vK; varying float vS; varying float vF;
void main(){ vU=position.xy*2.; vC=iCol; vK=iMis.y; vS=iMis.x; vec4 c=viewMatrix*vec4(iPos.xyz,1.); vec2 q=position.xy;
 if(vK>1.5){ vec3 v=(viewMatrix*vec4(iVel,0.)).xyz; vec2 d=v.xy; float l=length(d)+1e-4; d/=l; float st=clamp(l*.045,iPos.w,.9); c.xy+=d*q.y*st*(vK>3.5?.35:1.)+vec2(d.y,-d.x)*q.x*iPos.w; }
 else { float s=sin(iMis.x),k=cos(iMis.x); c.xy+=mat2(k,s,-s,k)*q*iPos.w; }
 vF=vK<1.5?smoothstep(.8,4.5,-c.z):smoothstep(1.6,4.,-c.z); gl_Position=projectionMatrix*c; }`,
      fragmentShader: `varying vec2 vU; varying vec4 vC; varying float vK; varying float vS; varying float vF;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);} float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
void main(){ float r=length(vU), a; if(vK<1.5){ float q=n(vU*1.6+vS*7.)*.6+n(vU*3.7+vS*3.)*.4; a=smoothstep(1.,.1,r+(.5-q)*.75)*(.55+.45*q); } else a=(vK>3.5)?step(abs(vU.x),.7):(1.-abs(vU.x))*(1.-abs(vU.y));
 a=clamp(a*vC.a*vF,0.,1.); if(a<.004) discard; float add=(vK>1.5&&vK<2.5)?0.:1.; gl_FragColor=vec4(vC.rgb*a,a*add); }`,
    });
    this.mesh = new THREE.InstancedMesh(g, m, CAP);
    this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.renderOrder = 8;
    scene.add(this.mesh);

    const n = 650, mp = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) mp[i] = Math.random();
    const mg = new THREE.BufferGeometry(); mg.setAttribute('position', new THREE.BufferAttribute(mp, 3));
    this.motes = new THREE.Points(mg, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: this.moteU,
      vertexShader: `uniform vec3 uCam; uniform float uTime; uniform float uH; varying float vA; void main(){ vec3 B=vec3(34.,15.,34.); vec3 p=position*B+vec3(uTime*.35+sin(uTime*.4+position.y*40.)*.5,-uTime*.22,sin(uTime*.3+position.x*50.)*.6); p=mod(p-uCam+B*.5,B)-B*.5+uCam; vec4 v=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*v; float d=-v.z; gl_PointSize=clamp(uH*.022*(.5+position.z)/d,1.,5.); vA=smoothstep(17.,7.,length(p-uCam))*smoothstep(1.,3.,d)*(.35+.65*position.x); }`,
      fragmentShader: 'varying float vA; uniform vec3 uCol; void main(){ vec2 q=gl_PointCoord-.5; gl_FragColor=vec4(uCol,vA*smoothstep(.5,.2,length(q))*.5); }',
    }));
    this.motes.frustumCulled = false; this.motes.renderOrder = 7;
    scene.add(this.motes);
  }

  emit(kind: PKind, x: number, y: number, z: number, o: { v?: [number, number, number]; spread?: number; size?: number; life?: number; n?: number; alpha?: number; c?: [number, number, number]; floor?: number; jitter?: number } = {}) {
    let n = (o.n ?? 1) * this.density;
    n = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      if (this.L.length >= CAP) this.L.shift();
      const sp = o.spread ?? 1, R = () => (Math.random() - 0.5) * 2, j = o.jitter ?? 0.2, s = (o.size ?? 1) * (0.7 + Math.random() * 0.6), v = o.v ?? [0, 0, 0], A = this.amb;
      const p: P = { x: x + R() * j, y: y + R() * j, z: z + R() * j, vx: v[0] + R() * sp, vy: v[1] + R() * sp, vz: v[2] + R() * sp, life: 0, max: (o.life ?? 1) * (0.7 + Math.random() * 0.6), s0: s, s1: s, r: 1, g: 1, b: 1, a: o.alpha ?? 1, rot: Math.random() * 6, vr: R() * 0.8, k: 0, grav: 0, drag: 0, floor: o.floor ?? -1e9 };
      const c = o.c;
      switch (kind) {
        case 'dust': p.s1 = s * 3.2; p.drag = 1.6; p.grav = -0.25; p.r = (c?.[0] ?? 0.62) * (A.r * 2.4 + 0.02); p.g = (c?.[1] ?? 0.54) * (A.g * 2.4 + 0.02); p.b = (c?.[2] ?? 0.44) * (A.b * 2.4 + 0.02); p.a *= 0.5; break;
        case 'steam': p.k = 1; p.s1 = s * 3.6; p.drag = 1.5; p.grav = 1.6; p.r = A.r * 2.6 + 0.05; p.g = A.g * 2.6 + 0.055; p.b = A.b * 2.6 + 0.06; p.a *= 0.42; break;
        case 'fire': p.k = 1; p.s1 = s * 2.2; p.drag = 2.4; p.grav = 2.5; p.r = 5; p.g = 1.6; p.b = 0.3; p.a *= 0.8; break;
        case 'spark': p.k = 2; p.s0 = p.s1 = 0.035 * s; p.grav = -13; p.drag = 0.4; p.r = 9; p.g = 4.2; p.b = 1.1; break;
        case 'drop': p.k = 3; p.s0 = p.s1 = 0.035 * s; p.grav = -14; p.r = A.r * 2.5 + 0.1; p.g = A.g * 2.6 + 0.12; p.b = A.b * 2.8 + 0.14; p.a *= 0.55; break;
        case 'chip': p.k = 4; p.s0 = p.s1 = 0.07 * s; p.grav = -15; p.r = (c?.[0] ?? 0.5) * (A.r * 3 + 0.05); p.g = (c?.[1] ?? 0.42) * (A.g * 3 + 0.05); p.b = (c?.[2] ?? 0.32) * (A.b * 3 + 0.05); break;
        case 'silk': p.k = 4; p.s0 = p.s1 = 0.05 * s; p.grav = -2; p.drag = 2; p.r = p.g = p.b = 0.5; break;
      }
      this.L.push(p);
    }
  }

  update(dt: number, cam: THREE.Vector3, h: number) {
    let w = 0;
    const L = this.L;
    for (let i = 0; i < L.length; i++) {
      const p = L[i];
      p.life += dt;
      if (p.life >= p.max) continue;
      p.vy += p.grav * dt;
      const d = Math.exp(-p.drag * dt);
      p.vx *= d; p.vy *= d; p.vz *= d;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.rot += p.vr * dt;
      if (p.y < p.floor) { p.y = p.floor; p.vy *= -0.3; p.vx *= 0.6; p.vz *= 0.6; }
      const t = p.life / p.max;
      this.pos.setXYZW(w, p.x, p.y, p.z, p.s0 + (p.s1 - p.s0) * Math.sqrt(t));
      this.vel.setXYZ(w, p.vx, p.vy, p.vz);
      const a = p.k < 1.5 ? p.a * Math.min(1, t * 8) * (1 - t) * (1 - t * 0.4) : p.a * (1 - t * t);
      this.col.setXYZW(w, p.r, p.g, p.b, a);
      this.mis.setXY(w, p.rot, p.k);
      L[w++] = p;
    }
    L.length = w;
    this.mesh.count = w;
    for (const a of [this.pos, this.vel, this.col, this.mis]) { a.clearUpdateRanges(); a.addUpdateRange(0, w * a.itemSize); a.needsUpdate = true; }
    this.moteU.uCam.value.copy(cam); this.moteU.uH.value = h;
    this.moteU.uCol.value.setRGB(this.amb.r * 3.2 + 0.05, this.amb.g * 3.2 + 0.05, this.amb.b * 3.2 + 0.05);
  }
}
