import { PALETTES } from "../terrain/defaults";
import type { LookParams, PaletteName, Quality, RockParams, RockStyle, Scene, TerrainParams } from "../terrain/types";
import { cn } from "../utils/cn";
import { Section, Segmented, Slider, Toggle } from "./controls";

type SetScene = (fn: (s: Scene) => Scene) => void;

export function TerrainPanel({ scene, setScene }: { scene: Scene; setScene: SetScene }) {
  const t = scene.terrain;
  const set = <K extends keyof TerrainParams>(k: K, v: TerrainParams[K]) =>
    setScene((s) => ({ ...s, terrain: { ...s.terrain, [k]: v } }));
  return (
    <>
      <Section title="Features (boolean layers)">
        <Toggle label="Gorge  (subtract)" value={t.enableGorge} onChange={(v) => set("enableGorge", v)} />
        <Toggle label="Rocky cliffs  (union)" value={t.enableCliffs} onChange={(v) => set("enableCliffs", v)} />
        <Toggle label="Cave system  (subtract)" value={t.enableCaves} onChange={(v) => set("enableCaves", v)} />
        <Toggle label="Tunnels  (subtract)" value={t.enableTunnels} onChange={(v) => set("enableTunnels", v)} />
        <Toggle label="Rock formations  (union)" value={t.enableFormations} onChange={(v) => set("enableFormations", v)} />
      </Section>
      <Section title="Landscape">
        <Slider label="Seed" value={t.seed} min={1} max={99} step={1} onChange={(v) => set("seed", v)} />
        <Slider label="Plateau height" value={t.plateau} min={6} max={16} step={0.25} unit=" m" onChange={(v) => set("plateau", v)} />
        <Slider label="Ground noise" value={t.groundNoise} min={0} max={3} onChange={(v) => set("groundNoise", v)} />
        <Slider label="Domain warp" value={t.warp} min={0} max={3} onChange={(v) => set("warp", v)} />
        <Slider label="Strata ledges" value={t.strata} min={0} max={1.2} onChange={(v) => set("strata", v)} />
        <Slider label="Strata thickness" value={t.strataSize} min={0.9} max={5} step={0.1} unit=" m" onChange={(v) => set("strataSize", v)} />
        <Slider label="Mesa footprint" value={t.mesaScale} min={0.5} max={1.5} onChange={(v) => set("mesaScale", v)} />
      </Section>
      <Section title="Gorge">
        <Slider label="Width" value={t.gorgeWidth} min={0.4} max={2} onChange={(v) => set("gorgeWidth", v)} />
        <Slider label="Wall flare (V shape)" value={t.gorgeFlare} min={0} max={1} onChange={(v) => set("gorgeFlare", v)} />
      </Section>
      <Section title="Caves & tunnels">
        <Slider label="Chamber size" value={t.caveSize} min={0.6} max={1.4} onChange={(v) => set("caveSize", v)} />
        <Slider label="Wall roughness" value={t.caveRough} min={0} max={2} onChange={(v) => set("caveRough", v)} />
        <Slider label="Speleothems" value={t.speleothems} min={0} max={2} onChange={(v) => set("speleothems", v)} />
        <Slider label="Tunnel radius" value={t.tunnelSize} min={0.6} max={1.6} onChange={(v) => set("tunnelSize", v)} />
      </Section>
    </>
  );
}

export function RockPanel({ scene, setScene }: { scene: Scene; setScene: SetScene }) {
  const r = scene.rocks;
  const set = <K extends keyof RockParams>(k: K, v: RockParams[K]) => setScene((s) => ({ ...s, rocks: { ...s.rocks, [k]: v } }));
  const styles: { value: RockStyle; label: string }[] = [
    { value: "mixed", label: "Mixed" },
    { value: "boulder", label: "Boulder" },
    { value: "slab", label: "Slab" },
    { value: "column", label: "Column" },
    { value: "spire", label: "Spire" },
  ];
  return (
    <>
      <Section title="Basic rock shape">
        <p className="mb-2 text-[10px] leading-relaxed text-zinc-500">
          Every formation is built from one primitive: a box chiselled by random planes, then displaced by 3D noise.
        </p>
        <Segmented options={styles} value={r.style} onChange={(v) => set("style", v)} />
        <Slider label="Chisel facets" value={r.facets} min={0} max={16} step={1} onChange={(v) => set("facets", v)} />
        <Slider label="Edge roundness" value={r.roundness} min={0} max={0.6} onChange={(v) => set("roundness", v)} />
      </Section>
      <Section title="Noise">
        <Slider label="Noise amplitude" value={r.noiseAmp} min={0} max={1.2} onChange={(v) => set("noiseAmp", v)} />
        <Slider label="Noise frequency" value={r.noiseFreq} min={0.15} max={1.6} onChange={(v) => set("noiseFreq", v)} />
        <Slider label="Fracture cracks" value={r.cracks} min={0} max={1.6} onChange={(v) => set("cracks", v)} />
      </Section>
      <Section title="Spline array (global)">
        <Slider label="Size multiplier" value={r.sizeScale} min={0.6} max={1.6} onChange={(v) => set("sizeScale", v)} />
        <Slider label="Density multiplier" value={r.densityScale} min={0.4} max={1.6} onChange={(v) => set("densityScale", v)} />
        <Slider label="Jitter multiplier" value={r.jitterScale} min={0} max={2} onChange={(v) => set("jitterScale", v)} />
        <Slider label="Random tilt" value={r.tilt} min={0} max={1.5} onChange={(v) => set("tilt", v)} />
      </Section>
      <Section title="Boolean">
        <Slider label="Smooth blend radius" value={r.blend} min={0} max={1.2} unit=" m" onChange={(v) => set("blend", v)} />
        <Slider label="Cutter rocks (subtract)" value={r.cutters} min={0} max={2} onChange={(v) => set("cutters", v)} />
      </Section>
    </>
  );
}

