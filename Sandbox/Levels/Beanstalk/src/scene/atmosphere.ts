import * as THREE from "three";
import { makeRng, SUN } from "../sim/plant";

const sunGLSL = `vec3(${SUN.x.toFixed(5)}, ${SUN.y.toFixed(5)}, ${SUN.z.toFixed(5)})`;

export const SKY_GLSL = /* glsl */ `
vec3 skyTint(vec3 d) {
  vec3 zenith = vec3(0.085, 0.235, 0.40);
  vec3 mid = vec3(0.30, 0.50, 0.60);
  vec3 haze = vec3(0.80, 0.76, 0.60);
  vec3 low = vec3(0.50, 0.60, 0.55);
  vec3 c = mix(haze, mid, smoothstep(0.0, 0.34, d.y));
  c = mix(c, zenith, smoothstep(0.2, 0.98, d.y));
  c = mix(c, low, smoothstep(0.02, -0.55, d.y));
  float s = max(dot(d, ${sunGLSL}), 0.0);
  c += vec3(1.0, 0.74, 0.42) * (pow(s, 5.0) * 0.17 + pow(s, 40.0) * 0.42 + pow(s, 500.0) * 1.6);
  return c;
}
`;

let patched = false;
/** Distance haze takes its colour from the sky behind it. */
export function patchFog() {
  if (patched) return;
  patched = true;
  const C = THREE.ShaderChunk as unknown as Record<string, string>;
  C.fog_pars_vertex = `#ifdef USE_FOG
    varying float vFogDepth;
    varying vec3 vFogDir;
  #endif`;
  C.fog_vertex = `#ifdef USE_FOG
    vFogDepth = length( mvPosition.xyz );
    vFogDir = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;
  #endif`;
  C.fog_pars_fragment = `#ifdef USE_FOG
    uniform vec3 fogColor;
    uniform float fogDensity;
    varying float vFogDepth;
    varying vec3 vFogDir;
    ${SKY_GLSL}
  #endif`;
  C.fog_fragment = `#ifdef USE_FOG
    float fogD = fogDensity * vFogDepth;
    float fogFactor = 1.0 - exp( - fogD * fogD - fogD * 0.22 );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, skyTint( normalize( vFogDir ) ), fogFactor );
  #endif`;
}

