/* Every town, village and district of 500 people and more outside the UK and Ireland (data/geo/places-world.json.gz, made by
   data/geo/build_world.py from GeoNames, CC BY 4.0), for the Location page (25 Dec 2026, the user: "make it so you can search
   any location in the world"): searched by the first letters of any of their names, and asked which is nearest a point, for its
   name, its country and its clock.

   231,000 places are read once, a few thousand at a time so that nobody waits for it, and their names kept in small lists by
   their first two letters. Until then a search answers with the UK and Ireland alone.

   An island, a country or a region ("Majorca", "Cyprus", "the Algarve") is answered with its larger towns, and a mountain, a lake,
   a park or an airport with itself (data/geo/areas-world.json.gz, made by data/geo/build_areas.py). */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { matchScore, norm, KIND, osa } from './placeNames.js';

const GEO = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data', 'geo');
const FILE = path.join(GEO, 'places-world.json.gz'), AREAS = path.join(GEO, 'areas-world.json.gz'), HOME = path.join(GEO, 'places-uk-ie.json');
const COUNTRY = new Intl.DisplayNames(['en-GB'], { type: 'region' });
/** A country's English name from its two letters. */
export const countryOf = (cc) => { try { return COUNTRY.of(cc) || cc; } catch { return cc; } };

const OWN = 0, OTHER = 1, WORD = 2;                           // a place's name, one of its other names, a later word of its name
let DATA = null;                                             // { rows, regions, zones, byName, cells, big } once read
let reading = null;
const pause = () => new Promise((ok) => { setImmediate(ok); });
const cellKey = (lat, lon) => (Math.floor(lat) + 90) * 360 + ((Math.floor(lon) + 180) % 360);
/** Reads the places: once, and at any time. */
export function readPlaces(file = FILE) {
  reading ??= (async () => {
    const lines = (await promisify(zlib.gunzip)(await fs.promises.readFile(file))).toString('utf8').split('\n');
    const { regions, zones } = JSON.parse(lines[0]);
    const rows = [], byName = new Map(), cells = new Map(), big = [];
    const keep = (name, id, how) => {
      const key = name.slice(0, 2);
      let list = byName.get(key);
      if (!list) byName.set(key, list = { names: [], ids: [], how: [] });
      list.names.push(name); list.ids.push(id); list.how.push(how);
    };
    for (const line of lines.slice(1)) {
      await pause();
      for (const row of JSON.parse(line)) {
        const id = rows.push(row) - 1, [name, lat, lon, , , pop, , , others] = row, seen = new Set();
        for (const x of [name, ...(others || [])]) {
          const n = norm(x);
          if (n.length < 2 || seen.has(n)) continue;
          seen.add(n);
          keep(n, id, x === name ? OWN : OTHER);
          if (x !== name) continue;
          if (pop >= 50000) big.push([n, id]);
          /* "angeles" for Los Angeles: the later words of a name, for places of some size */
          if (pop >= 5000 && n.includes(' ')) for (const w of n.split(' ').slice(1)) if (w.length >= 3 && !seen.has(w)) keep(w, id, WORD);
        }
        const k = cellKey(lat, lon), at = cells.get(k);
        if (at) at.push(id); else cells.set(k, [id]);
      }
    }
    DATA = { rows, regions, zones, byName, cells, big, areas: await readAreas(rows.length).catch(() => null) };
    return DATA;
  })().catch((e) => { reading = null; throw e; });
  return reading;
}
export const placesReady = () => !!DATA;
/* the islands, countries, regions and landmarks, and what the UK's and Ireland's towns are called in other languages:
   { home (those towns), byName: first two letters -> [[name, as written, what it is], …] }, what being { area }, { sight } or { town } */
async function readAreas(count) {
  const [a, home] = [JSON.parse((await promisify(zlib.gunzip)(await fs.promises.readFile(AREAS))).toString('utf8')), JSON.parse(await fs.promises.readFile(HOME, 'utf8')).rows];
  if (a.count !== count || a.home !== home.length) return null;                               // made for another list of towns
  const byName = new Map(), high = new Map();
  const keep = (names, what) => {
    for (const x of names) { const n = norm(x), k = n.slice(0, 2); if (!byName.has(k)) byName.set(k, []); byName.get(k).push([n, x, what]); }
  };
  await pause();
  for (const x of a.areas) keep(x[0], { area: x });
  await pause();
  for (const x of a.sights) {
    keep(x[0], { sight: x });
    if (x[5] == null) continue;
    const k = cellKey(x[2], x[3]);
    if (high.has(k)) high.get(k).push(x); else high.set(k, [x]);
  }
  for (const x of a.towns || []) keep(x[0], { town: x[1] });
  return { home, byName, high };
}

