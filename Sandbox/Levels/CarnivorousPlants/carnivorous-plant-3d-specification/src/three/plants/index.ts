import { Burrower } from "./burrower";
import { Honeyneedle } from "./honeyneedle";
import { Lily } from "./lily";
import { Orchid } from "./orchid";
import { Runner } from "./runner";
import { Snapper } from "./snapper";

export const SPECIES = [Snapper, Honeyneedle, Burrower, Lily, Orchid, Runner];

export const SPECIES_INFO = [
  { id: "snapper", name: "Multi-Stamen Snapper", latin: "Dionaea polystamina", disguise: "White-and-pink tulip bud on a knotted shrub", attack: "Six whip stamens with red jaw-heads", color: "#f4a8c8" },
  { id: "honeyneedle", name: "Honeyneedle", latin: "Capimel pseudophytus", disguise: "A nectar-rich hibiscus in a leafy bush", attack: "Coiled neck, golden needle, hidden maw", color: "#e8607a" },
  { id: "burrower", name: "Burrowing Flower-Maw", latin: "Serpentiflora abyssi", disguise: "A small bud in a ground rosette", attack: "Erupting serpent body, petal jaws, tongue", color: "#ff6a3c" },
  { id: "lily", name: "Bioluminescent Tendril Lily", latin: "Lilium lucivorax", disguise: "A sleeping lily with glow-berries", attack: "Trailing vines with green lure bulbs", color: "#3dff86" },
  { id: "orchid", name: "Thorned Snapdragon Orchid", latin: "Antirrhinum draconis", disguise: "A dewy orchid above an old seed pod", attack: "Uncurling filaments and dragon snout", color: "#f0b8e8" },
  { id: "runner", name: "Barbed Vine-Runner", latin: "Rubus linguavorax", disguise: "A bramble thicket with a closed blossom", attack: "Triple whip-tongues that shoot and coil", color: "#5ab0ff" },
];
