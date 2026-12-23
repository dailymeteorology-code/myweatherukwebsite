/* What TCM NOVA's chances mean, and how several of its maps make one chance: the same rules as the model's own
   (tools/tcm-nova/nova/chance.py), for the pages that put hours together.

   Since 23 December 2026 (a run's manifest has `chance`) a 3-hourly map is the chance of lightning within 40 km (25 miles) in
   the three hours round its time, on the UK's map and on Europe's, and a day's map the same at any time of that day. Runs made
   before spoke of about 10 km, and their day maps were only the likeliest three hours. */

/** A run whose chances have the meaning above. */
export const meansDay = (m) => !!m?.chance?.day;
/** Within how far of a place a run's chance is, in miles and km. */
export const KM = 40, MILES = 25;

/* what a storm brings: a share of the storms; and the chances that stand by themselves */
const OF_STORMS = new Set(['p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_downburst', 'p_supercell', 'p_tornado_env', 'p_training']);
const ALONE = new Set(['p_thunder', 'p_hail_any', 'p_heavy_rain', 'p_air', 'p_ens']);
/** A field that becomes "the chance at any time" over several maps, not their highest value. */
export const isChance = (f) => f === 'p_lightning' || f === 'p_severe' || OF_STORMS.has(f) || ALONE.has(f);

const rate = (p) => (p > 0 ? -Math.log1p(-Math.min(p, 0.9999)) : 0);
const ofRate = (lam, k) => (lam > 1e-7 ? -Math.expm1(-Math.exp(Math.min(5, Math.max(-30, k.a + k.b * Math.log(lam))))) : 0);

/* what the maps come to over the hours they stand for (a rate for every three of them), and the highest of them: NaN where
   none says anything */
function sum(ps, hours) {
  const n = ps[0].length, lam = new Float32Array(n), top = new Float32Array(n).fill(NaN);
  for (let q = 0; q < ps.length; q += 1) {
    const a = ps[q], h = hours[q] / 3;
    for (let i = 0; i < n; i += 1) {
      const p = a[i];
      if (p === p) { lam[i] += rate(p) * h; if (!(top[i] >= p)) top[i] = p; }
    }
  }
  return { lam, top };
}
/** How many hours of a window each of its times stands for: `step`, and half of it for the first and the last. */
export const windowHours = (leads, step = 3) => leads.map((_, i) => (leads.length > 1 && (i === 0 || i === leads.length - 1) ? step / 2 : step));
/** The same for any window (ms) and any times of maps that each speak of the three hours round theirs: every hour of the
    window goes to the map nearest it, and to none more than an hour and a half away. */
export function hoursOf(times, from, to) {
  const reach = 90 * 60e3;
  return times.map((t, i) => {
    const a = Math.max(from, t - reach, i ? (times[i - 1] + t) / 2 : -Infinity), b = Math.min(to, t + reach, i + 1 < times.length ? (t + times[i + 1]) / 2 : Infinity);
    return Math.max(0, b - a) / 3600e3;
  });
}

/** The chance at any time in the hours the maps `ps` stand for; never below the likeliest of them. k: { a, b }, fitted. */
export function together(ps, hours, k) {
  const { lam, top } = sum(ps, hours);
  for (let i = 0; i < lam.length; i += 1) lam[i] = Math.max(top[i], ofRate(lam[i], k));
  return lam;
}

/** One field from one time of a run to another, as one chance: at any time in between. leads: minutes, in order;
    get(lead, field) gives a map (a promise); hours: what each of them stands for. */
export async function anyTime(m, field, leads, get, hours = windowHours(leads, m.step_h || 3)) {
  const k = m.chance.day, maps = (f) => Promise.all(leads.map((l) => get(l, f)));
  if (ALONE.has(field)) return together(await maps(field), hours, k.thunder);
  if (field === 'p_severe' && ['p_hail', 'p_wind_damaging', 'p_tornado_env'].every((f) => m.fields?.[f])) {
    const [h, w, t, { top }] = await Promise.all([...['p_hail', 'p_wind_damaging', 'p_tornado_env'].map((f) => anyTime(m, f, leads, get, hours)), maps(field).then((a) => sum(a, hours))]);
    return h.map((v, i) => Math.max(top[i] || 0, 1 - (1 - v) * (1 - w[i]) * (1 - 0.3 * t[i])));
  }
  const [x, p] = await Promise.all([maps(field), maps('p_thunder')]), { lam, top } = sum(p, hours), n = lam.length, out = new Float32Array(n);
  if (field === 'p_lightning') {
    const high = sum(x, hours).top;
    for (let i = 0; i < n; i += 1) out[i] = Math.min(Math.max(top[i], ofRate(lam[i], k.thunder)), Math.max(high[i], ofRate(lam[i], k.within_10km || k.thunder)));
    return out;
  }
  /* the share of the window's storms that bring it, the stormiest hours counting most; never below its likeliest time */
  const share = new Float32Array(n), high = sum(x, hours).top;
  for (let q = 0; q < p.length; q += 1) {
    const a = x[q], b = p[q], h = hours[q] / 3;
    for (let i = 0; i < n; i += 1) if (b[i] > 0 && a[i] > 0) share[i] += rate(b[i]) * h * Math.min(1, a[i] / b[i]);
  }
  for (let i = 0; i < n; i += 1) out[i] = top[i] !== top[i] ? NaN : Math.max(high[i] || 0, lam[i] > 0 ? (Math.max(top[i], ofRate(lam[i], k.thunder)) * share[i]) / lam[i] : 0);
  return out;
}
