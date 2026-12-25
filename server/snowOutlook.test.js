/* The snow outlooks the site makes by itself (server/snowOutlook.js), on made-up runs of MWUK FROST in the files the engine leaves
   (tools/tcm-frost/frost/output.py).   node --test server/snowOutlook.test.js */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'snow-outlook-'));
process.env.FROST_DATA = tmp;
const { GRIDS, PARTS, cellOf } = await import('./tcmFrost.js');
const { LEVELS, createSnowOutlook, hoursBefore, levelOf, mountSnowOutlook, periodsOf } = await import('./snowOutlook.js');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const HOUR = 3600e3, CHRISTMAS = '2026-12-25';
const start = (tag) => Date.UTC(+tag.slice(0, 4), +tag.slice(4, 6) - 1, +tag.slice(6, 8), +tag.slice(9, 11));
const head = (o) => { const j = Buffer.from(JSON.stringify(o)), n = Buffer.alloc(4); n.writeUInt32LE(j.length); return Buffer.concat([n, j]); };
const at = (iso) => new Date(iso);
const SERIES = ['snow_chance'], DAY_VARS = ['cm', 'p0', 'p1', 'p5', 'p10', 'risk', 'lying', 'usual'];
/* the cells within r km of a place on a region's map */
function cellsAt(region, { lat, lon, r }) {
  const { nx, ny, dx } = GRIDS[region], [c, w] = cellOf(region, lat, lon), q = (r * 1000) / dx, out = [];
  for (let j = Math.max(0, Math.ceil(w - q)); j <= Math.min(ny - 1, w + q); j += 1) for (let i = Math.max(0, Math.ceil(c - q)); i <= Math.min(nx - 1, c + q); i += 1) if (Math.hypot(i - c, j - w) <= q) out.push(j * nx + i);
  return out;
}
/** A run as the engine leaves it. spots: [{ lat, lon, r (km), from, to (its snow, ISO), fall (%), cm (by the end of it), day: { p0 … usual }, risk, drift, ice, agree, before: what
    `snow_risk` and `new_chance` say at its end }], nothing anywhere else. Every byte stands for itself (lo 0, hi 254), the depths in tenths of a centimetre. */
