/**
 * Variants of the outlook studio (SnowOutlookGraphicTool): one studio, one look —
 * the Thunderstorm Outlook's glass header, timeline, key, drawing, hazards and export —
 * with each graphic only changing what it means.
 *
 * Every variant keeps the SAME level ids ('Very Low' … 'High', 'Conditional Severe',
 * 'Severe'); only the labels, ranges and colours differ. All drawing, timeline, save and
 * export logic keys on those ids, so it works unchanged for every variant.
 */
import { Snowflake, Wind, CloudDrizzle, CloudLightning, CloudSnow, AlertTriangle, ThermometerSnowflake,
  Waves, TreePine, Car, PlugZap, Layers, Gauge } from 'lucide-react';
import { SNOW_BACKGROUNDS } from '@/lib/snowBackgrounds';

const fillOf = (hex, a) => {
  const h = hex.replace('#', '');
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
};
// [id, short, range, colour, fill alpha]
const lv = (rows) => rows.map(([id, short, range, color, a]) => ({ id, short, range, color, fill: fillOf(color, a), border: color }));

/* Snow's levels, lowest to highest (31 Dec 2026, the user: "it is hard to see some colours as of the risk or accumulation colours"): each step
   differs from the ones beside it in hue as well as in depth, from light blue through deep blue and purple to pink. */
const SNOW_STEPS = ['#a3cdf5', '#4b9cf5', '#1d56d8', '#6d2fc9', '#c026b8', '#ff3d8b'];
/* `flat`: every level's areas are as strong on the map as the next one's (outlookKit RiskAreas) */
const flat = (rows) => lv(rows.map((r) => [...r, 1])).map((l) => ({ ...l, flat: true }));
const stepped = (rows) => flat(rows.map((r, i) => [...r, SNOW_STEPS[i]]));

const SNOW_HAZARDS = [
  { id: 'snow',         label: 'Falling Snow',         Icon: CloudSnow,            color: '#e2e8f0', hatched: false },
  { id: 'settle',       label: 'Settling Snow',        Icon: Snowflake,            color: '#38bdf8', hatched: false },
  { id: 'heavysnow',    label: 'Heavy Snow',           Icon: Snowflake,            color: '#e0f2fe', hatched: false },
  { id: 'blizzard',     label: 'Blizzards / Drifting', Icon: Wind,                 color: '#93c5fd', hatched: false },
  { id: 'ice',          label: 'Ice',                  Icon: ThermometerSnowflake, color: '#67e8f9', hatched: false },
  { id: 'freezingrain', label: 'Freezing Rain',        Icon: CloudDrizzle,         color: '#a5f3fc', hatched: false },
  { id: 'thundersnow',  label: 'Thundersnow',          Icon: CloudLightning,       color: '#facc15', hatched: false },
  { id: 'severe',       label: 'Severe',               Icon: AlertTriangle,        color: '#a5b4fc', hatched: true  },
];

const WIND_HAZARDS = [
  { id: 'gusts',     label: 'Damaging Gusts',     Icon: Wind,          color: '#fde68a', hatched: false },
  { id: 'gales',     label: 'Coastal Gales',      Icon: Gauge,         color: '#fdba74', hatched: false },
  { id: 'waves',     label: 'Large Waves',        Icon: Waves,         color: '#7dd3fc', hatched: false },
  { id: 'trees',     label: 'Falling Trees',      Icon: TreePine,      color: '#86efac', hatched: false },
  { id: 'travel',    label: 'Travel Disruption',  Icon: Car,           color: '#c4b5fd', hatched: false },
  { id: 'power',     label: 'Power Cuts',         Icon: PlugZap,       color: '#fca5a5', hatched: false },
  { id: 'severe',    label: 'Severe',             Icon: AlertTriangle, color: '#f9a8d4', hatched: true  },
];

export const WIND_BACKGROUNDS = [
  { id: 'coast', label: 'Coastal gale', url: '/uploads/wind-bg-coast.webp', credit: '' },
];

/* What each graphic takes from the models. `overlay`: the UKV field drawn under the drawing
   (studio/ModelOverlay), in the key's colours from each `mins`. `guide`: how "From the models"
   builds areas (studio/ModelGuidePanel), contoured at `mins` (one per level, lowest first).
   `europe` in either: what differs on a map of Europe, where DWD's ICON-EU is used for the UKV. */
