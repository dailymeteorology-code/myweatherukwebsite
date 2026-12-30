/**
 * The likely scenarios of Snow Watch (29 Dec 2026, the user: "have a scenario graphic … It shows the 3 or more likely scenarios from all the main
 * models"): the paths the low takes in the forecasts of all the ensembles, the most likely first, what each would bring, which models back it, and
 * whether it is gaining or losing support.
 *
 * engine.py counts (days.json, `scenes`). Here the counts become words: where snow is likely or possible, by the site's own names for the parts of the
 * country (../outlook/ukPlaces.js), how deep it is where it settles, how strong the gusts are and where. The maps are drawn on the page, from the same
 * numbers (src/lib/snowScenes.js).
 *
 * scenariosOf(days) → { v, event, updated, forecasts, models, storm, was, grid, cells, list: [{ id, path, n, pct, was, trend, at, hpa, by, words, snow }] }
 */
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { listWords } from '../outlook/tools.js';
import { GROUPS, REGIONS } from '../outlook/ukPlaces.js';
import { geo, onto, under } from './outlook.js';

export const V = 1;                                                       // of the making: another number makes it again
/* the share of a scenario's forecasts with 1 cm or more from which snow is called possible, and likely: as on the page's maps (snowWatch.js, SURE) */
export const POSSIBLE = 30, LIKELY = 50;
const LEAST = 600;                                                        // km2: less ground than this is not worth a word
const PART = 0.12;                                                        // the share of a part of the country that must be covered for it to be named
const WINDY = 50;                                                         // mph

/** Whether a share has moved by more than chance would: 5 points of a hundred, 3 for a small one. `was` null: not known. */
export function trendOf(pct, was) {
  if (was == null) return null;
  const by = pct - was;
  return Math.abs(by) < (Math.max(pct, was) < 20 ? 3 : 5) ? 'steady' : by > 0 ? 'gaining' : 'losing';
}

const maskOf = (g, a, least) => { const m = new Uint8Array(a.length); let n = 0; for (let i = 0; i < a.length; i += 1) if (a[i] >= least) { m[i] = 1; n += 1; } return { m, km2: n * g.cell * g.cell }; };
/** The parts of the country with a real share of their ground in a mask, the most covered first: { words, used }. `any`: the most covered one, where none has. */
function partsIn(g, m, { without = new Set(), any = false } = {}) {
  const inside = REGIONS.map(() => 0);
  for (let i = 0; i < m.length; i += 1) if (m[i] && g.region[i] >= 0) inside[g.region[i]] += 1;
  const share = inside.map((n, q) => (without.has(q) ? 0 : n / Math.max(1, g.landCells[q]))), hit = share.map((s) => s >= PART);
  if (any && !hit.some(Boolean) && Math.max(...share) > 0) hit[share.indexOf(Math.max(...share))] = true;
  const used = new Set(), names = [];
  for (const [name, members] of GROUPS) if (members.every((q) => hit[q] && !used.has(q))) { names.push([name, members.reduce((a, q) => a + share[q], 0) / members.length]); members.forEach((q) => used.add(q)); }
  hit.forEach((h, q) => { if (h && !used.has(q)) { names.push([REGIONS[q], share[q]]); used.add(q); } });
  return { words: names.sort((a, b) => b[1] - a[1]).map((x) => x[0]), used };
}
const highest = (a, share) => { const v = [...a].filter(Number.isFinite).sort((p, q) => p - q); return v.length ? v[Math.min(v.length - 1, Math.floor(v.length * share))] : null; };

/** Where the snow is, and how deep where it settles: [sentence, sentence or null]. `p`: in how many of the forecasts, in per cent; `deep`: cm in those. */
export function snowWords(g, p, deep) {
  const some = maskOf(g, p, POSSIBLE), much = maskOf(g, p, LIKELY);
  const likely = partsIn(g, much.m), possible = partsIn(g, some.m, { without: likely.used }), few = (a) => listWords(a.slice(0, 4));
  if (some.km2 < LEAST || !(likely.words.length + possible.words.length)) return ['Little or no snow in the UK and Ireland.', null];
  const where = !likely.words.length ? `Snow possible in ${few(possible.words)}.` : `Snow likely in ${few(likely.words)}${possible.words.length ? `, possible in ${few(possible.words)}` : ''}.`;
  const cm = [...deep].filter((v, i) => some.m[i] && v > 0).sort((a, b) => a - b), mid = Math.round(cm[cm.length >> 1] ?? 0), most = Math.round(cm[Math.floor(cm.length * 0.98)] ?? 0);
  return [where, mid < 1 ? null : most > mid ? `About ${mid} cm where it settles, up to ${most} cm in places.` : `About ${mid} cm where it settles.`];
}
/** The strongest gusts of the middle forecast, and where: a sentence, or null where the forecasts of a scenario give none. */
export function windWords(g, gust) {
  if (!gust) return null;
  const top = highest(gust.filter((v, i) => g.land[i]), 0.99);
  if (top == null) return null;
  const mph = Math.round(top / 5) * 5;
  if (mph < WINDY) return `Gusts mostly below ${WINDY} mph.`;
  const { words } = partsIn(g, maskOf(g, gust, Math.max(WINDY - 2.5, top - 7)).m, { any: true });
  return `Gusts of about ${mph} mph in ${listWords(words.slice(0, 2))}.`;
}

/** The scenarios in days.json, in words. */
export function scenariosOf(j) {
  const { scenes } = j, g = geo(), u = under(g, j.grid, j.cells), field = (a) => a && onto(a, u);
  const list = scenes.list.map(({ snow, deep, gust, by, of, ...s }) => {
    const [where, depth] = snow ? snowWords(g, field(snow), field(deep)) : [null, null], was = scenes.was ? scenes.was.pct[s.path] : null;
    return { ...s, was, trend: trendOf(s.pct, was), by: scenes.sources.map((q, i) => ({ id: q.id, n: by[i], of: q.n })), words: { snow: where, depth, wind: windWords(g, field(gust)) }, snow: snow || null };
  });
  return { v: V, event: j.event, updated: j.updated, forecasts: scenes.sources.reduce((a, s) => a + s.n, 0), models: scenes.sources.length, storm: scenes.storm, was: scenes.was && { at: scenes.was.at }, grid: j.grid, cells: j.cells, list };
}

if (!isMainThread && workerData?.snowWatchScenarios) parentPort.postMessage(scenariosOf(workerData.snowWatchScenarios));
export const inThread = (days) => new Promise((ok, no) => {
  const w = new Worker(fileURLToPath(import.meta.url), { workerData: { snowWatchScenarios: days } });
  w.once('message', ok);
  w.once('error', no);
  w.once('exit', () => no(new Error('the thread ended early')));
});
