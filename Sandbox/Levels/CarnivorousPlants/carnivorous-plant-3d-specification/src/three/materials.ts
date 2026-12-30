import * as THREE from "three";
import { rng, lerp, noise2 } from "./util";

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!] as const;
}
function tex(c: HTMLCanvasElement, color = true) {
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export interface PetalPaint {
  /** stops from base (0) to tip (1) */
  inner: [number, string][];
  outer: [number, string][];
  vein?: string;
  veinAlpha?: number;
  veins?: number;
  speckle?: string;
  speckleN?: number;
  speckleMax?: number; // up to which u
  edge?: string;
  mid?: string;
  seed?: number;
}

/** paints the petal atlas (left = inner face, right = outer face) and a bump map */
export function petalTextures(p: PetalPaint) {
  const W = 512,
    H = 512;
  const [c, g] = canvas(W * 2, H);
  const [bc, bg] = canvas(W * 2, H);
  bg.fillStyle = "#808080";
  bg.fillRect(0, 0, W * 2, H);
  const r = rng(p.seed ?? 5);
  [p.inner, p.outer].forEach((stops, half) => {
    const ox = half * W;
    const gr = g.createLinearGradient(0, H, 0, 0);
    stops.forEach(([s, col]) => gr.addColorStop(s, col));
    g.fillStyle = gr;
    g.fillRect(ox, 0, W, H);
    g.save();
    g.beginPath();
    g.rect(ox, 0, W, H);
    g.clip();
    // mottling
    for (let i = 0; i < 900; i++) {
      g.fillStyle = r() > 0.5 ? "rgba(255,255,255,0.04)" : "rgba(40,0,30,0.05)";
      g.beginPath();
      g.ellipse(ox + r() * W, r() * H, 3 + r() * 9, 8 + r() * 22, 0, 0, 7);
      g.fill();
    }
    if (p.edge) {
      for (const [x0, x1] of [
        [0, W * 0.22],
        [W, W * 0.78],
      ]) {
        const e = g.createLinearGradient(ox + x0, 0, ox + x1, 0);
        e.addColorStop(0, p.edge);
        e.addColorStop(1, "rgba(0,0,0,0)");
        g.fillStyle = e;
        g.fillRect(ox, 0, W, H);
      }
    }
    // veins
    const n = p.veins ?? 9;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1) - 0.5;
      const x0 = ox + W / 2 + t * W * 0.22;
      const x2 = ox + W / 2 + t * W * 1.05;
      const y2 = H * (0.02 + Math.abs(t) * 0.55);
      const draw = (ctx: CanvasRenderingContext2D, style: string, a: number) => {
        ctx.strokeStyle = style;
        ctx.globalAlpha = a;
        ctx.lineCap = "round";
        ctx.lineWidth = i === (n - 1) / 2 ? 9 : 4.5;
        ctx.beginPath();
        ctx.moveTo(x0, H);
        ctx.quadraticCurveTo(x0 + t * W * 0.3, H * 0.55, x2, y2);
        ctx.stroke();
        for (let k = 0; k < 6; k++) {
          const s = 0.2 + k * 0.12;
          const bx = lerp(lerp(x0, x0 + t * W * 0.3, s), lerp(x0 + t * W * 0.3, x2, s), s);
          const by = lerp(lerp(H, H * 0.55, s), lerp(H * 0.55, y2, s), s);
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          const dir = k % 2 ? 1 : -1;
          ctx.quadraticCurveTo(bx + dir * 18, by - 18, bx + dir * 34, by - 52);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      };
      if (p.vein) draw(g, p.vein, p.veinAlpha ?? 0.5);
      draw(bg, "#d8d8d8", 0.8);
    }
    if (p.mid) {
      const m = g.createRadialGradient(ox + W / 2, H, 10, ox + W / 2, H, H * 0.45);
      m.addColorStop(0, p.mid);
      m.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = m;
      g.fillRect(ox, 0, W, H);
    }
    if (p.speckle) {
      g.fillStyle = p.speckle;
      const um = p.speckleMax ?? 0.55;
      for (let i = 0; i < (p.speckleN ?? 220); i++) {
        const u = Math.pow(r(), 1.5) * um;
        const x = ox + W / 2 + (r() - 0.5) * W * (0.35 + u);
        const rad = 1.5 + r() * 6 * (1 - u / um);
        g.beginPath();
        g.ellipse(x, H * (1 - u), rad * 0.7, rad * 1.5, 0, 0, 7);
        g.fill();
      }
    }
    g.restore();
  });
  for (let i = 0; i < 5000; i++) {
    bg.fillStyle = r() > 0.5 ? "rgba(255,255,255,0.18)" : "rgba(0,0,0,0.18)";
    bg.beginPath();
    bg.arc(r() * W * 2, r() * H, 1 + r() * 2, 0, 7);
    bg.fill();
  }
  return { map: tex(c), bump: tex(bc, false) };
}

