/* Model Data's line graph of a place (2 Jan 2027, the user: "make the ensemble page better. With the first thing open being a line graph with every
   ensemble and every variable to choose from and every model available to choose from").

   GET /api/modeldata/ens/line?src=&f=&lat=&lon=[&back=]   one line or one bundle of them: `src` an ensemble (every member through the run) or a single
       model, `f` a field as the ensembles name them (mdata/ens.py), `back` how many runs before the newest (0-3).
       -> { kind: 'ens' | 'model', src, run, f, steps, times, members | line, control, state: 'complete' | 'partial' | 'making', done, total, newer? }
       The run is the newest that reaches most of the way. What is not made yet is asked for; meanwhile the run before is given where that is all there,
       with `newer`, the run on its way.

   Everything is read from the very frames the maps are drawn from. What a model has no layer of is worked out from those it has: "feels like" from the
   temperature, the dew point and the wind, a day's rain from the rain since the start, new snow from the depth of the snow that lies.

   MWUK's and MWUK SHORT's own ten (mdata/ens_own.py) are on squares of 30 km, MWUK itself at 2 km in the UK and 10 km elsewhere: `aboutMwuk` brings
   the ten at a place to MWUK's own value there, so the middle of them is the forecast the rest of the site gives for it. */
import path from 'path';
import fs from 'fs';
import zlib from 'zlib';
import { promisify } from 'util';
import { cellOf, valueIn } from './placeFigures.js';
import { feelsLike } from '../src/lib/ukvLocation.js';
import { NOT_A_LINE, ensLayers, modelLayers } from '../src/lib/ensembleSums.js';

const gunzip = promisify(zlib.gunzip);
const MWUK_AT = { consensus_eu: ['consensus', 'consensus_eu'], mix_eu: ['mix', 'mix_eu'] };

/** The steps a model's line is read at: three-hourly to five days, then six-hourly, as the ensembles'. */
export const lineSteps = (steps) => steps.filter((h) => (h <= 120 ? h % 3 === 0 : h % 6 === 0));
const sum = (a) => a.reduce((x, y) => x + y, 0), clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
/** What fell in the `n` hours to each step, by the rain since the start ({ step: mm }); null where there is no telling. The total is kept coarser the
    more of it there is, so a difference is given no finer than it is known. */
export function fellIn(n, steps, total) {
  const at = new Map(steps.map((h, i) => [h, total[i]]));
  return steps.map((h) => {
    const a = h === n ? 0 : at.get(h - n), b = at.get(h);
    if (h < n || a == null || b == null) return null;
    const step = (2 * Math.sqrt(Math.max(b, 0) * 400)) / 254, d = Math.max(0, b - a);
    return step > 0.6 ? Math.round(d) : step > 0.3 ? Math.round(2 * d) / 2 : d;
  });
}
/** New snow that lies, in the day to each step: how far the depth has risen above its least since then, at its most (mdata/lying.py `Settled`). */
export function newSnow(steps, depth) {
  return steps.map((h, i) => {
    if (h === 0 || depth[i] == null) return null;
    let least = Infinity, most = 0;
    for (let k = 0; k <= i; k++) if (steps[k] >= h - 24 && depth[k] != null) { least = Math.min(least, depth[k]); most = Math.max(most, depth[k] - least); }
    return most;
  });
}
/** The rain since the start, of an ensemble that gives it in lots of six hours; null from the first that is missing. */
export function addUp(steps, six) {
  const at = new Map(steps.map((h, i) => [h, six[i]])), out = new Map();
  let t = 0;
  for (let h = 6; at.has(h) && t != null; h += 6) { t = at.get(h) == null ? null : t + at.get(h); if (t != null) out.set(h, t); }
  return steps.map((h) => out.get(h) ?? null);
}
/** The middle of some forecasts as MWUK's own amounts are one: the mean of their central half (mdata/consensus.py). */
export function middle(xs) {
  const s = xs.filter((x) => x != null).sort((a, b) => a - b), n = s.length;
  if (!n) return null;
  const w = s.map((_, i) => clamp(Math.min(i + 1, 0.75 * n) - Math.max(i, 0.25 * n), 0, 1));
  return sum(s.map((x, i) => x * w[i])) / sum(w);
}

const RANGE = { wind: [0, 250], gust: [0, 300], tcc: [0, 100] };
/** The ten at a place, brought to MWUK's own value there (P, by step; null where it has none: then as they are).
    Temperatures and pressure move by what their mean is off; winds by how many times; rain by the day and snow by the map, by how many times the middle of
    the ten is off: a dry forecast stays dry, and the rain since the start only ever grows. */
