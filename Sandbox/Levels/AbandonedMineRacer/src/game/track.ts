// Endless deterministic track graph. A base path is integrated from curvature/slope pieces (so it is always smooth and
// drivable); forks are lateral/vertical offset lanes over that base path (so they always rejoin); chambers are volumes around it.
import { clamp, hash2, lerp, Rng, smooth } from './rng';
import { BRICK, CAVE, CRYSTAL, FLOODED, LAVA, NEST, PIT, ROOTS, SALT, THEMES, TIMBER, YARD } from './themes';

export interface Sample {
  x: number; y: number; z: number; h: number; slope: number; hw: number; ht: number;
  sup: number; thA: number; thB: number; mix: number; arch: number; rough: number;
  s: number; dist: number; k: number;
}
export type BridgeKind = 'trestle' | 'steel' | 'suspended';
export interface Edge {
  id: number; block: number; from: number; to: number;
  S: Sample[]; len: number; theme: number;
  kind: 'main' | 'lane' | 'adit';
  rails: 0 | 1 | 2;
  risk: number;
  label: string;
  bridge: BridgeKind | null;
  /** sealed behind rock until something blasts it open */
  sealed: boolean;
  /** hazards may never fully block this one */
  safe: boolean;
  canClose: boolean;
  bridgeFalls: boolean;
  plugs: [number, number, number, number][];
  /** runtime */
  blocked: boolean;
  brokenFrom: number; brokenTo: number;
  aditAt?: { edge: number; s: number };
}
export interface Node { id: number; x: number; y: number; z: number; h: number; out: number[]; into: number[] }
export interface Chamber {
  id: number; block: number; type: number; type2: number; x: number; y: number; z: number; h: number;
  sx: number; sy: number; sz: number; drop: number; theme: number; rough: number; p0: number; p1: number;
  ou: number; ow: number; sc2: number; deep: boolean; liquid: 'none' | 'water' | 'lava'; level: number;
  sig: string; name: string; layout: string;
  pils: { x: number; z: number; rb: number; rw: number; wy: number; ht: number }[];
}
export type BlockKind = 'start' | 'run' | 'fork' | 'chamber' | 'train' | 'nest' | 'pit' | 'escape' | 'yard';
export interface Block {
  index: number; kind: BlockKind; theme: number; edges: number[]; chambers: Chamber[];
  d0: number; d1: number; layout: string; lead: number; first: number; last: number;
}

interface Piece { len: number; turn: number; dy: number; tag?: string; hw?: number; ht?: number }
interface BP { x: number; y: number; z: number; h: number; s: number; slope: number; hw: number; ht: number; tag: string }
interface Occ { x: number; z: number; r: number; y0: number; y1: number; dist: number; slack: number }
interface Cursor { x: number; y: number; z: number; h: number; dist: number; node: number; theme: number }

const STEP = 2;
const JHW = 5.6, JHT = 6.8;
const SHAPES = ['Dome', 'Leaning Stope', 'Nave', 'Silo', 'Grotto', 'Chasm', 'Twin Vaults', 'Terraces', 'Barrel Hall', 'Pillared Hall', 'Tilted Bed', 'Ring', 'Faulted Hall', 'Bell Stope', 'Open Cut', 'Hollows'];
const ADJ = ["Widow's", 'Old', "Carrick's", 'Silent', 'Drowned', 'Hanging', "Mercer's", 'Blind', 'Broken', 'Deep', "Foreman's", 'Lost', 'Black', "Saint Barbara's", 'Hollow', 'Long', 'Copper', "Tam's", 'Weeping', 'Iron'];

