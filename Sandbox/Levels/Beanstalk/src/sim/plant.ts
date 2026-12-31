import { Vector3 } from "three";
import { extent, HALF_H, HALF_W, PERIMETER, profileAt, wrapU } from "./profile";
import {
  type Frame,
  LeafBridge,
  makeFrame,
  makePoint,
  Stem,
} from "./surface";

export type Variant = "upright" | "vine";

export const SUN = new Vector3(0.46, 0.76, 0.4).normalize();
const UP = new Vector3(0, 1, 0);
const TAU = Math.PI * 2;
const BRANCH_SCALE = 0.84;

export function makeRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (x: number, a: number, b: number) =>
  x < a ? a : x > b ? b : x;
const ease = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const wrapPi = (a: number) => a - TAU * Math.round(a / TAU);

export type HazardKind = "caterpillar" | "aphids" | "beetle" | "fruit";
export interface HazardSite {
  kind: HazardKind;
  stem: Stem;
  s: number;
  u: number;
  seed: number;
}
export interface LeafSite {
  stem: Stem;
  s: number;
  pos: Vector3;
  dir: Vector3; // the way the blade points
  up: Vector3; // blade normal
  size: number;
  shape: number;
  born: number;
  folded: boolean;
}

export interface Section {
  id: number;
  stem: string;
  title: string;
  note: string;
  s0: number;
  s1: number;
  y0: number;
  y1: number;
  yMin: number;
  yMax: number;
  enters: string;
  forks: string[];
  landings: string[];
  stop: string;
  bridge: string;
  growing: boolean;
}

type Road = "leader" | "up" | "down" | "out";
interface Phase {
  k: "split" | "coil" | "swap" | "over" | "merge";
  title: string;
  note: string;
  rho?: number;
  climb?: number;
  angle?: number;
  road?: Road;
  sign?: number;
  a?: number;
  b?: number;
  onto?: Stem;
}

interface Roller {
  n: Vector3;
  w: number;
  pref: number;
}

const f1 = makeFrame();
const f2 = makeFrame();
const v1 = new Vector3();
const v2 = new Vector3();
const v3 = new Vector3();

/** Carry a normal along the curve and ease it toward a wanted direction. */
function roll(r: Roller, t: Vector3, want: Vector3, max: number) {
  r.n.addScaledVector(t, -r.n.dot(t)).normalize();
  v1.copy(want).addScaledVector(t, -want.dot(t));
  const strength = v1.length();
  let target = 0;
  if (strength > 0.05) {
    v2.crossVectors(t, r.n);
    let e = Math.atan2(v1.dot(v2), v1.dot(r.n));
    if (Math.abs(e) > 2.3) e = Math.abs(e) * r.pref;
    target = clamp(e * 0.06, -max, max) * Math.min(1, strength * 2.2);
  }
  r.w += (target - r.w) * 0.12;
  v2.crossVectors(t, r.n);
  r.n
    .multiplyScalar(Math.cos(r.w))
    .addScaledVector(v2, Math.sin(r.w))
    .normalize();
}

class Grower {
  stem: Stem;
  phases: Phase[];
  pi = 0;
  q = 0;
  turned = 0;
  sp: number;
  phi: number;
  rho = 0;
  dir: number;
  vs = 1;
  vw = 0;
  vr = 0;
  as = 0;
  aw = 0;
  ar = 0;
  roller: Roller;
  cur = new Vector3();
  prev: Vector3 | null = null;
  acc = 0;
  rate = 1.7;
  scale = 0.99;
  lip = 0;
  section: Section | null = null;
  sign = 0;
  weave: { sp: number; phi: number; rho: number; vs: number; vr: number; th: number } | null = null;
  landSide = 0;
  constructor(
    stem: Stem,
    phases: Phase[],
    sp: number,
    phi: number,
    dir: number,
    n: Vector3,
  ) {
    this.stem = stem;
    this.phases = phases;
    this.sp = sp;
    this.phi = phi;
    this.dir = dir;
    this.roller = { n: n.clone(), w: 0, pref: dir };
  }
}

export class Plant {
  variant: Variant;
  seed: number;
  rng: () => number;
  stems: Stem[] = [];
  leader: Stem;
  bridges: LeafBridge[] = [];
  pending: LeafBridge[] = [];
  sections: Section[] = [];
  leafSites: LeafSite[] = [];
  hazardSites: HazardSite[] = [];
  ticks = 0;
  frac = 0;
  revision = 0;
  /** contacts that happened outside a planned approach (for diagnostics) */
  strays = 0;
  private growers: Grower[] = [];
  private waiting: {
    from: Stem;
    to: Stem;
    toS: number;
    toU: number;
    section: Section;
    no: number;
  }[] = [];
  private U: number[] = [];
  private u = new Vector3(0, 1, 0);
  private t = new Vector3();
  private p = new Vector3();
  private om = new Vector3();
  private leadRoll: Roller;
  private rollGoal = 0;
  private inverted = false;
  private lip = 0;
  private quiet = true;
  private events: { at: number; run: () => void }[] = [];
  private lipZones: [number, number][] = [];
  private nextModule = 0;
  private moduleIndex = 0;
  private lastKind = "";
  private want = new Vector3();
  private wantUntil = 0;
  private sunAz = Math.atan2(SUN.z, SUN.x);
  private branchNo = 0;
  private bridgeNo = 0;
  private leadSection!: Section;
  private hash = new Map<number, number[]>();
  private nextLeaf: number[] = [];
  private nextHazard: number[] = [];

