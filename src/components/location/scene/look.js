/* What the picture behind a place's weather looks like at a moment: where the sun and the moon stand, the colours of the sky, the clouds
   and the land, and how much of each kind of weather there is. Numbers only, so that they can glide from one moment to the next
   (Scene.jsx) and be tested (scene.test.js); glSky.js and land.js draw them. */
const R = Math.PI / 180;
const days = (ms) => ms / 864e5 - 10957.5;                          // since noon on 1 January 2000
const EPS = 23.4397 * R;
const toEquator = (l, b) => ({ ra: Math.atan2(Math.sin(l) * Math.cos(EPS) - Math.tan(b) * Math.sin(EPS), Math.cos(l)), dec: Math.asin(Math.sin(b) * Math.cos(EPS) + Math.cos(b) * Math.sin(EPS) * Math.sin(l)) });
/* height above the horizon and bearing from north, in degrees */
function place(c, d, lat, lon) {
  const H = (280.16 + 360.9856235 * d) * R + lon * R - c.ra, f = lat * R;
  const el = Math.asin(Math.sin(f) * Math.sin(c.dec) + Math.cos(f) * Math.cos(c.dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(f) - Math.tan(c.dec) * Math.cos(f));
  return { el: el / R, az: (az / R + 540) % 360 };
}
export function sunAt(ms, lat, lon) {
  const d = days(ms), M = (357.5291 + 0.98560028 * d) * R, l = M + (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M) + 102.9372 + 180) * R;
  return place(toEquator(l, 0), d, lat, lon);
}
export function moonAt(ms, lat, lon) {
  const d = days(ms), L = (218.316 + 13.176396 * d) * R, M = (134.963 + 13.064993 * d) * R, F = (93.272 + 13.22935 * d) * R;
  return place(toEquator(L + 6.289 * R * Math.sin(M), 5.128 * R * Math.sin(F)), d, lat, lon);
}

export const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
export const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
export const css = (c, a = 1) => `rgba(${c.map((v) => Math.round(Math.max(0, Math.min(255, v)))).join(',')},${a})`;
const step = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/* a clear sky by the sun's height: overhead, at the horizon, and the light round the sun */
const CLEAR = [
  [-18, '#040916', '#0c1730', '#16223f'], [-10, '#081230', '#23305a', '#3a3a63'], [-5, '#142655', '#8a5f73', '#d98a63'], [-1, '#28478a', '#dd9a78', '#ffb06a'],
  [3, '#2f61ab', '#f0c294', '#ffd08a'], [9, '#2b6fc2', '#cfe0ec', '#fff0cf'], [25, '#1b62bd', '#a9d0ee', '#fff8e8'], [60, '#1559b3', '#9ccaee', '#ffffff'],
].map(([el, ...c]) => [el, ...c.map(hex)]);
export function clearSky(el) {
  let i = 0;
  while (i < CLEAR.length - 2 && el > CLEAR[i + 1][0]) i += 1;
  const a = CLEAR[i], b = CLEAR[i + 1], k = Math.max(0, Math.min(1, (el - a[0]) / (b[0] - a[0])));
  return [1, 2, 3].map((q) => mix(a[q], b[q], k));
}

const WET = { drizzle: 0.25, lightRain: 0.5, rain: 2, heavyRain: 6, showers: 1.5, heavyShowers: 6, torrentialRain: 22, freezingRain: 1.5, thunder: 6, thunderShowers: 4, hail: 3 };
const WHITE = { snowShowers: 0.8, snow: 1.2, heavySnow: 3, blizzard: 5 };
const THICK = { overcast: 0.55, cloudy: 0.35, drizzle: 0.6, lightRain: 0.62, rain: 0.78, heavyRain: 0.95, torrentialRain: 1.1, showers: 0.6, heavyShowers: 0.85, thunder: 1.15, thunderShowers: 1.05, freezingRain: 0.6, hail: 0.9 };
const LEAST = { cloudy: 88, overcast: 100, mostlyCloudy: 70, drizzle: 94, lightRain: 94, rain: 98, heavyRain: 100, torrentialRain: 100, freezingRain: 98, thunder: 96, thunderShowers: 82, showers: 72, heavyShowers: 82, snowShowers: 74, snow: 98, heavySnow: 100, blizzard: 100, sleet: 96, mix: 96, hail: 86 };
const MOST = { clear: 8, hot: 8, mostlyClear: 28, partly: 52 };

