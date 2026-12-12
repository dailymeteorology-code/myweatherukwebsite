/* ════════════════════════════════════════════════════════════════════════════
   Storm chase: the storms round you and on your route (10 Dec 2026), read from the same Met Office 1 km radar
   scans the Radar page shows (radarFeed.js crops) and the live lightning.

   • How the rain is moving: the newest scan matched against the one 30 minutes before over the 140 km round you
     (the shift that lines the two up best, found on a 2 km grid and then to a fraction of a cell). One motion
     for the area, as the cells round you are steered by the same wind.
   • Where it will be: each scan moved on with that motion (a "persistence" nowcast: the rain keeps its shape and
     strength), up to an hour ahead, and no further, as such a nowcast loses its skill after about an hour.
   • Heavy: at least 4 mm an hour of rain (the Met Office's "heavy rain"), 3 of sleet, 2 of snow (water), 0.5 of
     freezing rain. Possible hail: rain of 30 mm an hour or more (the radar's top band), or 16 or more with
     lightning within 10 km in the last 15 minutes. The radar cannot see hail itself, so it is always "possible".

   Plain functions with nothing of the page in them; the map projection is handed in (lib/ukRadar laea), so they
   are tested on their own. Points are lat, lon; the radar's grid is metres (x east, y north).
   ════════════════════════════════════════════════════════════════════════════ */
import { bearing, compass, metres, mph5 } from './chaseNav.js';

export const HORIZON_S = 3600;                       // how far ahead the nowcast is trusted
export const HEAVY = [4, 3, 2, 0.5];                 // mm/h of water: rain, sleet, snow, ice (freezing rain)
export const HAIL_RATE = 30, HAIL_RATE_LTG = 16;
export const KIND_WORD = ['rain', 'sleet', 'snow', 'freezing rain'];
/* ECMWF's type codes (the radar analysis' ptype) to the kinds, as lib/modelViewer PTYPE_FAMILY (rain 0, sleet 1,
   snow 2, ice 3); kept here so this file needs nothing of the page */
const PTYPE_FAMILY = { 1: 0, 11: 0, 7: 1, 5: 2, 6: 2, 3: 3, 8: 3, 10: 3, 12: 3 };

/* ── reading a crop ────────────────────────────────────────────────────── */

const luts = new Map();
/** byte -> mm/h for a crop's encoding (255, no data, is NaN) */
export function rateLut(head) {
  const k = `${head.lo}|${head.hi}|${head.scale}`;
  if (luts.has(k)) return luts.get(k);
  const lut = new Float32Array(256);
  const sq = head.scale === 'sqrt';
  const a = sq ? Math.sqrt(Math.max(head.lo, 0)) : head.lo, b = sq ? Math.sqrt(head.hi) : head.hi;
  for (let v = 0; v < 255; v++) { const x = a + (v / 254) * (b - a); lut[v] = Math.max(0, sq ? x * x : x); }
  lut[255] = NaN;
  luts.set(k, lut);
  return lut;
}
/** byte -> kind for a precipitation-type crop, as lib/ukRadar radarColours reads it */
export function kindLut(head) {
  const out = new Uint8Array(256);
  for (let q = 0; q < 255; q++) {
    const v = Math.round(head.lo + (q / 254) * (head.hi - head.lo));
    out[q] = head.hi > 12 ? (v >= 1 && v <= 252 ? Math.floor((v - 1) / 63) : 0) : PTYPE_FAMILY[v] ?? 0;
  }
  return out;
}
const cellOf = (h, x, y) => [Math.round((x - h.x0) / h.dx), Math.round((h.y0 - y) / h.dx)];

/** the heaviest rate within r metres of x, y (NaN if none of it is covered) */
export function maxNear(crop, x, y, r = 1000) {
  const h = crop.head, lut = rateLut(h);
  const [ci, cj] = cellOf(h, x, y), n = Math.max(0, Math.round(r / h.dx));
  let best = NaN;
  for (let j = cj - n; j <= cj + n; j++) {
    if (j < 0 || j >= h.ny) continue;
    for (let i = ci - n; i <= ci + n; i++) {
      if (i < 0 || i >= h.nx) continue;
      const v = lut[crop.q[j * h.nx + i]];
      if (!(v <= best) && !Number.isNaN(v)) best = v;
    }
  }
  return best;
}
/** the kind of precipitation at x, y (0 rain when there is no type crop or it does not cover the place) */
export function kindAt(tcrop, x, y) {
  if (!tcrop) return 0;
  const h = tcrop.head;
  const [i, j] = cellOf(h, x, y);
  if (i < 0 || j < 0 || i >= h.nx || j >= h.ny) return 0;
  const q = tcrop.q[j * h.nx + i];
  return q === 255 ? 0 : kindLut(h)[q];
}
export const isHeavy = (rate, kind) => rate >= HEAVY[kind];

