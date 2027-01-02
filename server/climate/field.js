/**
 * How a month, a run of months or a year turned out across the UK, on 2 km squares.
 *
 * Three things are put together:
 *   1. the Met Office's own 1991-2020 averages on 2 km squares (grid.bin.gz, made once by tools/climate/make_grid.py);
 *   2. its monthly figures for the ten UK climate districts and its 37 long-running stations;
 *   3. for temperatures and rain from January 2025 on, the site's own day record (../dayRecord.js): every day's high,
 *      low and rain on 2 km squares.
 * The official figures always have the last word: whatever detail the day record adds, the mean of every district is
 * the Met Office's. The day record's lasting leanings (a valley it always has too warm) are measured over all the
 * months both know, and taken out. Against the Met Office's own maps of seven months this put 87 % of the squares in
 * the same temperature class (1 °C each) and 69 % in the same rain class; districts and stations alone 83 % and 62 %.
 *
 * Differences are in °C, in hundredths of the average (rain, sunshine) or in days. Nothing here fetches anything:
 * the caller (index.js) hands the series over, and runs this in a worker.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VERSION = 3;                                            // raise when the fields are made another way
export const MAP_VARS = {
  Tmean: { ratio: false, normal: 0, st: (r) => (r.tmax != null && r.tmin != null ? (r.tmax + r.tmin) / 2 : null) },
  Tmax: { ratio: false, normal: 1, st: (r) => r.tmax },
  Tmin: { ratio: false, normal: 2, st: (r) => r.tmin },
  Rainfall: { ratio: true, normal: 3, st: (r) => r.rain },
  Sunshine: { ratio: true, normal: null, st: (r) => r.sun },
  Raindays1mm: { ratio: false, normal: null, st: null },
  AirFrost: { ratio: false, normal: null, st: (r) => r.af },
};
export const SUMMED = new Set(['Rainfall', 'Sunshine', 'Raindays1mm', 'AirFrost']);
export const daysIn = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
export const periodMonths = (y, m, n) => Array.from({ length: n }, (_, k) => [y + Math.floor((m + k) / 12), (m + k) % 12]);

/* ── the squares ── */
let G = null;
export function grid() {
  if (G) return G;
  const b = zlib.gunzipSync(fs.readFileSync(path.join(HERE, 'grid.bin.gz')));
  const k = b.readUInt32LE(0), head = JSON.parse(b.toString('utf8', 4, 4 + k)), n = head.n;
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  let at = 4 + k;
  const take = (T, len) => { const a = new T(ab, at, len); at += a.byteLength; return a; };
  const idx = take(Uint32Array, n), near = take(Int32Array, n);
  const normals = head.fields.map((_, f) => Array.from({ length: 12 }, () => Float32Array.from(take(Int16Array, n), (v) => v / head.scale[f])));
  const district = take(Uint8Array, n), country = take(Uint8Array, n);
  const xy = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) { xy[2 * i] = (idx[i] % head.gw) * 2; xy[2 * i + 1] = Math.floor(idx[i] / head.gw) * 2; }
  return (G = { head, n, gw: head.gw, gh: head.gh, idx, near, normals, district, country, xy });
}

