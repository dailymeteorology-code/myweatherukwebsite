/* Every map MWUK FROST makes, for its view on the TCM & MWUK page (24 Dec 2026, the user: "expand it across Europe … and do
   the same things as on the Thunderstorm model but for Snow", "put in every single variable, even seasonal ones"). Grouped the
   way snow is put together: what it comes to, what falls, then what it needs (cold, moisture, lift), the wind, and the season and
   the place. frostMap.js reads and draws them.

   v: the model's name for it; air: it is in the run's 10 km maps of the air over Europe, not in the region's own; day: how a
   whole day is made of its times; dayWords and what: what the map then shows; about: what it is and why it matters.
   Steps are [from, colour, opacity], on a dark map and on a light one; `stops` are [value, [r, g, b, opacity]] of a smooth scale. */
import { SNOW_RISK_LEVELS, SNOW_RISK_NAMES, cmText } from '@/lib/frostKey';

const CM = [[0.1, '#dfe9f5', 130], [1, '#c3d3f2', 185], [3, '#9fb0ea', 212], [6, '#8a7fe0', 226], [12, '#a35ad2', 236], [25, '#e05cb4', 246], [50, '#ffffff', 255]];
const CM_LIGHT = [[0.1, '#b9d2f0', 215], [1, '#93b7ec', 225], [3, '#6f97e3', 232], [6, '#6f66d6', 238], [12, '#8f43c2', 242], [25, '#cf3a9e', 248], [50, '#6d0f45', 250]];
/* what lies on the mountains by the end of winter is metres deep */
const DEEP = [...CM.slice(0, 6), [50, '#f7b3d9', 250], [100, '#ffffff', 255]], DEEP_LIGHT = [...CM_LIGHT.slice(0, 6), [50, '#9c1f6d', 250], [100, '#560a36', 252]];
const CHANCE = [[5, '#dfe9f5', 115], [10, '#c3d3f2', 150], [20, '#9fb0ea', 180], [30, '#7f9be6', 200], [40, '#8a7fe0', 212], [50, '#9a6ee0', 222],
  [60, '#a35ad2', 230], [70, '#c25ac8', 236], [80, '#e05cb4', 242], [90, '#ffffff', 250]];
const CHANCE_LIGHT = [[5, '#c4daf3', 205], [10, '#a9c8f0', 215], [20, '#88aeea', 222], [30, '#6b93e2', 228], [40, '#6f76d9', 234], [50, '#7d5ccf', 238],
  [60, '#8f43c2', 242], [70, '#b23fb2', 246], [80, '#cf3a9e', 248], [90, '#6d0f45', 250]];
const ICE = [[2, '#fed7aa', 190], [5, '#fdba74', 210], [10, '#fb923c', 222], [20, '#f97316', 232], [40, '#dc2626', 240], [60, '#7f1d1d', 248]];
const KIND = [[1, '#3b82f6', 175], [2, '#2dd4bf', 200], [3, '#b86bf0', 215], [4, '#f97316', 235]];
const RISK = (a) => SNOW_RISK_LEVELS.map((l, i) => [l.level, l.colour, a[i]]);
const pct = (v) => (v < 1 ? '<1%' : `${Math.round(v)}%`);

/* layers in steps with an outline */
const cm = (more) => ({ dark: CM, light: CM_LIGHT, top: 50, unit: 'cm', text: (v) => (v < 0.2 ? 'No snow' : `${cmText(v)} of snow`), short: cmText, ...more });
const chance = (more) => ({ dark: CHANCE, light: CHANCE_LIGHT, top: 100, percent: true, short: pct, ...more });

