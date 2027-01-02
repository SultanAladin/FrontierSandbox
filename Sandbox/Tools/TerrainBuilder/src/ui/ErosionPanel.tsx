import { useEffect, useState } from "react";
import { HARD_TABLE, type ErosionParams, type MountainParams } from "../erosion/types";
import { cn } from "../utils/cn";
import { Button, Section, Segmented, Slider, Toggle } from "./controls";

interface Props {
  erosion: ErosionParams;
  apply: (p: ErosionParams) => void;
  mountain: MountainParams | null;
  applyMountain: (m: MountainParams) => void;
  view: number;
  setView: (v: number) => void;
  isCave: boolean;
  busy: boolean;
  report: string;
}

const LEGENDS = [
  "Natural: beds tinted by hardness, dark damp channels, pale alluvium, fresh rock where material was cut away.",
  "Flow: where droplets and catchment water travel (dark = dry, gold = main rivers).",
  "Sediment: thickness of material deposited in fans, bars and valley floors.",
  "Wear: depth of rock removed by water, wind, scree and wall particles.",
  "Hardness: the resistance of each bed (dark = soft, gold = hard).",
];

export function ErosionPanel({ erosion, apply, mountain, applyMountain, view, setView, isCave, busy, report }: Props) {
  const [draft, setDraft] = useState(erosion);
  const [hill, setHill] = useState(mountain);
  useEffect(() => setDraft(erosion), [erosion]);
  useEffect(() => setHill(mountain), [mountain]);
  const set = <K extends keyof ErosionParams>(k: K, v: ErosionParams[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const setM = (k: keyof MountainParams, v: number) => setHill((m) => (m ? { ...m, [k]: v } : m));
  const dirty = JSON.stringify(draft) !== JSON.stringify(erosion) || JSON.stringify(hill) !== JSON.stringify(mountain);

  return (
    <>
      <div className="sticky top-0 z-10 border-b border-white/5 bg-[#111318] p-3">
        <div className="flex gap-1.5">
          <Button
            variant="primary"
            onClick={() => {
              apply({ ...draft, enabled: true, seed: dirty ? draft.seed : draft.seed + 1 });
              if (hill) applyMountain(hill);
            }}
          >
            {dirty ? "Apply & erode" : "Erode with new rain"}
          </Button>
          <Button onClick={() => apply({ ...erosion, enabled: !erosion.enabled })}>{erosion.enabled ? "Show before" : "Show after"}</Button>
        </div>
        <p className="mt-1.5 font-mono text-[10px] text-zinc-500">{busy ? "Simulating…" : erosion.enabled ? report : "Erosion off: this is the raw terrain."}</p>
      </div>

      <Section title="Colour from the simulation">
        <Segmented
          value={view}
          onChange={setView}
          options={["Natural", "Flow", "Sediment", "Wear", "Hardness"].map((label, value) => ({ value, label }))}
        />
        <p className="mt-2 text-[10px] leading-relaxed text-zinc-500">{LEGENDS[view]}</p>
      </Section>

      {hill && (
        <Section title="Mountain">
          <Slider label="Seed" value={hill.seed} min={1} max={60} step={1} onChange={(v) => setM("seed", v)} />
          <Slider label="Height" value={hill.height} min={8} max={36} step={1} unit=" m" onChange={(v) => setM("height", v)} />
          <Slider label="Ridge sharpness" value={hill.ridge} min={0} max={1} onChange={(v) => setM("ridge", v)} />
          <Slider label="Warp" value={hill.warp} min={0} max={2} onChange={(v) => setM("warp", v)} />
          <Slider label="Peaks" value={hill.peaks} min={1} max={6} step={1} onChange={(v) => setM("peaks", v)} />
          <Slider label="Snow line (1.2 = none)" value={hill.snow} min={0.3} max={1.2} onChange={(v) => setM("snow", v)} />
        </Section>
      )}

      <Section title="Hydraulic rain particles">
        <Slider label="Droplets" value={draft.droplets} min={10} max={500} step={10} unit="k" onChange={(v) => set("droplets", v)} />
        <Slider label="Particle size (brush radius)" value={draft.radius} min={0.25} max={2} step={0.05} unit=" m" onChange={(v) => set("radius", v)} />
        <div className="py-1.5">
          <span className="mb-1 block text-[11px] text-zinc-400">Erosion grid resolution</span>
          <Segmented value={draft.resolution} onChange={(v) => set("resolution", v)} options={[256, 384, 512, 640].map((value) => ({ value, label: `${value}²` }))} />
        </div>
        <Slider label="Lifetime (steps)" value={draft.lifetime} min={15} max={120} step={1} onChange={(v) => set("lifetime", v)} />
        <Slider label="Inertia" value={draft.inertia} min={0} max={0.6} onChange={(v) => set("inertia", v)} />
        <Slider label="Carrying capacity" value={draft.capacity} min={1} max={12} step={0.5} onChange={(v) => set("capacity", v)} />
        <Slider label="Erosion rate" value={draft.erode} min={0.05} max={0.9} onChange={(v) => set("erode", v)} />
        <Slider label="Sedimentation rate" value={draft.deposit} min={0.05} max={0.9} onChange={(v) => set("deposit", v)} />
        <Slider label="Evaporation" value={draft.evaporate} min={0.003} max={0.08} step={0.001} onChange={(v) => set("evaporate", v)} />
        <Slider label="River incision (stream power)" value={draft.stream} min={0} max={1.5} onChange={(v) => set("stream", v)} />
      </Section>

      <Section title="Rock hardness layers">
        <Slider label="Hardness contrast" value={draft.hardness} min={0} max={0.95} onChange={(v) => set("hardness", v)} />
        <Slider label="Bed thickness" value={draft.layer} min={0.6} max={5} step={0.1} unit=" m" onChange={(v) => set("layer", v)} />
        <div className="mt-1 flex h-4 overflow-hidden rounded" title="Resistance of the repeating beds">
          {HARD_TABLE.map((h, i) => (
            <span key={i} className={cn("flex-1 bg-amber-200")} style={{ opacity: 1 - h * draft.hardness * 0.9 }} />
          ))}
        </div>
      </Section>

      <Section title="Thermal, wind and walls">
        <Slider label="Thermal (scree) sweeps" value={draft.thermal} min={0} max={80} step={2} onChange={(v) => set("thermal", v)} />
        <Slider label="Angle of repose" value={draft.talus} min={25} max={55} step={1} unit="°" onChange={(v) => set("talus", v)} />
        <Slider label="Wind abrasion" value={draft.wind} min={0} max={1} onChange={(v) => set("wind", v)} />
        <Slider label="Wind direction" value={draft.windAngle} min={0} max={360} step={5} unit="°" onChange={(v) => set("windAngle", v)} />
        <Slider label="3D SDF wall particles" value={draft.wallDrops} min={0} max={80} step={2} unit="k" onChange={(v) => set("wallDrops", v)} />
        <Slider label="Wall particle size" value={draft.wallRadius} min={0.35} max={1.4} step={0.05} unit=" m" onChange={(v) => set("wallRadius", v)} />
        {isCave && <Slider label="Dripstone & breakdown blocks" value={draft.formations} min={0} max={2} step={0.1} onChange={(v) => set("formations", v)} />}
        <Toggle label="Rivers and lakes from drainage" value={draft.rivers} onChange={(v) => set("rivers", v)} />
      </Section>
    </>
  );
}
