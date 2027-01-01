/* Snow Watch over chosen days (1 Jan 2027, the user: "make the full Snow Watch page focused on the snow risk for Tomorrow and especially Sunday"): what the
   page and its picture (lib/snowDaysPoster.js) share. The numbers are server/snowwatch/days_fine.py's, every day by itself: its maps of 500 m, the regions from
   north to south with the hours in which it snows there, and a small map of each model's own chance. */
import { KINDS, clock, dayMonth, look } from './snowWatch.js';
import { scaleOf } from './snowFine.js';

/* from north to south as far as a list allows, Ireland after the UK; `box`: west, east, south and north on the map, in metres */
export const REGIONS = {
  'n-scotland': { name: 'Northern Scotland', box: [-367000, 97000, 181000, 665000] }, 'e-scotland': { name: 'Eastern Scotland', box: [-145000, 45000, 23000, 317000] },
  'sw-scotland': { name: 'South-west Scotland', box: [-279000, -23000, -27000, 207000] }, 'n-ireland': { name: 'Northern Ireland', box: [-367000, -189000, -93000, 53000] },
  'ne-england': { name: 'North-east England and Yorkshire', box: [-11000, 177000, -177000, 101000] },
  'nw-england': { name: 'North-west England', box: [-75000, 39000, -217000, 33000] }, wales: { name: 'Wales', box: [-197000, -9000, -391000, -161000] },
  midlands: { name: 'The Midlands', box: [-49000, 191000, -341000, -129000] }, east: { name: 'East of England', box: [121000, 291000, -381000, -207000] },
  southeast: { name: 'London and the South East', box: [39000, 275000, -481000, -299000] }, southwest: { name: 'South West England', box: [-279000, 71000, -551000, -311000] },
  ireland: { name: 'Ireland', box: [-553000, -233000, -363000, 65000] },
};
export const ORDER = Object.keys(REGIONS);
export const boxOf = (id) => { const [w, e, s, n] = REGIONS[id].box, pad = 18000; return { w: w - pad, e: e + pad, s: s - pad, n: n + pad }; };

const noon = (date) => new Date(`${date}T12:00:00Z`), named = (date, opt) => noon(date).toLocaleDateString('en-GB', { timeZone: 'Europe/London', ...opt });
export const weekday = (date) => named(date, { weekday: 'long' });
export const longDay = (date) => named(date, { weekday: 'long', day: 'numeric', month: 'long' });
export const dayAndMonth = (date) => named(date, { day: 'numeric', month: 'long' });
export const overAt = (date) => Date.parse(`${date}T00:00:00Z`) + 24 * 3600e3;
/** The day to open: the one the watch is for, or the last that is left. */
export const firstDay = (event, now = Date.now()) => (now < overAt(event.main) ? event.main : event.dates.find((d) => now < overAt(d)) || event.dates.at(-1));

/** The regions of a day in their order: { id, name, most, parts, little (per cent of the forecasts), chance (on a tenth of it or more), low, high, when } */
export const regionsOf = (day) => ORDER.map((id) => day.regions.find((r) => r.id === id)).filter(Boolean).map((r) => ({ ...r, name: REGIONS[r.id].name, most_: r.most, most: r.pct[0], parts: r.pct[1], little: r.pct[2], chance: r.pct[0] + r.pct[1] }));
/** The same sorted by how likely snow is to settle there: likely from 60 in 100 on, possible from 25, and the rest. */
export function byChance(rows) {
  const s = [...rows].sort((a, b) => b.chance - a.chance);
  return { likely: s.filter((r) => r.chance >= 60), possible: s.filter((r) => r.chance >= 25 && r.chance < 60), rest: s.filter((r) => r.chance < 25) };
}
/** How a region's chance has moved since the update of about half a day before (at least five hours), in points; null where there is none, or hardly any change. */
export function movedOf(history, d, id, now) {
  const t = Date.parse(now), old = history.filter((h) => h.days[d]?.[id] && t - Date.parse(h.at) >= 5 * 3600e3);
  if (!old.length) return null;
  const was = old.reduce((a, h) => (Math.abs(t - Date.parse(h.at) - 12 * 3600e3) < Math.abs(t - Date.parse(a.at) - 12 * 3600e3) ? h : a)), is = history.at(-1).days[d]?.[id];
  const by = is ? is[0] + is[1] - was.days[d][id][0] - was.days[d][id][1] : 0;
  return Math.abs(by) >= 8 ? { by, at: was.at } : null;
}
/** An amount as a word: "None", "Under 1 cm", "4 cm". */
export const amount = (cm) => (cm == null ? null : cm < 0.1 ? 'None' : cm < 0.95 ? 'Under 1 cm' : `${Math.round(cm)} cm`);
/** The three hours of a part of the day: "06–09". */
export const PARTS = Array.from({ length: 8 }, (_, q) => `${String(3 * q).padStart(2, '0')}–${String(3 * q + 3).padStart(2, '0')}`);
/** When snow is likeliest at a place, of its eight chances: the unbroken hours round the highest with at least 60 in 100 of it; null where it hardly snows. */
export function hoursOf(when) {
  const top = Math.max(...when);
  if (!(top >= 15)) return null;
  const k = when.indexOf(top), ok = (q) => q >= 0 && q < 8 && when[q] >= 0.6 * top;
  let a = k, b = k;
  while (ok(a - 1)) a -= 1;
  while (ok(b + 1)) b += 1;
  return a === 0 && b === 7 ? 'All day' : `${String(3 * a).padStart(2, '0')}:00–${String(3 * b + 3).padStart(2, '0')}:00`;
}

