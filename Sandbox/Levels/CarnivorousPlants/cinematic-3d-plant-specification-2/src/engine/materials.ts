import * as THREE from "three";
import { noise, rng } from "./geo";

function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  draw(g);
  return c;
}
function texture(c: HTMLCanvasElement, srgb = false) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** build a normal map from a height function */
function normalFrom(w: number, h: number, height: (x: number, y: number) => number, strength: number) {
  const H = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) H[y * w + x] = height(x / w, y / h);
  return canvas(w, h, (g) => {
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const dx = (H[y * w + ((x + 1) % w)] - H[y * w + ((x - 1 + w) % w)]) * strength;
        const dy = (H[((y + 1) % h) * w + x] - H[((y - 1 + h) % h) * w + x]) * strength;
        const l = Math.hypot(dx, dy, 1);
        const k = (y * w + x) * 4;
        img.data[k] = (-dx / l) * 127 + 128;
        img.data[k + 1] = (dy / l) * 127 + 128;
        img.data[k + 2] = (1 / l) * 127 + 128;
        img.data[k + 3] = 255;
      }
    g.putImageData(img, 0, 0);
  });
}
function grey(w: number, h: number, value: (x: number, y: number) => number) {
  return canvas(w, h, (g) => {
    const img = g.createImageData(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const v = Math.max(0, Math.min(255, value(x / w, y / h) * 255));
        const k = (y * w + x) * 4;
        img.data[k] = img.data[k + 1] = img.data[k + 2] = v;
        img.data[k + 3] = 255;
      }
    g.putImageData(img, 0, 0);
  });
}
/** tileable-ish noise on a torus */
const tn = (x: number, y: number, fx: number, fy: number) =>
  noise(Math.cos(x * Math.PI * 2) * fx, Math.sin(x * Math.PI * 2) * fx, y * fy);

type Maps = { [k: string]: THREE.Texture };
let cache: Maps | null = null;

export function maps(): Maps {
  if (cache) return cache;
  const veins = canvas(256, 512, (g) => {
    const r = rng(7);
    g.fillStyle = "#ececec";
    g.fillRect(0, 0, 256, 512);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = r() > 0.5 ? "rgba(255,255,255,0.35)" : "rgba(120,100,110,0.12)";
      g.beginPath();
      g.arc(r() * 256, r() * 512, r() * 2.4, 0, 7);
      g.fill();
    }
    g.lineCap = "round";
    const line = (x: number, y: number, tx: number, ty: number, w: number, a: number) => {
      g.strokeStyle = `rgba(95,45,85,${a})`;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + (tx - x) * 0.25, y + (ty - y) * 0.7, tx, ty);
      g.stroke();
    };
    for (let i = -4; i <= 4; i++) {
      const tx = 128 + i * 30;
      line(128, 512, tx, 40 + Math.abs(i) * 30, i === 0 ? 6 : 2.6, i === 0 ? 0.55 : 0.4);
      for (let k = 0; k < 7; k++) {
        const y = 440 - k * 55;
        const x = 128 + i * 30 * (1 - y / 540);
        line(x, y, x + (r() - 0.5) * 60, y - 50 - r() * 30, 1.1, 0.3);
      }
    }
  });
  const barkH = (x: number, y: number) =>
    Math.pow(Math.abs(tn(x, y, 3.2, 3) - 0.5) * 2, 0.5) * 0.7 + tn(x, y, 9, 22) * 0.3;
  const skinH = (x: number, y: number) =>
    Math.pow(Math.abs(Math.sin((y * 14 + tn(x, y, 2, 5) * 1.6) * Math.PI)), 0.4) * 0.65 + tn(x, y, 12, 40) * 0.25;
  const scaleH = (x: number, y: number) => {
    const row = y * 14;
    const col = x * 18 + (Math.floor(row) % 2) * 0.5;
    const fx = (col % 1) - 0.5, fy = row % 1;
    return Math.max(0, 1 - Math.hypot(fx * 1.5, fy - 0.35) * 1.15) + tn(x, y, 10, 30) * 0.15;
  };
  const poreH = (x: number, y: number) => tn(x, y, 14, 46) * 0.6 + tn(x, y, 5, 14) * 0.4;

  cache = {
    veins: texture(veins, true),
    veinsBump: texture(veins),
    bark: texture(normalFrom(256, 512, barkH, 5)),
    barkC: texture(grey(256, 512, (x, y) => 0.45 + barkH(x, y) * 0.65), true),
    skin: texture(normalFrom(256, 512, skinH, 3)),
    skinC: texture(grey(256, 512, (x, y) => 0.62 + skinH(x, y) * 0.4), true),
    scale: texture(normalFrom(256, 512, scaleH, 4)),
    scaleC: texture(grey(256, 512, (x, y) => 0.48 + scaleH(x, y) * 0.55), true),
    pore: texture(normalFrom(256, 256, poreH, 3)),
    rough: texture(grey(128, 128, (x, y) => 0.6 + tn(x, y, 6, 12) * 0.5)),
  };
  return cache;
}

