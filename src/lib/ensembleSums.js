/* The line graph's lists and sums that need nothing of the page (2 Jan 2027): which layer each forecast's line is read from, the colours of the lines, what
   the members add up to at each time. Read by the page (lib/ensembleLine.js), the server (server/ensemblePlace.js) and the tests. */
import { ukOffset } from './ukZone.js';

/** A field of the ensembles -> the models' layer of it, where the two have another name. */
export const LAYER = { wind: 'wind10', gust: 'gust10', frzl: 'frz', cape: 'cape_mu', tmin: 't2min6', tmax: 't2max6', ceiling: 'cloud_base' };
/** The models a line can be drawn of: not the ensembles' means (the ensembles are there themselves), nor the archive of old storms. */
export const NOT_A_LINE = new Set(['replay', 'frost', 'gefs_mean', 'gefs_aer', 'ecmwf_ensm', 'aifs_ensm', 'icon_epsm']);
const FEELS = ['t2', 'td2', 'wind'];
/** The layers a model's line of a field is made of, for each way it has: the best first; none when it cannot be drawn. */
export function modelLayers(m, f) {
  const has = (v) => !!m?.variables?.includes(v), out = [], v = LAYER[f] || f, feels = FEELS.map((x) => LAYER[x] || x);
  if (!m || NOT_A_LINE.has(m.id)) return out;
  if (f === 'snow_24h') return has('snow_depth') ? [['snow_depth']] : [];
  if (has(v)) out.push([v]);
  if (f === 'feels' && feels.every(has)) out.push(feels);
  if ((f === 'precip_6h' || f === 'precip_24h') && has('precip_total')) out.push(['precip_total']);
  return out;
}
/** The same for an ensemble: its own field, or those it is worked out from; null without. */
export function ensLayers(e, f) {
  const has = (x) => !!e?.fields?.includes(x);
  return has(f) ? [f] : f === 'precip_total' && has('precip_6h') ? ['precip_6h'] : f === 'snow_24h' && has('snow_depth') ? ['snow_depth'] : f === 'feels' && FEELS.every(has) ? FEELS : null;
}

/* ── the forecasts chosen, and their colours ──────────────────────────────────────────────────────── */
/** The ensembles, as the page lists them. */
export const ENS_ORDER = ['mwuk_ens', 'short_ens', 'ecmwf_ens', 'aifs_ens', 'gefs', 'icon_eps'];
/** At most this many at once: there are no more colours that can be told apart. */
export const MOST = 8;
/** The eight colours in their order (checked for colour blindness on both of the page's grounds). */
export const COLOURS = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};
/** One more forecast on the graph, with a colour of its own: an ensemble's usual one, or the first that is free (a model's from the far end). The others keep
    theirs. The same list when there is no room. */
export function withForecast(chosen, id) {
  if (chosen.some((x) => x.id === id) || chosen.length >= MOST) return chosen;
  const used = new Set(chosen.map((x) => x.slot)), i = ENS_ORDER.indexOf(id), all = Array.from({ length: MOST }, (_, k) => k);
  const slot = i >= 0 && !used.has(i) ? i : (i >= 0 ? all : [...all].reverse()).find((k) => !used.has(k));
  return [...chosen, { id, slot }];
}
export const withoutForecast = (chosen, id) => chosen.filter((x) => x.id !== id);

/* ── the sums ─────────────────────────────────────────────────────────────────────────────────────── */
/** The members' spread at each time: the 10th, 25th, 50th, 75th and 90th percentiles. */
export function spread(members, n) {
  const out = { p10: [], p25: [], p50: [], p75: [], p90: [] };
  for (let i = 0; i < n; i++) {
    const v = [];
    for (const m of members) { const x = m[i]; if (x != null) v.push(x); }
    v.sort((a, b) => a - b);
    const q = (p) => { if (!v.length) return null; const k = (v.length - 1) * p, a = Math.floor(k), b = Math.ceil(k); return v[a] + (v[b] - v[a]) * (k - a); };
    out.p10.push(q(0.1)); out.p25.push(q(0.25)); out.p50.push(q(0.5)); out.p75.push(q(0.75)); out.p90.push(q(0.9));
  }
  return out;
}
/** An answer of /ens/line as the graph draws it: { times, members (the control among them), mid, spread } for an ensemble, { times, line } for a model; null
    while there is nothing. The thick line is the middle of the members; MWUK's own two are spread about its own forecast, so there it is that. */
