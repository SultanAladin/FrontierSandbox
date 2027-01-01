import * as THREE from "three";
import { G } from "./materials";

const VS = "varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }";
const pass = (fs: string, uniforms: Record<string, THREE.IUniform>, blend = false) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: "varying vec2 vUv;\n" + fs, uniforms, depthTest: false, depthWrite: false, blending: blend ? THREE.AdditiveBlending : THREE.NoBlending, transparent: blend });

/** HDR pipeline: MSAA scene, ray-marched light shafts, bloom, motion blur, film grade. */
export class Post {
  rt!: THREE.WebGLRenderTarget; private vol!: THREE.WebGLRenderTarget; private vol2!: THREE.WebGLRenderTarget; private mips: THREE.WebGLRenderTarget[] = []; private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); private sc = new THREE.Scene();
  private mVol; private mBlur; private mDown; private mUp; mOut; private prev = new THREE.Matrix4(); private w = 0; private h = 0; samples = 4; shafts = true;
  constructor(private r: THREE.WebGLRenderer) {
    this.sc.add(this.quad); this.quad.frustumCulled = false;
    this.mVol = pass(/* glsl */ `
      #include <packing>
      uniform sampler2D tDepth,tShadow,uNoise; uniform mat4 uInvPV,uSM; uniform vec3 uCam,uSunDir,uSunCol; uniform float uTime,uDen; uniform vec2 uRes;
      void main(){ float z=texture2D(tDepth,vUv).r; vec4 p=uInvPV*vec4(vUv*2.-1.,z*2.-1.,1.); vec3 wp=p.xyz/p.w; vec3 d=wp-uCam; float L=min(length(d),72.); d=normalize(d);
        float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+uTime*7.); const int N=22; float st=L/float(N); float a=0.,tr=1.; float mu=dot(d,uSunDir); float g=.72; float ph=.10+(1.-g*g)/pow(1.+g*g-2.*g*mu,1.5)*.16;
        for(int i=0;i<N;i++){ float t=(float(i)+j)*st; vec3 q=uCam+d*t; vec4 s=uSM*vec4(q,1.); s.xyz/=s.w; float lit=1.; if(s.x>0.&&s.x<1.&&s.y>0.&&s.y<1.&&s.z<1.) lit=step(s.z-.0015,unpackRGBAToDepth(texture2D(tShadow,s.xy)));
          float n=texture2D(uNoise,q.xz*.017+vec2(uTime*.006,q.y*.03)).r; float den=uDen*(.35+1.5*smoothstep(.35,.7,n))*exp(-max(q.y-uCam.y+1.,0.)*.055); a+=tr*lit*den*st; tr*=exp(-den*st*.6); }
        gl_FragColor=vec4(uSunCol*a*ph,1.-tr); }`, { tDepth: { value: null }, tShadow: { value: null }, uInvPV: { value: new THREE.Matrix4() }, uSM: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Vector3() }, uSunDir: G.uSunDir, uSunCol: G.uSunCol, uNoise: G.uNoise, uTime: G.uTime, uDen: { value: 0.05 }, uRes: { value: new THREE.Vector2() } });
    this.mBlur = pass(`uniform sampler2D t; uniform vec2 px; void main(){ vec4 c=vec4(0.); float w=0.; for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){ float k=exp(-float(x*x+y*y)*.28); c+=texture2D(t,vUv+vec2(float(x),float(y))*px*1.25)*k; w+=k; } gl_FragColor=c/w; }`, { t: { value: null }, px: { value: new THREE.Vector2() } });
    this.mDown = pass(`uniform sampler2D t; uniform vec2 px; uniform float first; void main(){ vec3 c=texture2D(t,vUv).rgb*.25; for(int i=0;i<4;i++){ vec2 o=vec2(float(i&1)*2.-1.,float(i>>1)*2.-1.); c+=texture2D(t,vUv+o*px).rgb*.1875; } if(first>.5){ c=min(c,vec3(24.)); float l=max(c.r,max(c.g,c.b)); c*=smoothstep(.95,2.6,l); } gl_FragColor=vec4(c,1.); }`, { t: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } });
    this.mUp = pass(`uniform sampler2D t; uniform vec2 px; uniform float k; void main(){ vec3 c=texture2D(t,vUv).rgb*4.; c+=2.*(texture2D(t,vUv+vec2(px.x,0.)).rgb+texture2D(t,vUv-vec2(px.x,0.)).rgb+texture2D(t,vUv+vec2(0.,px.y)).rgb+texture2D(t,vUv-vec2(0.,px.y)).rgb); c+=texture2D(t,vUv+px).rgb+texture2D(t,vUv-px).rgb+texture2D(t,vUv+vec2(px.x,-px.y)).rgb+texture2D(t,vUv+vec2(-px.x,px.y)).rgb; gl_FragColor=vec4(c/16.*k,1.); }`, { t: { value: null }, px: { value: new THREE.Vector2() }, k: { value: 1 } }, true);
    this.mOut = pass(/* glsl */ `
      uniform sampler2D t,tV,tB,tDepth; uniform mat4 uInvPV,uPrevPV; uniform float uTime,uBio,uFade,uBlur,uHurt,uNear; uniform vec2 uRes;
      vec3 aces(vec3 v){ v=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777)*v; vec3 a=v*(v+.0245786)-.000090537, b=v*(.983729*v+.432951)+.238081; return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*(a/b),0.,1.); }
      void main(){ float z=texture2D(tDepth,vUv).r; vec4 p=uInvPV*vec4(vUv*2.-1.,z*2.-1.,1.); p/=p.w; vec4 q=uPrevPV*p; vec2 v=(vUv-(q.xy/q.w*.5+.5))*uBlur; float lin=distance(p.xyz,cameraPosition); v*=smoothstep(uNear,uNear+5.,lin); float m=length(v); v*=min(1.,.022/max(m,1e-5));
        vec3 c=vec3(0.); float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); if(m>.0006){ for(int i=0;i<7;i++) c+=texture2D(t,vUv-v*((float(i)+j)/7.-.5)).rgb; c/=7.; } else c=texture2D(t,vUv).rgb;
        vec2 e=vUv-.5; float r2=dot(e,e); vec4 vol=texture2D(tV,vUv); c=c*(1.-vol.a*.35)+vol.rgb; c+=texture2D(tB,vUv).rgb*.075;
        c*=mix(1.55,1.25,uBio); c=mix(c,c*vec3(1.15,.8,.75),uHurt*.5); float l=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(l),c,mix(1.13,1.08,uBio)); c*=mix(mix(vec3(.90,1.03,1.05),vec3(1.05,1.0,.93),smoothstep(.05,.9,l)),mix(vec3(.95,.99,1.06),vec3(1.05,1.,.94),smoothstep(.05,.8,l)),uBio);
        c=aces(c); c*=1.-smoothstep(.12,.62,r2)*(.55+.35*uHurt); c=pow(max(c,0.),vec3(1./2.2)); float g=fract(sin(dot(gl_FragCoord.xy+fract(uTime)*91.,vec2(12.9898,78.233)))*43758.5453); c+=(g-.5)*.022; gl_FragColor=vec4(c*uFade,1.); }`, { t: { value: null }, tV: { value: null }, tB: { value: null }, tDepth: { value: null }, uInvPV: { value: new THREE.Matrix4() }, uPrevPV: { value: new THREE.Matrix4() }, uTime: G.uTime, uBio: { value: 0 }, uFade: { value: 1 }, uBlur: { value: 0.5 }, uHurt: { value: 0 }, uNear: { value: 9 }, uRes: { value: new THREE.Vector2() } });
  }
  resize(w: number, h: number) {
    w = Math.max(16, Math.round(w)); h = Math.max(16, Math.round(h)); if (w === this.w && h === this.h && this.rt.samples === this.samples) return; this.w = w; this.h = h; this.rt?.dispose(); this.rt?.depthTexture?.dispose(); this.vol?.dispose(); this.vol2?.dispose(); this.mips.forEach((m) => m.dispose());
    const o = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false }; this.rt = new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: true, samples: this.samples }); this.rt.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); const v = [Math.ceil(w / 3), Math.ceil(h / 3)]; this.vol = new THREE.WebGLRenderTarget(v[0], v[1], o); this.vol2 = new THREE.WebGLRenderTarget(v[0], v[1], o); this.mips = []; for (let i = 0, a = w >> 1, b = h >> 1; i < 6 && a > 6 && b > 6; i++, a >>= 1, b >>= 1) this.mips.push(new THREE.WebGLRenderTarget(a, b, o));
  }
  private go(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) { this.quad.material = m; this.r.setRenderTarget(to); this.r.render(this.sc, this.cam); }
  render(scene: THREE.Scene, cam: THREE.PerspectiveCamera, sun: THREE.DirectionalLight, biome: number) {
    const r = this.r; r.autoClear = true; r.setRenderTarget(this.rt); r.render(scene, cam); r.autoClear = false; const pv = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), inv = pv.clone().invert(); const dt = this.rt.depthTexture;
    const V = this.mVol.uniforms; if (this.shafts && sun.shadow.map) { V.tDepth.value = dt; V.tShadow.value = sun.shadow.map.texture; V.uInvPV.value.copy(inv); V.uSM.value.copy(sun.shadow.matrix); V.uCam.value.copy(cam.position); V.uDen.value = 0.024 * (1 - biome) + 0.011 * biome; this.go(this.mVol, this.vol); this.mBlur.uniforms.t.value = this.vol.texture; this.mBlur.uniforms.px.value.set(1 / this.vol.width, 1 / this.vol.height); this.go(this.mBlur, this.vol2); } else { r.setRenderTarget(this.vol2); r.clear(); }
    let src: THREE.WebGLRenderTarget = this.rt; const D = this.mDown.uniforms; this.mips.forEach((m, i) => { D.t.value = src.texture; D.px.value.set(1 / src.width, 1 / src.height); D.first.value = i === 0 ? 1 : 0; this.go(this.mDown, m); src = m; }); const U = this.mUp.uniforms; for (let i = this.mips.length - 1; i > 0; i--) { U.t.value = this.mips[i].texture; U.px.value.set(1 / this.mips[i].width, 1 / this.mips[i].height); this.go(this.mUp, this.mips[i - 1]); }
    const O = this.mOut.uniforms; O.t.value = this.rt.texture; O.tV.value = this.vol2.texture; O.tB.value = this.mips[0].texture; O.tDepth.value = dt; O.uInvPV.value.copy(inv); O.uPrevPV.value.copy(this.prev); O.uBio.value = biome; this.go(this.mOut, null); this.prev.copy(pv);
  }
}