export function makeSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: `varying vec3 vD; ${SKY_GLSL}
      void main(){ vec3 d = normalize(vD); vec3 c = skyTint(d);
      float s = dot(d, ${sunGLSL});
      c += vec3(1.0,0.9,0.7) * smoothstep(0.99925, 0.99965, s) * 26.0;
      gl_FragColor = vec4(c, 1.0); }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

/** Light for reflections, taken from the same sky. */
export function skyEnvironment(renderer: THREE.WebGLRenderer) {
  const scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `varying vec3 vD; ${SKY_GLSL} void main(){ vec3 d=normalize(vD); vec3 c=skyTint(d);
      c = mix(c, vec3(0.07,0.13,0.05), smoothstep(0.05,-0.25,d.y)*0.85);
      c *= 0.72 + 0.5 * smoothstep(0.1, 0.75, d.y);
      gl_FragColor = vec4(c,1.0); }`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), mat));
  const p = new THREE.PMREMGenerator(renderer);
  const rt = p.fromScene(scene, 0, 0.1, 50);
  p.dispose();
  mat.dispose();
  return rt;
}

/** Soft cloud banks that surround the climb at every height. */
export function makeClouds(count: number) {
  const r = makeRng(5);
  const g = new THREE.InstancedBufferGeometry();
  const q = new THREE.PlaneGeometry(1, 1);
  g.index = q.index;
  g.setAttribute("position", q.getAttribute("position"));
  g.setAttribute("uv", q.getAttribute("uv"));
  const off = new Float32Array(count * 4);
  const kind = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    off.set([r() * 2200, r() * 1100, r() * 2200, 190 + r() * 340], i * 4);
    kind.set([r() * 40, 0.42 + r() * 0.3], i * 2);
  }
  g.setAttribute("aOff", new THREE.InstancedBufferAttribute(off, 4));
  g.setAttribute("aKind", new THREE.InstancedBufferAttribute(kind, 2));
  g.instanceCount = count;
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec4 aOff; attribute vec2 aKind;
      varying vec2 vUv; varying float vSeed; varying float vFade; varying vec3 vDir;
      uniform float uTime;
      void main(){
        vec3 box = vec3(2200.0, 1100.0, 2200.0);
        vec3 o = aOff.xyz + vec3(uTime * 1.6, 0.0, 0.0);
        vec3 c = cameraPosition + mod(o - cameraPosition + box * 0.5, box) - box * 0.5;
        vec3 rel = c - cameraPosition;
        float d = length(rel);
        vec3 e = abs(rel) / (box * 0.5);
        vFade = smoothstep(210.0, 420.0, d) * (1.0 - smoothstep(0.72, 1.0, max(e.x, max(e.y, e.z))));
        vFade *= smoothstep(20.0, 120.0, c.y);
        vec3 f = normalize(rel);
        vec3 rt = normalize(cross(f, vec3(0.0, 1.0, 0.0)) + vec3(1e-4, 0.0, 0.0));
        vec3 up = cross(rt, f);
        up = normalize(mix(up, vec3(0.0,1.0,0.0), 0.5));
        vec3 w = c + rt * position.x * aOff.w + up * position.y * aOff.w * aKind.y;
        vUv = uv * 2.0 - 1.0; vSeed = aKind.x; vDir = w - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        if (vFade < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying float vSeed; varying float vFade; varying vec3 vDir;
      uniform float uTime;
      ${SKY_GLSL}
      float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float a = 0.5, s = 0.0; for(int i=0;i<4;i++){ s += a*n(p); p = p*2.03 + 7.1; a *= 0.5; } return s; }
      float body(vec2 p){
        float base = 1.0 - length(p * vec2(1.0, p.y < 0.0 ? 1.7 : 1.05));
        return base + (fbm(p * 2.6 + vSeed) - 0.5) * 1.15;
      }
      void main(){
        float d = body(vUv);
        float edge = 1.0 - smoothstep(0.7, 1.0, length(vUv));
        float a = smoothstep(0.12, 0.75, d) * edge * vFade;
        if (a < 0.004) discard;
        float lit = clamp(0.55 + (d - body(vUv + vec2(0.16, 0.2))) * 1.5, 0.0, 1.0);
        vec3 dir = normalize(vDir);
        float s = pow(max(dot(dir, ${sunGLSL}), 0.0), 6.0);
        vec3 c = mix(vec3(0.42, 0.53, 0.58), vec3(1.12, 1.0, 0.82), lit) + vec3(1.0,0.75,0.45) * s * 0.5;
        c = mix(c, skyTint(dir), clamp(length(vDir) / 1500.0, 0.0, 0.8));
        gl_FragColor = vec4(c, a * 0.8);
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = -5;
  return m;
}

/** The garden the root grows out of, soon lost in haze below. */
export function makeGround(dir: THREE.Vector3) {
  const grp = new THREE.Group();
  const r = makeRng(77);
  const g = new THREE.PlaneGeometry(2600, 2600, 150, 150);
  g.rotateX(-Math.PI / 2);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const d = Math.hypot(x, z);
    const far = Math.min(1, Math.max(0, (d - 90) / 420));
    const y =
      -0.6 +
      Math.sin(x * 0.05 + 1) * Math.cos(z * 0.043) * 1.2 * Math.min(1, d / 60) +
      far *
        (34 * Math.sin(x * 0.0061 + 2) * Math.cos(z * 0.0073 + 0.4) + 12);
    p.setY(i, y);
  }
  g.computeVertexNormals();
  const ground = new THREE.Mesh(
    g,
    new THREE.MeshStandardMaterial({ color: 0x34411f, roughness: 1 }),
  );
  ground.receiveShadow = true;
  grp.add(ground);

  // blades of grass, giant beside the car
  const seg = 5;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const w = 0.09 * (1 - t * t) + 0.004;
    pos.push(-w, t, t * t * 0.42, 0, t, t * t * 0.42 - w * 0.5, w, t, t * t * 0.42);
    if (i < seg) {
      const a = i * 3;
      idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
      idx.push(a + 1, a + 2, a + 4, a + 2, a + 5, a + 4);
    }
  }
  const bg = new THREE.BufferGeometry();
  bg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  bg.setIndex(idx);
  bg.computeVertexNormals();
  const N = 11000;
  const grass = new THREE.InstancedMesh(
    bg,
    new THREE.MeshStandardMaterial({
      roughness: 0.6,
      side: THREE.DoubleSide,
    }),
    N,
  );
  const o = new THREE.Object3D();
  const col = new THREE.Color();
  let k = 0;
  while (k < N) {
    const a = r() * Math.PI * 2;
    const d = 8 + Math.pow(r(), 0.85) * 210;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    const along = x * dir.x + z * dir.z;
    const side = Math.abs(x * dir.z - z * dir.x);
    if (side < 11 + r() * 5 && along > -34 && along < 120) continue;
    o.position.set(x, -2.4, z);
    o.rotation.set((r() - 0.5) * 0.5, r() * 6.28, (r() - 0.5) * 0.5);
    const h = 3 + r() * r() * 11;
    o.scale.set(h * 0.9, h, h);
    o.updateMatrix();
    grass.setMatrixAt(k, o.matrix);
    col.setHSL(0.21 + r() * 0.07, 0.5 + r() * 0.15, 0.13 + r() * 0.12);
    grass.setColorAt(k, col);
    k++;
  }
  grass.castShadow = false;
  grass.receiveShadow = true;
  grass.frustumCulled = false;
  grp.add(grass);
  return grp;
}
