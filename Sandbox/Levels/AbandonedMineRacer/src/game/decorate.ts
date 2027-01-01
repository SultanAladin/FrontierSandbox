// Seeded dressing: structure, clutter, lamps and the scripted hazard list for one block of the mine.
import * as THREE from 'three';
import { clamp, hash2, lerp, Rng, smooth } from './rng';
import { BRICK, CAVE, CRYSTAL, FLOODED, LAVA, NEST, PIT, ROOTS, SALT, THEMES, TIMBER, YARD } from './themes';
import { edgeAt, type Block, type Chamber, type Edge, type Track } from './track';

export interface Item {
  type: string; m: THREE.Matrix4; color?: THREE.Color;
  /** >0: loose, physical, mass in kg */
  mass: number;
  /** >0: solid to vehicles, radius */
  solid: number;
  edge: number; s: number; lat: number;
  role: '' | 'post' | 'cap' | 'brace' | 'deck' | 'truss' | 'support' | 'boom' | 'repair' | 'plank' | 'web' | 'egg';
  frame: number;
}
export interface Lamp { x: number; y: number; z: number; c: [number, number, number]; I: number; R: number; flick: number; ph: number; kind: string; red: boolean; fragile: boolean; item?: Item; edge: number; s: number }
export type HazKind = 'rockfall' | 'support' | 'boom' | 'close' | 'bridgefall' | 'oncoming' | 'crossing' | 'slow' | 'train' | 'steam' | 'leak' | 'roots' | 'mud' | 'water' | 'spike' | 'spider' | 'swarm' | 'escape' | 'unseal' | 'buckets' | 'power' | 'repair' | 'grit';
export interface Hazard { id: string; kind: HazKind; edge: number; s: number; lat: number; side: number; a: number; b: number; lit: boolean; done: boolean; target?: number; chamber?: Chamber }
export interface Shaft { x: number; y: number; z: number; r: number; h: number; c: [number, number, number] }
export interface Liquid { kind: 'water' | 'lava'; pts?: { x: number; y: number; z: number; rx: number; rz: number; w: number }[]; disc?: { x: number; y: number; z: number; r: number } }
export interface Deco { items: Item[]; lamps: Lamp[]; hazards: Hazard[]; shafts: Shaft[]; liquids: Liquid[] }

const UP = new THREE.Vector3(0, 1, 0);
const q0 = new THREE.Quaternion(), e0 = new THREE.Euler();

export type Probe = (x: number, y: number, z: number, dir: 1 | -1, max: number) => number;

