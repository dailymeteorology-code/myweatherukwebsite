/* MWUK Long Range (30 Nov 2026, at the user's request): the chance of a cold, dry, calm or a mild, wet, windy
   month and three months, for any place in the UK or Europe, worked out by tools/modeldata/mdata/seasonal.py
   from every member of the NMME seasonal models and NOAA CFSv2's runs of the past week, against the observed
   1991-2020 climate. Shown three ways:
     Quick view   one plain line a weather (the UK, a region, or a place picked on the map)
     Likelihood   the boxes the user asked for, as in the Met Office's 3-month outlook: the chance of each
                  category and how many times the normal chance that is
     Maps         the UK or Europe, which way each place leans (or how far from normal), tap for that place */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { geoAzimuthalEqualArea, geoPath } from 'd3-geo';
import { Thermometer, CloudRain, Wind, MapPin, ArrowUp, ArrowDown, ArrowUpDown, Info, X, Loader2 } from 'lucide-react';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MON3 = MONTHS.map((m) => m.slice(0, 3));
const ymName = (ym) => MONTHS[+ym.slice(4) - 1];
const ymShort = (ym) => MON3[+ym.slice(4) - 1];

/* the three weathers, each with its own colours (as the outlook the user showed: blue / red, brown / teal,
   olive / purple), light and strong */
const VARS = {
  t: { name: 'Temperature', icon: Thermometer, lo: 'Cold', hi: 'Mild', loWord: 'colder', hiWord: 'milder',
    loC: ['#B9D5F2', '#3778BD'], hiC: ['#F2C6CE', '#C8435F'], unit: '°C' },
  p: { name: 'Precipitation', icon: CloudRain, lo: 'Dry', hi: 'Wet', loWord: 'drier', hiWord: 'wetter',
    loC: ['#CDB3A6', '#5F3F31'], hiC: ['#C5DDD6', '#4A8A7A'], unit: '%' },
  w: { name: 'Wind speed', icon: Wind, lo: 'Calm', hi: 'Windy', loWord: 'calmer', hiWord: 'windier',
    loC: ['#F0DDA0', '#94782A'], hiC: ['#DCCDE6', '#7B3F9C'], unit: 'm/s' },
};
const MID_C = ['#EDEDEF', '#858591'];

/* places: the UK, its regions (each the mean of its towns) and a few European cities */
const REGIONS = [
  { id: 'uk', name: 'the UK', pts: null },
  { id: 'sco', name: 'Scotland', pts: [[55.86, -4.25], [55.95, -3.19], [57.15, -2.09], [57.48, -4.22], [56.46, -2.97]] },
  { id: 'ni', name: 'Northern Ireland', pts: [[54.6, -5.93], [54.6, -7.3], [55.0, -7.31]] },
  { id: 'wal', name: 'Wales', pts: [[51.48, -3.18], [52.41, -4.08], [53.05, -3.0], [51.62, -3.94]] },
  { id: 'neng', name: 'Northern England', pts: [[53.48, -2.24], [53.8, -1.55], [54.97, -1.61], [54.89, -2.93], [53.74, -0.33]] },
  { id: 'mid', name: 'the Midlands and East', pts: [[52.48, -1.9], [52.95, -1.15], [52.63, 1.3], [52.2, 0.12]] },
  { id: 'seng', name: 'Southern England', pts: [[51.51, -0.13], [51.45, -2.59], [50.9, -1.4], [50.72, -3.53], [51.88, -0.52], [51.28, 1.08]] },
];
REGIONS[0].pts = REGIONS.slice(1).flatMap((r) => r.pts);

