/* What the airports of the world report now, for the places abroad (27 Dec 2026).

   A forecast is wrong in much the same way at one airport as at the next. So the server reads the newest report of every airport of the
   world every ten minutes (NOAA aviationweather.gov: one file of 255 KB, some 5,000 airports), and a place abroad has its hours held to
   them, as the UK's are held to its own analysis (locationWeather.js anchorToNow). Tried at 4,970 airports on the evening of 27 December,
   each left out in turn: the present temperature is out by 0.95 °C instead of 1.36 (by 0.72 where another airport is within 25 km), the
   humidity by 6.1 % instead of 8.0, the cloud by 15 % of the sky instead of 17; of the rain that falls 65 % is found instead of 58 %, of
   mist and haze (under 5 km) 44 % instead of 33 %, of fog 24 % instead of 14 %, each with less of it said wrongly.
     temperature, dew point, wind, cloud, how far it can be seen   what the page's own forecast is out by at the eight airports nearest to the
           place, spread to it by how alike such errors are over that distance and that difference in height (spread), fading out of the hours
           round now (FADE)
     rain  only for now: by how many of the airports round it report some, and the forecast's own chance of it (wetNow) */
import zlib from 'node:zlib';
import { haversineKm } from './aiw/geometry.js';
import { fogHeld } from './mwukPlace.js';

const HOUR = 3600e3, MPH = 1.15078;
const FILE = 'https://aviationweather.gov/data/cache/metars.cache.csv.gz';
const EVERY = 10 * 60e3, OLD = 90 * 60e3;                    // read so often; a report older than this says nothing of now
const REACH = 300, MOST = 8;                                 // km; airports
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const r2 = (x) => (x == null || Number.isNaN(x) ? null : Math.round(x * 100) / 100);
/** The humidity (%) of air at t with its dew point at td, both in °C. */
export const rhOf = (t, td) => Math.min(100, 100 * Math.exp((17.625 * td) / (243.04 + td) - (17.625 * t) / (243.04 + t)));

/* ── the reports ── */
const SKY = { FEW: 19, SCT: 44, BKN: 75, OVC: 100, OVX: 100, VV: 100 };                          // % of the sky
const HIGH_FT = 20000;                                       // from here up it is cloud the sun shines through
const NOTHING = /\b(CAVOK|NSC|NCD|CLR|SKC)\b/;
const RATE = { '-': 0.6, '': 2.5, '+': 8 };                  // mm/h: what light, plain and heavy stand for
const fields = (s) => {
  const out = [];
  let c = '', q = false;
  for (const ch of s) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(c); c = ''; } else c += ch; }
  out.push(c);
  return out;
};
/** What is falling in a report's weather ("-SHRA BR"): { rate (mm/h), snow (0 to 1) }, or null. What is only near by ("VCSH") is not. */
export function falling(wx) {
  for (const w of String(wx || '').split(' ')) {
    if (/^VC/.test(w) || !/(RA|DZ|SN|SG|PL|IC|GR|GS|UP)/.test(w)) continue;
    const rain = /(RA|DZ)/.test(w), snow = /(SN|SG|GS)/.test(w), much = RATE[/^[-+]/.test(w) ? w[0] : ''];
    return { rate: /DZ/.test(w) && !/(RA|SN)/.test(w) ? much / 4 : much, snow: snow ? (rain ? 0.5 : 1) : 0 };
  }
  return null;
}
/** The reports in the file, the newest of each airport: [{ id, t (ms), lat, lon, z (m), t2, td2, wind, gust (mph), vis (km, 10 for that and
    more), sky (% of it under cloud below 20,000 ft), bare (no cloud reported, by who or what does not look higher up), wet, fall }]. */
