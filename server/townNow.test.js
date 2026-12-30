/* A town's "Right now" (26 Dec 2026). With the Met Office's radar down there is no analysis of now, and the towns' tiles went empty while the
   places' own pages used the forecast's hour. The tiles take that hour too, and show the sky the page shows. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { classify, shape, skyNow, windyOf, wxWords } from '../src/lib/ukvLocation.js';
import { byPlace, keepFresh } from '../src/lib/location/nowAt.js';

process.env.MODELDATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-now-'));
const { fogSeen, hourNow, typeShare, withHour } = await import('./locationWeather.js');

const H = 36e5, from = Date.UTC(2026, 11, 26, 6), now = Date.UTC(2026, 11, 26, 15, 50);           // nearest hour: 16:00, the eleventh
function forecast(v, chance) {
  const times = Array.from({ length: 49 }, (_, i) => from + i * H), of = (x) => times.map(() => x);
  const all = { t2: 9, td2: 6, wind10: 8, gust10: 15, wdir10: 240, mslp: 1015, precip_rate: 0, precip_step: 0, snow_rate: 0, snow_step: 0, tcc: 90, vis: 20, ...v };
  return { times, src: of(0), span: times.map((_, i) => (i ? 1 : 0)), p_rain: of(chance), p_thunder: of(0), runs: [{ model: 'ukv', run: new Date(from).toISOString() }], cell: {},
    v: Object.fromEntries(Object.entries(all).map(([k, x]) => [k, of(x)])) };
}
const answer = (fc, seen = null) => ({ location: { name: 'Here', lat: 51.5, lon: -0.1, country: 'GB' }, forecast: fc, now: seen, nowcast: null, nova: null, frost: null, observed: null, past: [], yesterday: null });
const page = (fc, at = now) => shape(answer(fc), at).now;

test('with nothing observed a town has the forecast\'s hour, and the same sky as its own page', () => {
  const cases = {
    cloudy: [{ tcc: 100 }, 5],
    clear: [{ tcc: 4 }, 0],
    rain: [{ precip_rate: 2.2, precip_step: 1.4 }, 85],
    'rain that has only begun': [{ precip_rate: 0.5, precip_step: 0.02 }, 60],
    'a trace that hardly any forecast has': [{ precip_rate: 0.2, precip_step: 0.15 }, 12],
    snow: [{ t2: -1, td2: -2, precip_rate: 0.8, precip_step: 0.7, snow_rate: 0.8, snow_step: 0.7 }, 90],
    fog: [{ vis: 0.3, wind10: 2, gust10: 4 }, 5],
    gale: [{ wind10: 36, gust10: 58 }, 5],
  };
  const seen = {};
  for (const [name, [v, chance]] of Object.entries(cases)) {
    const fc = forecast(v, chance), n = hourNow(fc, now), m = page(fc);
    assert.equal(n.valid, '2026-12-26T16:00:00.000Z', name);
    assert.equal(n.t2, m.t2, name);
    assert.equal(classify(skyNow(n)), m.cond, name);
    assert.equal(!!windyOf(skyNow(n)), !!m.windy, name);
    seen[name] = m.cond;
  }
  assert.equal(seen.snow, 'snow');                                    // it had been "Freezing rain" on the tiles
  assert.equal(seen.fog, 'fog');
  assert.ok(!/rain|drizzle|shower/i.test(seen['a trace that hardly any forecast has']));
});

test('a town whose hour is wet by its chance alone shows it, and in the same words as its own page', () => {
  const said = (v, chance) => {
    const fc = { ...forecast({ precip_sum: 0, snow_sum: 0, ...v }, chance), mwuk: { from, to: from + 48 * H } }, own = page(fc).cond;
    assert.equal(classify(skyNow(hourNow(fc, now))), own);
    return own;
  };
  assert.deepEqual([said({ precip_sum: 0.2 }, 40), said({ precip_sum: 0.2 }, 60), said({ precip_sum: 0.4 }, 60)], ['cloudy', 'drizzle', 'lightRain']);
  assert.equal(said({ t2: -2, td2: -3, precip_sum: 0.3, snow_sum: 0.3 }, 60), 'snow');
  assert.equal(said({ precip_rate: 1.4, precip_step: 1.4, precip_sum: 0.6 }, 90), 'lightRain');                       // the amount, not the map's mm
});

test('a town in fog that no more than some of the forecasts have reads "Fog patches", as on its own page', () => {
  const said = (chance) => { const fc = forecast({ vis: 0.4, fog: chance, wind10: 2, gust10: 4 }, 5), wx = skyNow(hourNow(fc, now)); return [wxWords({ cond: classify(wx), fog: wx.fog }, true), wxWords(page(fc))]; };
  assert.deepEqual(said(25), ['Fog patches', 'Fog patches']);
  assert.deepEqual(said(55), ['Fog', 'Fog']);
  assert.equal(wxWords({ cond: 'fog', fog: 20, isDay: true, windy: true }), 'Fog patches and windy');
});

test('fog is seen where an airport near by reports it, at a height like the place\'s or in the same cloud below it', async () => {
  const live = path.join(process.env.MODELDATA_DIR, 'live'), at = '2026-12-27T16:45:00+00:00';
  fs.mkdirSync(path.join(live, 'now_vis'), { recursive: true });
  fs.writeFileSync(path.join(live, 'catalog.json'), JSON.stringify({ products: { now_vis: { times: [at] } } }));
  /* Exeter's airport (30 m) and Leeds Bradford (208 m) in fog */
  const head = Buffer.from(JSON.stringify({ nx: 1, ny: 1, lo: 0, hi: 60, scale: 'sqrt', fog: [[50.734, -3.414, 30], [53.866, -1.661, 208]] })), n = Buffer.alloc(4);
  n.writeUInt32LE(head.length);
  fs.writeFileSync(path.join(live, 'now_vis', '20261227T1645.bin'), zlib.gzipSync(Buffer.concat([n, head, Buffer.from([9])])));
  assert.equal(await fogSeen(50.72, -3.53), true);                    // Exeter
  assert.equal(await fogSeen(50.545, -3.993), false);                 // Princetown, 46 km from it
  assert.equal(await fogSeen(53.80, -1.55), false);                   // Leeds, 170 m below its airport: that may be cloud on the hill
  assert.equal(await fogSeen(53.87, -1.80), true);                    // Ilkley Moor, above it
});

