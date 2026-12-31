import test from 'node:test';
import assert from 'node:assert/strict';
import { WATCHED, anyThere, createWatch, lagOf, lags, nextLook } from './runWatch.js';
import { aheadLayers, comingRun, defaultRun, enoughMore, hasLayer, shortRun } from './modelData.js';

const MIN = 60e3, H = 3600e3, DAY = '2026-12-29';
const at = (d, h, m = 0, s = 0) => Date.UTC(2026, 11, d, h, m, s);
const iso = (d, h) => `2026-12-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00+00:00`;
/* ECMWF's runs of 26 to 29 December as they were first listed: 7 h 34 min after 00 and 12 UTC, 6 h 27 min after 06 and 18 UTC, found a few minutes later */
const seen = Object.fromEntries([26, 27, 28, 29].flatMap((d) => [0, 6, 12, 18].filter((h) => d < 29 || h < 12)
  .map((h, i) => [iso(d, h), at(d, h) + (h % 12 ? 6 * H + 27 * MIN : 7 * H + 34 * MIN) + (1 + ((d + i) % 3)) * MIN])));
const steps = (n, every = 3) => Array.from({ length: n }, (_, i) => i * every);
const whole = (r) => ({ run: r, to: 360 });
const run = (d, h, s, more) => ({ run: iso(d, h), steps: s, ...more });

