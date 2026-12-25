/* MWUK FROST's runs, days and places, for its view on the TCM & MWUK page: computers (pages/TCMFrost.jsx) and phones
   (components/tcm/TCMScreen.jsx). The maps are frostMap.js. */
import { useEffect, useRef, useState } from 'react';
import { snowRiskLevel } from '@/lib/frostKey';
import { AGAIN, reach } from '@/lib/reach';
import { fetchRuns, frostField, highestIn, loadTerrain, riskOver } from './frostMap';

const H = 3600e3, TZ = 'Europe/London';
export const londonDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: TZ });
const londonMidnight = (day) => {
  const t = Date.parse(`${day}T00:00:00Z`);
  return t - Number(new Date(t).toLocaleString('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' })) * H;
};
const nextDay = (day) => new Date(Date.parse(`${day}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
export const clock = (ms) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
export const dateShort = (ms) => new Date(ms).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' });
const noon = (day) => new Date(`${day}T12:00:00Z`);
const named = (day, o) => noon(day).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
/** "Thu 17 Dec", "Thu 17", "Thursday 17 December", "T" */
export const dayLabel = (day) => named(day, { weekday: 'short', day: 'numeric', month: 'short' });
export const dayShort = (day) => `${named(day, { weekday: 'short' })} ${Number(day.slice(8))}`;
export const dayLong = (day) => named(day, { weekday: 'long', day: 'numeric', month: 'long' });
export const dayLetter = (day) => named(day, { weekday: 'narrow' });
/** "Today", "Tomorrow", "Sun 15" */
export const dayName = (day, today = londonDay(Date.now())) => (day === today ? 'Today' : day === nextDay(today) ? 'Tomorrow' : dayShort(day));
/** "today", "tomorrow", "on Sunday", and "on Sunday 22nd" from a week out */
export function onDay(day, today = londonDay(Date.now())) {
  if (day === today) return 'today';
  if (day === nextDay(today)) return 'tomorrow';
  const n = Number(day.slice(8)), wd = named(day, { weekday: 'long' });
  const th = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th';
  return (noon(day) - noon(today)) / 864e5 >= 6 ? `on ${wd} ${n}${th}` : `on ${wd}`;
}
export const pct = (p) => (p == null ? '—' : p < 1 ? '<1%' : `${Math.round(p)}%`);
export const validOf = (run, lead) => Date.parse(run.run) + lead * H;
/** Whether a run's amounts are what settles: MWUK FROST 2. Those of the first model were what falls. */
export const settles = (run) => !/^tcm-/.test(run?.engine || '');
/** A time on show within its day: midnight at the day's end is that day's 24:00. */
export const hourText = (run, lead, day) => { const t = validOf(run, lead), c = clock(t); return c === '00:00' && londonDay(t) !== day.date ? '24:00' : c; };

/* towns and snowy spots for "Snow by place", north to south */
export const PLACES = { uk: [
  ['Lerwick', 60.155, -1.145], ['Kirkwall', 58.981, -2.96], ['Inverness', 57.478, -4.224], ['Aviemore', 57.195, -3.825],
  ['Braemar', 57.006, -3.397], ['Aberdeen', 57.149, -2.094], ['Fort William', 56.82, -5.105], ['Glasgow', 55.861, -4.251],
  ['Edinburgh', 55.953, -3.188], ['Leadhills', 55.42, -3.76], ['Newcastle', 54.978, -1.617], ['Alston', 54.811, -2.438],
  ['Belfast', 54.597, -5.93], ['Leeds', 53.8, -1.549], ['Manchester', 53.481, -2.242], ['Buxton', 53.259, -1.911],
  ['Dublin', 53.349, -6.26], ['Birmingham', 52.486, -1.89], ['Brecon', 51.946, -3.388], ['Cardiff', 51.481, -3.179],
  ['London', 51.507, -0.128], ['Princetown', 50.544, -3.99],
], europe: [
  ['Tromsø', 69.649, 18.956], ['Rovaniemi', 66.503, 25.727], ['Reykjavik', 64.147, -21.94], ['Trondheim', 63.43, 10.395], ['Helsinki', 60.17, 24.938],
  ['Oslo', 59.913, 10.752], ['Tallinn', 59.437, 24.754], ['Stockholm', 59.329, 18.069], ['Riga', 56.95, 24.105], ['Edinburgh', 55.953, -3.188],
  ['Moscow', 55.756, 37.617], ['Copenhagen', 55.676, 12.568], ['Vilnius', 54.687, 25.28], ['Minsk', 53.904, 27.561], ['Berlin', 52.52, 13.405],
  ['Warsaw', 52.23, 21.012], ['London', 51.507, -0.128], ['Brussels', 50.85, 4.352], ['Kyiv', 50.45, 30.524], ['Prague', 50.076, 14.438],
  ['Zakopane', 49.299, 19.949], ['Paris', 48.857, 2.352], ['Vienna', 48.208, 16.374], ['Munich', 48.137, 11.575], ['Budapest', 47.498, 19.04],
  ['Zurich', 47.377, 8.541], ['Innsbruck', 47.269, 11.404], ['Davos', 46.803, 9.836], ['Chamonix', 45.924, 6.87], ['Brașov', 45.657, 25.601],
  ['Milan', 45.464, 9.19], ['Sarajevo', 43.857, 18.413], ['Sofia', 42.698, 23.322], ['Andorra la Vella', 42.506, 1.522], ['Istanbul', 41.008, 28.978], ['Madrid', 40.417, -3.704],
] };

/** The UK's days a run covers to their end, from today on, ten at most: { date, from (the lead the day before ended at), end (the lead at the
    day's end: the 24 hours to it are the day), leads (every time in the day), part (the run started during it) }. `all`: from the run's own
    first day, for an earlier run that was picked. */
export function runDays(run, all = false) {
  if (!run?.leads?.length) return [];
  const t0 = Date.parse(run.run), last = validOf(run, run.leads[run.leads.length - 1]), today = londonDay(Date.now()), out = [];
  let from = 0;                                                   // the lead the day before ended at
  for (let d = londonDay(t0 + H); out.length < 12; d = nextDay(d)) {
    const stop = londonMidnight(nextDay(d)), gap = (L) => Math.abs(validOf(run, L) - stop);
    if (stop > last + 1.5 * H) break;
    const end = run.leads.reduce((a, b) => (gap(b) < gap(a) ? b : a));
    out.push({ date: d, from, end, leads: run.leads.filter((L) => L > from && L <= end), part: londonMidnight(d) < t0 });
    from = end;
  }
  return out.filter((d) => (all || d.date >= today) && d.leads.length).slice(0, 10);
}

/** A region's runs that are kept (the last day or two), newest first, read again every ten minutes while `on`. */
export function useFrostRuns(on = true, region = 'uk') {
  const [got, setGot] = useState({ region, runs: null });
  const [error, setError] = useState(null), have = useRef(null);
  const [round, setRound] = useState(0);
  have.current = got.region === region ? got.runs : null;
  useEffect(() => {
    if (!on) return undefined;
    let live = true, again;
    setError(null);
    const get = () => fetchRuns(region).then((runs) => { if (live) { setGot({ region, runs }); setError(null); } }).catch((e) => {
      if (!live) return;
      if (e.lost) { clearTimeout(again); again = setTimeout(get, AGAIN); }
      if (!e.lost || !have.current) setError(e.message);                          // with runs on show a lost connection is no news
    });
    get();
    const t = setInterval(() => { if (document.visibilityState === 'visible') get(); }, 10 * 60e3);
    return () => { live = false; clearInterval(t); clearTimeout(again); };
  }, [on, round, region]);
  return { runs: got.region === region ? got.runs : null, error, reload: () => setRound((r) => r + 1) };
}
export const keyOfRun = (run) => (run ? `${run.region}|${run.tag}|${run.created}|${run.air?.created || ''}` : '');

/** Each day's risk (the level that names it, the highest anywhere, and whether it is only on high ground: riskOver) and the most snow anywhere:
    { [date]: { risk, spot, high, cm } }, filled in as the days are read, three at a time. */
export function useFrostPeaks(run, days) {
  const [peaks, setPeaks] = useState({});
  useEffect(() => {
    setPeaks({});
    if (!run) return undefined;
    let live = true;
    const left = [...days];
    const read = async () => {
      for (let d = left.shift(); d && live; d = left.shift()) {
        const day = d;
        try {
          const [r, a, t] = await Promise.all([frostField(run, 'risk', { day }), frostField(run, 'day', { day }), loadTerrain(run.region).catch(() => null)]);
          if (live) setPeaks((p) => ({ ...p, [day.date]: { ...riskOver(r, t), cm: highestIn(a).v } }));
        } catch { /* a day still to come in a run being mirrored */ }
      }
    };
    read(); read(); read();
    return () => { live = false; };
  }, [keyOfRun(run), days.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return peaks;
}

/** The ten days in a line: the highest of their risks and when, once they are all read. */
export function outlookLine(days, peaks) {
  if (!days.length || days.some((d) => !peaks[d.date])) return null;
  const risk = (d) => peaks[d.date].risk, top = days.reduce((a, d) => (risk(d) > risk(a) ? d : a)), lv = snowRiskLevel(risk(top));
  if (!lv) return days.some((d) => peaks[d.date].spot) ? `No wider snow risk in the next ${days.length} days.` : `No snow risk anywhere in the next ${days.length} days.`;
  const n = days.filter((d) => risk(d) >= 1).length;
  return `Highest in the next ${days.length} days: ${lv.name.toLowerCase()}${peaks[top.date].high ? ' on high ground' : ''}, ${onDay(top.date)}. ${n === 1 ? 'It is the only day with a risk.' : n === days.length ? 'Every day has a risk somewhere.' : `${n} of the days have a risk somewhere.`}`;
}

/** A place's ten days from a run (null where the model has none: the sea). */
export async function pointAt(lat, lon, run) {
  const r = await reach(`/api/frost/point?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&run=${run.tag}&region=${run.region === 'europe' ? 'eu' : 'uk'}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`MWUK FROST: ${r.status}`);
  return r.json();
}
/** The spot picked: { data, loading, error }. */
export function useFrostPoint(pick, run) {
  const [point, setPoint] = useState({ data: null, loading: false, error: null });
  const key = pick && run ? `${pick.lat}|${pick.lon}|${keyOfRun(run)}` : '';
  useEffect(() => {
    if (!key) return undefined;
    let live = true;
    setPoint({ data: null, loading: true, error: null });
    pointAt(pick.lat, pick.lon, run).then((p) => live && setPoint({ data: p, loading: false, error: null }))
      .catch((e) => live && setPoint({ data: null, loading: false, error: e.message }));
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return point;
}
/** Every place's ten days, asked for once `on`: null until they are here. */
export function useFrostPlaces(run, on) {
  const [got, setGot] = useState({ key: '', rows: null });
  const key = keyOfRun(run);
  useEffect(() => {
    if (!on || !key || got.key === key) return undefined;
    let live = true;
    Promise.all(PLACES[run.region].map(([name, lat, lon]) => pointAt(lat, lon, run).then((p) => ({ name, lat, lon, p })).catch(() => ({ name, lat, lon, p: null }))))
      .then((rows) => live && setGot({ key, rows }));
    return () => { live = false; };
  }, [key, on]); // eslint-disable-line react-hooks/exhaustive-deps
  return got.key === key ? got.rows : null;
}
/** About when the next run should be here: a run takes about nine hours from its time to reach the site, Europe's some ten. */
export const nextRunAt = (runs) => (runs?.length ? Date.parse(runs[0].run) + (6 + (runs[0].region === 'europe' ? 10 : 9)) * H : null);
