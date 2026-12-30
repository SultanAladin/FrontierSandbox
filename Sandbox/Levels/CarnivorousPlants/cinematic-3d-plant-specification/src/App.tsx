import { useCallback, useEffect, useRef, useState } from "react";
import { Engine, Hud, Mode, VIEWS, ViewName } from "./three/engine";
import { cn } from "./utils/cn";

const INFO = [
  ["Multi-Stamen Snapper", "Dionaea flagellifera", "#f08ac8", "A gnarled flowering shrub with a single tall white-and-pink bud.", "Petals peel open and six whip stamens lash out; red trap-jaws seize the prey."],
  ["Honeyneedle", "Capimel pseudophytus", "#ff5a86", "A sweet magenta-and-gold blossom nodding above a leafy crimson tussock.", "The ringed stalk rears into a serpent loop and thrusts its needle; the body maw gapes while vines bind the prey."],
  ["Burrowing Flower-Maw", "Serpentiflora subterranea", "#ff6a3c", "A flat coral rosette pressed to the soil. Everything else is underground.", "Erupts like a serpent, flares its petal frill, drops its fanged jaws and fires a forked tongue."],
  ["Bioluminescent Tendril Lily", "Lilium phosphorae", "#4dff8a", "A shy pink bud on old roots, with seed pods idly strewn on the soil.", "The star bloom unfolds; the pods prove to be glowing lure bulbs that rise on vines and snare."],
  ["Thorned Snapdragon Orchid", "Antirrhinum draconis", "#f7b8e8", "A dewy orchid bud on a thorned stem above an old spiny seed case.", "Petals unfurl, curled filaments whip out, and the seed case splits into a toothed pod-jaw."],
  ["Barbed Vine-Runner", "Rubus lingualis", "#b56bff", "A purple bramble patch guarding one drooping pink bud.", "The blossom rears on its neck, blue toothed petals flare and three long tongues lash and grab."],
] as const;

const panel = "rounded-2xl border border-white/10 bg-[#07110f]/75 backdrop-blur-md shadow-2xl";
const btn = "rounded-lg border border-white/10 px-3 py-1.5 text-xs font-medium transition hover:bg-white/15 cursor-pointer select-none";
const on = "bg-emerald-300 text-emerald-950 border-emerald-200 hover:bg-emerald-200";

