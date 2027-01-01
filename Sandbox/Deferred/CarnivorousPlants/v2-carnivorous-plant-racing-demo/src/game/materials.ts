import * as THREE from "three";
import { fbm, noise2, rng, clamp } from "./util";

/** Uniforms shared by reference across every material in the scene. */
export const G = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(-0.52, 0.56, 0.44).normalize() },
  uSunCol: { value: new THREE.Color(1, 0.86, 0.62) },
  uFogCol: { value: new THREE.Color() },
  uFogSun: { value: new THREE.Color() },
  uFogH: { value: new THREE.Vector4(0.02, 0.12, 0, 0.004) },
  uNoise: { value: null as THREE.Texture | null },
  uHeight: { value: null as THREE.Texture | null },
  uMask: { value: null as THREE.Texture | null },
  uWorld: { value: 1024 },
};

/** RGBA tiling texture: fbm, cell cracks, fibre streaks, fine grain. */
export function buildNoiseTexture(size = 512) {
  const data = new Uint8Array(size * size * 4);
  const r = rng(77);
  const cells = 22;
  const px = new Float32Array(cells * cells), py = new Float32Array(cells * cells);
  for (let i = 0; i < cells * cells; i++) { px[i] = r(); py[i] = r(); }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size, i = (y * size + x) * 4;
      const n = fbm(u * 6, v * 6, 5, 6);
      const wx = u * cells + (n - 0.5) * 0.7, wy = v * cells + (fbm(u * 8 + 3, v * 8, 3, 8) - 0.5) * 0.7;
      const cx = Math.floor(wx), cy = Math.floor(wy);
      let f1 = 9, f2 = 9;
      for (let j = -1; j <= 1; j++)
        for (let k = -1; k <= 1; k++) {
          const gx = cx + k, gy = cy + j;
          const id = (((gy % cells) + cells) % cells) * cells + (((gx % cells) + cells) % cells);
          const dx = gx + px[id] - wx, dy = gy + py[id] - wy;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
        }
      const fib = fbm(u * 40, v * 5, 4, 0) * 0; // replaced below by a tiling variant
      const f = 0.55 * noise2(u * 48, v * 6, 48) + 0.45 * noise2(u * 96, v * 12, 96) + fib;
      data[i] = clamp((n - 0.5) * 1.7 + 0.5) * 255;
      data[i + 1] = clamp((f2 - f1) * 1.6) * 255;
      data[i + 2] = f * 255;
      data[i + 3] = (0.7 * noise2(u * 80, v * 80, 80) + 0.3 * noise2(u * 160, v * 160, 160)) * 255;
    }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  G.uNoise.value = t;
}

// ---------------------------------------------------------------- wind (CPU + GPU, identical maths)
const WD = [0.83, 0.557];
export function windAt(x: number, z: number, t: number, seed: number, out: THREE.Vector2) {
  const a = x * WD[0] + z * WD[1], b = -x * WD[1] + z * WD[0];
  let g = 0.5 + 0.5 * Math.sin(a * 0.041 - t * 0.85 + 1.9 * Math.sin(b * 0.023 + t * 0.11));
  g = g * g * (0.65 + 0.35 * Math.sin(a * 0.11 - t * 1.63 + b * 0.05));
  const s = seed * 6.283;
  const al = 0.18 + g * 0.95 + (0.1 + 0.22 * g) * Math.sin(t * (1.25 + seed * 0.5) + s);
  const ac = (0.1 + 0.2 * g) * Math.sin(t * (0.83 + seed * 0.37) + s * 2.3);
  return out.set(WD[0] * al - WD[1] * ac, WD[1] * al + WD[0] * ac);
}
export const WIND_GLSL = /* glsl */ `
vec2 windAt(vec2 p, float t, float seed){
  float a=dot(p,vec2(.83,.557)), b=dot(p,vec2(-.557,.83));
  float g=.5+.5*sin(a*.041-t*.85+1.9*sin(b*.023+t*.11));
  g=g*g*(.65+.35*sin(a*.11-t*1.63+b*.05));
  float s=seed*6.283;
  float al=.18+g*.95+(.1+.22*g)*sin(t*(1.25+seed*.5)+s);
  float ac=(.1+.2*g)*sin(t*(.83+seed*.37)+s*2.3);
  return vec2(.83*al-.557*ac,.557*al+.83*ac);
}
float hash1(vec2 p){ p=fract(p*vec2(.1031,.1030)); p+=dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x); }
`;

export const FOG_GLSL = /* glsl */ `
uniform vec3 uSunDir, uFogCol, uFogSun; uniform vec4 uFogH;
vec3 applyFog(vec3 col, vec3 wp){
  vec3 d=wp-cameraPosition; float dist=max(length(d),.001); vec3 rd=d/dist;
  float k=uFogH.y, b=uFogH.x*exp(-max(cameraPosition.y-uFogH.z,-6.)*k), fy=rd.y*k;
  float od=b*(abs(fy)<1e-4?dist:(1.-exp(-clamp(dist*fy,-6.,60.)))/fy)+uFogH.w*dist;
  float f=1.-exp(-max(od,0.));
  float s=max(dot(rd,uSunDir),0.);
  vec3 fc=mix(uFogCol,uFogSun,clamp(pow(s,5.)*.75+pow(s,24.)*.4,0.,1.));
  return mix(col,fc,f);
}`;

