/* The Monthly Climate map: the UK filling the picture, on the Met Office's own 2 km squares, in the shape of
   the National Grid (north up, nothing stretched), with the detailed coastline.

   loadClimateMap   a period's squares from /api/climate/map (server/climate)
   drawClimateMap   the finished picture at any size; 1080 x 1920 is its own size
   drawYearMaps     a year as twelve small maps on one scale, in the same size
   headline         its words: the UK's figure, how far from average, where it stands since records began

   The colours run smoothly from one to the next and the key beside the map is that same run. */
import { FONT } from '@/lib/canvasGraphic';

export const MAP_W = 1080, MAP_H = 1920;
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const SEASONS = { 11: 'Winter', 2: 'Spring', 5: 'Summer', 8: 'Autumn' };

/* ── what can be mapped ── */
const TEMP = ['#0b2a6f', '#1553a8', '#2f83cf', '#74b4e6', '#bcdcf3', '#f4f2ee', '#fbd2b4', '#f59b6c', '#e8583f', '#c01f33', '#7c0a2c'];
const WET = ['#5f3511', '#96601f', '#c8934a', '#e6c88f', '#f4ead2', '#f4f2ee', '#cfe9ea', '#8fcfdf', '#4a9fd0', '#2464b4', '#2b2f86'];
const SUNNY = ['#2f3a52', '#54617c', '#8390a6', '#b6bfcc', '#dfe3e9', '#f4f2ee', '#fdeeb5', '#fcd75c', '#f9b219', '#ec8303', '#c25400'];
const FROST = ['#a8480a', '#d97a1c', '#f0a954', '#f8d3a0', '#faeada', '#f4f2ee', '#d3e6fa', '#9cc8f2', '#5a9ee6', '#2c6bc9', '#1c3f8f'];
export const KINDS = {
  Tmean: { label: 'Mean temperature', lines: ['Mean', 'temperature'], unit: '°C', pal: TEMP, hi: 'warmest', lo: 'coldest', more: 'warmer', less: 'colder', actual: true, accent: '#e0473a' },
  Tmax: { label: 'Maximum temperature', lines: ['Maximum', 'temperature'], unit: '°C', pal: TEMP, hi: 'warmest', lo: 'coldest', more: 'warmer', less: 'colder', actual: true, accent: '#ea6a1f', of: 'by day' },
  Tmin: { label: 'Minimum temperature', lines: ['Minimum', 'temperature'], unit: '°C', pal: TEMP, hi: 'warmest', lo: 'coldest', more: 'warmer', less: 'colder', actual: true, accent: '#2f6fd6', of: 'by night' },
  Rainfall: { label: 'Rainfall', lines: ['Rainfall'], unit: 'mm', ratio: true, pal: WET, hi: 'wettest', lo: 'driest', actual: true, accent: '#1b7fc4' },
  Sunshine: { label: 'Sunshine', lines: ['Sunshine'], unit: 'hours', ratio: true, pal: SUNNY, hi: 'sunniest', lo: 'dullest', accent: '#d98200' },
  Raindays1mm: { label: 'Rain days', lines: ['Rain days'], unit: 'days', days: true, pal: WET, hi: 'most rain days', lo: 'fewest rain days', accent: '#0e8fa8' },
  AirFrost: { label: 'Air frosts', lines: ['Air frosts'], unit: 'days', days: true, pal: FROST, hi: 'most air frosts', lo: 'fewest air frosts', accent: '#3b82d6' },
};

export const periodMonths = (y, m, n) => Array.from({ length: n }, (_, k) => [y + Math.floor((m + k) / 12), (m + k) % 12]);
/** "December 2026", "Summer 2026", "2026", "Mar – Aug 2026". Winter 2026 is the one that began in December 2025. */
export function periodName(y, m, n) {
  if (n === 1) return `${MONTHS[m]} ${y}`;
  if (n === 12 && m === 0) return String(y);
  if (n === 3 && SEASONS[m]) return `${SEASONS[m]} ${m === 11 ? y + 1 : y}`;
  const [ey, em] = periodMonths(y, m, n)[n - 1], s = (k) => MONTHS[k].slice(0, 3);
  return ey === y ? `${s(m)} – ${s(em)} ${y}` : `${s(m)} ${y} – ${s(em)} ${ey}`;
}
const periodWord = (m, n) => (n === 1 ? MONTHS[m] : n === 12 && m === 0 ? 'year' : n === 3 && SEASONS[m] ? SEASONS[m].toLowerCase() : 'such spell');

