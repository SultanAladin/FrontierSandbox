import { useEffect, useRef } from "react";
import { makeObject, TOOLS, TOOLSETS, type DemoDef } from "../terrain/demos";
import type { CaveObject, CaveParams, CaveScene, CaveType, Vec3 } from "../terrain/types";
import { cn } from "../utils/cn";
import { Button, Section, Slider, Toggle } from "./controls";

type SetCave = (fn: (c: CaveScene) => CaveScene) => void;

interface Props {
  demo: DemoDef;
  cave: CaveScene;
  setCave: SetCave;
  mapImage: HTMLCanvasElement | null;
  selected: string;
  onSelect: (id: string) => void;
  showMarkers: boolean;
  setShowMarkers: (v: boolean) => void;
  placing: CaveType | null;
  setPlacing: (t: CaveType | null) => void;
  focus: () => Vec3;
}

function PlanMap({ demo, cave, setCave, mapImage, selected, onSelect }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drag = useRef<string | null>(null);
  const [minX, , minZ] = demo.volMin;
  const [sizeX, , sizeZ] = demo.volSize;
  const W = 304;
  const H = Math.round((W * sizeZ) / sizeX);

  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#15171c";
    ctx.fillRect(0, 0, W, H);
    if (mapImage) ctx.drawImage(mapImage, 0, 0, W, H);
    const toX = (x: number) => ((x - minX) / sizeX) * W;
    const toY = (z: number) => ((z - minZ) / sizeZ) * H;
    for (const type of ["stream", "path"] as CaveType[]) {
      ctx.strokeStyle = TOOLS[type].color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      cave.objects.filter((o) => o.enabled && o.type === type).forEach((o, i) => (i ? ctx.lineTo(toX(o.x), toY(o.z)) : ctx.moveTo(toX(o.x), toY(o.z))));
      ctx.stroke();
    }
    for (const o of cave.objects) {
      const sel = o.id === selected;
      ctx.globalAlpha = o.enabled ? 1 : 0.3;
      ctx.fillStyle = TOOLS[o.type].color;
      ctx.strokeStyle = sel ? "#fff" : "#000";
      ctx.lineWidth = sel ? 2 : 1;
      ctx.beginPath();
      ctx.arc(toX(o.x), toY(o.z), sel ? 5.5 : 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (sel && !["stream", "path", "lantern", "spring"].includes(o.type)) {
        ctx.save();
        ctx.translate(toX(o.x), toY(o.z));
        ctx.rotate((-o.yaw * Math.PI) / 180);
        ctx.strokeStyle = TOOLS[o.type].color;
        const rx = (o.sx / sizeX) * W;
        const rz = ((o.type === "pool" || o.type === "pillar" ? o.sx : o.sz) / sizeZ) * H;
        if (["chamber", "shaft", "ledge", "pool", "pillar"].includes(o.type)) {
          ctx.beginPath();
          ctx.ellipse(0, 0, rx, rz, 0, 0, Math.PI * 2);
          ctx.stroke();
        } else ctx.strokeRect(-rx, -rz, rx * 2, rz * 2);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
  }, [mapImage, cave, selected, minX, minZ, sizeX, sizeZ, H]);

  const world = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return { x: minX + ((e.clientX - r.left) / r.width) * sizeX, z: minZ + ((e.clientY - r.top) / r.height) * sizeZ, px: r.width / sizeX };
  };

  return (
    <canvas
      ref={ref}
      width={W}
      height={H}
      className="w-full cursor-crosshair touch-none rounded-lg ring-1 ring-white/10"
      onPointerDown={(e) => {
        const p = world(e);
        let best: string | null = null;
        let bd = 10 / p.px;
        for (const o of cave.objects) {
          const d = Math.hypot(o.x - p.x, o.z - p.z) - (o.id === selected ? 0.3 : 0);
          if (d < bd) {
            bd = d;
            best = o.id;
          }
        }
        if (best) {
          drag.current = best;
          onSelect(best);
          ref.current!.setPointerCapture(e.pointerId);
        }
      }}
      onPointerMove={(e) => {
        const id = drag.current;
        if (!id) return;
        const p = world(e);
        setCave((c) => ({ ...c, objects: c.objects.map((o) => (o.id === id ? { ...o, x: Math.round(p.x * 4) / 4, z: Math.round(p.z * 4) / 4 } : o)) }));
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    />
  );
}

export function CaveToolsPanel(props: Props) {
  const { demo, cave, setCave, selected, onSelect, showMarkers, setShowMarkers, placing, setPlacing, focus } = props;
  const obj = cave.objects.find((o) => o.id === selected);
  const info = obj && TOOLS[obj.type];
  const update = (patch: Partial<CaveObject>) => setCave((c) => ({ ...c, objects: c.objects.map((o) => (o.id === selected ? { ...o, ...patch } : o)) }));
  const move = (dir: -1 | 1) =>
    setCave((c) => {
      const list = [...c.objects];
      const i = list.findIndex((o) => o.id === selected);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= list.length) return c;
      [list[i], list[j]] = [list[j], list[i]];
      return { ...c, objects: list };
    });
  const add = (type: CaveType) => {
    const [x, y, z] = focus();
    const o = makeObject(type, Math.round(x * 2) / 2, Math.round(y * 2) / 2, Math.round(z * 2) / 2);
    setCave((c) => ({ ...c, objects: [...c.objects, o] }));
    onSelect(o.id);
  };
  const [lo, size] = [demo.volMin, demo.volSize];

  return (
    <>
      <Section title={demo.toolsName}>
        <p className="mb-2 text-[10px] leading-relaxed text-zinc-500">
          Pick a tool, then click in the 3D view to place it. Or press its + to drop it at the camera focus. Carving tools cut rock, the others add it; the list runs top to bottom.
        </p>
        <div className="grid grid-cols-2 gap-1">
          {TOOLSETS[demo.id].map((type) => (
            <div key={type} className={cn("flex items-center overflow-hidden rounded-md ring-1", placing === type ? "bg-amber-500/20 ring-amber-400" : "bg-white/5 ring-white/5")}>
              <button type="button" title={TOOLS[type].help} onClick={() => setPlacing(placing === type ? null : type)} className="flex flex-1 items-center gap-1.5 px-2 py-1.5 text-left text-[11px] text-zinc-300 hover:text-white">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: TOOLS[type].color }} />
                {TOOLS[type].label}
              </button>
              <button type="button" title="Add at camera focus" onClick={() => add(type)} className="border-l border-white/5 px-1.5 py-1.5 text-[11px] text-zinc-500 hover:text-amber-300">
                +
              </button>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Plan view (drag to move)">
        <PlanMap {...props} />
        <Toggle label="Show tool markers in 3D" value={showMarkers} onChange={setShowMarkers} />
      </Section>
      <Section title={`Objects (${cave.objects.length})`}>
        <select value={selected} onChange={(e) => onSelect(e.target.value)} className="w-full rounded-md bg-black/50 px-2 py-1.5 text-[11px] text-zinc-200 ring-1 ring-white/10">
          <option value="">— select —</option>
          {cave.objects.map((o, i) => (
            <option key={o.id} value={o.id}>
              {i + 1}. {o.name}
              {o.enabled ? "" : " (off)"}
            </option>
          ))}
        </select>
        {obj && info && (
          <div className="mt-2">
            <p className="text-[10px] text-zinc-500">{info.help}</p>
            <Toggle label="Enabled" value={obj.enabled} onChange={(v) => update({ enabled: v })} />
            <Slider label="X" value={obj.x} min={lo[0]} max={lo[0] + size[0]} step={0.25} unit=" m" onChange={(v) => update({ x: v })} />
            <Slider label="Y (height)" value={obj.y} min={lo[1]} max={lo[1] + size[1]} step={0.25} unit=" m" onChange={(v) => update({ y: v })} />
            <Slider label="Z" value={obj.z} min={lo[2]} max={lo[2] + size[2]} step={0.25} unit=" m" onChange={(v) => update({ z: v })} />
            {(["sx", "sy", "sz"] as const).map((k, i) =>
              info.sizes[i] ? (
                <Slider key={k} label={info.sizes[i]!} value={obj[k]} min={0.1} max={obj.type === "spring" ? 3 : 30} step={0.1} onChange={(v) => update({ [k]: v })} />
              ) : null,
            )}
            {!["lantern", "spring", "pool", "stream", "path"].includes(obj.type) && (
              <>
                <Slider label="Yaw" value={obj.yaw} min={-180} max={180} step={1} unit="°" onChange={(v) => update({ yaw: v })} />
                <Slider label="Surface roughness" value={obj.rough} min={0} max={2.5} onChange={(v) => update({ rough: v })} />
                <Slider label="Boolean blend" value={obj.blend} min={0} max={3} unit=" m" onChange={(v) => update({ blend: v })} />
              </>
            )}
            <div className="mt-1 flex flex-wrap gap-1.5">
              <Button onClick={() => move(-1)}>↑ Earlier</Button>
              <Button onClick={() => move(1)}>↓ Later</Button>
              <Button
                onClick={() => {
                  const copy = { ...makeObject(obj.type, obj.x + 2, obj.y, obj.z + 2), ...obj, id: `${obj.type}-${Date.now()}`, x: obj.x + 2, z: obj.z + 2 };
                  setCave((c) => ({ ...c, objects: [...c.objects, copy] }));
                  onSelect(copy.id);
                }}
              >
                Duplicate
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setCave((c) => ({ ...c, objects: c.objects.filter((o) => o.id !== selected) }));
                  onSelect("");
                }}
              >
                Delete
              </Button>
            </div>
          </div>
        )}
      </Section>
    </>
  );
}