test('a run is due as long after its time as the runs of the same hour were', () => {
  const noon = lagOf(seen, `${DAY}T12:00:00Z`), evening = lagOf(seen, `${DAY}T18:00:00Z`);
  assert.ok(noon.usual > 7.5 * H && noon.usual < 7.7 * H, `${noon.usual / H} h`);
  assert.ok(evening.usual > 6.4 * H && evening.usual < 6.6 * H, `${evening.usual / H} h`);
  assert.ok(noon.first <= noon.usual && noon.of >= 2);
  assert.equal(lagOf({ [iso(28, 12)]: at(28, 19, 35) }, `${DAY}T12:00:00Z`), null, 'one run says too little');
});
test('runs that came in a batch, or whose moment is not known, say nothing', () => {
  const batch = at(29, 9);
  assert.equal(lags({ [iso(28, 0)]: batch, [iso(28, 6)]: batch, [iso(28, 12)]: 0 }).length, 0);
  assert.equal(lags({ [iso(28, 0)]: batch, [iso(28, 6)]: batch, [iso(28, 12)]: at(28, 19, 35) }).length, 1);
});
test('it looks every few seconds about the time a run comes, and seldom long before or after', () => {
  const first = at(29, 19, 34), due = at(29, 19, 35);
  assert.equal(nextLook({ now: at(29, 18, 50), first, due }), 30 * MIN);
  assert.equal(nextLook({ now: at(29, 19, 20), first, due }), 8 * MIN);
  assert.equal(nextLook({ now: at(29, 19, 28), first, due }), 10e3);
  assert.equal(nextLook({ now: at(29, 19, 34, 30), first, due }), 10e3);
  assert.equal(nextLook({ now: at(29, 19, 50), first, due, keen: 20e3 }), 20e3);
  assert.equal(nextLook({ now: at(29, 20, 30), first, due }), MIN);
  assert.equal(nextLook({ now: at(29, 23, 0), first, due }), 3 * MIN);
  const once = at(29, 17, 0);
  assert.equal(nextLook({ now: at(29, 17, 30), first: once, due }), MIN, 'it has once come two and a half hours sooner');
  assert.equal(nextLook({ now: at(29, 19, 9, 30), first: once, due }), 30e3);
  assert.equal(nextLook({ now: at(29, 19, 10), first: once, due }), 10e3);
});
test("the files asked for: the last step of ECMWF's runs, the first of GFS's", () => {
  const noon = at(29, 12), six = at(29, 6);
  assert.deepEqual(WATCHED.ifs.ask(noon), ['https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com/20261229/12z/ifs/0p25/oper/20261229120000-360h-oper-fc.index',
    'https://storage.googleapis.com/ecmwf-open-data/20261229/12z/ifs/0p25/oper/20261229120000-360h-oper-fc.index']);
  assert.ok(WATCHED.ifs.ask(six)[0].endsWith('/20261229/06z/ifs/0p25/oper/20261229060000-144h-oper-fc.index'));
  assert.ok(WATCHED.aifs.ask(six)[0].endsWith('/20261229/06z/aifs-single/0p25/oper/20261229060000-360h-oper-fc.index'));
  assert.deepEqual(WATCHED.ecmwf_ens.ask(noon), ['https://storage.googleapis.com/ecmwf-open-data/20261229/12z/ifs/0p25/enfo/20261229120000-360h-enfo-ef.grib2'], 'the data, where it can be had');
  assert.deepEqual(WATCHED.aifs_ens.ask(noon), ['https://storage.googleapis.com/ecmwf-open-data/20261229/12z/aifs-ens/0p25/enfo/20261229120000-360h-enfo-pf.grib2']);
  assert.ok(WATCHED.gfs.ask(noon)[0].endsWith('/gfs.20261229/12/atmos/gfs.t12z.pgrb2.0p25.f000.idx'));
  assert.deepEqual(WATCHED.ukv.ask(Date.parse('2026-12-29T16:00:00Z')), ['https://met-office-atmospheric-model-data.s3.eu-west-2.amazonaws.com/uk-deterministic-2km/20261229T1600Z/20261230T0400Z-PT0012H00M-temperature_at_screen_level.nc'],
    'named after the time it is for');
  assert.ok(WATCHED.mo_global.ask(noon)[0].endsWith('/global-deterministic-10km/20261229T1200Z/20261229T1200Z-PT0000H00M-temperature_at_screen_level.nc'));
});
test("the files asked for: the first and the last of ICON-EU's, ARPEGE's, AROME's, GDPS's, GEFS's and the AI GFS's runs", () => {
  const noon = at(29, 12), three = at(29, 3), DWD = 'https://opendata.dwd.de/weather/nwp/v1/m', MF = 'https://meteofrance-pnt.s3.rbx.io.cloud.ovh.net/pnt/2026-12-29T12:00:00Z', NOAA = 'https://noaa-gefs-pds.s3.amazonaws.com/gefs.20261229/12/atmos';
  for (const [id, run, address] of [
    ['icon_europe', noon, `${DWD}/icon-eu/p/T_2M/r/2026-12-29T12%3A00/s/PT003H00M.grib2`],
    ['icon_europe_end', noon, `${DWD}/icon-eu/p/T_2M/r/2026-12-29T12%3A00/s/PT120H00M.grib2`],
    ['icon_europe_end', three, `${DWD}/icon-eu/p/T_2M/r/2026-12-29T03%3A00/s/PT051H00M.grib2`],
    ['icon_eps', noon, `${DWD}/icon-eu-eps/p/PMSL/r/2026-12-29T12%3A00/e/40/s/PT000H00M.grib2`],
    ['icon_eps_end', noon, `${DWD}/icon-eu-eps/p/PMSL/r/2026-12-29T12%3A00/e/40/s/PT120H00M.grib2`],
    ['arpege', noon, `${MF}/arpege/01/SP2/arpege__01__SP2__000H012H__2026-12-29T12:00:00Z.grib2`],
    ['arpege_end', noon, `${MF}/arpege/01/SP2/arpege__01__SP2__097H102H__2026-12-29T12:00:00Z.grib2`],
    ['arome', noon, `${MF}/arome/0025/SP3/arome__0025__SP3__07H12H__2026-12-29T12:00:00Z.grib2`],
    ['arome_end', noon, `${MF}/arome/0025/SP3/arome__0025__SP3__49H51H__2026-12-29T12:00:00Z.grib2`],
    ['ifs9', noon, 'https://openmeteo.s3.us-west-2.amazonaws.com/data_spatial/ecmwf_ifs/2026/12/29/1200Z/2026-12-29T1200.om'],
    ['ifs9_end', noon, 'https://openmeteo.s3.us-west-2.amazonaws.com/data_spatial/ecmwf_ifs/2026/12/29/1200Z/2027-01-13T1200.om'],
    ['gdps', noon, 'https://dd.weather.gc.ca/20261229/WXO-DD/model_gdps/15km/12/000/20261229T12Z_MSC_GDPS_AirTemp_AGL-2m_LatLon0.15_PT000H.grib2'],
    ['gdps_end', noon, 'https://dd.weather.gc.ca/20261229/WXO-DD/model_gdps/15km/12/240/20261229T12Z_MSC_GDPS_AirTemp_AGL-2m_LatLon0.15_PT240H.grib2'],
    ['gefs', noon, `${NOAA}/pgrb2sp25/gep30.t12z.pgrb2s.0p25.f000.idx`],                     // the last of its members
    ['gefs_end', noon, `${NOAA}/pgrb2ap5/gep30.t12z.pgrb2a.0p50.f384.idx`],
    ['gefs_mean', noon, `${NOAA}/pgrb2ap5/geavg.t12z.pgrb2a.0p50.f000.idx`],
    ['gefs_mean_end', noon, `${NOAA}/pgrb2ap5/geavg.t12z.pgrb2a.0p50.f384.idx`],
    ['aigfs', noon, 'https://nomads.ncep.noaa.gov/pub/data/nccf/com/aigfs/v1.1/aigfs.20261229/12/model/atmos/grib2/aigfs.t12z.sfc.f000.grib2.idx'],
    ['aigfs_end', noon, 'https://nomads.ncep.noaa.gov/pub/data/nccf/com/aigfs/v1.1/aigfs.20261229/12/model/atmos/grib2/aigfs.t12z.sfc.f384.grib2.idx'],
  ]) assert.deepEqual(WATCHED[id].ask(run), [address], id);
});