const RAD = Math.PI / 180;
const kmTo = (lat, lon, r) => {                              // r: a place's row
  const dLat = (r[1] - lat) * RAD, dLon = (r[2] - lon) * RAD;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(lat * RAD) * Math.cos(r[1] * RAD) * Math.sin(dLon / 2) ** 2)));
};
const kindAt = (id) => { const [, , , , , pop, , , , part] = DATA.rows[id]; return part ? 'suburb' : pop >= 100000 ? 'city' : pop >= 5000 ? 'town' : 'village'; };
const place = (id) => {
  const [name, lat, lon, cc, region, pop, zone, metres] = DATA.rows[id];
  const area = DATA.regions[region] || '';
  return { name, lat, lon, cc, pop, zone: DATA.zones[zone] || null, metres, kind: kindAt(id),
    region: [area && norm(area) !== norm(name) ? area : null, countryOf(cc)].filter(Boolean).join(', ') };
};
/* "paris texas", "valencia, spain": what follows the name says where it is */
const isIn = (id, where) => {
  const [, , , cc, region] = DATA.rows[id];
  return cc.toLowerCase() === where || norm(countryOf(cc)).startsWith(where) || norm(DATA.regions[region] || '').startsWith(where)
    || (cc === 'US' && ['usa', 'america'].includes(where));
};
function find(q, where = null) {
  const list = DATA.byName.get(q.slice(0, 2)), best = new Map();
  if (!list) return best;
  for (let i = 0; i < list.names.length; i++) {
    const n = list.names[i];
    if (!n.startsWith(q)) continue;
    const id = list.ids[i];
    if (where && !isIn(id, where)) continue;
    /* "par" is Paris before Belém, whose state is Pará, and "venice" Venice before Dayton, once called so: another name says less */
    const m = list.how[i] === WORD ? (n === q ? 70 : 62) : matchScore(q, n) - (list.how[i] === OTHER ? (n === q ? 15 : 25) : 0);
    if (m > (best.get(id) || 0)) best.set(id, m);
  }
  return best;
}
/* The towns of the islands, countries and regions that go by a name, and the landmarks: [{ name, region, … , score }] */
const TOWNS = 5, AREA_LESS = 8, SIGHT_BASE = 14;             // how many towns of one; what its name counts less than a town's own; a landmark's own worth
/* how much of an area's name has to be typed before its towns are offered: "yorks" may be Yorkshire, "york" is York */
const ENOUGH = 0.55;
function around(q) {
  const list = DATA.areas?.byName.get(q.slice(0, 2)) || [], out = [], met = new Set();
  const hits = list.map((e) => [e, matchScore(q, e[0])]).filter(([e, m]) => m >= 74 && e[0].startsWith(q) && (e[0] === q || q.length >= 4)).sort((a, b) => b[1] - a[1]);
  for (const [[n, as, what], m] of hits) {
    if (met.has(what) || (!what.sight && q.length < ENOUGH * n.length)) continue;      // it goes by more than one name that fits
    met.add(what);
    const { area, sight, town } = what, own = (names) => (norm(names[0]).startsWith(q) ? names[0] : null);      // its main name where that fits too: "eiffel" is the Eiffel Tower, not the Eiffelturm
    if (town !== undefined) {                                // "Londres"
      out.push({ ...townOf(-1 - town), region: DATA.areas.home[town][6] || countryOf(DATA.areas.home[town][5]), score: townOf(-1 - town).score + m - (n === q ? 15 : 25) });
      continue;
    }
    if (sight) {
      const [names, kind, lat, lon, cc, metres, zone, known] = sight;
      out.push({ name: own(names) || (as.length > 3 ? as : names[0]), region: cc ? countryOf(cc) : '', kind, cc, lat, lon, pop: 0, zone: DATA.zones[zone] || null, metres, score: m + SIGHT_BASE + Math.log10(known + 1) * 20 });
      continue;
    }
    const [names, cc, ids, known] = area, towns = ids.map(townOf), less = AREA_LESS - 6 * Math.log10(known + 1);     // Bali the island before a Bali in India
    if (towns.some((t) => norm(t.name) === n)) continue;      // "Barcelona" the province: the town says it all
    /* in the list's own order: the capital first, then by size, the first of them worth as much as the largest */
    let s = Math.max(...towns.map((t) => t.score)) + 0.5;
    towns.slice(0, n === q ? TOWNS : 2).forEach((t, i) => {
      s = i ? Math.min(s - 0.5, t.score) : s;
      out.push({ ...t, region: norm(countryOf(cc)) === n ? countryOf(cc) : `${own(names) || as}, ${countryOf(t.cc)}`, score: s + m - less });
    });
  }
  return out;
}
const townOf = (id) => {
  if (id >= 0) return { ...place(id), score: scoreOf(id, 0) };
  const [name, lat, lon, kind, pop, cc] = DATA.areas.home[-1 - id];
  return { name, lat, lon, cc, pop, kind, zone: null, metres: null, score: (KIND[kind] ?? 2) + Math.log10((pop || 0) + 1) * 6 + NEAR_WORTH };
};
/* a letter or two wrong ("barcelna"): against the places of 50,000 and more */
function near(q) {
  const best = new Map(), far = q.length >= 7 ? 2 : 1;
  if (q.length < 5) return best;
  for (const [n, id] of DATA.big) {
    if (n[0] !== q[0] && (n[0] !== q[1] || n[1] !== q[0])) continue;                    // the first letter, or the first two the other way round
    const d = osa(q, n.slice(0, q.length));
    if (d <= far) best.set(id, 34 - d * 8);
  }
  return best;
}
/* names many still go by that the list leaves out as former ones */
const FORMER = { bombay: 'mumbai', madras: 'chennai', calcutta: 'kolkata', peking: 'beijing', saigon: 'ho chi minh city', rangoon: 'yangon', leningrad: 'st petersburg', constantinople: 'istanbul',
  salonica: 'thessaloniki', tangiers: 'tangier', marseilles: 'marseille', lyons: 'lyon', cracow: 'krakow', canton: 'guangzhou' };