/* A soft spread over the land alone: three running means in each direction, as good as a bell curve of `s` squares. */
function soften(a, tmp, W, H, s) {
  const r = Math.max(1, Math.round((Math.sqrt(4 * s * s + 1) - 1) / 2)), w = 1 / (2 * r + 1);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < H; y++) {
      let t = 0; const o = y * W;
      for (let x = 0; x <= r; x++) t += a[o + x];
      for (let x = 0; x < W; x++) { tmp[o + x] = t * w; if (x + r + 1 < W) t += a[o + x + r + 1]; if (x - r >= 0) t -= a[o + x - r]; }
    }
    for (let x = 0; x < W; x++) {
      let t = 0;
      for (let y = 0; y <= r; y++) t += tmp[y * W + x];
      for (let y = 0; y < H; y++) { a[y * W + x] = t * w; if (y + r + 1 < H) t += tmp[(y + r + 1) * W + x]; if (y - r >= 0) t -= tmp[(y - r) * W + x]; }
    }
  }
}
const weights = new Map(), A = { a: null, t: null };
function blur(v, s) {
  const { idx, n, gw, gh } = grid(), L = gw * gh;
  A.t ||= new Float64Array(L);
  if (!weights.has(s)) { const q = new Float64Array(L); for (let i = 0; i < n; i++) q[idx[i]] = 1; soften(q, A.t, gw, gh, s); weights.set(s, Float64Array.from(idx, (k) => q[k])); }
  const a = new Float64Array(L), q = weights.get(s), o = new Float32Array(n);
  for (let i = 0; i < n; i++) a[idx[i]] = v[i];
  soften(a, A.t, gw, gh, s);
  for (let i = 0; i < n; i++) o[i] = a[idx[i]] / Math.max(q[i], 1e-9);
  return o;
}

/** The mean of each district (1..10), weighted by `w` where given. */
export function districtMeans(v, w = null) {
  const { district, n } = grid(), s = new Float64Array(11), q = new Float64Array(11);
  for (let i = 0; i < n; i++) { const k = w ? w[i] : 1; s[district[i]] += v[i] * k; q[district[i]] += k; }
  return Array.from({ length: 10 }, (_, d) => s[d + 1] / q[d + 1]);
}
/** Puts a field right until the mean of every district is the one given, with no steps at their borders. */
function settle(f, target, ratio, w, turns) {
  const { district, n } = grid(), d = new Float32Array(n);
  for (let t = 0; t < turns; t++) {
    const now = districtMeans(f, w), k = now.map((v, i) => (ratio ? Math.log(target[i] / v) : target[i] - v));
    if (k.every((v) => Math.abs(v) < 0.004)) break;
    for (let i = 0; i < n; i++) d[i] = k[district[i] - 1];
    const s = blur(d, 18);
    for (let i = 0; i < n; i++) f[i] = ratio ? f[i] * Math.exp(s[i]) : f[i] + s[i];
  }
  return f;
}
/** What the stations say beyond the field, spread round each of them over about `L` km. */
function heedStations(f, obs, L, ratio, share) {
  const { xy, n } = grid();
  if (!obs.length) return f;
  const r = obs.map((o) => (ratio ? Math.log(Math.max(o.v, 0.01) / Math.max(f[o.i], 0.01)) : o.v - f[o.i]));
  const reach = (3 * L) ** 2, add = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0, q = 0.35;
    for (let k = 0; k < obs.length; k++) {
      const d2 = (xy[2 * i] - xy[2 * obs[k].i]) ** 2 + (xy[2 * i + 1] - xy[2 * obs[k].i + 1]) ** 2;
      if (d2 > reach) continue;
      const g = Math.exp(-d2 / (L * L)); s += g * r[k]; q += g;
    }
    add[i] = (share * s) / q;
  }
  for (let i = 0; i < n; i++) f[i] = ratio ? f[i] * Math.exp(add[i]) : f[i] + add[i];
  return f;
}