export class Track {
  seed: number;
  blocks: Block[] = [];
  edges = new Map<number, Edge>();
  nodes = new Map<number, Node>();
  cur: Cursor;
  warnings = 0;
  private eid = 1;
  private nid = 1;
  private cid = 1;
  private occ = new Map<string, Occ[]>();
  private bag: BlockKind[] = [];
  private lastKind: BlockKind = 'start';
  private sigs = new Set<string>();
  private recent: number[] = [];
  private zoneLeft = 1;
  private seen = new Map<number, number>();
  private rooms = new Map<number, number>();
  private bagRng: Rng;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.bagRng = new Rng(hash2(this.seed, 777));
    const n = this.node(0, 0, 0, 0);
    this.cur = { x: 0, y: 0, z: 0, h: 0, dist: 0, node: n.id, theme: TIMBER };
  }

  private node(x: number, y: number, z: number, h: number): Node {
    const n = { id: this.nid++, x, y, z, h, out: [], into: [] };
    this.nodes.set(n.id, n);
    return n;
  }

  ensure(dist: number) {
    while (this.cur.dist < dist) this.nextBlock();
  }

  private drawKind(): BlockKind {
    if (this.blocks.length === 0) return 'start';
    if (!this.bag.length) {
      const b: BlockKind[] = ['run', 'run', 'fork', 'fork', 'fork', 'chamber', 'chamber', 'chamber', 'chamber', 'chamber', 'train', 'nest', 'pit', 'escape', 'yard'];
      this.bagRng.shuffle(b);
      this.bag = b;
    }
    let i = this.bag.findIndex((k) => k !== this.lastKind && !(this.blocks.length < 3 && (k === 'nest' || k === 'pit' || k === 'escape')));
    if (i < 0) i = 0;
    return this.bag.splice(i, 1)[0];
  }

  private nextBlock() {
    const index = this.blocks.length;
    const kind = this.drawKind();
    const r0 = new Rng(hash2(this.seed, index * 31 + 5));
    // geological zones last a few blocks, then hand over to a neighbour
    let theme = this.cur.theme;
    const special: Partial<Record<BlockKind, number>> = { nest: NEST, pit: PIT, yard: YARD, start: TIMBER };
    if (special[kind] !== undefined) theme = special[kind]!;
    else {
      if (theme === NEST || theme === PIT || this.zoneLeft-- <= 0) {
        // favour the geology this run has gone longest without
        const from = theme, pool = [TIMBER, CAVE, SALT, BRICK, CRYSTAL, ROOTS, FLOODED, LAVA, YARD].filter((t) => t !== from);
        const age = (t: number) => (this.seen.get(t) ?? -20 - r0.next() * 4) - (THEMES[from].next.includes(t) ? 5 : 0);
        const ranked = pool.map((t) => ({ t, a: age(t) })).sort((a, b) => a.a - b.a);
        theme = ranked[r0.int(0, 1)].t;
        this.zoneLeft = r0.int(0, 1);
      }
      if (kind === 'train' && ![TIMBER, YARD, BRICK, FLOODED].includes(theme)) theme = r0.pick([TIMBER, YARD, BRICK]);
    }
    // great chambers rotate through every geology before any repeats
    if (kind === 'chamber') {
      const ranked = [TIMBER, CAVE, SALT, BRICK, CRYSTAL, ROOTS, FLOODED, LAVA].map((t) => ({ t, a: this.rooms.get(t) ?? -10 - ((hash2(this.seed, t * 17) % 1000) / 200) })).sort((a, b) => a.a - b.a);
      theme = ranked[0].t; this.rooms.set(theme, index);
    }
    this.seen.set(theme, index);
    let done = false;
    for (let a = 0; a < 420 && !done; a++) {
      const r = new Rng(hash2(hash2(this.seed, index), 1000 + a));
      const k: BlockKind = a > 22 && kind !== 'start' ? 'run' : kind;
      done = this.tryBlock(index, k, k === kind ? theme : THEMES[theme].id, r, a);
    }
    if (!done) {
      this.warnings++;
      this.tryBlock(index, 'run', theme, new Rng(hash2(this.seed, index + 99991)), 99);
    }
    this.lastKind = this.blocks[index].kind;
  }

  // ---------------------------------------------------------------- base path
  private turtle(pieces: Piece[]): BP[] {
    let { x, y, z, h } = this.cur;
    const out: BP[] = [{ x, y, z, h, s: 0, slope: 0, hw: pieces[0].hw ?? 0, ht: pieces[0].ht ?? 0, tag: pieces[0].tag ?? '' }];
    let s = 0;
    for (const p of pieces) {
      const n = Math.max(2, Math.round(p.len / STEP)), ds = p.len / n;
      // trapezoid so curvature and slope ramp in and out: no kinks at the joints
      const w = (u: number) => clamp(Math.min(u, 1 - u) / 0.22, 0, 1) / 0.78;
      let tot = 0;
      for (let i = 0; i < n; i++) tot += w((i + 0.5) / n);
      for (let i = 0; i < n; i++) {
        const q = w((i + 0.5) / n) / tot;
        h += (p.turn * q) / 2;
        x += Math.sin(h) * ds; z += Math.cos(h) * ds;
        h += (p.turn * q) / 2;
        y += p.dy * q;
        s += ds;
        out.push({ x, y, z, h, s, slope: (p.dy * q) / ds, hw: p.hw ?? 0, ht: p.ht ?? 0, tag: p.tag ?? '' });
      }
    }
    return out;
  }

  private turnSign(r: Rng, h: number, t: number): number {
    let s = r.sign();
    if (Math.abs(h + s * t) > 1.75) s = h > 0 ? -1 : 1;
    return s;
  }
  private dySign(r: Rng, y: number): number {
    return r.chance(clamp(0.5 + (y + 30) / 140, 0.1, 0.9)) ? -1 : 1;
  }

  private runPieces(r: Rng, n: number, th: number, desperate: boolean, steep = 0): Piece[] {
    const P: Piece[] = [{ len: 30, turn: 0, dy: 0 }];
    const t = THEMES[th];
    if (steep) { const L = 130 + Math.min(260, steep) * r.range(0.3, 1.1); P.push({ len: L, turn: r.sign() * r.range(0, 1.7), dy: (r.chance(0.6) ? -1 : 1) * L * r.range(0.08, 0.2), tag: 'grade' }, { len: 24, turn: 0, dy: 0 }); return P; }
    let h = this.cur.h, y = this.cur.y;
    let last = '';
    for (let i = 0; i < n; i++) {
      const opts = ['straight', 'straight', 's', 'hairpin', 'blind', 'grade', 'drop', 'squeeze', 'sweep'].filter((o) => o !== last);
      let k = r.pick(opts);
      if (desperate) k = r.pick(['grade', 'sweep', 's']);
      last = k;
      const hw = r.range(t.hw[0], t.hw[1]), ht = r.range(t.ht[0], t.ht[1]);
      if (k === 'straight') P.push({ len: r.range(70, 130), turn: 0, dy: r.chance(0.5) ? 0 : this.dySign(r, y) * r.range(1, 5), tag: 'straight', hw, ht });
      else if (k === 's') {
        const a = r.range(0.6, 1.05), s = this.turnSign(r, h, a), L = a * r.range(44, 60);
        P.push({ len: L, turn: s * a, dy: 0, tag: 's', hw, ht }, { len: 12, turn: 0, dy: 0, hw, ht }, { len: L, turn: -s * a * r.range(0.8, 1.15), dy: 0, tag: 's', hw, ht });
      } else if (k === 'hairpin') {
        const a = r.range(2.2, 2.75), s = this.turnSign(r, h, a), dy = this.dySign(r, y) * r.range(3, 8);
        P.push({ len: 26, turn: 0, dy: 0, tag: 'brake', hw, ht }, { len: a * r.range(27, 33), turn: s * a, dy, tag: 'hairpin', hw: Math.max(hw, 6.2), ht }, { len: 24, turn: 0, dy: 0, hw, ht });
        h += s * a; y += dy;
      } else if (k === 'blind') {
        const a = r.range(1.1, 1.6), s = this.turnSign(r, h, a);
        P.push({ len: 30, turn: 0, dy: 0, hw, ht }, { len: a * r.range(32, 40), turn: s * a, dy: 0, tag: 'blind', hw, ht });
        h += s * a;
      } else if (k === 'grade') {
        const L = r.range(70, 130), dy = this.dySign(r, y) * L * r.range(0.07, 0.13), a = r.range(0, 0.7), s = this.turnSign(r, h, a);
        P.push({ len: L, turn: s * a, dy: desperate ? dy * 1.4 : dy, tag: 'grade', hw, ht });
        h += s * a; y += dy;
      } else if (k === 'drop') {
        const dy = -r.range(5, 10);
        P.push({ len: 24, turn: 0, dy: 1.1, tag: 'lip', hw: 6, ht: 9 }, { len: 26, turn: 0, dy, tag: 'drop', hw: 6, ht: 12 }, { len: 46, turn: 0, dy: 0, tag: 'land', hw: 6, ht: 10 });
        y += dy;
      } else if (k === 'squeeze') {
        P.push({ len: 22, turn: 0, dy: 0, hw, ht }, { len: r.range(36, 64), turn: this.turnSign(r, h, 0.3) * r.range(0, 0.3), dy: 0, tag: 'squeeze', hw: 3.5, ht: 4.6 }, { len: 18, turn: 0, dy: 0, hw, ht });
      } else {
        const a = r.range(0.7, 1.5), s = this.turnSign(r, h, a);
        P.push({ len: a * r.range(70, 110), turn: s * a, dy: this.dySign(r, y) * r.range(0, 4), tag: 'sweep', hw, ht });
        h += s * a;
      }
    }
    P.push({ len: 24, turn: 0, dy: 0 });
    return P;
  }

  // ---------------------------------------------------------------- lanes
  private lane(block: number, base: BP[], i0: number, i1: number, keys: [number, number, number][], from: number, to: number,
    o: { th: number; prev?: number; variant?: number; hw?: number; ht?: number; sup?: (u: number, v: number, off: number, bp: BP) => number; wob?: number; d0: number; kind?: Edge['kind']; tight?: number }): Edge {
    const S: Sample[] = [];
    const n = i1 - i0;
    const t = THEMES[o.th], tv = THEMES[o.variant ?? o.th];
    const at = (u: number): [number, number] => {
      for (let i = 1; i < keys.length; i++) if (u <= keys[i][0] || i === keys.length - 1) {
        const a = keys[i - 1], b = keys[i], q = smooth(a[0], b[0], u);
        return [lerp(a[1], b[1], q), lerp(a[2], b[2], q)];
      }
      return [0, 0];
    };
    let s = 0;
    for (let i = 0; i <= n; i++) {
      const b = base[i0 + i], u = i / n;
      let [off, v] = at(u);
      if (o.wob) off += Math.sin(u * Math.PI * 4) * o.wob * smooth(0.22, 0.4, u) * smooth(0.78, 0.6, u);
      const x = b.x - Math.cos(b.h) * off, z = b.z + Math.sin(b.h) * off, y = b.y + v;
      if (i) { const p = S[i - 1]; s += Math.hypot(x - p.x, z - p.z); }
      const e = smooth(0, o.tight ?? 16, Math.min(i, n - i) * STEP);
      const whw = b.hw || o.hw || (tv.hw[0] + tv.hw[1]) / 2, wht = b.ht || o.ht || (tv.ht[0] + tv.ht[1]) / 2;
      const inVar = o.variant !== undefined ? smooth(0.08, 0.2, u) * smooth(0.92, 0.8, u) : 0;
      let thA = o.th, thB = o.variant ?? o.th, mix = inVar;
      if (o.prev !== undefined && o.prev !== o.th) { thA = o.prev; thB = o.th; mix = smooth(4, 34, i * STEP); }
      const ta = THEMES[thA], tb = THEMES[thB];
      S.push({
        x, y, z, h: b.h, slope: 0, hw: lerp(JHW, whw, e), ht: lerp(JHT, wht, e), sup: o.sup ? o.sup(u, v, off, b) : 0,
        thA, thB, mix, arch: lerp(ta.arch, tb.arch, mix), rough: lerp(ta.rough, tb.rough, mix), s, dist: o.d0 + b.s, k: 0,
      });
    }
    // smooth width steps between pieces
    for (let pass = 0; pass < 3; pass++) for (let i = 1; i < n; i++) {
      S[i].hw = (S[i - 1].hw + S[i].hw * 2 + S[i + 1].hw) / 4;
      S[i].ht = (S[i - 1].ht + S[i].ht * 2 + S[i + 1].ht) / 4;
    }
    for (let i = 0; i <= n; i++) {
      const a = S[Math.max(0, i - 1)], b = S[Math.min(n, i + 1)];
      if (i > 0 && i < n) S[i].h = Math.atan2(b.x - a.x, b.z - a.z);
      S[i].slope = (b.y - a.y) / Math.max(0.01, b.s - a.s);
    }
    for (let i = 1; i < n; i++) {
      let d = S[i + 1].h - S[i - 1].h;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      S[i].k = d / (S[i + 1].s - S[i - 1].s);
    }
    void t;
    return {
      id: this.eid++, block, from, to, S, len: s, theme: o.variant ?? o.th, kind: o.kind ?? 'main', rails: 0, risk: 0, label: '', bridge: null,
      sealed: false, safe: true, canClose: false, bridgeFalls: false, plugs: [], blocked: false, brokenFrom: -1, brokenTo: -1,
    };
  }

  // ---------------------------------------------------------------- occupancy
  private key(x: number, z: number) { return `${Math.floor(x / 50)},${Math.floor(z / 50)}`; }
  private clear(items: Occ[]): boolean {
    for (const a of items) {
      const R = a.r + 75, x0 = Math.floor((a.x - R) / 50), x1 = Math.floor((a.x + R) / 50), z0 = Math.floor((a.z - R) / 50), z1 = Math.floor((a.z + R) / 50);
      for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
        const c = this.occ.get(`${i},${j}`);
        if (c) for (const b of c) if (this.hits(a, b)) return false;
      }
    }
    return true;
  }
  private hits(a: Occ, b: Occ): boolean {
    if (a.y0 > b.y1 || b.y0 > a.y1) return false;
    if (Math.abs(a.dist - b.dist) < (a.r + b.r) * 1.15 + 24 + a.slack + b.slack) return false;
    const rr = a.r + b.r + 3, dx = a.x - b.x, dz = a.z - b.z;
    return dx * dx + dz * dz < rr * rr;
  }
  private occEdge(e: Edge): Occ[] {
    const o: Occ[] = [];
    for (let i = 0; i < e.S.length; i += 3) {
      const s = e.S[i];
      o.push({ x: s.x, z: s.z, r: s.hw + 1.5, y0: s.y - 3, y1: s.y + s.ht + 4, dist: s.dist, slack: 0 });
    }
    return o;
  }

  // ---------------------------------------------------------------- blocks
  private tryBlock(index: number, kind: BlockKind, theme: number, r: Rng, attempt: number): boolean {
    const c = this.cur, prev = c.theme;
    const eid0 = this.eid, nid0 = this.nid, cid0 = this.cid;
    const edges: Edge[] = [], chambers: Chamber[] = [], nodes: Node[] = [];
    const mk = (b: BP, off = 0, v = 0) => { const n = this.node(b.x - Math.cos(b.h) * off, b.y + v, b.z + Math.sin(b.h) * off, b.h); nodes.push(n); return n.id; };
    let base: BP[] = [], layout = '', lead = 0;
    const d0 = c.dist;

    if (kind === 'start') {
      base = this.turtle([{ len: 90, turn: 0, dy: 0, hw: 6.4, ht: 7 }, { len: 60, turn: 0.5 * r.sign(), dy: -3, hw: 6, ht: 7 }, { len: 40, turn: 0, dy: 0 }]);
      const e = this.lane(index, base, 0, base.length - 1, [[0, 0, 0], [1, 0, 0]], c.node, mk(base[base.length - 1]), { th: theme, d0, tight: 2 });
      e.rails = 1; layout = 'portal';
      edges.push(e);
    } else if (kind === 'run' || kind === 'escape' || kind === 'train') {
      const P = kind === 'run' ? this.runPieces(r, r.int(2, 4), theme, attempt > 14, attempt > 55 ? attempt : 0)
        : kind === 'escape' ? [{ len: 50, turn: 0, dy: 0 }, ...this.runPieces(r, 3, theme, true)]
          : (() => {
            const a = r.range(0.35, 0.9), s = this.turnSign(r, c.h, a), b = r.range(0.3, 0.7);
            return [{ len: 60, turn: 0, dy: 0, hw: 7.2, ht: 7.4 }, { len: r.range(150, 210), turn: s * a, dy: r.range(-4, 4), tag: 'train', hw: 7.2, ht: 7.4 },
              { len: r.range(110, 160), turn: -s * b, dy: 0, tag: 'train', hw: 7.2, ht: 7.4 }, { len: 60, turn: 0, dy: 0, tag: 'train', hw: 7.2, ht: 7.4 }, { len: 30, turn: 0, dy: 0 }] as Piece[];
          })();
      base = this.turtle(P);
      const end = mk(base[base.length - 1]);
      const e = this.lane(index, base, 0, base.length - 1, [[0, 0, 0], [1, 0, 0]], c.node, end, { th: theme, prev, d0 });
      e.rails = kind === 'train' ? 2 : r.chance(THEMES[theme].rails) ? 1 : 0;
      layout = kind;
      edges.push(e);
      // crossing haulage drifts on level straights
      if (kind !== 'escape' && e.rails) {
        for (let i = 30; i < e.S.length - 24; i += 9) {
          const q = e.S[i];
          if (Math.abs(q.slope) > 0.03 || Math.abs(q.k) > 0.004 || q.hw < 4.4 || !r.chance(0.4)) continue;
          const ad = this.adit(index, q, r, theme, d0);
          ad.aditAt = { edge: e.id, s: q.s };
          const far = this.occEdge(ad).filter((o) => Math.hypot(o.x - q.x, o.z - q.z) > q.hw + 9).map((o) => ({ ...o, slack: -200 }));
          const own = this.occEdge(e).filter((o) => Math.hypot(o.x - q.x, o.z - q.z) > q.hw + 9);
          if (this.clear(far) && !far.some((a) => own.some((b) => a.y0 < b.y1 && b.y0 < a.y1 && Math.hypot(a.x - b.x, a.z - b.z) < a.r + b.r + 3))) { edges.push(ad); i += 30; }
        }
      }
    } else if (kind === 'fork') {
      const L = r.range(190, 290), t1 = clamp(r.range(-0.9, 0.9), -1.7 - c.h, 1.7 - c.h), dy = this.dySign(r, c.y) * r.range(0, 10);
      const nLead = 46;
      base = this.turtle([{ len: nLead, turn: 0, dy: 0 }, { len: L, turn: t1 * 0.9, dy, tag: 'fork' }, { len: 22, turn: 0, dy: 0 }]);
      const i0 = Math.round(nLead / STEP), i1 = base.findIndex((b, i) => i > i0 && b.tag !== 'fork');
      const A = mk(base[i0]), last = base.length - 1;
      const le = this.lane(index, base, 0, i0, [[0, 0, 0], [1, 0, 0]], c.node, A, { th: theme, prev, d0 });
      edges.push(le); lead = le.id;
      const Z = mk(base[i1]);
      const W = r.range(17, 21), m = clamp(54 / L, 0.2, 0.3);
      const vars = THEMES[theme].next.filter((t) => t !== NEST && t !== PIT);
      const va = () => (r.chance(0.55) ? r.pick(vars) : undefined);
      const mkLane = (a: number, b: number, k: [number, number, number][], from: number, to: number, x: Partial<Parameters<Track['lane']>[7]> = {}) => {
        const e = this.lane(index, base, a, b, k, from, to, { th: theme, d0, kind: 'lane', variant: va(), ...x });
        edges.push(e);
        return e;
      };
      layout = r.pick(['Y', 'Y', 'tri', 'four', 'weave', 'ladder', 'merge', 'sealed', 'sealed', 'high-low']);
      const s0 = r.sign();
      if (layout === 'Y') {
        const a = mkLane(i0, i1, [[0, 0, 0], [m, -W * s0 * 0.55, 0], [1 - m, -W * s0 * 0.55, 0], [1, 0, 0]], A, Z, { hw: 4.1, ht: 5.2 });
        a.risk = 2; a.label = 'SHORT'; a.safe = false; a.canClose = r.chance(0.35);
        const b = mkLane(i0, i1, [[0, 0, 0], [m, W * 1.25 * s0, 0], [0.5, W * 1.9 * s0, r.range(-6, 6)], [1 - m, W * 1.25 * s0, 0], [1, 0, 0]], A, Z, { wob: 3 });
        b.label = 'LONG'; b.risk = 0;
      } else if (layout === 'tri') {
        [-1, 0, 1].forEach((q, i) => {
          const e = mkLane(i0, i1, [[0, 0, 0], [m, q * W * 1.1, 0], [0.5, q * W * 1.3, q * 5], [1 - m, q * W * 1.1, 0], [1, 0, 0]], A, Z, i === 1 ? { hw: 4, ht: 5.4 } : {});
          e.risk = i === 1 ? 2 : i === 0 ? 1 : 0; e.label = i === 1 ? 'SHORT' : ''; e.safe = i !== 1; e.canClose = i === 1 && r.chance(0.5);
        });
      } else if (layout === 'four') {
        const safe = r.int(0, 3);
        [-1.5, -0.5, 0.5, 1.5].forEach((q, i) => {
          const e = mkLane(i0, i1, [[0, 0, 0], [m * 1.1, q * W, 0], [0.5, q * W * 1.1, (i % 2 ? 1 : -1) * 3], [1 - m * 1.1, q * W, 0], [1, 0, 0]], A, Z, { hw: 4.6, ht: 6 });
          e.safe = i === safe; e.risk = i === safe ? 0 : r.int(1, 2); e.canClose = i === (safe + 2) % 4;
        });
      } else if (layout === 'weave') {
        const a = mkLane(i0, i1, [[0, 0, 0], [m, -W * s0, 3], [0.5, 0, 12], [1 - m, W * s0, 3], [1, 0, 0]], A, Z);
        const b = mkLane(i0, i1, [[0, 0, 0], [m, W * s0, 0], [0.5, 0, -1], [1 - m, -W * s0, 0], [1, 0, 0]], A, Z);
        a.label = 'OVER'; b.label = 'UNDER'; a.risk = 1; a.safe = true; b.canClose = false;
      } else if (layout === 'high-low') {
        const a = mkLane(i0, i1, [[0, 0, 0], [m * 1.2, -W * 0.8 * s0, 7], [1 - m * 1.2, -W * 0.8 * s0, 7], [1, 0, 0]], A, Z);
        const b = mkLane(i0, i1, [[0, 0, 0], [m * 1.2, W * 0.8 * s0, -7], [1 - m * 1.2, W * 0.8 * s0, -7], [1, 0, 0]], A, Z, { variant: r.chance(0.6) ? FLOODED : undefined });
        a.label = 'HIGH'; b.label = 'LOW'; a.risk = 1; b.risk = 1;
      } else if (layout === 'ladder') {
        const j1 = Math.round(lerp(i0, i1, 0.34)), j2 = Math.round(lerp(i0, i1, 0.72));
        const X = mk(base[j1], W * s0), Y = mk(base[j2], W * s0);
        const a = mkLane(i0, i1, [[0, 0, 0], [m, -W * s0, 0], [1 - m, -W * s0, 0], [1, 0, 0]], A, Z);
        a.label = 'LONG';
        mkLane(i0, j1, [[0, 0, 0], [1, W * s0, 0]], A, X, { variant: undefined });
        const q1 = mkLane(j1, j2, [[0, W * s0, 0], [0.38, W * 0.5 * s0, 0], [0.62, W * 0.5 * s0, 0], [1, W * s0, 0]], X, Y, { hw: 4, ht: 5.4 });
        const q2 = mkLane(j1, j2, [[0, W * s0, 0], [0.38, W * 1.75 * s0, 0], [0.62, W * 1.75 * s0, 0], [1, W * s0, 0]], X, Y);
        q1.risk = 2; q1.safe = false; q2.safe = true;
        mkLane(j2, i1, [[0, W * s0, 0], [1, 0, 0]], Y, Z, { variant: undefined });
      } else if (layout === 'merge') { // three become two become one
        const j = Math.round(lerp(i0, i1, 0.62));
        const X = mk(base[j], W * 0.9 * s0);
        const a = mkLane(i0, i1, [[0, 0, 0], [m, -W * 1.1 * s0, 0], [1 - m, -W * 1.1 * s0, 0], [1, 0, 0]], A, Z);
        const b = mkLane(i0, j, [[0, 0, 0], [0.42, W * 0.3 * s0, 0], [0.6, W * 0.3 * s0, 0], [1, W * 0.9 * s0, 0]], A, X, { hw: 4.2, ht: 5.4 });
        const d = mkLane(i0, j, [[0, 0, 0], [0.42, W * 1.6 * s0, 0], [0.6, W * 1.6 * s0, 0], [1, W * 0.9 * s0, 0]], A, X);
        mkLane(j, i1, [[0, W * 0.9 * s0, 0], [1, 0, 0]], X, Z, { variant: undefined });
        a.risk = 0; b.risk = 2; b.safe = false; b.canClose = r.chance(0.4); d.risk = 1;
      } else { // a sealed shortcut that explosives can open
        const a = mkLane(i0, i1, [[0, 0, 0], [0.5, 0, 0], [1, 0, 0]], A, Z, { hw: 4.4, ht: 5.6 });
        a.sealed = true; a.blocked = true; a.label = 'SEALED'; a.safe = false; a.risk = 1;
        const b = mkLane(i0, i1, [[0, 0, 0], [m, W * 1.35 * s0, 0], [0.5, W * 2.1 * s0, r.range(-5, 5)], [1 - m, W * 1.35 * s0, 0], [1, 0, 0]], A, Z, { wob: 4 });
        b.label = 'LONG'; b.risk = 0;
        if (r.chance(0.5)) { const d = mkLane(i0, i1, [[0, 0, 0], [m, -W * 1.2 * s0, 0], [1 - m, -W * 1.2 * s0, 0], [1, 0, 0]], A, Z); d.risk = 1; d.safe = false; }
      }
      // rock plugs for sealed or closable lanes go where the lane is well clear of its neighbours
      for (const e of edges) if (e.sealed || e.canClose) this.setPlugs(e, edges);
      edges.push(this.lane(index, base, i1, last, [[0, 0, 0], [1, 0, 0]], Z, mk(base[last]), { th: theme, d0 }));
      for (const e of edges) if (e.kind === 'lane' && e.rails === 0 && r.chance(THEMES[e.theme].rails * 0.6)) e.rails = 1;
    } else {
      const ok = this.chamberBlock(index, kind, theme, prev, r, edges, chambers, mk, (b) => { base = b; }, (l) => { layout = l; }, (l) => { lead = l; });
      if (!ok) { this.undo(eid0, nid0, cid0, nodes); return false; }
    }

    // occupancy test against everything already built
    const occ: Occ[] = [];
    for (const e of edges) occ.push(...this.occEdge(e));
    for (const ch of chambers) {
      const n = Math.max(1, Math.ceil(ch.sz / ch.sx));
      const R = ch.sx * (ch.type2 >= 0 ? 1.25 : 1.06) + 4;
      for (let i = 0; i < n; i++) {
        const w = n === 1 ? 0 : lerp(-(ch.sz - ch.sx), ch.sz - ch.sx, i / (n - 1));
        occ.push({ x: ch.x + Math.sin(ch.h) * w, z: ch.z + Math.cos(ch.h) * w, r: Math.max(R, n === 1 ? ch.sz : 0), y0: ch.y - ch.drop - 5, y1: ch.y + (ch.type === 14 ? 400 : ch.sy + 5), dist: d0 + base[base.length - 1].s / 2, slack: base[base.length - 1].s / 2 });
      }
    }
    let ok = this.clear(occ);
    if (ok && (kind === 'run' || kind === 'escape' || kind === 'train')) {
      const o = this.occEdge(edges[0]);
      for (let i = 0; i < o.length && ok; i++) for (let j = i + 6; j < o.length; j++) if (this.hits(o[i], o[j])) { ok = false; break; }
    }
    if (ok && attempt < 60) for (const e of edges) if (e.S.some((q) => Math.abs(q.k) > 0.088)) { ok = false; break; }
    if (!ok && attempt < 99) { this.undo(eid0, nid0, cid0, nodes); return false; }

    for (const o of occ) { const k = this.key(o.x, o.z); let a = this.occ.get(k); if (!a) this.occ.set(k, (a = [])); a.push(o); }
    for (const e of edges) {
      this.edges.set(e.id, e);
      if (e.kind !== 'adit') { this.nodes.get(e.from)!.out.push(e.id); this.nodes.get(e.to)!.into.push(e.id); }
    }
    for (const ch of chambers) { this.sigs.add(ch.sig); this.recent.push(ch.type); if (this.recent.length > 6) this.recent.shift(); }
    const route = edges.filter((e) => e.kind !== 'adit');
    const lastE = route[route.length - 1], end = base[base.length - 1];
    this.blocks.push({ index, kind, theme, edges: edges.map((e) => e.id), chambers, d0, d1: d0 + end.s, layout, lead, first: route[0].id, last: lastE.id });
    this.cur = { x: end.x, y: end.y, z: end.z, h: Math.atan2(Math.sin(end.h), Math.cos(end.h)), dist: d0 + end.s, node: lastE.to, theme };
    return true;
  }

  private undo(e: number, n: number, c: number, nodes: Node[]) {
    for (const q of nodes) this.nodes.delete(q.id);
    this.eid = e; this.nid = n; this.cid = c;
  }

  private setPlugs(e: Edge, all: Edge[]) {
    const sib = all.filter((q) => q !== e);
    const R = Math.max(...e.S.map((s) => s.hw)) + 1.6;
    const fit = (s: Sample) => sib.every((q) => q.S.every((p) => Math.abs(p.y - s.y) > 12 || Math.hypot(p.x - s.x, p.z - s.z) > p.hw + R + 1.5));
    const a = e.S.find((s) => s.s > 10 && fit(s));
    const b = [...e.S].reverse().find((s) => s.s < e.len - 10 && fit(s));
    if (!a || !b || b.s - a.s < 20) { e.canClose = false; if (e.sealed) { e.sealed = false; e.blocked = false; e.label = 'SHORT'; } return; }
    e.plugs = [[a.x, a.y + 1.8, a.z, R], [b.x, b.y + 1.8, b.z, R]];
  }

  private adit(index: number, q: Sample, r: Rng, theme: number, d0: number): Edge {
    const len = 72, n = 24, S: Sample[] = [], h = q.h + Math.PI / 2 + r.range(-0.15, 0.15);
    const t = THEMES[theme];
    for (let i = 0; i <= n; i++) {
      const s = (i / n - 0.5) * len;
      S.push({ x: q.x + Math.sin(h) * s, y: q.y, z: q.z + Math.cos(h) * s, h, slope: 0, hw: 2.7, ht: 4.1, sup: 0, thA: theme, thB: theme, mix: 0, arch: t.arch, rough: t.rough * 0.6, s: s + len / 2, dist: q.dist, k: 0 });
    }
    void d0;
    return {
      id: this.eid++, block: index, from: -1, to: -1, S, len, theme, kind: 'adit', rails: 1, risk: 0, label: '', bridge: null, sealed: false, safe: false, canClose: false,
      bridgeFalls: false, plugs: [], blocked: false, brokenFrom: -1, brokenTo: -1,
    };
  }

  // ---------------------------------------------------------------- chambers
  private chamberBlock(index: number, kind: BlockKind, theme: number, prev: number, r: Rng, edges: Edge[], chambers: Chamber[],
    mk: (b: BP, off?: number, v?: number) => number, setBase: (b: BP[]) => void, setLayout: (l: string) => void, setLead: (l: number) => void): boolean {
    const c = this.cur, d0 = c.dist;
    let layout: string, type: number;
    const allow: Record<number, number[]> = {
      [TIMBER]: [1, 9, 12, 13, 10, 3, 5], [CAVE]: [0, 4, 6, 10, 15, 11, 5], [SALT]: [2, 9, 0, 8, 7, 3], [BRICK]: [8, 3, 12, 2, 9], [CRYSTAL]: [0, 4, 15, 10, 6, 11],
      [ROOTS]: [4, 6, 5, 15, 13, 0, 7], [FLOODED]: [4, 8, 10, 5, 9, 1], [LAVA]: [5, 7, 4, 11, 6, 13, 3], [YARD]: [8, 9, 12, 2, 7], [NEST]: [0, 4, 6, 15, 13, 10], [PIT]: [14],
    };
    const types = allow[theme].filter((t) => theme === PIT || !this.recent.slice(-3).includes(t));
    type = r.pick(types.length ? types : allow[theme]);
    if (kind === 'nest') layout = r.pick(['floor', 'split', 'floor']);
    else if (kind === 'yard') layout = r.pick(['floor', 'split3', 'over']);
    else if (kind === 'pit') layout = r.pick(['floor', 'bridge1', 'split', 'ledge', 'bridge2']);
    else layout = r.pick(['bridge1', 'bridge2', 'bridge3', 'causeway', 'split', 'ledge', 'spiral', 'over', 'floor', 'bridge2', 'spiral', 'split3', 'over']);
    if (layout === 'spiral') type = r.pick([3, 11, 13].filter((t) => t !== this.recent[this.recent.length - 1]));
    if (type === 11 && layout !== 'spiral') layout = r.pick(['split', 'split', 'bridge2']);
    if (type === 1 || type === 5) layout = r.pick(['bridge1', 'bridge2', 'ledge', 'causeway', 'floor']);

    const spiral = layout === 'spiral';
    let sx: number, sy: number, sz: number, drop = 0;
    const bridge = layout.startsWith('bridge');
    const big = r.next();
    sz = lerp(36, 72, big) * (type === 2 || type === 5 || type === 8 || type === 1 ? 1.15 : 1);
    sx = { 1: 15, 5: 20, 2: 22, 8: 22 }[type] ?? lerp(28, 48, r.next());
    sy = { 1: r.range(30, 52), 3: r.range(34, 60), 5: r.range(30, 50), 9: r.range(9, 13), 2: r.range(24, 40), 8: r.range(14, 22), 13: r.range(34, 56) }[type] ?? r.range(18, 38);
    if (layout === 'split' || layout === 'bridge2' || layout === 'over') sx = Math.max(sx, 30);
    if (layout === 'bridge3' || layout === 'split3') sx = Math.max(sx, 38);
    if (type === 11) { sx = Math.max(sx, 42); sz = sx; }
    if (type === 3) sz = sx = Math.max(sx, 34);
    if (layout === 'over') sy = Math.max(sy, 22);
    if (kind === 'nest') { sx = r.range(38, 46); sy = r.range(32, 44); sz = r.range(52, 66); }
    if (kind === 'yard') { sx = Math.max(sx, 32); sz = r.range(60, 80); sy = Math.max(sy, 12); }
    if (kind === 'pit') { sx = r.range(50, 68); sz = r.range(56, 76); sy = 62; }
    if (layout === 'over') sz = Math.max(sz, 68);
    else if (layout === 'bridge3' || layout === 'split3') sz = Math.max(sz, 70);
    else if (layout === 'bridge2' || layout === 'split') sz = Math.max(sz, 58);
    if (type === 11 || type === 3) sz = sx = spiral ? sx : Math.max(sx, sz);
    if (bridge || layout === 'causeway' || layout === 'ledge') drop = r.range(12, 34);
    if (theme === LAVA && drop) drop = r.range(9, 18);
    if (theme === FLOODED && drop) drop = r.range(4, 9);
    if (layout === 'causeway') drop = Math.min(drop, 14);

    // path through the room
    const pcs: Piece[] = [{ len: 40, turn: 0, dy: 0 }];
    const turnMax = spiral ? 0 : layout === 'ledge' ? 1.5 : 0.55;
    let turn = 0, dy = 0;
    if (spiral) {
      const turns = r.pick([1, 1.25, 1.5]), R = r.range(24, 28);
      const sg = r.sign();
      turn = sg * turns * Math.PI * 2; dy = this.dySign(r, c.y) * 14.5 * turns;
      pcs.push({ len: Math.abs(turn) * R * 1.12, turn, dy, tag: 'in' }, { len: 50, turn: 0, dy: 0 });
      sx = sz = R + 9; sy = Math.abs(dy) + r.range(14, 30); drop = 4;
      if (Math.abs(Math.atan2(Math.sin(c.h + turn), Math.cos(c.h + turn))) > 1.9) return false;
    } else {
      const s = this.turnSign(r, c.h, turnMax);
      turn = s * (layout === 'ledge' ? r.range(1.1, 1.5) : r.range(0, turnMax));
      const extra = layout === 'ledge' ? 1.25 : 1;
      pcs.push({ len: sz * 2 * extra + 6, turn, dy: 0, tag: 'in' }, { len: 34, turn: 0, dy: 0 });
    }
    const base = this.turtle(pcs);
    setBase(base); setLayout(layout);
    const i0 = base.findIndex((b) => b.tag === 'in'), i1 = base.findIndex((b, i) => i > i0 && b.tag !== 'in'), last = base.length - 1, mid = base[(i0 + i1) >> 1];
    let cx = mid.x, cz = mid.z, ch = mid.h, cy = mid.y;
    if (spiral) {
      cx = cz = 0; let n = 0;
      const full = Math.round((Math.PI * 2 / Math.abs(turn)) * (i1 - i0)), st = i0 + ((i1 - i0 - full) >> 1);
      for (let i = st; i < st + full; i++) { cx += base[i].x; cz += base[i].z; n++; }
      cx /= n; cz /= n;
      cy = Math.min(base[i0].y, base[i1].y); ch = 0;
    } else if (layout === 'ledge') {
      const inner = Math.sign(turn) * sx * 0.3; // the void opens on the inside of the bend
      cx += Math.cos(ch) * inner; cz -= Math.sin(ch) * inner;
    }

    const th = theme;
    const near = [0, 1];
    void near;
    const A = mk(base[i0 - 1]);
    const le = this.lane(index, base, 0, i0 - 1, [[0, 0, 0], [1, 0, 0]], c.node, A, { th, prev, d0 });
    edges.push(le); setLead(le.id);
    const kinds: BridgeKind[] = theme === BRICK || theme === YARD || theme === LAVA ? ['steel', 'steel', 'suspended'] : theme === TIMBER || theme === ROOTS ? ['trestle', 'suspended', 'trestle'] : ['trestle', 'steel', 'suspended'];
    const open = kind === 'nest' ? 9 : kind === 'yard' ? 7 : 6.4;
    const Z = mk(base[i1]);
    const W = Math.min(sx * 0.48, layout === 'over' ? 13.5 : 16);
    const mkL = (k: [number, number, number][], o: Partial<Parameters<Track['lane']>[7]> = {}) => {
      const e = this.lane(index, base, i0 - 1, i1, k, A, Z, { th, d0, kind: 'lane', hw: open, ht: 7.5, ...o });
      edges.push(e);
      return e;
    };
    const onBridge = (u: number) => (u > 0.22 && u < 0.78 ? 1 : 0);
    if (layout === 'bridge1') {
      const e = mkL([[0, 0, 0], [1, 0, 0]], { hw: 5, sup: onBridge }); e.bridge = r.pick(kinds);
    } else if (layout === 'bridge2' || layout === 'bridge3') {
      const qs = layout === 'bridge2' ? [-0.85, 0.85] : [-1.35, 0, 1.35];
      const fall = r.int(0, qs.length - 1);
      qs.forEach((q, i) => {
        const hi = i === 1 && layout === 'bridge3' ? 4 : (i % 2 ? 2 : -1);
        const e = mkL([[0, 0, 0], [0.31, q * W, hi], [0.69, q * W, hi], [1, 0, 0]], { hw: i === fall ? 3.6 : 4.4, sup: onBridge });
        e.bridge = kinds[i % kinds.length]; e.bridgeFalls = i === fall; e.safe = i !== fall; e.risk = i === fall ? 2 : 0;
        e.label = i === fall ? 'UNSAFE' : '';
      });
    } else if (layout === 'split' || layout === 'split3') {
      const qs = layout === 'split' ? [-1, 1] : [-1.5, 0, 1.5];
      qs.forEach((q, i) => { const e = mkL([[0, 0, 0], [0.32, q * W, 0], [0.68, q * W, 0], [1, 0, 0]], { hw: 6.2 }); e.risk = i % 2; e.safe = true; });
    } else if (layout === 'over') {
      const s = r.sign();
      const a = mkL([[0, 0, 0], [0.24, -W * s, 2], [0.5, 0, 10.5], [0.76, W * s, 2], [1, 0, 0]], { hw: 4.6, sup: (_u, v) => (v > 3.2 ? 1 : 0) });
      a.bridge = r.pick(kinds); a.label = 'OVER'; a.risk = 1;
      const b = mkL([[0, 0, 0], [0.24, W * s, 0], [0.5, 0, 0], [0.76, -W * s, 0], [1, 0, 0]], { hw: 5.6 });
      b.label = 'UNDER';
    } else mkL([[0, 0, 0], [1, 0, 0]], { hw: spiral ? 5.8 : layout === 'floor' ? open : 5.6 });
    edges.push(this.lane(index, base, i1, last, [[0, 0, 0], [1, 0, 0]], Z, mk(base[last]), { th, d0 }));

    // unique design signature
    let type2 = -1, ou = 0, ow = 0, sc2 = 0.7;
    if (!spiral && kind !== 'pit' && type !== 9 && type !== 1 && r.chance(0.55)) {
      type2 = r.pick([0, 4, 10, 12, 13, 15, 3, 7].filter((t) => t !== type));
      ou = r.sign() * sx * r.range(0.45, 0.75); ow = r.range(-0.5, 0.5) * sz; sc2 = r.range(0.55, 0.85);
    }
    const sig = [type, type2, layout, theme, Math.round(sx / 6), Math.round(sy / 7), Math.round(drop / 9)].join('|');
    if (this.sigs.has(sig)) return false;
    const pils: Chamber['pils'] = [];
    const lanes = edges.filter((e) => e.kind === 'lane');
    const farFromRoad = (x: number, z: number, rad: number) => lanes.every((e) => e.S.every((s, i) => i % 2 === 1 || Math.hypot(s.x - x, s.z - z) > s.hw + rad + 1.6)) && le.S.every((s) => Math.hypot(s.x - x, s.z - z) > s.hw + rad + 2);
    const loc = (u: number, w: number): [number, number] => [cx - Math.cos(ch) * u + Math.sin(ch) * w, cz + Math.sin(ch) * u + Math.cos(ch) * w];
    if (type === 9) {
      const g = r.range(13, 17);
      for (let u = -sx + g * 0.6; u < sx; u += g) for (let w = -sz + g * 0.6; w < sz; w += g) {
        const [x, z] = loc(u + r.range(-1.5, 1.5), w + r.range(-1.5, 1.5)), rb = r.range(2.2, 3.4);
        if (farFromRoad(x, z, rb)) pils.push({ x, z, rb, rw: rb * r.range(0.62, 0.9), wy: sy * 0.45, ht: sy * 0.55 });
      }
    } else if (!spiral && kind !== 'pit') {
      const n = type === 11 ? 2 : r.int(2, 9);
      for (let i = 0, k = 0; i < 60 && k < n; i++) {
        const [x, z] = loc(r.range(-0.85, 0.85) * sx, r.range(-0.85, 0.85) * sz), rb = r.range(1.6, 5);
        if (!farFromRoad(x, z, rb + 1) || pils.some((p) => Math.hypot(p.x - x, p.z - z) < p.rb + rb + 2)) continue;
        pils.push({ x, z, rb, rw: rb * r.range(0.3, 0.7), wy: (drop + sy) * r.range(0.35, 0.6), ht: (drop + sy) * 0.6 }); k++;
      }
    }
    const liquid = theme === LAVA && drop > 5 ? 'lava' : (theme === FLOODED || (theme === CAVE && drop && r.chance(0.5)) || (theme === SALT && drop && r.chance(0.6))) ? 'water' : 'none';
    chambers.push({
      id: this.cid++, block: index, type, type2, x: cx, y: cy, z: cz, h: ch, sx, sy, sz, drop, theme, rough: THEMES[theme].rough * (type === 8 ? 0.4 : 0.9), p0: r.range(-1, 1), p1: r.next(), ou, ow, sc2,
      deep: drop > 2, liquid: liquid as Chamber['liquid'], level: drop > 2 ? cy - drop + (liquid === 'lava' ? 2.8 : 2.4) : cy + 0.0,
      sig, name: `${r.pick(ADJ)} ${SHAPES[type]}`, layout, pils,
    });
    return true;
  }
}