/* ── the data ─────────────────────────────────────────────────────────────────────────────────────── */
function decode(b64) {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return a;
}
/* a grid's value (in its own units) at a place: bilinear, the nearest cell with a value at a coast */
function sampler(g, b64, lo, hi, reach = 2) {
  if (!b64) return () => null;
  const a = decode(b64);
  const val = (j, i) => (j < 0 || i < 0 || j >= g.ny || i >= g.nx || a[j * g.nx + i] === g.none ? null : lo + (a[j * g.nx + i] / g.scale) * (hi - lo));
  return (lat, lon) => {
    const x = (lon - g.lon0) / g.d, y = (g.lat0 - lat) / g.d;
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    let s = 0, w = 0;
    for (const [dj, di, ww] of [[0, 0, (1 - fx) * (1 - fy)], [0, 1, fx * (1 - fy)], [1, 0, (1 - fx) * fy], [1, 1, fx * fy]]) {
      const v = val(j + dj, i + di);
      if (v != null && ww > 0) { s += v * ww; w += ww; }
    }
    if (w > 0.2) return s / w;
    for (let r = 1; r <= reach; r++) {                     // a coast: the nearest cell with a value
      let best = null, bd = 1e9;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        const v = val(Math.round(y) + dj, Math.round(x) + di);
        if (v != null && dj * dj + di * di < bd) { bd = dj * dj + di * di; best = v; }
      }
      if (best != null) return best;
    }
    return null;
  };
}
function useSamplers(sea, period, reach = 2) {
  return useMemo(() => {
    if (!sea || !period) return null;
    const g = sea.grid;
    const out = {};
    for (const [k, v] of Object.entries(period.vars)) {
      const [a0, a1] = v.anom_range || [0, 1];
      out[k] = { lo: sampler(g, v.lo, 0, 100, reach), hi: sampler(g, v.hi, 0, 100, reach), anom: sampler(g, v.anom, a0, a1, reach),
        agree: sampler(g, v.agree, 0, 100, reach), sources: v.sources || [] };
    }
    return out;
  }, [sea, period, reach]);
}
/* the three chances at a place (a region: the mean of its towns), rounded to 5 % as the outlook gives them */
function chancesAt(s, place) {
  if (!s) return null;
  const pts = place.pts || [[place.lat, place.lon]];
  let lo = 0, hi = 0, an = 0, ag = 0, n = 0;
  for (const [la, lo_] of pts) {
    const a = s.lo(la, lo_), b = s.hi(la, lo_);
    if (a == null || b == null) continue;
    lo += a; hi += b; an += s.anom(la, lo_) ?? 0; ag += s.agree(la, lo_) ?? 0; n++;
  }
  if (!n) return null;
  lo /= n; hi /= n;
  const r5 = (x) => Math.max(5, Math.round(x / 5) * 5);
  const L = r5(lo), H = r5(hi);
  return { lo: L, mid: 100 - L - H, hi: H, rawLo: lo, rawHi: hi, anom: an / n, agree: ag / n };
}
const ratio = (p, normal) => p / normal;
function lean(c) {
  /* which way it leans, in words, and how sure (from how far above the normal chance) */
  const rl = c.rawLo / 20, rh = c.rawHi / 20;
  const top = Math.max(rl, rh);
  const sure = top >= 1.75 ? 'high' : top >= 1.3 ? 'medium' : 'low';
  if (rl >= 1.2 && rh >= 1.2) return { side: 'both', sure };
  if (top < 1.2) return { side: 'mid', sure };
  return { side: rh > rl ? 'hi' : 'lo', sure };
}

