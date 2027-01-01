import * as THREE from "three";
import { groundTexture } from "./textures";
import { easeOut, fbm, groundHeight, rand, V } from "./utils";

export function createWorld(scene: THREE.Scene) {
  scene.fog = new THREE.FogExp2("#77707a", 0.0105);

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(400, 32, 20),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { time: { value: 0 } },
      vertexShader: `varying vec3 vD; void main(){ vD=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `varying vec3 vD; uniform float time;
        float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
        float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
          return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
        float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*n(p);p*=2.03;a*=.5;}return s;}
        void main(){
          float y=max(vD.y,0.);
          vec3 c=mix(vec3(.19,.16,.19),vec3(.045,.045,.075),pow(y,.55));
          vec2 uv=vD.xz/(y+.22)*1.6+vec2(time*.012,0.);
          float cl=smoothstep(.38,.85,fbm(uv+fbm(uv*1.7)));
          c=mix(c,vec3(.34,.28,.33),cl*(1.-y*.6)*smoothstep(-.05,.15,vD.y));
          float sun=max(dot(vD,normalize(vec3(-.5,.32,-.8))),0.);
          c+=vec3(1.,.55,.4)*(pow(sun,12.)*.35+pow(sun,300.)*1.5);
          gl_FragColor=vec4(c,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  scene.add(sky);

  scene.add(new THREE.HemisphereLight("#b9b0cc", "#3a2a2c", 1.25));
  const sun = new THREE.DirectionalLight("#ffe0cc", 2.8);
  sun.position.set(18, 38, 24);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const c = sun.shadow.camera;
  c.left = c.bottom = -48;
  c.right = c.top = 48;
  c.far = 120;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.05;
  scene.add(sun);
  const rim = new THREE.DirectionalLight("#9a7bff", 1.7);
  rim.position.set(-25, 14, -30);
  scene.add(rim);

  const geo = new THREE.PlaneGeometry(260, 260, 200, 200);
  geo.rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    p.setY(i, groundHeight(x, z));
    const road = Math.max(0, 1 - Math.abs(Math.hypot(x, z) - 30) / 7);
    const soil = Math.max(0, 1 - Math.hypot(x, z) / 18);
    const s = 0.75 + fbm(x * 0.2, z * 0.2) * 0.55 - road * 0.28;
    col.set([s * (1 - soil * 0.18), s * (1 - soil * 0.38), s * (1 - soil * 0.22)], i * 3);
  }
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const tex = groundTexture();
  const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, bumpMap: tex, bumpScale: 3, vertexColors: true, roughness: 0.95 }));
  ground.receiveShadow = true;
  scene.add(ground);

  const rock = new THREE.DodecahedronGeometry(1, 0);
  const rocks = new THREE.InstancedMesh(rock, new THREE.MeshStandardMaterial({ color: "#655a60", roughness: 1, flatShading: true }), 420);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < 420; i++) {
    const a = rand(0, Math.PI * 2), r = i < 220 ? rand(3, 48) : rand(50, 95);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const onRoad = Math.abs(r - 30) < 6;
    const s = onRoad ? 0.1 : Math.pow(Math.random(), 3) * (r > 50 ? 3 : 0.3) + 0.1;
    m.compose(V(x, groundHeight(x, z), z), q.setFromEuler(e.set(rand(0, 3), rand(0, 3), rand(0, 3))), V(s, s * rand(0.5, 0.9), s));
    rocks.setMatrixAt(i, m);
  }
  rocks.castShadow = rocks.receiveShadow = true;
  scene.add(rocks);

  // jagged root blades punching through the soil, as in the concept art
  const blade = new THREE.ConeGeometry(1, 1, 5, 8);
  blade.translate(0, 0.5, 0);
  const bp = blade.attributes.position;
  for (let i = 0; i < bp.count; i++) {
    const y = bp.getY(i);
    const j = 1 + Math.sin(y * 23 + bp.getX(i) * 9) * 0.18;
    bp.setX(i, bp.getX(i) * j + y * y * 0.9);
    bp.setZ(i, bp.getZ(i) * j * 0.45);
  }
  blade.computeVertexNormals();
  const bladeMat = new THREE.MeshStandardMaterial({ color: "#734057", roughness: 0.75, flatShading: true });
  const blades: { mesh: THREE.Mesh; h: number; delay: number }[] = [];
  const addBlade = (x: number, z: number, h: number) => {
    const mesh = new THREE.Mesh(blade, bladeMat);
    mesh.position.set(x, groundHeight(x, z) - 0.4, z);
    mesh.rotation.set(rand(-0.25, 0.25), rand(0, 7), rand(-0.3, 0.3));
    mesh.castShadow = true;
    scene.add(mesh);
    blades.push({ mesh, h, delay: rand(0.3, 4) });
  };
  for (let i = 0; i < 34; i++) {
    const a = rand(0, Math.PI * 2), r = rand(50, 62);
    addBlade(Math.cos(a) * r, Math.sin(a) * r, rand(2, 8));
  }

  // distant ruins / dead trunks for scale
  const ruinMat = new THREE.MeshStandardMaterial({ color: "#453d47", roughness: 1 });
  for (let i = 0; i < 70; i++) {
    const a = rand(0, Math.PI * 2), r = rand(55, 105);
    const h = rand(5, 24);
    const mesh = new THREE.Mesh(i % 2 ? blade : new THREE.BoxGeometry(1, 1, 1), ruinMat);
    mesh.position.set(Math.cos(a) * r, groundHeight(Math.cos(a) * r, Math.sin(a) * r) + (i % 2 ? 0 : h * 0.3), Math.sin(a) * r);
    mesh.scale.set(i % 2 ? rand(1, 3) : rand(2, 6), h, i % 2 ? rand(1, 3) : rand(2, 6));
    mesh.rotation.set(rand(-0.12, 0.12), rand(0, 7), rand(-0.18, 0.18));
    scene.add(mesh);
  }

  return (time: number, age: number) => {
    (sky.material as THREE.ShaderMaterial).uniforms.time.value = time;
    blades.forEach((b) => {
      const g = easeOut((age - b.delay) / 2.5);
      b.mesh.scale.set(b.h * 0.14 * g + 0.001, b.h * g + 0.001, b.h * 0.18 * g + 0.001);
    });
  };
}
