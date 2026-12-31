import test from 'node:test';
import assert from 'node:assert/strict';
import { FORECASTS, MODELS, answer, farthest, forecasts, newer, reach, STORM, wanted } from './stormtracker/index.js';

const at = (s) => Date.parse(s);
const END = at('2027-01-03T00:00Z');
test('the last hour wanted of a run is on one of its steps, three days on at the most, and never past the storm', () => {
  assert.equal(reach(3, at('2026-12-30T12:00Z'), END), 72);
  assert.equal(reach(3, at('2027-01-01T12:00Z'), END), 36);
  assert.equal(reach(3, at('2027-01-01T12:00Z'), at('2027-01-02T01:00Z')), 12);
});
test('the addresses are those of the centres', () => {
  const t = at('2026-12-30T12:00Z');
  assert.ok(MODELS.mo.last(t, 72)[0].endsWith('/20261230T1200Z/20270102T1200Z-PT0072H00M-wind_gust_at_10m.nc'));
  assert.ok(MODELS.ec.last(t, 72)[0].endsWith('/20261230/12z/ifs/0p25/oper/20261230120000-72h-oper-fc.index'));
  assert.ok(MODELS.gfs.last(t, 72)[0].endsWith('/gfs.20261230/12/atmos/gfs.t12z.pgrb2.0p25.f072.idx'));
});
test('the newest whole run is taken, and none that is here already', async () => {
  const now = at('2026-12-30T21:00Z'), whole = async (u) => /12Z|t12z/.test(u) || /20261230T1200Z\//.test(u);
  assert.equal(await newer(MODELS.gfs, 0, now, whole, END), at('2026-12-30T12:00Z'));
  assert.equal(await newer(MODELS.gfs, at('2026-12-30T12:00Z'), now, whole, END), null);
  assert.equal(await newer(MODELS.gfs, 0, now, async () => false, END), null);
});
test('the answer: soon without a track, live with one, over at the end; no picture without its satellite', () => {
  const track = { storm: STORM.id, updated: 'x', models: [], track: [{ t: '2026-12-30T20:00Z', lat: 55, lon: -48 }] };
  const frames = [{ t: 'a', storm: STORM.id, sat: 1, rain: 0, radar: 0, box: [0, 0, 1, 1] }, { t: 'b', storm: STORM.id, sat: 0 }, { t: 'c', storm: 'other', sat: 1 }];
  assert.equal(answer(null, null, at('2026-12-30T21:00Z')).state, 'soon');
  const a = answer(track, frames, at('2026-12-30T21:00Z'));
  assert.equal(a.state, 'live');
  assert.deepEqual(a.frames.map((f) => f.t), ['a']);
  assert.equal(answer(track, frames, at('2027-01-05T00:00Z')).state, 'over');
});

test('the forecasts wanted: 00 and 12 UTC since a day before the storm, and of the others only the newest', () => {
  const now = at('2026-12-31T12:30Z'), from = at('2026-12-30T18:00Z'), hours = (l) => l.map((t) => new Date(t).toISOString().slice(8, 13));
  assert.deepEqual(hours(wanted(FORECASTS.gfs, [], now, from, END)), ['31T06', '31T00', '30T12', '30T00', '29T12']);
  assert.deepEqual(hours(wanted(FORECASTS.gdps, [], now, from, END)), ['31T00', '30T12', '30T00', '29T12']);
  assert.deepEqual(hours(wanted(FORECASTS.gfs, [at('2026-12-31T06:00Z'), at('2026-12-31T00:00Z'), at('2026-12-30T12:00Z')], now, from, END)), ['30T00', '29T12']);
  assert.deepEqual(hours(wanted(FORECASTS.ec, [at('2026-12-31T00:00Z')], now, from, END)), ['31T06', '30T12', '30T00', '29T12']);
  assert.equal(farthest(FORECASTS.mo, at('2026-12-31T06:00Z'), END), 66);
  assert.equal(farthest(FORECASTS.aifs, at('2026-12-31T12:00Z'), END), 60);
  assert.ok(FORECASTS.arpege.last(at('2026-12-30T12:00Z'), 84)[0].endsWith('/pnt/2026-12-30T12:00:00Z/arpege/025/SP1/arpege__025__SP1__073H102H__2026-12-30T12:00:00Z.grib2'));
  assert.deepEqual(forecasts({ storm: 'other', models: [1] }), { models: [], score: null });
});

