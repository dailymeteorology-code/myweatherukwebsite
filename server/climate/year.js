/**
 * A place's own look back at a year (2 Jan 2027, the user: "the person can search up their location, to get a custom look back at the year" and
 * "a spotify [wrapped] like thing for the location the person is in"), for the News story on 2026 and for MyWeather Wrapped.
 *
 *   GET /api/climate/year?lat=51.89&lon=-0.52&year=2026[&name=Dunstable]
 *
 * What it rests on:
 *   the days     the site's own day record (../dayRecord.js): each day's high, low and rain on 2 km squares
 *   the months   the same squares held to the Met Office's monthly figures, against its 1991-2020 averages (field.js, as the climate maps are)
 *   the region   the Met Office's series for the climate district the place is in: its year, where that stands since 1884, its sunshine
 *   wind and snow   what the nearest airport reported through the year (airports-<year>.json, made once by tools/climate/make_airports.py)
 *   the towns    the same days counted for each town and village of the UK once, in a worker, and kept beside the climate maps
 *
 * Months the Met Office has not given its figures for come from the day record and are named in `own`; they follow by themselves.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { AREAS, DAYREC_DATA, districtNear, monthAt, rowNear } from '../dayRecord.js';
import { climate } from '../pastFuture/index.js';
import { reverseName } from '../placeSearch.js';
import { KEEP, periodFigure, seriesOf, standing } from './index.js';
import { grid, normalOf } from './field.js';
import { RANKED, countDays, districtYear, figuresOf, hold, holdOf, keptTowns, kmTo, postsOf, shareBelow, squareAt, squareMonths, wholeYear } from './yearStats.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const r1 = (x) => (x == null ? null : Math.round(x * 10) / 10), r2 = (x) => (x == null ? null : Math.round(x * 100) / 100), pad = (n) => String(n).padStart(2, '0');

/* the named storms that reached the UK, by the days they did: the Met Office's storm pages (and the sources in ../scenarios/data/events.js) */
export const STORMS = {
  2026: [['Goretti', '2026-01-08', '2026-01-09'], ['Ingrid', '2026-01-24', '2026-01-24'], ['Chandra', '2026-01-26', '2026-01-27'], ['Dave', '2026-04-04', '2026-04-05'],
    ['Austen', '2026-10-23', '2026-10-23'], ['Boelo', '2026-10-24', '2026-10-25'], ['Éric', '2026-12-31', '2027-01-01']],
};
export const stormOn = (day) => (STORMS[day.slice(0, 4)] || []).find(([, a, b]) => day >= a && day <= b)?.[0] || null;
/** The years there is a whole day record and a file of the airports for. */
const YEARS = [2026];

/** The nearest airport (within 90 km) whose reports of a thing are whole enough to count by. */
export const nearestAirport = (list, lat, lon, ok) => list.filter(ok).map((a) => ({ ...a, km: Math.round(kmTo(lat, lon, a)) })).filter((a) => a.km <= 90).sort((a, b) => a.km - b.km)[0] || null;

/* ── the towns, counted once for each state of the record and the figures ── */
const towns = new Map();                                      // year -> { key, value | promise }
let townList = null;
const placesOf = () => { townList ||= JSON.parse(fs.readFileSync(path.join(HERE, '..', 'data', 'geo', 'places-uk-ie.json'), 'utf8')).rows.filter((p) => p[5] === 'GB' && ['city', 'town', 'village'].includes(p[3])).map((p) => [p[1], p[2]]); return townList; };
function townsOf(year, key) {
  const hit = towns.get(year);
  if (hit?.key === key) return hit.value;
  const kept = keptTowns(KEEP, year, key);
  const value = kept ? Promise.resolve(kept) : new Promise((ok, no) => {
    const w = new Worker(fileURLToPath(new URL('./yearStats.js', import.meta.url)), { workerData: { yearTowns: { recordDir: DAYREC_DATA, keepDir: KEEP, year, key, towns: placesOf() } } });
    w.once('message', ok); w.once('error', no); w.once('exit', (c) => c && no(new Error('the towns could not be counted')));
  });
  towns.set(year, { key, value });
  value.catch(() => { if (towns.get(year)?.value === value) setTimeout(() => towns.delete(year), 10 * 60e3).unref?.(); });
  return value;
}

