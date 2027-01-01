import * as THREE from 'three';
import rockUrl from '../assets/rock.jpg';
import basaltUrl from '../assets/basalt.jpg';
import brickUrl from '../assets/brick.jpg';
import gravelUrl from '../assets/gravel.jpg';
import woodUrl from '../assets/wood.jpg';
import rustUrl from '../assets/rust.jpg';
import mossUrl from '../assets/moss.jpg';
import silkUrl from '../assets/silk.jpg';
import saltUrl from '../assets/salt.jpg';
import chitinUrl from '../assets/chitin.jpg';

export const L_ROCK = 0, L_BASALT = 1, L_BRICK = 2, L_GRAVEL = 3, L_WOOD = 4, L_RUST = 5, L_MOSS = 6, L_SILK = 7, L_SALT = 8, L_CHITIN = 9, L_PLAIN = 10;
const URLS = [rockUrl, basaltUrl, brickUrl, gravelUrl, woodUrl, rustUrl, mossUrl, silkUrl, saltUrl, chitinUrl];
const BUMP = [3.2, 3.6, 2.6, 2.4, 2.6, 1.8, 3.0, 2.2, 2.8, 2.4];

export const shared = {
  uTime: { value: 0 },
  uAlb: { value: null as THREE.DataArrayTexture | null },
  uNrm: { value: null as THREE.DataArrayTexture | null },
  uGI: { value: 1 },
  uEmerg: { value: new THREE.Color(0, 0, 0) },
  /** open-sky regions: x, z, radius, strength */
  uPit: { value: [new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, 0)] },
};

// A directional light that only exists under open sky, so daylight never leaks into the tunnels.
THREE.ShaderChunk.lights_pars_begin = 'float gSun = 1.0;\n' + THREE.ShaderChunk.lights_pars_begin.replace('light.color = directionalLight.color;', 'light.color = directionalLight.color * gSun;');

const SUN_PARS = /* glsl */ `
uniform vec4 uPit[2];
float sunMask(vec3 wp){
  float m = 0.0;
  for(int i=0;i<2;i++){ float d = length(wp.xz-uPit[i].xy); m = max(m, uPit[i].w * smoothstep(uPit[i].z, uPit[i].z*0.86, d)); }
  return m;
}`;

async function loadPixels(url: string, size: number): Promise<Uint8ClampedArray> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, size, size);
  return g.getImageData(0, 0, size, size).data;
}

export async function loadTextures(size: number, aniso: number, onProgress: (p: number) => void) {
  const n = URLS.length, px = size * size;
  const alb = new Uint8Array(px * 4 * n), nrm = new Uint8Array(px * 4 * n);
  for (let l = 0; l < n; l++) {
    const d = await loadPixels(URLS[l], size);
    const h = new Float32Array(px);
    for (let i = 0; i < px; i++) h[i] = (d[i * 4] * 0.35 + d[i * 4 + 1] * 0.5 + d[i * 4 + 2] * 0.15) / 255;
    const o = l * px * 4, m = size - 1, k = BUMP[l] * (size / 1024) * 1.6;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const xl = y * size + ((x - 1) & m), xr = y * size + ((x + 1) & m), yu = ((y - 1) & m) * size + x, yd = ((y + 1) & m) * size + x;
      const xl2 = y * size + ((x - 3) & m), xr2 = y * size + ((x + 3) & m), yu2 = ((y - 3) & m) * size + x, yd2 = ((y + 3) & m) * size + x;
      const dx = ((h[xl] - h[xr]) * 0.7 + (h[xl2] - h[xr2]) * 0.6) * k, dy = ((h[yu] - h[yd]) * 0.7 + (h[yu2] - h[yd2]) * 0.6) * k;
      const q = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      alb[o + i * 4] = d[i * 4]; alb[o + i * 4 + 1] = d[i * 4 + 1]; alb[o + i * 4 + 2] = d[i * 4 + 2]; alb[o + i * 4 + 3] = h[i] * 255;
      nrm[o + i * 4] = (dx * q * 0.5 + 0.5) * 255; nrm[o + i * 4 + 1] = (dy * q * 0.5 + 0.5) * 255; nrm[o + i * 4 + 2] = (q * 0.5 + 0.5) * 255; nrm[o + i * 4 + 3] = 255;
    }
    onProgress((l + 1) / n);
    await new Promise((r) => setTimeout(r, 0));
  }
  const mk = (data: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataArrayTexture(data as Uint8Array<ArrayBuffer>, size, size, n);
    t.format = THREE.RGBAFormat;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  shared.uAlb.value = mk(alb, true);
  shared.uNrm.value = mk(nrm, false);
}

