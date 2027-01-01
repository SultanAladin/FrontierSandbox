/**
 * Ice Gorge system — frozen formations in a narrow winter gorge.
 *
 * Ice is the system: a frozen waterfall sheet solved onto the true east
 * wall (layer by layer against `wallPointAt`), an ice bridge wedged across
 * the slot tributary downstream of the chockstones, icicle curtains under
 * the rock bridge soffit and around a small cave mouth, and a frozen pool
 * in the cave's back chamber. Rock is painted with the cold strata palette
 * and snow above a low snowline; the river ribbon freezes over. The rock
 * bridge and modest cave exist as hosts for the ice, not as features.
 */
import { composeWorld } from "../terrain.js";

function riverAt(w, z) {
  let best = w.meta.river[0] || { x: 0, y: 2, z: 0 };
  for (const r of w.meta.river) if (Math.abs(r.z - z) < Math.abs(best.z - z)) best = r;
  return best;
}

export default {
  id: "ice",
  label: "Ice Gorge",
  tagline: "frozen waterfall, ice bridge, icicle curtains and a frozen cave pool — winter takes the whole gorge",
  desc: "The ice recipe: a narrow gorge in deep winter. The frozen fall hugs the true wall face layer by layer; the ice bridge wedges across the slot below the chockstones; icicles root inside the rock they hang from (bridge soffit, cave mouth arc, fall lip); snow blankets everything above 16 m. The bridge and small cave are deliberately plain hosts — the ice on them is the point.",
  sliders: ["erosion", "strata", "width", "cave", "snow"],
  defaultOpts: { climate: "ice", snowline: 16, erosion: 0.7, strata: 0.9, caveScale: 0.9, canyonWidthScale: 1 },
  recipe: [
    "<b>Plateau + narrow gorge</b> at 25 m, cold strata palette in the paint",
    "<span class=\"plus\">+ plus</span> <b>frozen waterfall</b> — sheet segments solved onto the true wall (<i>wallPointAt</i> per layer) with an icicle fringe at its lip",
    "<span class=\"plus\">+ plus</span> <b>ice bridge</b> wedged across the slot tributary, downstream of the <b>chockstones</b>",
    "<span class=\"plus\">+ plus</span> <b>icicles</b> rooted inside their host rock — bridge soffit, cave-mouth arc, fall lip",
    "<span class=\"plus\">+ plus</span> <b>frozen pool</b> + ice cones in the back chamber of a small host cave",
    "<b>Snow</b> above the snowline on gentle slopes (painted before caprock so dark caps stay dark)",
    "<b>∩ continent</b> domain box → watertight mesh (Surface Nets); ice baked separately on a finer grid",
  ],
  createWorld(opts) {
    return composeWorld({
      opts,
      plateau: { height: 25 },
      gorge: {
        pts: [[-4, 8, -62], [4, 6, -40], [-8, 4.6, -20], [2, 3.4, -2], [8, 2.6, 16], [-4, 1.8, 34], [2, 0.8, 62]],
        widthKeys: [[0, 10], [0.2, 7], [0.4, 5.8], [0.6, 7.5], [0.8, 8.5], [1, 11]],
      },
      trib: { junctionZ: -18, pts: [[-48, 7, -27], [-33, 10, -24], [-20, 7, -21]], widthKeys: [[0, 2.2], [0.6, 3], [1, 5]] },
      cave: {
        mouthZ: 10, side: 1,
        relPts: [[-3.5, 0.3, 1.5], [0, 0, 0], [5, -0.5, -3.5], [9, -1.2, -8], [13, -1.8, -9], [15, -2.4, -3], [13, -3, 4]],
        radiusKeys: [[0, 2.0], [0.15, 2.7], [0.35, 2.3], [0.6, 3.4], [0.85, 2.8], [1, 2.2]],
        chambers: [
          { rel: [13, -1.8, -9], r: [4.2, 3.1, 4.2] },
          { rel: [15, -2.4, -3], r: [4.8, 3.5, 4.8] },
        ],
      },
      bridge: { z: -8 },
      trails: { rim: true, rimSide: -1 },
      ice: {
        bridgeIcicles: true, cave: true,
        frozenFall: { z: -34, side: 1, topY: 20 },
        iceBridge: { t: 0.72 },
      },
      hoodoos: [[-27, -14, 8, 2.2], [28, 30, 7, 2]],
      chockstones: { z: -24.5 },
      buttes: [[-33, 38, 7, 6]],
      talus: 10,
    });
  },
  views: [
    { id: "hero", label: "Hero vista", point: () => ({ pos: [56, 48, 72], tgt: [-2, 7, -14] }) },
    {
      id: "frozenFall", label: "Frozen waterfall",
      point: (w) => { const p = w.landmarks.frozenFall.p, r = riverAt(w, p[2] + 14); return { pos: [r.x, p[1] + 2, r.z], tgt: [p[0], p[1] - 1, p[2]] }; },
    },
    {
      id: "bridge", label: "Under the bridge",
      point: (w) => {
        const bs = w.meta.bridgeSamples, b = bs[Math.floor(bs.length / 2)], r = riverAt(w, b[2] + 26);
        return { pos: [r.x, r.y + 4, r.z], tgt: [b[0], b[1] - 1, b[2]] };
      },
    },
    {
      id: "caveMouth", label: "Frozen cave mouth",
      point: (w) => { const m = w.meta.mouth; return { pos: [m[0] - 12, m[1] + 1.2, m[2] + 7], tgt: [m[0] + 3, m[1] - 0.4, m[2] - 0.5] }; },
    },
    { id: "aerial", label: "Aerial", point: (w) => ({ pos: [64, 98, 84], tgt: [0, 8, 0] }) },
  ],
  defaultView: "hero",
};
