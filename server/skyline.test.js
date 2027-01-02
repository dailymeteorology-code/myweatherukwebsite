import test from 'node:test';
import assert from 'node:assert/strict';
import { skylineAt, registerSkyline } from './skyline.js';
import { sunAt, moonAt, lookOf, ease, facing } from '../src/components/location/scene/look.js';
import { ridgeMap, madeUp, seesSea } from '../src/components/location/scene/land.js';

test('the hills round a place: a height for every degree from east to west in four bands, or the sea', () => {
  const k = skylineAt(54.6, -3.13), ely = skylineAt(52.4, 0.26), b = skylineAt(50.82, -0.14);
  for (const s of [k, ely, b]) { assert.equal(s.bands.length, 4); for (const x of s.bands) assert.equal(x.length, 181); }
  assert.ok(Math.max(...k.bands.flat()) > 500, 'Keswick has fells round it');
  assert.ok(Math.max(...ely.bands.flat()) < 150, 'Ely has none');
  assert.ok(b.bands[3].slice(60, 120).every((v) => v === -999) && seesSea(b), 'south of Brighton is the sea');
  assert.ok(!seesSea(ely));
});

test('the route: nonsense refused, a place abroad has no heights', () => {
  let h; registerSkyline({ get: (_, f) => { h = f; } });
  const ask = (query) => { const r = { code: 200, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; }, set() { return r; }, type() { return r; }, send(b) { r.body = JSON.parse(b); return r; } }; h({ query }, r); return r; };
  assert.equal(ask({}).code, 400); assert.equal(ask({ lat: 'x', lon: '1' }).code, 400); assert.equal(ask({ lat: '95', lon: '1' }).code, 400);
  assert.equal(ask({ lat: '48.85', lon: '2.35' }).body, null);
  assert.equal(ask({ lat: '51.886', lon: '-0.521' }).body.bands.length, 4);
});

test('the sun and the moon where they are', () => {
  const noon = sunAt(Date.UTC(2026, 11, 30, 12), 51.886, -0.521), mid = sunAt(Date.UTC(2026, 5, 21, 12), 51.5, 0);
  assert.ok(Math.abs(noon.el - 14.9) < 0.4 && Math.abs(noon.az - 179) < 1.5); assert.ok(Math.abs(mid.el - 61.9) < 0.4);
  const full = Date.UTC(2026, 11, 24, 1, 28), s = sunAt(full, 51.5, 0), m = moonAt(full, 51.5, 0);      // full: opposite the sun
  assert.ok(Math.abs(m.el + s.el) < 7, `${m.el} against ${s.el}`);
});

test('the picture has a number for everything in every weather, and glides between two of them', () => {
  const t = Date.UTC(2026, 11, 30, 12), conds = ['clear', 'mostlyClear', 'partly', 'mostlyCloudy', 'cloudy', 'overcast', 'mist', 'fog', 'drizzle', 'lightRain', 'rain', 'heavyRain', 'torrentialRain', 'showers', 'heavyShowers', 'thunder', 'thunderShowers', 'hail', 'sleet', 'mix', 'snowShowers', 'snow', 'heavySnow', 'blizzard', 'freezingRain', 'somethingNew'];
  const all = (l) => Object.entries(l).every(([, v]) => [v].flat().every(Number.isFinite));
  for (const c of conds) for (const lat of [51.9, -33.9, 78]) for (const h of [0, 6, 12]) assert.ok(all(lookOf({ cond: c }, t + h * 36e5, lat, 0)), `${c} ${lat}`);
  const a = lookOf({ cond: 'clear', cloud: 0 }, t), b = lookOf({ cond: 'snow', cloud: 100, lying: 5 }, t), half = ease(a, b, 0.5);
  assert.ok(all(half) && b.snow > 0 && a.snow === 0 && Math.abs(half.snow - b.snow / 2) < 1e-9 && b.white === 1);
  for (const w of [120, 170]) for (let h = 0; h < 24; h += 1) { const f = facing(lookOf({ cond: 'partly', rainbow: h % 2 }, t + h * 36e5), w); assert.ok(f >= 20 + w / 2 && f <= 340 - w / 2); }
});

test('ridges of a real and of a made-up place can be drawn', () => {
  for (const s of [madeUp(48.85, 2.35), skylineAt(50.82, -0.14)]) { const r = ridgeMap(s, 3, 512); assert.ok(r.length === 512 * 4 * 2 && r.every((v, i) => (i % 2 ? v === 0 || v === 1 : v > -0.9 && v < 0.6)), 'heights within the picture'); }
});

test('every night sky has a moon in the picture, as much of it lit as there is that night; the day keeps the real one', async () => {
  const { lookOf, facing, moonAt, sunAt } = await import('../src/components/location/scene/look.js'), { moonSeen } = await import('../src/components/location/scene/frame.js');
  let nights = 0, days = 0;
  for (const [lat, lon] of [[51.88, -0.42], [57.1, -2.1], [-33.9, 151.2]]) for (let k = 0; k < 30 * 24; k += 1) {
    const t = Date.UTC(2027, 0, 2) + k * 36e5, l = lookOf({ cond: 'clear', cloud: 5, wind: 6 }, t, lat, lon), sun = sunAt(t, lat, lon).el, real = moonAt(t, lat, lon);
    if (sun < -7) {
      nights += 1;
      const wide = 104, x = 0.5 + (((l.moonAz - facing(l, wide) + 540) % 360) - 180) / wide;
      assert.ok(l.moonEl > 10 && moonSeen(l), `a moon at ${new Date(t).toISOString()}`);
      assert.ok(x > 0 && x < 1, `in the picture at ${new Date(t).toISOString()}: ${x.toFixed(2)}`);
      assert.equal(l.moonLit, real.lit);
    } else if (sun > 0) { days += 1; assert.equal(l.moonEl, real.el); }
  }
  assert.ok(nights > 700 && days > 700);
  assert.equal(moonSeen(lookOf({ cond: 'rain', cloud: 100, rate: 2 }, Date.UTC(2027, 0, 2, 20), 51.88, -0.42)), false);
});