const SHAPE: [keyof CaveParams, string, number, number, number][] = [
  ["seed", "Seed", 1, 99, 1],
  ["massifTop", "Rock mass height (0 = open air)", 0, 31, 0.5],
  ["rough", "Wall roughness", 0, 2.5, 0.05],
  ["strata", "Bedding depth", 0, 1.8, 0.05],
  ["strataSize", "Bed thickness", 0.5, 5, 0.1],
  ["tilt", "Bed tilt", 0, 2, 0.05],
  ["flute", "Vertical fluting", 0, 2, 0.05],
  ["pits", "Karst pockets & cracks", 0, 2, 0.05],
  ["floorNoise", "Floor unevenness", 0, 2, 0.05],
  ["ripples", "Sand ripples", 0, 2, 0.05],
  ["slope", "Floor slope to -Z", 0, 0.1, 0.005],
  ["streamWidth", "Stream width", 0.5, 6, 0.1],
  ["streamDepth", "Stream depth", 0, 2.5, 0.05],
  ["grass", "Grass & shrubs", 0, 2, 0.05],
];

export function CaveShapePanel({ cave, setCave }: { cave: CaveScene; setCave: SetCave }) {
  return (
    <Section title="Rock & floor shaping">
      {SHAPE.map(([k, label, min, max, step]) => (
        <Slider key={k} label={label} value={cave.params[k] ?? 0} min={min} max={max} step={step} onChange={(v) => setCave((c) => ({ ...c, params: { ...c.params, [k]: v } }))} />
      ))}
    </Section>
  );
}
