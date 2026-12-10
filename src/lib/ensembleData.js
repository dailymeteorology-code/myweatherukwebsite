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

/** The members' fields the view can draw: the colour scale each uses, and the lines offered for spaghetti. */
export const ENS_FIELDS = {
  mslp: { scale: 'mslp', name: 'Sea-level pressure', levels: [960, 970, 980, 990, 1000, 1010, 1020, 1030, 1040], level: 1000, digits: 0 },
  t2: { scale: 't2', name: 'Temperature', levels: [-15, -10, -5, 0, 5, 10, 15, 20, 25, 30], level: 0, digits: 1 },
  wind: { scale: 'wind10', name: 'Wind speed', levels: [20, 30, 40, 50, 60], level: 40, digits: 0 },
  gust: { scale: 'gust10', name: 'Wind gusts', levels: [30, 40, 50, 60, 70, 80], level: 50, digits: 0 },
  precip_6h: { scale: 'precip_6h', name: 'Rain in 6 hours', levels: [1, 5, 10, 20], level: 5, digits: 1 },
  precip_24h: { scale: 'precip_24h', name: 'Rain in 24 hours', levels: [5, 10, 25, 50], level: 10, digits: 1 },
  snow_24h: { scale: 'snow_24h', name: 'Snowfall in 24 hours', levels: [1, 5, 10, 20], level: 5, digits: 1 },
  snow_depth: { scale: 'snow_depth', name: 'Snow depth', levels: [1, 5, 10, 20], level: 5, digits: 0 },
  cape: { scale: 'cape_mu', name: 'Thunderstorm energy (CAPE)', levels: [250, 500, 1000, 2000], level: 500, digits: 0 },
  tcc: { scale: 'tcc', name: 'Cloud cover', levels: [25, 50, 75], level: 50, digits: 0 },
  td2: { scale: 'td2', name: 'Dew point', levels: [-10, -5, 0, 5, 10, 15, 20], level: 0, digits: 1 },
  tmax: { scale: 't2max6', name: 'Highest temperature (6 hours)', levels: [-10, -5, 0, 5, 10, 15, 20, 25, 30], level: 0, digits: 1 },
  tmin: { scale: 't2min6', name: 'Lowest temperature (6 hours)', levels: [-15, -10, -5, 0, 5, 10, 15, 20], level: 0, digits: 1 },
  pw: { scale: 'pw', name: 'Moisture in the air', levels: [10, 20, 30, 40], level: 20, digits: 0 },
  vis: { scale: 'vis', name: 'Visibility', levels: [1, 5, 10], level: 5, digits: 1 },
};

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
