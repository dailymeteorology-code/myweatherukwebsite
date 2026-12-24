/* The day a run began in, put together whole (server/novaDay.js): the hours before it from the runs before it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { anyTime } from '../src/lib/novaChance.js';
import { PER_LEVEL, riskOf } from '../src/lib/stormRisk.js';
import { pack, partsOf, toHalf, wholeDays } from './novaDay.js';
import { decodeField, halfOf } from './tcmArchive/grid.js';

const HOUR = 3600e3, DAY0 = Date.UTC(2026, 11, 23), chance = JSON.parse(fs.readFileSync(new URL('../tools/tcm-nova/nova/nova3_combine.json', import.meta.url), 'utf8'));
const GRID = { name: 'gb2km', nx: 5, ny: 1, x0: 0, y0: 0, dx_m: 20000, cell_area_km2: 400 };
const idOf = (t) => `main-${new Date(t).toISOString().slice(0, 13).replace(/[-:]/g, '')}00Z`;
/* a run made at `t`: a map every three hours to 24 h ahead */
const run = (t, more = {}) => ({
  run_id: idOf(t), product: 'main', init_utc: new Date(t).toISOString(), published_utc: new Date(t + 20 * 60e3).toISOString(), step_h: 3, grid: GRID, chance: { day: chance.day },
  fields: { p_thunder: 'float16', mu_cape: 'float16' }, frames: Array.from({ length: 9 }, (_, i) => ({ lead_min: 180 * i, lead_h: 3 * i, valid: new Date(t + 3 * i * HOUR).toISOString() })), ...more,
});
const at = (h) => DAY0 + h * HOUR, bounds = [DAY0, DAY0 + 24 * HOUR];

test('a value survives the half floats the maps are kept in', async () => {
  for (let u = 0; u < 65536; u += 1) { const v = halfOf(u); if (v === v && !(v === 0 && u)) assert.equal(toHalf(v), u, `${u}`); }
  for (const v of [0.0123, 0.5004, 0.9996, 1, 37.27, 2511.4, 65504, 0.000061, 3e-6]) assert.ok(Math.abs(halfOf(toHalf(v)) - v) <= Math.max(v / 2 ** 11, 2 ** -25), `${v}`);
  assert.ok(Number.isNaN(halfOf(toHalf(NaN))));
  assert.equal(halfOf(toHalf(1e9)), Infinity);
  const back = decodeField(await pack(Float32Array.from([0.12345, NaN, 0, 1]), 0.0005));
  assert.ok(Math.abs(back[0] - 0.1235) < 1e-4 && Number.isNaN(back[1]) && back[2] === 0 && back[3] === 1);
});

test('the hours of the day come from the newest run before each of them, and add up to the day', () => {
  const runs = [15, 9, 3, -3, -9].map((h) => run(at(h)));
  const p = partsOf(runs[0], bounds, runs.slice(1));
  assert.deepEqual(p.runs.map((r) => r.run_id), [9, 3, -3].map((h) => idOf(at(h))));
  assert.equal(p.since, DAY0);
  assert.ok(Math.abs(p.parts.reduce((s, x) => s + x.hours, 0) - 24) < 1e-9);
  const of = (h) => p.parts.filter((x) => x.run === idOf(at(h))).map((x) => [x.lead, x.hours]);
  assert.deepEqual(of(15), [[0, 1.5], [180, 3], [360, 3], [540, 1.5]]);              // to midnight
  assert.deepEqual(of(9), [[0, 1.5], [180, 3], [360, 1.5]]);                         // until the next run was made
  assert.deepEqual(of(3), [[0, 1.5], [180, 3], [360, 1.5]]);
  assert.deepEqual(of(-3), [[180, 1.5], [360, 1.5]]);                                // the run of the evening before, from midnight on
  /* in summer the day begins an hour earlier by the world's clock */
  const s = partsOf(runs[0], [DAY0 - HOUR, DAY0 + 23 * HOUR], runs.slice(1));
  assert.ok(Math.abs(s.parts.reduce((a, x) => a + x.hours, 0) - 24) < 1e-9 && s.since === DAY0 - HOUR);
});

test('a day that cannot be put together is left as the run has it', () => {
  const m = run(at(15)), old = run(at(9), { chance: null }), wide = run(at(9), { grid: { ...GRID, nx: 6 } });
  assert.equal(partsOf(m, bounds, []), null);                                        // no earlier run
  assert.equal(partsOf(m, bounds, [old]), null);                                     // its chances meant something else
  assert.equal(partsOf(m, bounds, [wide]), null);                                    // made for another map
  assert.equal(partsOf({ ...m, chance: null }, bounds, [run(at(9))]), null);
  assert.equal(partsOf(run(at(0)), bounds, [run(at(-3))]), null);                    // it covers the whole day itself
  const part = partsOf(m, bounds, [run(at(9)), { ...wide, run_id: idOf(at(3)), init_utc: new Date(at(3)).toISOString() }]);
  assert.equal(part.since, at(9));                                                   // as far back as the runs are alike
  assert.ok(Math.abs(part.parts.reduce((s, x) => s + x.hours, 0) - 15) < 1e-9);
});

