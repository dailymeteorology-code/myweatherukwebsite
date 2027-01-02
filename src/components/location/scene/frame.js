/* One moment of the picture in the numbers the graphics chip draws from (engine.js): where things stand on it, seen towards `view` (degrees from north)
   with `wide` degrees across, how far the clouds have been blown, and the rain, snow or hail in the air. */
import { moonImage, moonMaps, moonState } from './moon.js';

const R = Math.PI / 180, clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), soft = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const part = (c) => c.map((v) => v / 255), MS = 0.44704;
/* how much light is let in, by the sun's height: as the eye does, more the darker it gets, but the blue hour still ends in night */
const GAIN = [[-18, 260], [-12, 210], [-8, 130], [-5, 84], [-2, 47], [0, 34], [3, 23], [8, 17.5], [20, 13.5], [50, 11.5], [90, 11]];
const gainAt = (el) => { let i = 0; while (i < GAIN.length - 2 && el > GAIN[i + 1][0]) i += 1; const [a, x] = GAIN[i], [b, y] = GAIN[i + 1], k = clamp((el - a) / (b - a)); return Math.exp(Math.log(x) + (Math.log(y) - Math.log(x)) * k); };

/** how green the trees are at a date and a place: 0 in winter, 1 in summer */
export const leafOf = (ms, lat) => { const d = new Date(ms), day = (d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5; return soft(0.25, 0.75, 0.5 + 0.5 * Math.cos(((day - 200) / 365.25) * 2 * Math.PI) * (lat < 0 ? -1 : 1)); };

/** What has moved since the start, and how: `step` carries it on by dt seconds. The clouds go where the wind goes, at a speed that follows it, seen from
    a place that looks another way as well; what falls is taken along. */
export function motion(from = Math.random() * 60) {
  return {
    e: from, n: from * 0.7, x: 0, clock: from * 9, rain: { down: 0, side: 0, tan: 0 }, snow: { down: 0, side: 0, tan: 0 }, hail: { down: 0, side: 0, tan: 0 }, gust: 0, star: 0,
    step(l, dt, W, H) {
      this.clock += dt;
      if (l.meteors > 0.02 && !this.star && Math.random() < dt * 0.14 * l.meteors) this.star = 1 + Math.floor(Math.random() * 900);
      if (this.star) { this.star += dt * 1.1; if (this.star % 1 > 0.97) this.star = 0; }
      const t = this.clock, gusty = 0.12 + 0.3 * l.wind;
      this.gust = gusty * (0.6 * Math.sin(t * 0.83) + 0.3 * Math.sin(t * 2.1 + 1) + 0.25 * Math.sin(t * 0.31 + 2));
      this.e -= l.goE * dt * 0.0011; this.n -= l.goN * dt * 0.0011; this.x -= l.across * (1.5 + l.wind * 50) * dt * 0.02;
      const ms = l.wind * 50 * MS * l.across * (1 + this.gust), fall = (q, speed, tan) => { q.tan = tan; const d = speed * dt; q.down = (q.down + d) % 16; q.side = (((q.side + d * tan * (H / W)) % 16) + 16) % 16; };
      fall(this.rain, 0.5 + 0.75 * Math.min(1, l.rain), clamp((ms * 0.62) / (3.2 + 5.3 * Math.min(1, l.rain * 1.3)), -1.7, 1.7));
      fall(this.snow, 0.062 + 0.03 * Math.min(1, l.snow) + 0.11 * l.blow + 0.07 * l.wetCold, clamp((ms * 0.42) / (1.1 + l.wetCold), -5.5, 5.5));
      fall(this.hail, 1.15, clamp((ms * 0.5) / 12, -0.8, 0.8));
    },
  };
}

export function skyNumbers(l, go, { W, H, hz, view, wide, px = 1, less = 1, flash = 0, flashAt = 0.6, bolt = 0, sea = 0, summer = 0, moving = true }) {
  const left = view - wide / 2, X = (az) => (((az - left + 540) % 360) - 180) / wide, sky = hz;
  const up = (e) => 1 - sky + (e >= 0 ? sky * Math.sin(Math.min(90, e) * R) ** 0.82 : e * 0.006), night = l.sunEl < -5 && l.moonEl > 0;
  /* where the light comes from for the clouds: the sun's own place, the moon's at night, straight above under a closed sky */
  const from = night ? [l.moonAz, Math.max(4, l.moonEl)] : [l.sunAz, Math.max(-2.5, l.sunEl)], off = ((from[0] - view + 540) % 360) - 180, half = wide / 2, edge = Math.atan(((W / H) / sky) * 0.5) / R;
  const a = (Math.abs(off) <= half ? (off / half) * edge : Math.sign(off) * (edge + ((Math.abs(off) - half) / (180 - half)) * (180 - edge))) * R, el = from[1] * R;
  const size = Math.sqrt((W * H) / (px * px) / 1.3e6), count = (n) => Math.round(n * clamp(size, 0.1, 1.5) * less), bright = part(l.horizon.map((v, i) => v + (255 - v) * (0.16 + 0.34 * l.day) * (i === 2 ? 1.04 : 1))), falls = [];
  const P = { PX: px * (size < 0.55 ? 0.55 : 1), GUST: clamp(l.blow + l.wind * 0.35) };
  if (l.rain > 0.02) falls.push({ ...P, KIND: 0, DOWN: go.rain.down, SIDE: go.rain.side, TAN: go.rain.tan, RATE: Math.min(1, l.rain), TINT: bright, ALPHA: 0.46 + 0.26 * Math.min(1, l.rain) + 0.06 * (1 - l.day), many: count(160 + 6200 * Math.min(1.2, l.rain) ** 1.6) });
  if (l.snow > 0.02) falls.push({ ...P, KIND: 1, DOWN: go.snow.down, SIDE: go.snow.side, TAN: go.snow.tan, RATE: Math.min(1, l.snow), TINT: part(l.horizon.map((v) => v * 0.25 + (150 + 105 * l.day) * 0.75)), ALPHA: 0.95, many: count((120 + 5200 * Math.min(1.2, l.snow) ** 1.9 + 2600 * l.blow) * (1 - 0.5 * l.wetCold)) });
  if (l.hail > 0.05) falls.push({ ...P, KIND: 2, DOWN: go.hail.down, SIDE: go.hail.side, TAN: go.hail.tan, RATE: 1, TINT: part([244, 249, 255].map((v) => v * (0.45 + 0.55 * l.day))), ALPHA: 0.9 * l.hail, many: count(170) });
  return {
    T: go.clock % 4096, TIME: (go.clock * 0.00042) % 1, HZ: 1 - sky, ASP: W / H, COV: l.cover, HIGH: l.high, THICK: l.thick, FULL: l.full, LUMP: l.lump, SIZE: l.size, STREAK: l.streak, HAZE: l.haze, HAZY: l.hazy, GAIN: gainAt(l.sunEl), SHUT: soft(0.55, 1, l.cover),
    LAG: moving ? clamp(0.9 - l.wind * 0.12, 0.7, 0.92) : 0.92, FOG: l.fog, STARS: l.stars, AUR: l.aurora, BOW: l.rainbow, FLASH: flash * l.storm, FX: flashAt, BOLTA: bolt * l.storm, LOW: l.low, DAY: l.day, SEL: l.sunEl, NIGHT: night ? 1 : 0, FINE: clamp(H / px / 850, 0.34, 1.25),
    RAIN: Math.min(1.1, l.rain), SNOW: Math.min(1.1, l.snow * 0.9 + l.blow * 0.3), BLOW: l.blow, WHITE: l.white, SEA: sea ? 1 : 0, SUMMER: summer, LEFT: left, WIDE: wide, METEOR: go.star,
    SLOPE: l.snow > 0.02 ? clamp(Math.sign(go.snow.tan) / Math.max(1.2, Math.abs(go.snow.tan)), -0.5, 0.5) * l.blow : 0, L: [Math.sin(a) * Math.cos(el), Math.sin(el), Math.cos(a) * Math.cos(el)], ROT: [Math.cos(view * R), Math.sin(view * R)], DR: [go.e, go.n], DRIFT: [go.x, 0],
    SUN: [X(l.sunAz), up(l.sunEl)], MOON: [X(l.moonAz), up(l.moonEl)], MR: H / px < 330 ? 0.078 : 0.042, MUP: soft(-0.4, 1.6, l.moonEl), MLIT: 0.3 + 0.7 * l.moonLit ** 1.6,
    BC: [X(l.sunAz + 180), 1 - sky - (l.sunEl / wide) * (W / H), 42 / wide], Z: part(l.zenith), H: part(l.horizon), G: part(l.glow), CL: part(l.light), CS: part(l.shade), FT: part(l.fogTone), falls,
  };
}

/** the moon in a night sky: the thinner it is the brighter its lit edge, as the eye sees it against the dark, and the more of the Earth's light on the rest */
export const inSky = (m) => { const thin = Math.max(0, 1 - m.lit / 0.7); return { light: 1.3 + 2.6 * thin, glow: 1.2 + 1.6 * thin }; };
/** whether a moon is to be seen in a sky: never by full day, nor behind what rain or snow falls from; behind a dry grey sky only as a soft light */
export const moonSeen = (l) => l.moonEl > -1 && l.day < 0.97 && !(l.cover > 0.985 && (l.rain > 0.02 || l.snow > 0.02 || l.storm || l.fog > 0.4));

/** Keeps a view's moon right: its phase, its tilt and the shadows on it, drawn again when they have changed. `after`: called when it is there */
export function keepMoon(sky, after) {
  let had = '', busy = false;
  return (ms, lat, lon, l) => {
    if (busy || !moonSeen(l)) return;
    const m = moonState(ms, lat, lon), key = [m.lit * 60, m.tilt / 3, m.earth[0], m.earth[1]].map(Math.round).join();
    if (key === had) return;
    busy = true;
    moonMaps().then((maps) => { sky.moon(moonImage(m, maps, 192, inSky(m))); had = key; after?.(); }).catch(() => { had = key; }).finally(() => { busy = false; });
  };
}
