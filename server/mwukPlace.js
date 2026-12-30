/* MWUK's forecast for a place, laid over the hours and the days of the Location page (26 Dec 2026).

   A place's hours came from the UKV and its days from MWUK SHORT, so on 8 days of 75 a day's title told another story than the
   hours under it. Both now take what MWUK gives from MWUK, MyWeatherUK's own model of nine others: temperature, dew point, wind,
   gusts, pressure, cloud, the rain with its chance and how much of it is snow, and (since 27 Dec 2026) the visibility and the
   chance of fog. Everything else (the wind's direction, the layers and the base of the cloud, lightning, UV, the freezing level)
   stays the finer model's.

   What falls has two numbers (28 Dec 2026): `precip_step`, the rain MWUK's maps have over the hour, which says whether it is a wet one
   and how hard it falls, and `precip_sum`, what its map of the running total adds over it, which is the amount the page gives. So the
   hours, a half-day and a day add up to what that map says fell (mdata/point.py _mwuk_sum).

   Measured at 165 weather stations in the UK and Ireland, 3 to 72 hours ahead, weeks not used to fit it: against the UKV's own
   run of three hours LATER, MWUK's temperature is 6 to 14 % nearer, its dew point 9 to 28 %, its wind 8 to 13 %, its gusts 5 to 15 %
   and its cloud 3 to 15 %. From the same start it is ahead of MWUK SHORT as well, but for cloud and gusts in the first day (even). Its
   rain has 13 % more hits than the UKV's at 0.1 mm/h, 24 % at 0.5 and 33 % at 1 mm/h (mdata/consensus.py).

   MWUK has a step for every hour of two days, then every three hours and from five days on every six. Between two of its steps
   the other model gives the shape and MWUK the level: that model's value, moved by the difference between the two, which is
   drawn from one MWUK step to the next. The chance of rain is MWUK's own (mdata/chance.py): over a longer step of the other model
   that of all its hours, over a part of one of MWUK's less than the whole step's (src/lib/rainChance.js). Where the other models have
   nothing for more than six hours, MWUK's own steps stand there (holesFilled). Its visibility and chance
   of fog (mdata/fog.py) are its own at every time to the end of the week they reach to, drawn from one of its steps to the next.
   Fog is there where the visibility is under 1 km: 32 % of the fog that came was said so and 32 % of what was said came, against
   the UKV's 10 and 31 %; the mist 45 and 45 against 13 and 48.

   A week ahead MWUK's cube ends and the days go on with ECMWF's fifty forecasts (worldWeather.js carryOn). Their chance of rain is
   MWUK's own to the end all the same (laterMwuk), the number of its map: how many of the fifty have rain counts in it already
   (mdata/chance.py). */
import fs from 'node:fs';
import path from 'node:path';
import { chanceIn, chanceOver } from '../src/lib/rainChance.js';

const HOUR = 3600e3, DAY = 24 * HOUR;
const LEVELS = ['t2', 'td2', 'wind10', 'gust10', 'mslp', 'tcc'];
const r2 = (v) => (v == null || Number.isNaN(v) ? null : Math.round(v * 100) / 100);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const rhOf = (t, td) => Math.min(100, 100 * Math.exp((17.625 * td) / (243.04 + td) - (17.625 * t) / (243.04 + t)));

/** The layers of cloud (low, middle, high; per cent) when the sky's own cover goes from `was` to `is`: thinner or thicker all
    alike; where there was next to none, what comes is in the middle layer. */
export function layersTo(layers, was, is) {
  if (was == null || is == null || layers.some((x) => x == null)) return layers;
  if (is > was && was < 5) return [layers[0], Math.max(layers[1], is), layers[2]];
  return layers.map((x) => clamp(x * (was > 0 ? is / was : 1), 0, 100));
}

/* The snow conditions index (0 none to 5 very high, mdata/derived.py) is the finer model's, for the finer model's air. By the
   air at the place as it is given now, no more than this much: from a wet bulb of so many degrees on. Snow melts on its way
   through air like that; "a moderate chance of snow" stood over a Manchester of 6 degrees (26 Dec 2026). */