/* and on a smooth scale: the colours of the storm maps' own (components/tcm/europeLayers.js) */
const grey = [203, 213, 225], sky = [125, 211, 252], green = [74, 222, 128], amber = [250, 204, 21], orange = [249, 115, 22], red = [220, 38, 38], violet = [126, 34, 206], indigo = [79, 70, 229], blue = [59, 130, 246], white = [255, 255, 255];
const rise = (a, b, c, d, e) => [[a, [...grey, 0]], [b, [...sky, 150]], [c, [...blue, 185]], [d, [...indigo, 205]], [e, [...violet, 225]]];
const both = (a, b, c) => [[-c, [...blue, 210]], [-b, [147, 197, 253, 140]], [-a, [...white, 0]], [a, [...white, 0]], [b, [...amber, 140]], [c, [...red, 215]]];
const cold = (...at) => at.map((v, i) => [v, [[...violet, 215], [...indigo, 200], [...blue, 185], [...sky, 160], [...white, 90], [187, 247, 208, 120], [...amber, 150], [...orange, 180]][i]]);
/* no comma in thousands: in half of Europe 1,250 m is a metre and a quarter */
const write = (v, dp) => { const x = Number(v.toFixed(dp)); return String(Object.is(x, -0) ? 0 : x).replace('-', '−'); };
/* unit, stops and decimals of a layer; `of` is done to its values first */
const scale = (unit, stops, dp, more) => {
  const of = more.of || ((v) => v), short = (v) => write(of(v), dp);
  return { unit, stops, smooth: true, short, text: (v) => `${short(v)} ${unit}`, ...more };
};
const MPH = (v) => v * 2.23694, S5 = '10⁻⁵/s';

/* which of the four are there: bits, as tools/tcm-frost/frost/air.py `present` writes them */
const FOUR = ['cold air', 'moisture', 'lift', 'frozen ground'];
export const countOf = (v) => (Number.isFinite(v) ? (v & 1) + ((v >> 1) & 1) + ((v >> 2) & 1) + ((v >> 3) & 1) : NaN);
const NEEDS = [[1, '#94a3b8', 60], [2, '#bae6fd', 130], [3, '#60a5fa', 165], [4, '#7c3aed', 220]];

