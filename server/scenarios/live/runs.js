/**
 * The three global models' own maps, read for the week ahead (28 Dec 2026).
 *
 * Until then the scenarios asked an outside service for these models. The site has them itself: the Model Data
 * page's layers of ECMWF, GFS and the Met Office Global, on the wide 10 km grid, one file a layer and a time
 * (<MODELDATA_DIR>/frames_eu/<model>/<run>/<layer>/<hours>.bin; server/modelData.js). MWUK is made of them too,
 * so they are there soon after each run without anyone asking.
 *
 * All three are read from the same midnight run: forecasts begun at the same moment can be compared, and the
 * seven days from then on are whole in each of them.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { GRIDS, projection } from '../../../src/lib/modelGrids.js';

const gunzip = promisify(zlib.gunzip);
const HOUR = 3600e3;

/** Every three hours to six days, then every six: what all three models have. */
export const STEPS = [...Array.from({ length: 49 }, (_, i) => i * 3), 150, 156, 162, 168];
export const LAYERS = ['mslp', 't2', 'wind10', 'precip_total'];
export const DAYS = 7;
const NEED_DAYS = 5;                                          // a model with fewer whole days than this is left out

/** The UK's day (its date) a moment falls on, and the moment that day begins. */
const ukDate = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(ms);
export function dayStart(date) {
  const noon = Date.parse(`${date}T00:00:00Z`);
  return ukDate(noon - HOUR) === date ? noon - HOUR : noon;    // summer time: the day begins at 23:00 UTC
}
const nextDate = (date, n = 1) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 24 * HOUR).toISOString().slice(0, 10);

/** The seven days from a run's own: [{ date, from, to }] in hours after the run (the first from the run's start). */
export function daysOf(runMs) {
  const first = ukDate(runMs);
  return Array.from({ length: DAYS }, (_, d) => {
    const date = nextDate(first, d);
    return { date, from: Math.max(0, (dayStart(date) - runMs) / HOUR), to: (dayStart(nextDate(date)) - runMs) / HOUR };
  });
}

const stepsIn = async (dir) => {
  try { return new Set((await fs.promises.readdir(dir)).filter((f) => /^\d+\.bin$/.test(f)).map((f) => Number(f.slice(0, -4)))); } catch { return new Set(); }
};
const last = (have) => (h) => [...STEPS].reverse().find((s) => s <= h && have.has(s));
const next = (have) => (h) => STEPS.find((s) => s >= h && have.has(s));

/** Which of the seven days a model's run has whole: every layer at every time of the day, and the rain at both its ends. */
export async function wholeDays(dir, runMs) {
  const have = Object.fromEntries(await Promise.all(LAYERS.map(async (v) => [v, await stepsIn(path.join(dir, v))])));
  have.precip_total.add(0);                                    // nothing has fallen yet when a run begins, and GFS has no map of it
  const edge = (h) => (STEPS.includes(h) ? [h] : [STEPS.filter((s) => s < h).at(-1), STEPS.find((s) => s > h)]);
  return daysOf(runMs).map((d) => STEPS.at(-1) >= d.to && [...edge(d.from), ...STEPS.filter((s) => s > d.from && s < d.to), ...edge(d.to)]
    .every((s) => LAYERS.every((v) => have[v].has(s))));
}

const tagOf = (ms) => new Date(ms).toISOString().slice(0, 13).replace(/-/g, '') + '00Z';

/** The newest midnight run of the last three days that all the models have, or else the newest that two have:
    { key, runMs, models: [{ id, dir, whole }] }, or null. */
export async function newestRuns(frames, ids, now = Date.now()) {
  const found = [];
  for (let k = 0; k < 3; k += 1) {
    const runMs = Math.floor(now / (24 * HOUR)) * 24 * HOUR - k * 24 * HOUR;
    const models = [];
    for (const id of ids) {
      const dir = path.join(frames, id, tagOf(runMs));
      const whole = await wholeDays(dir, runMs);
      if (whole.filter(Boolean).length >= NEED_DAYS) models.push({ id, dir, whole });
    }
    if (models.length >= 2) found.push({ key: `${tagOf(runMs)} ${models.map((m) => `${m.id}:${m.whole.filter(Boolean).length}`).join(' ')}`, runMs, models });
    if (models.length === ids.length) break;
  }
  return found.find((f) => f.models.length === ids.length) || found[0] || null;
}

/** One map's values at the cells asked for (NaN: none). */
export async function readCells(file, cells) {
  const raw = await gunzip(await fs.promises.readFile(file));
  const n = raw.readUInt32LE(0), head = JSON.parse(raw.toString('utf8', 4, 4 + n)), at = 4 + n;
  const { lo, hi, scale } = head, a = Math.sqrt(Math.max(lo, 0)), b = Math.sqrt(hi);
  const value = (q) => (q === 255 ? NaN : scale === 'sqrt' ? (a + (q / 254) * (b - a)) ** 2 : lo + (q / 254) * (hi - lo));
  return Float32Array.from(cells, (c) => (c < 0 ? NaN : value(raw[at + c])));
}