const SNOW_MOST = [[3, 0], [2.5, 1], [2, 2], [1.5, 3]];
/** That limit put on a forecast's index, in place. */
export function snowFits(out) {
  const { snow_cond: s, t2, td2 } = out?.v || {};
  if (s && t2 && td2) s.forEach((x, i) => {
    if (!x || t2[i] == null || td2[i] == null) return;
    const wet = t2[i] - (t2[i] - td2[i]) / 3, most = SNOW_MOST.find(([from]) => wet >= from);
    if (most && x > most[1]) s[i] = most[1];
  });
  return out;
}

const HOLE = 6 * HOUR;                                       // no model's steps here are longer
/** `base` with MWUK's times put in wherever it has none for more than six hours: a cube that is not there. (On 27 Dec 2026 the long run of
    MWUK SHORT was not, and the ten days had nothing for 24 hours, of which MWUK had every step.) All is empty at them but the wind's
    direction, for layMwuk to fill; the very same `base` where there is no such hole. The direction is drawn from one side of it to the
    other, the short way round: in the middle of a day's hole that is 29 degrees off on average at the stations of the UK and Ireland,
    and more than 45 in 20 of 100. */
function holesFilled(base, { times: T, v: X }) {
  const rows = base.times.map((t, i) => ({ t, i })), dir = base.v.wdir10;
  for (let i = 1; i < base.times.length; i++) {
    const a = base.times[i - 1], b = base.times[i];
    if (b - a <= HOLE || a < T[0]) continue;
    const from = dir?.[i - 1], turn = from == null || dir[i] == null ? null : ((dir[i] - from + 540) % 360) - 180;          // (null: not known at one of the sides)
    T.forEach((t, j) => { if (t > a && t < b && X.t2?.[j] != null) rows.push({ t, dir: turn == null ? null : r2((from + (turn * (t - a)) / (b - a) + 360) % 360) }); });
  }
  if (rows.length === base.times.length) return base;
  rows.sort((x, y) => x.t - y.t);
  const put = (xs, own) => rows.map((r) => (r.i == null ? own?.(r) ?? null : xs[r.i])), v = Object.fromEntries(Object.entries(base.v).map(([k, xs]) => [k, put(xs)]));
  if (dir) v.wdir10 = put(dir, (r) => r.dir);
  return { ...base, times: rows.map((r) => r.t), src: put(base.src, () => base.runs.length), span: put(base.span), v, p_rain: put(base.p_rain), p_thunder: put(base.p_thunder) };
}

/** `base` (locationWeather.js layered) with MWUK's own (`mw`, the same from its cube: precip_step and precip_sum over each of its steps,
    snow_share how much of them is snow, per cent) laid over it from MWUK's first step to its last; a day past that its level
    has faded out. Nothing of either is changed. Adds MWUK's run to `runs`, and `mwuk`: { ri, from, to, fog: the chance of fog is
    its own }; a hole in `base` has MWUK's own times in it. */