/* ── the official figures ── */
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
/** A month's 1991-2020 average from a series { year: [12] }. */
export const normalOf = (rows, m) => { const v = []; for (let y = 1991; y <= 2020; y++) if (rows?.[y]?.[m] != null) v.push(rows[y][m]); return v.length >= 20 ? mean(v) : null; };
const against = (ratio, v, normal) => (v == null || normal == null || (ratio && normal <= 0) ? null : ratio ? v / normal : v - normal);
/** The ten districts' differences from average in one month, or null when one is not out yet. */
export function districtAnomalies(regions, v, y, m) {
  const out = grid().head.districts.map((d) => against(MAP_VARS[v].ratio, regions[d]?.[y]?.[m], normalOf(regions[d], m)));
  return out.every((x) => x != null) ? out : null;
}
/** Each station's square. National Grid from latitude and longitude, near enough for 2 km squares. */
export function toGrid(lat, lon) {
  const a = 6377563.396, b = 6356256.909, F0 = 0.9996012717, R = Math.PI / 180, e2 = 1 - (b * b) / (a * a), n = (a - b) / (a + b);
  const la = lat * R, l0 = 49 * R, dl = (lon + 2) * R, s = Math.sin(la), c = Math.cos(la), t2 = Math.tan(la) ** 2;
  const nu = (a * F0) / Math.sqrt(1 - e2 * s * s), rho = (a * F0 * (1 - e2)) / (1 - e2 * s * s) ** 1.5, h2 = nu / rho - 1, p = la - l0, q = la + l0;
  const M = b * F0 * ((1 + n + 1.25 * n * n + 1.25 * n ** 3) * p - (3 * n + 3 * n * n + 2.625 * n ** 3) * Math.sin(p) * Math.cos(q)
    + 1.875 * (n * n + n ** 3) * Math.sin(2 * p) * Math.cos(2 * q) - (35 / 24) * n ** 3 * Math.sin(3 * p) * Math.cos(3 * q));
  return [400000 + nu * c * dl + (nu / 6) * c ** 3 * (nu / rho - t2) * dl ** 3 + (nu / 120) * c ** 5 * (5 - 18 * t2 + t2 * t2 + 14 * h2 - 58 * t2 * h2) * dl ** 5,
    -100000 + M + (nu / 2) * s * c * dl * dl + (nu / 24) * s * c ** 3 * (5 - t2 + 9 * h2) * dl ** 4 + (nu / 720) * s * c ** 5 * (61 - 58 * t2 + t2 * t2) * dl ** 6];
}
const squares = new Map();
function squareOf(s) {
  if (squares.has(s.id)) return squares.get(s.id);
  const { head, xy, n } = grid(), [E, N] = toGrid(s.lat, s.lon), x = (E - head.west) / 1000 - 1, y = (head.north - N) / 1000 - 1;
  let best = Infinity, at = -1;
  for (let i = 0; i < n; i++) { const d = (xy[2 * i] - x) ** 2 + (xy[2 * i + 1] - y) ** 2; if (d < best) { best = d; at = i; } }
  const out = best < 20 * 20 ? at : -1;
  squares.set(s.id, out);
  return out;
}
function stationAnomalies(stations, v, y, m) {
  const { st, ratio } = MAP_VARS[v], out = [];
  if (!st) return out;
  for (const s of stations) {
    const i = squareOf(s);
    if (i < 0) continue;
    let now = null; const past = [];
    for (const r of s.rows) {
      if (r.m !== m + 1) continue;
      if (r.y === y) now = st(r); else if (r.y >= 1991 && r.y <= 2020) { const x = st(r); if (x != null) past.push(x); }
    }
    if (now == null || past.length < 20) continue;
    if (y >= 1991 && y <= 2020) past.push(now);
    const a = against(ratio, now, mean(past));
    if (a != null) out.push({ i, v: a });
  }
  return out;
}

