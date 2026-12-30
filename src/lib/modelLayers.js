/* What each Model Data layer is, in plain words, and how the layer picker sorts them (15 Nov 2026,
   the STRATA redesign): every layer has one line saying what it shows; the picker groups them into
   categories with the website's own weather icons, and puts the most-used ones first. Used by
   components/modeldata/LayerBrowser.jsx and for the line under the headline of every graphic. */

/** One line for each forecast layer (tools/modeldata/mdata/models.py VARIABLES). */
export const LAYER_DESC = {
  precip_rate: 'How hard rain, sleet or snow is falling, in millimetres an hour',
  precip_1h: 'Rain and snow (as water) in the hour to the time on show',
  precip_total: 'All the rain and snow (as water) since the run began',
  precip_step: 'Rain and snow since the step before',
  rain_rate: 'How hard rain alone is falling',
  rain_1h: 'Rain in the past hour',
  conv_rain: 'Rain from showers and thunderstorms',
  conv_total: 'Rain and snow from showers since the run began',
  refc: 'The model’s own radar picture: what a radar would see',
  hail_rate: 'How hard hail is falling',
  hail_1h: 'Hail in the past hour',
  ptype: 'Rain, sleet, snow and ice, each by how heavy it is',
  col_rain: 'Rain falling through the air above a place',
  runoff_total: 'Rain running off the ground since the run began',
  snow_rate: 'How hard snow is falling, as melted water',
  snow_1h: 'Snow in the past hour, as melted water',
  snow_total: 'All the snow since the run began, as melted water',
  snow_step: 'Snow since the step before, as melted water',
  snow_acc: 'The new snow that settles, at its deepest since the run began: what lies on the ground, not all that falls',
  snow_swe: 'Snow lying on the ground, as melted water',
  snow_depth: 'How deep the snow on the ground is',
  snow_cover: 'How much of the ground is under snow',
  frozen_pct: 'How much of what falls is frozen',
  snow_line: 'The lowest height snow reaches before it melts',
  col_snow: 'Snow falling through the air above a place',
  frz: 'The height of the 0 °C level: snow can fall from above it',
  wbfz: 'Where the wet-bulb temperature reaches 0 °C: a good guide to the snow line',
  snow_risk: 'MWUK FROST’s risk of snow: Low, Moderate, High or Severe',
  snow_cond: 'Where the ingredients and the temperatures favour snow: a conditions estimate, not a probability',
  snow_chance: 'The chance of snow falling, from about 180 forecasts',
  snow_expected: 'The new snow MWUK FROST expects to settle, from the start of the run',
  t2: 'Air temperature 2 m above the ground',
  t2max: 'The highest temperature in the past hour',
  t2min: 'The lowest temperature in the past hour',
  t2max3: 'The highest temperature in the past 3 hours',
  t2min3: 'The lowest temperature in the past 3 hours',
  t2max6: 'The highest temperature in the past 6 hours',
  t2min6: 'The lowest temperature in the past 6 hours',
  td2: 'Dew point: how cold the air must get to be saturated',
  rh2: 'How close the air is to saturation',
  q2: 'How much water vapour the air holds, by weight',
  tskin: 'The temperature of the ground and the sea surface',
  feels: 'How cold or hot it feels, with the wind and the humidity',
  windchill: 'How cold the wind makes it feel',
  wind10: 'The mean wind 10 m above the ground',
  wdir10: 'The direction the wind blows from',
  gust10: 'The strongest gusts',
  gust_max: 'The strongest gust in the past hour',
  gust_peak: 'The strongest gust so far this run, up to the time on show',
  wind100: 'Wind 100 m up: the height of wind turbines',
  mslp: 'Air pressure at sea level, with the highs and lows',
  sp: 'Air pressure at the ground, not at sea level',
  tcc: 'How much of the sky is covered by cloud',
  lcc: 'Cloud below about 2 km',
  mcc: 'Cloud from about 2 to 6 km',
  hcc: 'Cloud above about 6 km: cirrus',
  cloud850: 'Cloud at about 1.5 km',
  cloud700: 'Cloud at about 3 km',
  cloud500: 'Cloud at about 5.5 km',
  cloud300: 'Cloud at about 9 km',
  cloud_1000ft: 'Cloud below 1000 ft: hill fog and low stratus',
  cloud_base: 'How high the base of the cloud is above the ground',
  conv_cloud: 'Cloud from showers and thunderstorms',
  cloud_water: 'Liquid water in the clouds above a place',
  cloud_ice: 'Ice in the clouds above a place',
  vis: 'How far you can see',
  fog: 'The chance of fog in each grid box',
  fog_vis: 'The fog alone, by how far you can see in it',
  sim_ir: 'What a satellite would see in infrared: high, cold cloud tops white',
  sim_wv: 'What a satellite would see in water vapour: moist air white, dry air dark',
  wx: 'The weather in one symbol: sun, cloud, rain, snow or thunder',
  cape_mu: 'Energy for storms in the most unstable air: the higher, the stronger the updraughts',
  cape_sb: 'Energy for storms in air lifted from the ground',
  cape_ml: 'Energy for storms in the lowest layer of air, mixed',
  cape_con: 'Energy for storms as ICON’s convection sees it',
  cin_sb: 'The lid holding storms back: the more negative, the harder they form',
  cin_mu: 'The lid holding storms back: the more negative, the harder they form',
  cin_ml: 'The lid holding storms back: the more negative, the harder they form',
  li: 'Lifted index: below 0 the air is unstable, below −4 strongly so',
  kindex: 'K-index: thunderstorm potential from the warmth and moisture aloft',
  tt: 'Total totals: thunderstorm potential from the lapse rate and moisture at 850 hPa (above 48 thunder likely)',
  /* made from other layers (tools/modeldata/mdata/recipes.py) */
  tw2: 'Wet-bulb temperature: how cold a wet surface gets; snow is likely below about 1 °C',
  dpd2: 'How far the air is from saturation: small means fog, mist or low cloud',
  humidex: 'Humidex: how hot humid air feels',
  apparent: 'Apparent temperature: the air, its moisture and the wind together',
  t2_change24: 'How much warmer or colder than 24 hours before',
  inversion: 'Warmer at 850 hPa than at the ground: an inversion traps fog, frost and pollution',
  lcl: 'Where cloud forms in air lifted from the ground: the base of cumulus',
  precip_6h: 'Rain, sleet and snow (as water) in the 6 hours before',
  precip_3h: 'Rain, sleet and snow (as water) in the 3 hours before',
  precip_12h: 'Rain, sleet and snow (as water) in the 12 hours before',
  precip_48h: 'Rain, sleet and snow (as water) in the 2 days before',
  precip_72h: 'Rain, sleet and snow (as water) in the 3 days before',
  snow_acc6: 'How much deeper the snow on the ground is than 6 hours before',
  snow_acc24: 'How much deeper the snow on the ground is than 24 hours before',
  vis_mi: 'How far you can see, in miles: under two thirds of a mile (1 km) is fog',
  fog_risk: 'How well the air suits fog, out of 10: close to its dew point with light wind. An estimate for models with no fog of their own',
  t2_change3: 'How much warmer or colder than 3 hours before: fronts and sea breezes show as sharp bands',
  vpd: 'Vapour pressure deficit: how fast the air dries plants, soil and washing. Near 0 the air is damp; above 1.5 it dries fast',
  gust_factor: 'How much stronger the gusts are than the steady wind: above 2 the wind is very gusty',
  mslp_tend6: 'How much the pressure has risen or fallen in 6 hours: fast falls mark a deepening low',
  wmaxshear: 'Instability and deep wind shear together: above 500, storms that form can turn severe',
  precip_24h: 'Rain, sleet and snow (as water) in the 24 hours before',
  frost_risk: 'Frost risk: cold, clear and calm (an air frost is high)',
  ice_risk: 'Icy surfaces: rain, sleet or snow near freezing, or a hard frost',
  sea_effect: 'Sea minus 850 hPa temperature: 13 °C or more lets the sea feed showers (snow in winter)',
  beaufort: 'The wind on the Beaufort scale, calm to hurricane force',
  wind_power: 'The wind’s power at turbine height',
  mslp_change24: 'How much the pressure rose or fell over 24 hours',
  mslp_tend3: 'How much the pressure rose or fell over 3 hours (falling fast: a deepening low)',
  td850: 'Dew point at 850 hPa (about 1.5 km)',
  thetae850: 'θe 850 hPa: warmth and moisture together, tracking warm plumes and fronts',
  lapse85: 'How fast the air cools with height between 850 and 500 hPa: 7+ is unstable',
  lapse75: 'How fast the air cools with height between 700 and 500 hPa: 7+ is unstable',
  showalter: 'Showalter index: a parcel lifted from 850 hPa; below 0 unstable, below −3 storms likely',
  uv_index: 'UV index: how strong the sun’s burning rays are (6+ high, 8+ very high)',
  rain_total: 'All the rain since the run began',
  frzr_total: 'Freezing rain since the run began: rain that freezes as it lands',
  icep_total: 'Ice pellets since the run began: frozen raindrops',
  srh3: 'How much spin a storm could take in: high values favour supercells',
  lightning: 'Lightning flashes in the past hour',
  lpi: 'Lightning potential: where ICON’s showers are likely to make lightning',
  conv_base: 'The base of shower clouds above the ground',
  conv_top: 'How tall shower clouds grow (their tops above sea level)',
  cloud_top: 'How high the tops of the clouds reach',
  t2_spread: 'How far apart the forecasts’ temperatures are (an ensemble’s members, or MWUK’s models): the wider, the less certain',
  mslp_spread: 'How far apart the forecasts’ pressures are (an ensemble’s members, or MWUK’s models): the wider, the less certain',
  rain_agree: 'How many of the models show rain there (0.2 mm an hour or more): 100% when every one does',
  rain_chance: 'How likely it is to rain in the hour before the time shown (0.1 mm or more). Where it says 30%, it rains about 3 times in 10. After two days the chance is for three hours, after five days for six. Hours gone by: 100% where the radar saw rain, 0% where it did not',
  fog_chance: 'How likely it is to be foggy at the time shown (you can see less than 1 km). Where it says 30%, it is foggy about 3 times in 10. Fog is patchy: even on a still, damp night it seldom says more than 50% for any one place. It goes about a week ahead',
  stargaze: 'How good the sky is for stars, out of 10: dark (the sun well down), clear (the model’s cloud) and the moon’s glare',
  aurora: 'A rough guide to seeing the northern lights: how far south NOAA’s forecast Kp brings the aurora, where it is dark and clear. Look north, away from lights',
  shear6: 'How much the wind changes between the ground and about 5.5 km (500 hPa): 40 knots or more organises thunderstorms into long-lived ones',
  scp: 'Supercell composite: instability, low-level spin (0-3 km helicity) and deep shear together. Above 1, rotating thunderstorms are possible; above 4, likely where storms form',
  ehi3: 'Energy-helicity index: instability times 0-3 km helicity. Above 1, storms that form can rotate; above 2, more so',
  t850_anom: 'How much warmer (red) or colder (blue) the air at about 1.5 km is than the 1991-2020 average for the date',
  z500_anom: 'The 500 hPa height against the 1991-2020 average for the date: high (red) is ridging and settled weather, low (blue) is troughs and unsettled weather',
  mslp_anom: 'Sea-level pressure against the 1991-2020 average for the date: blocking highs in red, deep lows in blue',
  gust_ensmax: 'The strongest gust any one of the members brings: the worst case',
  precip_24h_ensmax: 'The most rain (or melted snow) any one member brings in 24 hours',
  snow_24h: 'The new snow of the past 24 hours, as deep as new snow lies; in mild air less of it stays',
  runoff_24h: 'Water running off the ground in the past 24 hours: a flooding signal',
  lightning_index: 'The model’s own lightning index: the higher it is, the more lightning the model expects',
  thermal_top: 'How high thermals reach: for glider pilots',
  pw: 'All the water vapour above a place, as if it fell as rain',
  hpbl: 'How deep the air near the ground is mixed',
  wbpt850: 'The air mass at 1.5 km: warm, moist air red, cold air blue',
  t925: 'Temperature at about 750 m (925 hPa)',
  t850: 'Temperature at 1.5 km (850 hPa): the air mass, and a guide to snow',
  t700: 'Temperature at 3 km (700 hPa)',
  t500: 'Temperature at 5.5 km (500 hPa): cold air aloft makes showers',
  t300: 'Temperature at about 9 km (300 hPa)',
  z850: 'The height of the 850 hPa level',
  z500: 'The 500 hPa height: the ridges and troughs that steer the weather',
  thick: '1000–500 hPa thickness: the warmth of the lower air; under 528 dam snow is likely',
  rh925: 'Moisture at about 750 m',
  rh850: 'Moisture at 1.5 km',
  rh700: 'Moisture at 3 km',
  rh500: 'Moisture at 5.5 km',
  wind925: 'Wind at about 750 m',
  wind850: 'Wind at 1.5 km',
  wind700: 'Wind at 3 km',
  wind500: 'Wind at 5.5 km',
  wind300: 'Wind at about 9 km',
  wind250: 'The jet stream, at about 10 km',
  wind200: 'Wind at about 12 km',
  w700: 'Rising air (blue) and sinking air (orange) at 3 km',
  w500: 'Rising air (blue) and sinking air (orange) at 5.5 km',
  vort500: 'Spin in the air at 5.5 km: troughs and lows',
  trop_p: 'The height of the tropopause, as pressure: low where cold air reaches down',
  trop_t: 'The temperature at the tropopause',
  z10hpa: 'The height of the 10 hPa level, about 30 km up: the low in the middle is the polar vortex',
  t10hpa: 'The temperature about 30 km up: a sudden warming here can split or break down the polar vortex',
  u10hpa: 'The west-to-east wind about 30 km up: the ring of strong westerlies is the polar vortex; easterlies (red) mean it has broken down',
  z50hpa: 'The height of the 50 hPa level, about 20 km up',
  t50hpa: 'The temperature about 20 km up, in the lower stratosphere',
  sw_down: 'Sunshine reaching the ground',
  sw_direct: 'Direct sunshine, not through cloud',
  sw_diffuse: 'Daylight scattered by cloud and sky',
  lw_down: 'Heat radiated down by the cloud and the air',
  lw_net: 'Heat the ground gains or loses by radiation: most lost on clear nights',
  uv_down: 'Ultraviolet light reaching the ground',
  olr: 'Heat leaving the top of the atmosphere: cold cloud tops white, as from a satellite',
  shf: 'Heat the ground gives to the air',
  lhf: 'Heat taken up by evaporation',
  albedo: 'How much sunlight the ground reflects: snow is bright',
  soil_t: 'The temperature of the soil near the surface',
  soil_t18: 'The soil temperature 18 cm down',
  soil_t54: 'The soil temperature 54 cm down',
  soil_t162: 'The soil temperature 1.6 m down',
  soil_m: 'How wet the soil is near the surface',
  soil_m27: 'How wet the soil is 9–27 cm down',
  soil_m28: 'How wet the soil is 7–28 cm down',
  soil_m81: 'How wet the soil is 27–81 cm down',
  orog: 'The hills as the model sees them',
  swh: 'The height of the bigger waves',
  mwp: 'The average time between waves',
  pp1d: 'The time between the most powerful waves',
  mwd: 'The direction the waves come from',
  aod: 'How hazy the air is with dust, smoke and fine particles',
  dust_aod: 'Saharan dust in the air',
  pm25: 'Fine particles near the ground',
  pm10: 'Coarse particles near the ground',
};

