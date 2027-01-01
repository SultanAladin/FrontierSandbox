import * as THREE from "three";
import { PatchOpts, depthFor, patch } from "./materials";
import { TAU, V3, Vec3, clamp, lerp, rng } from "./util";

export const NODES = 28;
export const STYLE = { STEM: 0, WOOD: 1, RIB: 2, SCALE: 3, TONGUE: 4, VINE: 5, ROOT: 6, STALK: 7, FILAMENT: 8 };

export interface RopeSpec {
  style: number;
  tipR: number; baseR: number; taper: number; tipRound: number;
  maxLen: number;
  colors: [string, string, string, string]; // base, tip, detail, glow
  thorns?: { every: number; len: number; rad: number; rows: number; lean: number; from?: number; arc?: [number, number] };
  strands?: number;
  segs?: number; step?: number;
}

export const ropeRadius = (s: RopeSpec, d: number) => {
  const k = clamp(d / s.taper);
  const r = lerp(s.tipR, s.baseR, Math.pow(k * k * (3 - 2 * k), 0.8));
  const e = clamp(1 - d / s.tipRound);
  return r * Math.sqrt(Math.max(0, 1 - e * e));
};

/** Geometry in rope space: position = (angle, height above skin, distance from tip). */
function ropeSpace(s: RopeSpec, maxLen: number, q = 1) {
  const pos: number[] = [], nor: number[] = [], kind: number[] = [], idx: number[] = [];
  let n = 0;
  const segs = Math.max(6, Math.round((s.segs ?? 16) * q)), step = (s.step ?? 0.1) / q;
  const ds: number[] = [];
  for (let i = 0; i < 7; i++) ds.push(s.tipRound * (1 - Math.cos((i / 7) * Math.PI * 0.5)));
  for (let d = s.tipRound; d < maxLen; d += step) ds.push(d);
  ds.push(maxLen);
  for (const d of ds)
    for (let j = 0; j <= segs; j++) { pos.push((j / segs) * TAU, 0, d); nor.push(0, 1, 0); kind.push(0); n++; }
  const W = segs + 1;
  for (let i = 0; i < ds.length - 1; i++)
    for (let j = 0; j < segs; j++) { const a = i * W + j, b = a + 1, c = a + W, e = c + 1; idx.push(a, e, b, a, c, e); }
  const r = rng(Math.round(maxLen * 100 + s.style * 7 + 3));
  if (s.thorns && q > 0.5) {
    const t = s.thorns;
    for (let d = t.from ?? 0.7; d < maxLen; d += t.every * r.range(0.75, 1.25))
      for (let k = 0; k < t.rows; k++) {
        const arc = t.arc ?? [0, TAU];
        const a0 = arc[0] + ((k + r.range(0.1, 0.9)) / t.rows) * (arc[1] - arc[0]), sz = r.range(0.55, 1.25);
        const R = Math.max(0.05, ropeRadius(s, d)), L = t.len * sz * Math.min(1, 0.35 + d / s.taper), rad = t.rad * sz, dd = d + r.range(-0.4, 0.4) * t.every;
        const base = n, rows = 4, sg = 6;
        for (let i = 0; i <= rows; i++) {
          const u = i / rows, rr = rad * Math.pow(1 - u, 0.85) * (1 + 0.5 * Math.pow(1 - u, 6));
          for (let j = 0; j <= sg; j++) {
            const a = (j / sg) * TAU;
            pos.push(a0 + (Math.cos(a) * rr) / (R + u * L * 0.6), -0.04 + u * L, dd + Math.sin(a) * rr + t.lean * u * u * L);
            nor.push(Math.cos(a), 0.25, Math.sin(a)); kind.push(1 + u * 0.98); n++;
          }
        }
        for (let i = 0; i < rows; i++)
          for (let j = 0; j < sg; j++) { const a = base + i * 7 + j, b = a + 1, c = a + 7, e = c + 1; idx.push(a, e, b, a, c, e); }
      }
  }
  if (s.strands && q > 0.5)
    for (let k = 0; k < s.strands; k++) {
      // sinew strands that lift off the skin between two anchor points
      const d0 = r.range(0.2, maxLen * 0.85), L = r.range(1.0, 2.6), a0 = r() * TAU, tw = r.range(-1.6, 1.6), h = r.range(0.05, 0.26), rad = r.range(0.012, 0.03);
      const base = n, rows = 12;
      for (let i = 0; i <= rows; i++) {
        const u = i / rows, o = Math.sin(u * Math.PI) * h - 0.015, d = Math.min(maxLen, d0 + u * L), R = Math.max(0.1, ropeRadius(s, d));
        for (let j = 0; j <= 4; j++) {
          const a = (j / 4) * TAU;
          pos.push(a0 + tw * u + (Math.cos(a) * rad) / R, o + Math.sin(a) * rad, d); nor.push(Math.cos(a), Math.sin(a), 0); kind.push(2.5); n++;
        }
      }
      for (let i = 0; i < rows; i++)
        for (let j = 0; j < 4; j++) { const a = base + i * 5 + j, b = a + 1, c = a + 5, e = c + 1; idx.push(a, b, e, a, e, c); }
    }
  return { pos, nor, kind, idx };
}