/* 28 Dec 2026: until half past, "now" had the rain, the chance and the words of the hour that was over */
test('what falls now is the hour\'s we are in, on the page and on the tiles, and the temperature the nearest hour\'s', () => {
  const fc = forecast({}, 5), at = Date.UTC(2026, 11, 26, 15, 10), hour = (h) => fc.times.indexOf(Date.UTC(2026, 11, 26, h));
  Object.assign(fc.v, { t2: fc.times.map((_, i) => i), lightning: fc.times.map(() => 0) });
  const wet = (h, chance, thunder = 0) => { const i = hour(h); fc.v.precip_rate[i] = 1.6; fc.v.precip_step[i] = 1.6; fc.p_rain[i] = chance; fc.p_thunder[i] = thunder; };
  const says = (t) => { const m = page(fc, t), n = hourNow(fc, t); assert.equal(classify(skyNow(n, true)), m.cond); assert.equal(n.t2, m.t2); return [m.cond, m.pRain, m.t2]; };
  wet(15, 80);                                                                                   // it fell from two to three
  assert.deepEqual(says(at), ['cloudy', 5, hour(15)]);
  wet(16, 85, 40);                                                                               // from three to four, with thunder
  assert.deepEqual([says(at), says(at + 40 * 60e3)], [['thunder', 85, hour(15)], ['thunder', 85, hour(16)]]);
});

test('the tiles know the layers of the cloud, a hot day from a warm night, and the thunder in what the radar sees', () => {
  const thin = forecast({ tcc: 90, lcc: 2, mcc: 6, hcc: 90 }, 0), warm = forecast({ tcc: 10, t2: 29, td2: 15 }, 0);
  assert.deepEqual([page(thin).cond, classify(skyNow(hourNow(thin, now), true))], ['partly', 'partly']);
  assert.deepEqual([true, false].map((day) => classify(skyNow(hourNow(warm, now), day))), ['hot', 'clear']);
  const seen = { t2: 18, td2: 16, wind10: 10, gust10: 18, tcc: 95, vis: 12, radar: 3, snow: 0, valid: '2026-12-26T15:45:00.000Z' };
  const stormy = forecast({ t2: 18, td2: 16, precip_rate: 1, precip_step: 1 }, 80);
  stormy.p_thunder = stormy.p_thunder.map(() => 45);
  assert.equal(classify(skyNow(withHour(seen, hourNow(stormy, now)), true)), 'thunder');
  assert.equal(shape(answer(stormy, seen), now).now.cond, 'thunder');
});

