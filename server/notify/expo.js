/* Notifications to the MyWeatherUK iPhone/Android app (4 Dec 2026), through Expo's push service: the app sends
   its Expo push token to /api/notify/devices, and a message to that token reaches the phone through Apple or
   Google. No key is needed for this (Expo's "enhanced security" access token is optional; EXPO_ACCESS_TOKEN is
   used when it is set). */
export const EXPO_TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/;
export const validExpoToken = (t) => EXPO_TOKEN.test(String(t || ''));

/** Send one notification. { ok, gone (the app was removed or its notifications turned off: forget it), detail } */
export async function sendExpo(token, data, { ttl = 3600, urgency = 'normal' } = {}) {
  if (!validExpoToken(token)) return { ok: false, gone: true, detail: 'not an Expo push token' };
  const msg = {
    to: token,
    title: data.title,
    body: data.body,
    data: { url: data.url || '/', image: data.image || null, kind: data.kind || null },
    sound: 'default',
    ttl: Math.max(0, Math.round(ttl)),
    priority: urgency === 'high' ? 'high' : 'default',
    channelId: 'default',
  };
  if (data.image) msg.richContent = { image: data.image };
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  try {
    const r = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', headers, body: JSON.stringify(msg), redirect: 'error', signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => ({}));
    const t = Array.isArray(j.data) ? j.data[0] : j.data;
    if (r.ok && t?.status === 'ok') return { ok: true, gone: false, detail: '' };
    const err = t?.details?.error || j.errors?.[0]?.code || `HTTP ${r.status}`;
    return { ok: false, gone: err === 'DeviceNotRegistered', detail: String(t?.message || err).slice(0, 200) };
  } catch (e) {
    return { ok: false, gone: false, detail: e.message };
  }
}
