/** A road by its number: an answer that ran out of time is none, Great Britain's road before Ireland's, one line without its other carriageway, a ring kept whole. */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { answered, createRoads, questions, roadLine } from './roads.js';

const top = fs.mkdtempSync(path.join(os.tmpdir(), 'mwuk-roads-'));
after(() => fs.rmSync(top, { recursive: true, force: true }));
let n = 0;
const folder = () => { n += 1; const d = path.join(top, String(n)); fs.mkdirSync(d); return d; };

/* pieces of road along a line of longitude, each carriageway its own way (the other 40 m beside it, running back) */
const DEG = 1 / 111.2;                                          // a kilometre of latitude
const north = (lon, lat, len, { pieces = 4, oneway = true } = {}) => Array.from({ length: pieces }, (_, p) => ({
  oneway, pts: Array.from({ length: 11 }, (_, i) => [lon, lat + (p + i / 10) * (len / pieces) * DEG]) }));
const back = (ways) => ways.map((w) => ({ oneway: true, pts: [...w.pts].reverse().map(([x, y]) => [x + 0.0006, y]) })).reverse();
const osm = (ways, more = {}) => ({ version: 0.6, osm3s: { timestamp_osm_base: new Date().toISOString() }, ...more,
  elements: ways.map((w, id) => ({ type: 'way', id, tags: { highway: w.oneway ? 'motorway' : 'trunk' }, geometry: w.pts.map(([lon, lat]) => ({ lon, lat })) })) });
const timedOut = () => ({ version: 0.6, osm3s: { timestamp_osm_base: new Date().toISOString() }, elements: [], remark: 'runtime error: Query timed out in "query" at line 1 after 91 seconds.' });
/* OpenStreetMap's servers, answering from a list; what each was asked is kept */
const servers = (...answers) => {
  const asked = [];
  return { asked, get: async (host, { body }) => { asked.push([host, decodeURIComponent(body.slice(5))]); const a = answers[Math.min(asked.length, answers.length) - 1]; return a instanceof Error ? Promise.reject(a) : { ok: true, json: async () => a }; } };
};

test('an answer that ran out of time is not "no such road": the next one is asked, and nothing of it is kept', async () => {
  const dir = folder(), m6 = north(-2.5, 52.5, 80);
  const s = servers(timedOut(), osm([...m6, ...back(m6)]));
  const got = await createRoads({ dir, get: s.get }).road('M6');
  assert.equal(s.asked.length, 2);
  assert.match(s.asked[0][1], /"ref"~"\(\^\|;\) \*M6 \*\(;\|\$\)"/);
  assert.match(s.asked[1][1], /"ref"="M6"/);                     // the quicker question
  assert.ok(Math.abs(got.km - 80) <= 1, `${got.km} km`);
  /* and from then on it is kept */
  assert.deepEqual(await createRoads({ dir, get: servers(new Error('should not be asked')).get }).road('M6'), got);
});

test('when every server runs out of time the visitor is told so, and the road is there the next time', async () => {
  const dir = folder(), s = servers(timedOut());
  await assert.rejects(createRoads({ dir, get: s.get }).road('M5'), /busy \(it ran out of time\)/);
  assert.equal(s.asked.length, 4);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.ok((await createRoads({ dir, get: servers(osm(north(-2.6, 51, 60))).get }).road('M5')).km >= 59);
});

test('an empty answer kept on 16 November is not believed any more', async () => {
  const dir = folder();
  fs.writeFileSync(path.join(dir, 'M40.osm.json'), JSON.stringify(timedOut()));
  const s = servers(osm(north(-1.2, 51.6, 50)));
  assert.ok((await createRoads({ dir, get: s.get }).road('M40')).km >= 49);
  assert.equal(s.asked.length, 1);
});

test('a road nobody knows is none, and one kept is asked for again by the date of its map, not of the file', async () => {
  const dir = folder();
  assert.equal(await createRoads({ dir, get: servers(osm([])).get }).road('A9999'), null);
  const old = osm(north(-3, 56, 30), { osm3s: { timestamp_osm_base: new Date(Date.now() - 100 * 86400e3).toISOString() } });
  fs.writeFileSync(path.join(dir, 'A9.osm.json'), JSON.stringify(old));
  const s = servers(osm(north(-3, 56, 40)));
  assert.ok((await createRoads({ dir, get: s.get }).road('A9')).km >= 39);
  assert.equal(s.asked.length, 1);
});