/* ── the file ── */
const kept = new Map();
export function loadClimateMap(v, y, m, n) {
  const q = `var=${v}&from=${y}-${String(m + 1).padStart(2, '0')}&months=${n}`;
  if (!kept.has(q)) {
    const job = fetch(`/api/climate/map?${q}`).then(async (r) => {
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || `The map could not be loaded (${r.status})`);
      return decode(await r.arrayBuffer());
    });
    job.catch(() => kept.delete(q));
    kept.set(q, job);
    while (kept.size > 24) kept.delete(kept.keys().next().value);
  }
  return kept.get(q);
}
export function decode(buf) {
  const k = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, k)));
  const { gw, gh } = head.grid, L = gw * gh, nb = Math.ceil(L / 32) * 4, bits = new Uint8Array(buf, 4 + k, nb), at = [];
  for (let i = 0; i < L; i++) if (bits[i >> 3] & (1 << (i & 7))) at.push(i);
  let o = 4 + k + nb;
  const field = (scale) => {
    const d = new Int16Array(buf, o, head.n), f = new Float32Array(L).fill(NaN);
    let was = 0;
    for (let i = 0; i < head.n; i++) { was = (was + d[i]) << 16 >> 16; f[at[i]] = was / scale; }
    o += head.n * 2;
    return f;
  };
  const a = field(head.scale.a), actual = o < buf.byteLength ? field(head.scale.actual) : null;
  return { ...head, a, actual };
}

/* ── the key: which figures the colours stand for ── */
const SCALES = {
  temp: [[-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2], [-4, -3, -2, -1, 0, 1, 2, 3, 4], [-8, -6, -4, -2, 0, 2, 4, 6, 8]],
  ratio: [[60, 70, 80, 90, 100, 110, 120, 130, 140], [20, 40, 60, 80, 100, 120, 140, 160, 180], [0, 25, 50, 75, 100, 150, 200, 250, 300]],
  days: [[-4, -3, -2, -1, 0, 1, 2, 3, 4], [-8, -6, -4, -2, 0, 2, 4, 6, 8], [-20, -15, -10, -5, 0, 5, 10, 15, 20], [-60, -45, -30, -15, 0, 15, 30, 45, 60]],
};
/* a place's own temperature keeps its colour whatever the month: the site's blues to reds */
const DEG = [[-12, '#4b2a86'], [-6, '#3b4fb8'], [-2, '#3d83d8'], [1, '#62b5e8'], [4, '#86d8dd'], [7, '#8fdcae'], [10, '#b9e07a'], [13, '#f1e05c'], [16, '#fbbd42'], [19, '#f68c34'], [22, '#e9562f'], [25, '#cb2738'], [29, '#8d1242'], [34, '#4d0a3a']];
const MM = [[0, 2, 5, 10, 20, 30, 50, 75, 100], [0, 10, 25, 50, 75, 100, 150, 200, 300], [25, 50, 75, 100, 150, 200, 300, 400, 600], [100, 200, 300, 400, 500, 650, 800, 1000, 1400], [500, 600, 700, 850, 1000, 1300, 1700, 2200, 3200]];
const RAIN = ['#f3ead6', '#dfe9d2', '#b4dfd3', '#7fcbd8', '#4aa9d6', '#2b7fc6', '#2a55ae', '#3c2f90', '#5c1f7a'];
const rgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const quantile = (f, q) => { const v = []; for (let i = 0; i < f.length; i += 3) if (f[i] === f[i]) v.push(f[i]); v.sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(q * v.length))]; };
const mix = (stops, v) => { let j = 0; while (j < stops.length - 2 && v > stops[j + 1][0]) j++; const t = Math.max(0, Math.min(1, (v - stops[j][0]) / (stops[j + 1][0] - stops[j][0]))), p = rgb(stops[j][1]), q = rgb(stops[j + 1][1]); return [0, 1, 2].map((c) => Math.round(p[c] + (q[c] - p[c]) * t)); };

