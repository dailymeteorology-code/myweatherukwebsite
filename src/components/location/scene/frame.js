/* One moment of the picture in the numbers glSky.js draws from: where things stand on it, seen towards `view` (degrees from north) with
   `wide` degrees across; and a small still of it, for the sky preview's list. */
import { facing, lookOf } from './look';
import { makeSky } from './glSky';
import { drawLand, madeUp, ridgesOf } from './land';

export const moonLit = (ms) => { const p = (((ms - Date.UTC(2000, 0, 6, 18, 14)) / 864e5) % 29.530588 + 29.530588) % 29.530588 / 29.530588; return (0.5 - p) * 2 * Math.PI; };       // 0 full, ±π new

export function skyNumbers(cur, { W, H, hz, view, wide, clock, drift, ms, flash = 0, flashAt = 0.6 }) {
  const left = view - wide / 2, X = (az) => (((az - left + 540) % 360) - 180) / wide;
  const up = (e) => 1 - hz + (e >= 0 ? hz * 0.86 * Math.sin(Math.min(90, e) * Math.PI / 180) ** 0.82 : e * 0.006);
  return { T: clock, HZ: 1 - hz, ASP: W / H, PAN: (view - 180) / 60, COV: cur.cover, HIGH: cur.high, THICK: cur.thick, FOG: cur.fog, STARS: cur.stars, AUR: cur.aurora, BOW: cur.rainbow, FLASH: flash * cur.storm, FX: flashAt, LOW: cur.low, DAY: cur.day,
    RAIN: Math.min(1, cur.rain + cur.snow * 0.4), LIT: moonLit(ms), SEL: cur.sunEl, FULL: cur.full, LUMP: cur.lump, SIZE: cur.size, STREAK: cur.streak, HAZE: cur.haze,
    SUN: [X(cur.sunAz), up(cur.sunEl)], MOON: [X(cur.moonAz), cur.moonEl > 0 ? up(cur.moonEl) : -1], DR: [drift, clock * 0.006], BC: [X(cur.sunAz + 180), 1 - hz - cur.sunEl / wide * (W / H), 42 / wide], Z: cur.zenith, H: cur.horizon, G: cur.glow, CL: cur.light, CS: cur.shade, FT: cur.fogTone };
}

let tool = null;
/** small pictures of skies, drawn one after another on one canvas: [address of the picture, or null] for each weather */
export function stills(weathers, ms, { W = 208, H = 116, lat = 52, lon = -1 } = {}) {
  if (!tool) { const canvas = document.createElement('canvas'); tool = { canvas, sky: makeSky(canvas), ridges: ridgesOf(madeUp(lat, lon), 5) }; }
  if (!tool.sky) return weathers.map(() => null);
  const out = document.createElement('canvas'), land = document.createElement('canvas'), hz = 0.74, wide = 110;
  tool.canvas.width = W; tool.canvas.height = H; out.width = W; out.height = H; land.width = Math.round(W * 180 / wide); land.height = H;
  return weathers.map((w) => {
    const cur = lookOf(w, ms, lat, lon), view = facing(cur, wide), g = out.getContext('2d');
    tool.sky.draw(skyNumbers(cur, { W, H, hz, view, wide, clock: 100, drift: 3, ms }));
    g.drawImage(tool.canvas, 0, 0);
    drawLand(land.getContext('2d'), { W: land.width, H, hz, look: cur, ridges: tool.ridges, sea: false, month: new Date(ms).getMonth() });
    g.drawImage(land, -(view - wide / 2 - 90) / wide * W, 0);
    return out.toDataURL('image/jpeg', 0.86);
  });
}
