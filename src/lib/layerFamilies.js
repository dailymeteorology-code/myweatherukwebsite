/* How the layers of Model Data are put together and found (30 Dec 2026, the user: "fully redesign the variable search and selection as it is a bit
   weird and hard to find things"). A model has up to 131 layers, and many are one thing at several depths or over several hours: the rain of 1, 3, 6,
   12, 24, 48 and 72 hours, the temperature at five heights. Each such thing is one FAMILY here, with a name in plain words, and which of it is
   a choice inside it; that leaves about six to a category. A layer in no family stands by itself. And the search: by any words of the name, in any
   order, by what people call a thing ("gusts", "jet stream", "isobars"), with a slip of the finger forgiven, the best match first. */

/* [name, what it says, { layer: what it is called inside the family }]: the first the model has is the one a press on the family opens */
const F = [
  ['How hard it is falling', 'Rain, sleet and snow at the moment on show', { precip_rate: 'All', rain_rate: 'Rain only', conv_rain: 'Showers only' }],
  ['How much falls', 'Rain, and snow as melted water, added up', { precip_total: 'Whole run', precip_step: 'Last step', precip_1h: '1 hour', precip_3h: '3 hours', precip_6h: '6 hours', precip_12h: '12 hours', precip_24h: '24 hours', precip_48h: '2 days', precip_72h: '3 days', precip_24h_ensmax: '24 hours, wettest member' }],
  ['Rain alone, added up', 'Without the snow', { rain_total: 'Whole run', rain_1h: '1 hour', conv_total: 'From showers' }],
  ['Chance of rain', 'How likely it is, and how many models have it', { rain_chance: 'Chance', rain_agree: 'Models agreeing' }],
  ['Hail', 'How hard it falls, and how much', { hail_rate: 'Now', hail_1h: '1 hour' }],
  ['Water running off', 'Rain the ground does not take in: a sign of flooding', { runoff_total: 'Whole run', runoff_24h: '24 hours' }],
  ['Snow on the ground', 'What lies, old and new', { snow_depth: 'Snow depth', snow_cover: 'Snow cover', snow_swe: 'As water' }],
  ['New snow that settles', 'The new snow lying, not all that falls', { snow_acc: 'Whole run', snow_expected: 'MWUK FROST', snow_acc6: '6 hours', snow_acc24: '24 hours', snow_24h: '24 hours, fresh' }],
  ['Snow falling, as water', 'The melted water in what falls, whether it settles or not', { snow_rate: 'Now', snow_1h: '1 hour', snow_step: 'Last step', snow_total: 'Whole run' }],
  ['Chance and risk of snow', 'How likely it is', { snow_risk: 'Risk', snow_chance: 'Chance', snow_cond: 'Conditions' }],
  ['Snow line and freezing level', 'How high up the snow and the frost are', { snow_line: 'Snow line', frz: 'Freezing level', wbfz: 'Wet-bulb freezing level' }],
  ['Ice and frost', 'Freezing rain, icy ground and frost', { ice_risk: 'Icy ground', frost_risk: 'Frost', frzr_total: 'Freezing rain', icep_total: 'Ice pellets' }],
  ['Feels like', 'The temperature with the wind and the moisture in it', { feels: 'Feels like', apparent: 'Apparent', windchill: 'Wind chill', humidex: 'Humid heat' }],
  ['Highest temperature', 'In the hours before the time on show', { t2max: '1 hour', t2max3: '3 hours', t2max6: '6 hours' }],
  ['Lowest temperature', 'In the hours before the time on show', { t2min: '1 hour', t2min3: '3 hours', t2min6: '6 hours' }],
  ['Warmer or colder than before', 'The change in temperature', { t2_change24: '24 hours', t2_change3: '3 hours' }],
  ['Dew point and humidity', 'How damp the air is', { td2: 'Dew point', rh2: 'Humidity', tw2: 'Wet-bulb', dpd2: 'From saturation', q2: 'Water vapour', vpd: 'Drying power' }],
  ['Wind', 'The mean wind', { wind10: 'At 10 m', wind100: 'At 100 m', wdir10: 'Direction', beaufort: 'Beaufort' }],
  ['Gusts', 'The strongest wind', { gust10: 'Now', gust_max: '1 hour', gust_peak: 'Highest so far', gust_ensmax: 'Any member', gust_factor: 'Gustiness' }],
  ['Pressure', 'Highs, lows and isobars', { mslp: 'Sea level', sp: 'At the ground', mslp_anom: 'Against normal', mslp_spread: 'Spread' }],
  ['Pressure rising or falling', 'Fast falls mark a deepening low', { mslp_tend3: '3 hours', mslp_tend6: '6 hours', mslp_change24: '24 hours' }],
  ['Cloud cover', 'How much of the sky is covered', { tcc: 'All cloud', lcc: 'Low cloud', mcc: 'Medium cloud', hcc: 'High cloud', conv_cloud: 'Showers' }],
  ['Cloud at a height', 'One slice through the cloud', { cloud_1000ft: 'Below 1000 ft', cloud850: '1.5 km', cloud700: '3 km', cloud500: '5.5 km', cloud300: '9 km' }],
  ['Cloud base and tops', 'How low and how high the cloud is', { cloud_base: 'Base', lcl: 'Base, from the surface air', cloud_top: 'Tops' }],
  ['Visibility', 'How far you can see', { vis: 'Kilometres', vis_mi: 'Miles' }],
  ['Fog', 'Where it is, and how likely', { fog_chance: 'Chance', fog: 'Areas', fog_vis: 'Visibility in it', fog_risk: 'Risk' }],
  ['Satellite view', 'What a satellite would see', { sim_ir: 'Infrared', sim_wv: 'Water vapour' }],
  ['Water in the cloud', 'Added up over the whole height', { cloud_water: 'Liquid', cloud_ice: 'Ice', col_rain: 'Rain', col_snow: 'Snow' }],
  ['Night sky', 'Stars and northern lights', { stargaze: 'Stars', aurora: 'Aurora' }],
  ['Storm energy (CAPE)', 'The higher, the stronger the updraughts', { cape_mu: 'Most unstable air', cape_ml: 'Mixed layer', cape_sb: 'Surface', cape_con: 'Model’s own' }],
  ['The lid on storms (CIN)', 'What holds them back', { cin_mu: 'Most unstable air', cin_ml: 'Mixed layer', cin_sb: 'Surface' }],
  ['Lightning', 'Where the model has it', { lightning: 'Flashes', lpi: 'Potential', lightning_index: 'Index' }],
  ['Severe storm signs', 'Instability, wind shear and spin together', { scp: 'Supercells', ehi3: 'Energy and spin', wmaxshear: 'Energy and shear', shear6: 'Wind shear', srh3: 'Spin, 0-3 km' }],
  ['Stability indices', 'Quick checks for thunder', { li: 'Lifted index', kindex: 'K-index', tt: 'Total totals', showalter: 'Showalter' }],
  ['Shower clouds', 'How low they begin and how high they grow', { conv_top: 'Tops', conv_base: 'Base', thermal_top: 'Thermals' }],
  ['Temperature aloft', 'The air mass, height by height', { t850: '850 hPa', t925: '925 hPa', t700: '700 hPa', t500: '500 hPa', t300: '300 hPa', t850_anom: '850 hPa against normal' }],
  ['Jet stream', 'The fast wind about 10 km up', { wind250: '250 hPa', wind300: '300 hPa', wind200: '200 hPa' }],
  ['Wind aloft', 'Height by height', { wind850: '850 hPa', wind925: '925 hPa', wind700: '700 hPa', wind500: '500 hPa' }],
  ['Pressure pattern aloft', 'The ridges and troughs that steer the weather', { z500: '500 hPa', z850: '850 hPa', z500_anom: '500 hPa against normal', thick: 'Thickness', vort500: 'Spin (vorticity)' }],
  ['Moisture aloft', 'Height by height', { rh700: '700 hPa', rh850: '850 hPa', rh925: '925 hPa', rh500: '500 hPa', td850: 'Dew point, 850 hPa' }],
  ['Air masses', 'Warm and cold air, and the fronts between', { wbpt850: 'Wet-bulb potential', thetae850: 'Equivalent potential (θe)' }],
  ['Rising and sinking air', 'Rising air makes cloud and rain', { w700: '700 hPa', w500: '500 hPa' }],
  ['How fast it cools with height', 'The lapse rate: 7 or more is unstable', { lapse75: '700 to 500 hPa', lapse85: '850 to 500 hPa' }],
  ['Tropopause', 'The top of the weather', { trop_p: 'Pressure', trop_t: 'Temperature' }],
  ['Polar vortex', 'The stratosphere, 20 to 30 km up', { u10hpa: 'Wind, 30 km', t10hpa: 'Temperature, 30 km', z10hpa: 'Height, 30 km', t50hpa: 'Temperature, 20 km', z50hpa: 'Height, 20 km' }],
  ['Sunshine', 'What reaches the ground', { sw_down: 'All', sw_direct: 'Direct', sw_diffuse: 'Through cloud' }],
  ['UV', 'How strongly the sun burns', { uv_index: 'Index', uv_down: 'Radiation' }],
  ['Heat gained and lost', 'By radiation, and between the ground and the air', { lw_net: 'Net, by radiation', lw_down: 'From the sky', olr: 'To space', shf: 'To the air', lhf: 'By evaporation' }],
  ['Soil temperature', 'From the surface down', { soil_t: 'Near the surface', soil_t18: '18 cm', soil_t54: '54 cm', soil_t162: '1.6 m' }],
  ['Soil moisture', 'From the surface down', { soil_m: 'Near the surface', soil_m27: '9 to 27 cm', soil_m28: '7 to 28 cm', soil_m81: '27 to 81 cm' }],
  ['Waves', 'Their height, time and direction', { swh: 'Height', mwp: 'Time between', pp1d: 'Time between the biggest', mwd: 'Direction' }],
  ['Dust and haze', 'In the whole of the air above', { dust_aod: 'Saharan dust', aod: 'All haze' }],
  ['Fine particles', 'Near the ground', { pm25: 'PM2.5', pm10: 'PM10' }],
].map(([name, says, of]) => ({ name, says, of }));
const HOME = new Map(F.flatMap((f) => Object.keys(f.of).map((k) => [k, f])));

