import * as THREE from "three";
import { G, PatchOpts, depthFor, patch } from "./materials";
import { TAU, clamp, lerp, smooth, Rng } from "./util";

/** Midrib pose: base angle (deg, 0 = outward, 90 = along axis), curl1, curl2 (deg over length), slide 0..1 */
export type Pose = [number, number, number, number?];
export interface PartPose {
  phi: number; r0: number; y0?: number;
  idle: Pose; open?: Pose; bite?: Pose;
  kind: number; len: number;
  dil?: number; flutter?: number; twist?: number; stagger?: number;
}
export const K = { OUTER: 0, INNER: 1, LEAF: 2, FLESH: 3, TOOTH: 4, FILAMENT: 5, POLLEN: 6, BEAD: 7, STINGER: 8, SPINE: 9, HUSK: 10, BULB: 11, CALYX: 12 };
const D = Math.PI / 180;

/** Collects bendable parts into one vertex buffer. Part space: x across, y along midrib, z surface normal. */
export class PartBuilder {
  pos: number[] = []; nor: number[] = []; part: number[] = [];
  a: number[] = []; b: number[] = []; c: number[] = []; info: number[] = []; fx: number[] = []; idx: number[] = [];
  n = 0;
  /** bare: leave out parts that are fully hidden at rest (look-alikes that never wake) */
  constructor(public r: Rng, public q = 1, public bare = false) {}

