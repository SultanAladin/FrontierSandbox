import type { Game, Hud as H, ForkLane } from '../game/game';

const LEVEL = { danger: 'bg-signal text-white', warn: 'bg-amber text-iron', good: 'bg-clear text-iron' } as const;

function Arrow({ dir }: { dir: number }) {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7" style={{ transform: dir < 0 ? 'scaleX(-1)' : undefined }} aria-hidden>
      <path d="M3 4h6l8 8-8 8H3l8-8z" fill="currentColor" />
    </svg>
  );
}

function Fork({ lanes, dist }: { lanes: ForkLane[]; dist: number }) {
  const all = lanes.flatMap((l) => l.pts);
  const w = Math.max(30, ...all.map((p) => Math.abs(p[0]))) + 8;
  const h = Math.max(60, ...all.map((p) => p[1]));
  const X = (x: number) => 110 + (x / w) * 96;
  const Y = (y: number) => 104 - (y / h) * 96;
  const color = (l: ForkLane) => (l.blocked ? '#e0482b' : l.sealed ? '#8b8270' : l.risk >= 2 ? '#e3a72a' : '#ece6d6');
  const word = (l: ForkLane) => (l.blocked ? 'Closed' : l.sealed ? 'Sealed, blast it' : l.risk >= 2 ? 'Short, risky' : l.risk === 1 ? 'Mixed' : 'Long, safer');
  const ordered = [...lanes].sort((a, b) => a.pts[3][0] - b.pts[3][0]);
  return (
    <div className="hud flex items-center gap-4 rounded-sm bg-iron/70 px-3 py-2">
      <svg viewBox="0 0 220 112" className="h-24 w-44" aria-label="Fork ahead">
        {lanes.map((l, i) => (
          <polyline key={i} points={l.pts.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')} fill="none" stroke={color(l)} strokeWidth={l.risk >= 2 ? 4 : 7} strokeLinejoin="round" strokeDasharray={l.sealed || l.blocked ? '5 6' : undefined} />
        ))}
        <circle cx="110" cy="104" r="6" fill="#ece6d6" />
      </svg>
      <div className="text-base leading-snug">
        <div className="num font-semibold">Fork in {Math.round(dist)} m</div>
        {ordered.map((l, i) => (
          <div key={i} className="flex items-center gap-2 whitespace-nowrap" style={{ color: color(l) }}>
            <span className="inline-block h-2 w-2" style={{ background: color(l) }} />
            {word(l)}
          </div>
        ))}
      </div>
    </div>
  );
}

function Temp({ h }: { h: H }) {
  const k = Math.min(1, Math.max(0, (h.temp - 50) / 90));
  const hot = h.temp > 112, warm = h.temp > 98;
  const col = hot ? '#e0482b' : warm ? '#e3a72a' : '#5fb0bd';
  return (
    <div className="flex items-end gap-3">
      <div className="relative h-32 w-4 overflow-hidden rounded-sm bg-black/60 ring-1 ring-enamel/30" role="meter" aria-label="Engine temperature" aria-valuenow={Math.round(h.temp)}>
        <div className="absolute inset-x-0 bottom-0" style={{ height: `${k * 100}%`, background: col }} />
        <div className="absolute inset-x-0 h-0.5 bg-signal" style={{ bottom: `${((112 - 50) / 90) * 100}%` }} />
      </div>
      <div className="leading-none">
        <div className="num text-4xl font-extrabold" style={{ color: hot ? col : undefined }}>{Math.round(h.temp)}°</div>
        <div className="mt-1 text-base" style={{ color: hot || h.cooling ? col : '#b3a994' }}>
          {h.cooling ? 'Cooling' : hot ? `Overheating, power ${Math.round(h.power * 100)}%` : 'Engine temp'}
        </div>
      </div>
    </div>
  );
}

const STAGE: Record<string, string> = { lift: 'Lifted off the track', wrap: 'Being wrapped in silk', hoist: 'Hoisted on a line', hang: 'Rock left and right, hold boost' };

export function Hud({ h, game, touch }: { h: H; game: Game; touch: boolean }) {
  return (
    <div className="hud pointer-events-none absolute inset-0 select-none p-4 sm:p-6">
      <div className="absolute left-4 top-4 leading-none sm:left-6 sm:top-6">
        <div className="num flex items-baseline gap-1"><span className="text-6xl font-extrabold">{h.rank}</span><span className="text-2xl text-dust">/{h.total}</span></div>
        <div className="num mt-2 text-3xl font-semibold">{Math.round(h.dist).toLocaleString()} m</div>
        <div className="mt-1 text-base text-dust">{h.zone}</div>
      </div>
      <div className="num absolute right-4 top-4 hidden text-right text-base leading-tight sm:right-6 sm:top-6 md:block">
        {h.rivals.map((r) => (
          <div key={r.name} className="flex items-center justify-end gap-2"><span>{r.name}</span><span className="w-14 text-dust">{r.gap > 0 ? '+' : '−'}{Math.abs(Math.round(r.gap))} m</span><span className="h-3 w-1.5" style={{ background: r.color }} /></div>
        ))}
        <div className="mt-1 text-dust">Seed {h.seed}</div>
      </div>

      <div className="absolute inset-x-0 top-[13%] flex flex-col items-center gap-2 px-4 sm:top-6">
        {h.alerts.map((a) => (
          <div key={a.id} className={`alert flex items-center gap-2 rounded-sm px-4 py-1 text-xl font-extrabold sm:text-2xl ${LEVEL[a.level]}`} style={{ textShadow: 'none' }}>
            {a.side < 0 && <Arrow dir={-1} />}{a.text}{a.side > 0 && <Arrow dir={1} />}
          </div>
        ))}
        {h.fork && !h.cocoon && <Fork {...h.fork} />}
        {h.train && (
          <div className="flex items-center gap-3 rounded-sm bg-iron/80 px-3 py-1 text-xl font-semibold text-signal">
            <div className="flex gap-1" aria-hidden><span className={`h-6 w-4 ${h.train.side < 0 ? 'bg-signal' : 'bg-enamel/25'}`} /><span className={`h-6 w-4 ${h.train.side > 0 ? 'bg-signal' : 'bg-enamel/25'}`} /></div>
            <span className="num">Train {Math.round(h.train.gap)} m behind, {h.train.side < 0 ? 'left' : 'right'} track</span>
          </div>
        )}
        {h.cocoon && (
          <div className="w-72 rounded-sm bg-iron/80 px-3 py-2 text-center text-xl font-semibold">
            {STAGE[h.cocoon.stage] ?? 'Caught'}
            <div className="mt-2 h-2.5 bg-black/70"><div className="h-full" style={{ width: `${(h.cocoon.stage === 'hang' ? h.cocoon.tear : h.cocoon.prog) * 100}%`, background: h.cocoon.stage === 'hang' ? '#86b86b' : '#ece6d6' }} /></div>
          </div>
        )}
      </div>

      {h.placeT > 0 && !h.cocoon && <div className="absolute inset-x-0 bottom-[24%] text-center text-4xl font-semibold" style={{ opacity: Math.min(1, h.placeT) }}>{h.place}</div>}
      {h.prompt && <div className="absolute inset-x-0 bottom-[15%] flex justify-center"><div className="flex items-center gap-2 rounded-sm bg-iron/80 px-3 py-1 text-xl font-semibold"><kbd className="rounded-sm bg-enamel px-2 font-extrabold text-iron" style={{ textShadow: 'none' }}>E</kbd>{h.prompt}</div></div>}
      {h.stuck && !h.cocoon && <div className="absolute inset-x-0 bottom-[20%] text-center text-xl">Press R to get back on the track</div>}

      <div className={`absolute left-4 sm:left-6 ${touch ? 'bottom-40' : 'bottom-4 sm:bottom-6'}`}>
        <Temp h={h} />
        <div className="mt-3 w-44">
          <div className="flex justify-between text-base leading-none"><span className={h.hull / h.hullMax < 0.3 ? 'text-signal' : 'text-dust'}>Hull</span><span className="num">{Math.round(h.hull)}</span></div>
          <div className="mt-1 h-2.5 bg-black/60 ring-1 ring-enamel/30"><div className="h-full" style={{ width: `${(h.hull / h.hullMax) * 100}%`, background: h.hull / h.hullMax < 0.3 ? '#e0482b' : '#ece6d6' }} /></div>
        </div>
      </div>
      <div className={`absolute right-4 text-right leading-none sm:right-6 ${touch ? 'bottom-40' : 'bottom-4 sm:bottom-6'}`}>
        {h.spiders > 0 && <div className="mb-2 text-lg text-amber">{h.spiders} spiders aboard, boost to shake them</div>}
        {h.surf !== 'dry' && <div className="mb-2 text-lg text-coolant">{h.surf === 'mud' ? 'Mud, low grip' : 'Flooded'}</div>}
        <div className="num"><span className="text-8xl font-extrabold">{Math.round(h.speed)}</span><span className="ml-1 text-2xl text-dust">km/h</span></div>
        <div className="ml-auto mt-2 w-56">
          <div className="h-3 bg-black/60 ring-1 ring-enamel/30"><div className="ml-auto h-full" style={{ width: `${h.boost}%`, background: h.boosting ? '#fff3cf' : '#e3a72a' }} /></div>
          <div className="mt-1 text-base text-dust">Boost</div>
        </div>
      </div>
      {touch && <Touch game={game} prompt={h.prompt} />}
    </div>
  );
}

function Touch({ game, prompt }: { game: Game; prompt: string }) {
  const hold = (on: () => void, off: () => void) => ({ onPointerDown: (e: React.PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId); on(); }, onPointerUp: off, onPointerCancel: off });
  const c = 'pointer-events-auto flex h-16 w-16 touch-none items-center justify-center rounded-sm bg-iron/70 ring-1 ring-enamel/50 active:bg-amber active:text-iron text-lg font-semibold';
  const t = game.touch;
  return (
    <>
      <div className="absolute bottom-6 left-4 flex gap-3">
        <button aria-label="Steer left" className={c} {...hold(() => (t.steer = -1), () => (t.steer = 0))}><Arrow dir={-1} /></button>
        <button aria-label="Steer right" className={c} {...hold(() => (t.steer = 1), () => (t.steer = 0))}><Arrow dir={1} /></button>
      </div>
      <div className="absolute bottom-6 right-4 grid grid-cols-3 gap-2">
        {prompt && <button className={`${c} col-start-3 bg-amber text-iron`} onPointerDown={() => game.dir.doAction()}>Use</button>}
        <button className={`${c} col-start-1`} {...hold(() => (t.brake = 1), () => (t.brake = 0))}>Brake</button>
        <button className={c} {...hold(() => { t.boost = true; t.throttle = 1; }, () => { t.boost = false; t.throttle = 0; })}>Boost</button>
        <button className={c} {...hold(() => (t.throttle = 1), () => (t.throttle = 0))}>Gas</button>
      </div>
    </>
  );
}
