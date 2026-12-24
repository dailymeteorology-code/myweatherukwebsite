/**
 * TCM NOVA hour by hour, as the pages read it (24 December 2026; the user: "introduce a hour-cast for the model so you can see each
 * individual hour and for the first 12 hours of the outlook have a 30 minute cast").
 *
 * Every hour a run is made for every half hour of the next twelve and every hour after that (tools/tcm-nova/nova/hourly.py), from the
 * newest full run: of the Main Run it is `mainh`, of Europe's `europeh`. It holds what changes from hour to hour: the chances. All the
 * other maps of the page, from the CAPE to the rain, are the full run's, between its times three hours apart. `joined` puts the two
 * together in one manifest, and `mapBetween` makes such a map when it is asked for, so that a page reads an hourly run as it reads any.
 *
 *   joined(m, b)       m: the hourly run's manifest, b: the manifest of the run it was made from (m.base.run_id). Every field of b that m
 *                      has not got is added: to `fields` and `days`, and to each time's `stats` as what it cannot be above (`about`);
 *                      and what the nearest of its times says of the models that were in it
 *   mapBetween(…)      one such field at one time of m, as the runs store theirs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { decodeRaw } from './tcmArchive/grid.js';
import { pack } from './novaDay.js';

const inflate = promisify(zlib.inflate);

/** The hourly product made from each of the full ones, and the other way round. */
export const HOURLY = { main: 'mainh', europe: 'europeh' };
export const FULL = Object.fromEntries(Object.entries(HOURLY).map(([a, b]) => [b, a]));

/* what the engine keeps for itself: no layers of the page */
const INNER = new Set(['p_model', 'storm_gust', 'steer_u', 'steer_v', 'ukv_flash_wide']);

/* the steps values are kept to (tools/tcm-nova/nova/store.py QUANTA): between two maps they would fall on every number there is,
   and take three times the room */
const STEP = [[/^p_|^confidence$|^uncertainty$/, 0.0005], [/^precip_accum$|^lapse|^(u10|v10|moisture|conv10|upslope|div300|lpi|hail_size_max_cm|x_usual)$/, 0.05], [/^(sherb|stp|scp)$|^precip/, 0.01],
  [/^(gust|shear|steer_)|^(lifted_index|front|mslp|charging_index|moisture_conv|vort_adv)$/, 0.1], [/^(el_temp|t500|t850|pw|sea_air|dthe|warm_adv|kindex|storm_gust)$/, 0.2], [/^(droplet_re_um|ice_re_um)$/, 0.5],
  [/^(dcape|wmaxshear|ground_height)$/, 5], [/cape|cin$|^(ground_rough|coast_km)$/, 1], [/^srh|^rh_mid$/, 2], [/^htop_con$/, 50], [/_z$|height|level$|^wbz$/, 20],
  [/^flash_density$/, 0.0002], [/^sun$|_path$|^slw/, 0.005]];
export const stepOf = (f) => (STEP.find(([re]) => re.test(f)) || [null, 0])[1];

const mix = (a, b, g) => (a == null ? b : b == null ? a : a + (b - a) * g);
/* what each area of Europe's map has of the fields in `more` (src/lib/novaAreas.js), beside the hourly run's own: `from(area, field)` */
const beside = (own, more, from) => (own ? { areas: Object.fromEntries(Object.entries(own).map(([a, v]) => [a, { ...Object.fromEntries(more.map((f) => [f, from(a, f)]).filter(([, x]) => x != null)), ...v }])) } : null);
/* what a time says of how it was made: the page's "Sources & method" */
const MADE = ['weights_environment', 'models', 'ensembles', 'ens_share'];