export function aboutMwuk(f, steps, members, P) {
  const col = (i) => members.map((m) => m[i]), mean = (xs) => { const s = xs.filter((x) => x != null); return s.length ? sum(s) / s.length : null; };
  const by = (r) => members.map((m) => m.map((x, i) => (x == null || r[i] == null ? x : r[i](x))));
  const times = (k) => (x) => x * k;
  if (['precip_6h', 'precip_rate', 'precip_total'].includes(f)) {
    const total = f === 'precip_total', day = (h) => Math.floor(Math.max(h - 1, 0) / 24);
    const grown = (v) => v.map((x, i) => (!total ? x : x == null ? null : i && v[i - 1] != null ? Math.max(0, x - v[i - 1]) : steps[i] > 0 ? x : null));
    const own = grown(P), theirs = members.map(grown), least = f === 'precip_rate' ? 0.05 : 0.5, k = new Map();
    for (const d of new Set(steps.map(day))) {
      const is = steps.map((h, i) => i).filter((i) => day(steps[i]) === d && own[i] != null);
      if (!is.length) continue;
      const a = sum(is.map((i) => own[i])), b = middle(theirs.map((m) => sum(is.map((i) => m[i] ?? 0)))), n = f === 'precip_rate' ? is.length : f === 'precip_6h' ? Math.max(1, is.length / 4) : 1;
      k.set(d, clamp((a + least * n) / (b + least * n), 0.1, 4));
    }
    const r = steps.map((h) => k.get(day(h)) ?? 1);
    if (!total) return by(r.map(times));
    return theirs.map((m, j) => { let t = 0; return m.map((x, i) => (members[j][i] == null ? null : (t += (x ?? 0) * r[i]))); });
  }
  if (['precip_24h', 'snow_24h', 'snow_depth'].includes(f)) return by(steps.map((_, i) => { const m = middle(col(i)); return P[i] == null || m == null ? null : times(clamp((P[i] + 0.5) / (m + 0.5), 0.05, f === 'precip_24h' ? 4 : 10)); }));
  if (f === 'wind' || f === 'gust') return by(steps.map((_, i) => { const m = mean(col(i)); return P[i] == null || m == null ? null : times(clamp((P[i] + 1) / (m + 1), 0.2, 5)); }));
  const [lo, hi] = RANGE[f] || [-Infinity, Infinity];
  return by(steps.map((_, i) => { const m = mean(col(i)); return P[i] == null || m == null ? null : (x) => clamp(x + P[i] - m, lo, hi); }));
}

const tagOf = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').slice(0, 13) + 'Z';
const readJson = async (f) => { try { return JSON.parse(await fs.promises.readFile(f, 'utf8')); } catch { return null; } };
const tidy = (x) => (x == null ? null : Math.round(x * 10) / 10);