/** { ticks: [[figure, 0..1]], at(value) -> 0..1, run: 256 colours, unit, used: [0..1, 0..1] } for one map, or several on one scale. */
export function keyFor(maps, kind, show) {
  const fs = [maps].flat().map((m) => (show === 'actual' ? m.actual : m.a)), lo = Math.min(...fs.map((f) => quantile(f, 0.005))), hi = Math.max(...fs.map((f) => quantile(f, 0.995)));
  const ladder = (marks, cols, ends) => {                     // marks evenly apart, the colours through them
    const n = marks.length, pad = ends ? 0.5 : 0, span = n - 1 + 2 * pad, run = [], at = (v) => {
      let i = 0; while (i < n - 2 && v > marks[i + 1]) i++;
      return Math.max(0, Math.min(1, (i + (v - marks[i]) / (marks[i + 1] - marks[i]) + pad) / span));
    };
    for (let i = 0; i < 256; i++) { const p = (i / 255) * (cols.length - 1), j = Math.min(cols.length - 2, Math.floor(p)), t = p - j, a = rgb(cols[j]), b = rgb(cols[j + 1]); run.push([0, 1, 2].map((c) => Math.round(a[c] + (b[c] - a[c]) * t))); }
    return { ticks: marks.map((v, i) => [v, (i + pad) / span]), at, run };
  };
  if (show === 'actual' && kind.ratio) {
    const marks = MM.find((s) => hi <= s[s.length - 1] * 1.15 && s[0] >= 0) || MM[MM.length - 1];
    return { ...ladder(marks, RAIN, false), unit: 'mm', title: 'mm', used: [0, 1] };
  }
  if (show === 'actual') {
    let a = Math.floor(lo), b = Math.ceil(hi);
    const step = b - a <= 9 ? 1 : 2;
    a = Math.floor(a / step) * step; b = Math.ceil(b / step) * step;
    /* blues to reds over the figures there are, so that valleys and coasts stand out: further to the blue in a cold month, to the red in a warm one */
    const mid = Math.max(0.36, Math.min(0.64, 0.36 + (((a + b) / 2 - 3) / 14) * 0.28)), span = [-12, 34], run = [];
    const reach = Math.max(0.34, Math.min(0.5, (b - a) / 20 + 0.1));
    for (let i = 0; i < 256; i++) run.push(mix(DEG, span[0] + (span[1] - span[0]) * (0.16 + 0.68 * (mid + reach * (2 * (i / 255) - 1)))));
    return { ticks: Array.from({ length: (b - a) / step + 1 }, (_, i) => [a + i * step, (i * step) / (b - a)]), at: (v) => Math.max(0, Math.min(1, (v - a) / (b - a))), run, unit: '°', title: '°C', used: [0, 1] };
  }
  const k = kind.ratio ? 100 : 1, sets = kind.ratio ? SCALES.ratio : kind.days ? SCALES.days : SCALES.temp;
  const marks = sets.find((s) => lo * k >= s[0] - (s[1] - s[0]) / 2 && hi * k <= s[s.length - 1] + (s[1] - s[0]) / 2) || sets[sets.length - 1], l = ladder(marks, kind.pal, true);
  /* only the part of the key that is on the map, a mark beyond it on each side, and always the average */
  const below = marks.filter((v) => v <= Math.min(lo * k, 0 + (kind.ratio ? 100 : 0))).pop() ?? marks[0], above = marks.find((v) => v >= Math.max(hi * k, kind.ratio ? 100 : 0)) ?? marks[marks.length - 1];
  const half = 0.5 / marks.length, p = (v) => l.ticks.find((q) => q[0] === v)[1];
  return { ...l, used: [Math.max(0, p(below) - half), Math.min(1, p(above) + half)], at: (v) => l.at(v * k), unit: kind.ratio ? '%' : kind.days ? '' : '°', title: kind.ratio ? '% of average' : kind.days ? 'days from average' : '°C from average', signed: !kind.ratio };
}

