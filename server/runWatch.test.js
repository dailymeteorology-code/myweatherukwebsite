import test from 'node:test';
import assert from 'node:assert/strict';
import { WATCHED, anyThere, createWatch, lagOf, lags, nextLook } from './runWatch.js';
import { aheadLayers, comingRun, defaultRun } from './modelData.js';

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
  assert.ok(!of('icon').includes('ptype') && !of('aigfs', ['precip_rate', 't2']).includes('mslp'));
  assert.deepEqual(of('consensus').slice(0, 4), ['precip_rate', 'ptype', 'snow_total', 'snow_acc']);
  assert.deepEqual(of('ecmwf_ensm'), ['t2', 'mslp']);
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
});
