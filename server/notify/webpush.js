/* Web Push, written out with Node's own crypto (4 Dec 2026): no package to install. It sends a notification to a
   browser that subscribed on the Notifications page (Chrome, Edge, Firefox on a computer or Android; Safari on a
   Mac; an iPhone or iPad once MyWeatherUK is on the Home Screen).

     the site's key pair   VAPID (RFC 8292): an ES256-signed token says the message is from this site, and the
                           browser only accepts messages signed with the key it subscribed with. Made once and kept
                           in DATA/vapid.json (mode 600, never in git); a new one would silently end every
                           subscription, so it is only ever made when none exists.
     the message           encrypted for that one browser (RFC 8291, aes128gcm): only it can read it, the push
                           service in between (Google, Mozilla, Microsoft, Apple) cannot.

   Only the push services' own addresses are ever posted to (PUSH_HOSTS), so a subscription cannot point the server
   at anything else. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s || ''), 'base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

const PUSH_HOSTS = [
  /(^|\.)fcm\.googleapis\.com$/, /(^|\.)android\.googleapis\.com$/,      // Chrome, Edge on Android, Opera, Brave, Samsung
  /(^|\.)push\.services\.mozilla\.com$/,                                  // Firefox
  /(^|\.)notify\.windows\.com$/,                                          // Edge on Windows
  /(^|\.)push\.apple\.com$/,                                              // Safari: Mac, iPhone and iPad (web.push.apple.com)
];

/** Is this a push service's address (https, a known host)? */
export function validEndpoint(u) {
  try {
    const x = new URL(String(u));
    return x.protocol === 'https:' && !x.username && !x.password && PUSH_HOSTS.some((r) => r.test(x.hostname));
  } catch { return false; }
}

/** A browser's subscription, checked: { endpoint, keys: { p256dh, auth } } or null. */
export function cleanSubscription(s) {
  const endpoint = String(s?.endpoint || '');
  const p256dh = String(s?.keys?.p256dh || ''), auth = String(s?.keys?.auth || '');
  if (!validEndpoint(endpoint) || endpoint.length > 1000) return null;
  if (unb64u(p256dh).length !== 65 || unb64u(auth).length !== 16) return null;
  try { crypto.ECDH.convertKey(unb64u(p256dh), 'prime256v1', undefined, undefined, 'uncompressed'); } catch { return null; }   // 65 bytes, but no key
  return { endpoint, keys: { p256dh, auth } };
}

/** The site's key pair (and the key that signs the lightning-map links), made the first time. */
export function loadKeys(dir) {
  const f = path.join(dir, 'vapid.json');
  try {
    const k = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (k.publicKey && k.privateJwk?.d && k.imageKey) return k;
  } catch { /* none yet */ }
  if (fs.existsSync(f)) throw new Error(`${f} is unreadable: fix or remove it by hand (a new key ends every subscription)`);
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' });
  const k = {
    publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)])),
    privateJwk: jwk,
    imageKey: crypto.randomBytes(32).toString('hex'),
    made: new Date().toISOString(),
  };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(f, JSON.stringify(k), { mode: 0o600 });
  return k;
}

/* the signed token for one push service, kept for an hour (it is good for twelve) */
const tokens = new Map();
function vapidHeader(keys, endpoint, subject) {
  const aud = new URL(endpoint).origin;
  const hit = tokens.get(aud);
  if (hit && hit.until > Date.now()) return hit.value;
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
  const key = crypto.createPrivateKey({ key: keys.privateJwk, format: 'jwk' });
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  const value = `vapid t=${head}.${body}.${b64u(sig)}, k=${keys.publicKey}`;
  tokens.set(aud, { value, until: Date.now() + 3600e3 });
  return value;
}

/** RFC 8291: the message, encrypted for this subscription (one aes128gcm record). */
export function encrypt(sub, text) {
  const uaPub = unb64u(sub.keys.p256dh), authSecret = unb64u(sub.keys.auth);
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const asPub = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPub);
  const ikm = hmac(hmac(authSecret, shared), Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub, Buffer.from([1])]));
  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const sealed = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(text, 'utf8'), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const head = Buffer.alloc(21);
  salt.copy(head, 0);
  head.writeUInt32BE(4096, 16);
  head[20] = asPub.length;
  return Buffer.concat([head, asPub, sealed]);
}

/** The Topic header for a name of ours ("daily-morning", "lightning"...). Apple's push service only takes a topic
    that is real URL-safe base64 (it refused "daily-morning" with BadWebPushTopic on 4 Dec 2026), so the name is
    hashed into 32 such characters: the same name always gives the same topic, which is all a topic is for. */
export const pushTopic = (name) => crypto.createHash('sha256').update(String(name)).digest('base64url').slice(0, 32);

/** Send one notification. { ok, gone (the browser unsubscribed: forget it), status, detail } */
export async function sendWebPush(keys, sub, data, { ttl = 3600, urgency = 'normal', topic = null, subject } = {}) {
  if (!validEndpoint(sub?.endpoint)) return { ok: false, gone: true, status: 0, detail: 'not a push service address' };
  const body = encrypt(sub, JSON.stringify(data));
  const headers = {
    'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
    TTL: String(Math.max(0, Math.round(ttl))), Urgency: urgency,
    Authorization: vapidHeader(keys, sub.endpoint, subject || 'https://myweatheruk.com'),
  };
  if (topic) headers.Topic = pushTopic(topic);
  try {
    const post = () => fetch(sub.endpoint, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(15000) });
    let r = await post();
    let detail = r.status >= 200 && r.status < 300 ? '' : (await r.text().catch(() => '')).slice(0, 200);
    /* a push service that will not take the topic: the notification matters more than replacing an older one */
    if (r.status === 400 && headers.Topic && /topic/i.test(detail)) {
      delete headers.Topic;
      r = await post();
      detail = r.status >= 200 && r.status < 300 ? '' : (await r.text().catch(() => '')).slice(0, 200);
    }
    const ok = r.status >= 200 && r.status < 300;
    return { ok, gone: r.status === 404 || r.status === 410, status: r.status, detail };
  } catch (e) {
    return { ok: false, gone: false, status: 0, detail: e.message };
  }
}