/* ── the words ── */
const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
/** { value: '10.3°C', from: '1.2°C warmer than average', place: 'The warmest year since 1884' } for the UK (or a nation). */
export function headline(map, place = 'UK') {
  const kind = KINDS[map.var], s = map.places[place], m = +map.from.slice(5) - 1, n = map.months, word = periodWord(m, n);
  if (!s) return null;
  const whole = (v) => Math.round(v).toLocaleString('en-GB');
  const value = kind.ratio || kind.days ? `${kind.days && s.value < 20 ? s.value.toFixed(1) : whole(s.value)} ${kind.unit}` : `${s.value.toFixed(1)}°C`;
  let from = '';
  if (s.anom != null) {
    if (kind.ratio) from = `${Math.round(s.anom * 100)}% of average`;
    else if (kind.days) from = Math.abs(s.anom) < 0.5 ? 'About average' : `${Math.abs(s.anom).toFixed(s.anom > -10 && s.anom < 10 ? 1 : 0)} days ${s.anom > 0 ? 'more' : 'fewer'} than average`;
    else from = Math.abs(s.anom) < 0.05 ? 'Average' : `${Math.abs(s.anom).toFixed(1)}°C ${s.anom > 0 ? kind.more : kind.less} than average`;
  }
  const what = s.high ? kind.hi : kind.lo, y = +map.from.slice(0, 4);
  let rank = '';
  const ever = `on record (since ${s.since})`;
  if (s.rank === 1) rank = kind.days ? `The ${what} ${ever}` : `${s.joint ? 'The joint ' : 'The '}${what} ${word} ${ever}`;
  else if (s.rank <= 10) rank = `${s.joint ? 'Joint ' : ''}${ordinal(s.rank)} ${what}${kind.days ? '' : ` ${word}`} ${ever}`;
  else if (s.last && y - s.last >= 5) rank = `The ${what}${kind.days ? '' : ` ${word}`} since ${s.last}`;
  return { value, from, place: rank };
}

/* ── the land ── */
/* National Grid from latitude and longitude, in kilometres (the same sum as server/climate/field.js) */
export function toGrid(lat, lon) {
  const a = 6377563.396, b = 6356256.909, F0 = 0.9996012717, R = Math.PI / 180, e2 = 1 - (b * b) / (a * a), n = (a - b) / (a + b);
  const la = lat * R, l0 = 49 * R, dl = (lon + 2) * R, s = Math.sin(la), c = Math.cos(la), t2 = Math.tan(la) ** 2;
  const nu = (a * F0) / Math.sqrt(1 - e2 * s * s), rho = (a * F0 * (1 - e2)) / (1 - e2 * s * s) ** 1.5, h2 = nu / rho - 1, p = la - l0, q = la + l0;
  const M = b * F0 * ((1 + n + 1.25 * n * n + 1.25 * n ** 3) * p - (3 * n + 3 * n * n + 2.625 * n ** 3) * Math.sin(p) * Math.cos(q)
    + 1.875 * (n * n + n ** 3) * Math.sin(2 * p) * Math.cos(2 * q) - (35 / 24) * n ** 3 * Math.sin(3 * p) * Math.cos(3 * q));
  return [(400000 + nu * c * dl + (nu / 6) * c ** 3 * (nu / rho - t2) * dl ** 3 + (nu / 120) * c ** 5 * (5 - 18 * t2 + t2 * t2 + 14 * h2 - 58 * t2 * h2) * dl ** 5) / 1000,
    (-100000 + M + (nu / 2) * s * c * dl * dl + (nu / 24) * s * c ** 3 * (5 - t2 + 9 * h2) * dl ** 4 + (nu / 720) * s * c ** 5 * (61 - 58 * t2 + t2 * t2) * dl ** 6) / 1000];
}
const UK = new Set(['England', 'Wales', 'Scotland', 'Northern Ireland']);
let land = null;
/** { uk: [{ country, rings }], rest: rings }, every ring [east, north, …] in kilometres of the National Grid. */
export function loadGridLand() {
  land ||= fetch('/geo/uk-ie-counties.json').then((r) => { if (!r.ok) throw new Error('The map could not be loaded'); return r.json(); }).then((raw) => {
    const turn = (ring) => { const o = new Float32Array(ring.length); for (let k = 0; k < ring.length; k += 2) { const [e, n] = toGrid(ring[k + 1], ring[k]); o[k] = e; o[k + 1] = n; } return o; };
    const near = (ring) => { for (let k = 0; k < ring.length; k += 2) if (ring[k] > -14 && ring[k] < 9 && ring[k + 1] > 47 && ring[k + 1] < 63) return true; return false; };
    /* the specks of rock north of Lewis would sit among the words, and only the tips of the Faroes and Norway would show */
    const rock = (r) => { for (let k = 0; k < r.length; k += 2) if (r[k] > 290 || r[k + 1] < 985) return false; return true; }, far = (r) => { for (let k = 1; k < r.length; k += 2) if (r[k] < 1180) return false; return true; };
    return { uk: raw.areas.filter((a) => UK.has(a.country)).map((a) => ({ country: a.country, rings: a.polys.flat().map(turn).filter((r) => !rock(r)) })),
      rest: [...raw.areas.filter((a) => !UK.has(a.country)).flatMap((a) => a.polys.flat()), ...(raw.context || []).flatMap((c) => c.polys.flat()).filter(near)].map(turn).filter((r) => !far(r)) };
  }).catch((e) => { land = null; throw e; });
  return land;
}
function pathOf(rings, X, Y, gap) {
  const p = new Path2D();
  for (const r of rings) {
    let lx = null, ly = null, n = 0;
    for (let k = 0; k < r.length; k += 2) {
      const x = X(r[k]), y = Y(r[k + 1]);
      if (lx !== null && Math.abs(x - lx) < gap && Math.abs(y - ly) < gap && k < r.length - 2) continue;
      if (n++) p.lineTo(x, y); else p.moveTo(x, y);
      lx = x; ly = y;
    }
    if (n) p.closePath();
  }
  return p;
}

