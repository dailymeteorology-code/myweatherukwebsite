/**
 * New model runs, the moment they are out (29 Dec 2026, the user: "other websites already have the ECMWF 12z and I dont, so fix it so it all
 * comes in faster and I am one of the first to get the model data onto the website").
 *
 * Until then a new run was found by the catalogue's round of all models, every three minutes, and a round was left out whenever the radar's turn
 * had the data. Measured that day: ECMWF's runs were found 1 to 5 minutes after their release and their first maps came 3 to 30 minutes after it.
 *
 * A model's runs come at very nearly the same minute after their time, run after run (ECMWF's free data: 7 h 34 min for the 00 and 12 UTC runs,
 * 6 h 27 min for the 06 and 18 UTC ones, every step in the same minute). So from a few minutes before that one small question, without any data,
 * goes every few seconds to the places its files come to first, and the moment one of them has the run the catalogue takes it in (modelData.js).
 *
 * When a run is due is learned from the runs before it (run_arrivals.json, kept by modelData.js), hour by hour: a model's 00 UTC runs can
 * take an hour longer than its 06 UTC ones.
 */
const MIN = 60e3, H = 3600e3;

/* ── when a run is due ── */
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
/**
 * How long after its time each of a model's runs was here, in ms: `seen` is { run: when it was first listed, or 0 if that is not known }.
 * Several runs seen at the same moment came in a batch (the site had been away), so that says nothing about any of them.
 */
export function lags(seen) {
  const at = {};
  for (const t of Object.values(seen)) if (t > 0) at[t] = (at[t] || 0) + 1;
  return Object.keys(seen).sort().filter((r) => seen[r] > 0 && at[seen[r]] === 1)
    .map((r) => ({ hour: new Date(r).getUTCHours(), lag: seen[r] - Date.parse(r) })).filter((x) => x.lag > 0 && x.lag < 24 * H);
}
/** How long the run of `run`'s hour takes to be here: { usual, first (the soonest), of (over how many) }, or null while that is not known. */
export function lagOf(seen, run) {
  const all = lags(seen), hour = new Date(run).getUTCHours(), same = all.filter((x) => x.hour === hour).slice(-7), of = same.length >= 2 ? same : all;
  if (of.length < 2) return null;
  const x = of.map((o) => o.lag);
  return { usual: median(x), first: Math.min(...x), of: x.length };
}

/* ── how often to look ── */
const EARLY = 6 * MIN, KEEN = 25 * MIN;
/**
 * How long to wait until the next look, in ms, for a run usually here at `due` and never before `first`: every `keen` ms from six minutes before
 * the soonest it has been until 25 minutes after its usual time, then every minute, and every three once it is two hours late.
 */
export function nextLook({ now, first, due, keen = 10e3 }) {
  if (now < first - EARLY) return Math.min(first - EARLY - now, 30 * MIN);
  if (now <= due + KEEN) return keen;
  return now <= due + 2 * H ? Math.max(keen, MIN) : 3 * MIN;
}

/* ── what to ask for ── */
const two = (n) => String(n).padStart(2, '0');
const stamp = (run) => { const t = new Date(run); return { d: `${t.getUTCFullYear()}${two(t.getUTCMonth() + 1)}${two(t.getUTCDate())}`, h: two(t.getUTCHours()), hour: t.getUTCHours() }; };
const AWS = 'https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com', GOOGLE = 'https://storage.googleapis.com/ecmwf-open-data';
const ecmwf = (kind, stream, last, hosts = [AWS, GOOGLE], file = 'index') => (run) => {
  const { d, h, hour } = stamp(run);
  return hosts.map((x) => `${x}/${d}/${h}z/${kind}/0p25/${stream.split('-')[0]}/${d}${h}0000-${last(hour)}h-${stream}.${file}`);
};
const LONG = (hour) => (hour % 12 === 0 ? 360 : 144);
const tag = (t) => `${new Date(t).toISOString().slice(0, 13).replace(/-/g, '')}00Z`;
const met = (model, to) => (run) => {
  const step = to(new Date(run).getUTCHours());
  return [`https://met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com/${model}/${tag(run)}/${tag(new Date(run).getTime() + step * H)}-PT${String(step).padStart(4, '0')}H00M-temperature_at_screen_level.nc`];
};
const UKV_LAST = (hour) => (hour % 12 === 3 ? 120 : 54);
/**
 * The models watched: `lists`, what the catalogue takes in when a run is there (the first is the one whose runs are gone by); `every`, from one run to
 * the next; `ask(run)`, the addresses of a file that says the run is out; `to(hour)`, the step that file is of (0: the first): a run the catalogue has not
 * got so far of yet is still waited for; `after(hour)`, how long that step comes after the run is first listed. ECMWF's runs come whole, within a minute
 * or two: its last step is asked for, so that they are listed whole. The others come step by step: the first one.
 * (ECMWF's 12 UTC run of 29 Dec 2026, the first with this watch: a round of all models had listed ten steps of it in the middle of its release, and
 * the watch, which then took it for there, left the other 75 to the next round, three minutes later. Hence `to`.)
 */