/* ── the likelihood boxes (as the user's pictures: a row a weather, three boxes a row) ───────────────── */
function Arrow({ r, c }) {
  if (r >= 1.15) return <ArrowUp size={26} strokeWidth={3} color={c} aria-label="more likely than normal" />;
  if (r <= 0.85) return <ArrowDown size={26} strokeWidth={3} color={c} aria-label="less likely than normal" />;
  return <ArrowUpDown size={18} strokeWidth={2.6} color={c} aria-label="about the normal chance" />;
}
function LikelihoodRow({ k, c, span, phone }) {
  const V = VARS[k];
  const boxes = [
    { word: V.lo, p: c.lo, r: ratio(c.lo, 20), col: V.loC },
    { word: 'Near average', p: c.mid, r: ratio(c.mid, 60), col: MID_C },
    { word: V.hi, p: c.hi, r: ratio(c.hi, 20), col: V.hiC },
  ];
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 14, fontWeight: 800, margin: '0 0 6px 2px', color: 'var(--sl-ink)' }}>{V.name}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', borderRadius: 4, overflow: 'hidden', border: '5px solid #fff', background: '#fff', gap: 0 }}>
        {boxes.map((b) => (
          <div key={b.word} style={{ display: 'grid', gridTemplateRows: 'auto auto' }}>
            <div style={{ background: b.col[0], textAlign: 'center', padding: phone ? '8px 4px 9px' : '10px 6px 11px' }}>
              <div style={{ fontSize: phone ? 24 : 34, fontWeight: 800, lineHeight: 1, color: b.col[1] }}>{b.p}%</div>
              <div style={{ fontSize: phone ? 10 : 12.5, fontWeight: 500, color: '#333', margin: '4px 0 3px', lineHeight: 1.2 }}>chance the {span} will be</div>
              <div style={{ fontSize: phone ? (b.word.length > 8 ? 13 : 18) : (b.word.length > 8 ? 18 : 27), fontWeight: 800, lineHeight: 1.05, color: b.col[1], textTransform: 'uppercase', letterSpacing: '0.01em' }}>{b.word}</div>
            </div>
            <div style={{ background: b.col[1], color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: phone ? 4 : 10, padding: phone ? '6px 4px' : '8px 6px' }}>
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: phone ? 18 : 28, fontWeight: 800, lineHeight: 1 }}>{b.r.toFixed(1)}×</div>
                <div style={{ fontSize: phone ? 9.5 : 12, fontWeight: 500, opacity: 0.95, marginTop: 2 }}>the normal chance</div>
              </div>
              {!phone && <Arrow r={b.r} c={b.col[0]} />}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── the maps ─────────────────────────────────────────────────────────────────────────────────────── */
let outlines = null;
function useOutlines() {
  const [o, setO] = useState(outlines);
  useEffect(() => {
    if (o) return;
    let live = true;
    Promise.all([import('topojson-client'), import('world-atlas/countries-50m.json')]).then(([tc, w]) => {
      const topo = w.default || w;
      outlines = { countries: tc.mesh(topo, topo.objects.countries, (a, b) => a !== b), land: tc.feature(topo, topo.objects.land || topo.objects.countries) };
      if (live) setO(outlines);
    }).catch(() => {});
    return () => { live = false; };
  }, [o]);
  return o;
}
const VIEWS = {
  uk: { centre: [-3.4, 54.6], span: 1.0, label: 'UK' },
  eu: { centre: [10, 52], span: 4.2, label: 'Europe' },
};
function mix(a, b, f) {
  const p = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const A = p(a), B = p(b);
  return A.map((x, i) => Math.round(x + (B[i] - x) * f));
}
function LeanMap({ sea, period, k, mode, view, light, place, onPick, phone }) {
  const ref = useRef(null);
  const o = useOutlines();
  const W = phone ? 340 : 520, H = phone ? 380 : 520;
  const proj = useMemo(() => {
    const v = VIEWS[view];
    const p = geoAzimuthalEqualArea().rotate([-v.centre[0], -v.centre[1]]).translate([W / 2, H / 2]);
    p.scale((H / (0.21 * v.span)) * 1);
    return p;
  }, [view, W, H]);
  const s = useSamplers(sea, period, 4);
  useEffect(() => {
    const cv = ref.current;
    if (!cv || !s?.[k]) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = W * dpr; cv.height = H * dpr;
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = light ? '#dfe8f1' : '#0b1626';
    ctx.fillRect(0, 0, W, H);
    // the field, drawn at a quarter of the pixels and smoothed up (the grid is 1 degree)
    const step = 3, w = Math.ceil(W / step), h = Math.ceil(H / step);
    const img = ctx.createImageData(w, h);
    const V = VARS[k], S = s[k];
    const [alo, ahi] = period.vars[k].anom_range || [-1, 1];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ll = proj.invert([x * step + step / 2, y * step + step / 2]);
      if (!ll) continue;
      let c = null;
      if (mode === 'lean') {
        const a = S.lo(ll[1], ll[0]), b = S.hi(ll[1], ll[0]);
        if (a == null || b == null) continue;
        const d = (b - a) / 100;                                    // -1..1, mostly within +-0.4
        const f = Math.min(1, Math.abs(d) / 0.35);
        c = Math.abs(d) < 0.03 ? mix(MID_C[0], MID_C[0], 0) : d > 0 ? mix('#f4f4f6', V.hiC[1], 0.15 + 0.85 * f) : mix('#f4f4f6', V.loC[1], 0.15 + 0.85 * f);
      } else {
        const a = S.anom(ll[1], ll[0]);
        if (a == null) continue;
        const span = Math.max(Math.abs(alo), Math.abs(ahi)) * (k === 'p' ? 0.5 : k === 't' ? 0.4 : 0.5);
        const d = Math.max(-1, Math.min(1, a / span));
        c = d > 0 ? mix('#f4f4f6', V.hiC[1], Math.abs(d)) : mix('#f4f4f6', V.loC[1], Math.abs(d));
      }
      const i = (y * w + x) * 4;
      img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 235;
    }
    const off = document.createElement('canvas');
    off.width = w; off.height = h;
    off.getContext('2d').putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // temperature is judged against a land record: drawn on the land only, to the real coast
    ctx.save();
    if (k === 't' && o) { ctx.beginPath(); geoPath(proj, ctx)(o.land); ctx.clip(); }
    ctx.drawImage(off, 0, 0, W, H);
    ctx.restore();
    if (o) {
      const path = geoPath(proj, ctx);
      ctx.beginPath(); path(o.land);
      ctx.strokeStyle = light ? 'rgba(20,30,45,0.85)' : 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1.1; ctx.stroke();
      ctx.beginPath(); path(o.countries);
      ctx.strokeStyle = light ? 'rgba(20,30,45,0.45)' : 'rgba(255,255,255,0.4)'; ctx.lineWidth = 0.7; ctx.stroke();
    }
    if (place?.lat != null) {
      const p = proj([place.lon, place.lat]);
      if (p) {
        ctx.beginPath(); ctx.arc(p[0], p[1], 6, 0, Math.PI * 2);
        ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = '#111'; ctx.stroke();
      }
    }
  }, [s, k, mode, proj, o, light, place, W, H, period]);
  const pick = (e) => {
    const r = ref.current.getBoundingClientRect();
    const ll = proj.invert([((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H]);
    if (ll && ll[1] > 33.5 && ll[1] < 72.5 && ll[0] > -25.5 && ll[0] < 45.5) onPick({ id: 'pt', lat: +ll[1].toFixed(2), lon: +ll[0].toFixed(2) });
  };
  return <canvas ref={ref} onClick={pick} style={{ width: '100%', maxWidth: W, aspectRatio: `${W} / ${H}`, borderRadius: 14, cursor: 'crosshair', display: 'block', margin: '0 auto' }}
    role="img" aria-label={`${VARS[k].name} map of ${VIEWS[view].label}: tap a place to see its chances`} />;
}
function MapKey({ k, mode, period }) {
  const V = VARS[k];
  const g = (a, b) => `linear-gradient(90deg, ${a}, #f4f4f6 50%, ${b})`;
  const r = period.vars[k]?.anom_range || [-1, 1];
  const span = Math.max(Math.abs(r[0]), Math.abs(r[1])) * (k === 'p' ? 0.5 : k === 't' ? 0.4 : 0.5);
  const fmt = (x) => (k === 'p' ? `${x > 0 ? '+' : ''}${Math.round(x)}%` : `${x > 0 ? '+' : ''}${x.toFixed(1)} ${V.unit}`);
  return (
    <div style={{ margin: '8px auto 0', maxWidth: 520 }}>
      <div style={{ height: 10, borderRadius: 99, background: g(V.loC[1], V.hiC[1]) }} />
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, fontWeight: 700, color: 'var(--sl-ink3)', marginTop: 3 }}>
        {mode === 'lean'
          ? <><span>{V.lo} more likely</span><span>Near average</span><span>{V.hi} more likely</span></>
          : <><span>{fmt(-span)}</span><span>Normal</span><span>{fmt(span)}</span></>}
      </div>
    </div>
  );
}

