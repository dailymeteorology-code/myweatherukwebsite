import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createLivestream, put } from './livestream/index.js';

const fresh = () => createLivestream({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-live-')) });
const guest = (L, as, more = {}) => { const heard = []; const c = L.join({ as, send: (o) => heard.push(JSON.parse(JSON.stringify(o))), end: () => heard.push('ended'), ...more }); return { c, heard }; };

test('a value goes to its place, and nowhere it may not', () => {
  const s = {};
  assert.ok(put(s, ['scenes', 'a', 'name'], 'Radar'));
  assert.equal(s.scenes.a.name, 'Radar');
  assert.ok(put(s, ['scenes', 'a'], null));
  assert.deepEqual(s, { scenes: {} });
  assert.equal(put(s, ['__proto__', 'x'], 1), false);
  assert.equal(put(s, ['a', 'constructor', 'y'], 1), false);
  assert.equal(put(s, [], 1), false);
  assert.equal({}.x, undefined);
});

test('each link does its own thing only', () => {
  const L = fresh(), k = L.keys();
  assert.ok(L.may(k.hub, 'stage') && L.may(k.hub, 'panel') && L.may(k.camera, 'camera') && L.may(k.screen, 'screen'));
  assert.ok(!L.may(k.camera, 'stage') && !L.may(k.camera, 'screen') && !L.may(k.screen, 'panel') && !L.may('', 'camera') && !L.may(undefined, 'stage'));
});

test('what one window changes the others hear, but not a phone', () => {
  const L = fresh(), stage = guest(L, 'stage'), panel = guest(L, 'panel'), cam = guest(L, 'camera', { device: 'd1', name: 'iPhone' });
  assert.equal(L.change(panel.c, [{ n: '1', p: ['live'], v: 'radar' }]), 200);
  assert.deepEqual(stage.heard.at(-1), { k: 'op', ops: [{ n: '1', p: ['live'], v: 'radar' }] });
  assert.notEqual(panel.heard.at(-1).k, 'op');
  assert.ok(!cam.heard.some((h) => h.k === 'op' || h.show));
  assert.equal(L.change(cam.c, [{ p: ['live'], v: 'x' }]), 400);
  assert.equal(L.show().live, 'radar');
  assert.equal(guest(L, 'screen').heard[0].show.live, 'radar');
});

test('a phone speaks with the windows, not with another phone', () => {
  const L = fresh(), stage = guest(L, 'stage'), panel = guest(L, 'panel'), a = guest(L, 'camera', { device: 'a' }), b = guest(L, 'camera', { device: 'b' });
  assert.equal(L.pass(a.c, stage.c.id, { sdp: 1 }), 200);
  assert.equal(stage.heard.at(-1).data.sdp, 1);
  assert.equal(L.pass(a.c, b.c.id, {}), 403);
  assert.equal(L.pass(panel.c, a.c.id, { do: 'lens' }), 200);
  assert.deepEqual(a.heard[0].who, [{ id: stage.c.id, as: 'stage' }, { id: panel.c.id, as: 'panel' }]);
  assert.ok(!a.heard.some((h) => h.k === 'who'));             // nor does it hear of the other phone
  assert.equal(L.from({ id: a.c.id, pass: 'guess' }), null);
});

test('a phone back again takes its own place, and new links shut the old ones', () => {
  const L = fresh(), old = L.keys(), one = guest(L, 'camera', { device: 'x' });
  guest(L, 'camera', { device: 'x' });
  assert.equal(L.count(), 1);
  assert.equal(one.heard.at(-1), 'ended');
  const next = L.renew();
  assert.equal(L.count(), 0);
  assert.ok(next.camera !== old.camera && next.screen !== old.screen && next.hub === old.hub && !L.may(old.camera, 'camera'));
});

test('the show is there again after a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-live-')), L = createLivestream({ dir }), s = guest(L, 'stage');
  L.change(s.c, [{ p: ['theme', 'festive'], v: 'christmas' }]); L.save();
  const M = createLivestream({ dir });
  assert.equal(M.show().theme.festive, 'christmas');
  assert.deepEqual(M.keys(), L.keys());
});

