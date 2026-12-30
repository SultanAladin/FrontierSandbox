import { useEffect, useRef, useState } from "react";
import { Game, type HudState, type View } from "./three/game";
import { SPECIES_INFO } from "./three/plants";

type Tab = "field" | "lab" | "proof";
const VIEWS: View[] = ["front", "side", "rear", "top", "close"];
const PROOF_VIEWS = ["front", "side", "rear", "close"];

const panel = "rounded-2xl border border-white/10 bg-[#07140f]/75 backdrop-blur-md shadow-2xl";
const chip = (on: boolean) =>
  `cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold tracking-wide transition ${
    on ? "bg-emerald-300 text-emerald-950" : "bg-white/5 text-emerald-50/80 hover:bg-white/15"
  }`;

export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("field");
  const [hud, setHud] = useState<HudState>({ near: -1, phases: [], held: -1, struggle: 0, catches: 0, tour: false });
  const [species, setSpecies] = useState(0);
  const [labState, setLabState] = useState<"rest" | "attack" | "cycle">("rest");
  const [view, setView] = useState<View>("front");
  const [proofs, setProofs] = useState<Record<string, string>>({});
  const [zoom, setZoom] = useState<string | null>(null);
  const [help, setHelp] = useState(true);

  useEffect(() => {
    // let the loading screen paint before the heavy procedural build
    const id = window.setTimeout(() => {
      try {
        const g = new Game(canvas.current!);
        g.onHud = setHud;
        game.current = g;
        (window as unknown as { __game: Game }).__game = g;
        setReady(true);
      } catch (e) {
        console.error(e);
        setError("This experience needs WebGL 2. Please try a current browser with hardware acceleration.");
      }
    }, 60);
    return () => {
      window.clearTimeout(id);
      game.current?.dispose();
      game.current = null;
    };
  }, []);

  const total = SPECIES_INFO.length * 2 * PROOF_VIEWS.length;
  const done = Object.keys(proofs).length;

  useEffect(() => {
    if (!ready || tab !== "proof" || done >= total) return;
    let cancel = false;
    let chain = Promise.resolve();
    const run = () => {
      const g = game.current;
      if (!g || cancel) return;
      if (g.busy) {
        window.setTimeout(run, 100);
        return;
      }
      chain = g.renderProofs(
        (k, url) => setProofs((p) => ({ ...p, [k]: url })),
        () => cancel,
      );
      chain.catch(console.error);
    };
    run();
    return () => {
      cancel = true;
    };
    // restart only when entering the tab
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, tab]);

  const go = (t: Tab) => {
    setTab(t);
    game.current?.setMode(t === "field" ? "field" : "lab");
  };
  const pickSpecies = (i: number) => {
    setSpecies(i);
    game.current?.showLab(i);
  };
  const pickState = (s: "rest" | "attack" | "cycle") => {
    setLabState(s);
    game.current?.setLabState(s);
  };
  const pickView = (v: View) => {
    setView(v);
    game.current?.setLabView(v);
  };

  const info = SPECIES_INFO[species];
  const near = hud.near >= 0 ? SPECIES_INFO[hud.near] : null;
  const phase = hud.near >= 0 ? hud.phases[hud.near] : "";
  const hold = (key: string) => ({
    onPointerDown: () => game.current?.press(key, true),
    onPointerUp: () => game.current?.press(key, false),
    onPointerLeave: () => game.current?.press(key, false),
  });

  return (
    <div className="relative h-dvh w-screen overflow-hidden bg-[#06100c] text-emerald-50 select-none">
      <canvas ref={canvas} className="absolute inset-0 h-full w-full touch-none" />

      {!ready && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-[#06100c] p-6 text-center">
          {!error && <div className="h-12 w-12 animate-spin rounded-full border-4 border-emerald-300/20 border-t-emerald-300" />}
          <p className="font-serif text-xl">{error || "Growing the garden — sculpting petals, teeth and vines…"}</p>
        </div>
      )}

      <header
        className={`pointer-events-none absolute top-0 right-0 left-0 z-30 flex flex-wrap items-start justify-between gap-2 p-3 ${
          tab === "proof" ? "bg-[#06100c]/95" : ""
        }`}
      >
        <div>
          <h1 className="font-serif text-xl leading-none tracking-wide drop-shadow-lg sm:text-3xl">The Hungry Garden</h1>
          <p className="mt-1 text-[10px] tracking-[0.3em] text-emerald-200/70 uppercase">Six carnivorous species</p>
        </div>
        <nav className={`${panel} pointer-events-auto flex gap-1 p-1`}>
          {(
            [
              ["field", "Plant field"],
              ["lab", "Specimen lab"],
              ["proof", "Proof renders"],
            ] as const
          ).map(([t, l]) => (
            <button key={t} disabled={!ready} onClick={() => go(t)} className={chip(tab === t)}>
              {l}
            </button>
          ))}
        </nav>
      </header>

      {ready && tab === "field" && (
        <>
          {help && (
            <div className={`${panel} absolute top-28 left-3 z-20 max-w-64 sm:top-20 p-4 text-xs leading-relaxed`}>
              <p className="mb-2 font-semibold text-emerald-300">Some of these flowers are hunting.</p>
              <p>
                <b>Click / WASD</b> move · <b>Shift</b> run
                <br />
                <b>Drag</b> look · <b>Wheel</b> zoom
                <br />
                <b>C</b> creep (no trigger) · <b>F</b> throw lure
                <br />
                <b>Space</b> struggle free when grabbed
              </p>
              <button onClick={() => setHelp(false)} className="mt-2 cursor-pointer text-emerald-200/70 underline">
                Hide
              </button>
            </div>
          )}

          <div className="absolute right-3 bottom-3 z-20 flex flex-col items-end gap-2">
            <div className={`${panel} hidden p-2 sm:block`}>
              <p className="px-2 pb-1 text-[10px] tracking-widest text-emerald-200/60 uppercase">Approach a specimen</p>
              {SPECIES_INFO.map((s, i) => (
                <button
                  key={s.id}
                  onClick={(e) => {
                    game.current?.visit(i);
                    e.currentTarget.blur();
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-left text-xs hover:bg-white/10"
                >
                  <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                  <span className="flex-1">{s.name}</span>
                  <span className="w-14 text-right text-[10px] text-rose-300">{hud.phases[i] && hud.phases[i] !== "disguised" ? hud.phases[i] : ""}</span>
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                onClick={(e) => {
                  game.current?.setTour(!hud.tour);
                  e.currentTarget.blur();
                }}
                className={`${chip(hud.tour)} border border-white/10 !py-2`}
              >
                {hud.tour ? "■ Stop tour" : "▶ Auto tour"}
              </button>
              <button
                onClick={(e) => {
                  game.current?.throwLure();
                  e.currentTarget.blur();
                }}
                className={`${chip(false)} border border-white/10 !py-2`}
              >
                Throw lure
              </button>
              <button {...hold("c")} className={`${chip(false)} border border-white/10 !py-2`}>
                Hold to creep
              </button>
            </div>
          </div>

          <div className={`${panel} absolute bottom-16 left-3 z-20 max-w-[70vw] px-4 py-3 sm:bottom-3 sm:max-w-sm`}>
            {near ? (
              <>
                <p className="text-[10px] tracking-widest uppercase" style={{ color: phase === "disguised" ? "#86efac" : "#fda4af" }}>
                  {phase === "disguised" ? "Looks harmless…" : `⚠ ${phase}`}
                </p>
                <p className="font-serif text-lg">{phase === "disguised" ? near.disguise : near.name}</p>
                {phase !== "disguised" && <p className="text-xs text-emerald-100/70">{near.attack}</p>}
              </>
            ) : (
              <p className="text-xs text-emerald-100/70">Walk near the flowers. Movement wakes them.</p>
            )}
            <p className="mt-1 text-[10px] text-emerald-200/50">Times caught: {hud.catches}</p>
          </div>

          {hud.held >= 0 && (
            <div className="absolute bottom-32 left-1/2 z-40 -translate-x-1/2 text-center sm:bottom-6">
              <p className="animate-pulse font-serif text-4xl text-rose-200 drop-shadow-[0_0_20px_#f43f5e]">Grabbed!</p>
              <button onClick={() => game.current?.fight()} className="mt-3 cursor-pointer rounded-xl bg-rose-500 px-6 py-3 text-sm font-bold shadow-xl active:scale-95">
                Struggle! (Space)
              </button>
              <div className="mx-auto mt-2 h-2 w-48 overflow-hidden rounded-full bg-black/60">
                <div className="h-full bg-rose-300" style={{ width: `${Math.min(1, hud.struggle) * 100}%` }} />
              </div>
            </div>
          )}
        </>
      )}

      {ready && tab === "lab" && (
        <>
          <div className={`${panel} absolute top-28 left-3 z-20 flex max-w-[92vw] sm:top-20 flex-row gap-1 overflow-x-auto p-2 sm:flex-col`}>
            {SPECIES_INFO.map((s, i) => (
              <button key={s.id} onClick={() => pickSpecies(i)} className={`${chip(species === i)} shrink-0 text-left`}>
                <span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />
                {s.name}
              </button>
            ))}
          </div>
          <div className="absolute right-3 bottom-3 left-3 z-20 flex flex-wrap items-end justify-between gap-2">
            <div className={`${panel} max-w-sm p-4`}>
              <p className="font-serif text-xl" style={{ color: info.color }}>
                {info.name}
              </p>
              <p className="text-xs text-emerald-100/50 italic">{info.latin}</p>
              <p className="mt-2 text-xs">
                <b className="text-emerald-300">Disguise:</b> {info.disguise}
                <br />
                <b className="text-rose-300">Attack:</b> {info.attack}
              </p>
            </div>
            <div className={`${panel} flex flex-col gap-2 p-2`}>
              <div className="flex gap-1">
                {(
                  [
                    ["rest", "At rest"],
                    ["attack", "Mid-attack"],
                    ["cycle", "▶ Live cycle"],
                  ] as const
                ).map(([s, l]) => (
                  <button key={s} onClick={() => pickState(s)} className={chip(labState === s)}>
                    {l}
                  </button>
                ))}
              </div>
              <div className="flex gap-1">
                {VIEWS.map((v) => (
                  <button key={v} onClick={() => pickView(v)} className={`${chip(view === v)} capitalize`}>
                    {v === "close" ? "Close-up" : v}
                  </button>
                ))}
              </div>
              <p className="text-center text-[10px] text-emerald-200/50">Drag to orbit · wheel to zoom</p>
            </div>
          </div>
        </>
      )}

      {ready && tab === "proof" && (
        <div className="absolute inset-0 z-20 overflow-y-auto bg-[#06100c] px-3 pt-32 pb-10 sm:px-8 sm:pt-24">
          <div className="mx-auto max-w-6xl">
            <p className="mb-1 font-serif text-2xl">Proof renders</p>
            <p className="mb-4 text-sm text-emerald-100/60">
              Rendered live from the same meshes you play against. Click a frame to enlarge.
            </p>
            <div className="mb-6 h-1.5 overflow-hidden rounded-full bg-white/10">
              <div className="h-full bg-emerald-300 transition-all" style={{ width: `${(done / total) * 100}%` }} />
            </div>
            {SPECIES_INFO.map((s) => (
              <section key={s.id} className="mb-10">
                <h2 className="mb-2 font-serif text-xl" style={{ color: s.color }}>
                  {s.name}
                </h2>
                {(["rest", "attack"] as const).map((st) => (
                  <div key={st} className="mb-3">
                    <p className="mb-1 text-[10px] tracking-widest text-emerald-200/60 uppercase">{st === "rest" ? "At rest — disguised" : "Mid-attack — extended"}</p>
                    <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                      {PROOF_VIEWS.map((v) => {
                        const key = `${s.id}-${st}-${v}`;
                        return (
                          <button key={v} onClick={() => proofs[key] && setZoom(key)} className="relative aspect-[4/3] cursor-zoom-in overflow-hidden rounded-xl border border-white/10 bg-white/5">
                            {proofs[key] ? <img src={proofs[key]} alt={key} className="h-full w-full object-cover" /> : <span className="text-xs text-white/30">rendering…</span>}
                            <span className="absolute bottom-1 left-1 rounded bg-black/60 px-2 py-0.5 text-[10px] uppercase">{v === "close" ? "close-up" : v}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </section>
            ))}
          </div>
        </div>
      )}

      {zoom && proofs[zoom] && (
        <div onClick={() => setZoom(null)} className="absolute inset-0 z-50 flex cursor-zoom-out flex-col items-center justify-center gap-3 bg-black/90 p-4">
          <img src={proofs[zoom]} alt={zoom} className="max-h-[82vh] w-auto max-w-full min-w-[60vw] rounded-xl object-contain" />
          <a href={proofs[zoom]} download={`${zoom}.jpg`} onClick={(e) => e.stopPropagation()} className={chip(true)}>
            Download {zoom}.jpg
          </a>
        </div>
      )}
    </div>
  );
}
