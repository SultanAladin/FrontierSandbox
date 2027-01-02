import { useState } from "react";
import { KIND_INFO } from "../terrain/defaults";
import type { Scene, Spline, SplineKind, SplinePoint } from "../terrain/types";
import { cn } from "../utils/cn";
import { Button, Section, Slider, Toggle } from "./controls";
import { insertPoint, SplineMap } from "./SplineMap";

interface Props {
  scene: Scene;
  setScene: (fn: (s: Scene) => Scene) => void;
  mapImage: HTMLCanvasElement | null;
  selectedId: string;
  selectedPoint: number;
  onSelect: (id: string, point: number) => void;
  showSplines: boolean;
  setShowSplines: (v: boolean) => void;
  /** where new splines are created */
  focus: () => [number, number];
}

function newSpline(kind: SplineKind, x: number, z: number): Spline {
  const cx = Math.max(-36, Math.min(36, x));
  const cz = Math.max(-36, Math.min(36, z));
  const defaults: Record<SplineKind, { y: number; r: number; size: number; span: number; n: number }> = {
    gorge: { y: 2, r: 4, size: 2.2, span: 14, n: 3 },
    cliff: { y: 11.5, r: 9, size: 2.3, span: 10, n: 3 },
    tunnel: { y: 13.5, r: 2.6, size: 1.2, span: 12, n: 3 },
    cave: { y: 8, r: 5, size: 1.4, span: 12, n: 3 },
    scatter: { y: 11.8, r: 3, size: 0.9, span: 10, n: 3 },
    arch: { y: 11.5, r: 1.6, size: 1.6, span: 8, n: 2 },
    hoodoo: { y: 11.5, r: 6, size: 1.5, span: 0, n: 1 },
    basalt: { y: 11.5, r: 6, size: 0.9, span: 0, n: 1 },
    stack: { y: 11.5, r: 2, size: 2, span: 0, n: 1 },
    mesa: { y: 9, r: 10, size: 1, span: 0, n: 1 },
  };
  const d = defaults[kind];
  const points: SplinePoint[] = Array.from({ length: d.n }, (_, i) => {
    const t = d.n > 1 ? i / (d.n - 1) - 0.5 : 0;
    return { x: cx + t * d.span * 1.6, y: d.y, z: cz + (i % 2) * 3, r: d.r };
  });
  const id = `${kind}-${Date.now().toString(36)}`;
  return { id, name: `New ${KIND_INFO[kind].label}`, kind, enabled: true, points, density: 1, size: d.size, jitter: 0.5 };
}

const rRange: Record<SplineKind, [number, number]> = {
  gorge: [1, 14],
  cliff: [2, 18],
  tunnel: [1, 6],
  cave: [1.5, 12],
  scatter: [0.5, 10],
  arch: [0.6, 4],
  hoodoo: [2, 14],
  basalt: [2, 14],
  stack: [0.8, 5],
  mesa: [3, 34],
};