export const LAYERS = {
  /* ── what it comes to ── */
  risk: { label: 'Snow risk', v: 'snow_risk', dark: RISK([165, 200, 222, 238]), light: RISK([225, 232, 238, 244]), top: 4, day: 'end', nearest: true,
    text: (v) => `${SNOW_RISK_NAMES[Math.round(v)] === 'None' ? 'No' : SNOW_RISK_NAMES[Math.round(v)]} snow risk`, short: (v) => SNOW_RISK_NAMES[Math.round(v)],
    key: SNOW_RISK_LEVELS.map((l) => [l.level, l.name]), dayWords: 'the risk over the whole day', what: 'the risk over the 24 hours to this time',
    about: 'Four levels, worked out from the chances of 0.2, 1, 2, 5 and 10 cm settling within 24 hours.' },
  chance: chance({ label: 'Chance of snow', v: 'snow_chance', day: 'max', text: (v) => `${pct(v)} chance of snow`,
    dayWords: 'the highest chance in any one part of the day', what: 'the chance of snow falling in the hours to this time',
    about: 'The share of all the forecasts with at least 0.2 cm of snow falling, the better ones counting for more.' }),
  day: cm({ label: 'Snow in 24 hours', v: 'snow_24h', day: 'end', dayWords: 'the new snow expected in the day', what: 'the new snow expected in the 24 hours to this time',
    about: 'New snow that settles. Some of what falls melts on mild or wet ground, so it can be less than what comes down.' }),
  total: cm({ label: 'Total snow', v: 'snow_expected', day: 'end', dayWords: 'the new snow expected from the start of the run to the end of the day', what: 'the new snow expected from the start of the run to this time',
    about: 'All the new snow that settles from the start of the run. It does not count what has melted again since.' }),
  cm1: chance({ label: 'Chance of 1 cm or more', v: 'new_chance', day: 'end', text: (v) => `${pct(v)} chance of 1 cm or more`,
    dayWords: 'the chance that 1 cm or more settles in the day', what: 'the chance that 1 cm or more settles in the 24 hours to this time',
    about: 'The share of all the forecasts with 1 cm or more settling. It says more about slippery roads and white fields than the chance of a flurry does.' }),
  lying: { ...cm({ label: 'Snow on the ground', v: 'snow_lying', day: 'end', dayWords: 'how deep the snow lies at the end of the day', what: 'how deep the snow lies at this time',
    text: (v) => (v < 0.5 ? 'No snow on the ground' : `${cmText(v)} of snow on the ground`),
    about: 'Old and new snow together, after it has packed down and some of it has melted. The run starts from what lies there now.' }), dark: DEEP, light: DEEP_LIGHT, top: 100 },
  lyingChance: chance({ label: 'Chance of snow on the ground', v: 'lying_chance', day: 'end', text: (v) => `${pct(v)} chance of snow on the ground`,
    dayWords: 'the chance that at least 1 cm lies at the end of the day', what: 'the chance that at least 1 cm lies at this time',
    about: 'The share of all the forecasts with at least 1 cm lying. Look here for a white Christmas, or whether snow lasts through a thaw.' }),

  /* ── what falls ── */
  kind: { label: 'Rain, sleet or snow', v: 'kind', dark: KIND, light: KIND, top: 4, day: 'max', nearest: true, bare: true, text: (v) => ['Dry', 'Rain', 'Sleet', 'Snow', 'Freezing rain'][Math.round(v)], short: (v) => ['Dry', 'Rain', 'Sleet', 'Snow', 'Freezing rain'][Math.round(v)],
    key: [[1, 'Rain'], [2, 'Sleet'], [3, 'Snow'], [4, 'Freezing rain']], dayWords: 'the wintriest that falls in any part of the day', what: 'what is most likely to be falling in the hours to this time',
    about: 'What most of the forecasts have falling, where at least a third of them have anything. Sleet is rain and snow mixed.' },
  share: chance({ label: 'How much of it is snow', v: 'snow_share', day: 'max', text: (v) => `${pct(v)} of it falls as snow`, dayWords: 'the snowiest part of the day', what: 'how much of what falls in the hours to this time is snow',
    about: 'Of everything that falls, the part that comes down as snow. The rest is rain or sleet.' }),
  ice: chance({ label: 'Chance of freezing rain', v: 'ice_chance', dark: ICE, light: ICE, day: 'max', text: (v) => `${pct(v)} chance of freezing rain`, dayWords: 'the highest chance in any one part of the day', what: 'the chance of freezing rain in the hours to this time',
    about: 'Rain that falls through a warm layer and freezes as it lands on ground below 0 °C. It covers roads and paths in clear ice.' }),
  falling: cm({ label: 'Snow falling', v: 'snow_period', day: 'sum', text: (v) => (v < 0.05 ? 'No snow falling' : `${cmText(v)} of snow falling`), dayWords: 'all the fresh snow that falls in the day', what: 'the fresh snow that falls in the hours to this time',
    about: 'Fresh snow as it comes down, before any of it melts or packs down. On mild or wet ground less of it settles.' }),
  wet: scale('mm', [[0.1, [186, 230, 253, 0]], [0.5, [...sky, 130]], [2, [...blue, 165]], [5, [...indigo, 190]], [10, [...violet, 210]], [20, [219, 39, 119, 225]], [40, [131, 24, 67, 235]]], 1, { label: 'Rain and snow as water', v: 'wet', day: 'sum',
    dayWords: 'everything that falls in the day', what: 'everything that falls in the hours to this time',
    about: 'Everything that falls, melted down to water. One millimetre makes 0.7 cm of wet snow or 1.4 cm of powder.' }),
  fluff: scale('cm a mm', [[0.7, [...blue, 190]], [0.85, [...sky, 170]], [1, [...grey, 160]], [1.15, [216, 180, 254, 180]], [1.4, [...violet, 215]]], 1, { label: 'How light the snow is', v: 'fluff', day: 'mean',
    text: (v) => { const deep = write(v, 1); return v < 0.85 ? `Wet, heavy snow: ${deep} cm from 1 mm of water` : v > 1.15 ? `Dry, powdery snow: ${deep} cm from 1 mm of water` : `${deep} cm of snow from 1 mm of water`; },
    dayWords: 'the average of the times with snow', what: 'how light the snow falling in the hours to this time is',
    about: 'How deep a millimetre of water falls as snow. Wet, heavy snow sticks to trees and power lines, dry powder blows about.' }),

  /* ── cold ── */
  line: scale('m', [[0, [...violet, 215]], [200, [...indigo, 200]], [500, [...blue, 180]], [1000, [...sky, 155]], [1500, [187, 247, 208, 130]], [2500, [...amber, 110]]], 0, { label: 'Snow line', v: 'snow_line', day: 'min', low: true,
    text: (v) => (v < 25 ? 'Snow down to sea level' : `Snow above about ${write(Math.round(v / 50) * 50, 0)} m`), dayWords: 'the lowest it comes in the day', what: 'where it lies at this time',
    about: 'The height above which what falls is snow, and below which it is rain or sleet. It is where the wet-bulb temperature is about 0.3 °C.' }),
  t2: scale('°C', cold(-20, -10, -5, 0, 2, 5, 10, 20), 0, { label: 'Temperature', v: 't2', day: 'min', low: true, dayWords: 'the lowest of the day', what: 'the temperature at this time',
    about: 'The temperature just above the ground, at the ground’s real height. Snow can fall at 2 or 3 °C if the air is dry enough.' }),
  wetbulb: scale('°C', cold(-15, -8, -4, -1, 0.3, 2, 6, 15), 1, { label: 'Wet-bulb temperature', v: 'wet_bulb', day: 'min', low: true, dayWords: 'the lowest of the day', what: 'the wet-bulb temperature at this time',
    about: 'How cold the air gets once rain or snow has cooled it by evaporating into it. It is the best single guide to snow: at about 0.3 °C half of what falls is snow.' }),
  ground: scale('°C', cold(-15, -8, -4, 0, 1, 3, 7, 15), 1, { label: 'Ground temperature', v: 'ground_t', day: 'min', low: true, dayWords: 'the lowest of the day', what: 'the temperature of the top of the ground at this time',
    about: 'The top of the soil. Below 0 °C the first flakes settle at once, a few degrees above it they melt first.' }),
  t850: scale('°C', cold(-20, -14, -10, -5, -2, 1, 6, 14), 0, { label: 'Temperature 1.5 km up', v: 't850', air: true, day: 'min', low: true, dayWords: 'the lowest of the day', what: 'the temperature at this time',
    about: 'Hills and seas hardly touch the air up here, so it shows how cold the air itself is. In the UK snow on low ground usually needs about −5 °C or less.' }),
  anomaly: scale('°C', both(1, 4, 12), 0, { label: 'Colder (−) or milder (+) than usual', v: 't850_anom', air: true, day: 'mean', dayWords: 'the average of the day', what: 'the difference at this time', signed: true,
    about: 'The air 1.5 km up against what is usual there at this time of year.' }),
  t500: scale('°C', cold(-45, -40, -35, -30, -26, -22, -17, -10), 0, { label: 'Temperature 5.5 km up', v: 't500', air: true, day: 'min', low: true, dayWords: 'the lowest of the day', what: 'the temperature at this time',
    about: 'The colder it is up here, the taller snow showers can grow.' }),
  thickness: scale('dam', cold(496, 510, 519, 528, 534, 540, 552, 570), 0, { label: 'Thickness of the lower air', v: 'thickness', air: true, day: 'min', low: true, dayWords: 'the lowest of the day', what: 'the thickness at this time',
    about: 'How much room the lower half of the air takes up: cold air takes up less. Below about 528 dam snow becomes possible on low ground.' }),
  freezing: scale('m', [[0, [...violet, 215]], [300, [...indigo, 195]], [700, [...blue, 175]], [1200, [...sky, 150]], [2000, [187, 247, 208, 130]], [3000, [...amber, 140]]], 0, { label: 'Freezing level', v: 'freezing', air: true, day: 'min', low: true, dayWords: 'the lowest of the day', what: 'the freezing level at this time',
    about: 'The height at which the air falls below 0 °C. Flakes usually last a few hundred metres below it before they melt.' }),
  warm: scale('°C', [[-6, [...violet, 190]], [-3, [...blue, 165]], [-1, [...sky, 130]], [0, [...white, 70]], [1, [...amber, 150]], [3, [...orange, 190]], [6, [...red, 215]]], 1, { label: 'Warmest air above the ground', v: 'warm_aloft', air: true, day: 'max', dayWords: 'the highest of the day', what: 'the warmest air at this time',
    about: 'The warmest air in the lowest 3 km. Above 0 °C it melts the flakes on their way down: they land as rain, or as freezing rain where the ground is frozen.' }),

  /* ── moisture ── */
  humid: scale('%', [[40, [180, 83, 9, 170]], [60, [251, 191, 36, 120]], [75, [...white, 30]], [83, [...sky, 140]], [90, [...blue, 180]], [97, [...indigo, 210]]], 0, { label: 'Humidity in the lowest 3 km', v: 'rh_low', air: true, percent: true, day: 'max', dayWords: 'the highest of the day', what: 'the humidity at this time',
    about: 'Flakes evaporate in dry air before they land. In the cold, snow is reported more often than usual from about 83%.' }),
  humidGrowth: scale('%', [[40, [180, 83, 9, 170]], [60, [251, 191, 36, 120]], [78, [...white, 30]], [88, [...sky, 140]], [97, [...blue, 180]], [105, [...indigo, 210]]], 0, { label: 'Humidity where flakes grow', v: 'rh_growth', air: true, percent: true, day: 'max', dayWords: 'the highest of the day', what: 'the humidity at this time',
    about: 'Flakes grow fastest in cloud between −12 and −18 °C, if the air there is full of moisture. In the cold, snow is reported more often than usual from about 88%.' }),
  growth: scale('m', rise(200, 500, 800, 1100, 1500), 0, { label: 'Depth of the layer where flakes grow', v: 'growth_m', air: true, day: 'max', dayWords: 'the greatest of the day', what: 'the depth at this time',
    about: 'How thick the air between −12 and −18 °C is. A thick layer makes large flakes, which pile up quickly.' }),
  cloudTop: scale('°C', [[-50, [...violet, 220]], [-35, [...indigo, 200]], [-20, [...blue, 175]], [-12, [...sky, 145]], [-8, [...amber, 130]], [0, [...orange, 160]]], 0, { label: 'Temperature at the cloud tops', v: 'cloud_top', air: true, day: 'min', low: true, dayWords: 'the lowest of the day', what: 'the temperature at this time',
    about: 'Cloud needs ice crystals to make snow, and they form below about −10 °C. Warmer cloud gives drizzle, or freezing drizzle in frost.' }),
  water: scale('mm', rise(3, 7, 12, 18, 28), 0, { label: 'Moisture in the whole air', v: 'pw', air: true, day: 'max', dayWords: 'the highest of the day', what: 'the moisture at this time',
    about: 'All the moisture above a place, as if it fell as rain. Very cold air holds little, so the heaviest snow falls near 0 °C.' }),

  /* ── lift ── */
  meeting: scale(S5, rise(0.7, 1.5, 3, 5, 9), 1, { label: 'Winds coming together near the ground', v: 'meeting', air: true, day: 'max', dayWords: 'the strongest of the day', what: 'how strongly they meet at this time',
    about: 'Where winds meet, the air has to rise, and rising air makes cloud and snow.' }),
  warmAir: scale('°C a day', both(3, 8, 24), 0, { label: 'Warm (+) or cold (−) air arriving', v: 'warm_adv', air: true, day: 'max', signed: true, dayWords: 'the warmest arriving in the day', what: 'what is arriving at this time',
    about: 'Warm air rides up over the cold air ahead of it. That gentle lift gives long spells of snow ahead of a warm front.' }),
  trough: scale('10⁻¹⁰/s²', rise(30, 60, 100, 150, 220), 0, { label: 'Lift ahead of a trough', v: 'trough', air: true, day: 'max', dayWords: 'the strongest of the day', what: 'how strong it is at this time',
    about: 'A dip in the winds 5.5 km up lifts the air ahead of it.' }),
  spin: scale(S5, rise(1.5, 4, 8, 13, 20), 1, { label: 'The turning of a low', v: 'spin', air: true, day: 'max', dayWords: 'the strongest of the day', what: 'how strongly the air turns at this time',
    about: 'Air turns and rises around a low. The heaviest snow often falls on its cold side, to the north and west.' }),
  hills: scale('cm/s', both(0.6, 2, 8), 1, { label: 'Air lifted (+) or lowered (−) by hills', v: 'upslope', air: true, day: 'max', signed: true, dayWords: 'the strongest lift of the day', what: 'what the hills do at this time',
    about: 'Wind that blows against hills has to rise, so they catch more snow. Behind them the air sinks and dries.' }),
  front: scale('°C in 100 km', rise(2, 4, 6, 9, 14), 1, { label: 'Fronts', v: 'front', air: true, day: 'max', dayWords: 'the sharpest of the day', what: 'how sharp the change is at this time',
    about: 'How fast the temperature changes across the ground. A sharp change marks a front, where warm and cold air meet.' }),
  showers: scale('°C', rise(24, 27, 29, 31, 34), 0, { label: 'How easily showers build', v: 'showers', air: true, day: 'max', dayWords: 'the highest of the day', what: 'the difference at this time',
    about: 'How much colder it is 5.5 km up than 1.5 km up. From about 28 °C showers can build.' }),
  seaAir: scale('°C', rise(8, 13, 17, 21, 26), 0, { label: 'Sea or ground against the air 1.5 km up', v: 'sea_air', air: true, day: 'max', dayWords: 'the greatest difference of the day', what: 'the difference at this time',
    about: 'How much warmer the surface is than the air above. From about 13 °C the sea can feed snow showers.' }),
  seaSnow: scale('of 100', rise(5, 20, 45, 70, 90), 0, { label: 'How well the sea feeds snow showers', v: 'sea_snow', air: true, day: 'max', dayWords: 'the highest of the day', what: 'how well it feeds them at this time',
    about: 'From how much warmer the sea is than the air, and how far the wind has come across it. Coasts facing the wind get the showers.' }),
  pressure: scale('hPa', [[960, [...violet, 200]], [980, [...indigo, 180]], [995, [...blue, 160]], [1006, [...sky, 120]], [1014, [...white, 30]], [1024, [...amber, 130]], [1040, [...orange, 180]]], 0, { label: 'Pressure at sea level', v: 'mslp', air: true, day: 'min', low: true, dayWords: 'the lowest of the day', what: 'the pressure at this time',
    about: 'Lows bring wind, rain and snow. High pressure keeps most places dry, often with frost.' }),

  /* ── the wind ── */
  wind: scale('mph', [[5, [...grey, 0]], [12, [...sky, 140]], [20, [...green, 160]], [30, [...amber, 185]], [40, [...orange, 205]], [55, [...red, 225]]], 0, { label: 'Wind', v: 'wind', of: MPH, day: 'max', dayWords: 'the strongest of the day', what: 'the average wind in the hours to this time',
    about: 'The average wind. Falling snow with winds of 30 mph or more can cut the view to 200 metres or less, which is a blizzard.' }),
  gust: scale('mph', [[15, [...grey, 0]], [25, [...sky, 140]], [35, [...green, 160]], [45, [...amber, 185]], [55, [...orange, 205]], [70, [...red, 225]]], 0, { label: 'Gusts', v: 'gust', air: true, of: MPH, day: 'max', dayWords: 'the strongest of the day', what: 'the strongest gusts at this time',
    about: 'Gusts blow snow into drifts, and bring down trees and power lines laden with wet snow.' }),
  drift: chance({ label: 'Chance of drifting snow', v: 'drift', day: 'max', text: (v) => `${pct(v)} chance of drifting snow`, dayWords: 'the highest chance in any one part of the day', what: 'the chance at this time',
    about: 'The chance that snow on the ground is blown about. Dry snow starts to blow at about 17 mph, wet snow at about 22 mph.' }),

  /* ── what snow needs ── */
  needs: { label: 'How many of the four are there', v: 'needs', air: true, dark: NEEDS, light: NEEDS, top: 4, day: 'most', of: countOf, short: (v) => `${countOf(v)} of 4`,
    text: (v) => { const n = countOf(v); return n ? `${n} of 4: ${FOUR.filter((_, i) => (v >> i) & 1).join(', ')}` : 'None of the four'; },
    key: [[1, 'one'], [2, 'two'], [3, 'three'], [4, 'all four']], dayWords: 'the most of them together at any one time of the day', what: 'how many are there at this time',
    about: 'Snow needs cold air, moisture and lift, and frozen ground lets it settle at once. In the cold, airports reported snow 52% of the time with both moisture and lift, and 5% with neither.' },

  /* ── the season and the place ── */
  usual: chance({ label: 'Usual chance on a day at this time of year', v: 'usual_snow', day: 'noon', text: (v) => `Snow falls on ${pct(v)} of days here at this time of year`, dayWords: 'the usual chance on a day like this', what: 'the usual chance on a day like this',
    about: 'How often snow falls at a place at this time of year, from 2021 to 2025.' }),
  sun: scale('°', [[0, [30, 41, 59, 120]], [5, [...indigo, 130]], [12, [...sky, 130]], [25, [...amber, 150]], [45, [...orange, 185]], [65, [...red, 200]]], 0, { label: 'Height of the sun at midday', v: 'sun', air: true, day: 'noon', text: (v) => `${write(v, 0)}°`, dayWords: 'the height at midday', what: 'the height at midday',
    about: 'The higher the sun, the faster lying snow melts, even in frost.' }),
  height: scale('m', [[5, [34, 197, 94, 60]], [150, [132, 204, 22, 120]], [400, [...amber, 150]], [900, [217, 119, 6, 180]], [1600, [146, 64, 14, 205]], [2600, [...white, 225]]], 0, { label: 'Height of the ground', still: true, dayWords: 'the real height, averaged over each square of the map', what: 'the real height, averaged over each square of the map',
    about: 'Higher ground is colder: it gets snow first and keeps it longest.' }),
  agree: scale('%', [[0, [...red, 205]], [25, [...orange, 185]], [50, [...amber, 155]], [75, [...grey, 130]], [97, [...grey, 0]]], 0, { label: 'How far the forecasts agree', v: 'agree', percent: true, day: 'end', low: true, text: (v) => `The forecasts agree by ${pct(v)}`, dayWords: 'how far they agree about 1 cm of snow in the day', what: 'how far they agree about 1 cm of snow in the 24 hours to this time',
    about: 'At 100% every forecast says the same about 1 cm of snow, for or against. At 0% they are split in half.' }),
};

