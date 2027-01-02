/* TCM Verification: how a day's lightning risk forecast did against the lightning that came.
   For a London day:

   - Forecast: the Main Run's thunderstorm risk for the whole day, from the run made the evening before; the
     first run of the day where there is none.
   - Observed: every strike the Met Office and Blitzortung recorded over the UK & Ireland that day (of a run
     made during it, only what came after: lightning already seen is no forecast).

   It gives, for each risk level (src/lib/stormRisk.js), how much of the map it
   covered, how many of the day's strikes fell inside it, and how much of it saw lightning within the
   distance the chance speaks of. Strikes inside is how much of the lightning the outlook caught; area
   that saw lightning is how much of the outlook was needed. A day's strikes settle three hours after it
   ends; from then its result is written to disk and kept.

   What a run's day map says (`wayOf`): since 23 December 2026 (its manifest has `chance`) the chances of
   lightning and of severe storms within 40 km at any time in the day, which the levels are made of. Older
   runs kept the likeliest three hours' chance of lightning within 10 km, read against levels of its own
   (OLD_LEVELS) and checked against the Met Office's strikes alone: they are still checked by that.

   This is the UK's. Europe's map is checked by the same sums (`check`, below) in verifyEurope.js. */
import fs from 'node:fs';
import path from 'node:path';
import { NAMES_DAY_KM2, PER_LEVEL, RISKS } from '../../src/lib/stormRisk.js';
import { riskFrom } from '../novaRisk.js';
import { decodeField, cellOf } from './grid.js';

export const LEVELS = RISKS.map((r) => ({ key: r.key, label: r.name }));
export const OLD_LEVELS = [
  { key: 'TSTM', label: 'General thunder', p: 0.02 },
  { key: 'MRGL', label: 'Marginal', p: 0.05 },
  { key: 'SLGT', label: 'Slight', p: 0.15 },
  { key: 'ENH', label: 'Enhanced', p: 0.3 },
  { key: 'MDT', label: 'Moderate', p: 0.45 },
  { key: 'HIGH', label: 'High', p: 0.6 },
];
export const wayOf = (m) => (m?.chance?.day
  ? { field: 'p_thunder', km: m.chance.km || 40, net: 'all', source: 'Met Office and Blitzortung', risk: true }
  : { field: 'p_lightning', km: 10, net: 'mo', source: 'Met Office (LEELA)' });
export const SETTLE_MS = 3 * 3600e3;
export const LIVE_MS = 10 * 60e3;                       // how long an unsettled day's result is reused
const VERSION = 3;

/* how many levels each cell of a day's map reaches, 0 to 6; null when the run did not keep it */
export function levelsOf(way, dir) {
  if (way.risk) {
    const r = riskFrom(dir);
    return r && r.bytes.map((b) => (b === 255 ? 0 : Math.min(RISKS.length, Math.floor(b / PER_LEVEL))));
  }
  try { return Uint8Array.from(decodeField(fs.readFileSync(path.join(dir, `${way.field}.bin`))), (v) => OLD_LEVELS.filter((L) => v >= L.p).length); } catch { return null; }
}

/** 1 for the cells within r cells of a set one (a disc): along each row how far its nearest set cell is, then down the columns.
    Exported for tests. */
export function dilate(mask, nx, ny, r) {
  const along = new Float32Array(mask.length).fill(Infinity), out = new Uint8Array(mask.length);
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0, d = Infinity; i < nx; i += 1) { d = mask[j * nx + i] ? 0 : d + 1; along[j * nx + i] = d; }
    for (let i = nx - 1, d = Infinity; i >= 0; i -= 1) { d = mask[j * nx + i] ? 0 : d + 1; if (d < along[j * nx + i]) along[j * nx + i] = d; }
  }
  for (let v = -Math.floor(r); v <= r; v += 1) {
    const w = Math.sqrt(r * r - v * v);                      // half the disc's width this many rows from its middle
    for (let j = Math.max(0, v); j < Math.min(ny, ny + v); j += 1) {
      for (let k = j * nx, q = (j - v) * nx, e = k + nx; k < e; k += 1, q += 1) if (along[q] <= w) out[k] = 1;
    }
  }
  return out;
}

/** How a map did. reach: how many levels each of its cells reaches; flat: the strikes, [t, lat, lon, …] of `step` numbers each; km: how near
    lightning has to come. Of a map that is looked at by areas `place` says which strikes count (lat, lon) and `cell` which cells do (i); lightning
    just outside still comes near. Gives { on_grid: the strikes on the map, cellKm2, area: cells at each level or above, levels: what the page shows }. */
export function check(reach, g, names, flat, km, { place = null, cell = null, step = 4 } = {}) {
  const N = g.nx * g.ny;
  const hit = new Uint8Array(N);
  const inside = new Array(names.length).fill(0);
  let onGrid = 0;
  for (let k = 0; k < flat.length; k += step) {
    const c = cellOf(g, flat[k + 1], flat[k + 2]);
    if (c < 0) continue;
    hit[c] = 1;
    if (place && !place(flat[k + 1], flat[k + 2])) continue;
    onGrid += 1;
    for (let q = 0; q < reach[c]; q += 1) inside[q] += 1;
  }
  const near = dilate(hit, g.nx, g.ny, Math.max(1, Math.round(km * 1000 / g.dx_m)));
  const area = new Array(names.length).fill(0), lit = new Array(names.length).fill(0);
  for (let c = 0; c < N; c += 1) if (reach[c] && (!cell || cell(c))) for (let q = 0; q < reach[c]; q += 1) { area[q] += 1; if (near[c]) lit[q] += 1; }
  const cellKm2 = g.cell_area_km2 || (g.dx_m / 1000) ** 2;
  return {
    on_grid: onGrid, cellKm2, area,
    levels: names.map((L, q) => ({
      ...L, area_km2: Math.round(area[q] * cellKm2), strikes: inside[q],
      strikes_frac: onGrid ? inside[q] / onGrid : null, lit_frac: area[q] ? lit[q] / area[q] : null,
    })),
  };
}

