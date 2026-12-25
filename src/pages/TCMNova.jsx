/* ════════════════════════════════════════════════════════════════════════════
   TCM NOVA — the thunderstorm model page.
   ────────────────────────────────────────────────────────────────────────────
   Every number comes from the NOVA runs served by server/tcmNova.js, nothing
   from Open-Meteo.

   Three products, never mixed:
     TCM Main Run    2 km, 03/09/15/21 UK time, AWS multi-model blend, for the UK and Ireland
     the same for Europe (`europe`), 10 km: an engine of its own (tools/tcm-nova/nova/europe/), picked with the area switch. Its
                     map goes from the Sahel to the Arctic, and is looked at as Europe or as North Africa (lib/novaAreas.js)
                     and of both, every hour in between, a run for every half hour of the next twelve hours and every hour
                     after them (tools/tcm-nova/nova/hourly.py), which is what the page opens on
     TCM Hyper-Short 1.5 km, a run for every radar picture, 24 h ahead: radar, lightning, the latest UKV; a model of its own in the
                     page's bar, at /TCMHyper
   Switching product changes the API path the page reads from, not just a label.
   A day opens as its whole-day map; the row under the map (components/tcm/hourRow.jsx) has a bar for every single time.
   The times are VALID times; the run on show is named apart from them
   ("Latest run: 15:00 today"), and a run still to come only under Run status.
   Any run there has been can be picked (components/tcm/runList.jsx, lib/novaRuns.js).
   The day or hour on the map, the layer and the run stay as they are when the run or
   the area is changed, where the other one has them.
   The page itself (the bar, the layers beside the map, the days and hours at its
   foot, the sections below) is components/tcm/stormFrame.jsx, shared with MWUK
   FROST's view (TCMFrost.jsx).
   ════════════════════════════════════════════════════════════════════════════ */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import L from 'leaflet';
import { runLine, runWhen } from '@/lib/runWords';
import { SHADES, SPANS, paintStrikes, strikeWords } from '@/lib/stormStrikes';
import { useStormStrikes, useStrikeLayer } from '@/components/tcm/strikeOverlay';
import { AREAS, STORM_AREAS, areaOf } from '@/lib/stormArea';
import { inArea, reachesArea, within } from '@/lib/novaAreas';
import { paint, ready } from '@/lib/outlookPaint';
import { GROUPS, keyItems, layerOf, pctText, valueText } from '@/lib/stormLayers';
import { NAMES_DAY_KM2, RISKS, inPct, levelOfRisk, riskMap } from '@/lib/stormRisk';
import { showOn } from '@/components/tcm/outlookLayer';
import { KeyWords } from '@/components/tcm/riskWords';
import { INGREDIENTS } from '@/components/tcm/europeLayers';
import {
  HyperHow, HyperTrack, PlaceBars, barsOf, lookOf, placeWords, tracksNow, useHyperClock, useHyperMap, useHyperPlace, useHyperPlay, useHyperRead, useHyperWords, useStormTracks,
} from '@/components/tcm/hyperView';
import { momentsOf } from '@/lib/hyperRun';
import { Act, Areas, Bar, Days, Field, Frame, Key, Layers, More, Now, Past, RunField, Say, Seg, Sep, Spot, Steps, StyleSeg, Title, ZoomStrip, useStormMap, useStormPage } from '@/components/tcm/stormFrame';
import { useMapStyle } from '@/components/tcm/mapStyle';
import { HourRow, levelOfTime } from '@/components/tcm/hourRow';
import { anyTime, isChance, isHourly, meansDay, reachOf, threeHours } from '@/lib/novaChance';
import { frameNear, heldField, idAt, listRuns, newerRun, novaFetch, olderRuns, openRun, readField, sameRun, timeOf } from '@/lib/novaRuns';
import { chancesOf, hasField, novaField, readAhead, withRisk } from '@/lib/tcmApp';
import { laidIn, shownOf, twinOf } from '@/lib/novaAround';
import { AGAIN, LOST } from '@/lib/reach';
import { Database, Download, Loader2, Route, Zap } from 'lucide-react';

/* what each is called on a saved picture, and how it is made, in a sentence */
const PRODUCTS = {
  main: { label: 'TCM Main Run', made: 'A new run is made every hour, from seven models at 2 km, the UKV’s own lightning and the lightning of the last three hours.' },
  europe: { label: 'TCM Main Run', made: 'A new run is made every hour at 10 km, from five models and four ensembles, with the ground, the season and the usual lightning of every place.' },
  hyper: { label: 'TCM Hyper-Short', made: 'A new run is made every 15 minutes at 1.5 km, from the radar and the lightning, handing over to the latest UKV. It goes 24 hours ahead.' },
};

/* the layers listed first beside the map, with the highest value of each */
const HAZARDS = [
  ['risk', 'Thunderstorm risk'], ['p_thunder', 'Lightning within 25 miles'], ['p_lightning', 'Lightning within 6 miles'], ['p_severe', 'Any severe weather'], ['p_hail', 'Hail, 2 cm or more'],
  ['p_wind_damaging', 'Damaging gusts'], ['p_tornado_env', 'Tornado set-up'], ['p_supercell', 'Supercells'], ['p_heavy_rain', 'Heavy rain'],
];

/* Hyper-Short's own layers, which play smoothly from one time to the next (components/tcm/hyperView.jsx); its other layers show
   one time, as the Main Run's do */
const HYPER_DRAWN = { precip: 'rain', risk: 'risk', p_rain: 'p_rain', p_heavy_rain: 'p_heavy_rain', p_thunder: 'p_thunder', p_lightning: 'p_lightning', p_hail_any: 'p_hail_any', p_hail: 'p_hail', p_wind_damaging: 'p_wind_damaging' };
const NO_MOMENTS = [];
/* what the storm maps and Hyper-Short open on */
const FIRST_LAYER = { storm: 'risk', hyper: 'precip' };

/* ── helpers ─────────────────────────────────────────────────────────────── */
const london = (iso, opts) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', ...opts });
const hhmm = (iso) => london(iso, { hour: '2-digit', minute: '2-digit' });
const dayName = (iso) => london(iso, { weekday: 'short', day: 'numeric', month: 'short' });
const ukDay = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });

/* ── combining hours ─────────────────────────────────────────────────────── */
/* the levels in words, and what a day is called */
const NONE = '#94a3b8';
const levelWords = (n) => (n >= 1 ? { word: RISKS[n - 1].word, colour: RISKS[n - 1].colour, title: `${RISKS[n - 1].word} thunderstorm risk` } : { word: 'No risk', colour: NONE, title: 'No significant thunderstorm risk' });
const weekday = (iso) => london(iso, { weekday: 'short' });
/* what is under the mouse, in words. three: on the map of an hour, what turns its chance into that of the three hours round it, by
   which its risk is told */
