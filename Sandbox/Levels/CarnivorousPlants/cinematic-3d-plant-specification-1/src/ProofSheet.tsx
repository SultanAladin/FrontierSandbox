import { useEffect, useState } from "react";
import type { Game, View } from "./three/game";
import { SPECIES } from "./speciesInfo";

const COLS: View[] = ["front", "side", "rear", "close", "top"];
const LABEL: Record<View, string> = { front: "Front", side: "Side", rear: "Rear", close: "Close-up", top: "Top-down" };
const STATES = ["At rest (disguised)", "Mid-attack (extended)"];
const TOTAL = SPECIES.length * STATES.length * COLS.length;

/** renders are cached for the session */
const cache: Record<string, string> = {};

export default function ProofSheet({ game, onClose }: { game: Game; onClose: () => void }) {
  const [, setCount] = useState(0);
  const [zoom, setZoom] = useState<{ src: string; label: string } | null>(null);

  useEffect(() => {
    let alive = true;
    let timer = 0;
    const jobs: [number, number, View][] = [];
    SPECIES.forEach((_, i) => STATES.forEach((__, s) => COLS.forEach((v) => !cache[`${i}-${s}-${v}`] && jobs.push([i, s, v]))));
    const next = () => {
      const job = jobs.shift();
      if (!job || !alive) return;
      const [i, s, v] = job;
      cache[`${i}-${s}-${v}`] = game.capture(i, v, s === 1);
      setCount((c) => c + 1);
      timer = window.setTimeout(next, 30);
    };
    timer = window.setTimeout(next, 50);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [game]);

  const done = Object.keys(cache).length;

  const download = async (i: number) => {
    const w = 640, h = 480, head = 60;
    const c = document.createElement("canvas");
    c.width = w * COLS.length;
    c.height = head + h * STATES.length;
    const g = c.getContext("2d")!;
    g.fillStyle = "#06100e";
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "#fff";
    g.font = "30px Georgia, serif";
    g.fillText(`${SPECIES[i].name} — ${SPECIES[i].latin}`, 16, 40);
    for (let s = 0; s < STATES.length; s++)
      for (let k = 0; k < COLS.length; k++) {
        const img = new Image();
        img.src = cache[`${i}-${s}-${COLS[k]}`];
        await img.decode();
        g.drawImage(img, k * w, head + s * h);
        g.font = "20px sans-serif";
        g.fillText(`${LABEL[COLS[k]]} · ${STATES[s]}`, k * w + 12, head + s * h + 28);
      }
    const a = document.createElement("a");
    a.href = c.toDataURL("image/jpeg", 0.92);
    a.download = `proof-${SPECIES[i].name.toLowerCase().replace(/\W+/g, "-")}.jpg`;
    a.click();
  };

  return (
    <div className="absolute inset-0 overflow-y-auto bg-[#06100e] p-3 sm:p-6">
      <div className="sticky top-0 z-10 -mx-3 -mt-3 mb-4 flex items-center justify-between gap-3 bg-[#06100e]/95 px-3 py-3 sm:-mx-6 sm:-mt-6 sm:px-6">
        <div>
          <h2 className="font-serif text-xl">Proof renders</h2>
          <p className="text-xs text-emerald-200/70">
            {done < TOTAL ? `Rendering live from the in-game meshes… ${done}/${TOTAL}` : `${TOTAL} views rendered live from the in-game meshes. Click any to enlarge.`}
          </p>
        </div>
        <button className="cursor-pointer rounded-md border border-white/20 px-4 py-2 text-sm hover:bg-white/10" onClick={onClose}>Back to field</button>
      </div>
      {SPECIES.map((sp, i) => (
        <section key={sp.name} className="mb-8">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-serif text-lg" style={{ color: sp.color }}>{sp.name} <i className="text-xs text-white/50">{sp.latin}</i></h3>
            <button
              className="cursor-pointer text-xs text-emerald-200 underline disabled:opacity-30"
              disabled={!STATES.every((_, s) => COLS.every((v) => cache[`${i}-${s}-${v}`]))}
              onClick={() => download(i)}
            >
              Download contact sheet
            </button>
          </div>
          {STATES.map((st, s) => (
            <div key={st} className="mb-2">
              <p className="mb-1 text-[10px] tracking-[0.2em] text-emerald-200/60 uppercase">{st}</p>
              <div className="grid grid-cols-2 gap-1.5 md:grid-cols-5">
                {COLS.map((v) => {
                  const src = cache[`${i}-${s}-${v}`];
                  return (
                    <figure key={v} className="relative aspect-[4/3] overflow-hidden rounded-md border border-white/10 bg-white/5">
                      {src && <img src={src} alt={`${sp.name} ${LABEL[v]} ${st}`} className="h-full w-full cursor-zoom-in object-cover" onClick={() => setZoom({ src, label: `${sp.name} · ${LABEL[v]} · ${st}` })} />}
                      <figcaption className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/60 px-1.5 text-[10px]">{LABEL[v]}</figcaption>
                    </figure>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      ))}
      {zoom && (
        <div className="fixed inset-0 z-20 flex cursor-zoom-out flex-col items-center justify-center bg-black/90 p-4" onClick={() => setZoom(null)}>
          <img src={zoom.src} alt={zoom.label} className="max-h-[88vh] w-full max-w-5xl object-contain" />
          <p className="mt-2 text-sm">{zoom.label}</p>
        </div>
      )}
    </div>
  );
}