const pct = (v) => `${Math.round(v * 100)}%`;
const cm = (v) => (v < 1 ? `${Math.round(v * 10) / 10} cm` : `${Math.round(v)} cm`);
const mph = (v) => `${Math.round(v)} mph`;
const DWD = 'from the German weather service’s open data';
const SNOWFALL_OVERLAY = {
  v: 'snow_rate', scale: 1, mins: [0.1, 0.3, 0.6, 1, 2, 4], label: 'UKV snowfall', note: 'Met Office UKV 2 km snowfall rate from the AWS open data.',
  europe: { label: 'ICON-EU snowfall', note: `DWD ICON-EU 7 km snowfall rate ${DWD}.` },
};
const CHANCE_GUIDE = (threshold, title) => ({
  kind: 'chance', threshold, title, fmt: pct, mins: [0.05, 0.12, 0.22, 0.35, 0.5, 0.65],
  note: `The share of the 100 ECMWF ENS and AIFS ENS members giving ${threshold} cm or more of snow in 24 hours, the highest within about 15 miles.`,
});

export const GRAPHIC_VARIANTS = {
  /* 31 Dec 2026, the user, of what was the Snow Chance graphic: "falling snow, settling snow, wintry mix as the 3 options", "without the
     percentages, and rename it to Winter hazards, Also add rain". So its levels are kinds of weather, not steps of a chance: the one that
     matters most lies on top. No severe tiers, no percentages. */
  winter: {
    title: 'Winter Hazards', Icon: Snowflake, tool: 'winter', file: 'winter-hazards', kinds: true, onLand: true, keyTitle: 'Key',
    footer: 'Where rain, wintry mix and snow are expected', keyNote: null, condSevere: false, severe: null,
    backgrounds: SNOW_BACKGROUNDS, hazards: SNOW_HAZARDS.filter((h) => !['snow', 'settle', 'severe'].includes(h.id)), hazardsTitle: 'Also expect', startHazards: [], hazardPct: false,
    levels: flat([
      ['Very Low', 'Rain', '', '#2f7df6'], ['Low', 'Wintry mix', '', '#12c4b2'],
      ['Marginal', 'Falling snow', '', '#f58ad8'], ['Slight', 'Settling snow', '', '#9333ea'],
    ]),
    radar: true,
    /* where the model has snow falling, in the key's own Falling snow */
    overlay: { v: 'snow_rate', scale: 1, mins: [0.1], colours: ['#f58ad8'], label: 'UKV falling snow', note: 'Where the Met Office UKV 2 km has snow falling, from the AWS open data.',
      europe: { label: 'ICON-EU falling snow', note: `Where DWD ICON-EU 7 km has snow falling, ${DWD}.` } },
  },
  accumulation: {
    title: 'Snow Accumulation', Icon: Layers, tool: 'snowacc', file: 'snow-accumulation', auto: false,
    onLand: true, timeline: false,                     // the user, 31 Dec 2026: "remove the timeline on the snow accumulation graphic"
    runs: true,                                        // the model runs its areas were made from, in the footer
    footer: 'Expected depth of lying snow above 150 m', keyNote: 'SVRE = EXCEPTIONAL SNOWFALL',
    backgrounds: SNOW_BACKGROUNDS, hazards: SNOW_HAZARDS,
    levels: stepped([
      ['Very Low', 'DUST', '<1 cm'], ['Low', '1-2', '1-2 cm'], ['Marginal', '2-5', '2-5 cm'],
      ['Slight', '5-10', '5-10 cm'], ['Moderate', '10-20', '10-20 cm'], ['High', '20+', '20+ cm'],
    ]),
    severe: { short: 'SVRE', range: '30+ CM' },
    radar: true,
    overlay: { v: 'snow_depth', scale: 1, mins: [0.3, 1, 2, 5, 10, 20], label: 'UKV lying snow', note: 'Met Office UKV 2 km snow depth (worked out from the water in its lying snow) from the AWS open data.',
      europe: { v: 'snow_depth', label: 'ICON-EU lying snow', note: `DWD ICON-EU 7 km snow depth (the model’s own, in cm) ${DWD}.` } },
    guide: {
      kind: 'amount', title: 'Snowfall.', fmt: cm, mins: [0.3, 1, 2, 5, 10, 20],
      note: 'ICON, ECMWF and GFS combined (or the models you pick), the ECMWF ENS median, or the UKV 2 km for the next two to five days.',
      sources: [['blend', 'Models combined'], ['ens', 'ECMWF ENS median'], ['ukv', 'UKV 2 km']],
      europe: {
        sources: [['blend', 'Models combined'], ['ens', 'ECMWF ENS median'], ['icon_europe', 'ICON-EU 7 km']],
        note: 'ICON, ECMWF and GFS combined (or the models you pick), the ECMWF ENS median, or ICON-EU (7 km) for the next two to five days.',
      },
    },
  },
  risk: {
    title: 'Snow Risk', Icon: AlertTriangle, tool: 'snowrisk', file: 'snow-risk', auto: false, outlook: 'snow',   // the automatic outlook it can start from
    onLand: true,
    footer: 'Chance of disruption from snow and ice', keyNote: 'SVRE = SEVERE DISRUPTION LIKELY',
    backgrounds: SNOW_BACKGROUNDS, hazards: SNOW_HAZARDS,
    /* each level is a chance (31 Dec 2026, the user: "they should also be percentages"), the same steps "From the models" draws at */
    levels: stepped([
      ['Very Low', 'V LOW', '5-11%'], ['Low', 'LOW', '12-21%'], ['Marginal', 'MRGL', '22-34%'],
      ['Slight', 'SLGT', '35-49%'], ['Moderate', 'MOD', '50-64%'], ['High', 'HIGH', '65-100%'],
    ]),
    /* the outlooks the server makes by itself have these levels too, but not as steps of one chance (server/snowOutlook.js STEPS): in words there */
    words: ['Isolated', 'Wintry mix', 'Falling snow', 'Some settling', 'Disruptive', 'Significant'],
    severe: { short: 'SVRE', range: 'SEVERE' },
    radar: true,
    overlay: SNOWFALL_OVERLAY,
    guide: CHANCE_GUIDE(5, 'Chance of disruptive snow.'),
  },
  wind: {
    title: 'Wind Gusts', Icon: Wind, tool: 'wind', file: 'wind', auto: false,
    footer: '', caption: false, keyNote: 'SVRE = DAMAGING WINDS',   // one line, and no COND note (no Conditional Severe here)
    /* no Conditional Severe (nor conditional areas); the key reads "40-50 MPH" on the left and a short name for it on the right */
    condSevere: false, keyUnit: 'MPH', mapDy: 40,   // the map sits 40 px lower, into the space the caption left
    backgrounds: WIND_BACKGROUNDS, hazards: WIND_HAZARDS,
    levels: lv([
      ['Very Low', '40-50', 'STRONG', '#fef08a', 0.34], ['Low', '50-60', 'GALE', '#fde047', 0.40],
      ['Marginal', '60-70', 'STRONG GALE', '#fb923c', 0.44], ['Slight', '70-80', 'SEVERE GALE', '#ef4444', 0.46],
      ['Moderate', '80-90', 'STORM', '#be123c', 0.48], ['High', '90+', 'HURRICANE', '#a21caf', 0.50],
    ]),
    severe: { short: 'SVRE', range: 'SVR WIND' },
    radar: false,
    overlay: { v: 'gust_max', scale: 1, mins: [40, 50, 60, 70, 80, 90], label: 'UKV gusts', period: true, note: 'Met Office UKV 2 km strongest gust in the hour (mph) from the AWS open data.',
      europe: { v: 'gust10', label: 'ICON-EU gusts', note: `DWD ICON-EU 7 km strongest gust in the hour (mph) ${DWD}.` } },
    guide: {
      kind: 'gust', title: 'Gusts.', fmt: mph, mins: [40, 50, 60, 70, 80, 90],
      note: 'The UKV 2 km strongest gust in each hour, or the ECMWF ENS median of each 6-hour maximum.',
      sources: [['ukv', 'UKV 2 km'], ['ens', 'ECMWF ENS median']],
      europe: {
        sources: [['icon_europe', 'ICON-EU 7 km'], ['ens', 'ECMWF ENS median']],
        note: 'ICON-EU’s strongest gust in each hour (7 km), or the ECMWF ENS median of each 6-hour maximum.',
      },
    },
  },
};

export const variantOf = (id) => GRAPHIC_VARIANTS[id] || GRAPHIC_VARIANTS.winter;
/** A variant's `overlay` or `guide` on a map: the UK's, or with what differs on one of Europe. */
export const onMap = (what, europe) => (what && europe ? { ...what, ...what.europe } : what);
