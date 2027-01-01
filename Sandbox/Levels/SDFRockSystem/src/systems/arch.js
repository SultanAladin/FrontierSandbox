/**
 * Arch & Bridge system — spans across the gorge.
 *
 * The spans are the system: a tall natural arch (spline of unioned spheres,
 * buttressed feet, thinned crown, caprock slabs) thrown across the gorge at
 * the north bend, a second smaller arch downstream, and a rock bridge deck
 * of flattened slabs with parapet boulders crossing mid-valley. The rim
 * trail runs to the bridge abutments; a slot tributary joins from the west
 * carrying a small ice bridge. Light icicles hang under the spans (mixed
 * climate) — the only ice here.
 */
import { composeWorld } from "../terrain.js";

function riverAt(w, z) {
  let best = w.meta.river[0] || { x: 0, y: 2, z: 0 };
  for (const r of w.meta.river) if (Math.abs(r.z - z) < Math.abs(best.z - z)) best = r;
  return best;
}

export default {
  id: "arch",
  label: "Arch & Bridge",
  tagline: "a tall natural arch + a parapet-lined rock bridge spanning the gorge — thick feet, thin crowns, real openings",
  desc: "The spans recipe: two natural arches built as splines of merged spheres (the old formations.ts profile, but solid — walk/drive through the opening), plus a bridge deck of flattened slabs with parapet boulders tying the rims together. Rim trail, slot tributary with an ice bridge, and icicles under the spans as finishing touches.",
  sliders: ["erosion", "strata", "width", "snow"],
  defaultOpts: { climate: "mixed", snowline: 34, erosion: 0.75, strata: 1.05, canyonWidthScale: 1 },
  recipe: [
    "<b>Plateau + gorge</b> at 26 m — the stage the spans cross",
    "<span class=\"plus\">+ plus</span> <b>natural arch</b>: 31 spheres along a squared arch spline — feet buttressed into the rims, crown thinned, caprock slabs on top",
    "<span class=\"plus\">+ plus</span> a <b>second, smaller arch</b> downstream — same span builder, different fit",
    "<span class=\"plus\">+ plus</span> <b>rock bridge</b>: flattened slab ellipsoids along the deck line, <b>parapet boulder</b> rows on both edges, abutment blocks fused into the rims",
    "<span class=\"minus\">− minus</span> <b>rim trail</b> along the west edge, running into the bridge abutments",
    "<span class=\"minus\">− minus</span> <b>slot tributary</b> from the west with chockstones and a small <b>ice bridge</b>",
    "<span class=\"plus\">+ plus</span> icicles under arch crowns and bridge soffit (the only ice in this system)",
    "<b>∩ continent</b> domain box → watertight mesh (Surface Nets)",
  ],
  createWorld(opts) {
    return composeWorld({
      opts,
      plateau: { height: 26 },
      gorge: {
        pts: [[-8, 7, -62], [2, 5, -40], [-6, 4, -22], [6, 3.2, -4], [-2, 2.4, 14], [8, 1.6, 32], [-2, 0.8, 62]],
        widthKeys: [[0, 10.5], [0.2, 7.5], [0.4, 6.5], [0.55, 9], [0.75, 10], [1, 12]],
      },
      trib: { junctionZ: 26, pts: [[-48, 8, 34], [-33, 11, 30], [-20, 7.6, 27.5]], widthKeys: [[0, 2.2], [0.6, 3.2], [1, 5.5]] },
      arch: [{ z: -16, H: 11, footPad: 4 }, { z: 24, H: 7, footPad: 3 }],
      bridge: { z: 2 },
      trails: { rim: true, rimSide: -1 },
      ice: { archIcicles: true, bridgeIcicles: true, iceBridge: { t: 0.6 } },
      hoodoos: [[-28, -30, 8, 2.2], [29, -38, 7, 2]],
      chockstones: { z: 29 },
      buttes: [[33, 40, 7, 6.5], [-35, -44, 8, 7]],
      talus: 12,
    });
  },
  views: [
    {
      id: "hero", label: "Hero vista",
      point: (w) => { const a = w.landmarks.arch.p; return { pos: [a[0] + 20, a[1] - 10, a[2] + 34], tgt: [a[0], a[1] - 6, a[2]] }; },
    },
    {
      id: "throughArch", label: "Through the arch",
      point: (w) => {
        const C = w.meta.archList[0].samples[15];
        return { pos: [C.x, C.y - 6.5, C.z + 25], tgt: [C.x, C.y - 5, C.z - 6] };
      },
    },
    {
      id: "bridge", label: "The bridge span",
      point: (w) => {
        const bs = w.meta.bridgeSamples, b = bs[Math.floor(bs.length / 2)], r = riverAt(w, b[2] - 22);
        return { pos: [r.x, r.y + 4, r.z], tgt: [b[0], b[1] - 1, b[2]] };
      },
    },
    {
      id: "floor", label: "Canyon floor",
      point: (w) => { const a = riverAt(w, 34), b = riverAt(w, 12); return { pos: [a.x, a.y + 3, a.z], tgt: [b.x, b.y + 3.5, b.z] }; },
    },
    { id: "aerial", label: "Aerial", point: () => ({ pos: [64, 98, 84], tgt: [0, 8, 0] }) },
  ],
  defaultView: "hero",
};
