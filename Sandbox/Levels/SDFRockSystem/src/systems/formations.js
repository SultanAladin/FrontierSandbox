/**
 * Rock Formations system — a badlands sculpture field.
 *
 * Erosion forms are the system: hoodoo clusters (stacked pinched strata
 * under dark caprock, with scree aprons), a long sinuous fin blade, capped
 * buttes, balanced-rock stacks, and a short slot with chockstones wedged
 * into the rock — all scattered over a rolling plateau cut only by a
 * shallow dry wash. No river, no cave, no arch, no ice: differential
 * erosion wrote this landscape, and the field just records it.
 */
import { composeWorld } from "../terrain.js";

export default {
  id: "formations",
  label: "Rock Formations",
  tagline: "hoodoo clusters, fin blade, buttes and a chockstone slot on a rolling badlands plateau — no river, no cave",
  desc: "The formations recipe: a low, rolling desert plateau (21 m) with a shallow dry wash instead of a river gorge. Hoodoo clusters stand where soft strata pinch under hard caprock, a fin blade curves along its own spline, buttes cap the skyline, and a short slot canyon carries wedged chockstones. Everything here is an erosional form expressed as merged SDF solid.",
  sliders: ["erosion", "strata"],
  defaultOpts: { climate: "desert", snowline: 42, erosion: 0.9, strata: 1.3, boulderDensity: 1.5 },
  recipe: [
    "<b>Rolling plateau</b> at 21 m with stronger hill relief — badlands, not mesa-top",
    "<span class=\"minus\">− minus</span> shallow <b>dry wash</b> swale (no river ribbon in this system)",
    "<span class=\"plus\">+ plus</span> <b>hoodoo clusters</b> — stacked strata slabs, soft layers pinched (×0.78), hard <b>caprock</b> standing proud, scree at each foot",
    "<span class=\"plus\">+ plus</span> a <b>fin blade</b> along a curved spline, height profiled like a weathering fin",
    "<span class=\"plus\">+ plus</span> <b>buttes</b> with caprock tops on the skyline; scattered <b>boulders</b> everywhere",
    "<span class=\"minus\">− minus</span> short <b>slot</b> biting into the wash bank, <b>chockstones</b> wedged across it",
    "<b>∩ continent</b> domain box → watertight mesh (Surface Nets)",
  ],
  createWorld(opts) {
    const w = composeWorld({
      opts,
      plateau: { height: 21, hillsAmp: 10 },
      gorge: {
        pts: [[-10, 11, -62], [2, 10.5, -40], [-4, 10, -20], [6, 9.6, 0], [-2, 9.2, 22], [4, 8.8, 44], [-2, 8.4, 62]],
        widthKeys: [[0, 6], [0.3, 4], [0.55, 4.6], [0.8, 4.2], [1, 6.5]],
      },
      trib: { junctionZ: 6, pts: [[-30, 12.5, -2], [-18, 11.5, 3]], widthKeys: [[0, 1.8], [1, 3.4]] },
      river: false,
      hoodoos: [
        [-28, -18, 11, 2.7], [-24, -12, 7.5, 2], [-31, -11, 6, 1.6], [-25, -23, 9, 2.3], [-33, -20, 5, 1.4],
        [26, 16, 9.5, 2.4], [30, 22, 6.5, 1.8], [23, 24, 5, 1.5],
        [-14, 38, 8, 2.1], [18, -38, 7, 1.9], [8, -30, 6, 1.7],
      ],
      fin: { from: [-20, -34], to: [-16, -8], H: 9, sway: 2 },
      chockstones: { z: 3 },
      buttes: [[-35, 20, 8, 8], [35, -8, 7, 7], [30, 40, 6, 6]],
      talus: 10,
    });
    if (w.landmarks.gorge) w.landmarks.gorge.label = "Dry wash — a shallow spline swale (this system has no river)";
    return w;
  },
  views: [
    { id: "hero", label: "Hero vista", point: () => ({ pos: [-52, 36, 70], tgt: [-4, 9, -14] }) },
    {
      id: "hoodoos", label: "Hoodoo cluster",
      point: (w) => { const p = w.landmarks.hoodoo.p; return { pos: [p[0] - 17, p[1] + 5, p[2] + 20], tgt: [p[0], p[1] - 3, p[2]] }; },
    },
    {
      id: "fin", label: "Fin blade",
      point: (w) => { const p = w.landmarks.fin.p; return { pos: [p[0] + 15, p[1] + 4, p[2] + 11], tgt: [p[0], p[1] - 3, p[2]] }; },
    },
    { id: "aerial", label: "Aerial", point: () => ({ pos: [64, 98, 84], tgt: [0, 8, 0] }) },
  ],
  defaultView: "hero",
};