/* ── the year at a place ── */
const stampOf = (year) => Array.from({ length: 12 }, (_, m) => { try { return Math.round(fs.statSync(path.join(DAYREC_DATA, `days-${year}-${pad(m + 1)}.bin`)).mtimeMs); } catch { return 0; } });
/** { cell: [r, c] of the site's grid, lat, lon, year } -> the answer without its name, or { error }. */
export async function yearAt({ cell, lat, lon, year }) {
  const i = squareAt(lat, lon), row = rowNear(cell[0], cell[1]);
  if (i < 0 || row == null) return { error: 'outside' };
  const [T, X, N, R, sun] = await Promise.all([seriesOf('Tmean'), seriesOf('Tmax'), seriesOf('Tmin'), seriesOf('Rainfall'), climate('Sunshine').catch(() => null)]);
  const days = [], last = `${year}-12-31`;
  const held = holdOf(lat, lon, i, year);
  for (let m = 1; m <= 12; m++) {
    const id = `${year}-${pad(m)}`, by = new Map(held.near.map((p) => [p.row, new Map(monthAt(id, p.row))]));
    for (const [d, [hi, lo, wet]] of monthAt(id, row)) days.push([d, ...hold(held, m - 1, hi, lo, (r) => by.get(r).get(d) || [null, null]), wet]);
  }
  const c = countDays(days);
  if (c.known < 300) return { error: 'days' };
  const [mean, hi, lo, rain] = ['Tmean', 'Tmax', 'Tmin', 'Rainfall'].map((v) => squareMonths(KEEP, v, year, i));
  const temp = wholeYear('Tmean', year, mean), wet = wholeYear('Rainfall', year, rain);
  if (!temp || !wet) return { error: 'months' };
  const area = districtNear(cell[0], cell[1]), own = [...new Set([...T.own, ...R.own])].filter((k) => k.startsWith(`${year}-`)).sort();
  /* the region's own year, where that stands: the Met Office's figures, and the record's where they are still to come */
  const region = (S, v) => {
    const d = grid().head.districts.indexOf(area), rows = S.src.regions[area];
    if (d < 0 || !rows) return null;
    const all = { ...rows, [year]: districtYear(KEEP, v, year, d, rows[year]) }, s = standing(v, all, {}, year, 0, 12);
    /* each year of the region's record, for the picture of where this one stands */
    return s && { ...s, each: v === 'Tmean' ? Array.from({ length: year - s.since + 1 }, (_, k) => r2(periodFigure(v, all, {}, s.since + k, 0, 12))) : undefined };
  };
  const sunny = area && sun?.regions?.[area]?.[year], sunUsual = sunny && sunny.map((_, m) => normalOf(sun.regions[area], m)), lit = sunny ? sunny.map((h, m) => ({ m, h })).filter((x) => x.h != null) : [];
  const list = postsOf(year), wind = nearestAirport(list, lat, lon, (a) => a.gust && a.hours >= 0.8), wx = nearestAirport(list, lat, lon, (a) => a.snow != null && a.hours >= 0.85);
  const key = [stampOf(year), T.updated, R.updated, T.own.length].join('|');
  /* the towns are counted ahead of time; while that is still going on (a minute after an update) the answer goes without them */
  const all = await Promise.race([townsOf(year, key).catch(() => null), new Promise((go) => { setTimeout(go, 1500, null); })]), mine = figuresOf(c, r2(temp.value), Math.round(wet.value), days.length);
  return {
    year, area, areaName: area ? AREAS[area] : null, own, first: days[0][0], last, known: c.known,
    temp: { mean: r1(temp.value), normal: r1(temp.normal), off: r1(r1(temp.value) - r1(temp.normal)), region: region(T, 'Tmean') },
    rain: { total: Math.round(wet.value), normal: Math.round(wet.normal), share: Math.round((wet.value / wet.normal) * 1000) / 1000, region: region(R, 'Rainfall') },
    sun: lit.length ? { best: lit.reduce((a, b) => (b.h > a.h ? b : a)), dullest: lit.reduce((a, b) => (b.h < a.h ? b : a)), total: Math.round(lit.reduce((s, x) => s + x.h, 0)), normal: Math.round(lit.reduce((s, x) => s + (sunUsual[x.m] || 0), 0)), months: lit.length } : null,
    months: mean.map((t, m) => ({ mean: r1(t.value), normal: r1(t.normal), off: r1(r1(t.value) - r1(t.normal)), hi: r1(hi[m].value), lo: r1(lo[m].value), hiN: r1(hi[m].normal), loN: r1(lo[m].normal), rain: Math.round(rain[m].value), rainN: Math.round(rain[m].normal) })),
    /* no radar reaches Shetland, so its days have no rain: then none of the counts of wet days stand */
    days: c.knownRain >= days.length - 6 ? c : { ...c, wet: null, dry: null, wettest: null, dryRun: null, wetRun: null },
    wind: wind && { airport: wind.name, km: wind.km, mph: wind.gust.mph, day: wind.gust.day, storm: stormOn(wind.gust.day) },
    snow: wx && { airport: wx.name, km: wx.km, days: wx.snow },
    storms: (STORMS[year] || []).map(([name, from, to]) => ({ name, from, to })),
    towns: all ? { n: all.n, below: Object.fromEntries(RANKED.map((k) => [k, r2(shareBelow(all.lists[k], mine[k]))])) } : null,
    daily: days.map(([, a, b, q]) => [a, b, q]),
  };
}

