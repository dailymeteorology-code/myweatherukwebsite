/* Day Ahead graphic: its numbers.

   The day is four parts by the UK's clock: morning (06-12), afternoon (12-18), evening (18-24) and overnight
   (00-06 the next day). For each part this reads the Model Data page's own frames (the Met Office and the other
   centres' open data, built by this server; never Open-Meteo) and works out, from the model's hours inside it:

     temperature   the highest of the hourly temperatures (morning, afternoon), the temperature at the middle of
                   the part (evening), the lowest (overnight)
     wind          the strongest gust, and the wind's direction at the hour of that gust
     pressure      the chart nearest the middle of the part
     weather       the symbol of what most of the area within about 12 km has for most of the part (symbolFor)

   A value at a town is the value of the model cell the town is in. Nothing is blended between parts. */
import { API, loadFrame, runTag } from '@/lib/modelViewer';
import { noteRadar } from '@/lib/radarStart';
import { GRIDS, projection } from '@/lib/modelGrids';
import { ukOffset } from '@/lib/ukZone';

const HOUR = 3600e3;

export const PARTS = [
  { id: 'morning', name: 'Morning', from: 6, to: 12, span: '6am to midday', temp: 'max' },
  { id: 'afternoon', name: 'Afternoon', from: 12, to: 18, span: 'midday to 6pm', temp: 'max' },
  { id: 'evening', name: 'Evening', from: 18, to: 24, span: '6pm to midnight', temp: 'mid' },
  { id: 'overnight', name: 'Overnight', from: 24, to: 30, span: 'midnight to 6am', temp: 'min' },
];

/* the models with every field the four maps need; `gust` in the order to try (the past hour's highest gust, then
   the gust at the hour). `past`: this model's gust10 is itself the highest since its step before */
export const MODELS = [
  { id: 'ukv', name: 'Met Office UKV', gust: ['gust_max', 'gust10'] },
  { id: 'mix', name: 'MWUK SHORT', gust: ['gust10'] },
  { id: 'icon', name: 'DWD ICON-EU', gust: ['gust10'], past: true },
  { id: 'mo_global', name: 'Met Office Global', gust: ['gust_max', 'gust10'] },
  { id: 'ifs', name: 'ECMWF IFS', gust: ['gust10'], past: true },
  { id: 'gfs', name: 'NOAA GFS', gust: ['gust10'] },
];

/* the places, most important first: where two would touch on a map, the later one is left out */
export const PLACES = [
  ['London', 51.507, -0.128], ['Glasgow', 55.861, -4.25], ['Belfast', 54.597, -5.93], ['Cardiff', 51.482, -3.179],
  ['Dublin', 53.35, -6.26], ['Manchester', 53.48, -2.242], ['Newcastle', 54.978, -1.618], ['Inverness', 57.478, -4.225],
  ['Plymouth', 50.376, -4.143], ['Norwich', 52.63, 1.297], ['Birmingham', 52.486, -1.89], ['Aberdeen', 57.15, -2.094],
  ['Cork', 51.898, -8.475], ['Galway', 53.271, -9.049], ['Stornoway', 58.209, -6.387], ['Lerwick', 60.155, -1.145],
  ['Kirkwall', 58.981, -2.96], ['Southampton', 50.91, -1.404], ['Aberystwyth', 52.415, -4.083], ['Edinburgh', 55.953, -3.189],
  ['Hull', 53.745, -0.336], ['Derry', 54.997, -7.309], ['Waterford', 52.259, -7.11], ['Carlisle', 54.893, -2.933], ['Oban', 56.412, -5.472],
  ['Sligo', 54.27, -8.476], ['Leeds', 53.8, -1.549],
].map(([name, lat, lon]) => ({ name, lat, lon }));

