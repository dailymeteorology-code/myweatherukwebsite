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
