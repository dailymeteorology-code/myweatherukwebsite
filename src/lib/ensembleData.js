/* The Ensemble view's data (9 Dec 2026, components/modeldata/EnsembleView.jsx): one step of an ensemble as its
   members, its control run and its average; the lines of one value through every member (spaghetti); the run's
   Lows and Highs (server/ensemble.js, mdata/tracks.py); and every member's value at a place.

   The members are the Chances view's frames as they are (mdata/ens.py): every member's field on the wide map's
   30 km cells, one byte a cell. NOAA GEFS's control is the first row of that frame; ECMWF's two are their own
   small frame beside it (mdata/ensctl.py). */
import { API, loadFrame, runTag } from '@/lib/modelViewer';
import { projection } from '@/lib/modelGrids';

/** What the site holds of each ensemble, in plain words. `row`: its control is the members' first row. */
export const ENS_INFO = {
  /* MyWeatherUK's own two (2 Jan 2027, tools/modeldata/mdata/ens_own.py): ten members each, every one the run of a real model about the blend's own forecast */
  mwuk_ens: { name: 'MWUK ensemble', short: 'MWUK ENS', control: null,
    about: "MyWeatherUK's own ensemble: 10 members, every three hours, to 15 days. Each member follows one real forecast (the Met Office, ECMWF, NOAA, DWD, Météo-France or Environment Canada); where that one ends, another run carries it on. They are set about MWUK's own forecast, as far from it as MWUK has been wrong before." },
  short_ens: { name: 'MWUK SHORT ensemble', short: 'SHORT ENS', control: null,
    about: "MyWeatherUK's own short-range ensemble: 10 members, every three hours, to almost five days. Each member follows one run of the UKV, ICON-EU, the Met Office's global model or ARPEGE, older runs among them, set about MWUK SHORT's own forecast." },
  ecmwf_ens: { name: 'ECMWF ENS', short: 'ECMWF', control: 'file',
    about: "The European centre's ensemble: 50 members at 18 km, four times a day, to 15 days at midnight and midday. Its control is the main ECMWF run of the same hour, which since 2023 is the same model at the same detail." },
  aifs_ens: { name: 'ECMWF AIFS ENS', short: 'AIFS', control: 'file',
    about: "The European centre's machine-learned ensemble: 50 members and a control, four times a day, to 15 days." },
  gefs: { name: 'NOAA GEFS', short: 'GEFS', control: 'row',
    about: "The American ensemble: 30 members and a control at 25 km, four times a day, to 16 days." },
  /* DWD publishes its 40 members only: no control run (9 Dec 2026, tools/modeldata/mdata/ens_icon.py) */
  icon_eps: { name: 'DWD ICON-EU-EPS', short: 'ICON-EU', control: null,
    about: "The German weather service's ensemble for Europe: 40 members at about 20 km, four times a day, to 5 days. It covers Europe and the nearby Atlantic only, so the map is blank beyond that, and no control run is published for it." },
};

/** The members' fields the view can draw: the colour scale each uses, the lines offered for spaghetti, the icon of
    its badge, and the chance its graphs offer by default (10 Dec 2026: "trends ... probability through time").
    Which ensemble has which is the catalogue's own list (mdata/ens.py, each ensemble's open data): never assumed. */
