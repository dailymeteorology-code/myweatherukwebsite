/* The sounding viewer's data (1.10 update, 10 Dec 2026, the user: "add a click or press on anywhere on the radar mode
   for a sounding and the person being able to see it in 2D and 3D").

   The profile is NOAA GFS 0.25° from the site's own /api/modeldata/sounding (server/modelExtras.js ->
   tools/modeldata/mdata/sounding.py): 21 pressure levels and the surface, the surface-based and most-unstable
   parcels, the 0-6 km shear, helicity, precipitable water and freezing level. About 4 s the first time at a place
   and time (one small NOMADS download), at once after that. The run is the newest complete GFS run Model Data
   lists (/api/modeldata/catalog), the step the one nearest the time asked for (now by default).

   Why GFS and not the UKV: the UKV's pressure levels are on AWS (33 levels, 2 km), but each field is one whole-UK
   NetCDF file; reading one column means walking five files' chunk indexes over HTTP, about 18 s a point cold.
   GFS answers in about 4 s and covers anywhere the radar can be pressed. */
import { ukZone } from '@/lib/ukZone';

export const KT = 1.943844;          // m/s -> knots
export const MPH = 2.236936;         // m/s -> mph
const EPS = 0.622;

/* ── the run and the step ───────────────────────────────────────────────────────────────────── */
let catP = null, catAt = 0;
async function catalog() {
  if (!catP || Date.now() - catAt > 5 * 60e3) {
    catAt = Date.now();
    catP = fetch('/api/modeldata/catalog').then((r) => (r.ok ? r.json() : Promise.reject(new Error(`catalogue ${r.status}`))))
      .catch((e) => { catP = null; throw e; });
  }
  return catP;
}

/** The newest complete GFS run: { run (ISO), t0 (ms), steps [h] }. */
export async function gfsRun() {
  const cat = await catalog();
  const g = cat?.models?.find((m) => m.id === 'gfs');
  const r = g?.runs?.find((x) => !x.kept && x.complete) || g?.runs?.[0];
  if (!r?.steps?.length) throw new Error('no GFS run');
  return { run: r.run, t0: Date.parse(r.run), steps: [...r.steps].sort((a, b) => a - b) };
}

/** The step of a run nearest a time (ms). */
export const nearestStep = (R, ms) => R.steps.reduce((b, x) => (Math.abs(R.t0 + x * 3600e3 - ms) < Math.abs(R.t0 + b * 3600e3 - ms) ? x : b), R.steps[0]);

/** One step on (dir +1) or back (-1) from a step, or null at the run's ends. */
export const stepBeside = (R, step, dir) => {
  const i = R.steps.indexOf(step);
  const j = i + dir;
  return i < 0 || j < 0 || j >= R.steps.length ? null : R.steps[j];
};

const cache = new Map();
/** The profile at a place for a run and step (kept for the session). */
export async function fetchSounding({ run, step, lat, lon, signal }) {
  const key = `${run}|${step}|${lat.toFixed(2)}|${lon.toFixed(2)}`;
  if (cache.has(key)) return cache.get(key);
  const q = new URLSearchParams({ run, step: String(step), lat: lat.toFixed(2), lon: lon.toFixed(2) });
  const r = await fetch(`/api/modeldata/sounding?${q}`, { signal });
  let j = null;
  try { j = await r.json(); } catch { /* not JSON */ }
  if (!r.ok || !j || j.error) {
    const e = new Error(r.status === 429 ? 'A lot has been asked for in the last minute. Wait a moment and try again.'
      : r.status === 400 ? 'That place or time cannot be asked for.'
        : 'The weather model’s servers did not answer in time. Try again in a minute.');
    e.status = r.status;
    throw e;
  }
  if (!j.levels?.length) throw new Error('The model had no levels at that place.');
  cache.set(key, j);
  if (cache.size > 60) cache.delete(cache.keys().next().value);
  return j;
}

/* ── the place's name ───────────────────────────────────────────────────────────────────────── */
let placesP = null;
const loadPlaces = () => (placesP ||= fetch('/data/places-gbie.json').then((r) => r.json()).then((d) => d.places || []).catch(() => { placesP = null; return []; }));
const kmBetween = (a, b, c, d) => {
  const r = Math.PI / 180, x = (d - b) * r * Math.cos(((a + c) / 2) * r), y = (c - a) * r;
  return Math.hypot(x, y) * 6371;
};
const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const fmtLatLon = (lat, lon) => `${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}`;