/** The family a layer is in, and what it is called there; null for one by itself. */
export const familyOf = (key) => { const f = HOME.get(key); return f ? { name: f.name, part: f.of[key] } : null; };

/** A category's layers as the picker shows them: [{ id, name, says, parts: [{ key, name }] }], in the order of the list; a family of one layer is that layer by itself. */
export function families(items) {
  const out = [], made = new Map(), here = new Map(items.map((it) => [it.key, it]));
  for (const it of items) {
    const f = HOME.get(it.key);
    const keys = f ? Object.keys(f.of).filter((k) => here.has(k)) : [];
    if (keys.length < 2) { out.push({ id: it.key, name: it.label, says: it.desc || '', parts: [{ key: it.key, name: it.label }] }); continue; }
    if (made.has(f)) continue;
    made.set(f, true);
    out.push({ id: f.name, name: f.name, says: f.says, parts: keys.map((k) => ({ key: k, name: f.of[k] })) });
  }
  return out;
}

/* ── the search ── */
/* what people call things -> what the layers are called */
const SAME = {
  rain: 'precipitation', snowfall: 'snow', snowing: 'snow', blizzard: 'snow gusts', rainfall: 'precipitation', raining: 'precipitation', wet: 'precipitation', shower: 'showers', downpour: 'precipitation rate', drizzle: 'precipitation',
  gust: 'gusts', windy: 'wind', storm: 'storm', storms: 'storm', gale: 'gusts', thunder: 'storm', thunderstorm: 'storm', thunderstorms: 'storm', supercell: 'supercells', tornado: 'severe', instability: 'cape',
  isobars: 'pressure', isobar: 'pressure', mslp: 'pressure', slp: 'pressure', barometer: 'pressure', temp: 'temperature', temps: 'temperature', hot: 'temperature', cold: 'temperature', warm: 'temperature', heat: 'temperature',
  max: 'highest', min: 'lowest', high: 'high', humid: 'humidity', rh: 'humidity', damp: 'humidity', dewpoint: 'dew', mist: 'fog', foggy: 'fog', cloudy: 'cloud', clouds: 'cloud', overcast: 'cloud', sunny: 'sun', sunshine: 'sunshine',
  jet: 'jet', jetstream: 'jet', sleet: 'precipitation type', icy: 'ice', freezing: 'freezing', frosty: 'frost', northern: 'aurora', lights: 'aurora', stars: 'stars', radar: 'radar', symbols: 'weather type', icons: 'weather type',
  dust: 'dust', sahara: 'dust', saharan: 'dust', pollution: 'particles', smoke: 'haze', sea: 'wave', swell: 'wave', surf: 'wave', flood: 'runoff', flooding: 'runoff', vortex: 'vortex', stratosphere: 'vortex', dam: 'thickness', total: 'total', accumulation: 'total', accumulated: 'total',
};
const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const wordsOf = (s) => plain(s).split(/[^\p{L}\p{N}.]+/u).filter(Boolean);
/* one letter wrong, missing, too many, or two changed about */
function near(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}
/* how well one word of the search fits a list of words: 0 not at all, 4 the word itself */
function fit(w, list, slips) {
  let best = 0;
  for (const x of list) {
    const s = !x ? 0 : x === w || x === `${w}s` || w === `${x}s` ? 4 : x.startsWith(w) ? 3 : w.length >= 3 && x.includes(w) ? 1.5 : slips && w.length >= 4 && (near(w, x) || (x.length > w.length && near(w, x.slice(0, w.length)))) ? 1.2 : 0;
    if (s > best) best = s;
  }
  return best;
}
/**
 * The layers that fit what was typed, the best first. `items`: [{ key, label, group, desc, unit }]; `more(item)`: its name in the language of the
 * page; `about(item)`: what it belongs to, its category; `first`: the keys of the most-used layers, which win a draw.
 */