  constructor(variant: Variant, seed: number) {
    this.variant = variant;
    this.seed = seed;
    this.rng = makeRng(seed * 7919 + (variant === "vine" ? 101 : 17));
    if (variant === "vine")
      this.t.set(Math.cos(this.sunAz), 0, Math.sin(this.sunAz));
    else this.t.set(0, 0, -1);
    this.p.set(0, 0.2, 0).addScaledVector(this.t, -14);
    this.want.copy(this.t);
    this.leadRoll = { n: UP.clone(), w: 0, pref: 1 };
    this.leader = this.addStem("Main stalk");
    this.leadSection = this.openSection(
      this.leader,
      "Root ramp",
      "A thick root lies along the ground, then bends upward into the stalk.",
      "Ground, start of the route",
    );
    this.nextModule = variant === "vine" ? 95 : 150;
    this.pushLeader();
  }

  private addStem(name: string) {
    const st = new Stem(this.stems.length, name, this.rng());
    this.stems.push(st);
    this.nextLeaf.push(name === "Main stalk" ? 70 : 34);
    this.nextHazard.push(name === "Main stalk" ? 150 : 80);
    return st;
  }

  // ---------------------------------------------------------------- queries

  private key(x: number, y: number, z: number) {
    return (
      (Math.floor(x / 12) + 2048) * 16777216 +
      (Math.floor(y / 12) + 2048) * 4096 +
      (Math.floor(z / 12) + 2048)
    );
  }

  private index(st: Stem) {
    const i = st.count - 1;
    if (i % 2) return;
    st.sample(i, f1);
    const k = this.key(f1.p.x, f1.p.y, f1.p.z);
    let a = this.hash.get(k);
    if (!a) this.hash.set(k, (a = []));
    a.push(st.index, i);
  }

  /** Visit grown samples near a point (up to about `r` metres away). */
  near(
    p: Vector3,
    r: number,
    visit: (st: Stem, i: number, f: Frame, d2: number) => void,
  ) {
    const n = Math.ceil(r / 12);
    for (let x = -n; x <= n; x++)
      for (let y = -n; y <= n; y++)
        for (let z = -n; z <= n; z++) {
          const a = this.hash.get(
            this.key(p.x + x * 12, p.y + y * 12, p.z + z * 12),
          );
          if (!a) continue;
          for (let i = 0; i < a.length; i += 2) {
            const st = this.stems[a[i]];
            if (a[i + 1] > st.length) continue;
            st.sample(a[i + 1], f2);
            const d2 = f2.p.distanceToSquared(p);
            if (d2 < r * r) visit(st, a[i + 1], f2, d2);
          }
        }
  }

  nearest(p: Vector3, r: number): { stem: Stem; s: number; d: number } | null {
    let best = r * r;
    let stem: Stem | null = null;
    let s = 0;
    this.near(p, r, (st, i, _f, d2) => {
      if (d2 < best) {
        best = d2;
        stem = st;
        s = i;
      }
    });
    return stem ? { stem, s, d: Math.sqrt(best) } : null;
  }

  /** Approximate gap between a point and the closest stalk skin. */
  clearance(p: Vector3, r = 16): number {
    let best = r;
    this.near(p, r, (_st, _i, f, d2) => {
      const d = Math.sqrt(d2);
      v3.subVectors(p, f.p);
      const c = d - extent(v3.dot(f.b), v3.dot(f.n), f.scale);
      if (c < best) best = c;
    });
    return best;
  }

  // ---------------------------------------------------------------- sections

  private openSection(
    st: Stem,
    title: string,
    note: string,
    enters: string,
  ): Section {
    const src = st.count ? st : st.parent;
    const y = src
      ? src.sample(st.count ? st.count - 1 : st.forkS, f1).p.y
      : 0;
    const s0 = Math.max(0, st.count - 1);
    const sec: Section = {
      id: this.sections.length + 1,
      stem: st.name,
      title,
      note,
      s0,
      s1: s0,
      y0: y,
      y1: y,
      yMin: y,
      yMax: y,
      enters,
      forks: [],
      landings: [],
      stop: "",
      bridge: "",
      growing: true,
    };
    this.sections.push(sec);
    this.revision++;
    return sec;
  }

  private touch(sec: Section, st: Stem) {
    const y = st.sample(st.count - 1, f1).p.y;
    sec.s1 = st.count - 1;
    sec.y1 = y;
    sec.yMin = Math.min(sec.yMin, y);
    sec.yMax = Math.max(sec.yMax, y);
  }

  private leaderSection(title: string, note: string) {
    const prev = this.leadSection;
    prev.growing = false;
    this.leadSection = this.openSection(
      this.leader,
      title,
      note,
      `Continues from section ${prev.id}`,
    );
  }

  // ---------------------------------------------------------------- growth

  /** Grow by a distance measured along the main stalk. */
  advance(metres: number) {
    this.frac += metres;
    let guard = 0;
    while (this.frac >= 1 && guard++ < 400) {
      this.frac -= 1;
      this.tick();
    }
    this.frac = Math.min(this.frac, 1);
    for (const st of this.stems) {
      if (st.growing || st.length < st.lenCur)
        st.length = st.lenPrev + (st.lenCur - st.lenPrev) * this.frac;
    }
  }