/* ── the picture ── */
export const LOOKS = {
  light: { top: '#f7fafd', foot: '#dfe9f3', ink: '#0b1524', soft: '#51617a', faint: '#8494a9', other: '#cfd9e5', otherLine: '#bac7d6', coast: 'rgba(11,21,36,.72)', inner: 'rgba(11,21,36,.13)', shade: 'rgba(28,52,88,.30)', keyLine: 'rgba(11,21,36,.16)' },
  dark: { top: '#0e1a30', foot: '#060c18', ink: '#ffffff', soft: '#b7c5d9', faint: '#7487a3', other: '#1b2a44', otherLine: '#2a3d5d', coast: 'rgba(255,255,255,.80)', inner: 'rgba(6,12,24,.20)', shade: 'rgba(0,0,0,.60)', keyLine: 'rgba(255,255,255,.22)' },
};
const PX = 1.395, EAST0 = 78, TOP = 118;                      // pixels a kilometre; where the grid's corner lies
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

/* the squares carried a little past the coast, so that every headland has a colour */
const wider = new WeakMap();
function spread(map, field) {
  if (wider.has(field)) return wider.get(field);
  const { gw, gh } = map.grid, f = Float32Array.from(field);
  for (let turn = 0; turn < 6; turn++) {
    const was = Float32Array.from(f);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      if (was[i] === was[i]) continue;
      let t = 0, c = 0;
      for (let dy = y ? -1 : 0; dy <= (y < gh - 1 ? 1 : 0); dy++) for (let dx = x ? -1 : 0; dx <= (x < gw - 1 ? 1 : 0); dx++) { const v = was[i + dy * gw + dx]; if (v === v) { t += v; c++; } }
      if (c) f[i] = t / c;
    }
  }
  wider.set(field, f);
  return f;
}
/* the field as a picture of w x h, a soft curve through the squares. view: { px: pixels a kilometre, x, y: where the grid's corner lies } */
function paint(map, field, key, view, w, h) {
  const { gw, gh, cell, west } = map.grid, km = cell / 1000, f = spread(map, field);
  const out = canvas(w, h), ctx = out.getContext('2d'), img = ctx.createImageData(w, h), px = img.data, lut = new Uint8Array(1024 * 3);
  for (let i = 0; i < 1024; i++) { const p = (i / 1023) * 255, j = Math.min(254, Math.floor(p)), t = p - j; for (let c = 0; c < 3; c++) lut[i * 3 + c] = Math.round(key.run[j][c] + (key.run[j + 1][c] - key.run[j][c]) * t); }
  const curve = (t, o) => { o[0] = (1 - t) ** 3 / 6; o[1] = (4 - 6 * t * t + 3 * t ** 3) / 6; o[2] = (1 + 3 * t + 3 * t * t - 3 * t ** 3) / 6; o[3] = t ** 3 / 6; return o; };
  const rows = Int32Array.from({ length: gh }, (_, y) => y * gw), X0 = new Int32Array(w), XW = new Float32Array(w * 4), yw = [0, 0, 0, 0], q4 = [0, 0, 0, 0];
  for (let x = 0; x < w; x++) { const gx = ((x + 0.5 - view.x) / view.px - west / 1000) / km - 0.5, i = Math.floor(gx); X0[x] = i; XW.set(curve(gx - i, q4), x * 4); }
  for (let y = 0; y < h; y++) {
    const gy = (y + 0.5 - view.y) / view.px / km - 0.5, j = Math.floor(gy);
    if (j < -4 || j > gh + 3) continue;
    curve(gy - j, yw);
    for (let x = 0; x < w; x++) {
      const i = X0[x];
      if (i < -4 || i > gw + 3) continue;
      let t = 0, q = 0;
      for (let b = 0; b < 4; b++) { const o = rows[Math.max(0, Math.min(gh - 1, j - 1 + b))]; for (let a = 0; a < 4; a++) { const v = f[o + Math.max(0, Math.min(gw - 1, i - 1 + a))]; if (v === v) { const g = XW[x * 4 + a] * yw[b]; t += v * g; q += g; } } }
      if (q < 0.02) continue;
      const o = (y * w + x) * 4, p = Math.round(key.at(t / q) * 1023) * 3;
      px[o] = lut[p]; px[o + 1] = lut[p + 1]; px[o + 2] = lut[p + 2]; px[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}
/* one map: the UK lifted off the sea, its coast, and its colours cut out along it */
function drawUK(ctx, { map, field, key, geo, view, w, h, T, scale, fine = true }) {
  const N = map.grid.north / 1000, uk = pathOf(geo.uk.flatMap((a) => a.rings), (e) => view.x + e * view.px, (n) => view.y + (N - n) * view.px, fine ? 0.4 : 0.6);
  ctx.lineJoin = 'round';
  ctx.save(); ctx.shadowColor = T.shade; ctx.shadowBlur = (fine ? 34 : 12) * scale; ctx.shadowOffsetY = (fine ? 14 : 5) * scale; ctx.fillStyle = T.coast; ctx.fill(uk); ctx.restore();
  ctx.strokeStyle = T.coast; ctx.lineWidth = (fine ? 1.9 : 1.1) * scale; ctx.stroke(uk);
  const colours = paint(map, field, key, view, w, h), c2 = colours.getContext('2d'), mask = canvas(w, h), mc = mask.getContext('2d');
  mc.lineJoin = 'round'; mc.fill(uk); mc.lineWidth = 0.7 * scale; mc.stroke(uk);
  c2.globalCompositeOperation = 'destination-in'; c2.drawImage(mask, 0, 0);
  if (fine) { c2.globalCompositeOperation = 'source-atop'; c2.strokeStyle = T.inner; c2.lineWidth = scale; c2.lineJoin = 'round'; c2.stroke(uk); }
  ctx.drawImage(colours, 0, 0);
}
const ground = (ctx, T, W, H) => { ctx.setTransform(1, 0, 0, 1, 0, 0); const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, T.top); g.addColorStop(1, T.foot); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); };
const tickWord = (key, v) => (key.signed ? (v === 0 ? 'Average' : `${v > 0 ? '+' : '−'}${Math.abs(v)}${key.unit}`) : key.unit === '%' && v === 100 ? 'Average' : `${v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('en-GB')}${key.unit === 'mm' ? '' : key.unit}`);
/* the key's colours between the two ends of what is used, along a line */
function keyRun(ctx, key, x0, y0, x1, y1) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1), [a, b] = key.used;
  for (let i = 0; i <= 32; i++) { const c = key.run[Math.round((a + ((b - a) * i) / 32) * 255)]; g.addColorStop(i / 32, `rgb(${c.join()})`); }
  return g;
}
const keyTicks = (key) => key.ticks.map(([v, p]) => [v, (p - key.used[0]) / (key.used[1] - key.used[0])]).filter(([, p]) => p > -0.001 && p < 1.001);
function drawLogo(ctx, logo, x, y, q) { if (!logo) return; ctx.save(); ctx.beginPath(); ctx.arc(x + q / 2, y + q / 2, q / 2, 0, 2 * Math.PI); ctx.clip(); ctx.drawImage(logo, x, y, q, q); ctx.restore(); }
function credit(ctx, T, maps, handle, L) {
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = T.ink; ctx.font = `800 30px ${FONT}`; ctx.fillText(handle, L, MAP_H - 62);
  const own = [...new Set(maps.flatMap((m) => m.own || []))];
  ctx.fillStyle = T.faint; ctx.font = `500 16px ${FONT}`;
  ctx.fillText(`Contains Met Office data © Crown copyright · average 1991–2020${own.length ? ` · ${own.length === 1 ? MONTHS[+own[0].slice(5) - 1] : 'latest months'}: our own record, provisional` : ''}`, L, MAP_H - 34);
}

