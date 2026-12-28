/* Long range, the five weeks ahead (25 Dec 2026): what the page says about a place, worked out from the weekly maps the
   server sends (tools/modeldata/mdata/lr_weeks.py). Nothing here draws: it is kept apart so that it can be tested.

   For each week and variable the server sends the expected difference from normal, the chance that the week is above
   normal, the chances of its lowest and highest fifth, and the record of past forecasts on a coarse grid:
     gain   how much better than expecting an average week of recent years the forecasts were, each year tested with a
            fit made without it (0 = no better)
     hit    how often they were on the right side of normal, %          base   the same for a guess from recent years, 50 at least */
import { landIn, sampler, projFor, PAL, sign, fmtDay, dayMs } from './lrCommon.js';

/* below this the forecast has shown nothing here, and nothing is drawn */
export const NO_GAIN = 0.01;
export const LEAN = 0.8;                                   // a map's lean (chance of the high fifth less the low one) at full colour, the weeks' and the months' alike

/* rain as a share of normal is known to the nearest 5% at best */
const five = (v) => Math.round(v / 5) * 5;
const whole = (v) => sign(Math.round(v) || 0, 0);          // never "−0"
export const WEEK_VARS = {
  t: { name: 'Temperature', title: 'Temperature, week by week', up: 'warmer', down: 'colder', span: 5, pal: PAL.t, view: 'weu', fmt: (v) => `${sign(Math.round(v * 10) / 10 || 0)} °C`,
    key: [[-5, '−5'], [-2.5, '−2.5'], [0, 'normal'], [2.5, '+2.5'], [5, '+5 °C']], keyTitle: 'Difference from the 1991–2020 normal for the week' },
  p: { name: 'Rain and snow', title: 'Rain and snow, week by week', up: 'wetter', down: 'drier', span: 150, pal: PAL.p, view: 'weu', fmt: (v) => `${whole(five(v))}%`,
    key: [[-100, 'none'], [-50, 'half'], [0, 'normal'], [75, '1¾×'], [150, '2½×']], keyTitle: 'Precipitation as a share of the normal for the week',
    scale: (v) => (v < 0 ? v / 100 : v / 150) },
  m: { name: 'Pressure', title: 'Pressure, week by week', up: 'higher', down: 'lower', span: 15, pal: PAL.m, view: 'watl', fmt: (v) => `${whole(v)} hPa`,
    key: [[-15, '−15'], [-7.5, '−7.5'], [0, 'normal'], [7.5, '+7.5'], [15, '+15 hPa']], keyTitle: 'Mean-sea-level pressure against normal (lines: the week\'s isobars, every 4 hPa)' },
  z: { name: '500 hPa pattern', title: 'The jet-stream pattern (500 hPa), week by week', up: 'higher', down: 'lower', span: 20, pal: PAL.z, view: 'watl', fmt: (v) => `${whole(v)} dam`,
    key: [[-20, '−20'], [-10, '−10'], [0, 'normal'], [10, '+10'], [20, '+20 dam']], keyTitle: 'Height of the 500 hPa level against normal (lines: its height, every 6 dam)' },
};
export const hasChances = (k) => k === 't' || k === 'p';
export const colourOf = (k) => { const V = WEEK_VARS[k]; return (v) => V.pal(V.scale ? V.scale(v) : v / V.span); };

/* a week's days: "24–30 Dec"; "31 Dec–6 Jan" comes in two pieces, so that a narrow tile breaks it between the dates */
export function weekDates(w) {
  const a = fmtDay(dayMs(w.from.slice(0, 10))), b = fmtDay(dayMs(w.to.slice(0, 10)) - 86400e3);
  const [d, m] = a.split(' ');
  return b.endsWith(m) ? [`${d}–${b}`] : [`${a}–`, b];
}
export const weekLabel = (w) => `Week ${w.week} · ${weekDates(w).join('')}`;

/* where the maps come from: the line under them and on the picture. The server says which forecasts went into each week
   (`used`), so that this is true of the maps as they are now: without ECMWF's extended range it is not named */