/* ── every source at once: one that is down, runs listed in part, a whole day, and runs that never come ── */
const host = (u) => new URL(u).host, HOSTS = [...new Set(Object.values(WATCHED).flatMap((w) => w.ask(at(29, 12)).map(host)))];
test('a server that is down holds nobody up but itself, and each is asked one thing at a time', async () => {
  assert.equal(HOSTS.length, 10);
  for (const down of HOSTS) {
    const busy = {}, most = {}, stuck = [], said = {};
    const get = (u) => new Promise((yes, no) => {
      const h = host(u), end = (f, x) => () => { busy[h] -= 1; f(x); };
      busy[h] = (busy[h] || 0) + 1;
      most[h] = Math.max(most[h] || 0, busy[h]);
      if (h === down) stuck.push(end(no, new Error('no answer')));
      else setTimeout(end(yes, { ok: true, status: 200 }), 2);
    });
    const all = Object.entries(WATCHED).map(([id, w]) => { const urls = w.ask(at(29, 12)); return [id, urls, anyThere(urls, { fetch: get }).then((yes) => { said[id] = yes; })]; });
    const others = all.filter(([, urls]) => urls.some((u) => host(u) !== down)), its = all.filter(([, urls]) => urls.every((u) => host(u) === down));
    await Promise.all(others.map(([, , done]) => done));
    for (const [id] of others) assert.equal(said[id], true, `${id} while ${down} is down`);
    for (const [id] of its) assert.equal(said[id], undefined, `${id} is still waiting for ${down}`);
    while (Object.values(busy).some(Boolean)) { stuck.shift()?.(); await new Promise((r) => { setTimeout(r, 1); }); }     // it gives up, one question after another
    for (const [id] of its) assert.equal(said[id], false, `${id} asks again later`);
    assert.deepEqual(Object.keys(most).sort(), [...HOSTS].sort());
    assert.ok(Object.values(most).every((n) => n === 1), JSON.stringify(most));
  }
});
/* each source's runs as they came on 28 and 29 December: minutes after their time until the first files asked for, and until the last */
const CAME = { ifs: [454], aifs: [325], ecmwf_ens: [503], aifs_ens: [450], ukv: [196, (h) => (h % 12 === 3 ? 256 : 226)], mo_global: [330], gfs: [211], icon_europe: [161, (h) => (h % 6 ? 172 : 191)], icon_eps: [164, () => 191],
  arpege: [161, () => 197], arome: [206, () => 256], gdps: [238, () => 304], ifs9: [325, (h) => (h % 12 ? 356 : 378)], gefs: [230, () => 392], gefs_mean: [230, () => 392], aigfs: [215, () => 252] };
