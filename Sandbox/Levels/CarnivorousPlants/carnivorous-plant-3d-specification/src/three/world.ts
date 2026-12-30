import * as THREE from "three";
import { blobGeo, hornGeo, instanced, merge, mesh, petalGeo, tubeGeo, type PetalSpec } from "./geo";
import { glow, organic, petalMaterial, skinTextures } from "./materials";
import { V, fbm, rng, spline } from "./util";

export const wind = { value: 0 };

/** vertex sway for instanced vegetation */
function windy<T extends THREE.Material>(mat: T, strength = 0.07): T {
  const prev = mat.onBeforeCompile.bind(mat);
  const key = mat.customProgramCacheKey();
  mat.onBeforeCompile = (sh, r) => {
    prev(sh, r);
    sh.uniforms.uWind = wind;
    sh.vertexShader =
      "uniform float uWind;\n" +
      sh.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float ph = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.9;
          float hh = max(position.y, 0.0) + abs(position.z) * 0.25;
          transformed.x += sin(uWind * 1.7 + ph) * hh * hh * ${strength.toFixed(3)};
          transformed.z += cos(uWind * 1.3 + ph) * hh * hh * ${(strength * 0.6).toFixed(3)};
        #endif`,
      );
  };
  mat.customProgramCacheKey = () => key + "wind" + strength;
  return mat;
}

export function groundHeight(x: number, z: number) {
  const d = Math.hypot(x, z);
  const hill = Math.max(0, d - 18);
  return (fbm(x * 0.12 + 9, z * 0.12 + 4) - 0.5) * 0.35 + hill * hill * 0.035;
}

const paint = (stops: [number, string][], vein = "#ffffff", seed = 1, alpha = 0.25) => ({
  inner: stops,
  outer: stops,
  vein,
  veinAlpha: alpha,
  seed,
});

interface Part {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
}

/** place clusters of an ordinary plant around the field */
function scatter(
  scene: THREE.Object3D,
  parts: Part[],
  spots: { p: THREE.Vector3; s: number; r: number; t?: number }[],
  shadow = true,
) {
  const e = new THREE.Object3D();
  for (const part of parts) {
    const m = instanced(part.geo, part.mat, spots.length);
    m.castShadow = shadow;
    spots.forEach((s, i) => {
      e.position.copy(s.p);
      e.rotation.set((s.t ?? 0) * 0.3, s.r, s.t ?? 0);
      e.scale.setScalar(s.s);
      e.updateMatrix();
      m.setMatrixAt(i, e.matrix);
    });
    scene.add(m);
  }
}

function whorl(spec: PetalSpec, n: number, y: number, offset = 0, radius = 0.02) {
  const list: THREE.BufferGeometry[] = [];
  const base = petalGeo({ nu: 9, nv: 4, ...spec });
  for (let i = 0; i < n; i++) {
    const g = base.clone();
    g.translate(0, 0, radius);
    g.rotateY((i / n) * Math.PI * 2 + offset);
    g.translate(0, y, 0);
    list.push(g);
  }
  base.dispose();
  return merge(list);
}