const NOISE = /* glsl */ `
float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
`;

/** rock / brick / ground shader for the carved volume */
export function makeRockMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aCol; attribute vec4 aMat; attribute vec4 aMat2; attribute vec4 aGI;
varying vec4 vCol; varying vec4 vMat; varying vec4 vMat2; varying vec3 vGI; varying vec3 vW; varying vec3 vWN;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vCol = aCol; vMat = aMat; vMat2 = aMat2; vGI = aGI.rgb; vW = (modelMatrix*vec4(position,1.)).xyz; vWN = normal;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
precision highp sampler2DArray;
uniform sampler2DArray uAlb; uniform sampler2DArray uNrm; uniform float uTime; uniform float uGI; uniform vec3 uEmerg;
varying vec4 vCol; varying vec4 vMat; varying vec4 vMat2; varying vec3 vGI; varying vec3 vW; varying vec3 vWN;
${SUN_PARS}${NOISE}
vec3 gDX, gDY, gTW, gTN; vec4 gAlb; vec3 gNrm; float gW;
void layerAdd(float layer, float sc, float w){
  if(w < 0.02) return;
  vec4 a = vec4(0.); vec3 n = vec3(0.);
  vec3 p = vW*sc, dx = gDX*sc, dy = gDY*sc;
  if(gTW.x > .03){ vec2 uv=vec2(p.z,-p.y); vec2 gx=vec2(dx.z,-dx.y), gy=vec2(dy.z,-dy.y);
    a += gTW.x*textureGrad(uAlb, vec3(uv,layer), gx, gy); vec3 t = textureGrad(uNrm, vec3(uv,layer), gx, gy).xyz*2.-1.; n += gTW.x*vec3(gTN.x*t.z, gTN.y - t.y*1.35, gTN.z + t.x*1.35); }
  if(gTW.y > .03){ vec2 uv=vec2(p.x,p.z); vec2 gx=vec2(dx.x,dx.z), gy=vec2(dy.x,dy.z);
    a += gTW.y*textureGrad(uAlb, vec3(uv,layer), gx, gy); vec3 t = textureGrad(uNrm, vec3(uv,layer), gx, gy).xyz*2.-1.; n += gTW.y*vec3(gTN.x + t.x, gTN.y*t.z, gTN.z + t.y); }
  if(gTW.z > .03){ vec2 uv=vec2(p.x,-p.y); vec2 gx=vec2(dx.x,-dx.y), gy=vec2(dy.x,-dy.y);
    a += gTW.z*textureGrad(uAlb, vec3(uv,layer), gx, gy); vec3 t = textureGrad(uNrm, vec3(uv,layer), gx, gy).xyz*2.-1.; n += gTW.z*vec3(gTN.x + t.x*1.35, gTN.y - t.y*1.35, gTN.z*t.z); }
  w *= 0.35 + a.a*1.3;
  gAlb += a*w; gNrm += n*w; gW += w;
}`)
      .replace('#include <map_fragment>', `
