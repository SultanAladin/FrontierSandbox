# Ocean micro-world — level 3

## Problems

- **Wrong read of the brief.** The AI thinks this is racing on a bike on water. That is not what was
  asked for.
- **Fake textures and fake water particles.** It used them even though cinematic grade was requested.
- **The foam texture on the water needs to be removed.** Real ocean foam was asked for; the AI ignored
  that and put fake spray instead — typical of AI.

## Source

Unpacked from `--ocean-micro-world-racing-spec.zip`.

| File | Role |
| --- | --- |
| `src/game/ocean.ts` | Ocean surface and foam |
| `src/game/waves.ts` | Wave motion |
| `src/game/particles.ts` | Particle spray |
| `src/game/vehicle.ts` | Vehicle |
| `src/game/shark.ts` | Shark |
| `src/game/rocks.ts` | Rocks |
| `src/game/models.ts`, `renderer.ts`, `shaders.ts`, `game.ts` | Models, rendering, shaders, game loop |
