/** Split signpost and road map. */
import type { MapData, Telemetry } from "./game/engine";

export function RouteSign({ route }: { route: Telemetry["route"] }) {
  if (!route) return null;
  const dist = route[0].dist;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center px-3 max-lg:top-32">
      <div className="rounded-sm border border-stone-700/80 bg-stone-950/75 p-1.5 text-center">
        <div className="pb-1 text-stone-400">{dist > 0 ? `Road splits in ${dist.toFixed(0)} m` : "Routes merge ahead"}</div>
        <div className="flex gap-1">
          {route.map((r) => (
            <div key={r.label} className={`rounded-sm border px-2 py-1 ${r.blocked ? "border-red-500/70 text-red-300 line-through" : r.here ? "border-amber-300 bg-amber-300/15 text-amber-100" : "border-stone-600 text-stone-200"}`}>
              {r.label}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const FILL = { rubble: "#f87171", arch: "#fbbf24", car: "#a8a29e", lev: "#c084fc", you: "#fef3c7" };

export function MiniMap({ map }: { map: MapData }) {
  return (
    <svg aria-label="Road map ahead" viewBox="-80 -255 160 290" className="pointer-events-none absolute right-3 top-3 h-56 w-32 rounded-sm border border-stone-700/80 bg-stone-950/70 max-sm:h-40 max-sm:w-24">
      {map.roads.map((road, i) => (
        <polygon key={i} fill="#57534e" points={[...road.map(([l, , d]) => `${l},${-d}`), ...[...road].reverse().map(([, r, d]) => `${r},${-d}`)].join(" ")} />
      ))}
      {map.hazards.map((h, i) =>
        h.kind === "arch" ? (
          <line key={i} x1={h.x - h.r} x2={h.x + h.r} y1={-h.d} y2={-h.d} stroke={FILL.arch} strokeWidth={3} />
        ) : (
          <circle key={i} cx={h.x} cy={-h.d} r={h.r} fill={FILL[h.kind]} />
        ),
      )}
    </svg>
  );
}
