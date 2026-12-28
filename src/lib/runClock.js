/* When our models run (26 Dec 2026, the user: "on the run status have a countdown and bar till the next run is finished and when the next one
   is run. Also have the average run time for each model"): what the server's clock (server/runClock.js, /api/runs) comes to at a moment, and
   how it is said. No imports, so that Node can test it (server/runClock.test.js). The panel: components/tcm/RunClock.jsx. */

/* every model on the clock, as the tabs name it, and which of its runs these are */
export const RUN_NAMES = {
  mainh: ['TCM Main Run', 'UK and Ireland, every hour'],
  main: ['TCM Main Run', 'UK and Ireland, from new data of every model'],
  europeh: ['TCM Main Run', 'Europe, every hour'],
  europe: ['TCM Main Run', 'Europe, from new data of every model'],
  hyper: ['TCM Hyper-Short', 'From each new radar picture'],
  v3: ['TCM V3', 'UK and Ireland, twice a day'],
  frost: ['MWUK FROST', 'UK and Ireland, four times a day'],
  frost_eu: ['MWUK FROST', 'Europe, four times a day'],
  consensus: ['MWUK', 'Every three hours'],
  mix: ['MWUK SHORT', 'Every three hours'],
};
/** The clocks of what is on show: the engine of the TCM & MWUK page, and whether its map is the UK's. */
export const clocksOf = (engine, uk) => (engine === 'hyper' || engine === 'v3' ? [engine] : engine === 'frost' ? [uk ? 'frost' : 'frost_eu'] : uk ? ['mainh', 'main'] : ['europeh', 'europe']);

/** What is left, to the second within the hour: "17 min 24 s", "2 h 5 min". */
export function leftWords(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s >= 3600) { const m = Math.ceil(s / 60), h = Math.floor(m / 60); return m % 60 ? `${h} h ${m % 60} min` : `${h} h`; }
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
}
/** How long a run takes: to the second under ten minutes. */
export function tookWords(seconds) {
  if (!(seconds > 0)) return null;
  if (seconds < 600) { const s = Math.round(seconds); return s < 60 ? `${s} s` : s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} min`; }
  const m = Math.round(seconds / 60);
  return m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

const part = (now, a, b) => (b > a ? Math.min(1, Math.max(0, (now - a) / (b - a))) : now >= b ? 1 : 0);
/** The run on the clock of these models: the one being made, or else the next to be finished. `waited` and `made` fill the two halves of
    the bar (from the last run to the start, and from the start to the finish); `after` is the start of the one that follows. */
export function clockNow(models, ids, now) {
  const mine = (models || []).filter((m) => ids.includes(m.id)), t = (x) => (x ? Date.parse(x) : NaN);
  const rows = (k) => mine.filter((m) => m[k]).map((m) => ({ id: m.id, seconds: m.seconds, runs: m.runs, run: t(m[k].run), start: t(m[k].start), ready: t(m[k].ready) }))
    .sort((a, b) => (a.ready || a.start) - (b.ready || b.start));
  const going = rows('going')[0], next = rows('next'), on = going || next[0];
  if (!on) return null;
  const last = Math.max(0, ...mine.map((m) => t(m.last?.here)).filter((x) => x <= now)), from = last && last < on.start ? last : null;
  return {
    ...on, going: !!going, last: last || null, after: going ? next.sort((a, b) => a.start - b.start)[0]?.start ?? null : null,
    waited: going ? 1 : from ? part(now, from, on.start) : 0, made: going ? Math.min(0.98, part(now, on.start, on.ready)) : 0,      // full only once it is here
  };
}