/** A plain name for a point: the town it is in, "5 km south-west of Leeds", or its latitude and longitude. */
export async function placeName(lat, lon) {
  const list = await loadPlaces();
  let inside = null, near = null;
  for (const [name, la, lo, pop] of list) {
    if (Math.abs(la - lat) > 0.5 || Math.abs(lo - lon) > 0.8) continue;
    const km = kmBetween(lat, lon, la, lo);
    const reach = pop >= 250000 ? 9 : pop >= 50000 ? 5 : pop >= 10000 ? 3 : pop >= 2000 ? 1.6 : 0.9;
    if (km <= reach && (!inside || pop > inside.pop)) inside = { name, pop, km };
    if (pop >= 8000 && km <= 40 && (!near || km < near.km)) near = { name, km, la, lo };
  }
  if (inside) return inside.name;
  if (near) {
    const brg = (Math.atan2((lon - near.lo) * Math.cos((lat * Math.PI) / 180), lat - near.la) * 180) / Math.PI;
    return `${Math.max(1, Math.round(near.km))} km ${POINTS[Math.round(((brg + 360) % 360) / 45) % 8]} of ${near.name}`;
  }
  return fmtLatLon(lat, lon);
}

/* ── times, in UK time ──────────────────────────────────────────────────────────────────────── */
const fmtDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' });
const fmtHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const fmtValid = (ms) => `${fmtDay.format(ms)} ${fmtHour.format(ms)} ${ukZone(ms)}`;
export const fmtRun = (iso) => { const d = new Date(iso); return `${String(d.getUTCHours()).padStart(2, '0')}Z ${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`; };

/* ── physics for reading the profile ────────────────────────────────────────────────────────── */
export const esHpa = (tc) => 6.112 * Math.exp((17.67 * tc) / (tc + 243.5));
export const rhOf = (t, td) => Math.min(1, esHpa(td) / esHpa(t));
export const SKEW = 5.5;               // °C a km: the 3-D view's tilt (warmer is further out, like a skew-T's slope)

const lerp = (a, b, f) => a + (b - a) * f;
/* a value at x from sorted xs (ascending) and ys, linearly, held at the ends */
function interp(xs, ys, x) {
  if (x <= xs[0]) return ys[0];
  const n = xs.length;
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  return lerp(ys[lo], ys[hi], (x - xs[lo]) / (xs[hi] - xs[lo]));
}

export const N_GRID = 161;             // 0 .. 16 km in 100 m
export const TOP_KM = 16;

/** The profile on a fixed height grid above the ground (km), for the 3-D view and its transitions:
    { h, p, t, td, u, v, parcel (°C, NaN where the parcel stops), cloud (0..1) } as Float32Arrays, and the marks. */
export function resample(snd) {
  const zs = snd.surface.z;
  const prof = [{ ...snd.surface, z: zs }, ...snd.levels.filter((l) => l.z > zs + 5)];
  const hk = prof.map((l) => (l.z - zs) / 1000);
  const lnp = prof.map((l) => Math.log(l.p));
  const col = (k) => prof.map((l) => l[k]);
  const T = col('t'), TD = col('td'), U = col('u'), V = col('v');
  const g = { h: new Float32Array(N_GRID), p: new Float32Array(N_GRID), t: new Float32Array(N_GRID), td: new Float32Array(N_GRID),
    u: new Float32Array(N_GRID), v: new Float32Array(N_GRID), parcel: new Float32Array(N_GRID), cloud: new Float32Array(N_GRID) };
  /* the parcel's path by height: its pressures turned into heights through the profile (log p) */
  const sb = snd.parcels.surface;
  const pp = sb.path.map(([p]) => p), pt = sb.path.map(([, t]) => t);
  const hOfP = (p) => interp(lnp.map((x) => -x), hk, -Math.log(p));     // -ln p rises with height
  const ph = pp.map(hOfP);
  const pTop = ph[ph.length - 1];
  for (let i = 0; i < N_GRID; i++) {
    const h = (i * TOP_KM) / (N_GRID - 1);
    g.h[i] = h;
    g.p[i] = Math.exp(interp(hk, lnp, h));
    g.t[i] = interp(hk, T, h);
    g.td[i] = Math.min(g.t[i], interp(hk, TD, h));
    g.u[i] = interp(hk, U, h);
    g.v[i] = interp(hk, V, h);
    g.parcel[i] = h <= pTop ? interp(ph, pt, h) : NaN;
    const rh = rhOf(g.t[i], g.td[i]);
    /* cloud where the air is nearly saturated (ice clouds a little drier) */
    const lo = g.t[i] < -15 ? 0.74 : 0.84, hi = g.t[i] < -15 ? 0.9 : 0.97;
    g.cloud[i] = Math.max(0, Math.min(1, (rh - lo) / (hi - lo)));
  }
  const hp = (p) => (p ? hOfP(p) : null);
  const mu = snd.parcels.most_unstable;
  const cape = Math.max(sb.cape, mu.cape);
  return {
    ...g,
    lcl: hp(sb.lcl), lfc: hp(sb.lfc), el: hp(sb.el), cape, sbCape: sb.cape, cin: sb.cin,
    frz: snd.indices.freezing_level_m != null ? snd.indices.freezing_level_m / 1000 : 0,
    pAt: (h) => Math.exp(interp(hk, lnp, h)), hOfP,
  };
}