export const ENS_FIELDS = {
  mslp: { scale: 'mslp', name: 'Sea-level pressure', levels: [960, 970, 980, 990, 1000, 1010, 1020, 1030, 1040], level: 1000, digits: 0, icon: 'cloudy-windy',
    chance: { dir: 'below', thr: 990, step: 5, min: 940, max: 1050, word: 'a deep low' } },
  t2: { scale: 't2', name: 'Temperature', levels: [-15, -10, -5, 0, 5, 10, 15, 20, 25, 30], level: 0, digits: 1, icon: 'hot',
    chance: { dir: 'below', thr: 0, step: 1, min: -20, max: 35, word: 'an air frost', at: 0 } },
  feels: { scale: 'feels', name: 'Feels like', levels: [-15, -10, -5, 0, 5, 10, 15, 20, 25, 30], level: 0, digits: 1, icon: 'clear-windy',
    chance: { dir: 'below', thr: -5, step: 1, min: -30, max: 40, word: 'bitter cold', at: -5 } },
  tmin: { scale: 't2min6', name: 'Lowest temperature (6 hours)', levels: [-15, -10, -5, 0, 5, 10, 15, 20], level: 0, digits: 1, icon: 'clear-night',
    chance: { dir: 'below', thr: 0, step: 1, min: -20, max: 25, word: 'an air frost', at: 0 } },
  tmax: { scale: 't2max6', name: 'Highest temperature (6 hours)', levels: [-10, -5, 0, 5, 10, 15, 20, 25, 30], level: 0, digits: 1, icon: 'hot',
    chance: { dir: 'above', thr: 25, step: 1, min: -5, max: 40, word: 'a warm day', at: 25 } },
  td2: { scale: 'td2', name: 'Dew point', levels: [-10, -5, 0, 5, 10, 15, 20], level: 0, digits: 1, icon: 'mist',
    chance: { dir: 'above', thr: 16, step: 1, min: -15, max: 25, word: 'muggy air', at: 16 } },
  t850: { scale: 't850', name: 'Temperature at 850 hPa (about 1.5 km up)', short: '850 hPa temperature', levels: [-15, -10, -5, 0, 5, 10, 15], level: -5, digits: 1, icon: 'sleet',
    chance: { dir: 'below', thr: -5, step: 1, min: -25, max: 20, word: 'air cold enough aloft for snow', at: -5 } },
  z500: { scale: 'z500', name: '500 hPa height (about 5.5 km up)', short: '500 hPa height', levels: [516, 528, 540, 552, 564, 576], level: 552, digits: 0, icon: 'partly',
    chance: { dir: 'below', thr: 528, step: 4, min: 480, max: 600, word: 'cold air aloft', at: 528 } },
  frzl: { scale: 'frz', name: 'Freezing level', levels: [0, 300, 600, 1000, 1500, 2000], level: 600, digits: 0, icon: 'sleet',
    chance: { dir: 'below', thr: 300, step: 100, min: 0, max: 4000, word: 'freezing air near the ground' } },
  wind: { scale: 'wind10', name: 'Wind speed', levels: [20, 30, 40, 50, 60], level: 40, digits: 0, icon: 'clear-windy',
    chance: { dir: 'above', thr: 30, step: 5, min: 5, max: 90, word: 'strong winds' } },
  gust: { scale: 'gust10', name: 'Wind gusts', levels: [30, 40, 50, 60, 70, 80], level: 50, digits: 0, icon: 'cloudy-windy',
    chance: { dir: 'above', thr: 50, step: 5, min: 10, max: 120, word: 'damaging gusts', at: 50 } },
  precip_rate: { scale: 'precip_rate', name: 'Rain rate', levels: [0.5, 1, 2, 4, 8], level: 1, digits: 1, icon: 'drizzle',
    chance: { dir: 'above', thr: 0.5, step: 0.5, min: 0.1, max: 30, word: 'steady rain' } },
  precip_6h: { scale: 'precip_6h', name: 'Rain in 6 hours', levels: [1, 5, 10, 20], level: 5, digits: 1, icon: 'rain',
    chance: { dir: 'above', thr: 5, step: 1, min: 0.2, max: 60, word: 'heavy rain' } },
  precip_24h: { scale: 'precip_24h', name: 'Rain in 24 hours', levels: [5, 10, 25, 50], level: 10, digits: 1, icon: 'heavyRain',
    chance: { dir: 'above', thr: 10, step: 1, min: 0.5, max: 100, word: 'a wet day', at: 10 } },
  precip_total: { scale: 'precip_total', name: 'Total rain', levels: [5, 10, 25, 50, 100], level: 25, digits: 1, icon: 'heavyRain',
    chance: { dir: 'above', thr: 25, step: 5, min: 1, max: 300, word: 'that much rain' } },
  snow_24h: { scale: 'snow_24h', name: 'New snow in 24 hours', levels: [1, 5, 10, 20], level: 5, digits: 1, icon: 'snow',
    chance: { dir: 'above', thr: 1, step: 1, min: 0.5, max: 50, word: 'snow falling', at: 1 } },
  snow_depth: { scale: 'snow_depth', name: 'Snow depth', levels: [1, 5, 10, 20], level: 5, digits: 0, icon: 'heavySnow',
    chance: { dir: 'above', thr: 1, step: 1, min: 1, max: 50, word: 'snow lying', at: 1 } },
  cape: { scale: 'cape_mu', name: 'Thunderstorm energy (CAPE)', levels: [250, 500, 1000, 2000], level: 500, digits: 0, icon: 'thunder',
    chance: { dir: 'above', thr: 500, step: 100, min: 100, max: 3000, word: 'energy for thunderstorms' } },
  tcc: { scale: 'tcc', name: 'Cloud cover', levels: [25, 50, 75], level: 50, digits: 0, icon: 'overcast',
    chance: { dir: 'above', thr: 75, step: 5, min: 5, max: 100, word: 'a cloudy sky' } },
  lcc: { scale: 'lcc', name: 'Low cloud', levels: [25, 50, 75], level: 50, digits: 0, icon: 'mostlyCloudy',
    chance: { dir: 'above', thr: 75, step: 5, min: 5, max: 100, word: 'low cloud' } },
  vis: { scale: 'vis', name: 'Visibility (fog)', short: 'Visibility', levels: [1, 5, 10], level: 1, digits: 1, icon: 'fog',
    chance: { dir: 'below', thr: 1, step: 0.5, min: 0.2, max: 10, word: 'fog', at: 1 } },
  pw: { scale: 'pw', name: 'Moisture in the air', levels: [10, 20, 30, 40], level: 20, digits: 0, icon: 'drizzle',
    chance: { dir: 'above', thr: 25, step: 5, min: 5, max: 60, word: 'very moist air' } },
};
/** The graphs a place opens with, the first of these that the ensemble has (more are added from the list). */
export const FIRST_GRAPHS = ['t2', 'precip_24h', 'mslp'];
/** Which of the ensembles on the page have a field, by name ("ECMWF ENS, NOAA GEFS"). */
export const whoHas = (list, f) => (list || []).filter((e) => (e.fields || []).includes(f)).map((e) => ENS_INFO[e.id]?.name || e.id);
/** The chance of a field past a threshold, in words: "Chance of fog (visibility ≤ 1 km)". */
export function chanceWords(f, thr, dir, unit) {
  const F = ENS_FIELDS[f], c = F?.chance;
  const sign = dir === 'below' ? '≤' : '≥';
  const what = `${(F?.short || F?.name || f).toLowerCase()} ${sign} ${thr}${unit ? ` ${unit}` : ''}`;
  return c && c.word && (c.at == null || (c.at === thr && c.dir === dir)) ? `Chance of ${c.word} (${what})` : `Chance of ${what}`;
}
/** The members' spread at each time. */
export { spread } from '@/lib/ensembleSums';
/** The share of members (and the control) past a threshold at each time, 0-100 (null where none has a value). */
export function chanceOf(members, control, n, thr, dir) {
  const out = [];
  for (let i = 0; i < n; i++) {
    let k = 0, c = 0;
    const one = (x) => { if (x == null) return; c += 1; if (dir === 'below' ? x <= thr : x >= thr) k += 1; };
    for (const m of members) one(m[i]);
    if (control) one(control[i]);
    out.push(c ? (100 * k) / c : null);
  }
  return out;
}