/* The picker's categories: the layer groups of the catalogue, in plain words, each with one of the
   website's weather icons (public/icons/wx) on a navy badge. Groups of the other views (chances,
   live, observed) find their icon by what they are about. */
export const CATEGORY = {
  Precipitation: { name: 'Rain & snow', icon: 'heavyRain' },
  'Snow & ice': { name: 'Snow & ice', icon: 'heavySnow' },
  Temperature: { name: 'Temperature', icon: 'hot' },
  'Wind & pressure': { name: 'Wind & pressure', icon: 'mostlyCloudy-windy' },
  'Cloud & visibility': { name: 'Cloud & fog', icon: 'cloudy' },
  Convection: { name: 'Storms', icon: 'thunder' },
  'Upper air': { name: 'Upper air', icon: 'overcast' },
  'Radiation & surface': { name: 'Sun & ground', icon: 'clear' },
  'Sea & waves': { name: 'Sea & waves', icon: 'showers-windy' },
  'Air quality': { name: 'Air quality', icon: 'mist' },
};
const ICON_BY_WORD = [[/snow|ice|frost/i, 'heavySnow'], [/rain|flood/i, 'heavyRain'], [/wind/i, 'mostlyCloudy-windy'], [/storm|lightning|radar/i, 'thunder'],
  [/temperature/i, 'hot'], [/sky|visib|cloud|fog/i, 'cloudy'], [/satellite/i, 'partly'], [/now/i, 'mostlyClear'], [/moisture|pressure/i, 'drizzle']];