/* ── how likely, in colours ── */
/** The split of a region's forecasts: snow on much of it, on parts of it, little or none. */
export const SPLIT = [{ name: 'Most of it white', light: '#9C1478', dark: '#FF86CF' }, { name: 'Parts of it', light: '#EE83C2', dark: '#B4479A' }, { name: 'Little or none', light: '#CBD5E2', dark: '#33435B' }];
/** The colour of a chance, as the maps have it, or null below their first step. */
export function chanceColour(p, light) { const s = scaleOf('snow_1', light); let i = -1; while (i + 1 < s.at.length && p >= s.at[i + 1]) i += 1; return i < 0 ? null : s.colours[i]; }
/** The ink that can be read on it. */
export function inkOn(hex) { const [r, g, b] = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)); return 0.3 * r + 0.59 * g + 0.11 * b > 140 ? '#0B1A31' : '#FFFFFF'; }

/* ── the small maps ── */
export const bytesOf = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
/* the frame round the islands, in squares of the small map */
const TALL_ = 1.5;
export const miniHeight = (W) => Math.round(W * TALL_);
/** One model's chance as a small map: the land grey, the chance in the maps' colours, the coast over it. `ground`: lib/snowFine.js loadGround. */
export function drawMini(ctx, { W, H, bytes, small, ground, light = true, k = 1 }) {
  const c = look(light), { nx, ny, d } = small, wide = nx * d, tall = ny * d, m = Math.max(wide / W, tall / H), ox = (W - wide / m) / 2, oy = (H - tall / m) / 2, X = (x) => ox + (x + 567000) / m, Y = (y) => oy + (691000 - y) / m;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  ctx.fillStyle = c.sea; ctx.fillRect(0, 0, W, H);
  const land = new Path2D();
  for (const r of ground.counties) { const a = r.line; if (r.box.e - r.box.w < 6000 && r.box.n - r.box.s < 6000) continue; for (let i = 0; i < a.length; i += 8) { if (i) land.lineTo(X(a[i]), Y(a[i + 1])); else land.moveTo(X(a[0]), Y(a[1])); } land.closePath(); }
  ctx.fillStyle = light ? '#FFFFFF' : '#22324A'; ctx.fill(land);
  const cv = document.createElement('canvas'); cv.width = nx; cv.height = ny;
  const g = cv.getContext('2d'), im = g.createImageData(nx, ny);
  for (let i = 0; i < bytes.length; i += 1) { const h = bytes[i] === 255 ? null : chanceColour(bytes[i], light); if (h) { for (let q = 0; q < 3; q += 1) im.data[4 * i + q] = parseInt(h.slice(1 + 2 * q, 3 + 2 * q), 16); im.data[4 * i + 3] = 255; } }
  g.putImageData(im, 0, 0);
  ctx.save(); ctx.clip(land, 'nonzero'); ctx.imageSmoothingEnabled = false; ctx.drawImage(cv, ox, oy, wide / m, tall / m); ctx.restore(); cv.width = 0;
  ctx.strokeStyle = c.coast; ctx.globalAlpha = 0.55; ctx.lineWidth = 0.5 * k; ctx.stroke(land);
  ctx.restore();
}

export const PINK = KINDS.snow.dot;
/** "13Z on 1 Jan" and what the page says of an update. */
export const runOn = (iso) => `${iso.slice(11, 13)}Z, ${dayMonth(iso)}`;
export const since = (iso) => `${clock(iso)}, ${dayMonth(iso)}`;