/* ── a small store ── */
const CELLS = 5, FIELDS = ['p_thunder', 'p_lightning', 'p_severe', 'p_hail', 'p_wind_damaging', 'p_tornado_env', 'precip', 'precip_accum', 'mu_cape', 'lifted_index', 'ground_height'];
/* a value for a field, a run and a lead: any will do, as long as it can be worked out again here */
const valueOf = (f, h, lead, i) => {
  if (i === 4) return f === 'ground_height' ? 7 : NaN;                               // off the map
  const p = i === 3 ? 0 : (0.06 + 0.3 * Math.abs(Math.sin(h * 1.3 + lead / 200 + i * 2.1))) * (i === 1 ? 1.6 : 0.8);
  return { p_thunder: p, p_lightning: 0.4 * p, p_severe: 0.5 * p, p_hail: 0.4 * p, p_wind_damaging: 0.2 * p, p_tornado_env: 0.05 * p, precip: 2 * p, precip_accum: 3 * p, mu_cape: 900 * p + h, lifted_index: 4 - 20 * p, ground_height: 100 + i }[f];
};
const half = (f, h, lead) => Float32Array.from({ length: CELLS }, (_, i) => halfOf(toHalf(valueOf(f, h, lead, i))));
const file = async (root, id, where, f, a) => { const d = path.join(root, id, ...where); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `${f}.bin`), await pack(a)); };
async function store(hours, { without = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whole-')), runs = new Map();
  for (const h of hours) {
    const m = run(at(h)), fields = FIELDS.filter((f) => !(without && without[0] === h && without[1] === f));
    m.fields = Object.fromEntries(fields.map((f) => [f, 'float16']));
    for (const f of fields) for (const x of m.frames) await file(root, m.run_id, ['frames', String(x.lead_min)], f, half(f, h, x.lead_min));
    for (const x of m.frames) x.stats = { mu_cape: { max: Math.max(...half('mu_cape', h, x.lead_min).slice(0, 4)) }, lifted_index: { min: Math.min(...half('lifted_index', h, x.lead_min).slice(0, 4)) } };
    const mine = m.frames.filter((x) => Date.parse(x.valid) < bounds[1]);
    m.days = [{ date: '2026-12-23', complete: false, lead_min: mine.map((x) => x.lead_min), fields, level: 0, stats: { mu_cape: { max: Math.max(...mine.map((x) => x.stats.mu_cape.max)) }, lifted_index: { min: Math.min(...mine.map((x) => x.stats.lifted_index.min)) } } }];
    for (const f of fields) {
      const all = mine.map((x) => half(f, h, x.lead_min)), low = f === 'lifted_index';
      await file(root, m.run_id, ['days', '2026-12-23'], f, all[0].map((_, i) => all.reduce((b, a) => (low ? Math.min(b, a[i]) : Math.max(b, a[i])), all[0][i])));
    }
    runs.set(m.run_id, m);
  }
  const days = wholeDays({
    rootOf: () => root, read: (_, id) => runs.get(id) || null, before: (m) => [...runs.keys()].filter((id) => id < m.run_id).sort().reverse(),
    dayOf: () => bounds, dateOf: (ms) => new Date(ms).toISOString().slice(0, 10),
  });
  return { root, runs, days, newest: runs.get(idOf(at(Math.max(...hours)))) };
}
const read = async (days, m, f) => { const x = await days.field(m, '2026-12-23', f); return x && (x.dtype === 'risk8' ? new Uint8Array(zlib.inflateSync(x.buf)) : decodeField(x.buf, x.dtype)); };

test('the whole day of a run is what a run makes of a day, from the hours of several runs', async () => {
  const { root, runs, days, newest } = await store([15, 9, 3, -3]);
  const m = await days.withWhole(newest, 20000), d = m.days[0];
  assert.ok(d.whole, 'the day is whole');
  assert.equal(newest.days[0].whole, undefined);                                     // the run itself is left as it was
  assert.deepEqual([d.whole.runs, d.whole.since], [[9, 3, -3].map((h) => idOf(at(h))), new Date(DAY0).toISOString()]);
  const { parts } = partsOf(newest, bounds, [9, 3, -3].map((h) => runs.get(idOf(at(h))))), hoursOf = parts.map((p) => p.hours);
  const mapOf = (f, p) => half(f, (timeOfRun(p.run) - DAY0) / HOUR, p.lead);
  const made = { chance: { day: chance.day }, fields: newest.fields };
  for (const f of FIELDS.filter((x) => x.startsWith('p_'))) {
    const want = await anyTime(made, f, parts.map((_, i) => i), async (i, g) => mapOf(g, parts[i]), hoursOf), got = await read(days, m, f);
    for (let i = 0; i < 4; i += 1) assert.ok(Math.abs(got[i] - want[i]) <= 0.0005, `${f} ${i}: ${got[i]}, not ${want[i]}`);
    assert.ok(Number.isNaN(got[4]), `${f} off the map`);
    assert.ok(Math.abs(d.whole.stats[f].max - Math.max(...want.slice(0, 4))) < 0.001, `${f}: its highest`);
  }
  /* more of the day is more of a chance than the rest of it alone */
  const rest = await anyTime(made, 'p_thunder', parts.map((_, i) => i).filter((i) => parts[i].run === newest.run_id), async (i, g) => mapOf(g, parts[i]), hoursOf.filter((_, i) => parts[i].run === newest.run_id));
  const p = await read(days, m, 'p_thunder'), s = await read(days, m, 'p_severe'), risk = await read(days, m, 'risk');
  assert.ok([0, 1, 2].every((i) => p[i] > rest[i]) && p[3] === 0);
  for (let i = 0; i < 4; i += 1) assert.ok(Math.abs(risk[i] / PER_LEVEL - riskOf(p[i], s[i])) < 0.05, `risk ${i}`);
  assert.equal(risk[4], 255);
  assert.equal(d.whole.level, Math.floor([...risk.slice(0, 4)].sort((a, b) => b - a)[1] / PER_LEVEL));          // two of its cells, 800 km2, reach it: 500 are enough
  /* the rain that falls: each time's rate over its hours */
  const wet = await read(days, m, 'precip_accum');
  for (let i = 0; i < 4; i += 1) { const w = parts.reduce((a, x, k) => a + mapOf('precip', x)[i] * hoursOf[k], 0); assert.ok(Math.abs(wet[i] - w) < 0.03, `rain ${i}: ${wet[i]}, not ${w}`); }
  /* the others: the highest, or the lowest, of the day */
  for (const [f, pickOne] of [['mu_cape', Math.max], ['lifted_index', Math.min]]) {
    const got = await read(days, m, f);
    for (let i = 0; i < 4; i += 1) { const w = pickOne(...parts.map((x) => mapOf(f, x)[i])); assert.ok(Math.abs(got[i] - w) < 0.3, `${f} ${i}: ${got[i]}, not ${w}`); }
    const k = f === 'mu_cape' ? 'max' : 'min';
    assert.ok(Math.abs(d.whole.stats[f][k] - pickOne(...got.slice(0, 4))) < 0.3, `${f}: ${d.whole.stats[f][k]}`);
  }
  assert.equal(await days.field(m, '2026-12-23', 'ground_height'), null);            // the same all day: the run's own
  /* made once; made again when one of its runs is made again */
  const note = path.join(root, newest.run_id, 'days', '2026-12-23', 'whole', 'note.json'), t = fs.statSync(note).mtimeMs;
  assert.equal((await days.withWhole(newest, 20000)).days[0].whole.stamp, d.whole.stamp);
  assert.equal(fs.statSync(note).mtimeMs, t);
  runs.get(idOf(at(9))).published_utc = new Date(at(14)).toISOString();
  assert.notEqual((await days.withWhole(newest, 20000)).days[0].whole.stamp, d.whole.stamp);
  fs.rmSync(root, { recursive: true, force: true });
});
const timeOfRun = (id) => Date.UTC(+id.slice(5, 9), +id.slice(9, 11) - 1, +id.slice(11, 13), +id.slice(14, 16));

test('a hazard one of the runs did not keep stays the run’s own, and a run alone keeps its day', async () => {
  const { root, days, newest } = await store([15, 9], { without: [9, 'p_hail'] });
  const m = await days.withWhole(newest, 20000), w = m.days[0].whole;
  assert.equal(w.since, new Date(at(9)).toISOString());
  assert.equal(await days.field(m, '2026-12-23', 'p_hail'), null);
  assert.ok(!w.stats.p_hail && w.stats.p_thunder.max > 0);
  fs.rmSync(root, { recursive: true, force: true });
  const alone = await store([15]);
  assert.equal((await alone.days.withWhole(alone.newest, 20000)).days[0].whole, undefined);
  assert.equal(await alone.days.field(alone.newest, '2026-12-23', 'p_thunder'), null);
  fs.rmSync(alone.root, { recursive: true, force: true });
});