/** tiling organic surface textures */
export function skinTextures(
  kind: "bark" | "ring" | "scale" | "fiber" | "soil",
  dark: string,
  light: string,
  accent?: string,
  seed = 3,
) {
  const S = 512;
  const [c, g] = canvas(S, S);
  const [bc, bg] = canvas(S, S);
  const r = rng(seed);
  g.fillStyle = dark;
  g.fillRect(0, 0, S, S);
  bg.fillStyle = "#606060";
  bg.fillRect(0, 0, S, S);
  const wrap = (fn: (ox: number, oy: number) => void) => {
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) fn(ox, oy);
  };
  if (kind === "soil") {
    for (let i = 0; i < 2600; i++) {
      const x = r() * S,
        y = r() * S,
        rad = 1 + r() * r() * 11,
        a = r();
      const col = a > 0.6 ? light : accent && a < 0.2 ? accent : "#14100a";
      wrap((ox, oy) => {
        g.fillStyle = col;
        g.globalAlpha = 0.55;
        g.beginPath();
        g.ellipse(x + ox, y + oy, rad, rad * 0.7, a * 7, 0, 7);
        g.fill();
        g.globalAlpha = 1;
        bg.fillStyle = a > 0.45 ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.45)";
        bg.beginPath();
        bg.ellipse(x + ox, y + oy, rad, rad * 0.7, a * 7, 0, 7);
        bg.fill();
      });
    }
  } else if (kind === "bark" || kind === "fiber") {
    const n = kind === "bark" ? 420 : 700;
    for (let i = 0; i < n; i++) {
      const x = r() * S,
        y = r() * S,
        len = 30 + r() * 180,
        w = kind === "bark" ? 2 + r() * 11 : 1 + r() * 4,
        bend = (r() - 0.5) * 50,
        a = r();
      wrap((ox, oy) => {
        for (const [ctx, col] of [
          [g, a > 0.55 ? light : accent && a < 0.08 ? accent : "#120a08"],
          [bg, a > 0.55 ? "#e0e0e0" : "#101010"],
        ] as const) {
          ctx.strokeStyle = col;
          ctx.globalAlpha = 0.5;
          ctx.lineWidth = w;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(x + ox, y + oy);
          ctx.quadraticCurveTo(x + ox + bend, y + oy + len / 2, x + ox, y + oy + len);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      });
    }
  } else if (kind === "ring") {
    for (let y = 0; y < S; y += 32) {
      const gr = g.createLinearGradient(0, y, 0, y + 32);
      gr.addColorStop(0, dark);
      gr.addColorStop(0.5, light);
      gr.addColorStop(1, dark);
      g.fillStyle = gr;
      g.fillRect(0, y, S, 32);
      const b = bg.createLinearGradient(0, y, 0, y + 32);
      b.addColorStop(0, "#000");
      b.addColorStop(0.5, "#fff");
      b.addColorStop(1, "#000");
      bg.fillStyle = b;
      bg.fillRect(0, y, S, 32);
    }
    for (let i = 0; i < 500; i++) {
      const x = r() * S,
        y = r() * S;
      g.strokeStyle = accent ?? light;
      g.globalAlpha = 0.35;
      g.lineWidth = 1 + r() * 3;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (r() - 0.5) * 16, y + 10 + r() * 40);
      g.stroke();
      g.globalAlpha = 1;
    }
  } else {
    const R = 32;
    for (let row = 0; row < S / (R * 0.75) + 1; row++)
      for (let col = 0; col < S / R; col++) {
        const x = col * R + (row % 2) * (R / 2),
          y = row * R * 0.75;
        const shade = r();
        for (const ox of [-S, 0]) {
          const gr = g.createRadialGradient(x + ox, y - 8, 2, x + ox, y, R * 0.75);
          gr.addColorStop(0, shade > 0.8 && accent ? accent : light);
          gr.addColorStop(1, dark);
          g.fillStyle = gr;
          g.beginPath();
          g.arc(x + ox, y, R * 0.58, 0, Math.PI);
          g.lineTo(x + ox, y - R * 0.6);
          g.closePath();
          g.fill();
          const b = bg.createRadialGradient(x + ox, y, 2, x + ox, y, R * 0.6);
          b.addColorStop(0, "#fff");
          b.addColorStop(1, "#111");
          bg.fillStyle = b;
          bg.beginPath();
          bg.arc(x + ox, y, R * 0.58, 0, Math.PI);
          bg.lineTo(x + ox, y - R * 0.6);
          bg.closePath();
          bg.fill();
        }
      }
  }
  const img = bg.getImageData(0, 0, S, S);
  for (let i = 0; i < img.data.length; i += 4) {
    const x = (i / 4) % S,
      y = Math.floor(i / 4 / S);
    const n = (noise2(x / 7, y / 7) - 0.5) * 60;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  bg.putImageData(img, 0, 0);
  return { map: tex(c), bump: tex(bc, false) };
}