const heroCache = new Map<string, THREE.BufferGeometry>();
export function heroGeometry(s: RopeSpec) {
  const key = JSON.stringify([s.style, s.maxLen, s.tipR, s.baseR, s.taper, s.thorns, s.strands]);
  let g = heroCache.get(key);
  if (!g) {
    const r = ropeSpace(s, s.maxLen);
    g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(r.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(r.nor, 3));
    g.setAttribute("aKind", new THREE.Float32BufferAttribute(r.kind, 1));
    g.setIndex(r.idx);
    heroCache.set(key, g);
  }
  return g;
}

// ------------------------------------------------------------------------------------------- spline + frames
export function transportFrames(p: Vec3[], frames: Vec3[], ref: Vec3) {
  const t = _t, pt = _pt, ax = _ax;
  for (let i = 0; i < p.length; i++) {
    t.subVectors(p[Math.min(i + 1, p.length - 1)], p[Math.max(i - 1, 0)]);
    if (t.lengthSq() < 1e-10) t.copy(pt); else t.normalize();
    if (i === 0) {
      frames[0].copy(ref).addScaledVector(t, -ref.dot(t));
      if (frames[0].lengthSq() < 1e-4) frames[0].set(t.y, -t.x, 0.01).addScaledVector(t, -(t.y * t.x - t.x * t.y + 0.01 * t.z));
      frames[0].normalize();
    } else {
      frames[i].copy(frames[i - 1]);
      ax.crossVectors(pt, t);
      const s = ax.length();
      if (s > 1e-6) frames[i].applyAxisAngle(ax.multiplyScalar(1 / s), Math.atan2(s, pt.dot(t)));
      frames[i].addScaledVector(t, -frames[i].dot(t)).normalize();
    }
    pt.copy(t);
  }
}
const _t = new V3(), _pt = new V3(0, 1, 0), _ax = new V3();

function splineAt(p: Vec3[], t: number, out: Vec3, tan?: Vec3) {
  const n = p.length, i = clamp(Math.floor(t), 0, n - 2), f = clamp(t - i, 0, 1);
  const a = i > 0 ? p[i - 1] : _e0.copy(p[0]).multiplyScalar(2).sub(p[1]);
  const d = i < n - 2 ? p[i + 2] : _e1.copy(p[n - 1]).multiplyScalar(2).sub(p[n - 2]);
  const b = p[i], c = p[i + 1], f2 = f * f, f3 = f2 * f;
  const w0 = (1 - 3 * f + 3 * f2 - f3) / 6, w1 = (4 - 6 * f2 + 3 * f3) / 6, w2 = (1 + 3 * f + 3 * f2 - 3 * f3) / 6, w3 = f3 / 6;
  if (tan) {
    const d0 = (-1 + 2 * f - f2) / 2, d1 = (-4 * f + 3 * f2) / 2, d2 = (1 + 2 * f - 3 * f2) / 2, d3 = f2 / 2;
    tan.set(a.x * d0 + b.x * d1 + c.x * d2 + d.x * d3, a.y * d0 + b.y * d1 + c.y * d2 + d.y * d3, a.z * d0 + b.z * d1 + c.z * d2 + d.z * d3).normalize();
  }
  return out.set(a.x * w0 + b.x * w1 + c.x * w2 + d.x * w3, a.y * w0 + b.y * w1 + c.y * w2 + d.y * w3, a.z * w0 + b.z * w1 + c.z * w2 + d.z * w3);
}
const _e0 = new V3(), _e1 = new V3();

/** Resample a polyline to n evenly spaced nodes. */
export function resample(pts: Vec3[], n: number): { nodes: Vec3[]; len: number } {
  const path = new Path(); path.set(pts);
  const nodes: Vec3[] = [];
  for (let i = 0; i < n; i++) nodes.push(path.at((i / (n - 1)) * path.len, new V3()));
  return { nodes, len: path.len };
}