function decoys(scene: THREE.Object3D, keep: (x: number, z: number, m?: number) => boolean, spots: THREE.Vector3[]) {
  const r = rng(101);
  const stemMat = windy(organic("#3c6a28", { rough: 0.6, sss: 0.4 }));
  const leafMat = windy(
    petalMaterial(paint([[0, "#16300e"], [0.6, "#3f7428"], [1, "#8ab048"]], "#cfe890", 3, 0.4), { sss: 0.6, rough: 0.55 }),
  );
  const pm = (stops: [number, string][], vein: string, seed: number) =>
    windy(petalMaterial(paint(stops, vein, seed, 0.3), { sss: 0.75, rough: 0.5 }));

  const stem = (h: number) =>
    tubeGeo((s, o) => o.set(Math.sin(s * 2.5) * 0.08, s * h, 0), (s) => 0.028 - 0.012 * s, 10, 7);
  const basal = whorl({ length: 0.62, width: 0.19, lift: 0.95, curl: -1.3, cup: 0.5, thick: 0.02 }, 6, 0, 0.3);

  // Patches around each predator copy its disguise colours
  const around = (center: THREE.Vector3, n: number, min: number, max: number, smin: number, smax: number) =>
    Array.from({ length: n }, () => {
      const a = r() * 7,
        d = min + r() * (max - min);
      const x = center.x + Math.cos(a) * d,
        z = center.z + Math.sin(a) * d;
      return { p: V(x, groundHeight(x, z) - 0.02, z), s: smin + r() * (smax - smin), r: r() * 7, t: (r() - 0.5) * 0.2 };
    });
  const anywhere = (n: number, smin: number, smax: number) => {
    const out: { p: THREE.Vector3; s: number; r: number; t: number }[] = [];
    while (out.length < n) {
      const x = (r() - 0.5) * 38,
        z = (r() - 0.5) * 38;
      if (!keep(x, z)) continue;
      out.push({ p: V(x, groundHeight(x, z) - 0.02, z), s: smin + r() * (smax - smin), r: r() * 7, t: (r() - 0.5) * 0.2 });
    }
    return out;
  };

  // tulips (mimic the Snapper bud)
  scatter(
    scene,
    [
      { geo: stem(0.85), mat: stemMat },
      { geo: basal, mat: leafMat },
      {
        geo: whorl({ length: 0.42, width: 0.3, lift: 1.05, curl: 0.85, cup: 0.8, thick: 0.022, k: 0.9 }, 5, 0.83, 0, 0.03).translate(0.05, 0, 0),
        mat: pm([[0, "#c8c890"], [0.4, "#f6efe8"], [1, "#c8589a"]], "#b06090", 4),
      },
    ],
    [...around(spots[0], 16, 2.3, 4, 0.8, 1.7), ...anywhere(18, 0.6, 1.2)],
  );
  // hibiscus (mimic Honeyneedle)
  scatter(
    scene,
    [
      { geo: stem(1.1), mat: stemMat },
      { geo: basal, mat: leafMat },
      {
        geo: whorl({ length: 0.36, width: 0.32, lift: 0.3, curl: 0.35, cup: 0.25, thick: 0.018, k: 1.15, m: 0.55, ruffle: 0.02 }, 6, 1.1).translate(0.05, 0, 0),
        mat: pm([[0, "#5a0a50"], [0.4, "#d24a70"], [1, "#f49a96"]], "#70106a", 5),
      },
      { geo: hornGeo(V(0.05, 1.1, 0), V(0, 1, 0.2), V(0.15, 0, 0), 0.34, 0.025, 8, 7), mat: windy(organic("#e0a820", { rough: 0.3, coat: 0.6 })) },
    ],
    [...around(spots[1], 18, 3.6, 5.4, 0.7, 1.2), ...anywhere(14, 0.6, 1)],
  );
  // rosette buds (mimic the buried Burrower)
  scatter(
    scene,
    [
      { geo: whorl({ length: 0.75, width: 0.27, lift: 0.6, curl: -0.8, cup: 0.45, thick: 0.025, serr: 0.2 }, 8, 0, 0, 0.15), mat: leafMat },
      {
        geo: whorl({ length: 0.45, width: 0.2, lift: 1.15, curl: 0.7, cup: 0.7, thick: 0.035 }, 7, 0.06, 0, 0.07),
        mat: pm([[0, "#5a0818"], [0.5, "#d8302c"], [1, "#e8208a"]], "#80001c", 6),
      },
    ],
    [...around(spots[2], 18, 1.8, 4.5, 0.6, 1.1), ...anywhere(14, 0.45, 0.9)],
  );
  // pink star lilies + green glow-berries (mimic the Lily)
  scatter(
    scene,
    [
      { geo: stem(0.7), mat: stemMat },
      { geo: basal, mat: leafMat },
      {
        geo: whorl({ length: 0.4, width: 0.22, lift: 0.65, curl: -0.25, cup: 0.4, thick: 0.018 }, 7, 0.69).translate(0.05, 0, 0),
        mat: pm([[0, "#60102c"], [0.45, "#e870b0"], [1, "#c8488e"]], "#8a1458", 7),
      },
    ],
    [...around(spots[3], 14, 2.6, 4.5, 0.8, 1.4), ...anywhere(16, 0.5, 1)],
  );
  const berry = blobGeo(0.1, 0.2, 4, 2).translate(0, 0.1, 0);
  scatter(scene, [{ geo: berry, mat: glow("#21d858", 0.45) }], [...around(spots[3], 30, 1.9, 4.2, 0.5, 1.3), ...anywhere(36, 0.3, 0.8)], false);
  // white orchids (mimic the Orchid)
  scatter(
    scene,
    [
      { geo: stem(1.25), mat: stemMat },
      { geo: basal, mat: leafMat },
      {
        geo: whorl({ length: 0.45, width: 0.36, lift: 0.35, curl: -0.55, cup: 0.35, thick: 0.015, k: 0.95, m: 0.65 }, 5, 1.24).translate(0.05, 0, 0),
        mat: pm([[0, "#8a2068"], [0.4, "#f8eaf6"], [1, "#d070b0"]], "#b0489a", 8),
      },
    ],
    [...around(spots[4], 17, 2.2, 4.3, 0.8, 1.6), ...anywhere(10, 0.6, 1.1)],
  );
  // bramble canes + pink blossoms (mimic the Vine-Runner)
  const canes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const a = i * 1.7;
    const p = spline([V(0, -0.1, 0), V(Math.cos(a) * 0.4, 0.65, Math.sin(a) * 0.4), V(Math.cos(a) * 1.1, 0.5, Math.sin(a) * 1.1), V(Math.cos(a) * 1.45, -0.05, Math.sin(a) * 1.45)]);
    canes.push(tubeGeo(p, (s) => 0.06 * (1 - s * 0.5), 24, 8));
    for (let k = 1; k < 10; k++) {
      const q = p(k / 10, V());
      canes.push(hornGeo(q, V(Math.sin(k * 2.4), 0.7, Math.cos(k * 2.4)), V(), 0.14, 0.025, 4, 6));
    }
  }
  scatter(
    scene,
    [{ geo: merge(canes), mat: windy(organic("#8a3a62", { rough: 0.55, coat: 0.3 }), 0.02) }],
    [...around(spots[5], 9, 3, 5, 0.7, 1.2), ...anywhere(9, 0.6, 1)],
  );
  scatter(
    scene,
    [
      { geo: stem(0.6), mat: stemMat },
      {
        geo: whorl({ length: 0.45, width: 0.22, lift: 1.15, curl: 0.55, tipCurl: -1, cup: 0.6, thick: 0.025 }, 6, 0.58).translate(0.05, 0, 0),
        mat: pm([[0, "#500830"], [0.5, "#f02c6c"], [1, "#e81870"]], "#8a0448", 9),
      },
    ],
    [...around(spots[5], 14, 2.6, 4.6, 0.8, 1.4), ...anywhere(8, 0.6, 1)],
  );

  // ferns with solid leaflets
  const fern: THREE.BufferGeometry[] = [];
  const leaflet = petalGeo({ length: 0.24, width: 0.07, curl: -0.6, cup: 0.5, thick: 0.014, serr: 0.3, serrN: 4, nu: 5, nv: 2 });
  for (let f = 0; f < 7; f++) {
    const a = (f / 7) * Math.PI * 2;
    const p = spline([V(0, 0, 0), V(Math.cos(a) * 0.35, 0.65, Math.sin(a) * 0.35), V(Math.cos(a) * 0.85, 0.7, Math.sin(a) * 0.85), V(Math.cos(a) * 1.2, 0.3, Math.sin(a) * 1.2)]);
    fern.push(tubeGeo(p, (s) => 0.018 * (1 - s) + 0.004, 16, 6));
    for (let k = 1; k < 10; k++) {
      const s = k / 10.5;
      const q = p(s, V());
      for (const side of [-1, 1]) {
        const g = leaflet.clone();
        g.scale(1, 1, 1.15 - s * 0.7);
        g.rotateY(Math.PI / 2 - a + side * 1.15);
        g.translate(q.x, q.y, q.z);
        fern.push(g);
      }
    }
  }
  scatter(scene, [{ geo: merge(fern), mat: leafMat }], anywhere(60, 0.5, 1.35), false);
  // broad leaf clumps
  scatter(
    scene,
    [{ geo: whorl({ length: 0.9, width: 0.42, lift: 0.95, curl: -1.6, cup: 0.45, thick: 0.03, k: 0.9 }, 7, 0, 0), mat: leafMat }],
    anywhere(45, 0.4, 1.1),
    false,
  );
  // blue & orange wildflower clusters as in the jungle reference
  for (const [col, seed] of [["#2a60ff", 11], ["#ff9a20", 12]] as const) {
    const list: THREE.BufferGeometry[] = [];
    const stems: THREE.BufferGeometry[] = [];
    const rr = rng(seed);
    for (let i = 0; i < 7; i++) {
      const x = (rr() - 0.5) * 0.7,
        z = (rr() - 0.5) * 0.7,
        h = 0.2 + rr() * 0.3;
      stems.push(tubeGeo((s, o) => o.set(x * s, h * s, z * s), () => 0.008, 4, 5));
      list.push(whorl({ length: 0.09, width: 0.065, lift: 0.4, thick: 0.012, nu: 6, nv: 4 }, 5, h, i).translate(x, 0, z));
    }
    scatter(
      scene,
      [
        { geo: merge(stems), mat: stemMat },
        { geo: merge(list), mat: windy(organic(col, { rough: 0.45, emissive: col, emissiveIntensity: 0.25, sss: 0.7 })) },
      ],
      anywhere(70, 0.7, 1.4),
      false,
    );
  }
}

