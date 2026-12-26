/* Strikes that the network has put in the wrong place (26 Dec 2026).

   Blitzortung works a stroke's place out from the instants at which its stations heard it. Several of its computers do so for the
   same stroke, each with stations of its own, so a real one comes two or three times at about the same spot. Where few stations
   heard it, or one of them heard another stroke, the place can come out a thousand kilometres off. On the evening of 26 December
   61 dots lay scattered between Iberia and Ireland, and the storm map had no risk there: no two computers agreed on any of them,
   and one in four had the very instant of another, hundreds of kilometres away.

   So a strike stays when
     - two computers agree on its place (the same instant, within 40 km), and no more of them put that instant's stroke elsewhere;
     - or such strikes fell within 400 km of it in the hour and a half before or after, one at least for every six of the rest there
       (one pair that agrees by chance is no proof for a whole field of errors: 22:24 that evening);
     - or two others fell within 30 km of it in the half hour before or after (a storm where only one computer listens).
   One whose instant another place has too, over 100 km away, needs a strike of the first kind within 25 km and half an hour.

   Tried on 40 days (17 Nov to 26 Dec 2026), 671,833 strikes. In the box that the Met Office's own network covers it heard 51 % of
   those that stay, and 2 of the 37 left out. Of all, 0.5 % are left out: one or two in a thousand over Europe, one in twenty over
   the open Atlantic, most of the few over the Sahara.

   The archive on the disk keeps every strike as it came (index.js); this is asked when they are read, and as they come in. */

/** Where this can be told: the storm model's map, but for the Near East, where one computer alone places most strokes even in the
    thick of a storm (two agree on 0 to 25 in 100 there, on 50 to 95 elsewhere). In other places every strike stays. */
const AREA = { s: 13, n: 75, w: -46, e: 62 };
const inArea = (la, lo) => la >= AREA.s && la <= AREA.n && lo >= AREA.w && lo <= AREA.e && !(la < 40 && lo >= (la < 35 ? 30 : 35));
const SAME_MS = 12;                                             // the same stroke's instant, worked out twice
const OWN_KM = 40, ELSEWHERE_KM = 100;
const MIN = 60e3;
const ABOUT = { km: 400, ms: 90 * MIN, rest: 6, enough: 12 }, CLOSE = { km: 25, ms: 30 * MIN }, GROUP = { km: 30, ms: 30 * MIN, need: 2 };
/** How long a strike may still find company: what an answer about an hour needs on either side of it. */
export const COMPANY_MS = ABOUT.ms;

const RAD = Math.PI / 180;
const km = (a, b) => {
  const x = (b.lo - a.lo) * RAD * Math.cos(((a.la + b.la) / 2) * RAD), y = (b.la - a.la) * RAD;
  return 6371 * Math.sqrt(x * x + y * y);
};

/* Strikes by time (an hour and a half) and place (4 degrees of latitude by 8 of longitude), to find those round another. */
const DLA = 4, DLO = 8;
class Cells {
  constructor() { this.of = new Map(); }
  add(r) {
    const T = Math.floor(r.t / ABOUT.ms), k = (Math.floor(r.la / DLA) + 32) * 128 + Math.floor(r.lo / DLO) + 64;
    let band = this.of.get(T);
    if (!band) this.of.set(T, band = new Map());
    const c = band.get(k);
    if (c) c.push(r); else band.set(k, [r]);
  }
  /** Runs fn on every strike within `far` of r, but for its own stroke's, until one makes it say true. */
  some(r, far, fn) {
    const T0 = Math.floor((r.t - far.ms) / ABOUT.ms), T1 = Math.floor((r.t + far.ms) / ABOUT.ms), da = far.km / 111;
    const A0 = Math.floor((r.la - da) / DLA), A1 = Math.floor((r.la + da) / DLA);
    const dl = da / Math.cos(Math.min(80, Math.abs(r.la) + da) * RAD), O0 = Math.floor((r.lo - dl) / DLO), O1 = Math.floor((r.lo + dl) / DLO);
    for (let T = T0; T <= T1; T += 1) {
      const band = this.of.get(T);
      if (!band) continue;
      for (let a = A0; a <= A1; a += 1) {
        for (let o = O0; o <= O1; o += 1) {
          for (const q of band.get((a + 32) * 128 + o + 64) || []) {
            const dt = Math.abs(q.t - r.t);
            if (dt > 60 && dt <= far.ms && km(q, r) <= far.km && fn(q)) return true;
          }
        }
      }
    }
    return false;
  }
  /** Forgets what is older. */
  prune(cut) { for (const T of this.of.keys()) if ((T + 1) * ABOUT.ms < cut) this.of.delete(T); }
}