const kin = (id) => id.replace(/_(end|long)$/, ''), cameAt = (id, run) => run + CAME[kin(id)][kin(id) === id ? 0 : 1]?.call?.(null, new Date(run).getUTCHours()) * MIN || run + CAME[kin(id)][0] * MIN;
/** The watch with a clock of its own, from the 28th at 00 UTC on: what it asks, and when each run is listed (`never`: the one that does not come). The catalogue takes a dozen seconds, and lists what is out and old enough. */
async function days(watched, { hours = 48, never = null } = {}) {
  const from = at(28, 0), out = (id, run) => (run === never ? Infinity : cameAt(id, run)), asked = [], got = {};
  const mine = Object.fromEntries(Object.entries(watched).map(([id, w]) => [id, { ...w, ask: (run) => [[id, run]] }])), models = [...new Set(Object.values(watched).map((w) => w.lists[0]))];
  let now = from;
  const ids = (model) => Object.keys(watched).filter((id) => watched[id].lists[0] === model), hour = (run) => new Date(run).getUTCHours();
  const every = (model) => Math.min(...ids(model).map((id) => watched[id].every)), listed = {}, seen = {};
  const list = (model, t) => {                                              // the runs of the last day and a half, as far as they are out
    listed[model] = [];
    for (let run = at(28, 0) - 72 * H; run <= t; run += every(model)) {
      const there = ids(model).filter((id) => (run - at(28, 0)) % watched[id].every === 0 && out(id, run) + (watched[id].ripe || 0) - 5e3 <= t), to = Math.max(-1, ...there.map((id) => (watched[id].to || (() => 0))(hour(run))));
      for (const id of there) got[`${id}/${run}`] ??= t;
      if (to < 0) continue;
      listed[model].unshift({ run: new Date(run).toISOString(), to });
      (seen[model] ||= {})[new Date(run).toISOString()] ??= run < from - 12 * H ? Math.min(...there.map((id) => out(id, run))) + 2 * MIN : t;
    }
  };
  models.forEach((m) => list(m, from));
  const w = createWatch({ watched: mine, now: () => now, runsOf: (m) => listed[m] || [], seenOf: (m) => seen[m] || {}, here: ([m]) => list(m, now + 12e3),
    there: async ([[id, run]]) => { asked.push({ id, run, at: now }); return out(id, run) <= now; } });
  const next = Object.keys(watched).map((id, i) => [from + 20e3 + 1500 * i, id]);
  while (next.length) {
    next.sort((a, b) => a[0] - b[0]);
    const [t, id] = next.shift();
    if (t > from + hours * H) break;
    now = t;
    const wait = await w.look(id);
    assert.ok(wait >= 1000, `${id} waits ${wait} ms`);
    next.push([now + wait, id]);
  }
  return { asked, out, got };
}
test('two days of all of them: each run listed within seconds of being out, nothing asked before its time, and few questions', async () => {
  const { asked, out, got } = await days(WATCHED);
  for (const [id, { every, keen = 10e3, ripe = 0 }] of Object.entries(WATCHED)) {
    for (let run = at(29, 0); out(id, run) + ripe + MIN < at(30, 0); run += every) {
      const late = got[`${id}/${run}`] - out(id, run) - ripe, mine = asked.filter((x) => x.id === id && x.run === run);
      assert.ok(late <= keen + 13e3, `${id} ${iso(new Date(run).getUTCDate(), new Date(run).getUTCHours()).slice(8, 13)}: listed ${late / 1000} s after it could be`);
      assert.ok(!mine.length || mine[0].at >= out(id, run) - (kin(id) === id ? 8 : 18) * MIN, `${id} is first asked for ${(out(id, run) - mine[0]?.at) / MIN} minutes before it is out`);
      assert.ok(mine.length <= 60, `${id}: ${mine.length} questions`);
    }
  }
  const perDay = asked.filter((x) => x.at >= at(29, 0)).length;
  assert.ok(perDay < 4500, `${perDay} questions a day, of nine servers`);
});
test('a run that never comes is given up when the next one is due, whatever the model', async () => {
  for (const [id, w] of Object.entries(WATCHED)) {
    const { every, keen = 10e3, ripe = 0 } = w, never = at(28, 12), after = never + every, { asked, out, got } = await days({ [id]: w, ...(kin(id) !== id && { [kin(id)]: WATCHED[kin(id)] }) }, { never });
    const mine = asked.filter((x) => x.id === id && x.run === never);
    assert.equal(got[`${id}/${never}`], undefined);
    assert.ok(mine.length > 30 && mine.length < 500, `${id}: ${mine.length} questions`);
    assert.ok(mine.at(-1).at < out(id, after), `${id}: not asked for any more when the next is due`);
    assert.ok(got[`${id}/${after}`] - out(id, after) - ripe <= keen + 13e3, `${id}: and the next is listed on time, ${(got[`${id}/${after}`] - out(id, after)) / 1000} s after it is out`);
  }
});
test('a run that is listed in part is not taken for whole, whatever the model', () => {
  const noon = at(29, 12);
  for (const [id, { lists: [m], every, to = () => 0 }] of Object.entries(WATCHED)) {
    const history = Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [new Date(noon - n * every).toISOString(), noon - n * every + 3 * H + n * 1000])), last = to(12);
    const waited = (far) => createWatch({ runsOf: (x) => (x === m ? [{ run: new Date(noon).toISOString(), to: far }, { run: new Date(noon - every).toISOString(), to: 999 }] : []), seenOf: () => history, now: () => noon + 3.2 * H, here() {}, there: async () => false }).waited(id).run;
    for (const far of new Set([-1, 0, Math.floor(last / 2), last - 1])) if (far < last) assert.equal(waited(far), noon, `${id} to T+${far} of ${last}`);
    assert.equal(waited(last), noon + every, `${id}, whole`);
  }
});
test("DWD's files are taken in when they are two minutes old: said once, then", async () => {
  let now = at(29, 14, 41);
  const told = [], history = Object.fromEntries([1, 2, 3, 4].map((n) => [new Date(at(29, 12) - n * 3 * H).toISOString(), at(29, 12) - n * 3 * H + 162 * MIN + n * 1000]));
  const w = createWatch({ runsOf: () => [{ run: iso(29, 9), to: 51 }], seenOf: () => history, now: () => now, here: (m, r, to) => told.push([m, r, to, now]), there: async () => now >= at(29, 14, 41) });
  assert.equal(await w.look('icon_europe'), 125e3);
  assert.equal(told.length, 0);
  now += 125e3;
  assert.equal(await w.look('icon_europe'), MIN);
  assert.deepEqual(told, [[['icon_europe', 'icon'], at(29, 12), 3, at(29, 14, 43, 5)]]);
});
test('one of the places is enough, and one that says "too often" is left alone for a minute', async () => {
  const asked = [], say = { 'a.test': 503, 'b.test': 200 };
  const get = async (u, o) => { const { host } = new URL(u); asked.push([host, o.method]); return { status: say[host], ok: say[host] === 200 }; };
  let t = 1000;
  const look = () => anyThere(['https://a.test/x', 'https://b.test/x'], { fetch: get, now: () => t });
  assert.equal(await look(), true);
  assert.deepEqual(asked, [['a.test', 'HEAD'], ['b.test', 'HEAD']], 'a question without any data');
  t += 30e3;
  await look();
  assert.deepEqual(asked.slice(2), [['b.test', 'HEAD']]);
  t += 40e3;
  await look();
  assert.equal(asked.length, 5);
  assert.equal(await anyThere(['https://c.test/x'], { fetch: async () => { throw new Error('no network'); }, now: () => t }), false);
});
test('the watch waits for the next run, says it is out once, and goes on to the one after it', async () => {
  let now = at(29, 19, 0), runs = Object.keys(seen).map((r) => whole(r)), out = false;
  const told = [], asked = [];
  const w = createWatch({ watched: { ifs: WATCHED.ifs }, runsOf: () => runs, seenOf: () => seen, now: () => now, here: (m, r) => told.push([m, r]),
    there: async (urls) => { asked.push(urls); return out; } });
  assert.equal(w.waited('ifs').run, at(29, 12));
  assert.ok(await w.look('ifs') > 20 * MIN);
  assert.equal(asked.length, 0, 'nothing is asked long before it is due');
  now = at(29, 19, 33);
  assert.equal(await w.look('ifs'), 10e3);
  assert.equal(asked.length, 1);
  out = true;
  now = at(29, 19, 34, 40);
  assert.equal(await w.look('ifs'), MIN);
  assert.deepEqual(told, [[['ifs'], at(29, 12)]]);
  now += 10e3;
  await w.look('ifs');
  assert.equal(told.length, 1, 'not again while the catalogue is at it');
  now += 60e3;
  await w.look('ifs');
  assert.equal(told.length, 2, 'but again when it still has not got it a minute later');
  runs = [{ run: iso(29, 12), to: 27 }, ...runs];
  assert.equal(w.waited('ifs').run, at(29, 12), 'a round of all models had some of it, in the middle of its release');
  now += 60e3;
  await w.look('ifs');
  assert.equal(told.length, 2, 'twice was no use: two minutes this time, then four');
  now += 60e3;
  await w.look('ifs');
  assert.equal(told.length, 3, 'and it is taken in whole');
  runs[0].to = 360;
  assert.equal(w.waited('ifs').run, at(29, 18));
  assert.equal(await createWatch({ watched: { ifs: WATCHED.ifs }, runsOf: () => [], seenOf: () => ({}), here() {}, there: async () => true }).look('ifs'), 5 * MIN);
});