/* ── the quick view ───────────────────────────────────────────────────────────────────────────────── */
function QuickLine({ k, c, when }) {
  const V = VARS[k];
  const Icon = V.icon;
  const l = lean(c);
  const say = l.side === 'hi' ? `${V.hiWord[0].toUpperCase()}${V.hiWord.slice(1)} than normal more likely`
    : l.side === 'lo' ? `${V.loWord[0].toUpperCase()}${V.loWord.slice(1)} than normal more likely`
      : l.side === 'both' ? 'Both extremes a little more likely' : 'Near average most likely';
  const col = l.side === 'hi' ? V.hiC[1] : l.side === 'lo' ? V.loC[1] : '#7d7d89';
  const pc = l.side === 'hi' ? c.hi : l.side === 'lo' ? c.lo : c.mid;
  const r = l.side === 'hi' ? c.hi / 20 : l.side === 'lo' ? c.lo / 20 : c.mid / 60;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '38px minmax(0, 1fr) auto', gap: 10, alignItems: 'center', padding: '9px 0', borderTop: '1px solid var(--sl-line)' }}>
      <span style={{ width: 38, height: 38, borderRadius: 12, display: 'grid', placeItems: 'center', background: col, color: '#fff' }}><Icon size={20} strokeWidth={2.4} /></span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 14.5, fontWeight: 750, color: 'var(--sl-ink)', lineHeight: 1.25 }}>{say}</div>
        <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--sl-ink3)', marginTop: 2 }}>{V.name} · {when} · {l.sure} confidence</div>
      </div>
      <div style={{ textAlign: 'right' }}>
        <div style={{ fontSize: 20, fontWeight: 800, color: col, lineHeight: 1 }}>{pc}%</div>
        <div style={{ fontSize: 11, fontWeight: 650, color: 'var(--sl-ink3)' }}>{r.toFixed(1)}× normal</div>
      </div>
    </div>
  );
}