function put(region, tag, spots = [], { made = 5, last = 48 } = {}) {
  const dir = path.join(PARTS[region].dir, tag), grid = GRIDS[region], n = grid.nx * grid.ny, t0 = start(tag), leads = Array.from({ length: last / 3 }, (_, i) => 3 * (i + 1));
  const days = [...new Set(leads.map((L) => new Date(t0 + (L - 1.5) * HOUR).toISOString().slice(0, 10)))], where = spots.map((s) => cellsAt(region, s));
  const share = (s, L) => { const a = Date.parse(s.from), b = Date.parse(s.to); return Math.max(0, Math.min(1, (t0 + L * HOUR - a) / (b - a))); };   // of its snow, down by then
  const falls = (s, L) => share(s, L) > share(s, L - 3);
  const layer = { snow_chance: (s, L) => (falls(s, L) ? s.fall : 0), snow_expected: (s, L) => 10 * s.cm * share(s, L), drift: (s, L) => (falls(s, L) ? s.drift || 0 : 0), ice_chance: (s, L) => (falls(s, L) ? s.ice || 0 : 0),
    snow_risk: (s, L) => (share(s, L) > 0 ? s.risk || 0 : 0), new_chance: (s, L) => (share(s, L) > 0 ? s.day.p1 || 0 : 0), agree: (s) => s.agree ?? 70 };
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [v, f] of Object.entries(layer)) {
    fs.mkdirSync(path.join(dir, v), { recursive: true });
    for (const L of leads) {
      const b = Buffer.alloc(n);
      spots.forEach((s, k) => { const x = Math.round(f(s, L)); if (x) for (const c of where[k]) b[c] = x; });
      fs.writeFileSync(path.join(dir, v, `${L}.bin`), zlib.gzipSync(Buffer.concat([head({ nx: grid.nx, ny: grid.ny, lo: 0, hi: v === 'snow_expected' ? 25.4 : 254, scale: 'linear' }), b]), { level: 1 }));
    }
  }
  /* the days' own chances, for the cells that have any */
  const of = new Map(); where.forEach((cells, k) => cells.forEach((c) => of.set(c, spots[k])));
  if (!of.size) of.set(0, { day: {}, from: 0, to: 1 });
  const idx = [...of.keys()].sort((a, b) => a - b), u = Buffer.from(new Uint32Array(idx).buffer), zip = zlib.deflateSync(u), blocks = [];
  for (let a = 0; a < idx.length; a += 4096) {
    const own = idx.slice(a, a + 4096), out = [];
    for (let q = 0; q < SERIES.length * leads.length; q += 1) for (let i = 0; i < own.length; i += 1) out.push(0);
    for (const v of DAY_VARS) for (const d of days) for (const c of own) { const s = of.get(c), here = s.from && s.from.slice(0, 10) <= d && new Date(Date.parse(s.to) - 1).toISOString().slice(0, 10) >= d; out.push(v === 'usual' ? s.day.usual ?? 5 : here ? s.day[v] || 0 : 0); }
    blocks.push(zlib.deflateSync(Buffer.from(out)));
  }
  let o = 0;
  const enc = Object.fromEntries(['snow_chance', 'snow_24h', 'snow_lying'].map((v) => [v, { lo: 0, hi: 254 }]));
  const h = head({ cells: idx.length, block: 4096, idx_bytes: zip.length, blocks: blocks.map((b) => { const p = [o, b.length]; o += b.length; return p; }), leads, valid: leads.map((L) => new Date(t0 + L * HOUR).toISOString()), series: SERIES, days, day_vars: DAY_VARS, enc, grid });
  fs.writeFileSync(path.join(dir, '_place.bin'), Buffer.concat([Buffer.from('FRP2'), h, zip, ...blocks]));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ engine: 'mwuk-frost-2.0.0', run: new Date(t0).toISOString(), created: new Date(t0 + made * HOUR).toISOString(), leads, days, members: 200, sources: [], grid, fields: { snow_chance: leads } }));
}
let books = 0;
/** The runs of a region, and nothing else there; the outlook that reads them, in a folder of its own. */
function world(region, runs) {
  fs.rmSync(PARTS[region].dir, { recursive: true, force: true });
  for (const [tag, spots, more] of runs) put(region, tag, spots, more);
  const dir = path.join(tmp, `book${books += 1}`), o = createSnowOutlook({ dir, region: region === 'eu' ? 'europe' : 'uk', log: () => {} });
  return { o, dir, issue: (date, lead) => { const { issues } = JSON.parse(fs.readFileSync(path.join(dir, 'days', `${date}.json`), 'utf8')); return lead == null ? Object.values(issues)[0] : issues[lead]; } };
}
const NOW = at('2026-12-24T14:40:00Z'), RUN = '20261224T0600Z';
const MIDLANDS = { lat: 52.6, lon: -1.5, r: 70, from: '2026-12-25T06:00:00Z', to: '2026-12-25T15:00:00Z', fall: 95, cm: 6, risk: 3, drift: 35, ice: 4, day: { p0: 92, p1: 85, p5: 45, p10: 8, risk: 3, usual: 6 } };

test("a place's level: the highest its chances reach, never below what the model's own risk says", () => {
  assert.equal(levelOf({}), 0);
  assert.equal(levelOf({ fall: 0.02 }), 0);
  assert.deepEqual([0.10, 0.30, 0.60].map((fall) => Math.round(levelOf({ fall }))), [1, 2, 3]);
  assert.ok(levelOf({ fall: 1 }) < 4);                                        // falling alone settles nothing
  assert.deepEqual([[0.12, 3], [0.30, 4]].map(([p1, l]) => levelOf({ p1 }) - l), [0, 0]);
  assert.deepEqual([[0.30, 5], [0.70, 6]].map(([p5, l]) => levelOf({ p5 }) - l), [0, 0]);
  assert.equal(levelOf({ p10: 0.30 }), 6);
  for (let r = 1; r <= 4; r += 1) assert.ok(levelOf({ fall: 0.1, risk: r }) >= r + 2);
  for (const k of ['fall', 'p0', 'p1', 'p5', 'p10']) { let was = 0; for (let c = 0; c <= 1.001; c += 0.01) { const q = levelOf({ [k]: c }); assert.ok(q >= was && q < 7, `${k} ${c}`); was = q; } }
  assert.equal(levelOf({ p1: NaN, fall: undefined, p5: null, risk: 0 }), 0);
});

