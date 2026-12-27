/* What the airports report now, and a forecast abroad held to it (worldNow.js), on reports and forecasts made here. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { airportsAt, around, falling, holdTo, nowOf, outBy, readReports, rhOf, spread, wetNow } from './worldNow.js';

process.env.MODELDATA_TEST = '1';
const { snowShare } = await import('./worldWeather.js');
const H = 3600e3, NOW = Date.parse('2026-12-27T21:00:00Z'), near = (a, b, e = 0.01) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);

const HEAD = 'raw_text,station_id,observation_time,latitude,longitude,temp_c,dewpoint_c,wind_dir_degrees,wind_speed_kt,wind_gust_kt,visibility_statute_mi,wx_string,sky_cover,cloud_base_ft_agl,sky_cover,cloud_base_ft_agl,elevation_m';
test('the file of reports: the newest of each airport, in the page\'s units', () => {
  const text = ['No errors', '3 results', HEAD,
    '"METAR KJFK 272051Z 05010G20KT 10SM -RA BKN015 OVC250 08/02, A3028",KJFK,2026-12-27T20:51:00.000Z,40.64,-73.76,8.3,1.7,50,10,20,10+,-RA,BKN,1500,OVC,25000,3',
    'METAR KJFK 271951Z,KJFK,2026-12-27T19:51:00.000Z,40.64,-73.76,5,1,50,10,,10,,CLR,,,,3',
    'METAR LEMD 272030Z 36007KT CAVOK 10/02 Q1029,LEMD,2026-12-27T20:30:00.000Z,40.47,-3.56,10,2,360,7,,6+,,CAVOK,,,,610',
    'METAR GMMN 272030Z VRB01KT 0800 FG SCT003 11/10,GMMN,2026-12-27T20:30:00.000Z,33.37,-7.59,11,10,VRB,1,,0.5,FG,SCT,300,,,200',
    'SPECI XXXX no place,XXXX,2026-12-27T20:30:00.000Z,,,11,10,VRB,1,,0.5,FG,SCT,300,,,200', ''].join('\n');
  const by = Object.fromEntries(readReports(text).map((o) => [o.id, o]));
  assert.deepEqual(Object.keys(by).sort(), ['GMMN', 'KJFK', 'LEMD']);
  assert.equal(by.KJFK.t2, 8.3); near(by.KJFK.wind, 11.51); near(by.KJFK.gust, 23.02);
  assert.equal(by.KJFK.sky, 75); assert.equal(by.KJFK.bare, false);                          // broken low cloud; the closed sheet over it is high
  assert.equal(by.KJFK.vis, 10); assert.equal(by.KJFK.wet, true); assert.equal(by.KJFK.fall.snow, 0);
  assert.equal(by.LEMD.vis, 10); assert.equal(by.LEMD.sky, 0); assert.equal(by.LEMD.bare, true); assert.equal(by.LEMD.wet, false);
  near(by.GMMN.vis, 0.8); assert.equal(by.GMMN.sky, 44); assert.equal(by.GMMN.wet, false);
  assert.deepEqual(readReports('<html>down for maintenance</html>'), []);
});

test('what falls, out of a report\'s letters', () => {
  assert.equal(falling('BR'), null); assert.equal(falling(''), null); assert.equal(falling('VCSH'), null); assert.equal(falling('-FZFG'), null);
  assert.ok(falling('+TSRA').rate > falling('SHRA').rate && falling('SHRA').rate > falling('-RA').rate && falling('-RA').rate > falling('-DZ').rate);
  assert.deepEqual([falling('-SN BR').snow, falling('-RASN').snow, falling('RA').snow], [1, 0.5, 0]);
});

const port = (id, lat, lon, more = {}) => ({ id, t: NOW - 10 * 60e3, lat, lon, z: 50, t2: 10, td2: 5, wind: 10, gust: null, vis: 10, sky: 0, bare: false, wet: false, fall: null, ...more });
test('the airports round a place: the fresh ones, nearest first, over the date line too', () => {
  const list = [port('B', 0, -179.5), port('A', 0, 179.8), port('OLD', 0, 180, { t: NOW - 2 * H }), port('FAR', 10, 180)];
  assert.deepEqual(around(0, 179.9, NOW, list).map((o) => o.id), ['A', 'B']);
});

test('an error spread to a place: most of it beside the airport, less with the distance, hardly any on a mountain over it', () => {
  const at = (km, z = 50, e = 2) => ({ km, lat: 50 + km / 111.2, lon: 0, z, e });
  const here = spread('t2', [at(0)], 50), there = spread('t2', [at(60)], 50), far = spread('t2', [at(280)], 50);
  assert.ok(here > 1.5 && here < 2 && there < here && far < there && far > 0, `${here} ${there} ${far}`);
  assert.ok(spread('t2', [at(0)], 2600) < 0.05);
  /* two airports side by side say little more than one; one on the other side of the place does */
  const pair = spread('t2', [at(40), { ...at(40), lon: 0.02 }], 50), sides = spread('t2', [at(40), { ...at(40), lat: 50 - 40 / 111.2 }], 50);
  assert.ok(sides > pair && pair > spread('t2', [at(40)], 50), `${pair} ${sides}`);
  assert.equal(spread('t2', [], 50), 0);
});