export function seriesOf(a) {
  if (!a?.times?.length) return null;
  if (a.kind === 'model') return a.line.some((x) => x != null) ? { times: a.times, line: a.line } : null;
  const all = a.control ? [...a.members, a.control] : a.members;
  if (!all?.length || !all.some((m) => m.some((x) => x != null))) return null;
  const s = spread(all, a.times.length);
  return { times: a.times, members: all, mid: s.p50.map((x, i) => a.mwuk?.[i] ?? x), spread: s, own: !!a.mwuk };
}
/** What a series says at a time: its own nearest time's values ({ at, ... }), never one worked out between two; null where it has none within half a step. */
export function readAt(s, ms) {
  if (!s) return null;
  let k = 0;
  for (let i = 1; i < s.times.length; i++) if (Math.abs(s.times[i] - ms) < Math.abs(s.times[k] - ms)) k = i;
  const gap = Math.max(s.times[k + 1] - s.times[k] || 0, s.times[k] - s.times[k - 1] || 0) || 3 * 3600e3;
  if (Math.abs(s.times[k] - ms) > gap / 2) return null;
  if (s.line) return s.line[k] == null ? null : { at: s.times[k], value: s.line[k] };
  const v = s.members.map((m) => m[k]).filter((x) => x != null);
  if (!v.length) return null;
  return { at: s.times[k], value: s.mid[k], lo: Math.min(...v), hi: Math.max(...v), p10: s.spread.p10[k], p25: s.spread.p25[k], p75: s.spread.p75[k], p90: s.spread.p90[k], n: v.length };
}
/** The times the graph spans: from the start of the newest run on it, or twelve hours back if that is later, to the end of the longest, or `days` after now. */
export function spanOf(series, nowMs, days) {
  const has = series.filter(Boolean);
  if (!has.length) return null;
  const a = Math.max(Math.min(...has.map((s) => s.times[0])), nowMs - 12 * 3600e3), b = Math.max(...has.map((s) => s.times.at(-1)));
  return [a, days ? Math.min(b, nowMs + days * 864e5) : b];
}
/** Every time a series on the graph has within a span, in order. */
export const timesOf = (series, [a, b]) => [...new Set(series.filter(Boolean).flatMap((s) => s.times))].filter((x) => x >= a && x <= b).sort((x, y) => x - y);
/** The midnights of the UK's clock within a span. */
export function midnights([a, b]) {
  const out = [];
  for (let d = Math.floor(a / 864e5) * 864e5; d <= b + 864e5; d += 864e5) { const ms = d - ukOffset(new Date(d)) * 60e3; if (ms >= a && ms <= b) out.push(ms); }
  return out;
}
/** The height of the graph: [lowest, highest] of what is drawn in the span, with the field's own limits. */
export function heightOf(F, series, [a, b], { every = true, bands = true } = {}) {
  let lo = Infinity, hi = -Infinity;
  const see = (v) => { if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } };
  for (const s of series.filter(Boolean)) {
    s.times.forEach((ms, i) => {
      if (ms < a || ms > b) return;
      see((s.line || s.mid)[i]);
      if (s.members && every) s.members.forEach((m) => see(m[i]));
      if (s.members && bands) { see(s.spread.p10[i]); see(s.spread.p90[i]); }
    });
  }
  if (!Number.isFinite(lo)) return null;
  const short = F.least - (hi - lo);
  if (F.floor != null) { lo = F.floor; hi = Math.max(hi, F.floor + F.least); } else if (short > 0) { lo -= short / 2; hi += short / 2; }
  const pad = (hi - lo) * 0.06;
  return [F.floor != null ? F.floor : lo - pad, F.cap != null && hi <= F.cap ? F.cap : hi + pad];
}