const uses = (data, k, i, what) => (data.used?.[i]?.[k] || []).includes(what);
export function weekSource(data, k) {
  const day = (s) => fmtDay(dayMs(s.slice(0, 10))), late = data.run_late && data.run_late !== data.run;
  const from = `NOAA GEFS ${day(data.run)} 00Z run (31 members, via AWS${late ? `; weeks 3 to 5 from the ${day(data.run_late)} run` : ''})${uses(data, k, 0, 'ecmwf') ? ', with ECMWF\'s ensemble (50 members) for weeks 1 and 2' : ''}`;
  if (!data.record) return `${from}. Normal: 1991–2020.`;
  return `${from}, corrected on their past forecasts.${uses(data, k, 2, 'extended') ? ` Weeks 3 to 5: also ECMWF's extended range of ${day(data.extended.run)} (CC BY 4.0).` : ''} Normal: ERA5, 1991–2020.`;
}
/* the same for the 'i': how the maps are made */
export function weekMade(data, k) {
  const ext = uses(data, k, 2, 'extended');
  return ['NOAA\'s GEFS makes 31 forecasts from slightly different starts, to 35 days. For weeks 1 and 2 ECMWF\'s 50 are added, because that has clearly beaten GEFS alone.',
    ext && 'For weeks 3 to 5 ECMWF\'s extended range is added too: 101 forecasts, 46 days ahead, read from its open charts. On past forecasts it helped clearly in week 3 and a little in week 4; in week 5 it made no clear difference.',
    ext ? 'They are not shown as they come. Each model drifts away from the real weather in its own way, by week and season: that is measured on its past forecasts and taken out. What is left is believed only as far as it has come true before: nearly all of it in week 1, about two thirds of it by week 5.'
      : 'They are not shown as they come. Each model drifts away from the real weather in its own way, by week and season: that is measured on its past forecasts and taken out. What is left is believed only as far as it has come true before: nearly all of it in week 1, less than half of it by week 5.',
    k === 't' && 'The climate has warmed since 1991–2020, so an ordinary week of recent years is already a little warmer than normal.',
    k === 't' && data.sea_days >= 20 && 'The air over the seas near by counts for temperature too, because it changes slowly: when it has been warmer than usual for the last 30 days, the weeks ahead tend to be milder.'].filter(Boolean);
}

/* every field of one variable, ready to be asked for at a place: one entry a week */
export function readers(data, k) {
  const g = data?.grid, r = data?.ranges || {}, rec = data?.record;
  const pct = r.c || [0, 100];
  const at = (b64, [lo, hi], grid = g) => (b64 ? sampler(grid, b64, lo, hi, 2) : null);
  return (data?.weeks || []).map((w, i) => ({
    d: r[k] ? at(w[k], r[k]) : null, up: at(w[`${k}_up`], pct), lo: at(w[`${k}_lo`], pct), hi: at(w[`${k}_hi`], pct),
    mm: k === 'p' && r.p_mm ? at(w.p_mm, r.p_mm) : null,
    gain: rec?.[k]?.gain?.[i] ? at(rec[k].gain[i], rec[k].gain_range, rec.grid) : null,
    hit: rec?.[k]?.hit?.[i] ? at(rec[k].hit[i], pct, rec.grid) : null,
    base: rec?.[k]?.base?.[i] ? at(rec[k].base[i], pct, rec.grid) : null,
  }));
}

/* a map layer's value where past forecasts were no better than expecting the average: drawn grey, and the key says what that is */
export const NOTHING = 1e6;
/** Is there any of it on the map of a view? The whole map is asked, corners and all: it reaches further than the box its view must show, and
    grey out there went without its key. Of a map drawn on land alone, the land is. A point or two are no patch of it. aspect: the map's
    height by its width. */
export function showsGrey(view, layer, aspect = 0.82, landOf = landIn) {
  if (!layer) return false;
  const W = 48, H = Math.round(W * aspect), proj = projFor(view, W, H), land = layer.landOnly ? landOf(proj, W, H) : null;
  let n = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = !land || land(x, y) ? proj.invert([x + 0.5, y + 0.5]) : null;
    if (p && layer.value(p[1], p[0]) === NOTHING && (n += 1) > 3) return true;
  }
  return false;
}