test('a window that no longer answers is let go, and makes room', () => {
  let t = 1e6; const L = createLivestream({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-live-')), now: () => t }), first = guest(L, 'stage'), old = Array.from({ length: 7 }, () => guest(L, 'stage'));
  assert.equal(guest(L, 'stage').c, null);                    // eight are there
  t += 60e3; L.call(); assert.ok(first.heard.some((h) => h.k === 'here')); assert.ok(L.from({ id: first.c.id, pass: first.c.pass }));
  t += 60e3; L.call();
  assert.equal(L.count(), 1); assert.equal(old[0].heard.at(-1), 'ended');
  assert.ok(guest(L, 'stage').c);
});

/* ── what plays, the warnings and the away mode (31 Dec 2026) ── */
import { crossOf, after, awayShow, readSecs, flowing, newest, pairAt, pickRun, played, round, timeOf, wanted, warnKey } from '../src/components/livestream/air.js';
import { wayNow } from '../src/components/livestream/motion.js';
import { between, drawIsobars, finer, net } from '../src/components/livestream/isobars.js';
import { PIECES, heardIn, keepOn, playingNow, wantsMusic } from '../src/components/livestream/music.js';
const T0 = Date.UTC(2026, 11, 31, 12), M = 6e4, frames = [...Array(20)].map((_, i) => ({ valid: T0 - 90 * M + i * 15 * M, kind: i <= 6 ? 'radar' : 'ahead' }));

test('an old show without a time is live, and what plays keeps to its two ends', () => {
  assert.equal(timeOf({ play: true }).mode, 'live');
  const T = timeOf({ time: { mode: 'play', from: -60, to: 0, speed: 1, since: T0 } }), l = played(frames, T, T0);
  assert.ok(l.length >= 4 && l.every((f) => f.valid >= T0 - 61 * M && f.valid <= T0 + 1), JSON.stringify(l.map((f) => (f.valid - T0) / M)));
  assert.equal(newest(frames), 6);
});

test('playing, the time runs on without a jump, waits where the radar ends, and goes back only while the weather is faded out', () => {
  const T = timeOf({ time: { mode: 'play', from: -90, to: 195, speed: 1, since: T0 } }), l = played(frames, T, T0); let was = null, still = 0, turns = 0;
  for (let t = T0; t < T0 + 3e4; t += 16) {
    const f = flowing(l, T, t), [i, u] = pairAt(l, f.ms); assert.ok(f.ms >= l[0].valid && f.ms <= l.at(-1).valid && u >= 0 && u <= 1 && i < l.length);
    if (was) { if (f.ms < was.ms) { turns += 1; assert.ok(was.fade < 0.1 && f.fade < 0.1, `${was.fade} ${f.fade}`); } else { assert.ok(f.ms - was.ms < 2.5 * M, String(f.ms - was.ms)); if (f.ms === l[newest(l)].valid) still += 16; } }
    was = f;
  }
  assert.ok(turns >= 1 && still > 700, `${turns} ${still}`);
  assert.deepEqual(pairAt(l, l[2].valid), [2, 0]); assert.equal(flowing(l, T, T0 - 5000).ms, l[0].valid);
});

test('the way the rain goes is found from two pictures, and between two hours a storm has one centre', () => {
  const head = { lo: 0, hi: 128, scale: 'sqrt', dx: 2000, nx: 500, ny: 500, x0: 0, y0: 1e6 }, spots = [[180, 200, 14], [260, 320, 20], [330, 150, 10], [120, 380, 16]];
  const at = (dx, dy) => { const q = new Uint8Array(250000); for (let j = 0; j < 500; j += 1) for (let i = 0; i < 500; i += 1) for (const [x, y, r] of spots) { const d = Math.hypot(i - x - dx, j - y - dy); if (d < r * 2) q[j * 500 + i] = Math.max(q[j * 500 + i], Math.round(150 * Math.exp(-((d / r) ** 2)))); } return { head, q }; };
  const w = wayNow(at(0, 0), at(30, 12), 1), n = Math.round((520e3 - w.x0) / w.step), m = Math.round((w.y0 - 360e3) / w.step), k = (m * w.nx + n) * 2;      // 60 km east and 24 km south in the hour
  assert.ok(Math.abs(w.d[k] - 60) < 6 && Math.abs(w.d[k + 1] + 24) < 6, `${w.d[k]} ${w.d[k + 1]}`);
  const low = (la, lo) => finer({ la: 60, lo: -20, d: 0.5, nx: 61, ny: 41, at: [la, lo], q: [...Array(41 * 61)].map((_, i) => Math.round((110 - 40 * Math.exp(-(((60 - Math.floor(i / 61) * 0.5 - la) / 2) ** 2 + ((-20 + (i % 61) * 0.5 - lo) / 3) ** 2))) * 10)) });
  const A = low(52, -9), B = low(51, -5); let best = 1e9, where = null; for (let la = 48; la < 56; la += 0.25) for (let lo = -14; lo < 0; lo += 0.25) { const p = between(A, B, 0.5, la, lo); if (p < best) { best = p; where = [la, lo]; } }
  assert.deepEqual(where, [51.5, -7]); assert.ok(Math.abs(best - 970) < 1.5, String(best)); assert.equal(between(A, B, 0, 52, -9), between(A, null, 0, 52, -9));
});

test('a pressure line has no gap where the pressure is exactly its own', () => {
  const lines = []; class P { moveTo(x, y) { this.p = [x, y]; } lineTo(x, y) { lines.push([this.p, [x, y]]); } } const had = globalThis.Path2D; globalThis.Path2D = P;
  const g = new Proxy({}, { get: () => () => {}, set: () => true }), map = { getSize: () => ({ x: 400, y: 400 }), getZoom: () => 7, getBounds: () => ({ getWest: () => 0, getEast: () => 8, getNorth: () => 58, getSouth: () => 50 }), latLngToContainerPoint: ([la, lo]) => ({ x: lo * 50, y: (58 - la) * 50 }) };
  drawIsobars(g, map, { la: 58, lo: 0, d: 1, nx: 9, ny: 9, at: [54, 4], p: Float32Array.from({ length: 81 }, (_, i) => 984 + [-3, -1, 0, 0, 0, 0, 1, 3, 3][Math.floor(i / 9)] + (i % 9 === 4 ? 0 : -0.5)) }, null, 0); globalThis.Path2D = had;
  const ends = new Map(); for (const l of lines) for (const [x, y] of l) { const k = `${x.toFixed(2)} ${y.toFixed(2)}`; ends.set(k, (ends.get(k) || 0) + 1); }
  assert.ok(lines.length > 8); for (const [k, n] of ends) { const [x, y] = k.split(' ').map(Number); assert.ok(n % 2 === 0 || x < 1 || x > 399 || y < 1 || y > 399, `${k}: ${n}`); }
});

test('the snow is of the newest run that reaches far enough ahead, not of one much older', () => {
  const run = (h, to) => ({ run: new Date(T0 - h * 36e5).toISOString(), complete: true, steps: [...Array(to + 1).keys()] });
  assert.equal(pickRun([run(1, 12), run(2, 12), run(3, 117)], T0).steps.length, 118);
  assert.equal(pickRun([run(1, 12), run(6, 117)], T0).steps.length, 13);
  assert.equal(pickRun([run(1, 30), run(3, 117)], T0).steps.length, 31);
  assert.equal(pickRun([{ ...run(1, 25), complete: false }, run(4, 117)], T0).steps.length, 26);      // still coming in, and far enough already
  assert.equal(pickRun([{ ...run(1, 9), complete: false }, run(4, 117)], T0).steps.length, 118);
});

test('the snow is where it lies, and from the low’s coming in Wales and the south', () => {
  const quiet = { now: T0, storm: null, models: 0, warnings: [], strikes: 0, snow: 3, gust: 0, cams: 0 }, ids = (W) => round(W).filter((p) => p.part === 'snow').map((p) => p.id);
  const track = (h) => ({ name: 'Storm Éric', track: [...Array(40)].map((_, i) => ({ ms: T0 + (i - 6) * 36e5, lat: 51.3, lon: -5.2 + (i - 6 - h) * 1.6, hpa: 980 })) });
  assert.deepEqual(ids(quiet), ['snow']);
  assert.deepEqual(ids({ ...quiet, coming: 2, storm: track(9) }), ['snow', 'snow-south']);
  assert.deepEqual(ids({ ...quiet, coming: 0, storm: track(2) }), ['snow-south']);
  assert.ok(awayShow({ scenes: {}, over: {}, map: { layers: {} } }, round({ ...quiet, storm: track(2) }).find((p) => p.key === 'south'), { ...quiet, storm: track(2) }, 1, T0).map.view.radar[0] < 53);
});

const warn = (id, severity, a, b) => ({ id, severity, type: 'Wind', validFrom: new Date(T0 + a * 60 * M).toISOString(), validTo: new Date(T0 + b * 60 * M).toISOString() });
test('a warning stays until it has been read to its end', () => {
  const T = Date.UTC(2026, 11, 31, 12), short = { id: 's', severity: 'Yellow', type: 'Ice', validFrom: new Date(T).toISOString(), validTo: new Date(T + 36e5).toISOString(), description: 'Icy patches.' };
  const long = { ...short, id: 'l', furtherDetails: Array(370).fill('word').join(' '), whatToExpect: ['Some roads closed'], areas: [{ region: 'Wales', authorities: ['Gwynedd', 'Powys'] }] };
  assert.equal(readSecs(short), 14);
  assert.ok(readSecs(long) >= 100 && readSecs(long) < 115, String(readSecs(long)));
  const of = (pace) => round({ now: T, storm: null, models: 0, warnings: [short, long], strikes: 0, snow: 0, gust: 0, cams: 0 }, {}, pace).filter((p) => p.part === 'warnings').map((p) => p.secs);
  assert.deepEqual(of(1), [readSecs(short) + 3, readSecs(long) + 3]);
  assert.ok(of(1.5)[1] > readSecs(long) / 1.5);                              // faster, never cut off
});
test('only the warnings that were asked for', () => {
  const all = [warn('a', 'Yellow', -1, 5), warn('b', 'Amber', 6, 9)];
  assert.equal(wanted(all, {}, T0).length, 2);
  assert.deepEqual(wanted(all, { least: 2 }, T0).map((w) => w.id), ['b']);
  assert.deepEqual(wanted(all, { when: 'now' }, T0).map((w) => w.id), ['a']);
  assert.deepEqual(wanted(all, { off: { [warnKey(all[0])]: true } }, T0).map((w) => w.id), ['b']);
});

test('the away mode shows only what there is, goes round, and leaves the user’s own show as it is', () => {
  const quiet = { now: T0, storm: null, models: 0, warnings: [], strikes: 0, snow: 0, gust: 0, cams: 0 };
  assert.deepEqual(round(quiet).map((p) => p.id), ['radar']);
  assert.deepEqual(round(quiet, { radar: true }).map((p) => p.id), ['radar']);
  const W = { ...quiet, warnings: [warn('a', 'Yellow', -1, 5)], strikes: 3, snow: 2, cams: 1, devices: ['d1'] }, l = round(W);
  assert.deepEqual(l.map((p) => p.part), ['radar', 'warnings', 'lightning', 'snow', 'cameras']);
  assert.equal(after(l, l.at(-1).id).id, 'radar');
  assert.equal(after(round(quiet), l[1].id, l).id, 'radar');
  const show = { live: 'x', scenes: { x: { name: 'Mine', layout: 'full', slots: {} } }, order: ['x'], over: { a: { type: 'logo', on: true }, b: { type: 'headline', on: true } }, map: { view: { radar: [54, -3, 7] }, layers: {} } }, was = JSON.stringify(show);
  for (const p of l) { const s = awayShow(show, p, W, 1, T0); assert.ok(s.scenes[s.live] && s.over.a && !s.over.b); }
  assert.equal(JSON.stringify(show), was);
});

test('a change in the away mode has three steps: the cards leave, the map moves, the new cards come', () => {
  const W = { now: T0, storm: null, models: 0, warnings: [warn('a', 'Yellow', -1, 5)], strikes: 3, snow: 2, gust: 0, cams: 0 }, l = round(W), show = { live: 'x', scenes: { x: { layout: 'full', slots: {} } }, order: ['x'], over: {}, map: { layers: {} } };
  for (const p of l) {
    const words = (phase) => { const x = awayShow(show, p, W, 1, T0, { phase }); return Object.values(x.over).filter((o) => o.type !== 'ticker').length + (x.read ? 1 : 0); };
    assert.ok(words('say') > 0, p.id); assert.equal(words('move'), 0, p.id); assert.equal(words('leave'), 0, p.id);
  }
  assert.equal(crossOf('snow'), 'flakes'); assert.ok(!crossOf('snow', 'smooth')); assert.ok(!crossOf('radar'));
});

test('the music: the same piece at the same moment for everyone, all of them in turn, never one twice running', () => {
  const M = { since: T0, first: 'west-wind' }, heard = [];
  assert.deepEqual(playingNow(M, T0).piece.id, 'west-wind'); assert.equal(playingNow(M, T0 + 30e3).at, 30);
  for (let t = T0, i = 0; i < 40; i += 1) { const p = playingNow(M, t + 1); heard.push(p.piece.id); t = p.start + (p.piece.secs - 2.5) * 1000; assert.equal(playingNow(M, t + 1).piece.id, p.next.id); }
  for (let i = 1; i < heard.length; i += 1) assert.notEqual(heard[i], heard[i - 1]);
  for (let i = 0; i < 40; i += PIECES.length) assert.equal(new Set(heard.slice(i, i + PIECES.length)).size, PIECES.length);
  /* one is left out while another plays: that one goes on where it is */
  const at = T0 + 6e5, was = playingNow(M, at), other = PIECES.find((p) => p.id !== was.piece.id).id, more = { off: { [other]: true } }, then = { ...M, ...more }; for (const [[, k], v] of keepOn(M, more, at)) then[k] = v;
  assert.equal(playingNow(then, at).piece.id, was.piece.id); assert.ok(Math.abs(playingNow(then, at).at - was.at) < 0.01);
  const two = { since: T0, off: Object.fromEntries(PIECES.slice(2).map((p) => [p.id, true])) }; assert.notEqual(playingNow(two, T0).piece.id, playingNow(two, T0).next.id);
  assert.ok(playingNow({}, T0).piece); assert.ok(wantsMusic({ away: { on: true } }) && !wantsMusic({}) && wantsMusic({ music: { when: 'always' } }) && !wantsMusic({ away: { on: true }, music: { when: 'off' } }));
});

test('one window is heard: OBS while it has the stream, otherwise the stream’s own window', () => {
  const stage = { id: 's', as: 'stage', since: 5 }, obs = { id: 'o', as: 'screen', since: 9 }, panel = { id: 'p', as: 'panel', since: 1 };
  assert.equal(heardIn([panel], stage), 's'); assert.equal(heardIn([panel, obs], stage), 'o'); assert.equal(heardIn([panel, stage], obs), 'o');
  assert.equal(heardIn([stage], { ...stage, id: 't', since: 7 }), 's');
});

/* ── at once, by the server's clock, and nothing beside the picture (31 Dec 2026, the user: "auto updates as soon as new data is in") ── */
import { createNews } from './livestream/news.js';
import { clockIs, nowMs, onNews, tellNews } from '../src/components/livestream/clock.js';
import { saysOf, within } from '../src/components/livestream/air.js';

test('news is told when something has changed, once, and nobody is asked while no window is open', async () => {
  let newest = 1, open = false, t = 0, asked = 0; const told = [];
  const N = createNews({ sources: { radar: ['/r', 5000, (j) => j.n] }, read: async () => { asked += 1; return { n: newest }; }, tell: (x) => told.push(x), open: () => open, now: () => t });
  await N.tick(); assert.equal(asked, 0);
  open = true; await N.tick(); assert.equal(asked, 1); assert.deepEqual(told, []);                 // what there was is not news
  newest = 2; t += 1000; await N.tick(); assert.equal(asked, 1);
  t += 5000; await N.tick(); assert.deepEqual(told, [['radar']]);
  t += 5000; await N.tick(); assert.equal(told.length, 1);
});
test('an answer that fails is no news, and the next good one is judged by the last good one', async () => {
  let t = 0, bad = false; const told = [], N = createNews({ sources: { storm: ['/s', 1, (j) => j.n] }, read: async () => { if (bad) throw new Error('502'); return { n: 1 }; }, tell: (x) => told.push(x), open: () => true, now: () => t });
  await N.tick(); bad = true; t += 9; await N.tick(); bad = false; t += 9; await N.tick(); assert.deepEqual(told, []);
});
test('the windows are told the time and the news, the cameras only the time', () => {
  const L = fresh(), a = guest(L, 'stage'), cam = guest(L, 'camera'); L.news(['radar']); L.call();
  assert.deepEqual(a.heard.find((m) => m.k === 'news'), { k: 'news', of: ['radar'] }); assert.ok(!cam.heard.some((m) => m.k === 'news'));
  assert.ok(Math.abs(a.heard.find((m) => m.k === 'here').now - Date.now()) < 2000);
});
test('a computer whose clock is slow goes by the server’s, and a moment on the way is no difference', () => {
  clockIs(Date.now() + 27 * M); assert.ok(Math.abs(nowMs() - Date.now() - 27 * M) < 50);
  clockIs(Date.now() + 27 * M - 900); assert.ok(Math.abs(nowMs() - Date.now() - 27 * M) < 50);
  clockIs(Date.now() + 300); assert.equal(Math.abs(nowMs() - Date.now()) < 5, true);
  let n = 0; const off = onNews('snow', () => { n += 1; }); tellNews(['radar']); tellNews(['snow']); tellNews(); off(); tellNews(); assert.equal(n, 2);
});
test('the storm’s map stays inside the satellite’s picture, however far out it was asked for', () => {
  const box = [-48, 25, 50, 70], Y = (d) => Math.log(Math.tan(Math.PI / 4 + (d * Math.PI) / 360));
  for (const v of [[55, -14, 3.6], [66, -40, 5], [30, 45, 6], [54, -6, 8]]) {
    const [lat, lon, z] = within(v, box), px = 256 * 2 ** z, x = (960 / px) * 360, y = (540 / px) * 2 * Math.PI;
    assert.ok(lon - x >= -48.02 && lon + x <= 50.02 && Y(lat) - y >= Y(25) - 1e-3 && Y(lat) + y <= Y(70) + 1e-3, String(v)); assert.ok(z >= v[2]);
  }
  assert.deepEqual(within([54, -6, 8], box), [54, -6, 8]);
});
test('a warning that is over goes, and its words have no list of places', () => {
  const w = (from, to) => ({ id: `${from}`, level: 'yellow', type: 'snow', start: new Date(from).toISOString(), end: new Date(to).toISOString(), description: 'Snow is likely.', areas: [{ region: 'Wales', authorities: ['Cardiff'] }] });
  assert.equal(wanted([w(T0 - 9 * M, T0 - M)], {}, T0).length, 0);
  assert.ok(!JSON.stringify(saysOf(w(T0, T0 + 60 * M))).includes('Cardiff'));
});
test('the camera over the map stays on in the away mode', () => {
  const s = awayShow({ over: { c: { type: 'cam', on: true, in: 'radar' }, t: { type: 'towns', on: true } }, scenes: {}, order: [] }, { part: 'radar', key: '', secs: 20 }, { now: T0, warnings: [] }, 1, T0);
  assert.equal(s.over.c.in, 'all'); const low = { over: { c: { type: 'cam', on: true, x: 4, y: 85, hang: 'bl' } }, scenes: {}, order: [] }, at = (part) => awayShow(low, { part, key: '', secs: 20 }, { now: T0, warnings: [] }, 1, T0).over.c.hang; assert.deepEqual([at('radar'), at('ahead'), at('warnings')], ['cl', 'bc', 'bl']); assert.equal(s.over.t, undefined);
});

/* ── the chance of snow (31 Dec 2026, the user: "a auto play layer which shows the percentage risk of snow across the UK, then … midlands, south and wales") ── */
import { made } from '../src/components/livestream/air.js';
import { AREAS, inPart, ofUk } from '../src/components/livestream/model.js';
test('the chance of snow comes on for the whole UK and then closer, and only while there is one', () => {
  const ids = (odds) => round({ now: T0, warnings: [], odds }).map((p) => p.id);
  assert.deepEqual(ids({ uk: 49, part: 42 }), ['radar', 'snowrisk-uk', 'snowrisk-part']); assert.deepEqual(ids({ uk: 30, part: 2 }), ['radar', 'snowrisk-uk']); assert.deepEqual(ids({ uk: 3, part: 1 }), ['radar']);
  const W = { now: T0, warnings: [], odds: { uk: 49, part: 42, until: T0 + 27 * 60 * M } }, all = made({ part: 'snowrisk', key: 'uk' }, W, T0), near = made({ part: 'snowrisk', key: 'part' }, W, T0);
  assert.ok(near.map.view.radar[2] > all.map.view.radar[2] + 0.7); assert.equal(near.map.layers.risk, true); assert.equal(near.map.layers.radar, false);
  assert.equal(near.over.side.area, AREAS[1]); assert.equal(near.over.words.text, 'The Midlands, the south and Wales, until Friday 15:00');
});
test('Luton, Cardiff and Norwich are in the closer part, Leeds is not; Dublin and Letterkenny are not UK towns, Derry is', () => {
  assert.ok(inPart(51.88, -0.42) && inPart(51.48, -3.18) && inPart(52.63, 1.3) && !inPart(53.8, -1.55));
  const t = (lat, lon) => ofUk({ n: 90000, lat, lon }); assert.ok(!t(53.35, -6.26) && !t(54.95, -7.73) && !t(54.0, -6.4) && t(54.997, -7.32) && t(54.6, -5.93) && t(50.27, -5.05));
});

test('two monitors: the data screen goes with the map, and nothing stands on both', async () => {
  const { secondOf, mapOnly, phaseOf, crossed, otherOf, dataOpen } = await import('../src/components/livestream/two.js');
  const S = { live: 'radar', scenes: { radar: { slots: { 0: { type: 'radar' } } }, storm: { slots: { 0: { type: 'storm' } } } }, map: { layers: {}, view: { radar: [57, -4, 7] } }, over: { a: { type: 'snow', on: true }, b: { type: 'logo', on: true } } };
  assert.equal(secondOf(S).page, 'cities'); assert.equal(secondOf({ ...S, live: 'storm' }).page, 'storm');
  const snow = { ...S, map: { ...S.map, layers: { snow: true } } }; assert.deepEqual(secondOf(snow), { page: 'snow', key: null, view: [57, -4, 7] });
  assert.deepEqual(Object.keys(mapOnly(snow).over), ['b']); assert.equal(mapOnly(S), S);
  assert.deepEqual(secondOf({ ...S, read: 'w1' }), { page: 'warning', key: 'w1' });
  const away = { ...S, away: { on: true, now: { id: 'warnings-w2', part: 'warnings', key: 'w2', phase: 'move', cross: null } } };
  assert.deepEqual(secondOf(away), { page: 'warning', key: 'w2' }); assert.equal(phaseOf(away), 'move'); assert.equal(crossed(away, 'radar'), false);
  assert.equal(phaseOf({ ...away, two: { shows: 'storm' } }), 'say'); assert.equal(secondOf({ ...away, two: { shows: 'storm' } }).page, 'storm');
  assert.equal(crossed({ ...S, trans: { pick: 'strike' } }, 'storm'), true); assert.equal(crossed({ ...S, trans: { pick: 'cut' } }, 'storm'), false); assert.equal(crossed(S, 'radar'), false);
  const A = { left: 0, top: 0, width: 1920, height: 1080 }, B = { left: 1920, top: 0, width: 2560, height: 1440 };
  assert.equal(otherOf([A, B], [900, 500]), B); assert.equal(otherOf([A, B], [2500, 500]), A); assert.equal(otherOf([A], [900, 500]), null);
  assert.equal(dataOpen([{ as: 'stage', device: 'abc' }]), false); assert.equal(dataOpen([{ as: 'stage', device: 'data' }]), true);
});

test('two monitors: in the away mode the map has its whole screen and no cards of numbers', () => {
  const track = Array.from({ length: 40 }, (_, i) => ({ ms: T0 + (i - 10) * 36e5, lat: 51, lon: -14 + i * 0.5, hpa: 980, gust: 60 })), W = { now: T0, storm: { name: 'Storm X', track }, models: 5, views: {} };
  for (const part of ['now', 'models', 'near', 'snow', 'wind', 'lightning']) { assert.ok(made({ part }, W, T0).over.side, part); assert.equal(made({ part }, { ...W, two: true }, T0).over.side, undefined, part); assert.ok(made({ part }, { ...W, two: true }, T0).over.words, part); }
});

test('the music is never given to the data screen', () => {
  assert.equal(heardIn([{ id: 'd', as: 'stage', device: 'data', since: 1 }], { id: 'm', as: 'stage', since: 5 }), 'm');
});

test('the isobars of a net of places are those of its places one by one', () => {
  const field = (la, lo, k) => ({ at: [la, lo], la: 65, lo: -30, d: 0.5, nx: 81, ny: 61, p: Float32Array.from({ length: 81 * 61 }, (_, n) => 1010 - 40 * Math.exp(-(((65 - Math.floor(n / 81) * 0.5 - la) / 5) ** 2 + ((-30 + (n % 81) * 0.5 - lo) / k) ** 2))) }), A = field(50, -14, 8), B = field(51, -10, 7);
  const la = (j) => 60 - j * 0.7, lo = (i) => -25 + i * 0.9, f = net(A, B, 0.37, la, 20, lo, 30);
  for (let j = 0; j < 20; j += 1) for (let i = 0; i < 30; i += 1) assert.ok(Math.abs(f(la(j), lo(i), j, i) - between(A, B, 0.37, la(j), lo(i))) < 1e-6);
});

test('work done a piece at a time gives what it gives at once, and without a helper there is none to ask', async () => {
  const { inTurns, beside } = await import('../src/components/livestream/side.js');
  assert.equal(await inTurns((function* go() { let s = 0; for (let i = 0; i < 40; i += 1) { s += i; yield; } return s; })(), 0.01), 780); assert.equal(beside('way', {}), null);
});

test('the ground of the map: the tiles that are seen and no others, and its colours those of the filters', async () => {
  const { tilesOf, TONES } = await import('../src/components/livestream/land.js');
  const l = tilesOf(256 * 30, 256 * 20, 512, 256, 6, 6); assert.deepEqual(l.map((t) => t.join()).sort(), ['30,20', '31,20']);
  const all = tilesOf(7812, 5211, 1920, 1080, 6.4, 6), k = 256 * 2 ** 0.4; assert.equal(new Set(all.map(String)).size, all.length);
  for (const [x, y] of all) assert.ok(x * k < 7812 + 1920 && (x + 1) * k > 7812 && y * k < 5211 + 1080 && (y + 1) * k > 5211);
  for (const m of [TONES.hue(178), TONES.full(2.6), TONES.hue(0), TONES.full(1)]) for (let r = 0; r < 3; r += 1) assert.ok(Math.abs(m[r * 3] + m[r * 3 + 1] + m[r * 3 + 2] - 1) < 0.002);      // (grey stays grey)
  assert.ok(TONES.hue(0).every((v, i) => Math.abs(v - (i % 4 === 0 ? 1 : 0)) < 1e-9));
});
