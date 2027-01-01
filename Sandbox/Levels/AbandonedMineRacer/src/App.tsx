import { useCallback, useEffect, useRef, useState } from 'react';
import { Engine, type Hud as H, type Quality, type Settings } from './game/game';
import { CARS } from './game/vehicle';
import { Hud } from './ui/Hud';

type Screen = 'loading' | 'menu' | 'race' | 'pause' | 'over' | 'failed';
const WORDS = ['COPPER', 'GALENA', 'WIDOW', 'LANTERN', 'STULL', 'CINNABAR', 'KNOCKER', 'WINZE', 'GOSSAN', 'TALLOW', 'PYRITE', 'SUMP', 'HEADFRAME', 'COBALT', 'RAISE', 'CANARY'];
const newSeed = () => `${WORDS[Math.floor(Math.random() * WORDS.length)]}-${100 + Math.floor(Math.random() * 900)}`;
const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? { ...d, ...JSON.parse(v) } : d; } catch { return d; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const fromHash = () => { const p = new URLSearchParams(location.hash.slice(1)); return { seed: p.get('seed'), car: p.get('car') }; };

function Toggle({ on, set, label, note }: { on: boolean; set: (v: boolean) => void; label: string; note?: string }) {
  return (
    <button role="switch" aria-checked={on} onClick={() => set(!on)} className="flex w-full items-center justify-between gap-6 py-2 text-left">
      <span><span className="block text-xl font-semibold">{label}</span>{note && <span className="block text-base text-dust">{note}</span>}</span>
      <span className={`relative h-8 w-16 shrink-0 rounded-sm ${on ? 'bg-amber' : 'bg-[#4a453b]'}`}><span className={`absolute top-1 h-6 w-6 rounded-sm bg-iron transition-[left] duration-100 ${on ? 'left-9' : 'left-1'}`} /></span>
    </button>
  );
}

function SettingsPanel({ s, set }: { s: Settings; set: (s: Settings) => void }) {
  return (
    <div className="space-y-2">
      <Toggle on={s.motionBlur} set={(v) => set({ ...s, motionBlur: v })} label="Motion blur" note="Forward speed only. Turning never blurs." />
      <div className="py-2">
        <div className="mb-2 text-xl font-semibold">Detail</div>
        <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Detail">
          {(['low', 'medium', 'high'] as Quality[]).map((q) => <button key={q} role="radio" aria-checked={s.quality === q} onClick={() => set({ ...s, quality: q })} className={`rounded-sm py-2 text-lg font-semibold capitalize ${s.quality === q ? 'bg-enamel text-iron' : 'bg-[#2b2822] hover:bg-[#3a362e]'}`}>{q}</button>)}
        </div>
        <p className="mt-1 text-base text-dust">Lamp count and view distance change on the next run.</p>
      </div>
      <label className="block py-1"><span className="text-xl font-semibold">Volume</span><input type="range" min={0} max={1} step={0.05} value={s.volume} onChange={(e) => set({ ...s, volume: +e.target.value })} /></label>
      <label className="block py-1"><span className="text-xl font-semibold">Camera shake</span><input type="range" min={0} max={1} step={0.1} value={s.shake} onChange={(e) => set({ ...s, shake: +e.target.value })} /></label>
    </div>
  );
}

const KEYS: [string, string][] = [['W A S D', 'Drive and steer'], ['Shift', 'Boost'], ['Space', 'Drift, refills boost'], ['E', 'Pull supports, detonate powder'], ['R', 'Back on the track'], ['C / B', 'Camera / look behind'], ['Esc', 'Pause']];

export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const eng = useRef<Engine | null>(null);
  const [screen, setScreen] = useState<Screen>('loading');
  const [prog, setProg] = useState({ p: 0, t: 'Opening the gate' });
  const [hud, setHud] = useState<H | null>(null);
  const [settings, setSettingsS] = useState<Settings>(() => load('adit.settings', { motionBlur: true, quality: (matchMedia('(pointer: coarse)').matches ? 'low' : 'medium') as Quality, volume: 0.8, shake: 0.8 }));
  const [seed, setSeed] = useState(() => fromHash().seed?.slice(0, 24) || newSeed());
  const [car, setCar] = useState(() => Math.max(0, CARS.findIndex((c) => c.id === (fromHash().car ?? 'mule'))));
  const [tab, setTab] = useState<'none' | 'settings' | 'controls'>('none');
  const [best, setBest] = useState(() => load('adit.best', { dist: 0, score: 0 }));
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState('');
  const touch = useRef(matchMedia('(pointer: coarse)').matches).current;
  const scr = useRef(screen); scr.current = screen;

  const setSettings = (s: Settings) => {
    setSettingsS(s); save('adit.settings', s);
    const e = eng.current; if (!e) return;
    const q = e.settings.quality !== s.quality;
    Object.assign(e.settings, s); e.sound.setVolume(s.volume);
    if (q) e.game?.resize();
  };

  useEffect(() => {
    let dead = false;
    let e: Engine;
    const report = (p: number, t: string) => { if (!dead) setProg({ p, t }); };
    const fail = (x: unknown) => { if (dead) return; console.error(x); setErr(x instanceof Error ? x.message : String(x)); setScreen('failed'); };
    try { e = new Engine(canvas.current!, { ...settings }); } catch (x) { fail(x); return; }
    eng.current = e;
    e.sound.vol = settings.volume;
    e.onHud = (h) => { if (dead) return; setHud(h); if (h.over && scr.current === 'race') { setScreen('over'); setBest((b) => { const n = { dist: Math.max(b.dist, h.dist), score: Math.max(b.score, h.score) }; save('adit.best', n); return n; }); } };
    (async () => {
      await e.init(report); if (dead) return;
      await e.newGame('ATTRACT-' + Math.floor(Math.random() * 99), CARS[1], true, report); if (dead) return;
      (window as unknown as { __eng: Engine }).__eng = e;
      e.run(); setScreen('menu');
    })().catch(fail);
    const rs = () => e.game?.resize();
    addEventListener('resize', rs);
    return () => { dead = true; removeEventListener('resize', rs); e.dispose(); eng.current = null; };
    // the engine is created once per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const start = useCallback(async (s: string, c: number) => {
    const e = eng.current; if (!e) return;
    const id = (s.trim() || newSeed()).toUpperCase().slice(0, 24);
    setSeed(id); setTab('none'); setScreen('loading'); setHud(null); setProg({ p: 0.6, t: 'Cutting the first tunnels' });
    history.replaceState(null, '', `#seed=${encodeURIComponent(id)}&car=${CARS[c].id}`);
    e.sound.start();
    try { await e.newGame(id, CARS[c], false, (p, t) => setProg({ p, t })); e.run(); setScreen('race'); } catch (x) { console.error(x); setErr(String(x)); setScreen('failed'); }
  }, []);
  const pause = useCallback((v: boolean) => { const g = eng.current?.game; if (!g) return; g.paused = v; if (v) { g.keys.clear(); eng.current!.sound.suspend(); } else { eng.current!.sound.resume(); setTab('none'); } setScreen(v ? 'pause' : 'race'); }, []);
  const quit = useCallback(async () => { const e = eng.current; if (!e) return; setScreen('loading'); e.sound.resume(); await e.newGame('ATTRACT-' + Math.floor(Math.random() * 99), CARS[1], true, (p, t) => setProg({ p, t })); e.run(); setScreen('menu'); }, []);

  useEffect(() => {
    const dn = (ev: KeyboardEvent) => {
      if ((ev.target as HTMLElement)?.tagName === 'INPUT') return;
      if (ev.code === 'Escape' || ev.code === 'KeyP') { if (scr.current === 'race') pause(true); else if (scr.current === 'pause') pause(false); return; }
      if (scr.current !== 'race') return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.code)) ev.preventDefault();
      eng.current?.game?.key(ev.code, true);
    };
    const up = (ev: KeyboardEvent) => eng.current?.game?.key(ev.code, false);
    const blur = () => { eng.current?.game?.keys.clear(); if (scr.current === 'race') pause(true); };
    addEventListener('keydown', dn); addEventListener('keyup', up); addEventListener('blur', blur);
    return () => { removeEventListener('keydown', dn); removeEventListener('keyup', up); removeEventListener('blur', blur); };
  }, [pause]);

  const share = async () => { try { await navigator.clipboard.writeText(location.href); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* clipboard blocked: the address bar already holds the link */ } };
  const btn = 'rounded-sm px-5 py-2.5 text-xl font-semibold';
  const primary = `${btn} bg-amber text-iron hover:bg-[#f0b840]`, plain = `${btn} bg-[#2b2822] hover:bg-[#3a362e]`;
  const game = eng.current?.game;

  return (
    <main className="fixed inset-0 overflow-hidden">
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
      {(screen === 'race' || screen === 'pause') && hud && game && <Hud h={hud} game={game} touch={touch} />}
      {screen === 'race' && touch && <button onClick={() => pause(true)} className="absolute right-4 top-4 rounded-sm bg-iron/70 px-4 py-2 text-lg font-semibold">Pause</button>}

      {screen === 'loading' && (
        <div className="absolute inset-0 flex items-end bg-iron p-6 sm:p-12">
          <div className="w-full max-w-md"><div className="num text-7xl font-extrabold leading-none">{Math.round(prog.p * 100)}</div><div className="mt-3 h-1.5 bg-[#2b2822]"><div className="h-full bg-amber" style={{ width: `${prog.p * 100}%` }} /></div><p className="mt-3 text-xl text-dust">{prog.t}</p></div>
        </div>
      )}
      {screen === 'failed' && (
        <div className="absolute inset-0 flex items-center bg-iron p-6 sm:p-12"><div className="max-w-lg"><h1 className="text-5xl font-extrabold">The mine would not open</h1><p className="mt-3 text-xl text-dust">This run needs WebGL 2. Turn on hardware acceleration in your browser settings, then reload the page.</p><p className="mt-3 text-base text-dust">{err}</p><button className={`${primary} mt-6`} onClick={() => location.reload()}>Reload</button></div></div>
      )}

      {screen === 'menu' && (
        <div className="absolute inset-0 overflow-y-auto bg-gradient-to-r from-iron/90 via-iron/55 to-transparent">
          <div className="flex min-h-full max-w-xl flex-col justify-end gap-[clamp(0.75rem,3vh,1.5rem)] p-6 sm:px-12">
            <header><h1 className="font-extrabold leading-[0.82]" style={{ fontSize: 'clamp(3.5rem, 17vh, 9rem)' }}>Last<br />Adit</h1><p className="mt-[2vh] max-w-sm text-xl text-enamel/90">An abandoned mine that never ends and is still coming down. Every seed cuts a different run.</p></header>
            <div>
              <label htmlFor="seed" className="text-lg text-dust">Seed</label>
              <div className="mt-1 flex gap-1"><input id="seed" value={seed} maxLength={24} spellCheck={false} onChange={(e) => setSeed(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === 'Enter' && start(seed, car)} className="num min-w-0 flex-1 rounded-sm bg-iron/80 px-4 py-2.5 text-2xl font-semibold ring-1 ring-enamel/40" /><button className={plain} onClick={() => setSeed(newSeed())}>Shuffle</button></div>
            </div>
            <div role="radiogroup" aria-label="Vehicle" className="grid grid-cols-3 gap-1">
              {CARS.map((c, i) => (
                <button key={c.id} role="radio" aria-checked={car === i} onClick={() => setCar(i)} className={`rounded-sm p-3 text-left ${car === i ? 'bg-enamel text-iron' : 'bg-iron/80 hover:bg-[#2b2822]'}`}>
                  <span className="flex items-center gap-2 text-2xl font-extrabold"><span className="h-4 w-4 rounded-sm" style={{ background: '#' + c.color.toString(16).padStart(6, '0') }} />{c.name}</span>
                  <span className="num mt-1 block text-base leading-tight">{Math.round(c.vmax * 3.6)} km/h<br />Hull {c.hull}</span>
                </button>
              ))}
            </div>
            <p className="text-lg text-dust">{CARS[car].note}</p>
            <div className="flex flex-wrap gap-2"><button className={`${primary} px-9 text-2xl font-extrabold`} onClick={() => start(seed, car)}>Enter the mine</button><button className={plain} aria-expanded={tab === 'settings'} onClick={() => setTab(tab === 'settings' ? 'none' : 'settings')}>Settings</button><button className={plain} aria-expanded={tab === 'controls'} onClick={() => setTab(tab === 'controls' ? 'none' : 'controls')}>Controls</button></div>
            {tab === 'settings' && <div className="rounded-sm bg-iron/90 p-5"><SettingsPanel s={settings} set={setSettings} /></div>}
            {tab === 'controls' && <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 rounded-sm bg-iron/90 p-5 text-xl">{KEYS.map(([k, v]) => <div key={k} className="contents"><dt className="font-semibold text-amber">{k}</dt><dd>{v}</dd></div>)}</dl>}
            {best.dist > 0 && <p className="num text-lg text-dust">Deepest run {Math.round(best.dist).toLocaleString()} m</p>}
          </div>
        </div>
      )}

      {screen === 'pause' && (
        <div className="absolute inset-0 overflow-y-auto bg-iron/75"><div className="mx-auto flex min-h-full max-w-md flex-col justify-center p-6"><div className="rounded-sm bg-soot p-6">
          <h2 className="text-5xl font-extrabold">Paused</h2>
          <div className="my-5"><SettingsPanel s={settings} set={setSettings} /></div>
          <div className="flex flex-wrap gap-2"><button autoFocus className={primary} onClick={() => pause(false)}>Resume</button><button className={plain} onClick={() => start(seed, car)}>Restart</button><button className={plain} onClick={quit}>Leave</button></div>
        </div></div></div>
      )}

      {screen === 'over' && hud && (
        <div className="absolute inset-0 flex items-end overflow-y-auto bg-gradient-to-t from-iron via-iron/60 to-transparent p-6 sm:p-12">
          <div className="max-w-2xl">
            <p className="text-2xl font-semibold text-signal">{hud.why}</p>
            <h2 className="num text-7xl font-extrabold leading-none sm:text-9xl">{Math.round(hud.dist).toLocaleString()} m</h2>
            <p className="num mt-3 text-2xl text-dust">Score {hud.score.toLocaleString()}, placed {hud.rank} of {hud.total}. Seed {hud.seed}. Deepest {Math.round(best.dist).toLocaleString()} m.</p>
            <div className="mt-6 flex flex-wrap gap-2"><button autoFocus className={primary} onClick={() => start(seed, car)}>Race this seed again</button><button className={plain} onClick={() => start(newSeed(), car)}>New seed</button><button className={plain} onClick={share}>{copied ? 'Link copied' : 'Copy seed link'}</button><button className={plain} onClick={quit}>Menu</button></div>
          </div>
        </div>
      )}
    </main>
  );
}
