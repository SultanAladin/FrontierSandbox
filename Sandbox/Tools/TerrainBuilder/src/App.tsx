import { useCallback, useEffect, useRef, useState } from "react";
import { defaultErosion, defaultMountain, type ErosionParams } from "./erosion/types";
import { ErosionPanel } from "./ui/ErosionPanel";
import { TerrainEngine, type EngineStats, type Tool } from "./gl/engine";
import { defaultScene } from "./terrain/defaults";
import { defaultCave, DEMO_ORDER, DEMOS, makeObject, TOOLS } from "./terrain/demos";
import type { CaveScene, CaveType, DemoId, LookParams, Quality, Scene, Vec3, WaterParams } from "./terrain/types";
import { CaveShapePanel, CaveToolsPanel } from "./ui/CavePanel";
import { Button } from "./ui/controls";
import { LookPanel, RockPanel, TerrainPanel } from "./ui/Panels";
import { SplinePanel } from "./ui/SplinePanel";
import { WaterPanel } from "./ui/WaterPanel";
import { cn } from "./utils/cn";

type Tab = "erosion" | "terrain" | "rocks" | "splines" | "tools" | "shape" | "water" | "look";
type CaveId = Exclude<DemoId, "canyon" | "mountain">;

const MOUNTAIN_TABS: [Tab, string][] = [["erosion", "Erosion"], ["water", "Water"], ["look", "Look"]];
const CANYON_TABS: [Tab, string][] = [["erosion", "Erode"], ["terrain", "Terrain"], ["rocks", "Rocks"], ["splines", "Splines"], ["water", "Water"], ["look", "Look"]];
const CAVE_TABS: [Tab, string][] = [["erosion", "Erode"], ["tools", "Tools"], ["shape", "Shape"], ["water", "Water"], ["look", "Look"]];

const initialStats: EngineStats = { fps: 0, progress: 0, baking: true, primitives: 0, voxels: 0, bakeMs: 0, ready: false, particles: 0, stage: "", erosion: "" };

// the demo and quality can be set from the URL, e.g. index.html#arches,high
const hashParts = () => window.location.hash.slice(1).split(",");
const initialDemo = (): DemoId => DEMO_ORDER.find((d) => hashParts().includes(d)) ?? "mountain";
const initialQuality = (): Quality =>
  (["draft", "medium", "high", "ultra"] as Quality[]).find((q) => hashParts().includes(q)) ?? (window.innerWidth < 800 ? "draft" : "medium");

