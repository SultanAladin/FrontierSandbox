import { useEffect, useRef, useState, type ReactNode } from "react";
import { createEngine, type Engine, type HudState, type Mode } from "./game/engine";
import type { AttackKind } from "./game/plant";

function Btn({ active, onClick, children, disabled }: { active?: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button
      disabled={disabled}
      onClick={(e) => {
        e.currentTarget.blur();
        onClick();
      }}
      className={`rounded-md border px-3 py-1.5 text-xs font-medium backdrop-blur transition disabled:opacity-40 ${
        active ? "border-pink-300/70 bg-pink-600/70 text-white" : "border-white/15 bg-black/40 text-zinc-200 hover:border-pink-300/50 hover:bg-pink-950/60"
      }`}
    >
      {children}
    </button>
  );
}

const MODES: [Mode, string][] = [["cinematic", "Cinematic"], ["orbit", "Free orbit"], ["drive", "Drive a jeep"]];
const ATTACKS: [AttackKind, string][] = [["vine", "Thorn vine"], ["whip", "Feeler whip"], ["tongue", "Tongue"], ["root", "Root ambush"]];

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const [hud, setHud] = useState<HudState>({ age: 0, meals: 0, message: "", grabbed: false, struggle: 0 });
  const [mode, setMode] = useState<Mode>("cinematic");
  const [slow, setSlow] = useState(false);
  const [sound, setSound] = useState(false);
  const [auto, setAuto] = useState(true);
  const [stalk, setStalk] = useState(true);
  const [ui, setUi] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    try {
      engine.current = createEngine(host.current!, setHud);
    } catch (e) {
      console.error(e);
      setError(true);
    }
    return () => engine.current?.dispose();
  }, []);

  const playing = mode === "drive";
  const growing = hud.age < 11;
  const stage = hud.age < 2.5 ? "Roots breaking ground" : hud.age < 5 ? "Stem rising" : hud.age < 8 ? "Bud swelling" : "Blooming";

  const pad = (label: string, set: (on: boolean) => void) => (
    <button
      className="h-14 w-14 touch-none select-none rounded-full border border-white/20 bg-black/50 text-lg text-white active:bg-pink-600/70"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        set(true);
      }}
      onPointerUp={() => set(false)}
      onPointerCancel={() => set(false)}
    >
      {label}
    </button>
  );
  const t = () => engine.current!.touch;

  return (
    <main className="fixed inset-0 overflow-hidden bg-[#1a1519] font-sans text-white select-none">
      <div ref={host} className="absolute inset-0" />
      {error && <p className="absolute inset-0 grid place-items-center p-8 text-center">This scene needs WebGL. Please enable hardware acceleration or try another browser.</p>}

      {ui && (
        <>
          <header className="pointer-events-none absolute left-4 top-3 sm:left-6 sm:top-5">
            <h1 className="font-serif text-2xl tracking-wide drop-shadow-lg sm:text-4xl">The Maw Bloom</h1>
            <p className="text-[11px] uppercase tracking-[0.25em] text-pink-200/80">
              {growing ? `${stage} · ${Math.round((hud.age / 11) * 100)}%` : `Apex flora · devoured ${hud.meals}`}
            </p>
          </header>

          <div className="absolute right-3 top-16 flex max-w-[60vw] flex-wrap justify-end gap-1.5 sm:top-5">
            {MODES.map(([m, label]) => (
              <Btn key={m} active={mode === m} onClick={() => { setMode(m); engine.current?.setMode(m); }}>
                {label}
              </Btn>
            ))}
          </div>

          <div className="absolute inset-x-0 bottom-3 flex flex-col items-center gap-2 px-3">
            {playing && (
              <div className="flex w-full items-end justify-between pointer-fine:hidden">
                <div className="flex gap-2">
                  {pad("◀", (on) => (t().x = on ? -1 : 0))}
                  {pad("▶", (on) => (t().x = on ? 1 : 0))}
                </div>
                <div className="flex gap-2">
                  {pad("▼", (on) => (t().y = on ? -1 : 0))}
                  {pad("▲", (on) => { t().y = on ? 1 : 0; t().boost = on; })}
                </div>
              </div>
            )}
            <div className="flex flex-wrap justify-center gap-1.5">
              <span className="self-center pr-1 text-[10px] uppercase tracking-widest text-zinc-300">Unleash</span>
              {ATTACKS.map(([k, label]) => (
                <Btn key={k} disabled={growing} onClick={() => engine.current?.attack(k)}>
                  {label}
                </Btn>
              ))}
            </div>
            <div className="flex flex-wrap justify-center gap-1.5">
              <Btn onClick={() => engine.current?.regrow()}>↻ Regrow</Btn>
              <Btn active={auto} onClick={() => { setAuto(!auto); engine.current?.setAutoHunt(!auto); }}>Auto-hunt</Btn>
              <Btn active={stalk} onClick={() => { setStalk(!stalk); engine.current?.setStalk(!stalk); }}>Root-walking</Btn>
              <Btn active={slow} onClick={() => { setSlow(!slow); engine.current?.setSlow(!slow); }}>Slow-mo</Btn>
              <Btn active={sound} onClick={() => { setSound(!sound); engine.current?.setSound(!sound); }}>Sound {sound ? "on" : "off"}</Btn>
              <Btn onClick={() => setUi(false)}>Hide UI</Btn>
            </div>
          </div>
        </>
      )}
      {!ui && (
        <div className="absolute bottom-3 right-3 opacity-50 hover:opacity-100">
          <Btn onClick={() => setUi(true)}>Show UI</Btn>
        </div>
      )}

      {hud.message && (
        <div className="pointer-events-none absolute inset-x-0 top-[17%] text-center text-sm font-medium tracking-wide text-pink-50 drop-shadow-[0_2px_6px_black] sm:text-lg">
          {hud.message}
        </div>
      )}

      {hud.grabbed && (
        <div className="absolute inset-0 grid place-items-center shadow-[inset_0_0_160px_rgba(220,0,90,0.65)]">
          <button onPointerDown={() => engine.current?.mash()} className="w-64 rounded-xl border border-pink-300 bg-black/70 p-4 text-center">
            <div className="mb-2 animate-pulse text-lg font-bold">MASH SPACE / TAP</div>
            <div className="h-3 overflow-hidden rounded bg-white/15">
              <div className="h-full bg-gradient-to-r from-pink-500 to-emerald-300" style={{ width: `${Math.min(100, hud.struggle * 100)}%` }} />
            </div>
          </button>
        </div>
      )}
    </main>
  );
}