export function SplinePanel(props: Props) {
  const { scene, setScene, selectedId, selectedPoint, onSelect } = props;
  const [addKind, setAddKind] = useState<SplineKind>("tunnel");
  const selected = scene.splines.find((s) => s.id === selectedId);
  const point = selected?.points[Math.min(selectedPoint, selected.points.length - 1)];
  const pointIndex = selected ? Math.min(selectedPoint, selected.points.length - 1) : 0;

  const patch = (id: string, change: Partial<Spline>) =>
    setScene((sc) => ({ ...sc, splines: sc.splines.map((s) => (s.id === id ? { ...s, ...change } : s)) }));

  const patchPoint = (change: Partial<SplinePoint>) => {
    if (!selected) return;
    patch(selected.id, { points: selected.points.map((p, i) => (i === pointIndex ? { ...p, ...change } : p)) });
  };

  const add = () => {
    const s = newSpline(addKind, ...props.focus());
    setScene((sc) => ({ ...sc, splines: [...sc.splines, s] }));
    onSelect(s.id, 0);
  };

  return (
    <>
      <div className="border-b border-white/5 px-4 py-3">
        <SplineMap
          background={props.mapImage}
          splines={scene.splines}
          selectedId={selectedId}
          selectedPoint={pointIndex}
          onSelect={onSelect}
          onChange={(id, points) => patch(id, { points })}
        />
        <p className="mt-2 text-[10px] leading-relaxed text-zinc-500">
          Drag points to reshape · double-click to add a point to the selected spline · right-click a point to remove it.
        </p>
        <Toggle label="Show splines in 3D view" value={props.showSplines} onChange={props.setShowSplines} />
      </div>

      <Section title="Splines">
        <div className="scrollbar-thin max-h-40 space-y-0.5 overflow-y-auto">
          {scene.splines.map((s) => (
            <div
              key={s.id}
              className={cn("flex items-center gap-2 rounded-md px-2 py-1", s.id === selectedId ? "bg-white/10" : "hover:bg-white/5")}
            >
              <input
                type="checkbox"
                checked={s.enabled}
                onChange={(e) => patch(s.id, { enabled: e.target.checked })}
                className="accent-amber-500"
                aria-label={`Enable ${s.name}`}
              />
              <button type="button" className="flex flex-1 items-center gap-2 text-left text-[11px]" onClick={() => onSelect(s.id, 0)}>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: KIND_INFO[s.kind].color }} />
                <span className={s.enabled ? "text-zinc-200" : "text-zinc-600"}>{s.name}</span>
                <span className="ml-auto text-[10px] text-zinc-600">{s.points.length} pt</span>
              </button>
            </div>
          ))}
        </div>
        <div className="mt-2 flex gap-1.5">
          <select
            value={addKind}
            onChange={(e) => setAddKind(e.target.value as SplineKind)}
            className="flex-1 rounded-md border border-white/10 bg-zinc-900 px-2 text-[11px] text-zinc-200"
          >
            {(Object.keys(KIND_INFO) as SplineKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_INFO[k].label}
              </option>
            ))}
          </select>
          <Button variant="primary" onClick={add} title="Creates it at the camera's focus point">
            + Add
          </Button>
        </div>
      </Section>

      {selected && point && (
        <>
          <Section title={selected.name}>
            <p className="mb-1 text-[10px] text-zinc-500">{KIND_INFO[selected.kind].help}</p>
            {selected.kind !== "mesa" && (
              <>
                <Slider label="Rock size" value={selected.size} min={0.4} max={5} step={0.05} unit=" m" onChange={(size) => patch(selected.id, { size })} />
                <Slider label="Array density" value={selected.density} min={0.2} max={2.5} step={0.05} onChange={(density) => patch(selected.id, { density })} />
                <Slider label="Placement jitter" value={selected.jitter} min={0} max={1.5} step={0.05} onChange={(jitter) => patch(selected.id, { jitter })} />
              </>
            )}
            <div className="mt-2 flex gap-1.5">
              <Button
                onClick={() => {
                  const copy: Spline = {
                    ...selected,
                    id: `${selected.kind}-${Date.now().toString(36)}`,
                    name: `${selected.name} copy`,
                    points: selected.points.map((p) => ({ ...p, x: Math.min(47, p.x + 5), z: Math.min(47, p.z + 5) })),
                  };
                  setScene((sc) => ({ ...sc, splines: [...sc.splines, copy] }));
                  onSelect(copy.id, 0);
                }}
              >
                Duplicate
              </Button>
              <Button
                onClick={() => {
                  const last = selected.points[selected.points.length - 1];
                  const res = insertPoint(selected.points, Math.min(47, last.x + 5), Math.min(47, last.z + 2));
                  patch(selected.id, { points: res.points });
                  onSelect(selected.id, res.index);
                }}
              >
                Add point
              </Button>
              <Button
                variant="danger"
                className="ml-auto"
                onClick={() => {
                  setScene((sc) => ({ ...sc, splines: sc.splines.filter((s) => s.id !== selected.id) }));
                  onSelect("", 0);
                }}
              >
                Delete
              </Button>
            </div>
          </Section>

          <Section title={`Point ${pointIndex + 1} of ${selected.points.length}`}>
            <div className="mb-1 flex flex-wrap gap-1">
              {selected.points.map((_, i) => (
                <button
                  type="button"
                  key={i}
                  onClick={() => onSelect(selected.id, i)}
                  className={cn("h-5 w-5 rounded text-[10px]", i === pointIndex ? "bg-amber-500 text-black" : "bg-white/5 text-zinc-400")}
                >
                  {i + 1}
                </button>
              ))}
            </div>
            <Slider label="X" value={point.x} min={-47} max={47} step={0.5} onChange={(x) => patchPoint({ x })} />
            <Slider label="Z" value={point.z} min={-47} max={47} step={0.5} onChange={(z) => patchPoint({ z })} />
            <Slider
              label={KIND_INFO[selected.kind].yLabel}
              value={point.y}
              min={selected.kind === "mesa" ? 0 : -2}
              max={selected.kind === "mesa" ? 22 : 30}
              step={0.1}
              unit=" m"
              onChange={(y) => patchPoint({ y })}
            />
            <Slider
              label={KIND_INFO[selected.kind].rLabel}
              value={point.r}
              min={rRange[selected.kind][0]}
              max={rRange[selected.kind][1]}
              step={0.1}
              unit=" m"
              onChange={(r) => patchPoint({ r })}
            />
          </Section>
        </>
      )}
    </>
  );
}
