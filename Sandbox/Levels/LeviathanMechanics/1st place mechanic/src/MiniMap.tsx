import type { MapData } from "./game/engine";

const W = 160;
const H = 250;
const SPAN = 75; // metres either side of the course centre

/** Route strip: travel is upward, the driver's left is on the left. */
export function MiniMap({ map, place }: { map: MapData; place: string }) {
  const len = (map.rows.length - 1) * map.step;
  const x = (u: number) => W / 2 - (u / SPAN) * (W / 2);
  const y = (z: number) => H - ((z - map.z0) / len) * H;
  const clampZ = (z: number) => Math.min(map.z0 + len, Math.max(map.z0, z));
  return (
    <div className="pointer-events-none absolute right-3 top-3 rounded-sm border border-stone-700/80 bg-stone-950/75 p-1.5 max-sm:top-32 max-sm:origin-top-right max-sm:scale-60">
      <div className="mb-1 max-w-40 text-[11px] leading-tight text-stone-200">
        {place}
      </div>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block overflow-hidden bg-stone-900" role="img" aria-label={`Route ahead: ${place}`}>
        {/* drivable ground, one quad per path per slice */}
        {map.rows.slice(1).map((row, i) => {
          const prev = map.rows[i];
          const z0 = map.z0 + i * map.step;
          return row.map((l, k) => {
            const p = prev[Math.min(k, prev.length - 1)];
            return <polygon key={`${i}-${k}`} points={`${x(p[0])},${y(z0)} ${x(p[1])},${y(z0)} ${x(l[1])},${y(z0 + map.step) - 0.6} ${x(l[0])},${y(z0 + map.step) - 0.6}`} fill="#78716c" />;
          });
        })}
        {map.marks.map((m, i) =>
          m.kind === "tunnel" || m.kind === "deck" ? (
            <rect key={i} x={x(m.u + m.w)} width={x(m.u - m.w) - x(m.u + m.w)} y={y(clampZ(m.z + m.len))} height={Math.max(0, y(clampZ(m.z)) - y(clampZ(m.z + m.len)))} fill={m.kind === "tunnel" ? "#1c1917" : "#d6bb8a"} opacity={0.8} />
          ) : (
            <line key={i} x1={x(m.u + m.w)} x2={x(m.kind === "fallen" ? m.u : m.u - m.w)} y1={y(m.z)} y2={y(m.z)} strokeWidth={m.kind === "fallen" ? 5 : 2.5} stroke={m.kind === "fallen" ? "#f97316" : m.kind === "bridge" ? "#1c1917" : "#fde68a"} />
          ),
        )}
        {map.dots.map((d, i) => (
          <circle key={i} cx={x(d.u)} cy={y(d.z)} r={d.kind === "me" ? 3.6 : d.kind === "lev" ? 3.2 : 1.8} fill={d.kind === "me" ? "#ffffff" : d.kind === "lev" ? "#ef4444" : "#7dd3fc"} stroke={d.kind === "me" ? "#000" : "none"} />
        ))}
      </svg>
      <div className="mt-1 flex justify-between text-[10px] text-stone-400">
        <span className="text-amber-200">— arch</span>
        <span className="text-orange-400">— fallen</span>
        <span className="text-red-400">● beast</span>
      </div>
    </div>
  );
}