  private vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, p: PartPose, rand: number, u: number, v: number, back = 0) {
    const o = p.open ?? p.idle, bt = p.bite ?? o;
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz);
    this.part.push(p.phi, p.r0, p.y0 ?? 0, rand);
    this.a.push(p.idle[0] * D, p.idle[1] * D, p.idle[2] * D, p.idle[3] ?? 1);
    this.b.push(o[0] * D, o[1] * D, o[2] * D, o[3] ?? 1);
    this.c.push(bt[0] * D, bt[1] * D, bt[2] * D, bt[3] ?? 1);
    this.info.push(u, v, p.kind + back, p.len);
    this.fx.push(p.dil ?? 1, p.flutter ?? 0, p.twist ?? 0, p.stagger ?? rand);
    return this.n++;
  }

  /** Closed-shell petal or leaf with cup, ruffles, serration and torn tip. */
  petal(p: PartPose, o: {
    width: (u: number) => number; cup?: number; crease?: number; ruffle?: number; ruffleN?: number;
    serr?: number; serrN?: number; tear?: number; tearN?: number; thick?: number; rows?: number; cols?: number; quilt?: number;
  }) {
    const rand = this.r(), q = this.q;
    const rows = Math.max(5, Math.round((o.rows ?? 26) * q)), cols = Math.max(4, Math.round((o.cols ?? 12) * q / 2) * 2);
    const th = o.thick ?? 0.045, ph = rand * TAU, sN = o.serrN ?? 0;
    const P: number[][] = [];
    for (let i = 0; i <= rows; i++) {
      const u = i / rows;
      for (let j = 0; j <= cols; j++) {
        const v = (j / cols) * 2 - 1, av = Math.abs(v), side = v < 0 ? 0 : 0.37;
        let w = o.width(u);
        if (o.serr && q > 0.5) w *= 1 - o.serr * smooth(0.5, 1, av) * (1 - Math.abs(((u * sN + side) % 1) * 1.15 - 0.15)) * smooth(0, 0.15, u);
        let y = u * p.len;
        if (o.tear) {
          const s = Math.abs((((v * 0.5 + 0.5) * (o.tearN ?? 3) + rand * 0.4) % 1) - 0.5) * 2;
          y -= p.len * o.tear * Math.pow(u, 5) * (s * 0.8 + av * av * 0.55);
        }
        const x = v * w;
        const ruf = (o.ruffle ?? 0) * Math.pow(av, 1.8) * Math.sin(u * (o.ruffleN ?? 4) * TAU + ph + (v > 0 ? 1.7 : 0)) * smooth(0.05, 0.5, u);
        const z = (o.cup ?? 0) * w * v * v - (o.crease ?? 0.06) * Math.exp(-av * 9) * (1 - u) * w + ruf
          + (o.quilt ?? 0) * Math.sin(av * 9 + u * 3) * (1 - av) * w;
        P.push([x, y, z, u, v, clamp(1 - Math.pow(av, 6)) * clamp((1 - u) * 6) * th + 0.004]);
      }
    }
    const W = cols + 1, base = this.n;
    const at = (i: number, j: number) => P[clamp(i, 0, rows) * W + clamp(j, 0, cols)];
    for (let s = 0; s < 2; s++)
      for (let i = 0; i <= rows; i++)
        for (let j = 0; j <= cols; j++) {
          const A = at(i, j - 1), B = at(i, j + 1), C = at(i - 1, j), E = at(i + 1, j), M = at(i, j);
          const ax = B[0] - A[0], ay = B[1] - A[1], az = B[2] - A[2], bx = E[0] - C[0], by = E[1] - C[1], bz = E[2] - C[2];
          let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
          const l = Math.hypot(nx, ny, nz);
          if (l < 1e-9) { nx = 0; ny = 0; nz = 1; } else { nx /= l; ny /= l; nz /= l; }
          if (nz < 0 && l < 1e-4) { nx = 0; ny = 0; nz = 1; }
          const sg = s ? -1 : 1;
          this.vert(M[0], M[1], M[2] - (s ? M[5] : 0), nx * sg, ny * sg, nz * sg, p, rand, M[3], M[4], s * 0.5);
        }
    const off = rows * W + W;
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < cols; j++) {
        const a = base + i * W + j, b = a + 1, d = a + W, c = d + 1;
        this.idx.push(a, b, c, a, c, d, a + off, c + off, b + off, a + off, d + off, c + off);
      }
  }

  /** Round tapered part: teeth, spines, filaments, tendrils. */
  spike(p: PartPose, o: { rad: (u: number) => number; rows?: number; segs?: number; flat?: number; x?: number; z?: number; from?: number; to?: number; dx?: number; dz?: number }) {
    const rand = this.r(), q = this.q;
    const rows = Math.max(2, Math.round((o.rows ?? 7) * (q < 0.6 ? 0.5 : 1))), segs = q < 0.6 ? 4 : o.segs ?? 7;
    const base = this.n;
    for (let i = 0; i <= rows; i++) {
      const u = i / rows, r = o.rad(u), dr = (o.rad(Math.min(1, u + 0.02)) - o.rad(Math.max(0, u - 0.02))) / (0.04 * p.len);
      for (let j = 0; j <= segs; j++) {
        const a = (j / segs) * TAU, c = Math.cos(a), s = Math.sin(a), f = o.flat ?? 1, l = Math.hypot(1, dr);
        this.vert((o.x ?? 0) + (o.dx ?? 0) * u + c * r, lerp(o.from ?? 0, o.to ?? 1, u) * p.len, (o.z ?? 0) + (o.dz ?? 0) * u + s * r * f, c / l, -dr / l, s / l, p, rand, u, a / TAU);
      }
    }
    const W = segs + 1;
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < segs; j++) {
        const a = base + i * W + j, b = a + 1, d = a + W, c = d + 1;
        this.idx.push(a, d, c, a, c, b);
      }
  }

  /** Surface of revolution, profile listed so its left side faces the viewer. */
  lathe(profile: [number, number][], kind: number, dil: number, segs = 36, lump = 0) {
    const n = Math.max(12, Math.round(segs * Math.max(this.q, 0.4))), base = this.n;
    for (let i = 0; i < profile.length; i++) {
      const a = profile[Math.max(0, i - 1)], b = profile[Math.min(profile.length - 1, i + 1)];
      const th = Math.atan2(b[1] - a[1], b[0] - a[0]) / D;
      for (let j = 0; j <= n; j++) {
        const phi = (j / n) * TAU, L = 1 + lump * Math.sin(phi * 9 + i * 1.3) * 0.5 + lump * Math.sin(phi * 5 - i) * 0.5;
        this.vert(0, 0, 0, 0, 0, 1, { phi, r0: profile[i][0] * L, y0: profile[i][1], idle: [th, 0, 0], kind, len: 1, dil }, 0.5, i / (profile.length - 1), j / n);
      }
    }
    const W = n + 1;
    for (let i = 0; i < profile.length - 1; i++)
      for (let j = 0; j < n; j++) {
        const a = base + i * W + j, b = a + 1, d = a + W, c = d + 1;
        this.idx.push(a, b, c, a, c, d);
      }
  }

  /** Frond: curved rib carrying paired leaflets. */
  frond(p: PartPose, o: { pairs: number; leaf: number; w: number; droop?: number; rib?: number }) {
    this.spike({ ...p }, { rad: (u) => (o.rib ?? 0.02) * (1 - u * 0.85), rows: 8, segs: 4 });
    const rand = this.r(), pairs = Math.max(5, Math.round(o.pairs * this.q));
    for (let k = 0; k < pairs; k++) {
      const u0 = 0.14 + (0.84 * k) / pairs, sz = Math.sin(Math.PI * Math.pow(1 - u0, 0.75)) * 0.85 + 0.15;
      const L = o.leaf * sz, w = (o.w * sz * 0.5) * (this.q < 0.6 ? 1.6 : 1);
      for (const s of [-1, 1]) {
        const base = this.n, rows = 2;
        for (let i = 0; i <= rows; i++) {
          const t = i / rows, ww = w * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.14)) + 0.002, y = u0 * p.len + t * L * 0.42;
          for (const e of [-1, 0, 1]) {
            const x = s * t * L * 0.94, z = -(o.droop ?? 0.25) * t * t * L - Math.abs(e) * ww * -0.35;
            this.vert(x, y + e * ww, z, -e * 0.12 * s, -e * 0.45, 0.88, p, rand, u0, s * t);
          }
        }
        for (let i = 0; i < rows; i++)
          for (let e = 0; e < 2; e++) {
            const a = base + i * 3 + e, b = a + 1, d = a + 3, c = d + 1;
            if (s < 0) this.idx.push(a, b, c, a, c, d); else this.idx.push(a, c, b, a, d, c);
          }
      }
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    const f = (n: string, a: number[], s: number) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, s));
    f("position", this.pos, 3); f("normal", this.nor, 3); f("aPart", this.part, 4);
    f("aIdle", this.a, 4); f("aOpen", this.b, 4); f("aBite", this.c, 4); f("aInfo", this.info, 4); f("aFx", this.fx, 4);
    g.setIndex(this.idx);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 9);
    return g;
  }
}