/** Static version of a rope, for harmless look-alikes and decoration. */
export function bakeRope(s: RopeSpec, nodes: Vec3[], len: number, windT: boolean, q = 1, ref = new V3(1, 0, 0)) {
  const r = ropeSpace(s, len, q), n = r.kind.length;
  const fr = nodes.map(() => new V3()); transportFrames(nodes, fr, ref);
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), A = new Float32Array(n * 4);
  const c = new V3(), t = new V3(), f = new V3(), b = new V3(), d = new V3(), da = new V3(), f2 = new V3();
  for (let i = 0; i < n; i++) {
    const phi = r.pos[i * 3], out = r.pos[i * 3 + 1], dist = r.pos[i * 3 + 2];
    const st = clamp(1 - dist / len) * (nodes.length - 1);
    splineAt(nodes, st, c, t);
    const k = clamp(Math.floor(st), 0, nodes.length - 2);
    f.copy(fr[k]).lerp(f2.copy(fr[k + 1]), clamp(st - k)).addScaledVector(t, -f.dot(t)).normalize();
    b.crossVectors(t, f);
    d.copy(f).multiplyScalar(Math.cos(phi)).addScaledVector(b, Math.sin(phi));
    da.copy(f).multiplyScalar(-Math.sin(phi)).addScaledVector(b, Math.cos(phi));
    const rad = ropeRadius(s, dist), slope = clamp((ropeRadius(s, dist + 0.03) - ropeRadius(s, Math.max(0, dist - 0.03))) / 0.06, -4, 4);
    c.addScaledVector(d, rad + out).toArray(P, i * 3);
    const kn = r.kind[i];
    f2.copy(da).multiplyScalar(r.nor[i * 3]).addScaledVector(d, r.nor[i * 3 + 1]).addScaledVector(t, -r.nor[i * 3 + 2] + (kn < 0.5 ? slope : 0)).normalize().toArray(N, i * 3);
    A[i * 4] = phi; A[i * 4 + 1] = dist; A[i * 4 + 2] = kn; A[i * 4 + 3] = windT ? 1 - dist / len : 0;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  g.setAttribute("aRope", new THREE.BufferAttribute(A, 4));
  g.setIndex(r.idx);
  return g;
}