const INFO = [
  ['What this is', 'MWUK Long Range: the chance that the month ahead, and the three months ahead, turn out cold, near average or mild; dry, near average or wet; calm, near average or windy, anywhere in the UK and Europe.'],
  ['What the categories mean', 'Cold, dry and calm are the lowest fifth of the 1991–2020 climate at that place; mild, wet and windy the highest fifth; near average the three fifths between. So the normal chance is 20%, 60% and 20%, and "2.0× the normal chance" means twice as likely as usual.'],
  ['Where it comes from', 'Every member of the North American Multi-Model Ensemble\'s newest seasonal run (NOAA CPC: CFSv2, CanESM5, GEM5.2-NEMO, NCAR CESM1, NASA GEOS and others), and NOAA CFSv2\'s four runs a day from the past week, the newer counting more. Each model is judged against its own climate, so its biases are removed; each counts as one vote however many members it has.'],
  ['How the chances are made', 'Each member\'s month (or season) is compared with how much that place\'s weather usually varies from year to year (observed 1991–2020: GHCN-CAMS temperature, GPCP rainfall, reanalysis winds at 850 hPa, trend removed). Long-range forecasts come out over-confident, so each chance is drawn part of the way back to normal by how skilful such forecasts have been over Europe: temperature is trusted most, rainfall less, wind least.'],
  ['How to read it', 'A tilt, not a promise: even at 2× the normal chance, a cold season is still less likely than not. Confidence says how far the chances lean. On the maps, the strength of colour is how strongly a place leans; tap anywhere for its own boxes.'],
];