function fit(ctx, text, weight, size, most) {
  let z = size;
  do { ctx.font = `${weight} ${z}px ${FONT}`; if (ctx.measureText(text).width <= most) break; z -= 1; } while (z > 14);
  return z;
}

/** Draws the picture on `ctx`, `scale` times 1080 x 1920. `geo` from loadGridLand, `logo` an image or null. */
export function drawClimateMap(ctx, { map, geo, show = 'anomaly', look = 'light', logo = null, handle = 'myweatheruk.com', scale = 1 }) {
  const T = LOOKS[look], kind = KINDS[map.var], W = Math.round(MAP_W * scale), H = Math.round(MAP_H * scale);
  const how = show === 'actual' && map.actual ? 'actual' : 'anomaly', field = how === 'actual' ? map.actual : map.a, key = keyFor(map, kind, how);
  const y0 = +map.from.slice(0, 4), m0 = +map.from.slice(5) - 1, N = map.grid.north / 1000, view = { px: PX * scale, x: EAST0 * scale, y: TOP * scale };
  ground(ctx, T, W, H);

  /* Ireland, Man and France: there to know where one is, fading towards the edge of the picture */
  const far = canvas(W, H), fc = far.getContext('2d'), rest = pathOf(geo.rest, (e) => view.x + e * view.px, (n) => view.y + (N - n) * view.px, 0.5);
  fc.lineJoin = 'round'; fc.strokeStyle = T.otherLine; fc.lineWidth = 3 * scale; fc.stroke(rest); fc.fillStyle = T.other; fc.fill(rest); fc.strokeStyle = T.other; fc.lineWidth = 0.8 * scale; fc.stroke(rest);
  fc.globalCompositeOperation = 'destination-in';
  const fade = fc.createLinearGradient(0, 0, W, 0); fade.addColorStop(0, 'rgba(0,0,0,.15)'); fade.addColorStop(0.16, '#000'); fade.addColorStop(0.9, '#000'); fade.addColorStop(1, 'rgba(0,0,0,.45)');
  fc.fillStyle = fade; fc.fillRect(0, 0, W, H);
  ctx.drawImage(far, 0, 0);
  drawUK(ctx, { map, field, key, geo, view, w: W, h: H, T, scale });

  /* the words, over the open sea north-west of Scotland */
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  const L = 60, words = headline(map), name = periodName(y0, m0, map.months);
  ctx.fillStyle = kind.accent; fit(ctx, name, 800, 38, 430); ctx.fillText(name, L, 104);
  ctx.fillStyle = T.ink;
  const size = Math.min(...kind.lines.map((t) => fit(ctx, t, 900, 78, 470)));
  ctx.font = `900 ${size}px ${FONT}`;
  let y = 104 + 16 + size * 0.86;
  for (const t of kind.lines) { ctx.fillText(t, L - 3, y); y += size * 0.98; }
  if (words) {
    y += 6;
    ctx.font = `800 40px ${FONT}`; ctx.fillStyle = T.ink; ctx.fillText(`UK ${words.value}`, L, y); y += 38;
    ctx.fillStyle = T.soft;
    for (const t of [words.from, words.place]) if (t) { fit(ctx, t, 600, 25, 420); ctx.fillText(t, L, y); y += 33; }
  }
  drawLogo(ctx, logo, MAP_W - 56 - 118, 62, 118);

  /* the key, upright in the North Sea */
  const ticks = keyTicks(key), kh = Math.max(300, Math.min(520, ticks.length * 62)), kx = 806, ky = 1080 - kh, kw = 24;
  ctx.beginPath(); ctx.roundRect(kx, ky, kw, kh, kw / 2); ctx.fillStyle = keyRun(ctx, key, 0, ky + kh, 0, ky); ctx.fill();
  ctx.strokeStyle = T.keyLine; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = T.soft; ctx.font = `700 22px ${FONT}`; ctx.fillText(key.title, kx - 2, ky - 26);
  ctx.textBaseline = 'middle';
  for (const [v, p] of ticks) {
    const word = tickWord(key, v), mid = word === 'Average';
    ctx.font = `${mid ? 800 : 700} 23px ${FONT}`; ctx.fillStyle = mid ? T.ink : T.soft;
    ctx.fillText(word, kx + kw + 14, ky + kh - Math.max(0.022, Math.min(0.978, p)) * kh);
  }
  credit(ctx, T, [map], handle, L);
}