test('a line kept for more than 90 days still serves while OpenStreetMap cannot be asked', async () => {
  const dir = folder(), kept = { ref: 'A1', km: 5, points: [[-1, 53], [-1, 53.01]] }, f = path.join(dir, 'A1.v3.json');
  fs.writeFileSync(f, JSON.stringify(kept));
  const long = new Date(Date.now() - 100 * 86400e3);
  fs.utimesSync(f, long, long);
  assert.deepEqual(await createRoads({ dir, get: servers(new Error('away')).get }).road('A1'), kept);
});

test('of a number both have, Great Britain\'s road is meant; one that only Ireland has is Ireland\'s', () => {
  const scotland = north(-4, 55.8, 20), cork = north(-8.3, 52, 90);
  const m8 = roadLine([...cork, ...scotland]);
  assert.ok(m8.points.every(([x]) => x > -5) && m8.km <= 21, JSON.stringify(m8).slice(0, 80));
  assert.ok(roadLine(cork).km >= 89);
  /* Kintyre, Islay and Cornwall lie as far west as Ireland's east coast */
  for (const [x, y] of [[-5.61, 55.42], [-6.2, 55.7], [-5.69, 50.1]]) assert.ok(roadLine([...cork, ...north(x, y, 5)]).km <= 6, `${x}, ${y}`);
  /* and Northern Ireland's are Ireland's */
  for (const [x, y] of [[-5.45, 54.4], [-6.1, 55.2], [-7.3, 55]]) assert.ok(roadLine([...north(-3, 53, 5), ...north(x, y, 30)]).km <= 6, `${x}, ${y}`);
});

test('one line: the other carriageway left out, a short gap bridged, from the south', () => {
  const south = north(-2, 52, 40), further = north(-2, 52 + 42 * DEG, 40);
  const line = roadLine([...back(further), ...further, ...back(south), ...south]);
  assert.ok(Math.abs(line.km - 82) <= 1, `${line.km} km`);
  assert.ok(line.points[0][1] < 52.01 && line.points[line.points.length - 1][1] > 52.7);
  const steps = line.points.slice(1).map((p, i) => p[1] - line.points[i][1]);
  assert.ok(steps.every((d) => d > 0), 'it never turns back');
});

test('a ring is kept whole, a road up one carriageway and back is not doubled', () => {
  const around = (r) => Array.from({ length: 73 }, (_, i) => [-2.25 + (r / Math.cos((53.5 * Math.PI) / 180)) * DEG * Math.sin((i * 5 * Math.PI) / 180), 53.5 + r * DEG * Math.cos((i * 5 * Math.PI) / 180)]);
  const ring = around(9), other = around(9.04).reverse();
  const cut = (pts) => [0, 24, 48].map((a) => ({ oneway: true, pts: pts.slice(a, a + 25) }));
  const m60 = roadLine([...cut(ring), ...cut(other)]);
  assert.ok(Math.abs(m60.km - 2 * Math.PI * 9) <= 1.5, `${m60.km} km`);
  /* a dual carriageway whose ends meet (a turning place): up and back is one road */
  const up = north(-3, 54, 30), down = back(up), a = up[0].pts[0], b = up[up.length - 1].pts[10];
  const joined = [...up, { oneway: true, pts: [b, down[0].pts[0]] }, ...down, { oneway: true, pts: [down[down.length - 1].pts[10], a] }];
  assert.ok(Math.abs(roadLine(joined).km - 30) <= 1, `${roadLine(joined).km} km`);
});

test('a road shorter than a kilometre is one', () => {
  assert.deepEqual(roadLine([{ oneway: false, pts: [[-1, 52], [-1, 52.004]] }]).points, [[-1, 52]]);
});

test('what is asked, and what counts as an answer', () => {
  assert.match(questions('A1(M)')[0], /A1\\\\\(M\\\\\)/);            // the brackets are the number's, not the search's
  assert.match(questions('A1(M)')[1], /"ref"="A1\(M\)"/);
  assert.throws(() => answered(null));
  assert.throws(() => answered({ elements: [{}], remark: 'runtime error: Query run out of memory' }));
  assert.deepEqual(answered({ elements: [] }), { elements: [] });
});