test('the hours of a day in a run, and the hours before it out of the runs before', () => {
  const run = (tag, leads) => ({ run: new Date(start(tag)).toISOString(), leads }), leads = [3, 6, 9, 12, 15, 18, 21, 24, 27, 30];
  const runs = { '20261224T0600Z': run('20261224T0600Z', leads), '20261224T0000Z': run('20261224T0000Z', leads), '20261223T1800Z': run('20261223T1800Z', leads) };
  assert.deepEqual(periodsOf(runs['20261224T0600Z'], '2026-12-24').map((p) => p.lead), [3, 6, 9, 12, 15, 18]);
  assert.deepEqual(periodsOf(runs['20261224T0600Z'], CHRISTMAS).map((p) => [p.before, p.lead]), [[18, 21], [21, 24], [24, 27], [27, 30]]);
  const a = hoursBefore('20261224T0600Z', '2026-12-24', runs);
  assert.deepEqual([a.whole, a.parts.map((p) => [p.tag, p.periods.map((x) => x.lead)])], [true, [['20261224T0000Z', [3, 6]]]]);
  delete runs['20261224T0000Z'];                                              // that one failed: the one before it has those hours too
  const b = hoursBefore('20261224T0600Z', '2026-12-24', runs);
  assert.deepEqual([b.whole, b.parts.map((p) => [p.tag, p.periods.map((x) => x.lead)])], [true, [['20261223T1800Z', [9, 12]]]]);
  delete runs['20261223T1800Z'];
  assert.equal(hoursBefore('20261224T0600Z', '2026-12-24', runs).whole, false);
});

test('disruptive snow has its level, its words and what its graphic shows; a run is worked through once', async () => {
  const w = world('uk', [[RUN, [MIDLANDS]]]);
  const [a, b] = await Promise.all([w.o.check(NOW), w.o.check(NOW)]);          // asked twice at once: done once
  assert.equal(a, b);
  assert.deepEqual(a.days, ['2026-12-24', CHRISTMAS]);                         // of Boxing Day the run has six hours: not a day
  const i = w.issue(CHRISTMAS), d = i.doc;
  assert.deepEqual([i.expected, i.level, i.lead_day, i.whole_day], [true, 'MOD', 1, true]);
  assert.match(i.headline, /^Disruptive snow: .*the Midlands/);
  assert.match(i.text, /^Disruptive snow is possible, mostly in the morning and afternoon\. Areas most at risk: /);
  assert.match(i.text, /About 6 cm is expected in most of that area\./);
  assert.match(i.text, /The chance of 1 cm or more settling is up to 85%, highest near [A-Z]/);
  assert.doesNotMatch(i.text, /usual/);
  /* the graphic: areas in the key's own levels, each inside the one below it; a level for every three hours; the hazards worth showing */
  assert.equal(d.kind, 'snow');
  assert.deepEqual([...new Set(d.areas.map((x) => x.level))], ['V LOW', 'LOW', 'MRGL', 'SLGT', 'MOD']);
  for (const [lon, lat] of d.areas.flatMap((x) => x.rings.flat())) assert.ok(lon > -4 && lon < 1.2 && lat > 51 && lat < 54.2, `${lon} ${lat}`);
  assert.deepEqual(d.stamps.map((s) => s.label), ['00', '03', '06', '09', '12', '15', '18', '21', '00']);
  assert.equal(d.stamps[1].level || d.stamps[7].level, null);
  assert.equal(d.stamps[3].level, 'MOD');
  assert.deepEqual(d.hazards.map((h) => h.id), ['snow', 'settle', 'heavysnow', 'blizzard']);        // freezing rain under 10 % is not worth a line
  assert.deepEqual(d.hazards.map((h) => h.pct), [95, 85, 45, 35]);
  assert.equal(d.confidence, 'high');
  assert.equal(d.view, null);
  assert.equal(d.until, '2026-12-26T00:00:00.000Z');
  assert.equal(w.issue('2026-12-24').headline, 'No snow expected');
  assert.equal((await w.o.check(at('2026-12-24T14:42:00Z'))).skipped, 'done already');
  const l = w.o.latest(NOW);
  assert.deepEqual([l.days.map((x) => x.level ?? (x.missing ? 'missing' : null)), l.from_km2, l.wide_km2, l.below_m], [[null, 'MOD', 'missing'], 1000, 5000, 300]);
  assert.equal(w.o.archive()[0].level, 'MOD');
  /* made again under the same name: worked through again */
  put('uk', RUN, [], { made: 6 });
  assert.equal((await w.o.check(at('2026-12-24T15:40:00Z'))).made, 2);
  assert.equal(w.issue(CHRISTMAS).expected, false);
});

