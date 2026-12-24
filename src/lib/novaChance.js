/* What TCM NOVA's chances mean, and how several of its maps make one chance: the same rules as the model's own
   (tools/tcm-nova/nova/chance.py), for the pages that put hours together.

   Since 23 December 2026 (a run's manifest has `chance`) a 3-hourly map is the chance of lightning within 40 km (25 miles) in
   the three hours round its time, on the UK's map and on Europe's, and a day's map the same at any time of that day. Runs made
   before spoke of about 10 km, and their day maps were only the likeliest three hours.

   The runs made hour by hour (tools/tcm-nova/nova/hourly.py; `chance.three`) speak of the half hour before and after a time. Their
   chance is a smaller number for the same threat, so whatever is told by the three hours' chance, the levels of the risk and the
   chance at any time of a longer window or a day, is worked out from the one that goes with it: `threeHours`, `inThree`. */

/** A run whose chances have the meaning above. */
export const meansDay = (m) => !!m?.chance?.day;
/** Within how far of a place a run's chance is, in miles and km. */
export const KM = 40, MILES = 25;

/* what a storm brings: a share of the storms; and the chances that stand by themselves */
const OF_STORMS = new Set(['p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_downburst', 'p_supercell', 'p_tornado_env', 'p_training']);
const ALONE = new Set(['p_thunder', 'p_hail_any', 'p_heavy_rain', 'p_air', 'p_ens']);
/** A field that becomes "the chance at any time" over several maps, not their highest value. */
export const isChance = (f) => f === 'p_lightning' || f === 'p_severe' || OF_STORMS.has(f) || ALONE.has(f);

/** A run whose times speak of one hour. */
export const isHourly = (m) => !!m?.chance?.three;
/** How long before and after its time a map speaks for, in minutes. */
export const reachOf = (m) => m?.chance?.minutes || 90;
/** From the chance of an hour to that of the three hours round it. k: the run's `chance.three`; first: the run's own time, of whose hour
    only half is still to come. */
export function threeHours(k, first = false) {
  const up = first ? Math.LN2 : 0;
  return (p) => {
    if (!(p > 0)) return p === p ? 0 : NaN;
    const q = Math.min(Math.max(p, 1e-6), 1 - 1e-6), z = Math.log(q / (1 - q)), w = z > k.from ? k.from + (z - k.from) / k.slope : z;
    return 1 / (1 + Math.exp((k.a - w - up) / k.b));
  };
}
/** A map `a` of a time of such a run as a three-hour map would have it; p: the hour's chance of lightning there. */
export function asThree(k, field, first, a, p) {
  if (field === 'p_hail_any') { const s = (first ? 2 : 1) / k.any_hail_share; return a.map((v) => (v > 0 ? Math.min(1, v * s) : v)); }
  if (field !== 'p_thunder' && field !== 'p_severe' && !OF_STORMS.has(field)) return a;                    // heavy rain is of three hours as it is
  const three = threeHours(k, first);
  return field === 'p_thunder' ? a.map(three) : a.map((v, i) => (v > 0 && p[i] > 0 ? Math.min(1, (v * three(p[i])) / p[i]) : v));
}
/** get(lead, field) of such a run -> the same in three-hour maps. */
export const inThree = (k, get) => async (lead, field) => {
  const [a, p] = await Promise.all([get(lead, field), field === 'p_severe' || OF_STORMS.has(field) ? get(lead, 'p_thunder') : null]);
  return asThree(k, field, lead === 0, a, p);
};

const rate = (p) => (p > 0 ? -Math.log1p(-Math.min(p, 0.9999)) : 0);
const ofRate = (lam, k) => (lam > 1e-7 ? -Math.expm1(-Math.exp(Math.min(5, Math.max(-30, k.a + k.b * Math.log(lam))))) : 0);

/* what the maps come to over the hours they stand for (a rate for every three of them), and the highest of `tops` (them, as a
   rule): NaN where none says anything */
function sum(ps, hours, tops = ps) {
  const n = ps[0].length, lam = new Float32Array(n), top = new Float32Array(n).fill(NaN);
  for (let q = 0; q < ps.length; q += 1) {
    const a = ps[q], b = tops[q], h = hours[q] / 3;
    for (let i = 0; i < n; i += 1) {
      const p = a[i];
      if (p === p) { lam[i] += rate(p) * h; if (!(top[i] >= b[i])) top[i] = b[i]; }
    }
  }
  return { lam, top };
}
/** How many hours of a window each of its times stands for: `step`, and half of it for the first and the last. reach (minutes): of
    times that are not evenly spaced, each the time nearest it, and no more than that on either side. */
