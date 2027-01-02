import { useCallback, useEffect, useRef, useState } from "react";
import { VIEW_PRESETS } from "./gl/camera";
import { TerrainEngine, type EngineStats } from "./gl/engine";
import { defaultLook, defaultScene } from "./terrain/defaults";
import type { LookParams, Quality, Scene } from "./terrain/types";
import { Button } from "./ui/controls";
import { LookPanel, RockPanel, TerrainPanel } from "./ui/Panels";
import { SplinePanel } from "./ui/SplinePanel";
import { cn } from "./utils/cn";

type Tab = "terrain" | "rocks" | "splines" | "look";

const TABS: { id: Tab; label: string }[] = [
  { id: "terrain", label: "Terrain" },
  { id: "rocks", label: "Rocks" },
  { id: "splines", label: "Splines" },
  { id: "look", label: "Look" },
];

const initialStats: EngineStats = { fps: 0, progress: 0, baking: true, rocks: 0, segments: 0, voxels: 0, bakeMs: 0, ready: false };

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<TerrainEngine | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [scene, setSceneState] = useState<Scene>(defaultScene);
  const [look, setLookState] = useState<LookParams>(defaultLook);
  const [quality, setQuality] = useState<Quality>(() => {
    // the quality can be forced with a URL hash, e.g. index.html#draft
    const hash = window.location.hash.slice(1);
    if (hash === "draft" || hash === "medium" || hash === "high" || hash === "ultra") return hash;
    return window.innerWidth < 800 ? "draft" : "medium";
  });
  const [renderScale, setRenderScale] = useState(0.7);
  const [stats, setStats] = useState<EngineStats>(initialStats);
  const [mapImage, setMapImage] = useState<HTMLCanvasElement | null>(null);
  const [tab, setTab] = useState<Tab>("terrain");
  const [uiVisible, setUiVisible] = useState(true);
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth >= 800);
  const [view, setView] = useState("overview");
  const [selection, setSelection] = useState({ id: "cave-main", point: 0 });
  const [error, setError] = useState("");

  const setScene = useCallback((fn: (s: Scene) => Scene) => setSceneState(fn), []);
  const setLook = useCallback(
    <K extends keyof LookParams>(k: K, v: LookParams[K]) => setLookState((l) => ({ ...l, [k]: v })),
    [],
  );

  /* engine lifecycle */
  useEffect(() => {
    let engine: TerrainEngine;
    try {
      engine = new TerrainEngine(canvasRef.current!, overlayRef.current!, defaultLook);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    engine.onStats = setStats;
    engine.onMap = setMapImage;
    const first = VIEW_PRESETS[0];
    engine.camera.lookFrom(first.pos, first.target, first.mode);
    engine.camera.dist *= Math.max(1, 1 / (window.innerWidth / window.innerHeight));
    engineRef.current = engine;
    const lost = (e: Event) => {
      e.preventDefault();
      setError("The GPU context was lost. Reload the page and choose a lower SDF resolution.");
    };
    const canvas = canvasRef.current!;
    canvas.addEventListener("webglcontextlost", lost);
    return () => {
      canvas.removeEventListener("webglcontextlost", lost);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  /* rebake (debounced) whenever the geometry changes */
  const firstBake = useRef(true);
  useEffect(() => {
    const delay = firstBake.current ? 60 : 220;
    const id = window.setTimeout(() => {
      firstBake.current = false;
      try {
        engineRef.current?.bake(scene, quality);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }, delay);
    return () => window.clearTimeout(id);
  }, [scene, quality]);

  useEffect(() => engineRef.current?.setLook(look), [look]);
  useEffect(() => engineRef.current?.setSplines(scene.splines), [scene.splines]);
  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    e.renderScale = renderScale;
    e.selectedSpline = selection.id;
    e.invalidate();
  }, [renderScale, selection]);
  // palette, water level etc. also affect the top-down map
  useEffect(() => {
    const id = window.setTimeout(() => engineRef.current?.renderMap(), 250);
    return () => window.clearTimeout(id);
  }, [look.palette, look.waterLevel, look.water, look.moss]);

  const goTo = useCallback((id: string) => {
    const preset = VIEW_PRESETS.find((p) => p.id === id);
    const engine = engineRef.current;
    if (!preset || !engine) return;
    engine.camera.lookFrom(preset.pos, preset.target, preset.mode);
    // pull back on portrait screens so the whole scene stays in frame
    if (preset.mode === "orbit") engine.camera.dist *= Math.max(1, 1 / (window.innerWidth / window.innerHeight));
    setView(id);
    setLookState((l) => ({ ...l, cutY: preset.cutY ?? 36, cutZ: 48 }));
    engine.invalidate();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "SELECT" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === "h") setUiVisible((v) => !v);
      const n = Number(e.key);
      if (n >= 1 && n <= VIEW_PRESETS.length) goTo(VIEW_PRESETS[n - 1].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goTo]);

  const exportScene = () => {
    const blob = new Blob([JSON.stringify({ scene, look }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "sdf-terrain.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const importScene = async (file: File) => {
    try {
      const data = JSON.parse(await file.text());
      if (!data.scene?.splines || !data.scene?.terrain || !data.scene?.rocks) throw new Error("bad file");
      const base = defaultScene();
      setSceneState({
        terrain: { ...base.terrain, ...data.scene.terrain },
        rocks: { ...base.rocks, ...data.scene.rocks },
        splines: data.scene.splines,
      });
      setLookState({ ...defaultLook, ...data.look });
    } catch {
      window.alert("That file is not a valid terrain scene.");
    }
  };

  const busy = stats.baking;
  const percent = Math.round(stats.progress * 100);

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-[#0a0b0e] font-sans text-zinc-200">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full cursor-grab touch-none active:cursor-grabbing" />
      <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />

      {error && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 p-6">
          <pre className="max-h-[80vh] max-w-2xl overflow-auto whitespace-pre-wrap rounded-xl bg-zinc-900 p-5 text-xs text-red-300 ring-1 ring-red-500/30">
            {error}
          </pre>
        </div>
      )}

      {!stats.ready && !error && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3">
          <div className="text-sm font-medium text-zinc-300">Sculpting the SDF on your GPU…</div>
          <div className="h-1.5 w-64 overflow-hidden rounded-full bg-white/10">
            <div className="h-full bg-amber-500 transition-all" style={{ width: `${percent}%` }} />
          </div>
          <div className="font-mono text-[11px] text-zinc-500">
            {percent}% · {stats.rocks} rocks · {(stats.voxels / 1e6).toFixed(1)}M voxels
          </div>
        </div>
      )}

      {!uiVisible && (
        <button
          type="button"
          onClick={() => setUiVisible(true)}
          className="absolute right-3 top-3 rounded-lg bg-black/55 px-3 py-1.5 text-[11px] text-zinc-300 ring-1 ring-white/10 backdrop-blur hover:text-white"
        >
          Show UI (H)
        </button>
      )}

      {uiVisible && (
        <>
          {/* title + view presets */}
          <div className="pointer-events-none absolute left-3 right-3 top-3 flex flex-col items-start gap-2 md:right-[356px]">
            <div className="pointer-events-auto rounded-xl bg-black/60 px-3.5 py-2 ring-1 ring-white/10 backdrop-blur">
              <h1 className="text-sm font-semibold tracking-tight text-white">
                Strata<span className="text-amber-400">Forge</span>
                <span className="ml-2 text-[10px] font-normal text-zinc-500">GPU SDF terrain builder</span>
              </h1>
            </div>
            <nav className="pointer-events-auto flex flex-wrap gap-1 rounded-xl bg-black/60 p-1 ring-1 ring-white/10 backdrop-blur">
              {VIEW_PRESETS.map((p, i) => (
                <button
                  type="button"
                  key={p.id}
                  onClick={() => goTo(p.id)}
                  className={cn(
                    "rounded-lg px-2.5 py-1 text-[11px]",
                    view === p.id ? "bg-amber-500 font-medium text-black" : "text-zinc-400 hover:bg-white/10 hover:text-white",
                  )}
                >
                  <span className="mr-1 opacity-50">{i + 1}</span>
                  {p.label}
                </button>
              ))}
            </nav>
          </div>

          {/* side panel */}
          <aside
            className={cn(
              "absolute bottom-3 right-3 flex w-[336px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl bg-[#111318]/92 shadow-2xl ring-1 ring-white/10 backdrop-blur-md",
              panelOpen ? "top-3 max-md:top-[45%]" : "",
            )}
          >
            <div className="flex items-center gap-1 border-b border-white/5 p-2">
              {panelOpen ? (
                TABS.map((t) => (
                  <button
                    type="button"
                    key={t.id}
                    onClick={() => setTab(t.id)}
                    className={cn(
                      "flex-1 rounded-lg py-1.5 text-[11px] font-medium",
                      tab === t.id ? "bg-white/10 text-white" : "text-zinc-500 hover:text-zinc-200",
                    )}
                  >
                    {t.label}
                  </button>
                ))
              ) : (
                <span className="flex-1 px-2 text-[11px] text-zinc-400">Controls</span>
              )}
              <Button onClick={() => setPanelOpen(!panelOpen)} title={panelOpen ? "Collapse panel" : "Expand panel"}>
                {panelOpen ? "–" : "+"}
              </Button>
              <Button onClick={() => setUiVisible(false)} title="Hide all UI (H)">
                Hide
              </Button>
            </div>

            {panelOpen && (
              <>
                <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
                  {tab === "terrain" && <TerrainPanel scene={scene} setScene={setScene} />}
                  {tab === "rocks" && <RockPanel scene={scene} setScene={setScene} />}
                  {tab === "splines" && (
                    <SplinePanel
                      scene={scene}
                      setScene={setScene}
                      mapImage={mapImage}
                      selectedId={selection.id}
                      selectedPoint={selection.point}
                      onSelect={(id, point) => setSelection({ id, point })}
                      showSplines={look.showSplines}
                      setShowSplines={(v) => setLook("showSplines", v)}
                      focus={() => {
                        const t = engineRef.current?.camera.target ?? [0, 0, 0];
                        return [t[0], t[2]];
                      }}
                    />
                  )}
                  {tab === "look" && (
                    <LookPanel
                      look={look}
                      setLook={setLook}
                      quality={quality}
                      setQuality={setQuality}
                      renderScale={renderScale}
                      setRenderScale={setRenderScale}
                    />
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5 border-t border-white/5 p-2">
                  <Button variant="primary" onClick={() => setScene((s) => ({ ...s, terrain: { ...s.terrain, seed: 1 + Math.floor(Math.random() * 99) } }))}>
                    Reseed
                  </Button>
                  <Button
                    onClick={() => {
                      setSceneState(defaultScene());
                      setLookState(defaultLook);
                    }}
                  >
                    Reset
                  </Button>
                  <Button onClick={exportScene}>Export</Button>
                  <Button onClick={() => fileRef.current?.click()}>Import</Button>
                  <Button onClick={() => engineRef.current?.screenshot()}>Snapshot</Button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="application/json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void importScene(f);
                      e.target.value = "";
                    }}
                  />
                </div>
              </>
            )}
          </aside>

          {/* status */}
          <div className="pointer-events-none absolute bottom-3 left-3 space-y-2 max-md:hidden">
            <div className="rounded-lg bg-black/55 px-3 py-2 text-[10px] leading-relaxed text-zinc-400 ring-1 ring-white/10 backdrop-blur">
              Drag: rotate · Right/Shift-drag: pan · Wheel: zoom · WASD + Q/E: fly (Shift = fast) · 1–8: views · H: hide UI
            </div>
            <div className="inline-flex items-center gap-3 rounded-lg bg-black/55 px-3 py-1.5 font-mono text-[10px] text-zinc-400 ring-1 ring-white/10 backdrop-blur">
              <span className="flex items-center gap-1.5">
                <span className={cn("h-1.5 w-1.5 rounded-full", busy ? "animate-pulse bg-amber-400" : "bg-emerald-400")} />
                {busy ? `baking ${percent}%` : `baked ${(stats.bakeMs / 1000).toFixed(1)}s`}
              </span>
              <span>{stats.rocks} rocks</span>
              <span>{stats.segments} carve segs</span>
              <span>{(stats.voxels / 1e6).toFixed(1)}M voxels</span>
              <span>{stats.fps.toFixed(0)} fps drawn</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
