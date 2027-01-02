/* The Climate Graph's figures: days, months or years turned into bars with their average, and a sentence about them.

   days     [[day, high, low, rain, partial?], ...] from /api/location/days or /api/climate/days
   series   { years: { 1884: { tmax: [12], tmin: [12], rain: [12] } }, usual } from /api/climate/months (the Met Office)
   usual    { tmax: [12], tmin: [12], rain: [12] }, the 1991-2020 average of each month
   a bar    { id, hi, lo, rain, nHi, nLo, nRain, partial }: the measured high, low and rain and their averages */
import { normalOn } from '@/lib/location/outside';

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const noon = (day) => Date.parse(`${day}T12:00:00Z`);
export const addDays = (day, n) => new Date(noon(day) + n * 864e5).toISOString().slice(0, 10);
export const lenOf = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const have = (a, k) => a.filter((b) => b[k] != null);
export const dayText = (day, o = { weekday: 'long', day: 'numeric', month: 'long' }) => new Date(noon(day)).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });

/** Every day from the first to the last asked for, one nobody measured left empty, so the days stay evenly spaced. */
export function dayBars(days, usual, from, to) {
  if (!days.length) return [];
  const by = new Map(days.map((d) => [d[0], d])), a = from && from > days[0][0] ? from : days[0][0], b = to && to < days.at(-1)[0] ? to : days.at(-1)[0], out = [];
  for (let d = a; d <= b; d = addDays(d, 1)) {
    const v = by.get(d) || [d, null, null, null], n = normalOn(usual, noon(d)), m = Number(d.slice(5, 7)) - 1;
    out.push({ id: d, hi: v[1], lo: v[2], rain: v[3], partial: !!v[4], nHi: n?.hi ?? null, nLo: n?.lo ?? null, nRain: usual?.rain ? usual.rain[m] / lenOf(Number(d.slice(0, 4)), m) : null });
  }
  return out;
}

/** The twelve months of a year. The Met Office's own figures where they are out (areas), our days for the rest. */
export function monthBars(year, { days = [], series = null, usual }) {
  return MONTHS.map((_, m) => {
    const id = `${year}-${String(m + 1).padStart(2, '0')}`, s = series?.[year], n = { nHi: usual?.tmax?.[m] ?? null, nLo: usual?.tmin?.[m] ?? null, nRain: usual?.rain?.[m] ?? null };
    if (s && s.tmax[m] != null && s.tmin[m] != null && s.rain[m] != null) return { id, hi: s.tmax[m], lo: s.tmin[m], rain: s.rain[m], ...n, partial: false };
    const d = dayBars(days.filter((x) => x[0].startsWith(id)), usual), whole = d.filter((b) => !b.partial), len = lenOf(year, m);
    if (have(whole, 'hi').length < 5) return { id, hi: null, lo: null, rain: null, ...n, partial: false };
    const wet = have(d, 'rain'), partial = whole.length < len - 1;
    /* a month not over yet is held against the average of the days it has had */
    return { id, hi: mean(have(whole, 'hi').map((b) => b.hi)), lo: mean(have(whole, 'lo').map((b) => b.lo)), rain: wet.length ? wet.reduce((q, b) => q + b.rain, 0) : null,
      nHi: partial ? mean(have(d, 'nHi').map((b) => b.nHi)) : n.nHi, nLo: partial ? mean(have(d, 'nLo').map((b) => b.nLo)) : n.nLo,
      nRain: n.nRain == null ? null : partial ? (n.nRain * wet.length) / len : n.nRain, partial, days: whole.length };
  });
}

/** One month (0-11) of every year from `from` to `to`, or whole years (month null). A year not finished is left out. */
export function yearBars(series, { month = null, from, to }) {
  const u = series.usual, out = [];
  const lens = MONTHS.map((_, m) => lenOf(2001, m)), yearly = (a) => (a.every((x) => x != null) ? a.reduce((s, x, m) => s + x * lens[m], 0) / 365 : null);
  const n = month == null ? { nHi: yearly(u.tmax), nLo: yearly(u.tmin), nRain: u.rain.reduce((s, x) => s + x, 0) } : { nHi: u.tmax[month], nLo: u.tmin[month], nRain: u.rain[month] };
  for (let y = from; y <= to; y++) {
    const s = series.years[y];
    const v = !s ? [null, null, null] : month == null ? [yearly(s.tmax), yearly(s.tmin), s.rain.every((x) => x != null) ? s.rain.reduce((a, x) => a + x, 0) : null] : [s.tmax[month], s.tmin[month], s.rain[month]];
    out.push({ id: String(y), hi: v[0], lo: v[1], rain: v[2], ...n, partial: false });
  }
  while (out.length && out.at(-1).hi == null && out.at(-1).rain == null) out.pop();
  return out;
}

/** A period against its average: how far its mean temperature is from it, and its rain as a share of the usual. */
export function against(bars) {
  const t = bars.filter((b) => !(b.partial && /^\d{4}-\d\d-\d\d$/.test(b.id)) && b.hi != null && b.lo != null && b.nHi != null && b.nLo != null), r = bars.filter((b) => b.rain != null && b.nRain != null);
  /* months count by their days, so that a year of them is the year's own average */
  const w = (b) => (/^\d{4}-\d\d$/.test(b.id) ? b.days || lenOf(Number(b.id.slice(0, 4)), Number(b.id.slice(5)) - 1) : 1), W = t.reduce((s, b) => s + w(b), 0);
  const rain = r.reduce((s, b) => s + b.rain, 0), usual = r.reduce((s, b) => s + b.nRain, 0);
  return { off: W ? t.reduce((s, b) => s + w(b) * ((b.hi + b.lo) / 2 - (b.nHi + b.nLo) / 2), 0) / W : null, rain: r.length ? rain : null, share: usual > 0 ? rain / usual : null };
}