export function readReports(text) {
  const rows = text.split('\n'), head = rows.findIndex((r) => r.startsWith('raw_text,'));
  if (head < 0) return [];
  const names = fields(rows[head].trim()), col = (n) => names.indexOf(n), last = new Map();
  const [raw, id, time, la, lo, t2, td2, ws, wg, vis, wx, up] = ['raw_text', 'station_id', 'observation_time', 'latitude', 'longitude', 'temp_c', 'dewpoint_c', 'wind_speed_kt',
    'wind_gust_kt', 'visibility_statute_mi', 'wx_string', 'elevation_m'].map(col);
  const covers = names.map((n, i) => (n === 'sky_cover' ? i : -1)).filter((i) => i >= 0);
  for (const row of rows.slice(head + 1)) {
    if (!row) continue;
    const f = fields(row.trim()), num = (i) => { const x = parseFloat(f[i]); return Number.isFinite(x) ? x : null; };
    const o = { id: f[id], t: Date.parse(f[time]), lat: num(la), lon: num(lo), z: num(up), t2: num(t2), td2: num(td2), wind: num(ws), gust: num(wg), vis: num(vis) };
    if (o.lat == null || o.lon == null || !Number.isFinite(o.t) || (last.get(o.id)?.t ?? 0) >= o.t) continue;
    for (const k of ['wind', 'gust']) if (o[k] != null) o[k] *= MPH;
    if (o.vis != null) o.vis = Math.min(10, o.vis >= 6 ? 10 : o.vis * 1.609);                   // six miles stands for "10 km or more"
    const layers = covers.map((i) => [SKY[f[i]], parseFloat(f[i + 1])]).filter(([c]) => c != null);
    const low = layers.filter(([c, ft]) => !(ft >= HIGH_FT) || c == null).map(([c]) => c);
    o.bare = !layers.length && NOTHING.test(f[raw]);
    o.sky = layers.length ? Math.max(0, ...low) : o.bare ? 0 : null;
    o.fall = falling(f[wx]);
    o.wet = o.vis == null && !f[wx] ? null : !!o.fall;        // a report without weather or visibility does not say
    last.set(o.id, o);
  }
  return [...last.values()];
}
let reports = [], stamp = 0;
/** The reports in use (tests give their own). */
export const useReports = (list, at = Date.now()) => { reports = list; stamp = at; };
export async function refreshReports() {
  try {
    const res = await fetch(FILE, { signal: AbortSignal.timeout(30e3) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const list = readReports(zlib.gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8'));
    if (list.length < 500) throw new Error(`only ${list.length} airports in it`);
    useReports(list);
  } catch (e) { console.warn(`[world] the airports' reports could not be read: ${e.message}`); }
}
export function startReports() {
  setTimeout(refreshReports, 8e3).unref();
  setInterval(refreshReports, EVERY).unref();
}
/** The airports round a place whose report is fresh, nearest first: [{ …report, km }]. */
export function around(lat, lon, now, list = reports, reach = REACH) {
  const box = reach / 111, wide = box / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  return list.filter((o) => Math.abs(o.lat - lat) <= box && Math.abs(((o.lon - lon + 540) % 360) - 180) <= wide && now - o.t <= OLD && o.t - now <= 15 * 60e3)
    .map((o) => ({ ...o, km: haversineKm(lat, lon, o.lat, o.lon) })).filter((o) => o.km <= reach).sort((a, b) => a.km - b.km);
}

/* ── one place's error out of others' ── */
/** How alike the forecast's errors are at two places so many km and so many metres of height apart, [L1, a, L2, own, up]: the share `a`
    of an error is lost within some L1 km, `own` is each airport's alone, and the rest goes within L2; `up` metres do as much. Fitted on
    the errors of 27 Dec 2026, on North America's and on the rest of the world's alike. */
const LIKE = { t2: [30, 0.4, 300, 0.15, 500], td2: [30, 0.4, 150, 0.15, 500], wind: [30, 0.25, 600, 0.45, 500], sky: [50, 0.3, 400, 0.2, 1000], vis: [100, 0.4, 500, 0.15, 300] };
const alike = ([L1, a, L2, own, up], km, m) => (a * Math.exp(-km / L1) + (1 - own - a) * Math.exp(-km / L2)) * Math.exp(-m / up);
/** The error of `kind` to expect at a place, out of those at airports round it, `at`: [{ km, lat, lon, z, e }], and its height: the weights
    are those that leave the least error where errors are alike in that way (simple kriging). */
export function spread(kind, at, z) {
  const n = at.length, like = LIKE[kind];
  if (!n) return 0;
  const A = at.map((p, i) => [...at.map((q, j) => (i === j ? 1 : alike(like, haversineKm(p.lat, p.lon, q.lat, q.lon), Math.abs(p.z - q.z)))), alike(like, p.km, Math.abs(p.z - z))]);
  for (let i = 0; i < n; i++) {                              // elimination: the matrix is symmetric, with 1 down its middle
    for (let j = i + 1; j < n; j++) {
      const f = A[j][i] / A[i][i];
      if (f) for (let k = i; k <= n; k++) A[j][k] -= f * A[i][k];
    }
  }
  const w = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) w[i] = (A[i][n] - A[i].slice(i + 1, n).reduce((s, a, k) => s + a * w[i + 1 + k], 0)) / A[i][i];
  return at.reduce((s, p, i) => s + w[i] * p.e, 0);
}
const lowCloud = (f) => 100 - ((100 - (f.lcc ?? 0)) * (100 - (f.mcc ?? 0))) / 100;               // % of the sky under low or middle cloud
const sight = (km) => Math.log(clamp(km, 0.05, 10));                                             // a report's view ends at ten kilometres
/** What the forecast `f` is out by at an airport that reports `o`, by kind; what is too far out to be an error of the weather is left out. */
export function outBy(o, f) {
  const e = {}, put = (k, x, most) => { if (Number.isFinite(x) && Math.abs(x) <= most) e[k] = x; };
  if (o.t2 != null && f.t2 != null) put('t2', o.t2 - f.t2, 12);
  if (o.td2 != null && f.td2 != null && e.t2 != null) put('td2', o.td2 - f.td2, 14);
  if (o.wind != null && f.wind10 != null) put('wind', o.wind - f.wind10, 40);
  if (o.sky != null && f.lcc != null) put('sky', o.bare ? -f.lcc : o.sky - lowCloud(f), 100);
  if (o.vis != null && f.vis != null) put('vis', sight(o.vis) - sight(f.vis), 9);
  return e;
}
const middle = (xs) => { const s = [...xs].sort((a, b) => a - b), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : 0; };

/** Whether it rains at a place now, from the airports within 80 km (`near`), the nearest counting most, and the forecast's own chance (%):
    { chance (0 to 1), rate (mm/h) and snow (0 to 1) of those that report some }, or null where none of them says. */
export function wetNow(near, chance) {
  const say = near.filter((o) => o.wet != null && o.km <= 80).map((o) => ({ o, w: Math.exp(-o.km / 25) }));
  const all = say.reduce((s, x) => s + x.w, 0), wet = say.filter((x) => x.o.wet), some = wet.reduce((s, x) => s + x.w, 0);
  if (!say.length) return null;
  const [a, b, c, d] = WET, s = a + (b * some) / (all + 0.15) + (c * all) / (all + 0.15) + d * Math.log(((chance ?? 10) + 1) / (101 - (chance ?? 10)));
  return { chance: 1 / (1 + Math.exp(-s)), rate: some ? wet.reduce((x, y) => x + y.w * y.o.fall.rate, 0) / some : null, snow: some ? wet.reduce((x, y) => x + y.w * y.o.fall.snow, 0) / some : null };
}
const WET = [-0.47, 4.66, -1.88, 0.59], RAINS = 0.27;        // the chance from which on the most of it is found for the least said wrongly

const MOST_OFF = { t2: 7, td2: 7, wind: 25 };                // an airport further than this from the middle of the others has a broken instrument
/** The place's hours held to its airports: { at (ms), t2, td2, wind, sky (what to add), vis (the same for its logarithm), fog (an airport of
    the place's own level within 20 km is in it), near, n, km }, or null where no airport is near enough. `soon(o)`: the forecast's own values
    at an airport at the time of its report. `skip`: an airport to leave out (for trials). */
export async function airportsAt(lat, lon, z, soon, { now = Date.now(), skip = null, list = reports } = {}) {
  const near = around(lat, lon, now, list).filter((o) => o.id !== skip && o.z != null);
  const got = (await Promise.all(near.slice(0, MOST + 2).map(async (o) => { const f = await soon(o).catch(() => null); return f && { ...o, f, e: outBy(o, f) }; }))).filter(Boolean);
  if (!got.length) return null;
  const held = { n: Math.min(MOST, got.length), km: Math.round(got[0].km), at: 0 };
  let W = 0;
  for (const o of got.slice(0, MOST)) { const w = Math.exp(-o.km / 60); held.at += w * (o.t - now); W += w; }
  held.at = Math.min(now, now + held.at / W);
  for (const k of Object.keys(LIKE)) {
    let at = got.filter((o) => o.e[k] != null).slice(0, MOST).map((o) => ({ km: o.km, lat: o.lat, lon: o.lon, z: o.z, e: o.e[k] }));
    if (at.length >= 4 && MOST_OFF[k]) { const m = middle(at.map((o) => o.e)); at = at.filter((o) => Math.abs(o.e - m) <= MOST_OFF[k]); }
    held[k] = r2(spread(k, at, z));
  }
  const beside = got.find((o) => o.km <= 20 && o.vis != null && z - o.z <= 250 && o.z - z <= 120);
  held.fog = beside?.vis < 1;
  if (held.fog && beside.e.vis != null) held.vis = r2(Math.min(held.vis, beside.e.vis));           // in fog close by nothing is taken off it
  held.near = near.filter((o) => o.km <= 80);
  return held;
}

/* ── the hours held to it ── */
/** Hours after which such an error has shrunk to a third: 20 runs of 2026 at 73 airports (of the temperature's 52 % is left after three
    hours, 33 % after six, 19 % after nine), the cloud's and the visibility's as in the UK. */
export const FADE = { t2: 5, td2: 7, wind: 4, sky: 2, vis: 3 };
const between = (T, xs, t) => {
  const i = T.findIndex((x) => x >= t);
  if (i < 0 || !xs) return null;
  if (i === 0 || T[i] === t) return T[i] === t ? xs[i] : null;
  const a = xs[i - 1], b = xs[i];
  return a == null || b == null ? a ?? b : a + ((b - a) * (t - T[i - 1])) / (T[i] - T[i - 1]);
};
/** A forecast ({ times, v, p_rain, … }) held to the airports (airportsAt); a new one. `snowShare(t, rh)`: how much of what falls is snow. */
export function holdTo(out, held, snowShare) {
  if (!held) return out;
  const T = out.times, v = { ...out.v }, left = (i, k) => { const x = Math.exp(-Math.abs(T[i] - held.at) / (FADE[k] * HOUR)); return x < 0.02 ? 0 : x; };
  const change = (name, f) => { if (out.v[name]) v[name] = out.v[name].map((x, i) => (x == null ? x : f(x, i))); };
  change('t2', (x, i) => r2(x + held.t2 * left(i, 't2')));
  change('td2', (x, i) => (left(i, 'td2') || left(i, 't2') ? r2(Math.min(x + held.td2 * left(i, 'td2'), v.t2[i] ?? 99)) : x));
  change('rh2', (x, i) => (v.t2[i] == null || v.td2?.[i] == null || !left(i, 'td2') ? x : Math.round(rhOf(v.t2[i], v.td2[i]))));
  change('tmax_step', (x, i) => (left(i, 't2') ? r2(Math.max(x + held.t2 * left(i, 't2'), v.t2[i] ?? -99)) : x));
  change('tmin_step', (x, i) => (left(i, 't2') ? r2(Math.min(x + held.t2 * left(i, 't2'), v.t2[i] ?? 99)) : x));
  /* what falls is snow or rain by the air it falls through, so its share moves as that does */
  const share = T.map((_, i) => (left(i, 't2') && out.v.rh2?.[i] != null ? snowShare(v.t2[i], v.rh2[i]) - snowShare(out.v.t2[i], out.v.rh2[i]) : 0));
  for (const [snow, all] of [['snow_step', 'precip_step'], ['snow_rate', 'precip_rate']]) change(snow, (x, i) => (share[i] && out.v[all]?.[i] > 0 ? r2(clamp(x + share[i] * out.v[all][i], 0, out.v[all][i])) : x));
  change('wind10', (x, i) => r2(Math.max(0, x + held.wind * left(i, 'wind'))));
  change('gust10', (x, i) => { const a = out.v.wind10?.[i], b = v.wind10?.[i]; return a == null || b == null || a === b ? x : r2(Math.max(b, x * clamp((b + 2) / (a + 2), 0.6, 1.6))); });
  /* cloud: the low and the middle by as much more or less of it, new cloud low (an airport's is), and the high cloud above as it was */
  if (out.v.lcc && out.v.mcc && out.v.tcc && held.sky) {
    for (const k of ['lcc', 'mcc', 'tcc']) v[k] = out.v[k].slice();
    T.forEach((_, i) => {
      const x = held.sky * left(i, 'sky'), l = out.v.lcc[i], m = out.v.mcc[i], c = out.v.tcc[i];
      if (!x || l == null || m == null || c == null) return;
      const was = lowCloud({ lcc: l, mcc: m }), is = clamp(was + x, 0, 100), open = was < 99.5 ? (100 - Math.max(c, was)) / (100 - was) : 1 - (out.v.hcc?.[i] ?? 0) / 100;
      if (is <= was) { v.lcc[i] = Math.round((l * is) / was); v.mcc[i] = Math.round((m * is) / was); } else v.lcc[i] = Math.round(100 - (100 * (100 - is)) / Math.max(100 - m, 100 - is, 1));
      v.tcc[i] = Math.round(100 - (100 - is) * open);
    });
  }
  /* fog and haze: as many times less (or more) far as at the airports, and the chance of fog with it. What lies past the ten kilometres of
     a report counts as ten where the airports see less than the forecast by half and more, and less so the nearer the two are */
  if (held.vis && out.v.vis) {
    change('vis', (x, i) => {
      const d = held.vis * left(i, 'vis'), from = d < 0 && x > 10 ? x * (10 / x) ** Math.min(1, -d / 0.7) : x;
      return d ? r2(clamp(from * Math.exp(d), 0.03, Math.max(x, 25))) : x;
    });
    change('fog', (x, i) => fogHeld(x, out.v.vis[i], v.vis[i], Math.abs(T[i] - held.at) / HOUR));
  }
  return { ...out, v };
}
/** This minute out of a forecast that is held to the airports, as the page takes what is measured (ukvLocation.js), or null. `valid` is
    when the airports reported. */
export function nowOf(out, held, snowShare, now = Date.now()) {
  if (!held) return null;
  const o = { valid: new Date(held.at).toISOString() };
  for (const k of ['t2', 'td2', 'wind10', 'gust10', 'mslp', 'tcc', 'lcc', 'mcc', 'hcc', 'vis', 'fog']) o[k] = r2(between(out.times, out.v[k], now));
  if (o.t2 == null) return null;
  o.rh2 = o.td2 == null ? null : Math.round(rhOf(o.t2, o.td2));
  const i = out.times.findIndex((t) => t >= now), j = i > 0 && now - out.times[i - 1] < out.times[i] - now ? i - 1 : i;
  o.wdir10 = out.v.wdir10?.[j] ?? null;
  if (held.fog && o.vis < 1) o.fog = 100;                    // it is reported, so it is there
  const wet = wetNow(held.near, out.p_rain[i]);
  if (wet) {
    const own = out.span[i] > 0 ? (out.v.precip_step?.[i] ?? 0) / out.span[i] : 0;
    o.radar = wet.chance >= RAINS ? r2(Math.max(0.15, wet.rate == null ? own : own >= 0.1 ? (wet.rate + own) / 2 : wet.rate)) : 0;
    o.snow = r2(o.radar ? (snowShare(o.t2, o.rh2 ?? 85) + (wet.snow ?? snowShare(o.t2, o.rh2 ?? 85))) / 2 : 0);
  }
  o.airports = { n: held.n, km: held.km };
  return o;
}
/** When the reports were last read (ms), for keys of what is made from them. */
export const reportsAt = () => stamp;
