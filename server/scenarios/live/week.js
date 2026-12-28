/**
 * The week ahead as three scenarios, one each from three global models: ECMWF, GFS and the Met Office Global, as the
 * site has them itself (runs.js), from the day's midnight run.
 *
 * Each model's run is one scenario. How likely each is comes from how well they agree: the mean pressure patterns of
 * the days two models share are compared (RMS difference over the map). A model whose week is close to the other two's
 * is more likely; one on its own is less likely. Weights are 1 + the sum of its agreement with each other model, where
 * agreement = max(0, 1 - RMS / 8 hPa), then brought to 100 per cent. A measure of consensus, not a calibrated
 * probability, and the graphic says so.
 */
import { daysOf, newestRuns, readWeek } from './runs.js';

export const MODELS = [
  { id: 'ifs', name: 'ECMWF', full: 'ECMWF IFS' },
  { id: 'gfs', name: 'GFS', full: 'NOAA GFS' },
  { id: 'mo_global', name: 'UKMO', full: 'Met Office Global 10 km' },
];
/* the points of the map: 48 to 62 N, 14 W to 7 E */
export const LATS = Array.from({ length: 29 }, (_, i) => 48 + i * 0.5);
export const LONS = Array.from({ length: 29 }, (_, i) => -14 + i * 0.75);
export const POINTS = LATS.flatMap((la) => LONS.map((lo) => [la, lo]));
export const AGREE_SCALE = 8;                                 // hPa RMS difference at which agreement reaches zero

export const CITIES = [
  ['London', 51.51, -0.13], ['Norwich', 52.63, 1.3], ['Plymouth', 50.38, -4.14], ['Cardiff', 51.48, -3.18],
  ['Birmingham', 52.49, -1.89], ['Manchester', 53.48, -2.24], ['Newcastle', 54.98, -1.61], ['Belfast', 54.6, -5.93],
  ['Glasgow', 55.86, -4.25], ['Edinburgh', 55.95, -3.19], ['Aberdeen', 57.15, -2.09], ['Inverness', 57.48, -4.22],
];