const F = { t2: 7, td2: 3, wind10: 12, lcc: 50, mcc: 50, vis: 20 };
test('what the forecast is out by at an airport, and what cannot be an error of the weather', () => {
  const e = outBy(port('A', 50, 0, { sky: 100 }), F);
  assert.deepEqual([e.t2, e.td2, e.wind, e.sky, e.vis], [3, 2, -2, 25, 0]);                  // half low and half middle cloud cover three quarters; both see ten kilometres and more
  near(outBy(port('A', 50, 0, { vis: 0.5 }), F).vis, Math.log(0.05));
  assert.equal(outBy(port('A', 50, 0, { bare: true }), F).sky, -50);                         // nobody looked for the middle cloud
  assert.deepEqual(outBy(port('A', 50, 0, { t2: 40, sky: null, wind: null, vis: null }), F), {});
});

test('a place\'s airports: an instrument that is far from all the others is not believed, and none near by is none', async () => {
  const ring = [0, 60, 120, 180, 240, 300].map((a, i) => port(`P${i}`, 50 + 0.3 * Math.cos((a * Math.PI) / 180), 0.45 * Math.sin((a * Math.PI) / 180), { t2: 9, td2: 4 }));
  const soon = async () => F, all = await airportsAt(50, 0, 50, soon, { now: NOW, list: ring });
  assert.ok(all.t2 > 1.4 && all.t2 <= 2, all.t2); assert.equal(all.n, 6); assert.ok(all.at < NOW && all.at >= NOW - 11 * 60e3);
  const odd = ring.map((o, i) => (i ? o : { ...o, t2: 18.5 }));
  near((await airportsAt(50, 0, 50, soon, { now: NOW, list: odd })).t2, all.t2, 0.15);
  assert.equal((await airportsAt(50, 0, 50, soon, { now: NOW, list: ring, skip: 'P0' })).n, 5);
  /* fog: said to be there where an airport close by and on the place's level is in it */
  const mist = ring.map((o) => ({ ...o, vis: 0.3 })), beside = [port('Q', 50.05, 0, { vis: 0.3 }), ...mist], up = [port('Q', 50.05, 0, { vis: 0.3, z: 400 }), ...mist];
  assert.deepEqual([(await airportsAt(50, 0, 50, soon, { now: NOW, list: mist })).fog, (await airportsAt(50, 0, 50, soon, { now: NOW, list: beside })).fog, (await airportsAt(50, 0, 50, soon, { now: NOW, list: up })).fog, all.fog], [false, true, false, false]);
  assert.ok((await airportsAt(50, 0, 50, soon, { now: NOW, list: mist })).vis < -2 && all.vis === 0);
  near((await airportsAt(50, 0, 50, soon, { now: NOW, list: [beside[0], ...ring] })).vis, Math.log(0.03));    // its own view, though the others see far
  assert.equal(await airportsAt(20, 0, 50, soon, { now: NOW, list: ring }), null);
  assert.equal(await airportsAt(50, 0, 50, async () => null, { now: NOW, list: ring }), null);
});