/* ── the whole card ───────────────────────────────────────────────────────────────────────────────── */
export default function Seasonal({ sea, t, phone }) {
  const [span, setSpan] = useState('season');            // 'month' | 'season'
  const [view, setView] = useState('likely');            // 'quick' | 'likely' | 'maps'
  const [placeId, setPlaceId] = useState('uk');
  const [pt, setPt] = useState(null);                    // a place picked on the map
  const [mapK, setMapK] = useState('t');
  const [mapMode, setMapMode] = useState('lean');
  const [mapView, setMapView] = useState('uk');
  const [info, setInfo] = useState(false);
  const period = sea?.periods?.find((p) => p.key === span);
  const s = useSamplers(sea, period);
  const place = placeId === 'pt' && pt ? { ...pt, name: `${pt.lat.toFixed(1)}°N ${Math.abs(pt.lon).toFixed(1)}°${pt.lon < 0 ? 'W' : 'E'}` } : REGIONS.find((r) => r.id === placeId) || REGIONS[0];
  const ch = useMemo(() => (s ? Object.fromEntries(Object.keys(VARS).map((k) => [k, chancesAt(s[k], place)])) : {}), [s, place]);
  if (!sea) return null;
  const when = period ? (period.months.length === 1 ? ymName(period.months[0]) : `${ymShort(period.months[0])}–${ymShort(period.months[period.months.length - 1])}`) : '';
  const word = span === 'month' ? 'month' : 'season';
  const light = t.light;
  const vars = {
    '--sl-ink': t.ink, '--sl-ink2': t.ink2, '--sl-ink3': t.ink3, '--sl-line': light ? 'rgba(11,26,49,0.1)' : 'rgba(255,255,255,0.12)',
  };
  const seg = (on) => ({
    border: 'none', cursor: 'pointer', padding: '7px 12px', borderRadius: 999, fontSize: 12.5, fontWeight: 750, whiteSpace: 'nowrap',
    background: on ? t.on : t.track, color: on ? t.onInk : t.ink2, boxShadow: on ? t.onShadow : 'none',
  });
  const card = { ...t.glass, borderRadius: 22, padding: phone ? '14px 14px 12px' : '16px 18px 14px', minWidth: 0, ...vars };
  const pickPlace = (p) => { setPt(p); setPlaceId('pt'); };
  const monthsRow = sea.months || [];
  return (
    <section style={card}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, fontSize: phone ? 17 : 19, fontWeight: 800, letterSpacing: '-0.015em', color: t.ink }}>MWUK Long Range</h2>
        <button type="button" onClick={() => setInfo((x) => !x)} aria-expanded={info} aria-label="How MWUK Long Range works"
          style={{ border: 'none', cursor: 'pointer', width: 26, height: 26, borderRadius: 99, display: 'grid', placeItems: 'center', background: info ? t.on : t.track, color: info ? t.onInk : t.ink2 }}>
          {info ? <X size={14} /> : <Info size={14} />}
        </button>
        <span style={{ marginLeft: 'auto', fontSize: 11.5, fontWeight: 650, color: t.ink3 }}>
          Updated {new Date(sea.updated).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })}
        </span>
      </div>
      <p style={{ margin: '3px 0 10px', fontSize: 12.5, lineHeight: 1.45, color: t.ink2 }}>
        How likely a cold or mild, dry or wet, calm or windy {span === 'month' ? 'month' : 'three months'} is, against the normal chance (1991–2020), from {sea.nmme?.models?.length || 0} seasonal models and {sea.cfs?.runs || 0} recent CFSv2 runs.
      </p>
      {info && (
        <div style={{ margin: '0 0 12px', padding: '10px 12px', borderRadius: 14, background: t.track }}>
          {INFO.map(([h, b]) => (
            <div key={h} style={{ margin: '0 0 8px' }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: t.ink }}>{h}</div>
              <div style={{ fontSize: 12.5, lineHeight: 1.5, color: t.ink2 }}>{b}</div>
            </div>
          ))}
        </div>
      )}
      {/* one row: when, what, how */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <span role="group" aria-label="Which period" style={{ display: 'inline-flex', gap: 4 }}>
          {[['month', `Next month (${ymShort(sea.periods[0].months[0])})`], ['season', `Next 3 months (${sea.periods[1] ? `${ymShort(sea.periods[1].months[0])}–${ymShort(sea.periods[1].months[2])}` : ''})`]].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={span === k} onClick={() => setSpan(k)} style={seg(span === k)}>{l}</button>
          ))}
        </span>
        <span role="group" aria-label="How to show it" style={{ display: 'inline-flex', gap: 4, marginLeft: phone ? 0 : 'auto' }}>
          {[['quick', 'Quick view'], ['likely', 'Likelihood'], ['maps', 'Maps']].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} style={seg(view === k)}>{l}</button>
          ))}
        </span>
      </div>
      {view !== 'maps' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
          <MapPin size={15} color={t.ink3} />
          <select value={placeId} onChange={(e) => setPlaceId(e.target.value)} aria-label="Where"
            style={{ font: 'inherit', fontSize: 13, fontWeight: 700, padding: '6px 10px', borderRadius: 10, border: 'none', background: t.track, color: t.ink }}>
            {REGIONS.map((r) => <option key={r.id} value={r.id}>{r.id === 'uk' ? 'The whole UK' : r.name}</option>)}
            {pt && <option value="pt">The place picked on the map</option>}
          </select>
          <span style={{ fontSize: 12, color: t.ink3 }}>or pick anywhere on the Maps</span>
        </div>
      )}
      {!period && <p style={{ fontSize: 13, color: t.ink2 }}>No forecast for this period yet.</p>}
      {period && view === 'quick' && (
        <div>
          <div style={{ fontSize: 15, fontWeight: 800, color: t.ink, margin: '2px 0 4px' }}>{when} for {place.name}</div>
          {Object.keys(VARS).map((k) => ch[k] && <QuickLine key={k} k={k} c={ch[k]} when={when} />)}
          {/* the months one by one */}
          {span === 'season' && monthsRow.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: t.ink3, margin: '4px 0 6px' }}>Month by month</div>
              <MonthStrip sea={sea} place={place} t={t} />
            </div>
          )}
        </div>
      )}
      {period && view === 'likely' && (
        <div style={{ background: light ? '#d8d8d8' : 'rgba(216,216,216,0.96)', borderRadius: 14, padding: phone ? '12px 10px 2px' : '16px 18px 6px', '--sl-ink': '#2b2b2b' }}>
          <div style={{ fontSize: phone ? 17 : 22, fontWeight: 800, color: '#2b2b2b', margin: '0 0 10px 2px' }}>
            {span === 'month' ? '1-month' : '3-month'} likelihood of impact <span style={{ fontWeight: 600, fontSize: phone ? 12.5 : 14, color: '#555' }}>· {when} · {place.name}</span>
          </div>
          {Object.keys(VARS).map((k) => ch[k] && <LikelihoodRow key={k} k={k} c={ch[k]} span={word} phone={phone} />)}
        </div>
      )}
      {period && view === 'maps' && (
        <div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            <span role="group" aria-label="Weather" style={{ display: 'inline-flex', gap: 4 }}>
              {Object.entries(VARS).map(([k, V]) => <button key={k} type="button" aria-pressed={mapK === k} onClick={() => setMapK(k)} style={seg(mapK === k)}>{V.name}</button>)}
            </span>
            <span role="group" aria-label="Area" style={{ display: 'inline-flex', gap: 4 }}>
              {Object.entries(VIEWS).map(([k, v]) => <button key={k} type="button" aria-pressed={mapView === k} onClick={() => setMapView(k)} style={seg(mapView === k)}>{v.label}</button>)}
            </span>
            <span role="group" aria-label="Show" style={{ display: 'inline-flex', gap: 4 }}>
              {[['lean', 'Which way it leans'], ['anom', 'Difference from normal']].map(([k, l]) => <button key={k} type="button" aria-pressed={mapMode === k} onClick={() => setMapMode(k)} style={seg(mapMode === k)}>{l}</button>)}
            </span>
          </div>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: phone ? '1fr' : 'minmax(0, 1.2fr) minmax(260px, 1fr)', alignItems: 'start' }}>
            <div>
              <LeanMap sea={sea} period={period} k={mapK} mode={mapMode} view={mapView} light={light} place={placeId === 'pt' ? pt : null} onPick={pickPlace} phone={phone} />
              <MapKey k={mapK} mode={mapMode} period={period} />
              {mapK === 't' && <p style={{ fontSize: 11.5, color: t.ink3, margin: '6px 0 0', textAlign: 'center' }}>Temperature is over land only (the observed climate it is judged against is a land record).</p>}
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 800, color: t.ink, marginBottom: 2 }}>{placeId === 'pt' && pt ? `At ${place.name}` : 'Tap the map for any place'}</div>
              {placeId === 'pt' && pt && Object.keys(VARS).map((k) => ch[k] && <QuickLine key={k} k={k} c={ch[k]} when={when} />)}
              {!(placeId === 'pt' && pt) && <p style={{ fontSize: 12.5, color: t.ink2, lineHeight: 1.5 }}>Its chances appear here, and in Quick view and Likelihood.</p>}
            </div>
          </div>
        </div>
      )}
      <p style={{ margin: '10px 0 0', fontSize: 11.5, lineHeight: 1.45, color: t.ink3 }}>
        NMME {sea.nmme?.init ? `${MON3[+sea.nmme.init.slice(4, 6) - 1]} ${sea.nmme.init.slice(0, 4)}` : ''} ({(sea.nmme?.models || []).map((m) => m.replace(/_/g, ' ')).join(', ')}) · NOAA CFSv2 {sea.cfs?.runs || 0} runs to {sea.cfs?.newest ? `${sea.cfs.newest.slice(8, 10)}/${sea.cfs.newest.slice(5, 7)} ${sea.cfs.newest.slice(11, 13)}Z` : '—'} · normal 1991–2020 (GHCN-CAMS, GPCP, NCEP/NCAR) · NOAA, keyless
      </p>
    </section>
  );
}