/* ── how the rain is moving ────────────────────────────────────────────── */

/* the scan as a coarse field of sqrt(rate) round a cell: step x step cells averaged, NaN where none is covered */
function field(crop, ci, cj, halfCells, step) {
  const h = crop.head, lut = rateLut(h);
  const n = 2 * halfCells + 1;
  const out = new Float32Array(n * n);
  for (let b = 0; b < n; b++) {
    for (let a = 0; a < n; a++) {
      const i0 = ci + (a - halfCells) * step - (step >> 1), j0 = cj + (b - halfCells) * step - (step >> 1);
      let s = 0, c = 0;
      for (let j = j0; j < j0 + step; j++) {
        if (j < 0 || j >= h.ny) continue;
        for (let i = i0; i < i0 + step; i++) {
          if (i < 0 || i >= h.nx) continue;
          const v = lut[crop.q[j * h.nx + i]];
          if (!Number.isNaN(v)) { s += Math.sqrt(v); c++; }
        }
      }
      out[b * n + a] = c ? s / c : NaN;
    }
  }
  return out;
}

/** The motion of the rain round (lat, lon) between two scans `dtS` seconds apart: { u, v } metres a second (east,
    north), { speed, toward (degrees), mph, wet } or null when there is too little rain to follow. */
export function estimateMotion(older, newer, proj, lat, lon, dtS, { halfKm = 60, stepKm = 2, maxSpeed = 35 } = {}) {
  if (!older || !newer || !(dtS > 0)) return null;
  const h = newer.head, step = Math.max(1, Math.round((stepKm * 1000) / h.dx));
  const blk = step * h.dx;
  const [x, y] = proj(lon, lat);
  const [ci, cj] = cellOf(h, x, y);
  const half = Math.round((halfKm * 1000) / blk);
  const S = Math.ceil((maxSpeed * dtS) / blk);
  const B = field(newer, ci, cj, half, step);
  const A = field(older, ci, cj, half + S, step);
  const nB = 2 * half + 1, nA = 2 * (half + S) + 1;
  const WET = Math.sqrt(0.2);                       // 0.2 mm/h
  let wet = 0;
  for (let k = 0; k < B.length; k++) if (B[k] > WET) wet++;
  if (wet < 30) return null;
  const cost = (di, dj) => {
    /* B at (a, b) came from A at (a - di, b - dj): the rain moved di blocks east and dj blocks south */
    let s = 0, c = 0;
    for (let b = 0; b < nB; b++) {
      const rowA = (b - dj + S) * nA, rowB = b * nB;
      for (let a = 0; a < nB; a++) {
        const vb = B[rowB + a], va = A[rowA + a - di + S];
        if (Number.isNaN(va) || Number.isNaN(vb) || (va <= WET && vb <= WET)) continue;
        s += Math.abs(va - vb); c++;
      }
    }
    return c >= wet * 0.5 ? s / c : Infinity;
  };
  let best = { c: Infinity, di: 0, dj: 0 };
  const memo = new Map();
  const at = (di, dj) => {
    const k = di * 1000 + dj;
    if (!memo.has(k)) memo.set(k, cost(di, dj));
    return memo.get(k);
  };
  for (let dj = -S; dj <= S; dj++) {
    for (let di = -S; di <= S; di++) {
      if (Math.hypot(di, dj) > S) continue;
      const c = at(di, dj) + 0.0015 * Math.hypot(di, dj);   // the smaller shift wins a near tie
      if (c < best.c) best = { c, di, dj };
    }
  }
  if (!Number.isFinite(best.c)) return null;
  /* to a fraction of a block: a parabola through the costs either side */
  const frac = (m, c0, p) => {
    const d = m - 2 * c0 + p;
    return Number.isFinite(d) && d > 1e-9 ? Math.max(-0.5, Math.min(0.5, (m - p) / (2 * d))) : 0;
  };
  const c0 = at(best.di, best.dj);
  const fi = Math.abs(best.di) < S ? frac(at(best.di - 1, best.dj), c0, at(best.di + 1, best.dj)) : 0;
  const fj = Math.abs(best.dj) < S ? frac(at(best.di, best.dj - 1), c0, at(best.di, best.dj + 1)) : 0;
  const u = ((best.di + fi) * blk) / dtS, v = (-(best.dj + fj) * blk) / dtS;
  const speed = Math.hypot(u, v);
  return {
    u, v, speed, toward: (Math.atan2(u, v) * 180 / Math.PI + 360) % 360, mph: speed < 1 ? 0 : mph5(speed), wet,
    fit: c0, still: at(0, 0),
  };
}