const DISP = /* glsl */ `
float ropeDisp(float a,float d,float r){
  float n=texture2D(uNoise,vec2(a/6.28318*2.,d*.13)).r-.5;
#if STYLE==0
  return r*(.05*sin(a*7.+n*3.)+.05*n);
#elif STYLE==1
  float tw=a+d*.55+n*1.4; return r*(.20*(abs(sin(tw*2.5))-.6)+.09*sin(tw*8.)+.22*n);
#elif STYLE==2
  float x=d*3.6+sin(a+d*.4)*.18; float f=fract(x); float rg=pow(1.-f,.6)*smoothstep(0.,.14,f); return r*(.17*rg-.08+.10*n);
#elif STYLE==3
  float bel=smoothstep(-.55,-.8,sin(a)); float x=d*1.9; float f=fract(x);
  vec2 g=vec2(a/6.28318*14.,d*2.3); vec2 c=abs(fract(vec2(g.x+g.y,g.x-g.y))-.5)*2.; float sc=1.-max(c.x,c.y);
  return r*mix(.12*sqrt(max(sc,0.)),.10*pow(1.-f,.6)*smoothstep(0.,.1,f),bel);
#elif STYLE==4
  return r*(.10*sin(d*13.+n*4.)*smoothstep(.1,.5,d)+.07*n-.22*exp(-pow((a-1.5708)*2.2,2.)));
#elif STYLE==5
  return r*(.16*sin(a*3.+d*5.)+.22*n);
#elif STYLE==6
  float tw=a+d*.25+n; return r*(.15*(abs(sin(tw*3.))-.6)+.18*n);
#else
  return r*(.06*sin(d*21.)+.10*n);
#endif
}
`;
const HERO_V = /* glsl */ `
attribute float aKind; uniform vec4 uC[NODES]; uniform vec4 uF[NODES]; uniform vec4 uR; uniform vec3 uGulp; uniform float uLen, uScl;
varying vec4 vRope;
${DISP}
float ropeR(float d){ float k=clamp(d/uR.z,0.,1.); float r=mix(uR.x,uR.y,pow(k*k*(3.-2.*k),.8)); float e=clamp(1.-d/uR.w,0.,1.); return r*sqrt(max(1.-e*e,0.)); }
`;
const HERO_MAIN = /* glsl */ `
  float d=position.z, phi=position.x; float st=clamp(1.-d*uScl/max(uLen,.01),0.,1.)*float(NODES-1);
  int i=int(min(floor(st),float(NODES-2))); float f=st-float(i);
  vec3 b_=uC[i].xyz, c_=uC[i+1].xyz; vec3 a_=i>0?uC[i-1].xyz:2.*b_-c_; vec3 d_=i<NODES-2?uC[i+2].xyz:2.*c_-b_;
  float f2=f*f,f3=f2*f;
  vec3 C=(a_*(1.-3.*f+3.*f2-f3)+b_*(4.-6.*f2+3.*f3)+c_*(1.+3.*f+3.*f2-3.*f3)+d_*f3)/6.;
  vec3 T=normalize(a_*(-1.+2.*f-f2)+b_*(-4.*f+3.*f2)+c_*(1.+2.*f-3.*f2)+d_*f2);
  vec3 n0=mix(uF[i].xyz,uF[i+1].xyz,f); n0=normalize(n0-T*dot(n0,T)); vec3 bn=cross(T,n0);
  vec3 dir=n0*cos(phi)+bn*sin(phi), da=-n0*sin(phi)+bn*cos(phi);
  float r=ropeR(d), sl=clamp((ropeR(d+.03)-ropeR(max(d-.03,0.)))/.06,-4.,4.);
  float g=exp(-pow((d*uScl-uGulp.x)/uGulp.y,2.))*uGulp.z; r*=1.+g;
  float grown=step(d*uScl,uLen+.02);
  float dsp=aKind<.5?ropeDisp(phi,d,r):0.;
  P=C+dir*(r+(position.y)*grown+dsp)*uScl;
  N=normalize(da*normal.x+dir*normal.y+T*(-normal.z+(aKind<.5?sl:0.)));
  vRope=vec4(phi,d,aKind,st/float(NODES-1));
`;
const BAKED_V = /* glsl */ `
attribute vec4 aRope; varying vec4 vRope; uniform vec2 uStem; uniform vec4 uR;
${DISP}
`;
const BAKED_MAIN = /* glsl */ `
  float w=aRope.w;
  if(aRope.z<.5) P+=N*ropeDisp(aRope.x,aRope.y,mix(uR.x,uR.y,clamp(aRope.y/uR.z,0.,1.)));
  #ifdef USE_INSTANCING
    vec2 bp=instanceMatrix[3].xz; vec2 wn=windAt(bp,uTime,hash1(bp));
    vec2 ax=normalize(instanceMatrix[0].xz); vec2 dw=vec2(dot(wn,ax),dot(wn,vec2(-ax.y,ax.x)))*uStem.y*w*w;
    P+=vec3(dw.x,-dot(dw,dw)*.5/uStem.x,dw.y);
  #endif
  vRope=aRope;
`;
const ROPE_F = /* glsl */ `
varying vec4 vRope; uniform vec3 uQ[4]; uniform float uGlow; uniform vec4 uR;
${DISP}
`;
const ROPE_MAIN = /* glsl */ `
  float a=vRope.x, d=vRope.y, k=vRope.z; float au=a/6.28318; float r=mix(uR.x,uR.y,clamp(d/uR.z,0.,1.));
  vec4 n1=texture2D(uNoise,vec2(au*2.,d*.17)), n2=texture2D(uNoise,vec2(au*5.,d*.6)), n3=texture2D(uNoise,vec2(d*.09,au*3.).yx);
  float disp=k<.5?ropeDisp(a,d,r):0.; float px=length(fwidth(vWP)); hgt=disp*(1.-smoothstep(.02,.07,px));
  float tip=smoothstep(uR.z*.55,0.,d); alb=mix(uQ[0],uQ[1],tip); float up=0.;
#if STYLE==0
  alb*=.6+.5*n3.b+.35*n2.r; alb=mix(alb,uQ[2],smoothstep(.55,.72,n2.r)*.35); hgt+=n2.b*.008; rough=.52; sss=alb*vec3(.5,.6,.2);
#elif STYLE==1
  float c=smoothstep(-.3,.2,disp/max(r,.01)); alb=mix(uQ[2],alb,c)*(.5+.75*n3.b); hgt+=n3.b*.035+n2.b*.02+n2.r*.015; rough=.86;
  alb=mix(alb,vec3(.10,.17,.035)*(.6+n2.a),smoothstep(.52,.70,n1.r+.10)*.8); ao=mix(.35,1.,c);
#elif STYLE==2
  float x=fract(d*3.6+sin(a+d*.4)*.18); float gr=smoothstep(0.,.16,x)*(1.-smoothstep(.75,1.,x)*.55);
  alb=mix(uQ[2],alb,gr)*(.62+.6*n2.r); alb=mix(alb,uQ[3],smoothstep(.62,.80,n1.r)*.45); hgt+=n2.b*.012; rough=.42+.2*n2.r; ao=mix(.32,1.,gr); sss=alb*.35;
#elif STYLE==3
  vec2 g=vec2(a/6.28318*14.,d*2.3); vec2 c=abs(fract(vec2(g.x+g.y,g.x-g.y))-.5)*2.; float sc=1.-max(c.x,c.y);
  float bel=smoothstep(-.45,-.85,sin(a)); alb=mix(uQ[0],uQ[1],smoothstep(.2,.95,sin(a)*.5+.5+n1.r*.25)); alb*=.35+.85*smoothstep(0.,.45,sc)+.2*n2.r;
  float f=fract(d*1.9); vec3 bl=uQ[2]*(.5+.5*smoothstep(0.,.14,f)+.25*n2.r); alb=mix(alb,bl,bel); hgt+=n2.a*.006; rough=mix(.5,.68,bel); ao=mix(.4,1.,smoothstep(0.,.25,mix(sc,f,bel)));
#elif STYLE==4
  float gv=exp(-pow((a-1.5708)*1.6,2.)); alb=mix(alb,uQ[2],gv*.6+.35*smoothstep(.52,.7,n1.r)); float vn=1.-smoothstep(.03,.16,texture2D(uNoise,vec2(au*2.,d*.35)).g); alb=mix(alb,uQ[2]*.5,vn*.55);
  hgt+=n2.a*.012+n2.r*.012-vn*.006; rough=.10+.12*n2.r; sss=alb*1.1; emis=uQ[3]*uGlow*(.05+.95*pow(tip,3.))*(.6+.6*n1.r);
#elif STYLE==5
  alb*=.45+.9*n2.r; float sp=smoothstep(.60,.74,texture2D(uNoise,vec2(au*3.,d*.8)).r); alb=mix(alb,uQ[2],sp*.5); hgt+=n2.r*.02; rough=.22; sss=alb*.6; emis=uQ[3]*uGlow*sp*.55;
#elif STYLE==6
  float c=smoothstep(-.18,.14,disp/max(r,.01)); alb=mix(uQ[2],alb,c)*(.55+.7*n3.b); alb=mix(alb,uQ[3],smoothstep(.56,.74,n1.r)*.55); hgt+=n3.b*.03+n2.r*.012; rough=.62; ao=mix(.4,1.,c); sss=alb*.12;
#else
  alb*=.65+.6*n2.r; alb=mix(alb,uQ[2],smoothstep(.55,.75,n2.r)*.4); hgt+=n2.r*.006; rough=.25; sss=alb*.8; emis=uQ[3]*uGlow*pow(tip,3.);
#endif
  if(k>.9&&k<2.2){ float u=fract(k); alb=mix(uQ[0]*.7,uQ[1]*1.15,u); alb=mix(alb,vec3(.92,.82,.62),smoothstep(.55,1.,u)*.7)*(.7+.5*n2.b); rough=.36; emis=vec3(0.); hgt=0.; ao=mix(.5,1.,u); }
  if(k>2.2){ alb=mix(uQ[2],uQ[1],.55); rough=.3; hgt=0.; ao=1.; emis=vec3(0.); }
`;