export function decorate(t: Track, b: Block, seed: number, probe: Probe): Deco {
  const out: Deco = { items: [], lamps: [], hazards: [], shafts: [], liquids: [] };
  const r = new Rng(hash2(seed, b.index * 7 + 13));
  let frameId = b.index * 1000 + 1, hid = 0;
  let E: Edge = t.edges.get(b.first)!;

  const P = (s: number, lat: number, v: number): THREE.Vector3 => {
    const a = edgeAt(E, s);
    return new THREE.Vector3(a.x - Math.cos(a.h) * lat, a.y + v, a.z + Math.sin(a.h) * lat);
  };
  const push = (type: string, m: THREE.Matrix4, o: Partial<Item> = {}): Item => {
    const it: Item = { type, m, mass: 0, solid: 0, edge: E.id, s: -1, lat: 0, role: '', frame: 0, ...o };
    out.items.push(it);
    return it;
  };
  const put = (type: string, p: THREE.Vector3, yaw = 0, s: number | [number, number, number] = 1, o: Partial<Item> = {}, rx = 0, rz = 0) => {
    q0.setFromEuler(e0.set(rx, yaw, rz, 'YXZ'));
    const sc = typeof s === 'number' ? new THREE.Vector3(s, s, s) : new THREE.Vector3(...s);
    return push(type, new THREE.Matrix4().compose(p, q0, sc), o);
  };
  /** unit-length prop (y axis) stretched between two points */
  const span = (type: string, a: THREE.Vector3, c: THREE.Vector3, w: number, d = w, o: Partial<Item> = {}, yaw?: number) => {
    const dir = c.clone().sub(a), L = dir.length();
    dir.divideScalar(L || 1);
    const q = new THREE.Quaternion();
    if (yaw !== undefined) {
      // keep the cross-section square to the tunnel
      const side = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
      const z = new THREE.Vector3().crossVectors(side, dir);
      if (z.lengthSq() < 0.01) z.set(Math.sin(yaw), 0, Math.cos(yaw)); z.normalize();
      const x = new THREE.Vector3().crossVectors(dir, z);
      q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, dir, z));
    } else q.setFromUnitVectors(UP, dir);
    return push(type, new THREE.Matrix4().compose(a.clone().add(c).multiplyScalar(0.5), q, new THREE.Vector3(w, L, d)), o);
  };
  const haz = (kind: HazKind, s: number, o: Partial<Hazard> = {}) => { out.hazards.push({ id: `${b.index}.${hid++}`, kind, edge: E.id, s, lat: 0, side: r.sign(), a: 0, b: 0, lit: true, done: false, ...o }); };
  const ceilAt = (a: { hw: number; ht: number }, arch: number, lat: number) => { const hs = a.ht * (1 - arch); return hs + (a.ht - hs) * Math.sqrt(Math.max(0, 1 - (lat / a.hw) ** 2)); };

  const lamp = (p: THREE.Vector3, kind: string, c: [number, number, number], I: number, s: number, o: Partial<Lamp> = {}, yaw = 0) => {
    const red = o.red ?? false;
    const col = red ? ([1, 0.12, 0.05] as [number, number, number]) : c;
    const it = put(kind === 'none' ? 'cage' : red ? 'beacon' : kind, p, yaw, 1, { s }, 0, kind === 'beacon' && !red ? Math.PI : 0);
    it.color = new THREE.Color(...col);
    out.lamps.push({ x: p.x, y: p.y, z: p.z, c: col, I, R: 17 * Math.sqrt(I), flick: r.chance(0.22) ? r.range(0.3, 1) : 0, ph: r.range(0, 100), kind, red, fragile: r.chance(0.3), item: it, edge: E.id, s, ...o });
  };

  // ------------------------------------------------------------------ one tunnel edge
  const dressEdge = () => {
    const main = E.kind !== 'adit';
    const th = E.theme, T = THEMES[th];
    const len = E.len;
    const ch = b.chambers[0];
    const inRoom = (s: number) => {
      if (!ch) return false;
      const a = edgeAt(E, s), dx = a.x - ch.x, dz = a.z - ch.z;
      const u = -dx * Math.cos(ch.h) + dz * Math.sin(ch.h), w = dx * Math.sin(ch.h) + dz * Math.cos(ch.h);
      return (u * u) / (ch.sx * ch.sx) + (w * w) / (ch.sz * ch.sz) < 1.0;
    };
    const thAt = (s: number) => { const S = E.S[edgeAt(E, s).i]; return S.mix > 0.5 ? S.thB : S.thA; };

    // support sets
    let s = main ? r.range(2, 6) : 3;
    while (s < len - 1) {
      const k = thAt(s), a = edgeAt(E, s), S = E.S[a.i];
      const gap = k === TIMBER ? 5.4 : k === YARD ? 10 : k === BRICK ? 9 : k === FLOODED ? 8.5 : k === ROOTS ? 13 : k === LAVA ? 15 : k === SALT ? 18 : 22;
      if (!S.sup && !inRoom(s) && a.ht < 9.6 && !(k === CAVE && r.chance(0.5)) && k !== CRYSTAL && k !== PIT && k !== NEST) {
        const id = frameId++, hw = a.hw - 0.12, H = Math.min(a.ht * 0.86, ceilAt(a, S.arch, a.hw * 0.86) + 0.2);
        if (k === BRICK || k === YARD || k === LAVA) {
          for (const q of [-1, 1]) span('steel', P(s, q * hw, -0.3), P(s, q * hw, H), 0.3, 0.3, { s, lat: q * hw, role: 'post', frame: id }, a.h);
          span('steel', P(s, -hw - 0.2, H + 0.1), P(s, hw + 0.2, H + 0.1), 0.3, 0.3, { s, role: 'cap', frame: id }, a.h);
          for (const q of [-1, 1]) span('steel', P(s, q * hw, H - 1.1), P(s, q * (hw - 1.1), H), 0.16, 0.16, { s, role: 'brace', frame: id }, a.h);
        } else {
          const w = r.range(0.3, 0.42), lean = () => r.range(-0.14, 0.14);
          const gone = r.chance(0.06) ? r.sign() : 0;
          for (const q of [-1, 1]) if (q !== gone) span('beam', P(s + lean(), q * (hw + lean()), -0.3), P(s + lean(), q * (hw - 0.14), H), w, w, { s, lat: q * hw, role: 'post', frame: id }, a.h);
          span('beam', P(s, -hw - 0.35, H + 0.14 + lean()), P(s, hw + 0.35, H + 0.14 + lean()), w * 1.1, w, { s, role: 'cap', frame: id }, a.h);
          if (r.chance(0.5)) for (const q of [-1, 1]) if (q !== gone) span('beam', P(s, q * hw, H - 1.2), P(s, q * (hw - 1.2), H + 0.02), w * 0.6, w * 0.6, { s, role: 'brace', frame: id }, a.h);
          if (k === TIMBER) { // lagging boards behind the posts and overhead
            const s2 = Math.min(len, s + gap);
            for (const q of [-1, 1]) for (let i = 0; i < 3; i++) if (r.chance(0.62)) { const v = 0.7 + i * r.range(1, 1.35); if (v < H - 0.4) span('beam', P(s, q * (hw + 0.24), v), P(s2, q * (edgeAt(E, s2).hw + 0.1), v + r.range(-0.15, 0.15)), 0.05, r.range(0.22, 0.34), { s, role: 'plank', frame: id }); }
            for (let i = 0; i < 3; i++) if (r.chance(0.6)) { const l = r.range(-0.8, 0.8) * hw; span('beam', P(s, l, H + 0.34), P(s2, l + r.range(-0.3, 0.3), H + 0.34), 0.3, 0.05, { s, role: 'plank', frame: id }); }
          }
        }
      }
      s += gap * r.range(0.85, 1.15);
    }

    // track
    if (E.rails) {
      const lanes = E.rails === 2 ? [-3.1, 3.1] : [0];
      for (const l of lanes) for (let i = 0; i < len; i += 2) {
        const S = E.S[edgeAt(E, i).i];
        const e = Math.min(len, i + 2), h = S.h;
        for (const q of [-0.5, 0.5]) span('rail', P(i, l + q, 0.13), P(e, l + q, 0.13), 0.13, 0.16, { s: i }, h);
        if (!S.sup) for (const o of [0.3, 1.3]) { const a = edgeAt(E, i + o); put('sleeper', P(i + o, l, 0.01), a.h + r.range(-0.05, 0.05), [1.9, 0.14, 0.25]); }
      }
    }

    // services: pipe runs, cables
    const pipeSide = b.index % 2 ? 1 : -1;
    const wantPipes = main && (th === BRICK || th === YARD || th === LAVA || th === FLOODED || (th === TIMBER && r.chance(0.55)));
    if (wantPipes) {
      const n = th === BRICK ? 3 : 2;
      for (let i = 2; i < len - 4; i += 4) {
        if (inRoom(i) || inRoom(i + 4)) continue;
        for (let k = 0; k < n; k++) {
          const a = edgeAt(E, i), c = edgeAt(E, i + 4), v = 2.5 + k * 0.42, rr = k === 1 ? 0.24 : 0.17;
          if (v > a.ht * 0.7) continue;
          span(k === 1 ? 'coolpipe' : 'pipe', P(i, pipeSide * (a.hw - 0.42), v), P(i + 4, pipeSide * (c.hw - 0.42), v), rr);
          if (i % 12 === 2) { const f = span('flange', P(i, pipeSide * (a.hw - 0.42), v), P(i + 0.3, pipeSide * (a.hw - 0.42), v), rr); f.m.scale(new THREE.Vector3(1, 1 / 0.3, 1)); }
        }
        if (r.chance(0.07)) { const a = edgeAt(E, i); put('valve', P(i, pipeSide * (a.hw - 0.42), 2.92), a.h + (pipeSide > 0 ? 1.57 : -1.57)); }
      }
      if (r.chance(0.6)) { const q = r.range(0.2, 0.8) * len, a = edgeAt(E, q); if (!inRoom(q)) put('sCool', P(q, pipeSide * (a.hw - 0.16), 1.9), a.h + Math.PI + pipeSide * 1.25); }
    }

    // lamps with a sagging feed cable
    if (T.lampKind !== 'none' && main) {
      let side = r.sign(), last: THREE.Vector3 | null = null;
      for (let q = r.range(5, 10); q < len - 3; q += T.lampGap * r.range(0.8, 1.2)) {
        if (inRoom(q)) { last = null; continue; }
        const a = edgeAt(E, q), S = E.S[a.i], k = thAt(q), LT = THEMES[k];
        if (LT.lampKind === 'none') continue;
        const red = E.risk >= 2 ? r.chance(0.4) : false;
        let p: THREE.Vector3;
        if (LT.lampKind === 'tube') p = P(q, 0, a.ht - 0.62);
        else if (LT.lampKind === 'bulb') { p = P(q, side * a.hw * 0.42, Math.min(a.ht - 1.6, 5)); span('pipe', p.clone().add(new THREE.Vector3(0, 0.5, 0)), p.clone().add(new THREE.Vector3(0, 3.4, 0)), 0.03); }
        else if (LT.lampKind === 'lantern') { p = P(q, side * (a.hw - 1), 3.1); span('beam', P(q, side * (a.hw - 0.9), 3.5), P(q, side * (a.hw + 1.8), 3.7), 0.1); span('beam', P(q, side * (a.hw - 0.2), -0.2), P(q, side * (a.hw - 0.1), 3.8), 0.16); }
        else p = P(q, side * (a.hw - 0.5), 3.5);
        lamp(p, LT.lampKind, LT.lamp, LT.lampI, q, { red }, a.h);
        void S;
        if (last && last.distanceTo(p) < 32) { const mid = last.clone().add(p).multiplyScalar(0.5); mid.y -= 0.5; mid.y += 0.9; const A = last.clone(), B = p.clone(); A.y += 0.7; B.y += 0.7; span('pipe', A, mid, 0.035); span('pipe', mid, B, 0.035); }
        last = p;
        if (LT.lampKind !== 'tube') side = -side;
      }
    }

    // wall-side clutter, suited to the environment
    const table: Record<number, string[]> = {
      [TIMBER]: ['crate', 'barrel', 'pick', 'shovel', 'ore', 'rubble', 'ladder', 'spool', 'helmet', 'rubble', 'chain', 'web', 'cart', 'rockA'],
      [CAVE]: ['stalag', 'stalag', 'rubble', 'rockA', 'rockB', 'stalac', 'stalac', 'helmet', 'rubble', 'crate', 'web'],
      [SALT]: ['ore', 'crate', 'pick', 'rubble', 'notice', 'barrel', 'stalac', 'shovel', 'chain'],
      [YARD]: ['barrel', 'crate', 'cart', 'signal', 'spool', 'buffer', 'rubble', 'cartOre', 'generator', 'chain'],
      [BRICK]: ['barrel', 'fan', 'generator', 'crate', 'valve', 'tank', 'spool', 'chain', 'notice', 'barrel'],
      [CRYSTAL]: ['crystal', 'crystal', 'crystal', 'rubble', 'stalac', 'rockB', 'drill', 'crystal'],
      [ROOTS]: ['fern', 'fern', 'vine', 'vine', 'mushroom', 'root0', 'rubble', 'crate', 'fern', 'web', 'mushroom'],
      [FLOODED]: ['barrel', 'rubble', 'crate', 'stalac', 'chain', 'rockC', 'tank', 'ladder'],
      [LAVA]: ['rockC', 'rubble', 'vent', 'barrel', 'chain', 'rockA', 'sHeat', 'drill'],
      [NEST]: ['web', 'web', 'egg', 'cocoon', 'bone', 'strand', 'rubble', 'web'],
      [PIT]: ['fern', 'rockA', 'rubble', 'crate', 'scaffold', 'cart'],
    };
    if (main) for (let q = r.range(3, 8); q < len - 4; q += r.range(3.5, 9.5)) {
      if (inRoom(q)) continue;
      const a = edgeAt(E, q), S = E.S[a.i];
      if (S.sup || a.hw < 4.2) continue;
      dress(r.pick(table[thAt(q)]), q, r.sign(), a, S.arch);
    }
  };

  const dress = (kind: string, q: number, side: number, a: ReturnType<typeof edgeAt>, arch: number) => {
    const w = a.hw - 0.75, yaw = a.h + r.range(-0.4, 0.4), p = P(q, side * w, 0);
    const face = a.h + Math.PI + side * 1.2;
    switch (kind) {
      case 'crate': { const n = r.int(1, 3); for (let i = 0; i < n; i++) { const sc = r.range(0.7, 1); put('crate', P(q + (i === 2 ? 0.4 : i * 1.05), side * (w + 0.15), (i === 2 ? 1.4 : 0.48) * sc), yaw + i * 0.2, sc, { mass: 24, s: q, lat: side * w }); } break; }
      case 'barrel': for (let i = 0; i < r.int(1, 3); i++) put('barrel', P(q + i * 0.95, side * (w + 0.1 * i), 0.58), yaw, 1, { mass: 30, s: q, lat: side * w }); break;
      case 'pick': put('pick', P(q, side * (w + 0.4), 0.02), a.h + side * 1.57, 1, {}, 0, 0.25 * side); break;
      case 'shovel': put('shovel', P(q, side * (w + 0.35), 0), face, 1, {}, -0.2); break;
      case 'helmet': put('helmet', P(q, side * (w - 0.1), 0.02), yaw, 1, { mass: 2 }); break;
      case 'ladder': put('ladder', P(q, side * (a.hw - 0.3), 0), a.h + side * 1.57, 1, {}, -0.12 * 1); break;
      case 'ore': put('ore', P(q, side * (w + 0.4), -0.05), yaw, r.range(0.6, 0.95)); break;
      case 'rubble': put('rubble', P(q, side * r.range(w - 0.9, w + 0.4), 0), yaw, r.range(0.7, 1.4)); break;
      case 'rockA': case 'rockB': case 'rockC': put(kind, P(q, side * (w + 0.5), 0.2), yaw * 3, r.range(0.4, 0.8)); break;
      case 'spool': put('spool', p, yaw, 1, { mass: 34 }); break;
      case 'chain': { const v = ceilAt(a, arch, w * 0.8); put('chain', P(q, side * w * 0.8, v + 0.4), yaw, 1); break; }
      case 'cart': case 'cartOre': if (a.hw > 5.2) put(kind, P(q, side * (w - 0.35), kind === 'cart' ? 0.1 : 0), a.h + r.range(-0.25, 0.25), 0.92, { solid: 1.15, s: q, lat: side * w, mass: 0 }, 0, r.chance(0.3) ? 0.1 : 0); break;
      case 'signal': put('signal', P(q, side * (w + 0.25), 0), a.h + Math.PI, 1); break;
      case 'buffer': break;
      case 'generator': if (a.hw > 5.6) put('generator', P(q, side * (w - 0.1), 0), a.h, 0.9, { solid: 1.2, s: q, lat: side * w }); break;
      case 'tank': if (a.hw > 5.4) put('tank', P(q, side * (w + 0.25), 0), yaw, 0.8, { solid: 0.9, s: q, lat: side * w }); break;
      case 'fan': { const v = Math.min(4.6, a.ht * 0.66), pp = P(q, side * (a.hw - 0.3), v); put('fan', pp, a.h + Math.PI + side * 1.57 + Math.PI, 0.85); put('blades', pp, a.h + side * 1.57, 0.85, { role: '' }); break; }
      case 'valve': put('valve', P(q, side * (a.hw - 0.2), 1.3), a.h + side * 1.57, 1.1); break;
      case 'notice': put('sNotice', P(q, side * (a.hw - 0.12), 2), a.h + Math.PI + side * 1.35); break;
      case 'stalag': { const h = r.range(0.7, 2.6); put('stalactite', P(q, side * (w + 0.45), h * 0.96), yaw, [r.range(0.4, 0.9), h, r.range(0.4, 0.9)], {}, Math.PI); break; }
      case 'stalac': for (let i = 0; i < 3; i++) { const l = r.range(-0.8, 0.8) * a.hw, v = ceilAt(a, arch, l), h = r.range(0.7, 2.2); if (v - h > 3.6) put('stalactite', P(q + i, l, v + 0.9), yaw, [h * 0.3, h + 1.2, h * 0.3]); } break;
      case 'drill': put('drill', P(q, side * (w + 0.1), 0), face, 1.1, { mass: 30 }); break;
      case 'crystal': put('crystal', P(q, side * (w + 0.7), -0.1), yaw * 3, r.range(0.55, 1.15), {}, 0, side * -0.25); if (r.chance(0.4)) put('crystal', P(q + 2, side * a.hw * 0.7, ceilAt(a, arch, a.hw * 0.7) + 1.4), yaw, r.range(0.6, 1), {}, Math.PI); break;
      case 'fern': for (let i = 0; i < r.int(1, 3); i++) put('fern', P(q + i * 0.8, side * (w + r.range(-0.2, 0.5)), 0), yaw * 5 + i, r.range(0.7, 1.4)); break;
      case 'vine': { const l = r.range(-0.75, 0.75) * a.hw; put('vine', P(q, l, ceilAt(a, arch, l) + 0.9), yaw * 4, r.range(0.7, 1)); break; }
      case 'mushroom': put('mushroom', P(q, side * (w + 0.3), 0), yaw, r.range(0.8, 1.7)); break;
      case 'root0': put('root', P(q, side * (a.hw - 0.2), -0.1), a.h + (r.chance(0.5) ? 1.57 : -1.57), r.range(0.45, 0.8)); break;
      case 'vent': put('vent', P(q, side * w, 0), yaw); break;
      case 'web': { const v = ceilAt(a, arch, a.hw * 0.75), sc = r.range(2.2, 4.2); put('web', P(q, side * (a.hw - 1.0), v - 0.9), a.h + side * 0.55, [sc, sc, 1], { role: 'web' }, 0, r.range(0, 6)); break; }
      case 'egg': put('egg', P(q, side * (w + 0.2), 0), yaw * 3, r.range(0.7, 1.3), { role: 'egg' }); break;
      case 'bone': put('bone', P(q, side * r.range(0.5, 1) * w, 0), yaw * 4); break;
      case 'cocoon': { const l = side * a.hw * r.range(0.3, 0.7); put('cocoon', P(q, l, ceilAt(a, arch, l) + 0.1), yaw, r.range(0.6, 1)); break; }
      case 'strand': for (let i = 0; i < 4; i++) { const A = P(q + r.range(-3, 3), -a.hw, r.range(2.5, 5)), B = P(q + r.range(-3, 3), a.hw, r.range(4.5, 7)); span('strand', A, B, 0.03); } break;
      case 'sHeat': put('sHeat', P(q, side * (a.hw - 0.3), 2.2), a.h + Math.PI + side * 0.5); break;
      case 'scaffold': put('scaffold', P(q, side * (w + 0.7), 0), yaw, 0.9, { solid: 1.2, s: q, lat: side * w }); break;
    }
  };

  // ------------------------------------------------------------------ bridges
  const dressBridge = () => {
    const n = E.S.length;
    let i0 = -1, i1 = -1;
    for (let i = 0; i < n; i++) if (E.S[i].sup) { if (i0 < 0) i0 = i; i1 = i; }
    if (i0 < 0) return;
    i0 = Math.max(0, i0 - 1); i1 = Math.min(n - 1, i1 + 1);
    const sA = E.S[i0].s, sB = E.S[i1].s, kind = E.bridge ?? 'trestle';
    const span0 = sB - sA;
    const wood = kind !== 'steel';
    for (let s = sA; s < sB; s += 0.52) {
      const a = edgeAt(E, s);
      if (kind !== 'steel' && !E.safe && r.chance(0.07)) continue;
      const p = P(s, wood ? r.range(-0.1, 0.1) : 0, -0.09), pitch = -Math.atan(a.slope);
      put(wood ? 'beam' : 'steel', p, a.h + (wood ? r.range(-0.03, 0.03) : 0), [a.hw * 2 + 0.5, 0.14, 0.46], { s, role: 'deck' }, pitch);
    }
    for (let s = sA; s < sB - 0.1; s += 4) {
      const e = Math.min(sB, s + 4), a = edgeAt(E, s), hw = a.hw + 0.15;
      const o: Partial<Item> = { s, role: 'truss' };
      for (const l of [-0.7, 0, 0.7]) span(wood ? 'beam' : 'steel', P(s, l * hw, -0.42), P(e, l * hw, -0.42), 0.3, 0.5, o, a.h);
      if (kind === 'steel') {
        for (const q of [-1, 1]) {
          span('steel', P(s, q * hw, 0.1), P(e, q * hw, 0.1), 0.24, 0.3, o, a.h); span('steel', P(s, q * hw, 2.9), P(e, q * hw, 2.9), 0.24, 0.3, o, a.h);
          span('steel', P(s, q * hw, 0), P(s, q * hw, 2.9), 0.2, 0.2, o, a.h); span('steel', P(s, q * hw, 0.1), P(e, q * hw, 2.9), 0.15, 0.15, o, a.h);
        }
      } else if (kind === 'trestle') {
        for (const q of [-1, 1]) { span('beam', P(s, q * hw, -0.1), P(s, q * hw, 1.15), 0.2, 0.2, o, a.h); span('beam', P(s, q * hw, 1.05), P(e, q * hw, 1.05), 0.14, 0.2, o, a.h); span('beam', P(s, q * hw, 0.5), P(e, q * hw, 0.5), 0.07, 0.2, o, a.h); }
      }
    }
    if (kind !== 'suspended') {
      for (let s = sA + 5; s < sB - 3; s += 9.5) {
        const a = edgeAt(E, s), top = P(s, 0, -0.7), g = probe(top.x, top.y, top.z, -1, 44);
        const H = Math.max(1.5, top.y - g + 0.6), hw = a.hw * 0.8, ty = wood ? 'beam' : 'steel', w = wood ? 0.38 : 0.34;
        const at = (l: number, v: number) => P(s, l * (1 + v * 0.02), -0.7 - v);
        for (const q of [-1, -0.33, 0.33, 1]) span(ty, at(q * hw, 0), at(q * (hw + H * 0.14), H), w, w, { s, role: 'truss' }, a.h);
        for (let v = 0; v < H - 2; v += 6.5) {
          const v2 = Math.min(H, v + 6.5), wa = hw + v * 0.14, wb = hw + v2 * 0.14;
          span(ty, at(-wb, v2), at(wb, v2), w * 0.7, w * 0.7, { s, role: 'truss' }, a.h);
          span(ty, at(-wa, v), at(wb, v2), w * 0.5, w * 0.5, { s, role: 'truss' }, a.h); span(ty, at(wa, v), at(-wb, v2), w * 0.5, w * 0.5, { s, role: 'truss' }, a.h);
        }
      }
    } else {
      const sag = (u: number) => 1.5 + 5.2 * (2 * u - 1) ** 2;
      for (const q of [-1, 1]) {
        let prev: THREE.Vector3 | null = null;
        for (let k = 0; k <= 20; k++) {
          const u = k / 20, s = lerp(sA, sB, u), a = edgeAt(E, s), p = P(s, q * (a.hw + 0.35), sag(u));
          if (prev) span('pipe', prev, p, 0.11, 0.11, { s, role: 'truss' });
          if (k > 0 && k < 20) span('pipe', P(s, q * (a.hw + 0.25), -0.1), p, 0.045, 0.045, { s, role: 'truss' });
          prev = p;
        }
        for (const s of [sA, sB]) { const a = edgeAt(E, s), p = P(s, q * (a.hw + 0.35), 0), g = probe(p.x, p.y + 0.5, p.z, -1, 30); span('beam', new THREE.Vector3(p.x, Math.max(g - 0.5, p.y - 30), p.z), p.clone().add(new THREE.Vector3(0, 7.2, 0)), 0.5); }
        for (let s = sA; s < sB - 1; s += 4) { const a = edgeAt(E, s); span('pipe', P(s, q * (a.hw + 0.25), 1.1), P(Math.min(sB, s + 4), q * (edgeAt(E, Math.min(sB, s + 4)).hw + 0.25), 1.1), 0.05, 0.05, { s, role: 'truss' }); }
      }
      for (const s of [sA, sB]) { const a = edgeAt(E, s); span('beam', P(s, -a.hw - 0.6, 7), P(s, a.hw + 0.6, 7), 0.42, 0.42, {}, a.h); }
    }
    for (let s = sA + 6; s < sB; s += 20) { const a = edgeAt(E, s), q = Math.round(s / 20) % 2 ? 1 : -1, red = E.bridgeFalls; const p = P(s, q * (a.hw + 0.35), 2.9); span('beam', P(s, q * (a.hw + 0.35), 0), P(s, q * (a.hw + 0.35), 3.2), 0.13); lamp(p, 'cage', [1, 0.78, 0.5], 1.3, s, { red }); }
    if (E.bridgeFalls) { const a = edgeAt(E, sA - 3); for (const q of [-1, 1]) put('sBridge', P(sA - 3, q * (a.hw + 0.1), 1.9), a.h + Math.PI + q * 0.2, 1.1); haz('bridgefall', sA, { a: sA, b: sB }); }
    void span0;
  };

  // ------------------------------------------------------------------ chambers
  const dressRoom = (c: Chamber) => {
    const th = c.theme, T = THEMES[th];
    const lanes = b.edges.map((i) => t.edges.get(i)!).filter((e) => e.kind !== 'adit');
    const loc = (u: number, w: number, y = c.y) => new THREE.Vector3(c.x - Math.cos(c.h) * u + Math.sin(c.h) * w, y, c.z + Math.sin(c.h) * u + Math.cos(c.h) * w);
    const roadD = (p: THREE.Vector3) => { let d = 1e9; for (const e of lanes) for (let i = 0; i < e.S.length; i += 2) { const q = e.S[i]; d = Math.min(d, Math.hypot(q.x - p.x, q.z - p.z) - q.hw); } return d; };
    const spot = (min: number, k = 0.86): THREE.Vector3 | null => {
      for (let i = 0; i < 14; i++) {
        const a = r.range(0, 6.283), q = Math.sqrt(r.next()) * k, p = loc(Math.cos(a) * q * c.sx, Math.sin(a) * q * c.sz);
        if (roadD(p) < min || c.pils.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < o.rb + min * 0.6)) continue;
        const g = probe(p.x, c.y + 3, p.z, -1, c.drop + 8);
        if (g < c.y - c.drop - 3 || g > c.y + 2.9) continue;
        p.y = g;
        return p;
      }
      return null;
    };
    E = lanes[1] ?? lanes[0];
    const scale = (c.sx * c.sz) / 1600;
    const many = (n: number, min: number, f: (p: THREE.Vector3) => void) => { for (let i = 0; i < n * clamp(scale, 0.7, 2.2); i++) { const p = spot(min); if (p) f(p); } };

    // light: high lamps reveal the volume, path lamps mark the road
    if (th !== PIT) {
      const nHigh = clamp(Math.round(scale * 2.2), 2, 5);
      for (let i = 0; i < nHigh; i++) {
        const p = loc(r.range(-0.45, 0.45) * c.sx, (i / Math.max(1, nHigh - 1) - 0.5) * c.sz * 1.1), top = probe(p.x, c.y + 4, p.z, 1, 70), y = Math.min(c.y + 15, top - 2.5);
        if (y < c.y + 4) continue;
        p.y = y;
        lamp(p, th === SALT ? 'lantern' : T.lampKind === 'none' ? 'cage' : T.lampKind === 'tube' ? 'cage' : T.lampKind, T.lamp, 5.5, -1, { R: 52, fragile: false });
        span('pipe', p.clone().add(new THREE.Vector3(0, 0.3, 0)), new THREE.Vector3(p.x, top + 2, p.z), 0.05);
        if (th === SALT) { for (let k = 0; k < 8; k++) { const a = k * 0.785, q = p.clone().add(new THREE.Vector3(Math.cos(a) * 1.7, 0.1, Math.sin(a) * 1.7)); const it = put('lantern', q); it.color = new THREE.Color(...T.lamp); span('beam', p, q.clone().add(new THREE.Vector3(0, 0.35, 0)), 0.07); } }
      }
      for (const e of lanes) {
        if (e.kind !== 'lane' || e.bridge) continue;
        E = e;
        for (let s = 14, k = r.int(0, 1); s < e.len - 8; s += 21, k++) { const a = edgeAt(e, s), q = k % 2 ? 1 : -1, p = P(s, q * (a.hw + 0.4), 3.5); if (probe(p.x, p.y, p.z, 1, 8) < p.y + 0.5) continue; span('beam', P(s, q * (a.hw + 0.4), -1), P(s, q * (a.hw + 0.4), 3.9), 0.15); lamp(p, T.lampKind === 'tube' || T.lampKind === 'none' ? 'cage' : T.lampKind, T.lamp, 1.5, s); }
      }
      E = lanes[1] ?? lanes[0];
      if ((th === CAVE || th === SALT || th === ROOTS || th === FLOODED || th === CRYSTAL || th === TIMBER) && c.sy > 20 && r.chance(0.7)) {
        const p = loc(r.range(-0.3, 0.3) * c.sx, r.range(-0.4, 0.4) * c.sz), top = probe(p.x, c.y + 6, p.z, 1, 80);
        out.shafts.push({ x: p.x, y: top + 1, z: p.z, r: r.range(2.4, 4.5), h: top - c.y + c.drop + 2, c: [0.72, 0.84, 1] });
        out.lamps.push({ x: p.x, y: c.y + 5, z: p.z, c: [0.55, 0.7, 0.9], I: 2.4, R: 32, flick: 0, ph: 0, kind: 'sky', red: false, fragile: false, edge: E.id, s: -1 });
      }
    }
    if (c.liquid !== 'none') out.liquids.push({ kind: c.liquid, disc: { x: c.x, y: c.deep ? c.level : c.y + 0.22, z: c.z, r: Math.max(c.sx, c.sz) * (c.type2 >= 0 ? 1.9 : 1.4) } });

    // marker posts wherever the road edge is a drop
    if (c.deep) for (const e of lanes) { E = e; for (let s = 3; s < e.len; s += 6.5) { const a = edgeAt(e, s); if (e.S[a.i].sup) continue; for (const q of [-1, 1]) { const p = P(s, q * (a.hw + 0.55), 0); if (probe(p.x - Math.cos(a.h) * q * 2.4, p.y + 1, p.z + Math.sin(a.h) * q * 2.4, -1, 9) > p.y - 3) continue; span('beam', P(s, q * (a.hw + 0.5), -0.4), P(s, q * (a.hw + 0.5), 0.8), 0.14); put('beacon', P(s, q * (a.hw + 0.5), 0.86), 0, 0.5).color = new THREE.Color(0.9, 0.42, 0.06); } } }
    E = lanes[1] ?? lanes[0];
    if (c.deep && th !== NEST) many(5, 2, (p) => put(r.pick(['rockA', 'rockB', 'rockC']), p, r.range(0, 6), r.range(0.8, 2.4)));
    if (th === TIMBER) { // square-set stope lattice up the walls
      for (const q of [-1, 1]) {
        const cell = 3.1, nz = r.int(3, 6), nh = clamp(Math.floor((c.sy * 0.7) / cell), 2, 6), w0 = r.range(-0.5, 0.1) * c.sz, u0 = q * c.sx * 0.62;
        const base = loc(u0, w0 + (nz * cell) / 2); if (roadD(base) < 4.5) continue;
        const gy = Math.max(c.y - c.drop, probe(base.x, c.y + 3, base.z, -1, c.drop + 6)) - 0.5;
        for (let i = 0; i <= nz; i++) for (let j = 0; j < nh; j++) for (const d of [0, 1]) {
          if (r.chance(0.08 + j * 0.05)) continue;
          const u = u0 + q * d * cell, w = w0 + i * cell, A = loc(u, w, gy + j * cell), B = loc(u, w, gy + (j + 1) * cell);
          if (roadD(A) < 2) continue;
          span('beam', A, B, 0.32, 0.32, {}, c.h);
          if (i < nz) span('beam', B, loc(u, w + cell, gy + (j + 1) * cell), 0.3, 0.3, {}, c.h);
          if (d === 0) span('beam', B, loc(u + q * cell, w, gy + (j + 1) * cell), 0.3, 0.3, {}, c.h);
          if (r.chance(0.25) && i < nz) span('beam', A, loc(u, w + cell, gy + (j + 1) * cell), 0.16, 0.16, {}, c.h);
        }
        put('ladder', loc(u0 - q * 0.2, w0 + 0.9, gy), c.h + q * 1.57, 1, {}, -0.1);
      }
      many(5, 2, (p) => put('ore', p, r.range(0, 6), r.range(0.8, 1.5))); many(5, 1.4, (p) => { p.y += 0.5; put('crate', p, r.range(0, 6), 1, { mass: 24 }); });
      many(1, 4, (p) => put('winch', p, r.range(0, 6), 1, { solid: 1.3 })); many(1, 4, (p) => put('elevator', p, r.range(0, 6), 1, { solid: 1.5 }));
    } else if (th === CAVE || th === FLOODED) {
      many(14, 1.5, (p) => { const h = r.range(1, 5); p.y += h * 0.94; put('stalactite', p, 0, [h * 0.3, h, h * 0.3], {}, Math.PI); });
      many(5, 1.5, (p) => put(r.pick(['rockA', 'rockB']), p, r.range(0, 6), r.range(0.6, 1.8)));
      if (th === FLOODED) { many(3, 2, (p) => put('tank', p, r.range(0, 6), 1, { solid: 1 })); many(4, 1.5, (p) => { p.y += 0.6; put('barrel', p, 0, 1, { mass: 30 }, 1.57); }); }
    } else if (th === SALT) {
      many(5, 2, (p) => put('ore', p, 0, r.range(1, 1.9))); many(3, 2, (p) => put('scaffold', p, r.range(0, 6), 1, { solid: 1.3 })); many(4, 1.5, (p) => { p.y += 0.5; put('crate', p, 1, 1, { mass: 24 }); });
      many(2, 3, (p) => put('winch', p, r.range(0, 6), 1, { solid: 1.3 }));
    } else if (th === YARD) {
      for (const u of [-0.72, -0.5, 0.5, 0.72]) {
        const wA = -c.sz * 0.66, wB = c.sz * 0.66; let clear = true;
        for (let w = wA; w < wB; w += 5) if (roadD(loc(u * c.sx, w)) < 1.6) clear = false;
        if (!clear) continue;
        for (let w = wA; w < wB; w += 4) { for (const q of [-0.5, 0.5]) span('rail', loc(u * c.sx + q, w, c.y + 0.2), loc(u * c.sx + q, w + 4, c.y + 0.2), 0.13, 0.16, {}, c.h); for (let o = 0; o < 4; o += 1.33) put('sleeper', loc(u * c.sx, w + o, c.y + 0.07), c.h, [1.9, 0.16, 0.25]); }
        for (let w = wA + 3; w < wB - 6; w += 2.95) if (r.chance(0.5)) put(r.chance(0.5) ? 'cart' : 'cartOre', loc(u * c.sx, w, c.y + 0.24), c.h, 1, { solid: 1.3 });
        put('buffer', loc(u * c.sx, wB + 0.3, c.y + 0.1), c.h + Math.PI);
      }
      many(5, 1.4, (p) => put('signal', p, c.h + Math.PI)); many(3, 2.5, (p) => put('generator', p, r.range(0, 6), 1, { solid: 1.4 })); many(5, 1.2, (p) => { p.y += 0.58; put('barrel', p, 0, 1, { mass: 30 }); });
    } else if (th === BRICK) {
      many(4, 2, (p) => put('tank', p, r.range(0, 6), r.range(1, 1.7), { solid: 1.4 })); many(3, 2.5, (p) => put('generator', p, r.range(0, 6), 1.2, { solid: 1.5 }));
      many(3, 2, (p) => put('scaffold', p, r.range(0, 6), 1, { solid: 1.3 })); many(7, 1.2, (p) => { p.y += 0.58; put('barrel', p, 0, 1, { mass: 30 }); });
      for (let k = 0; k < 7; k++) { const v = c.y + 4 + k * 0.7, u = (k % 2 ? 1 : -1) * c.sx * 0.86; span(k % 3 ? 'pipe' : 'coolpipe', loc(u, -c.sz * 1.14, v), loc(u, c.sz * 1.14, v), 0.5); }
      for (let w = -c.sz * 0.9; w < c.sz * 0.9; w += 8) { const H = probe(c.x, c.y + 4, c.z, 1, 60) - c.y; span('steel', loc(-c.sx, w, c.y + H * 0.72), loc(c.sx, w, c.y + H * 0.72), 0.5, 0.6, {}, c.h); }
      for (const q of [-1, 1]) { const p = loc(q * c.sx * 0.9, r.range(-0.4, 0.4) * c.sz, c.y + 5); put('fan', p, c.h + Math.PI + q * 1.57 + Math.PI, 1.5); put('blades', p, c.h + q * 1.57, 1.5); }
    } else if (th === CRYSTAL) {
      many(16, 1.6, (p) => put('crystal', p, r.range(0, 6), r.range(1, 2.6), {}, r.range(-0.3, 0.3), r.range(-0.3, 0.3)));
      for (let i = 0; i < 16; i++) { const p = loc(r.range(-0.8, 0.8) * c.sx, r.range(-0.8, 0.8) * c.sz), y = probe(p.x, c.y + 5, p.z, 1, 70); if (y < c.y + 8.5) continue; p.y = y + 0.5; put('crystal', p, r.range(0, 6), r.range(1.3, 2.7), {}, Math.PI + r.range(-0.4, 0.4)); }
      for (const e of lanes) { E = e; for (let s = 5; s < e.len; s += r.range(5, 10)) { const a = edgeAt(e, s), q = r.sign(); if (e.S[a.i].sup) continue; const p = P(s, q * (a.hw + r.range(1.8, 3)), 0), g = probe(p.x, p.y + 2, p.z, -1, 7); if (g < p.y - 3) continue; p.y = g - 0.2; put('crystal', p, r.range(0, 6), r.range(0.7, 1.5), {}, 0, q * -0.25); } }
      E = lanes[1] ?? lanes[0];
      for (let i = 0; i < 16; i++) { // Naica-style beams spanning the room, always well above the road
        const A = loc(r.range(-1, 1) * c.sx, r.range(-0.9, 0.9) * c.sz, c.y - c.drop + r.range(0, 6)), B = A.clone().add(new THREE.Vector3(r.range(-14, 14), r.range(6, 20), r.range(-14, 14)));
        let okk = true; for (let q = 0; q <= 1; q += 0.1) { const p = A.clone().lerp(B, q); if (p.y > c.y - 2 && p.y < c.y + 8.5 && roadD(p) < 2) okk = false; }
        if (okk) span('selenite', A, B, r.range(0.7, 1.7));
      }
    } else if (th === ROOTS) {
      many(16, 1, (p) => put('fern', p, r.range(0, 6), r.range(1, 2))); many(8, 1, (p) => put('mushroom', p, r.range(0, 6), r.range(1.5, 4)));
      many(6, 2, (p) => put('root', p, r.range(0, 6), r.range(1, 2.2)));
      for (let i = 0; i < 14; i++) { const p = loc(r.range(-0.8, 0.8) * c.sx, r.range(-0.8, 0.8) * c.sz), y = probe(p.x, c.y + 5, p.z, 1, 60); p.y = y + 0.6; put('vine', p, r.range(0, 6), r.range(1.2, 2.6)); }
      for (let i = 0; i < 4; i++) { const p = spot(3.5); if (p) { const y = probe(p.x, c.y + 4, p.z, 1, 60); span('beam', p, new THREE.Vector3(p.x + r.range(-3, 3), y + 1, p.z + r.range(-3, 3)), r.range(0.5, 1.1)); } }
    } else if (th === LAVA) {
      many(10, 1.6, (p) => put('rockC', p, r.range(0, 6), r.range(0.7, 2.4))); if (!c.deep) many(3, 2, (p) => put('vent', p));
    } else if (th === NEST) {
      many(12, 2, (p) => put('egg', p, r.range(0, 6), r.range(0.9, 2.6), { role: 'egg' })); many(6, 1.2, (p) => put('bone', p, r.range(0, 6)));
      for (let i = 0; i < 10; i++) { const p = loc(r.range(-0.75, 0.75) * c.sx, r.range(-0.8, 0.8) * c.sz), y = probe(p.x, c.y + 6, p.z, 1, 60); if (y < c.y + 9) continue; p.y = y - r.range(1, 6); put('cocoon', p, r.range(0, 6), r.range(1, 2.2)); }
      for (let i = 0; i < 22; i++) { const a = r.range(0, 6.28), A = loc(Math.cos(a) * c.sx, Math.sin(a) * c.sz, c.y + r.range(8, 22)), a2 = a + r.range(1.6, 4.4), B = loc(Math.cos(a2) * c.sx, Math.sin(a2) * c.sz, c.y + r.range(10, 26)); span('strand', A, B, r.range(0.04, 0.12)); }
      for (let i = 0; i < 9; i++) { const a = r.range(0, 6.28), p = loc(Math.cos(a) * c.sx * 0.86, Math.sin(a) * c.sz * 0.86, c.y + r.range(6, 15)), sc = r.range(7, 15); put('web', p, Math.atan2(c.x - p.x, c.z - p.z) + r.range(-0.5, 0.5), [sc, sc, 1], {}, 0, r.range(0, 6)); }
    } else if (th === PIT) {
      many(18, 1, (p) => put('fern', p, r.range(0, 6), r.range(1, 2.4))); many(4, 2, (p) => put('scaffold', p, r.range(0, 6), 1.2, { solid: 1.5 }));
      many(8, 1.6, (p) => put(r.pick(['rockA', 'rockB', 'rockC']), p, r.range(0, 6), r.range(0.8, 2.4))); many(4, 2, (p) => put('cartOre', p, r.range(0, 6), 1, { solid: 1.3 })); many(2, 3, (p) => put('winch', p, 0, 1.3, { solid: 1.6 }));
    }
    // overhead ropeway with ore buckets
    if ((th === SALT || th === YARD || th === BRICK || th === TIMBER || th === PIT) && c.sy > 15 && r.chance(0.75)) {
      const u = r.range(-0.3, 0.3) * c.sx, y = c.y + Math.min(c.sy * 0.55, 12.5);
      const A = loc(u - c.sx * 0.9, -c.sz * 0.5, y + 1), B = loc(u + c.sx * 0.9, c.sz * 0.5, y + 1);
      span('pipe', A, B, 0.09);
      out.hazards.push({ id: `${b.index}.${hid++}`, kind: 'buckets', edge: E.id, s: 0, lat: 0, side: 1, a: 0, b: 0, lit: true, done: false, chamber: { ...c, ou: A.x, ow: A.z, x: B.x, z: B.z, y } as Chamber });
    }
    if (c.type === 14 || r.chance(0.3)) { const p = spot(1.2); if (p) { p.y += 2; put('sNotice', p, r.range(0, 6)); } }
  };

  // ------------------------------------------------------------------ hazards along an edge
  const script = () => {
    const th = E.theme, hot = th === LAVA;
    if (b.kind === 'start') { haz('leak', E.len * 0.72, { side: 1 }); haz('support', E.len * 0.5, { side: -1 }); return; }
    const menu: [HazKind, number][] = [['rockfall', 3], ['support', 2], ['leak', hot ? 4 : 1.2], ['repair', 0.8], ['boom', 1.1], ['power', 0.7], ['grit', 1]];
    if (E.rails) menu.push(['oncoming', 3], ['slow', 1.6]);
    if (th === ROOTS) menu.push(['roots', 6]);
    if (th === CAVE || th === CRYSTAL) menu.push(['spike', 4], ['mud', 1.6]);
    if (th === FLOODED) menu.push(['water', 6], ['leak', 3], ['mud', 1]);
    if (hot) menu.push(['steam', 6]);
    if (th === BRICK) menu.push(['steam', 4]);
    if (th === TIMBER) menu.push(['mud', 1.4], ['support', 2]);
    if (th === NEST) menu.push(['swarm', 4]);
    const tot = menu.reduce((a, m) => a + m[1], 0);
    const gap = E.risk >= 2 ? 40 : E.risk === 1 ? 52 : 62;
    for (let s = b.lead === E.id || b.kind === 'chamber' ? 26 : 40; s < E.len - 26; s += gap * r.range(0.8, 1.35)) {
      const a = edgeAt(E, s);
      if (E.S[a.i].sup || Math.abs(a.slope) > 0.2) continue;
      if (a.hw < 4.3) continue;
      let q = r.next() * tot, k: HazKind = 'grit';
      for (const m of menu) { q -= m[1]; if (q <= 0) { k = m[0]; break; } }
      const side = r.sign();
      if (b.kind === 'train' && (k === 'oncoming' || k === 'slow' || k === 'rockfall')) continue;
      if (b.kind === 'escape' && k !== 'repair' && k !== 'leak') continue;
      if (k === 'oncoming') { if (s > 60) haz(k, s, { lit: r.chance(0.6), lat: E.rails === 2 ? side * 3.1 : 0, a: r.range(13, 20) }); }
      else if (k === 'slow') haz(k, s, { lat: E.rails === 2 ? side * 3.1 : 0, a: r.range(8, 13), lit: r.chance(0.7) });
      else if (k === 'mud' || k === 'water') haz(k, s, { a: s, b: Math.min(E.len - 12, s + r.range(20, 42)) });
      else if (k === 'roots') { haz(k, s, { side }); const w = edgeAt(E, s); put('root', P(s, side * (w.hw + 0.2), -0.15), w.h + side * 1.57 + Math.PI, [w.hw / 5 * 1.05, 1.35, 1.2], { s, lat: side * w.hw * 0.5 }); }
      else if (k === 'steam') haz(k, s, { lat: side * r.range(0.25, 0.6) * a.hw, a: r.range(2.6, 4), b: r.range(0, 4) });
      else haz(k, s, { side, lat: side * (a.hw - 1.1) });
    }
    // dress the scripted hazards with honest warnings
    for (const h of out.hazards) {
      if (h.edge !== E.id || h.s <= 0) continue;
      const a = edgeAt(E, h.s), q = h.side;
      if (h.kind === 'rockfall') { const p = P(Math.max(3, h.s - 16), -q * (a.hw - 0.35), 2); put('sRoof', p, a.h + Math.PI - q * 0.35); lamp(P(h.s - 5, q * (a.hw - 0.5), 3.4), 'beacon', [1, 0.1, 0.05], 1.1, h.s, { red: true, flick: 0.5 }); for (let i = 0; i < 3; i++) put('rubble', P(h.s + r.range(-4, 3), q * r.range(0.35, 0.9) * a.hw, 0), i, 1.3);
        // loosened blocks already hanging out of the roof
        for (let i = 0; i < 7; i++) { const l = q * r.range(0.05, 0.8) * a.hw, s = h.s + r.range(-4.5, 4.5); put(r.pick(['rockA', 'rockC']), P(s, l, ceilAt(a, E.S[a.i].arch, l) + 0.25), i, r.range(0.45, 0.85), { s, lat: l, role: 'plank', frame: 0 }); } }
      if (h.kind === 'support') {
        const id = frameId++;
        span('beam', P(h.s, q * (a.hw - 1.0), -0.2), P(h.s + 0.5, q * (a.hw - 0.8), a.ht * 0.84), 0.44, 0.44, { s: h.s, lat: q * (a.hw - 1), role: 'support', frame: id }, a.h);
        span('beam', P(h.s, q * (a.hw - 0.9), 1.3), P(h.s + 0.1, q * (a.hw - 0.9), 1.9), 0.5, 0.5, { s: h.s, role: 'support', frame: id }, a.h).color = new THREE.Color(3, 1.1, 0.15);
        const c = span('beam', P(h.s - 1.4, q * (a.hw - 2.6), a.ht * 0.86), P(h.s + 1.6, q * (a.hw + 0.5), a.ht * 0.86), 0.4, 0.4, { s: h.s, role: 'support', frame: id }); void c;
      }
      if (h.kind === 'boom') { for (let i = 0; i < 3; i++) put('dynamite', P(h.s + i * 0.9, q * (a.hw - 0.9), 0.02), a.h + 1.57, 1, { s: h.s, lat: q * (a.hw - 1), role: 'boom', frame: 0 }); put('sBlast', P(h.s - 1.6, q * (a.hw - 0.3), 2), a.h + Math.PI + q * 0.4); }
      if (h.kind === 'repair') put('repair', P(h.s, h.lat * 0.6, 0.05), a.h, 1, { s: h.s, lat: h.lat * 0.6, role: 'repair' });
      if (h.kind === 'steam') put('vent', P(h.s, h.lat, 0), 0, 1.1);
      if (h.kind === 'mud' || h.kind === 'water') {
        const pts: NonNullable<Liquid['pts']> = [];
        for (let s = h.a; s <= h.b; s += 2) { const c = edgeAt(E, s), e = smooth(0, 5, Math.min(s - h.a, h.b - s)); pts.push({ x: c.x, y: c.y + (h.kind === 'mud' ? 0.02 : 0.02 + 0.3 * e), z: c.z, rx: -Math.cos(c.h), rz: Math.sin(c.h), w: c.hw + 0.9 }); }
        if (h.kind === 'water') out.liquids.push({ kind: 'water', pts });
        else for (let s = h.a; s < h.b; s += 1.7) put('rockB', P(s, r.range(-0.9, 0.9) * a.hw, -0.16), s, [r.range(1, 2.1), 0.2, r.range(1, 2.1)], { }).color = new THREE.Color(0.3, 0.21, 0.13);
      }
    }
  };

  const P2 = (h: Hazard): [number, number, number] => { const e = t.edges.get(h.edge)!, a = edgeAt(e, h.s); return [a.x - Math.cos(a.h) * h.lat, a.y + 0.4, a.z + Math.sin(a.h) * h.lat]; };
  // ------------------------------------------------------------------ run everything
  for (const id of b.edges) {
    E = t.edges.get(id)!;
    dressEdge();
    dressBridge();
    if (E.kind === 'adit') {
      if (E.aditAt) { const at = E.aditAt; E = t.edges.get(at.edge)!; haz('crossing', at.s, { target: id, lit: r.chance(0.55), a: r.range(12, 17) }); const a = edgeAt(E, at.s); for (const q of [-1, 1]) put('signal', P(at.s - 6, q * (a.hw - 0.35), 0), a.h + Math.PI, 1, { s: at.s }); }
      continue;
    }
    if (!(b.chambers.length && E.kind === 'lane')) script();
  }
  for (const c of b.chambers) dressRoom(c);

  const route = b.edges.map((i) => t.edges.get(i)!).filter((e) => e.kind !== 'adit');
  const lead = t.edges.get(b.lead || b.first)!;
  const lanes = route.filter((e) => e.kind === 'lane' && e.from === lead.to);
  if (lanes.length > 1) {
    // direction boards on the nose between neighbouring lanes
    const ord = lanes.map((e) => ({ e, o: edgeAt(e, 34) })).map((q) => ({ ...q, u: -(q.o.x - lead.S[lead.S.length - 1].x) * Math.cos(lead.S[lead.S.length - 1].h) + (q.o.z - lead.S[lead.S.length - 1].z) * Math.sin(lead.S[lead.S.length - 1].h) })).sort((a, c) => a.u - c.u);
    if (!b.chambers.length) for (let i = 0; i + 1 < ord.length; i++) {
      const A = ord[i].e, B = ord[i + 1].e;
      for (let s = 12; s < Math.min(A.len, B.len) - 10; s += 2) {
        const p = edgeAt(A, s), q = edgeAt(B, s);
        if (Math.abs(p.y - q.y) > 5) break;
        if (Math.hypot(p.x - q.x, p.z - q.z) > p.hw + q.hw + 1.4) {
          const m = new THREE.Vector3((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2), y = lead.S[lead.S.length - 1].h, n = m.clone().add(new THREE.Vector3(-Math.sin(y) * 1.7, 0, -Math.cos(y) * 1.7));
          E = A;
          for (const k of [-0.9, 0.9]) span('beam', n.clone().add(new THREE.Vector3(Math.cos(y) * k, -0.3, -Math.sin(y) * k)), n.clone().add(new THREE.Vector3(Math.cos(y) * k, 2.7, -Math.sin(y) * k)), 0.16);
          put('sRight', n.clone().add(new THREE.Vector3(-Math.cos(y) * 0.92 - Math.sin(y) * 0.12, 1.9, Math.sin(y) * 0.92 - Math.cos(y) * 0.12)), y + Math.PI); put('sLeft', n.clone().add(new THREE.Vector3(Math.cos(y) * 0.92 - Math.sin(y) * 0.12, 1.9, -Math.sin(y) * 0.92 - Math.cos(y) * 0.12)), y + Math.PI);
          lamp(n.clone().add(new THREE.Vector3(0, 3, 0)), 'beacon', [1, 0.62, 0.15], 1.1, s);
          break;
        }
      }
    }
  }
  for (const e of route) {
    E = e;
    if (e.canClose) haz('close', 20, { target: e.id });
    if (e.sealed && e.plugs.length) { // powder stacked against the rockfall
      const s0 = e.S.find((q) => Math.hypot(q.x - e.plugs[0][0], q.z - e.plugs[0][2]) < 1)!.s;
      const sP = Math.max(4, s0 - e.plugs[0][3] - 1.4), a = edgeAt(e, sP);
      for (let i = -1; i <= 1; i++) put('dynamite', P(sP, i * 1.5, 0), a.h + i * 0.3, 1, { s: sP, lat: i * 1.5, role: 'boom' });
      put('sBlast', P(sP - 1.5, a.hw - 0.5, 2), a.h + Math.PI + 0.3); put('sNo', P(sP - 1.5, -a.hw + 0.5, 2), a.h + Math.PI - 0.3);
      haz('unseal', sP, { target: e.id, a: r.chance(0.3) ? 1 : 0 });
    }
  }
  E = route[0];
  if (b.kind === 'train') { const a = edgeAt(E, 40); haz('train', 52, { lat: r.sign() * 3.1, a: r.range(40, 46) }); for (const q of [-1, 1]) put('sTrain', P(36, q * (a.hw - 0.3), 2), a.h + Math.PI + q * 0.35); for (let s = 30; s < E.len - 20; s += 44) lamp(P(s, (s % 88 ? 1 : -1) * 6.5, 3.6), 'beacon', [1, 0.1, 0.05], 1, s, { red: true, flick: 0.4 }); }
  if (b.kind === 'escape') { haz('escape', 46, { a: 46, b: E.len - 26 }); for (let s = 30; s < E.len - 20; s += 26) { const a = edgeAt(E, s); lamp(P(s, (s % 52 ? 1 : -1) * (a.hw - 0.6), 3.5), 'beacon', [1, 0.1, 0.05], 1.2, s, { red: true, flick: 0.6 }); } const a = edgeAt(E, 22); put('sRoof', P(22, a.hw - 0.4, 2), a.h + Math.PI + 0.3); put('sNo', P(22, -a.hw + 0.4, 2), a.h + Math.PI - 0.3); }
  if (b.kind === 'nest' && b.chambers[0]) { const c = b.chambers[0], L = lanes[0] ?? route[1]; E = L; haz('spider', L.len * 0.5, { chamber: c }); for (const e of route) if (e.kind === 'lane') { E = e; haz('swarm', e.len * 0.28, { chamber: c }); haz('swarm', e.len * 0.7, { chamber: c }); } }
  // nothing may stand in another lane: where routes merge, drop any set, prop or post that intrudes on a neighbour
  const gone = new Set<number>();
  const keepTypes = new Set(['rail', 'sleeper', 'strand', 'web', 'stalactite', 'vine', 'pipe', 'coolpipe', 'flange']);
  const intrudes = (x: number, y: number, z: number, edge: number) => route.some((e) => e.id !== edge && e.S.some((q, i) => i % 1 === 0 && Math.hypot(q.x - x, q.z - z) < q.hw + 0.35 && y > q.y - 1.2 && y < q.y + 4.4));
  const foot = new THREE.Vector3();
  const low = (i: Item) => { const m = i.m.elements, hy = Math.hypot(m[4], m[5], m[6]); foot.set(m[12], m[13], m[14]); if (i.type === 'beam' || i.type === 'steel') { const k = (m[5] >= 0 ? -0.5 : 0.5); foot.set(m[12] + m[4] * k, m[13] + m[5] * k, m[14] + m[6] * k); } void hy; return foot; };
  const cut = new Set<Item>();
  if (route.length > 2) for (const i of out.items) {
    if (i.role === 'deck' || i.role === 'truss' || i.role === 'repair' || keepTypes.has(i.type)) continue;
    const q = low(i);
    if (i.s >= 0 || i.frame || i.solid || i.mass || i.edge) if (intrudes(q.x, Math.max(q.y, q.y + 0.4), q.z, i.edge) && !(i.role === 'boom' && t.edges.get(i.edge)?.sealed)) { cut.add(i); if (i.frame) gone.add(i.frame); }
  }
  if (cut.size) {
    out.items = out.items.filter((i) => !cut.has(i) && !(i.frame && gone.has(i.frame) && i.role !== 'support'));
    out.lamps = out.lamps.filter((l) => !l.item || !cut.has(l.item));
    out.hazards = out.hazards.filter((h) => h.kind !== 'boom' || !intrudes(...P2(h), h.edge));
  }
  void CRYSTAL;
  return out;
}