  private tick() {
    this.ticks++;
    for (const st of this.stems) {
      st.lenPrev = st.lenCur;
      st.length = st.lenCur;
    }
    this.pushLeader();
    for (const g of [...this.growers]) {
      g.acc += g.rate;
      while (g.acc >= 1) {
        g.acc -= 1;
        if (!this.stepBranch(g)) {
          if (!g.stem.growing) break;
          g.acc = 0;
          break;
        }
      }
    }
    for (const st of this.stems) {
      // everything visible is one whole sample behind the newest one
      const g = this.growers.find((x) => x.stem === st);
      if (st.growing)
        st.lenCur = Math.max(
          st.lenCur,
          Math.max(0, st.count - 2 + (g ? g.acc : 0)),
        );
      else st.lenCur = st.count - 1;
    }
    this.openWaiting();
  }

  private pushLeader() {
    const L = this.leader;
    const s = L.count;
    const vine = this.variant === "vine";

    for (let i = 0; i < this.events.length; i++) {
      if (this.events[i].at <= s) {
        const e = this.events.splice(i, 1)[0];
        i--;
        e.run();
      }
    }
    // let every branch finish its journey before the next arrangement begins
    if (
      s >= this.nextModule &&
      this.growers.length === 0 &&
      this.waiting.length === 0
    )
      this.startModule(s);

    // heading
    if (vine) {
      if (s > 34 && s >= this.wantUntil) {
        const r = this.rng;
        const swing = (r() * 2 - 1) * 1.15;
        const first = s < 60;
        const el = first
          ? 0.62
          : r() < 0.2
            ? -0.08 - r() * 0.3
            : 0.42 + r() * 0.72;
        const az = this.sunAz + swing;
        this.want.set(
          Math.cos(az) * Math.cos(el),
          Math.sin(el),
          Math.sin(az) * Math.cos(el),
        );
        this.wantUntil = s + 55 + r() * 55;
      }
    } else if (s > 34) this.want.copy(UP);

    v1.crossVectors(this.t, this.want);
    const ang = Math.atan2(v1.length(), this.t.dot(this.want));
    const kmax = vine ? 1 / 74 : 1 / 46;
    if (v1.lengthSq() > 1e-10) v1.normalize();
    const kt = Math.min(kmax, ang * (vine ? 0.05 : 0.03));
    this.om.multiplyScalar(0.91).addScaledVector(v1, kt * 0.09);
    if (!vine && s > 60 && ang < 0.0008) {
      this.t.copy(UP);
      this.om.set(0, 0, 0);
    }
    const w = this.om.length();
    if (w > 1e-9) {
      v2.copy(this.om).divideScalar(w);
      this.t.applyAxisAngle(v2, w).normalize();
      this.u.applyAxisAngle(v2, w);
    }
    this.u.addScaledVector(this.t, -this.u.dot(this.t)).normalize();
    if (s > 1) this.p.addScaledVector(this.t, 1);

    // which way the road face looks
    if (vine) {
      v3.set(0, this.inverted ? -1 : 1, 0);
    } else {
      v2.crossVectors(this.t, this.u);
      v3.copy(this.u)
        .multiplyScalar(Math.cos(this.rollGoal))
        .addScaledVector(v2, Math.sin(this.rollGoal));
    }
    this.want2.copy(v3);
    roll(this.leadRoll, this.t, this.want2, 0.062);

    let lipT = s > 40 ? 1 : 0;
    for (const z of this.lipZones) if (s > z[0] && s < z[1]) lipT = 0;
    this.lip += (lipT - this.lip) * 0.1;

    const scale = 1.13 + 0.42 * Math.exp(-s / 38);
    L.push(this.p, this.t, this.leadRoll.n, scale, this.lip);
    this.U.push(this.u.x, this.u.y, this.u.z);
    this.index(L);
    this.touch(this.leadSection, L);
    this.dress(L);
  }
  private want2 = new Vector3();

  /** Point and axes of the main stalk's untwisted frame. */
  private axis(s: number, p: Vector3, t: Vector3, u: Vector3, v: Vector3) {
    this.leader.frameAt(s, f1);
    p.copy(f1.p);
    t.copy(f1.t);
    const i = Math.min(this.U.length / 3 - 2, Math.max(0, Math.floor(s)));
    const q = clamp(s - i, 0, 1);
    const U = this.U;
    const k = i * 3;
    u.set(
      U[k] + (U[k + 3] - U[k]) * q,
      U[k + 1] + (U[k + 4] - U[k + 1]) * q,
      U[k + 2] + (U[k + 5] - U[k + 2]) * q,
    );
    u.addScaledVector(t, -u.dot(t)).normalize();
    v.crossVectors(t, u);
  }

  private axP = new Vector3();
  private axT = new Vector3();
  private axU = new Vector3();
  private axV = new Vector3();

  private place(sp: number, phi: number, rho: number, out: Vector3) {
    this.axis(sp, this.axP, this.axT, this.axU, this.axV);
    return out
      .copy(this.axP)
      .addScaledVector(this.axU, rho * Math.cos(phi))
      .addScaledVector(this.axV, rho * Math.sin(phi));
  }

