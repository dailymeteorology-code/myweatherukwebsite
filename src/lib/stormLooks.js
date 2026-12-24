/* How each layer of the storm maps is coloured: a value's place on the layer's scale (1 where the first level starts, 2 where
   the second does, …) and the colours of that scale. lib/outlookPaint.js and components/tcm/outlookLayer.js draw them, the keys
   beside the maps read `key`.

   The risk's own colours are kept for the risk alone. A chance of one thing (lightning, hail, gusts) is on a scale of violets,
   in per cent: 60% of lightning somewhere within 25 miles is common in a wet summer and is not a "High" risk, which is how it
   read in the risk's colours until 23 December 2026. */
import { RISKS } from './stormRisk.js';

const odds = (p) => Math.log(p / (1 - p));
/* a chance's place between the steps it is drawn in, straight in its log odds; below the first step it falls to 0 at a third of it */
const chancePlace = (steps) => {
  const at = [steps[0] / 3, ...steps].map(odds), n = steps.length;
  return (p) => {
    if (p !== p) return NaN;
    if (!(p > steps[0] / 3)) return 0;
    const x = odds(Math.min(p, 0.9999));
    for (let k = 1; k <= n; k += 1) if (x < at[k]) return k - 1 + (x - at[k - 1]) / (at[k] - at[k - 1]);
    return n + Math.min(0.95, (x - at[n]) / 2);
  };
};
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
/* high resolution: the levels' colours running into each other, fading in below the first of them */
function smoothOf(colours, strengths = null) {
  const n = colours.length, strength = (k) => (strengths ? strengths[k] * 255 : 100 + (95 * k) / Math.max(1, n - 1));
  const at = [[0.5, [...colours[0], 0]], ...colours.map((c, k) => [k + 1, [...c, strength(k)]])];
  return (x) => {
    if (!(x > 0.5)) return null;
    for (let k = 1; k < at.length; k += 1) if (x < at[k][0]) return mix(at[k - 1][1], at[k][1], (x - at[k - 1][0]) / (at[k][0] - at[k - 1][0]));
    return at[at.length - 1][1];
  };
}
/* the same for levels with names, each holding its own colour: the next one's is never seen before it is reached (a Slight risk ran
   into Enhanced's orange long before it was one) */
function heldOf(colours) {
  const n = colours.length, alpha = (k) => 110 + (85 * k) / (n - 1);
  return (x) => {
    if (!(x > 0.7)) return null;
    const k = Math.min(n, Math.floor(x));
    if (k < 1) return [...colours[0], (alpha(0) * (x - 0.7)) / 0.3];
    const to = [...colours[k - 1], alpha(k - 1)], u = (x - k) / 0.4;
    return k === 1 || u >= 1 ? to : mix([...colours[k - 2], alpha(k - 2)], to, u);
  };
}
/** A look: place(value) -> its place on the scale; colours: each level's [r, g, b]; key: their labels; more: { id, strengths (how
    strongly each level is painted, 0-1), soft ({ broad, outlook, hires }: [km smoothed, km² an area needs] of its own), unit, … }. */
export const look = (place, colours, key, more = {}) => ({ place, colours, key: key.map((label, i) => ({ label, rgb: colours[i] })), alpha: 0.6, colourAt: more.names ? heldOf(colours) : smoothOf(colours, more.strengths), unit: null, ...more });
/** A value's place on a scale of steps, straight between where they start. */
export const steps = (starts) => (v) => {
  if (v !== v) return NaN;
  if (!(v > 0)) return 0;
  if (v < starts[0]) return v / starts[0];
  for (let k = 1; k < starts.length; k += 1) if (v < starts[k]) return k + (v - starts[k - 1]) / (starts[k] - starts[k - 1]);
  return starts.length + Math.min(0.95, (v - starts[starts.length - 1]) / (starts[starts.length - 1] || 1));
};

/** The levels of the thunderstorm risk: the server's `risk` maps, 1 where General thunderstorms start. */
export const RISK_LOOK = look((r) => r, RISKS.map((r) => r.rgb), RISKS.map((r) => r.word), { id: 'risk', names: RISKS.map((r) => r.name) });
/** TCM V3's scores (0-100) in the same levels, as that model has always had them. */
export const V3_STARTS = [5, 12, 22, 35, 50, 65];
export const V3_LOOK = look(steps(V3_STARTS), RISKS.map((r) => r.rgb), RISKS.map((r) => r.word), { id: 'v3', names: RISKS.map((r) => r.name) });

const VIOLETS = [[221, 214, 254], [196, 181, 253], [167, 139, 250], [139, 92, 246], [109, 40, 217], [76, 29, 149]];
const percent = (s, i, a) => `${Math.round(s * 1000) / 10}%${i === a.length - 1 ? '+' : ''}`;
const chances = (id, from, colours = VIOLETS) => look(chancePlace(from), colours, from.map(percent), { id, steps: from, alpha: 0.66 });
/** Chances of what is common (lightning, heavy rain) and of what is rare (large hail, damaging gusts, a tornado). */
export const CHANCE_LOOK = chances('chance', [0.03, 0.1, 0.2, 0.4, 0.6, 0.8]);
export const RARE_LOOK = chances('rare', [0.02, 0.05, 0.1, 0.15, 0.3, 0.45]);
/** Hail of any size at the place itself. */
export const HAIL_LOOK = chances('hail', [0.005, 0.01, 0.02, 0.04, 0.07, 0.12]);
/** Hyper-Short's chance of rain: blues. */
export const RAIN_LOOK = chances('rain', [0.1, 0.3, 0.5, 0.7, 0.9], [[190, 224, 255], [122, 184, 250], [62, 138, 240], [38, 92, 212], [72, 50, 176]]);
const RARE = new Set(['p_severe', 'p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_downburst', 'p_supercell', 'p_tornado_env', 'p_training']);
/** The look of a chance by its name. */
export const lookOfChance = (field) => (field === 'risk' ? RISK_LOOK : field === 'p_rain' ? RAIN_LOOK : field === 'p_hail_any' ? HAIL_LOOK : RARE.has(field) ? RARE_LOOK : CHANCE_LOOK);

/** Anything else, on a smooth scale of its own: stops [[value, [r, g, b, a 0-255]], …], rising; `of`: what is done to a value
    first (its unit). A scale whose first colour is not see-through goes on below it. */
export function scaleLook(stops, of = null) {
  const n = stops.length, on = stops[0][1][3] > 0;
  /* a scale that is painted from its first colour on is kept a hair above it: at the very step it was half see-through (24 Dec 2026) */
  const least = on ? 1.02 : 0;
  const place = (raw) => {
    const v = of ? of(raw) : raw;
    if (v !== v) return NaN;
    if (v < stops[0][0]) return least;
    for (let k = 1; k < n; k += 1) if (v < stops[k][0]) return Math.max(least, k + (v - stops[k - 1][0]) / (stops[k][0] - stops[k - 1][0]));
    return n;
  };
  const colourAt = (x) => {
    if (!(x >= 1)) return on || !(x > 0) ? null : [...stops[0][1].slice(0, 3), stops[0][1][3] * x];
    const k = Math.min(n - 1, Math.floor(x)), u = Math.min(1, x - k);
    return k >= n || x >= n ? stops[n - 1][1] : mix(stops[k - 1][1], stops[k][1], u);
  };
  return { id: 'scale', place, colours: stops.map((s) => s[1].slice(0, 3)), colourAt, alpha: 0.7, smooth: true, key: null };
}