/** `members(e, r, f, lat, lon)`: every member of an ensemble at a place (ensemble.js); `slot(fn)`: one of its few readings at a time. */
export function mountEnsemblePlace(app, { frameDir, ensureJob, catalog, defaultRun, limited, members, slot }) {
  const kept = new Map();                          // what a line was read from -> its values
  /** A layer of a model at a place, at the steps of `want` that are made: Map(step -> value). */
  const layer = async (model, run, v, lat, lon, want) => {
    const st = await readJson(path.join(frameDir(model, run, v), 'status.json')), grid = ['ukv', 'icon', 'mix', 'arome', 'consensus'].includes(model) ? 'uk' : 'eu', cell = cellOf(grid, lat, lon);
    const steps = lineSteps([...(st?.done || [])].sort((a, b) => a - b)).filter((h) => !want || want.has(h));
    if (!cell || !steps.length) return new Map();
    const key = `${model}/${run}/${v}/${cell}/${steps.length}/${steps.at(-1)}`, hit = kept.get(key);
    if (hit && Date.now() - hit.at < 10 * 60e3) return hit.values;
    const values = new Map();
    await slot(async () => {
      const one = async (h) => { try { values.set(h, valueIn(await gunzip(await fs.promises.readFile(path.join(frameDir(model, run, v), `${h}.bin`))), cell)); } catch { /* gone, or being made again */ } };
      for (let i = 0; i < steps.length; i += 2) await Promise.all(steps.slice(i, i + 2).map(one));
    });
    kept.delete(key);
    kept.set(key, { at: Date.now(), values: new Map([...values].sort((a, b) => a[0] - b[0])) });
    while (kept.size > 400) kept.delete(kept.keys().next().value);
    return kept.get(key).values;
  };
  const whole = async (model, run, v, steps) => { const st = await readJson(path.join(frameDir(model, run, v), 'status.json')); return st?.state === 'complete' && (st.done?.length || 0) >= 0.9 * ((st.steps?.length || steps?.length || 1) - (st.missing?.length || 0)) ? st : null; };

  /** What a model's line of a field is made of: [the layers, how], for each way it has, the best first. */
  const how = (f, layers) => {
    if (f === 'snow_24h') return ([d], st) => newSnow(st, d);
    if (layers.length === 3) return ([t, d, w]) => t.map((x, i) => (x == null || d[i] == null || w[i] == null ? null : feelsLike(x, d[i], w[i])));
    if (f !== 'precip_total' && layers[0] === 'precip_total') return ([x], st) => fellIn(f === 'precip_6h' ? 6 : 24, st, x);
    return ([x]) => x;
  };
  const ways = (m, f) => modelLayers(m, f).map((layers) => [layers, how(f, layers)]);
  const lineOf = async (model, run, [layers, make], lat, lon, want) => {
    const got = [];
    for (const v of layers) got.push(await layer(model, run, v, lat, lon, want));
    const steps = [...got[0].keys()].filter((h) => got.every((g) => g.has(h)));
    return { steps, line: make(got.map((g) => steps.map((h) => g.get(h))), steps) };
  };
  /** MWUK's own values at a place for the steps of its ten, { P, soon }: by the UK's map where the place is on it, else by Europe's. A map of the two that is
      not made yet is asked for; meanwhile the other's values do, and `soon` says that better ones are on their way. */
  const mwukAt = async (of, run, f, lat, lon, steps) => {
    let soon = false;
    for (const id of MWUK_AT[of] || []) {
      const m = (catalog()?.models || []).find((x) => x.id === id), want = new Set(steps), all = m ? ways(m, f) : [];
      if (!all.length || !m.runs?.some((r) => tagOf(r.run) === run) || (id === MWUK_AT[of][0] && !cellOf('uk', lat, lon))) continue;
      let made = null;
      for (const way of all) if (!made && (await Promise.all(way[0].map((v) => whole(id, run, v)))).every(Boolean)) made = way;
      if (!made) { soon = true; for (const v of all.at(-1)[0]) { try { ensureJob(id, run, v); } catch { /* the queue is full: the next question tries again */ } } continue; }
      const { steps: st, line } = await lineOf(id, run, made, lat, lon, want), at = new Map(st.map((h, i) => [h, line[i]]));
      if (line.filter((x) => x != null).length >= 0.5 * steps.length) return { P: steps.map((h) => at.get(h) ?? null), soon };
    }
    return { P: null, soon };
  };
  /** The ten brought to MWUK at the place, in `body`'s own shape. */
  const centred = async (e, body, lat, lon) => {
    const { P, soon } = await mwukAt(e.of, tagOf(body.run), body.f, lat, lon, body.steps).catch(() => ({ P: null, soon: false }));
    const out = P ? aboutMwuk(body.f, body.steps, body.members, P) : body.members;
    return { ...body, members: out.map((m) => m.map(tidy)), mwuk: P ? P.map(tidy) : null, ...(soon ? { soon } : {}) };
  };

  const ensemble = async (e, r, f, needs, lat, lon) => {
    const parts = [];
    for (const n of needs) parts.push(await members(e.id, r, n, lat, lon));
    const a = parts[0];
    if (needs[0] === f) return e.of ? centred(e, a, lat, lon) : a;
    const made = f === 'precip_total' ? addUp : f === 'snow_24h' ? newSnow : null;
    if (made) return { ...a, f, members: a.members.map((m) => made(a.steps, m).map(tidy)), control: a.control && made(a.steps, a.control).map(tidy) };
    const at = parts.map((p) => new Map(p.steps.map((h, i) => [h, i]))), steps = a.steps.filter((h) => at.every((x) => x.has(h)));
    const feels = (pick) => steps.map((h) => { const [t, d, w] = parts.map((p, k) => pick(p)?.[at[k].get(h)]); return t == null || d == null || w == null ? null : tidy(feelsLike(t, d, w)); });
    return { ...a, f, steps, times: steps.map((h) => a.times[at[0].get(h)]), members: a.members.map((_, m) => feels((p) => p.members[m])), control: parts.every((p) => p.control) ? feels((p) => p.control) : null };
  };

  /** Which run, and what it has: the newest that reaches most of the way, `back` runs before it; one that is all there where that one is not. */
  const choose = async (id, runs, back, needsOf) => {
    const first = runs[Math.min(back, runs.length - 1)], ways_ = needsOf(first), all = async (r, ns) => (await Promise.all(ns.map((v) => whole(id, tagOf(r.run), v, r.steps)))).every(Boolean);
    for (const w of ways_) if (await all(first, w)) return { run: first, way: w, ready: true };
    const way = ways_.at(-1);                                            // the last way is the one of the most used layers
    for (const v of way) { try { ensureJob(id, tagOf(first.run), v); } catch { /* the queue is full: the next question tries again */ } }
    const done = await Promise.all(way.map(async (v) => (await readJson(path.join(frameDir(id, tagOf(first.run), v), 'status.json')))?.done?.length || 0));
    if (Math.min(...done) >= 0.6 * first.steps.length) return { run: first, way, ready: false };
    for (const r of runs.slice(runs.indexOf(first) + 1)) for (const w of needsOf(r)) if (await all(r, w)) return { run: r, way: w, ready: true, newer: first.run };
    return { run: first, way, ready: false };
  };
  const far = (runs, by = (r) => Math.max(0, ...r.steps)) => { const most = Math.max(0, ...runs.map(by)); return runs.filter((r) => r.steps?.length && by(r) >= 0.6 * most); };

  const answer = async ({ src, f, lat, lon, back = 0 }) => {
    const cat = catalog(), e = cat?.ensembles?.find((x) => x.id === src), m = e ? null : cat?.models?.find((x) => x.id === src);
    if (e) {
      const needs = ensLayers(e, f), runs = far(e.runs || []);
      if (!needs || !runs.length) return null;
      const c = await choose(src, runs, back, () => [needs]), body = await ensemble(e, c.run, f, c.way, lat, lon);
      return { kind: 'ens', src, ...body, state: c.ready && !body.soon ? 'complete' : body.steps?.length ? 'partial' : 'making', total: c.run.steps.length, ...(c.newer ? { newer: c.newer } : {}) };
    }
    if (!m?.runs?.length || NOT_A_LINE.has(src) || !ways(m, f).length) return null;
    const show = defaultRun(m), all = m.runs.filter((r) => !r.kept), runs = far(all.slice(Math.max(0, all.indexOf(show))), (r) => Math.min(120, Math.max(0, ...r.steps)));
    const c = await choose(src, runs.length ? runs : [show], back, () => ways(m, f).map((w) => w[0])), way = ways(m, f).find((w) => w[0] === c.way || w[0].join() === c.way.join());
    const { steps, line } = await lineOf(src, tagOf(c.run.run), way, lat, lon), t0 = Date.parse(c.run.run);
    return { kind: 'model', src, run: c.run.run, f, steps, times: steps.map((h) => t0 + h * 3600e3), line: line.map(tidy), state: c.ready ? 'complete' : steps.length ? 'partial' : 'making',
      done: steps.length, total: lineSteps(c.run.steps).length, ...(c.newer ? { newer: c.newer } : {}) };
  };

  app.get('/api/modeldata/ens/line', async (req, res) => {
    const src = String(req.query.src || ''), f = String(req.query.f || ''), lat = Number(req.query.lat), lon = Number(req.query.lon), back = Number(req.query.back || 0);
    res.set('Cache-Control', 'no-cache');
    if (!/^[a-z0-9_]{2,20}$/.test(src) || !/^[a-z0-9_]{2,20}$/.test(f) || req.query.lat == null || !Number.isFinite(lat) || !Number.isFinite(lon) || ![0, 1, 2, 3].includes(back)) return res.status(400).json({ error: 'That line is not one the page can ask for.' });
    if (!cellOf('eu', lat, lon)) return res.status(400).json({ error: 'That place is off this map.' });
    if (limited(req, 150)) return res.status(429).json({ error: 'Too many asked for just now: try again in a minute.' });
    try {
      const a = await answer({ src, f, lat, lon, back });
      if (!a) return res.status(404).json({ error: 'It has no such layer.' });
      res.json({ ...a, lat, lon });
    } catch (e) {
      if (e.busy) return res.status(503).json({ error: 'Busy reading other places: try again in a moment.' });
      res.status(500).json({ error: `Could not read this line (${String(e.message || e).slice(0, 120)}).` });
    }
  });
  return { centred, answer };
}
