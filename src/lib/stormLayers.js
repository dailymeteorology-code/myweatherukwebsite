/* The maps of the storm models (TCM NOVA for the UK and Ireland, for Europe, and Hyper-Short): each one's name, unit, colours and
   words, and the order they are listed in. The computers' storm page (pages/TCMNova.jsx), its archive and its check against the
   lightning (pages/TCMArchive.jsx, TCMVerification.jsx) show them alike. */
import { EUROPE_LAYERS, EUROPE_LAYER_GROUPS } from '@/components/tcm/europeLayers';
import { look, lookOfChance, scaleLook, steps } from '@/lib/stormLooks';
import { levelOfRisk } from '@/lib/stormRisk';

/* The maps: each one's name, its unit and, for all but the risk and the chances, its colours: [value, rgba] stops. The risk and
   the chances are drawn in the levels every page shows them in (lib/stormLooks.js). */
export const LAYERS = {
  risk: { label: 'Thunderstorm risk', unit: '', risk: true },
  p_thunder: { label: 'Lightning within 25 miles', unit: '%', pct: true },
  p_lightning: { label: 'Lightning within 6 miles', unit: '%', pct: true },
  p_hail: { label: 'Hail, 2 cm or more', unit: '%', pct: true },
  p_hail_any: { label: 'Hail of any size, at the place', unit: '%', pct: true },
  p_hail_sig: { label: 'Large hail, 4 cm or more', unit: '%', pct: true },
  p_wind_damaging: { label: 'Damaging gusts', unit: '%', pct: true },
  p_downburst: { label: 'Downbursts', unit: '%', pct: true },
  p_supercell: { label: 'Supercells', unit: '%', pct: true },
  p_tornado_env: { label: 'Tornado set-up', unit: '%', pct: true },
  p_heavy_rain: { label: 'Heavy rain', unit: '%', pct: true },
  p_training: { label: 'Storms one after another', unit: '%', pct: true },
  p_severe: { label: 'Any severe weather', unit: '%', pct: true },
  p_initiation: { label: 'New storms: chance up since the time before', unit: '%', pct: true },
  p_ci_orographic: { label: 'Orographic initiation (terrain part)', unit: '%', pct: true },
  p_rain: { label: 'Chance of rain', unit: '%', pct: true },
  precip: { label: 'Precipitation rate', unit: 'mm/h', stops: [[0.1, [147, 197, 253, 0]], [0.3, [96, 165, 250, 170]], [1, [37, 99, 235, 200]], [4, [250, 204, 21, 210]], [10, [249, 115, 22, 220]], [25, [220, 38, 38, 230]], [50, [168, 85, 247, 235]]] },
  precip_accum: { label: 'Accumulated precipitation', unit: 'mm', stops: [[0.5, [147, 197, 253, 0]], [2, [96, 165, 250, 160]], [10, [37, 99, 235, 195]], [25, [250, 204, 21, 205]], [50, [239, 68, 68, 220]], [100, [168, 85, 247, 230]]] },
  lightning_jump: { label: 'Lightning jump (rising flash rate)', unit: '/km²/h', stops: [[0.005, [250, 204, 21, 0]], [0.02, [250, 204, 21, 160]], [0.1, [249, 115, 22, 200]], [0.5, [220, 38, 38, 220]], [2, [168, 85, 247, 235]]] },
  flash_density: { label: 'Lightning flash density', unit: '/km²/h', stops: [[0.005, [250, 204, 21, 0]], [0.02, [250, 204, 21, 170]], [0.1, [249, 115, 22, 200]], [0.5, [220, 38, 38, 220]], [2, [168, 85, 247, 235]]] },
  hail_size_max_cm: { label: 'Max hail size estimate', unit: 'cm', stops: [[0.5, [125, 211, 252, 0]], [1, [125, 211, 252, 170]], [2, [250, 204, 21, 200]], [3, [249, 115, 22, 215]], [5, [220, 38, 38, 230]]] },
  gust_max: { label: 'Max gust estimate', unit: 'mph', mul: 2.237, stops: [[25, [148, 163, 184, 0]], [35, [125, 211, 252, 150]], [45, [250, 204, 21, 190]], [58, [249, 115, 22, 210]], [70, [220, 38, 38, 225]]] },
  mu_cape: { label: 'MUCAPE', unit: 'J/kg', stops: [[50, [254, 240, 138, 0]], [150, [254, 240, 138, 150]], [400, [251, 191, 36, 180]], [800, [249, 115, 22, 200]], [1500, [220, 38, 38, 215]], [2500, [168, 85, 247, 230]]] },
  ml_cin: { label: 'MLCIN', unit: 'J/kg', stops: [[-400, [30, 64, 175, 210]], [-200, [59, 130, 246, 180]], [-75, [147, 197, 253, 140]], [-25, [191, 219, 254, 60]], [-5, [255, 255, 255, 0]]] },
  dcape: { label: 'DCAPE', unit: 'J/kg', stops: [[200, [203, 213, 225, 0]], [400, [148, 163, 184, 150]], [700, [250, 204, 21, 190]], [1000, [249, 115, 22, 210]], [1400, [220, 38, 38, 225]]] },
  shear_0_6km: { label: '0–6 km bulk shear', unit: 'kt', mul: 1.944, stops: [[10, [203, 213, 225, 0]], [20, [125, 211, 252, 150]], [30, [74, 222, 128, 175]], [40, [250, 204, 21, 195]], [50, [249, 115, 22, 210]], [60, [220, 38, 38, 225]]] },
  srh_0_1km: { label: '0–1 km SRH', unit: 'm²/s²', stops: [[25, [203, 213, 225, 0]], [50, [125, 211, 252, 150]], [100, [250, 204, 21, 190]], [150, [249, 115, 22, 210]], [250, [220, 38, 38, 225]]] },
  scp: { label: 'Supercell composite', unit: '', stops: [[0.25, [203, 213, 225, 0]], [0.5, [125, 211, 252, 150]], [1, [250, 204, 21, 190]], [2, [249, 115, 22, 210]], [4, [220, 38, 38, 225]]] },
  stp: { label: 'Significant tornado parameter', unit: '', stops: [[0.1, [203, 213, 225, 0]], [0.3, [125, 211, 252, 150]], [0.6, [250, 204, 21, 190]], [1, [249, 115, 22, 210]], [2, [220, 38, 38, 225]]] },
  lapse_700_500: { label: '700–500 hPa lapse rate', unit: 'K/km', stops: [[5, [203, 213, 225, 0]], [6, [125, 211, 252, 140]], [6.5, [250, 204, 21, 180]], [7, [249, 115, 22, 205]], [8, [220, 38, 38, 225]]] },
  pw: { label: 'Precipitable water', unit: 'mm', stops: [[10, [203, 213, 225, 0]], [18, [125, 211, 252, 140]], [25, [74, 222, 128, 170]], [32, [250, 204, 21, 195]], [40, [220, 38, 38, 220]]] },
  wbz: { label: 'Wet-bulb zero height', unit: 'm', stops: [[500, [59, 130, 246, 160]], [1500, [125, 211, 252, 140]], [2500, [250, 204, 21, 150]], [3500, [249, 115, 22, 170]]] },
  w_oro: { label: 'Orographic ascent (terrain diag.)', unit: 'm/s', stops: [[-0.6, [59, 130, 246, 200]], [-0.15, [147, 197, 253, 120]], [-0.03, [255, 255, 255, 0]], [0.03, [255, 255, 255, 0]], [0.15, [250, 204, 21, 140]], [0.6, [220, 38, 38, 210]]] },
  windward_exposure: { label: 'Windward (+) / lee (−) exposure', unit: '', stops: [[-1, [59, 130, 246, 180]], [-0.2, [147, 197, 253, 80]], [0, [255, 255, 255, 0]], [0.2, [250, 204, 21, 80]], [1, [234, 88, 12, 190]]] },
  terrain_modulation: { label: 'Terrain modulation factor', unit: '×', stops: [[0.6, [59, 130, 246, 190]], [0.95, [147, 197, 253, 60]], [1, [255, 255, 255, 0]], [1.05, [250, 204, 21, 60]], [1.5, [234, 88, 12, 200]]] },
  uncertainty: { label: 'How far apart the models are', unit: '%', pct: true, stops: [[0.1, [74, 222, 128, 0]], [0.3, [250, 204, 21, 120]], [0.5, [249, 115, 22, 170]], [0.7, [220, 38, 38, 210]]] },
  confidence: { label: 'Forecast confidence', unit: '%', pct: true, stops: [[0, [239, 68, 68, 140]], [0.4, [250, 204, 21, 110]], [0.7, [74, 222, 128, 90]], [1, [74, 222, 128, 0]]] },
  qc_path: { label: 'Cloud liquid water path', unit: 'kg/m²', stops: [[0.01, [186, 230, 253, 0]], [0.05, [125, 211, 252, 150]], [0.2, [59, 130, 246, 185]], [0.5, [99, 102, 241, 205]], [1, [168, 85, 247, 220]], [2, [219, 39, 119, 230]]] },
  qi_path: { label: 'Cloud ice water path', unit: 'kg/m²', stops: [[0.01, [186, 230, 253, 0]], [0.05, [125, 211, 252, 150]], [0.2, [59, 130, 246, 185]], [0.5, [99, 102, 241, 205]], [1, [168, 85, 247, 220]], [2, [219, 39, 119, 230]]] },
  qg_path: { label: 'Graupel water path (GFS)', unit: 'kg/m²', stops: [[0.01, [186, 230, 253, 0]], [0.05, [125, 211, 252, 150]], [0.2, [59, 130, 246, 185]], [0.5, [99, 102, 241, 205]], [1, [168, 85, 247, 220]], [2, [219, 39, 119, 230]]] },
  qr_path: { label: 'Rain water path', unit: 'kg/m²', stops: [[0.01, [186, 230, 253, 0]], [0.05, [125, 211, 252, 150]], [0.2, [59, 130, 246, 185]], [0.5, [99, 102, 241, 205]], [1, [168, 85, 247, 220]], [2, [219, 39, 119, 230]]] },
  slw_max_gm3: { label: 'Max supercooled liquid water', unit: 'g/m³', stops: [[0.01, [186, 230, 253, 0]], [0.05, [125, 211, 252, 150]], [0.2, [59, 130, 246, 185]], [0.5, [99, 102, 241, 205]], [1, [168, 85, 247, 220]], [2, [219, 39, 119, 230]]] },
  droplet_re_um: { label: 'Cloud droplet effective radius (assumed Nd)', unit: 'µm', stops: [[4, [186, 230, 253, 120]], [8, [125, 211, 252, 160]], [12, [74, 222, 128, 180]], [16, [250, 204, 21, 200]], [22, [249, 115, 22, 215]]] },
  ice_re_um: { label: 'Ice effective radius', unit: 'µm', stops: [[10, [186, 230, 253, 120]], [25, [125, 211, 252, 160]], [40, [167, 139, 250, 190]], [60, [168, 85, 247, 215]]] },
  charging_index: { label: 'Graupel–ice charging index (relative)', unit: '', stops: [[0.5, [254, 240, 138, 0]], [2, [250, 204, 21, 160]], [8, [249, 115, 22, 200]], [20, [220, 38, 38, 225]]] },
  lpi: { label: 'ICON-EU lightning potential index', unit: 'J/kg', stops: [[0.5, [254, 240, 138, 0]], [1, [250, 204, 21, 160]], [4, [249, 115, 22, 200]], [10, [220, 38, 38, 225]]] },
  htop_con: { label: 'Convective cloud top (ICON-EU)', unit: 'm', stops: [[2000, [203, 213, 225, 110]], [5000, [125, 211, 252, 150]], [8000, [250, 204, 21, 190]], [11000, [220, 38, 38, 220]]] },
  p_thunder_uncal: { label: 'TCM V5’s own thunderstorm probability (before NOVA 3)', unit: '%', pct: true },
  p_lowcape: { label: 'Low-CAPE lightning index', unit: '%', pct: true, stops: [[0.0005, [56, 189, 248, 0]], [0.002, [56, 189, 248, 95]], [0.006, [74, 222, 128, 135]], [0.015, [250, 204, 21, 155]], [0.04, [249, 115, 22, 168]], [0.1, [239, 68, 68, 176]], [0.25, [192, 38, 211, 186]]] },
  ukv_flash_share: { label: 'UKV lightning nearby (its last five runs)', unit: '%', pct: true, stops: [[0.002, [254, 240, 138, 0]], [0.01, [250, 204, 21, 150]], [0.04, [249, 115, 22, 185]], [0.12, [220, 38, 38, 210]], [0.3, [168, 85, 247, 225]]] },
  cape_cold: { label: 'CAPE in the cold part of the cloud (−10 to −30 °C)', unit: 'J/kg', stops: [[5, [254, 240, 138, 0]], [20, [254, 240, 138, 150]], [60, [251, 191, 36, 180]], [150, [249, 115, 22, 200]], [350, [220, 38, 38, 215]], [800, [168, 85, 247, 230]]] },
  sherb: { label: 'Severity if a storm forms, for weak-CAPE days (SHERB)', unit: '', stops: [[0.5, [148, 163, 184, 0]], [0.8, [125, 211, 252, 150]], [1, [250, 204, 21, 190]], [1.5, [249, 115, 22, 210]], [2.2, [220, 38, 38, 225]]] },
  t500: { label: 'Temperature about 5.5 km up (500 hPa)', unit: '°C', stops: [[-40, [126, 34, 206, 190]], [-35, [79, 70, 229, 175]], [-30, [59, 130, 246, 160]], [-25, [56, 189, 248, 140]], [-20, [110, 231, 183, 120]], [-10, [253, 224, 71, 110]]] },
  el_temp: { label: 'Temperature at the top of the showers', unit: '°C', stops: [[-60, [168, 85, 247, 220]], [-45, [220, 38, 38, 210]], [-33, [249, 115, 22, 190]], [-22, [250, 204, 21, 160]], [-12, [125, 211, 252, 110]], [-4, [148, 163, 184, 0]]] },
  conv_10m: { label: '10 m convergence', unit: '10⁻⁵/s', mul: 1e5, stops: [[0, [255, 255, 255, 0]], [3, [250, 204, 21, 140]], [8, [249, 115, 22, 200]], [15, [220, 38, 38, 220]]] },
};
/* Europe's own maps */
Object.assign(LAYERS, EUROPE_LAYERS);
/* how each is drawn */
const LOOKS = new Map();
function lookFor(k) {
  if (!LOOKS.has(k)) {
    const { stops, mul, of, step, words } = LAYERS[k], at = step && steps(stops.map((s) => s[0]));
    LOOKS.set(k, !stops ? lookOfChance(k) : step ? look((v) => at(of(v)), stops.map((s) => s[1].slice(0, 3)), words, { id: k, strengths: stops.map((s) => s[1][3] / 255) })
      : scaleLook(stops, mul ? (v) => v * mul : null));
  }
  return LOOKS.get(k);
}
const MAIN_LAYER_GROUPS = [
  ['Hazards', ['p_thunder', 'p_lightning', 'p_hail_any', 'p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_downburst', 'p_supercell', 'p_tornado_env', 'p_heavy_rain', 'p_training', 'p_severe', 'p_initiation', 'uncertainty', 'confidence']],
  ['Estimates', ['precip', 'precip_accum', 'flash_density', 'hail_size_max_cm', 'gust_max']],
  ['Environment', ['mu_cape', 'ml_cin', 'dcape', 'shear_0_6km', 'srh_0_1km', 'sherb', 'scp', 'stp', 'lapse_700_500', 'pw', 'wbz', 'conv_10m']],
  ['Cloud microphysics', ['qc_path', 'qi_path', 'qr_path', 'qg_path', 'slw_max_gm3', 'droplet_re_um', 'ice_re_um', 'charging_index', 'lpi', 'htop_con']],
  ['Terrain diagnostics', ['w_oro', 'windward_exposure', 'p_ci_orographic', 'terrain_modulation']],
  ['How the thunder chance is made', ['p_lowcape', 'ukv_flash_share', 'cape_cold', 'el_temp', 't500', 'p_thunder_uncal']],
];
const HYPER_LAYER_GROUPS = [
  ['Rain', ['precip', 'p_rain', 'p_heavy_rain', 'precip_accum']],
  ['Storms', ['p_thunder', 'p_lightning', 'flash_density', 'lightning_jump']],
  ['UKV hazards', ['p_hail_any', 'p_hail', 'p_hail_sig', 'p_wind_damaging', 'p_downburst', 'p_supercell', 'p_tornado_env', 'p_severe', 'p_initiation', 'hail_size_max_cm', 'gust_max']],
  ['UKV environment', ['mu_cape', 'ml_cin', 'dcape', 'shear_0_6km', 'srh_0_1km', 'sherb', 'scp', 'stp', 'lapse_700_500', 'pw', 'wbz']],
];
const HYPER_NAMES = { precip: 'Rain', p_rain: 'Chance of rain', p_heavy_rain: 'Chance of heavy rain', precip_accum: 'Rain total' };
/** Each product's layers, the risk first of all. */
export const GROUPS = Object.fromEntries(Object.entries({ main: MAIN_LAYER_GROUPS, europe: EUROPE_LAYER_GROUPS, hyper: HYPER_LAYER_GROUPS }).map(([p, g]) => [p, [['Risk', ['risk']], ...g]]));
/* fields whose worst value is the lowest: the whole-day maps of each product keep the same ones (nova/europe/run.py DAY_MIN) */
export const LOWEST = { main: ['ml_cin'], hyper: ['ml_cin'], europe: ['ml_cin', 'mu_cin', 'lifted_index', 'el_temp', 't500', 'cloud_base_height', 'confidence'] };
/* what some layers were in runs made before 23 December 2026 (lib/novaChance.js) */
const V5_NAMES = { p_thunder: 'Thunderstorm probability', p_initiation: 'Initiation probability (V5 realisation stage)', uncertainty: 'Forecast uncertainty (TCM V5)', confidence: 'Forecast confidence (TCM V5, capped until calibrated)' };
const OLD_NAMES = { main: V5_NAMES, hyper: V5_NAMES, europe: { p_thunder: 'Thunderstorms within 25 km' } };
/* a layer as one product shows it: its name there, and whether low is what matters */
export const layerOf = (product, k, old = false) => ({ ...LAYERS[k], label: (product === 'hyper' && HYPER_NAMES[k]) || (old && OLD_NAMES[product][k]) || LAYERS[k].label, low: LOWEST[product].includes(k), look: lookFor(k) });

