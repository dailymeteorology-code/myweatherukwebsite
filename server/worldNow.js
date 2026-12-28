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
     rain  by how many of the airports within 80 km report some, and the forecast's own chance of it (chanceBy), for now and, less from
           hour to hour, for the time after it. Against 24 hours of reports of 4,500 airports (two runs of 27 December) the hits of an
           hour shown wet go from .42 to .48 in the first hour, .41 to .46 in the second and .41 to .44 in the third, and the chance's
           Brier skill from .39 to .45 in the first. An airport that has nothing to tell rain with does not count as a dry one (MUTE) */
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
/** A station that cannot tell whether it rains: an American automatic one says so by "AO1" in its remarks (411 airports, with rain in 0.5 % of
    their reports where 13 % was to be expected), the others by "//" in the place of the weather. */
const MUTE = /\bA[O0]1A?\b|\bAUTO\b.* \/\/ /;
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
    o.wet = o.fall ? true : (o.vis == null && !f[wx]) || MUTE.test(f[raw]) ? null : false;      // a report without weather or visibility does not say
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

/** What the airports within 80 km (`near`) say of rain, the nearest counting most: { share (0 to 1) of them that report some, said (0 to 1)
    how much they say at all, rate (mm/h) and snow (0 to 1) of what they report }, or null where none of them says. */
export function rainSaid(near) {
  const say = near.filter((o) => o.wet != null && o.km <= 80).map((o) => ({ o, w: Math.exp(-o.km / 25) }));
  if (!say.length) return null;
  const wet = say.filter((x) => x.o.wet), all = say.reduce((s, x) => s + x.w, 0), some = wet.reduce((s, x) => s + x.w, 0);
  const of = (k) => (some ? wet.reduce((s, x) => s + x.w * x.o.fall[k], 0) / some : null);
  return { share: some / (all + 0.15), said: all / (all + 0.15), rate: of('rate'), snow: of('snow') };
}
/* What they say counts by as much less an hour, to a third in `hours`. Found on the 24 hours of reports named above. */
const RAIN = { share: 4, said: 1.8, own: 0.45, hours: 2.5 };
/** The chance of rain (%) so many `hours` from their reports, by them and the forecast's own chance (%). */
export function chanceBy(rain, own, hours) {
  const L = Math.log((own + 1) / (101 - own)), d = Math.exp(-hours / RAIN.hours);
  const odds = Math.exp(L + d * (RAIN.share * rain.share - rain.said * Math.max(0, RAIN.said + RAIN.own * L)));
  return clamp((101 * odds - 1) / (1 + odds), 0, 100);
}
const WET_NOW = 30, WET_HOUR = 45;                           // %: from here on it rains now; and an hour near them has at least a light rain
const LIGHT = 0.25;                                          // mm/h: what fell in such hours by the gauges of America's airports (0.22)

const MOST_OFF = { t2: 7, td2: 7, wind: 25 };                // an airport further than this from the middle of the others has a broken instrument
/** The place's hours held to its airports: { at (ms), t2, td2, wind, sky (what to add), vis (the same for its logarithm), fog (an airport of
    the place's own level within 20 km is in it), rain (rainSaid), n, km }, or null where no airport is near enough. `soon(o)`: the
    forecast's own values at an airport at the time of its report. `skip`: an airport to leave out (for trials). */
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
  held.rain = rainSaid(near);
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
  for (const [snow, all] of [['snow_step', 'precip_step'], ['snow_rate', 'precip_rate'], ['snow_sum', 'precip_sum']]) change(snow, (x, i) => (share[i] && out.v[all]?.[i] > 0 ? r2(clamp(x + share[i] * out.v[all][i], 0, out.v[all][i])) : x));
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
  return { ...out, v, p_rain: held.rain ? rainHeld(out, v, held, snowShare) : out.p_rain };
}
/** The chances of rain with what the airports report of it in them (chanceBy), and in `v`, the held values, the amounts with it: as much more
    or less as the chance is, and at least a light rain in an hour that is likely wet by them. */
function rainHeld(out, v, held, snowShare) {
  const had = (names) => names.filter((k) => v[k]), chances = out.p_rain.slice();
  const amounts = had(['precip_step', 'precip_sum']), rates = had(['precip_rate']), white = { precip_step: 'snow_step', precip_sum: 'snow_sum', precip_rate: 'snow_rate' };
  for (const k of [...amounts, ...rates]) { v[k] = v[k].slice(); if (v[white[k]]) v[white[k]] = v[white[k]].slice(); }
  out.times.forEach((t, i) => {
    const own = out.p_rain[i], span = out.span[i] || 1, from = t - span * HOUR;
    const hours = held.at > from && held.at <= t ? 0 : Math.abs((from + t) / 2 - held.at) / HOUR;
    if (own == null || hours > 5 * RAIN.hours) return;
    const p = chanceBy(held.rain, own, hours), more = clamp(p / Math.max(own, 1), 0, 2), least = held.rain.share > 0 && p >= WET_HOUR ? LIGHT : 0;
    chances[i] = Math.round(p);
    for (const k of [...amounts, ...rates]) {
      const was = v[k][i], snow = v[white[k]];
      if (was == null) continue;
      const part = !snow ? 0 : was > 0 ? Math.min(1, (snow[i] ?? 0) / was) : v.t2?.[i] == null ? 0 : snowShare(v.t2[i], v.rh2?.[i] ?? 85);
      v[k][i] = r2(Math.max(was * more, least * (rates.includes(k) ? 1 : span)));
      if (snow) snow[i] = r2(v[k][i] * part);
    }
  });
  return chances;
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
  if (held.rain) {                                           // the hour's own chance has them in it: it rains now, or it does not, by that one number
    const { rate, snow } = held.rain, own = out.span[i] > 0 ? (out.v.precip_step?.[i] ?? 0) / out.span[i] : 0, air = snowShare(o.t2, o.rh2 ?? 85);
    o.radar = out.p_rain[i] >= WET_NOW ? r2(Math.max(0.15, rate == null ? own : own >= 0.1 ? (rate + own) / 2 : rate)) : 0;
    o.snow = r2(o.radar ? (air + (snow ?? air)) / 2 : 0);
  }
  o.airports = { n: held.n, km: held.km };
  return o;
}
/** When the reports were last read (ms), for keys of what is made from them. */
export const reportsAt = () => stamp;