test('snow on the mountains alone is a line, not a graphic; the same over low ground is', async () => {
  const some = { r: 32, from: '2026-12-25T00:00:00Z', to: '2026-12-25T12:00:00Z', fall: 80, cm: 2, risk: 2, day: { p0: 70, p1: 50, p5: 4, risk: 2, usual: 50 } };
  const high = world('uk', [[RUN, [{ ...some, lat: 57.05, lon: -3.6 }]]]);
  await high.o.check(NOW);
  const h = high.issue(CHRISTMAS);
  assert.deepEqual([h.expected, h.doc, h.headline], [false, null, 'Snow on high ground only']);
  assert.match(h.text, /^Snow is expected on high ground only\. The chance of snow falling is up to 80%, highest near [A-Z]/);
  const low = world('uk', [[RUN, [{ ...some, lat: 52.6, lon: 0.9 }]]]);
  await low.o.check(NOW);
  const l = low.issue(CHRISTMAS);
  assert.deepEqual([l.expected, l.level], [true, 'SLGT']);
  assert.match(l.headline, /^Some snow settling: eastern England$/);
  assert.match(l.text, /^Some snow may settle, mostly overnight and in the morning\. /);
});

test('sleet and snow need more ground than snow that is likely', async () => {
  const mix = { lat: 53.4, lon: -7.6, from: '2026-12-25T03:00:00Z', to: '2026-12-25T12:00:00Z', fall: 35, cm: 0, day: { p0: 4, usual: 6 } };
  const wide = world('uk', [[RUN, [{ ...mix, r: 75 }]]]);
  await wide.o.check(NOW);
  assert.deepEqual([wide.issue(CHRISTMAS).level, wide.issue(CHRISTMAS).doc.areas.map((x) => x.level).includes('MRGL')], ['LOW', false]);
  assert.match(wide.issue(CHRISTMAS).text, /^Some sleet or snow is possible, .* The chance of snow falling is up to 35%, highest near /);
  const small = world('uk', [[RUN, [{ ...mix, r: 30 }]]]);
  await small.o.check(NOW);
  assert.deepEqual([small.issue(CHRISTMAS).expected, small.issue(CHRISTMAS).headline], [false, 'Snow is unlikely']);
});

test('today is the whole of today: the hours before the run come from the run before it', async () => {
  const night = { lat: 54.0, lon: -1.6, r: 60, from: '2026-12-24T00:00:00Z', to: '2026-12-24T06:00:00Z', fall: 90, cm: 3, risk: 2, day: { p0: 90, p1: 80, p5: 10, risk: 2, usual: 10 } };
  const w = world('uk', [['20261224T0000Z', [night]], [RUN, []]]);
  await w.o.check(NOW);
  const i = w.issue('2026-12-24');
  assert.deepEqual([i.run_id, i.whole_day, i.expected, i.level], [RUN, true, true, 'SLGT']);
  assert.deepEqual(i.doc.stamps.filter((s) => s.level).map((s) => s.label), ['00', '03', '06']);
  assert.match(i.text, /mostly in the early hours/);
  /* without it the day is only part of one, and says so */
  const part = world('uk', [[RUN, []]]);
  await part.o.check(NOW);
  assert.equal(part.issue('2026-12-24').whole_day, false);
});