/* ── words ── */
/* a chance in %, with its decimals where they are most of it */
export const pctText = (v) => `${Number((v * 100).toFixed(v < 0.00995 ? 2 : v < 0.0995 ? 1 : 0))}%`;
const fine = (l) => (l.look.steps || [l.stops?.[0][0] ?? 1])[0] < 0.015;
export const chanceText = (v, l) => (fine(l) ? pctText(v) : `${Math.round(v * 100)}%`);
export const riskText = (v) => { const r = levelOfRisk(v); return r ? `${r.word} risk` : 'No risk'; };
export const valueText = (v, layer) => {
  if (layer.risk) return riskText(v);
  if (layer.pct) return chanceText(v, layer);
  const x = v * (layer.mul || 1);
  return `${Math.abs(x) >= 100 ? Math.round(x).toLocaleString('en-GB') : (Math.abs(x) < 0.05 ? 0 : x).toFixed(1)} ${layer.unit}`.trim();
};
/* a layer's key: [{ label, css }], its unit written with every number or left to the end */
export const keyItems = (l, unit = true) => (l.look.key ? l.look.key.map((k) => ({ label: k.label, css: `rgb(${k.rgb.join(',')})` }))
  : l.stops.filter(([, c]) => c[3] > 0).map(([v, c]) => ({ label: l.pct ? chanceText(v, l) : `${v}${unit && l.unit ? ` ${l.unit}` : ''}`, css: `rgba(${c[0]},${c[1]},${c[2]},${Math.min(1, c[3] / 190)})` })));
