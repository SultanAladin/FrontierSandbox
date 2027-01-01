import * as THREE from "three";
import { Cascade, N_GPU, PATCH, CHOP, RN, RCELL, WakeSim } from "./waves";
import { COMMON, SHADOW, GUST, FSQ_VERT } from "./shaders";

const HEAD = /* glsl */ `
precision highp float;
precision highp sampler2D;
layout(location = 0) out highp vec4 o0;
layout(location = 1) out highp vec4 o1;
`;

const EVOLVE = HEAD + /* glsl */ `
uniform sampler2D uH0;
uniform float uTime, uL;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  const int N = ${N_GPU};
  vec2 n = vec2(p.x < N/2 ? p.x : p.x - N, p.y < N/2 ? p.y : p.y - N);
  vec2 k = n * 6.28318530718 / uL;
  float kl = length(k);
  vec4 h0 = texelFetch(uH0, p, 0);
  float w = sqrt(9.81*kl)*uTime;
  float c = cos(w), s = sin(w);
  vec2 a = h0.xy, b = vec2(h0.z, -h0.w);
  vec2 h = vec2(a.x*c + a.y*s + b.x*c - b.y*s, a.y*c - a.x*s + b.y*c + b.x*s);
  vec2 u = kl > 0.0 ? k/kl : vec2(0.0);
  vec2 ih = vec2(-h.y, h.x);
  vec2 Dx = u.x*ih, Dz = u.y*ih;
  vec2 Sx = k.x*ih, Sz = k.y*ih;
  float inv = kl > 0.0 ? 1.0/kl : 0.0;
  vec2 Jxx = -k.x*k.x*inv*h, Jzz = -k.y*k.y*inv*h, Jxz = -k.x*k.y*inv*h;
  o0 = vec4(Dx + vec2(-Dz.y, Dz.x), h + vec2(-Jxz.y, Jxz.x));
  o1 = vec4(Sx + vec2(-Sz.y, Sz.x), Jxx + vec2(-Jzz.y, Jzz.x));
}`;

const BUTTERFLY = HEAD + /* glsl */ `
uniform sampler2D uA, uB;
uniform int uNs, uDir;
vec2 cm(vec2 a, vec2 b){ return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x); }
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  const int N = ${N_GPU};
  int idx = uDir == 0 ? p.x : p.y;
  int base = (idx/(2*uNs))*uNs + (idx % uNs);
  ivec2 i0 = uDir == 0 ? ivec2(base, p.y) : ivec2(p.x, base);
  ivec2 i1 = uDir == 0 ? ivec2(base + N/2, p.y) : ivec2(p.x, base + N/2);
  float ang = 6.28318530718 * float(idx % (2*uNs)) / float(2*uNs);
  vec2 w = vec2(cos(ang), sin(ang));
  vec4 a0 = texelFetch(uA, i0, 0), a1 = texelFetch(uA, i1, 0);
  vec4 b0 = texelFetch(uB, i0, 0), b1 = texelFetch(uB, i1, 0);
  o0 = a0 + vec4(cm(w,a1.xy), cm(w,a1.zw));
  o1 = b0 + vec4(cm(w,b1.xy), cm(w,b1.zw));
}`;

const ASSEMBLE = HEAD + /* glsl */ `
uniform sampler2D uA, uB, uPrev;
uniform float uDt;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 a = texelFetch(uA, p, 0), b = texelFetch(uB, p, 0);
  float L = ${CHOP.toFixed(3)};
  float jxx = 1.0 + L*b.z, jzz = 1.0 + L*b.w, jxz = L*a.w;
  float J = jxx*jzz - jxz*jxz;
  float prev = texelFetch(uPrev, p, 0).a;
  float inj = clamp((0.66 - J)*1.8, 0.0, 1.0);
  float foam = max(prev*exp(-uDt*0.38), inj);
  o0 = vec4(L*a.x, a.z, L*a.y, foam);
  o1 = vec4(b.x, b.y, L*b.z, L*b.w);
}`;