/** The motion round (lat, lon) from the radar's scans (each { crop, valid ms }, oldest first): the newest against
    the one 30 minutes before, checked against the newest against the one 15 minutes before. When the two
    disagree by more than 6 m/s (about 13 mph) the motion is not sure (sure: false): the page does not quote it. */
export function trackMotion(scans, proj, lat, lon) {
  const ok = scans.filter((s) => s?.crop);
  const last = ok[ok.length - 1];
  if (!last) return null;
  const back = (min) => ok.find((s) => Math.abs(last.valid - s.valid - min * 60e3) < 4 * 60e3);
  const s30 = back(30), s15 = back(15);
  const a = s30 ? estimateMotion(s30.crop, last.crop, proj, lat, lon, (last.valid - s30.valid) / 1000) : null;
  const b = s15 ? estimateMotion(s15.crop, last.crop, proj, lat, lon, (last.valid - s15.valid) / 1000) : null;
  const m = a || b;
  if (!m) return null;
  const sure = !!(a && b && Math.hypot(a.u - b.u, a.v - b.v) <= 6);
  return { ...m, sure, scanMs: last.valid };
}

/** words for a motion: "moving north-east at 35 mph" or "barely moving" */
export function motionText(m) {
  if (!m) return null;
  if (!m.sure) return null;
  if (m.speed < 2.2) return 'barely moving';                 // under 5 mph
  return `moving ${compass(m.toward)} at ${m.mph} mph`;
}

/* ── where it will be ──────────────────────────────────────────────────── */

/** The rate at (lat, lon) `leadS` seconds after the scan, moved on with the motion: the heaviest within 1.5 km of
    where that rain is now, so a near miss still counts. */
export function rateAhead(crop, tcrop, proj, lat, lon, motion, leadS) {
  const [x0, y0] = proj(lon, lat);
  const x = x0 - (motion ? motion.u * leadS : 0), y = y0 - (motion ? motion.v * leadS : 0);
  return { rate: maxNear(crop, x, y, 1500), kind: kindAt(tcrop, x, y), x, y };
}

/* lightning near a radar point (x, y metres) in the last 15 minutes before `scanMs` */
function strikesNear(strikesXY, x, y, km, scanMs) {
  let n = 0;
  for (const s of strikesXY) if (scanMs - s.t <= 15 * 60e3 && scanMs - s.t >= -15 * 60e3 && Math.hypot(s.x - x, s.y - y) <= km * 1000) n++;
  return n;
}

/** Everything about the storms for the page, worked out together:
    scan: { crop, tcrop, valid (ms) } the newest radar; motion from estimateMotion; strikes [[t, lat, lon]];
    me [lat, lon]; ahead: chaseNav routeAhead() samples or null; now (ms).
    -> { ageMin, motion, nearestHeavy, nearestLightning, here, route: { hail, heavy, lightning } } */