type Shots = Record<string, string>;

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<Mode>("field");
  const [hud, setHud] = useState<Hud | null>(null);
  const [sel, setSel] = useState(0);
  const [attack, setAttack] = useState(false);
  const [view, setView] = useState<ViewName>("front");
  const [turn, setTurn] = useState(false);
  const [wire, setWire] = useState(false);
  const [clay, setClay] = useState(false);
  const [shots, setShots] = useState<Shots>({});
  const [zoom, setZoom] = useState<string | null>(null);
  const shotsRef = useRef<Shots>({});

  useEffect(() => {
    // let the loading screen paint before the meshes are sculpted
    const id = setTimeout(() => {
      const e = new Engine(host.current!);
      e.onHud = setHud;
      engine.current = e;
      (window as unknown as { __engine: Engine }).__engine = e;
      setReady(true);
    }, 60);
    return () => {
      clearTimeout(id);
      engine.current?.dispose();
      engine.current = null;
    };
  }, []);

  const changeMode = (m: Mode) => {
    setMode(m);
    setAttack(false);
    setView("front");
    const e = engine.current!;
    e.setLab(sel, false, null);
    e.setMode(m);
    e.setRender(m === "lab" && wire, m === "lab" && clay);
  };

  const lab = (i: number, a: boolean, v: ViewName, snap = true) => {
    setSel(i);
    setAttack(a);
    setView(v);
    engine.current!.setLab(i, a, v, snap);
  };

  const runProof = useCallback((i: number) => {
    const e = engine.current;
    if (!e) return;
    if (VIEWS.every((v) => shotsRef.current[`${i}-false-${v}`] && shotsRef.current[`${i}-true-${v}`])) return;
    e.renderProof(i, (a, v, url) => {
      shotsRef.current = { ...shotsRef.current, [`${i}-${a}-${v}`]: url };
      setShots(shotsRef.current);
    });
  }, []);

  useEffect(() => {
    if (mode === "proof") runProof(sel);
  }, [mode, sel, runProof]);

  const info = INFO[sel];
  const done = VIEWS.flatMap((v) => [shots[`${sel}-false-${v}`], shots[`${sel}-true-${v}`]]).filter(Boolean).length;

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#06100e] font-sans text-emerald-50">
      <div ref={host} className="absolute inset-0 touch-none" />

      {!ready && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-[#06100e]">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-emerald-300/30 border-t-emerald-300" />
          <p className="font-serif text-lg italic text-emerald-100/80">Sculpting the carnivorous field…</p>
        </div>
      )}

      <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex flex-wrap items-start justify-between gap-2 p-3">
        <div className="drop-shadow-lg">
          <h1 className="font-serif text-xl font-semibold tracking-wide sm:text-2xl">The Hungry Meadow</h1>
          <p className="text-[11px] uppercase tracking-[0.25em] text-emerald-200/60">Six carnivorous species · real-time 3D</p>
        </div>
        <nav className={cn(panel, "pointer-events-auto flex gap-1 p-1")}>
          {([["field", "Field"], ["lab", "Specimen Lab"], ["proof", "Proof Renders"]] as const).map(([m, label]) => (
            <button key={m} disabled={!ready} onClick={() => changeMode(m)} className={cn(btn, "border-transparent", mode === m && on)}>
              {label}
            </button>
          ))}
        </nav>
      </header>

      {ready && mode === "field" && hud && (
        <>
          <aside className={cn(panel, "absolute left-3 top-20 z-20 hidden w-72 p-2 md:block")}>
            <p className="px-2 pb-1 text-[10px] uppercase tracking-widest text-emerald-200/50">Click a species to approach it</p>
            {INFO.map(([name, latin, color], i) => (
              <button key={name} onClick={() => engine.current!.visit(i)} className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-white/10">
                <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", hud.states[i] !== "disguised" && "animate-ping")} style={{ background: color }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold">{name}</span>
                  <span className="block truncate text-[10px] italic text-emerald-100/50">{latin}</span>
                </span>
                <span className={cn("text-[9px] uppercase", hud.states[i] === "disguised" ? "text-emerald-200/40" : "font-bold text-rose-300")}>{hud.states[i] === "disguised" ? "hidden" : hud.states[i]}</span>
              </button>
            ))}
            <div className="mt-1 flex justify-between border-t border-white/10 px-2 pt-2 text-[11px] text-emerald-100/70">
              <span>Escapes {hud.escaped}</span>
              <span>Devoured {hud.devoured}</span>
            </div>
          </aside>

          {hud.message && <div className="pointer-events-none absolute inset-x-0 top-32 z-20 flex justify-center px-4 sm:top-24"><div className={cn(panel, "px-5 py-2 text-center font-serif text-sm italic")}>{hud.message}</div></div>}

          {hud.grabbedBy !== null && (
            <>
              <div className="pointer-events-none absolute inset-0 z-10" style={{ boxShadow: `inset 0 0 ${80 + hud.pull * 220}px rgba(150,0,40,${0.35 + hud.pull * 0.5})` }} />
              <div className="absolute inset-x-0 bottom-24 z-30 flex flex-col items-center gap-2">
                <div className="h-3 w-64 overflow-hidden rounded-full border border-white/20 bg-black/60">
                  <div className="h-full bg-gradient-to-r from-amber-300 to-emerald-300 transition-[width] duration-75" style={{ width: `${hud.struggle * 100}%` }} />
                </div>
                <button onPointerDown={() => engine.current!.fight()} className="animate-pulse cursor-pointer select-none rounded-full bg-rose-500 px-8 py-3 text-sm font-bold uppercase tracking-widest shadow-xl">
                  Struggle! (Space)
                </button>
              </div>
            </>
          )}

          <div className="absolute inset-x-0 bottom-3 z-20 flex flex-col items-center gap-2 px-3">
            <div className={cn(panel, "flex flex-wrap items-center justify-center gap-2 p-2")}>
              <button className={cn(btn, hud.tour && on)} onClick={() => engine.current!.setTour(!hud.tour)}>{hud.tour ? "■ Stop tour" : "▶ Cinematic tour"}</button>
              <button className={btn} onClick={() => engine.current!.throwLure()}>✦ Throw lure (F)</button>
              <span className="px-2 text-[11px] text-emerald-100/60">WASD / click ground to walk · drag to orbit · scroll to zoom</span>
            </div>
          </div>
        </>
      )}

      {ready && mode === "lab" && (
        <>
          <aside className={cn(panel, "absolute left-3 top-32 z-20 w-56 p-2 sm:top-20 sm:w-64")}>
            {INFO.map(([name, , color], i) => (
              <button key={name} onClick={() => lab(i, attack, view)} className={cn("flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-white/10", sel === i && "bg-white/15 font-semibold")}>
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
                {name}
              </button>
            ))}
            <div className="mt-2 hidden border-t border-white/10 p-2 text-[11px] leading-relaxed text-emerald-100/70 sm:block">
              <p className="italic" style={{ color: info[2] }}>{info[1]}</p>
              <p className="mt-1"><b>At rest:</b> {info[3]}</p>
              <p className="mt-1"><b>Attack:</b> {info[4]}</p>
            </div>
          </aside>
          <div className="absolute inset-x-0 bottom-3 z-20 flex justify-center px-3">
            <div className={cn(panel, "flex flex-wrap items-center justify-center gap-1.5 p-2")}>
              <button className={cn(btn, !attack && on)} onClick={() => lab(sel, false, view, false)}>At rest</button>
              <button className={cn(btn, attack && "border-rose-300 bg-rose-500 hover:bg-rose-400")} onClick={() => lab(sel, true, view, false)}>Attack!</button>
              <span className="mx-1 h-5 w-px bg-white/15" />
              {VIEWS.map((v) => (
                <button key={v} className={cn(btn, "capitalize", view === v && on)} onClick={() => lab(sel, attack, v)}>{v === "close" ? "Close-up" : v}</button>
              ))}
              <span className="mx-1 h-5 w-px bg-white/15" />
              <button className={cn(btn, turn && on)} onClick={() => { setTurn(!turn); engine.current!.setTurntable(!turn); }}>Turntable</button>
              <button className={cn(btn, clay && on)} onClick={() => { setClay(!clay); engine.current!.setRender(wire, !clay); }}>Clay</button>
              <button className={cn(btn, wire && on)} onClick={() => { setWire(!wire); engine.current!.setRender(!wire, clay); }}>Wireframe</button>
            </div>
          </div>
        </>
      )}

      {ready && mode === "proof" && (
        <div className="absolute inset-0 z-20 overflow-y-auto bg-[#06100e] px-4 pb-8 pt-20">
          <div className="mx-auto max-w-7xl">
            <div className="flex flex-wrap gap-2">
              {INFO.map(([name, , color], i) => (
                <button key={name} onClick={() => { setSel(i); }} className={cn(btn, "flex items-center gap-2", sel === i && on)}>
                  <span className="h-2 w-2 rounded-full" style={{ background: color }} />
                  {name}
                </button>
              ))}
            </div>
            <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-serif text-2xl" style={{ color: info[2] }}>{info[0]} <span className="text-sm italic text-emerald-100/50">{info[1]}</span></h2>
              <p className="text-xs text-emerald-100/50">{done < 10 ? `Rendering ${done}/10…` : "10 stills rendered live from the 3D meshes · click to enlarge"}</p>
            </div>
            {[false, true].map((a) => (
              <section key={String(a)} className="mt-4">
                <h3 className="mb-2 text-xs uppercase tracking-[0.25em] text-emerald-200/70">{a ? "Mid-attack (extended)" : "At rest (disguised)"}</h3>
                <p className="mb-2 text-xs text-emerald-100/50">{a ? info[4] : info[3]}</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                  {VIEWS.map((v) => {
                    const url = shots[`${sel}-${a}-${v}`];
                    return (
                      <figure key={v} className="overflow-hidden rounded-xl border border-white/10 bg-black/40">
                        {url ? <img src={url} alt={`${info[0]} ${v}`} onClick={() => setZoom(url)} className="aspect-[32/27] w-full cursor-zoom-in object-cover" /> : <div className="aspect-[32/27] w-full animate-pulse bg-white/5" />}
                        <figcaption className="px-2 py-1 text-center text-[10px] uppercase tracking-widest text-emerald-100/60">{v === "close" ? "Close-up" : v}</figcaption>
                      </figure>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}

      {zoom && (
        <div className="absolute inset-0 z-40 flex cursor-zoom-out items-center justify-center bg-black/90 p-6" onClick={() => setZoom(null)}>
          <img src={zoom} alt="Proof render enlarged" className="h-full w-full object-contain" />
        </div>
      )}
    </div>
  );
}
