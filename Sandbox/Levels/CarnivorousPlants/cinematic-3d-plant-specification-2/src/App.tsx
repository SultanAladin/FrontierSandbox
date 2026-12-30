import { useEffect, useRef, useState } from "react";
import { Game, type Hud, type Mode, type View } from "./game";
import type { Info } from "./plants/base";

const VIEWS: View[] = ["front", "side", "rear", "close"];
type Shot = { key: string; url: string; name: string; view: View; attack: boolean };

const btn = (on: boolean) =>
  `rounded-lg border px-3 py-1.5 text-xs font-semibold capitalize tracking-wide backdrop-blur transition ${
    on ? "border-fuchsia-300/70 bg-fuchsia-500/30 text-white" : "border-white/15 bg-black/40 text-emerald-50/80 hover:bg-white/10"
  }`;

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [species, setSpecies] = useState<Info[]>([]);
  const [mode, setMode] = useState<Mode>("explore");
  const [sel, setSel] = useState(0);
  const [attack, setAttack] = useState(false);
  const [view, setView] = useState<View>("front");
  const [hud, setHud] = useState<Hud>({ grabbed: null, struggle: 0, hunting: [], notice: "", escapes: 0, caught: 0 });
  const [proofs, setProofs] = useState<Shot[]>([]);
  const [showProofs, setShowProofs] = useState(false);
  const [filter, setFilter] = useState(0);
  const [zoom, setZoom] = useState<Shot | null>(null);
  const [help, setHelp] = useState(true);
  const run = useRef(0);

  useEffect(() => {
    let game: Game | null = null;
    // let the loading screen paint before building geometry
    const id = setTimeout(() => {
      game = new Game(canvasRef.current!);
      game.onHud = setHud;
      gameRef.current = game;
      (window as unknown as { __game: Game }).__game = game;
      setSpecies(game.creatures.map((c) => c.info));
    }, 60);
    return () => {
      clearTimeout(id);
      game?.dispose();
    };
  }, []);

  const g = () => gameRef.current!;
  const changeMode = (m: Mode) => {
    g().setMode(m);
    setMode(m);
  };
  const pick = (i: number) => {
    setSel(i);
    if (mode === "studio") g().select(i);
    else {
      g().selected = i;
      g().visit(i);
      setHelp(false);
    }
  };
  const chooseView = (v: View) => {
    setView(v);
    g().setView(v);
  };
  const chooseAttack = (a: boolean) => {
    setAttack(a);
    g().setAttack(a);
  };

  const generate = async (only: number) => {
    setShowProofs(true);
    setFilter(only);
    const token = ++run.current;
    for (const attackState of [false, true])
      for (const v of VIEWS) {
        const key = `${only}-${attackState}-${v}`;
        if (proofs.some((p) => p.key === key)) continue;
        await new Promise((r) => setTimeout(r, 30));
        if (token !== run.current) return;
        const url = g().renderProof(only, v, attackState);
        setProofs((list) => (list.some((p) => p.key === key) ? list : [...list, { key, url, name: species[only].name, view: v, attack: attackState }]));
      }
  };

  // the live scene sleeps while the proof gallery is open
  useEffect(() => {
    if (gameRef.current) gameRef.current.paused = showProofs;
  }, [showProofs, proofs]);

  const info = species[sel];
  const loading = species.length === 0;

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-[#0b1512] font-sans text-emerald-50">
      <div className="absolute inset-0">
        <canvas ref={canvasRef} className="h-full w-full touch-none" />
      </div>

      {loading && (
        <div className="absolute inset-0 grid place-items-center bg-[#0b1512]">
          <div className="text-center">
            <div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-4 border-fuchsia-400/30 border-t-fuchsia-300" />
            <p className="font-serif text-xl">Growing the field…</p>
            <p className="mt-1 text-xs text-emerald-200/50">Sculpting every petal, tooth and root</p>
          </div>
        </div>
      )}

      {!loading && (
        <>
          <header className="pointer-events-none absolute inset-x-0 top-0 flex flex-wrap items-start justify-between gap-3 p-4">
            <div>
              <h1 className="font-serif text-2xl font-bold tracking-wide drop-shadow-lg md:text-3xl">The Hungry Meadow</h1>
              <p className="text-xs text-emerald-200/70">Six carnivorous species hide among the flowers</p>
            </div>
            <nav className="pointer-events-auto flex gap-2">
              <button className={btn(mode === "explore")} onClick={() => changeMode("explore")}>Explore</button>
              <button className={btn(mode === "studio")} onClick={() => changeMode("studio")}>Specimen studio</button>
              <button className={btn(showProofs)} onClick={() => generate(sel)}>Proof renders</button>
            </nav>
          </header>

          <aside className="absolute left-3 top-28 flex w-36 flex-col gap-1.5 md:top-24 md:w-52">
            {species.map((s, i) => (
              <button key={s.id} className={btn(i === sel) + " text-left"} onClick={(e) => { pick(i); e.currentTarget.blur(); }}>
                {s.name}
              </button>
            ))}
            <p className="px-1 text-[10px] text-emerald-200/50">{mode === "explore" ? "Click a name to travel near it" : "Click a name to inspect it"}</p>
          </aside>

          {mode === "studio" && info && (
            <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 p-4">
              <div className="max-w-lg rounded-xl border border-white/10 bg-black/45 px-4 py-2 text-center backdrop-blur">
                <p className="font-serif italic text-fuchsia-200">{info.latin}</p>
                <p className="text-xs text-emerald-100/80">{attack ? info.attack : info.disguise}</p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <button className={btn(!attack)} onClick={() => chooseAttack(false)}>At rest</button>
                <button className={btn(attack)} onClick={() => chooseAttack(true)}>Attack</button>
                <span className="w-4" />
                {[...VIEWS, "top" as View].map((v) => (
                  <button key={v} className={btn(view === v)} onClick={() => chooseView(v)}>{v}</button>
                ))}
              </div>
              <p className="text-[10px] text-emerald-200/50">Drag to orbit · scroll to zoom</p>
            </div>
          )}

          {mode === "explore" && (
            <>
              {help && !hud.grabbed && (
                <div className="absolute right-3 top-24 w-60 rounded-xl border border-white/10 bg-black/50 p-3 text-xs leading-relaxed backdrop-blur">
                  <p><b>WASD</b> / click ground — walk</p>
                  <p><b>Shift</b> run · <b>C</b> creep (undetected at range)</p>
                  <p><b>Drag</b> look · <b>scroll</b> zoom</p>
                  <p><b>F</b> throw a glowing lure</p>
                  <p><b>Space</b> struggle when seized</p>
                  <p className="mt-2 text-emerald-200/60">They sense motion. Anything moving nearby wakes them.</p>
                  <button className="mt-2 text-fuchsia-200 underline" onClick={() => setHelp(false)}>Hide</button>
                </div>
              )}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 p-4">
                {hud.notice && <div className="rounded-full bg-black/60 px-5 py-2 font-serif text-sm">{hud.notice}</div>}
                {hud.grabbed ? (
                  <div className="pointer-events-auto w-full max-w-sm rounded-2xl border border-rose-400/50 bg-rose-950/70 p-4 text-center backdrop-blur">
                    <p className="font-serif text-lg">Seized by the {hud.grabbed}!</p>
                    <div className="my-3 h-3 overflow-hidden rounded-full bg-black/50">
                      <div className="h-full bg-gradient-to-r from-amber-400 to-lime-300" style={{ width: `${hud.struggle * 100}%` }} />
                    </div>
                    <button className={btn(true) + " w-full py-3"} onPointerDown={() => g().struggle()}>Mash SPACE / tap to struggle</button>
                  </div>
                ) : (
                  <>
                    {hud.hunting.length > 0 && <p className="animate-pulse text-sm font-bold text-rose-300">⚠ {hud.hunting.join(" · ")} is hunting</p>}
                    <div className="pointer-events-auto flex gap-2">
                      <button className={btn(false)} onClick={(e) => { g().throwLure(); e.currentTarget.blur(); }}>Throw lure (F)</button>
                      <button className={btn(help)} onClick={(e) => { setHelp(!help); e.currentTarget.blur(); }}>Controls</button>
                    </div>
                    <p className="text-[10px] text-emerald-200/60">Escapes {hud.escapes} · Devoured {hud.caught}</p>
                  </>
                )}
              </div>
            </>
          )}

          {showProofs && (
            <div className="absolute inset-0 overflow-y-auto bg-[#0b1114]/95 p-4 md:p-8">
              <div className="mx-auto max-w-6xl select-text">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-serif text-2xl">Proof renders — {species[filter].name}</h2>
                  <button className={btn(false)} onClick={() => { run.current++; setShowProofs(false); }}>Close ✕</button>
                </div>
                <div className="mb-6 flex flex-wrap gap-2">
                  {species.map((s, i) => (
                    <button key={s.id} className={btn(filter === i)} onClick={() => generate(i)}>{s.name}</button>
                  ))}
                </div>
                {[false, true].map((a) => (
                  <section key={String(a)} className="mb-6">
                    <h3 className="mb-2 text-sm font-bold uppercase tracking-widest text-fuchsia-200">{a ? "Mid-attack (extended)" : "At rest (disguised)"}</h3>
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                      {VIEWS.map((v) => {
                        const shot = proofs.find((p) => p.key === `${filter}-${a}-${v}`);
                        return (
                          <figure key={v} className="overflow-hidden rounded-lg border border-white/10 bg-black/30">
                            {shot ? (
                              <img src={shot.url} alt={`${shot.name} ${v}`} className="w-full cursor-zoom-in" onClick={() => setZoom(shot)} />
                            ) : (
                              <div className="grid aspect-[16/13] animate-pulse place-items-center text-xs text-emerald-200/40">rendering…</div>
                            )}
                            <figcaption className="flex justify-between px-2 py-1 text-xs capitalize">
                              {v}
                              {shot && <a href={shot.url} download={`${species[filter].id}-${a ? "attack" : "rest"}-${v}.jpg`} className="text-fuchsia-200 underline">save</a>}
                            </figcaption>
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
            <button className="absolute inset-0 grid place-items-center bg-black/90 p-4" onClick={() => setZoom(null)}>
              <img src={zoom.url} alt={zoom.name} className="max-h-full w-full max-w-5xl object-contain" />
            </button>
          )}
        </>
      )}
    </div>
  );
}