/* ── the day record ── */
const fileOf = (dir, y, m) => path.join(dir, `days-${y}-${String(m + 1).padStart(2, '0')}.bin`);
const beside = new Map();                                     // square -> the nearest one that had a value, last time
/** Fills the squares without a value (NaN) from the nearest one that has: { square: that one } for those more than 12 km from any. */
function fill(q) {
  const { xy, n } = grid(), far = new Map(), gaps = [];
  for (let i = 0; i < n; i++) if (Number.isNaN(q[i])) gaps.push(i);
  if (gaps.length === n) return null;
  const from = gaps.map((i) => {
    let at = beside.get(i);
    if (at == null || Number.isNaN(q[at])) {
      let best = Infinity;
      for (let k = 0; k < n; k++) { if (Number.isNaN(q[k])) continue; const d = (xy[2 * i] - xy[2 * k]) ** 2 + (xy[2 * i + 1] - xy[2 * k + 1]) ** 2; if (d < best) { best = d; at = k; } }
      beside.set(i, at);
    }
    return at;
  });
  gaps.forEach((i, g) => { const k = from[g]; if ((xy[2 * i] - xy[2 * k]) ** 2 + (xy[2 * i + 1] - xy[2 * k + 1]) ** 2 > 144) far.set(i, k); });
  const v = from.map((k) => q[k]);
  gaps.forEach((i, g) => { q[i] = v[g]; });
  return far;
}
/** A month's mean high, mean low and rain on the squares, or null unless every day of it is there. `far`: where it has no rain at all (the radar does not reach Shetland). */
export function recordMonth(dir, y, m) {
  let b;
  try { b = fs.readFileSync(fileOf(dir, y, m)); } catch { return null; }
  const k = b.readUInt32LE(0), h = JSON.parse(b.toString('utf8', 4, 4 + k)), D = h.days.length, F = h.fields.length, { near, n } = grid();
  if (D < daysIn(y, m) || h.cells * F * D * 2 + 4 + k > b.length) return null;
  const a = new Int16Array(b.buffer.slice(b.byteOffset + 4 + k, b.byteOffset + 4 + k + h.cells * F * D * 2)), out = h.fields.map(() => new Float32Array(n).fill(NaN));
  let days = 0;
  for (let i = 0; i < n; i++) {
    if (near[i] < 0 || near[i] >= h.cells) continue;
    for (let f = 0; f < F; f++) {
      let t = 0, c = 0;
      for (let d = 0, o = (near[i] * F + f) * D; d < D; d++) if (a[o + d] !== -32768) { t += a[o + d]; c++; }
      days = Math.max(days, c);
      if (c >= D - 2) out[f][i] = h.fields[f] === 'rain' ? (t / 10) * (D / c) : t / 10 / c;
    }
  }
  if (days < D) return null;                                   // a month still going on has its days, but not all filled
  const far = out.map(fill);
  return far.includes(null) ? null : { ...Object.fromEntries(h.fields.map((f, i) => [f, out[i]])), far: far[h.fields.indexOf('rain')] };
}
const ofVar = (rec, v) => { if (v === 'Tmax') return rec.tmax; if (v === 'Tmin') return rec.tmin; if (v === 'Rainfall') return rec.rain; return rec.tmax.map((x, i) => (x + rec.tmin[i]) / 2); };
const recordFiles = (dir) => { try { return fs.readdirSync(dir).filter((f) => /^days-\d{4}-\d{2}\.bin$/.test(f)).sort(); } catch { return []; } };

/** The smooth field the official figures give by themselves. */
function official(v, target, obs, m) {
  const { ratio, normal } = MAP_VARS[v], { n, normals } = grid(), f = new Float32Array(n).fill(ratio ? 1 : 0), w = ratio && normal != null ? normals[normal][m] : null;
  settle(f, target, ratio, w, 10);
  return obs ? settle(heedStations(f, obs, 50, ratio, 0.8), target, ratio, w, 5) : f;
}

/**
 * Every month of the day record for one variable: { '2026-01': { a: differences, done: whether the official figures are in } }.
 * Kept on disk until a figure or a file of it changes.
 */