/** Lifted index: the air at 500 hPa less the surface parcel lifted there (°C); below zero is unstable. */
export function liftedIndex(snd) {
  const at = (pairs, p) => {
    for (let i = 0; i + 1 < pairs.length; i++) {
      const [pa, ta] = pairs[i], [pb, tb] = pairs[i + 1];
      if (p <= pa && p >= pb) return lerp(ta, tb, (Math.log(pa) - Math.log(p)) / (Math.log(pa) - Math.log(pb)));
    }
    return null;
  };
  const env = at([[snd.surface.p, snd.surface.t], ...snd.levels.map((l) => [l.p, l.t])], 500);
  const par = at(snd.parcels.surface.path, 500);
  return env == null || par == null ? null : Math.round((env - par) * 10) / 10;
}

/** The layers where cloud is likely: [{ base, top } km above the ground]. */
export function cloudLayers(g) {
  const out = [];
  let a = null;
  for (let i = 0; i < N_GRID; i++) {
    const c = g.cloud[i] > 0.35;
    if (c && a == null) a = i;
    if ((!c || i === N_GRID - 1) && a != null) { out.push({ base: g.h[a], top: g.h[c ? i : i - 1] }); a = null; }
  }
  return out.filter((l) => l.top - l.base >= 0.15);
}

/* ── the key numbers, each with a plain line ────────────────────────────────────────────────── */
export function keyNumbers(snd, U) {
  const sb = snd.parcels.surface, mu = snd.parcels.most_unstable, ix = snd.indices;
  const cape = Math.max(sb.cape, mu.cape), li = liftedIndex(snd);
  const shear = ix.shear06 * MPH;
  const out = [];
  out.push({ k: 'cape', label: 'Storm energy (CAPE)', value: `${cape} J/kg`,
    meaning: cape < 50 ? 'Almost none: air lifted here soon stops rising.' : cape < 300 ? 'A little: showers can build, thunder unlikely.'
      : cape < 1000 ? 'Moderate: enough for thunderstorms if the air is lifted.' : cape < 2500 ? 'High: strong thunderstorms are possible.' : 'Very high: violent storms are possible.' });
  out.push({ k: 'cin', label: 'Lid on the air (CIN)', value: `${sb.cin} J/kg`,
    meaning: sb.cape < 20 ? 'Nothing to hold back: there is no storm energy to release.' : sb.cin > -25 ? 'No real lid: showers can start easily.'
      : sb.cin > -100 ? 'A weak lid: heating or a front can break through it.' : 'A strong lid: storms struggle to start until something forces the air up.' });
  out.push({ k: 'li', label: 'Lifted index', value: li == null ? '—' : `${li > 0 ? '+' : ''}${li} °C`,
    meaning: li == null ? 'Not worked out at this place.' : li > 2 ? 'Stable: the rising air ends up colder than its surroundings.'
      : li > -2 ? 'Near neutral: only weak showers.' : li > -5 ? 'Unstable: thunderstorms possible.' : 'Very unstable: strong storms possible.' });
  out.push({ k: 'shear', label: 'Wind shear, ground to 6 km', value: U.fmtWind(shear),
    meaning: shear < 22 ? 'Weak: any storms pop up and fade within an hour.' : shear < 45 ? 'Moderate: storms can organise into clusters and lines.'
      : 'Strong: storms can be long-lived, even rotating.' });
  out.push({ k: 'frz', label: 'Freezing level', value: ix.freezing_level_m != null ? `${ix.freezing_level_m.toLocaleString('en-GB')} m` : 'At the ground',
    meaning: ix.freezing_level_m == null || ix.freezing_level_m < 300 ? 'Freezing at or near the ground: snow or ice is possible.'
      : ix.freezing_level_m < 900 ? 'Low: heavy showers can bring sleet, hail or hill snow.' : ix.freezing_level_m < 2500 ? 'Where rain begins as snow higher up.' : 'High: rain all the way up the hills.' });
  out.push({ k: 'pw', label: 'Water in the air', value: U.fmtRain(ix.pw_mm),
    meaning: ix.pw_mm < 12 ? 'Dry air: little rain to give.' : ix.pw_mm < 25 ? 'Average moisture.' : ix.pw_mm < 35 ? 'Moist air: downpours can be heavy.' : 'Very moist air: torrential downpours and flooding possible.' });
  return out;
}