export function windowHours(leads, step = 3, reach = null) {
  if (!reach) return leads.map((_, i) => (leads.length > 1 && (i === 0 || i === leads.length - 1) ? step / 2 : step));
  const t = leads.map((l) => l * 60e3), one = leads.length > 1 ? 0 : reach * 60e3;
  return hoursOf(t, t[0] - one, t[t.length - 1] + one, reach);
}
/** The same for any window (ms) and any times of maps that each speak of the time round theirs, `reach` minutes either side: every
    hour of the window goes to the map nearest it, and to none further away than that. */
export function hoursOf(times, from, to, minutes = 90) {
  const reach = minutes * 60e3;
  return times.map((t, i) => {
    const a = Math.max(from, t - reach, i ? (times[i - 1] + t) / 2 : -Infinity), b = Math.min(to, t + reach, i + 1 < times.length ? (t + times[i + 1]) / 2 : Infinity);
    return Math.max(0, b - a) / 3600e3;
  });
}

/** The chance at any time in the hours the maps `ps` stand for; never below the likeliest of them (or of `tops`). k: { a, b }, fitted. */
export function together(ps, hours, k, tops = ps) {
  const { lam, top } = sum(ps, hours, tops);
  for (let i = 0; i < lam.length; i += 1) lam[i] = Math.max(top[i], ofRate(lam[i], k));
  return lam;
}

/** One field from one time of a run to another, as one chance: at any time in between. leads: minutes, in order;
    get(lead, field) gives a map (a promise); hours: what each of them stands for. Of a run made hour by hour the three-hour maps
    are put together; in a window shorter than that the hour's own chances are what it is never below. */
export async function anyTime(m, field, leads, get, hours = windowHours(leads, m.step_h || 3, isHourly(m) ? reachOf(m) : null)) {
  const k = m.chance.day, hourly = isHourly(m), read = hourly ? inThree(m.chance.three, get) : get;
  const maps = (f) => Promise.all(leads.map((l) => read(l, f)));
  const short = hourly && hours.reduce((a, b) => a + b, 0) < 3 - 1e-6, own = (f, a) => (short ? Promise.all(leads.map((l) => get(l, f))) : a);
  if (ALONE.has(field)) { const a = await maps(field); return together(a, hours, k.thunder, await own(field, a)); }
  if (field === 'p_severe' && ['p_hail', 'p_wind_damaging', 'p_tornado_env'].every((f) => m.fields?.[f])) {
    const [h, w, t, { top }] = await Promise.all([...['p_hail', 'p_wind_damaging', 'p_tornado_env'].map((f) => anyTime(m, f, leads, get, hours)),
      maps(field).then(async (a) => sum(a, hours, await own(field, a)))]);
    return h.map((v, i) => Math.max(top[i] || 0, 1 - (1 - v) * (1 - w[i]) * (1 - 0.3 * t[i])));
  }
  const [x, p] = await Promise.all([maps(field), maps('p_thunder')]), { lam, top } = sum(p, hours, await own('p_thunder', p)), n = lam.length, out = new Float32Array(n);
  if (field === 'p_lightning') {
    const high = sum(x, hours).top;
    for (let i = 0; i < n; i += 1) out[i] = Math.min(Math.max(top[i], ofRate(lam[i], k.thunder)), Math.max(high[i], ofRate(lam[i], k.within_10km || k.thunder)));
    return out;
  }
  /* the share of the window's storms that bring it, the stormiest hours counting most; never below its likeliest time */
  const share = new Float32Array(n), high = sum(x, hours, await own(field, x)).top;
  for (let q = 0; q < p.length; q += 1) {
    const a = x[q], b = p[q], h = hours[q] / 3;
    for (let i = 0; i < n; i += 1) if (b[i] > 0 && a[i] > 0) share[i] += rate(b[i]) * h * Math.min(1, a[i] / b[i]);
  }
  for (let i = 0; i < n; i += 1) out[i] = top[i] !== top[i] ? NaN : Math.max(high[i] || 0, lam[i] > 0 ? (Math.max(top[i], ofRate(lam[i], k.thunder)) * share[i]) / lam[i] : 0);
  return out;
}