test('in Europe the map goes where people live and snow is rare, and the text names the rest', async () => {
  const snow = { from: '2026-12-25T00:00:00Z', to: '2026-12-26T00:00:00Z', fall: 95, cm: 8, risk: 3, r: 160 }, day = { p0: 95, p1: 90, p5: 60, p10: 20, risk: 3 };
  const w = world('eu', [[RUN, [{ ...snow, lat: 51.2, lon: 10.4, day: { ...day, usual: 12 } }, { ...snow, lat: 66.5, lon: 17.5, day: { ...day, usual: 60 } }]]]);
  await w.o.check(NOW);
  const i = w.issue(CHRISTMAS), [west, south, east, north] = i.doc.view.box;
  assert.deepEqual([i.expected, i.level], [true, 'MOD']);
  assert.ok(west < 9 && east > 12 && south < 50 && north > 52.5 && north < 60, JSON.stringify(i.doc.view.box));
  assert.match(i.headline, /^Disruptive snow: Germany/);
  assert.match(i.text, /Also at risk, outside this map: .*Sweden/);
  assert.ok(i.doc.view.lands.includes('Germany') && !i.doc.view.lands.includes('Sweden'), i.doc.view.lands.join());
  assert.ok(i.doc.areas.every((x) => x.rings[0].some(([, lat]) => lat < 62)));
  /* and where snow is usual, it says so */
  const n = world('eu', [[RUN, [{ ...snow, lat: 66.5, lon: 17.5, day: { ...day, usual: 60 } }]]]);
  await n.o.check(NOW);
  assert.match(n.issue(CHRISTMAS).text, /Snow is usual there at this time of year\./);
});

test('an outlook is kept under the day it was made on, not the one its run began in', async () => {
  const { keeper } = await import('./outlook/keep.js'), SUNDAY = '2026-12-27', k = keeper(path.join(tmp, 'kept'), 1);
  const said = (made, lead_day) => ({ v: 1, date: SUNDAY, lead_day, run_id: made, made_utc: `${made}:00.000Z`, headline: '' }), kept = () => Object.values(k.day(SUNDAY).issues).map((x) => [x.lead_day, x.run_id]);
  k.put(said('2026-12-25T02:52', 3)); k.put(said('2026-12-25T15:11', 2));       // as it was until then: the first of them, made two days before, as "three days before"
  assert.deepEqual(kept(), [[2, '2026-12-25T15:11']]);
  k.put(said('2026-12-26T02:50', 1));
  assert.deepEqual(kept(), [[1, '2026-12-26T02:50'], [2, '2026-12-25T15:11']]);
  assert.equal(k.latest(at('2026-12-26T10:00:00Z'))[1].run_id, '2026-12-26T02:50');
  /* the run of 18:00 comes out in the night: for that day it is one made on the day */
  const w = world('uk', [['20261224T1800Z', []]]);
  await w.o.check(at('2026-12-25T02:52:00Z'));
  assert.deepEqual([CHRISTMAS, '2026-12-26'].map((d) => { const i = w.issue(d); return [i.lead_day, i.whole_day]; }), [[0, true], [1, false]]);
});

test('the addresses: the newest three days, the days kept, one of them; the UK unless Europe is asked for', async () => {
  fs.rmSync(PARTS.uk.dir, { recursive: true, force: true }); fs.rmSync(PARTS.eu.dir, { recursive: true, force: true });
  put('uk', RUN, [MIDLANDS]);
  const routes = {};
  mountSnowOutlook({ get: (p, f) => { routes[p] = f; } }, { dir: path.join(tmp, 'routes'), schedule: false, log: () => {}, now: () => NOW, wait: 60000 });
  const ask = async (p, query = {}, params = {}) => { let code = 200, body = null; const res = { set: () => res, status: (c) => { code = c; return res; }, json: (x) => { body = x; return res; } }; await routes[p]({ query, params }, res); return [code, body]; };
  const [, uk] = await ask('/api/snow-outlook/latest'), [, eu] = await ask('/api/snow-outlook/latest', { region: 'europe' });
  assert.deepEqual([uk.region, uk.waiting, uk.days[1].level, eu.region, eu.waiting], ['uk', false, 'MOD', 'europe', true]);
  assert.equal((await ask('/api/snow-outlook/days'))[1].days.length, 2);
  assert.equal((await ask('/api/snow-outlook/day/:date', {}, { date: CHRISTMAS }))[1].date, CHRISTMAS);
  assert.equal((await ask('/api/snow-outlook/day/:date', { region: 'europe' }, { date: CHRISTMAS }))[0], 404);
  assert.equal((await ask('/api/snow-outlook/day/:date', {}, { date: '../state' }))[0], 404);
  assert.equal(LEVELS.length, 6);
});