const P = projection('eu');
const bytesAt = (buf) => {
  const n = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  return { head, q: new Uint8Array(buf, 4 + n, head.nx * head.ny * (head.members || 1)) };
};

/** One step of an ensemble's field: { head, table, nx, ny, k, n (members), row(m) bytes of member m (1..n),
    control bytes or null, mean Float32Array (control and members), frame(who) for the map }. */
export async function loadEnsStep(ens, runIso, field, step, signal) {
  const tag = runTag(runIso);
  const ctlFile = ENS_INFO[ens]?.control === 'file';
  const [fr, ctl] = await Promise.all([
    loadFrame(ens, tag, field, step, signal),
    !ctlFile ? null : fetch(`${API}/ens/control/${ens}/${tag}/${field}/${step}`, { signal })
      .then((r) => (r.status === 200 ? r.arrayBuffer().then(bytesAt) : r.status === 202 ? 'coming' : null)).catch(() => null),
  ]);
  const { head, q, table } = fr;
  const cells = head.nx * head.ny, rows = head.members || 1;
  const inRow = ENS_INFO[ens]?.control === 'row' ? 1 : 0;
  const n = rows - inRow;
  const row = (m) => q.subarray((m - 1 + inRow) * cells, (m + inRow) * cells);
  const control = inRow ? q.subarray(0, cells) : ctl?.head && ctl.head.nx === head.nx && ctl.head.ny === head.ny ? ctl.q : null;
  /* the average of the control and every member, cell by cell (a cell any of them lacks is left out of it) */
  const sum = new Float32Array(cells), cnt = new Uint8Array(cells);
  const add = (b) => { for (let c = 0; c < cells; c++) { const v = b[c]; if (v !== 255) { sum[c] += table[v]; cnt[c] += 1; } } };
  if (control) add(control);
  for (let m = 1; m <= n; m++) add(row(m));
  const mean = new Float32Array(cells);
  for (let c = 0; c < cells; c++) mean[c] = cnt[c] ? sum[c] / cnt[c] : NaN;
  /* the average as bytes on the members' own scale, so the map draws it as it draws them */
  const sq = head.scale === 'sqrt', lo = sq ? Math.sqrt(Math.max(head.lo, 0)) : head.lo, hi = sq ? Math.sqrt(head.hi) : head.hi;
  const meanQ = new Uint8Array(cells);
  for (let c = 0; c < cells; c++) {
    const v = mean[c];
    meanQ[c] = Number.isNaN(v) ? 255 : Math.max(0, Math.min(254, Math.round((((sq ? Math.sqrt(Math.max(v, 0)) : v) - lo) / (hi - lo)) * 254)));
  }
  const frames = new Map();
  const h1 = { ...head, members: 1 };
  /** who: 'avg', 'ctl' or a member's number -> a frame the map can draw (null: the control is not held) */
  const frame = (who) => {
    if (!frames.has(who)) {
      const b = who === 'avg' ? meanQ : who === 'ctl' ? control : who >= 1 && who <= n ? row(who) : null;
      frames.set(who, b ? { head: h1, q: b, table, nx: head.nx, ny: head.ny, k: head.k || 3 } : null);
    }
    return frames.get(who);
  };
  /* controlComing: the server is fetching the control run for this layer (asked for again in a few seconds) */
  return { head, table, nx: head.nx, ny: head.ny, k: head.k || 3, n, row, control, controlComing: ctl === 'coming', mean, frame, step, field, lines: new Map() };
}