interface LookProps {
  look: LookParams;
  setLook: <K extends keyof LookParams>(k: K, v: LookParams[K]) => void;
  quality: Quality;
  setQuality: (q: Quality) => void;
  renderScale: number;
  setRenderScale: (v: number) => void;
}

export function LookPanel({ look, setLook, quality, setQuality, renderScale, setRenderScale }: LookProps) {
  return (
    <>
      <Section title="Rock palette">
        <div className="grid grid-cols-2 gap-1.5">
          {(Object.keys(PALETTES) as PaletteName[]).map((name) => {
            const p = PALETTES[name];
            const css = (c: number[]) => `rgb(${c.map((v) => Math.round(Math.pow(v, 0.6) * 255)).join(",")})`;
            return (
              <button
                type="button"
                key={name}
                onClick={() => setLook("palette", name)}
                className={cn("rounded-lg p-1.5 text-left ring-1", look.palette === name ? "ring-amber-400" : "ring-white/10 hover:ring-white/25")}
              >
                <span className="block h-3 rounded" style={{ background: `linear-gradient(90deg, ${css(p.a)}, ${css(p.b)}, ${css(p.c)})` }} />
                <span className="mt-1 block text-[10px] text-zinc-400">{p.label}</span>
              </button>
            );
          })}
        </div>
        <Slider label="Moss cover" value={look.moss} min={0} max={1} onChange={(v) => setLook("moss", v)} />
        <Slider label="Surface detail" value={look.detail} min={0} max={1.2} onChange={(v) => setLook("detail", v)} />
      </Section>
      <Section title="Sand & rock layers">
        <p className="mb-2 text-[10px] leading-relaxed text-zinc-500">Colour only: soil beds, six layers of mineral flakes (clay, iron oxide, feldspar, quartz, mica, magnetite) and a clear coat. No noise textures.</p>
        <Slider label="Flake amount" value={look.flakes} min={0} max={1.8} onChange={(v) => setLook("flakes", v)} />
        <Slider label="Flake size" value={look.flakeSize} min={0.4} max={3} onChange={(v) => setLook("flakeSize", v)} />
        <Slider label="Clear coat" value={look.clearcoat} min={0} max={1} onChange={(v) => setLook("clearcoat", v)} />
      </Section>
      <Section title="Section cut">
        <Slider label="Cut height (Y)" value={look.cutY} min={1} max={36} step={0.1} unit=" m" onChange={(v) => setLook("cutY", v)} />
        <Slider label="Cut depth (Z)" value={look.cutZ} min={-94} max={60} step={0.5} unit=" m" onChange={(v) => setLook("cutZ", v)} />
      </Section>
      <Section title="Sun & atmosphere">
        <Slider label="Sun azimuth" value={look.sunAzimuth} min={-180} max={180} step={1} unit="°" onChange={(v) => setLook("sunAzimuth", v)} />
        <Slider label="Sun elevation" value={look.sunElevation} min={5} max={88} step={1} unit="°" onChange={(v) => setLook("sunElevation", v)} />
        <Slider label="Sun intensity" value={look.sunIntensity} min={0} max={2.5} onChange={(v) => setLook("sunIntensity", v)} />
        <Slider label="Sky ambient" value={look.ambient} min={0} max={2.5} onChange={(v) => setLook("ambient", v)} />
        <Slider label="Exposure" value={look.exposure} min={0.4} max={2.5} onChange={(v) => setLook("exposure", v)} />
        <Slider label="Fog" value={look.fog} min={0} max={2} onChange={(v) => setLook("fog", v)} />
        <Slider label="Light shafts" value={look.shafts} min={0} max={2.5} onChange={(v) => setLook("shafts", v)} />
        <Slider label="Glow" value={look.bloom} min={0} max={2} onChange={(v) => setLook("bloom", v)} />
        <Toggle label="Soft shadows" value={look.shadows} onChange={(v) => setLook("shadows", v)} />
      </Section>
      <Section title="Lanterns & headlamp">
        <Slider label="Lanterns" value={look.lanterns} min={0} max={3} onChange={(v) => setLook("lanterns", v)} />
        <Slider label="Explorer headlamp" value={look.headlamp} min={0} max={3} onChange={(v) => setLook("headlamp", v)} />
      </Section>
      <Section title="GPU quality">
        <p className="mb-1 text-[10px] text-zinc-500">SDF volume resolution</p>
        <Segmented<Quality>
          value={quality}
          onChange={setQuality}
          options={[
            { value: "draft", label: "Draft" },
            { value: "medium", label: "Medium" },
            { value: "high", label: "High" },
            { value: "ultra", label: "Ultra" },
          ]}
        />
        <Slider label="Render scale" value={renderScale} min={0.25} max={1} step={0.05} onChange={setRenderScale} />
        <p className="mb-1 mt-2 text-[10px] text-zinc-500">Inspector view</p>
        <Segmented<number>
          value={look.debugView}
          onChange={(v) => setLook("debugView", v)}
          options={[
            { value: 0, label: "Lit" },
            { value: 1, label: "SDF" },
            { value: 2, label: "Normals" },
            { value: 3, label: "Steps" },
            { value: 4, label: "AO" },
            { value: 5, label: "GI" },
          ]}
        />
      </Section>
    </>
  );
}
