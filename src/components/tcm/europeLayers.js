/* The maps of TCM NOVA Europe (tools/tcm-nova/nova/europe/), for the computers' page: each with its name, its unit and its
   colours, as pages/TCMNova.jsx has the UK's. Grouped the way a storm is put together: what it could bring, then the four
   things it needs (moisture, unstable air, lift, wind changing with height), then the season and the place. */
const grey = [203, 213, 225], sky = [125, 211, 252], green = [74, 222, 128], amber = [250, 204, 21], orange = [249, 115, 22], red = [220, 38, 38], violet = [168, 85, 247], blue = [59, 130, 246];
const rise = (a, b, c, d, e, f) => [[a, [...grey, 0]], [b, [...sky, 150]], [c, [...amber, 185]], [d, [...orange, 205]], [e, [...red, 220]], ...(f == null ? [] : [[f, [...violet, 230]]])];
const both = (a, b, c) => [[-c, [...blue, 210]], [-b, [147, 197, 253, 140]], [-a, [255, 255, 255, 0]], [a, [255, 255, 255, 0]], [b, [...amber, 140]], [c, [...red, 215]]];
const J = 'J/kg', KM = 'm', S5 = '10⁻⁵/s';

/* which of the four are there: bits, as nova/europe/storm.py `present` writes them */
const FOUR = ['moisture', 'unstable air', 'lift', 'wind shear'];
const count = (v) => (Number.isFinite(v) ? (v & 1) + ((v >> 1) & 1) + ((v >> 2) & 1) + ((v >> 3) & 1) : NaN);
const names = (v) => FOUR.filter((_, i) => (v >> i) & 1).join(', ');

export const EUROPE_LAYERS = {
  /* drawn as flat steps of the count, smoothed a little; the value under the mouse names them */
  ingredients: {
    label: 'How many of a storm’s four ingredients are there', unit: 'of 4', step: true, of: count, words: ['one', 'two', 'three', 'all four'],
    stops: [[0.5, [148, 163, 184, 45]], [1.5, [186, 230, 253, 120]], [2.5, [96, 165, 250, 145]], [3.5, [...red, 210]]],        // three of them is common and brings little: only all four stand out
    text: (v) => { const n = count(v); return n ? `${n} of 4: ${names(v)}` : 'none of the four'; }, counted: (v) => `${Number(v.toFixed(1))} of 4`,
  },
  moisture: { label: 'Moisture in the air near the ground', unit: 'g/kg', stops: [[2, [...grey, 0]], [4, [...sky, 130]], [7, [...green, 165]], [10, [...amber, 190]], [13, [...orange, 205]], [16, [...red, 220]]] },
  moisture_conv: { label: 'Moisture gathering near the ground', unit: '10⁻⁵ g/kg/s', stops: rise(2, 6, 14, 28, 50) },
  dthe: { label: 'Drier, colder air above (fall in θe)', unit: 'K', stops: rise(4, 8, 14, 20, 28) },
  rh_mid: { label: 'Humidity 3 to 5 km up', unit: '%', stops: [[0, [180, 83, 9, 190]], [30, [251, 191, 36, 130]], [50, [255, 255, 255, 20]], [70, [...sky, 130]], [90, [...blue, 190]]] },
  cloud_base_height: { label: 'Height of the cloud base', unit: KM, stops: [[0, [...blue, 190]], [500, [...sky, 160]], [1000, [...green, 130]], [2000, [...amber, 160]], [3000, [...orange, 185]]] },
  ml_cape: { label: 'MLCAPE', unit: J, stops: rise(50, 150, 400, 800, 1500, 2500) },
  sb_cape: { label: 'Surface CAPE', unit: J, stops: rise(50, 150, 400, 800, 1500, 2500) },
  cape_0_3km: { label: 'CAPE in the lowest 3 km', unit: J, stops: rise(10, 30, 75, 130, 220) },
  mu_cin: { label: 'MUCIN', unit: J, stops: [[-400, [30, 64, 175, 210]], [-200, [...blue, 180]], [-75, [147, 197, 253, 140]], [-25, [191, 219, 254, 60]], [-5, [255, 255, 255, 0]]] },
  lifted_index: { label: 'Lifted index', unit: '°C', stops: [[-20, [...violet, 230]], [-8, [...violet, 225]], [-6, [...red, 215]], [-4, [...orange, 200]], [-2, [...amber, 175]], [0, [...sky, 130]], [2, [...grey, 0]]] },
  kindex: { label: 'K-index', unit: '', stops: rise(15, 20, 26, 32, 38) },
  lapse_0_3km: { label: '0–3 km lapse rate', unit: 'K/km', stops: rise(5, 6, 7, 8, 9.3) },
  el_height: { label: 'Height of the storm tops', unit: KM, stops: rise(1500, 3000, 6000, 9000, 12000, 14000) },
  t850: { label: 'Temperature about 1.5 km up (850 hPa)', unit: '°C', stops: [[-25, [126, 34, 206, 190]], [-15, [79, 70, 229, 175]], [-8, [...blue, 160]], [0, [56, 189, 248, 130]], [8, [110, 231, 183, 120]], [15, [253, 224, 71, 150]], [20, [...orange, 185]], [26, [...red, 210]]] },
  freezing_height: { label: 'Height of the freezing level', unit: KM, stops: [[0, [126, 34, 206, 180]], [800, [...blue, 165]], [1600, [...sky, 145]], [2600, [...green, 130]], [3600, [...amber, 155]], [4600, [...orange, 185]]] },
  conv10: { label: 'Winds coming together near the ground', unit: S5, stops: rise(1, 2.5, 5, 9, 15) },
  front: { label: 'Fronts: how fast the air changes across the ground', unit: 'K per 100 km', stops: rise(2.5, 4, 6.5, 10, 15) },
  upslope: { label: 'Air lifted (+) or lowered (−) by hills', unit: 'cm/s', stops: both(0.6, 2, 8) },
  warm_adv: { label: 'Warm (+) or cold (−) air arriving, 1.5 km up', unit: '°C a day', stops: both(3, 8, 24) },
  vort_adv: { label: 'Lift ahead of a trough, 5.5 km up', unit: '10⁻¹⁰/s²', stops: rise(8, 18, 40, 75, 130) },
  div300: { label: 'Air spreading out 9 km up', unit: S5, stops: rise(1, 2, 3.5, 6, 10) },
  mslp: { label: 'Pressure at sea level', unit: 'hPa', stops: [[940, [126, 34, 206, 200]], [975, [79, 70, 229, 180]], [992, [...blue, 160]], [1006, [...sky, 120]], [1014, [255, 255, 255, 30]], [1024, [...amber, 130]], [1040, [...orange, 180]], [1055, [...red, 200]]] },
  shear_0_1km: { label: '0–1 km bulk shear', unit: 'kt', mul: 1.944, stops: rise(5, 10, 15, 20, 30) },
  srh_0_3km: { label: '0–3 km SRH', unit: 'm²/s²', stops: rise(50, 100, 150, 250, 400) },
  wmaxshear: { label: 'Storm energy × wind shear (WMAXSHEAR)', unit: 'm²/s²', stops: rise(100, 250, 450, 700, 1000, 1400) },
  p_usual: { label: 'Usual chance on a day at this time of year', unit: '%', pct: true, stops: [[0.005, [...sky, 0]], [0.01, [...sky, 110]], [0.03, [...green, 140]], [0.07, [...amber, 160]], [0.13, [...orange, 175]], [0.22, [239, 68, 68, 185]], [0.35, [192, 38, 211, 195]]] },
  x_usual: { label: 'Times the usual chance for the time of year', unit: '×', dayOnly: true, stops: rise(1.5, 2.5, 5, 10, 20, 40) },
  sea_air: { label: 'Sea or ground against the air 1.5 km up', unit: '°C', stops: rise(4, 8, 12, 16, 20, 26) },
  sun: { label: 'Strength of the sun (how high it stands)', unit: '%', pct: true, stops: [[0.01, [30, 41, 59, 0]], [0.05, [...blue, 90]], [0.25, [...sky, 120]], [0.5, [...amber, 150]], [0.8, [...orange, 185]]] },
  ground_height: { label: 'Height of the ground', unit: KM, stops: [[5, [34, 197, 94, 60]], [150, [132, 204, 22, 120]], [400, [...amber, 150]], [900, [217, 119, 6, 180]], [1600, [146, 64, 14, 205]], [2600, [255, 255, 255, 225]]] },
  ground_rough: { label: 'How rough the ground is', unit: KM, stops: rise(10, 40, 100, 200, 400) },
  coast_km: { label: 'Distance from the coast (− at sea)', unit: 'km', stops: [[-600, [30, 64, 175, 200]], [-150, [...blue, 165]], [-20, [147, 197, 253, 130]], [0, [255, 255, 255, 60]], [20, [254, 240, 138, 120]], [150, [...amber, 155]], [600, [180, 83, 9, 190]]] },
  p_air: { label: 'Chance from the models’ air', unit: '%', pct: true },
  p_ens: { label: 'Chance with every ensemble member’s rain', unit: '%', pct: true },
};