gDX = dFdx(vW); gDY = dFdy(vW);
vec3 smN = normalize(vWN);
vec3 fN = normalize(cross(gDX,gDY));
if(dot(fN,smN)<0.) fN = -fN;
float floorW = vMat2.x;
gTN = normalize(mix(smN, fN, .4*(1.-floorW)*(1.-vMat.x*.8)));
gTW = pow(abs(gTN), vec3(7.)); gTW /= gTW.x+gTW.y+gTW.z;
gAlb = vec4(0.); gNrm = vec3(0.); gW = 0.;
float silk = vMat2.z;
float over = clamp(vMat.x+vMat.y+vMat.z+vMat.w,0.,1.);
float keep = (1.-floorW)*(1.-silk*.8);
layerAdd(0., .24, (1.-over)*keep);
layerAdd(2., .23, vMat.x*keep);
layerAdd(1., .21, vMat.y*keep);
layerAdd(6., .26, vMat.z*(1.-floorW*.75)*(1.-silk*.8));
layerAdd(8., .2, vMat.w*keep);
layerAdd(3., .3, floorW*(1.-silk*.6)*(1.-vMat2.w*.7));
layerAdd(1., .3, floorW*vMat2.w*.7);
layerAdd(7., .34, silk);
gAlb /= max(gW,1e-4); vec3 wN = normalize(gNrm);
float big = vn(vW.xz*.13+vW.y*.11);
float wetN = vn(vW.xz*.34 + vec2(0.,vW.y*.5))*.6 + vn(vW.xz*1.3+vW.y)*.4;
float wet = vMat2.y*smoothstep(.62-vMat2.y*.5, .8-vMat2.y*.35, wetN);
float puddle = floorW*smoothstep(.72-vMat2.y*.42, .8-vMat2.y*.42, vn(vW.xz*.21+9.)*.46+vn(vW.xz*.83)*.24+vn(vW.xz*3.1)*.1-gAlb.a*.3+.25)*step(.03,vMat2.y);
vec3 alb = gAlb.rgb*vCol.rgb*1.275*(.78+.4*big);
alb = mix(vec3(dot(alb,vec3(.3,.55,.15))), alb, .78+.35*vMat.x)*(.62+.75*gAlb.a);
alb = mix(alb, alb*.6, max(wet*.8,puddle));
float ang = uTime*1.7;
vec2 rp = vW.xz*2.3; vec2 rip = vec2(sin(rp.x*3.1+ang)+sin(rp.y*4.3-ang*1.3), cos(rp.y*3.7+ang*.8)+sin(rp.x*2.9+ang*1.1))*.012;
wN = normalize(mix(wN, vec3(rip.x,1.,rip.y), puddle*.94));
diffuseColor.rgb = alb;
gSun = sunMask(vW);
`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = mix(mix(.97-.25*gAlb.a*.5, .3, wet), .045, puddle);`)
      .replace('#include <normal_fragment_maps>', `normal = normalize((viewMatrix*vec4(wN,0.)).xyz);`)
      .replace('#include <emissivemap_fragment>', `
float crack = smoothstep(.235,.13,gAlb.a)*vMat2.w;
totalEmissiveRadiance += vec3(2.6,.52,.06)*crack*(.75+.25*sin(uTime*1.3+vW.x*.4+vW.z*.3));`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
float ao = vCol.a*(.55+.45*smoothstep(.1,.6,gAlb.a));
reflectedLight.indirectDiffuse += alb*(vGI*uGI*1.5 + uEmerg*(.5+.5*gTN.y));
reflectedLight.indirectDiffuse *= ao;
reflectedLight.indirectSpecular *= ao*(.25+.75*max(puddle,wet));
reflectedLight.directDiffuse *= mix(1.,vCol.a,.35);`);
  };
  return m;
}

export interface UberOpts { transparent?: boolean; skinned?: boolean; side?: THREE.Side; wrap?: boolean }
/** props, vehicles, creatures: per-vertex material (layer, roughness, metalness, emission) from one texture array */
export function makeUberMaterial(extra?: { vertex?: string; vertexPars?: string; fragment?: string; fragmentPars?: string; uniforms?: Record<string, THREE.IUniform>; side?: THREE.Side }): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, vertexColors: true, side: extra?.side ?? THREE.FrontSide });
  const variant = 'uber|' + (extra?.vertex ?? '') + '|' + (extra?.fragment ?? '');
  m.customProgramCacheKey = () => variant;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, extra?.uniforms ?? {});
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aSurf; varying vec4 vSurf; varying vec2 vU; varying vec3 vW; varying vec3 vO; varying vec3 vTint; varying vec3 vBase;
uniform float uTime;
${extra?.vertexPars ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vSurf = aSurf; vU = uv; vO = position; vTint = vec3(1.); vBase = color.rgb;
${extra?.vertex ?? ''}
#ifdef USE_INSTANCING
  vU *= vec2(max(length(instanceMatrix[0].xyz),.2), max(length(instanceMatrix[1].xyz),.2));
  vU += fract(instanceMatrix[3].xz*.137);
  vW = (modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;
  #ifdef USE_INSTANCING_COLOR
  vTint = instanceColor;
  #endif
#else
  vW = (modelMatrix*vec4(transformed,1.)).xyz;
#endif`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
precision highp sampler2DArray;
uniform sampler2DArray uAlb; uniform sampler2DArray uNrm; uniform float uTime; uniform vec3 uEmerg;
varying vec4 vSurf; varying vec2 vU; varying vec3 vW; varying vec3 vO; varying vec3 vTint; varying vec3 vBase;
float uR, uM;
${SUN_PARS}${NOISE}${extra?.fragmentPars ?? ''}`)
      .replace('#include <map_fragment>', `
int lay = int(vSurf.x+.5);
float sc = lay==4? .95 : lay==5? .55 : lay==9? .7 : lay==7? .5 : lay==6? .6 : .42;
vec2 uvS = vU*sc;
vec4 tx = lay<10 ? texture(uAlb, vec3(uvS,float(lay))) : vec4(.8);
vec3 tn = lay<10 ? texture(uNrm, vec3(uvS,float(lay))).xyz*2.-1. : vec3(0.,0.,1.);
uR = vSurf.y; uM = vSurf.z;
if(lay==5){ float bare = smoothstep(.34,.52,tx.a); uM *= bare*.8; uR *= mix(1.,.62,bare); }
if(lay==10){ // painted metal: chips and grime
  float ch = vn(vU*9.)*.6+vn(vU*31.)*.4; float w = smoothstep(.66,.74,ch)*step(.01,vSurf.z);
  vec3 ru = texture(uAlb, vec3(vU*.6,5.)).rgb; tx.rgb = mix(vec3(1.), ru*1.1/max(vBase,vec3(.08)), w*.9); tx.rgb *= .82+.25*vn(vU*3.); uR = mix(uR,.85,w); uM *= 1.-w*.6;
}
diffuseColor.rgb *= tx.rgb*(lay==10?1.:1.15);
gSun = sunMask(vW);
${extra?.fragment ?? ''}`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(uR,.05,1.);`)
      .replace('#include <metalnessmap_fragment>', `float metalnessFactor = uM;`)
      .replace('#include <normal_fragment_maps>', `
if(lay<10){ vec3 q0=dFdx(-vViewPosition), q1=dFdy(-vViewPosition); vec2 s0=dFdx(uvS), s1=dFdy(uvS);
  vec3 q1p=cross(q1,normal), q0p=cross(normal,q0); vec3 T=q1p*s0.x+q0p*s1.x, B=q1p*s0.y+q0p*s1.y;
  float det=max(dot(T,T),dot(B,B)); float k = det==0.?0.:faceDirection/sqrt(det);
  normal = normalize(T*(tn.x*k)+B*(tn.y*k)+normal*tn.z); }`)
      .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance += vBase*vTint*vSurf.w*5.;
