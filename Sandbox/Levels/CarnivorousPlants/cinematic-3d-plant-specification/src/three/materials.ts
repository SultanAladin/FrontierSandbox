import * as THREE from "three";
import { fbm, noise3, rng } from "./util";

/** Fine surface detail (veins / pores / bark fibres). Only modulates real geometry. */
function detailTexture(kind: "vein" | "bark" | "flesh" | "leaf") {
  const S = 512;
  const cv = document.createElement("canvas");
  cv.width = cv.height = S;
  const g = cv.getContext("2d")!;
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let v = 0;
      if (kind === "bark") {
        const warp = fbm(x / 40, y / 110, 3) * 22;
        const ridge = Math.abs(Math.sin((x + warp) * 0.11));
        v = 130 + ridge * 90 + fbm(x / 6, y / 24, 1) * 90 - 50;
      } else if (kind === "flesh") {
        v = 185 + fbm(x / 22, y / 22, 2) * 70 - (noise3(x / 4, y / 4, 0) > 0.72 ? 30 : 0);
      } else {
        v = 215 + fbm(x / 14, y / 14, 5) * 50 - 18;
      }
      const i = (y * S + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.max(0, Math.min(255, v));
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  if (kind === "vein" || kind === "leaf") {
    const R = rng(kind === "vein" ? 7 : 19);
    g.lineCap = "round";
    const vein = (x: number, y: number, a: number, w: number, n: number) => {
      for (let i = 0; i < n && w > 0.35; i++) {
        const nx = x + Math.sin(a) * 14, ny = y - Math.cos(a) * 14;
        g.strokeStyle = `rgba(70,70,70,${0.18 + w * 0.07})`;
        g.lineWidth = w;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(nx, ny);
        g.stroke();
        if (R() < 0.17) vein(nx, ny, a + (R() < 0.5 ? -0.55 : 0.55), w * 0.6, n - i);
        x = nx;
        y = ny;
        a += (R() - 0.5) * 0.14;
        w *= 0.962;
      }
    };
    if (kind === "vein") for (let i = -5; i <= 5; i++) vein(S / 2 + i * 14, S, i * 0.11, 4.5 - Math.abs(i) * 0.3, 40);
    else {
      vein(S / 2, S, 0, 7, 40);
      for (let y = 450; y > 60; y -= 55) {
        vein(S / 2, y, 1.0, 3, 20);
        vein(S / 2, y, -1.0, 3, 20);
      }
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

export const TEX = {
  vein: detailTexture("vein"),
  bark: detailTexture("bark"),
  flesh: detailTexture("flesh"),
  leaf: detailTexture("leaf"),
};

/** Wrap-around back-light + rim scatter, a cheap stand-in for subsurface translucency. */
export function addSSS<T extends THREE.MeshStandardMaterial>(mat: T, strength: number): T {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSSS = { value: strength };
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uSSS;")
      .replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
        {
          #if NUM_DIR_LIGHTS > 0
          vec3 L = directionalLights[0].direction;
          float back = saturate(dot(-geometryNormal, L));
          float through = pow(saturate(dot(-geometryViewDir, L)), 3.0);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * directionalLights[0].color * uSSS * (back * 0.22 + through * 0.35);
          #endif
          float fr = pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 3.0);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * uSSS * (0.07 + fr * 0.45);
        }`
      );
  };
  mat.customProgramCacheKey = () => "sss" + strength;
  return mat;
}

const cache = new Map<string, THREE.MeshPhysicalMaterial>();
function make(key: string, p: THREE.MeshPhysicalMaterialParameters, sss = 0) {
  let m = cache.get(key);
  if (!m) {
    m = new THREE.MeshPhysicalMaterial({ vertexColors: true, ...p });
    if (sss) addSSS(m, sss);
    cache.set(key, m);
  }
  return m;
}

export const MAT = {
  petal: () =>
    make("petal", { map: TEX.vein, bumpMap: TEX.vein, bumpScale: 1.2, roughness: 0.52, sheen: 0.5, sheenRoughness: 0.4, sheenColor: new THREE.Color(0xffd8f0), clearcoat: 0.15, clearcoatRoughness: 0.35 }, 0.75),
  orchid: () =>
    make("orchid", { map: TEX.vein, bumpMap: TEX.vein, bumpScale: 0.8, roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.2, iridescence: 0.5, iridescenceIOR: 1.3, transparent: true, opacity: 0.93 }, 1.0),
  leaf: () => make("leaf", { map: TEX.leaf, bumpMap: TEX.leaf, bumpScale: 2, roughness: 0.62, clearcoat: 0.12 }, 0.5),
  bark: () => make("bark", { map: TEX.bark, bumpMap: TEX.bark, bumpScale: 5, roughness: 0.92 }),
  flesh: () => make("flesh", { map: TEX.flesh, bumpMap: TEX.flesh, bumpScale: 2.5, roughness: 0.46, clearcoat: 0.35, clearcoatRoughness: 0.3 }, 0.35),
  wet: () => make("wet", { map: TEX.flesh, bumpMap: TEX.flesh, bumpScale: 1.5, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.08 }, 0.3),
  horn: () => make("horn", { roughness: 0.3, clearcoat: 0.5, clearcoatRoughness: 0.2 }),
  nectar: () =>
    make("nectar", { vertexColors: false, color: 0xffb818, roughness: 0.04, metalness: 0.1, clearcoat: 1, transparent: true, opacity: 0.85, emissive: 0x6a3800, emissiveIntensity: 0.6 }),
  slime: () =>
    make("slime", { vertexColors: false, color: 0xd8f4e8, roughness: 0.02, clearcoat: 1, transparent: true, opacity: 0.45 }),
  needle: () => make("needle", { roughness: 0.16, metalness: 0.75, clearcoat: 1 }),
};

/** Glow materials are unique per plant so their intensity can be animated. */
export function glowMat(color: number, intensity: number) {
  const m = new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.25, clearcoat: 1, emissive: color, emissiveIntensity: intensity,
  });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      "#include <emissivemap_fragment>\ntotalEmissiveRadiance *= 0.15 + vColor.rgb * 1.5;"
    );
  };
  m.customProgramCacheKey = () => "glow";
  return m;
}