// ---------------------------------------------------------------- queries
/** interpolate an edge at arc length s */
export function edgeAt(e: Edge, s: number): { x: number; y: number; z: number; h: number; hw: number; ht: number; k: number; slope: number; dist: number; i: number } {
  const S = e.S;
  s = clamp(s, 0, e.len);
  let i = clamp(Math.floor((s / e.len) * (S.length - 1)), 0, S.length - 2);
  while (i > 0 && S[i].s > s) i--;
  while (i < S.length - 2 && S[i + 1].s < s) i++;
  const a = S[i], b = S[i + 1], t = clamp((s - a.s) / (b.s - a.s || 1), 0, 1);
  const dh = Math.atan2(Math.sin(b.h - a.h), Math.cos(b.h - a.h));
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), h: a.h + dh * t, hw: lerp(a.hw, b.hw, t), ht: lerp(a.ht, b.ht, t), k: lerp(a.k, b.k, t), slope: lerp(a.slope, b.slope, t), dist: lerp(a.dist, b.dist, t), i };
}

/** closest point on an edge. lat > 0 is to the right of travel */
export function project(e: Edge, x: number, y: number, z: number, hint = -1): { s: number; lat: number; d: number; i: number; y: number } {
  const S = e.S;
  let best = 1e9, bi = 0, bt = 0;
  const lo = hint >= 0 ? Math.max(0, hint - 14) : 0, hi = hint >= 0 ? Math.min(S.length - 1, hint + 18) : S.length - 1;
  for (let i = lo; i < hi; i++) {
    const a = S[i], b = S[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1);
    const ex = x - a.x - dx * t, ez = z - a.z - dz * t, ey = (y - a.y - (b.y - a.y) * t) * 1.3;
    const d = ex * ex + ez * ez + ey * ey;
    if (d < best) { best = d; bi = i; bt = t; }
  }
  const a = S[bi], b = S[bi + 1];
  const h = Math.atan2(b.x - a.x, b.z - a.z);
  const px = x - lerp(a.x, b.x, bt), pz = z - lerp(a.z, b.z, bt);
  return { s: lerp(a.s, b.s, bt), lat: -px * Math.cos(h) + pz * Math.sin(h), d: Math.sqrt(best), i: bi, y: lerp(a.y, b.y, bt) };
}