/* ── times ─────────────────────────────────────────────────────────────────────────────── */
/** The moment (ms) of a UK clock hour on a day ('YYYY-MM-DD'); 24 and over run into the next day. */
export function ukMs(day, hour) {
  const [y, m, d] = day.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, hour);
  let t = wall - ukOffset(wall) * 60e3;
  t = wall - ukOffset(t) * 60e3;
  return t;
}
const fmtUk = (ms, o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', ...o }).format(new Date(ms));
/** Today's date (UK), or `add` days on. */
export function ukDay(add = 0, now = Date.now()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
  const [y, m, d] = p.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + add)).toISOString().slice(0, 10);
}
export const dayName = (day) => fmtUk(ukMs(day, 12), { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '');
/** The date a part is on: overnight is on the day after. */
export const partDate = (day, part) => fmtUk(ukMs(day, part.from + 3), { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '');
export const clock = (ms) => fmtUk(ms, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** "09:00 UTC run, Thu 17 Dec": runs go by their hour in UTC. */
export const runName = (iso) => `${iso.slice(11, 13)}:00 UTC run, ${new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso)).replace(',', '')}`;

/* ── which run ─────────────────────────────────────────────────────────────────────────── */
let catP = null, catAt = 0;
export function catalog(fresh) {
  if (fresh || !catP || Date.now() - catAt > 3 * 60e3) {
    catAt = Date.now();
    catP = fetch(`${API}/catalog`).then((r) => { if (!r.ok) throw new Error('The model list is being built; try again in a minute.'); return r.json().then(noteRadar); })
      .catch((e) => { catP = null; throw e; });
  }
  return catP;
}
export const runsOf = (cat, id) => [...((cat?.models || []).find((m) => m.id === id)?.runs || [])].filter((r) => r.steps?.length)
  .sort((a, b) => Date.parse(b.run) - Date.parse(a.run));

/** A run's steps inside a part, or null when it does not hold the whole of it at 3-hourly or better. */
export function partSteps(run, day, part) {
  const t0 = Date.parse(run.run), a = (ukMs(day, part.from) - t0) / HOUR, b = (ukMs(day, part.to) - t0) / HOUR;
  if (a < 0 || run.steps[run.steps.length - 1] < b) return null;
  const inside = run.steps.filter((s) => s >= a && s <= b);
  if (inside.length < 2 || inside[0] - a > 2 || b - inside[inside.length - 1] > 2) return null;
  for (let i = 1; i < inside.length; i++) if (inside[i] - inside[i - 1] > 3) return null;
  return { steps: inside, a, b, mid: (a + b) / 2 };
}

/** The run behind each part: { morning: { run, tag }, ... }. One run where one holds them all; for a day already
    under way, the parts that began before the newest run started come from the newest run that has them. A named
    run (`want`) is used alone. A part no run holds is left out. Runs still arriving are passed over. */
export function planRuns(cat, model, day, ids, want = '') {
  const runs = runsOf(cat, model).filter((r) => (want ? r.run === want : r.complete !== false));
  const parts = PARTS.filter((p) => ids.includes(p.id));
  const out = {};
  const has = (r, p) => partSteps(r, day, p);
  const reach = parts.filter((p) => runs.some((r) => has(r, p)));
  /* the newest run holding the last part wanted, and as much as it has of the ones before it */
  for (let i = reach.length - 1; i >= 0; i--) {
    const p = reach[i];
    if (out[p.id]) continue;
    const r = runs.find((x) => has(x, p));
    for (let k = i; k >= 0; k--) if (!out[reach[k].id] && has(r, reach[k])) out[reach[k].id] = { run: r.run, tag: runTag(r.run) };
  }
  return out;
}
/** The runs that hold every one of the parts, newest first. */
export const wholeRuns = (cat, model, day, ids) => runsOf(cat, model)
  .filter((r) => PARTS.filter((p) => ids.includes(p.id)).every((p) => partSteps(r, day, p)));
/** The days (from today) a model has at least the last part of, each with how many parts it has. */
export function daysFor(cat, model, ids) {
  const out = [];
  for (let i = 0; i < 8; i++) {
    const day = ukDay(i), n = Object.keys(planRuns(cat, model, day, ids)).length;
    if (n) out.push({ day, n });
  }
  return out;
}

/* ── frames ────────────────────────────────────────────────────────────────────────────── */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* one frame, asked for again when the connection drops on the way */
async function frame(model, tag, v, s) {
  for (let k = 0; ; k++) {
    try { return await loadFrame(model, tag, v, s); } catch (e) { if (k >= 3) throw e; await sleep(1500 * (k + 1)); }
  }
}
/* reads some steps of one layer as the server has them ready, handing each to `got(step, frame)`. A layer not built
   yet for the run is queued by asking; a step the run does not have is skipped. Returns how many came. */
async function readLayer(model, tag, v, steps, { got, alive, onWait, lane }) {
  const left = new Set(steps), going = [];
  let n = 0;
  for (let tries = 0; left.size && tries < 100; tries++) {
    if (!alive()) return n;
    const st = await fetch(`${API}/frames/${model}/${tag}/${v}/status?first=${[...left][0]}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const done = new Set(st?.done || []), gone = new Set(st?.missing || []);
    for (const s of [...left]) {
      if (done.has(s)) { left.delete(s); going.push(lane(async () => { if (!alive()) return; const f = await frame(model, tag, v, s); got(s, f); n++; })); }
      else if (gone.has(s) || (st?.state === 'complete' && st.steps?.length)) left.delete(s);
    }
    if (!left.size) break;
    if (st?.state === 'failed') break;
    onWait?.(v);
    await sleep(tries < 8 ? 1500 : 4000);
  }
  if (left.size && alive()) onWait?.(null);
  await Promise.all(going);
  return n;
}
/* a few downloads at a time */
function lanes(size) {
  let busy = 0;
  const q = [];
  const next = () => { while (busy < size && q.length) { busy++; const { f, ok, no } = q.shift(); f().then(ok, no).finally(() => { busy--; next(); }); } };
  return (f) => new Promise((ok, no) => { q.push({ f, ok, no }); next(); });
}

/* ── the map's own plane: the UK grid's, in km east and north of 54.9 N 2.5 W ──────────── */
export const UKP = projection('uk');
export const toKm = (lon, lat) => { const [x, y] = UKP.fwd(lon, lat); return [x / 1000, y / 1000]; };
/** km -> [gx, gy] on a frame's grid (cells from its outer corner). */
export function kmToGrid(name) {
  const G = GRIDS[name];
  if (name === 'uk') return (x, y) => [(x * 1000 - (G.x0 - G.dx / 2)) / G.dx, (G.yTop + G.dx / 2 - y * 1000) / G.dx];
  const P = projection(name);
  return (x, y) => { const [lon, lat] = UKP.inv(x * 1000, y * 1000); return P.toGrid(lon, lat); };
}
const cellAt = (head, gx, gy) => { const i = Math.floor(gx), j = Math.floor(gy); return i < 0 || j < 0 || i >= head.nx || j >= head.ny ? -1 : j * head.nx + i; };

/* the wind arrows' lattice, every 105 km */
export const ARROWS = [];
for (let y = -840; y <= 945; y += 105) for (let x = -735; x <= 525; x += 105) ARROWS.push([x, y]);

/* ── the symbol ────────────────────────────────────────────────────────────────────────── */
const median = (counts, codes) => {
  const n = codes.reduce((s, c) => s + counts[c], 0);
  let k = 0;
  for (const c of codes) { k += counts[c]; if (k * 2 >= n) return c; }
  return codes[codes.length - 1];
};
/** The symbol for an area over a part, from how often each weather type comes up over its cells and hours
    (counts by the model's weather type code, server WX_NAMES). Something falling for 30 % or more of it is the
    weather; for 15-30 % it is showers; under that the sky decides. Snow, sleet or rain is whichever the model has
    most of. Thunder shows from 5 %, as it matters more than its share. Returns an icon's name, or null. */
export function symbolFor(counts) {
  const sum = (...c) => c.reduce((s, k) => s + (counts[k] || 0), 0);
  const all = sum(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14);
  if (!all) return null;
  const dry = sum(0, 1, 2, 3), wet = all - dry - sum(4);
  const bright = dry > 0 && (sum(0, 1) + 0.4 * sum(2)) / dry >= 0.4;  // the sky between: sun (or stars) worth showing
  if (sum(13) / all >= 0.05) return bright ? 'thunderShowers' : 'thunder';
  if (sum(14) / all >= 0.3) return 'hail';
  if (wet / all >= 0.15) {
    const snow = sum(10, 11, 12), sleet = sum(9), rain = sum(5, 6, 7, 8, 13, 14), steady = wet / all >= 0.3;
    if (snow >= sleet && snow >= rain) {
      if (!steady || bright) return 'snowShowers';
      return median(counts, [10, 11, 12]) === 12 ? 'heavySnow' : 'snow';
    }
    if (sleet >= rain) return 'sleet';
    const m = sum(5, 6, 7, 8) ? median(counts, [5, 6, 7, 8]) : 7;
    if (bright) return m === 8 ? 'heavyShowers' : 'showers';
    if (!steady) return m <= 5 ? 'drizzle' : 'lightRain';
    return ['drizzle', 'lightRain', 'rain', 'heavyRain'][m - 5];
  }
  if (sum(4) / all >= 0.35) return 'fog';
  if (!dry) return 'cloudy';
  if (counts[3] / dry >= 0.6) return counts[3] / dry >= 0.8 ? 'overcast' : 'cloudy';
  const m = (counts[1] + 2 * counts[2] + 3 * counts[3]) / dry;        // 0 clear .. 3 overcast
  return m < 0.35 ? 'clear' : m < 0.8 ? 'mostlyClear' : m < 1.5 ? 'partly' : m < 2.2 ? 'mostlyCloudy' : m < 2.75 ? 'cloudy' : 'overcast';
}

const D = Math.PI / 180;
/** The sun's height (degrees) at a place and moment. */
export function sunHeight(lat, lon, ms) {
  const d = ms / 86400e3 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * d) * D, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D, e = 23.439 * D;
  const dec = Math.asin(Math.sin(e) * Math.sin(L)), ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const lst = ((280.46061837 + 360.98564736629 * d + lon) % 360) * D;
  return Math.asin(Math.sin(lat * D) * Math.sin(dec) + Math.cos(lat * D) * Math.cos(dec) * Math.cos(lst - ra)) / D;
}
/* by day in the morning and afternoon, by night overnight; in the evening, whichever the place has more of */
function isNight(part, place, hours) {
  if (part.id === 'overnight') return true;
  if (part.id !== 'evening') return false;
  return hours.filter((t) => sunHeight(place.lat, place.lon, t) > -0.8).length * 2 < hours.length;
}

/* ── a part ────────────────────────────────────────────────────────────────────────────── */
async function loadPart(model, day, part, run, env) {
  const M = MODELS.find((m) => m.id === model), t0 = Date.parse(run.run);
  const sp = partSteps(run, day, part);
  const tag = runTag(run.run), O = (got) => ({ ...env, got });
  const near = (list, x) => list.reduce((b, s) => (Math.abs(s - x) < Math.abs(b - x) ? s : b), list[0]);
  const mid = near(sp.steps, sp.mid);
  const head = {}, pts = {};
  /* the places' and arrows' cells on this grid, once */
  const place = (h) => {
    if (pts.cells) return pts;
    Object.assign(head, { nx: h.nx, ny: h.ny, grid: h.grid || 'uk' });
    const f = kmToGrid(head.grid), dx = GRIDS[head.grid].dx / 1000;
    pts.cells = PLACES.map((p) => cellAt(head, ...f(...toKm(p.lon, p.lat))));
    pts.arrows = ARROWS.map(([x, y]) => cellAt(head, ...f(x, y)));
    const R = Math.max(1, Math.round(12 / dx));
    pts.around = pts.cells.map((c) => {
      const o = [];
      if (c >= 0) for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
        const i = (c % head.nx) + x, j = Math.floor(c / head.nx) + y;
        if (x * x + y * y <= R * R && i >= 0 && j >= 0 && i < head.nx && j < head.ny) o.push(j * head.nx + i);
      }
      return o;
    });
    return pts;
  };

  let temp = null, gust = null, press = null, gustVar = null, tempN = 0;
  const gustAt = {}, dirAt = {};
  const wx = PLACES.map(() => new Uint32Array(15));
  const pick = (f, cells) => cells.map((c) => (c < 0 ? NaN : f.table[f.q[c]]));

  const tSteps = part.temp === 'mid' ? [mid] : sp.steps;
  const jobs = [
    readLayer(model, tag, 't2', tSteps, O((s, f) => {
      place(f.head);
      tempN++;
      const n = f.head.nx * f.head.ny, t = f.table, q = f.q;
      if (!temp) { temp = new Float32Array(n).fill(NaN); }
      if (part.temp === 'min') { for (let i = 0; i < n; i++) { const v = t[q[i]]; if (v <= temp[i] || (temp[i] !== temp[i] && v === v)) temp[i] = v; } }
      else for (let i = 0; i < n; i++) { const v = t[q[i]]; if (v >= temp[i] || (temp[i] !== temp[i] && v === v)) temp[i] = v; }
    })),
    (async () => {
      /* the strongest gust; where a step holds the highest of the time before it, the part's first step is not its own */
      for (const v of M.gust) {
        const steps = v === 'gust_max' || M.past ? sp.steps.filter((s) => s > sp.a) : sp.steps;
        gust = null;
        const n = await readLayer(model, tag, v, steps, O((s, f) => {
          const p = place(f.head), cells = f.head.nx * f.head.ny, t = f.table, q = f.q;
          if (!gust) gust = new Float32Array(cells).fill(NaN);
          for (let i = 0; i < cells; i++) { const g = t[q[i]]; if (g >= gust[i] || (gust[i] !== gust[i] && g === g)) gust[i] = g; }
          gustAt[s] = { p: pick(f, p.cells), a: pick(f, p.arrows) };
        }));
        if (!env.alive()) return;
        if (n >= steps.length) { gustVar = v; return; }
        for (const k of Object.keys(gustAt)) delete gustAt[k];
        gust = null;
      }
    })(),
    readLayer(model, tag, 'wdir10', sp.steps, O((s, f) => { const p = place(f.head); dirAt[s] = { p: pick(f, p.cells), a: pick(f, p.arrows) }; })),
    readLayer(model, tag, 'wx', sp.steps.filter((s) => s < sp.b), O((s, f) => {
      const p = place(f.head);
      p.around.forEach((list, k) => { for (const c of list) { const v = f.table[f.q[c]]; if (!Number.isNaN(v)) wx[k][Math.round(v)]++; } });
    })),
    readLayer(model, tag, 'mslp', [mid], O((s, f) => { place(f.head); press = f; })),
  ];
  await Promise.all(jobs);
  if (!env.alive()) return null;
  const lack = [[temp, 'temperature'], [gust, 'wind gusts'], [press, 'pressure'], [wx.some((c) => c.some((v) => v)), 'weather type']].filter(([v]) => !v).map(([, n]) => n);
  if (lack.length) throw new Error(`${M.name} ${runName(run.run)} has no ${lack.join(' or ')} for the ${part.name.toLowerCase()}`);

  /* the wind's direction at the hour of the strongest gust (the nearest hour that has a direction) */
  const dirSteps = Object.keys(dirAt).map(Number), gSteps = Object.keys(gustAt).map(Number).sort((a, b) => a - b);
  const windAt = (k, i) => {
    let g = NaN, at = null;
    for (const s of gSteps) { const v = gustAt[s][k][i]; if (v > g || (Number.isNaN(g) && !Number.isNaN(v))) { g = v; at = s; } }
    return { gust: g, dir: at == null || !dirSteps.length ? NaN : dirAt[near(dirSteps, at)][k][i], at: at == null ? null : t0 + at * HOUR };
  };
  const hours = sp.steps.map((s) => t0 + s * HOUR);
  return {
    part, day, model: M, run: run.run, head, temp, tempN, gust, gustVar, press,
    gustHours: gSteps.length, midMs: t0 + mid * HOUR, step: sp.steps[1] - sp.steps[0],
    places: PLACES.map((p, i) => {
      const c = pts.cells[i], w = windAt('p', i);
      return { ...p, km: toKm(p.lon, p.lat), temp: c < 0 ? NaN : temp[c], gust: w.gust, dir: w.dir, gustMs: w.at, icon: symbolFor(wx[i]), night: isNight(part, p, hours), counts: wx[i] };
    }),
    arrows: ARROWS.map(([x, y], i) => ({ km: [x, y], ...windAt('a', i) })).filter((a) => Number.isFinite(a.gust) && Number.isFinite(a.dir)),
  };
}

/** Every part wanted, in the day's order: [part data]. `onPart(done, of)` as each comes in, `onWait(layer)` while the
    server is still making one. */
export async function loadDay({ model, day, plan, alive = () => true, onPart, onWait }) {
  const cat = await catalog(), runs = runsOf(cat, model);
  const want = PARTS.filter((p) => plan[p.id]);
  const lane = lanes(6);
  let done = 0;
  const out = await Promise.all(want.map(async (p) => {
    const r = await loadPart(model, day, p, runs.find((x) => x.run === plan[p.id].run), { alive, lane, onWait });
    onPart?.(++done, want.length);
    return r;
  }));
  return alive() ? out : null;
}