function MonthStrip({ sea, place, t }) {
  const rows = useMemo(() => (sea.months || []).map((p) => {
    const g = sea.grid;
    const out = { ym: p.months[0] };
    for (const [k, v] of Object.entries(p.vars)) {
      out[k] = chancesAt({ lo: sampler(g, v.lo, 0, 100), hi: sampler(g, v.hi, 0, 100), anom: sampler(g, v.anom, ...(v.anom_range || [0, 1])), agree: () => 0 }, place);
    }
    return out;
  }), [sea, place]);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
      {rows.map((r) => (
        <div key={r.ym} style={{ borderRadius: 14, padding: '8px 10px', background: t.track }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: t.ink, marginBottom: 4 }}>{ymName(r.ym)}</div>
          {Object.keys(VARS).map((k) => {
            const c = r[k];
            if (!c) return null;
            const l = lean(c), V = VARS[k];
            const w = l.side === 'hi' ? V.hi : l.side === 'lo' ? V.lo : 'Near avg';
            const col = l.side === 'hi' ? V.hiC[1] : l.side === 'lo' ? V.loC[1] : t.ink3;
            const p = l.side === 'hi' ? c.hi : l.side === 'lo' ? c.lo : c.mid;
            return (
              <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 12, fontWeight: 700, color: col, padding: '2px 0' }}>
                <span style={{ color: t.ink3, fontWeight: 600 }}>{V.name.split(' ')[0]}</span><span>{w} {p}%</span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function SeasonalLoading({ t }) {
  return <div style={{ ...t.glass, borderRadius: 22, padding: 14, display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: t.ink2 }}><Loader2 className="animate-spin" size={16} />MWUK Long Range is being made…</div>;
}
