import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

const Grade = {
  uniforms: { tDiffuse: { value: null }, uDanger: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uDanger; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float d = distance(vUv, vec2(0.5));
      c.rgb = mix(vec3(dot(c.rgb, vec3(.299,.587,.114))), c.rgb, 1.08);
      c.rgb = mix(c.rgb, c.rgb*c.rgb*(3.0-2.0*c.rgb), 0.22);
      c.rgb *= 1.0 - smoothstep(0.35, 0.85, d) * 0.55;
      c.rgb = mix(c.rgb, vec3(0.45,0.0,0.08), uDanger * smoothstep(0.2, 0.75, d));
      c.rgb += (fract(sin(dot(vUv, vec2(12.9898,78.233))) * 43758.5453) - 0.5) / 160.0;
      gl_FragColor = c;
    }`,
};

/** keeps specular fireflies (or invalid pixels) from flooding the bloom */
const Guard = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: Grade.vertexShader,
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      if (!(c.r >= 0.0 && c.g >= 0.0 && c.b >= 0.0)) c = vec3(0.0);
      gl_FragColor = vec4(min(c, vec3(5.0)), 1.0);
    }`,
};

export class Stage {
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  pass: RenderPass;
  grade: ShaderPass;
  env: THREE.Texture;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.pass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
    this.composer.addPass(this.pass);
    this.composer.addPass(new ShaderPass(Guard));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(512, 512), 0.42, 0.55, 0.92));
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(Grade);
    this.composer.addPass(this.grade);
    this.env = this.makeEnv();
  }

  private makeEnv() {
    const s = new THREE.Scene();
    s.add(sky("#8ab8b0", "#27483c", "#0c1408", 10));
    const panel = (color: string, k: number, x: number, y: number, z: number, size: number) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(size, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k) }));
      m.position.set(x, y, z);
      s.add(m);
    };
    panel("#fff0d8", 6, 4, 6, 4, 1.4);
    panel("#80d8ff", 3, -6, 3, -4, 1.8);
    panel("#ff90d0", 1.2, 5, 1, -5, 1.2);
    const pm = new THREE.PMREMGenerator(this.renderer);
    const tex = pm.fromScene(s, 0.04).texture;
    pm.dispose();
    return tex;
  }

  resize(w: number, h: number, ratio = Math.min(window.devicePixelRatio, 1.6)) {
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
  }

  render(scene: THREE.Scene, camera: THREE.Camera) {
    this.pass.scene = scene;
    this.pass.camera = camera;
    this.composer.render();
  }
}

export function sky(top: string, mid: string, bottom: string, radius = 70) {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { a: { value: new THREE.Color(top) }, b: { value: new THREE.Color(mid) }, c: { value: new THREE.Color(bottom) } },
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 a,b,c; varying vec3 vP;
      void main(){
        vec3 d = normalize(vP);
        vec3 col = d.y > 0.0 ? mix(b, a, pow(d.y, 0.6)) : mix(b, c, pow(-d.y, 0.4));
        float glow = pow(max(0.0, dot(d, normalize(vec3(0.15,0.35,-1.0)))), 7.0);
        col += a * glow * 0.7;
        float ray = sin(atan(d.x, d.z) * 37.0) * sin(atan(d.x, d.z) * 13.0 + 1.0);
        col += a * max(0.0, ray) * glow * 0.35;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 20), m);
}

export function lights(scene: THREE.Scene, env: THREE.Texture, shadowSize = 14) {
  scene.environment = env;
  scene.environmentIntensity = 0.55;
  const sun = new THREE.DirectionalLight("#ffe8c8", 2.7);
  sun.position.set(6, 12, 7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const c = sun.shadow.camera;
  c.left = c.bottom = -shadowSize;
  c.right = c.top = shadowSize;
  c.far = 45;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.035;
  const rim = new THREE.DirectionalLight("#66d8ff", 1.6);
  rim.position.set(-7, 5, -8);
  const fill = new THREE.DirectionalLight("#ffb0e0", 0.45);
  fill.position.set(-6, 2, 7);
  scene.add(sun, sun.target, rim, fill, new THREE.HemisphereLight("#a8e0d0", "#1c2410", 0.65));
  return sun;
}