if(vSurf.w>0.) diffuseColor.rgb*=.2;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
reflectedLight.indirectDiffuse += diffuseColor.rgb*uEmerg*.7;`);
  };
  return m;
}

/** liquid surfaces: 0 water, 1 lava */
export function makeLiquidMaterial(lava: boolean): THREE.MeshStandardMaterial {
  const m: THREE.MeshStandardMaterial = new THREE.MeshStandardMaterial({ roughness: lava ? 0.9 : 0.05, metalness: 0, color: lava ? 0x140805 : 0x0b1a1c, transparent: !lava, opacity: lava ? 1 : 0.82, side: THREE.DoubleSide });
  m.customProgramCacheKey = () => (lava ? 'lava' : 'water');
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=(modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
precision highp sampler2DArray; uniform sampler2DArray uAlb; uniform float uTime; varying vec3 vW;
${SUN_PARS}${NOISE}
float wv(vec2 p){ return vn(p*.9+uTime*vec2(.5,.3))+.5*vn(p*2.1-uTime*vec2(.4,.7))+.25*vn(p*5.3+uTime*.9); }`)
      .replace('#include <map_fragment>', lava ? `
vec2 q = vW.xz*.05 + .06*vec2(vn(vW.xz*.11+uTime*.05),vn(vW.zx*.11-uTime*.04));
float hh = texture(uAlb, vec3(q*2.3+uTime*.004,1.)).a; float hb = texture(uAlb, vec3(q*.9-uTime*.003,1.)).a;
float glow = smoothstep(.27,.1,hh*.55+hb*.45)+.35*smoothstep(.55,.9,vn(vW.xz*.07+uTime*.06));
diffuseColor.rgb = texture(uAlb, vec3(q*2.3+uTime*.004,1.)).rgb*.5; gSun=0.;`
        : `gSun = sunMask(vW);
float e=.12; float w0=wv(vW.xz), wx=wv(vW.xz+vec2(e,0.)), wz=wv(vW.xz+vec2(0.,e)); vec3 wNn=normalize(vec3((w0-wx)*.5,1.,(w0-wz)*.5));`)
      .replace('#include <normal_fragment_maps>', lava ? '' : 'normal = normalize((viewMatrix*vec4(wNn,0.)).xyz);')
      .replace('#include <emissivemap_fragment>', lava ? 'totalEmissiveRadiance += mix(vec3(.5,.03,0.),vec3(4.6,1.25,.16),clamp(glow,0.,1.))*clamp(glow*1.5,0.,1.);' : '');
  };
  return m;
}

