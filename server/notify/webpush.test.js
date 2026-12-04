/** Web Push (server/notify/webpush.js): a message encrypted for a subscription decrypts, on the browser's side of
    RFC 8291 (written out here independently), to exactly what was sent; the VAPID token verifies with the site's
    public key; only push services' addresses and well-formed keys are taken. */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { encrypt, loadKeys, cleanSubscription, validEndpoint } from './webpush.js';

const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();

/* a browser: its own key pair and auth secret */
function browser() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return {
    ecdh, auth,
    sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } },
  };
}

/* the browser's side: RFC 8188 record header, RFC 8291 key schedule */
function decrypt(b, body) {
  const salt = body.subarray(0, 16), rs = body.readUInt32BE(16), idlen = body[20];
  const asPub = body.subarray(21, 21 + idlen), sealed = body.subarray(21 + idlen);
  assert.equal(rs, 4096);
  const shared = b.ecdh.computeSecret(asPub);
  const uaPub = b.ecdh.getPublicKey();
  const prkKey = hmac(b.auth, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2, 'last-record delimiter');
  return plain.subarray(0, plain.length - 1).toString('utf8');
}

test('a message decrypts to what was sent, and differs every time', () => {
  const b = browser();
  const msg = JSON.stringify({ title: 'Rain starting soon', body: 'Light rain from about 14:20 — “in 15 minutes”', url: '/LocationWeather' });
  const one = encrypt(b.sub, msg), two = encrypt(b.sub, msg);
  assert.equal(decrypt(b, one), msg);
  assert.equal(decrypt(b, two), msg);
  assert.notDeepEqual(one, two);
  assert.throws(() => decrypt(browser(), one));                  // another browser cannot read it
});

test('the site key is made once, kept, and its VAPID token verifies', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vapid-'));
  const k1 = loadKeys(dir), k2 = loadKeys(dir);
  assert.equal(k1.publicKey, k2.publicKey);
  assert.equal(Buffer.from(k1.publicKey, 'base64url').length, 65);
  /* the token, as sendWebPush builds it: signed with the private key, checked with the public one */
  const { sendWebPush } = await import('./webpush.js');
  let seen = null;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => { seen = { url, init }; return new Response('', { status: 201 }); };
  try {
    const r = await sendWebPush(k1, browser().sub, { title: 't' }, { ttl: 60 });
    assert.equal(r.ok, true);
  } finally { globalThis.fetch = real; }
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(seen.init.headers.Authorization);
  assert.ok(m);
  assert.equal(m[4], k1.publicKey);
  const claims = JSON.parse(Buffer.from(m[2], 'base64url'));
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.ok(claims.exp > Date.now() / 1000);
  const raw = Buffer.from(k1.publicKey, 'base64url');
  const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')));
  assert.equal(seen.init.headers['Content-Encoding'], 'aes128gcm');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('only push services, and only well-formed keys', () => {
  assert.equal(validEndpoint('https://fcm.googleapis.com/fcm/send/x'), true);
  assert.equal(validEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x'), true);
  assert.equal(validEndpoint('https://wns2-par02p.notify.windows.com/w/?token=x'), true);
  assert.equal(validEndpoint('https://web.push.apple.com/abc'), true);
  assert.equal(validEndpoint('http://fcm.googleapis.com/x'), false);
  assert.equal(validEndpoint('https://127.0.0.1/x'), false);
  assert.equal(validEndpoint('https://evil.example/fcm.googleapis.com'), false);
  assert.equal(validEndpoint('https://fcm.googleapis.com.evil.example/x'), false);
  const b = browser();
  assert.ok(cleanSubscription(b.sub));
  assert.equal(cleanSubscription({ ...b.sub, keys: { ...b.sub.keys, auth: 'short' } }), null);
});