export function ropeMaterial(s: RopeSpec, mode: "HERO" | "BAKED", uniforms: Record<string, THREE.IUniform> = {}, nodes = NODES) {
  const u = {
    uQ: { value: s.colors.map((c) => new THREE.Color(c)) },
    uR: { value: new THREE.Vector4(s.tipR, s.baseR, s.taper, s.tipRound) },
    uGlow: { value: 0 },
    ...uniforms,
  };
  const o: PatchOpts = {
    key: `rope_${mode}_${s.style}_${nodes}`, uniforms: u, defines: { STYLE: s.style, NODES: nodes },
    vPars: mode === "HERO" ? HERO_V : BAKED_V, vMain: mode === "HERO" ? HERO_MAIN : BAKED_MAIN,
    fPars: ROPE_F, fMain: ROPE_MAIN,
  };
  return { mat: patch(new THREE.MeshStandardMaterial(), o), depth: depthFor(o), u };
}

// ------------------------------------------------------------------------------------------- path
export class Path {
  pts: Vec3[] = []; cum: number[] = []; len = 0; n = 0;
  private put(p: Vec3) {
    if (this.n === this.pts.length) { this.pts.push(new V3()); this.cum.push(0); }
    this.pts[this.n].copy(p);
    this.cum[this.n] = this.n ? this.cum[this.n - 1] + this.pts[this.n].distanceTo(this.pts[this.n - 1]) : 0;
    this.len = this.cum[this.n++];
  }
  clear() { this.n = 0; this.len = 0; return this; }
  set(p: Vec3[]) { this.clear(); for (const q of p) this.put(q); return this; }
  add(p: Vec3) { this.put(p); return this; }
  bezier(a: Vec3, b: Vec3, c: Vec3, d: Vec3, k = 20) {
    for (let i = this.n ? 1 : 0; i <= k; i++) {
      const t = i / k, s = 1 - t;
      this.put(_b.set(0, 0, 0).addScaledVector(a, s * s * s).addScaledVector(b, 3 * s * s * t).addScaledVector(c, 3 * s * t * t).addScaledVector(d, t * t * t));
    }
    return this;
  }
  at(s: number, out: Vec3) {
    if (this.n < 2) return out.copy(this.pts[0]);
    if (s >= this.len) {
      const a = this.pts[this.n - 2], b = this.pts[this.n - 1];
      return out.copy(b).addScaledVector(_c.subVectors(b, a).normalize(), s - this.len);
    }
    let lo = 0, hi = this.n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.cum[m] <= s) lo = m; else hi = m; }
    const L = this.cum[hi] - this.cum[lo];
    return out.copy(this.pts[lo]).lerp(this.pts[hi], L > 1e-6 ? Math.max(0, (s - this.cum[lo]) / L) : 0);
  }
}
const _b = new V3(), _c = new V3();

