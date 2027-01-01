/* The combined snow forecast's arithmetic (31 Dec 2026, the user: "a snow accumulation forecast from the ICON, ECMWF and GFS combined or I can
   select the amount of models I want and if I want the deterministic or deterministic and ensemble"). Nothing here reads anything: lib/snowModels
   fetches the maps, components/studio/ModelGuidePanel asks.

   - What a forecast gives for a period is the new snow that settles in it: how far its own snow depth rises above the least that has lain since the
     period began. (The difference of two running totals would lose Friday's snow where Thursday's had thawed.) The two ensembles that publish no
     depth give their days of snow as new snow lies (`windows`).
   - EVERY MODEL COUNTS THE SAME, however many forecasts it has: ICON's 40 members do not outvote GFS's 30. With its ensemble, a model's main run
     has MAIN of the model's say, as it is finer than a member, and the members share the rest.
   - At each place the forecasts give the middle amount (as much of the say above as below) or the average. */

const HOUR = 3600e3;
export const SIX_H = 6 * HOUR;
export const MAIN = 0.25;

/** The models to choose from. `main`: its main run, the first of two that has the time (`at`: only these runs give a depth). `ens`: its
    ensemble, by its depth or by its days of snow (`v`). `uk`: it only covers the UK's map. */
export const SNOW_MODELS = [
  { id: 'icon', name: 'ICON', main: [{ id: 'icon_europe' }], ens: { id: 'icon_eps', v: 'snow_24h' } },
  { id: 'ecmwf', name: 'ECMWF', main: [{ id: 'ifs9', at: [0, 12] }, { id: 'ifs' }], ens: { id: 'ecmwf_ens', v: 'snow_depth' } },
  { id: 'gfs', name: 'GFS', main: [{ id: 'gfs' }], ens: { id: 'gefs', v: 'snow_depth' } },
  { id: 'aifs', name: 'ECMWF AIFS', main: [{ id: 'aifs' }], ens: { id: 'aifs_ens', v: 'snow_24h' } },
  { id: 'ukv', name: 'UKV', uk: true, main: [{ id: 'ukv' }] },
  { id: 'mo_global', name: 'Met Office Global', main: [{ id: 'mo_global' }] },
  { id: 'arpege', name: 'ARPEGE', main: [{ id: 'arpege' }] },
  { id: 'gdps', name: 'GDPS', main: [{ id: 'gdps' }] },
];
export const SNOW_FIRST = ['icon', 'ecmwf', 'gfs'];

/** A period on the six-hourly times all the models have, at least six hours of it. */
export function sixHourly(from, to) {
  const a = Math.round(from / SIX_H) * SIX_H, b = Math.round(to / SIX_H) * SIX_H;
  return [a, Math.max(b, a + SIX_H)];
}

/** The runs that can give a period, the best first: those that hold all of it, the newest first, then those that began inside it.
    `sources`: [{ id, at?, runs: [{ run, steps }] }]. Each: { id, run, t0, first, last } in hours of the run, `whole` when it holds it all. */
export function runsFor(sources, from, to) {
  const out = [];
  sources.forEach((s, order) => {
    for (const r of s.runs || []) {
      const t0 = Date.parse(r.run), last = (to - t0) / HOUR, first = Math.max(0, (from - t0) / HOUR);
      if ((s.at && !s.at.includes(new Date(t0).getUTCHours())) || first >= last || !r.steps?.includes(last) || (first > 0 && !r.steps.includes(first))) continue;
      out.push({ id: s.id, run: r.run, t0, first, last, steps: r.steps, whole: t0 <= from, order });
    }
  });
  return out.sort((a, b) => b.whole - a.whole || b.t0 - a.t0 || a.order - b.order);
}

/** A model's run in words, "Thu 18Z", and the runs a combined forecast is made of, a piece for each model (1 Jan 2027, the user: "so I can see what
    model run each model is using (like the time)"): "ICON Thu 18Z", "GFS Thu 18Z (ensemble 12Z)". `models`: [{ name, main, ens }], runs as ISO times. */
export const runWords = (iso) => `${new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })} ${new Date(iso).toISOString().slice(11, 13)}Z`;
export const runsOfModels = (models) => models.filter((m) => m.main || m.ens).map(({ name, main, ens }) => {
  if (!main) return `${name} ensemble ${runWords(ens)}`;
  const [a, b] = [runWords(main), ens && runWords(ens)];
  return `${name} ${a}${!ens || Date.parse(ens) === Date.parse(main) ? '' : ` (ensemble ${a.slice(0, 3) === b.slice(0, 3) ? b.slice(4) : b})`}`;
});

/** The steps a depth is read at from `first` to `last`: every three hours over up to two days, else every six. */
export function depthSteps({ steps, first, last }, every = last - first > 48 ? 6 : 3) {
  return steps.filter((h) => h === first || h === last || (h > first && h < last && h % every === 0));
}

/** The days of snow that make up a period: [[step, 1 or -1]]. A step's day is the 24 hours before it, or what there is since the run began, so
    that all the snow up to h is that of h, h - 24, h - 48...; the period's is that up to its end less that up to its beginning. */