/** A year as twelve maps on one scale: maps[0..11], null for a month that is not out yet. */
export function drawYearMaps(ctx, { maps, year, geo, show = 'anomaly', look = 'light', logo = null, handle = 'myweatheruk.com', scale = 1, whole = null }) {
  const T = LOOKS[look], there = maps.filter(Boolean), kind = KINDS[there[0].var], W = Math.round(MAP_W * scale), H = Math.round(MAP_H * scale);
  const how = show === 'actual' && there[0].actual ? 'actual' : 'anomaly', key = keyFor(there, kind, how);
  ground(ctx, T, W, H);
  const L = 60, cw = 246, rh = 466, gx = 48, gy = 258, PXS = 0.35;
  const geoLite = geo.lite ||= { uk: geo.uk.map((a) => ({ country: a.country, rings: a.rings.filter((r) => r.length > 24) })) };
  maps.forEach((map, i) => {
    if (!map) return;
    const w = Math.round(cw * scale), h = Math.round(rh * scale), c = canvas(w, h);
    drawUK(c.getContext('2d'), { map, field: how === 'actual' ? map.actual : map.a, key, geo: geoLite, view: { px: PXS * scale, x: 9 * scale, y: 22 * scale }, w, h, T, scale, fine: false });
    ctx.drawImage(c, Math.round((gx + (i % 4) * cw) * scale), Math.round((gy + Math.floor(i / 4) * rh) * scale));
  });
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  ctx.fillStyle = kind.accent; ctx.font = `800 38px ${FONT}`; ctx.fillText(`${year}, month by month`, L, 100);
  ctx.fillStyle = T.ink; fit(ctx, kind.label, 900, 76, 780); ctx.fillText(kind.label, L - 3, 176);
  const sum = whole && headline(whole);
  if (sum) { ctx.fillStyle = T.soft; fit(ctx, `The year: ${[sum.value, sum.from].filter(Boolean).join(', ')}`, 600, 27, 780); ctx.fillText(`The year: ${[sum.value, sum.from[0].toLowerCase() + sum.from.slice(1)].filter(Boolean).join(', ')}`, L, 222); }
  drawLogo(ctx, logo, MAP_W - 56 - 118, 62, 118);
  maps.forEach((map, i) => {
    const x = gx + (i % 4) * cw + 12, y = gy + Math.floor(i / 4) * rh + 34;
    ctx.fillStyle = T.ink; ctx.font = `800 27px ${FONT}`; ctx.fillText(MONTHS[i].slice(0, 3), x, y);
    ctx.fillStyle = T.soft; ctx.font = `700 23px ${FONT}`;
    if (!map) { ctx.fillText('To come', x, y + 30); return; }
    const s = map.places.UK, v = how === 'actual' ? (kind.ratio ? `${Math.round(s.value)} mm` : `${s.value.toFixed(1)}°`) : kind.ratio ? `${Math.round(s.anom * 100)}%` : `${s.anom > 0.049 ? '+' : s.anom < -0.049 ? '−' : ''}${Math.abs(s.anom).toFixed(1)}${kind.days ? '' : '°'}`;
    ctx.fillText(v, x, y + 30);
  });
  const ticks = keyTicks(key), kw = 760, kx = (MAP_W - kw) / 2, ky = 1706, kh = 22;
  ctx.textAlign = 'center'; ctx.fillStyle = T.soft; ctx.font = `700 22px ${FONT}`; ctx.fillText(key.title, MAP_W / 2, ky - 18);
  ctx.beginPath(); ctx.roundRect(kx, ky, kw, kh, kh / 2); ctx.fillStyle = keyRun(ctx, key, kx, 0, kx + kw, 0); ctx.fill(); ctx.strokeStyle = T.keyLine; ctx.lineWidth = 1.5; ctx.stroke();
  for (const [v, p] of ticks) { const word = tickWord(key, v), mid = word === 'Average'; ctx.font = `${mid ? 800 : 700} 21px ${FONT}`; ctx.fillStyle = mid ? T.ink : T.soft; ctx.fillText(word, kx + Math.max(0.02, Math.min(0.98, p)) * kw, ky + kh + 32); }
  credit(ctx, T, there, handle, L);
}