export interface Hull { pushOut(p: Vec3, r: number): boolean }

const BEND: [number, number][] = [[1, 1.62], [2, 2.5]];
/** Flexible body: muscles pull nodes toward a moving path; inertia makes the tip lag, whip and settle. */
export class Rope {
  p: Vec3[] = []; v: Vec3[] = []; tgt: Vec3[] = []; fr: Vec3[] = []; private old: Vec3[] = [];
  len = 0; ref = new V3(1, 0, 0); scl = 1;
  wBase = 20; wTip = 7; zBase = 0.95; zTip = 0.42; grav = 5; relax = 0.12; reach = 30;
  ground: ((x: number, z: number) => number) | null = null; groundFrom = 0;
  hull: Hull | null = null; hullUntil = 1; wrapped = false; /** nodes past this fraction grip the hull */ stickFrom = 2; stickK = 0;
  mesh: THREE.Mesh; u: Record<string, THREE.IUniform>;
  tipT = new V3(0, 1, 0); private sl = new Float32Array(NODES);
  constructor(public spec: RopeSpec) {
    const c: THREE.Vector4[] = [], f: THREE.Vector4[] = [];
    for (let i = 0; i < NODES; i++) {
      this.p.push(new V3()); this.v.push(new V3()); this.tgt.push(new V3()); this.fr.push(new V3()); this.old.push(new V3());
      c.push(new THREE.Vector4()); f.push(new THREE.Vector4());
    }
    const m = ropeMaterial(spec, "HERO", { uC: { value: c }, uF: { value: f }, uLen: { value: 0 }, uScl: { value: 1 }, uGulp: { value: new V3(0, 1, 0) } });
    this.u = m.u;
    this.mesh = new THREE.Mesh(heroGeometry(spec), m.mat);
    this.mesh.customDepthMaterial = m.depth;
    this.mesh.frustumCulled = false; this.mesh.castShadow = this.mesh.receiveShadow = true;
  }
  aim(path: Path) { for (let i = 0; i < NODES; i++) path.at((i / (NODES - 1)) * this.len, this.tgt[i]); }
  collapse(at: Vec3) { for (let i = 0; i < NODES; i++) { this.p[i].copy(at); this.v[i].set(0, 0, 0); this.tgt[i].copy(at); } }
  /** Follow targets exactly while still tracking velocity, so handing over to physics is seamless. */
  direct(dt: number) {
    for (let i = 0; i < NODES; i++) {
      if (dt > 0) this.v[i].subVectors(this.tgt[i], this.p[i]).multiplyScalar(1 / dt).clampLength(0, 20);
      this.p[i].copy(this.tgt[i]); this.sl[i] = i ? this.tgt[i].distanceTo(this.tgt[i - 1]) : 0;
    }
  }
  step(dt: number) {
    const sub = Math.max(1, Math.ceil(dt * 110)), h = dt / sub, N = NODES, p = this.p, v = this.v;
    const seg = this.len / (N - 1), rx = clamp(0.5 - this.len * 0.12, this.relax, 0.45); // short bodies are stubby and stiff
    for (let s = 0; s < sub; s++) {
      for (let i = 1; i < N; i++) {
        const t = i / (N - 1), w = lerp(this.wBase, this.wTip, Math.pow(t, 0.8)), z = lerp(this.zBase, this.zTip, t);
        const k = w * w, c = 2 * z * w, pi = p[i], vi = v[i], g = this.tgt[i];
        this.old[i].copy(pi);
        vi.x += (k * (g.x - pi.x) - c * vi.x) * h;
        vi.y += (k * (g.y - pi.y) - c * vi.y - this.grav * t) * h;
        vi.z += (k * (g.z - pi.z) - c * vi.z) * h;
        const m = vi.length(); if (m > 46) vi.multiplyScalar(46 / m);
        pi.addScaledVector(vi, h);
      }
      p[0].copy(this.tgt[0]); this.old[0].copy(p[0]);
      for (let i = 1; i < N; i++) this.sl[i] = clamp(this.sl[i] + (clamp(this.tgt[i].distanceTo(this.tgt[i - 1]), seg * 0.55, seg) - this.sl[i]) * Math.min(1, h * 9), 0, seg); // chords of the intended curve, so tight coils carry no slack
      for (let it = 0; it < 4; it++) {
        for (let i = 1; i < N; i++) {
          const a = p[i - 1], b = p[i];
          let dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
          const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-5, e = (l - this.sl[i]) / l, wa = i === 1 ? 0 : 0.35, wb = i === 1 ? 1 : 0.65;
          dx *= e; dy *= e; dz *= e;
          a.x += dx * wa; a.y += dy * wa; a.z += dz * wa; b.x -= dx * wb; b.y -= dy * wb; b.z -= dz * wb;
        }
        // bend limit: flesh cannot fold flat, so neighbours two and four apart keep their distance
        for (const [q, m] of BEND) for (let i = q; i < N - q; i++) {
          if (this.stickK > 0 && i / (N - 1) > this.stickFrom) break;
          const a = p[i - q], c = p[i + q], min = m * Math.min(this.sl[i], this.sl[i + 1]); let dx = c.x - a.x, dy = c.y - a.y, dz = c.z - a.z; const l = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (l < min) {
            if (l < 1e-3) { dx = p[i].z - a.z + 1e-3; dy = 1e-3; dz = a.x - p[i].x; } const e = (min - l) / Math.max(l, 0.02), wa = i - q === 0 ? 0 : 0.4, wc = i - q === 0 ? 0.9 : 0.5;
            a.x -= dx * e * wa; a.y -= dy * e * wa; a.z -= dz * e * wa; c.x += dx * e * wc; c.y += dy * e * wc; c.z += dz * e * wc;
          }
        }
        for (let i = 1; i < N - 1; i++) {
          const a = p[i - 1], b = p[i], c = p[i + 1], r = rx;
          b.x += ((a.x + c.x) * 0.5 - b.x) * r; b.y += ((a.y + c.y) * 0.5 - b.y) * r; b.z += ((a.z + c.z) * 0.5 - b.z) * r;
        }
      }
      if (this.stickK > 0) for (let i = 1; i < N; i++) { const f = clamp((i / (N - 1) - this.stickFrom) * 8 + 0.4) * this.stickK; if (f > 0 && i / (N - 1) > this.stickFrom - 0.05) p[i].lerp(this.tgt[i], f); }
      this.selfCollide(seg);
      for (let i = 1; i < N; i++) {
        const d = (1 - i / (N - 1)) * this.len / this.scl, r = ropeRadius(this.spec, d + 0.05) * this.scl;
        if (this.ground && i >= this.groundFrom) { const y = this.ground(p[i].x, p[i].z) + r * 0.9; if (p[i].y < y && !(this.groundFrom > 0 && this.tgt[i].y < y - r * 1.5)) p[i].y = y; } // roots stay buried where their path is
        if (this.hull && i / (N - 1) <= this.hullUntil) this.hull.pushOut(p[i], r);
        v[i].subVectors(p[i], this.old[i]).multiplyScalar(1 / h);
      }
    }
  }
  /** Radius of the body at node i. */
  rad(i: number) { return ropeRadius(this.spec, ((1 - i / (NODES - 1)) * this.len) / this.scl + 0.05) * this.scl; }
  /** Capsule-against-capsule, so strands cannot slip through one another between nodes. */
  private selfCollide(seg: number) {
    const p = this.p, N = NODES;
    for (let i = 0; i < N; i++) _rad[i] = this.rad(i);
    for (let i = 0; i < N - 1; i++)
      for (let j = i + 2; j < N - 1; j++) {
        const R = (_rad[i] + _rad[i + 1] + _rad[j] + _rad[j + 1]) * 0.5;
        if ((j - i) * seg < R * 1.7) continue;
        pushCapsules(p, i, p, j, R * 1.02, seg, 0.5, 0.5);
      }
  }
  upload() {
    transportFrames(this.p, this.fr, this.ref);
    const c = this.u.uC.value as THREE.Vector4[], f = this.u.uF.value as THREE.Vector4[];
    for (let i = 0; i < NODES; i++) { c[i].set(this.p[i].x, this.p[i].y, this.p[i].z, 0); f[i].set(this.fr[i].x, this.fr[i].y, this.fr[i].z, 0); }
    this.u.uLen.value = this.len; this.u.uScl.value = this.scl;
    this.tipT.subVectors(this.p[NODES - 1], this.p[NODES - 3]);
    if (this.tipT.lengthSq() > 1e-8) this.tipT.normalize();
    this.mesh.visible = this.len > 0.05;
  }
  /** Frame at the tip: +Y along the body. */
  tipMatrix(out: THREE.Matrix4, scale = 1) {
    const y = this.tipT, x = _x.copy(this.fr[NODES - 1]).addScaledVector(y, -this.fr[NODES - 1].dot(y)).normalize(), z = _z.crossVectors(x, y);
    out.makeBasis(x, y, z).scale(_s.setScalar(scale)).setPosition(this.p[NODES - 1]);
    return out;
  }
}
const _x = new V3(), _z = new V3(), _s = new V3();
const _rad = new Float32Array(NODES), _u = new V3(), _v = new V3(), _w = new V3();

