/* The combined snow forecast's maps: each chosen model's new settling snow over a period, read from the frames of the Model Data page (which the
   server makes when it has not got them yet), brought onto one grid and put together by lib/snowBlend. */
import { modelCatalog, stepReady, FINE } from '@/lib/modelGuide';
import { loadFrame, runTag } from '@/lib/modelViewer';
import { GRIDS, projection } from '@/lib/modelGrids';
import { SNOW_MODELS, Rise, blend, depthSteps, runsFor, says, sixHourly, windows } from '@/lib/snowBlend';

/* the answer's own grid: 4 km over the UK's map, the wide 10 km grid over Europe's */
const targetOf = (europe) => (europe ? { grid: 'eu', k: 1, nx: GRIDS.eu.nx, ny: GRIDS.eu.ny } : { grid: 'uk', k: 2, nx: FINE.nx / 2, ny: FINE.ny / 2 });

/* the places inside the box: their cell of the target, and where they are */
function placesIn(T, box) {
  const G = GRIDS[T.grid], p = projection(G), cell = [], at = [];
  for (let j = 0; j < T.ny; j++) for (let i = 0; i < T.nx; i++) {
    const ll = p.fromGrid((i + 0.5) * T.k, (j + 0.5) * T.k);
    if (ll[0] >= box.lonMin && ll[0] <= box.lonMax && ll[1] >= box.latMin && ll[1] <= box.latMax) { cell.push(j * T.nx + i); at.push(ll); }
  }
  return { cell, at };
}

/* The wide grid's land: GFS has no snow depth over the sea, where ECMWF and ICON say 0 and would water down the coasts. null when it cannot be read. */
let landP = null;
const landOf = (cat) => (landP ??= (async () => {
  for (const r of (cat.models?.find((m) => m.id === 'gfs')?.runs || []).slice(0, 3)) {
    try {
      const tag = runTag(r.run), h = r.steps[0];
      if (await stepReady('gfs', tag, 'snow_depth', h)) return (await loadFrame('gfs', tag, 'snow_depth', h)).q;
    } catch { /* the run before */ }
  }
  return null;
})().then((q) => { if (!q) landP = null; return q; }));
/* whether most of cell (a, b) of a frame on the wide grid, `k` of its cells wide, is land */
const isLand = (land, k, a, b) => {
  let on = 0, n = 0;
  for (let j = b * k; j < Math.min(GRIDS.eu.ny, (b + 1) * k); j++) for (let i = a * k; i < Math.min(GRIDS.eu.nx, (a + 1) * k); i++) { n++; if (land[j * GRIDS.eu.nx + i] !== 255) on++; }
  return on * 2 >= n;
};

/* for every place the four cells of a frame round it (those on land, where there are any), and their shares: read(f, member) gives the values there */
function reader(head, at, land) {
  const { toGrid } = projection(head.grid || 'uk'), k = head.k || 1, { nx, ny } = head, n = at.length;
  const idx = new Int32Array(n * 4).fill(-1), sh = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const [gx, gy] = toGrid(...at[i]), x = gx / k - 0.5, y = gy / k - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    for (let c = 0; c < 4; c++) {
      const a = x0 + (c & 1), b = y0 + (c >> 1);
      if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
      idx[i * 4 + c] = b * nx + a;
      sh[i * 4 + c] = (c & 1 ? fx : 1 - fx) * (c >> 1 ? fy : 1 - fy);
    }
    if (land && head.grid === 'eu') {
      const dry = [0, 1, 2, 3].map((c) => idx[i * 4 + c] >= 0 && sh[i * 4 + c] > 0.01 && isLand(land, k, x0 + (c & 1), y0 + (c >> 1)));
      if (dry.some(Boolean)) dry.forEach((d, c) => { if (!d) sh[i * 4 + c] = 0; });
    }
  }
  return (f, m = 0) => {
    const out = new Float32Array(n), o = m * nx * ny;
    for (let i = 0; i < n; i++) {
      let s = 0, w = 0;
      for (let c = i * 4; c < i * 4 + 4; c++) {
        if (idx[c] < 0 || !(sh[c] > 0)) continue;
        const q = f.q[o + idx[c]];
        if (q !== 255) { s += f.table[q] * sh[c]; w += sh[c]; }
      }
      out[i] = w > 0.01 ? s / w : NaN;
    }
    return out;
  };
}

/* the steps one after the other, four of them on their way at a time */
async function inTurn(steps, load, use) {
  const coming = new Map();
  for (let i = 0; i < steps.length; i++) {
    for (let j = i; j < Math.min(steps.length, i + 4); j++) if (!coming.has(j)) { const p = load(steps[j]); p.catch(() => {}); coming.set(j, p); }
    use(await coming.get(i), steps[i]);
    coming.delete(i);
  }
}

