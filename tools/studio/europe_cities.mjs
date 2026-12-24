/**
 * The towns and cities the European outlook graphics can name: europe_cities.txt -> public/geo/europe-cities.json.
 *
 * The list is kept by hand, one country a line: "Country: *Capital lat lon people; Town lat lon people; …", people in thousands with the
 * suburbs, about. Each place is checked against the country it is written under (a harbour town may lie up to 4 km off the simplified
 * coast), and against names given twice and places closer together than two labels could ever be. Six lines are known and right:
 * Crimea's two towns and Western Sahara's two (the source draws them under another land), the two towns called Brest, and Aqaba beside
 * Eilat.
 *
 *   node tools/studio/europe_cities.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(HERE, '..', '..'), req = createRequire(path.join(ROOT, 'package.json'));
const { feature } = req('topojson-client'), { geoContains, geoDistance } = req('d3-geo');
const topo = req('world-atlas/countries-10m.json'), LANDS = feature(topo, topo.objects.countries).features;
/* Natural Earth's short names, as they are written here */
const NAME = { 'Bosnia and Herz.': 'Bosnia and Herzegovina', Macedonia: 'North Macedonia', 'W. Sahara': 'Western Sahara', 'Faeroe Is.': 'Faroe Islands', 'N. Cyprus': 'Cyprus', 'Cyprus U.N. Buffer Zone': 'Cyprus', 'Cabo Verde': 'Cape Verde' };

const rows = [];
let wrong = 0;
const say = (...a) => { wrong += 1; console.log(...a); };
for (const line of fs.readFileSync(path.join(HERE, 'europe_cities.txt'), 'utf8').split(/\r?\n/).filter(Boolean)) {
  const [country, rest] = line.split(': '), lands = LANDS.filter((f) => (NAME[f.properties.name] || f.properties.name) === country);
  if (!lands.length) say('no such country:', country);
  for (const c of rest.split('; ')) {
    const m = /^(\*?)(.+?) (-?[\d.]+) (-?[\d.]+) (\d+)$/.exec(c);
    if (!m) { say('not read:', c); continue; }
    const p = [+m[4], +m[3]];
    if (!lands.some((f) => geoContains(f, p))) {
      let d = 9;
      const go = (q) => { if (typeof q[0] === 'number') d = Math.min(d, geoDistance(q, p)); else q.forEach(go); };
      lands.forEach((f) => go(f.geometry.coordinates));
      const km = Math.round(d * 6371);
      if (km > 4) say('not in', country, m[2], p.join(','), `${km} km off`);
    }
    rows.push([m[2], p[0], p[1], +m[5], m[1] ? 1 : 0]);
  }
}
/* the first to be labelled first: by size, a capital counting three times */
rows.sort((a, b) => b[3] * (b[4] ? 3 : 1) - a[3] * (a[4] ? 3 : 1));
const seen = new Set();
for (const r of rows) { if (seen.has(r[0])) say('given twice:', r[0]); seen.add(r[0]); }
for (let i = 0; i < rows.length; i += 1) {
  for (let j = i + 1; j < rows.length; j += 1) if (Math.hypot(rows[i][1] - rows[j][1], rows[i][2] - rows[j][2]) < 0.12) say('very close together:', rows[i][0], rows[j][0]);
}
const out = path.join(ROOT, 'public', 'geo', 'europe-cities.json');
fs.writeFileSync(out, `{"of":"name, longitude, latitude, people in thousands (about, with the suburbs), 1 for a capital; the first to be labelled first","rows":[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]}\n`);
console.log(rows.length, 'places,', Math.round(fs.statSync(out).size / 1024), 'KB,', wrong, 'to look at');
