/**
 * The countries of Europe, North Africa and the seas round them for the outlook graphics (public/geo/europe-countries.json).
 *
 * From Natural Earth 1:10m (the world-atlas package the site has already), which keeps the borders two countries share as one line, so
 * that they still meet after they have been simplified: to about 700 m inside the storm model's map, much more outside it. Land that lies
 * wholly outside is left out, and so are islands too small to see.
 *
 *   node tools/studio/europe_countries.mjs
 *
 * { box, scale, arcs: [[x, y, dx, dy, …] in steps of `scale` degrees], countries: [{ name, polys: [[ring, …holes]] }] }, a ring being the
 * numbers of its lines, end to end (n: line n; ~n: line n backwards), as in TopoJSON.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const topo = createRequire(path.join(ROOT, 'package.json'))('world-atlas/countries-10m.json');
const BOX = { w: -34, s: 13, e: 66, n: 73.5 }, FINE = 0.0065, COARSE = 0.35, SMALL_KM2 = 6, SCALE = 1e-3;
/* plain names, and the small separate pieces of a country put with it */
const NAME = { 'Bosnia and Herz.': 'Bosnia and Herzegovina', Macedonia: 'North Macedonia', 'W. Sahara': 'Western Sahara', 'Faeroe Is.': 'Faroe Islands', 'N. Cyprus': 'Cyprus',
  'Cyprus U.N. Buffer Zone': 'Cyprus', Dhekelia: 'Cyprus', Akrotiri: 'Cyprus', 'Åland': 'Finland', 'Cabo Verde': 'Cape Verde', Vatican: null, Baikonur: 'Kazakhstan' };
/* Crimea is Ukraine's; the source draws the borders as they are held */
const homeOf = (name, outer) => (name === 'Russia' && outer.every(([x, y]) => x > 32 && x < 37 && y > 44 && y < 46.5) ? 'Ukraine' : name);

const { scale: [kx, ky], translate: [tx, ty] } = topo.transform;
/* The source has no cut at the date line: Russia's coast goes from 180 straight on at -180, which on a flat map would be a band across all of
   it. Here it goes on past 180 (the Americas are not used). */
const east = (x) => (x < -100 ? x + 360 : x);
const lines = topo.arcs.map((a) => { let x = 0, y = 0; return a.map(([dx, dy]) => { x += dx; y += dy; return [east(x * kx + tx), y * ky + ty]; }); });
const inBox = ([x, y], m = 0) => x >= BOX.w - m && x <= BOX.e + m && y >= BOX.s - m && y <= BOX.n + m;

/* Douglas and Peucker, distances as they are on the ground (longitudes shrink towards the pole) */
function simplify(p, eps) {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length), stack = [[0, p.length - 1]];
  keep[0] = 1; keep[p.length - 1] = 1;
  while (stack.length) {
    const [a, b] = stack.pop(), [ax, ay] = p[a], [bx, by] = p[b], c = Math.cos((ay * Math.PI) / 180), dx = (bx - ax) * c, dy = by - ay, l2 = dx * dx + dy * dy;
    let far = 0, at = -1;
    for (let i = a + 1; i < b; i += 1) {
      const x = (p[i][0] - ax) * c, y = p[i][1] - ay, t = l2 ? Math.max(0, Math.min(1, (x * dx + y * dy) / l2)) : 0, d = Math.hypot(x - t * dx, y - t * dy);
      if (d > far) { far = d; at = i; }
    }
    if (at > 0 && far > eps) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
const lineOf = (n) => (n >= 0 ? lines[n] : [...lines[~n]].reverse());
const ringOf = (r) => r.flatMap((n, i) => (i ? lineOf(n).slice(1) : lineOf(n)));
const km2 = (ring) => { let s = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) s += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]) * Math.cos((ring[i][1] * Math.PI) / 180); return Math.abs(s / 2) * 111.2 ** 2; };

const used = new Map(), arcs = [], put = (n) => {
  const k = n >= 0 ? n : ~n;
  if (!used.has(k)) {
    const l = lines[k], near = l.some((q) => inBox(q, 1.5));
    used.set(k, arcs.length);
    const s = simplify(l, near ? FINE : COARSE).map(([x, y]) => [Math.round(x / SCALE), Math.round(y / SCALE)]), out = [s[0][0], s[0][1]];
    for (let i = 1; i < s.length; i += 1) out.push(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]);
    arcs.push(out);
  }
  return n >= 0 ? used.get(k) : ~used.get(k);
};
const byName = new Map();
for (const g of topo.objects.countries.geometries) {
  const raw = g.properties?.name, known = raw in NAME ? NAME[raw] : raw;
  if (!known) continue;
  for (const poly of g.type === 'Polygon' ? [g.arcs] : g.arcs || []) {
    const outer = ringOf(poly[0]);
    if (!outer.some((q) => inBox(q)) || km2(outer) < SMALL_KM2) continue;
    const name = homeOf(known, outer);
    const rings = poly.filter((r, i) => !i || km2(ringOf(r)) >= SMALL_KM2).map((r) => r.map(put));
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(rings);
  }
}
const countries = [...byName].map(([name, polys]) => ({ name, polys })).sort((a, b) => (a.name < b.name ? -1 : 1));
const out = path.join(ROOT, 'public', 'geo', 'europe-countries.json');
fs.writeFileSync(out, `{"from":"Natural Earth 1:10m","box":${JSON.stringify(BOX)},"scale":${SCALE},"arcs":[\n${arcs.map((a) => JSON.stringify(a)).join(',\n')}\n],"countries":[\n${countries.map((c) => JSON.stringify(c)).join(',\n')}\n]}\n`);
console.log(countries.length, 'countries', arcs.length, 'lines', arcs.reduce((s, a) => s + a.length / 2, 0), 'points', Math.round(fs.statSync(out).size / 1024), 'KB');