/** adds light transmission + velvet rim to a PBR material (subsurface look) */
export function translucent<T extends THREE.MeshStandardMaterial>(
  mat: T,
  amount: number,
  tint = "#ffffff",
): T {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSSS = { value: amount };
    sh.uniforms.uTint = { value: new THREE.Color(tint) };
    sh.fragmentShader =
      "uniform float uSSS;\nuniform vec3 uTint;\n" +
      sh.fragmentShader.replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
        {
          vec3 Vd = normalize(vViewPosition);
          vec3 sc = diffuseColor.rgb * uTint;
          #if NUM_DIR_LIGHTS > 0
            vec3 Ld = directionalLights[0].direction;
            float back = saturate(dot(-normal, Ld)) * 0.7 + pow(saturate(dot(-Vd, Ld)), 3.0);
            reflectedLight.directDiffuse += sc * directionalLights[0].color * back * uSSS * 0.28;
          #endif
          float rim = pow(1.0 - saturate(abs(dot(normal, Vd))), 3.0);
          reflectedLight.indirectDiffuse += sc * (rim * 0.55 + 0.07) * uSSS;
        }`,
      );
  };
  mat.customProgramCacheKey = () => "sss";
  return mat;
}

export function petalMaterial(
  paint: PetalPaint,
  opts: {
    sss?: number;
    rough?: number;
    coat?: number;
    bump?: number;
    emissive?: number;
    opacity?: number;
    sheen?: string;
  } = {},
) {
  const t = petalTextures(paint);
  const m = new THREE.MeshPhysicalMaterial({
    map: t.map,
    bumpMap: t.bump,
    bumpScale: opts.bump ?? 2.2,
    roughness: opts.rough ?? 0.55,
    roughnessMap: t.bump,
    clearcoat: opts.coat ?? 0.15,
    clearcoatRoughness: 0.35,
    sheen: 0.5,
    sheenColor: new THREE.Color(opts.sheen ?? "#ffc4ea"),
    sheenRoughness: 0.5,
    emissive: new THREE.Color("#ffffff"),
    emissiveMap: t.map,
    emissiveIntensity: opts.emissive ?? 0.02,
  });
  // roughness map centre is grey (0.5) – compensate
  m.roughness = Math.min(1, (opts.rough ?? 0.55) * 1.7);
  if (opts.opacity !== undefined && opts.opacity < 1) {
    m.transparent = true;
    m.opacity = opts.opacity;
  }
  return translucent(m, opts.sss ?? 0.8);
}

export function organic(
  color: string,
  o: {
    rough?: number;
    coat?: number;
    tex?: { map: THREE.Texture; bump: THREE.Texture };
    bump?: number;
    repeat?: [number, number];
    sss?: number;
    emissive?: string;
    emissiveIntensity?: number;
  } = {},
) {
  const m = new THREE.MeshPhysicalMaterial({
    color,
    roughness: o.rough ?? 0.6,
    clearcoat: o.coat ?? 0,
    clearcoatRoughness: 0.2,
    emissive: new THREE.Color(o.emissive ?? "#000000"),
    emissiveIntensity: o.emissiveIntensity ?? 1,
  });
  if (o.tex) {
    const map = o.tex.map.clone(),
      bump = o.tex.bump.clone();
    const [rx, ry] = o.repeat ?? [2, 1];
    map.repeat.set(rx, ry);
    bump.repeat.set(rx, ry);
    m.map = map;
    m.bumpMap = bump;
    m.bumpScale = o.bump ?? 4;
  }
  return o.sss ? translucent(m, o.sss) : m;
}

export function glow(color: string, intensity = 2) {
  const m = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(color).multiplyScalar(0.35),
    emissive: color,
    emissiveIntensity: intensity,
    roughness: 0.25,
    clearcoat: 1,
  });
  // veined, uneven bioluminescence
  m.onBeforeCompile = (sh) => {
    sh.vertexShader =
      "varying vec3 vObj;\n" +
      sh.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvObj = position;");
    sh.fragmentShader =
      "varying vec3 vObj;\n" +
      sh.fragmentShader.replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        vec3 q = vObj * 17.0;
        float n = sin(q.x + sin(q.y*1.3)*2.0) * sin(q.y + sin(q.z*1.1)*2.0) * sin(q.z + sin(q.x)*2.0);
        float face = saturate(dot(normal, normalize(vViewPosition)));
        totalEmissiveRadiance *= 0.25 + 0.9 * pow(face, 2.0) + smoothstep(0.15, 0.0, abs(n)) * 0.7;`,
      );
  };
  m.customProgramCacheKey = () => "glow";
  return m;
}

export const slime = (color: string, opacity = 0.7) =>
  new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.04,
    clearcoat: 1,
    transparent: true,
    opacity,
    emissive: color,
    emissiveIntensity: 0.12,
    envMapIntensity: 2,
  });

export const ivory = () =>
  new THREE.MeshPhysicalMaterial({
    color: "#e9dfc3",
    roughness: 0.28,
    clearcoat: 0.6,
    emissive: "#3a3020",
    emissiveIntensity: 0.25,
  });