export const WATCHED = {
  ifs: { lists: ['ifs'], every: 6 * H, to: LONG, ask: ecmwf('ifs', 'oper-fc', LONG) },
  aifs: { lists: ['aifs'], every: 6 * H, to: () => 360, ask: ecmwf('aifs-single', 'oper-fc', () => 360) },
  /* the ensembles in Google's copy, 40 to 100 minutes after AWS's: that one refuses most questions for data (mdata/ens.py _has) */
  ecmwf_ens: { lists: ['ecmwf_ens', 'ecmwf_ensm'], every: 6 * H, keen: 30e3, to: LONG, ask: ecmwf('ifs', 'enfo-ef', LONG, [GOOGLE], 'grib2') },
  aifs_ens: { lists: ['aifs_ens', 'aifs_ensm'], every: 6 * H, keen: 30e3, to: () => 360, ask: ecmwf('aifs-ens', 'enfo-pf', () => 360, [GOOGLE], 'grib2') },
  /* the Met Office's, on AWS. The UKV's runs were found 1 to 5 minutes after they were out, every hour: their first twelve hours come within 20 seconds
     of each other, so T+12 says that they are there, and MWUK SHORT's run is listed with them. Its longer runs come in parts, a quarter of an hour
     apart, and MWUK's and MWUK SHORT's wait for the last: half an hour after the first (to T+54), or an hour (T+120). The Global's come step by step */
  ukv: { lists: ['ukv', 'mix'], every: H, to: () => 12, ask: met('uk-deterministic-2km', () => 12) },
  ukv_long: { lists: ['ukv', 'mix'], every: 3 * H, to: UKV_LAST, after: (hour) => (hour % 12 === 3 ? 59 : 29) * MIN, ask: met('uk-deterministic-2km', UKV_LAST) },
  mo_global: { lists: ['mo_global'], every: 6 * H, ask: met('global-deterministic-10km', () => 0) },
  gfs: { lists: ['gfs'], every: 6 * H, ask: (run) => { const { d, h } = stamp(run); return [`https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.${d}/${h}/atmos/gfs.t${h}z.pgrb2.0p25.f000.idx`]; } },
};

const refused = new Map();                                               // a server that would not answer -> when it is asked again
/** Is one of these there? One question each, without any data; a server that answers "too often" (429, 503) is left alone for a minute. */
export async function anyThere(urls, { fetch: get = fetch, now = Date.now } = {}) {
  const said = await Promise.all(urls.map(async (u) => {
    const host = new URL(u).host;
    if ((refused.get(host) || 0) > now()) return false;
    try {
      const r = await get(u, { method: 'HEAD', headers: { 'User-Agent': 'weather-maps/1.0' }, signal: AbortSignal.timeout(6000) });
      if (r.status === 429 || r.status === 503) refused.set(host, now() + MIN);
      return r.ok;
    } catch { return false; }
  }));
  return said.some(Boolean);
}

/**
 * The watch itself. `runsOf(model)`: the runs the catalogue has of it ({ run: ISO time, to: its last step so far }); `seenOf(model)`: when each was first here; `here(models, run)`: called once
 * when a run is out, and again as long as the catalogue does not have it: a minute later, then two, four, eight ... (it may be one it cannot list).
 */
export function createWatch({ runsOf, seenOf, here, there = anyThere, watched = WATCHED, now = Date.now }) {
  const timers = new Map(), told = new Map();
  /** The run waited for: { run, first, due }, or null while too little is known of the model's runs. */
  function waited(id) {
    const { lists: [model], every, to = () => 0, after = () => 0 } = watched[id], hour = (t) => new Date(t).getUTCHours();
    const newest = Math.max(0, ...runsOf(model).filter((r) => r.to >= to(hour(r.run))).map((r) => Date.parse(r.run)));
    if (!newest) return null;
    const at = (run) => {
      const lag = lagOf(seenOf(model), new Date(run).toISOString());
      return lag && { run, first: run + lag.first + after(hour(run)), due: run + lag.usual + after(hour(run)) };
    };
    let w = at(newest + every);
    for (let n = 0, next; n < 48 && w && (next = at(w.run + every)) && next.first <= now(); n++) w = next;          // one that never came, or not all of it: the one after it is due by now
    return w;
  }
  async function look(id) {
    const w = waited(id);
    if (!w) return 5 * MIN;
    const wait = nextLook({ now: now(), first: w.first, due: w.due, keen: watched[id].keen });
    if (now() < w.first - EARLY) return wait;
    const key = `${id}/${w.run}`, { at = 0, times = 0 } = told.get(key) || {};
    if (now() - at < MIN * 2 ** Math.max(0, times - 1)) return wait;           // the catalogue is at it
    if (!(await there(watched[id].ask(w.run)))) return wait;
    if (told.size > 60) told.clear();
    told.set(key, { at: now(), times: times + 1 });
    here(watched[id].lists, w.run);
    return MIN;
  }
  const next = (id, ms) => { const t = setTimeout(async () => { next(id, await look(id).catch(() => MIN)); }, ms); t.unref?.(); timers.set(id, t); };
  return {
    waited, look,
    begin() { Object.keys(watched).forEach((id, i) => next(id, 20e3 + 1500 * i)); },                        // not all in the same second
    end() { for (const t of timers.values()) clearTimeout(t); timers.clear(); },
  };
}