export function mountYear(app, { cellOf, warm = true } = {}) {
  const kept = new Map(), ahead = async () => {
    for (const y of YEARS) { try { const [T, R] = await Promise.all([seriesOf('Tmean'), seriesOf('Rainfall')]); await townsOf(y, [stampOf(y), T.updated, R.updated, T.own.length].join('|')); } catch { /* the next time */ } }
  };
  /* after the climate maps' own months (index.js begins those at 150 s) */
  if (warm) { setTimeout(ahead, 300e3).unref?.(); setInterval(ahead, 6 * 3600e3).unref?.(); }
  app.get('/api/climate/year', async (req, res) => {
    const lat = Number(req.query.lat), lon = Number(req.query.lon), year = Number(req.query.year || 2026);
    if (req.query.lat == null || req.query.lon == null || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return res.status(400).json({ error: 'lat and lon, please' });
    if (!YEARS.includes(year)) return res.status(404).json({ error: 'There is no look back for that year.', years: YEARS });
    try {
      const inside = lat > 49 && lat < 61.5 && lon > -9 && lon < 2.5, cell = inside ? cellOf(lon, lat, 2000) : null, key = cell ? `${cell}|${year}|${squareAt(lat, lon)}` : null;
      const hit = key && kept.get(key);
      let body = hit && Date.now() - hit.at < 20 * 60e3 ? hit.body : null;
      if (!body) {
        body = cell ? await yearAt({ cell, lat, lon, year }) : { error: 'outside' };
        if (!body.error && body.towns) { kept.set(key, { at: Date.now(), body }); while (kept.size > 300) kept.delete(kept.keys().next().value); }
      }
      if (body.error === 'outside') return res.status(404).json({ code: 'OUTSIDE_UK', error: 'This look back is for places in the UK.' });
      if (body.error) return res.status(503).json({ error: 'The year is still being put together. Try again in a few minutes.' });
      let name = String(req.query.name || '').trim().slice(0, 80);
      if (!name && req.query.find === '1') name = (await reverseName(lat, lon)).name || '';
      return res.set('Cache-Control', 'public, max-age=900').json({ name: name || null, lat, lon, ...body });
    } catch (e) { return res.status(e.status || 502).json({ error: 'The year could not be read. Try again in a moment.' }); }
  });
}