export function joined(m, b) {
  if (!b?.frames) return m;
  const extra = Object.keys(b.fields || {}).filter((f) => !m.fields[f] && !INNER.has(f) && f !== 'risk');
  const at = new Map(b.frames.map((f) => [f.lead_min, f]));
  const days = new Map((b.days || []).map((d) => [d.date, d]));
  return {
    ...m,
    ...(b.checked && !m.checked && { checked: b.checked }),
    fields: { ...m.fields, ...Object.fromEntries(extra.map((f) => [f, b.fields[f]])) },
    frames: m.frames.map((f) => {
      const [la, lb, g] = f.base || [], A = at.get(la)?.stats, B = at.get(lb)?.stats, stats = {}, by = at.get(g < 0.5 ? la : lb) || {};
      for (const k of extra) {
        const x = A?.[k], y = B?.[k], one = (q) => { const v = mix(x?.[q], y?.[q], g); return v == null ? null : Math.round(v * 1e4) / 1e4; };
        if (x || y) stats[k] = { min: one('min'), max: one('max'), about: true };
      }
      const p = at.get(la)?.areas, q = at.get(lb)?.areas;
      return { ...Object.fromEntries(MADE.filter((k) => by[k] != null).map((k) => [k, by[k]])), ...f, stats: { ...stats, ...f.stats }, ...beside(f.areas, extra, (a, k) => { const v = mix(p?.[a]?.[k], q?.[a]?.[k], g); return v == null ? null : Number(v.toPrecision(4)); }) };
    }),
    days: m.days.map((d) => {
      const o = days.get(d.date);
      if (!o) return d;
      const more = o.fields.filter((f) => !d.fields.includes(f) && f !== 'risk'), of = (s) => Object.fromEntries(more.filter((f) => s?.[f]).map((f) => [f, s[f]]));
      return { ...d, fields: [...d.fields, ...more], stats: { ...of(o.stats), ...d.stats }, ...beside(d.areas, more, (a, k) => o.areas?.[a]?.[k]),
        ...(d.whole && { whole: { ...d.whole, stats: { ...of(o.stats), ...of(o.whole?.stats), ...d.whole.stats }, ...beside(d.whole.areas, more, (a, k) => o.whole?.areas?.[a]?.[k] ?? o.areas?.[a]?.[k]) } }) };
    }),
  };
}

const read = async (dir, lead, field) => {
  const f = path.join(dir, 'frames', String(lead), `${field}.bin`);
  return fs.existsSync(f) ? fs.promises.readFile(f) : null;
};
/* the last few dozen, ready to send, by the run, the time and the field */
const kept = new Map(), KEEP = 80;

/** A field of the full run in `dir` at one of the hourly run's times: { buf (deflated), dtype } or null when it has none.
    frame: that time in the hourly run's manifest; first: the run's own time there (the rain that falls counts from it). */
export async function mapBetween({ key, dir, dtype, field, frame, first }) {
  const id = `${key}|${frame.lead_min}|${field}`;
  if (kept.has(id)) { const x = kept.get(id); kept.delete(id); kept.set(id, x); return x; }
  const making = between({ dir, dtype, field, frame, first });
  kept.set(id, making);
  making.then((x) => { if (!x) kept.delete(id); }, () => kept.delete(id));
  while (kept.size > KEEP) kept.delete(kept.keys().next().value);
  return making;
}
async function between({ dir, dtype, field, frame, first }) {
  const [la, lb, g] = frame.base, near = g < 0.5 ? [la, lb] : [lb, la];
  if (dtype === 'int8') {                                                        // signs that are there or not: those of the nearer time
    const buf = (await read(dir, near[0], field)) || (await read(dir, near[1], field));
    return buf && { buf, dtype };
  }
  const total = field === 'precip_accum' && first && frame !== first;            // a running total since the full run began: less what had fallen when this one did
  if (!total && (g <= 0 || g >= 1) && field !== 'precip_accum') {
    const buf = await read(dir, g <= 0 ? la : lb, field);
    if (buf) return { buf, dtype };
  }
  const a = await blend(dir, field, frame.base);
  if (!a) return null;
  if (field === 'precip_accum') {
    const b = first && frame !== first ? await blend(dir, field, first.base) : a.slice();
    for (let i = 0; i < a.length; i += 1) a[i] = Math.max(0, a[i] - (b?.[i] || 0));
  }
  return { buf: await pack(a, stepOf(field)), dtype: 'float16' };
}
async function blend(dir, field, [la, lb, g]) {
  const [x, y] = await Promise.all([g < 1 ? read(dir, la, field) : null, g > 0 ? read(dir, lb, field) : null]);
  const [a, b] = await Promise.all([x, y].map(async (f) => f && decodeRaw(await inflate(f))));
  if (!a || !b) return a || b || null;
  for (let i = 0; i < a.length; i += 1) { const p = a[i], q = b[i]; a[i] = p === p && q === q ? p + (q - p) * g : p === p ? p : q; }
  return a;
}