export const petalWidth = (max: number, peak = 0.6, tip = 0.05, base = 0.25) => (u: number) => {
  const a = u < peak ? lerp(base, 1, Math.sin((u / peak) * Math.PI * 0.5)) : lerp(tip, 1, Math.sqrt(Math.max(0, 1 - Math.pow((u - peak) / (1 - peak), 2.2))));
  return max * a;
};
export const pointedWidth = (max: number, peak = 0.4, base = 0.35) => (u: number) => {
  const a = u < peak ? lerp(base, 1, Math.sin((u / peak) * Math.PI * 0.5)) : Math.pow(Math.max(0, Math.cos(((u - peak) / (1 - peak)) * Math.PI * 0.5)), 1.15);
  return max * a + 0.006;
};

const BEND_PARS = /* glsl */ `
attribute vec4 aPart, aIdle, aOpen, aBite, aInfo, aFx;
varying vec4 vInfo; varying vec4 vX;
#ifdef HERO
uniform vec4 uOpenH; uniform float uBite, uSeed, uStingOut, uDrape; uniform sampler2D uHeight; uniform vec3 uAcc, uGulp;
#endif
#ifdef SPRIG
attribute vec2 aSprig; // seed, unfurl
#endif
#ifdef HEAD
uniform mat4 uRest; uniform vec2 uStem; // height, flex
#endif
vec2 arcInt(float th,float k1,float k2,float u){
  vec4 x=vec4(.0694318,.3300095,.6699905,.9305682)*u, w=vec4(.1739274,.3260726,.3260726,.1739274)*u;
  vec4 a=th+k1*x+k2*x*x; return vec2(dot(cos(a),w),dot(sin(a),w)); }
`;
const BEND_MAIN = /* glsl */ `
  float phi=aPart.x, len=aInfo.w, rnd=aPart.w, seed_=.5, op=0., bt=0.;
  vec3 acc=vec3(0.); vec2 wn=vec2(0.);
  #ifdef USE_INSTANCING
    vec2 bp=instanceMatrix[3].xz; seed_=hash1(bp);
    #ifdef SPRIG
      seed_=aSprig.x; op=aSprig.y;
    #endif
    wn=windAt(bp,uTime,seed_);
    vec2 ax=normalize(instanceMatrix[0].xz); vec2 wl=vec2(dot(wn,ax),dot(wn,vec2(-ax.y,ax.x)));
    vX.w=hash1(bp+3.1);
    #ifdef SPRIG
      vX.w=aSprig.x;
    #endif
    vec2 wv=windAt(bp,uTime-.35,seed_); // delayed wind: petals trail the stem
    vec2 wd=(wv-wn); acc=vec3(dot(wd,ax),0.,dot(wd,vec2(-ax.y,ax.x)))*-1.2;
  #endif
  #ifdef HERO
    seed_=uSeed; vX.w=uSeed; bt=uBite; acc=uAcc;
    float q=clamp(aFx.w*.55+clamp(position.y/len,0.,1.)*.45,0.,.999)*3.;
    op=q<1.?mix(uOpenH.x,uOpenH.y,q):q<2.?mix(uOpenH.y,uOpenH.z,q-1.):mix(uOpenH.z,uOpenH.w,q-2.);
  #endif
  vec4 pose=mix(mix(aIdle,aOpen,op),aBite,bt);
  float sl=clamp(pose.w,0.,1.);
  #ifdef HERO
    if(aInfo.z>7.9&&aInfo.z<8.4) sl=uStingOut;
  #endif
  float y=position.y-(1.-sl)*len, u=max(y/len,0.);
  float g=length(wn)+.35;
  float fl=aFx.y*(sin(uTime*(1.9+rnd*1.3)+rnd*21.+seed_*9.+u*2.6)*.055+sin(uTime*(3.7+rnd*2.)+rnd*47.+position.x*2.)*.03*u)*g;
  vec2 rd=vec2(cos(phi),sin(phi));
  float thM=pose.x+pose.y*.5;
  float lag=aFx.y*(cos(thM)*-acc.y+sin(thM)*dot(acc.xz,rd));
  float k1=pose.y+fl+clamp(lag,-.9,.9), k2=pose.z, th=pose.x;
  float tu=th+k1*u+k2*u*u;
  vec2 ri=arcInt(th,k1,k2,u)*len;
  if(y<0.) ri=vec2(cos(th),sin(th))*y;
  float dl=mix(aFx.x,1.,clamp(max(op,bt),0.,1.2));
  float R=aPart.y*dl+ri.x, A=aPart.z+ri.y;
  #ifdef HERO
    if((aInfo.z>2.9&&aInfo.z<4.4)||aInfo.z>11.9){ float gg=clamp(uGulp.z*exp(-pow((A-uGulp.x)/uGulp.y,4.))*1.3,0.,1.); R=mix(R,max(R,1.46*smoothstep(-1.4,-.2,A)),gg)*(1.+.035*sin(uTime*3.+A*3.)*op); }
  #endif
  if(aInfo.z>2.9&&aInfo.z<4.4) R*=1.-.30*bt*smoothstep(0.,1.2,A);
  if(aInfo.z>11.9) R*=1.-.16*bt*smoothstep(.4,1.4,A);
  float tw=aFx.z*u, ct=cos(tw), st=sin(tw);
  vec3 er=vec3(rd.x,0.,rd.y), lt0=vec3(-rd.y,0.,rd.x);
  vec3 T=er*cos(tu)+vec3(0.,sin(tu),0.), nn0=-er*sin(tu)+vec3(0.,cos(tu),0.);
  vec3 lt=lt0*ct+nn0*st, nn=nn0*ct-lt0*st;
  P=er*R+vec3(0.,A,0.)+lt*position.x+nn*position.z;
  N=normalize(lt*normal.x+T*normal.y+nn*normal.z);
  vInfo=vec4(aInfo.xyz,rnd); vX.xyz=vec3(op,position.x,y);
  #ifdef HERO
    if(uDrape>.01){ vec3 wq=(modelMatrix*vec4(P,1.)).xyz; float gh=texture2D(uHeight,(wq.xz+512.5)/1024.).r+.06; float up_=max(gh-wq.y,0.)*uDrape; // petals drape on the soil instead of sinking in
      mat3 mm=mat3(modelMatrix); P+=(vec3(0.,up_,0.)*mm)/dot(mm[0],mm[0]); }
  #endif
  #ifdef HEAD
    #ifdef USE_INSTANCING
      P=(uRest*vec4(P,1.)).xyz; N=mat3(uRest)*N;
      vec2 dw=wl*uStem.y; float ang=2.*length(dw)/uStem.x; vec3 dr=vec3(dw.x,0.,dw.y)/max(length(dw),1e-4);
      vec3 top=uRest[3].xyz; vec3 q0=P-top;
      vec3 kx=cross(vec3(0.,1.,0.),dr); float cs=cos(ang), sn=sin(ang);
      P=top+q0*cs+cross(kx,q0)*sn+kx*dot(kx,q0)*(1.-cs)+vec3(dw.x,-dot(dw,dw)*.5/uStem.x,dw.y);
      N=N*cs+cross(kx,N)*sn+kx*dot(kx,N)*(1.-cs);
    #endif
  #endif
`;