test("the UKV's: every hour's first twelve, the last part of the longer runs, and one that never came is not waited for once the next is due", () => {
  const hourly = Object.fromEntries(Array.from({ length: 26 }, (_, i) => [new Date(at(28, 14 + i)).toISOString(), at(28, 14 + i, 197) + i]));
  let now = at(29, 19, 10), runs = [{ run: iso(29, 15), to: 54 }, { run: iso(29, 14), to: 12 }, { run: iso(29, 13), to: 12 }, { run: iso(29, 12), to: 54 }, { run: iso(29, 3), to: 120 }];
  const w = createWatch({ runsOf: (m) => (m === 'ukv' ? runs : []), seenOf: () => hourly, now: () => now, here() {}, there: async () => false });
  assert.equal(w.waited('ukv').run, at(29, 16));
  assert.equal(w.waited('ukv_long').run, at(29, 15), 'to T+120, which is not here yet');
  assert.ok(Math.abs(w.waited('ukv_long').due - at(29, 15, 256)) < MIN && Math.abs(w.waited('ukv').due - at(29, 16, 197)) < MIN);
  runs[0].to = 120;
  assert.equal(w.waited('ukv_long').run, at(29, 18));
  assert.ok(Math.abs(w.waited('ukv_long').due - at(29, 18, 226)) < MIN);
  assert.ok(WATCHED.ukv_long.ask(at(29, 15))[0].endsWith('/20261229T1500Z/20270103T1500Z-PT0120H00M-temperature_at_screen_level.nc'));
  assert.ok(WATCHED.ukv_long.ask(at(29, 18))[0].endsWith('/20261229T1800Z/20270101T0000Z-PT0054H00M-temperature_at_screen_level.nc'));
  now = at(29, 21, 30);
  assert.equal(w.waited('ukv').run, at(29, 18), 'the 16 and 17 UTC runs did not come: the 18 UTC one is due');
});

