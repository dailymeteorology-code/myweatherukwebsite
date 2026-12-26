/* Long range, the sea temperatures (26 Dec 2026): what the page says about a sea or a place in it, worked out from what the
   server sends (tools/modeldata/mdata/lr_sst.py). Nothing here draws: it is kept apart so that it can be tested.

   drivers.sst has
     frames    the past eight weeks as measured, then the next six months: a = difference from the 1991-2020 normal,
               b = the water's own temperature, sd = how far off the forecast may be (grids; ranges in range, abs, spread)
     seas      { id, box, year: [[day, difference, normal]] (one a week, a year back), normal: [[day, value]] (on to the last
               forecast month), months: [{ ym, v, n, sd, hit, base }], rank: { ym, place, warm, since } or nothing }
     record    { starts, from, miss, miss_models }: how far off past forecasts were by month ahead, beside the models' average */
import { sampler, sign, ymLong, ymName, fmtDay, dayMs } from './lrCommon.js';
import { sureness, tens } from './weekly.js';

export const EIGHT = 1.2816, HALF = 0.6745;                // how many spreads hold 8 cases in 10, and half of them
export const SEAS = {
  uk: 'All the seas round the UK', north: 'North Sea', channel: 'English Channel', celtic: 'Irish Sea and Celtic Sea', west: 'West of Scotland',
  norw: 'Norwegian Sea', biscay: 'Bay of Biscay', atl: 'North Atlantic', med: 'Western Mediterranean',
};
export const ready = (s) => s?.seas?.length > 0 && s.frames?.some((f) => f.kind === 'fcst' && f.sd) && s.frames.some((f) => f.kind === 'obs' && f.b);
export const one = (v) => (Math.round(v * 10) / 10 || 0).toFixed(1).replace('-', '−');          // the water's temperature
export const diff = (v) => sign(Math.round(v * 10) / 10 || 0, 1);                               // a difference; never "−0.0"

/* the frames the tiles show: the newest week measured, and every forecast month */
export function steps(s) {
  const obs = s.frames.filter((f) => f.kind === 'obs');
  return [obs[obs.length - 1], ...s.frames.filter((f) => f.kind === 'fcst')];
}
export const stepLabel = (f) => (f.kind === 'obs' ? `Measured, ${fmtDay(dayMs(f.from))}–${fmtDay(dayMs(f.to))}` : `Forecast, ${ymLong(f.month)}`);

/* the grids of every frame, ready to be asked for at a place */
export function readers(s) {
  const at = (b, [lo, hi]) => (b ? sampler(s.grid, b, lo, hi, 2) : () => null);
  return new Map(s.frames.map((f) => [f, { a: at(f.a, s.range), b: at(f.b, s.abs), sd: at(f.sd, s.spread) }]));
}

/* a sea's numbers, or a place's: { year: [{ day, v, n }], normal: [{ day, n }], at: one entry a step { v, b, n, sd, hit, base } }.
   A single place has the eight weeks and the months of the maps, and no record of its own; null = no sea there */
export function seaOf(s, R, place) {
  const st = steps(s), z = s.seas.find((x) => x.id === place.id);
  if (z) {
    const last = z.year[z.year.length - 1];
    return {
      year: z.year.map(([day, d, n]) => ({ day, v: n + d, n })), normal: z.normal.map(([day, n]) => ({ day, n })), rank: z.rank || null,
      at: st.map((f) => {
        if (f.kind === 'obs') return { v: last[1], b: last[1] + last[2], n: last[2] };
        const m = z.months.find((x) => x.ym === f.month);
        return m ? { v: m.v, b: m.v + m.n, n: m.n, sd: m.sd, hit: m.hit, base: m.base } : null;
      }),
    };
  }
  const get = (f) => { const r = R.get(f), v = r.a(place.lat, place.lon), b = r.b(place.lat, place.lon); return v == null || b == null ? null : { v, b, n: b - v, sd: r.sd(place.lat, place.lon) }; };
  const at = st.map(get);
  if (!at[0]) return null;
  const weeks = s.frames.filter((f) => f.kind === 'obs').map((f) => ({ f, g: get(f) })).filter((x) => x.g);
  const day = (f) => (f.kind === 'obs' ? new Date(dayMs(f.from) + 3 * 86400e3).toISOString().slice(0, 10) : `${f.month.slice(0, 4)}-${f.month.slice(4)}-15`);
  return { year: weeks.map(({ f, g }) => ({ day: day(f), v: g.b, n: g.n })), rank: null, at,
    normal: [...weeks.map(({ f, g }) => ({ day: day(f), n: g.n })), ...st.slice(1).map((f, i) => at[i + 1] && { day: day(f), n: at[i + 1].n }).filter(Boolean)] };
}

/* the chance that a month is warmer than normal, % */
export function warmer(v, sd) {
  const x = v / Math.max(0.05, sd), k = 1 / (1 + 0.2316419 * Math.abs(x));
  const tail = 0.3989423 * Math.exp((-x * x) / 2) * k * (0.3193815 + k * (-0.3565638 + k * (1.781478 + k * (-1.821256 + k * 1.330274))));
  return 100 * (x > 0 ? 1 - tail : tail);
}

const NTH = ['', 'second ', 'third '];
/* what is said of the newest week, or of a month: { title, lines } (each a whole sentence, for the translations) */
export function seaWords(f, c, rank) {
  if (!c) return { title: 'Land, or no value there.', lines: [] };
  const n = Math.abs(Math.round(c.v * 10) / 10);
  if (f.kind === 'obs') {
    return { title: n < 0.2 ? 'Close to normal' : `${n.toFixed(1)} °C ${c.v > 0 ? 'warmer' : 'colder'} than normal`,
      lines: [`The water is ${one(c.b)} °C.`, `The normal for the time of year is ${one(c.n)} °C.`,
        rank && `The ${NTH[rank.place - 1]}${rank.warm ? 'warmest' : 'coldest'} ${ymName(rank.ym)} since ${rank.since}.`].filter(Boolean) };
  }
  const up = warmer(c.v, c.sd), s = sureness(Math.min(99, Math.round(Math.max(up, 100 - up)))), ten = (x) => Math.round(x / 10);
  return { title: !s ? 'No clear signal: it could go either way' : `${s} ${up >= 50 ? 'warmer' : 'colder'} than normal, by about ${n.toFixed(1)} °C`,
    lines: [`The water: around ${one(c.b)} °C.`, `8 times in 10 between ${one(c.b - EIGHT * c.sd)} and ${one(c.b + EIGHT * c.sd)} °C.`,
      c.hit == null || c.base == null ? null
        : ten(c.hit) === ten(c.base) ? `Right about warmer or colder than normal in ${tens(c.hit)} of 10 past forecasts, about as often as a guess from recent years.`
          : `Right about warmer or colder than normal in ${tens(c.hit)} of 10 past forecasts; a guess from recent years, in ${ten(c.base)}.`].filter(Boolean) };
}

/* a point of the chart, for the line under it */
export function pointWords(p) {
  if (p.kind === 'month') return `${ymLong(p.ym)}: around ${one(p.v)} °C; 8 times in 10 between ${one(p.v - EIGHT * p.sd)} and ${one(p.v + EIGHT * p.sd)} °C`;
  return `Measured in the week of ${fmtDay(dayMs(p.day))}: ${one(p.v)} °C (${diff(p.v - p.n)})`;
}
