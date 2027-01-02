/* What Model Data's line graph of a place can show (2 Jan 2027, the user: "the first thing open being a line graph with every ensemble and every
   variable to choose from and every model available to choose from"): its variables, which ensemble and which single model has each, and the sums behind
   the picture (lib/ensembleSums.js). The server (server/ensemblePlace.js) reads the same lists, so the page never offers a line the server does not have. */
import { ENS_FIELDS, ENS_INFO } from '@/lib/ensembleData';
import { EUROPE_OF, GRIDS, UK_OF, gridOfModel, projection } from '@/lib/modelGrids';
import { ENS_ORDER, NOT_A_LINE, ensLayers, modelLayers } from '@/lib/ensembleSums';

export * from '@/lib/ensembleSums';

const own = (f, more) => ({ name: ENS_FIELDS[f].name, digits: ENS_FIELDS[f].digits, icon: ENS_FIELDS[f].icon, ...more });
/** The variables, in the order they are offered. `least`: the smallest height of the graph, so that a calm week does not look wild;
    `floor`, `cap`: what it cannot pass. */
export const LINE_FIELDS = {
  t2: own('t2', { group: 'Temperature', unit: '°C', least: 6 }),
  feels: own('feels', { group: 'Temperature', unit: '°C', least: 6 }),
  tmin: own('tmin', { group: 'Temperature', unit: '°C', least: 6 }),
  tmax: own('tmax', { group: 'Temperature', unit: '°C', least: 6 }),
  td2: own('td2', { group: 'Temperature', unit: '°C', least: 6 }),
  precip_rate: own('precip_rate', { group: 'Rain and snow', unit: 'mm/h', floor: 0, least: 1 }),
  precip_6h: own('precip_6h', { group: 'Rain and snow', unit: 'mm', floor: 0, least: 4 }),
  precip_24h: own('precip_24h', { group: 'Rain and snow', unit: 'mm', floor: 0, least: 4 }),
  precip_total: own('precip_total', { group: 'Rain and snow', unit: 'mm', floor: 0, least: 8 }),
  runoff_24h: { name: 'Runoff in 24 hours', digits: 1, icon: 'rain', group: 'Rain and snow', unit: 'mm', floor: 0, least: 4 },
  snow_24h: own('snow_24h', { group: 'Rain and snow', unit: 'cm', floor: 0, least: 4 }),
  snow_depth: own('snow_depth', { digits: 1, group: 'Rain and snow', unit: 'cm', floor: 0, least: 4 }),
  wind: own('wind', { group: 'Wind and pressure', unit: 'mph', floor: 0, least: 20 }),
  gust: own('gust', { group: 'Wind and pressure', unit: 'mph', floor: 0, least: 30 }),
  mslp: own('mslp', { group: 'Wind and pressure', unit: 'hPa', least: 20 }),
  tcc: own('tcc', { group: 'Cloud, fog and moisture', unit: '%', floor: 0, cap: 100, least: 100 }),
  lcc: own('lcc', { group: 'Cloud, fog and moisture', unit: '%', floor: 0, cap: 100, least: 100 }),
  vis: own('vis', { name: 'Visibility', group: 'Cloud, fog and moisture', unit: 'km', floor: 0, least: 10 }),
  ceiling: { name: 'Cloud base', digits: 0, icon: 'overcast', group: 'Cloud, fog and moisture', unit: 'm', floor: 0, least: 500 },
  pw: own('pw', { group: 'Cloud, fog and moisture', unit: 'mm', floor: 0, least: 10 }),
  cape: own('cape', { group: 'Thunderstorms', unit: 'J/kg', floor: 0, least: 200 }),
  srh3: { name: 'Helicity (wind turning with height)', digits: 0, icon: 'thunder', group: 'Thunderstorms', unit: 'm²/s²', least: 200 },
  t850: own('t850', { group: 'Higher up', unit: '°C', least: 8 }),
  z500: own('z500', { group: 'Higher up', unit: 'dam', least: 30 }),
  frzl: own('frzl', { group: 'Higher up', unit: 'm', floor: 0, least: 500 }),
};
export const LINE_GROUPS = [...new Set(Object.values(LINE_FIELDS).map((x) => x.group))];

/* ── whose lines ──────────────────────────────────────────────────────────────────────────────────── */
const MODEL_ORDER = ['consensus', 'mix', 'ukv', 'mo_global', 'ifs9', 'ifs', 'aifs', 'icon', 'arome', 'arpege', 'meps', 'gfs', 'aigfs', 'gdps'];
const SHORT = { consensus: 'MWUK', mix: 'MWUK SHORT', ukv: 'UKV', mo_global: 'MO Global', ifs9: 'IFS 9 km', ifs: 'IFS 25 km', aifs: 'AIFS', icon: 'ICON-EU', arome: 'AROME', arpege: 'ARPEGE', meps: 'MEPS', gfs: 'GFS', aigfs: 'AIGFS', gdps: 'GDPS' };
const plain = (label) => String(label || '').replace(/ \((Europe|HARMONIE-AROME|\d[\d.]* km)\)/g, '');
const onUk = (lat, lon) => { const g = GRIDS.uk, [x, y] = projection('uk').toGrid(lon, lat); return x >= 0 && y >= 0 && x < g.nx && y < g.ny; };

/** Everything a line can be drawn of at a place: [{ id, src, kind, name, short, note, has(field) }]. `id` is the forecast's own name wherever the place is;
    `src` the map it is read from there (MWUK's at 2 km inside the UK's map, its European one elsewhere). Models of the UK alone are left out abroad. */
export function forecasts(cat, lat, lon) {
  const uk = onUk(lat, lon), out = [];
  for (const id of [...ENS_ORDER, ...(cat?.ensembles || []).map((e) => e.id).filter((x) => !ENS_ORDER.includes(x))]) {
    const e = cat?.ensembles?.find((x) => x.id === id);
    if (!e?.runs?.length || !ENS_INFO[id]) continue;
    out.push({ id, src: id, kind: 'ens', name: ENS_INFO[id].name, short: ENS_INFO[id].short, members: e.members, days: Math.round(Math.max(...e.runs.map((r) => Math.max(0, ...r.steps))) / 24), has: (f) => !!ensLayers(e, f) });
  }
  const models = (cat?.models || []).filter((m) => m.runs?.length && !NOT_A_LINE.has(m.id) && !UK_OF[m.id]), at = (id) => { const i = MODEL_ORDER.indexOf(id); return i < 0 ? 99 : i; };
  for (const m of models.sort((a, b) => at(a.id) - at(b.id))) {
    const far = EUROPE_OF[m.id] && !uk ? cat.models.find((x) => x.id === EUROPE_OF[m.id] && x.runs?.length) : null;
    if (!uk && !far && gridOfModel(m.id) === 'uk') continue;
    const at_ = far || m;
    out.push({ id: m.id, src: at_.id, kind: 'model', name: plain(m.label), short: SHORT[m.id] || plain(m.label), km: at_.res_km, has: (f) => modelLayers(at_, f).length > 0 });
  }
  return out;
}
