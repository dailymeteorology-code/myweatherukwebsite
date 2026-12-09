/** Notification words and decisions (server/notify): rain starting, stopping and coming back from a made-up
    nowcast; a warning's area; the forecast at a chosen time; quiet hours; the lightning text. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { precipEvent, precipText, wetSpells, covers, dailyText, lightningText, warningText, warningAlert, typeWords, precipLook } from './texts.js';
import { inQuiet, distKm, bearing } from './engine.js';
import { cleanPrefs, DEFAULT_PREFS } from './store.js';

const T0 = Date.parse('2026-12-04T14:00:00Z');
/* a nowcast of 91 minutes: wet where `wet(i)` says, at `rate` mm/h */
const nowcast = (wet, rate = 1.2, kind = 0) => ({
  start: new Date(T0).toISOString(), step: 1,
  rate: Array.from({ length: 91 }, (_, i) => (wet(i) ? rate : 0)),
  chance: Array.from({ length: 91 }, (_, i) => (wet(i) ? 90 : 5)),
  kind: Array.from({ length: 91 }, () => kind),
});

test('rain starting in 12 minutes, lasting about 20', () => {
  const ev = precipEvent(nowcast((i) => i >= 12 && i < 32), T0, 30);
  assert.equal(ev.type, 'start');
  assert.equal(ev.at, T0 + 12 * 60e3);
  assert.equal(ev.end, T0 + 32 * 60e3);
  const t = precipText(ev, T0, 'Dunstable');
  assert.equal(t.title, 'Rain starting soon · Dunstable');
  assert.match(t.body, /from about 14:12 \(in about 12 minutes\)\. It should last about 20 minutes\./);
});

test('nothing when the rain is further off than they asked', () => {
  assert.equal(precipEvent(nowcast((i) => i >= 40), T0, 30), null);
  assert.equal(precipEvent(nowcast((i) => i >= 40), T0, 60).type, 'start');
});

test('rain stopping, with a long dry spell after', () => {
  const ev = precipEvent(nowcast((i) => i < 18, 5), T0, 30);
  assert.equal(ev.type, 'stop');
  assert.equal(ev.at, T0 + 18 * 60e3);
  assert.match(precipText(ev, T0).body, /stop around 14:18/);
});

test('rain stopping then starting again, as snow', () => {
  const nc = nowcast((i) => i < 10 || (i >= 30 && i < 60));
  for (let i = 30; i < 60; i++) nc.kind[i] = 2;
  const ev = precipEvent(nc, T0, 30);
  assert.equal(ev.type, 'restart');
  assert.equal(ev.back, T0 + 30 * 60e3);
  assert.equal(ev.what2, 'snow');
  assert.match(precipText(ev, T0).body, /then snow starts again around 14:30/);
});

test('short gaps are joined and blips dropped', () => {
  const { spells } = wetSpells(nowcast((i) => (i >= 5 && i < 15) || (i >= 17 && i < 25) || i === 50));
  assert.deepEqual(spells, [[5, 25]]);
});

test('rain all the way past what the radar can see: nothing to say', () => {
  assert.equal(precipEvent(nowcast(() => true), T0, 30), null);
});

test('a warning covers a spot inside its shape and not one outside', () => {
  const w = { polygons: [{ type: 'Polygon', coordinates: [[[-1, 51], [0, 51], [0, 52], [-1, 52], [-1, 51]]] }] };
  assert.equal(covers(w, -0.5, 51.5), true);
  assert.equal(covers(w, 0.5, 51.5), false);
  const mp = { polygons: [{ type: 'MultiPolygon', coordinates: [[[[5, 5], [6, 5], [6, 6], [5, 5]]], [[[-1, 51], [0, 51], [0, 52], [-1, 52], [-1, 51]], [[-0.6, 51.4], [-0.4, 51.4], [-0.4, 51.6], [-0.6, 51.6], [-0.6, 51.4]]]] }] };
  assert.equal(covers(mp, -0.8, 51.5), true);
  assert.equal(covers(mp, -0.5, 51.5), false, 'inside the hole');
});

