import { memo } from "react";
import type { Section } from "./sim/plant";

const m = (n: number) => Math.round(n).toLocaleString("en-US");

interface RowProps {
  x: Section;
  top: number;
}

const Row = memo(
  function Row({ x, top }: RowProps) {
    const dips = x.yMin < Math.min(x.y0, x.y1) - 3;
    const links = [
      x.enters,
      ...x.forks.map((f) => `Branch point: ${f}`),
      ...x.landings.map((l) => `Leaf bridge arrives: ${l}`),
      x.stop && `Stop point: ${x.stop}`,
      x.bridge && x.bridge,
    ].filter(Boolean) as string[];
    return (
      <li className="grid grid-cols-[2.5rem_1fr] gap-x-3 py-6 md:grid-cols-[3rem_minmax(0,1.1fr)_minmax(0,11rem)_minmax(0,1.3fr)] md:gap-x-8">
        <span className="text-lg font-semibold tabular-nums text-stem">{x.id}</span>
        <div>
          <h3 className="text-lg leading-snug font-semibold">
            {x.title}
            <span className="font-normal text-stem">, {x.stem.toLowerCase()}</span>
          </h3>
          {x.note && <p className="mt-1 max-w-[46ch] leading-relaxed">{x.note}</p>}
          {x.growing && (
            <p className="mt-1 font-medium text-poppy">Still growing</p>
          )}
        </div>
        <div className="col-start-2 mt-3 tabular-nums md:col-start-auto md:mt-0">
          <p className="font-semibold">{m(x.s1 - x.s0)} m long</p>
          <p>
            {m(x.y0)} to {m(x.y1)} m high
          </p>
          {dips && <p>Dips to {m(x.yMin)} m</p>}
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-mist" aria-hidden="true">
            <div
              className="h-full rounded-full bg-stem"
              style={{
                marginLeft: `${(Math.max(0, x.yMin) / top) * 100}%`,
                width: `${Math.max(1.5, ((x.yMax - x.yMin) / top) * 100)}%`,
              }}
            />
          </div>
        </div>
        <ul className="col-start-2 mt-3 space-y-1 leading-snug md:col-start-auto md:mt-0">
          {links.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </li>
    );
  },
  (a, b) =>
    a.top === b.top &&
    a.x.id === b.x.id &&
    a.x.stem === b.x.stem &&
    a.x.title === b.x.title &&
    a.x.s1 === b.x.s1 &&
    a.x.y1 === b.x.y1 &&
    a.x.growing === b.x.growing &&
    a.x.stop === b.x.stop &&
    a.x.bridge === b.x.bridge &&
    a.x.forks.length === b.x.forks.length &&
    a.x.landings.length === b.x.landings.length,
);

export function TrackList({ sections }: { sections: Section[] }) {
  const high = sections.reduce((t, x) => Math.max(t, x.yMax), 1);
  const top = Math.ceil(high / 250) * 250;
  return (
    <ol className="divide-y divide-mist">
      {sections.map((x) => (
        <Row key={x.id} x={x} top={top} />
      ))}
    </ol>
  );
}
