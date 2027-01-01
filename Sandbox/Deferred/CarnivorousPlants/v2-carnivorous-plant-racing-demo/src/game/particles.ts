import * as THREE from "three";
import { FOG_GLSL, G } from "./materials";
import { World } from "./world";
import { V3, Vec3 } from "./util";

const MAX = 1100;
interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; s: number; gs: number; life: number; max: number; kind: number; r: number; c: [number, number, number]; a: number }

/** Dust, mud, sap and petal scraps. */
export class Particles {
  mesh: THREE.Mesh; pollen: THREE.Points; private list: P[] = []; private A: THREE.InstancedBufferAttribute; private B: THREE.InstancedBufferAttribute; private geo: THREE.InstancedBufferGeometry; private ci = 0;
  constructor(private world: World) {
    const g = (this.geo = new THREE.InstancedBufferGeometry()); g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.A = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); this.B = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); g.setAttribute("aA", this.A); g.setAttribute("aB", this.B); g.instanceCount = 0;
    const m = new THREE.ShaderMaterial({
      uniforms: { ...G }, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `attribute vec4 aA,aB; varying vec4 vB; varying vec2 vQ; varying vec3 vWP; varying float vK;
        void main(){ vB=aB; vK=floor(aA.w/16.); float s=aA.w-vK*16.; float rot=aB.w*9.; vQ=position.xy; vec2 q=mat2(cos(rot),sin(rot),-sin(rot),cos(rot))*position.xy; vec4 mv=viewMatrix*vec4(aA.xyz,1.); mv.xy+=q*s; vWP=aA.xyz; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `uniform sampler2D uNoise; uniform vec3 uSunCol; varying vec4 vB; varying vec2 vQ; varying vec3 vWP; varying float vK; ${FOG_GLSL}
        void main(){ float r=length(vQ); if(r>1.) discard; vec3 c; float a; float id=floor(vB.w*7.); vec3 rgb=floor(vB.rgb); vec3 col=fract(vB.rgb);
          if(vK<.5){ vec4 n=texture2D(uNoise,vQ*.22+vB.w*3.1), n2=texture2D(uNoise,vQ*.55-vB.w); float d=smoothstep(1.,.15,r+(n.r-.5)*.9+(n2.r-.5)*.35); a=d*rgb.r/100.*.62; vec3 V=normalize(vWP-cameraPosition); c=col*(.32+.75*n.r+.45*vQ.y*.5)*(uSunCol*1.5+pow(max(dot(V,uSunDir),0.),4.)*3.*uSunCol); }
          else if(vK<1.5){ float z=sqrt(1.-r*r); vec3 N=vec3(vQ,z); vec3 L=normalize((viewMatrix*vec4(uSunDir,0.)).xyz); c=col*(.25+.9*max(dot(N,L),0.))+pow(max(dot(N,normalize(L+vec3(0,0,1))),0.),60.)*.7; a=smoothstep(1.,.9,r)*rgb.r/100.; }
          else { float w=abs(vQ.y)-(1.-pow(abs(vQ.x),1.6))*.55; if(w>0.) discard; c=col*(.6+.5*vQ.x)*1.4; a=rgb.r/100.; }
          gl_FragColor=vec4(applyFog(c,vWP)*a,a); }`,
    });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 10;
    const pg = new THREE.BufferGeometry(), n = 1400, a = new Float32Array(n * 3); for (let i = 0; i < a.length; i++) a[i] = Math.random(); pg.setAttribute("position", new THREE.BufferAttribute(a, 3));
    this.pollen = new THREE.Points(pg, new THREE.ShaderMaterial({
      uniforms: { ...G, uPx: { value: 1000 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `uniform float uTime,uPx; varying float vA; void main(){ vec3 b=vec3(46.,16.,46.); vec3 p=position*b; float s=fract(position.x*91.7+position.z*37.); p+=vec3(uTime*(.5+s*.7)+sin(uTime*.6+s*40.)*.5,sin(uTime*.45+s*60.)*.7+uTime*.06*(s-.4),uTime*.36+cos(uTime*.5+s*30.)*.5); p=mod(p-cameraPosition+b*.5,b)-b*.5+cameraPosition;
        vec4 mv=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; float d=-mv.z; gl_PointSize=clamp(uPx*(.008+.016*s*s)/max(d,.5),1.,9.); vA=smoothstep(.8,2.5,d)*smoothstep(24.,12.,d)*(.35+.65*s); }`,
      fragmentShader: `uniform vec3 uSunCol; varying float vA; void main(){ float r=length(gl_PointCoord-.5)*2.; float a=smoothstep(1.,.0,r); gl_FragColor=vec4(uSunCol*vec3(1.,.95,.62)*a*a*vA*.9,1.); }`,
    }));
    this.pollen.frustumCulled = false; this.pollen.renderOrder = 11;
  }
  private add(p: P) { if (this.list.length < MAX) this.list.push(p); else { this.list[this.ci] = p; this.ci = (this.ci + 1) % MAX; } }
  dust(p: Vec3, size: number, spread: number, vel?: Vec3, k = 1) {
    const b = this.world.biome(p.x, p.z), R = Math.random, wet = b < 0.25, c: [number, number, number] = wet ? [0.16, 0.12, 0.085] : [0.5, 0.33, 0.21];
    this.add({ x: p.x + (R() - 0.5) * spread, y: p.y + R() * 0.25, z: p.z + (R() - 0.5) * spread, vx: (R() - 0.5) * spread * 1.6 + (vel ? vel.x : 0), vy: 0.5 + R() * spread * 0.8, vz: (R() - 0.5) * spread * 1.6 + (vel ? vel.z : 0), s: size * (0.35 + R() * 0.4), gs: size * (wet ? 0.55 : 1.1), life: 0, max: (wet ? 0.8 : 1.5) + R() * 1.1, kind: 0, r: R(), c, a: (wet ? 0.35 : 0.5) * k });
  }
  mud(p: Vec3, vel: Vec3) { const R = Math.random; this.add({ x: p.x, y: p.y + 0.1, z: p.z, vx: vel.x + (R() - 0.5) * 2, vy: 1.5 + R() * 3.4, vz: vel.z + (R() - 0.5) * 2, s: 0.02 + R() * 0.05, gs: 0, life: 0, max: 1, kind: 1, r: R(), c: [0.07, 0.045, 0.03], a: 0.95 }); }
  goo(p: Vec3, n: number, type: 0 | 1 | 2) {
    const R = Math.random, c = ([[0.2, 0.25, 0.24], [0.1, 0.36, 0.13], [0.6, 0.32, 0.04]] as [number, number, number][])[type];
    for (let i = 0; i < n; i++) this.add({ x: p.x + (R() - 0.5), y: p.y + R() * 0.6, z: p.z + (R() - 0.5), vx: (R() - 0.5) * 8, vy: 1 + R() * 5, vz: (R() - 0.5) * 8, s: 0.018 + R() * R() * 0.055, gs: 0, life: 0, max: 0.9 + R() * 0.7, kind: 1, r: R(), c, a: 0.7 });
  }
  leaf(p: Vec3, c: [number, number, number]) { const R = Math.random; this.add({ x: p.x, y: p.y, z: p.z, vx: (R() - 0.5) * 5, vy: 1 + R() * 3, vz: (R() - 0.5) * 5, s: 0.07 + R() * 0.12, gs: 0, life: 0, max: 2.4, kind: 2, r: R(), c, a: 1 }); }
  update(dt: number) {
    const L = this.list; let n = 0;
    for (let i = L.length - 1; i >= 0; i--) if ((L[i].life += dt) > L[i].max) { L[i] = L[L.length - 1]; L.pop(); }
    this.ci = 0;
    for (const p of L) {
      if (p.kind === 0) { const d = 1 - 1.5 * dt; p.vx = p.vx * d + 0.8 * dt; p.vy *= d; p.vz = p.vz * d + 0.5 * dt; p.s += p.gs * dt * (1.2 - p.life / p.max); }
      else if (p.kind === 1) p.vy -= 13 * dt; else { p.vy += (-1.2 - p.vy) * 2 * dt; p.vx *= 1 - dt; p.vz *= 1 - dt; p.r += dt * 0.3; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; if (p.kind && p.y < this.world.baseHeight(p.x, p.z)) p.life = p.max;
      const t = p.life / p.max, a = p.kind === 0 ? p.a * Math.min(1, t * 9) * (1 - t) ** 1.3 : p.a * Math.min(1, (1 - t) * 4), q = (v: number) => Math.min(0.98, Math.max(0.01, v));
      this.A.setXYZW(n, p.x, p.y, p.z, Math.min(15.5, p.s) + p.kind * 16); this.B.setXYZW(n, Math.round(a * 100) + q(p.c[0]), q(p.c[1]), q(p.c[2]), p.r); n++;
    }
    this.geo.instanceCount = n; this.A.needsUpdate = this.B.needsUpdate = true;
  }
  at = new V3();
}
