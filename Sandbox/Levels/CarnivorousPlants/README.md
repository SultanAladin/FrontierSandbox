# Carnivorous plants — level 2

Level 2 of the sandbox: carnivorous plants. This folder holds the single build from
`cinematic-3d-carnivorous-plant.zip`; the earlier plant variants and concept images have been removed.

## Needs further refinement

The plants' behaviour and species need to be refined further.

1. **Too obviously carnivorous.** It is too obvious that they are carnivorous plants — the AI agent
   did not do a good job disguising them.
2. **Behaviour is too primitive.** The behaviour is too primitive and unnatural — it looks almost like
   a low-poly game. This is for a AAA racing game.

## Layout

| File | Role |
| --- | --- |
| `src/game/plant.ts` | Plant behaviour |
| `src/game/flower.ts` | Flower |
| `src/game/tube.ts` | Tubes and stalks |
| `src/game/victims.ts` | Victims |
| `src/game/collide.ts` | Collision |
| `src/game/textures.ts` | Textures |
| `src/game/fx.ts`, `audio.ts` | Effects, audio |
| `src/game/world.ts`, `engine.ts` | World, rendering |