/** A group's name and icon in the picker. */
export function categoryOf(group) {
  if (CATEGORY[group]) return CATEGORY[group];
  const hit = ICON_BY_WORD.find(([re]) => re.test(group));
  return { name: group, icon: hit ? hit[1] : 'partly' };
}

/** The most-used layers, first in the picker under Popular (those the model has). */
export const POPULAR = ['ptype', 'precip_rate', 'precip_total', 't2', 'feels', 'gust10', 'wind10', 'mslp', 'tcc', 'wx', 'snow_cond', 'snow_acc', 'snow_depth',
  'snow_risk', 'snow_chance', 'cape_mu', 'cape_ml', 'lpi', 'sim_ir', 't850', 'z500'];

/** The colours a chance is shown in, by what it is about (lib/modelViewer probScaleKey). */
export function probFamily(p) {
  if (!p) return null;
  if (['frzr', 'icep'].includes(p.key)) return 'ice';
  if (p.group === 'Snow & ice') return 'snow';
  if (p.group === 'Rain & flooding') return p.key === 'dry' ? 'heat' : 'rain';
  if (p.group === 'Wind') return 'wind';
  if (p.group === 'Temperature') return ['warm_max', 'tabove', 'heat', 'muggy'].includes(p.key) ? 'heat' : 'cold';
  if (p.group === 'Storms') return p.key === 'deeplow' ? 'wind' : 'storm';
  if (p.group === 'Sky & visibility') return p.key === 'clear' ? 'heat' : 'sky';
  return null;
}

/** The line under a chance's headline. */
export function probLine(p, dir, thr, unit, members) {
  if (!p) return '';
  const what = dir === 'below' ? `at or below ${thr}${unit ? ` ${unit}` : ''}` : `at or above ${thr}${unit ? ` ${unit}` : ''}`;
  return `The share of ${members || 'the'} ensemble forecasts ${what}`;
}

/* The layers picked lately, newest first (kept in the browser): the picker's "Recent" group, so the
   handful of layers a person goes back to are one press away however long the list grows (3 Dec 2026). */
const RECENT_KEY = 'md-recent-layers-v1';
export function recentLayers() {
  try { const a = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(a) ? a.filter((k) => typeof k === 'string') : []; } catch { return []; }
}
export function noteLayer(key) {
  if (!key) return;
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([key, ...recentLayers().filter((k) => k !== key)].slice(0, 12))); } catch { /* private mode: no list */ }
}
