import type { WaterParams } from "../terrain/types";
import { Button, Section, Segmented, Slider, Toggle } from "./controls";

interface Props {
  water: WaterParams;
  setWater: (patch: Partial<WaterParams>) => void;
  onReset: () => void;
  particles: number;
}

const RENDERERS = {
  raymarch: "Each pixel raymarches a smooth union of the droplets near it, so they merge into ligaments and sheets.",
  screen: "Screen-space fluid: droplet depths are smoothed into one surface. Steady cost for large splashes.",
  mesh: "Real 3D teardrop meshes that stretch as they move. The cheapest 3D option.",
  sprites: "The original flat billboards, kept for comparison.",
};

export function WaterPanel({ water, setWater, onReset, particles }: Props) {
  return (
    <>
      <Section title="2.5D water simulation">
        <p className="mb-2 text-[10px] leading-relaxed text-zinc-500">
          Shallow-water solver on a 256² grid, with its floor sampled from the SDF. Use the Splash, Boulder and Pour tools under the view. {particles} particles live.
        </p>
        <Toggle label="Water" value={water.enabled} onChange={(v) => setWater({ enabled: v })} />
        <Toggle label="Run simulation" value={water.animate} onChange={(v) => setWater({ animate: v })} />
        <Segmented
          value={water.mode}
          onChange={(mode) => setWater({ mode })}
          options={[
            { value: "still", label: "Still pools" },
            { value: "sea", label: "Sea swell" },
            { value: "river", label: "River" },
            { value: "channels", label: "Channels" },
          ]}
        />
        <Slider label="Water level" value={water.level} min={-2} max={6} step={0.05} unit=" m" onChange={(level) => setWater({ level })} />
        {water.mode === "sea" && (
          <>
            <Slider label="Swell height" value={water.waveHeight} min={0} max={0.9} unit=" m" onChange={(waveHeight) => setWater({ waveHeight })} />
            <Slider label="Swell period" value={water.wavePeriod} min={1.2} max={8} step={0.1} unit=" s" onChange={(wavePeriod) => setWater({ wavePeriod })} />
          </>
        )}
        {water.mode === "channels" && <Slider label="Spring inflow at river heads" value={water.flow} min={0} max={2.5} onChange={(flow) => setWater({ flow })} />}
        {water.mode === "river" && <Slider label="Current (head difference)" value={water.flow} min={0} max={1.5} onChange={(flow) => setWater({ flow })} />}
        <Slider label="Rain" value={water.rain} min={0} max={4} step={0.1} onChange={(rain) => setWater({ rain })} />
        <div className="mt-1">
          <Button onClick={onReset}>Reset water</Button>
        </div>
      </Section>
      <Section title="Splash & waterfall renderer">
        <Segmented
          value={water.renderer}
          onChange={(renderer) => setWater({ renderer })}
          options={[
            { value: "raymarch", label: "Raymarched" },
            { value: "screen", label: "Fluid" },
            { value: "mesh", label: "Mesh" },
            { value: "sprites", label: "Classic" },
          ]}
        />
        <p className="my-2 text-[10px] leading-relaxed text-zinc-500">{RENDERERS[water.renderer]}</p>
        <Slider label="Droplet size" value={water.dropSize} min={0.5} max={2} onChange={(dropSize) => setWater({ dropSize })} />
      </Section>
      <Section title="Surface & splashes">
        <Slider label="Wind ripples" value={water.ripple} min={0} max={2.5} onChange={(ripple) => setWater({ ripple })} />
        <Slider label="Clarity" value={water.clarity} min={0.2} max={3} onChange={(clarity) => setWater({ clarity })} />
        <Slider label="Splash particles" value={water.splash} min={0} max={2} onChange={(splash) => setWater({ splash })} />
      </Section>
    </>
  );
}