/** petal translucency: light bleeding through from the far side */
function translucent<T extends THREE.MeshStandardMaterial>(m: T, color: number, strength: number) {
  const uni = { uSSS: { value: new THREE.Color(color).multiplyScalar(strength) } };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uni);
    s.fragmentShader = "uniform vec3 uSSS;\n" + s.fragmentShader.replace(
      "#include <opaque_fragment>",
      `#if NUM_DIR_LIGHTS > 0
        {
          vec3 L = directionalLights[0].direction;
          float back = saturate(dot(-geometryNormal, L));
          float thru = pow(saturate(dot(geometryViewDir, -L)), 3.0);
          float rim = pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 2.5);
          outgoingLight += diffuseColor.rgb * uSSS * (back * 0.9 + thru * 0.8 + rim * 0.45 + 0.1);
        }
      #endif
      #include <opaque_fragment>`,
    );
  };
  m.customProgramCacheKey = () => "sss";
  return m;
}

export function petalMat(sss = 0xffffff, strength = 0.35, extra: THREE.MeshPhysicalMaterialParameters = {}) {
  const t = maps();
  return translucent(
    new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      map: t.veins,
      bumpMap: t.veinsBump,
      bumpScale: 1.2,
      roughness: 0.55,
      roughnessMap: t.rough,
      sheen: 0.35,
      sheenColor: new THREE.Color(0xffd9ee),
      sheenRoughness: 0.5,
      clearcoat: 0.18,
      clearcoatRoughness: 0.35,
      ...extra,
    }),
    sss,
    strength,
  );
}

export function surfaceMat(kind: "bark" | "skin" | "scale" | "pore", p: THREE.MeshPhysicalMaterialParameters = {}) {
  const t = maps();
  const base: THREE.MeshPhysicalMaterialParameters = {
    vertexColors: true,
    normalMap: t[kind],
    map: kind === "pore" ? null : t[kind + "C"],
    roughness: kind === "bark" ? 0.92 : 0.5,
    roughnessMap: t.rough,
    normalScale: new THREE.Vector2(1, 1),
  };
  if (kind === "skin") Object.assign(base, { clearcoat: 0.55, clearcoatRoughness: 0.25 });
  if (kind === "scale") Object.assign(base, { clearcoat: 0.4, clearcoatRoughness: 0.3 });
  return new THREE.MeshPhysicalMaterial({ ...base, ...p });
}

export function wetMat(p: THREE.MeshPhysicalMaterialParameters = {}) {
  return new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.12,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    normalMap: maps().pore,
    normalScale: new THREE.Vector2(0.25, 0.25),
    ...p,
  });
}

export function glowMat(color: number, intensity = 1) {
  return new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    emissive: color,
    emissiveIntensity: intensity,
    roughness: 0.25,
    clearcoat: 1,
  });
}