/** The sounding read in a few plain sentences. */
export function summary(snd, U) {
  const sb = snd.parcels.surface, mu = snd.parcels.most_unstable, ix = snd.indices;
  const cape = Math.max(sb.cape, mu.cape), shear = ix.shear06 * MPH;
  const s = [];
  if (cape < 50) s.push('The air is stable: no thunderstorms.');
  else if (cape < 300) s.push('Slightly unstable: showers, but thunder is unlikely.');
  else s.push(`Unstable enough for thunderstorms${sb.cin < -100 ? ', once something breaks the lid' : ''}.`);
  if (cape >= 300 && shear >= 45) s.push('Strong shear with it: storms could organise and last.');
  if (sb.lcl_m != null && sb.lcl_m < 400) s.push(`Low cloud base, about ${Math.round(sb.lcl_m / 10) * 10} m.`);
  if (sb.el_m != null && cape >= 100) s.push(`Cloud tops could reach about ${(sb.el_m / 1000).toFixed(1)} km.`);
  if (ix.pw_mm >= 30) s.push('Very moist air: heavy downpours.');
  return s.join(' ');
}

/* skew-T guides drawn by both views */
export const RD = 287.04, CP = 1005.7, LV = 2.501e6;
const rsOf = (tk, p) => { const e = 6.112 * Math.exp((17.67 * (tk - 273.15)) / (tk - 29.65)); return (EPS * e) / Math.max(p - e, 1e-3); };
const moistDtDp = (tk, p) => { const r = rsOf(tk, p); return (RD * tk + LV * r) / (CP + (LV * LV * r * EPS) / (RD * tk * tk)) / p; };
/** A moist adiabat through (1000 hPa, tw °C), as [p, t] from pBottom up to pTop. */
export function moistAdiabat(tw, pBottom, pTop, dp = 10) {
  const run = (sgn, until) => {
    let tk = tw + 273.15, p = 1000;
    const out = [];
    while (sgn < 0 ? p > until + 1e-6 : p < until - 1e-6) {
      const h = sgn * dp;
      const k1 = moistDtDp(tk, p), k2 = moistDtDp(tk + (h * k1) / 2, p + h / 2), k3 = moistDtDp(tk + (h * k2) / 2, p + h / 2), k4 = moistDtDp(tk + h * k3, p + h);
      tk += (h * (k1 + 2 * k2 + 2 * k3 + k4)) / 6; p += h;
      out.push([p, tk - 273.15]);
    }
    return out;
  };
  return [...run(1, pBottom).reverse(), [1000, tw], ...run(-1, pTop)];
}
/** The dew point (°C) of air with mixing ratio w (g/kg) at p. */
export const dewOfMix = (w, p) => { const e = ((w / 1000) * p) / (EPS + w / 1000), a = Math.log(e / 6.112); return (243.5 * a) / (17.67 - a); };