const HOURS = [-2, -1, 0, 1, 2, 3, 6, 12, 24, 48];
const forecast = (more = {}) => ({ times: HOURS.map((h) => NOW + h * H), span: HOURS.map((h) => (h > 12 ? 6 : 1)), p_rain: HOURS.map(() => 10), runs: [],
  v: Object.fromEntries(Object.entries({ t2: 1, td2: 0, rh2: Math.round(rhOf(1, 0)), wind10: 10, gust10: 20, wdir10: 200, mslp: 1010, tcc: 80, lcc: 40, mcc: 0, hcc: 60, vis: 20, fog: 1, precip_step: 0, precip_rate: 0, snow_step: 0, snow_rate: 0, ...more })
    .map(([k, x]) => [k, HOURS.map(() => x)])) });
const HELD = { at: NOW, t2: 0, td2: 0, wind: 0, sky: 0, vis: 0, fog: false, near: [], n: 4, km: 12 };
const at0 = HOURS.indexOf(0), at6 = HOURS.indexOf(6);

test('the hours are held to it round now, and let go of again', () => {
  const f = forecast(), q = holdTo(f, { ...HELD, t2: 3, td2: 2, wind: 5 }, snowShare);
  near(q.v.t2[at0], 4); assert.ok(q.v.t2[at6] > 1.7 && q.v.t2[at6] < 2.2); assert.equal(q.v.t2.at(-1), 1); assert.equal(q.v.t2.at(-2), 1);
  near(q.v.wind10[at0], 15); near(q.v.gust10[at0], (20 * 17) / 12); assert.equal(q.v.gust10.at(-1), 20);
  q.v.t2.forEach((t, i) => assert.ok(q.v.td2[i] <= t && Math.abs(q.v.rh2[i] - rhOf(t, q.v.td2[i])) <= 1));
  assert.deepEqual(f, forecast());                            // the one it is made from stays
  assert.equal(holdTo(f, null, snowShare), f);
  assert.ok(holdTo(f, { ...HELD, t2: -4, wind: -30 }, snowShare).v.wind10.every((x) => x >= 0));
});

test('what falls turns to rain where the airports are milder than the forecast', () => {
  const snow = forecast({ t2: 0, td2: -0.5, rh2: 96, precip_step: 1, precip_rate: 1, snow_step: 0.8, snow_rate: 0.8 }), q = holdTo(snow, { ...HELD, t2: 4, td2: 4 }, snowShare);
  assert.ok(q.v.snow_step[at0] < 0.2, q.v.snow_step[at0]); assert.equal(q.v.snow_step.at(-1), 0.8);
  assert.equal(holdTo(snow, { ...HELD, t2: -6, td2: -6 }, snowShare).v.snow_step[at0], 1);        // never more than falls
});

test('cloud: the low and the middle by the airports, what is high above them as it was', () => {
  const less = holdTo(forecast(), { ...HELD, sky: -40 }, snowShare).v, more = holdTo(forecast(), { ...HELD, sky: 60 }, snowShare).v;
  assert.deepEqual([less.lcc[at0], less.hcc[at0]], [0, 60]); near(less.tcc[at0], 67, 1);     // a third of what the low cloud leaves was clear, and is
  assert.deepEqual([more.lcc[at0], more.tcc[at0]], [100, 100]);
  assert.equal(less.tcc.at(-1), 80);
  const none = holdTo(forecast({ lcc: 0, hcc: 0, tcc: 0 }), { ...HELD, sky: 30 }, snowShare).v;
  assert.deepEqual([none.lcc[at0], none.tcc[at0]], [30, 30]);
});