function hoverText(h, layer, { combine, avg, any, rain, three }) {
  const value = `${avg ? 'avg ' : ''}${layer.text ? (combine ? layer.counted : layer.text)(h.v) : valueText(h.v, layer)}`;
  const p = three && h.p > 0 ? three(h.p) : h.p, s = p === h.p ? h.s : Math.min(1, (h.s * p) / h.p), long = three ? ' in three hours' : '';
  const chances = layer.risk && Number.isFinite(h.p) ? ` · Lightning ${three ? `${pctText(h.p)} in the hour, ` : ''}${pctText(p)}${long}${s >= 0.005 ? ` · Severe storms ${pctText(s)}${long}` : ''}` : '';
  const kind = rain && h.v >= 0.1 && h.snow > 0.25 ? (h.snow > 0.7 ? ' snow' : ' sleet') : '';
  const when = h.when ? `, ${any ? 'likeliest about' : 'at'} ${weekday(h.when)} ${hhmm(h.when)}` : '';
  return `${value}${kind}${when}${chances} · ${h.lat.toFixed(2)}, ${h.lon.toFixed(2)}`;
}
const stamp = (iso) => london(iso, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(/[^0-9A-Za-z]/g, '');
const fmtArea = (km2) => (km2 >= 1e6 ? `${(km2 / 1e6).toFixed(1)} million km²` : km2 >= 1e4 ? `${Math.round(km2 / 1000)}k km²` : `${km2 >= 1000 ? Math.round(km2 / 100) * 100 : Math.round(km2)} km²`);
const howText = (field, how, layer, any) => (field === 'precip_accum' ? 'Total that falls in the window'
  : how === 'mean' ? 'Average over the window' : any ? (layer.risk ? 'Risk at any time in the window' : 'Chance at any time in the window')
    : layer.low ? 'Lowest at any time in the window' : `Highest ${layer.pct ? 'chance' : 'value'} at any time in the window`);

/* from slot i, every frame up to `hours` later */
function spanFrom(slots, i, hours) {
  const a = slots[Math.max(0, i)];
  if (!a) return { from: 0, to: 0 };
  const inside = slots.filter((x) => x.t >= a.t && x.t <= a.t + hours * 36e5);
  return { from: a.t, to: inside[inside.length - 1].t };
}

/* One field over a window of frames, cell by cell: the peak (and which frame it came in) or the
   average; for a chance (`any`) the chance at any time in the window, as the model makes a day's
   map from its hours (lib/novaChance.js), and the likeliest frame. Accumulated rain is the total
   that falls inside the window instead. */
async function combineFrames({ product, manifest, win, field, layer, how, any, alive, onProgress }) {
  const n = manifest.grid.nx * manifest.grid.ny, uneven = product === 'hyper' || isHourly(manifest);         // the times are not all as far apart
  if (field === 'risk') {
    /* made as a whole day's is: from the chance of lightning and that of severe weather, each put together first */
    const both = manifest.fields.p_severe ? 2 : 1, one = (f, k) => combineFrames({ product, manifest, win, field: f, layer: layerOf(product, f), how, any, alive, onProgress: (d, of) => onProgress(k * of + d, both * of) });
    const p = await one('p_thunder', 0), s = both > 1 && alive() ? await one('p_severe', 1) : null;
    return { data: riskMap(p.data, s?.data || null), at: p.at, chances: [p.data, s?.data || null] };
  }
  if (field === 'precip_accum') {
    /* the running total at the end less the total before the window: a run of three-hourly maps holds each one's
       rate over its 3 h (the whole-day totals add the same way), the others count on from time to time */
    const all = (manifest.frames || []).filter((f) => f.valid).sort((x, y) => x.lead_min - y.lead_min);
    const i0 = all.findIndex((f) => f.lead_min === win[0].lead_min);
    const base = uneven && win.length > 1 ? win[0] : all[i0 - 1] || null;
    const [end, start] = await Promise.all([heldField(manifest, field, { lead: win[win.length - 1].lead_min }),
      base ? heldField(manifest, field, { lead: base.lead_min }) : null]);
    onProgress(win.length, win.length);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i += 1) out[i] = Math.max(0, end[i] - (start ? start[i] : 0));
    return { data: out, at: null };
  }
  const { low, of } = layer;
  const out = new Float32Array(n).fill(NaN);
  const cnt = how === 'mean' ? new Float32Array(n) : null;
  /* an average counts every frame by the time it stands for: they are closer together at first than later on */
  const mins = win.map((f) => f.lead_min), last = mins.length - 1;
  const share = mins.map((_, j) => (uneven && last > 0 ? (mins[Math.min(last, j + 1)] - mins[Math.max(0, j - 1)]) / 2 : 1));
  const at = cnt ? null : new Uint8Array(n).fill(255);
  const fold = (a, j) => {
    for (let i = 0; i < n; i += 1) {
      const v = of ? of(a[i]) : a[i];
      if (!Number.isFinite(v)) continue;
      if (cnt) { out[i] = (cnt[i] ? out[i] : 0) + v * share[j]; cnt[i] += share[j]; } else if (at[i] === 255 || (low ? v < out[i] : v > out[i]) || (v === out[i] && j < at[i])) { out[i] = v; at[i] = j; }
    }
  };
  let next = 0, done = 0;
  const worker = async () => {
    while (next < win.length && alive()) {
      const j = next; next += 1;
      const a = await heldField(manifest, field, { lead: win[j].lead_min });
      if (!alive()) return;
      fold(a, j); done += 1; onProgress(done, win.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (cnt) for (let i = 0; i < n; i += 1) if (cnt[i]) out[i] /= cnt[i];
  if (!any || !alive()) return { data: out, at };
  /* the hours of one whole day: the run has its map already */
  const leads = win.map((f) => f.lead_min), whole = (manifest.days || []).find((d) => d.fields?.includes(field) && d.lead_min?.length === leads.length && d.lead_min.every((l, i) => l === leads[i]));
  if (whole) return { data: await readField(manifest, field, { day: whole.date, own: true }), at };
  /* of many half hours the full ones do, each for the hour round it */
  const few = isHourly(manifest) && leads.length > 14 ? leads.filter((l, i) => l % 60 === 0 || i === 0 || i === last) : leads;
  return { data: await anyTime(manifest, field, few, (l, f) => heldField(manifest, f, { lead: l })), at };
}

/* the extreme anywhere on the map of a combined field, when it came, and the area at each risk level or above. inside: which of its cells
   count (lib/novaAreas.js; null: all) */
function windowStats(combo, layer, inside = null) {
  const { data, at, times, grid } = combo, { low, look: { place, colours, key } } = layer;
  let best = NaN, bi = -1;
  const count = new Float64Array(key ? colours.length : 0);
  for (let i = 0; i < data.length; i += 1) {
    const v = data[i];
    if (!Number.isFinite(v) || (inside && !inside(i))) continue;
    if (bi < 0 || (low ? v < best : v > best)) { best = v; bi = i; }
    const q = key ? Math.min(colours.length, Math.floor(place(v) + 1e-6)) : 0;
    if (q >= 1) count[q - 1] += 1;
  }
  for (let q = count.length - 2; q >= 0; q -= 1) count[q] += count[q + 1];          // this level or higher
  const cell = grid.cell_area_km2 || (grid.dx_m / 1000) ** 2;
  return { best: bi < 0 ? null : best, when: at && bi >= 0 && at[bi] !== 255 ? times[at[bi]] : null, areas: Array.from(count, (c) => c * cell) };
}

/* ── the combined window as a 1080×1920 image ────────────────────────────── */
const mercX = (lon) => (lon + 180) / 360;
const mercY = (lat) => (1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2;      // 0 = top of the world
const loadImg = (src, cors) => new Promise((ok) => {
  const im = new Image();
  if (cors) im.crossOrigin = 'anonymous';
  im.onload = () => ok(im); im.onerror = () => ok(null);
  im.src = src;
});
const greyTile = (part, z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_${part}/MapServer/tile/${z}/${y}/${x}`;
const FONT = "Inter, 'Segoe UI', system-ui, sans-serif";

async function saveWindowPng({ field, area, title, lines, layer, strikes = null, strikeText = null, footer, file }) {
  const W = 1080, H = 1920, MY = 250, MH = 1450;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
  /* the map, full width: the area centred, grey base, the field, then place names */
  const [[south, west], [north, east]] = area.frame;
  const bx0 = mercX(west), bx1 = mercX(east), by0 = mercY(north), by1 = mercY(south);
  const sc = Math.min(W / (bx1 - bx0), MH / (by1 - by0));                    // px per world unit
  const vx0 = (bx0 + bx1) / 2 - W / 2 / sc, vy0 = (by0 + by1) / 2 - MH / 2 / sc;
  const z = Math.min(9, Math.ceil(Math.log2(sc / 256))), n = 2 ** z, tp = sc / n;
  const X = (u) => (u - vx0) * sc, Y = (u) => MY + (u - vy0) * sc;
  const tiles = (part) => {
    const jobs = [];
    for (let ty = Math.floor(vy0 * n); ty < (vy0 + MH / sc) * n; ty += 1) {
      for (let tx = Math.floor(vx0 * n); tx < (vx0 + W / sc) * n; tx += 1) jobs.push(loadImg(greyTile(part, z, tx, ty), true).then((im) => ({ im, tx, ty })));
    }
    return Promise.all(jobs);
  };
  const [base, names, logo] = await Promise.all([tiles('Base'), tiles('Reference'), loadImg('/logo.png', false)]);
  const draw = (list) => list.forEach(({ im, tx, ty }) => { if (im) ctx.drawImage(im, X(tx / n), Y(ty / n), tp + 0.6, tp + 0.6); });
  ctx.save();
  ctx.beginPath(); ctx.rect(0, MY, W, MH); ctx.clip();
  ctx.fillStyle = '#e5e7eb'; ctx.fillRect(0, MY, W, MH);
  draw(base);
  ctx.drawImage(paint(field, { x0: vx0, y0: vy0, scale: sc }, W, MH, { line: 2.6 }), 0, MY);
  if (strikes?.t.length) paintStrikes(ctx, strikes, { ax: sc, bx: -vx0 * sc, ay: sc, by: MY - vy0 * sc }, { W, H, k: 2.1 });
  draw(names);
  ctx.restore();
  /* the title, the window and how it was combined; the logo top right */
  let right = W - 56;
  if (logo) {
    const h = 112, w = Math.min(320, (h * logo.width) / logo.height);
    ctx.drawImage(logo, W - 56 - w, 58, w, (w * logo.height) / logo.width);
    right = W - 56 - w - 32;
  }
  const fit = (text, weight, size) => {
    let px = size;
    do { ctx.font = `${weight} ${px}px ${FONT}`; px -= 2; } while (ctx.measureText(text).width > right - 56 && px > 18);
  };
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#0f172a'; fit(title, 900, 60); ctx.fillText(title, 56, 118);
  ctx.fillStyle = '#334155'; fit(lines[0], 700, 34); ctx.fillText(lines[0], 56, 168);
  ctx.fillStyle = '#64748b'; fit(lines[1], 500, 27); ctx.fillText(lines[1], 56, 210);
  /* the key */
  const items = keyItems(layer, false);
  ctx.fillStyle = '#0f172a'; ctx.font = `800 26px ${FONT}`;
  ctx.fillText(layer.risk ? 'Risk level' : `${layer.label}${!layer.pct && layer.unit ? ` (${layer.unit})` : ''}`, 56, MY + MH + 52);
  let kx = 56, ky = MY + MH + 76;
  ctx.font = `700 24px ${FONT}`;
  for (const { css, label } of items) {
    const w = 32 + 9 + ctx.measureText(label).width + 22;
    if (kx + w > W - 56) { kx = 56; ky += 42; }
    ctx.fillStyle = css;
    ctx.fillRect(kx, ky, 32, 26);
    ctx.fillStyle = '#334155'; ctx.fillText(label, kx + 41, ky + 22);
    kx += w;
  }
  ctx.fillStyle = '#94a3b8'; ctx.font = `600 22px ${FONT}`;
  ctx.fillText(footer, 56, H - 34);
  if (strikes?.t.length && strikeText) { ctx.textAlign = 'right'; ctx.fillStyle = '#334155'; ctx.font = `700 24px ${FONT}`; ctx.fillText(`Lightning: ${strikeText.count} ${strikeText.when}`, W - 56, MY + MH + 52); ctx.textAlign = 'left'; }
  const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('the image could not be made');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = file;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/* ── data hooks ──────────────────────────────────────────────────────────── */
/* A product's runs, newest first, the newest one's manifest and the job's status, read again every two minutes (the manifest, which
   is large, only when there is a newer one). What was read of the other products stays, so going back to one shows it at once. */
const NO_RUNS = [];
function useRuns(product) {
  const [got, setGot] = useState({}), now = useRef(got);
  now.current = got;
  const load = useCallback(async () => {
    let lost = false;
    const list = listRuns(product).catch((e) => { lost = !!e.lost; return null; }), have = now.current[product]?.latest;
    const newest = newerRun(product, have, list).then((m) => m && withRisk(m)).catch(() => null);
    const [runs, latest, status] = await Promise.all([list, newest, novaFetch(`/api/nova/${product}/status`).then((x) => (x.ok ? x.json() : null)).catch(() => null)]);
    setGot((g) => {
      const was = g[product] || {};
      return { ...g, [product]: { runs: runs || was.runs, latest: latest && !sameRun(latest, was.latest) ? latest : was.latest, status: status || was.status, read: true, lost } };
    });
  }, [product]);
  useEffect(() => { load(); const t = setInterval(load, 120000); return () => clearInterval(t); }, [load]);
  const mine = got[product], { runs = NO_RUNS, latest = null, status = null, read = false, lost = false } = mine || {};
  /* the connection is gone: asked again soon, until it is back */
  useEffect(() => { if (!mine?.lost) return undefined; const t = setTimeout(load, AGAIN); return () => clearTimeout(t); }, [mine, load]);
  return { runs, latest, status, read, lost, reload: load };
}
/* A run that is not the latest, by the time it was made for (ms; null: none wanted): { id, run }, { id, error }, or { id } while it is
   read. id: its name among the full runs, which names the time for any of them. */
function useOldRun(product, t) {
  const [got, setGot] = useState(null), id = t && idAt(product, t);
  useEffect(() => {
    if (!id) return undefined;
    let alive = true;
    openRun(product, timeOf(id)).then(withRisk).then((run) => alive && setGot({ id, run })).catch((e) => alive && setGot({ id, error: e.message || 'This run could not be read' }));
    return () => { alive = false; };
  }, [product, id]);
  return !id ? null : got?.id === id ? got : { id };
}
/* Europe's run to carry the UK's map on with past its edge (lib/novaAround.js): the one of the same time, or the last before it
   while that one is still being made. null: none wanted, or not read yet. */
function useBeyond(manifest) {
  const [got, setGot] = useState(null), t = manifest ? timeOf(manifest.run_id) : null;
  useEffect(() => {
    if (!t) return undefined;
    let alive = true, again;
    const look = async () => {
      const last = (await listRuns('europe').catch(() => [])).find((r) => r.at <= t);
      const run = await openRun('europe', last && t - last.at <= 3 * 36e5 ? last.at : t).then(withRisk).catch(() => null);
      if (!alive || !run) return;
      setGot((g) => (g?.t === t && sameRun(g.run, run) ? g : { t, run }));
      if (timeOf(run.run_id) < t) again = setTimeout(look, 180000);
    };
    look();
    return () => { alive = false; clearTimeout(again); };
  }, [t]);
  return t && got?.t === t ? got.run : null;
}

/* ── map ─────────────────────────────────────────────────────────────────── */
/* One frame (or one whole day) of one field. While hours are being combined (`combining`) it
   fetches nothing and shows `combined`, the field the page made, once it is ready. */
function NovaMap({ product, region, manifest, lead, day = null, layerKey, layer, style, dark, onHover, strikes = null, combining = false, combined = null, busyText = null, leadH = 0, hyper = null, beyond = null }) {
  const overlay = useRef(null), dataRef = useRef(null), hy = useRef(null), pin = useRef(null);
  const drawn = hyper?.drawn && !combining ? hyper.drawn : null;           // which of Hyper-Short's own layers is on show
  hy.current = hyper;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null), [tries, setTries] = useState(0);
  const [got, setGot] = useState(null);                                    // the field read, and which layer it is
  const [el, map, go] = useStormMap((m) => m.on('click', (e) => hy.current?.onPick({ lat: e.latlng.lat, lon: e.latlng.lng })).on('mousemove', (e) => {
    if (hy.current?.drawn && !dataRef.current) {
      const { lat, lng: lon } = e.latlng, asked = hy.current.read;
      asked(lat, lon).then((q) => { if (hy.current?.read === asked) onHover(q ? { ...q, lat, lon } : null); });
      return;
    }
    const d = dataRef.current; if (!d) return;
    const [x, y] = areaOf(d.grid).project(e.latlng.lat, e.latlng.lng);
    const g = d.grid; const ix = Math.floor((x - g.x0) / g.dx_m), iy = Math.floor((y - g.y0) / g.dx_m);
    if (ix < 0 || iy < 0 || ix >= g.nx || iy >= g.ny) {
      const f = d.wide?.grid, a = f ? Math.floor((x - f.x0) / f.dx_m) : -1, b = f ? Math.floor((y - f.y0) / f.dx_m) : -1;
      onHover(f && a >= 0 && b >= 0 && a < f.nx && b < f.ny ? { v: d.wide.data[b * f.nx + a], lat: e.latlng.lat, lon: e.latlng.lng } : null);
      return;
    }
    const i = iy * g.nx + ix;
    onHover({ v: d.data[i], p: d.chances?.[0]?.[i], s: d.chances?.[1]?.[i], lat: e.latlng.lat, lon: e.latlng.lng, when: d.at && d.at[i] !== 255 ? d.times[d.at[i]] : null });
  }), region, style, dark);
  useStrikeLayer(map, strikes);
  const live = useHyperMap({ mapRef: map, on: !!drawn, run: hyper?.run, moments: hyper?.moments || NO_MOMENTS, layer: drawn || 'rain', style, clock: hyper?.clock, playing: !!hyper?.playing });
  useHyperPlay({ clock: hyper?.clock, moments: hyper?.moments || NO_MOMENTS, playing: !!drawn && !!hyper?.playing, has: live.has });
  useStormTracks(map, hyper?.run, !!hyper?.tracks && !combining);
  /* the place that was clicked */
  const at = hyper?.pick;
  useEffect(() => {
    if (!map.current || !at) return undefined;
    pin.current = L.circleMarker([at.lat, at.lon], { radius: 7, color: '#0f172a', weight: 2.5, fillColor: '#fff', fillOpacity: 1, interactive: false, pane: 'markerPane' }).addTo(map.current);
    return () => { pin.current.remove(); };
  }, [at, map]);
  useEffect(() => {
    if (combining || drawn) { setBusy(false); setErr(null); return undefined; }
    if (!manifest || lead == null || manifest.product !== product) return undefined;   // a product switch, before its run arrives
    let alive = true, later;
    const when = day ? { day } : { lead }, grid = manifest.grid;
    const slow = setTimeout(() => setBusy(true), 220);                                 // a map that is there at once needs no word about it
    setErr(null);
    /* what lies past the edge of the UK's map, for the chances and the risk: with it from the start where that is not long in coming */
    const there = beyond && (layer.risk || layer.pct) ? twinOf(beyond, manifest, layerKey, when) : null;
    const far = there ? novaField(beyond, layerKey, there).catch(() => null) : null;
    novaField(manifest, layerKey, when).then(async (data) => {
      const rest = far && await Promise.race([far, new Promise((ok) => { setTimeout(() => ok(undefined), 600); })]);
      if (!alive) return;
      const mine = { data, grid, layer, leadH };
      if (rest) mine.wide = laidIn(data, grid, rest, beyond.grid);
      else if (rest === undefined) far.then((late) => { if (alive && late) { mine.wide = laidIn(data, grid, late, beyond.grid); setGot({ ...mine }); } });
      dataRef.current = mine; setGot(mine);
      /* the times that may be next, and once it stays, the two chances the risk is made of, to tell it with */
      if (!day) { const f = manifest.frames, i = f.findIndex((x) => x.lead_min === lead); readAhead(manifest, layerKey, [1, 2, 3, 4, 5, 6, -1].map((k) => f[(i + k + f.length) % f.length].lead_min), () => alive);
        if (there) readAhead(beyond, layerKey, [1, 2, 3, 4, -1].map((k) => twinOf(beyond, manifest, layerKey, { lead: f[(i + k + f.length) % f.length].lead_min })?.lead).filter((x) => x != null), () => alive); }
      if (layer.risk) later = setTimeout(() => chancesOf(manifest, when).then((x) => { mine.chances = x; }).catch(() => { /* the level alone */ }), 300);
    }).catch((e) => { if (alive) { setErr(e.lost ? LOST : 'missing'); dataRef.current = null; setGot(null); if (e.lost) later = setTimeout(() => setTries((n) => n + 1), AGAIN); } })
      .finally(() => { if (alive) { clearTimeout(slow); setBusy(false); } });
    return () => { alive = false; clearTimeout(slow); clearTimeout(later); };
  }, [product, manifest, lead, layerKey, layer, day, combining, leadH, drawn, beyond, tries]);
  /* what lies on the map: the field read, or the hours put together; Hyper-Short draws its own (above) */
  useEffect(() => {
    if (drawn) { dataRef.current = null; setGot(null); showOn(overlay, map.current, null); return; }
    if (combining) { if (combined) { const y = shownOf(combined, style); dataRef.current = combined; showOn(overlay, map.current, ready(y.data, y.grid, combined.layer.look, { style, leadH: combined.leadH })); } return; }
    const x = got && shownOf(got, style);
    showOn(overlay, map.current, got && ready(x.data, x.grid, got.layer.look, { style, leadH: got.leadH }));
  }, [drawn, combining, combined, got, style, map]);
  const wrong = drawn && !live.map ? 'This browser cannot draw this map (WebGL is off)' : drawn && live.error ? 'This map could not be loaded' : err === LOST ? LOST : err ? <>Not in this run: {layer.label}</> : null;
  return (
    <>
      <div ref={el} className="sf-map" />
      <ZoomStrip go={go} />
      {wrong ? <div className="sf-busy is-bad" role="alert">{wrong}</div> : (busyText || busy || (drawn && live.busy)) && <div className="sf-busy" role="status"><Loader2 className="animate-spin" aria-hidden="true" />{busyText || 'Loading field…'}</div>}
    </>
  );
}
/* the key: Hyper-Short's rain has the radar's colours */
function Legend({ layer, rain, run }) {
  const drawn = useMemo(() => (rain ? lookOf('rain', run) : null), [rain, run]);
  return <Key name={layer.label} items={drawn ? drawn.key.map((k) => ({ label: k.label, css: `rgb(${k.rgb.join(',')})` })) : keyItems(layer)} unit={drawn?.unit} />;
}

/* ── page ────────────────────────────────────────────────────────────────── */
/* NOVA is open to everyone (17 Nov 2026, at the user's request): the UK and Ireland, Europe since 22 Dec 2026 and North Africa since
   24 Dec 2026. */
const areaId = (id) => (STORM_AREAS.some((a) => a.id === id) ? id : null);
/* the area last looked at (until 24 December 2026 it was kept as the product's name) */
const lastArea = () => { try { return areaId(localStorage.getItem('nova_product')) || 'uk'; } catch { return 'uk'; } };
export default function TCMNova({ product }) {
  /* Hyper-Short, or the storm maps of the area the address asks for (?area=europe) or of the one last looked at */
  return <NovaModel isHyper={product === 'hyper'} asked={areaId(new URLSearchParams(useLocation().search).get('area'))} />;
}

function NovaModel({ isHyper, asked }) {
  const { dark } = useStormPage();
  const [areaOn, setAreaOn] = useState(() => asked || lastArea());
  const setArea = (v) => { setAreaOn(v); try { localStorage.setItem('nova_product', v); } catch { /* blocked */ } };
  useEffect(() => { if (asked) setAreaOn(asked); }, [asked]);
  const view = isHyper ? 'hyper' : areaOn, region = isHyper ? AREAS.uk : AREAS[areaOn], product = isHyper ? 'hyper' : region.product, kind = isHyper ? 'hyper' : 'storm';
  const { runs, latest, status, read, lost, reload } = useRuns(product);
  /* the run picked, as the time it was made for, so that the other area shows its run of the same time; none: the latest is
     followed. The Main Run's and Hyper-Short's each stay picked while the other is looked at. */
  const [picked, setPicked] = useState({});
  const pickedAt = picked[kind] ?? null;
  const old = useOldRun(product, pickedAt && pickedAt !== timeOf(latest?.run_id) && (runs.length || read) ? pickedAt : null);
  const kept = useRef(null);                            // while a picked run is being read, the one on show stays
  const shown = old ? old.run || (old.error ? latest : kept.current?.product === product ? kept.current : null) : latest;
  kept.current = shown;
  /* and as the area on show sees it: its own highest values and levels (lib/novaAreas.js) */
  const manifest = inArea(shown, region.id);
  const beyond = useBeyond(view === 'uk' && manifest?.product === 'main' ? manifest : null);
  /* the time on the map (ms), the same from run to run and from area to area; null: the run's first */
  const [at, setAt] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [tab, setTab] = useState('words');              // which section is open below the map
  /* the layer wanted on the storm maps and on Hyper-Short; a run without it shows its first until one has it again */
  const [wanted, setWanted] = useState(FIRST_LAYER);
  const layerKey = manifest?.fields && !manifest.fields[wanted[kind]] ? FIRST_LAYER[kind] : wanted[kind];
  const setLayerKey = (k) => setWanted((w) => ({ ...w, [kind]: k }));
  const [pick, setPick] = useState(null);              // Hyper-Short: the place clicked on the map
  const [tracks, setTracks] = useState(() => { try { return localStorage.getItem('nova_tracks') !== '0'; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem('nova_tracks', tracks ? '1' : '0'); } catch { /* blocked */ } }, [tracks]);
  const [style, setStyle] = useMapStyle();
  const [hover, setHover] = useState(null);
  /* the lightning over the map: off until it is asked for, and over all the areas at once on until it is not wanted */
  const [strikesOn, setStrikesOn] = useState(() => { try { return { one: localStorage.getItem('nova_lightning') === '1', all: localStorage.getItem('nova_lightning_all') !== '0' }; } catch { return { one: false, all: true }; } });
  const strikesOf = view === 'all' ? 'all' : 'one', showLightning = strikesOn[strikesOf], setShowLightning = (f) => setStrikesOn((s) => ({ ...s, [strikesOf]: f(s[strikesOf]) }));
  const [strikeSpan, setStrikeSpan] = useState(() => { try { const v = localStorage.getItem('nova_strike_span'); return SPANS.some((s) => s.id === v) ? v : 'today'; } catch { return 'today'; } });
  /* the Main Run: a day opens as the risk at any time of it; single times are a press away */
  const [single, setSingle] = useState(() => { try { return localStorage.getItem('nova_3h') === '1'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem('nova_3h', single ? '1' : '0'); } catch { /* blocked */ } }, [single]);
  useEffect(() => { try { localStorage.setItem('nova_lightning', strikesOn.one ? '1' : '0'); localStorage.setItem('nova_lightning_all', strikesOn.all ? '1' : '0'); localStorage.setItem('nova_strike_span', strikeSpan); } catch { /* blocked */ } }, [strikesOn, strikeSpan]);
  /* combining hours: one map from a start time to an end time, which may be on another day */
  const [combine, setCombine] = useState(null);             // { from, to, how }: valid times (ms), or null when off
  const [combo, setCombo] = useState(null);                  // the combined field
  const [comboProg, setComboProg] = useState(null);          // [frames done, of] while combining
  const [comboErr, setComboErr] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { setCombine(null); setPick(null); }, [kind]);
  useEffect(() => { setPlaying(false); setHover(null); }, [view]);
  useEffect(() => { if (product === 'europe') setTab((t) => (t === 'learning' ? 'words' : t)); }, [product]);      // its own learning is not nightly

  const frames = useMemo(() => (manifest?.frames || []).filter((f) => f.valid).sort((a, b) => a.lead_min - b.lead_min), [manifest]), hourly = isHourly(manifest);
  /* Hyper-Short: one clock for its map, its slider and the words beside it; the frame on show follows it */
  const run = isHyper && manifest?.product === 'hyper' ? manifest : null;
  const moments = useMemo(() => (run ? momentsOf(run) : NO_MOMENTS), [run]);
  const clock = useHyperClock(moments), words = useHyperWords(clock, moments);
  const drawn = isHyper && !combine ? HYPER_DRAWN[layerKey] || null : null;
  const readAt = useHyperRead({ run, moments, layer: drawn || 'rain', clock });
  const place = useHyperPlace(run, pick);
  const idx = isHyper ? Math.max(0, frames.indexOf(words?.frame)) : frameNear(frames, at);
  const frame = frames[idx];
  const setIdx = (i) => { const f = frames[Math.max(0, Math.min(frames.length - 1, i))]; if (f) setAt(Date.parse(f.valid)); };
  const onward = useRef(null), waited = useRef(0);
  onward.current = () => {
    if (isHyper) { clock.set(clock.pos >= moments.length - 1 ? 0 : Math.floor(clock.pos + 1e-6) + 1); return; }
    const to = idx + 1 < frames.length ? idx + 1 : 0;
    if (waited.current < 12 && !hasField(manifest, layerKey, frames[to].lead_min)) { waited.current += 1; return; }        // its map is on its way
    waited.current = 0; setIdx(to);
  };
  useEffect(() => {
    if (!playing || drawn) return undefined;
    const t = setInterval(() => onward.current(), hourly ? 480 : 900);
    return () => clearInterval(t);
  }, [playing, drawn, hourly]);
  /* another run: the day or the hour on the map stays */
  const pickRun = (id) => {
    if (!isHyper && frame) setAt(Date.parse(frame.valid));
    setPicked((x) => ({ ...x, [kind]: id == null ? null : timeOf(id) }));
  };
  const older = useCallback((listed) => olderRuns(product, listed), [product]);

  /* every frame's valid time, UK day and minute of the day (the combine pickers work in these) */
  const slots = useMemo(() => frames.map((f) => {
    const [h, mi] = london(f.valid, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).split(':').map(Number);
    return { f, t: Date.parse(f.valid), day: ukDay(f.valid), mins: h * 60 + mi };
  }), [frames]);
  const win = useMemo(() => (combine ? slots.filter((x) => x.t >= combine.from && x.t <= combine.to) : []), [slots, combine]);
  const winKey = win.map((x) => x.f.lead_min).join(',');
  const how = combine?.how || null;

  const groups = GROUPS[product], before = !!manifest && !meansDay(manifest);       // a run from before its chances meant what they do now
  const layer = useMemo(() => layerOf(product, layerKey, before), [product, layerKey, before]);
  const any = how === 'peak' && !before && (layerKey === 'risk' || isChance(layerKey));                     // the hours put together as a chance at any time in them

  /* each UK calendar day: the highest chance of lightning anywhere, and its level of risk (0 to 6) */
  const days = useMemo(() => {
    const m = new Map();
    frames.forEach((f, i) => {
      const k = ukDay(f.valid), d = m.get(k) || { key: k, label: dayName(f.valid), first: i, max: 0, level: 0 };
      d.max = Math.max(d.max, f.stats?.p_thunder?.max || 0);
      d.level = Math.max(d.level, levelOfTime(f));
      m.set(k, d);
    });
    for (const d of m.values()) {
      const whole = manifest?.days?.find((x) => x.date === d.key);
      if (meansDay(manifest)) d.max = whole?.stats?.p_thunder?.max ?? d.max;
      d.level = whole?.level ?? d.level;
    }
    return [...m.values()];
  }, [frames, manifest]);
  const curDay = frame ? ukDay(frame.valid) : null;
  const today = days.find((d) => d.key === curDay), dayMax = today?.max || 0;
  const dayMeta = frame ? (manifest?.days || []).find((d) => d.lead_min?.includes(frame.lead_min)) : null;
  const dayView = !isHyper && !single && !!dayMeta && dayMeta.fields.includes(layerKey);
  const fieldMax = (f, fr = frame) => {
    if (win.length) return win.reduce((m, x) => { const v = x.f.stats?.[f]?.max; return v == null ? m : Math.max(m ?? v, v); }, null);
    return (dayView && dayMeta?.stats?.[f] ? dayMeta.stats[f].max : fr?.stats?.[f]?.max) ?? null;
  };
  const highest = fieldMax(layerKey);
  /* how far ahead the picture on show is (a whole day: the middle of it): later days are drawn smoother */
  const shownLeadH = isHyper ? 0 : dayView ? dayMeta.lead_min.reduce((x, y) => x + y, 0) / dayMeta.lead_min.length / 60 : (frame?.lead_h || 0);
  /* the lightning over the map: "the map's time" is the whole day, the combined hours, or what a time's map speaks for: so long
     before and after it, but of an hourly run nothing from before it was made */
  const reach = isHyper ? (frames.length > 1 ? (frames[1].lead_min - frames[0].lead_min) / 2 : 0) * 60e3 : reachOf(manifest) * 60e3;
  const since = (t, f) => (hourly && f.lead_min === 0 ? t : t - reach);
  const mapTime = win.length ? { from: since(win[0].t, win[0].f), to: win[win.length - 1].t + reach }
    : isHyper ? (words ? { from: words.at - 7.5 * 60e3, to: words.at + 7.5 * 60e3 } : null)
    : dayView ? { day: dayMeta.date } : frame ? { from: since(Date.parse(frame.valid), frame), to: Date.parse(frame.valid) + reach } : null;
  const strikes = useStormStrikes({ on: showLightning, span: strikeSpan, map: mapTime, region: region.strikes });
  const strikeText = strikeWords(strikes, strikeSpan);
  const P = PRODUCTS[product];
  /* nothing is said about the risk before a run has been read */
  const loading = !manifest && (!read || !!old), noRun = lost ? 'TCM NOVA is not answering' : view === 'uk' ? 'The first run is on its way' : isHyper ? `No published ${P.label} run yet` : `The first run for ${region.said || region.name} is on its way`;
  /* the run on show is the newest one published */
  const onLatest = !!manifest && manifest.run_id === latest?.run_id;
  const dayCards = days.map((d) => ({ ...d, ...levelWords(d.level), on: combine ? win.some((x) => x.day === d.key) : d.key === curDay }));
  /* a day: its whole map, or while single times are looked at the same time of that day */
  const pickDay = (d) => {
    if (combine) { dayWindow(d.key); return; }
    const mins = slots[idx]?.mins ?? 0, that = slots.filter((x) => x.day === d.key);
    setIdx(single && that.length ? slots.indexOf(that.reduce((b, x) => (Math.abs(x.mins - mins) < Math.abs(b.mins - mins) ? x : b))) : d.first);
  };
  const three = useMemo(() => (hourly && !combine && !dayView && frame ? threeHours(manifest.chance.three, frame.lead_min === 0) : null), [hourly, combine, dayView, frame, manifest]);

  /* a newer run that no longer covers the window: start again from its first frame */
  useEffect(() => { if (combine && slots.length && !win.length) setCombine((c) => c && { ...c, ...spanFrom(slots, 0, 12) }); }, [combine, slots, win.length]);
  useEffect(() => {
    if (!how || !manifest || !winKey || manifest.product !== product) { setCombo(null); setComboProg(null); return undefined; }
    const list = winKey.split(',').map(Number).map((l) => manifest.frames.find((f) => f.lead_min === l)).filter(Boolean);
    let alive = true;
    setComboErr(null); setComboProg([0, list.length]);
    /* the same hours of Europe's run, to carry the UK's chances on with once they are on the map */
    const twins = beyond && (layer.risk || layer.pct) ? list.map((f) => { const there = twinOf(beyond, manifest, layerKey, { lead: f.lead_min })?.lead; return beyond.frames.find((g) => g.lead_min === there); }) : [];
    const goOn = (mine) => combineFrames({ product: 'europe', manifest: beyond, win: twins, field: layerKey, layer: layerOf('europe', layerKey), how, any, alive: () => alive, onProgress: () => {} })
      .then((y) => { if (alive) setCombo({ ...mine, wide: laidIn(mine.data, mine.grid, y.data, beyond.grid) }); }).catch(() => { /* it ends at its edge */ });
    combineFrames({ product, manifest, win: list, field: layerKey, layer, how, any, alive: () => alive, onProgress: (d, n) => { if (alive) setComboProg([d, n]); } })
      .then((x) => { if (!alive) return; const mine = { ...x, grid: manifest.grid, times: list.map((f) => f.valid), field: layerKey, how, any }; setCombo(mine); if (twins.length && twins.every(Boolean)) goOn(mine); })
      .catch((e) => { if (alive) { setCombo(null); setComboErr(`${layer.label} is missing from part of this window (${e.message || e}).`); } })
      .finally(() => { if (alive) setComboProg(null); });
    return () => { alive = false; };
  }, [product, manifest, layerKey, layer, how, any, winKey, beyond]);
  const comboLead = win.length ? win.reduce((x, y) => x + y.f.lead_min, 0) / win.length / 60 : 0;
  const combined = useMemo(() => (combo && combo.field === layerKey && combo.how === how ? { ...combo, layer, leadH: isHyper ? 0 : comboLead } : null), [combo, layer, layerKey, how, comboLead, isHyper]);
  const comboStats = useMemo(() => (combined ? windowStats(combined, layer, within(combined.grid, region.id)) : null), [combined, layer, region.id]);
  /* open on the frame (or the whole day) being looked at, 12 hours long */
  const openCombine = () => {
    const d = dayView ? days.find((x) => x.key === curDay) : null;
    setCombine({ how: 'peak', ...spanFrom(slots, d ? d.first : Math.min(idx, slots.length - 1), 12) });
    setPlaying(false);
  };
  const dayWindow = (key) => {
    const xs = slots.filter((x) => x.day === key);
    if (xs.length) setCombine((c) => ({ ...c, from: xs[0].t, to: xs[xs.length - 1].t }));
  };
  const saveImage = async () => {
    if (!combined || !win.length) return;
    const a = win[0].f.valid, b = win[win.length - 1].f.valid, shown = shownOf(combined, style);
    setSaving(true);
    try {
      await saveWindowPng({
        field: ready(shown.data, shown.grid, layer.look, { style, leadH: combined.leadH }), area: region,
        title: layer.label.toUpperCase(),
        lines: [`${dayName(a)} ${hhmm(a)}  →  ${dayName(b)} ${hhmm(b)}${region.id === 'uk' ? '' : '  (UK time)'}`, howText(layerKey, how, layer, any)],
        layer, strikes: showLightning ? strikes : null, strikeText,
        footer: `TCM NOVA${region.id === 'uk' ? '' : ` ${region.name}`} · ${P.label} · run made ${manifest.init_local}`,
        file: `nova-${region.id === 'uk' ? '' : `${region.id}-`}${layerKey}-${stamp(a)}-${stamp(b)}.png`,
      });
    } catch (e) {
      setComboErr(`The image could not be saved (${e.message || e}).`);
    } finally { setSaving(false); }
  };

  /* the layers beside the map: the main ones with the highest value of each, then all the others, folded away under their groups */
  const has = (k) => !!manifest?.fields?.[k], item = (k) => ({ key: k, label: layerOf(product, k, before).label });
  const rain = isHyper ? groups.find(([g]) => g === 'Rain')[1] : [], needs = product === 'europe' ? INGREDIENTS : [];
  const top = HAZARDS.filter(([k]) => has(k) && !rain.includes(k)), listed = new Set([...rain, ...top.map(([k]) => k), ...needs.map(([k]) => k)]);
  const layerGroups = [
    { name: 'Rain ahead', items: rain.filter(has).map(item) },
    { name: combine ? 'Highest at one time' : dayView ? 'Highest · whole day' : 'Highest · this time', items: top.map(([k, label]) => {
      /* a whole day's risk by the level that names the day (one some ground is at), as everywhere else, not its highest spot's */
      const l = layerOf(product, k), v = l.risk && dayView && !combine && today ? today.level : fieldMax(k);
      return { key: k, label: before && k === 'p_thunder' ? layerOf(product, k, true).label : label, value: v == null ? '—' : l.risk ? levelOfRisk(v)?.word || 'None' : inPct(v), colour: colourAt(l, v) };
    }) },
    { name: 'What a storm needs', items: needs.filter(([k]) => has(k)).map(([key, label]) => ({ key, label })) },
    ...groups.filter(([g]) => g !== 'Risk' && g !== 'Rain').map(([g, ks]) => ({ name: g === 'Hazards' ? 'More hazards' : g, fold: true, items: ks.filter((k) => has(k) && !listed.has(k)).map(item) })),
  ];

  /* what the map shows, in words: the level that names the time, the day or the window for the risk, else the layer and its highest value */
  const rainOn = drawn === 'rain', best = combine ? comboStats?.best ?? null : highest;
  const level = !layer.risk || !manifest ? null : combine ? namesIt(comboStats, product) : dayView ? today?.level || 0 : frame ? levelOfTime(frame) : 0;
  const said = level == null ? null : levelWords(level), hourP = layer.risk && !dayView && !combine ? (three ? frame?.three?.p_thunder ?? three(fieldMax('p_thunder') || 0) : fieldMax('p_thunder')) : null;
  const nothing = manifest && !combine && !rainOn && highest != null && !layer.low && !layer.of && layer.look.place(highest) < 1;
  const a = win[0]?.f.valid, b = win[win.length - 1]?.f.valid;
  const when = !manifest ? null : combine ? (a ? `${dayName(a)} ${hhmm(a)} → ${dayName(b)} ${hhmm(b)}` : null) : isHyper ? words && `${words.day} ${words.time}`
    : dayView ? `${dayMeta.label} · whole day` : frame && `${dayName(frame.valid)} ${hhmm(frame.valid)}`;
  const from = words?.frame?.nowcast_weight;                     // Hyper-Short: the radar's part in the picture
  const step = (d) => {
    setPlaying(false);
    if (isHyper) clock.set(d > 0 ? Math.floor(clock.pos + 1e-6) + 1 : Math.ceil(clock.pos - 1e-6) - 1);
    else if (dayView) { const day = days[days.findIndex((x) => x.key === curDay) + d]; if (day) setIdx(day.first); } else setIdx(idx + d);
  };
  /* a whole day has nothing to play: its hours have */
  const play = (f) => { if (!playing && dayView) setSingle(true); setPlaying(f); };
  const setMode = (v) => { if (v === 'window') { if (!combine) openCombine(); return; } setCombine(null); setPlaying(false); if (!isHyper) setSingle(v === 'time'); };
  const modes = [...(!isHyper && manifest?.days?.length ? [{ id: 'day', name: 'Whole day' }] : []), { id: 'time', name: isHyper ? 'Time by time' : hourly ? 'Hour by hour' : 'Every 3 hours' },
    { id: 'window', name: 'Combine hours', note: 'Combine the forecast from one time to another, across days if you like, into one map' }];

  return (
    <Frame>
      <div className="sf-screen">
        <Bar outlook={region.id === 'nafrica' ? null : 'storm'} europe={product === 'europe'} acts={(
          <>
            <Act icon={Zap} on={showLightning} title="Lightning strikes over the map" onClick={() => setShowLightning((v) => !v)}>Lightning</Act>
            {run?.storms?.length > 0 && <Act icon={Route} on={tracks} title="Where each heavy shower or storm has come from, and where it should be in the next hour" onClick={() => setTracks((v) => !v)}>Storm tracks</Act>}
          </>
        )}>
          <Areas areas={isHyper ? [region] : STORM_AREAS} area={region.id} onPick={setArea} />
          <Sep />
          <RunField runs={runs} value={old && !old.error ? runs.find((r) => r.at === pickedAt)?.id ?? old.id : null} at={pickedAt} onPick={pickRun} older={older}
            foot={<Link to={`/TCMArchive?product=${product}`} className="rl-foot">Every run on a calendar</Link>} />
          <Field label="Layer" value={layer.label} kind="is-layer" list>{(close) => <Layers groups={layerGroups} current={layerKey} onPick={(k) => { setLayerKey(k); close(); }} />}</Field>
        </Bar>

        <div className="sf-side">
          <Title colour={!manifest ? null : said ? said.colour : colourAt(layer, best)} head={manifest ? (said ? said.title : layer.label) : loading ? 'Loading the run…' : noRun} when={when}>
            {!manifest ? (!loading && <Say>{lost ? LOST : <NextRun status={status} />}</Say>)
              : nothing ? (
                <Say>
                  {layer.risk ? (three ? `Nothing to show at this time: the highest chance of lightning anywhere is ${pctText(hourP)} in three hours.`
                    : `Nothing to show at this time: the highest chance of lightning anywhere is ${pctText(fieldMax('p_thunder') || 0)}.`)
                    : layer.pct ? `Nothing to show at this time: the highest chance anywhere is ${pctText(highest)}.` : 'Nothing to show at this time: the values stay below the lowest colour everywhere.'}
                </Say>
              ) : combine ? best != null && (
                <Say>
                  <b>{layer.counted ? layer.counted(best) : valueText(best, layer)}</b>{' '}
                  <span>{layerKey === 'precip_accum' ? 'the most rain anywhere in the window' : layer.risk ? 'the highest anywhere in the window' : any ? 'the highest chance anywhere in the window' : how === 'mean' ? 'the highest average anywhere in the window' : layer.low ? 'the lowest value anywhere in the window' : 'the highest value anywhere in the window'}</span>
                  {comboStats.when && <span>{any ? `, likeliest about ${dayName(comboStats.when)} ${hhmm(comboStats.when)}` : `, at ${dayName(comboStats.when)} ${hhmm(comboStats.when)}`}</span>}
                </Say>
              ) : rainOn ? null : layer.risk ? (three
                ? <Say><b>{pctText(fieldMax('p_thunder') || 0)}</b> <span>the highest chance of lightning anywhere in the hour,</span> <b>{pctText(hourP || 0)}</b> <span>in three hours</span></Say>
                : <Say><b>{pctText(dayView ? dayMax : hourP || 0)}</b> <span>the highest chance of lightning anywhere</span></Say>)
                : highest != null && !layer.low && !layer.of && <Say><b>{valueText(highest, layer)}</b> <span>{layer.pct ? 'the highest chance anywhere' : 'the highest value anywhere'}</span></Say>}
            {isHyper && !combine && words && <Say><span>{words.rel}</span> · <span>{words.seen ? 'Radar picture' : 'Forecast'}</span></Say>}
            {!isHyper && !combine && dayView && (dayMeta.whole ? <Say>{`The hours before ${hhmm(manifest.init_utc)} come from earlier runs.`}</Say> : !dayMeta.complete && <Say>Only part of this day is in this run.</Say>)}
            {!isHyper && !combine && !single && dayMeta && !dayMeta.fields.includes(layerKey) && <Say>{`This layer has no map of the whole day: this is ${hhmm(frame.valid)}.`}</Say>}
            {product === 'main' && !combine && shownLeadH > 30 && <Say>So far ahead the map shows broad areas only.</Say>}
            {manifest && !reachesArea(manifest.grid, region.id) && <Say kind="is-warn">This run’s map ends at the Mediterranean coast. Newer runs reach all of North Africa.</Say>}
            {manifest?.status === 'degraded' && <Say kind="is-warn">Some maps are missing from this run.</Say>}
            {old && (!old.error || manifest) && <Past at={pickedAt} onLatest={() => pickRun(null)} missing={old.error ? region.said || region.name : null} />}
          </Title>
          <Layers groups={layerGroups} current={layerKey} onPick={setLayerKey} />
        </div>

        <div className="sf-stage">
          <NovaMap product={product} region={region} manifest={manifest} lead={frame?.lead_min} day={dayView ? dayMeta.date : null} layerKey={layerKey} layer={layer} style={style} dark={dark} onHover={setHover}
            strikes={strikes} combining={!!combine} combined={combined} beyond={beyond} busyText={comboProg ? `Combining ${comboProg[0]} of ${comboProg[1]} frames…` : null} leadH={shownLeadH}
            hyper={isHyper ? { run, moments, clock, playing, drawn, tracks: tracks && tracksNow(run, words), pick, onPick: setPick, read: readAt } : null} />
          {!manifest && <div className="sf-empty"><div>{loading || lost ? <Loader2 className="animate-spin" /> : <Database />}<b>{loading ? 'Loading the run…' : noRun}</b></div></div>}
          {hover && Number.isFinite(hover.v) ? <div className="sf-under">{hoverText(hover, layer, { combine, avg: combine && how === 'mean' && layerKey !== 'precip_accum', any, rain: rainOn, three })}</div>
            : run && !pick && !run.archive && <div className="sf-under">Click anywhere on the map to see when rain is coming there.</div>}
          {isHyper && pick && (
            <Spot title="Rain at a place" sub={`${Math.abs(pick.lat).toFixed(2)}°${pick.lat < 0 ? 'S' : 'N'} ${Math.abs(pick.lon).toFixed(2)}°${pick.lon < 0 ? 'W' : 'E'}`} onClose={() => setPick(null)}><PlaceRain place={place} run={run} /></Spot>
          )}
        </div>

        <div className="sf-keys">
          {manifest && <Legend layer={layer} rain={rainOn} run={run} />}
          {!rainOn && !layer.look.smooth && <StyleSeg value={style} onPick={setStyle} />}
          {showLightning && (
            <div className="sf-row is-wide">
              <Zap className="sf-bolt" aria-hidden="true" />
              <span role="status"><b>{strikeText.count}</b> <span>{strikeText.when}</span></span>
              <Seg label="Which strikes" items={SPANS} value={strikeSpan} onPick={setStrikeSpan} />
              {strikes?.t.length > 1 && <span className="sf-shades"><span>earliest</span>{SHADES.map((c) => <i key={c} style={{ background: c }} />)}<span>latest</span></span>}
            </div>
          )}
        </div>

        <div className="sf-dock">
          <div className="sf-dayrow">
            {isHyper ? (
              <p className="sf-dayrow-say">{!words || combine || words.seen || from == null ? '' : from >= 0.995 ? 'This picture comes from the radar.' : from <= 0.005 ? 'This picture comes from the UKV.'
                : `About ${Math.round(from * 100)}% of this picture comes from the radar, the rest from the UKV.`}</p>
            ) : <Days days={dayCards} onPick={pickDay} />}
            {manifest && <Seg label="What the map shows" items={modes} value={combine ? 'window' : isHyper || single || !modes.some((m) => m.id === 'day') ? 'time' : 'day'} onPick={setMode} />}
          </div>
          {combine ? (
            <CombineRow frames={frames} slots={slots} days={days} combine={combine} setCombine={setCombine} win={win} stats={comboStats} prog={comboProg} err={comboErr}
              layerKey={layerKey} layer={layer} any={any} saving={saving} canSave={!!combined && !comboProg} onSave={saveImage} />
          ) : isHyper ? words && (
            <div className="sf-timerow">
              <Steps playing={playing} setPlaying={setPlaying} onPrev={() => step(-1)} onNext={() => step(1)} />
              <HyperTrack clock={clock} moments={moments} words={words} onGrab={() => setPlaying(false)} />
              <Now main={words.time} small={words.day} />
            </div>
          ) : frame && (
            <div className="sf-timerow">
              <Steps playing={playing} setPlaying={play} onPrev={() => step(-1)} onNext={() => step(1)} back={dayView ? 'Previous day' : 'Previous time'} on={dayView ? 'Next day' : 'Next time'} />
              <HourRow frames={frames} index={idx} whole={dayView ? dayMeta.date : null} onTime={(i) => { setPlaying(false); setSingle(true); setIdx(i); }} />
              <Now main={dayView ? 'Whole day' : hhmm(frame.valid)} small={dayName(frame.valid)} />
            </div>
          )}
        </div>
      </div>

      <More tabs={[['words', 'What the colours mean'], ['overview', 'Sources & method'], ...(product === 'europe' ? [] : [['learning', 'Learning']]), ['status', 'Run status']]} tab={tab} setTab={setTab}>
        {tab === 'words' && <WordsPanel manifest={manifest} product={product} area={region.id} layer={layer} layerKey={layerKey} rain={rainOn} run={run} frames={frames} hourly={hourly} leadH={frame?.lead_h || 0}
          combining={combine ? { how, any, held: !hourly && !isHyper, frames: win.length } : null} />}
        {tab === 'overview' && (manifest ? <Overview manifest={manifest} frame={frame} product={product} /> : <p>{loading ? 'Loading the run…' : noRun}</p>)}
        {tab === 'status' && <StatusPanel manifest={manifest} status={status} latest={onLatest} reload={reload} />}
        {tab === 'learning' && product !== 'europe' && <LearningPanel />}
      </More>
    </Frame>
  );
}
/* the level that names hours put together, as a day's does: one that enough ground is at */
const namesIt = (stats, product) => (stats?.areas || []).reduce((n, km2, q) => (km2 >= NAMES_DAY_KM2[product] ? q + 1 : n), 0);
/* a value's colour on its layer's scale, or none below the first */
function colourAt(layer, v) {
  if (v == null || layer.low || layer.of || layer.look.smooth) return null;
  const k = Math.floor(layer.look.place(v) + 1e-6);
  return k >= 1 ? `rgb(${layer.look.colours[Math.min(layer.look.colours.length, k) - 1].join(',')})` : null;
}

/* ── below the map ───────────────────────────────────────────────────────── */
/* what the map on show means: its colours, its chances, its times, and how hours are put together */
function WordsPanel({ manifest, product, area, layer, layerKey, rain, run, frames, hourly, leadH, combining }) {
  const hyper = product === 'hyper', accum = layerKey === 'precip_accum';
  return (
    <>
      <h2>{layer.label}</h2>
      {rain || layer.risk || layer.pct ? <KeyWords engine={hyper ? 'hyper' : 'nova'} layer={rain ? 'rain' : layerKey} run={manifest} items={rain ? [] : layer.look.key || []} /> : <p>Each colour starts at the value written beside it under the map.</p>}
      {combining && (
        <>
          <h3>Combine hours</h3>
          <p>
            {accum ? (combining.held ? 'The rain that falls between the first and the last time, from the run’s rain rate (Main Run frames hold for 3 h each).' : 'The rain that falls between the first and the last time.')
              : combining.how === 'mean' ? `Average: the mean of the ${combining.frames} frames at every point. It shows how long a risk lasts and always sits at or below the peak.`
                : layer.risk ? 'At any time: the risk at every point at any time in the window, worked out as the whole-day maps are. The longer the window, the higher it is. Hover the map for the chances at a point and the likeliest time.'
                : combining.any ? 'At any time: the chance at every point at any time in the window, worked out as the whole-day maps are. The longer the window, the higher it is. Hover the map for the chance at a point and its likeliest time.'
                : layer.low ? 'Lowest: the lowest value at every point at any one time in the window. Hover the map for the value at a point and when it came.'
                : 'Peak: the highest value at every point at any one time in the window. Hover the map for the value at a point and when it came.'}
            {!accum && !combining.any && combining.how !== 'mean' && layer.pct ? ' The chance of a storm at some point in a long window is higher than any one time’s chance, so read a long window as a floor.' : ''}
          </p>
        </>
      )}
      {hyper && <><h3>How Hyper-Short works</h3><HyperHow run={run} /></>}
      {!hyper && manifest && <ChanceNote manifest={manifest} area={area} leadH={leadH} />}
      {!hyper && frames.length > 1 && <><h3>The times</h3><p><RowNote frames={frames} hourly={hourly} step={manifest.step_h} /></p></>}
    </>
  );
}
/* how far apart the times are, and what the bars under the map are */
function RowNote({ frames, hourly, step }) {
  const at = (f) => `${dayName(f.valid)} ${hhmm(f.valid)}`, fine = hourly ? frames.reduce((n, f, i) => (i && f.lead_min - frames[i - 1].lead_min < 60 ? i : n), 0) : 0, end = frames[frames.length - 1];
  return (
    <>
      <span>{fine && fine < frames.length - 1 ? `Every half hour to ${at(frames[fine])}, then every hour to ${at(end)}.` : fine ? `Every half hour to ${at(end)}.` : hourly ? `Every hour to ${at(end)}.` : `Every ${step || 3} hours to ${at(end)}.`}</span>{' '}
      <span>The bars show the thunderstorm risk at each time.</span>
    </>
  );
}
/* what a chance on the map means: the same on the UK's map and on Europe's */
function ChanceNote({ manifest, area, leadH }) {
  const europe = area !== 'uk';
  if (!meansDay(manifest)) return (
    <>
      <h3>This run was made before 23 December 2026</h3>
      <p>{`Its chances are for lightning within about ${europe ? 25 : Math.round(10 + 0.35 * leadH)} km in three hours, so they read lower than those of newer runs, whose chances are for within 40 km, at any time of the day on a whole-day map.`}</p>
    </>
  );
  return (
    <>
      <h3>What the thunderstorm chance means</h3>
      <p>
        <span>It is the chance of lightning within 25 miles (40 km).</span>{' '}
        <span>{isHourly(manifest) ? 'On a whole-day map it is for any time of that day, on an hour’s map for the half hour before and after its time. The risk colours mean the same on both: an hour’s go by the three hours around it.' : 'On a whole-day map it is for any time of that day, on a 3-hourly map for the three hours around the time.'}</span>
      </p>
      <p>
        <span>It is checked against real lightning: 10% means it has happened about one time in ten.</span>{' '}
        <span>{isHourly(manifest) ? 'The first hours also carry on the storms already flashing when the run is made.' : 'The first two maps also carry ahead the storms already flashing when the run is made.'}</span>{' '}
        <span>Only the lightning still to come counts.</span>
      </p>
      <p>
        {(area === 'europe' || area === 'all') && <span>Over the UK and Ireland this map shows the same as the UK’s own.</span>}{!europe && <span>In winter it says little beyond about two days ahead.</span>}{' '}
        <span>Tornado layers show air that favours tornadoes, not a tornado forecast.</span>{europe && <>{' '}<span>Times are UK time.</span></>}
      </p>
    </>
  );
}
/* Hyper-Short: the rain to come at the place clicked on the map */
function PlaceRain({ place, run }) {
  if (run?.archive) return <p>Of a run this old only the maps are kept.</p>;
  if (!place) return <p>Loading…</p>;
  if (place.off) return <p>This place is off the map of Hyper-Short.</p>;
  if (place.error) return <p>This place could not be read.</p>;
  const peak = place.t ? Math.max(0, ...place.p_thunder.filter((v, i) => v != null && place.t[i] > Date.now() - 9e5 && place.t[i] < Date.now() + 6 * 36e5)) : 0;
  return (
    <>
      <p className="sf-spot-lead">{placeWords(place)}</p>
      <PlaceBars d={place} />
      <p className="is-small"><span>{barsOf(place).hours === 6 ? 'The next 6 hours. Taller is heavier, paler is less certain.' : 'The next 24 hours. Taller is heavier, paler is less certain.'}</span>{peak >= 0.05 && <>{' '}<span>{run?.chance ? `Chance of thunder within 25 miles: up to ${Math.round(peak * 100)}%.` : `Chance of thunder within 15 km: up to ${Math.round(peak * 100)}%.`}</span></>}</p>
    </>
  );
}

/* Hours put together: the first and the last by a drag along the row of times or from the lists, a few usual spans, how, and the ground at each
   level. What came out is told beside the map. */
function CombineRow({ frames, slots, days, combine, setCombine, win, stats, prog, err, layerKey, layer, any, saving, canSave, onSave }) {
  if (!win.length) return null;
  const a = win[0], b = win[win.length - 1];
  const setFrom = (t) => setCombine((c) => ({ ...c, from: t, to: Math.max(t, c.to) }));
  const setTo = (t) => setCombine((c) => ({ ...c, to: t, from: Math.min(t, c.from) }));
  /* a day's frame nearest a time of day, so changing the day keeps the hour */
  const near = (key, mins, minT = -Infinity) => slots.filter((x) => x.day === key && x.t >= minT)
    .reduce((best, x) => (!best || Math.abs(x.mins - mins) < Math.abs(best.mins - mins) ? x : best), null)?.t;
  const di = days.findIndex((d) => d.key === a.day), d0 = days[di]?.key, d1 = days[di + 1]?.key;
  const span = (pred) => { const xs = slots.filter(pred); return xs.length ? { from: xs[0].t, to: xs[xs.length - 1].t } : null; };
  const presets = [
    ['Afternoon & evening', '12:00–00:00', span((x) => (x.day === d0 && x.mins >= 720) || (x.day === d1 && x.mins === 0))],
    ['Overnight', '18:00–06:00', span((x) => (x.day === d0 && x.mins >= 1080) || (x.day === d1 && x.mins <= 360))],
    ['Whole day', days[di]?.label || '', span((x) => x.day === d0)],
    ['Next 24 h', `from ${hhmm(a.f.valid)}`, span((x) => x.t >= a.t && x.t <= a.t + 864e5)],
  ];
  const picker = (label, s, dayList, times, onPick, minT) => (
    <span role="group" aria-label={label}>
      <span>{label}</span>
      <select value={s.day} aria-label={label === 'From' ? 'First day' : 'Last day'} onChange={(e) => { const t = near(e.target.value, s.mins, minT); if (t != null) onPick(t); }}>
        {dayList.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}
      </select>
      <select value={s.t} aria-label={label === 'From' ? 'First time' : 'Last time'} onChange={(e) => onPick(Number(e.target.value))}>{times.map((x) => <option key={x.t} value={x.t}>{hhmm(x.f.valid)}</option>)}</select>
    </span>
  );
  return (
    <>
      <div className="sf-timerow"><HourRow frames={frames} index={slots.indexOf(a)} span={[slots.indexOf(a), slots.indexOf(b)]} onSpan={(i, k) => setCombine((c) => ({ ...c, from: slots[i].t, to: slots[k].t }))} /></div>
      <div className="sf-span">
        {picker('From', a, days, slots.filter((x) => x.day === a.day), setFrom, -Infinity)}
        {picker('To', b, days.filter((d) => slots.some((x) => x.day === d.key && x.t >= a.t)), slots.filter((x) => x.day === b.day && x.t >= a.t), setTo, a.t)}
        <span className="sf-presets">
          {presets.map(([l, sub, w]) => { const on = !!w && w.from === a.t && w.to === b.t; return <button key={l} type="button" disabled={!w} title={sub} aria-pressed={on} className={`sf-area${on ? ' is-on' : ''}`} onClick={() => setCombine((c) => ({ ...c, ...w }))}>{l}</button>; })}
        </span>
        {layerKey === 'precip_accum' ? <span>Rain total in the window</span>
          : <Seg label="How to combine" items={[{ id: 'peak', name: any ? 'At any time' : layer.low ? 'Lowest' : 'Peak' }, { id: 'mean', name: 'Average' }]} value={combine.how} onPick={(k) => setCombine((c) => ({ ...c, how: k }))} />}
        <Act icon={Download} onClick={onSave} disabled={!canSave || saving} title="Save this window as a 1080×1920 image">{saving ? 'Saving…' : 'Save image'}</Act>
      </div>
      {err ? <div className="sf-row is-bad" role="alert">{err}</div> : !prog && layer.look.key && stats?.areas.some((x) => x > 0) && (
        <div className="sf-row">
          <b>Area at each level or above</b>
          {layer.look.key.map(({ label }, q) => stats.areas[q] > 0 && <span key={label} className="sf-ground"><i style={{ background: `rgb(${layer.look.colours[q].join(',')})` }} />{label}: {fmtArea(stats.areas[q])}</span>)}
        </div>
      )}
    </>
  );
}
const SAY = { ukv: 'UKV', icon_d2: 'ICON-D2', icon_eu: 'ICON-EU', ifs: 'ECMWF IFS', aifs: 'ECMWF AIFS', mo_global: 'Met Office Global', gfs: 'GFS', ifs_ens: 'ECMWF ensemble', icon_eps: 'ICON-EU ensemble', gefs: 'GFS ensemble', aifs_ens: 'ECMWF AIFS ensemble' };
const utc = (t) => t.slice(0, 16).replace('T', ' ');
function EuropeSources({ manifest, frame }) {
  const row = (k, last) => {
    const s = manifest.sources[k];
    return <tr key={k}><td className="is-main">{s.label || SAY[k] || k}</td><td>{utc(s.cycle_utc)}{s.then_utc && <div>{`then the run of ${utc(s.then_utc)}`}</div>}</td><td>{last}</td></tr>;
  };
  const on = frame?.models || {}, ens = frame?.ensembles || {}, all = Object.values(on).reduce((a, b) => a + b, 0) || 1, keys = Object.keys(manifest.sources || {});
  return (
    <>
      <h3>Models whose air is taken apart</h3>
      <Table head={['Model', 'Run (UTC)', 'Share at this time']}>{keys.filter((k) => manifest.sources[k].kind !== 'ens').map((k) => row(k, on[k] != null ? `${Math.round((on[k] / all) * 100)}%` : '—'))}</Table>
      <h3>Ensembles whose every member’s rain is counted</h3>
      <Table head={['Ensemble', 'Run (UTC)', 'Members at this time']}>{keys.filter((k) => manifest.sources[k].kind === 'ens').map((k) => row(k, ens[k] ?? '—'))}</Table>
      <p>{`At this time the ensembles make up ${Math.round((frame?.ens_share || 0) * 100)}% of the chance, and more with every day ahead.`}</p>
    </>
  );
}
const Table = ({ head, children }) => <div className="sf-wide"><table className="sf-table"><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
/* what is not in a run, and why */
const Left = ({ title, list }) => (list.length > 0 ? <><h3>{title}</h3><ul>{list.map(([k, why]) => <li key={k}><b>{SAY[k] || k}</b>: {why}</li>)}</ul></> : null);
function Overview({ manifest, frame, product }) {
  const w = frame?.weights_environment, missing = Object.entries(manifest.unavailable || {});
  return (
    <>
      <h2>How this run was made</h2>
      <p>{PRODUCTS[product].made}</p>
      <p>{manifest.method}</p>
      {product === 'europe' ? <><EuropeSources manifest={manifest} frame={frame} /><Left title="Not used in this run" list={missing} /></> : product === 'main' ? (
        <>
          <h3>Models used</h3>
          <Table head={['Model', 'Run (UTC)', 'Share from the table', 'Share at this time']}>
            {Object.entries(manifest.sources || {}).map(([k, s]) => (
              <tr key={k}>
                <td className="is-main">{s.label}</td><td>{utc(s.cycle_utc)}</td>
                {s.kind === 'ens' ? <td colSpan={2}>for the confidence map</td> : <><td>{w?.baseline?.[k] != null ? `${w.baseline[k]}%` : '—'}</td><td className="is-main">{w?.final?.[k] != null ? `${w.final[k]}%` : '—'}</td></>}
              </tr>
            ))}
          </Table>
          <p className="is-small">The shares start from a table that depends on how far ahead the map is. They are shared out again among the models that are there, moved towards those whose rain has matched the radar best, and capped for each forecasting centre so that no one family of models rules. A model’s share is its average over the part of the map it covers: ICON-D2 reaches only the south-east, so together they can come to more than 100.</p>
          <Left title="Not used in this run" list={missing} />
        </>
      ) : (
        <>
          <h3>What goes into it</h3>
          <p>The radar and the lightning drive the first hours. The latest UKV run gives the state of the air and takes over as the forecast goes on.
            {manifest.ukv_cycle_utc ? ` UKV run: ${utc(manifest.ukv_cycle_utc)} UTC.` : ''}{frame?.nowcast_weight != null ? ` The radar’s part in this picture: ${Math.round(frame.nowcast_weight * 100)}%.` : ''}</p>
          <ul>{Object.entries(manifest.inputs || {}).map(([k, v]) => <li key={k}><b>{k}</b>: {v}</li>)}</ul>
          <Left title="Not made by this model yet" list={missing} />
          <p><b>How long the radar leads:</b> {manifest.skill_horizon}</p>
        </>
      )}
      {manifest.checked && <><h3>How well it does</h3><p>{manifest.checked}</p></>}
      <p className="is-small">{`Grid: ${manifest.grid.crs}, ${manifest.grid.dx_m} m, ${manifest.grid.nx} × ${manifest.grid.ny} · Version: ${String(manifest.engine_version).replace(/^.*-(?=\d)/, '')}`}{manifest.calibration ? <><br />{manifest.calibration}</> : null}</p>
    </>
  );
}

/* when the next runs are due: of the storm models one is made every hour, and four times a day all of it from new model data */
function NextRun({ status }) {
  const full = status?.next_cycle_utc ? runWhen(status.next_cycle_utc) : '—';
  return status?.next_hour_utc ? <><span>{`Next run due ${runWhen(status.next_hour_utc)}, UK time.`}</span>{' '}<span>{`The next one from new data of every model is due ${full}.`}</span></> : <span>{`Next run due ${full}, UK time.`}</span>;
}
/* the checks a run of Hyper-Short has to pass before it is published, in plain words */
const CHECK = {
  frames: (d) => `Maps made: ${d.replace(/^(\d+) frames \((\d+) expected\)$/, '$1 of $2')}`,
  grid: () => 'On its own grid of 1.5 km',
  ukv_runs: (d) => `UKV runs used: ${d.replace(/^(\d+ of \d+).*$/, '$1')}`,
  ukv_environment: (d) => `Maps with the state of the air from the UKV: ${d.replace(/^(\d+)\/(\d+).*$/, '$1 of $2')}`,
  bounded: () => 'Every number within its limits',
  fresh_obs: (d) => `Age of the radar picture: ${d.replace(/^radar (\d+) min old$/, '$1 minutes')}`,
};
function StatusPanel({ manifest, status, latest, reload }) {
  return (
    <>
      <h2>{manifest ? runLine(manifest.init_utc, latest) : 'Run status'}</h2>
      {manifest && <p>{[manifest.status === 'degraded' ? 'With gaps' : 'Complete', `${manifest.frames.length} maps`, manifest.runtime_s >= 60 ? `made in ${Math.round(manifest.runtime_s / 60)} min` : ''].filter(Boolean).join(' · ')}</p>}
      {/* the run still to come: on a line of its own, after the one on show */}
      <p><NextRun status={status} />{status?.running ? ` A run is being made since ${london(status.running.started, { hour: '2-digit', minute: '2-digit' })}.` : ''}{' '}<button type="button" className="sf-link" onClick={reload}>Check for new runs</button></p>
      {manifest?.degraded_because?.length > 0 && <><h3>What is missing</h3><ul>{manifest.degraded_because.map((d) => <li key={d}>{d}</li>)}</ul></>}
      {manifest?.validation?.length > 0 && <><h3>Checks before it was published</h3><ul className="sf-checks">{manifest.validation.map((c) => <li key={c.name} className={c.ok ? '' : 'is-bad'}><i aria-hidden="true">{c.ok ? '✓' : '✗'}</i><span>{CHECK[c.name]?.(c.detail || '') || `${c.name}: ${c.detail}`}</span></li>)}</ul></>}
      {status?.history?.length > 0 && <><h3>Recent job history</h3><ul className="is-small">{status.history.slice(-10).reverse().map((h, i) => <li key={i}>{h.at?.slice(0, 16)} {h.state} {h.run_id || ''}</li>)}</ul></>}
      {manifest && <p className="is-small">{manifest.run_id}</p>}
    </>
  );
}

const WIN = { 0: '0–6 h', 1: '6–24 h', 2: '24–72 h', 3: '72–96 h' };
const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
const few = (v) => { const p = v * 100; return p > 0 && p < 0.1 ? '<0.1%' : `${p < 10 ? Number(p.toFixed(1)) : Math.round(p)}%`; };
const AHEAD = { 0: 'In the first six hours', 1: '6 to 24 hours ahead', 2: 'One to three days ahead', 3: 'Four days ahead' };
const REGION = { england: 'England', wales: 'Wales', scotland: 'Scotland', ireland: 'Ireland', sea: 'the sea' };
const GROUP = { hit: 'Where it was right', miss: 'Where it missed lightning', false_alarm: 'Where it warned for nothing' };
/** A day's check of one model in plain words, from its own numbers: a line for each part of the forecast, then what stood out. */
function inWords(r) {
  const lines = [], last = [], d = r.diagnosis || {}, all = Object.entries(r.scores_by_window || {}).sort();
  for (const [w, s] of all) {
    const out = [];
    lines.push(out);
    const when = AHEAD[w] || w, said = s.mean_p, came = s.event_rate;
    if (!came && said < 0.02) { out.push(`${when}: a quiet day, and it said so.`); continue; }
    const at = `a chance of ${few(said)} on average, and lightning came to ${few(came)} of places`;
    out.push(said >= 0.01 && said > 2 * came ? `${when} it said too much: ${at}.` : came >= 0.002 && said < came / 2 ? `${when} it said too little: ${at}.` : `${when} it was about right: ${at}.`);
    if (s.pod != null) out.push(s.pod < 0.005 ? 'None of the places struck had been given 30% or more.' : `Of the places struck, ${pct(s.pod)} had been given 30% or more.`);
    if (s.far != null) out.push(s.far > 0.995 ? 'None of the places given 30% or more were struck.' : `Of the places given 30% or more, ${pct(1 - s.far)} were struck.`);
  }
  if (d.miss?.mu_cape != null && d.hit?.mu_cape != null && d.miss.mu_cape < 0.5 * d.hit.mu_cape) last.push(`The storms it missed came where the models saw little buoyancy: ${Math.round(d.miss.mu_cape)} J/kg, against ${Math.round(d.hit.mu_cape)} J/kg where it was right.`);
  if (d.false_alarm?.ml_cin < -100) last.push('Its false alarms lay under a lid of warm air that held.');
  if (d.false_alarm?.w_oro > 0.1) last.push('Its false alarms gathered on slopes facing the wind: the lift of the hills counted for too much.');
  const [k, by] = Object.entries(r.scores_by_region || {}).map(([a, s]) => [a, s.mean_p - s.event_rate]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0] || [];
  if (Math.abs(by) > 0.02) last.push(by > 0 ? `It was furthest out over ${REGION[k] || k}, ${Math.round(by * 100)} points too high.` : `It was furthest out over ${REGION[k] || k}, ${Math.round(-by * 100)} points too low.`);
  /* when the storms peaked: only on a day that had some */
  const late = r.peak_timing_error_h?.mean, h = Math.round(Math.abs(late));
  if (late != null && all.some(([, s]) => s.event_rate >= 0.01)) last.push(h < 1 ? 'The storms peaked when it said they would.' : late > 0 ? `The storms peaked about ${h} h before the time it gave.` : `The storms peaked about ${h} h after the time it gave.`);
  return last.length ? [...lines, last] : lines;
}

function LearningPanel() {
  const [days, setDays] = useState([]);
  const [day, setDay] = useState(null);
  const [rep, setRep] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { novaFetch('/api/nova/learning/days').then((r) => r.json()).then((d) => { setDays(d.days || []); setDay((d.days || [])[0] || null); }).catch((e) => setErr(String(e))); }, []);
  useEffect(() => {
    if (!day) return;
    setErr(null); setRep(null);
    novaFetch(`/api/nova/learning/report/${day}`).then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then(setRep).catch((e) => setErr(String(e)));
  }, [day]);
  return (
    <>
      <h2>Nightly learning</h2>
      <p>Every night at 00:00 the day's runs are checked against radar and lightning, then the weights are retrained; the equation behind the thunderstorm probability is refitted against lightning and kept only when it does better.</p>
      {days.length > 0 && <p><select value={day || ''} onChange={(e) => setDay(e.target.value)} aria-label="Learning day">{days.map((d) => <option key={d} value={d}>{d}</option>)}</select></p>}
      {!days.length && <p>No learning report yet — the first one is written at midnight.</p>}
      {err && <p>Could not load that report.</p>}
      {rep && (
        <>
          {rep.ai_analysis && <><h3>Analysis</h3><p style={{ whiteSpace: 'pre-wrap' }}>{rep.ai_analysis}</p><p className="is-small">Written by Claude from the verification numbers below — it cannot change model settings.</p></>}
          {Object.entries(rep.products || {}).map(([prod, r]) => (
            <React.Fragment key={prod}>
              <h3>{prod === 'main' ? 'TCM Main Run' : 'TCM Hyper-Short'}</h3>
              {Object.keys(r.scores_by_window || {}).length === 0 ? <p>No frames from this product could be verified for this day.</p> : <>
                {inWords(r).map((line) => <p key={line[0]}>{line.map((x) => <span key={x}>{x} </span>)}</p>)}
                <Table head={['Ahead', 'It said', 'It came', 'Caught', 'False alarms', 'Error', 'Skill']}>
                  {Object.entries(r.scores_by_window).map(([w, sc]) => <tr key={w}><td className="is-main">{WIN[w] || w}</td><td>{few(sc.mean_p)}</td><td>{few(sc.event_rate)}</td><td>{pct(sc.pod)}</td><td>{pct(sc.far)}</td><td>{sc.brier.toFixed(4)}</td><td>{sc.bss == null ? '—' : (Math.round(sc.bss * 100) / 100 || 0).toFixed(2)}</td></tr>)}
                </Table>
              </>}
              {r.diagnosis && Object.entries(r.diagnosis).map(([g, d]) => (
                <p key={g} className="is-small"><b>{GROUP[g] || g}</b>{': '}<span>{[`${d.n} squares`, d.lead_h != null && `${Math.round(d.lead_h)} h ahead on average`, d.mu_cape != null && `buoyancy ${Math.round(d.mu_cape)} J/kg`, d.shear_0_6km != null && `wind shear ${Math.round(d.shear_0_6km)} m/s`].filter(Boolean).join(' · ')}</span></p>
              ))}
            </React.Fragment>
          ))}
          <p className="is-small">It said: the average chance. It came: the share of places with lightning. Caught: the struck places that had been given 30% or more. False alarms: the places given 30% or more that stayed without. Error: the mean square error, 0 is perfect. Skill: how much better it was than always giving the day’s average, 1 is perfect and below 0 is worse.</p>
          <h3>What the model learned</h3>
          <ul>
            {typeof rep.calibration_update === 'object' && Object.entries(rep.calibration_update).map(([k, c]) => (
              <li key={k}>{c.applied ? `The equation for the chance of a storm was set anew from ${c.n_days} days.` : (c.n_days ?? 0) < 21 || (c.n_lightning_days ?? 0) < 8
                ? (c.n_days === 1 ? 'The equation for the chance of a storm stays as it is: it needs 21 days, and has 1.' : `The equation for the chance of a storm stays as it is: it needs 21 days, and has ${c.n_days ?? 0}.`) : 'The equation for the chance of a storm stays as it is: a new one did no better on the newest days.'}{c.brier_test_in_force != null && c.brier_test_new != null ? ` Error on the newest days: ${c.brier_test_in_force.toFixed(4)} as it was, ${c.brier_test_new.toFixed(4)} anew.` : ''}</li>
            ))}
            {typeof rep.skill_update === 'object' && Object.entries(rep.skill_update).map(([w, m]) => (
              <li key={w}>{`How well each model’s rain matched the radar, ${WIN[w] || w} ahead (1 is perfect)`}: {Object.entries(m).filter(([k]) => !k.includes('.')).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${SAY[k] || k} ${v}`).join(' · ')}</li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