export function layMwuk(given, mw) {
  if (!given?.times?.length || !(mw?.times?.length > 1)) return given;
  const base = holesFilled(given, mw), T = mw.times, last = T.length - 1, X = mw.v, n = base.times.length;
  const v = Object.fromEntries(Object.entries(base.v).map(([k, xs]) => [k, xs.slice()]));
  const pRain = base.p_rain.slice(), span = base.span.slice();
  const col = (k) => (v[k] ??= new Array(n).fill(null));
  const at = new Map(base.times.map((t, i) => [t, i]));
  /* MWUK's step at or before a time (-1 before its first) */
  const stepAt = (t) => { let a = -1, b = last + 1; while (b - a > 1) { const m = (a + b) >> 1; if (T[m] <= t) a = m; else b = m; } return a; };

  /* ── temperature, dew point, wind, gusts, pressure, cloud ── */
  const moved = {};                                          // by how much each of the base's times was moved
  for (const k of LEVELS) {
    if (!X[k]) continue;
    const own = col(k), before = base.v[k] || [];
    const gap = T.map((t, j) => { const i = at.get(t), a = X[k][j], b = i == null ? null : before[i]; return a == null || b == null ? null : a - b; });
    moved[k] = base.times.map((t, i) => {
      const j = stepAt(t), b = before[i] ?? null;
      if (j < 0) return 0;
      if (T[j] === t && X[k][j] != null) { own[i] = X[k][j]; return b == null ? 0 : X[k][j] - b; }
      if (b == null) return 0;
      let g;
      if (j >= last) g = gap[last] == null ? 0 : gap[last] * Math.max(0, 1 - (t - T[last]) / DAY);
      else {
        const f = (t - T[j]) / (T[j + 1] - T[j]), a = gap[j], c = gap[j + 1];
        if (a != null && c != null) g = a + (c - a) * f;
        else if (X[k][j] != null && X[k][j + 1] != null) g = X[k][j] + (X[k][j + 1] - X[k][j]) * f - b;     // the base has no such time to compare
        else g = a ?? c ?? 0;
      }
      own[i] = b + g;
      return g;
    });
  }
  /* ── how far you can see, and how likely fog is ── */
  let fog = false;
  for (let i = 0; X.vis && X.fog_chance && i < n; i++) {
    const t = base.times[i], j = stepAt(t), k = T[j] === t ? j : j + 1;
    if (j < 0 || k > last || [X.vis[j], X.vis[k], X.fog_chance[j], X.fog_chance[k]].some((x) => x == null)) continue;      // (past the end of its fog the base's own)
    const f = k === j ? 0 : (t - T[j]) / (T[k] - T[j]), [a, b] = [X.vis[j], X.vis[k]].map((km) => Math.log(Math.max(km, 0.03)));
    col('vis')[i] = r2(Math.exp(a + (b - a) * f));
    col('fog')[i] = Math.round(X.fog_chance[j] + (X.fog_chance[k] - X.fog_chance[j]) * f);
    fog = true;
  }

  /* ── the snow on the ground ── MWUK's own (mdata/lying.py), from one of its steps to the next */
  for (let i = 0; X.snow_depth && i < n; i++) {
    const t = base.times[i], j = stepAt(t), k = T[j] === t ? j : j + 1;
    if (j < 0 || k > last || X.snow_depth[j] == null || X.snow_depth[k] == null) continue;
    col('snow_depth')[i] = r2(X.snow_depth[j] + (X.snow_depth[k] - X.snow_depth[j]) * (k === j ? 0 : (t - T[j]) / (T[k] - T[j])));
  }

  const has = (k, i) => v[k]?.[i] != null;
  for (let i = 0; i < n; i++) {
    if (base.times[i] < T[0]) continue;
    if (has('tcc', i)) v.tcc[i] = clamp(v.tcc[i], 0, 100);
    if (has('wind10', i)) v.wind10[i] = Math.max(0, v.wind10[i]);
    if (has('gust10', i)) v.gust10[i] = Math.max(v.wind10?.[i] ?? 0, v.gust10[i]);
    if (has('td2', i) && has('t2', i)) {
      v.td2[i] = Math.min(v.t2[i], v.td2[i]);
      if (v.rh2) v.rh2[i] = rhOf(v.t2[i], v.td2[i]);
    }
    if (has('tskin', i)) v.tskin[i] += moved.t2?.[i] || 0;    // the ground's frost goes with the air's
    /* a step's highest and lowest: as far above the warmest of its times, and below the coldest, as the base had them. (Moved by
       what its ends moved, they left the ends far behind where MWUK is the steadier: 3.7 above 1.2 and 0.8.) */
    if (moved.t2 && has('t2', i) && (has('tmax_step', i) || has('tmin_step', i))) {
      const was = [], is = [];
      for (let k = i; k >= 0 && base.times[k] >= base.times[i] - (base.span[i] || 1) * HOUR; k--) {
        if (base.v.t2[k] != null && v.t2[k] != null) { was.push(base.v.t2[k]); is.push(v.t2[k]); }
      }
      if (was.length) {
        if (has('tmax_step', i)) v.tmax_step[i] = r2(Math.max(...is) + Math.max(0, v.tmax_step[i] - Math.max(...was)));
        if (has('tmin_step', i)) v.tmin_step[i] = r2(Math.min(...is) - Math.max(0, Math.min(...was) - v.tmin_step[i]));
      }
    }
    if (moved.tcc?.[i] && has('lcc', i)) {
      const [l, m, h] = layersTo([v.lcc[i], v.mcc?.[i] ?? 0, v.hcc?.[i] ?? 0], base.v.tcc[i], v.tcc[i]);
      v.lcc[i] = r2(l);
      if (has('mcc', i)) v.mcc[i] = r2(m);
      if (has('hcc', i)) v.hcc[i] = r2(h);
    }
    for (const k of [...LEVELS, 'tskin']) if (has(k, i)) v[k][i] = r2(v[k][i]);
    if (has('rh2', i)) v.rh2[i] = Math.round(v.rh2[i]);
  }

  /* ── what falls ── the hours a step's amount covers: the base's own, and MWUK's where only it has one there */
  const mm = X.precip_step || [], total = X.precip_sum || [], rate = X.precip_rate || [], share = X.snow_share || [], chance = mw.p_rain || [];
  const old = base.v.precip_step || [];
  let prev = null;
  for (let i = 0; i < n; i++) {
    const t = base.times[i], j = stepAt(t), exact = j >= 0 && T[j] === t && mm[j] != null && has('tcc', i);
    if (old[i] == null && !exact) continue;
    if (prev != null && (exact || span[i] > 0)) {
      const g = (t - base.times[prev]) / HOUR, after = base.src[prev] === base.runs.length && t <= T[last];     // after a hole: from its last step on, all of it MWUK's
      span[i] = old[i] != null && span[i] > 0 && !after ? Math.min(span[i], g) : g;
    }
    prev = i;
  }
  /* the base's amounts between two times, for how a longer step of MWUK's is shared among shorter ones */
  const within = (a, b) => {
    let s = 0;
    for (let i = 0; i < n; i++) {
      const e = base.times[i], w = (span[i] || 0) * HOUR;
      if (!w || old[i] == null || e <= a || e - w >= b) continue;
      s += old[i] * ((Math.min(e, b) - Math.max(e - w, a)) / w);
    }
    return s;
  };
  for (let i = 0; i < n; i++) {
    const t = base.times[i], w = (span[i] || 0) * HOUR, k1 = stepAt(t);
    if (k1 < 0 || !(w > 0) || (old[i] == null && !(T[k1] === t && has('tcc', i)))) continue;
    const a = t - w;
    if (a < T[0] || t > T[last]) continue;
    let sum = 0, snow = 0, whole = true, adds = 0, addsSnow = 0;
    const told = [];
    for (let k = stepAt(a) + 1; k <= last && T[k - 1] < t; k++) {
      if (mm[k] == null) { whole = false; break; }
      const from = Math.max(a, T[k - 1]), to = Math.min(t, T[k]), even = (to - from) / (T[k] - T[k - 1]);
      let part = 1;
      if (even < 0.999) {
        const all = within(T[k - 1], T[k]);
        part = all > 0.1 ? (even + within(from, to) / all) / 2 : even;
      }
      sum += mm[k] * part;
      snow += mm[k] * part * ((share[k] ?? 0) / 100);
      adds = total[k] == null || adds == null ? null : adds + total[k] * part;                     // (none of a cube made before there was one)
      addsSnow += (total[k] ?? 0) * part * ((share[k] ?? 0) / 100);
      if (chance[k] != null) told.push({ p: part >= 0.999 ? chance[k] : chanceIn(chance[k], part), span: (to - from) / HOUR });
    }
    if (!whole) continue;
    const now = T[k1] === t && rate[k1] != null ? rate[k1] : sum / (w / HOUR), white = sum > 0 ? snow / sum : (share[k1] ?? 0) / 100;
    col('precip_step')[i] = r2(sum);
    col('snow_step')[i] = r2(snow);
    if (adds != null) {
      col('precip_sum')[i] = r2(adds);
      col('snow_sum')[i] = r2(addsSnow);
    }
    col('precip_rate')[i] = r2(now);
    col('snow_rate')[i] = r2(now * white);
    if (told.length) pRain[i] = Math.round(chanceOver(told, (t - T[0]) / DAY));
  }
  return { ...base, v, span, p_rain: pRain, runs: [...base.runs, ...mw.runs], mwuk: { ri: base.runs.length, from: T[0], to: T[last], fog } };
}