  /** Returns false when the branch could not grow this step. */
  private stepBranch(g: Grower): boolean {
    const L = this.leader;
    if (g.sp + 3 > L.count - 1) return false;
    let ph = g.phases[g.pi];

    // phase changes
    const next =
      (ph.k === "split" && (g.rho > ph.rho! - 5 || (g.rho > 13 && g.q > 95))) ||
      ((ph.k === "coil" || ph.k === "over" || ph.k === "swap") &&
        g.turned >= ph.angle! &&
        (g.phases[g.pi + 1].k !== "merge" ||
          g.phases[g.pi + 1].onto !== undefined ||
          this.sideAhead(g) ||
          g.turned > ph.angle! + 3.6));
    if (next) {
      const before = g.phases[g.pi].title;
      g.pi++;
      g.q = 0;
      g.turned = 0;
      ph = g.phases[g.pi];
      if (ph.title !== before && g.stem.count > 2) {
        const old = g.section!;
        old.growing = false;
        g.section = this.openSection(
          g.stem,
          ph.title,
          ph.note,
          `Continues from section ${old.id}`,
        );
      }
    }

    // wanted velocity in stalk-relative coordinates: along, around, outward
    this.axis(g.sp, this.axP, this.axT, this.axU, this.axV);
    let s = 1;
    let w = 0;
    let r = 0;
    const toRho = (goal: number, k = 0.035, m = 0.5) =>
      clamp((goal - g.rho) * k, -m, m);
    let road: Road = "leader";
    if (ph.k === "split") {
      r = Math.min(
        0.52,
        0.02 * g.q + 0.05,
        Math.max(0.08, (ph.rho! - g.rho) * 0.034),
      );
      s = Math.sqrt(1 - r * r);
    } else if (ph.k === "coil") {
      road = ph.road ?? "up";
      r = toRho(ph.rho!);
      w = g.dir * Math.cos(ph.climb!);
      s = Math.sin(ph.climb!);
    } else if (ph.k === "swap") {
      road = "up"; // followed exactly, see below
    } else if (ph.k === "over") {
      road = "up";
      const upA = Math.atan2(this.axV.y, this.axU.y);
      const th = g.phi - upA;
      const c = Math.cos(th); // 1 directly above, -1 directly below
      const goal =
        (ph.a! * ph.b!) /
        Math.sqrt(
          (ph.a! * c) ** 2 + (ph.b! * Math.sin(th)) ** 2,
        );
      r = toRho(goal, 0.07);
      w = g.dir * Math.cos(ph.climb!);
      s = Math.sin(ph.climb!);
    } else {
      const contact = (HALF_W * 1.13 + HALF_W * BRANCH_SCALE) * 0.98;
      let goalPhi = g.phi;
      let goalRho = contact - 4;
      let fw = 0;
      let fr = 0;
      let fs = 1;
      if (
        ph.onto &&
        !ph.onto.growing &&
        this.matchS(ph.onto, g.sp + 1) > ph.onto.count - 50
      )
        ph.onto = undefined; // too late to join it: make for the main stalk
      if (ph.onto) {
        const A = ph.onto;
        // walk along the other branch to the matching height
        let i = Math.min(A.count - 2, Math.max(0, this.matchS(A, g.sp + 1)));
        const P = A.polar;
        if (A.count - 1 < i + 3) return false;
        const j = i * 3;
        A.sample(i, f2);
        if (!g.sign) g.sign = v2.subVectors(here0(g), f2.p).dot(f2.b) > 0 ? 1 : -1;
        const side = g.sign;
        const D = HALF_W * BRANCH_SCALE * 2;
        const far = Math.abs(wrapPi(P[j + 1] - g.phi)) > 0.5 ? 1.2 : 0.72;
        v2.copy(f2.p).addScaledVector(f2.b, side * D * far).sub(this.axP);
        v2.addScaledVector(this.axT, -v2.dot(this.axT));
        goalPhi = Math.atan2(v2.dot(this.axV), v2.dot(this.axU));
        goalRho = v2.length();
        i = Math.min(i, A.count - 3);
        const ds = P[j + 3] - P[j] || 0.01;
        const dw = wrapPi(P[j + 4] - P[j + 1]) * goalRho;
        const dr = P[j + 5] - P[j + 2];
        const l = Math.hypot(ds, dw, dr) || 1;
        fs = ds / l;
        fw = dw / l;
        fr = dr / l;
        road = "up";
        v3.copy(f2.n);
        this.want2.copy(v3);
      } else {
        L.frameAt(g.sp + 2, f2);
        const a = Math.atan2(f2.b.dot(this.axV), f2.b.dot(this.axU));
        const e1 = wrapPi(a - g.phi);
        const e2 = wrapPi(a + Math.PI - g.phi);
        // keep turning the way it was already turning
        const cost = (e: number) => Math.abs(e) + (e * g.dir < -0.2 ? 1.4 : 0);
        if (g.landSide === 0) g.landSide = cost(e1) < cost(e2) ? 1 : -1;
        goalPhi = g.phi + (g.landSide === 1 ? e1 : e2);
        if (Math.abs(wrapPi(goalPhi - g.phi)) > 0.55) goalRho = 19;
      }
      const e = wrapPi(goalPhi - g.phi) * Math.max(8, g.rho);
      w = fw + clamp(e * 0.026, -0.8, 0.8);
      r = fr + toRho(goalRho, ph.onto ? 0.05 : 0.045, 0.42);
      s = Math.max(0.25, fs);
      if (!ph.onto) s = Math.sqrt(Math.max(0.12, 1 - w * w - r * r));
    }
    let l = Math.hypot(s, w, r) || 1;
    s /= l;
    w /= l;
    r /= l;

    // ease velocity toward the wanted one: bounded curvature, no kinks
    const lim = 0.0215;
    let ds = (s - g.vs) * 0.075;
    let dw = (w - g.vw) * 0.075;
    let dr = (r - g.vr) * 0.075;
    l = Math.hypot(ds, dw, dr);
    if (l > lim) {
      ds *= lim / l;
      dw *= lim / l;
      dr *= lim / l;
    }
    g.as += (ds - g.as) * 0.2;
    g.aw += (dw - g.aw) * 0.2;
    g.ar += (dr - g.ar) * 0.2;
    g.vs += g.as;
    g.vw += g.aw;
    g.vr += g.ar;
    l = Math.hypot(g.vs, g.vw, g.vr);
    g.vs /= l;
    g.vw /= l;
    g.vr /= l;

    const here = g.cur.lengthSq() || g.prev ? g.cur : this.place(g.sp, g.phi, g.rho, g.cur);
    const ahead = new Vector3();
    let h = 1;
    let nsp = 0;
    let nphi = 0;
    let nrho = 0;
    if (ph.k === "swap") {
      // One strand rises outside while the other dips inside, then they swap.
      const o = (g.weave ??= {
        sp: g.sp,
        phi: g.phi,
        rho: g.rho,
        vs: g.vs,
        vr: g.vr,
        th: 0,
      });
      const inOut = (x: number) =>
        Math.tanh(1.65 * Math.sin(x + 0.1)) / 0.929;
      const at = (th: number) => ({
        sp: g.stem.forkS + 60 + ph.a! * th + ph.sign! * ph.b! * Math.sin(th),
        rho: ph.rho! + ph.sign! * 7.3 * inOut(th),
      });
      const c0 = at(o.th - 0.02);
      const c1 = at(o.th + 0.02);
      const speed = Math.hypot(
        (c1.sp - c0.sp) / 0.04,
        (c1.rho - c0.rho) / 0.04,
        at(o.th).rho,
      );
      let th = o.th;
      for (let k = 0; k < 3; k++) {
        const q = g.q + h;
        th = o.th + h / speed;
        const m = ease(q / 78);
        const c = at(th);
        const glide = 40 * (1 - Math.exp(-q / 40));
        nsp = o.sp + o.vs * q + (c.sp - o.sp - o.vs * q) * m;
        nphi = o.phi + g.dir * th * m;
        nrho = o.rho + o.vr * glide + (c.rho - o.rho - o.vr * glide) * m;
        this.place(nsp, nphi, nrho, ahead);
        h /= Math.max(0.2, ahead.distanceTo(here));
      }
      o.th = th;
      g.vs = nsp - g.sp;
      g.vw = (nphi - g.phi) * nrho;
      g.vr = nrho - g.rho;
      g.as = g.aw = g.ar = 0;
    } else for (let k = 0; k < 3; k++) {
      nsp = g.sp + g.vs * h;
      nphi = g.phi + (g.vw * h) / Math.max(7, g.rho);
      nrho = Math.max(0, g.rho + g.vr * h);
      this.place(nsp, nphi, nrho, ahead);
      h /= Math.max(0.2, ahead.distanceTo(here));
    }

    const t = new Vector3();
    if (g.prev) t.subVectors(ahead, g.prev).normalize();
    else L.frameAt(g.sp, f1), t.copy(f1.t);

    // orientation of the road face
    if (ph.k === "merge" && ph.onto) {
      /* want2 already holds the other branch's normal */
    } else if (road === "leader") {
      L.frameAt(g.sp, f1);
      this.want2.copy(f1.n);
    } else if (road === "out") {
      this.want2.subVectors(here, this.axP).normalize();
    } else this.want2.set(0, road === "down" ? -1 : 1, 0);
    roll(g.roller, t, this.want2, 0.075);

    const lipT = ph.k === "merge" || ph.k === "split" ? 0 : 1;
    g.lip += (lipT - g.lip) * 0.08;
    g.scale += (BRANCH_SCALE - g.scale) * 0.035;
    g.stem.push(here, t, g.roller.n, g.scale, g.lip);
    g.stem.polar.push(g.sp, g.phi, g.rho);
    this.index(g.stem);
    this.touch(g.section!, g.stem);

    g.turned += Math.abs(nphi - g.phi);
    g.q += 1;
    g.prev = here.clone();
    g.cur = ahead;
    g.sp = nsp;
    g.phi = nphi;
    g.rho = nrho;

    this.dress(g.stem);
    const hit = this.contact(g);
    if (hit) {
      this.stop(g, hit.stem, hit.s, ph.k !== "merge");
      return false;
    }
    return true;
  }

