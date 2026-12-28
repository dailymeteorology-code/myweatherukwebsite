/* The words of every notification (4 Dec 2026). Plain functions of the data, so each can be checked on its own:

     dailyText(kind, fc, now)        the forecast at a time the person chose: Morning, Afternoon, Evening, Overnight
     precipEvent(nc, now, ahead)     from the radar nowcast: rain (sleet, snow, hail) starting, stopping, or stopping
                                     and starting again, within the next `ahead` minutes
     precipText(ev)                  that event in words
     lightningText(...)              strikes inside the person's circle
     warningText(w, updated)         a Met Office warning that covers their spot
     warningAlert(w)                 which picture a warning comes with
     precipLook(what)                the picture for rain, sleet, snow or hail

   Numbers are the forecast's own, rounded as the site shows them; times are UK clock times. */

const TZ = 'Europe/London';
export const clock = (ms) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const dayWord = (ms) => new Date(ms).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'short' });
const londonHour = (ms) => Number(new Date(ms).toLocaleString('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }));
const sameDay = (a, b) => new Date(a).toLocaleDateString('en-GB', { timeZone: TZ }) === new Date(b).toLocaleDateString('en-GB', { timeZone: TZ });
const when = (ms, now) => (sameDay(ms, now) ? clock(ms) : `${clock(ms)} ${dayWord(ms)}`);
const r0 = (v) => Math.round(v);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/* ── the forecast at a chosen time ─────────────────────────────────────────── */
export const KINDS = {
  morning: { hours: 12, title: 'Today' },
  afternoon: { hours: 9, title: 'This afternoon and evening' },
  evening: { hours: 12, title: 'This evening and tonight' },
  overnight: { hours: 12, title: 'Overnight and tomorrow morning' },
};

/** The hours from..to out of /api/location/forecast's hourly forecast (and its days' outlook past its end). */
export function hoursIn(fc, from, to) {
  const out = [];
  const take = (src, isOutlook) => {
    if (!src?.times) return;
    src.times.forEach((t, i) => {
      if (t < from || t >= to || out.some((h) => Math.abs(h.t - t) < 30 * 60e3)) return;
      const v = src.v || {};
      out.push({
        t, t2: v.t2?.[i], pr: v.precip_rate?.[i] ?? 0, p: src.p_rain?.[i], snow: v.snow_rate?.[i] ?? 0, hail: v.hail_rate?.[i] ?? 0,
        gust: v.gust10?.[i], tcc: v.tcc?.[i], vis: v.vis?.[i], fog: v.fog?.[i], ltg: isOutlook ? null : v.lightning?.[i],
      });
    });
  };
  take(fc?.forecast, false);
  take(fc?.outlook, true);
  return out.sort((a, b) => a.t - b.t);
}

const wetHour = (h) => (h.pr ?? 0) >= 0.2 || ((h.p ?? 0) >= 50 && (h.pr ?? 0) >= 0.1);
function skyWords(hours) {
  const c = hours.map((h) => h.tcc).filter(Number.isFinite);
  if (!c.length) return '';
  const m = c.reduce((a, b) => a + b, 0) / c.length;
  const night = hours.filter((h) => { const x = londonHour(h.t); return x >= 18 || x < 7; }).length > hours.length / 2;
  if (m < 20) return night ? 'clear' : 'sunny';
  if (m < 50) return night ? 'clear spells' : 'sunny spells';
  if (m < 80) return 'variable cloud';
  return 'cloudy';
}
function rainWords(hours, now) {
  const wet = hours.filter(wetHour);
  const maxP = Math.max(0, ...hours.map((h) => h.p ?? 0));
  if (!wet.length) return maxP >= 30 ? `a ${maxP >= 45 ? '' : 'small '}chance of a shower (${r0(maxP)}%)`.replace('a  ', 'a ') : 'dry';
  const snow = wet.filter((h) => h.snow >= 0.1 && h.snow >= 0.5 * h.pr).length >= wet.length / 2;
  const heavy = Math.max(...wet.map((h) => h.pr)) >= 4;
  const what = snow ? (heavy ? 'heavy snow' : 'snow') : heavy ? 'heavy rain' : 'rain';
  const first = wet[0].t, last = wet.at(-1).t;
  const span = Math.round((last - first) / 3600e3) + 1;
  const pc = Math.max(...wet.map((h) => h.p ?? 0));
  const chance = pc ? ` (${r0(pc)}% chance)` : '';
  const atStart = first <= hours[0].t, atEnd = last >= hours.at(-1).t;
  if (wet.length < 0.6 * span && span > 2) return `${snow ? 'snow showers' : heavy ? 'heavy showers' : 'showers'} at times between ${when(first, now)} and ${when(last + 3600e3, now)}${chance}`;
  if (atStart && atEnd) return `${what} for much of the time${chance}`;
  if (atStart) return `${what} until about ${when(last + 3600e3, now)}${chance}`;
  if (atEnd) return `${what} from about ${when(first, now)}${chance}`;
  return `${what} from about ${when(first, now)} until ${when(last + 3600e3, now)}${chance}`;
}

/** { title, body } for a chosen time's forecast, or null when the forecast does not reach. */
export function dailyText(kind, fc, now = Date.now(), place = '') {
  const k = KINDS[kind] || KINDS.morning;
  const hours = hoursIn(fc, now - 30 * 60e3, now + k.hours * 3600e3);
  if (hours.length < 3) return null;
  const temps = hours.map((h) => h.t2).filter(Number.isFinite);
  const lo = r0(Math.min(...temps)), hi = r0(Math.max(...temps));
  const parts = [];
  const sky = skyWords(hours), rain = rainWords(hours, now);
  parts.push(cap(rain === 'dry' ? `${sky || 'dry'}${sky ? ' and dry' : ''}` : `${sky ? `${sky}, ` : ''}${rain}`) + '.');
  const night = kind === 'evening' || kind === 'overnight';
  parts.push(lo === hi ? `${hi}°C.` : night ? `Lowest ${lo}°C${hi - lo >= 3 ? `, ${hi}°C at first` : ''}.` : `${lo} to ${hi}°C.`);
  const gust = Math.max(0, ...hours.map((h) => h.gust).filter(Number.isFinite));
  if (gust >= 30) parts.push(`${gust >= 50 ? 'Strong gusts' : 'Gusts'} up to ${r0(gust)} mph.`);
  if (hours.some((h) => (Number.isFinite(h.vis) && h.vis < 1) || (h.fog ?? 0) >= 60)) {
    parts.push(hours.some((h) => Number.isFinite(h.vis) && h.vis < 0.2) ? 'Dense fog in places.' : 'Fog patches.');
  }
  if (temps.length && Math.min(...temps) <= 0 && night) parts.push('Frost likely.');
  if (hours.some((h) => (h.ltg ?? 0) > 0.01)) parts.push('Thunder possible.');
  return { title: `${k.title}${place ? ` · ${place}` : ''}`, body: parts.join(' ') };
}

/* ── rain starting and stopping: the radar nowcast ─────────────────────────── */
const KIND_WORD = ['rain', 'sleet', 'snow', 'hail'];
/* From a chance of 30 % on (28 Dec 2026, when the minutes' chance became an honest one: server/locationWeather.js minuteChance; it was 50 of the old). Half an hour
   ahead that finds 72 of 100 wet minutes and is right 78 times in 100 (before: 74 and 75). */
const wetMin = (nc, i) => (nc.chance?.[i] ?? 0) >= 30 && (nc.rate?.[i] ?? 0) >= 0.1;

/** The wet spells in the nowcast, as [from, to) minutes from its start: short gaps (under 5 min) joined, blips
    (under 3 min) dropped. */
export function wetSpells(nc) {
  const n = Math.min(nc?.rate?.length || 0, nc?.chance?.length || 0);
  const raw = [];
  let a = -1;
  for (let i = 0; i <= n; i++) {
    const w = i < n && wetMin(nc, i);
    if (w && a < 0) a = i;
    if (!w && a >= 0) { raw.push([a, i]); a = -1; }
  }
  const joined = [];
  for (const s of raw) {
    const last = joined.at(-1);
    if (last && s[0] - last[1] < 5) last[1] = s[1]; else joined.push([...s]);
  }
  return { spells: joined.filter(([x, y]) => y - x >= 3), n };
}

function spellInfo(nc, a, b) {
  const rates = nc.rate.slice(a, b).filter(Number.isFinite);
  const peak = rates.length ? Math.max(...rates) : 0;
  const kinds = nc.kind?.slice(a, b).filter((k) => k != null) || [];
  const counts = [0, 0, 0, 0];
  kinds.forEach((k) => { counts[k] = (counts[k] || 0) + 1; });
  const kind = kinds.length ? counts.indexOf(Math.max(...counts)) : 0;
  return { peak, what: KIND_WORD[kind] || 'rain' };
}

/** What is about to happen here, or null: { type: 'start'|'stop'|'restart', at, end?, back?, what, peak }.
    `now` is matched to the nowcast's minutes (it starts at the minute it was read). */
export function precipEvent(nc, now = Date.now(), ahead = 30) {
  if (!nc?.rate?.length) return null;
  const t0 = Date.parse(nc.start);
  const i0 = Math.max(0, Math.round((now - t0) / 60e3));
  const { spells, n } = wetSpells(nc);
  const at = (i) => t0 + i * 60e3;
  const cur = spells.find(([a, b]) => a <= i0 + 2 && b > i0);
  if (!cur) {
    const next = spells.find(([a]) => a > i0 && a - i0 <= ahead);
    if (!next) return null;
    const info = spellInfo(nc, next[0], next[1]);
    return { type: 'start', at: at(next[0]), end: next[1] < n ? at(next[1]) : null, ...info };
  }
  if (cur[1] >= n || cur[1] - i0 > ahead) return null;              // still going past what the radar can see, or past `ahead`
  const info = spellInfo(nc, Math.max(i0, cur[0]), cur[1]);
  const again = spells.find(([a]) => a >= cur[1]);
  if (again && again[0] - cur[1] <= 45) return { type: 'restart', at: at(cur[1]), back: at(again[0]), ...info, what2: spellInfo(nc, again[0], again[1]).what };
  if (n - cur[1] < 15) return null;                                 // a dry spell too short to be sure of
  return { type: 'stop', at: at(cur[1]), ...info };
}

const strength = (peak, what) => (peak < 0.5 ? `light ${what}` : peak >= 16 ? `very heavy ${what}` : peak >= 4 ? `heavy ${what}` : what);
const inMin = (ms, now) => { const m = Math.max(0, Math.round((ms - now) / 60e3)); return m <= 1 ? 'now' : `in about ${m} minutes`; };

export function precipText(ev, now = Date.now(), place = '') {
  const at = place ? ` · ${place}` : '';
  if (ev.type === 'start') {
    const w = strength(ev.peak, ev.what);
    const dur = ev.end ? Math.round((ev.end - ev.at) / 60e3) : null;
    const last = dur == null ? ' It looks set to last a while.' : dur < 60 ? ` It should last about ${Math.max(5, Math.round(dur / 5) * 5)} minutes.` : ' It should last an hour or more.';
    return { title: `${cap(ev.what)} starting soon${at}`, body: `${cap(w)} expected from about ${clock(ev.at)} (${inMin(ev.at, now)}).${last}` };
  }
  if (ev.type === 'stop') {
    return { title: `${cap(ev.what)} stopping soon${at}`, body: `The ${ev.what} should stop around ${clock(ev.at)} (${inMin(ev.at, now)}), and stay dry for a while after.` };
  }
  return {
    title: `${cap(ev.what)} easing, then back again${at}`,
    body: `The ${ev.what} should stop around ${clock(ev.at)}, then ${ev.what2 && ev.what2 !== ev.what ? ev.what2 : 'it'} starts again around ${clock(ev.back)}.`,
  };
}

/* ── lightning ─────────────────────────────────────────────────────────────── */
const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const compass = (deg) => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

/** strikes: [{ t, km, deg, near }] inside the circle, newest first. */
export function lightningText(strikes, km, now = Date.now(), place = '') {
  const nearest = strikes.reduce((a, s) => (s.km < a.km ? s : a), strikes[0]);
  const newest = strikes[0];
  const recent = strikes.filter((s) => now - s.t <= 5 * 60e3), older = strikes.filter((s) => now - s.t > 5 * 60e3);
  const mean = (l) => l.reduce((a, s) => a + s.km, 0) / l.length;
  let trend = '';
  if (recent.length >= 2 && older.length >= 2) {
    const d = mean(recent) - mean(older);
    trend = d < -2 ? ' It is getting closer.' : d > 2 ? ' It is moving away.' : '';
  }
  const dist = nearest.km < 1 ? 'less than 1 km' : `${r0(nearest.km)} km`;
  const near = nearest.near ? ` near ${nearest.near}` : '';
  return {
    title: `Lightning ${dist} ${compass(nearest.deg)} of you${place ? ` · ${place}` : ''}`,
    body: `${strikes.length} strike${strikes.length === 1 ? '' : 's'} within ${km} km in the last 15 minutes, the nearest ${dist} ${compass(nearest.deg)}${near}. Latest at ${clock(newest.t)}.${trend}`,
  };
}

/* ── Met Office warnings ───────────────────────────────────────────────────── */
export const LEVEL = { yellow: 1, amber: 2, red: 3 };
export const levelOf = (w) => { const s = String(w?.severity || '').toLowerCase(); return s.includes('red') ? 3 : s.includes('amber') ? 2 : s.includes('yellow') ? 1 : 0; };
const LEVEL_NAME = ['', 'Yellow', 'Amber', 'Red'];
/* What the warning is of, as the Met Office says it: "wind", "snow and ice", "thunderstorms". */
export function typeWords(w) {
  const list = (Array.isArray(w?.type) ? w.type : String(w?.type || '').split(/[,&/]|\band\b/i))
    .map((t) => String(t).toLowerCase().replace(/_/g, ' ').trim()).filter(Boolean)
    .map((t) => (t === 'thunderstorm' ? 'thunderstorms' : t));
  if (!list.length) return 'severe weather';
  return list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
}
/* a whole sentence: one space between words, a full stop at the end, cut at a word if it runs on */
function sentence(s, max = 220) {
  let t = String(s || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (t.length > max) t = `${t.slice(0, max).replace(/\s+\S*$/, '').replace(/[,;:]$/, '')}…`;
  else if (!/[.!?…]$/.test(t)) t += '.';
  return t;
}
const dayName = (ms, now) => (sameDay(ms, now) ? 'today' : sameDay(ms, now + 864e5) ? 'tomorrow'
  : `on ${new Date(ms).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'long' })}`);
/* when it is in force: "From 15:00 to 21:00 today.", "From 21:00 today until 12:00 on Wednesday.",
   "In force now, until 06:00 tomorrow." */
function warningSpan(from, to, now) {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return '';
  if (from <= now) return `In force now, until ${clock(to)} ${dayName(to, now)}.`;
  if (sameDay(from, to)) return `From ${clock(from)} to ${clock(to)} ${dayName(from, now)}.`;
  return `From ${clock(from)} ${dayName(from, now)} until ${clock(to)} ${dayName(to, now)}.`;
}

/** { title, body } of a warning. The words are the Met Office's own headline for it (9 Dec 2026, the user: "make the
    short description better as sometimes they dont make sense": it was the first of the warning's list of impacts,
    cut at its first full stop, so a fog warning read "Slower journey times with delays to bus and train services").
    An update says what the Met Office changed. */
export function warningText(w, updated = false, now = Date.now(), place = '') {
  const span = warningSpan(Date.parse(w.validFrom), Date.parse(w.validTo), now);
  const headline = sentence(w.description || w.headline || (Array.isArray(w.whatToExpect) ? w.whatToExpect[0] : w.whatToExpect));
  const changed = updated ? sentence(w.updateDescription, 160) : '';
  return {
    title: `${updated ? 'Updated: ' : ''}${LEVEL_NAME[levelOf(w)] || 'Weather'} warning of ${typeWords(w)}${place ? ` · ${place}` : ''}`,
    body: [changed, span, changed ? '' : headline].filter(Boolean).join(' ') || 'A Met Office warning covers your spot.',
  };
}

/** The picture a warning comes with (9 Dec 2026, the user): its level's warning sign. The warnings' own sounds of
    that day were taken out again the same evening (the user: "remove custom notification sounds, just keep the
    standard notification sound"): every notification sounds as the device's own. */
export function warningAlert(w) {
  const lv = levelOf(w) || 1;
  const level = ['', 'yellow', 'amber', 'red'][lv];
  return { level, icon: `warn-${level}`, badge: 'badge-warn' };
}
/** The picture for what is falling (rain and lightning notifications show their own symbol, not the logo). */
export function precipLook(what) {
  const k = ['rain', 'sleet', 'snow', 'hail'].includes(what) ? what : 'rain';
  return { icon: `wx-${k}`, badge: k === 'snow' || k === 'sleet' ? 'badge-snow' : 'badge-rain' };
}
export const LIGHTNING_LOOK = { icon: 'wx-thunder', badge: 'badge-lightning' };

/** Is [lon, lat] inside a warning's shape (GeoJSON Polygon or MultiPolygon, in w.polygons or w.geometry)? */
export function covers(w, lon, lat) {
  const shapes = (Array.isArray(w?.polygons) && w.polygons.length ? w.polygons : w?.geometry ? [w.geometry] : []);
  const inRing = (ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  const inPoly = (rings) => rings?.length && inRing(rings[0]) && !rings.slice(1).some(inRing);
  for (const g of shapes) {
    if (g?.type === 'Polygon' && inPoly(g.coordinates)) return true;
    if (g?.type === 'MultiPolygon' && (g.coordinates || []).some(inPoly)) return true;
  }
  return false;
}