/** MWUK's chance of rain past the end of its cube, in the cell `row`, `col` of its grid: [{ from, t, p }], a step's beginning and end (ms)
    and its chance (%). From the small file beside the cube (mdata/point.py MWUK_LATER); none of a cube made before there was one. */
export async function laterOf(cube, { row, col }) {
  const { later: l, r0, c0, nr, nc, steps } = cube.man, r = row - r0, c = col - c0;
  if (l?.file !== 'later.u8' || !l.steps?.length || r < 0 || c < 0 || r >= nr || c >= nc) return [];
  const n = l.steps.length, b = Buffer.alloc(n), at = (h) => cube.runMs + h * HOUR;
  try {
    const fh = await fs.promises.open(path.join(cube.dir, l.file), 'r');
    try { if ((await fh.read(b, 0, n, (r * nc + c) * n)).bytesRead !== n) return []; } finally { await fh.close(); }
  } catch { return []; }
  return l.steps.map((h, i) => ({ from: at(i ? l.steps[i - 1] : steps.at(-1)), t: at(h), p: b[i] })).filter((s) => s.p <= 100);
}
/** An outlook's chance of rain where other models' steps go past MWUK's cube, or are ECMWF's forecasts (worldWeather.js carryOn; they
    may begin before it ends): MWUK's own, from the cube and then from `mw.later`, each step the chance of its hours. The same outlook,
    changed; `mwuk.chanceTo` says to when. Past that theirs stays. */