function bilinear(field, lat, lon) {
  const fi = Math.max(0, Math.min(LATS.length - 1.0001, (lat - LATS[0]) / 0.5)); const fj = Math.max(0, Math.min(LONS.length - 1.0001, (lon - LONS[0]) / 0.75));
  const i0 = Math.floor(fi); const j0 = Math.floor(fj); const ti = fi - i0; const tj = fj - j0;
  const v = (i, j) => field[i * LONS.length + j];
  return (1 - ti) * ((1 - tj) * v(i0, j0) + tj * v(i0, j0 + 1)) + ti * ((1 - tj) * v(i0 + 1, j0) + tj * v(i0 + 1, j0 + 1));
}
export function roundTo100(ps) {
  const raw = ps.map((p) => p * 100); const fl = raw.map(Math.floor);
  const rem = 100 - fl.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - fl[i], i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; k < rem; k += 1) fl[order[k][1]] += 1;
  return fl;
}
const COMPASS = ['northerly', 'north-easterly', 'easterly', 'south-easterly', 'southerly', 'south-westerly', 'westerly', 'north-westerly'];
const r1 = (x) => Math.round(x * 10) / 10;
const mean = (a) => { const v = a.filter((x) => x != null && !Number.isNaN(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };

/** The scenarios of `weeks`: [{ id, name, full, whole, mslp, rain, city }] as readWeek gives them, `days` their dates. */
export function buildScenarios(weeks, { days: time, climate = null, issued = new Date(), run = null } = {}) {
  const monthIdx = new Date(`${time[3]}T12:00:00Z`).getUTCMonth();
  const climTmax = climate?.series?.UK?.vars?.Tmax?.months?.[monthIdx];
  const climTmin = climate?.series?.UK?.vars?.Tmin?.months?.[monthIdx];
  if (weeks.length < 2) throw new Error('Fewer than two models have the week');

  const over = (rows, d) => rows[d[0]].map((_, p) => mean(d.map((k) => rows[k][p])));
  const models = weeks.map((m) => {
    const days = time.map((_, d) => d).filter((d) => m.whole[d]);
    return { ...m, days, map: over(m.mslp, days), total: m.rain[days[0]].map((_, p) => days.reduce((s, d) => s + m.rain[d][p], 0)) };
  });

  // how well each two agree: their mean pressure over the days both have
  const rms = (a, b) => Math.sqrt(mean(a.map((x, i) => (x - b[i]) ** 2)));
  const apart = models.map((a) => models.map((b) => { if (a === b) return null; const both = a.days.filter((d) => b.days.includes(d)); return rms(over(a.mslp, both), over(b.mslp, both)); }));
  const agreement = apart.map((row) => row.map((x) => (x == null ? null : Math.max(0, 1 - x / AGREE_SCALE))));
  const pairRms = apart.map((row) => row.map((x) => (x == null ? null : r1(x))));
  const weights = agreement.map((row) => 1 + row.reduce((s, x) => s + (x || 0), 0));
  const tot = weights.reduce((a, b) => a + b, 0);
  const pct = roundTo100(weights.map((w) => w / tot));

  const scenarios = models.map((m, mi) => {
    const daily = time.map((date, d) => (!m.whole[d] ? { date, missing: true } : {
      date, tmax: r1(mean(m.city.tmax[d])), tmin: r1(mean(m.city.tmin[d])), rain: r1(mean(m.city.rain[d])), wind: Math.round(Math.max(...m.city.wind[d])),
    }));
    const ok = daily.filter((d) => !d.missing);
    const cityRain = CITIES.map(([n], k) => [n, m.days.reduce((s, d) => s + m.city.rain[d][k], 0)]);
    const windMax = CITIES.map(([n], k) => [n, Math.max(...m.days.map((d) => m.city.wind[d][k]))]);
    const wettest = [...cityRain].sort((a, b) => b[1] - a[1])[0];
    const windiest = [...windMax].sort((a, b) => b[1] - a[1])[0];
    const c = [54.5, -3]; const h = 1.5;
    const dpdy = (bilinear(m.map, c[0] + h, c[1]) - bilinear(m.map, c[0] - h, c[1])) / (2 * h * 111);
    const dpdx = (bilinear(m.map, c[0], c[1] + h) - bilinear(m.map, c[0], c[1] - h)) / (2 * h * 111 * Math.cos(c[0] * Math.PI / 180));
    const strength = Math.hypot(dpdx, dpdy) * 1000;
    const fromDeg = (Math.atan2(dpdy, -dpdx) * 180 / Math.PI + 360) % 360; // from geostrophic u=-dp/dy, v=dp/dx
    const flow = strength < 2 ? 'slack' : COMPASS[Math.round(fromDeg / 45) % 8];
    const tmaxW = mean(ok.map((d) => d.tmax)); const tminW = mean(ok.map((d) => d.tmin));
    const centres = [];
    for (let i = 0; i < LATS.length; i += 1) for (let k = 0; k < LONS.length; k += 1) {
      const val = m.map[i * LONS.length + k]; let isMax = true; let isMin = true;
      for (let di = -4; di <= 4; di += 1) for (let dk = -4; dk <= 4; dk += 1) {      // within 2 degrees of latitude and 3 of longitude
        if (!di && !dk) continue; const ii = i + di; const kk = k + dk;
        if (ii < 0 || kk < 0 || ii >= LATS.length || kk >= LONS.length) continue;
        const o = m.map[ii * LONS.length + kk]; if (o >= val) isMax = false; if (o <= val) isMin = false;
      }
      if (isMax && val >= 1012) centres.push({ type: 'H', lat: LATS[i], lon: LONS[k], hPa: Math.round(val) });
      if (isMin && val <= 1012) centres.push({ type: 'L', lat: LATS[i], lon: LONS[k], hPa: Math.round(val) });
    }
    const s = {
      model: m.name, modelFull: m.full, probability: pct[mi], weight: weights[mi],
      agreement: models.map((o, oi) => (oi === mi ? null : { model: o.name, pct: Math.round(agreement[mi][oi] * 100), rms: pairRms[mi][oi] })).filter(Boolean),
      daysAvailable: m.days.length,
      mslp: m.map.map(r1), rain: m.total.map(r1), daily, centres,
      week: {
        tmax: r1(tmaxW), tmin: r1(tminW), rain: r1(mean(cityRain.map((x) => x[1]))),
        wettest: { city: wettest[0], mm: Math.round(wettest[1]) }, windiest: { city: windiest[0], mph: Math.round(windiest[1]) },
        pressure: Math.round(mean(CITIES.map(([, la, lo]) => bilinear(m.map, la, lo)))), flow, flowStrength: r1(strength),
        tmaxAnom: climTmax != null ? r1(tmaxW - climTmax) : null, tminAnom: climTmin != null ? r1(tminW - climTmin) : null,
      },
    };
    return Object.assign(s, describe(s));
  });

  scenarios.sort((a, b) => b.weight - a.weight);
  const ranks = ['Most likely', 'Less likely', 'Least likely'];
  scenarios.forEach((s, i) => { s.rank = ranks[i]; });
  return {
    issued: issued.toISOString(), run, validFrom: time[0], validTo: time[time.length - 1], days: time,
    grid: { lats: LATS, lons: LONS }, cities: CITIES.map(([n, la, lo]) => ({ name: n, lat: la, lon: lo })),
    models: models.map((m) => ({ name: m.name, full: m.full, days: m.days.length })),
    climateMonth: monthIdx,
    method: 'Each scenario is one model’s forecast. How likely each is comes from how well the models agree: their average pressure maps for the week are compared, and the one the others back most ranks highest. It measures agreement; it is not a calibrated probability.',
    scenarios,
  };
}

function describe(s) {
  const w = s.week;
  const press = w.pressure >= 1022 ? 'high' : w.pressure >= 1014 ? 'fairly high' : w.pressure >= 1006 ? 'low' : 'very low';
  const rain = w.rain < 4 ? 'mostly dry' : w.rain < 12 ? 'some rain at times' : w.rain < 30 ? 'unsettled with rain' : 'very wet';
  const temp = w.tmaxAnom == null ? '' : w.tmaxAnom >= 2 ? 'warm for the time of year' : w.tmaxAnom >= 0.8 ? 'mild' : w.tmaxAnom <= -2 ? 'cold for the time of year' : w.tmaxAnom <= -0.8 ? 'rather cool' : 'near-average temperatures';
  const wind = w.windiest.mph >= 45 ? 'stormy' : w.windiest.mph >= 32 ? 'windy' : '';
  const atlantic = ['westerly', 'south-westerly', 'north-westerly'].includes(w.flow);
  const lead = press === 'high' ? (w.rain >= 12 ? 'High pressure, fronts on the edge' : 'High pressure in charge')
    : press === 'fairly high' ? (w.rain >= 12 ? (atlantic ? 'Atlantic ' + w.flow.replace(/y$/, 'ies') : 'Weak fronts and troughs') : 'High pressure nearby')
      : press === 'low' ? (atlantic ? 'Atlantic lows' : 'Low pressure') : 'Deep low pressure';
  const flowTxt = w.flow === 'slack' ? 'Light, slack winds' : `${/^[aeiou]/.test(w.flow) ? 'An' : 'A'} ${w.flow} flow`;
  return {
    headline: `${lead}: ${rain}${wind ? `, ${wind}` : ''}`,
    summary: `${flowTxt} with ${press} pressure (≈${w.pressure} hPa). ${rain.charAt(0).toUpperCase() + rain.slice(1)}, ${temp}. Wettest: ${w.wettest.city} ≈${w.wettest.mm} mm; strongest winds ≈${w.windiest.mph} mph near ${w.windiest.city}.`,
  };
}

/** The week ahead from the newest midnight run the site has whole: null when there is none, or when it is the one `known` stands for. */
export async function makeWeek(frames, { climate = null, known = null, now = Date.now() } = {}) {
  const found = await newestRuns(frames, MODELS.map((m) => m.id), now);
  if (!found || found.key === known) return null;
  const weeks = [], cities = CITIES.map(([, la, lo]) => [la, lo]);
  for (const m of found.models) weeks.push({ ...MODELS.find((x) => x.id === m.id), whole: m.whole, ...(await readWeek(m, found.runMs, POINTS, cities)) });
  const days = daysOf(found.runMs).map((d) => d.date);
  return { ...buildScenarios(weeks, { days, climate, issued: new Date(now), run: new Date(found.runMs).toISOString() }), key: found.key };
}