/** hazard / direction signs and notice boards drawn once into an atlas */
export function makeSignAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 1024;
  const g = c.getContext('2d')!;
  const cell = (i: number, bg: string, fn: () => void) => {
    g.save(); g.translate((i % 4) * 256, Math.floor(i / 4) * 256);
    g.fillStyle = bg; g.fillRect(0, 0, 256, 256); g.textAlign = 'center'; g.textBaseline = 'middle';
    fn();
    for (let k = 0; k < 260; k++) { g.fillStyle = `rgba(${40 + Math.random() * 50},${24 + Math.random() * 20},10,${Math.random() * 0.28})`; const s = Math.random() * 9; g.fillRect(Math.random() * 256, Math.random() * 256, s, s * (1 + Math.random() * 3)); }
    g.restore();
  };
  const txt = (t: string, y: number, sz: number, col: string) => { g.fillStyle = col; g.font = `900 ${sz}px "Arial Narrow", Impact, sans-serif`; g.fillText(t, 128, y, 236); };
  const warn = (t1: string, t2: string) => () => { g.strokeStyle = '#1a1508'; g.lineWidth = 10; g.strokeRect(10, 10, 236, 236); g.fillStyle = '#1a1508'; g.fillRect(10, 10, 236, 74); txt('DANGER', 48, 56, '#d8a92a'); txt(t1, 130, 50, '#1a1508'); txt(t2, 196, 50, '#1a1508'); };
  cell(0, '#c79a24', warn('ROOF', 'FALLS'));
  cell(1, '#c79a24', warn('BLASTING', 'POWDER'));
  cell(2, '#b9b4a4', () => { g.fillStyle = '#9c2418'; g.fillRect(0, 0, 256, 70); txt('RUNAWAY', 36, 46, '#eee6d2'); txt('TRAINS', 118, 56, '#1c1a16'); txt('KEEP CLEAR', 196, 44, '#1c1a16'); });
  cell(3, '#c79a24', warn('BRIDGE', 'UNSAFE'));
  const arrow = (dir: number) => () => { g.fillStyle = '#16130c'; g.save(); g.translate(128, 128); g.scale(dir, 1); for (let k = 0; k < 2; k++) { g.beginPath(); const x = -92 + k * 92; g.moveTo(x, -88); g.lineTo(x + 46, -88); g.lineTo(x + 100, 0); g.lineTo(x + 46, 88); g.lineTo(x, 88); g.lineTo(x + 54, 0); g.fill(); } g.restore(); };
  cell(4, '#d9a521', arrow(1));
  cell(5, '#d9a521', arrow(-1));
  cell(6, '#8b8676', () => { g.fillStyle = '#e4dcc4'; for (const [x, y, w, h, a] of [[20, 24, 90, 120, -0.05], [130, 18, 104, 80, 0.04], [136, 116, 88, 118, -0.03], [26, 160, 92, 76, 0.06]]) { g.save(); g.translate(x, y); g.rotate(a); g.fillRect(0, 0, w, h); g.fillStyle = '#4a4438'; for (let l = 10; l < h - 8; l += 9) g.fillRect(8, l, (w - 16) * (0.5 + Math.random() * 0.5), 3); g.fillStyle = '#e4dcc4'; g.restore(); } });
  cell(7, '#31504e', () => { txt('LEVEL', 70, 58, '#d8d2bc'); txt('300', 160, 110, '#d8d2bc'); });
  cell(8, '#a22c1c', () => { txt('ROAD', 90, 76, '#efe5cc'); txt('CLOSED', 168, 64, '#efe5cc'); });
  cell(9, '#2c5a70', () => { txt('COOLANT', 84, 50, '#dbe6e2'); txt('MAIN', 156, 66, '#dbe6e2'); });
  cell(10, '#c79a24', warn('HIGH', 'HEAT'));
  cell(11, '#c79a24', warn('DO NOT', 'ENTER'));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function makeWebTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d')!;
  g.translate(256, 256);
  const n = 15, A: number[] = [], R: number[] = [];
  for (let i = 0; i < n; i++) { A.push((i / n) * 6.283 + (Math.random() - 0.5) * 0.2); R.push(200 + Math.random() * 54); }
  g.strokeStyle = 'rgba(225,228,225,.85)'; g.lineWidth = 1.6;
  for (let i = 0; i < n; i++) { g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(A[i]) * R[i], Math.sin(A[i]) * R[i]); g.stroke(); }
  g.lineWidth = 1;
  for (let r = 12; r < 240; r += 8 + r * 0.03) for (let i = 0; i < n; i++) {
    if (Math.random() < 0.12) continue;
    const j = (i + 1) % n, q = Math.min(r, R[i]), q2 = Math.min(r + 2, R[j]);
    const a = A[i], b = A[j] + (j === 0 ? 6.283 : 0), m = (a + b) / 2;
    g.strokeStyle = `rgba(220,224,222,${0.35 + Math.random() * 0.45})`;
    g.beginPath(); g.moveTo(Math.cos(a) * q, Math.sin(a) * q); g.quadraticCurveTo(Math.cos(m) * r * 0.86, Math.sin(m) * r * 0.86, Math.cos(b) * q2, Math.sin(b) * q2); g.stroke();
  }
  for (let i = 0; i < 40; i++) { const a = Math.random() * 6.28, r = Math.random() * 220; g.fillStyle = `rgba(200,200,190,${Math.random() * 0.5})`; g.fillRect(Math.cos(a) * r, Math.sin(a) * r, 2 + Math.random() * 3, 2 + Math.random() * 8); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
