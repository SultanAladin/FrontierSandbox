/** Type shim: the only parts of Demo 1's world data that the specimen definitions need. */
export type BiomeId = "dunes" | "desert" | "canyon" | "volcanic" | "city" | "forest" | "tundra" | "isles" | "swamp";
export interface Difficulty {
  abilities: [number, number];
}
