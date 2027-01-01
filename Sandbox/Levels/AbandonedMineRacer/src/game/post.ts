// HDR pipeline: occlusion, volumetric fog, forward-motion blur, film tone curve, FXAA. Deliberately no bloom.
import * as THREE from 'three';

const VS = 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }';
const COMMON = /* glsl */ `
varying vec2 vUv; uniform sampler2D tDepth; uniform vec2 uNF; uniform vec2 uTan; uniform float uTime;
float lin(float d){ float z=d*2.-1.; return 2.*uNF.x*uNF.y/(uNF.y+uNF.x-z*(uNF.y-uNF.x)); }
vec3 vpos(vec2 uv){ float z=lin(texture2D(tDepth,uv).r); return vec3((uv*2.-1.)*uTan*z,-z); }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
`;

export class Post {
  rt!: THREE.WebGLRenderTarget; half!: THREE.WebGLRenderTarget; aoT!: THREE.WebGLRenderTarget; hdr!: THREE.WebGLRenderTarget; ldr!: THREE.WebGLRenderTarget;
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private scene = new THREE.Scene();
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  ao: THREE.ShaderMaterial; fog: THREE.ShaderMaterial; comb: THREE.ShaderMaterial; blur: THREE.ShaderMaterial; fxaa: THREE.ShaderMaterial;
  useAO = true;
  samples = 0;
  private common = { uNF: { value: new THREE.Vector2(0.1, 600) }, uTan: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 }, tDepth: { value: null as THREE.Texture | null } };

  constructor(samples: number) {
    this.samples = samples;
    this.scene.add(this.quad);
    this.quad.frustumCulled = false;
    const mk = (fs: string, u: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: COMMON + fs, uniforms: { ...this.common, ...u }, depthTest: false, depthWrite: false });
    this.ao = mk(/* glsl */ `
uniform vec2 uRes;
void main(){
  vec3 p=vpos(vUv); if(-p.z>90.){ gl_FragColor=vec4(1.); return; }
  vec2 e=1./uRes;
  vec3 r=vpos(vUv+vec2(e.x,0.))-p, l=p-vpos(vUv-vec2(e.x,0.)), u=vpos(vUv+vec2(0.,e.y))-p, d=p-vpos(vUv-vec2(0.,e.y));
  vec3 n=normalize(cross(abs(r.z)<abs(l.z)?r:l, abs(u.z)<abs(d.z)?u:d));
  float a=ign(gl_FragCoord.xy)*6.283, occ=0., R=1.3;
  for(int i=0;i<10;i++){
    float q=(float(i)+.6)/10.; float th=a+float(i)*2.4; float rad=R*q/max(-p.z,.5);
    vec2 uv=vUv+vec2(cos(th),sin(th))*rad*.5/uTan;
    vec3 s=vpos(uv)-p; float dl=length(s);
    occ+=max(0.,dot(n,s)/(dl+.001)-.12)*smoothstep(R*1.8,R*.3,dl);
  }
  gl_FragColor=vec4(clamp(1.-occ*.21,0.,1.));
}`, { uRes: { value: new THREE.Vector2(1, 1) } });
    this.fog = mk(/* glsl */ `
uniform mat4 uCamW; uniform vec3 uFog; uniform float uDen; uniform float uFloor; uniform float uSky; uniform vec3 uEm;
float h3(vec3 p){ p=fract(p*.3183099+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float n3(vec3 x){ vec3 i=floor(x),f=fract(x); f=f*f*(3.-2.*f);
  return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }
void main(){
  float dz=texture2D(tDepth,vUv).r; vec3 vp=vpos(vUv); bool sky=dz>=.99999;
  float L=min(length(vp),sky?60.:220.); vec3 dir=normalize((uCamW*vec4(normalize(vp),0.)).xyz), o=uCamW[3].xyz;
  float T=1.; vec3 S=vec3(0.); float j=ign(gl_FragCoord.xy);
  const int N=12; float prev=0.;
  for(int i=0;i<N;i++){
    float q=(float(i)+j)/float(N); float t=L*q*q; float dt=t-prev; prev=t;
    vec3 p=o+dir*t; float hgt=p.y-uFloor;
    float n=n3(p*vec3(.11,.2,.11)+vec3(uTime*.12,-uTime*.03,uTime*.07));
    float low=exp(-max(hgt,0.)*.5);
    float d=uDen*(.35+1.1*n*n+1.8*low*smoothstep(.35,.75,n));
    float a=exp(-d*dt); S+=T*(1.-a)*(uFog+uEm*.35)*(1.+.5*low); T*=a;
  }
  float a=exp(-uDen*(L-prev)); S+=T*(1.-a)*uFog; T*=a;
  gl_FragColor=vec4(S,T);
}`, { uCamW: { value: new THREE.Matrix4() }, uFog: { value: new THREE.Color() }, uDen: { value: 0.008 }, uFloor: { value: 0 }, uSky: { value: 0 }, uEm: { value: new THREE.Color() } });
    this.comb = mk(/* glsl */ `
uniform sampler2D tCol; uniform sampler2D tAO; uniform sampler2D tFog; uniform vec2 uHalf; uniform float uAO;
void main(){
  vec4 c=texture2D(tCol,vUv); float z=lin(texture2D(tDepth,vUv).r);
  float ao=0., w=0.; vec4 fg=vec4(0.); 
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++){ vec2 uv=vUv+vec2(float(x),float(y))*uHalf*1.1; float zz=lin(texture2D(tDepth,uv).r); float k=1./(.04+abs(zz-z)/max(z*.06,.1)); ao+=texture2D(tAO,uv).r*k; fg+=texture2D(tFog,uv)*k; w+=k; }
  ao=mix(1.,ao/w,uAO); fg/=w;
  float lum=dot(c.rgb,vec3(.3,.6,.1)); ao=mix(ao,1.,smoothstep(.5,3.,lum));
  gl_FragColor=vec4(c.rgb*ao*fg.a+fg.rgb,1.);
}`, { tCol: { value: null }, tAO: { value: null }, tFog: { value: null }, uHalf: { value: new THREE.Vector2() }, uAO: { value: 1 } });
    // Blur comes only from forward travel: each pixel is displaced along the line to the screen centre by how far the camera
    // moved along its own view axis. Camera rotation never enters the formula, so turning cannot blur anything.
    this.blur = mk(/* glsl */ `
uniform sampler2D tCol; uniform float uFwd; uniform mat4 uCar; uniform vec4 uKeep[6]; uniform float uExp; uniform float uAsp; uniform vec3 uTint; uniform float uHurt;
bool sharp(vec3 p){ vec3 q=(uCar*vec4(p,1.)).xyz; if(abs(q.x)<1.55&&q.y>-.5&&q.y<2.5&&abs(q.z)<2.75) return true;
  for(int i=0;i<6;i++) if(uKeep[i].w>0.&&distance(p,uKeep[i].xyz)<uKeep[i].w) return true; return false; }
vec3 film(vec3 x){ x*=.72; return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
float h(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
void main(){
  vec2 nd=vUv*2.-1.; float rad=length(nd*vec2(1.,1./uAsp)*vec2(1.,1.)); vec3 p=vpos(vUv);
  vec3 c=texture2D(tCol,vUv).rgb;
  float edge=smoothstep(.34,1.,rad)*smoothstep(70.,18.,-p.z);
  if(uFwd>.01 && edge>.01 && !sharp(p)){
    vec2 dv=nd*(uFwd/(-p.z+uFwd))*edge*.5; float L=length(dv); if(L>.11) dv*=.11/L;
    if(L>.0012){ float j=ign(gl_FragCoord.xy)-.5; vec3 s=c; float w=1.;
      for(int i=1;i<=9;i++){ vec2 uv=vUv-dv*((float(i)+j)/9.); vec3 q=vpos(uv); if(sharp(q)) continue; s+=min(texture2D(tCol,uv).rgb,vec3(6.)); w+=1.; }
      c=s/w; }
  }
  c*=uExp; c*=uTint;
  c=film(c); float l=dot(c,vec3(.299,.587,.114)); c=mix(vec3(l),c,.97); c=mix(c,c*vec3(.94,.99,1.05),smoothstep(.4,0.,l));
  c=pow(c,vec3(1./2.2));
  float vg=1.-.34*smoothstep(.55,1.35,length(nd)); c*=vg; c=mix(c,vec3(.5,.03,.01),uHurt*smoothstep(.5,1.4,length(nd)));
  c+=(h(gl_FragCoord.xy+fract(uTime)*91.)-.5)*.022;
  gl_FragColor=vec4(c,1.);
}`, { tCol: { value: null }, uFwd: { value: 0 }, uCar: { value: new THREE.Matrix4() }, uKeep: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) }, uExp: { value: 1 }, uAsp: { value: 1.7 }, uTint: { value: new THREE.Color(1, 1, 1) }, uHurt: { value: 0 } });
    this.fxaa = mk(/* glsl */ `
uniform sampler2D tCol; uniform vec2 uPx;
float L(vec2 o){ return dot(texture2D(tCol,vUv+o*uPx).rgb,vec3(.299,.587,.114)); }
void main(){
  vec3 m=texture2D(tCol,vUv).rgb; float lm=dot(m,vec3(.299,.587,.114)), a=L(vec2(-1,-1)), b=L(vec2(1,-1)), c=L(vec2(-1,1)), d=L(vec2(1,1));
  float mn=min(lm,min(min(a,b),min(c,d))), mx=max(lm,max(max(a,b),max(c,d)));
  if(mx-mn<max(.03,mx*.1)){ gl_FragColor=vec4(m,1.); return; }
  vec2 dr=vec2(-((a+b)-(c+d)),(a+c)-(b+d)); float r=max((a+b+c+d)*.03,.008), k=1./(min(abs(dr.x),abs(dr.y))+r); dr=clamp(dr*k,-7.,7.)*uPx;
  vec3 A=.5*(texture2D(tCol,vUv-dr/6.).rgb+texture2D(tCol,vUv+dr/6.).rgb), B=A*.5+.25*(texture2D(tCol,vUv-dr*.5).rgb+texture2D(tCol,vUv+dr*.5).rgb);
  float lb=dot(B,vec3(.299,.587,.114)); gl_FragColor=vec4(lb<mn||lb>mx?A:B,1.);
}`, { tCol: { value: null }, uPx: { value: new THREE.Vector2() } });
  }

  size(w: number, h: number) {
    for (const t of [this.rt, this.half, this.aoT, this.hdr, this.ldr]) t?.dispose();
    const o = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    this.rt = new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: true, samples: this.samples });
    this.rt.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    this.half = new THREE.WebGLRenderTarget(hw, hh, o);
    this.aoT = new THREE.WebGLRenderTarget(hw, hh, { ...o, type: THREE.UnsignedByteType });
    this.hdr = new THREE.WebGLRenderTarget(w, h, o);
    this.ldr = new THREE.WebGLRenderTarget(w, h, { ...o, type: THREE.UnsignedByteType });
    (this.ao.uniforms.uRes.value as THREE.Vector2).set(hw, hh);
    (this.comb.uniforms.uHalf.value as THREE.Vector2).set(1 / hw, 1 / hh);
    (this.fxaa.uniforms.uPx.value as THREE.Vector2).set(1 / w, 1 / h);
    this.blur.uniforms.uAsp.value = w / h;
  }

  private pass(r: THREE.WebGLRenderer, m: THREE.ShaderMaterial, t: THREE.WebGLRenderTarget | null) { this.quad.material = m; r.setRenderTarget(t); r.render(this.scene, this.cam); }

  render(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, time: number) {
    const u = this.common;
    u.uNF.value.set(cam.near, cam.far); u.uTime.value = time; u.tDepth.value = this.rt.depthTexture;
    const t = Math.tan((cam.fov * Math.PI) / 360); u.uTan.value.set(t * cam.aspect, t);
    r.setRenderTarget(this.rt); r.render(scene, cam);
    (this.fog.uniforms.uCamW.value as THREE.Matrix4).copy(cam.matrixWorld);
    if (this.useAO) this.pass(r, this.ao, this.aoT);
    this.pass(r, this.fog, this.half);
    this.comb.uniforms.tCol.value = this.rt.texture; this.comb.uniforms.tAO.value = this.aoT.texture; this.comb.uniforms.tFog.value = this.half.texture; this.comb.uniforms.uAO.value = this.useAO ? 1 : 0;
    this.pass(r, this.comb, this.hdr);
    this.blur.uniforms.tCol.value = this.hdr.texture;
    this.pass(r, this.blur, this.ldr);
    this.fxaa.uniforms.tCol.value = this.ldr.texture;
    this.pass(r, this.fxaa, null);
  }
}