export function buildWorld(scene: THREE.Scene, plantSpots: THREE.Vector3[]) {
  const r = rng(7);
  const keep = (x: number, z: number, m = 2.2) =>
    plantSpots.every((p) => Math.hypot(p.x - x, p.z - z) > m) && Math.hypot(x, z) < 20;

  // ground
  const soil = skinTextures("soil", "#1c2410", "#465e20", "#54391c", 77);
  const gmat = new THREE.MeshStandardMaterial({ map: soil.map, bumpMap: soil.bump, bumpScale: 3, roughness: 1, color: "#b8c8a0" });
  soil.map.repeat.set(30, 30);
  soil.bump.repeat.set(30, 30);
  const gg = new THREE.PlaneGeometry(90, 90, 180, 180);
  gg.rotateX(-Math.PI / 2);
  const gp = gg.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < gp.count; i++) gp.setY(i, groundHeight(gp.getX(i), gp.getZ(i)));
  gg.computeVertexNormals();
  const ground = mesh(gg, gmat);
  ground.castShadow = false;
  ground.name = "ground";
  scene.add(ground);

  // volumetric grass blades (triangular cross-section, curved)
  const blades: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4,
      lean = 0.1 + r() * 0.2,
      h = 0.2 + r() * 0.28;
    blades.push(
      tubeGeo(
        (s, o) => o.set(Math.cos(a) * (0.04 + s * s * lean), s * h - s * s * s * 0.04, Math.sin(a) * (0.04 + s * s * lean)),
        (s) => 0.016 * (1 - s) + 0.001,
        4,
        3,
      ),
    );
  }
  const clump = merge(blades);
  const gmatB = windy(new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.7 }), 0.35);
  const N = 5500;
  const grass = instanced(clump, gmatB, N);
  grass.castShadow = false;
  const e = new THREE.Object3D(),
    col = new THREE.Color();
  for (let i = 0; i < N; i++) {
    let x = 0,
      z = 0;
    do {
      x = (r() - 0.5) * 44;
      z = (r() - 0.5) * 44;
    } while (plantSpots.some((p) => Math.hypot(p.x - x, p.z - z) < 0.8));
    e.position.set(x, groundHeight(x, z) - 0.02, z);
    e.rotation.y = r() * 7;
    e.scale.setScalar(0.55 + fbm(x * 0.3, z * 0.3) * 1.2);
    e.updateMatrix();
    grass.setMatrixAt(i, e.matrix);
    grass.setColorAt(i, col.setHSL(0.2 + fbm(x * 0.2 + 3, z * 0.2) * 0.14, 0.6, 0.14 + r() * 0.14));
  }
  scene.add(grass);

  decoys(scene, keep, plantSpots);

  // rocks & mushrooms
  const rockMat = organic("#46504a", { rough: 0.9, tex: skinTextures("fiber", "#303830", "#788070", "#4a6a2a", 5), bump: 5 });
  const rock = blobGeo(1, 0.35, 2.2, 3);
  const rocks = instanced(rock, rockMat, 70);
  for (let i = 0; i < 70; i++) {
    let x = 0,
      z = 0;
    do {
      x = (r() - 0.5) * 40;
      z = (r() - 0.5) * 40;
    } while (!keep(x, z));
    e.position.set(x, groundHeight(x, z), z);
    e.rotation.set(r() * 0.5, r() * 7, r() * 0.5);
    const s = 0.08 + r() * r() * 0.5;
    e.scale.set(s, s * 0.65, s);
    e.updateMatrix();
    rocks.setMatrixAt(i, e.matrix);
  }
  scene.add(rocks);

  // perimeter jungle: twisted trunks, giant serrated blades, canopy
  const bark = organic("#8a8272", { tex: skinTextures("bark", "#101410", "#46503c", "#2a4a20", 90), rough: 0.95, bump: 10, repeat: [3, 0.35] });
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + r() * 0.15;
    const d = 22 + r() * 7;
    const x = Math.cos(a) * d,
      z = Math.sin(a) * d,
      y = groundHeight(x, z);
    const p = spline([V(x, y - 1, z), V(x + r() * 2 - 1, y + 4, z + r() * 2 - 1), V(x + r() * 4 - 2, y + 9, z + r() * 4 - 2), V(x * 0.82 + r() * 4 - 2, y + 13 + r() * 3, z * 0.82)]);
    const R = 0.5 + r() * 0.6;
    scene.add(mesh(tubeGeo(p, (s, an) => R * (1 - 0.65 * s) * (1 + 0.18 * Math.sin(an * 5 + s * 14) + Math.max(0, 0.15 - s) * 5), 40, 16), bark));
  }
  const giant = windy(petalMaterial(paint([[0, "#081a10"], [0.5, "#154a26"], [1, "#5a8a30"]], "#80c060", 20, 0.35), { sss: 0.7, rough: 0.5 }), 0.004);
  const blade = petalGeo({ length: 5.5, width: 1.15, lift: 1.25, curl: -1.0, tipCurl: -1.4, cup: 0.7, thick: 0.14, serr: 0.35, serrN: 11, k: 0.6, nu: 40, nv: 8, teeth: { n: 12, len: 0.35, r: 0.07, from: 0.15, to: 0.9 } });
  const spots: { p: THREE.Vector3; s: number; r: number; t: number }[] = [];
  for (let i = 0; i < 100; i++) {
    const a = r() * Math.PI * 2,
      d = 17.5 + r() * 7;
    const x = Math.cos(a) * d,
      z = Math.sin(a) * d;
    spots.push({ p: V(x, groundHeight(x, z) - 0.4, z), s: 0.45 + r() * 0.75, r: r() * 7, t: (r() - 0.5) * 0.4 });
  }
  scatter(scene, [{ geo: blade, mat: giant }], spots, false);
  const canopyLeaf = whorl({ length: 1.5, width: 0.75, lift: 0.25, curl: -0.8, cup: 0.35, thick: 0.05 }, 6, 0, 0);
  const canopy: { p: THREE.Vector3; s: number; r: number; t: number }[] = [];
  for (let i = 0; i < 260; i++) {
    const a = r() * Math.PI * 2,
      d = 20 + r() * 12;
    canopy.push({ p: V(Math.cos(a) * d, 3 + r() * 13 + (d - 20) * 0.3, Math.sin(a) * d), s: 0.8 + r() * 1.3, r: r() * 7, t: (r() - 0.5) * 1.6 });
  }
  scatter(scene, [{ geo: canopyLeaf, mat: windy(organic("#1c4a2a", { rough: 0.8, sss: 0.8 }), 0.01) }], canopy, false);

  // drifting spores (tiny solid seeds)
  const spore = instanced(new THREE.IcosahedronGeometry(0.018, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color("#c8ffd0").multiplyScalar(1.7) }), 320);
  spore.castShadow = false;
  const seeds = Array.from({ length: 320 }, () => V((r() - 0.5) * 34, 0.3 + r() * 5, (r() - 0.5) * 34));
  scene.add(spore);
  const m4 = new THREE.Matrix4();
  return (t: number) => {
    wind.value = t;
    seeds.forEach((s, i) => {
      const k = 0.4 + 0.6 * Math.abs(Math.sin(t * 0.8 + i));
      m4.makeScale(k, k, k).setPosition(s.x + Math.sin(t * 0.3 + i) * 0.7, s.y + Math.sin(t * 0.5 + i * 2) * 0.35, s.z + Math.cos(t * 0.27 + i) * 0.7);
      spore.setMatrixAt(i, m4);
    });
    spore.instanceMatrix.needsUpdate = true;
  };
}
