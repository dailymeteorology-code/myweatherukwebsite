/**
 * The snow outlook of Snow Watch (29 Dec 2026, the user: "add a outlook to the snow watch section for the snow"): one for each day watched, from every
 * forecast of every open ensemble that gives snow.
 *
 * engine.py counts, on its cells of a quarter of a degree, in how many of the forecasts snow falls that day and in how many 0.2, 1, 5 and 10 cm of new
 * snow come to lie (days.json). Here these chances become the levels, the areas, the timeline and the words of the site's own snow outlooks
 * (../snowOutlook.js, which makes them from MWUK FROST), so that "Some snow settling" is the same on both. What differs is where the chances come from,
 * and what is said of the depth: with this many forecasts it is what lies in those that have the snow, not the mean of all, most of which may have none.
 *
 * outlookOf(days) → { v, event, updated, days: [{ date, expected, level, headline, text, doc }] }, worked out in a thread of its own (inThread) as it takes
 * some seconds, and nobody on the site should wait for it.
 */
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { CONFIDENCE, LEVELS, assess, docOf, words } from '../snowOutlook.js';
import { ukGeo } from '../outlook/ukPlaces.js';
import { HOUR } from '../outlook/tools.js';

export const V = 1;                                                       // of the making: another number makes it again
/* the outlook's own grid (snowOutlook.js, SNOW.uk): 4 km on the British grid */
export const geo = () => ukGeo({ x0: -230000, y0: 0, dx_m: 2000, nx: 465, ny: 625 }, 4);

/** The four cells of the ensembles' map round each cell of the outlook's land, and what each counts for: { at: Int32Array, w: Float32Array } (at -1: none). */
export function under(g, { lat0, lon0, d, ny, nx }, cells) {
  const no = new Int32Array(ny * nx).fill(-1), at = new Int32Array(4 * g.nx * g.ny).fill(-1), w = new Float32Array(4 * g.nx * g.ny);
  cells.forEach((c, i) => { no[c] = i; });
  for (let r = 0, i = 0; r < g.ny; r += 1) for (let c = 0; c < g.nx; c += 1, i += 1) {
    if (!g.land[i]) continue;
    const [lon, lat] = g.lonLat(g.x0 + (c + 0.5) * g.cell, g.y0 + (r + 0.5) * g.cell), y = (lat0 - lat) / d, x = (lon - lon0) / d, j = Math.floor(y), k = Math.floor(x);
    let sum = 0;
    for (let q = 0; q < 4; q += 1) {
      const jj = j + (q >> 1), kk = k + (q & 1), n = jj >= 0 && jj < ny && kk >= 0 && kk < nx ? no[jj * nx + kk] : -1, s = (q >> 1 ? y - j : 1 - y + j) * (q & 1 ? x - k : 1 - x + k);
      if (n >= 0 && s > 0) { at[4 * i + q] = n; w[4 * i + q] = s; sum += s; }
    }
    if (sum > 0) for (let q = 4 * i; q < 4 * i + 4; q += 1) w[q] /= sum;
  }
  return { at, w };
}
/** A field of the ensembles' cells on the outlook's grid, between the cells; NaN where there is none. */
export function onto(values, { at, w }, times = 1) {
  const n = at.length / 4, out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    let s = 0, any = false;
    for (let q = 4 * i; q < 4 * i + 4; q += 1) if (at[q] >= 0) { s += values[at[q]] * w[q]; any = true; }
    out[i] = any ? s * times : NaN;
  }
  return out;
}

/* how much, of the forecasts that have it: its own sentence in place of the outlook's, which speaks of the mean of all */
const MEAN = /(?:About \d+|Less than 1) cm is expected in most of that area(?:, up to \d+ cm in places)?\. /;
/** The words of a day: the outlook's, with what lies in the forecasts that have the snow. `depth`: [the middle, the most] in cm, or null. */
export function say(a, depth) {
  const w = words(a);
  if (!a.expected || !MEAN.test(w.text)) return w;
  const [mid, most] = depth ? depth.map(Math.round) : [0, 0];
  return { ...w, text: w.text.replace(MEAN, mid < 1 ? '' : most > mid + 1 ? `If it settles, expect about ${mid} cm, up to ${most} cm in places. ` : `If it settles, expect about ${mid} cm. `) };
}

/** The outlook of every day in days.json. */
export function outlookOf(j) {
  const g = geo(), u = under(g, j.grid, j.cells), n = g.nx * g.ny, none = new Float32Array(n), nan = new Float32Array(n).fill(NaN), made = j.updated;
  const days = j.days.map((x) => {
    const p = (k) => onto(x[k], u, 0.01), p1 = p('p1');
    const day = { fall: p('fall'), p0: p('p0'), p1, p5: p('p5'), p10: p('p10'), drift: p('drift'), cm: onto(x.cm, u), agree: p1.map((v) => 2 * Math.max(v, 1 - v) - 1), risk: none, usual: nan };
    /* every six hours are two halves for the timeline, which has a stamp for every three: the same chance, half the depth */
    const times = x.six.flatMap((s) => { const fall = onto(s.fall, u, 0.01), cm = onto(s.cm, u, 0.5); return [1.5, 4.5].map((h) => ({ ms: Date.parse(s.at) + h * HOUR, fall, cm })); });
    const a = assess({ region: 'uk', day, times, leadH: (Date.parse(`${x.date}T12:00:00Z`) - Date.parse(j.newest)) / HOUR, date: x.date });
    /* over the ground of the highest level, where 1 cm is likely enough to be spoken of: the depth in the forecasts that have it, and how far they agree on
       it (the site's outlook counts all the ground where some may fall, most of which has hardly a chance of any: that they agree on that is no news) */
    let depth = null, agreed = 0, ground = 0;
    if (a.expected) {
      const deep = onto(x.deep, u), some = [];
      for (let i = 0; i < n; i += 1) if (p1[i] >= Math.max(0.1, 0.6 * (a.said_pct / 100))) { agreed += day.agree[i]; ground += 1; if (deep[i] > 0) some.push(deep[i]); }
      some.sort((b, c) => b - c);
      if (some.length) depth = [some[some.length >> 1], some[Math.floor(some.length * 0.98)]];
    }
    if (ground) a.confidence = CONFIDENCE.find(([x]) => agreed / ground >= x)[1];
    const w = say(a, depth);
    return { date: x.date, expected: a.expected, level: a.expected ? LEVELS[a.level - 1][0] : null, headline: w.headline, text: w.text, peak_pct: a.peak_pct,
      doc: a.expected ? { ...docOf(a, { date: x.date, made, text: w.text }), by: 'watch', forecasts: j.n, models: j.models } : null };
  });
  return { v: V, event: j.event, updated: j.updated, days };
}

if (!isMainThread && workerData?.snowWatchOutlook) parentPort.postMessage(outlookOf(workerData.snowWatchOutlook));
export const inThread = (days) => new Promise((ok, no) => {
  const w = new Worker(fileURLToPath(import.meta.url), { workerData: { snowWatchOutlook: days } });
  w.once('message', ok);
  w.once('error', no);
  w.once('exit', () => no(new Error('the thread ended early')));
});