test("ECMWF's 06 and 18 UTC runs are opened on, though they end at six days", () => {
  const m = { id: 'ifs', runs: [run(29, 6, steps(49), { complete: true }), run(29, 0, steps(85), { complete: true }), run(28, 18, steps(49), { complete: true })] };
  assert.equal(defaultRun(m).run, iso(29, 6));
});
test("the UKV's runs to T+54 are too, its short ones between are not, and GFS's run is when five days of it are out", () => {
  const ukv = { id: 'ukv', runs: [run(29, 15, steps(39, 1)), run(29, 14, steps(13, 1), { complete: true }), run(29, 12, steps(55, 1), { complete: true }), run(29, 3, steps(121, 1), { complete: true })] };
  assert.equal(defaultRun(ukv).run, iso(29, 12), 'not the 03 UTC run, nine hours older');
  ukv.runs[0].steps = steps(49, 1);
  assert.equal(defaultRun(ukv).run, iso(29, 15), 'two days of the next one are out');
  const icon = { id: 'icon_europe', runs: [run(29, 15, steps(52, 1), { complete: true }), run(29, 12, steps(93, 1).map((h) => (h < 78 ? h : 78 + 3 * (h - 78))), { complete: true })] };
  assert.equal(defaultRun(icon).run, iso(29, 12), "ICON-EU's short runs are not");
  const gfs = (n) => ({ id: 'gfs', runs: [run(29, 12, steps(n, 1)), run(29, 6, steps(209, 1), { complete: true }), run(28, 12, steps(209, 1), { complete: true })] });
  assert.equal(defaultRun(gfs(100)).run, iso(29, 6));
  assert.equal(defaultRun(gfs(121)).run, iso(29, 12));
});
test("what is made before anyone asks: the much-used layers, what MWUK takes of its members', and MWUK's own in its order", () => {
  const variables = ['cape_mu', 'gust10', 'mslp', 'precip_rate', 'precip_total', 'ptype', 'rain_chance', 'snow_acc', 'snow_total', 't2', 'wind10', 'vis'];
  const of = (id, more = variables) => aheadLayers({ id, variables: more });
  assert.deepEqual(of('ifs'), ['precip_rate', 'precip_total', 't2', 'gust10', 'mslp', 'cape_mu']);
  assert.ok(!of('aifs').includes('cape_mu'), "three minutes of the server's time");
  assert.deepEqual(of('gdps').slice(-2), ['ptype', 'snow_total']);
  assert.ok(!of('aigfs').includes('ptype') && !of('aigfs', ['precip_rate', 't2']).includes('mslp'));
  assert.deepEqual(of('icon', [...variables, 'snow_depth']).slice(-3), ['ptype', 'snow_total', 'snow_depth'], "what is opened first in winter, and DWD's server is slow");
  assert.deepEqual(of('consensus', [...variables, 'snow_depth']).slice(0, 4), ['precip_rate', 'ptype', 'snow_depth', 'snow_acc']);
  assert.deepEqual(of('ecmwf_ensm'), ['gust10', 't2', 'mslp'], 'the gusts are what the Chances view opens on');
});
test('a layer the model does not have is not looked for', () => {
  const cat = { models: [{ id: 'arpege', variables: ['precip_rate', 'snow_total'] }, { id: 'icon', variables: ['precip_rate', 'snow_depth'] }], ensembles: [{ id: 'gefs', fields: ['t2'] }] };
  assert.ok(hasLayer(cat, 'icon', 'snow_depth') && hasLayer(cat, 'gefs', 't2'));
  assert.ok(!hasLayer(cat, 'arpege', 'snow_depth') && !hasLayer(cat, 'gefs', 'gust'));
  assert.ok(hasLayer(cat, 'ukv', 'anything') && hasLayer(null, 'icon', 't2'), 'no list, no telling');
});
test('the run that is coming in is made ahead from its first files, one that will stay short is not', () => {
  const gfs = (n, more) => ({ id: 'gfs', runs: [run(29, 12, steps(n, 1), more), run(29, 6, steps(209, 1), { complete: true }), run(28, 12, steps(209, 1), { complete: true })] });
  assert.equal(comingRun(gfs(4)).run, iso(29, 12));
  assert.equal(comingRun(gfs(150)), null, 'the page opens on it by now');
  const ukv = (h, before, n) => ({ id: 'ukv', runs: [run(29, h, steps(n, 1), { complete: n >= before }), run(29, 12, steps(55, 1), { complete: true }), run(29, 3, steps(121, 1), { complete: true }), run(28, h, steps(before, 1), { complete: true, kept: true })] });
  assert.equal(comingRun(ukv(15, 121, 9)).run, iso(29, 15));
  assert.equal(comingRun(ukv(18, 55, 9)).run, iso(29, 18));
  assert.equal(comingRun(ukv(14, 13, 6)), null);
  assert.equal(comingRun(ukv(14, 13, 13)), null);
  assert.equal(comingRun({ id: 'gfs', runs: [run(29, 12, steps(4, 1)), run(29, 6, steps(209, 1), { complete: true })] }), null, 'nothing to go by');
  /* ICON-EU's list as it stood at 20:44 on 29 Dec 2026: DWD had taken the 18 UTC run of the day before away already */
  const icon = (h, n) => ({ id: 'icon', runs: [run(29, h, steps(n, 1), { complete: false }), ...[15, 12, 9, 6, 3, 0].filter((x) => x < h).map((x) => run(29, x, steps(x % 6 ? 52 : 93, 1), { complete: true })),
    run(28, 21, steps(52, 1), { complete: true })] });
  assert.equal(comingRun(icon(18, 10)).run, iso(29, 18), 'the 06 UTC run says how far it goes');
  assert.equal(comingRun(icon(15, 10)), null, 'and the 03 UTC run that this one stays short');
  assert.equal(shortRun(icon(15, 10)).run, iso(29, 15), 'made as it comes in all the same');
  assert.equal(shortRun(icon(18, 10)), null);
  assert.equal(shortRun(icon(18, 80)), null, 'the page opens on it');
  assert.equal(shortRun(ukv(14, 13, 13)), null, "ICON's only");
  /* how many more hours are worth another turn */
  assert.ok(enoughMore('icon', { steps: steps(21, 1) }, 10) && !enoughMore('icon', { steps: steps(12, 1) }, 10) && !enoughMore('gfs', { steps: steps(21, 1) }, 10));
  assert.ok(enoughMore('icon', { steps: steps(52, 1), complete: true }, 51) && !enoughMore('icon', { steps: steps(52, 1), complete: true }, 52), 'and its last ones');
});