const best = (bars, k, sign = 1) => have(bars, k).reduce((m, b) => (!m || sign * b[k] > sign * m[k] ? b : m), null);
export const extremes = (bars) => ({ high: best(bars, 'hi'), low: best(bars, 'lo', -1), wet: have(bars, 'rain').some((b) => b.rain >= 0.1) ? best(bars, 'rain') : null });

export const minus = (x, d = 0) => { const s = Math.abs(x).toFixed(d); return x < 0 && Number(s) !== 0 ? `−${s}` : s; };
const mm = (x) => `${x < 10 ? Number(x.toFixed(1)) : Math.round(x)} mm`;
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
const andList = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);

/** What most people will read: how it compared with the average (left out where `brief`: the figures stand above it), and what stood out. show: { temp, rain }. */
export function climateSentence({ kind, bars, show = { temp: true, rain: true }, name = '', going = false, month = null, brief = false }) {
  if (!bars.some((b) => b.hi != null || b.rain != null)) return '';
  const x = extremes(bars);
  if (kind === 'years') {
    const what = month == null ? 'year' : MONTHS[month], first = bars.find((b) => b.hi != null || b.rain != null)?.id, out = [];
    const t = bars.filter((b) => b.hi != null && b.lo != null).map((b) => ({ ...b, m: (b.hi + b.lo) / 2 })), r = have(bars, 'rain');
    const last = (show.temp ? t : r).at(-1);
    if (show.temp && t.length > 2) {
      const w = best(t, 'm'), c = best(t, 'm', -1);
      out.push(`The warmest ${what} since ${first} was ${w.id === last.id ? `${w.id}, the last one` : w.id}, and the coldest ${c.id}.`);
      if (last.id !== w.id && last.id !== c.id) { const k = t.filter((b) => b.m > last.m).length + 1, warm = k <= t.length / 2; out.push(`${last.id} was the ${ordinal(warm ? k : t.length - k + 1)} ${warm ? 'warmest' : 'coldest'} of ${t.length}.`.replace('1st ', '')); }
    }
    if (show.rain && r.length > 2) { const w = best(r, 'rain'), d = best(r, 'rain', -1); out.push(show.temp ? `The wettest was ${w.id}, with ${mm(w.rain)}.` : `The wettest ${what} since ${first} was ${w.id}, with ${mm(w.rain)}, and the driest ${d.id}, with ${mm(d.rain)}.`); }
    return out.join(' ');
  }
  const a = against(bars), out = [], was = going ? 'has been' : 'was', head = name || 'It';
  const cold = a.off != null && a.off < 0, off = a.off == null ? null : Math.abs(a.off).toFixed(1);
  const temp = show.temp && a.off != null ? (Number(off) < 0.3 ? `close to average for temperature` : `${off}°C ${cold ? 'colder' : 'warmer'} than average`) : null;
  const pct = a.share == null ? null : Math.round(a.share * 100);
  const rain = show.rain && a.rain != null ? `${mm(a.rain)} of rain${pct == null ? '' : `, ${pct}% of the usual amount${going ? ' by now' : ''}`}` : null;
  if ((temp || rain) && !brief) out.push(temp ? `${head} ${was} ${temp}${rain ? `, with ${rain}` : ''}.` : `${head} ${going ? 'has had' : 'had'} ${rain}.`);
  if (kind === 'months') {
    const nm = (b) => MONTHS[Number(b.id.slice(5)) - 1], bits = [];
    if (show.temp) { const n = bars.filter((b) => b.hi != null && b.lo != null && b.nHi != null); const w = n.filter((b) => b.hi + b.lo > b.nHi + b.nLo).length; if (n.length > 2) bits.push(`${w} of ${n.length} months ${going ? 'have been' : 'were'} warmer than average`); }
    if (show.rain && x.wet) bits.push(`the wettest was ${nm(x.wet)} with ${mm(x.wet.rain)}`);
    if (bits.length) out.push(`${bits[0][0].toUpperCase()}${bits[0].slice(1)}${bits[1] ? `, and ${bits[1]}` : ''}.`);
  } else {
    const long = bars.length > 60, on = (b) => dayText(b.id, long ? { day: 'numeric', month: 'long' } : { weekday: 'long', day: 'numeric' }).replace(/^(\w+) (\d+)$/, (_, w, d) => (long ? `${w} ${d}` : `${w} ${ordinal(Number(d))}`)), bits = [];
    if (show.temp && x.high) bits.push(`the highest temperature ${was} ${minus(Math.round(x.high.hi))}°C on ${on(x.high)}`);
    if (show.temp && x.low) bits.push(`the lowest ${minus(Math.round(x.low.lo))}°C on ${on(x.low)}`);
    if (show.rain && !show.temp && x.wet) bits.push(`the wettest day ${was} ${on(x.wet)} with ${mm(x.wet.rain)}`);
    if (bits.length) { const s = andList(bits); out.push(`${s[0].toUpperCase()}${s.slice(1)}.`); }
  }
  return out.join(' ');
}