const BEND_FPARS = /* glsl */ `
varying vec4 vInfo; varying vec4 vX; uniform vec3 uP[11]; uniform float uGlowK; uniform vec4 uStyle; // speckle, veinCount, rimWidth, gloss
float ln(float x,float w){ float d=abs(fract(x)-.5); float a=fwidth(x)*1.2; return (1.-smoothstep(w,w+a+.02,d))*(1.-smoothstep(.25,.6,a)); }
`;
const BEND_FRAG = /* glsl */ `
  float u=vInfo.x, v=vInfo.y, k=floor(vInfo.z+.01), back=step(.3,fract(vInfo.z)), rnd=vInfo.w;
  vec2 q=vec2(v*.5+rnd*7.,u*.9+rnd*3.);
  vec4 n1=texture2D(uNoise,q*.55), n2=texture2D(uNoise,q*2.3+.3), n3=texture2D(uNoise,vec2(v*1.4+rnd,u*.35));
  float tint=(rnd-.5)*.16+(vX.w-.5)*.2;
  if(k<1.5){
    bool inn=k>.5;
    vec3 cb=inn?uP[3]:uP[0], ct=inn?uP[4]:uP[1], cv=inn?uP[5]:uP[2];
    float w=(n1.r-.5)*.5;
    float fan=ln(v*uStyle.y*(1.-.25*u)+.5+w*u*1.3,.055)*smoothstep(1.,.35,u);
    float br=ln((u*1.15-abs(v)*.55)*7.+w*2.2+rnd,.05)*smoothstep(.02,.25,abs(v));
    float mid=1.-smoothstep(.015,.055,abs(v)*(1.+u*1.5));
    float net=(1.-smoothstep(.04,.2,texture2D(uNoise,vec2(v*.45,u*.7)+rnd).g));
    float vein=max(max(fan*.75,br*.6),mid*(1.-u*.6));
    float grad=smoothstep(.05,.95,u+(n1.r-.5)*.5);
    alb=mix(cb,ct,grad);
    alb*=.8+.42*n3.b+.18*(n2.r-.5);
    alb=mix(alb,cv,clamp(vein*.8+net*.22,0.,.9)*(1.-.4*u));
    alb=mix(alb,ct*1.08,smoothstep(1.-uStyle.z,1.,abs(v)+max(u-.86,0.)*3.)*.75);
    float sp=smoothstep(.76,.84,n2.a)*step(.55,n1.a)*uStyle.x*smoothstep(.95,.35,u);
    alb=mix(alb,vec3(1.,.86,.93),sp*.8);
    alb*=1.+tint; alb=mix(alb,alb.gbr,tint*.12);
    alb*=mix(.42,1.,smoothstep(0.,.32,u)); // shaded toward the throat
    if(back>.5){ alb=mix(alb,cv,.28)*.82; }
    hgt=vein*-.007+(n3.b*.003+n2.r*.006)*smoothstep(3.,8.,length(vWP-cameraPosition))+n1.r*.02;
    // dew
    vec2 dc=vec2(vX.y,vX.z)*4.2; vec2 di=floor(dc); float dh=hash1f(di+rnd*31.); vec2 dp=fract(dc)-.5-(vec2(hash1f(di+7.),hash1f(di+13.))-.5)*.5;
    float dr=.09+.13*dh, dd=1.-smoothstep(dr*.6,dr,length(dp)); dd*=step(.72,dh)*(1.-back);
    hgt+=dd*sqrt(max(1.-dot(dp,dp)/(dr*dr),0.))*.02;
    rough=mix(.62-.2*uStyle.w,.06,dd); alb*=1.-dd*.12;
    sss=alb*vec3(1.25,1.,1.05)*(1.2-vein*.5);
    ao=mix(.5,1.,smoothstep(0.,.4,u));
  } else if(k<2.5){
    float vn=ln((u*1.2-abs(v)*.5)*9.+n1.r*.7,.05), mid=1.-smoothstep(.02,.07,abs(v));
    alb=mix(uP[9],uP[9]*vec3(1.5,1.35,.8),smoothstep(.2,1.,u+n1.r*.4)); alb*=.62+.6*n3.b+.3*(n2.r-.5);
    alb=mix(alb,alb*vec3(1.55,1.5,1.1),max(vn*.5,mid*.8)); alb*=1.+tint*1.6;
    alb=mix(alb,vec3(.16,.09,.03),smoothstep(.62,.8,n2.r)*.45*smoothstep(.5,1.,abs(v)+u*.3));
    alb*=mix(.4,1.,smoothstep(0.,.35,u));
    if(back>.5) alb=mix(alb,vec3(dot(alb,vec3(.33)))*vec3(1.,1.1,.85),.35)*1.05;
    hgt=(max(vn,mid))*-.008+n2.r*.006; rough=.5; sss=alb*vec3(1.1,1.35,.5)*1.1; ao=mix(.45,1.,smoothstep(0.,.4,u));
  } else if(k<3.5){
    float a=v*6.2831, rib=.5+.5*sin(a*15.+n1.r*7.+u*4.);
    vec4 m=texture2D(uNoise,vec2(v*6.,u*1.6));
    alb=mix(uP[6]*.34,uP[6],smoothstep(.2,.95,u)); alb*=.65+.5*rib*m.r+.3*m.b;
    alb=mix(alb,uP[6]*vec3(.4,.12,.3),(1.-smoothstep(.02,.16,m.g))*.6);
    hgt=rib*.03*(.4+u)+m.r*.03+m.b*.01; rough=.13+.18*m.r; sss=alb*.6; ao=mix(.34,1.,smoothstep(.2,1.,u)); emis=uP[6]*.05*(.4+m.r)*smoothstep(.0,.5,vX.x)*(.3+.7*u);
  } else if(k<4.5){
    alb=mix(vec3(.30,.17,.09),vec3(.93,.87,.70),smoothstep(.0,.38,u)); alb=mix(alb,vec3(.98,.96,.88),smoothstep(.6,1.,u));
    alb*=.84+.24*texture2D(uNoise,vec2(v*3.,u*.5+rnd)).b; alb=mix(alb,uP[6]*.6,smoothstep(.2,.0,u)*.7);
    hgt=texture2D(uNoise,vec2(v*2.,u*.3+rnd)).b*.006; rough=.2; sss=alb*.25; ao=mix(.35,1.,smoothstep(0.,.3,u));
  } else if(k<5.5){
    alb=mix(uP[7]*.55,uP[7],smoothstep(0.,.5,u)); alb=mix(alb,mix(uP[7],vec3(1.),.35),smoothstep(.6,1.,u)); rough=.38; sss=alb;
    ao=mix(.4,1.,smoothstep(0.,.3,u));
  } else if(k<6.5){
    alb=uP[8]*(.65+.7*texture2D(uNoise,vec2(v*4.,u*3.)).a); hgt=texture2D(uNoise,vec2(v*6.,u*4.)).a*.014; rough=.85; sss=alb*.6;
  } else if(k<7.5){
    alb=mix(uP[8]*.35,uP[8],u)*(.7+.6*rnd); rough=.16; sss=alb*1.3; hgt=n2.r*.005; ao=mix(.3,1.,u);
  } else if(k<8.5){
    alb=mix(vec3(.55,.30,.06),vec3(.95,.76,.32),u); metal=.45; rough=.2+.2*n2.r; hgt=ln(u*26.,.12)*.006;
  } else if(k<9.5){
    alb=mix(uP[1],uP[2],u)*(.8+.4*n2.r); rough=.4; sss=alb*.6;
  } else if(k>11.5){
    float a=v*6.28318; float rb=.5+.5*sin(a*10.+n1.r*3.); vec4 m=texture2D(uNoise,vec2(v*4.,u*.8));
    alb=uP[9]*(.45+.5*m.r+.35*rb); alb=mix(alb,mix(uP[0],uP[9],.35)*.8,smoothstep(.55,.0,u+(m.r-.5)*.5)*.55); hgt=rb*.035+m.r*.02; rough=.5; sss=alb*.35; ao=mix(1.,.6,smoothstep(.0,.25,u)*smoothstep(.5,.2,u));
  } else if(k>10.5){
    vec4 m=texture2D(uNoise,vec2(v*3.,u*1.1)); alb=uP[7]*(.35+.9*m.r); alb=mix(alb,uP[7]*.22,(1.-smoothstep(.03,.2,texture2D(uNoise,vec2(v*1.,u*.45)).g))*.7);
    hgt=m.r*.03; rough=.13; sss=alb*.9; emis=uP[7]*uGlowK*(.15+1.3*pow(m.r,2.))*(.4+.8*u);
  } else {
    alb=mix(uP[10]*.55,uP[10]*1.25,n3.b)*(.7+.5*n1.r); alb=mix(alb,vec3(.09,.14,.04),smoothstep(.5,.75,n1.r)*.5);
    hgt=n3.b*.04+n2.r*.015; rough=.68; sss=vec3(0.); ao=mix(.5,1.,u);
  }
`;
const HASHF = `float hash1f(vec2 p){ p=fract(p*vec2(.1031,.1030)); p+=dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x); }`;

export interface Palette { p: string[]; style: [number, number, number, number] }

export function bendMaterial(pal: Palette, mode: "HERO" | "HEAD" | "ROSETTE" | "SPRIG", uniforms: Record<string, THREE.IUniform> = {}) {
  const u = {
    uP: { value: pal.p.map((c) => new THREE.Color(c)) },
    uStyle: { value: new THREE.Vector4(...pal.style) },
    uGlowK: { value: 0 }, uDrape: { value: 0 },
    ...uniforms,
  };
  const o: PatchOpts = {
    key: "bend_" + mode, uniforms: u, defines: { [mode]: 1 },
    vPars: BEND_PARS, vMain: BEND_MAIN, fPars: HASHF + BEND_FPARS, fMain: BEND_FRAG,
  };
  const mat = patch(new THREE.MeshStandardMaterial({ side: mode === "ROSETTE" ? THREE.DoubleSide : THREE.FrontSide }), o);
  const depth = depthFor(o);
  return { mat, depth, u };
}
export { G };