/* one run's new snow at the places, member by member: [Float32Array], or null when it lacks some of it */
async function fromRun(r, v, at, land, opts) {
  const tag = runTag(r.run), days = v === 'snow_24h' ? windows(r.first, r.last) : null;
  const steps = days ? days.map(([h]) => h) : depthSteps(r);
  if (!steps.length) return null;
  const load = async (h) => {
    if (!await stepReady(r.id, tag, v, h, opts)) throw new Error(`${r.id} ${tag} has no ${v} at T+${h}`);
    return loadFrame(r.id, tag, v, h);
  };
  let read = null, sums = null;
  await inTurn(steps, load, (f, h) => {
    const M = f.head.members || 1;
    read ??= reader(f.head, at, land);
    sums ??= Array.from({ length: M }, () => (days ? new Float32Array(at.length) : new Rise(at.length)));
    const sign = days?.find(([x]) => x === h)[1];
    for (let m = 0; m < M; m++) {
      const d = read(f, m);
      if (days) for (let i = 0; i < d.length; i++) sums[m][i] += sign * d[i];
      else sums[m].add(d);
    }
  });
  return days ? sums.map((s) => s.map((x) => Math.max(0, x))) : sums.map((s) => s.most);
}

/* the best of the runs that can be read; a run whose maps have gone from its source lets the one before it try */
async function fromBest(sources, v, from, to, at, land, opts) {
  let last = null;
  for (const r of runsFor(sources, from, to).slice(0, 3)) {
    try {
      const got = await fromRun(r, v, at, land, opts);
      if (got) return { got, run: r };
    } catch (e) { last = e; }
  }
  if (last) console.warn('[snow models]', last);
  return null;
}

/** New snow that settles between two times (ms), from the models of `ids`, with their ensembles or without, inside `box`.
    { nx, ny, k, grid, data (cm), from, to, models: [{ id, name, main: 'the run' or null, ens, members }], left: [names without the period], mostIn(box): the most each
    model itself has anywhere in a box }, or null when none has it. */
export async function snowFromModels({ ids, ensembles, how = 'middle', from, to, box, europe = false }, opts = {}) {
  const cat = await modelCatalog(), [a, b] = sixHourly(from, to), T = targetOf(europe), { cell, at } = placesIn(T, box);
  const src = (s) => ({ ...s, runs: [...(cat.models || []), ...(cat.ensembles || [])].find((m) => m.id === s.id)?.runs || [] });
  const chosen = SNOW_MODELS.filter((m) => ids.includes(m.id) && !(europe && m.uk));
  let ready = 0;
  const say = () => opts.onStatus?.(`Reading the snow of ${chosen.map((m) => m.name).join(', ')} (${ready} of ${chosen.length} ready)…`);
  say();
  const land = await landOf(cat);
  const got = await Promise.all(chosen.map(async (m) => {
    const quiet = { alive: opts.alive };
    const [main, ens] = await Promise.all([
      fromBest(m.main.map(src), 'snow_depth', a, b, at, land, quiet),
      ensembles && m.ens ? fromBest([src(m.ens)], m.ens.v, a, b, at, land, quiet) : null,
    ]);
    ready++;
    say();
    return { m, main, ens };
  }));
  const with_ = got.filter((g) => g.main || g.ens);
  if (!with_.length) return null;
  opts.onStatus?.('Putting them together…');
  await new Promise((r) => setTimeout(r, 30));
  const w = says(with_.map((g) => ({ main: g.main ? 1 : 0, members: g.ens?.got.length || 0 })));
  const parts = with_.map((g, i) => [...(g.main ? [{ data: g.main.got[0], say: w[i].main }] : []), ...(g.ens ? g.ens.got.map((data) => ({ data, say: w[i].member })) : [])]);
  const own = parts.map((p) => blend(p, how));
  const data = new Float32Array(T.nx * T.ny).fill(NaN), all = blend(parts.flat(), how);
  cell.forEach((c, i) => { data[c] = all[i]; });
  return {
    ...T, data, from: a, to: b,
    models: with_.map((g, i) => ({ id: g.m.id, name: g.m.name, main: g.main?.run.run || null, mainId: g.main?.run.id || null, ens: g.ens?.run.run || null, members: g.ens?.got.length || 0 })),
    mostIn: (s) => own.map((d) => at.reduce((x, [lon, lat], i) => (d[i] > x && lon >= s.lonMin && lon <= s.lonMax && lat >= s.latMin && lat <= s.latMax ? d[i] : x), 0)),
    left: got.filter((g) => !g.main && !g.ens).map((g) => g.m.name),
    noEnsemble: ensembles ? with_.filter((g) => !g.ens).map((g) => g.m.name) : [],
  };
}