export function findLayers(items, query, how) {
  const exact = search(items, query, how, false);
  return exact.length ? exact : search(items, query, how, true);
}
function search(items, query, { more = () => [], about = () => [], first = [] } = {}, slips) {
  const typed = wordsOf(query);
  if (!typed.length) return [];
  const scored = items.map((it, n) => {
    const fam = familyOf(it.key), extra = more(it).flatMap(wordsOf);
    const name = [...wordsOf(it.label), ...(fam ? wordsOf(`${fam.name} ${fam.part}`) : []), ...extra], rest = [...wordsOf(it.desc), ...wordsOf(it.unit), ...about(it).flatMap(wordsOf), it.key];
    let score = 0;
    for (const w of typed) {
      const other = SAME[w] ? wordsOf(SAME[w]) : [];
      const s = Math.max(fit(w, name, slips) * 2, fit(w, rest, false), other.length && other.every((o) => fit(o, name, false)) ? 8 : 0);
      if (!s) return null;
      score += s;
    }
    const at = first.indexOf(it.key);
    return { it, score: score / typed.length + (at >= 0 ? 1.6 - at * 0.05 : 0) + (/^\D/.test(query.trim()) && plain(it.label).startsWith(plain(query).trim()) ? 1 : 0) - n * 1e-4 };
  }).filter(Boolean);
  return scored.sort((a, b) => b.score - a.score).map((x) => x.it);
}