export class Placed {
  constructor() {
    this.sure = new Cells();                                    // two computers agree on them
    this.rest = new Cells();
    this.instants = new Map();                                  // by a fortieth of a second: the strikes of an instant
    this.waiting = [];                                          // heard, and not to be shown so far
    this.pruned = 0;
  }

  /** Takes a strike in; returns it with those of its instant that two computers agree on only now. */
  add(t, la, lo) {
    const r = { t, la, lo, own: 1, off: 0, sure: false, shown: false }, k = Math.floor(t / 25), mates = [];
    for (let i = k - 1; i <= k + 1; i += 1) {
      for (const q of this.instants.get(i) || []) {
        if (Math.abs(q.t - t) > SAME_MS) continue;
        const d = km(q, r);
        if (d <= OWN_KM) { r.own += 1; q.own += 1; mates.push(q); } else if (d > ELSEWHERE_KM) { r.off += 1; q.off += 1; }
      }
    }
    const at = this.instants.get(k);
    if (at) at.push(r); else this.instants.set(k, [r]);
    const now = [];
    for (const q of [r, ...mates]) if (!q.sure && q.own >= 2 && q.own > q.off) { q.sure = true; this.sure.add(q); now.push(q); }
    if (!r.sure) this.rest.add(r);
    return { r, now };
  }

  /** May it be shown, by what is known so far? */
  stays(r) {
    if (r.sure && r.own > r.off) return true;
    if (r.off) return this.sure.some(r, CLOSE, () => true);
    const agreed = new Set(), others = new Set();                // by their instants
    if (this.sure.some(r, ABOUT, (q) => agreed.add(Math.round(q.t / 60)).size >= ABOUT.enough)) return true;
    let rest = 1;                                               // itself
    if (agreed.size && !this.rest.some(r, ABOUT, (q) => !q.sure && (rest += 1) > ABOUT.rest * agreed.size)) return true;
    return this.rest.some(r, GROUP, (q) => others.add(Math.round(q.t / 60)).size >= GROUP.need);
  }

  /** A strike just heard: those that may be shown now, [[ms, lat, lon], …]: itself, and any that had waited for company. */
  take(t, la, lo) {
    if (!inArea(la, lo)) return [[t, la, lo]];
    const { r, now } = this.add(t, la, lo), out = [];
    const show = (q) => { q.shown = true; out.push([q.t, q.la, q.lo]); };
    if (this.stays(r)) show(r); else this.waiting.push(r);
    if (now.length || !r.sure) {                                // new company for those that wait
      const cut = t - ABOUT.ms;
      this.waiting = this.waiting.filter((q) => {
        if (q.shown || q.t < cut) return false;
        if (q === r || !this.stays(q)) return true;
        show(q);
        return false;
      });
    }
    if (t > this.pruned + 10 * MIN) {
      this.pruned = t;
      const cut = t - ABOUT.ms - 10 * MIN;
      this.sure.prune(cut); this.rest.prune(cut);
      for (const k of this.instants.keys()) if (k * 25 < cut) this.instants.delete(k);
    }
    return out;
  }

  /** What was heard before a start: `list` of [ms, lat, lon] and what `placed` said of each. */
  seed(list, stay) {
    const rs = list.map(([t, la, lo]) => (inArea(la, lo) ? this.add(t, la, lo).r : null));
    rs.forEach((r, i) => { if (r) { r.shown = !!stay[i]; if (!r.shown) this.waiting.push(r); } });
  }
}

/** Which strikes stay, 1 or 0 for each of `list` [[ms, lat, lon], …] (any order; with COMPANY_MS more on either side of what is asked). */
export function placed(list) {
  const P = new Placed(), stay = new Uint8Array(list.length).fill(1);
  const rs = list.map(([t, la, lo]) => (inArea(la, lo) ? P.add(t, la, lo).r : null));
  rs.forEach((r, i) => { if (r) stay[i] = P.stays(r) ? 1 : 0; });
  return stay;
}
