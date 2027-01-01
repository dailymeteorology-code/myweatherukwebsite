/* The status page (4 Dec 2026, the user: "create a status page where the user can check the status of all
   official MWUK and TCM models, check live things like model data and lightning. Also include services like log
   in and notifications. The stages are operational, Degraded Performance and major outage").

   A system of its own. Once a minute it asks each part of the site how it is, the way a visitor's browser would
   (the site's own public routes, called on this machine), and judges every part into one of three states:

     operational   it is doing what it should, and its data is as new as it should be
     degraded      it works, but late, slow or with something missing
     outage        it is not working, or its data is too old to trust

   A model is judged by its newest run against when the next was due (Model Data already learns how long each
   model takes to arrive: /api/modeldata/nextruns), a live feed by the age of its newest data, a service by
   whether it answers. Nothing here changes anything: every check only reads.

   Each minute's result is also counted into the day (how long each part spent in each state, 30 days kept) and
   every change of state is written down, so the page can show the last 30 days and what changed and when.

   GET /api/status   the last minute's result, for everyone. Checked by the timer, not by the request, so a
                     thousand visitors cost the same as none. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEEDS, feedHealth, sinceWords, withoutRadar } from '../src/lib/liveHealth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const MIN = 60e3, H = 3600e3;
const KEEP_DAYS = 30;

export const OK = 'operational', DEG = 'degraded', OUT = 'outage';
const RANK = { [OK]: 0, [DEG]: 1, [OUT]: 2 };

/* ── the judging, kept pure so it can be tested ───────────────────────────────────────────────────────────── */

