/**
 * Canyon & Gorge system — a desert gorge carved by a single spline.
 *
 * No cave, no arch, no bridge: the canyon itself is the system. Strata
 * ledges stepped into the walls by the channel-width modulation, a slot
 * tributary joining from the west, talus cones banked at the cliff bases,
 * boulder arrays, a rim trail, hoodoos and a fin on the rim, and the river
 * ribbon running the floor. Its own layout: higher plateau (29 m), deeper
 * S-curve with a pinched narrows, wider pools at the bends.
 */
import { composeWorld } from "../terrain.js";
import { catmullRom } from "../sdf.js";

const TRIB = [[-48, 9, -40], [-34, 12, -36], [-20, 8.4, -32.5]];

function riverAt(w, z) {
  let best = w.meta.river[0] || { x: 0, y: 2, z: 0 };
  for (const r of w.meta.river) if (Math.abs(r.z - z) < Math.abs(best.z - z)) best = r;
  return best;
}

export default {
  id: "canyon",
  label: "Canyon & Gorge",
  tagline: "one spline subtracted through a high desert plateau — ledged walls, slot tributary, talus, river",
  desc: "The pure canyon recipe. A deep S-curve gorge with strata-stepped walls and a pinched narrows, a slot side-canyon joining from the west with chockstones wedged across it, talus fans, boulder fields and a rim trail. No cave, arch or bridge — just the hole in the ground, done properly.",
  sliders: ["erosion", "strata", "width"],
  defaultOpts: { climate: "desert", snowline: 40, erosion: 0.8, strata: 1.15, canyonWidthScale: 1 },
  recipe: [
    "<b>Plateau</b> heightfield at 29 m, terraced into sedimentary benches",
    "<span class=\"minus\">− minus</span> <b>gorge spline</b> — two hard bends; width pinched at the narrows, widened at the pools",
    "<span class=\"minus\">− minus</span> <b>slot tributary</b> from the west, <b>chockstones</b> wedged across it",
    "<b>Strata ledges</b> — channel width modulated by height, so the walls step in and out in soft bands like real sediment",
    "<span class=\"plus\">+ plus</span> <b>talus cones</b> at the cliff bases; <b>boulder arrays</b> — big blocks at the walls, scree on floor and rim",
    "<span class=\"plus\">+ plus</span> rim <b>hoodoos</b>, a <b>fin</b> blade and capped <b>buttes</b> on the plateau",
    "<span class=\"minus\">− minus</span> shallow <b>rim trail</b> carve along the west edge",
    "<b>∩ continent</b> domain box → watertight mesh (Surface Nets)",
  ],
  createWorld(opts) {
    return composeWorld({
      opts,
      plateau: { height: 29 },
      gorge: {
        pts: [[-14, 9, -62], [-2, 6.5, -44], [10, 5, -26], [-6, 3.6, -8], [6, 2.6, 10], [-10, 1.6, 28], [0, 0.8, 46], [4, 0.4, 62]],
        widthKeys: [[0, 13], [0.18, 8], [0.34, 5.4], [0.5, 8.5], [0.66, 11.5], [0.82, 8], [1, 13.5]],
      },
      trib: { junctionZ: -30, pts: TRIB, widthKeys: [[0, 2.4], [0.6, 3.4], [1, 6]] },
      trails: { rim: true, rimSide: -1 },
      hoodoos: [[-25, -44, 9, 2.3], [-31, -28, 6, 1.7], [30, 36, 8, 2.2], [-27, 40, 6.5, 1.8]],
      fin: { from: [-26, 6], to: [-22, 26], H: 8 },
      chockstones: { z: -33 },
      buttes: [[-34, 44, 7, 6.5], [34, -46, 7.5, 7]],
      talus: 14,
    });
  },
  views: [
    { id: "hero", label: "Hero vista", point: () => ({ pos: [-60, 52, 76], tgt: [0, 10, -12] }) },
    {
      id: "floor", label: "Canyon floor",
      point: (w) => { const a = riverAt(w, 36), b = riverAt(w, 10); return { pos: [a.x, a.y + 3, a.z], tgt: [b.x, b.y + 3.5, b.z] }; },
    },
    {
      id: "slot", label: "Slot & chockstones",
      point: () => {
        const ts = catmullRom(TRIB, 24);
        const at = (t) => { let best = ts[0]; for (const q of ts) if (Math.abs(q[3] - t) < Math.abs(best[3] - t)) best = q; return best; };
        const a = at(0.3), b = at(0.8);
        return { pos: [a[0], a[1] + 20, a[2]], tgt: [b[0], b[1], b[2]] };
      },
    },
    { id: "aerial", label: "Aerial", point: () => ({ pos: [64, 98, 84], tgt: [0, 8, 0] }) },
  ],
  defaultView: "hero",
};