/* Valencia in Spain before the larger one in Venezuela: the nearer half of the way to anywhere counts for something */
const NEAR_KM = 4000, NEAR_WORTH = 8;
const scoreOf = (id, m) => m + KIND[kindAt(id)] + Math.log10(DATA.rows[id][5] + 1) * 6 + (kmTo(54, -2, DATA.rows[id]) < NEAR_KM ? NEAR_WORTH : 0);
/** The places outside the UK and Ireland whose name begins with what was typed, best first: [{ name, region, kind, cc, lat, lon, pop,
    zone, metres, score }], scored as placeSearch.js scores its own. Empty until the places are read. */
export function searchWorld(raw, limit = 12) {
  if (!DATA) { readPlaces().catch(() => {}); return []; }
  const [head, ...rest] = String(raw).split(','), tail = norm(rest.join(' ')), typed = norm(head).replace(/^the (?=.{3})/, ''), q = FORMER[typed] || typed;
  if (q.length < 2) return [];
  const more = tail ? [] : around(q);
  let best = find(q, tail || null);
  const words = q.split(' ');
  if (!tail) {                                               // the end of it may be where: "springfield illinois"
    for (let k = words.length - 1; k >= 1 && !best.size && !more.length; k--) best = find(words.slice(0, k).join(' '), words.slice(k).join(' '));
  }
  /* "oia santorini", "oia, santorini": where it is by the name of an island or a region, so the one nearest its towns; or by a name
     this list does not have, so every place called that */
  const split = tail ? [[q, tail]] : words.slice(1).map((_, i) => [words.slice(0, words.length - 1 - i).join(' '), words.slice(words.length - 1 - i).join(' ')]);
  for (const [what, where] of split) {
    if (best.size || more.length) break;
    best = find(what);
    const spots = best.size ? around(where) : [];
    if (spots.length) for (const [id, m] of best) if (spots.some((p) => kmTo(p.lat, p.lon, DATA.rows[id]) < 120)) best.set(id, m + 60);
  }
  if (!best.size && !more.length) best = near(q);
  const out = [], all = [...best].map(([id, m]) => ({ id, score: scoreOf(id, m) })).sort((a, b) => b.score - a.score).slice(0, limit * 4).map(({ id, score }) => ({ ...place(id), score }));
  for (const p of [...all, ...more].sort((a, b) => b.score - a.score)) {
    if (out.some((o) => norm(o.name) === norm(p.name) && kmTo(o.lat, o.lon, [0, p.lat, p.lon]) < 8)) continue;                                      // found by both ways
    /* "Paris 15 Vaugirard" once Paris is there: whoever wants a part of it types on */
    if (out.some((o) => q.length <= norm(o.name).length && norm(p.name).startsWith(`${norm(o.name)} `) && kmTo(o.lat, o.lon, [0, p.lat, p.lon]) < 25)) continue;
    out.push(p);
    if (out.length >= limit) break;
  }
  return out;
}

/** The landmark a point is on (a summit, an airport), for its own height: { kind, metres }, or null. */
export function sightAt(lat, lon) {
  let best = null, km = 1.5;
  for (const x of DATA?.areas?.high.get(cellKey(lat, lon)) || []) {
    const d = kmTo(lat, lon, [0, x[2], x[3]]);
    if (d < km) { km = d; best = x; }
  }
  return best && { kind: best[1], metres: best[5] };
}

/** The place nearest a point ({ name, region, cc, zone, metres, km, … }), however far; null until the places are read. */
export function nearestPlace(lat, lon) {
  if (!DATA) return null;
  let best = -1, km = Infinity;
  const wide = Math.max(0.05, Math.cos(lat * RAD));
  for (let r = 0; r <= 90; r++) {
    if (km < (r - 1) * 111.2 * wide) break;                  // nothing in this ring can be nearer
    for (let a = -r; a <= r; a++) {
      const row = Math.floor(lat) + a;
      if (row < -90 || row > 89) continue;
      for (let b = -r; b <= r; b += Math.abs(a) === r ? 1 : 2 * r || 1) {
        for (const id of DATA.cells.get(cellKey(row, (((Math.floor(lon) + b + 180) % 360) + 360) % 360 - 180)) || []) {
          const d = kmTo(lat, lon, DATA.rows[id]);
          if (d < km) { km = d; best = id; }
        }
      }
    }
  }
  return best < 0 ? null : { ...place(best), km };
}