/** A length of time in plain words: "25 minutes", "3 hours", "2 days". */
export function span(ms) {
  const m = Math.max(0, Math.round(ms / MIN));
  if (m < 90) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hours`;
  return `${Math.round(h / 24)} days`;
}

/** By the age of the newest data: fine up to okMs, late up to badMs, gone after that (or when there is none). */
export const byAge = (age, okMs, badMs) => (!Number.isFinite(age) || age < -H ? OUT : age <= okMs ? OK : age <= badMs ? DEG : OUT);

/** A model's runs. `newest` is its newest run's time (ms, or NaN for none), `next` what Model Data expects
 *  ({ due, every_h }). Late by more than a short grace is degraded; late by three of its cycles (six hours at
 *  least) is an outage. Without an expected time, the newest run's age decides. */
export function runState(now, newest, next = null, { okH = 14, badH = 30 } = {}) {
  if (!Number.isFinite(newest)) return { state: OUT, text: 'No forecast is available' };
  const due = Date.parse(next?.due);
  const every = Number(next?.every_h);
  if (Number.isFinite(due) && every > 0) {
    const late = now - due;
    const grace = Math.min(3, Math.max(1.5, every * 0.5)) * H;
    const gone = Math.max(6, every * 3) * H;
    if (late <= grace) return { state: OK, text: 'Up to date' };
    if (late <= gone) return { state: DEG, text: `The next run is ${span(late)} late` };
    return { state: OUT, text: `No new run for ${span(now - newest)}` };
  }
  const state = byAge(now - newest, okH * H, badH * H);
  return { state, text: state === OK ? 'Up to date' : state === DEG ? `The newest run is ${span(now - newest)} old` : `No new run for ${span(now - newest)}` };
}

/** The worst state in a list. */
export const worst = (states) => states.reduce((w, s) => (RANK[s] > RANK[w] ? s : w), OK);

/** The day in the UK (YYYY-MM-DD) an instant falls on. */
const DAY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' });
export const londonDay = (ms) => DAY_FMT.format(new Date(ms));

/** The last n UK days, oldest first, ending on the day of `now`. */
export function lastDays(now, n = KEEP_DAYS) {
  const out = [];
  let t = now;
  while (out.length < n) {
    const d = londonDay(t);
    if (out[out.length - 1] !== d) out.push(d);
    t -= 12 * H;                                    // half-day steps: never skips a day, clock changes included
  }
  return out.reverse();
}

/** Count one minute's states into the record and note the changes. A change is written down once it has held
 *  for two checks in a row, so one missed poll is not an incident. Returns the record (changed in place). */
export function record(hist, items, now) {
  const day = londonDay(now);
  hist.since ??= now;
  hist.days ??= {}; hist.events ??= []; hist.last ??= {}; hist.pend ??= {};
  const today = (hist.days[day] ??= {});
  for (const it of items) {
    const c = (today[it.id] ??= [0, 0, 0]);                        // minutes checked, degraded, in outage
    c[0] += 1;
    if (it.state === DEG) c[1] += 1; else if (it.state === OUT) c[2] += 1;
    const was = hist.last[it.id];
    if (was === undefined) { hist.last[it.id] = it.state; continue; }
    if (was === it.state) { delete hist.pend[it.id]; continue; }
    const p = hist.pend[it.id];
    if (p?.state === it.state) {
      hist.events.push({ t: p.t, id: it.id, name: it.name, group: it.group, from: was, to: it.state, text: it.text || '' });
      hist.last[it.id] = it.state;
      delete hist.pend[it.id];
    } else hist.pend[it.id] = { state: it.state, t: now };
  }
  const keep = new Set(lastDays(now));
  for (const d of Object.keys(hist.days)) if (!keep.has(d)) delete hist.days[d];
  const oldest = now - KEEP_DAYS * 24 * H;
  hist.events = hist.events.filter((e) => e.t >= oldest).slice(-300);
  return hist;
}

/* ── the checks ───────────────────────────────────────────────────────────────────────────────────────────── */

/* the models of the Model Data page that are not MyWeatherUK's own, in the page's order; the storm replays are
   a fixed library, not a forecast, and are left out */
const OWN = { consensus: 'MWUK', mix: 'MWUK SHORT', consensus_eu: 'MWUK Europe', mix_eu: 'MWUK SHORT Europe' };
const SKIP = new Set(['replay', 'frost', ...Object.keys(OWN)]);

export function mountStatus(app, {
  port = Number(process.env.API_PORT || 8787), base = `http://127.0.0.1:${port}`,
  dir = process.env.STATUS_DIR || path.join(here, 'data', 'status'),
  db = null, lightning = null, notify = undefined, frostRuns = null, novaHealth = null, nightlyHealth = null,
  env = process.env, timers = true,
} = {}) {
  const started = Date.now();

  /* one of the site's own routes, read as a visitor would; an answer is kept for `ttl` (a failure is asked
     again at the next check) */
  const cache = new Map();
  async function get(p, ttl = 50e3, timeout = 12e3) {
    const c = cache.get(p);
    if (c && Date.now() - c.at < ttl) return c.v;
    const t0 = Date.now();
    let v;
    try {
      const r = await fetch(base + p, { signal: AbortSignal.timeout(timeout), headers: { accept: 'application/json' } });
      const json = r.ok ? await r.json().catch(() => null) : null;
      v = { ok: r.ok && json != null, code: r.status, ms: Date.now() - t0, json };
    } catch (e) {
      v = { ok: false, code: 0, ms: Date.now() - t0, json: null, error: String(e?.message || e) };
    }
    cache.set(p, { at: v.ok ? Date.now() : Date.now() - Math.max(0, ttl - 50e3), v });
    return v;
  }
  const safe = async (fn, fallback = null) => { try { return await fn(); } catch { return fallback; } };

  /* how long the site's one thread was held up at worst in the last minute: a busy server answers late */
  let beat = Date.now(), lagMax = 0, lag = 0;
  if (timers) setInterval(() => { const n = Date.now(); lagMax = Math.max(lagMax, n - beat - 1000); beat = n; }, 1000).unref();

  async function collect(now = Date.now()) {
    const [cat, next, workers, live, long, patterns, confidence, snow, aiw, v3, providers, place, lsum] = await Promise.all([
      get('/api/modeldata/catalog'),
      get('/api/modeldata/nextruns'),
      get('/api/modeldata/workers'),
      get('/api/modeldata/live/catalog'),
      get('/api/modeldata/longrange', 10 * MIN, 20e3),
      get('/api/patterns', 10 * MIN, 20e3),
      get('/api/confidence', 10 * MIN, 20e3),
      get('/api/snow-watch', 10 * MIN, 20e3),
      get('/api/aiw/status'),
      get('/api/tcm-v3/status'),
      get('/api/auth/providers', 5 * MIN),
      get('/api/location/forecast?lat=51.507&lon=-0.128', 5 * MIN, 25e3),
      lightning?.summary ? safe(() => ({ ok: true, json: lightning.summary('mo') }), { ok: false }) : get('/api/lightning/summary'),
    ]);
    const models = Array.isArray(cat.json?.models) ? cat.json.models : [];
    const nx = next.json || {};
    const model = (id) => models.find((m) => m.id === id) || null;
    const newestOf = (m) => Date.parse(m?.runs?.[0]?.run);
    const iso = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null);
    const unreachable = (what) => ({ state: OUT, text: `${what} is not answering` });

    /* a model of the Model Data page */
    const modelItem = (id, name) => {
      if (!cat.ok) return { id: `model-${id}`, name, ...unreachable('Model Data') };
      const m = model(id);
      const newest = newestOf(m);
      let j = runState(now, newest, nx[id]);
      if (m?.stale && j.state === OK) j = { state: DEG, text: 'Its newest run is older than it should be' };
      return { id: `model-${id}`, name, ...j, at: iso(newest), atLabel: 'Newest run', next: j.state === OK ? nx[id]?.due || null : null };
    };

    /* ── MyWeatherUK's own models ── */
    const mwuk = [];
    mwuk.push({ ...modelItem('consensus', 'MWUK'), blurb: 'Nine of the world\'s models blended into one, on a 2 km grid' });
    mwuk.push({ ...modelItem('mix', 'MWUK SHORT'), blurb: 'Our 2 km blend of the Met Office UKV and ICON-EU, almost five days ahead' });
    mwuk.push({ ...modelItem('consensus_eu', OWN.consensus_eu), blurb: 'The same forecast as MWUK, across the whole of Europe on a 10 km grid' });
    mwuk.push({ ...modelItem('mix_eu', OWN.mix_eu), blurb: 'MWUK SHORT carried on across Europe with ICON-EU, ARPEGE and the Met Office Global model' });
    {
      const runs = frostRuns ? await safe(() => frostRuns(), null) : null;
      const newest = Date.parse(runs?.[0]?.run) || (cat.ok ? newestOf(model('frost')) : NaN);
      /* its maps of the air (runs[].air) are made apart from it, in a job of their own that can stop by itself, as it did
         on 25 December 2026: a newest run without them, or with those of twelve hours before, says so */
      const airOld = (r) => !!r?.fields && (!r.air || Date.parse(r.run) - Date.parse(r.air.run) >= 12 * H);
      const airless = (j, r) => (j.state === OK && airOld(r) ? { state: DEG, text: 'Its maps of the air are missing' } : j);
      const j = airless(runs === null && !cat.ok ? unreachable('MWUK FROST') : runState(now, newest, nx.frost, { okH: 18, badH: 34 }), runs?.[0]);
      mwuk.push({ id: 'frost', name: 'MWUK FROST', blurb: 'Our snow model: the chance, risk and amount of snow for ten days', ...j, at: iso(newest), atLabel: 'Newest run', next: j.state === OK ? nx.frost?.due || null : null });
      const eu = frostRuns ? await safe(() => frostRuns('eu'), null) : null, at = Date.parse(eu?.[0]?.run);
      if (Number.isFinite(at)) {                                             // never published here: not offered
        mwuk.push({ id: 'frost-europe', name: 'MWUK FROST Europe', blurb: 'Our snow model across the whole of Europe', ...airless(runState(now, at, null, { okH: 18, badH: 34 }), eu[0]), at: iso(at), atLabel: 'Newest run' });
      }
    }
    {
      const at = Date.parse(long.json?.updated);
      let j;
      if (!long.ok) j = long.code === 503 ? { state: DEG, text: 'The outlook is being made' } : unreachable('The long-range outlook');
      else {
        const state = byAge(now - at, 9 * H, 36 * H);
        j = { state, text: state === OK ? 'Up to date' : `Last made ${span(now - at)} ago` };
        if (state === OK && !long.json.seasonal) j = { state: DEG, text: 'The month and season outlook is missing' };
      }
      mwuk.push({ id: 'longrange', name: 'MWUK Long Range', blurb: 'Next month and next season, in honest chances', ...j, at: iso(at), atLabel: 'Last made' });
    }
    /* made twice a day, at 12:00 and 21:30, the confidence index right after the patterns */
    for (const [r, id, name, blurb] of [
      [patterns, 'patterns', 'Weather Patterns', 'The ways each of the next two weeks could go'],
      [confidence, 'confidence', 'Forecast Confidence', 'How well all the models agree, day by day'],
    ]) {
      const at = Date.parse(r.json?.issue?.issued);
      let j;
      if (!r.ok) j = unreachable(name);
      else if (!r.json?.issue) j = { state: DEG, text: 'The first one is being made' };
      else {
        const state = byAge(now - at, 18 * H, 42 * H);
        j = { state, text: state === OK ? 'Up to date' : `Last issued ${span(now - at)} ago` };
        if (state === OK && r.json?.meta?.status?.lastError) j = { state: DEG, text: 'The last update did not finish' };
      }
      mwuk.push({ id, name, blurb, ...j, at: iso(at), atLabel: 'Last issued', next: j.state === OK ? r.json?.meta?.next || null : null });
    }
    if (!snow.ok || !snow.json?.wait?.over) {                    // made again with every ensemble's new run, several times in six hours, for as long as the event lasts
      const at = Date.parse(snow.json?.watch?.updated);
      let j;
      if (!snow.ok) j = unreachable('Snow Watch');
      else if (!Number.isFinite(at)) j = { state: DEG, text: 'The first one is being made' };
      else { const state = snow.json.wait?.next?.length === 0 ? OK : byAge(now - at, 9 * H, 24 * H); j = { state, text: state === OK ? 'Up to date' : `Last made ${span(now - at)} ago` }; }
      mwuk.push({ id: 'snowwatch', name: 'Snow Watch', blurb: 'The chance of snow on the days it watches, from every ensemble', ...j, at: iso(at), atLabel: 'Last made', next: null });
    }
    {
      let j; let at = NaN;
      if (!aiw.ok) j = unreachable('AI Lightning Warnings');
      else {
        const s = aiw.json, last = s.engine?.lastCycleAt;
        at = last == null ? NaN : Number(last);
        const age = now - (at > 0 ? at : started);          // no check yet: counted from the restart, whose first one follows within two minutes
        if (s.paused) j = { state: DEG, text: 'Paused for now' };
        else if (age > 30 * MIN) j = { state: OUT, text: 'Not checking for storms' };
        else if (age > 5 * MIN || s.engine?.ok === false) j = { state: DEG, text: 'Checking for storms more slowly than usual' };
        else if (Object.values(s.feeds || {}).some((f) => f.status !== 'live')) j = { state: DEG, text: 'Waiting for live lightning' };
        else j = { state: OK, text: 'Watching for storms' };
      }
      mwuk.push({ id: 'aiw', name: 'AI Lightning Warnings', blurb: 'Automatic warnings for the lightning that is happening now', ...j, at: iso(at), atLabel: 'Last check' });
    }

    /* ── the TCM thunderstorm models ── */
    const tcm = [];
    const nova = (product, id, name, blurb, okH, badH) => {
      const h = novaHealth ? novaHealth(product) : null;
      if (!h) return null;
      const at = Date.parse(h.init_utc);
      if (product !== 'main' && !Number.isFinite(at)) return null;           // never published here: not offered
      const state = byAge(now - at, okH * H, badH * H);
      let text = state === OK ? 'Up to date' : Number.isFinite(at) ? `No new run for ${span(now - at)}` : 'No forecast is available';
      let st = state;
      if (st === OK && h.sync?.error) { st = DEG; text = 'New runs are not arriving at the moment'; }
      return { id, name, blurb, state: st, text, at: iso(at), atLabel: 'Newest run' };
    };
    const main = await safe(() => nova('main', 'nova', 'TCM NOVA', 'Thunderstorm outlooks from seven models, four times a day', 13, 25));
    if (main) tcm.push(main);
    const europe = await safe(() => nova('europe', 'nova-europe', 'TCM NOVA Europe', 'Thunderstorm outlooks for Europe and North Africa, four times a day', 14, 26));
    if (europe) tcm.push(europe);
    const hours = await safe(() => nova('mainh', 'nova-hours', 'TCM NOVA hour by hour', 'The chance of storms for every half hour and hour ahead, made again every hour', 3, 8));
    if (hours) tcm.push(hours);
    const hoursEu = await safe(() => nova('europeh', 'nova-hours-europe', 'TCM NOVA Europe hour by hour', 'The same for Europe and North Africa, every hour', 3, 8));
    if (hoursEu) tcm.push(hoursEu);
    const hyper = await safe(() => nova('hyper', 'nova-hyper', 'TCM NOVA Hyper-Short', 'Rain and storms for the next 24 hours, made again every 15 minutes', 2, 6));
    if (hyper) tcm.push(hyper);
    const night = await safe(() => {
      const n = nightlyHealth ? nightlyHealth() : null, at = Date.parse(n?.made);
      if (!n || !Number.isFinite(at)) return null;                           // no night made here yet: not offered
      const state = byAge(now - at, 28 * H, 76 * H);
      return { id: 'nova-nightly', name: 'TCM NOVA nightly calibration', blurb: 'Every night the storm models learn from the day before', state,
        text: state === OK ? 'Up to date' : `No calibration for ${span(now - at)}`, at: iso(at), atLabel: 'Last calibration' };
    });
    if (night) tcm.push(night);
    {
      const at = Date.parse(v3.json?.run);
      let j;
      if (!v3.ok) j = unreachable('TCM V3');
      else {
        const state = byAge(now - at, 17 * H, 30 * H);
        j = { state, text: state === OK ? 'Up to date' : Number.isFinite(at) ? `No new run for ${span(now - at)}` : 'No forecast is available' };
        if (state === OK && v3.json.error) j = { state: DEG, text: 'New runs are not arriving at the moment' };
      }
      tcm.push({ id: 'tcm-v3', name: 'TCM V3', blurb: 'Our earlier thunderstorm outlook, twice a day', ...j, at: iso(at), atLabel: 'Newest run' });
    }

    /* ── live data ── */
    const liveItems = [];
    {
      const f = lsum.ok ? lsum.json?.feeds || {} : null;
      const mo = f?.metoffice, bz = f?.blitzortung;
      let j;
      if (!f || !mo) j = unreachable('The lightning map');
      else if (mo.status === 'live') j = { state: OK, text: 'Live' };
      else if (mo.status === 'starting' && now - started < 5 * MIN) j = { state: DEG, text: 'Starting up' };
      else j = { state: byAge(now - Number(mo.lastOkAt), 5 * MIN, 30 * MIN) === OUT ? OUT : DEG, text: 'Not live: the Met Office feed is not answering' };
      liveItems.push({ id: 'lightning-uk', name: 'Lightning: UK and Ireland', blurb: 'Met Office strikes, within a minute or two', ...j, at: iso(Number(mo?.feedUpdatedAt || mo?.lastOkAt)), atLabel: 'Feed updated' });
      let k;
      if (!f || !bz) k = unreachable('The lightning map');
      else if (bz.status === 'live' && !(bz.lastStrikeAgeMs > 10 * MIN)) k = { state: OK, text: 'Live' };
      else if (bz.sockets > 0) k = { state: DEG, text: 'Connected, but strikes are arriving late' };
      else k = { state: OUT, text: 'Not live: not connected to the network' };
      liveItems.push({ id: 'lightning-world', name: 'Lightning: Europe and the world', blurb: 'The Blitzortung community network', ...k, at: Number.isFinite(bz?.lastStrikeAgeMs) ? iso(now - bz.lastStrikeAgeMs) : null, atLabel: 'Last strike' });
    }
    const liveProduct = (id, key, name, blurb, feed) => {
      if (!live.ok) return { id, name, blurb, ...unreachable(name) };
      /* the rule the maps themselves go by when they say that they are down (src/lib/liveHealth.js) */
      const { state: is, at } = feedHealth(feed, live.json?.products?.[key]?.times?.at(-1), now), state = { ok: OK, late: DEG, down: OUT }[is];
      const text = state === OK ? 'Live' : at == null ? 'No pictures at the moment' : state === OUT ? (feed === 'now' ? `No new data since ${sinceWords(at, now)}` : `${FEEDS[feed].from} has sent nothing since ${sinceWords(at, now)}`) : `The newest picture is ${span(now - at)} old`;
      return { id, name, blurb, state, text, at: iso(at), atLabel: 'Newest picture' };
    };
    liveItems.push(liveProduct('radar', 'radar', 'Rain radar', 'The Met Office 1 km radar, every 15 minutes', 'radar'));
    liveItems.push(liveProduct('satellite', 'sat_ir', 'Satellite', 'Meteosat pictures, every 10 minutes', 'sat'));
    const conditions = liveProduct('conditions', 'now_t2', 'Live conditions map', 'Temperature, wind and weather right now', 'now');
    liveItems.push(live.ok && withoutRadar(live.json?.products, now) ? { ...conditions, state: DEG, text: 'Live, but with the rain from the forecast while the radar is down' } : conditions);
    {
      const at = Date.parse(db ? await safe(() => db.list('CachedWarnings')[0]?.fetched_at, null) : null);
      const state = db ? byAge(now - at, 100 * MIN, 6 * H) : OUT;
      liveItems.push({ id: 'warnings', name: 'Met Office warnings', blurb: 'Checked with the Met Office every 10 minutes', state, text: state === OK ? 'Up to date' : Number.isFinite(at) ? `Last checked ${span(now - at)} ago` : 'Not checked yet', at: iso(at), atLabel: 'Last checked' });
    }
    {
      let j; let at = NaN;
      const t = place.json?.forecast?.times;
      if (!place.ok || !Array.isArray(t) || !t.length) j = unreachable('Location Weather');
      else {
        at = Number(t[0]);
        if (!(Number(t[t.length - 1]) > now + 6 * H)) j = { state: DEG, text: 'The forecast is running out: waiting for a new run' };
        else if (place.ms > 8000) j = { state: DEG, text: 'Slow to answer at the moment' };
        else j = { state: OK, text: 'Answering normally' };
      }
      liveItems.push({ id: 'location', name: 'Location Weather', blurb: 'The forecast for your place, hour by hour', ...j, at: null, atLabel: null });
    }
    {
      let j;
      const w = workers.json?.workers;
      const gen = Date.parse(cat.json?.generated);
      if (!cat.ok) j = unreachable('Model Data');
      else if (workers.ok && Array.isArray(w) && w.length && !w.some((x) => x.ready)) j = { state: OUT, text: 'Maps cannot be drawn at the moment' };
      else if (byAge(now - gen, 20 * MIN, 24 * H) !== OK) j = { state: DEG, text: 'Not checking for new runs as often as it should' };
      else if (Number(workers.json?.queued) > 60) j = { state: DEG, text: 'Busy: new maps are taking longer than usual' };
      else if (cat.ms > 6000) j = { state: DEG, text: 'Slow to answer at the moment' };
      else j = { state: OK, text: 'Drawing maps normally' };
      liveItems.push({ id: 'modeldata', name: 'Model Data maps', blurb: 'The page that draws every model\'s maps', ...j, at: iso(gen), atLabel: 'Last looked for new runs' });
    }

    /* ── the other models on the Model Data page ── */
    const weather = cat.ok
      ? models.filter((m) => !SKIP.has(m.id) && !OWN[m.id]).map((m) => modelItem(m.id, m.label || m.id))
      : [{ id: 'model-all', name: 'Weather models', ...unreachable('Model Data') }];

    /* ── services ── */
    const services = [];
    services.push({
      id: 'site', name: 'Website', blurb: 'myweatheruk.com and the app',
      ...(lag > 4000 ? { state: DEG, text: 'Slow to answer in the last minute' } : { state: OK, text: 'Answering normally' }),
      at: iso(started), atLabel: 'Running since',
    });
    {
      const dbOk = db ? await safe(() => { db.resolveSession('status-check'); return true; }, false) : false;
      const j = !dbOk ? { state: OUT, text: 'Accounts cannot be read at the moment' } : !providers.ok ? unreachable('Signing in') : { state: OK, text: 'Working normally' };
      services.push({ id: 'login', name: 'Log in and accounts', blurb: 'Signing in, signing up and your settings', ...j });
      services.push({ id: 'google', name: 'Sign in with Google', blurb: 'One tap with your Google account', ...(providers.ok && providers.json.google ? { state: OK, text: 'Working normally' } : { state: OUT, text: 'Not available at the moment' }) });
    }
    services.push({ id: 'email', name: 'Email', blurb: 'Sign-up codes and password resets', ...(env.SMTP_HOST ? { state: OK, text: 'Ready to send' } : { state: OUT, text: 'Emails cannot be sent at the moment' }) });
    if (notify !== undefined) {
      services.push({ id: 'notify', name: 'Notifications', blurb: 'Rain, lightning and warnings sent to your phone and computer', ...(notify ? { state: OK, text: 'Ready to send' } : { state: OUT, text: 'Switched off at the moment' }) });
    }

    return [
      { id: 'mwuk', title: 'MWUK models', blurb: 'MyWeatherUK\'s own forecasts', items: mwuk },
      { id: 'tcm', title: 'TCM models', blurb: 'Our thunderstorm models', items: tcm },
      { id: 'live', title: 'Live', blurb: 'What is happening now', items: liveItems },
      { id: 'models', title: 'Weather models', blurb: 'The models on the Model Data page', items: weather },
      { id: 'services', title: 'Services', blurb: 'The site itself', items: services },
    ];
  }

  /* ── the record of each day ── */
  const file = path.join(dir, 'history.json');
  let hist = {};
  try { hist = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { hist = {}; }
  let savedAt = 0, dirty = false;
  function save(force = false) {
    if (!dirty || (!force && Date.now() - savedAt < 5 * MIN)) return;
    try {
      fs.mkdirSync(dir, { recursive: true });
      const body = JSON.stringify(hist);
      try { fs.writeFileSync(file + '.tmp', body); fs.renameSync(file + '.tmp', file); }
      catch { fs.writeFileSync(file, body); }                       // a folder that will not rename: write in place
      savedAt = Date.now(); dirty = false;
    } catch (e) { console.warn(`[status] could not save the record: ${e.message}`); }
  }

  let snap = null, working = null;
  async function tick() {
    if (working) return working;
    working = (async () => {
      const now = Date.now();
      lag = lagMax; lagMax = 0;
      const groups = await collect(now);
      const flat = groups.flatMap((g) => g.items.map((it) => ({ ...it, group: g.id })));
      const events = (hist.events || []).length;
      record(hist, flat, now);
      dirty = true;
      save((hist.events || []).length !== events);
      const days = lastDays(now);
      const count = { [OK]: 0, [DEG]: 0, [OUT]: 0 };
      for (const it of flat) count[it.state] += 1;
      snap = {
        now, since: hist.since, days,
        overall: { state: worst(flat.map((it) => it.state)), operational: count[OK], degraded: count[DEG], outage: count[OUT], total: flat.length },
        groups: groups.map((g) => ({
          ...g,
          state: worst(g.items.map((it) => it.state)),
          items: g.items.map((it) => ({ ...it, days: days.map((d) => hist.days?.[d]?.[it.id] || null) })),
        })),
        events: (hist.events || []).slice(-40).reverse(),
      };
      return snap;
    })().catch((e) => { console.warn(`[status] check failed: ${e.message}`); return snap; }).finally(() => { working = null; });
    return working;
  }

  if (timers) {
    setTimeout(() => { tick(); }, 20e3).unref();                    // once the rest of the site has started
    setInterval(() => { tick(); }, MIN).unref();
  }

  app.get('/api/status', async (req, res) => {
    res.set('Cache-Control', 'no-cache');
    if (!snap || Date.now() - snap.now > 3 * MIN) await tick();     // the first visitor after a start, or a stalled timer
    if (!snap) return res.status(503).json({ error: 'The status check is starting. Try again in a moment.' });
    return res.json(snap);
  });

  return { tick, collect, get snapshot() { return snap; } };
}
