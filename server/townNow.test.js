/* A town's "Right now" (26 Dec 2026). With the Met Office's radar down there is no analysis of now, and the towns' tiles went empty while the
   places' own pages used the forecast's hour. The tiles take that hour too, and show the sky the page shows. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classify, shape, skyNow, windyOf } from '../src/lib/ukvLocation.js';

process.env.MODELDATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-now-'));
const { hourNow } = await import('./locationWeather.js');

const H = 36e5, from = Date.UTC(2026, 11, 26, 6), now = Date.UTC(2026, 11, 26, 15, 50);           // nearest hour: 16:00, the eleventh
function forecast(v, chance) {
  const times = Array.from({ length: 49 }, (_, i) => from + i * H), of = (x) => times.map(() => x);
  const all = { t2: 9, td2: 6, wind10: 8, gust10: 15, wdir10: 240, mslp: 1015, precip_rate: 0, precip_step: 0, snow_rate: 0, snow_step: 0, tcc: 90, vis: 20, ...v };
  return { times, src: of(0), span: times.map((_, i) => (i ? 1 : 0)), p_rain: of(chance), p_thunder: of(0), runs: [{ model: 'ukv', run: new Date(from).toISOString() }], cell: {},
    v: Object.fromEntries(Object.entries(all).map(([k, x]) => [k, of(x)])) };
}
const page = (fc) => shape({ location: { name: 'Here', lat: 51.5, lon: -0.1, country: 'GB' }, forecast: fc, now: null, nowcast: null, nova: null, frost: null, observed: null, past: [], yesterday: null }, now).now;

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

test('past the forecast\'s last hour there is nothing to say', () => {
  assert.equal(hourNow(forecast({}, 0), from + 60 * H), null);
  assert.equal(hourNow(null, now), null);
});
