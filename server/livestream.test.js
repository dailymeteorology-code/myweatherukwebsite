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
import { crossOf, after, awayShow, readSecs, newest, played, playing, round, timeOf, wanted, warnKey } from '../src/components/livestream/air.js';
import { PIECES, heardIn, keepOn, playingNow, wantsMusic } from '../src/components/livestream/music.js';
const T0 = Date.UTC(2026, 11, 31, 12), M = 6e4, frames = [...Array(20)].map((_, i) => ({ valid: T0 - 90 * M + i * 15 * M, kind: i <= 6 ? 'radar' : 'ahead' }));

test('an old show without a time is live, and what plays keeps to its two ends', () => {
  assert.equal(timeOf({ play: true }).mode, 'live');
  const T = timeOf({ time: { mode: 'play', from: -60, to: 0, speed: 1, since: T0 } }), l = played(frames, T, T0);
  assert.ok(l.length >= 4 && l.every((f) => f.valid >= T0 - 61 * M && f.valid <= T0 + 1), JSON.stringify(l.map((f) => (f.valid - T0) / M)));
  assert.equal(newest(frames), 6);
  assert.deepEqual(playing(l, T, T0 + 4000), playing(l, T, T0 + 4000));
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