/* the three chances to the nearest 5%, none under 5: the middle one is what is left */
export function threeChances(lo, hi) {
  let [l, h] = [lo, hi].map((x) => Math.min(90, Math.max(5, Math.round(x / 5) * 5)));
  const over = Math.max(0, l + h - 95);
  if (l > h) l -= over; else h -= over;
  return { lo: l, mid: 100 - l - h, hi: h };
}

/* a place's numbers for one week: a region is the mean of its towns; null where there is no forecast there */
export function weekAt(R, place) {
  if (!R?.d) return null;
  const pts = place.pts || [[place.lat, place.lon]];
  const out = {};
  for (const f of ['d', 'up', 'lo', 'hi', 'mm', 'gain', 'hit', 'base']) {
    if (!R[f]) { out[f] = null; continue; }
    let s = 0, n = 0;
    for (const [la, lo] of pts) { const v = R[f](la, lo); if (v != null) { s += v; n++; } }
    out[f] = n ? s / n : null;
  }
  if (out.d == null) return null;
  out.boxes = out.lo != null && out.hi != null ? threeChances(out.lo, out.hi) : null;
  out.nothing = out.gain != null && out.gain < NO_GAIN;
  return out;
}

/* so many of ten, from a share in %; what is right 97 times in 100 is not right "10 of 10" */
export const tens = (p) => (p >= 95 ? 'over 9' : Math.round(p / 10));

/* how sure, from the chance of the likelier side */
export function sureness(p) {
  return p >= 95 ? 'Almost certainly' : p >= 85 ? 'Very likely' : p >= 70 ? 'Likely' : p >= 58 ? 'Leaning' : null;
}

/* what the week says at a place, in plain words: { title, chance, record } (each a whole sentence, for the translations) */
export function weekWords(k, c) {
  const V = WEEK_VARS[k];
  if (!c) return { title: 'No forecast here.', chance: null, record: null };
  const what = k === 't' ? 'warmer or colder' : k === 'p' ? 'wetter or drier' : 'higher or lower';
  const ten = (x) => Math.round(x / 10);
  const same = c.base != null && (ten(c.hit) === ten(c.base) || (c.nothing && Math.abs(c.hit - c.base) < 8));
  const record = c.hit == null ? null
    : c.base == null ? `Right about ${what} than normal in ${tens(c.hit)} of 10 past weeks.`
      : same ? `Right about ${what} than normal in ${tens(c.hit)} of 10 past weeks, about as often as a guess from recent years.`
        : `Right about ${what} than normal in ${tens(c.hit)} of 10 past weeks; a guess from recent years, in ${ten(c.base)}.`;
  if (c.nothing) return { title: 'No better than the average here, this far ahead', chance: 'Past forecasts for this week ahead were not clearly better than expecting an average week, so none is given.', record };
  const up = c.up == null ? (c.d >= 0 ? 60 : 40) : c.up;
  const side = up >= 50 ? V.up : V.down, p = Math.min(99, Math.round(Math.max(up, 100 - up)));
  const s = sureness(p), n = Math.abs(Math.round(c.d));
  let title;
  if (!s || (k !== 't' && k !== 'p' && n < 1)) title = c.boxes?.mid >= 70 ? 'Close to normal is most likely' : 'No clear signal: it could go either way';
  else if (k === 't') title = `${s} ${side} than normal, by about ${Math.abs(c.d).toFixed(1)} °C`;
  else if (k === 'p') title = `${s} ${side} than normal: about ${Math.round(c.mm ?? 0)} mm, ${five(100 + c.d)}% of a normal week`;
  else title = `${s} ${side} than normal, by about ${n} ${k === 'm' ? 'hPa' : 'dam'}`;
  return { title, chance: c.up == null ? null : `The chance it is ${side} than normal: ${p}%.`, record };
}
