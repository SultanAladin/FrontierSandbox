/**
 * Cave System — a walkable cave network inside a desert headwall.
 *
 * The cave is the system: a tube spline subtracted into the east cliff with
 * varying radius (mouth → crawl → chambers), three chambers, a descending
 * fissure branch, and a vertical entrance shaft dropping from the plateau
 * surface into the last chamber. Speleothems grow wherever the corridor is
 * tall enough (columns where stalactite meets stalagmite). A switchback
 * trail is solved onto the true cliff wall down to the mouth. The gorge in
 * front is deliberately plain — backdrop, not a second feature. A light
 * dusting of ice (mouth icicles, frozen chamber pool) is the only ice here.
 */
import { composeWorld } from "../terrain.js";

export default {
  id: "cave",
  label: "Cave System",
  tagline: "a real cave network subtracted into the headwall — tube, three chambers, fissure, entrance shaft, speleothems",
  desc: "The cave recipe: one long tube spline driven into the cliff with a vertical oval mouth, lintel brow and switchback path solved onto the true wall face. Inside: three chambers linked by crawls, a blind fissure branch, stalactites/stalagmites/columns, an ice pool in the back chamber — and a shaft from the plateau surface down into the last chamber. Try the Shaft view, then fly out through the mouth.",
  sliders: ["erosion", "width", "cave", "snow"],
  defaultOpts: { climate: "mixed", snowline: 32, caveScale: 1.15, erosion: 0.7, canyonWidthScale: 1 },
  recipe: [
    "<b>Headwall plateau</b> at 27 m; a plain gorge in front as backdrop",
    "<span class=\"minus\">− minus</span> <b>cave tube spline</b> — radius keyed along its length: mouth flare → crawl → chamber bells",
    "<span class=\"minus\">− minus</span> <b>three chambers</b> (ellipsoid unions) + a descending <b>fissure branch</b>",
    "<span class=\"minus\">− minus</span> <b>entrance shaft</b> — vertical capsule from the plateau surface into the last chamber",
    "<span class=\"minus\">− minus</span> <b>switchback trail</b> solved point-by-point onto the true cliff wall (<i>wallPointAt</i>)",
    "<span class=\"plus\">+ plus</span> <b>speleothems</b> along the tube — stalactites, stalagmites, columns where they meet",
    "<span class=\"plus\">+ plus</span> lintel <b>brow rock</b> over the mouth; icicles + frozen pool inside (the only ice in this system)",
    "<b>∩ continent</b> domain box → watertight mesh (Surface Nets)",
  ],
  createWorld(opts) {
    return composeWorld({
      opts,
      plateau: { height: 27 },
      gorge: {
        pts: [[-4, 7, -62], [6, 5, -42], [-8, 4, -24], [4, 3, -6], [10, 2.4, 12], [-2, 1.8, 30], [4, 0.8, 62]],
        widthKeys: [[0, 10], [0.2, 7], [0.4, 8], [0.6, 9], [0.8, 8], [1, 11]],
      },
      trib: null,
      cave: {
        mouthZ: -4, side: 1, shaft: true,
        relPts: [
          [-4, 0.2, 1.8], [0, 0, 0], [5, -0.6, -3], [9, -1.4, -8], [13, -1.8, -12],
          [17, -2.2, -13.5], [20, -2.8, -8], [21.5, -3.2, -1], [20, -3.8, 6.5], [17, -4.2, 12],
        ],
        radiusKeys: [[0, 3.0], [0.12, 3.6], [0.25, 2.8], [0.45, 3.8], [0.58, 5.2], [0.7, 3.6], [0.82, 4.8], [0.92, 3.4], [1, 2.4]],
        chambers: [
          { rel: [13, -1.8, -12], r: [5.2, 3.8, 5.2] },
          { rel: [20, -2.8, -8], r: [6.2, 4.4, 6.2] },
          { rel: [21.5, -3.2, -1], r: [5.0, 3.6, 5.0] },
        ],
        branch: [[0, 0, 0], [3, -3.5, -6], [2, -6.5, -12]],
      },
      trails: { rim: true, rimSide: -1, switchback: true },
      ice: { cave: true },
      talus: 8,
    });
  },
  views: [
    {
      id: "hero", label: "The headwall",
      point: (w) => { const m = w.meta.mouth; return { pos: [m[0] - 24, m[1] + 30, m[2] + 38], tgt: [m[0] + 7, m[1] + 1, m[2] - 3] }; },
    },
    {
      id: "caveMouth", label: "Cave mouth",
      point: (w) => { const m = w.meta.mouth; return { pos: [m[0] - 13, m[1] + 1.2, m[2] + 7], tgt: [m[0] + 3, m[1] - 0.4, m[2] - 0.5] }; },
    },
    {
      id: "insideCave", label: "Inside the cave",
      point: (w) => {
        const cs = w.meta.caveSamples;
        const a = cs[Math.floor(cs.length * 0.44)].p;
        const b = cs[Math.floor(cs.length * 0.81)].p;
        return { pos: [...a], tgt: [...b] };
      },
    },
    {
      id: "chamber", label: "Back chamber",
      point: (w) => {
        const a = w.meta.chambers[0], c = w.meta.chamberB;
        const d = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const dl = Math.hypot(...d);
        return { pos: [a[0] - (d[0] / dl) * 3.5, a[1] - (d[1] / dl) * 3.5 + 0.5, a[2] - (d[2] / dl) * 3.5], tgt: [...c] };
      },
    },
    {
      id: "shaft", label: "Entrance shaft",
      point: (w) => {
        const c = w.meta.chamberB;
        const topY = w.plateauHeight(c[0], c[2]);
        return { pos: [c[0] + 1.8, topY + 10, c[2] + 1.8], tgt: [c[0], topY - 3, c[2]] };
      },
    },
    { id: "aerial", label: "Aerial", point: () => ({ pos: [64, 98, 84], tgt: [0, 8, 0] }) },
  ],
  defaultView: "caveMouth",
};
