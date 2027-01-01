import { useEffect, useRef, useState } from "react";
import { Game, Hud, LAPS } from "./game/game";
import { BARRIERS } from "./game/growth";
import { SPECIES } from "./game/species";

let game: Game | null = null; // one WebGL context for the page's lifetime
const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, "0")}`;
const btn = "pointer-events-auto cursor-pointer select-none outline-offset-4 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#f3ead6]";
const primary = `${btn} bg-[#f3ead6] text-[#161a12] hover:bg-[#ffb23e] active:bg-[#e89a24]`;
const quiet = `${btn} bg-[#1d2720]/85 text-[#f3ead6] hover:bg-[#f3ead6] hover:text-[#161a12]`;

export default function App() {
  const cv = useRef<HTMLCanvasElement>(null);
  const [load, setLoad] = useState<{ s: string; k: number } | null>({ s: "Opening", k: 0 });
  const [fail, setFail] = useState("");
  const [hud, setHud] = useState<Hud | null>(null);
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [stats, setStats] = useState(true);
  const [q, setQ] = useState<"auto" | "high" | "low">("auto");

  useEffect(() => {
    if (!game) {
      try {
        game = new Game(cv.current!);
        (window as unknown as { __g: Game }).__g = game;
        const hold = location.hash === "#still"; // lets automated checks step the simulation by hand
        game.load((s, k) => setLoad({ s, k })).then(() => { setLoad(null); if (!hold) game!.start(); }).catch((e) => setFail(String(e?.message ?? e)));
      } catch (e) { setFail(String((e as Error).message ?? e)); }
    }
    const id = setInterval(() => { if (game?.models.length) setHud(game.hud()); }, 90);
    const key = (e: KeyboardEvent) => { if (e.code === "Escape" && game && game.mode !== "title" && !game.hud().done) { game.paused = !game.paused; setPaused(game.paused); } if (e.code === "KeyM") setMuted((m) => !m); if (e.code === "KeyF") setStats((m) => !m); };
    addEventListener("keydown", key);
    return () => { clearInterval(id); removeEventListener("keydown", key); };
  }, []);
  useEffect(() => { game?.sound.setMuted(muted); }, [muted]);

  const go = (f: () => void) => () => { if (game) { game.paused = false; setPaused(false); f(); } (document.activeElement as HTMLElement | null)?.blur(); };
  const race = go(() => game!.startRace()), title = go(() => game!.title());
  const guide = (id: Hud["guide"]) => go(() => game!.openGuide(id));
  const barrier = (id: NonNullable<Hud["barrier"]>) => go(() => game!.openBarrier(id));
  const bar = hud?.barrier ? BARRIERS.find((b) => b.id === hud.barrier)! : null;
  const sp = hud && SPECIES.find((s) => s.id === hud.guide)!;
  const busy = hud ? (hud.barrier ? hud.growing : hud.phase !== "idle") : false;
  const ready = !load && !fail && hud;

  return (
    <main className="fixed inset-0 overflow-hidden bg-[#0a0f0c] text-[#f3ead6]">
      <canvas ref={cv} className="absolute inset-0 h-full w-full touch-none" aria-label="Race view" />

      {(load || fail) && (
        <div className="absolute inset-0 flex flex-col justify-end bg-[#0a0f0c] p-8 sm:p-14">
          <p className="font-display text-5xl uppercase leading-none sm:text-7xl">{fail ? "Could not start" : "Feral Bloom"}</p>
          <p className="mt-4 max-w-md text-base text-[#b9b49f]">{fail ? `${fail}. This demo needs WebGL 2 with hardware acceleration turned on.` : `${load!.s}…`}</p>
          {!fail && <div className="mt-6 h-1 w-full max-w-md bg-[#26302a]"><div className="h-full bg-[#ffb23e] transition-[width] duration-300" style={{ width: `${load!.k * 100}%` }} /></div>}
        </div>
      )}

      {ready && hud.mode === "title" && (
        <section className="pointer-events-none absolute inset-0 flex flex-col justify-end p-6 sm:p-14">
          <h1 className="font-display text-shade text-[clamp(4rem,14vw,11rem)] uppercase leading-[0.82]">Feral<br />Bloom</h1>
          <p className="text-shade mt-5 max-w-[34ch] text-lg leading-snug sm:text-xl">A two-lap rally through giant flowers. Most are only flowers. The vines grow onto the road to stop you.</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <button className={`${primary} font-display px-8 py-3 text-2xl uppercase`} onClick={race}>Start race</button>
            <button className={`${quiet} font-display px-8 py-3 text-2xl uppercase`} onClick={guide("lure")}>Field guide</button>
          </div>
          <Keys />
        </section>
      )}

      {ready && hud.mode === "race" && !hud.done && (
        <div className="pointer-events-none absolute inset-0">
          <div className="text-shade absolute left-5 top-5 sm:left-9 sm:top-7">
            <p className="font-display text-6xl leading-none sm:text-7xl">{hud.place}<span className="text-3xl text-[#d8d0ba]">/{hud.total}</span></p>
            <p className="font-display mt-1 text-2xl uppercase">Lap {hud.lap} of {LAPS}</p>
          </div>
          <div className="text-shade absolute right-5 top-5 text-right sm:right-9 sm:top-7">
            <p className="font-display text-4xl tabular-nums">{clock(hud.time)}</p>
            {hud.best > 0 && <p className="tabular-nums text-[#d8d0ba]">Best lap {clock(hud.best)}</p>}
          </div>
          <div className="text-shade absolute bottom-5 right-5 text-right sm:bottom-8 sm:right-9">
            <p className="font-display text-7xl leading-none tabular-nums sm:text-8xl">{Math.round(hud.kmh)}<span className="ml-2 text-2xl">km/h</span></p>
            <div className="ml-auto mt-2 flex w-56 items-center gap-3"><span className="font-display text-xl">{hud.gear}</span><Bar k={hud.rpm} c="#f3ead6" /></div>
            <div className="ml-auto mt-1 flex w-56 items-center gap-3"><span className="font-display text-xl uppercase">Boost</span><Bar k={hud.boost} c="#ffb23e" /></div>
          </div>
          {hud.held && !hud.eaten && (
            <div className="text-shade absolute inset-x-0 bottom-[24%] mx-auto w-80 max-w-[80vw] text-center">
              <p className="font-display text-4xl uppercase">Tear free</p>
              <p className="mb-2">Throttle and boost, and saw the wheel left and right</p>
              <Bar k={hud.grip} c="#ff4a6a" tall />
            </div>
          )}
          {hud.eaten && <p className="font-display text-shade absolute inset-x-0 bottom-[20%] text-center text-4xl uppercase sm:text-5xl">Eaten by a {hud.eaten}</p>}
          {hud.wrong && <p className="font-display text-shade absolute inset-x-0 top-1/4 text-center text-5xl uppercase">Turn around</p>}
          {hud.count > 0 && <p className="font-display text-shade absolute inset-x-0 top-[26%] text-center text-[9rem] leading-none">{hud.count > 0.6 ? Math.ceil(hud.count - 0.6) : "Go"}</p>}
          <Touch />
        </div>
      )}

      {ready && hud.mode === "race" && hud.done && (
        <section className="absolute inset-0 flex flex-col justify-end bg-[#0a0f0c]/55 p-6 sm:p-14">
          <h2 className="font-display text-shade text-7xl uppercase leading-none sm:text-9xl">{["First", "Second", "Third", "Fourth"][hud.done.place - 1]}</h2>
          <dl className="mt-6 grid max-w-xl grid-cols-[auto_1fr] gap-x-8 gap-y-1 text-lg tabular-nums">
            <dt className="text-[#b9b49f]">Race time</dt><dd>{clock(hud.done.time)}</dd>
            <dt className="text-[#b9b49f]">Tore free</dt><dd>{hud.done.torn}</dd>
            <dt className="text-[#b9b49f]">Eaten</dt><dd>{hud.done.eaten}</dd>
            <dt className="text-[#b9b49f]">Frame rate</dt><dd>{hud.done.fps ? `${hud.done.fps.toFixed(1)} fps average, ${hud.done.low.toFixed(1)} fps in the slowest 1% of frames, ${hud.res}` : "Not recorded"}</dd>
          </dl>
          <div className="mt-7 flex flex-wrap gap-3">
            <button className={`${primary} font-display px-8 py-3 text-2xl uppercase`} onClick={race}>Race again</button>
            <button className={`${quiet} font-display px-8 py-3 text-2xl uppercase`} onClick={title}>Main menu</button>
          </div>
        </section>
      )}

      {ready && hud.mode === "guide" && sp && (
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-5 sm:p-9">
          <div className="flex items-start justify-between gap-6">
            <div className="text-shade max-w-md">
              <h2 className="font-display text-5xl uppercase leading-none sm:text-6xl">{bar ? bar.name : sp.name}</h2>
              {!bar && <p className="mt-1 text-lg italic text-[#d8d0ba]">{sp.latin}</p>}
              <p className="mt-3 text-lg leading-snug">{bar ? bar.note : sp.note}</p>
            </div>
            <button className={`${quiet} px-4 py-2`} onClick={title}>Back</button>
          </div>
          <div>
            <button className={`${primary} font-display px-8 py-3 text-2xl uppercase disabled:cursor-default disabled:bg-[#8d8974]`} disabled={busy} onClick={() => game!.provoke()}>{bar ? (busy ? "Growing" : "Grow again") : busy ? "Awake" : "Provoke"}</button>
            <p className="text-shade mt-3 text-[#d8d0ba]">Drag to orbit, scroll to move closer, Space to {bar ? "grow" : "provoke"}.</p>
            <nav className="mt-3 flex flex-wrap items-center gap-2" aria-label="Hunting species">
              <span className="font-display text-shade w-20 text-lg uppercase">Hunters</span>
              {SPECIES.map((s) => <button key={s.id} onClick={guide(s.id)} aria-pressed={!bar && s.id === hud.guide} className={`${!bar && s.id === hud.guide ? primary : quiet} px-3 py-1.5 text-sm`}>{s.name}</button>)}
            </nav>
            <nav className="mt-2 flex flex-wrap items-center gap-2" aria-label="Growing barriers">
              <span className="font-display text-shade w-20 text-lg uppercase">Barriers</span>
              {BARRIERS.map((b) => <button key={b.id} onClick={barrier(b.id)} aria-pressed={b.id === hud.barrier} className={`${b.id === hud.barrier ? primary : quiet} px-3 py-1.5 text-sm`}>{b.name}</button>)}
            </nav>
          </div>
        </div>
      )}

      {paused && ready && (
        <section className="absolute inset-0 z-10 flex flex-col justify-center bg-[#0a0f0c]/80 p-6 sm:p-14">
          <h2 className="font-display text-7xl uppercase">Paused</h2>
          <div className="mt-6 flex flex-wrap gap-3">
            <button className={`${primary} font-display px-8 py-3 text-2xl uppercase`} onClick={go(() => undefined)}>Resume</button>
            <button className={`${quiet} font-display px-8 py-3 text-2xl uppercase`} onClick={title}>Main menu</button>
          </div>
          <div className="mt-8 flex flex-wrap items-center gap-2"><span className="mr-2">Picture quality</span>
            {(["auto", "high", "low"] as const).map((x) => <button key={x} aria-pressed={q === x} onClick={() => { setQ(x); game!.setQuality(x); }} className={`${q === x ? primary : quiet} px-4 py-2 capitalize`}>{x}</button>)}
            <button onClick={() => setMuted(!muted)} className={`${quiet} ml-4 px-4 py-2`}>{muted ? "Turn sound on" : "Turn sound off"}</button>
          </div>
          <Keys />
        </section>
      )}

      {ready && stats && hud.mode !== "title" && !hud.done && (
        <p className="text-shade pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap text-xs tabular-nums text-[#d8d0ba]">{hud.fps.toFixed(0)} fps, slowest 1% {hud.low.toFixed(0)}, {hud.res}, {(hud.tris / 1e6).toFixed(2)}M triangles</p>
      )}
    </main>
  );
}

function Bar({ k, c, tall }: { k: number; c: string; tall?: boolean }) {
  return <div className={`w-full flex-1 overflow-hidden bg-[#0d130f]/70 ${tall ? "h-3" : "h-1.5"}`}><div className="h-full origin-left" style={{ background: c, transform: `scaleX(${Math.max(0, Math.min(1, k))})` }} /></div>;
}
function Keys() {
  const rows = [["W A S D", "drive"], ["Shift", "boost"], ["Space", "handbrake"], ["R", "reset"], ["Esc", "pause"], ["M", "sound"], ["F", "frame rate"]];
  return <ul className="text-shade mt-7 hidden flex-wrap gap-x-7 gap-y-1 text-[#d8d0ba] sm:flex">{rows.map(([a, b]) => <li key={a}><kbd className="font-display mr-2 text-lg text-[#f3ead6]">{a}</kbd>{b}</li>)}</ul>;
}
function Touch() {
  if (typeof window === "undefined" || !matchMedia("(pointer: coarse)").matches) return null;
  const b = (label: string, on: () => void, off: () => void) => <button aria-label={label} className="font-display pointer-events-auto h-20 w-20 touch-none select-none bg-[#0d130f]/60 text-lg uppercase" onPointerDown={on} onPointerUp={off} onPointerLeave={off} onPointerCancel={off}>{label}</button>;
  const t = game!.touch;
  return <div className="absolute inset-x-4 bottom-40 flex justify-between"><div className="flex gap-2">{b("Left", () => (t.steer = -1), () => (t.steer = 0))}{b("Right", () => (t.steer = 1), () => (t.steer = 0))}</div><div className="flex gap-2">{b("Brake", () => (t.brake = true), () => (t.brake = false))}{b("Boost", () => (t.boost = true), () => (t.boost = false))}{b("Gas", () => (t.gas = true), () => (t.gas = false))}</div></div>;
}