/* ── spaghetti: the line of one value through a field ───────────────────────────────────────────── */
/* The field is smoothed over a cell each way first (the members' bytes are steps of half a hectopascal, and a
   line through steps is all corners), then the line is traced square by square. Out: the line's pieces as
   x1,y1,x2,y2 in the wide map's own cells, a member's all in one array. */
function smoothed(src, nx, ny, tmp, out) {
  for (let j = 0; j < ny; j++) {
    const o = j * nx;
    for (let i = 0; i < nx; i++) {
      const a = src[o + (i ? i - 1 : 0)], b = src[o + i], c = src[o + (i < nx - 1 ? i + 1 : i)];
      tmp[o + i] = (a + 2 * b + c) * 0.25;
    }
  }
  for (let j = 0; j < ny; j++) {
    const o = j * nx, u = (j ? j - 1 : 0) * nx, d = (j < ny - 1 ? j + 1 : j) * nx;
    for (let i = 0; i < nx; i++) out[o + i] = (tmp[u + i] + 2 * tmp[o + i] + tmp[d + i]) * 0.25;
  }
  return out;
}
function lineOf(v, nx, ny, k, level) {
  const out = [];
  const at = (a, b) => (level - a) / (b - a);
  for (let j = 0; j < ny - 1; j++) {
    const o = j * nx;
    for (let i = 0; i < nx - 1; i++) {
      const a = v[o + i], b = v[o + i + 1], c = v[o + nx + i + 1], d = v[o + nx + i];
      const code = (a >= level ? 8 : 0) | (b >= level ? 4 : 0) | (c >= level ? 2 : 0) | (d >= level ? 1 : 0);
      if (code === 0 || code === 15 || a !== a || b !== b || c !== c || d !== d) continue;
      /* the four edges' crossings, in cells: top (a-b), right (b-c), bottom (d-c), left (a-d) */
      const x0 = (i + 0.5) * k, y0 = (j + 0.5) * k;
      const T = () => [x0 + at(a, b) * k, y0], R = () => [x0 + k, y0 + at(b, c) * k];
      const B = () => [x0 + at(d, c) * k, y0 + k], Lf = () => [x0, y0 + at(a, d) * k];
      const seg = (p, q) => { out.push(p[0], p[1], q[0], q[1]); };
      switch (code) {
        case 1: case 14: seg(Lf(), B()); break;
        case 2: case 13: seg(B(), R()); break;
        case 3: case 12: seg(Lf(), R()); break;
        case 4: case 11: seg(T(), R()); break;
        case 6: case 9: seg(T(), B()); break;
        case 7: case 8: seg(Lf(), T()); break;
        case 5: seg(Lf(), T()); seg(B(), R()); break;
        default: seg(T(), R()); seg(Lf(), B());              // 10
      }
    }
  }
  return new Float32Array(out);
}
/** The line of `level` through the control, the average and every member of a step (kept on the step).
    -> { control, mean, members: [m - 1] } each a Float32Array of pieces. */