export function windows(first, last) {
  const n = new Map(), add = (h, s) => { for (let x = h; x > 0; x -= 24) n.set(x, (n.get(x) || 0) + s); };
  add(last, 1);
  add(first, -1);
  return [...n].filter(([, s]) => s).sort((a, b) => b[0] - a[0]);
}

/** New snow that settles, from the depths step by step (arrays of one length): call it with each in turn, `.most` is the answer. */
export class Rise {
  constructor(n) { this.least = new Float32Array(n).fill(NaN); this.most = new Float32Array(n).fill(NaN); }

  add(depth) {
    const { least, most } = this;
    for (let i = 0; i < depth.length; i++) {
      const d = depth[i];
      if (d !== d) continue;
      if (!(least[i] <= d)) least[i] = d;
      const up = d - least[i];
      if (!(most[i] >= up)) most[i] = up;
    }
  }
}

/** Each forecast's say: `models` as [{ main: 0 or 1, members }], the answer as [{ main, member }], all of them together 1. */
export function says(models) {
  const n = models.length;
  return models.map((m) => {
    const main = !m.main ? 0 : m.members ? MAIN : 1;
    return { main: main / n, member: m.members ? (1 - main) / m.members / n : 0 };
  });
}

/** The forecasts' middle amount or average at every place. `list`: [{ data, say }], arrays of one length; one that has nothing at a place has no
    say there, and a place without any is NaN. */
export function blend(list, how = 'middle') {
  const n = list[0]?.data.length || 0, out = new Float32Array(n).fill(NaN), M = list.length;
  const v = new Float32Array(M), w = new Float64Array(M), order = [];
  for (let i = 0; i < n; i++) {
    let c = 0, all = 0, sum = 0, top = 0;
    for (let m = 0; m < M; m++) {
      const x = list[m].data[i];
      if (x !== x) continue;
      v[c] = x; w[c++] = list[m].say; all += list[m].say; sum += x * list[m].say;
      if (x > top) top = x;
    }
    if (!c) continue;
    if (how === 'average' || !top) { out[i] = sum / all; continue; }
    order.length = c;
    for (let k = 0; k < c; k++) order[k] = k;
    order.sort((a, b) => v[a] - v[b]);
    let s = 0;
    for (let k = 0; k < c; k++) {
      s += w[order[k]];
      if (s > all / 2 + 1e-9) { out[i] = v[order[k]]; break; }
      if (s > all / 2 - 1e-9) { out[i] = (v[order[k]] + v[order[Math.min(k + 1, c - 1)]]) / 2; break; }
    }
  }
  return out;
}

/* ── the timeline (31 Dec 2026, the user: "when I run the model it auto fills in the timeline as well") ─────────────────────────────────
   A stamp shows what has settled since the period began (or how likely the graphic's amount has been reached by then), counted only where
   snow is falling at the time: it climbs through the key as the snow builds up and is empty when it is dry. */
export const FALLS = 0.1;                            // cm more on the ground from one reading to the next: snow is falling
const NEED = 0.25;                                   // of the forecasts' say, for snow to count as falling at a place

/** Each forecast's snow put together at every reading. `list`: [{ say, sum: [Float32Array], fell: [Float32Array] }], cm since the beginning and
    since the reading before. With `chance` (cm) the values are how likely that much is (0 to 1), else the amount by `how`.
    The answer: [Float32Array], 0 where no snow is falling. */
export function whileFalling(list, { how = 'middle', chance = null } = {}) {
  const n = list[0]?.sum.length || 0, out = [];
  for (let k = 0; k < n; k++) {
    const P = list[0].sum[k].length, share = (key, least) => {
      const s = new Float32Array(P);
      for (let i = 0; i < P; i++) { let a = 0, b = 0; for (const f of list) { const x = f[key][k][i]; if (x === x) { b += f.say; if (x >= least) a += f.say; } } s[i] = b ? a / b : 0; }
      return s;
    };
    const v = chance != null ? share('sum', chance) : blend(list.map((f) => ({ data: f.sum[k], say: f.say })), how), falls = share('fell', FALLS);
    /* a chance below that needs no more than half of itself: the forecasts that make it are few */
    for (let i = 0; i < P; i++) if (!(v[i] > 0) || falls[i] < (chance != null ? Math.min(NEED, v[i] / 2) : NEED)) v[i] = 0;
    out.push(v);
  }
  return out;
}

/** What each stamp (ms) shows: the value that at least `cells` places reach between the readings on either side of it (so one hilltop does not
    colour the day), or 0 outside them. `times`: the period's beginning and then the readings'. */
export function atStamps(times, values, stamps, cells = 1) {
  const kth = (v) => { const s = Float32Array.from(v).sort(); return s.length ? s[Math.max(0, s.length - cells)] : 0; };
  return stamps.map((t) => {
    const k = times.findIndex((x, i) => i > 0 && t > times[i - 1] && t <= x) - 1;
    if (k < 0) return 0;
    const f = (t - times[k]) / (times[k + 1] - times[k]), now = values[k], was = k ? values[k - 1] : null;
    /* where it was dry before, it has come down in this time only */
    return f >= 1 ? kth(now) : kth(now.map((x, i) => (x ? (was?.[i] || 0) + (x - (was?.[i] || 0)) * f : 0)));
  });
}