/* ── the page's numbers (src/lib/stormTracker.js) ── */
const S = await import('../src/lib/stormTracker.js');
const track = [[0, 55, -48, 1010], [3, 55, -40, 1006], [6, 54, -20, 1000], [9, 52, -6, 990], [12, 51, 1, 980]].map(([h, lat, lon, hpa]) => ({ ms: at('2026-12-31T00:00Z') + h * 36e5, lat, lon, hpa, gust: 50, lines: h < 9 ? 'a' : null }));
test('the storm between two hours of its track, and nothing outside it', () => {
  const p = S.stormAt(track, track[0].ms + 1.5 * 36e5);
  assert.deepEqual([p.lat, p.lon, p.hpa], [55, -44, 1008]);
  assert.equal(S.stormAt(track, track[0].ms - 1), null);
  assert.equal(S.stormAt(track, track.at(-1).ms).lon, 1);
});
test('its way, its change and its nearest place', () => {
  const m = S.motion(track, track[1].ms);
  assert.equal(m.toward, 'east');
  assert.ok(m.kmh > 200 && m.kmh < 350);
  assert.equal(S.change(track, track[0].ms), -10);
  assert.equal(S.change(track, track.at(-1).ms), null);
  const n = S.nearest(track, { lat: 51.886, lon: -0.521 });
  assert.ok(n.km < 100 && n.ms > track[3].ms);
  assert.ok(S.reachesUk(track) > track[2].ms && S.reachesUk(track) <= track[4].ms);
  assert.ok(S.toUk({ lat: 55, lon: -48 }) > 2300 && S.toUk({ lat: 52.5, lon: -1.5 }) < 5);
});
test('the time bar: the pictures, then the hours that have isobars', () => {
  const now = track[1].ms, s = S.steps([{ ms: now - 24e5 }, { ms: now - 7 * 36e5 }], track, now);
  assert.deepEqual(s.map((x) => x.kind), ['seen', 'ahead']);
  assert.deepEqual(S.linesAt(track, now + 6e5), { stamp: '20261231T03Z', of: 'a' });
  assert.equal(S.linesAt(track, track.at(-1).ms), null);
  assert.equal(S.stampOf(now), '20261231T0300');
});

/* ── whose low is the storm (track.py): a run that has followed another one is not asked (31 Dec 2026) ── */
test('a run that follows another low is left out, and the storm is found again in it from where it is known to be', async () => {
  const { resolvePython } = await import('./python.js');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const code = `
import sys
sys.path.insert(0, sys.argv[1])
import numpy as np
import track as T
assert T.rank([(55, -27, 300), (54.9, -26.2, 300), (62, -50, 300)]) == [0, 1]
assert T.rank([(55, -27, 300), (62, -50, 300)], (55.1, -28)) == [0]          # two that do not agree: the one that goes on as it has gone
assert T.rank([(62, -50, 300), (55, -27, 300)], (55.1, -28)) == [1]
assert T.rank([(55, -27, 300)]) == [0]
t0 = T.at('2026-12-31T06:00Z')
times = [t0 + k * T.H for k in range(13)]
# two lows an hour: a weak one that stays off Greenland and the storm on its way east
found = [np.array([[61, -48, 1016, 9, 1], [55, -34 + 1.4 * k, 1006 - k, 6, 1]], float) for k in range(13)]
where = {t0 + k * T.H: (55.1, -34.2 + 1.4 * k) for k in range(-6, 13)}
got = T.the_storm(times, found, where)
assert len(got) == 13 and all(p[0] == 55 for p in got.values()), got
print('ok')`;
  const py = resolvePython(), here = fileURLToPath(new URL('./stormtracker', import.meta.url));
  const r = spawnSync(py.cmd, ['-X', 'utf8', '-B', '-c', code, here], { env: { ...process.env, ...py.env }, encoding: 'utf8' });
  assert.equal(r.stdout?.trim(), 'ok', r.stderr);
});