/** Closest points of segments a[i..i+1], b[j..j+1]; separate them if nearer than R. */
function pushCapsules(a: Vec3[], i: number, b: Vec3[], j: number, R: number, reach: number, wa: number, wb: number) {
  const p1 = a[i], q1 = a[i + 1], p2 = b[j], q2 = b[j + 1];
  const lim = R + reach * 1.2, mx = p1.x + q1.x - p2.x - q2.x, my = p1.y + q1.y - p2.y - q2.y, mz = p1.z + q1.z - p2.z - q2.z;
  if (mx * mx + my * my + mz * mz > 4 * lim * lim) return;
  _u.subVectors(q1, p1); _v.subVectors(q2, p2); _w.subVectors(p1, p2);
  const A = _u.lengthSq() || 1e-9, E = _v.lengthSq() || 1e-9, f = _v.dot(_w), c = _u.dot(_w), B = _u.dot(_v), den = A * E - B * B;
  let s = den > 1e-9 ? clamp((B * f - c * E) / den) : 0.5, t = (B * s + f) / E;
  if (t < 0) { t = 0; s = clamp(-c / A); } else if (t > 1) { t = 1; s = clamp((B - c) / A); }
  _w.addScaledVector(_u, s).addScaledVector(_v, -t);
  const d2 = _w.lengthSq();
  if (d2 >= R * R) return;
  let d = Math.sqrt(d2);
  if (d < 1e-3) { _w.crossVectors(_u, _v); if (_w.lengthSq() < 1e-9) _w.set(0, 1, 0); _w.setLength(1e-3); d = 1e-3; }
  const e = ((R - d) / d) * 0.9;
  p1.addScaledVector(_w, e * wa * (1 - s)); q1.addScaledVector(_w, e * wa * s);
  p2.addScaledVector(_w, -e * wb * (1 - t)); q2.addScaledVector(_w, -e * wb * t);
}
/** Keep two bodies of one plant apart. wa = share of the correction taken by rope A (0 = immovable). */
export function separate(A: Rope, B: Rope, fromA: number, fromB: number, wa = 0.5, toA = NODES - 1, toB = NODES - 1) {
  const sa = A.len / (NODES - 1), sb = B.len / (NODES - 1), reach = Math.max(sa, sb);
  for (let i = fromA; i < toA; i++) {
    const ra = (A.rad(i) + A.rad(i + 1)) * 0.5;
    for (let j = fromB; j < toB; j++) pushCapsules(A.p, i, B.p, j, ra + (B.rad(j) + B.rad(j + 1)) * 0.5, reach, wa, 1 - wa);
  }
  A.p[0].copy(A.tgt[0]); B.p[0].copy(B.tgt[0]);
}
