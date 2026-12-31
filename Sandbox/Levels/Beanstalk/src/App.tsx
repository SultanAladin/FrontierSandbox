import { useCallback, useEffect, useRef, useState } from "react";
import { Engine } from "./scene/engine";
import type { Section, Variant } from "./sim/plant";
import { TrackList } from "./TrackList";

const FIRST_SEED: Record<Variant, number> = { upright: 1, vine: 1 };

const VARIANTS: { id: Variant; key: string; name: string; text: string }[] = [
  {
    id: "upright",
    key: "1",
    name: "V1 Upright",
    text: "The main stalk climbs straight up, like a bean in still air. Branches do the wandering around it.",
  },
  {
    id: "vine",
    key: "2",
    name: "V2 Vine",
    text: "The main stalk itself wanders: up, down, left and right, but always drifting back toward the sun.",
  },
];

const CONTROLS: [string, string][] = [
  ["W or up", "Accelerate"],
  ["S, down or space", "Brake"],
  ["A and D, or left and right", "Steer, and choose a side at a fork"],
  ["C", "Change camera, and back to the film cut"],
  ["Drag", "Look around the car"],
  ["1 and 2", "Switch growth variant"],
  ["R", "Grow a new plant"],
  ["F", "Full screen"],
];

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const [variant, setVariant] = useState<Variant>(() =>
    new URLSearchParams(location.search).get("v") === "2" ? "vine" : "upright",
  );
  const start = useRef(variant);
  const [sections, setSections] = useState<Section[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!host.current) return;
    let e: Engine;
    try {
      e = new Engine(host.current, start.current, FIRST_SEED[start.current]);
    } catch (err) {
      console.error(err);
      setFailed(true);
      return;
    }
    engine.current = e;
    const sync = () =>
      setSections(
        e.plant.sections.map((s) => ({
          ...s,
          forks: [...s.forks],
          landings: [...s.landings],
        })),
      );
    e.onChange = sync;
    sync();
    if (new URLSearchParams(location.search).has("test"))
      (window as unknown as { __e: Engine }).__e = e;
    return () => {
      engine.current = null;
      e.dispose();
    };
  }, []);

  const grow = useCallback((v: Variant, seed: number) => {
    setVariant(v);
    start.current = v;
    engine.current?.load(v, seed);
  }, []);

  const full = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void host.current?.requestFullscreen?.();
  }, []);

  const fresh = useCallback(
    () => grow(start.current, 2 + Math.floor(Math.random() * 99999)),
    [grow],
  );

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (e.code === "Digit1") grow("upright", FIRST_SEED.upright);
      else if (e.code === "Digit2") grow("vine", FIRST_SEED.vine);
      else if (e.code === "KeyR") fresh();
      else if (e.code === "KeyF") full();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [grow, fresh, full]);

  const pick = (v: Variant) => {
    grow(v, FIRST_SEED[v]);
    window.scrollTo({ top: 0 });
  };
  const active = VARIANTS.find((v) => v.id === variant)!;
  const quiet =
    "min-h-11 cursor-pointer rounded-full px-4 font-medium text-leaf transition-colors hover:bg-mist";

  return (
    <div className="font-sans">
      <div
        ref={host}
        className="relative h-[calc(100svh-68px)] min-h-[320px] w-full overflow-hidden bg-[#8fb2bd]"
      >
        {failed && (
          <p className="absolute inset-0 grid place-content-center p-8 text-center text-xl">
            This scene needs WebGL 2, which this browser has turned off or does not
            support. The section list below still explains the layout.
          </p>
        )}
      </div>

      <nav
        aria-label="Growth variant"
        className="flex min-h-[68px] flex-wrap items-center gap-2 px-4 py-2 md:px-8"
      >
        {VARIANTS.map((v) => (
          <button
            key={v.id}
            type="button"
            aria-pressed={variant === v.id}
            onClick={() => pick(v.id)}
            className={`min-h-11 cursor-pointer rounded-full px-5 font-semibold transition-colors ${
              variant === v.id
                ? "bg-leaf text-haze"
                : "bg-mist text-leaf hover:bg-[#adc3b7]"
            }`}
          >
            {v.name}
          </button>
        ))}
        <span className="hidden grow sm:block" />
        <button type="button" onClick={fresh} className={`${quiet} hidden sm:block`}>
          New plant
        </button>
        <button type="button" onClick={full} className={`${quiet} hidden sm:block`}>
          Full screen
        </button>
        <a href="#track" className={`${quiet} grid place-items-center`}>
          Track list
        </a>
      </nav>

      <main className="mx-auto max-w-[76rem] px-4 pb-24 md:px-8">
        <section className="grid gap-10 pt-14 md:grid-cols-[1.1fr_1fr] md:gap-16 md:pt-20">
          <div>
            <h1 className="max-w-[14ch] text-4xl leading-[1.05] font-bold tracking-tight text-balance md:text-6xl">
              Drive a beanstalk while it grows
            </h1>
            <p className="mt-6 max-w-[56ch] text-lg leading-relaxed">
              Every stalk grows only at its tip. Nothing exists past that point, and
              nothing behind it ever changes shape. When a branch touches another
              stalk it stops, and a leaf opens there as a bridge.
            </p>
            <p className="mt-4 max-w-[56ch] text-lg leading-relaxed">
              The car drives itself until you take over. Its tread holds at any angle
              while the wheels turn, even upside down at a crawl. Stop completely on a
              wall and it lets go. A line then winds it back to the stalk.
            </p>
          </div>
          <div>
            <h2 className="text-xl font-semibold">Controls</h2>
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2.5 leading-snug">
              {CONTROLS.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="font-semibold">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-5 max-w-[48ch] leading-relaxed">
              On a touch screen, hold the picture to accelerate and slide left or right
              to steer. Add a second finger to brake.
            </p>
          </div>
        </section>

        <section id="track" className="scroll-mt-6 pt-20">
          <h2 className="text-3xl font-bold tracking-tight md:text-4xl">
            Track sections, {active.name}
          </h2>
          <p className="mt-3 max-w-[62ch] text-lg leading-relaxed">
            {active.text} Listed from the ground up and measured as it grows. Heights
            are relative to the base, and positions are distances along each stalk.
          </p>
          <div className="mt-8">
            <TrackList sections={sections} />
          </div>
        </section>
      </main>
    </div>
  );
}
