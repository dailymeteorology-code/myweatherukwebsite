/** What a site reachable from the internet allows visitors: whose address a request carries, the
    counting behind the sign-in limits. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { broadcastable, clientIp, exhausted, forget, note, visibleRows } from './entityAccess.js';

const req = (ip, headers = {}) => ({ socket: { remoteAddress: ip }, headers });

test('the tunnel on this PC passes the visitor on: its header is believed', () => {
  assert.equal(clientIp(req('127.0.0.1', { 'cf-connecting-ip': '81.2.69.160' })), '81.2.69.160');
  assert.equal(clientIp(req('::1', { 'x-forwarded-for': '81.2.69.160, 10.0.0.1' })), '81.2.69.160');
  assert.equal(clientIp(req('127.0.0.1')), '127.0.0.1');
});

test('a device on the network cannot fake its address with a header', () => {
  assert.equal(clientIp(req('192.168.1.20', { 'cf-connecting-ip': '1.2.3.4' })), '192.168.1.20');
  assert.equal(clientIp(req('192.168.1.20', { 'x-forwarded-for': '1.2.3.4' })), '192.168.1.20');
});

test('what is not published is for its maker and the admins alone', () => {
  const rows = [{ id: 'a', published: true }, { id: 'b', published: false, created_by_id: 'u1' }, { id: 'c' }, { id: 'd', is_published: false }];
  const ids = (user, entity = 'WeatherGraphic') => visibleRows(entity, rows, user).map((r) => r.id).join('');
  assert.equal(ids(null), 'ac');
  assert.equal(ids({ id: 'u1', role: 'user' }), 'abc');
  assert.equal(ids({ id: 'u2', role: 'admin' }), 'abcd');
  assert.equal(ids(null, 'NewsArticle'), 'ac');
  assert.equal(broadcastable('WeatherGraphic', rows[1]), null, 'nor told to the pages that are listening');
  assert.deepEqual(broadcastable('WeatherGraphic', rows[0]), rows[0]);
});

test('who made a record is told to its maker and the admins alone', () => {
  const row = { id: 'a', created_by: 'someone@example.com', created_by_id: 'u1', title: 'x' };
  assert.deepEqual(visibleRows('NewsArticle', [row], null)[0], { id: 'a', title: 'x' });
  assert.deepEqual(broadcastable('NewsArticle', row), { id: 'a', title: 'x' });
  assert.deepEqual(visibleRows('NewsArticle', [row], { id: 'u1', role: 'user' })[0], row);
  assert.deepEqual(visibleRows('NewsArticle', [row], { id: 'u9', role: 'admin' })[0], row);
  assert.equal(visibleRows('SiteSettings', [{ id: 's', universal_access_key: 'k', site_name: 'n' }], null)[0].universal_access_key, undefined);
});

test('failures are counted up to the limit, and forgiven on success', () => {
  const key = `test-${Math.random()}`;
  for (let i = 0; i < 4; i++) {
    assert.equal(exhausted('t', key, 5, 60e3), false);
    note('t', key);
  }
  note('t', key);
  assert.equal(exhausted('t', key, 5, 60e3), true, 'five failures: no more tries');
  forget('t', key);
  assert.equal(exhausted('t', key, 5, 60e3), false, 'forgotten: tries again');
});
