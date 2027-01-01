import { useEffect, useRef, useState } from "react";
import { Game, type Hud } from "./game/game";

const params = new URLSearchParams(location.search);
const SHOTS = ["Open-ocean waves", "Wake & spray", "Cliffs & arches", "Shark breach"];

function initialQuality() {
  const q = params.get("q") ?? localStorage.getItem("tide-q");
  if (q !== null) return Number(q);
  return matchMedia("(pointer: coarse)").matches ? 0 : 1;
}

export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game | null>(null);
  const [hud, setHud] = useState<Hud | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [quality] = useState(initialQuality);

  useEffect(() => {
    let g: Game | null = null;
    const id = setTimeout(() => {
      try {
        g = new Game(canvas.current!, quality, setHud);
        game.current = g;
        const shot = Number(params.get("shot"));
        if (shot) g.setShot(shot);
        g.run();
        (window as unknown as { __game: Game }).__game = g;
        setReady(true);
      } catch (e) {
        console.error(e);
        setError(String(e));
      }
    }, 60);
    return () => {
      clearTimeout(id);
      g?.dispose();
    };
  }, [quality]);

  const setQ = (q: number) => {
    localStorage.setItem("tide-q", String(q));
    location.reload();
  };
  const hold = (code: string) => ({
    onPointerDown: () => game.current?.keys.add(code),
    onPointerUp: () => game.current?.keys.delete(code),
    onPointerLeave: () => game.current?.keys.delete(code),
    onPointerCancel: () => game.current?.keys.delete(code),
  });

  const panel = "rounded-xl border border-white/15 bg-slate-950/45 backdrop-blur-md";
  const btn = `${panel} px-3 py-2 text-xs font-medium tracking-wide text-white/90 hover:bg-white/15 cursor-pointer`;

  return (
    <div className="fixed inset-0 overflow-hidden bg-slate-950 text-white select-none" style={{ touchAction: "none" }}>
      <canvas ref={canvas} tabIndex={0} className="h-full w-full outline-none" />

      {!ready && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-gradient-to-b from-slate-900 to-slate-950">
          <div className="text-2xl font-light tracking-[0.5em]">RIPTIDE</div>
          <div className="max-w-md px-6 text-center text-sm text-white/60">
            {error ? `WebGL2 could not start: ${error}` : "Carving cliffs, seeding the sea spectrum…"}
          </div>
        </div>
      )}

      {hud?.mode === "menu" && (
        <div className="absolute inset-0 flex flex-col justify-between bg-gradient-to-r from-slate-950/70 via-slate-950/10 to-transparent p-6 sm:p-10">
          <div className="max-w-lg">
            <div className="text-[11px] tracking-[0.45em] text-cyan-200/80">OPEN-OCEAN SURVIVAL RACE</div>
            <h1 className="mt-2 text-5xl font-black italic tracking-tight drop-shadow-lg sm:text-7xl">RIPTIDE</h1>
            <p className="mt-3 text-sm leading-relaxed text-white/75">
              Race three rivals across an endless sea of cliffs and arches. Giant sharks, 11 to 27 metres long, hunt just below the
              surface. Watch for boiling water and turn hard.
            </p>
            <button onClick={() => game.current?.start()} className="mt-6 cursor-pointer rounded-full bg-gradient-to-r from-orange-500 to-red-600 px-9 py-3 text-sm font-bold tracking-[0.25em] shadow-xl shadow-red-950/50 transition hover:scale-105">
              START RACE
            </button>
            <div className="mt-6 grid max-w-sm grid-cols-2 gap-x-6 gap-y-1 text-xs text-white/65">
              <span>W / ↑ throttle</span><span>S / ↓ reverse</span>
              <span>A D / ← → steer</span><span>Space / Shift lean</span>
              <span>C camera</span><span>R respawn · P pause</span>
              <span>M sound</span><span>1–4 proof views · Esc back</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[10px] tracking-[0.3em] text-white/60">LIVE PROOF RENDERS</span>
            {SHOTS.map((s, i) => (
              <button key={s} className={btn} onClick={() => game.current?.setShot(i + 1)}>{i + 1} · {s}</button>
            ))}
            <button className={`${btn} sm:ml-auto`} onClick={() => setQ(quality ? 0 : 1)}>Quality: {quality ? "Cinematic" : "Performance"}</button>
          </div>
        </div>
      )}

      {hud?.mode === "shot" && !params.has("clean") && (
        <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-center gap-2 p-4">
          {SHOTS.map((s, i) => (
            <button key={s} className={`${btn} ${hud.shot === i + 1 ? "!bg-cyan-500/50" : ""}`} onClick={() => game.current?.setShot(i + 1)}>{i + 1} · {s}</button>
          ))}
          <button className={btn} onClick={() => game.current?.menu()}>Back</button>
        </div>
      )}

      {hud?.mode === "race" && (
        <>
          <div className={`absolute left-3 top-3 w-44 p-3 ${panel}`}>
            <div className="flex items-baseline gap-1">
              <span className="text-4xl font-black italic tabular-nums">{Math.round(hud.speed)}</span>
              <span className="text-xs text-white/60">km/h</span>
              <span className="ml-auto text-2xl font-bold">P{hud.place}</span>
            </div>
            <div className="mt-1 text-xs tabular-nums text-white/70">{Math.round(hud.distance)} m · best {Math.round(hud.best)} m</div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/15">
              <div className="h-full rounded-full transition-all" style={{ width: `${hud.health}%`, background: hud.health > 45 ? "#34d399" : "#f43f5e" }} />
            </div>
            <div className="mt-1 text-[10px] tracking-widest text-white/50">HULL INTEGRITY</div>
          </div>
          <div className={`absolute right-3 top-3 w-40 p-3 text-xs ${panel}`}>
            {hud.standings.map((s, i) => (
              <div key={s.name} className={`flex justify-between py-0.5 ${s.you ? "font-bold text-orange-300" : "text-white/75"}`}>
                <span>{i + 1}. {s.name}</span>
                <span className="tabular-nums">{s.you ? "" : !s.alive ? "down" : `${s.gap > 0 ? "+" : ""}${Math.round(s.gap)}m`}</span>
              </div>
            ))}
            <div className="mt-2 text-[10px] text-white/45">{Math.round(hud.fps)} fps</div>
          </div>
          {hud.alive && (hud.breach || hud.threat < 40) && (
            <div className="pointer-events-none absolute inset-x-0 top-[16%] flex justify-center">
              <div className={`rounded-full px-5 py-1.5 text-sm font-bold tracking-[0.3em] ${hud.breach ? "animate-pulse bg-red-600/80" : "bg-slate-950/55 text-amber-300"}`}>
                {hud.breach ? "BREACH INCOMING — TURN!" : `SHARK ${Math.round(hud.threat)} m`}
              </div>
            </div>
          )}
          {!hud.alive && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <div className="text-3xl font-black italic drop-shadow-lg sm:text-5xl">{hud.cause}</div>
              <div className="mt-3 text-sm tracking-[0.3em] text-white/80">RESPAWNING IN {Math.max(1, Math.ceil(hud.respawn))}</div>
            </div>
          )}
          {hud.paused && <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-4xl font-black tracking-[0.4em]">PAUSED</div>}
          <div className="absolute inset-x-0 bottom-4 hidden justify-between px-4 pointer-coarse:flex">
            <div className="flex gap-3">
              <button {...hold("ArrowLeft")} className={`${panel} h-16 w-16 text-2xl`}>◀</button>
              <button {...hold("ArrowRight")} className={`${panel} h-16 w-16 text-2xl`}>▶</button>
            </div>
            <div className="flex gap-3">
              <button {...hold("ArrowDown")} className={`${panel} h-16 w-16 text-xl`}>▼</button>
              <button {...hold("ArrowUp")} className={`${panel} h-16 w-20 text-sm font-bold`}>GAS</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