export const EUROPE_LAYER_GROUPS = [
  ['Hazards', ['p_thunder', 'p_lightning', 'p_hail_any', 'p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_downburst', 'p_supercell', 'p_tornado_env', 'p_heavy_rain', 'p_training', 'p_severe', 'p_initiation', 'uncertainty', 'confidence']],
  ['Estimates', ['precip', 'precip_accum', 'flash_density', 'hail_size_max_cm', 'gust_max']],
  ['Where the ingredients meet', ['ingredients']],
  ['Moisture', ['moisture', 'moisture_conv', 'pw', 'rh_mid', 'dthe', 'cloud_base_height']],
  ['Unstable air', ['mu_cape', 'ml_cape', 'sb_cape', 'cape_cold', 'cape_0_3km', 'mu_cin', 'ml_cin', 'lifted_index', 'kindex', 'lapse_0_3km', 'lapse_700_500', 'el_temp', 'el_height', 't500', 't850', 'dcape', 'freezing_height', 'wbz']],
  ['Lift', ['conv10', 'front', 'upslope', 'warm_adv', 'vort_adv', 'div300', 'mslp']],
  ['Wind changing with height', ['shear_0_6km', 'shear_0_1km', 'srh_0_3km', 'srh_0_1km', 'wmaxshear', 'scp', 'stp']],
  ['The season and the place', ['p_usual', 'x_usual', 'sea_air', 'sun', 'ground_height', 'ground_rough', 'coast_km']],
  ['Inside the cloud', ['qc_path', 'qi_path', 'qr_path', 'qg_path', 'slw_max_gm3', 'droplet_re_um', 'ice_re_um', 'charging_index', 'lpi', 'htop_con']],
  ['How the chance is made', ['p_air', 'p_ens']],
];
/* names that differ from the UK run's */
export const EUROPE_NAMES = {
  p_thunder: 'Thunderstorms within 25 km', p_hail_any: 'Hail of any size', p_initiation: 'New storms: chance up since the time before', uncertainty: 'How far apart the models are',
  confidence: 'Forecast confidence',
};
/* the four, each with the map that shows it best */
export const INGREDIENTS = [['ingredients', 'All four together'], ['moisture', 'Moisture'], ['cape_cold', 'Unstable air'], ['conv10', 'Lift'], ['shear_0_6km', 'Wind shear']];