export function spaghetti(es, level) {
  const hit = es.lines.get(level);
  if (hit) return hit;
  const { nx, ny, k, table, n } = es, cells = nx * ny;
  const val = new Float32Array(cells), tmp = new Float32Array(cells), sm = new Float32Array(cells);
  const of = (bytes) => { for (let c = 0; c < cells; c++) val[c] = table[bytes[c]]; return lineOf(smoothed(val, nx, ny, tmp, sm), nx, ny, k, level); };
  const out = { control: es.control ? of(es.control) : null, mean: lineOf(smoothed(es.mean, nx, ny, tmp, sm), nx, ny, k, level), members: [] };
  for (let m = 1; m <= n; m++) out.members.push(of(es.row(m)));
  if (es.lines.size > 3) es.lines.delete(es.lines.keys().next().value);
  es.lines.set(level, out);
  return out;
}

/* ── Lows and Highs ─────────────────────────────────────────────────────────────────────────────── */
/** The run's Lows and Highs, or { state: 'making', done, total } while its pressure is still being made.
    Each track point gains its place on the wide map: [step index, lon, lat, hPa, gx, gy]. */
export async function loadTracks(ens, runIso, signal) {
  const r = await fetch(`${API}/ens/tracks?ens=${ens}&run=${runTag(runIso)}`, { signal, cache: 'no-store' });
  if (!r.ok) throw new Error(r.status === 429 ? 'Too many asked for just now: try again in a minute.' : `The tracks could not be loaded (${r.status}).`);
  const j = await r.json();
  if (!j.systems) return j;
  const place = (p) => { const [gx, gy] = P.toGrid(p[1], p[2]); return [p[0], p[1], p[2], p[3], gx, gy]; };
  for (const s of j.systems) {
    s.median = s.median.map((p) => [...place(p), p[4]]);     // ... and how many members have it at that step
    for (const m of Object.keys(s.tracks)) s.tracks[m] = s.tracks[m].map(place);
  }
  return j;
}

/** Every member's value at a place through the run: { steps, times, members: [[...]], control, ... } or
    { state: 'making' }. */