test('warning words', () => {
  const now = Date.parse('2026-12-04T10:00:00Z');
  /* the Met Office's own headline, not the first of its list of impacts */
  const fog = { severity: 'Yellow', type: 'Fog', validFrom: '2026-12-04T16:30:00Z', validTo: '2026-12-05T06:00:00Z',
    description: 'Fog, which is dense in places, is likely to affect the evening commute through the Central Belt of Scotland and surrounds.',
    whatToExpect: ['Slower journey times with delays to bus and train services', 'There is a chance of delays or cancellations to flights'] };
  const t = warningText(fog, false, now, 'Stirling');
  assert.equal(t.title, 'Yellow warning of fog · Stirling');
  assert.equal(t.body, 'From 16:30 today until 06:00 tomorrow. Fog, which is dense in places, is likely to affect the evening commute through the Central Belt of Scotland and surrounds.');
  /* a headline without its full stop gets one; a day further off is named; in force already */
  const rain = { severity: 'Yellow', type: 'Rain', validFrom: '2026-12-05T12:00:00Z', validTo: '2026-12-07T12:00:00Z', description: 'Heavy and persistent rain is likely to cause some flooding and disruption' };
  assert.equal(warningText(rain, false, now).body, 'From 12:00 tomorrow until 12:00 on Monday. Heavy and persistent rain is likely to cause some flooding and disruption.');
  assert.equal(warningText({ ...rain, validFrom: '2026-12-04T15:00:00Z', validTo: '2026-12-04T21:00:00Z' }, false, now).body.slice(0, 29), 'From 15:00 to 21:00 today. He');
  assert.equal(warningText({ ...rain, validFrom: '2026-12-04T06:00:00Z' }, false, now).body.slice(0, 43), 'In force now, until 12:00 on Monday. Heavy ');
  /* an update says what changed */
  const up = warningText({ severity: 'Amber', type: 'Wind', validFrom: '2026-12-04T15:00:00Z', validTo: '2026-12-05T06:00:00Z', description: 'Very strong winds.',
    updateDescription: 'Warning likelihood has been increased to Medium.' }, true, now);
  assert.equal(up.title, 'Updated: Amber warning of wind');
  assert.equal(up.body, 'Warning likelihood has been increased to Medium. From 15:00 today until 06:00 tomorrow.');
  /* an update the Met Office gave no reason for still says what the warning is */
  assert.equal(warningText({ severity: 'Amber', type: 'Wind', validFrom: '2026-12-04T15:00:00Z', validTo: '2026-12-05T06:00:00Z', description: 'Very strong winds.' }, true, now).body, 'From 15:00 today until 06:00 tomorrow. Very strong winds.');
  /* nothing to go on: still a sentence */
  assert.equal(warningText({ severity: 'Yellow' }, false, now).title, 'Yellow warning of severe weather');
  assert.equal(warningText({ severity: 'Yellow' }, false, now).body, 'A Met Office warning covers your spot.');
  /* a long headline is cut at a word */
  const long = warningText({ severity: 'Yellow', type: 'Rain', description: 'word '.repeat(80) }, false, now).body;
  assert.ok(long.length <= 221 && long.endsWith('word…'));
});

test('what a warning is of', () => {
  assert.equal(typeWords({ type: 'Thunderstorm' }), 'thunderstorms');
  assert.equal(typeWords({ type: 'Snow, Ice' }), 'snow and ice');
  assert.equal(typeWords({ type: ['Wind', 'Rain', 'Snow'] }), 'wind, rain and snow');
  assert.equal(typeWords({ type: 'EXTREME_HEAT' }), 'extreme heat');
});

test('the picture and the sound of each warning', () => {
  const a = (severity, type) => warningAlert({ severity, type });
  /* red: the full alarm, urgent, whatever it is of */
  assert.deepEqual(a('Red', 'Fog'), { level: 'red', icon: 'warn-red', badge: 'badge-warn', sound: 'red', critical: true });
  /* amber of snow, wind, rain or thunderstorms: as a red one */
  for (const type of ['Snow', 'Wind', 'Rain', 'Thunderstorm', 'Snow, Ice', ['Rain', 'Wind']]) {
    const x = a('Amber', type);
    assert.equal(x.icon, 'warn-amber'); assert.equal(x.sound, 'red'); assert.equal(x.critical, true);
  }
  /* any other amber: the softer alarm, never urgent */
  for (const type of ['Fog', 'Ice', 'Extreme heat']) assert.deepEqual(a('Amber', type), { level: 'amber', icon: 'warn-amber', badge: 'badge-warn', sound: 'amber', critical: false });
  /* yellow: the quiet tone, never urgent, even for wind */
  assert.deepEqual(a('Yellow', 'Wind'), { level: 'yellow', icon: 'warn-yellow', badge: 'badge-warn', sound: 'yellow', critical: false });
  assert.deepEqual(precipLook('snow'), { icon: 'wx-snow', badge: 'badge-snow' });
  assert.deepEqual(precipLook('rain'), { icon: 'wx-rain', badge: 'badge-rain' });
  assert.deepEqual(precipLook('frogs'), { icon: 'wx-rain', badge: 'badge-rain' });
});

