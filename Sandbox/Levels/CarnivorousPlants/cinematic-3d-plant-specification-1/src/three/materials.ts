import * as THREE from "three";
import { noise3, rng } from "./geo";

export const uTime = { value: 0 };

function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void, repeat = 1) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  draw(c.getContext("2d")!, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  return t;
}

/** surface relief only (bump / roughness) — silhouettes are always real geometry */
const veinTex = canvasTex(512, (g, s) => {
  const r = rng(11);
  g.fillStyle = "#808080";
  g.fillRect(0, 0, s, s);
  g.lineCap = "round";
  const branch = (x: number, y: number, a: number, len: number, w: number) => {
    g.strokeStyle = `rgba(215,215,215,${0.25 + w * 0.09})`;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x, y);
    for (let i = 0; i < len; i += 8) {
      a += (r() - 0.5) * 0.25;
      a = a * 0.93 + (Math.PI / 2) * 0.07;
      x += Math.cos(a) * 8;
      y += Math.sin(a) * 8;
      g.lineTo(x, y);
      if (w > 1.2 && r() < 0.09) {
        g.stroke();
        branch(x, y, a + (r() > 0.5 ? 0.7 : -0.7), len * 0.4, w * 0.55);
        g.strokeStyle = `rgba(215,215,215,${0.25 + w * 0.09})`;
        g.lineWidth = w;
        g.beginPath();
        g.moveTo(x, y);
      }
    }
    g.stroke();
  };
  for (let i = 0; i < 9; i++) branch(s / 2 + (i - 4) * 16, 0, Math.PI / 2 + (i - 4) * 0.18, s * 0.95, i === 4 ? 8 : 3.5);
  for (let i = 0; i < 2500; i++) {
    g.fillStyle = r() > 0.5 ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.12)";
    g.beginPath();
    g.arc(r() * s, r() * s, 1 + r() * 2, 0, 7);
    g.fill();
  }
});
veinTex.wrapS = veinTex.wrapT = THREE.ClampToEdgeWrapping;

const barkTex = canvasTex(256, (g, s) => {
  const img = g.createImageData(s, s);
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const a = (x / s) * Math.PI * 2;
      const n = noise3(Math.cos(a) * 7, Math.sin(a) * 7, y / 38);
      const ridge = Math.pow(1 - Math.abs(n * 2 - 1), 3);
      const v = 60 + ridge * 160 + noise3(x / 3, y / 3, 1) * 35;
      img.data.set([v, v, v, 255], (y * s + x) * 4);
    }
  g.putImageData(img, 0, 0);
});

const poreTex = canvasTex(256, (g, s) => {
  const r = rng(5);
  g.fillStyle = "#777";
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 1400; i++) {
    const x = r() * s, y = r() * s, rad = 1 + r() * 4;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, r() > 0.4 ? "rgba(225,225,225,.8)" : "rgba(30,30,30,.8)");
    gr.addColorStop(1, "rgba(128,128,128,0)");
    g.fillStyle = gr;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
});

/** inject view-dependent translucency (light bleeding through thin tissue) + rim sheen */
function addSSS(m: THREE.Material, tint: number, strength: number, rim = 0.18) {
  const c = new THREE.Color(tint);
  m.onBeforeCompile = (s) => {
    s.uniforms.uSss = { value: c };
    s.uniforms.uSssK = { value: strength };
    s.uniforms.uRim = { value: rim };
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uSss; uniform float uSssK; uniform float uRim;")
      .replace(
        "#include <opaque_fragment>",
        `{
          float thru = 0.0;
          #if NUM_DIR_LIGHTS > 0
            vec3 L = directionalLights[0].direction;
            thru = pow(saturate(dot(geometryViewDir, -L)), 3.0) * 1.1 + saturate(dot(-normal, L)) * 0.6 + 0.12;
            #if NUM_DIR_LIGHTS > 1
              thru += saturate(dot(-normal, directionalLights[1].direction)) * 0.35;
            #endif
          #endif
          float fr = pow(1.0 - saturate(abs(dot(normal, geometryViewDir))), 3.0);
          outgoingLight += diffuseColor.rgb * uSss * thru * uSssK;
          outgoingLight += (diffuseColor.rgb + 0.15) * uSss * fr * uRim;
        }
        #include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => "sss";
  return m;
}

const phys = (p: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial({ vertexColors: true, ...p });
const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ vertexColors: true, ...p });

export const M = {
  petal: addSSS(
    phys({ roughness: 0.52, roughnessMap: null, bumpMap: veinTex, bumpScale: 1.6, sheen: 0.35, sheenRoughness: 0.5, sheenColor: new THREE.Color(0xffd0e8), clearcoat: 0.15, clearcoatRoughness: 0.4 }),
    0xffb0c8, 0.55,
  ) as THREE.MeshPhysicalMaterial,
  /** translucent orchid tissue */
  orchid: addSSS(
    phys({ roughness: 0.3, bumpMap: veinTex, bumpScale: 1.0, clearcoat: 0.6, clearcoatRoughness: 0.25, transparent: true, opacity: 0.9, iridescence: 0.35, iridescenceIOR: 1.3 }),
    0xffd8ee, 0.75, 0.45,
  ) as THREE.MeshPhysicalMaterial,
  leaf: addSSS(std({ roughness: 0.62, bumpMap: veinTex, bumpScale: 2.2 }), 0xc8ff70, 0.55, 0.1),
  flesh: addSSS(phys({ roughness: 0.42, bumpMap: poreTex, bumpScale: 1.4, clearcoat: 0.55, clearcoatRoughness: 0.28 }), 0xff7060, 0.25, 0.22),
  /** wet mouth interiors and tongues */
  slime: addSSS(phys({ roughness: 0.2, bumpMap: poreTex, bumpScale: 0.8, clearcoat: 1, clearcoatRoughness: 0.08 }), 0xff6080, 0.3, 0.3),
  bark: std({ roughness: 0.93, bumpMap: barkTex, bumpScale: 5, roughnessMap: null }),
  chitin: phys({ roughness: 0.36, metalness: 0.15, clearcoat: 0.7, clearcoatRoughness: 0.3, bumpMap: poreTex, bumpScale: 1.5 }),
  tooth: phys({ roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.15 }),
  honey: phys({ roughness: 0.08, metalness: 0.35, clearcoat: 1, emissive: 0x4a2c00, emissiveIntensity: 0.6 }),
  needle: phys({ roughness: 0.18, metalness: 0.85, clearcoat: 1 }),
  dew: new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.02, metalness: 0, transparent: true, opacity: 0.45, clearcoat: 1, envMapIntensity: 2.5 }),
  foliage: addSSS(std({ roughness: 0.75 }), 0xb0ff60, 0.4, 0.08),
  rock: std({ roughness: 0.9, bumpMap: barkTex, bumpScale: 2 }),
};

export function glowMat(color: number, intensity: number) {
  const m = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.22, clearcoat: 1, emissive: color, emissiveIntensity: intensity });
  // emission follows the sculpted ridges, so the organ glows from veins rather than as a flat ball
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
      totalEmissiveRadiance *= 0.12 + 2.6 * vColor.g * vColor.g;
      totalEmissiveRadiance *= 0.45 + 0.9 * pow(saturate(dot(normal, normalize(vViewPosition))), 2.0);`,
    );
  };
  m.customProgramCacheKey = () => "glow";
  return m;
}

export function mesh(g: THREE.BufferGeometry, m: THREE.Material, shadow = true) {
  const o = new THREE.Mesh(g, m);
  o.castShadow = shadow;
  o.receiveShadow = true;
  return o;
}