export interface PatchOpts {
  key: string;
  uniforms?: Record<string, THREE.IUniform>;
  defines?: Record<string, string | number>;
  /** declarations */
  vPars?: string;
  /** may modify `vec3 P, N` (object / instance-local space) */
  vMain?: string;
  fPars?: string;
  /** may modify `alb, rough, metal, emis, sss, hgt, ao` */
  fMain?: string;
}

const V_COMMON = `uniform float uTime; uniform sampler2D uNoise; varying vec3 vWP;\n${WIND_GLSL}`;

function injectVertex(shader: { vertexShader: string }, o: PatchOpts, depth: boolean) {
  let v = shader.vertexShader;
  v = v.replace("#include <common>", `#include <common>\n${V_COMMON}\n${o.vPars ?? ""}`);
  const body = `vec3 P=position; vec3 N=normal;\n{\n${o.vMain ?? ""}\n}\n`;
  if (depth) v = v.replace("#include <begin_vertex>", `${body} vec3 transformed=P;`);
  else {
    v = v.replace("#include <beginnormal_vertex>", `${body} vec3 objectNormal=N;`);
    v = v.replace("#include <begin_vertex>", "vec3 transformed=P;");
    v = v.replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      { vec4 wp_=vec4(transformed,1.);
      #ifdef USE_INSTANCING
        wp_=instanceMatrix*wp_;
      #endif
        vWP=(modelMatrix*wp_).xyz; }`
    );
  }
  shader.vertexShader = v;
}

export function patch<T extends THREE.MeshStandardMaterial>(mat: T, o: PatchOpts): T {
  const uniforms = { ...G, ...(o.uniforms ?? {}) };
  mat.userData.u = o.uniforms ?? {};
  mat.defines = { ...(mat.defines ?? {}), ...(o.defines ?? {}) };
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    injectVertex(s, o, false);
    let f = s.fragmentShader;
    f = f.replace(
      "#include <common>",
      `#include <common>
      uniform float uTime; uniform sampler2D uNoise; uniform vec3 uSunCol; varying vec3 vWP;
      ${FOG_GLSL}
      vec3 bumpN(vec3 vp, vec3 n, float h, float fd){
        vec3 sx=dFdx(vp), sy=dFdy(vp); vec3 r1=cross(sy,n), r2=cross(n,sx);
        float det=dot(sx,r1)*fd; vec3 g=sign(det)*(dFdx(h)*r1+dFdy(h)*r2);
        g*=min(1.,.72*abs(det)/max(length(g),1e-12)); return normalize(abs(det)*n-g);
      }
      ${o.fPars ?? ""}`
    );
    f = f.replace(
      "#include <map_fragment>",
      `vec3 alb=diffuseColor.rgb, emis=vec3(0.), sss=vec3(0.); float rough=roughness, metal=metalness, hgt=0., ao=1.;
      { ${o.fMain ?? ""} }
      diffuseColor.rgb=alb;`
    );
    f = f.replace("#include <roughnessmap_fragment>", "float roughnessFactor=clamp(rough,.05,1.);");
    f = f.replace("#include <metalnessmap_fragment>", "float metalnessFactor=metal;");
    f = f.replace(
      "#include <normal_fragment_maps>",
      `#include <normal_fragment_maps>
      normal=bumpN(-vViewPosition,normal,hgt,faceDirection);`
    );
    f = f.replace("#include <emissivemap_fragment>", "totalEmissiveRadiance+=emis;");
    f = f.replace(
      "#include <lights_fragment_end>",
      `#include <lights_fragment_end>
      { vec3 Ld=normalize((viewMatrix*vec4(uSunDir,0.)).xyz);
        float back=pow(saturate(dot(geometryViewDir,-normalize(Ld+normal*.3))),3.)*1.1+.55*saturate(dot(-normal,Ld))+.07;
        reflectedLight.directDiffuse+=sss*back*mix(directLight.color,uSunCol*2.6,.22); }
      reflectedLight.indirectDiffuse*=ao; reflectedLight.indirectSpecular*=ao; reflectedLight.directDiffuse*=mix(1.,ao,.6);`
    );
    f = f.replace("#include <fog_fragment>", "gl_FragColor.rgb=applyFog(gl_FragColor.rgb,vWP);");
    s.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => o.key;
  return mat;
}

export function depthFor(o: PatchOpts, side: THREE.Side = THREE.DoubleSide) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side });
  m.defines = { ...(o.defines ?? {}) };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { ...G, ...(o.uniforms ?? {}) });
    injectVertex(s, o, true);
    // vWP is unused in the depth fragment shader, but vMain may write to it
  };
  m.customProgramCacheKey = () => "d_" + o.key;
  return m;
}