/** The maps by group; the first group is what the page lists beside the map. */
export const GROUPS = [
  ['Snow', ['risk', 'chance', 'day', 'total', 'cm1', 'lying', 'lyingChance']],
  ['What falls', ['kind', 'share', 'ice', 'falling', 'wet', 'fluff']],
  ['Where what snow needs comes together', ['needs']],
  ['Cold', ['line', 't2', 'wetbulb', 'ground', 't850', 'anomaly', 't500', 'thickness', 'freezing', 'warm']],
  ['Moisture', ['humid', 'humidGrowth', 'growth', 'cloudTop', 'water']],
  ['Lift', ['meeting', 'warmAir', 'trough', 'spin', 'hills', 'front', 'showers', 'seaAir', 'seaSnow', 'pressure']],
  ['Wind', ['wind', 'gust', 'drift']],
  ['The season and the place', ['usual', 'sun', 'height', 'agree']],
];
export const MAIN = GROUPS[0][1];
/** What snow needs, each with the map that shows it best. */
export const INGREDIENTS = [['needs', 'All four together'], ['wetbulb', 'Cold air'], ['humidGrowth', 'Moisture'], ['meeting', 'Lift'], ['ground', 'Frozen ground']];
/** What a value reads as, with its sign where that matters. */
export const valueText = (layer, v) => { const l = LAYERS[layer]; return l.signed && Math.round(v * 10) > 0 ? `+${l.text(v)}` : l.text(v); };