export function assess({ scan, motion, strikes = [], me, ahead = null, now = Date.now(), proj }) {
  const out = { ageMin: null, motion, nearestHeavy: null, nearestLightning: null, here: null, route: { hail: null, heavy: null, lightning: null } };
  if (!me) return out;
  const strikesXY = strikes.map(([t, la, lo]) => { const [x, y] = proj(lo, la); return { t, x, y, la, lo }; });

  /* the nearest lightning in the last 10 minutes, within 60 km */
  let nl = null, count = 0;
  for (const s of strikesXY) {
    if (now - s.t > 10 * 60e3) continue;
    const d = metres(me, [s.la, s.lo]);
    if (d > 60e3) continue;
    if (d < 20e3) count++;
    if (!nl || d < nl.d) nl = { d, s };
  }
  if (nl) out.nearestLightning = { distKm: nl.d / 1000, dir: compass(bearing(me, [nl.s.la, nl.s.lo])), ageMin: (now - nl.s.t) / 60e3, count20: count, lat: nl.s.la, lon: nl.s.lo };

  if (!scan?.crop) return out;
  const { crop, tcrop } = scan;
  const h = crop.head, lut = rateLut(h);
  const lag = Math.max(0, (now - scan.valid) / 1000);
  out.ageMin = lag / 60;

  /* the nearest heavy rain (or sleet, snow, freezing rain) now, within 60 km: the scan moved on to now */
  const [mx, my] = proj(me[1], me[0]);
  const sx = mx - (motion ? motion.u * lag : 0), sy = my - (motion ? motion.v * lag : 0);
  const [ci, cj] = cellOf(h, sx, sy), R = Math.round(60e3 / h.dx);
  let nh = null;
  for (let j = Math.max(0, cj - R); j <= Math.min(h.ny - 1, cj + R); j++) {
    for (let i = Math.max(0, ci - R); i <= Math.min(h.nx - 1, ci + R); i++) {
      const rate = lut[crop.q[j * h.nx + i]];
      if (!(rate >= HEAVY[3])) continue;
      const d2 = (i - ci) ** 2 + (j - cj) ** 2;
      if (d2 > R * R || (nh && d2 >= nh.d2)) continue;
      const x = h.x0 + i * h.dx, y = h.y0 - j * h.dx;
      const kind = kindAt(tcrop, x, y);
      if (!isHeavy(rate, kind)) continue;
      nh = { d2, i, j, rate, kind, x, y };
    }
  }
  if (nh) {
    /* where that rain is now on the map: the cell moved on by the motion */
    const nowX = nh.x + (motion ? motion.u * lag : 0), nowY = nh.y + (motion ? motion.v * lag : 0);
    const distKm = (Math.sqrt(nh.d2) * h.dx) / 1000;
    const p = proj.inverse ? proj.inverse(nowX, nowY) : null;
    const hail = nh.kind === 0 && (nh.rate >= HAIL_RATE || (nh.rate >= HAIL_RATE_LTG && strikesNear(strikesXY, nh.x, nh.y, 10, scan.valid) > 0));
    out.nearestHeavy = {
      distKm, rate: nh.rate, kind: nh.kind, hail,
      dir: p ? compass(bearing(me, [p[1], p[0]])) : compass((Math.atan2(nh.x - sx, nh.y - sy) * 180) / Math.PI),
      lat: p ? p[1] : null, lon: p ? p[0] : null,
    };
  }

  /* what the next hour brings: along the route ahead, else where you are */
  const samples = ahead?.length ? ahead : Array.from({ length: 31 }, (_, k) => ({ lat: me[0], lon: me[1], inS: k * 120, distM: 0 }));
  const hit = (key, s, r) => { if (!out.route[key] && s.inS <= HORIZON_S) out.route[key] = { inS: s.inS, distM: s.distM, rate: r.rate, kind: r.kind, lat: s.lat, lon: s.lon }; };
  for (const s of samples) {
    if (s.inS > HORIZON_S) break;
    const r = rateAhead(crop, tcrop, proj, s.lat, s.lon, motion, s.inS + lag);
    if (!(r.rate >= HEAVY[3])) continue;
    if (isHeavy(r.rate, r.kind)) hit('heavy', s, r);
    if (r.kind === 0 && (r.rate >= HAIL_RATE || (r.rate >= HAIL_RATE_LTG && strikesNear(strikesXY, r.x, r.y, 10, scan.valid) > 0))) hit('hail', s, r);
  }
  /* lightning moved on with the rain: a strike of the last 10 minutes coming within 4 km of where you will be */
  const recent = strikesXY.filter((s) => now - s.t <= 10 * 60e3);
  if (recent.length) {
    for (const s of samples) {
      if (s.inS > HORIZON_S) break;
      const [x, y] = proj(s.lon, s.lat);
      const near = recent.some((k) => {
        const lead = s.inS + (now - k.t) / 1000;
        return Math.hypot(k.x + (motion ? motion.u * lead : 0) - x, k.y + (motion ? motion.v * lead : 0) - y) <= 4000;
      });
      if (near) { out.route.lightning = { inS: s.inS, distM: s.distM, lat: s.lat, lon: s.lon }; break; }
    }
  }
  if (!ahead?.length) { out.here = out.route; out.route = { hail: null, heavy: null, lightning: null }; }
  return out;
}

/** "Heavy rain" / "Heavy snow" / "Freezing rain" */
export const heavyWord = (kind) => (kind === 3 ? 'Freezing rain' : `Heavy ${KIND_WORD[kind] || 'rain'}`);

/** The most serious storm on a route as assess() found it (its .route), for a route card (12 Dec 2026, the
    routes to choose from): { k: 'hail' | 'heavy' | 'ltg', text, inS } or null when the radar sees none. */
export function routeRisk(rt) {
  if (rt?.hail) return { k: 'hail', text: 'Possible hail', inS: rt.hail.inS };
  if (rt?.heavy) return { k: 'heavy', text: heavyWord(rt.heavy.kind), inS: rt.heavy.inS };
  if (rt?.lightning) return { k: 'ltg', text: 'Lightning', inS: rt.lightning.inS };
  return null;
}