export function recordPack(v, { regions, stations, recordDir, keepDir }) {
  const { ratio, normal } = MAP_VARS[v], { n, normals } = grid(), files = recordFiles(recordDir), today = new Date();
  const months = files.map((f) => [+f.slice(5, 9), +f.slice(10, 12) - 1]).filter(([y, m]) => Date.UTC(y, m + 1, 1) <= today.getTime());
  const key = createHash('sha1').update(JSON.stringify([VERSION, v, months.map(([y, m]) => {
    const s = fs.statSync(fileOf(recordDir, y, m)); return [y, m, s.size, Math.round(s.mtimeMs), districtAnomalies(regions, v, y, m), stationAnomalies(stations, v, y, m)];
  })])).digest('hex').slice(0, 16);
  const keep = keepDir && path.join(keepDir, `months-${v}.bin`);
  try {
    const b = fs.readFileSync(keep), k = b.readUInt32LE(0), h = JSON.parse(b.toString('utf8', 4, 4 + k));
    if (h.key === key) return Object.fromEntries(h.months.map(([id, done], i) => [id, { done, a: Float32Array.from(new Int16Array(b.buffer.slice(b.byteOffset + 4 + k + i * n * 2, b.byteOffset + 4 + k + (i + 1) * n * 2)), (x) => x / 1000) }]));
  } catch { /* not made yet */ }
  const all = [];
  for (const [y, m] of months) {
    const rec = recordMonth(recordDir, y, m);
    if (!rec) continue;
    const target = districtAnomalies(regions, v, y, m), q = ofVar(rec, v), N = normals[normal][m];
    all.push({ y, m, target, sm: target && official(v, target, null, m), p: q, N, far: v === 'Rainfall' ? rec.far : new Map() });
  }
  const full = all.filter((x) => x.sm), lean = new Float32Array(n);
  for (let i = 0; i < n; i++) {                                // what the record always has too much or too little of
    let s = 0, t = 0;
    for (const x of full) { if (ratio) { s += x.p[i]; t += x.N[i] * x.sm[i]; } else { s += x.p[i] - x.N[i] - x.sm[i]; t++; } }
    lean[i] = ratio ? Math.min(3, Math.max(0.3, t ? s / t : 1)) : t ? s / t : 0;
  }
  const out = {};
  for (const x of all) {
    const f = new Float32Array(n);
    for (let i = 0; i < n; i++) f[i] = ratio ? Math.max(x.p[i] / lean[i] / x.N[i], 0.003) : x.p[i] - x.N[i] - lean[i];
    for (const [i, k] of x.far) f[i] = f[k];                   // where the radar does not reach: as wet for the place as the nearest square that is measured
    /* the record by itself is as smooth as the other months are */
    let a = ratio ? blur(f.map((q) => Math.log(q)), 5).map((q) => Math.exp(q)) : blur(f, 6);
    if (x.sm) {
      const d = blur(f.map((q, i) => (ratio ? Math.log(q / Math.max(x.sm[i], 0.003)) : q - x.sm[i])), ratio ? 5 : 8);
      a = x.sm.map((q, i) => (ratio ? q * Math.exp(0.85 * d[i]) : q + 0.8 * d[i]));
      const seen = stationAnomalies(stations, v, x.y, x.m);
      if (x.far.size) { const o = official(v, x.target, seen, x.m); for (const i of x.far.keys()) a[i] = o[i]; }   // or, once they are out, as the official figures and the stations have it
      heedStations(a, seen, ratio ? 30 : 40, ratio, ratio ? 0.4 : 0.8);
      settle(a, x.target, ratio, ratio ? x.N : null, 8);
    }
    out[`${x.y}-${String(x.m + 1).padStart(2, '0')}`] = { a, done: !!x.sm };
  }
  if (keep) {
    const ids = Object.keys(out), h0 = Buffer.from(JSON.stringify({ key, months: ids.map((id) => [id, out[id].done]) })), h = Buffer.concat([h0, Buffer.alloc((4 - (h0.length % 4)) % 4, 32)]), l = Buffer.alloc(4);
    l.writeUInt32LE(h.length);
    fs.mkdirSync(keepDir, { recursive: true });
    fs.writeFileSync(`${keep}.part`, Buffer.concat([l, h, ...ids.map((id) => Buffer.from(Int16Array.from(out[id].a, (q) => Math.max(-32000, Math.min(32000, Math.round(q * 1000)))).buffer))]));
    fs.renameSync(`${keep}.part`, keep);
  }
  return out;
}

/**
 * A period's map: { a: difference on every square, actual: value on every square (temperatures and rain), from }.
 * `from` says what each month rests on: 'both', 'official' (districts and stations) or 'record' (the official figures are not out).
 */
