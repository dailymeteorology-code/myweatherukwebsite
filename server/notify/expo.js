/* Notifications to the MyWeatherUK iPhone/Android app (4 Dec 2026), through Expo's push service: the app sends
   its Expo push token to /api/notify/devices, and a message to that token reaches the phone through Apple or
   Google. No key is needed for this (Expo's "enhanced security" access token is optional; EXPO_ACCESS_TOKEN is
   used when it is set).

   9 Dec 2026: a warning carries its own sound (the three files the app is built with, see SOUND_FILE) and its own
   Android channel. An urgent one (a red warning, or an amber one of snow, wind, rain or thunderstorms) is sent
   "time-sensitive", which shows through a Focus such as Do Not Disturb; to sound through the silent switch as well
   it must be a "critical alert", which Apple has to grant the app first: set EXPO_CRITICAL_ALERTS=1 once it has.
   If Expo will not take a message as written, it is sent again the plain way: the notification matters most. */
export const EXPO_TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/;
export const validExpoToken = (t) => EXPO_TOKEN.test(String(t || ''));

export const SOUND_FILE = { red: 'warning_red.wav', amber: 'warning_amber.wav', yellow: 'warning_yellow.wav' };

/** The message as Expo is given it; `plain`: without the warning's own sound, channel and urgency. */
export function expoMessage(token, data, { ttl = 3600, urgency = 'normal' } = {}, plain = false) {
  const msg = {
    to: token,
    title: data.title,
    body: data.body,
    data: { url: data.url || '/', image: data.image || null, kind: data.kind || null, icon: data.icon || null, sound: data.sound || null },
    sound: 'default',
    ttl: Math.max(0, Math.round(ttl)),
    priority: urgency === 'high' ? 'high' : 'default',
    channelId: 'default',
  };
  if (data.image) msg.richContent = { image: data.image };
  if (plain) return msg;
  const file = SOUND_FILE[data.sound];
  if (file) { msg.sound = file; msg.channelId = `warning-${data.sound}`; }
  if (data.critical) {
    msg.priority = 'high';
    msg.interruptionLevel = 'time-sensitive';
    if (process.env.EXPO_CRITICAL_ALERTS === '1') { msg.interruptionLevel = 'critical'; msg.sound = { critical: true, name: file || 'default', volume: 1 }; }
  }
  return msg;
}

/** Send one notification. { ok, gone (the app was removed or its notifications turned off: forget it), detail } */
export async function sendExpo(token, data, opts = {}) {
  if (!validExpoToken(token)) return { ok: false, gone: true, detail: 'not an Expo push token' };
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  const post = async (msg) => {
    const r = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', headers, body: JSON.stringify(msg), redirect: 'error', signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => ({}));
    const t = Array.isArray(j.data) ? j.data[0] : j.data;
    if (r.ok && t?.status === 'ok') return { ok: true, gone: false, detail: '' };
    const err = t?.details?.error || j.errors?.[0]?.code || `HTTP ${r.status}`;
    return { ok: false, gone: err === 'DeviceNotRegistered', status: r.status, detail: String(t?.message || j.errors?.[0]?.message || err).slice(0, 200) };
  };
  try {
    const special = !!(SOUND_FILE[data.sound] || data.critical);
    let res = await post(expoMessage(token, data, opts));
    if (!res.ok && !res.gone && special && res.status === 400) res = await post(expoMessage(token, data, opts, true));
    return res;
  } catch (e) {
    return { ok: false, gone: false, detail: e.message };
  }
}