export function laterMwuk(out, mw) {
  if (!out?.mwuk || !(mw?.times?.length > 1)) return out;
  const steps = [...mw.times.map((t, k) => ({ from: mw.times[k - 1], t, p: mw.p_rain[k] })).slice(1), ...(mw.later || [])].filter((s) => s.p != null);
  for (let i = 0; i < out.times.length; i++) {
    const t = out.times[i], w = (out.span[i] || 0) * HOUR, a = t - w;
    if (!(w > 0) || (t <= out.mwuk.to && !out.runs[out.src[i]]?.members)) continue;                 // (its own already: layMwuk)
    const told = steps.filter((s) => s.t > a && s.from < t).map((s) => ({ ms: Math.min(t, s.t) - Math.max(a, s.from), s }));
    if (told.reduce((n, x) => n + x.ms, 0) < 0.999 * w) continue;                                  // (past its last step, or one of them is not made)
    out.p_rain[i] = Math.round(chanceOver(told.map(({ ms, s }) => ({ p: chanceIn(s.p, ms / (s.t - s.from)), span: ms / HOUR })), (t - out.mwuk.from) / DAY));
    out.mwuk.chanceTo = t;
  }
  return out;
}

/* The chance of fog and the visibility under 1 km say one thing (mdata/fog.py VIS_FOG: the logit of the chance at which so many km
   are given; past 1 km as steep as from 300 m to it). So when the visibility of the next hours is held to what the airports report
   now (locationWeather.js anchorToNow), the chance goes with it. */
export const FOG_AT = [[-0.125, 0.1], [-0.775, 0.2], [-1.013, 0.3], [-1.241, 0.5], [-1.528, 1]];
const PAST_1KM = Math.log(1 / 0.3) / (-1.013 - -1.528);
export const fogOf = (km) => {
  if (km >= 1) return FOG_AT[4][0] - Math.log(Math.min(km, 10)) / PAST_1KM;
  if (km <= FOG_AT[0][1]) return FOG_AT[0][0];
  const j = FOG_AT.findIndex(([, x]) => x >= km), [[s, a], [z, b]] = [FOG_AT[j - 1], FOG_AT[j]];
  return s + ((z - s) * Math.log(km / a)) / Math.log(b / a);
};
/** The chance of fog (%) at a time `hours` after what is measured, when that has taken its visibility from `was` to `is` km. In the
    first hour it counts three times over: fog that is there (or is not) seldom goes (or comes) within the hour. Where the visibility is
    held under 1 km, at least the chance that goes with it. Tried on reports of 2026 at the airports, weeks not used: the chance's skill
    one to three hours on from .15 .13 .19 to .29 .19 .22, and after that and away from the airports as it was. */
export function fogHeld(chance, was, is, hours) {
  if (chance == null || was == null || is == null || was === is) return chance;
  const p = clamp(chance, 0.2, 99.8) / 100, to = fogOf(is);
  let s = Math.log(p / (1 - p)) + (1 + 2 * Math.exp(-Math.max(hours - 1, 0))) * (to - fogOf(was));
  if (is < 1) s = Math.max(s, to);
  return Math.round(100 / (1 + Math.exp(-s)));
}