const perDemo = <T,>(fn: (id: DemoId) => T): Record<DemoId, T> => ({ mountain: fn("mountain"), canyon: fn("canyon"), cavern: fn("cavern"), arches: fn("arches"), karst: fn("karst") });

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<TerrainEngine | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [demoId, setDemoId] = useState<DemoId>(initialDemo);
  const [canyon, setCanyonState] = useState<Scene>(defaultScene);
  const [caves, setCaves] = useState<Record<CaveId, CaveScene>>(() => ({ cavern: defaultCave("cavern"), arches: defaultCave("arches"), karst: defaultCave("karst") }));
  const [looks, setLooks] = useState(() => perDemo((id) => ({ ...DEMOS[id].look })));
  const [waters, setWaters] = useState(() => perDemo((id) => ({ ...DEMOS[id].water })));
  const [quality, setQuality] = useState<Quality>(initialQuality);
  const [renderScale, setRenderScale] = useState(0.7);
  const [stats, setStats] = useState<EngineStats>(initialStats);
  const [mapImage, setMapImage] = useState<HTMLCanvasElement | null>(null);
  const [tab, setTab] = useState<Tab>(() => (initialDemo() === "mountain" ? "erosion" : initialDemo() === "canyon" ? "terrain" : "tools"));
  const [uiVisible, setUiVisible] = useState(true);
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth >= 800);
  const [view, setView] = useState("");
  const [tool, setTool] = useState<Tool>("splash");
  const [placing, setPlacing] = useState<CaveType | null>(null);
  const [splineSel, setSplineSel] = useState({ id: "cave-main", point: 0 });
  const [objSel, setObjSel] = useState("");
  const [error, setError] = useState("");
  const [walking, setWalking] = useState(false);

  const [mountain, setMountain] = useState(defaultMountain);
  const [erosions, setErosions] = useState(() =>
    perDemo((id): ErosionParams => {
      if (id === "mountain") return { ...defaultErosion };
      // canyon walls and caves get gentler rain so that their structure survives
      if (id === "canyon") return { ...defaultErosion, droplets: 110, stream: 0.35, wallDrops: 20, erode: 0.3 };
      return { ...defaultErosion, droplets: 80, stream: 0.2, wallDrops: id === "arches" ? 30 : 40, erode: 0.25, hardness: 0.65, wind: id === "arches" ? 0.3 : 0, layer: 1.4 };
    }),
  );
  const [eroView, setEroView] = useState(0);
  const erosion = erosions[demoId];
  const isCave = demoId !== "canyon" && demoId !== "mountain";

  const demo = DEMOS[demoId];
  const look = looks[demoId];
  const water = waters[demoId];
  const cave = isCave ? caves[demoId as CaveId] : null;

  const setCanyon = useCallback((fn: (s: Scene) => Scene) => setCanyonState(fn), []);
  const setCave = useCallback(
    (fn: (c: CaveScene) => CaveScene) => setCaves((all) => (demoId === "canyon" || demoId === "mountain" ? all : { ...all, [demoId]: fn(all[demoId]) })),
    [demoId],
  );
  const setLook = useCallback(
    <K extends keyof LookParams>(k: K, v: LookParams[K]) => setLooks((l) => ({ ...l, [demoId]: { ...l[demoId], [k]: v } })),
    [demoId],
  );
  const setWater = useCallback((patch: Partial<WaterParams>) => setWaters((w) => ({ ...w, [demoId]: { ...w[demoId], ...patch } })), [demoId]);

  /* engine lifecycle */
  useEffect(() => {
    let engine: TerrainEngine;
    try {
      engine = new TerrainEngine(canvasRef.current!, overlayRef.current!, DEMOS[initialDemo()].look);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    engine.onStats = setStats;
    engine.onMap = setMapImage;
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

  const goTo = useCallback(
    (id: string) => {
      const preset = DEMOS[demoId].views.find((p) => p.id === id);
      const engine = engineRef.current;
      if (!preset || !engine) return;
      engine.setWalking(false);
      setWalking(false);
      engine.camera.lookFrom(preset.pos, preset.target, preset.mode);
      // pull back on portrait screens so the whole scene stays in frame
      const narrow = Math.max(1, 1 / (window.innerWidth / window.innerHeight));
      if (preset.mode === "orbit") engine.camera.dist *= narrow;
      setView(id);
      setLooks((l) => ({ ...l, [demoId]: { ...l[demoId], cutY: preset.cutY ?? 36, cutZ: 60 } }));
      engine.invalidate();
    },
    [demoId],
  );

  /* switching demo */
  useEffect(() => {
    engineRef.current?.setDemo(DEMOS[demoId]);
    setMapImage(null);
    setPlacing(null);
    setObjSel("");
    goTo(DEMOS[demoId].views[0].id);
  }, [demoId, goTo]);

  useEffect(() => engineRef.current?.setLook(look), [look]);
  useEffect(() => engineRef.current?.setWater(water), [water]);

  /* rebake (debounced) whenever the geometry changes */
  const firstBake = useRef(true);
  const geometry = demoId === "mountain" ? mountain : demoId === "canyon" ? canyon : caves[demoId];
  useEffect(() => {
    const id = window.setTimeout(
      () => {
        firstBake.current = false;
        try {
          engineRef.current?.bake(
            demoId === "mountain"
              ? { kind: "mountain", mountain: geometry as typeof defaultMountain }
              : demoId === "canyon"
                ? { kind: "canyon", scene: geometry as Scene }
                : { kind: "cave", cave: geometry as CaveScene },
            quality,
            erosion,
          );
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        }
      },
      firstBake.current ? 60 : 300,
    );
    return () => window.clearTimeout(id);
  }, [demoId, geometry, quality, erosion]);
  useEffect(() => engineRef.current?.setErosionView(eroView), [eroView]);

  useEffect(() => engineRef.current?.setOverlayData(canyon.splines, cave?.objects ?? []), [canyon.splines, cave]);
  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    e.renderScale = renderScale;
    e.selected = demoId === "canyon" ? splineSel.id : objSel;
    e.tool = placing ? "place" : tool;
    e.onPlace = (p: Vec3) => {
      if (!placing) return;
      // carving tools are centred on the clicked surface, solids stand on it
      const lift = placing === "lantern" ? 2.5 : placing === "spring" ? 10 : placing === "pillar" ? 6 : placing === "wall" ? 7 : placing === "boulder" ? 0.5 : 0;
      const o = makeObject(placing, Math.round(p[0] * 4) / 4, Math.round((p[1] + lift) * 4) / 4, Math.round(p[2] * 4) / 4);
      setCave((c) => ({ ...c, objects: [...c.objects, o] }));
      setObjSel(o.id);
      setPlacing(null);
    };
    e.invalidate();
  }, [renderScale, splineSel, objSel, demoId, tool, placing, setCave]);

  /* the palette also affects the plan map */
  useEffect(() => {
    const id = window.setTimeout(() => engineRef.current?.renderMap(), 300);
    return () => window.clearTimeout(id);
  }, [look.palette, look.moss]);

  const switchDemo = (id: DemoId) => {
    if (id === demoId) return;
    setDemoId(id);
    setTab(id === "mountain" ? "erosion" : id === "canyon" ? "terrain" : "tools");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "SELECT" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === "h") setUiVisible((v) => !v);
      if (e.key === "Escape") setPlacing(null);
      const views = DEMOS[demoId].views;
      const n = Number(e.key);
      if (n >= 1 && n <= views.length) goTo(views[n - 1].id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goTo, demoId]);

  const exportScene = () => {
    const blob = new Blob([JSON.stringify({ demo: demoId, scene: geometry, look, water, erosion }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `sdf-${demoId}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const importScene = async (file: File) => {
    try {
      const data = JSON.parse(await file.text());
      const id: DemoId = data.demo ?? "canyon";
      if (!DEMOS[id] || !data.scene) throw new Error("bad file");
      if (data.erosion) setErosions((e) => ({ ...e, [id]: { ...e[id], ...data.erosion } }));
      if (id === "mountain") {
        setMountain({ ...defaultMountain, ...data.scene });
      } else if (id === "canyon") {
        if (!data.scene.splines) throw new Error("bad file");
        const base = defaultScene();
        setCanyonState({ terrain: { ...base.terrain, ...data.scene.terrain }, rocks: { ...base.rocks, ...data.scene.rocks }, splines: data.scene.splines });
      } else {
        if (!data.scene.objects) throw new Error("bad file");
        setCaves((c) => ({ ...c, [id]: { params: { ...defaultCave(id).params, ...data.scene.params }, objects: data.scene.objects } }));
      }
      setLooks((l) => ({ ...l, [id]: { ...DEMOS[id].look, ...data.look } }));
      setWaters((w) => ({ ...w, [id]: { ...DEMOS[id].water, ...data.water } }));
      switchDemo(id);
    } catch {
      window.alert("That file is not a valid scene.");
    }
  };

  const reset = () => {
    if (demoId === "mountain") setMountain({ ...defaultMountain });
    else if (demoId === "canyon") setCanyonState(defaultScene());
    else setCaves((c) => ({ ...c, [demoId]: defaultCave(demoId) }));
    setLooks((l) => ({ ...l, [demoId]: { ...demo.look } }));
    setWaters((w) => ({ ...w, [demoId]: { ...demo.water } }));
    setErosions((e) => ({ ...e, [demoId]: { ...e[demoId], ...defaultErosion, ...(demoId === "mountain" ? {} : { droplets: 80, stream: 0.2, erode: 0.25 }) } }));
    setObjSel("");
  };

  const reseed = () => {
    const seed = 1 + Math.floor(Math.random() * 99);
    if (demoId === "mountain") setMountain((m) => ({ ...m, seed }));
    else if (demoId === "canyon") setCanyonState((s) => ({ ...s, terrain: { ...s.terrain, seed } }));
    else setCave((c) => ({ ...c, params: { ...c.params, seed } }));
  };

  const toggleWalk = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const on = !engine.walking;
    engine.setWalking(on, DEMOS[demoId].spawn);
    setWalking(on);
    if (on) {
      setTool("camera");
      setPlacing(null);
      setView("");
      // section cuts would leave holes in the cave while walking
      setLooks((l) => ({ ...l, [demoId]: { ...l[demoId], cutY: 36, cutZ: 60 } }));
    }
  }, [demoId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (e.key.toLowerCase() === "f" && tag !== "SELECT" && tag !== "INPUT" && !e.ctrlKey && !e.metaKey) toggleWalk();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleWalk]);

  const hold = (axis: 0 | 1, value: number) => {
    const set = (v: number) => {
      if (engineRef.current) engineRef.current.stick[axis] = v;
    };
    return { onPointerDown: () => set(value), onPointerUp: () => set(0), onPointerLeave: () => set(0), onPointerCancel: () => set(0) };
  };

  const percent = Math.round(stats.progress * 100);
  const tabs = demoId === "mountain" ? MOUNTAIN_TABS : demoId === "canyon" ? CANYON_TABS : CAVE_TABS;
  const tools: [Tool, string, string][] = [
    ["camera", "Look", "Drag to look around"],
    ["splash", "Splash", "Click water to splash it"],
    ["boulder", "Boulder", "Click to drop a rock"],
    ["pour", "Pour", "Hold to pour water"],
  ];

  return (
    <div className="fixed inset-0 select-none overflow-hidden bg-[#0a0b0e] font-sans text-zinc-200">
      <canvas ref={canvasRef} className={cn("absolute inset-0 h-full w-full touch-none", placing || tool !== "camera" ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing")} />
      <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />

      {error && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 p-6">
          <pre className="max-h-[80vh] max-w-2xl overflow-auto whitespace-pre-wrap rounded-xl bg-zinc-900 p-5 text-xs text-red-300 ring-1 ring-red-500/30">{error}</pre>
        </div>
      )}

      {!stats.ready && !error && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3">
          <div className="text-sm font-medium text-zinc-300">{demo.label}: {stats.stage || "Sculpting the SDF"}…</div>
          <div className="h-1.5 w-64 overflow-hidden rounded-full bg-white/10">
            <div className="h-full bg-amber-500 transition-all" style={{ width: `${percent}%` }} />
          </div>
          <div className="font-mono text-[11px] text-zinc-500">
            {percent}% · {(stats.voxels / 1e6).toFixed(1)}M voxels
          </div>
        </div>
      )}

      {stats.ready && stats.baking && !error && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 w-64 -translate-x-1/2 -translate-y-1/2 rounded-xl bg-black/70 p-3 text-center ring-1 ring-white/10 backdrop-blur">
          <div className="text-[11px] text-zinc-200">{stats.stage}…</div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
            <div className="h-full bg-amber-500 transition-all" style={{ width: `${percent}%` }} />
          </div>
        </div>
      )}

      {walking && (
        <div className="absolute bottom-28 left-3 z-10 grid touch-none grid-cols-3 gap-1 md:bottom-28">
          {(
            [
              ["▲", 0, 1, "col-start-2"],
              ["◀", 1, -1, "col-start-1"],
              ["▼", 0, -1, ""],
              ["▶", 1, 1, ""],
            ] as const
          ).map(([label, axis, value, pos]) => (
            <button type="button" key={label} aria-label={`Walk ${label}`} {...hold(axis, value)} className={cn("h-11 w-11 rounded-lg bg-black/60 text-sm ring-1 ring-white/15 active:bg-sky-400 active:text-black", pos)}>
              {label}
            </button>
          ))}
        </div>
      )}

      {!uiVisible && (
        <button type="button" onClick={() => setUiVisible(true)} className="absolute right-3 top-3 rounded-lg bg-black/55 px-3 py-1.5 text-[11px] text-zinc-300 ring-1 ring-white/10 backdrop-blur hover:text-white">
          Show UI (H)
        </button>
      )}

      {uiVisible && (
        <>
          <div className={cn("pointer-events-none absolute left-3 right-3 top-3 flex flex-col items-start gap-2", panelOpen && "md:right-[356px]")}>
            <nav className="pointer-events-auto flex max-w-full flex-wrap gap-1 rounded-xl bg-black/65 p-1 ring-1 ring-white/10 backdrop-blur">
              {DEMO_ORDER.map((id, i) => (
                <button
                  type="button"
                  key={id}
                  onClick={() => switchDemo(id)}
                  className={cn("rounded-lg px-3 py-1.5 text-left", demoId === id ? "bg-amber-500 text-black" : "text-zinc-300 hover:bg-white/10")}
                >
                  <span className="block text-[11px] font-semibold">
                    {i + 1} · {DEMOS[id].label}
                  </span>
                  <span className={cn("block text-[9px] max-md:hidden", demoId === id ? "text-black/65" : "text-zinc-500")}>{DEMOS[id].blurb}</span>
                </button>
              ))}
            </nav>
            <nav className="pointer-events-auto flex flex-wrap gap-1 rounded-xl bg-black/55 p-1 ring-1 ring-white/10 backdrop-blur">
              {demo.views.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  onClick={() => goTo(p.id)}
                  className={cn("rounded-lg px-2.5 py-1 text-[11px]", view === p.id ? "bg-white/15 text-white" : "text-zinc-400 hover:bg-white/10 hover:text-white")}
                >
                  {p.label}
                </button>
              ))}
            </nav>
          </div>

          {/* interaction tools */}
          <div className={cn("absolute left-3 flex flex-col items-start gap-1.5", panelOpen ? "bottom-3 max-md:bottom-[56%]" : "bottom-16")}>
            {placing && (
              <div className="rounded-lg bg-amber-500 px-3 py-1.5 text-[11px] font-medium text-black">
                Click a surface to place: {TOOLS[placing].label} (Esc cancels)
              </div>
            )}
            <div className="flex gap-1 rounded-xl bg-black/65 p-1 ring-1 ring-white/10 backdrop-blur">
              <button
                type="button"
                title="Walk around on foot (F). WASD or arrows, Shift to run, drag to look."
                onClick={toggleWalk}
                className={cn("rounded-lg px-3 py-1.5 text-[11px] font-semibold", walking ? "bg-emerald-400 text-black" : "text-emerald-300 ring-1 ring-emerald-400/40 hover:bg-white/10")}
              >
                {walking ? "Walking (F)" : "Walk (F)"}
              </button>
              {tools.map(([id, label, title]) => (
                <button
                  type="button"
                  key={id}
                  title={title}
                  onClick={() => {
                    setTool(id);
                    setPlacing(null);
                  }}
                  className={cn("rounded-lg px-3 py-1.5 text-[11px] font-medium", tool === id && !placing ? "bg-sky-400 text-black" : "text-zinc-300 hover:bg-white/10")}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="pointer-events-none flex items-center gap-2 rounded-lg bg-black/50 px-2.5 py-1 font-mono text-[10px] text-zinc-400 max-md:hidden">
              <span className={cn("h-1.5 w-1.5 rounded-full", stats.baking ? "animate-pulse bg-amber-400" : "bg-emerald-400")} />
              {stats.baking ? `${stats.stage || "baking"} ${percent}%` : `${(stats.voxels / 1e6).toFixed(1)}M voxel SDF`}
              <span>· {stats.fps.toFixed(0)} fps</span>
              <span>· drag rotate · right-drag pan · wheel zoom · WASD QE fly</span>
            </div>
          </div>

          <aside
            className={cn(
              "absolute right-3 flex w-[336px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl bg-[#111318]/92 shadow-2xl ring-1 ring-white/10 backdrop-blur-md",
              panelOpen ? "bottom-3 top-3 max-md:top-[45%]" : "bottom-3",
            )}
          >
            <div className="flex items-center gap-1 border-b border-white/5 p-2">
              {panelOpen ? (
                tabs.map(([id, label]) => (
                  <button
                    type="button"
                    key={id}
                    onClick={() => setTab(id)}
                    className={cn("flex-1 rounded-lg py-1.5 text-[11px] font-medium", tab === id ? "bg-white/10 text-white" : "text-zinc-500 hover:text-zinc-200")}
                  >
                    {label}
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
                  {demoId === "canyon" && tab === "terrain" && <TerrainPanel scene={canyon} setScene={setCanyon} />}
                  {demoId === "canyon" && tab === "rocks" && <RockPanel scene={canyon} setScene={setCanyon} />}
                  {demoId === "canyon" && tab === "splines" && (
                    <SplinePanel
                      scene={canyon}
                      setScene={setCanyon}
                      mapImage={mapImage}
                      selectedId={splineSel.id}
                      selectedPoint={splineSel.point}
                      onSelect={(id, point) => setSplineSel({ id, point })}
                      showSplines={look.showSplines}
                      setShowSplines={(v) => setLook("showSplines", v)}
                      focus={() => {
                        const t = engineRef.current?.camera.target ?? [0, 0, 0];
                        return [t[0], t[2]];
                      }}
                    />
                  )}
                  {tab === "erosion" && (
                    <ErosionPanel
                      erosion={erosion}
                      apply={(e) => setErosions((all) => ({ ...all, [demoId]: e }))}
                      mountain={demoId === "mountain" ? mountain : null}
                      applyMountain={(m) => setMountain((old) => (JSON.stringify(old) === JSON.stringify(m) ? old : m))}
                      view={eroView}
                      setView={setEroView}
                      isCave={isCave}
                      busy={stats.baking}
                      report={stats.erosion}
                    />
                  )}
                  {cave && tab === "tools" && (
                    <CaveToolsPanel
                      demo={demo}
                      cave={cave}
                      setCave={setCave}
                      mapImage={mapImage}
                      selected={objSel}
                      onSelect={setObjSel}
                      showMarkers={look.showSplines}
                      setShowMarkers={(v) => setLook("showSplines", v)}
                      placing={placing}
                      setPlacing={setPlacing}
                      focus={() => engineRef.current?.camera.target ?? [0, 0, 0]}
                    />
                  )}
                  {cave && tab === "shape" && <CaveShapePanel cave={cave} setCave={setCave} />}
                  {tab === "water" && <WaterPanel water={water} setWater={setWater} onReset={() => engineRef.current?.resetWater()} particles={stats.particles} />}
                  {tab === "look" && <LookPanel look={look} setLook={setLook} quality={quality} setQuality={setQuality} renderScale={renderScale} setRenderScale={setRenderScale} />}
                </div>
                <div className="flex flex-wrap gap-1.5 border-t border-white/5 p-2">
                  <Button variant="primary" onClick={reseed}>
                    Reseed
                  </Button>
                  <Button onClick={reset}>Reset</Button>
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
        </>
      )}
    </div>
  );
}
