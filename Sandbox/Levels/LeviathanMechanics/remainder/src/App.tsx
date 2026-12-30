import { useEffect, useRef, useState } from "react";
import { SPECIES, SPECIES_IDS, type SpeciesId } from "./specimens/creatures/species";
import { DEFAULTS, DUST_PRESETS, type Biome, type DustPreset, type Settings } from "./game/config";
import { Engine, type Telemetry } from "./game/engine";
import { MiniMap, RouteSign } from "./Hud";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-3 py-1">
      <span className="text-stone-400">{label}</span>
      {children}
    </label>
  );
}
const sel = "rounded-sm border border-stone-600 bg-stone-900 px-2 py-1 text-stone-100 outline-none focus:border-stone-300";
const btn = "rounded-sm border border-stone-600 bg-stone-950/70 px-3 py-1.5 text-stone-200 hover:border-stone-300";

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const [cfg, setCfg] = useState<Settings>({ ...DEFAULTS });
  const [tel, setTel] = useState<Telemetry | null>(null);
  const [open, setOpen] = useState(false);
  const [ui, setUi] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      const e = new Engine(host.current!, { ...DEFAULTS });
      e.onTelemetry = setTel;
      engine.current = e;
    } catch (err) {
      setError(String(err));
    }
    const key = (ev: KeyboardEvent) => {
      if (ev.code === "KeyH") setUi((v) => !v);
      if (ev.code === "KeyG") setCfg((c) => ({ ...c, gizmos: !c.gizmos }));
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      engine.current?.dispose();
      engine.current = null;
    };
  }, []);

  useEffect(() => {
    engine.current?.apply({ ...cfg });
  }, [cfg]);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setCfg((c) => ({ ...c, [k]: v }));
  const blur = (e: React.ChangeEvent<HTMLElement>) => (e.target as HTMLElement).blur();
  const sp = SPECIES[cfg.species];

  const hold = (patch: { throttle?: number; steer?: number; boost?: boolean }) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      engine.current?.takeWheel();
      Object.assign(engine.current!.touch, patch);
    },
    onPointerUp: () => Object.assign(engine.current!.touch, Object.fromEntries(Object.keys(patch).map((k) => [k, 0]))),
    onPointerCancel: () => Object.assign(engine.current!.touch, Object.fromEntries(Object.keys(patch).map((k) => [k, 0]))),
  });

  const depthText = tel ? (tel.depth > cfg.hideThreshold ? "no surface trace" : tel.depth > 0 ? `${tel.depth.toFixed(1)} m under` : "surfaced") : "";
  const side = tel ? (Math.abs(tel.bearing) < 0.6 ? "ahead" : Math.abs(tel.bearing) > 2.4 ? "behind" : tel.bearing > 0 ? "left" : "right") : "";

  return (
    <div className="relative h-dvh w-full select-none overflow-hidden bg-stone-950 font-mono text-xs text-stone-200">
      <div ref={host} className="absolute inset-0 touch-none" />
      {error && <div className="absolute inset-0 grid place-items-center p-8 text-center">This prototype needs WebGL2. {error}</div>}

      {ui && (
        <>
          <div className="absolute left-3 top-3 w-[min(19rem,calc(100vw-1.5rem))]">
            <div className="rounded-sm border border-stone-700/80 bg-stone-950/75 p-3">
              <div className="mb-2 flex items-center gap-2">
                <select
                  aria-label="Leviathan species"
                  className={`${sel} min-w-0 flex-1 text-sm`}
                  value={cfg.species}
                  onChange={(e) => {
                    set("species", e.target.value as SpeciesId);
                    blur(e);
                  }}
                >
                  {SPECIES_IDS.map((id) => (
                    <option key={id} value={id}>
                      {SPECIES[id].name}
                    </option>
                  ))}
                </select>
                <button className={btn} onClick={(e) => (setOpen((v) => !v), e.currentTarget.blur())} aria-expanded={open}>
                  {open ? "Close" : "Setup"}
                </button>
              </div>
              <p className="leading-snug text-stone-400">{sp.maw}.</p>

              {open && (
                <div className="mt-3 max-h-[65dvh] overflow-y-auto border-t border-stone-700 pt-2">
                  <Field label="World">
                    <select className={sel} value={cfg.biome} onChange={(e) => (set("biome", e.target.value as Biome), blur(e))}>
                      <option value="canyon">Canyon gorge</option>
                      <option value="forest">Forest</option>
                      <option value="dunes">Sand dunes</option>
                    </select>
                  </Field>
                  <Field label="Vehicles">
                    <select className={sel} value={cfg.racers} onChange={(e) => (set("racers", Number(e.target.value)), blur(e))}>
                      {[1, 8, 20].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Chasing pack">
                    <select className={sel} value={cfg.pack} onChange={(e) => (set("pack", Number(e.target.value)), blur(e))}>
                      {[2, 3, 4].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Body length">
                    <select className={sel} value={cfg.lengthScale} onChange={(e) => (set("lengthScale", Number(e.target.value)), blur(e))}>
                      {[1.35, 1.7, 2, 2.4].map((n) => (
                        <option key={n} value={n}>
                          ×{n}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={`Hide depth ${cfg.hideThreshold} m`}>
                    <input type="range" min={3} max={14} value={cfg.hideThreshold} onChange={(e) => set("hideThreshold", Number(e.target.value))} />
                  </Field>
                  <Field label="Dust preset">
                    <select
                      className={sel}
                      value={cfg.dustPreset}
                      onChange={(e) => {
                        const p = e.target.value as DustPreset;
                        setCfg((c) => ({ ...c, dustPreset: p, ...DUST_PRESETS[p] }));
                        blur(e);
                      }}
                    >
                      <option value="low">Low: plumes only</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </Field>
                  <Field label={`DustResolutionScale ${cfg.DustResolutionScale.toFixed(2)}`}>
                    <input type="range" min={0} max={1} step={0.05} value={cfg.DustResolutionScale} onChange={(e) => set("DustResolutionScale", Number(e.target.value))} />
                  </Field>
                  <Field label={`RaymarchStepCount ${cfg.RaymarchStepCount}`}>
                    <input type="range" min={0} max={64} step={2} value={cfg.RaymarchStepCount} onChange={(e) => set("RaymarchStepCount", Number(e.target.value))} />
                  </Field>
                  <Field label="Debug gizmos (G)">
                    <input type="checkbox" checked={cfg.gizmos} onChange={(e) => (set("gizmos", e.target.checked), blur(e))} />
                  </Field>
                  <Field label="Sound">
                    <input type="checkbox" checked={cfg.audio} onChange={(e) => (set("audio", e.target.checked), blur(e))} />
                  </Field>
                  <Field label="No vehicle damage">
                    <input type="checkbox" checked={cfg.invulnerable} onChange={(e) => (set("invulnerable", e.target.checked), blur(e))} />
                  </Field>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button className={btn} onClick={(e) => (engine.current?.respawn(), e.currentTarget.blur())}>
                      New run (R)
                    </button>
                    <button className={btn} onClick={(e) => (engine.current?.cycleCamera(), e.currentTarget.blur())}>
                      Camera (C)
                    </button>
                    <button className={btn} onClick={(e) => (engine.current?.toggleAuto(), e.currentTarget.blur())}>
                      Autopilot (P)
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {tel && !open && (
            <div className="pointer-events-none absolute bottom-3 left-3 rounded-sm bg-stone-950/65 px-3 py-2 leading-5 max-sm:bottom-24">
              <div className="text-base text-stone-100">
                {tel.speed.toFixed(0)} km/h <span className="ml-3 text-stone-400">{(tel.distance / 1000).toFixed(2)} km</span>
              </div>
              <div className="text-stone-300">
                Place {tel.position} · {tel.remaining} of {tel.total} running
              </div>
              <div className={tel.integrity < 35 ? "text-orange-400" : "text-stone-400"}>
                Hull {tel.integrity.toFixed(0)}%{tel.shield > 0 && <span className="ml-2 text-sky-300">Shield {tel.shield.toFixed(0)}s</span>}
              </div>
              <div className="flex items-center gap-2 text-stone-400">
                Nitro
                <span className="h-1.5 w-28 overflow-hidden rounded-full bg-stone-700">
                  <span className={`block h-full ${tel.boosting ? "bg-orange-300" : "bg-amber-600"}`} style={{ width: `${tel.boost * 100}%` }} />
                </span>
              </div>
              {tel.name && (
                <div className={tel.lunge ? "text-orange-300" : "text-stone-300"}>
                  {tel.name}: {tel.range.toFixed(0)} m {side}, {depthText}
                </div>
              )}
              {cfg.gizmos && (
                <div className="mt-1 border-t border-stone-700 pt-1 text-stone-400">
                  <div>
                    {tel.strain} · {tel.length.toFixed(0)} m · R<sub>min</sub> {tel.turnRadius.toFixed(1)} m
                  </div>
                  <div>
                    {tel.active} leviathans active · camera {tel.camera}
                  </div>
                  <div>
                    min forward {tel.minForward.toFixed(1)} m/s · pack gap {tel.minClear > 50 ? "—" : tel.minClear.toFixed(1) + " m"} · corrections {tel.contacts}
                  </div>
                  <div>
                    {tel.fps.toFixed(0)} fps · dust volumes {tel.puffs}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="pointer-events-none absolute bottom-3 right-3 text-right leading-5 text-stone-300/80 max-sm:hidden">
            {tel?.auto && <div className="text-stone-100">Autopilot. Press W, A, S or D to drive.</div>}
            <div className="max-lg:hidden">WASD drive · Shift nitro · Space handbrake · T reset truck</div>
            <div className="max-lg:hidden">C camera · G gizmos · H hide UI · R new run · Esc pause</div>
          </div>

          <div className="absolute inset-x-3 bottom-3 hidden justify-between pointer-coarse:flex">
            <div className="flex gap-2">
              <button className={`${btn} h-16 w-16 touch-none`} {...hold({ steer: -1 })}>Left</button>
              <button className={`${btn} h-16 w-16 touch-none`} {...hold({ steer: 1 })}>Right</button>
              <button className={`${btn} h-16 w-16 touch-none`} {...hold({ boost: true })}>Nitro</button>
            </div>
            <div className="flex gap-2">
              <button className={`${btn} h-16 w-12 touch-none`} onClick={() => engine.current?.recover()}>Reset</button>
              <button className={`${btn} h-16 w-16 touch-none`} {...hold({ throttle: -1 })}>Brake</button>
              <button className={`${btn} h-16 w-16 touch-none`} {...hold({ throttle: 1 })}>Gas</button>
            </div>
          </div>
        </>
      )}

      {ui && tel && !open && (
        <>
          <RouteSign route={tel.route} />
          <MiniMap map={tel.map} />
        </>
      )}

      {tel?.message && (
        <div role="status" className="pointer-events-none absolute inset-x-0 top-[24%] flex justify-center px-4">
          <div className="rounded-sm border border-orange-300/50 bg-stone-950/80 px-4 py-2 text-center text-sm text-orange-100">{tel.message}</div>
        </div>
      )}
    </div>
  );
}