export async function loadPoint(ens, runIso, field, lat, lon, signal) {
  const r = await fetch(`${API}/ens/point?ens=${ens}&run=${runTag(runIso)}&f=${field}&lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}`, { signal, cache: 'no-store' });
  if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || `The members could not be read here (${r.status}).`); }
  return r.json();
}

/** The frames of a field: asking starts them on the server if they are not made. -> { state, done, steps } */
export async function ensStatus(ens, runIso, field, step, signal) {
  const r = await fetch(`${API}/frames/${ens}/${runTag(runIso)}/${field}/status?first=${step}`, { signal, cache: 'no-store' });
  if (!r.ok) throw new Error(`status ${r.status}`);
  return r.json();
}

export const toGrid = (lon, lat) => P.toGrid(lon, lat);
export const fromGrid = (gx, gy) => P.fromGrid(gx, gy);
/** A member's colour: fifty that can be told apart side by side (the golden angle round the colour wheel). */
export const memberColour = (m, light, alpha = 1) => `hsla(${Math.round((m * 137.508) % 360)}, ${light ? 72 : 78}%, ${light ? 38 : 66}%, ${alpha})`;

/* ── the weather patterns (server/ensemble.js /ens/regimes, mdata/regimes.py) ─────────────────────────────────── */
/** The patterns' looks and words, by their key in tools/modeldata/mdata/regimes_model.json. */
export const REGIME_LOOK = {
  zonal: { colour: '#2f6fe0',
    looks: 'Low pressure near Iceland and Greenland, higher pressure to the south: a strong jet stream straight across the Atlantic.',
    uk: 'Unsettled and often windy, with bands of rain from the west, wettest in the north and west; mild for the time of year, gales possible in winter.' },
  uk_high: { colour: '#e0a21b',
    looks: 'High pressure sitting over or right beside the UK, the Atlantic’s storms steered away to the north.',
    uk: 'Mostly dry and settled with light winds. Warm and sunny in summer; in winter, frost and fog, or grey skies under the high (anticyclonic gloom).' },
  scand_high: { colour: '#d64545',
    looks: 'A block of high pressure over Scandinavia, lower pressure out in the Atlantic.',
    uk: 'Winds from the east or south-east. In winter the classic cold set-up: bitter air from the continent, snow showers to eastern coasts. In summer, warm and dry, sometimes thundery.' },
  atl_trough: { colour: '#16a3a3',
    looks: 'A broad trough of low pressure out to the west of the UK.',
    uk: 'Unsettled: showers or longer spells of rain, south-westerly winds. Milder in winter, warm and humid at times in summer with thundery downpours from the south.' },
  atl_ridge: { colour: '#3aa655',
    looks: 'A ridge of high pressure out in the mid-Atlantic, low pressure over Scandinavia.',
    uk: 'Winds from the north or north-west: cooler, with showers to northern and western coasts and drier further south and east. In winter, snow showers to the north are likely.' },
  euro_trough: { colour: '#7a4fd0',
    looks: 'Lower pressure over the UK and the near continent, higher pressure over the Atlantic to the west.',
    uk: 'Cool and changeable, showers or slow-moving rain; winds from the north in winter can bring wintry showers, and in summer it is a dull, cool pattern.' },
  greenland_block: { colour: '#e06aa8',
    looks: 'High pressure over Greenland and Iceland (the negative North Atlantic Oscillation): the jet stream pushed well south.',
    uk: 'Often cold, with winds from the north or east and storms steered across France and Spain. The pattern behind many of our coldest and snowiest spells (December 2010, March 2013).' },
};
export const MIXED_LOOK = { colour: '#9aa5b4', name: 'Mixed or unclear' };
/** The patterns: { state: 'ready'|'partial'|'making'|'unavailable', parts, names, grid, days } */
export async function loadRegimes(src, runIso, signal) {
  const q = `src=${encodeURIComponent(src)}${runIso ? `&run=${runTag(runIso)}` : ''}`;
  const r = await fetch(`${API}/ens/regimes?${q}`, { signal, cache: 'no-store' });
  if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || `The patterns could not be loaded (${r.status}).`); }
  return r.json();
}