export function createVerifier({ root, lightning, dayAheadRun, archivedRuns, archivedManifest, londonDayBounds }) {
  const dir = path.join(root, 'verify');
  fs.mkdirSync(dir, { recursive: true });
  const memo = new Map();
  const fileOf = (date, runId) => path.join(dir, `${date}__${runId}.json`);
  const hasStrikeData = (date) => {
    try { return lightning ? lightning.availableDays(400).includes(date) : false; } catch { return false; }
  };

  function compute(date, runId) {
    const m = archivedManifest('main', runId);
    const d = m?.days?.find((x) => x.date === date), way = wayOf(m);
    if (!d || !(d.fields || []).includes(way.field)) return null;
    const reach = levelsOf(way, path.join(root, 'main', runId, 'days', date)), names = way.risk ? LEVELS : OLD_LEVELS;
    if (!reach) return null;
    const g = m.grid;
    const [t0, t1] = londonDayBounds(date), from = way.risk ? Math.max(t0, Date.parse(m.init_utc)) : t0;
    const strikes = lightning ? lightning.collect(from, t1, 'uk', way.net, 5e6) : { strikes: [], total: 0 };
    const { on_grid, cellKm2, area, levels } = check(reach, g, names, strikes.strikes, way.km);
    /* the day's own level: the highest that covers some ground, not a few cells (as the days are named everywhere) */
    const peak = d.stats?.[way.field]?.max ?? 0, named = area.filter((n) => n * cellKm2 >= (way.risk ? NAMES_DAY_KM2.main : 1e-9)).length;
    return {
      v: VERSION, date, final: Date.now() > t1 + SETTLE_MS, computed_utc: new Date().toISOString(),
      run: { run_id: runId, init_utc: m.init_utc, init_local: m.init_local, lead_h: Math.round((t0 - Date.parse(m.init_utc)) / 3600e3), engine_version: m.engine_version, grid: g },
      strikes: { total: strikes.total, on_grid, data: hasStrikeData(date), source: way.source, net: way.net, from_utc: from > t0 ? new Date(from).toISOString() : null },
      peak: { p: peak, level: named ? names[named - 1].key : null },
      near_km: way.km, field: way.field, risk: !!way.risk,
      levels,
    };
  }

  /** The result for `date` from run `runId`, from memory or disk, or worked out now. */
  function get(date, runId, { computeIfMissing = true } = {}) {
    const key = `${date}|${runId}`;
    const hit = memo.get(key);
    if (hit && (hit.final || Date.now() - Date.parse(hit.computed_utc) < LIVE_MS)) return hit;
    const disk = (() => { try { return JSON.parse(fs.readFileSync(fileOf(date, runId), 'utf8')); } catch { return null; } })();
    if (disk?.v === VERSION && disk.final) { memo.set(key, disk); return disk; }
    if (!computeIfMissing) return null;
    const r = compute(date, runId);
    if (!r) return null;
    memo.set(key, r);
    if (r.final) fs.writeFileSync(fileOf(date, runId), JSON.stringify(r));
    return r;
  }

  /* every day that has finished and has a Main Run forecast in the archive, newest first */
  function finishedDays() {
    const now = Date.now();
    const days = new Set();
    for (const r of archivedRuns('main', { all: true })) for (const d of r.days) if (d.has_lightning) days.add(d.date);
    return [...days].filter((d) => londonDayBounds(d)[1] <= now).sort().reverse();
  }

  return {
    /** Every finished day: worked out ones in full, the rest marked pending (warm() fills them in). */
    list() {
      let budget = 2;
      return finishedDays().map((date) => {
        const da = dayAheadRun(date);
        if (!da) return null;
        let r = get(date, da.run.run_id, { computeIfMissing: false });
        if (!r && budget > 0) { budget -= 1; r = get(date, da.run.run_id); }
        return r ? { ...r, same_day: da.same_day } : { date, pending: true };
      }).filter(Boolean);
    },
    /** One day in full, from `runId` or the day-ahead run, with the runs that could be used instead. */
    day(date, runId = null) {
      const covering = archivedRuns('main', { all: true }).filter((r) => r.days.some((d) => d.date === date && d.has_lightning));
      if (!covering.length) return null;
      const da = dayAheadRun(date);
      const use = (runId && covering.find((r) => r.run_id === runId)) || da?.run;
      if (!use) return null;
      const r = get(date, use.run_id);
      if (!r) return null;
      const [t0] = londonDayBounds(date);
      return {
        ...r, same_day: Date.parse(use.init_utc) > t0, default_run: da?.run.run_id || null,
        choices: covering.map((c) => ({ run_id: c.run_id, init_utc: c.init_utc, init_local: c.init_local, complete: c.days.find((d) => d.date === date).complete })),
      };
    },
    /** Work out every finished day not yet on disk, one at a time so the site stays responsive. */
    async warm() {
      for (const date of finishedDays()) {
        const da = dayAheadRun(date);
        if (!da || get(date, da.run.run_id, { computeIfMissing: false })) continue;
        get(date, da.run.run_id);
        await new Promise((r) => setImmediate(r));
      }
    },
  };
}