export class GpuOcean {
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: THREE.Mesh;
  private evolve: THREE.ShaderMaterial;
  private fly: THREE.ShaderMaterial;
  private asm: THREE.ShaderMaterial;
  private h0: THREE.DataTexture[];
  private ping: THREE.WebGLRenderTarget[];
  private out: THREE.WebGLRenderTarget[][];
  private flip = 0;
  disp: THREE.Texture[] = [];
  deriv: THREE.Texture[] = [];

  constructor(private renderer: THREE.WebGLRenderer, cascades: Cascade[]) {
    const mk = (frag: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FSQ_VERT.replace("varying", "out"), fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
    this.evolve = mk(EVOLVE, { uH0: { value: null }, uTime: { value: 0 }, uL: { value: 1 } });
    this.fly = mk(BUTTERFLY, { uA: { value: null }, uB: { value: null }, uNs: { value: 1 }, uDir: { value: 0 } });
    this.asm = mk(ASSEMBLE, { uA: { value: null }, uB: { value: null }, uPrev: { value: null }, uDt: { value: 0 } });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.evolve);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.h0 = cascades.map((c) => {
      const t = new THREE.DataTexture(c.h0, N_GPU, N_GPU, THREE.RGBAFormat, THREE.FloatType);
      t.needsUpdate = true;
      return t;
    });
    const fp = () =>
      new THREE.WebGLRenderTarget(N_GPU, N_GPU, { count: 2, type: THREE.FloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.ping = [fp(), fp()];
    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.out = cascades.map(() =>
      [0, 1].map(() => {
        const rt = new THREE.WebGLRenderTarget(N_GPU, N_GPU, {
          count: 2, type: THREE.HalfFloatType, depthBuffer: false,
          wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
          minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
        });
        rt.textures.forEach((t) => {
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.minFilter = THREE.LinearMipmapLinearFilter;
          t.generateMipmaps = true;
          t.anisotropy = aniso;
        });
        return rt;
      }),
    );
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.cam);
  }

  update(time: number, dt: number) {
    this.flip ^= 1;
    for (let c = 0; c < PATCH.length; c++) {
      this.evolve.uniforms.uH0.value = this.h0[c];
      this.evolve.uniforms.uTime.value = time;
      this.evolve.uniforms.uL.value = PATCH[c];
      this.pass(this.evolve, this.ping[0]);
      let src = 0;
      for (let dir = 0; dir < 2; dir++)
        for (let ns = 1; ns < N_GPU; ns *= 2) {
          const u = this.fly.uniforms;
          u.uA.value = this.ping[src].textures[0];
          u.uB.value = this.ping[src].textures[1];
          u.uNs.value = ns;
          u.uDir.value = dir;
          this.pass(this.fly, this.ping[1 - src]);
          src = 1 - src;
        }
      this.asm.uniforms.uA.value = this.ping[src].textures[0];
      this.asm.uniforms.uB.value = this.ping[src].textures[1];
      this.asm.uniforms.uPrev.value = this.out[c][1 - this.flip].textures[0];
      this.asm.uniforms.uDt.value = dt;
      this.pass(this.asm, this.out[c][this.flip]);
      this.disp[c] = this.out[c][this.flip].textures[0];
      this.deriv[c] = this.out[c][this.flip].textures[1];
    }
    this.renderer.setRenderTarget(null);
  }
}

/* ---------------- Water surface ---------------- */
const WATER_VERT = /* glsl */ `
precision highp float;
uniform sampler2D uD0, uD1, uD2, uWake;
uniform vec2 uCenter, uWakeOrigin;
out vec3 vW;
out vec2 vP;
out float vDist;
${GUST}
void main(){
  vec2 p = position.xz + uCenter;
  float r = length(position.xz);
  vec3 d = textureLod(uD0, p/${PATCH[0].toFixed(2)}, 0.0).xyz * gust0(p);
  d += textureLod(uD1, p/${PATCH[1].toFixed(2)}, 0.0).xyz * gust1(p) * (1.0-smoothstep(220.0, 700.0, r));
  d += textureLod(uD2, p/${PATCH[2].toFixed(2)}, 0.0).xyz * gust2(p) * (1.0-smoothstep(45.0, 110.0, r));
  vec3 w = vec3(p.x + d.x, d.y, p.y + d.z);
  vec2 wu = (w.xz - uWakeOrigin)/${(RN * RCELL).toFixed(2)};
  if(wu.x>0.0 && wu.x<1.0 && wu.y>0.0 && wu.y<1.0) w.y += textureLod(uWake, wu, 0.0).r;
  float far = smoothstep(3000.0, 7000.0, r);
  w.y *= 1.0 - far;
  vW = w; vP = p; vDist = r;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

const WATER_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
uniform sampler2D uD0, uD1, uD2, uS0, uS1, uS2, uWake, uOpaque, uDepth, uRefl;
uniform vec2 uWakeOrigin, uRes;
uniform float uNear, uFar, uTime;
in vec3 vW;
in vec2 vP;
in float vDist;
out vec4 outColor;
${COMMON}
${SHADOW}
${GUST}
float linZ(float d){ return uNear*uFar/(uFar - d*(uFar-uNear)); }

/* cellular noise: distance to nearest and second nearest feature point */
vec2 cell(vec2 p){
  vec2 i = floor(p), f = fract(p);
  float d1 = 8.0, d2 = 8.0;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    vec2 g = vec2(x,y);
    vec2 h = fract(sin(vec2(dot(i+g,vec2(127.1,311.7)), dot(i+g,vec2(269.5,183.3))))*43758.5453);
    h = 0.5 + 0.42*sin(uTime*0.9 + 6.2831*h);
    float d = length(g + h - f);
    if(d<d1){ d2=d1; d1=d; } else if(d<d2) d2=d;
  }
  return vec2(d1,d2);
}

void main(){
  vec2 p = vP;
  float g0 = gust0(p), g1 = gust1(p), g2 = gust2(p);
  vec4 s0 = texture(uS0, p/${PATCH[0].toFixed(2)});
  vec4 s1 = texture(uS1, p/${PATCH[1].toFixed(2)});
  vec2 warp = vec2(nz(vec3(p*0.043,1.0)), nz(vec3(p*0.043,9.0)))*1.8;
  vec4 s2 = texture(uS2, (p+warp)/${PATCH[2].toFixed(2)});
  float f2 = 1.0 - smoothstep(150.0, 700.0, vDist)*0.75;
  vec2 slope = s0.xy*g0 + s1.xy*g1 + s2.xy*g2*f2;
  vec2 jac = s0.zw*g0 + s1.zw*g1 + s2.zw*g2*f2;
  slope /= max(vec2(0.35), 1.0 + jac);
  // capillary detail
  float det = exp(-vDist*0.018);
  if(det > 0.02){
    vec3 q = vec3(vW.xz*2.3 + vec2(uTime*0.9, -uTime*1.4), uTime*0.5);
    float n0 = nz(q), nx = nz(q+vec3(0.35,0,0)), ny = nz(q+vec3(0,0.35,0));
    slope += vec2(nx-n0, ny-n0)*0.28*det*g2;
  }
  // wake simulation normals and particle foam density
  float wakeFoam = 0.0;
  vec2 wu = (vW.xz - uWakeOrigin)/${(RN * RCELL).toFixed(2)};
  if(wu.x>0.0 && wu.x<1.0 && wu.y>0.0 && wu.y<1.0){
    float e = 1.0/${RN.toFixed(1)};
    float hl = texture(uWake, wu-vec2(e,0)).r, hr = texture(uWake, wu+vec2(e,0)).r;
    float hd = texture(uWake, wu-vec2(0,e)).r, hu = texture(uWake, wu+vec2(0,e)).r;
    slope += vec2(hr-hl, hu-hd)/${(2 * RCELL).toFixed(2)};
    float edge = smoothstep(0.0,0.08,min(min(wu.x,1.0-wu.x),min(wu.y,1.0-wu.y)));
    wakeFoam = texture(uWake, wu).g*edge;
  }
  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  vec3 V = normalize(uCam - vW);
  if(dot(N,V) < 0.02) N = normalize(N + V*(0.02 - dot(N,V)));
  float NdV = max(dot(N,V), 0.02);
  float F = 0.02 + 0.98*pow(max(1.0-NdV,0.0), 5.0);

  vec2 suv = gl_FragCoord.xy/uRes;
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  vec3 refl = texture(uSkyCube, R).rgb;
  float roughAdd = smoothstep(60.0, 1200.0, vDist);
  vec4 pl = texture(uRefl, clamp(suv + N.xz*vec2(0.07,0.11)/(1.0+vDist*0.012), 0.001, 0.999));
  refl = mix(refl, pl.rgb, pl.a*(1.0-roughAdd*0.5));

  float zs = linZ(gl_FragCoord.z);
  float zb0 = linZ(texture(uDepth, suv).r);
  vec2 ruv = suv + N.xz*0.04*clamp((zb0-zs)*0.3,0.0,1.0);
  float zb = linZ(texture(uDepth, ruv).r);
  if(zb < zs){ ruv = suv; zb = zb0; }
  float thick = max(zb - zs, 0.0);
  vec3 behind = texture(uOpaque, ruv).rgb;
  vec3 ext = vec3(0.42, 0.105, 0.085);
  vec3 trans = exp(-ext*thick*1.25);
  float shadow = sunShadow(vW);
  float sunUp = max(uSunDir.y, 0.0);
  vec3 deep = vec3(0.004,0.042,0.066) * (0.55 + 0.75*sunUp) * (0.7+0.3*shadow);
  // light scattered through thin crests
  float crest = clamp(vW.y*0.55 + 0.35, 0.0, 1.3);
  float fwd = pow(max(dot(-V, normalize(uSunDir*vec3(1.0,0.0,1.0))), 0.0), 3.0);
  float sss = crest*(0.25 + fwd*1.4)*clamp(1.0 - N.y + 0.12, 0.0, 0.6);
  deep += vec3(0.012,0.33,0.27)*sss*(0.4+0.6*shadow);
  deep += vec3(0.0,0.03,0.036)*crest*NdV;
  vec3 body = behind*trans + deep*(1.0-trans);
  vec3 col = mix(body, refl, F);

  // sun glitter (GGX)
  vec3 H = normalize(uSunDir + V);
  float a = mix(0.07, 0.28, roughAdd);
  float a2 = a*a;
  float nh = max(dot(N,H),0.0);
  float D = a2/(PI*pow(nh*nh*(a2-1.0)+1.0, 2.0));
  float Fh = 0.02+0.98*pow(clamp(1.0-dot(V,H),0.0,1.0),5.0);
  col += SUN_COL*min(D*Fh/(4.0*NdV+0.05), 5.5)*shadow*step(0.0,dot(N,uSunDir));

  // ---- foam: coverage from folding waves, wake particles and contact with solids ----
  float wf = s0.a*g0*0.9 + s1.a*g1*0.75 + s2.a*0.22*g2;
  wf *= smoothstep(0.28, 0.75, nz(vec3(p*0.11, uTime*0.12)) + wf*0.3);
  float contact = (1.0 - smoothstep(0.0, 1.5, thick))*0.95 * step(zb0, uFar*0.5);
  float cov = clamp(wf + wakeFoam*0.85 + contact, 0.0, 1.4);
  if(cov > 0.015){
    vec2 q = vW.xz + vec2(nz(vec3(vW.xz*0.55,uTime*0.3)), nz(vec3(vW.xz*0.55+31.0,uTime*0.3)))*2.6
                     + vec2(nz(vec3(vW.xz*2.1,uTime*0.5)), nz(vec3(vW.xz*2.1+13.0,uTime*0.5)))*0.65;
    float lace = 0.55, fine = 0.5;
    float lod = 1.0 - smoothstep(35.0, 140.0, vDist);
    if(lod > 0.0){
      vec2 c1 = cell(q*1.7), c2 = cell(q*5.3+17.0);
      float l1 = 1.0 - smoothstep(0.0, 0.12+cov*0.55, c1.y-c1.x);
      float l2 = 1.0 - smoothstep(0.0, 0.1+cov*0.45, c2.y-c2.x);
      lace = mix(0.55, max(l1, l2*0.8), lod);
      fine = mix(0.5, c2.x, lod);
    }
    float turb = fbm3(vec3(q*0.9, uTime*0.4));
    float patchy = smoothstep(0.25, 0.75, fbm3(vec3(vW.xz*0.45, uTime*0.1)));
    lace = mix(turb, lace, 0.35 + 0.65*patchy);
    float m = clamp(cov*1.25*(lace*0.85 + turb*0.7) - 0.12, 0.0, 1.0);
    m = max(m, smoothstep(0.85, 1.25, cov*(0.6+turb)));
    vec3 fN = normalize(N + vec3(turb-0.5, 0.0, fine-0.5)*0.9);
    vec3 fc = vec3(0.82,0.86,0.88)*(vec3(0.28,0.36,0.46) + SUN_COL*0.19*max(dot(fN,uSunDir)*0.6+0.4,0.0)*shadow);
    fc *= 0.82 + 0.3*(1.0-fine);
    col = mix(col, fc, m*0.93);
  }
  col = skyFog(col, vW);
  outColor = vec4(col, 1.0);
}`;

export function createWater(shared: Record<string, THREE.IUniform>, quality: number) {
  const SEG = quality > 0 ? 440 : 220;
  const radii: number[] = [0];
  let r = 0;
  while (r < 7500) {
    r += Math.max(quality > 0 ? 0.28 : 0.6, r * (quality > 0 ? 0.0135 : 0.027));
    radii.push(r);
  }
  const pos = new Float32Array(radii.length * SEG * 3);
  radii.forEach((rr, i) => {
    for (let s = 0; s < SEG; s++) {
      const a = (s / SEG) * Math.PI * 2;
      pos.set([Math.cos(a) * rr, 0, Math.sin(a) * rr], (i * SEG + s) * 3);
    }
  });
  const idx: number[] = [];
  for (let i = 0; i < radii.length - 1; i++)
    for (let s = 0; s < SEG; s++) {
      const a = i * SEG + s, b = i * SEG + ((s + 1) % SEG), c = a + SEG, d = b + SEG;
      idx.push(a, b, c, b, d, c);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setIndex(idx);

  const data = new Float32Array(RN * RN * 4);
  const wakeTex = new THREE.DataTexture(data, RN, RN, THREE.RGBAFormat, THREE.FloatType);
  wakeTex.magFilter = wakeTex.minFilter = THREE.LinearFilter;
  wakeTex.needsUpdate = true;

  const u: Record<string, THREE.IUniform> = {
    ...shared,
    uD0: { value: null }, uD1: { value: null }, uD2: { value: null },
    uS0: { value: null }, uS1: { value: null }, uS2: { value: null },
    uWake: { value: wakeTex }, uOpaque: { value: null }, uDepth: { value: null }, uRefl: { value: null },
    uCenter: { value: new THREE.Vector2() }, uWakeOrigin: { value: new THREE.Vector2() },
    uRes: { value: new THREE.Vector2(1, 1) }, uNear: { value: 0.3 }, uFar: { value: 12000 },
  };
  const mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, uniforms: u, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;

  return {
    mesh,
    u,
    update(ocean: GpuOcean, wake: WakeSim, cx: number, cz: number) {
      for (let c = 0; c < 3; c++) {
        u["uD" + c].value = ocean.disp[c];
        u["uS" + c].value = ocean.deriv[c];
      }
      u.uCenter.value.set(Math.round(cx), Math.round(cz));
      wake.pack();
      data.set(wake.data);
      wakeTex.needsUpdate = true;
      u.uWakeOrigin.value.set(wake.ox - RCELL / 2, wake.oz - RCELL / 2);
    },
  };
}