/** The cells of the wide grid round each place: its own, or the nine round it. */
export function cellsRound(places, reach) {
  const P = projection('eu'), { nx, ny } = GRIDS.eu, out = [];
  for (const [lat, lon] of places) {
    const [x, y] = P.toGrid(lon, lat).map(Math.floor);
    for (let dy = -reach; dy <= reach; dy += 1) for (let dx = -reach; dx <= reach; dx += 1) {
      const c = x + dx, r = y + dy;
      out.push(c < 0 || r < 0 || c >= nx || r >= ny ? -1 : r * nx + c);
    }
  }
  return out;
}
const means = (v, each) => Array.from({ length: v.length / each }, (_, i) => {
  let s = 0, n = 0;
  for (let k = i * each; k < (i + 1) * each; k += 1) if (!Number.isNaN(v[k])) { s += v[k]; n += 1; }
  return n ? s / n : null;
});

/** Between two times of a layer, straight. */
const between = (at, have) => (h) => {
  const a = last(have)(h), b = next(have)(h);
  if (a === b) return at.get(a);
  const t = (h - a) / (b - a), A = at.get(a), B = at.get(b);
  return A.map((x, i) => x + (B[i] - x) * t);
};

/**
 * A model's seven days at the points of the map and at the cities.
 *   mslp[d], rain[d]                      the day's mean pressure (hPa) and rain (mm) at each point of the map
 *   city.tmax/tmin/wind/rain[d]           the day's high, low, strongest wind (mph) and rain at each city
 * A day the run does not have whole is null in each of them. Points, and the cities' rain, are the mean of the nine cells round them
 * (30 km); a city's temperature and wind are its own cell's.
 */
export async function readWeek({ dir, whole }, runMs, points, cities) {
  const near = cellsRound(points, 1), town = cellsRound(cities, 0), townRound = cellsRound(cities, 1);
  const days = daysOf(runMs), end = Math.max(...days.filter((_, d) => whole[d]).map((d) => d.to));
  const steps = STEPS.filter((s, i) => s <= end || STEPS[i - 1] < end);
  const at = Object.fromEntries(LAYERS.map((v) => [v, new Map()])), have = new Set(steps);
  const cells = { mslp: near, precip_total: near.concat(townRound), t2: town, wind10: town }, zero = new Array(points.length + cities.length).fill(0);
  const jobs = LAYERS.flatMap((v) => steps.map((s) => [v, s]));
  const work = async () => {
    for (let j = jobs.shift(); j; j = jobs.shift()) {
      const [v, s] = j;
      if (v === 'precip_total' && s === 0) { at[v].set(s, zero); continue; }
      const got = await readCells(path.join(dir, v, `${s}.bin`), cells[v]);
      at[v].set(s, v === 't2' || v === 'wind10' ? [...got] : means(got, 9));
    }
  };
  await Promise.all(Array.from({ length: 4 }, work));

  const out = { mslp: [], rain: [], city: { tmax: [], tmin: [], wind: [], rain: [] } };
  days.forEach(({ from, to }, d) => {
    if (!whole[d]) { out.mslp.push(null); out.rain.push(null); for (const k of Object.keys(out.city)) out.city[k].push(null); return; }
    const inside = steps.filter((s) => s > from && s < to), times = [from, ...inside, to];
    const line = (v) => times.map(between(at[v], have));
    const p = line('mslp');                                    // the mean over the day, each stretch between two times by its length
    out.mslp.push(points.map((_, i) => times.slice(1).reduce((s, t, k) => s + ((p[k][i] + p[k + 1][i]) / 2) * (t - times[k]), 0) / (to - from)));
    const [a, b] = [from, to].map(between(at.precip_total, have)), rain = b.map((x, i) => Math.max(0, x - a[i]));
    out.rain.push(rain.slice(0, points.length)); out.city.rain.push(rain.slice(points.length));
    /* past six days the maps are six hours apart, and the warmest hour falls between two of them: the curve through the four round it
       gives the value half way (at 12:00 and 18:00 alone, a day's high came out more than a degree too low) */
    const t = line('t2'), T = at.t2, w = line('wind10');
    for (const a of [from, ...inside]) {
      if (!T.has(a) || T.has(a + 3) || a + 6 > to || ![a - 6, a + 6, a + 12].every((s) => T.has(s))) continue;
      t.push(T.get(a).map((x, i) => (9 * (x + T.get(a + 6)[i]) - T.get(a - 6)[i] - T.get(a + 12)[i]) / 16));
    }
    const over = (rows, f) => cities.map((_, i) => f(...rows.map((r) => r[i])));
    out.city.tmax.push(over(t, Math.max)); out.city.tmin.push(over(t, Math.min)); out.city.wind.push(over(w, Math.max));
  });
  return out;
}