/* ── the centre by the instruments (measured.py, 31 Dec 2026: the storm was farther south than every model had it) ── */
test('readings round the storm move its centre to where it is, few of them only a little, and the hours to come go with it', async () => {
  const { resolvePython } = await import('./python.js');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const code = `
import sys
sys.path.insert(0, sys.argv[1])
import numpy as np
import track as T, measured as M
la, lo = np.meshgrid(T.LA, T.LO, indexing='ij')
low = lambda a, b, deep: 1012 - deep * np.exp(-(T.dist(la, lo, a, b) / 420) ** 2) + .25 * (55 - la)
model = low(53.8, -16.8, 20)
real = low(53.4, -17.3, 21)
spots = [(53.1, -15.9), (51, -13.5), (55.4, -11.8), (49, -16.5), (51.2, -10.5), (52.7, -8.9), (54.6, -6.2), (57.5, -7.4), (48.7, -12.4), (59.1, -11.8)]
obs = [(a, b, float(M.on(real, np.array([a]), np.array([b]))[0])) for a, b in spots]
at = (53.8, -16.8, float(model.min()))
g = M.fit(model, at, obs)
assert T.dist(g[0], g[1], 53.4, -17.3) < 25 and g[5] < g[4], g
few = M.fit(model, at, obs[-2:])
assert T.dist(few[0], few[1], 53.8, -16.8) < 35 and few[3] > 1.4 * g[3], few
same = M.fit(real, (53.4, -17.3, float(real.min())), obs)
assert T.dist(same[0], same[1], 53.4, -17.3) < 3, same
t = T.at('2026-12-31T20:00Z')
assert abs(M.reading({'2026-12-31T19:50Z': 996.0, '2026-12-31T20:20Z': 993.0}, t) - 995) < .01
assert M.reading({'2026-12-31T19:50Z': 996.0}, t) is None and M.reading({'2026-12-31T20:00Z': 990.0, '2026-12-31T19:50Z': 1}, t) == 990
assert abs(M.sea_level(1000, 0, 5) - 1000.5) < .01 and 1000.5 < M.sea_level(1000, 100, 0) < 1001.8
assert T.carried(0) == (1, 1) and T.carried(5)[0] > .9 and T.carried(24) == (.7, .4)
print('ok')`;
  const py = resolvePython(), here = fileURLToPath(new URL('./stormtracker', import.meta.url));
  const r = spawnSync(py.cmd, ['-X', 'utf8', '-B', '-c', code, here], { env: { ...process.env, ...py.env }, encoding: 'utf8' });
  assert.equal(r.stdout?.trim(), 'ok', r.stderr);
});

/* the pictures of the tracker (31 Dec 2026): a phone ended the page when all of them stayed unpacked */
test('only the pictures asked for last are kept, and the others are handed back', async () => {
  const { fewPictures } = await import('../src/lib/fewPictures.js');
  const was = [globalThis.fetch, globalThis.createImageBitmap], open = new Set(), stopped = [], sizes = [];
  globalThis.fetch = async (url, { signal }) => { signal.addEventListener('abort', () => stopped.push(url)); if (url === 'none') return { ok: false, status: 404 }; return { ok: true, blob: async () => url }; };
  globalThis.createImageBitmap = async (file, o) => { sizes.push(o.resizeWidth || 0); const b = { file, close: () => open.delete(file) }; open.add(file); return b; };
  try {
    const p = fewPictures(3);
    for (let i = 0; i < 61; i += 1) assert.equal((await p.get(`a${i}`)).file, `a${i}`);
    assert.deepEqual([...open].sort(), ['a58', 'a59', 'a60']);
    assert.equal(p.size, 3);
    /* asked for again it is the newest, and the same one */
    assert.equal(await p.get('a58'), await p.get('a58'));
    await p.get('b');
    assert.deepEqual([...open].sort(), ['a58', 'a60', 'b']);
    /* dragged past: what is still on its way is stopped, and does not stay when it comes all the same */
    const many = Array.from({ length: 20 }, (_, i) => p.get(`c${i}`).then(() => 1, () => 0)), came = await Promise.all(many);
    assert.equal(came.reduce((a, b) => a + b), 3);
    assert.deepEqual([...open].sort(), ['c17', 'c18', 'c19']);
    assert.ok(stopped.includes('c0'));
    /* one that is not there is asked for again the next time */
    await assert.rejects(p.get('none'));
    assert.ok(p.size <= 3);
    /* a smaller one is another picture */
    assert.notEqual(await p.get('d'), await p.get('d', 1024));
    assert.deepEqual(sizes.slice(-2), [0, 1024]);
    p.clear();
    assert.equal(open.size, 0);
  } finally { [globalThis.fetch, globalThis.createImageBitmap] = was; }
});