  /** True when a flank of the main stalk is just ahead of a coiling tip. */
  private sideAhead(g: Grower) {
    this.axis(g.sp, this.axP, this.axT, this.axU, this.axV);
    this.leader.frameAt(g.sp + 20, f2);
    const a = Math.atan2(f2.b.dot(this.axV), f2.b.dot(this.axU));
    for (const k of [0, Math.PI]) {
      const e = wrapPi(a + k - g.phi) * g.dir;
      if (e > 1.0 && e < 1.4) return true;
    }
    return false;
  }

  /** Sample index on a branch whose stalk-relative height matches. */
  private matchS(A: Stem, sp: number) {
    let lo = 0;
    let hi = A.count - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (A.polar[m * 3] < sp) lo = m + 1;
      else hi = m;
    }
    return lo;
  }

  /** Has this tip met the edge of anything that has already grown? */
  private contact(g: Grower): { stem: Stem; s: number } | null {
    const me = g.stem;
    if (me.count < 60) return null;
    const i = me.count - 1;
    const f = me.sample(i, makeFrame());
    let best = 0.9;
    let hit: { stem: Stem; s: number } | null = null;
    this.near(f.p, 17, (st, s, o, d2) => {
      if (st === me) return;
      // a finished tip is already joined to us by its own leaf
      if (!st.growing && s > st.count - 42) return;
      if (st === me.parent && s < me.forkS + 62) return;
      if (st.parent === me.parent && st !== me.parent && s < 55) return;
      v1.subVectors(f.p, o.p);
      const d = Math.sqrt(d2);
      const c =
        d -
        extent(v1.dot(o.b), v1.dot(o.n), o.scale) -
        extent(v1.dot(f.b), v1.dot(f.n), f.scale);
      if (c < best) {
        best = c;
        hit = { stem: st, s };
      }
    });
    return hit;
  }

  private stop(g: Grower, to: Stem, atS: number, stray: boolean) {
    const me = g.stem;
    me.growing = false;
    me.lenCur = me.count - 1;
    me.landedOn = to;
    this.growers = this.growers.filter((x) => x !== g);
    if (stray) this.strays++;
    const f = me.sample(me.count - 1, makeFrame());
    const reach = atS + 26;
    const sec = g.section!;
    sec.growing = false;
    const n = ++this.bridgeNo;
    sec.stop = `Tip meets ${lower(to.name)} at ${Math.round(atS)} m along it, ${Math.round(f.p.y)} m up`;
    sec.bridge = `Leaf bridge ${n} is forming`;
    this.revision++;
    this.waiting.push({
      from: me,
      to,
      toS: reach,
      toU: this.facingU(me, to, reach),
      section: sec,
      no: n,
    });
  }

  /** The part of the other stalk that faces the same way as this road. */
  private facingU(me: Stem, to: Stem, s: number) {
    const f = me.sample(me.count - 1, makeFrame());
    const o = to.frameAt(Math.min(s, to.count - 1), makeFrame());
    v1.subVectors(f.p, o.p);
    const side = Math.sign(v1.dot(o.b)) || 1;
    const pr = { b: 0, n: 0, nb: 0, nn: 0 };
    let bestU = 0;
    let best = -9;
    for (let k = -40; k <= 40; k++) {
      const u = (k / 80) * PERIMETER * o.scale;
      profileAt(u, o.scale, 0, pr);
      const facing =
        o.b.dot(f.n) * pr.nb +
        o.n.dot(f.n) * pr.nn -
        Math.abs(u - side * 1.2) * 0.012;
      if (facing > best) {
        best = facing;
        bestU = u;
      }
    }
    return wrapU(bestU, o.scale);
  }

  /** A leaf can only finish once the stalk it reaches for has grown there. */
  private openWaiting() {
    for (const w of [...this.waiting]) {
      if (w.to.count - 1 < w.toS + 10) {
        // the stalk it reached for has itself stopped: carry on to its host
        if (!w.to.growing && w.to.landedOn) {
          const tip = w.from.sample(w.from.count - 1, makeFrame());
          const host = w.to.landedOn;
          const at = host.project(tip.p, w.to.exit?.toS ?? host.count - 30);
          w.to = host;
          w.toS = at.s + 28;
          w.toU = this.facingU(w.from, host, w.toS);
        }
        continue;
      }
      const land = Math.round(w.toS);
      w.section.bridge = `Leaf bridge ${w.no} lands on ${lower(w.to.name)} at ${land} m along it`;
      [...this.sections]
        .reverse()
        .find((x) => x.stem === w.to.name && x.s0 <= w.toS)
        ?.landings.push(`${w.from.name} at ${land} m by leaf bridge ${w.no}`);
      const leaf = new LeafBridge(w.from, w.to, w.toS, w.toU);
      w.from.exit = leaf;
      this.bridges.push(leaf);
      // nearby small leaves fold back so the new one has room to open
      for (let i = this.leafSites.length - 1; i >= 0; i--) {
        const l = this.leafSites[i];
        if (this.ticks - l.born > 700) break;
        v1.copy(l.pos).addScaledVector(l.dir, l.size * 0.6);
        for (let k = 4; k < leaf.pos.length; k += 7) {
          const p = leaf.pos[k];
          if (p.distanceToSquared(v1) < 110 || p.distanceToSquared(l.pos) < 60) {
            l.folded = true;
            break;
          }
        }
      }
      this.waiting = this.waiting.filter((x) => x !== w);
      this.revision++;
    }
  }

  private fork(
    side: number,
    dir: number,
    phases: Phase[],
    rate = 1.7,
    back = 0,
  ): Stem {
    const L = this.leader;
    // a side shoot may break out of stalk that has already grown
    const at = L.count - 1 - back;
    const no = ++this.branchNo;
    const st = this.addStem(`Branch ${no}`);
    st.parent = L;
    st.forkS = at;
    st.forkSide = side;
    L.children.push(st);
    const f = L.sample(at, makeFrame());
    this.axis(at, this.axP, this.axT, this.axU, this.axV);
    v1.copy(f.b).multiplyScalar(side);
    const phi = Math.atan2(v1.dot(this.axV), v1.dot(this.axU));
    const g = new Grower(st, phases, at, phi, dir, f.n);
    g.rate = rate;
    g.scale = f.scale * 0.985; // starts flush with the stalk it leaves
    g.section = this.openSection(
      st,
      phases[0].title,
      phases[0].note,
      `Splits from main stalk at ${at} m, ${Math.round(f.p.y)} m up`,
    );
    this.leadSection.forks.push(`${st.name} at ${at} m`);
    this.growers.push(g);
    return st;
  }

  // ---------------------------------------------------------------- modules

  private startModule(s: number) {
    const vine = this.variant === "vine";
    const script = vine
      ? ["weave", "under", "coil", "ladder", "drift", "roll"]
      : ["coil", "twist", "weave", "ladder", "roll", "rise"];
    let kind = script[this.moduleIndex];
    if (!kind) {
      const pool = script.filter((k) => k !== this.lastKind);
      kind = pool[Math.floor(this.rng() * pool.length)];
    }
    this.moduleIndex++;
    this.lastKind = kind;
    const r = this.rng;
    const side = r() < 0.5 ? 1 : -1;
    const dir = r() < 0.5 ? 1 : -1;
    const deg = Math.PI / 180;
    const zone = (at: number) => this.lipZones.push([at - 16, at + 58]);
    const at = s + 26;
    this.inverted = false;
    this.quiet = false;

    if (kind === "coil") {
      this.leaderSection(
        "Coil core",
        "The stalk runs on while a branch winds around it.",
      );
      zone(at);
      const turns = (vine ? 1.05 : 1.25) + r() * 0.3;
      this.events.push({
        at,
        run: () =>
          this.fork(side, dir, [
            { k: "split", rho: 22, title: "Spiral ramp", note: "Peels off and coils around the main stalk as a banked climbing ramp." },
            { k: "coil", rho: 22, climb: (vine ? 44 : 35) * deg, angle: turns * TAU, road: "up", title: "Spiral ramp", note: "" },
            { k: "merge", title: "Spiral exit", note: "Turns parallel to the main stalk and closes in on its edge." },
          ]),
      });
      this.nextModule = s + (vine ? 290 : 315);
    } else if (kind === "roll") {
      this.leaderSection(
        "Inverter core",
        "The stalk runs on inside a coil that turns upside down.",
      );
      zone(at);
      this.events.push({
        at,
        run: () =>
          this.fork(side, dir, [
            { k: "split", rho: 23, title: "Tilting ramp", note: "Splits away, tilts and starts climbing around the stalk." },
            { k: "coil", rho: 23, climb: (vine ? 42 : 33) * deg, angle: 1.9, road: "up", title: "Tilting ramp", note: "" },
            { k: "coil", rho: 23, climb: (vine ? 42 : 36) * deg, angle: 4.6, road: "down", title: "Upside-down coil", note: "The road face rolls through 180 degrees and is driven hanging beneath the branch." },
            { k: "coil", rho: 23, climb: (vine ? 44 : 38) * deg, angle: 1.7, road: "up", title: "Righting twist", note: "A second half-roll brings the road face back on top." },
            { k: "merge", title: "Righting twist", note: "" },
          ]),
      });
      this.nextModule = s + (vine ? 320 : 345);
    } else if (kind === "weave") {
      this.leaderSection(
        "Weave core",
        "Two branches pass over and under each other around the stalk.",
      );
      zone(at);
      const angle = Math.PI * (vine ? 2.5 : 3.05);
      const strand = (over: boolean): Phase[] => {
        const note = vine
          ? over
            ? "Crosses over the stalk and the other strand, drops beneath them, then climbs back over."
            : "Dips beneath the stalk and the other strand, climbs over them, then drops below again."
          : over
            ? "Passes over the outside of the other strand, drops and ducks under it, then climbs back over."
            : "Ducks under the other strand, climbs over the outside of it, then drops back under.";
        const title = over ? "Over strand" : "Under strand";
        return vine
          ? [
              { k: "split", rho: 17, title, note },
              { k: "over", a: 18, b: 14.5, climb: 52 * deg, angle, title, note },
              { k: "merge", title: "Strand exit", note: "Leaves the weave and closes in on the main stalk." },
            ]
          : [
              { k: "split", rho: over ? 30 : 17, title, note },
              { k: "swap", rho: 23.2, a: 11.4, b: 16.5, sign: over ? 1 : -1, angle, title, note },
              { k: "merge", title: "Strand exit", note: "Leaves the weave and closes in on the main stalk." },
            ];
      };
      this.events.push({
        at,
        run: () => {
          this.fork(1, dir, strand(true));
          this.fork(-1, vine ? dir : -dir, strand(false));
        },
      });
      this.nextModule = s + (vine ? 330 : 335);
    } else if (kind === "ladder") {
      this.leaderSection(
        "Ladder core",
        "Two branches leave in turn. The second ends on the first.",
      );
      const gap = vine ? 66 : 58;
      const back = 52;
      zone(at);
      zone(at + gap);
      const climb = (vine ? 44 : 35) * deg;
      this.events.push({
        at,
        run: () => {
          const A = this.fork(side, dir, [
            { k: "split", rho: 28, title: "Wide spiral", note: "A broad outer coil with a long steady incline." },
            { k: "coil", rho: 28, climb, angle: 8.6, road: "up", title: "Wide spiral", note: "" },
            { k: "merge", title: "Wide spiral exit", note: "Tightens and runs in beside the main stalk." },
          ], 2.6);
          this.events.push({
            at: at + gap + back,
            run: () =>
              this.fork(
                -side,
                dir,
                [
                  { k: "split", rho: 17, title: "Inner rung", note: "A short inner coil that climbs until it touches the wide spiral." },
                  { k: "coil", rho: 16, climb, angle: 1.2, road: "up", title: "Inner rung", note: "" },
                  { k: "merge", onto: A, title: "Inner rung", note: "" },
                ],
                1.5,
                back,
              ),
          });
        },
      });
      this.nextModule = s + (vine ? 350 : 370);
    } else if (kind === "twist") {
      this.leaderSection(
        "Half twist",
        "The stalk stays straight while its road face turns halfway around it.",
      );
      this.rollGoal += dir * Math.PI * 0.98;
      this.leadRoll.pref = dir;
      this.quiet = true;
      this.nextModule = s + 95;
    } else if (kind === "under") {
      this.leaderSection(
        "Underside run",
        "The vine rolls over, so the road hangs beneath it, then rolls back.",
      );
      this.inverted = true;
      this.leadRoll.pref = dir;
      this.events.push({
        at: s + 115,
        run: () => {
          this.inverted = false;
        },
      });
      this.quiet = true;
      this.nextModule = s + 180;
    } else {
      this.leaderSection(
        vine ? "Free wander" : "Clear rise",
        vine
          ? "Open vine that bends wherever the light takes it."
          : "Bare vertical stalk with large leaves and hanging pods.",
      );
      this.quiet = true;
      this.nextModule = s + 110;
    }
  }

  // ---------------------------------------------------------------- foliage

  private dress(st: Stem) {
    const s = st.count - 1;
    const r = this.rng;
    const main = st === this.leader;
    if (s >= this.nextLeaf[st.index]) {
      const big = main ? this.quiet : true;
      this.nextLeaf[st.index] = s + (big ? 8 : 10) + r() * (big ? 8 : 12);
      const f = st.sample(s, makeFrame());
      const half = (PERIMETER * f.scale) / 2;
      let side = r() < 0.5 ? -1 : 1;
      if (!main) {
        // branches carry their leaves on the side facing away from the stalk
        this.leader.frameAt(st.polar[st.polar.length - 3], f1);
        v1.subVectors(f.p, f1.p);
        side = v1.dot(f.b) > 0 ? 1 : -1;
      }
      const u = side * half * (0.44 + r() * 0.2);
      const sp = st.surfaceAt(s, u, makePoint());
      const size = main
        ? this.quiet
          ? 10 + r() * 6
          : 5 + r() * 2.5
        : 8 + r() * 5;
      const dir = f.b
        .clone()
        .multiplyScalar(side * (0.95 + r() * 0.2))
        .addScaledVector(f.t, 0.25 + r() * 0.5)
        .addScaledVector(sp.nrm, 0.3)
        .addScaledVector(SUN, 0.35)
        .normalize();
      const up = SUN.clone()
        .addScaledVector(UP, 0.5)
        .addScaledVector(f.t, r() * 0.6 - 0.1)
        .addScaledVector(f.n, 0.2);
      up.addScaledVector(dir, -up.dot(dir)).normalize();
      this.leafSites.push({
        stem: st,
        s,
        pos: sp.pos.clone().addScaledVector(sp.nrm, -0.25),
        dir,
        up,
        size,
        shape: Math.floor(r() * 3),
        born: this.ticks,
        folded: false,
      });
    }
    if (!main && s % 3 === 0) {
      // leaves fold out of the way of a stalk growing through them
      const p = st.sample(s, f1).p;
      for (let i = this.leafSites.length - 1; i >= 0; i--) {
        const l = this.leafSites[i];
        if (this.ticks - l.born > 420) break;
        if (l.folded || l.stem === st) continue;
        v1.copy(l.pos).addScaledVector(l.dir, l.size * 0.65);
        if (v1.distanceToSquared(p) < 90) l.folded = true;
      }
    }
    if (s >= this.nextHazard[st.index]) {
      const roll = r();
      const kind: HazardKind =
        roll < 0.42
          ? "fruit"
          : roll < 0.64
            ? "caterpillar"
            : roll < 0.86
              ? "aphids"
              : "beetle";
      this.nextHazard[st.index] = s + 34 + r() * 34;
      this.hazardSites.push({
        kind,
        stem: st,
        s,
        u: (r() * 2 - 1) * 3.2,
        seed: Math.floor(r() * 1e9),
      });
    }
  }
}

const here0 = (g: Grower) => g.cur;
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export const ROAD_HALF = 3.9;
export const STALK_THICK = HALF_H * 2;