export function periodMap(v, y, m, count, src) {
  const { ratio, normal } = MAP_VARS[v], { n, normals } = grid(), sum = SUMMED.has(v);
  const pack = normal != null ? recordPack(v, src) : {};
  const a = new Float32Array(n), actual = normal != null ? new Float32Array(n) : null, usual = new Float32Array(n), from = [];
  let W = 0;
  for (const [yy, mm] of periodMonths(y, m, count)) {
    const p = pack[`${yy}-${String(mm + 1).padStart(2, '0')}`];
    let f = p?.a;
    if (!f) {
      const target = districtAnomalies(src.regions, v, yy, mm);
      if (!target) return null;
      f = official(v, target, stationAnomalies(src.stations, v, yy, mm), mm);
    }
    from.push(!p ? 'official' : p.done ? 'both' : 'record');
    const d = daysIn(yy, mm), N = normal != null ? normals[normal][mm] : null;
    /* sunshine has no averages square by square: its months weigh what they usually bring across the UK */
    const u = ratio && !N ? normalOf(src.regions.UK, mm) : 0;
    for (let i = 0; i < n; i++) {
      if (ratio) { const b = N ? N[i] : u; a[i] += b * f[i]; usual[i] += b; } else if (sum) a[i] += f[i];
      else { a[i] += f[i] * d; if (N) usual[i] += N[i] * d; }
    }
    W += d;
  }
  for (let i = 0; i < n; i++) {
    if (ratio) { if (actual) actual[i] = a[i]; a[i] = a[i] / usual[i]; } else if (!sum) { a[i] /= W; if (actual) actual[i] = usual[i] / W + a[i]; }
  }
  return { a, actual, from };
}

/** The mean over a country (1 England, 2 Wales, 3 Scotland, 4 Northern Ireland; 0 for all of the UK). */
export function countryMean(v, c = 0) {
  const { country, n } = grid();
  let s = 0, q = 0;
  for (let i = 0; i < n; i++) if (!c || country[i] === c) { s += v[i]; q++; }
  return s / q;
}

export const COUNTRIES = ['UK', 'England', 'Wales', 'Scotland', 'Northern_Ireland'];
/**
 * The figures of the months the Met Office has not given yet, from the day record: { '2026-12': { UK: 6.8, ... } }.
 * What the squares' mean differs from the official figure in the other months (a border drawn another way) is taken out.
 */
export function unofficialFigures(v, src) {
  const { ratio, normal } = MAP_VARS[v];
  if (normal == null) return {};
  const pack = recordPack(v, src), { n, normals } = grid(), out = {}, off = COUNTRIES.map(() => []);
  for (const [id, x] of Object.entries(pack)) {
    const [y, m] = [+id.slice(0, 4), +id.slice(5) - 1], N = normals[normal][m], f = new Float32Array(n);
    for (let i = 0; i < n; i++) f[i] = ratio ? N[i] * x.a[i] : N[i] + x.a[i];
    const q = COUNTRIES.map((_, c) => countryMean(f, c));
    if (x.done) COUNTRIES.forEach((c, k) => { const o = src.regions[c]?.[y]?.[m]; if (o != null) off[k].push(ratio ? o / q[k] : o - q[k]); });
    else out[id] = q;
  }
  for (const q of Object.values(out)) q.forEach((x, k) => { const d = off[k].length ? mean(off[k]) : ratio ? 1 : 0; q[k] = Math.round((ratio ? x * d : x + d) * 100) / 100; });
  return Object.fromEntries(Object.entries(out).map(([id, q]) => [id, Object.fromEntries(COUNTRIES.map((c, k) => [c, q[k]]))]));
}

if (!isMainThread && workerData?.climateMap) {
  const { v, y, m, count, src, figures } = workerData.climateMap;
  if (figures) parentPort.postMessage(unofficialFigures(v, src));
  else {
    const r = periodMap(v, y, m, count, src);
    parentPort.postMessage(r, r ? [r.a.buffer, ...(r.actual ? [r.actual.buffer] : [])] : []);
  }
}