/* 28 Dec 2026: Aviemore's tile had rain over a page that said "Snow": the radar's type was looked up by a name, and it is a number */
test('what falls is the radar\'s to say: snow in an hour of rain is snow on the tile too', () => {
  const seen = { t2: 2.8, td2: 0.8, wind10: 14, gust10: 24, tcc: 100, vis: 17, radar: 0.43, valid: '2026-12-26T15:45:00.000Z' };
  const tile = (v, type) => classify(skyNow(withHour({ ...seen, type, snow: typeShare(type) }, hourNow(forecast({ t2: 2.8, precip_rate: 1, precip_step: 1, ...v }, 90), now)), true));
  assert.deepEqual([0, 1, 2, 3, null].map((type) => tile({}, type)), ['lightRain', 'sleet', 'snow', 'lightRain', 'lightRain']);
  assert.deepEqual([0, 1, 2, null].map((type) => tile({ snow_rate: 0.8, snow_step: 0.8 }, type)), ['lightRain', 'sleet', 'snow', 'snow']);      // (its hour mostly snow)
  assert.deepEqual([typeShare(1), typeShare(null), typeShare(undefined)], [0.45, null, null]);
});

test('a place taken off the list leaves the others their own readings', () => {
  const was = byPlace({}, '51.5,-0.1|57.1,-2.1|40.4,-3.7', [{ t2: 9 }, { t2: 4 }, { t2: 13 }]);
  assert.deepEqual(['57.1,-2.1', '40.4,-3.7'].map((k) => was[k].t2), [4, 13]);
  assert.deepEqual(byPlace(was, '57.1,-2.1|40.4,-3.7', [{ t2: 5 }, null]), { '51.5,-0.1': { t2: 9 }, '57.1,-2.1': { t2: 5 }, '40.4,-3.7': { t2: 13 } });      // (no answer for a place: what there was)
});

test('past the forecast\'s last hour there is nothing to say', () => {
  assert.equal(hourNow(forecast({}, 0), from + 60 * H), null);
  assert.equal(hourNow(null, now), null);
});

/* 28 Dec 2026: with the radar down, or out of its sight, every town was dry */
test('where there is no radar a town has the rain of its own page', () => {
  const seen = { t2: 7.1, td2: 6, wind10: 10, gust10: 18, tcc: 95, vis: 12, valid: '2026-12-26T16:00:00.000Z' }, h = { t2: 6, tcc: 80, radar: 1.4, snow: 0, forecast: true, valid: '2026-12-26T16:00:00.000Z' };
  const without = withHour(seen, h);
  assert.equal(without.t2, 7.1);
  assert.equal(without.radar, 1.4);
  assert.ok(!without.forecast);                                                                // (the rest is measured)
  assert.equal(classify(skyNow(without)), 'rain');
  assert.equal(withHour({ ...seen, radar: 0 }, h).radar, 0);                                    // the radar sees that it is dry
  assert.equal(withHour({ ...seen, radar: 2 }, h).snow, 0);
  assert.deepEqual(withHour(null, h), { ...h });
  assert.equal(withHour({ radar: 3 }, h).t2, 6);
  assert.equal(withHour(seen, null), seen);
});

/* a page left open: what it shows is read again, and not while nobody looks (28 Dec 2026: "Your places" kept the temperatures the page was opened with) */
test('the tiles are read again every five minutes while the page is in view, and when it comes back', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.parse('2026-12-28T15:00:00Z') });
  const seen = [], on = {}, minutes = (n) => { for (let i = 0; i < n; i++) t.mock.timers.tick(60e3); };
  globalThis.document = { hidden: false, addEventListener: (k, f) => { on[k] = f; }, removeEventListener: (k) => { delete on[k]; } };
  try {
    const stop = keepFresh(() => seen.push(new Date().toISOString().slice(11, 16)), 5 * 60e3);
    assert.deepEqual(seen, ['15:00']);
    minutes(10);
    assert.deepEqual(seen, ['15:00', '15:05', '15:10']);
    on.visibilitychange();                                  // back after a moment: what is there is new enough
    assert.equal(seen.length, 3);
    document.hidden = true; minutes(62);
    assert.equal(seen.length, 3);
    document.hidden = false; on.visibilitychange();
    assert.deepEqual(seen.slice(3), ['16:12']);
    stop(); minutes(30);
    assert.equal(seen.length, 4); assert.equal(on.visibilitychange, undefined);
  } finally { delete globalThis.document; }
});