test('the morning forecast in words', () => {
  const start = Date.parse('2026-12-04T07:00:00Z');
  const times = Array.from({ length: 14 }, (_, i) => start + i * 3600e3);
  const fc = { forecast: { times, p_rain: times.map((_, i) => (i >= 6 && i < 9 ? 80 : 10)), v: {
    t2: times.map((_, i) => 3 + i * 0.6), precip_rate: times.map((_, i) => (i >= 6 && i < 9 ? 1.5 : 0)),
    gust10: times.map(() => 35), tcc: times.map(() => 60), vis: times.map(() => 20), fog: times.map(() => 0), lightning: times.map(() => 0),
  } } };
  const t = dailyText('morning', fc, start, 'Dunstable');
  assert.equal(t.title, 'Today · Dunstable');
  assert.equal(t.body, 'Variable cloud, rain from about 13:00 until 16:00 (80% chance). 3 to 10°C. Gusts up to 35 mph.');
});

test('lightning words', () => {
  const now = T0;
  const s = [
    { t: now - 1 * 60e3, km: 6, deg: 10, near: 'Luton' }, { t: now - 2 * 60e3, km: 7, deg: 15 },
    { t: now - 11 * 60e3, km: 15, deg: 20 }, { t: now - 12 * 60e3, km: 16, deg: 20 },
  ];
  const t = lightningText(s, 20, now, 'Dunstable');
  assert.equal(t.title, 'Lightning 6 km north of you · Dunstable');
  assert.match(t.body, /^4 strikes within 20 km in the last 15 minutes, the nearest 6 km north near Luton\. Latest at 13:59\. It is getting closer\.$/);
});

test('quiet hours, across midnight and not', () => {
  const q = { on: true, from: '22:00', to: '07:00' };
  assert.equal(inQuiet(q, '23:30'), true);
  assert.equal(inQuiet(q, '06:59'), true);
  assert.equal(inQuiet(q, '07:00'), false);
  assert.equal(inQuiet({ on: true, from: '13:00', to: '15:00' }, '14:00'), true);
  assert.equal(inQuiet({ ...q, on: false }, '23:30'), false);
});

test('distance and bearing', () => {
  assert.ok(Math.abs(distKm(51.5, 0, 52.5, 0) - 111.2) < 0.5);
  assert.ok(Math.abs(bearing(51.5, 0, 52.5, 0)) < 0.01);
  assert.ok(Math.abs(bearing(51.5, 0, 51.5, 1) - 90) < 0.5);
});

test('choices are checked: bad values become the defaults, spots are rounded to about a kilometre', () => {
  const p = cleanPrefs({
    place: { mode: 'place', lat: 51.88456, lon: -0.52123, name: 'Dunstable' },
    daily: [{ id: 'morning', time: '06:30', on: true }, { id: 'evening', time: '25:00', on: true }],
    lightning: { on: true, km: 500 }, warnings: { on: true, level: 'purple' }, precip: { on: true, start: true, stop: false, restart: true, ahead: 45 },
  });
  assert.deepEqual([p.place.lat, p.place.lon], [51.88, -0.52]);
  assert.equal(p.daily.find((d) => d.id === 'morning').time, '06:30');
  assert.equal(p.daily.find((d) => d.id === 'evening').time, '18:00');
  assert.equal(p.lightning.km, 100);
  assert.equal(p.warnings.level, 'yellow');
  assert.equal(p.precip.ahead, 30);
  assert.equal(p.precip.stop, false);
  assert.equal(cleanPrefs({ place: { mode: 'place', lat: 40, lon: -3 } }).place.mode, DEFAULT_PREFS.place.mode, 'Spain is not taken');
});

test('the warning-sound choice: yes, no, or not chosen yet', () => {
  assert.deepEqual(cleanPrefs({}).sound, { on: null });
  assert.deepEqual(cleanPrefs({ sound: { on: true } }).sound, { on: true });
  assert.deepEqual(cleanPrefs({ sound: { on: false } }, cleanPrefs({ sound: { on: true } })).sound, { on: false });
  assert.deepEqual(cleanPrefs({ sound: { on: 'yes' } }).sound, { on: null });
  assert.deepEqual(cleanPrefs({ lightning: { on: false } }, cleanPrefs({ sound: { on: true } })).sound, { on: true }, 'kept when something else changes');
});
