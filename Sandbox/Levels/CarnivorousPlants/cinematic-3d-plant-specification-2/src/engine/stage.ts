import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uDanger: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uDanger; varying vec2 vUv;
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.299,0.587,0.114));
      c = mix(vec3(l), c, 1.1);
      c += vec3(-0.008, 0.008, 0.018) * (1.0 - l);
      vec2 d = vUv - 0.5;
      float v = smoothstep(0.85, 0.3, length(d));
      c *= mix(0.55, 1.0, v);
      c = mix(c, vec3(0.45, 0.0, 0.03), uDanger * (1.0 - v) * 0.8);
      gl_FragColor = vec4(c, 1.0);
    }`,
};

function environment(renderer: THREE.WebGLRenderer) {
  const scene = new THREE.Scene();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(20, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: `varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
      fragmentShader: `varying vec3 vP; void main(){ float h=normalize(vP).y; vec3 c=mix(vec3(0.03,0.05,0.025), vec3(0.22,0.36,0.34), smoothstep(-0.2,0.3,h)); c=mix(c, vec3(0.55,0.7,0.85), smoothstep(0.3,1.0,h)); gl_FragColor=vec4(c,1.0);} `,
    }),
  );
  scene.add(sky);
  const panel = (color: number, i: number, x: number, y: number, z: number, r: number) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(i) }));
    m.position.set(x, y, z);
    scene.add(m);
  };
  panel(0xfff0d0, 9, 8, 11, 7, 2.5);
  panel(0x80c8ff, 3, -11, 5, -8, 3);
  panel(0xff90d0, 1.6, 10, 2, -10, 2.5);
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(scene, 0.04).texture;
  pm.dispose();
  return tex;
}

export class Stage {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(48, 1, 0.08, 400);
  composer: EffectComposer;
  sun = new THREE.DirectionalLight(0xfff0d8, 3.1);
  rimLight = new THREE.DirectionalLight(0x78b8ff, 1.8);
  private bloom: UnrealBloomPass;
  private grade: ShaderPass;

  constructor(canvas: HTMLCanvasElement) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    this.renderer = r;
    r.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    this.scene.environment = environment(r);
    this.scene.environmentIntensity = 0.75;
    this.scene.add(new THREE.HemisphereLight(0xa8d0e8, 0x2a2410, 0.75));
    this.sun.position.set(9, 16, 10);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.035;
    this.shadowFocus(new THREE.Vector3(), 24);
    this.scene.add(this.sun, this.sun.target);
    this.rimLight.position.set(-10, 7, -12);
    this.scene.add(this.rimLight);

    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(r, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.45, 0.55, 0.92);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
  }

  shadowFocus(center: THREE.Vector3, half: number) {
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -half;
    c.right = c.top = half;
    c.near = 1;
    c.far = 70;
    c.updateProjectionMatrix();
    this.sun.target.position.copy(center);
    this.sun.position.copy(center).add(new THREE.Vector3(9, 16, 10));
    this.sun.target.updateMatrixWorld();
  }

  set danger(v: number) {
    this.grade.uniforms.uDanger.value = v;
  }

  resize(w: number, h: number, ratio = Math.min(window.devicePixelRatio, 1.6)) {
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
    this.bloom.setSize((w * ratio) / 2, (h * ratio) / 2);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render() {
    this.composer.render();
  }
}