/** everything the picture is drawn from. w: { cond, sun (its height), rate (mm/h), snow (mm/h of it as snow), cloud, low, high, wind, wdir, vis, lying (cm), aurora, rainbow, meteors }, t, lat, lon */
export function lookOf(w, t, lat = 52, lon = -1) {
  const south = lat < 0, s = sunAt(t, lat, lon), m = moonAt(t, lat, lon), el = w.sun ?? s.el, turn = (az) => (south ? (az + 180) % 360 : az);
  const day = step(-7, 9, el), c = w.cond;
  const cover = Math.max(LEAST[c] ?? 0, Math.min(MOST[c] ?? 100, w.cloud ?? 60)) / 100, thick = Math.min(1.15, THICK[c] ?? (cover > 0.85 ? 0.3 : 0.12));
  const mixed = c === 'sleet' || c === 'mix';
  const rain = c in WET ? Math.max(w.rate > 0.05 ? w.rate : 0, WET[c] * 0.4) : mixed ? Math.max(0.6, (w.rate || 1) * 0.5) : 0;
  const snow = c in WHITE ? Math.max(w.snow > 0.05 ? w.snow : 0, WHITE[c] * 0.5) : mixed ? 0.5 : 0;
  const fog = c === 'fog' ? 1 : c === 'mist' ? 0.5 : c === 'blizzard' ? 0.75 : Math.max(0, Math.min(0.35, (6 - (w.vis ?? 20)) / 12));
  let [zenith, horizon, glow] = clearSky(el);
  const grey = [mix(hex('#0b111b'), hex('#8496ab'), day), mix(hex('#1a2331'), hex('#c9d5e0'), day)];
  const shut = step(0.55, 1, cover), deep = 1 - 0.42 * Math.min(1, thick) * shut;
  zenith = mix(zenith, grey[0], shut * 0.9).map((v) => v * deep); horizon = mix(horizon, grey[1], shut * 0.82).map((v) => v * (1 - 0.3 * Math.min(1, thick) * shut));
  if (snow > 0) { zenith = mix(zenith, mix(hex('#1e2939'), hex('#a5b3c3'), day), 0.6); horizon = mix(horizon, mix(hex('#3b485d'), hex('#dfe7ee'), day), 0.65); }
  const low = step(-6, 1, el) * (1 - step(4, 14, el));                // the warm light of the hour about sunrise and sunset
  const light = mix(mix(hex('#4f5d79'), hex('#ffffff'), day), hex('#ffc79c'), low * 0.62).map((v) => v * (1 - 0.34 * Math.min(1, thick)));
  const shade = mix(mix(hex('#131b2b'), hex('#8a9cb6'), day), hex('#7b5f7c'), low * 0.5).map((v) => v * (1 - 0.45 * Math.min(1, thick)));
  const wind = Math.min(1, (w.wind ?? 8) / 50), way = Math.sin(((w.wdir ?? 240) + 180) * R) >= 0 ? 1 : -1;
  return {
    zenith, horizon, glow, light, shade, fogTone: mix(hex('#2a3444'), hex('#d2dae1'), day),
    sunEl: el, sunAz: turn(s.az), moonEl: m.el, moonAz: turn(m.az), day, low,
    cover, high: Math.min(1, (w.high ?? (w.cloud ?? 50) * 0.5) / 100) * (1 - shut), thick,
    rain: Math.min(1.3, Math.sqrt(rain / 14)), snow: Math.min(1.2, Math.sqrt(snow / 4)), fog, hail: c === 'hail' ? 1 : 0, storm: c === 'thunder' || c === 'thunderShowers' ? 1 : 0,
    wind, slant: wind * 1.05 * way, drift: (0.25 + wind * 1.9) * way,
    white: Math.max(0, Math.min(1, (w.lying ?? 0) / 2.5)), aurora: el < -8 ? w.aurora || 0 : 0, rainbow: el > 0 ? w.rainbow || 0 : 0, stars: step(-5, -13, el) * (1 - shut),
  };
}
/** eases every number of `from` towards `to`; `k` 0…1 */
export function ease(from, to, k) {
  const out = {};
  for (const q of Object.keys(to)) {
    const a = from[q], b = to[q];
    if (Array.isArray(b)) out[q] = mix(a, b, k);
    else if (q.endsWith('Az')) { const d = ((b - a + 540) % 360) - 180; out[q] = (a + d * k + 360) % 360; }
    else out[q] = a + (b - a) * k;
  }
  return out;
}
/** the page's ground under the picture: the deep colour the sky runs out into */
export const groundOf = (l) => mix(mix(hex('#0a111e'), hex('#12233c'), l.day), l.zenith, 0.06);
/** which way it looks (degrees from north): the sun by day, the moon at night, a little right of the middle so that the words stand clear of it */
export function facing(l, wide) {
  if (l.rainbow > 0.05) { const away = (l.sunAz + 180) % 360; return Math.max(90 + wide / 2, Math.min(270 - wide / 2, away < 45 ? away + 360 : away)); }       // a rainbow stands opposite the sun
  const at = l.sunEl > -7 ? l.sunAz : l.moonEl > 2 ? l.moonAz : 180, from = 90 + wide / 2, to = 270 - wide / 2;
  return Math.max(from, Math.min(to, at - wide * 0.2));
}