test('fog that an airport near by reports is there now, and is not for ever', () => {
  const f = forecast(), there = { ...HELD, vis: Math.log(0.04), fog: true }, q = holdTo(f, there, snowShare), n = nowOf(q, there, snowShare, NOW);
  near(n.vis, 0.4); assert.equal(n.fog, 100);
  assert.ok(nowOf(q, { ...there, fog: false }, snowShare, NOW).fog < 100);                    // only spread from further off: likely, not seen
  assert.ok(q.v.vis[at6] > 3 && q.v.vis.at(-1) === 20 && q.v.fog.at(-1) === 1);
  /* and the forecast's own fog is gone where the airports see far */
  const clear = { ...HELD, vis: Math.log(30) }, g = holdTo(forecast({ vis: 0.3, fog: 80 }), clear, snowShare), m = nowOf(g, clear, snowShare, NOW);
  assert.ok(m.vis >= 8.9 && m.fog < 40, `${m.vis} ${m.fog}`);
  /* a little haze takes a little off a wide view, not all that lies past a report's ten kilometres */
  const wide = (vis) => holdTo(forecast({ vis: 25 }), { ...HELD, vis }, snowShare).v.vis[at0];
  assert.ok(wide(-0.05) > 20 && wide(-0.35) < wide(-0.2) && wide(-0.2) < wide(-0.05)); near(wide(Math.log(0.4)), 4, 0.05);
});

test('rain now: by the airports round it and the forecast\'s chance together', () => {
  const wet = (km, on, fall = { rate: 2.5, snow: 0 }) => ({ km, wet: on, fall: on ? fall : null });
  const c = (list, p) => wetNow(list, p).chance;
  assert.ok(c([wet(8, true), wet(20, true)], 20) > 0.5 && c([wet(8, false), wet(20, false)], 70) < 0.27);
  assert.ok(c([wet(8, true), wet(20, false)], 60) > c([wet(8, false), wet(20, true)], 60));
  assert.equal(wetNow([{ km: 5, wet: null }], 50), null); assert.equal(wetNow([wet(95, true)], 50), null);
  const list = [wet(6, true, { rate: 0.6, snow: 1 }), wet(15, true, { rate: 0.6, snow: 1 })], n = nowOf(forecast({ t2: -4, td2: -5, rh2: 93 }), { ...HELD, near: list }, snowShare, NOW + 20 * 60e3);
  near(n.radar, 0.6); assert.equal(n.snow, 1); assert.equal(n.airports.n, 4);
  assert.equal(nowOf(forecast({ precip_step: 1, precip_rate: 1 }), { ...HELD, near: [wet(6, false), wet(9, false)] }, snowShare, NOW).radar, 0);
  assert.equal('radar' in nowOf(forecast(), HELD, snowShare, NOW), false);                    // none says: the forecast's hour stays
  assert.equal(nowOf(forecast(), null, snowShare, NOW), null);
});

test('this minute lies between two of the hours', () => {
  const f = forecast(); f.v.t2 = HOURS.map((h) => h); f.v.td2 = HOURS.map((h) => h - 3); f.v.mslp[at0] = 1000;
  const n = nowOf(f, HELD, snowShare, NOW + 15 * 60e3);
  near(n.t2, 0.25); near(n.td2, -2.75); near(n.mslp, 1002.5); near(n.rh2, rhOf(0.25, -2.75), 0.5); assert.equal(n.valid, '2026-12-27T21:00:00.000Z', 'when the airports reported');
  assert.equal(nowOf(f, HELD, snowShare, NOW + 60 * H), null);
});
