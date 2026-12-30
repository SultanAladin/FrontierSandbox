import { useCallback, useEffect, useRef, useState } from "react";
import { Game, HudState, View, VIEWS } from "./three/game";
import ProofSheet from "./ProofSheet";
import { SPECIES } from "./speciesInfo";
import { cn } from "./utils/cn";

type Screen = "field" | "studio" | "proof";

const btn = "rounded-md border px-3 py-1.5 text-xs font-medium tracking-wide transition cursor-pointer select-none";
const off = "border-white/10 bg-black/40 text-emerald-50/80 hover:bg-white/10";
const on = "border-emerald-300/70 bg-emerald-300/20 text-white";

export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [screen, setScreen] = useState<Screen>("field");
  const [idx, setIdx] = useState(0);
  const [view, setView] = useState<View>("front");
  const [state, setState] = useState<"rest" | "attack" | "loop">("rest");
  const [hud, setHud] = useState<HudState | null>(null);

  useEffect(() => {
    let g: Game | null = null;
    const id = window.setTimeout(() => {
      try {
        g = new Game(canvas.current!);
        g.onHud = setHud;
        g.start();
        game.current = g;
        (window as unknown as { __game: Game }).__game = g;
        setReady(true);
      } catch (e) {
        console.error(e);
        setError(e instanceof Error ? e.message : String(e));
      }
    }, 60);
    return () => {
      window.clearTimeout(id);
      g?.dispose();
    };
  }, []);

  const go = (s: Screen) => {
    const g = game.current;
    if (!g) return;
    setScreen(s);
    g.paused = s === "proof";
    g.setMode(s === "field" ? "field" : "studio");
  };

  const inspect = useCallback((i: number, v: View, s: "rest" | "attack" | "loop") => {
    const g = game.current;
    if (!g) return;
    setIdx(i);
    setView(v);
    setState(s);
    g.setStudio(i, v, s === "rest" ? 0 : 1);
    g.studioAuto = s === "loop";
  }, []);

  const phases = hud?.phases ?? [];
  const tap = (e: React.MouseEvent<HTMLButtonElement>) => e.currentTarget.blur();

  return (
    <div className="fixed inset-0 overflow-hidden bg-[#06100e] font-sans text-emerald-50">
      <canvas ref={canvas} className="h-full w-full touch-none" />

      {!ready && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
          {error ? (
            <p className="max-w-sm text-center text-sm text-rose-200">This experience needs WebGL 2. {error}</p>
          ) : (
            <>
              <div className="h-10 w-10 animate-spin rounded-full border-2 border-emerald-200/20 border-t-emerald-300" />
              <p className="text-sm tracking-[0.3em] text-emerald-200/70 uppercase">Growing the field…</p>
            </>
          )}
        </div>
      )}

      {ready && screen !== "proof" && (
        <header className="pointer-events-none absolute inset-x-0 top-0 flex flex-wrap items-start justify-between gap-2 p-3 sm:p-4">
          <div className="drop-shadow-[0_2px_8px_rgba(0,0,0,.9)]">
            <h1 className="font-serif text-xl tracking-wide sm:text-2xl">The Hungry Meadow</h1>
            <p className="text-[11px] tracking-[0.2em] text-emerald-200/70 uppercase">Six carnivorous species · all solid 3D</p>
          </div>
          <nav className="pointer-events-auto flex gap-1.5">
            {(["field", "studio", "proof"] as Screen[]).map((s) => (
              <button key={s} className={cn(btn, screen === s ? on : off)} onClick={(e) => (tap(e), s === "studio" ? (go(s), inspect(idx, view, state)) : go(s))}>
                {s === "field" ? "Field" : s === "studio" ? "Inspect" : "Proof renders"}
              </button>
            ))}
          </nav>
        </header>
      )}

      {ready && screen === "field" && hud && (
        <>
          <aside className="absolute top-28 left-3 flex w-52 flex-col gap-1 sm:top-20 sm:left-4">
            <p className="hidden text-[10px] tracking-[0.2em] text-emerald-200/60 uppercase sm:block">Walk up to a specimen</p>
            {SPECIES.map((s, i) => (
              <button key={s.name} className={cn(btn, off, "hidden items-center gap-2 text-left sm:flex")} onClick={(e) => (tap(e), game.current!.visit(i))}>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color, boxShadow: `0 0 8px ${s.color}` }} />
                <span className="flex-1">{s.name}</span>
                {phases[i] && phases[i] !== "rest" && phases[i] !== "cool" && <span className="animate-pulse text-rose-300">!</span>}
              </button>
            ))}
            <select className={cn(btn, off, "sm:hidden")} value="" onChange={(e) => game.current!.visit(Number(e.target.value))}>
              <option value="" disabled>Walk to…</option>
              {SPECIES.map((s, i) => <option key={s.name} value={i} className="bg-black">{s.name}</option>)}
            </select>
          </aside>

          {hud.message && !hud.held && (
            <div className="pointer-events-none absolute bottom-24 left-1/2 w-max max-w-[92vw] -translate-x-1/2 rounded-full bg-black/60 px-5 py-2 text-center text-sm backdrop-blur">{hud.message}</div>
          )}

          {hud.held && (
            <div className="absolute right-3 bottom-16 w-72 max-w-[85vw] rounded-xl border border-rose-400/40 bg-black/70 p-4 text-center backdrop-blur">
              <p className="text-sm font-semibold text-rose-200">Seized by the {hud.held}</p>
              <p className="mt-2 text-left text-[10px] tracking-widest text-emerald-200/70 uppercase">Break free</p>
              <div className="h-2.5 overflow-hidden rounded bg-white/10"><div className="h-full bg-emerald-300" style={{ width: `${hud.struggle * 100}%` }} /></div>
              <p className="mt-2 text-left text-[10px] tracking-widest text-rose-200/70 uppercase">Dragged to the maw</p>
              <div className="h-1.5 overflow-hidden rounded bg-white/10"><div className="h-full bg-rose-500" style={{ width: `${hud.pull * 100}%` }} /></div>
              <button className="mt-3 w-full cursor-pointer rounded-md bg-rose-500 py-2 text-sm font-bold active:bg-rose-400" onPointerDown={() => game.current!.fight()}>STRUGGLE (Space)</button>
            </div>
          )}

          <footer className="absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-2 p-3 sm:p-4">
            <p className="max-w-md rounded-md bg-black/45 px-3 py-2 text-[11px] leading-relaxed text-emerald-100/80 backdrop-blur">
              <b>WASD</b> / click ground: walk · <b>Shift</b>: creep · <b>Drag</b>: look · <b>Scroll</b>: zoom · <b>F</b>: throw a lure
            </p>
            <div className="flex items-center gap-2">
              <span className="rounded-md bg-black/45 px-3 py-1.5 text-[11px] text-emerald-100/70">Escaped {hud.escaped} · Devoured {hud.caught}</span>
              <button className={cn(btn, "border-amber-300/60 bg-amber-400/20 text-amber-100 hover:bg-amber-400/35")} onClick={(e) => (tap(e), game.current!.throwProbe())}>Throw lure (F)</button>
            </div>
          </footer>
        </>
      )}

      {ready && screen === "studio" && (
        <footer className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 p-3">
          <div className="pointer-events-none max-w-xl text-center drop-shadow-[0_2px_6px_rgba(0,0,0,1)]">
            <p className="font-serif text-lg" style={{ color: SPECIES[idx].color }}>{SPECIES[idx].name} <i className="text-xs text-white/60">{SPECIES[idx].latin}</i></p>
            <p className="text-xs text-emerald-50/70">{SPECIES[idx].note}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-1.5">
            {SPECIES.map((s, i) => (
              <button key={s.name} className={cn(btn, idx === i ? on : off)} onClick={() => inspect(i, view, state)}>{s.name}</button>
            ))}
          </div>
          <div className="flex flex-wrap justify-center gap-1.5">
            {VIEWS.map((v) => (
              <button key={v} className={cn(btn, "capitalize", view === v ? on : off)} onClick={() => inspect(idx, v, state)}>{v === "close" ? "Close-up" : v}</button>
            ))}
            <span className="w-3" />
            {(["rest", "attack", "loop"] as const).map((s) => (
              <button key={s} className={cn(btn, state === s ? on : off)} onClick={() => inspect(idx, view, s)}>{s === "rest" ? "Disguised" : s === "attack" ? "Mid-attack" : "Animate"}</button>
            ))}
          </div>
          <p className="text-[10px] text-white/45">Drag to orbit · scroll or pinch to zoom</p>
        </footer>
      )}

      {ready && screen === "proof" && <ProofSheet game={game.current!} onClose={() => go("field")} />}
    </div>
  );
}
