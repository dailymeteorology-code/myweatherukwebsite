/* ════════════════════════════════════════════════════════════════════════════
   Hyper-Short on a map (22 Dec 2026), shared by the phone's TCM & MWUK screen (TCMScreen) and the computers' TCM NOVA page.

   One clock says which moment is on show, as a fraction between two of the run's moments. Playing, dragging the slider and
   opening the page all just set it; the map (rainLayer.js) and the slider listen to it directly, so nothing on the page is
   drawn again sixty times a second. The words beside it change every five minutes of forecast time.
   ════════════════════════════════════════════════════════════════════════════ */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Pause, Play } from 'lucide-react';
import { RainLayer, rainPalette, sharePalette } from '@/components/tcm/rainLayer';
import { RADAR_STEPS, SLEET_STEPS, SNOW_STEPS } from '@/lib/rainColours';
import { cellOf, chanceOf, loadHyper, loadPlace, momentsOf, posOf, rainOf, rateOf, spellOf, timeAt } from '@/lib/hyperRun';
import { LEVELS, NOVA_STARTS, rampAt, rampPos } from '@/lib/tcmApp';
import { toBNG } from '@/lib/stormArea';
import './hyper-view.css';

const TZ = 'Europe/London';
const hm = (t) => new Date(t).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const dayKey = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
const rgbOf = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/* ── what it can show ─────────────────────────────────────────────────────── */
export const HYPER_LAYERS = [
  { id: 'rain', name: 'Rain', field: 'precip' },
  { id: 'p_rain', name: 'Chance of rain', field: 'p_rain' },
  { id: 'p_heavy_rain', name: 'Heavy rain', field: 'p_heavy_rain' },
  { id: 'p_thunder', name: 'Thunderstorms', field: 'p_thunder' },
  { id: 'p_lightning', name: 'Lightning within 10 km', field: 'p_lightning' },
  { id: 'p_hail_any', name: 'Hail of any size', field: 'p_hail_any' },
  { id: 'p_hail', name: 'Hail (2 cm+)', field: 'p_hail' },
  { id: 'p_wind_damaging', name: 'Damaging gusts', field: 'p_wind_damaging' },
];
/** The layers a run has. */
export const hyperLayers = (run) => HYPER_LAYERS.filter((l) => !run || run.fields?.[l.field]);

const RAIN_KEY = [0.2, 1, 2, 4, 6, 8, 16, 30];
const rainRgb = (r, steps = RADAR_STEPS) => { let c = steps[0][1]; for (const [v, h] of steps) if (r >= v) c = h; return rgbOf(c); };
/** The colour of a rain rate, by how much of it is snow. */
export const rainColour = (rate, snow = 0) => rainRgb(rate, snow > 0.7 ? SNOW_STEPS : snow > 0.25 ? SLEET_STEPS : RADAR_STEPS);
const CHANCE = [[0.1, [190, 224, 255], 105], [0.3, [122, 184, 250], 150], [0.5, [62, 138, 240], 180], [0.7, [38, 92, 212], 200], [0.9, [72, 50, 176], 215]];
/** How a layer is coloured: { px, levels } for the map and { key: [{ label, rgb }], unit } for its key. */
export function lookOf(layer, style, run) {
  if (layer === 'rain') {
    const key = RAIN_KEY.map((v, i) => ({ label: `${v}${i === RAIN_KEY.length - 1 ? '+' : ''}`, rgb: rainRgb(v) }));
    if ((run?.snow_max ?? 0) > 0.25) key.push({ label: 'Sleet', rgb: rainRgb(1.4, SLEET_STEPS) }, { label: 'Snow', rgb: rainRgb(1.4, SNOW_STEPS) });
    return { px: rainPalette(), levels: null, key, unit: 'mm/h' };
  }
  if (layer === 'p_rain') {
    const colour = style === 'hires'
      ? (v) => { if (v < 0.04) return null; let k = 0; while (k < CHANCE.length - 1 && v >= CHANCE[k + 1][0]) k += 1; const a = CHANCE[k], b = CHANCE[Math.min(CHANCE.length - 1, k + 1)], u = b === a ? 0 : Math.max(0, Math.min(1, (v - a[0]) / (b[0] - a[0]))); return [...a[1].map((c, i) => c + (b[1][i] - c) * u), (a[2] + (b[2] - a[2]) * u) * Math.min(1, (v - 0.04) / 0.06)]; }
      : (v) => { let c = null; for (const s of CHANCE) if (v >= s[0]) c = [...s[1], s[2]]; return c; };
    return { px: sharePalette(colour), levels: style === 'hires' ? null : CHANCE.map((s) => s[0]), key: CHANCE.map((s) => ({ label: `${Math.round(s[0] * 100)}%`, rgb: s[1] })), unit: null };
  }
  const colour = style === 'hires' ? (v) => rampAt(rampPos(v, NOVA_STARTS))
    : (v) => { let q = -1; NOVA_STARTS.forEach((s, i) => { if (v >= s) q = i; }); return q < 0 ? null : [...LEVELS[q].rgb, 158]; };
  return { px: sharePalette(colour), levels: style === 'hires' ? null : NOVA_STARTS, key: LEVELS.map((l) => ({ label: l.code, rgb: l.rgb })), unit: null };
}

/* ── the run and the clock ────────────────────────────────────────────────── */
/** The newest run while `on` (looked for again every three minutes), or the one named. { run, moments, error } */
export function useHyperRun(on, id = null) {
  const [run, setRun] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!on) return undefined;
    let alive = true;
    const read = () => loadHyper(id).then((m) => { if (alive) { setRun((r) => (r?.run_id === m.run_id && r?.published_utc === m.published_utc ? r : m)); setError(null); } })
      .catch((e) => { if (alive) setError(e.locked ? 'locked' : e.message || 'Hyper-Short could not be read'); });
    read();
    const t = id ? null : setInterval(() => { if (document.visibilityState === 'visible') read(); }, 3 * 60e3);
    return () => { alive = false; clearInterval(t); };
  }, [on, id]);
  const moments = useMemo(() => momentsOf(run), [run]);
  return { run, moments, error };
}
class Clock {
  constructor() { this.pos = 0; this.n = 1; this.subs = new Set(); }

  set(p) { this.pos = Math.max(0, Math.min(this.n - 1, p)); this.subs.forEach((f) => f(this.pos)); }

  on(f) { this.subs.add(f); return () => { this.subs.delete(f); }; }
}
/** The clock of a run: starts at the present time (an earlier run that was over by now: at its own start), and keeps its time
    when another run is shown. */
export function useHyperClock(moments) {
  const clock = useRef(null);
  if (!clock.current) clock.current = new Clock();
  const at = useRef(null);
  useEffect(() => {
    if (!moments.length) return undefined;
    const c = clock.current;
    c.n = moments.length;
    const last = moments[moments.length - 1].t, inside = (t) => t > moments[0].t && t <= last;
    c.set(posOf(moments, inside(at.current) ? at.current : inside(Date.now()) ? Date.now() : (moments.filter((x) => x.seen).pop() || moments[0]).t));
    return c.on((p) => { at.current = timeAt(moments, p); });
  }, [moments]);
  return clock.current;
}
/** What the clock says, in words; changes at most every five minutes of forecast time. */
export function useHyperWords(clock, moments) {
  const say = useCallback(() => {
    const t = timeAt(moments, clock.pos);
    if (t == null) return null;
    const at = Math.round(t / 300e3) * 300e3, d = Math.round((at - Date.now()) / 300e3) * 5, a = Math.abs(d), h = Math.floor(a / 60), mi = a % 60;
    const long = `${h ? `${h} h` : ''}${h && mi ? ' ' : ''}${mi || !h ? `${mi} min` : ''}`;
    const i = Math.min(moments.length - 1, Math.round(clock.pos)), today = dayKey(Date.now()), day = dayKey(at);
    /* (an earlier run can be weeks old: its day by date, how long ago in days) */
    return { at, time: hm(at), i, seen: moments[i].seen, frame: moments[i].frame, rel: a < 8 ? 'now' : d < -2880 ? `${Math.round(a / 1440)} days ago` : d < 0 ? `${long} ago` : `in ${long}`,
      day: day === today ? 'Today' : day === dayKey(Date.now() + 864e5) ? 'Tomorrow' : day === dayKey(Date.now() - 864e5) ? 'Yesterday'
        : new Date(at).toLocaleDateString('en-GB', { timeZone: TZ, ...(d < 0 ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'long' }) }) };
  }, [clock, moments]);
  const [words, setWords] = useState(say);
  useEffect(() => {
    const go = () => setWords((w) => { const n = say(); return w && n && w.at === n.at && w.i === n.i && w.rel === n.rel ? w : n; });
    go();
    const t = setInterval(go, 30e3), off = clock.on(go);
    return () => { clearInterval(t); off(); };
  }, [clock, say]);
  return words;
}

/* ── the map ──────────────────────────────────────────────────────────────── */
const EMPTY = { busy: false, error: null, map: true };
/** Draws the run on a Leaflet map at the clock's moment, reading the pictures it needs: the two on show first, then the
    next few, or all of them once playing. Returns { busy, error, map: can this browser draw it, has(i) }. */
export function useHyperMap({ mapRef, on, run, moments, layer, style, clock, playing, opacity = 0.92 }) {
  const lay = useRef(null), S = useRef({ key: '', pics: new Map(), reading: 0 }), args = useRef({});
  args.current = { run, moments, layer, playing };
  const [state, setState] = useState(EMPTY);
  const tell = (s) => setState((o) => (Object.keys(s).every((k) => o[k] === s[k]) ? o : { ...o, ...s }));

  const draw = useCallback(() => {
    const l = lay.current, s = S.current, { moments: ms } = args.current;
    if (!l || !ms?.length) return;
    const i = Math.min(ms.length - 1, Math.floor(clock.pos)), f = clock.pos - i, A = s.pics.get(i), B = f > 0.001 ? s.pics.get(i + 1) : null;
    const can = (x) => !!x?.pic && (!!x.pic.data || l.holds(x.pic.key)), okA = can(A), okB = can(B);
    if (okA && (okB || f <= 0.001)) { l.show(A.pic, okB ? B.pic : null, f, A.flow, okB ? (ms[i + 1].t - ms[i].t) / 1000 : 0); tell({ busy: false }); }
    else if (okA || okB) { l.show(okA ? A.pic : B.pic); tell({ busy: true }); }
    else tell({ busy: true });
  }, [clock]);

  const pump = useCallback(() => {
    const l = lay.current, s = S.current, { run: r, moments: ms, layer: ly, playing: pl } = args.current;
    if (!l || !r || !ms.length) return;
    const i = Math.min(ms.length - 1, Math.floor(clock.pos)), order = [i, i + 1];
    for (let k = 2; k <= (pl ? ms.length : 5); k++) order.push(pl ? (i + k) % ms.length : i + k);
    order.push(i - 1);
    for (const k of order) {
      if (s.reading >= 3) return;
      if (k < 0 || k >= ms.length || s.pics.has(k)) continue;
      const mine = s.key, slot = { pic: null, flow: null };
      s.pics.set(k, slot); s.reading += 1;
      const field = HYPER_LAYERS.find((x) => x.id === ly)?.field, mo = ms[k];
      const read = ly === 'rain' ? rainOf(r, mo) : mo.frame ? Promise.all([chanceOf(r, mo, field), rainOf(r, mo).catch(() => null)]).then(([c, q]) => ({ data: c.data, flow: q?.flow || null })) : Promise.reject(new Error('radar only'));
      read.then((got) => {
        if (S.current.key !== mine || !lay.current) return;
        slot.pic = { key: `${mine}|${k}`, data: got.data }; slot.flow = got.flow;
        if (lay.current.ready(slot.pic).holds(slot.pic.key)) slot.pic.data = null;      // on the graphics card now
        tell({ error: null });
      }).catch((e) => { if (S.current.key === mine) { slot.failed = true; if (mo.frame) tell({ error: e.message || 'The map could not be drawn' }); } })
        .finally(() => { if (S.current.key === mine) { s.reading -= 1; draw(); pump(); } });
    }
  }, [clock, draw]);

  const grid = run?.grid, gridKey = grid ? `${grid.x0}|${grid.y0}|${grid.nx}|${grid.ny}` : '';
  useEffect(() => {
    if (!on || !gridKey || !mapRef.current) return undefined;
    const again = () => { S.current = { key: S.current.key, pics: new Map(), reading: 0 }; pump(); };
    const l = lay.current = new RainLayer(grid, toBNG, { opacity, onrestore: again }).addTo(mapRef.current);
    mapRef.current.whenReady(() => { tell({ map: l.works() }); draw(); });        // a layer waits for its map's first view
    return () => { l.remove(); lay.current = null; S.current = { key: '', pics: new Map(), reading: 0 }; };
  }, [on, gridKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const look = useMemo(() => lookOf(layer, style, run), [layer, style, run]);
  useEffect(() => { lay.current?.setLook(look.px, look.levels); }, [look, on, gridKey]);
  const key = run ? `${run.run_id}|${run.published_utc}|${layer}` : '';
  useEffect(() => {
    if (!on || !key || !lay.current) return undefined;
    if (S.current.key !== key) { S.current = { key, pics: new Map(), reading: 0 }; lay.current.show(null); lay.current.keep(new Set()); }
    draw(); pump();
    return clock.on(() => { draw(); pump(); });
  }, [on, key, moments, clock, draw, pump, gridKey]);
  useEffect(() => { if (playing) pump(); }, [playing, pump]);
  const has = useCallback((i) => { const p = S.current.pics.get(i); return !!p && (p.failed || !!p.pic); }, []);
  return { ...state, look, has, layer: lay };
}
/** What the map says at a point, for a mouse on it: { v (mm/h or 0-1), snow, t } of the moment nearest the clock, or null. The
    moment's file is read again (the browser still has it) the first time, then kept until another moment is asked for. */
export function useHyperRead({ run, moments, layer, clock }) {
  const kept = useRef({ key: '', got: null });
  return useCallback(async (lat, lon) => {
    const i = Math.min(moments.length - 1, Math.round(clock.pos)), mo = moments[i], c = run && mo && cellOf(run.grid, lat, lon);
    if (!c) return null;
    const key = `${run.run_id}|${run.published_utc}|${layer}|${i}`;
    if (kept.current.key !== key) kept.current = { key, got: layer === 'rain' ? rainOf(run, mo) : mo.frame ? chanceOf(run, mo, HYPER_LAYERS.find((x) => x.id === layer)?.field) : Promise.resolve(null) };
    const d = (await kept.current.got.catch(() => null))?.data;
    if (!d) return null;
    const k = (Math.round(c.j) * run.grid.nx + Math.round(c.i)) * 2;
    return { v: layer === 'rain' ? rateOf(d[k]) : d[k] / 255, snow: d[k + 1] / 255, t: mo.t };
  }, [run, moments, layer, clock]);
}
/** Plays the clock: a moment of 15 minutes takes 0.42 s, the later longer ones a little more; it waits for a picture that
    is still coming, and starts again a moment after the end. */
export function useHyperPlay({ clock, moments, playing, has }) {
  useEffect(() => {
    if (!playing || moments.length < 2) return undefined;
    let raf = 0, last = performance.now(), hold = 0;
    const step = (now) => {
      const dt = Math.min(80, now - last), i = Math.floor(clock.pos);
      last = now;
      if (clock.pos >= moments.length - 1) { hold += dt; if (hold > 1300) { hold = 0; clock.set(0); } }
      else if (has(i) && has(i + 1)) { const gap = (moments[i + 1].t - moments[i].t) / 60e3; clock.set(clock.pos + dt / (gap <= 15 ? 420 : gap <= 30 ? 560 : 740)); }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [clock, moments, playing, has]);
}

/* ── the storms being followed: where each came from, and where it is heading ── */
/** Whether the clock is still near enough to the newest radar picture for the storm tracks to mean something: they show
    where each storm was then and where it is an hour later. */
export const tracksNow = (run, words) => !run || !words || words.at <= Date.parse(run.init_utc) + 60 * 6e4;
export function useStormTracks(mapRef, run, on) {
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !on || !run?.storms?.length) return undefined;
    const pane = m.getPane('storms') || m.createPane('storms');
    pane.style.zIndex = 635; pane.style.pointerEvents = 'none';
    const g = L.layerGroup().addTo(m), line = (pts, o) => L.polyline(pts, { pane: 'storms', interactive: false, lineCap: 'round', ...o }).addTo(g);
    const tags = [];
    for (const s of run.storms) {
      const here = [s.lat, s.lon], next = [here, ...s.next.map((p) => [p[0], p[1]])], past = [...s.past.map((p) => [p[0], p[1]]), here];
      if (past.length > 1) line(past, { color: '#fff', weight: 2, opacity: 0.75, dashArray: '1 6' });
      line(next, { color: '#0b1220', weight: 5, opacity: 0.75 }); line(next, { color: '#fff', weight: 2.4 });
      for (const p of s.next) if (p[2] % 30 === 0) L.circleMarker([p[0], p[1]], { pane: 'storms', interactive: false, radius: 3, color: '#0b1220', weight: 1.4, fillColor: '#fff', fillOpacity: 1 }).addTo(g);
      tags.push([here, s.strikes ? 72 : 60, L.marker(here, { pane: 'storms', interactive: false, keyboard: false, icon: L.divIcon({ className: 'hv-storm', iconSize: [0, 0], html: `<span>${s.strikes ? '<svg viewBox="0 0 24 24" width="11" height="11"><path d="M13 2 4 14h7l-1 8 9-12h-7z" fill="#facc15" stroke="#1c1300" stroke-width="1.6" stroke-linejoin="round"/></svg>' : ''}<b>${s.mph} mph</b></span>` }) }).addTo(g)]);
    }
    /* the speeds, the worst storm's first: right of its storm, or left of it, or not at all where another is in the way
       or it would run off the map */
    const place = () => {
      const taken = [], wide = m.getSize().x;
      for (const [here, w, tag] of tags) {
        const { x, y } = m.latLngToContainerPoint(here), el = tag.getElement();
        const side = [x + 6, x - w - 6].findIndex((l) => l > 2 && l + w < wide - 2 && taken.every((t) => l + w < t[0] || l > t[0] + t[1] || Math.abs(y - t[2]) > 19));
        if (side >= 0) taken.push([side ? x - w - 6 : x + 6, w, y]);
        el?.classList.toggle('left', side === 1); el?.classList.toggle('off', side < 0);
      }
    };
    let gone = false;
    m.whenReady(() => { if (!gone) { place(); m.on('moveend', place); } });      // (a map that has just been made may have no view yet)
    return () => { gone = true; m.off('moveend', place); g.remove(); };
  }, [mapRef, run, on]);
}

/* ── the slider: every moment the same step apart, the radar's part marked ── */
export function HyperTrack({ clock, moments, words, onGrab }) {
  const el = useRef(null), held = useRef(null), n = moments.length;
  useEffect(() => { const go = (p) => el.current?.style.setProperty('--hv-at', String(n > 1 ? p / (n - 1) : 0)); go(clock.pos); return clock.on(go); }, [clock, n]);
  const seen = moments.filter((x) => x.seen).length, place = (i) => `${n > 1 ? (i / (n - 1)) * 100 : 0}%`;
  /* the hours named under it: whole ones, never closer than a tenth of its length */
  const ticks = useMemo(() => {
    const out = [];
    if (!n) return out;
    for (let t = Math.ceil(moments[0].t / 36e5) * 36e5; t <= moments[n - 1].t; t += 36e5) {
      const i = posOf(moments, t);                            // an hour may lie between two moments
      if (!out.length || i - out[out.length - 1].i >= n / 9.5) out.push({ i, text: hm(t).slice(0, 2) });
    }
    return out;
  }, [moments, n]);
  const move = (x) => { const r = el.current.querySelector('.hv-rail').getBoundingClientRect(); clock.set(((x - r.left) / r.width) * (n - 1)); };
  const nudge = (d) => clock.set(d > 0 ? Math.floor(clock.pos + 1e-6) + 1 : Math.ceil(clock.pos - 1e-6) - 1);
  return (
    <div ref={el} className="hv-track" role="slider" tabIndex={0} aria-label="Forecast time" aria-valuemin={0} aria-valuemax={Math.max(0, n - 1)} aria-valuenow={words?.i ?? 0}
      aria-valuetext={words ? `${words.day} ${words.time}` : ''}
      onPointerDown={(e) => { onGrab?.(); held.current = e.pointerId; try { el.current.setPointerCapture(e.pointerId); } catch { /* fine */ } move(e.clientX); }}
      onPointerMove={(e) => { if (held.current === e.pointerId) move(e.clientX); }}
      onPointerUp={() => { held.current = null; }} onPointerCancel={() => { held.current = null; }}
      onKeyDown={(e) => { const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]; if (d) { e.preventDefault(); onGrab?.(); nudge(d); } }}>
      <div className="hv-rail">
        {seen > 1 && <span className="hv-seen" style={{ width: place(seen - 1) }} title="Seen by the radar" />}
        <span className="hv-done" />
        <span className="hv-thumb" />
      </div>
      <div className="hv-ticks" aria-hidden="true">{ticks.map((k) => <span key={k.i} style={{ left: place(k.i) }}>{k.text}</span>)}</div>
    </div>
  );
}
export function PlayButton({ playing, setPlaying, className = '' }) {
  return (
    <button type="button" className={`hv-play ${className}`} onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'}>
      {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
    </button>
  );
}

/** How it is made, in plain words. */
export function HyperHow() {
  return (
    <div className="hv-how">
      <p><b>It starts from what is happening.</b> The newest radar picture, 1.5 km across a square, and the lightning of the last hour are its starting point.</p>
      <p><b>It follows the rain.</b> The last pictures show how every part of the rain is moving, and whether it is growing or fading. Each area is carried on along its own path.</p>
      <p><b>The UKV takes over bit by bit.</b> Radar cannot see new showers coming. So the Met Office’s UKV model joins in, moved to where the radar shows its rain to be: small showers change over within the first hour, wide bands of rain hours later.</p>
      <p><b>Storm tracks</b> show where each heavy shower or storm has come from and where it should be in the next hour, with a dot every 30 minutes.</p>
      <p>The first two hours are the most certain. After that, look at the chances more than at the exact place of a shower.</p>
    </div>
  );
}

/* ── the rain to come at a place ──────────────────────────────────────────── */
export function useHyperPlace(run, pick) {
  const [got, setGot] = useState(null);
  const key = run && pick ? `${run.run_id}|${pick.lat.toFixed(4)}|${pick.lon.toFixed(4)}` : '';
  useEffect(() => {
    setGot(null);
    if (!key) return undefined;
    let alive = true;
    loadPlace(run, pick.lat, pick.lon).then((d) => { if (alive) setGot(d || { off: true }); }).catch(() => { if (alive) setGot({ error: true }); });
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return got;
}
/** What is coming to a place, in one line: "Rain from about 18:45 until 20:15". */
export function placeWords(d, at = Date.now()) {
  if (!d?.t) return '';
  const now = at > d.t[d.t.length - 1] ? d.t[0] : at;                   // an earlier run that is over: what it said from its start
  const from = Math.max(0, d.t.findIndex((t) => t > now) - 1), s = d.t.slice(from).map((t, i) => ({ t: Math.max(t, now), rate: d.rain[from + i] })), sp = spellOf(s);
  if (sp?.from == null) return `No rain expected before ${hm(d.t[d.t.length - 1])}${dayKey(d.t[d.t.length - 1]) === dayKey(now) ? '' : ' tomorrow'}`;
  const k = d.t.findIndex((t) => t >= sp.mostAt), sn = d.snow?.[k] || 0, what = sn > 0.7 ? 'Snow' : sn > 0.25 ? 'Sleet' : 'Rain';
  const near = (t) => hm(Math.round(t / 300e3) * 300e3), day = (t) => (dayKey(t) === dayKey(now) ? '' : ' tomorrow');
  /* clearly heavier rain after this spell is worth a word too */
  const later = sp.to ? s.filter((x) => x.t > sp.to).reduce((a, b) => (b.rate > (a?.rate || 0) ? b : a), null) : null, said = sp.to || sp.from;
  const more = later && later.rate >= Math.max(0.5, 1.5 * sp.most) ? `, heavier around ${near(later.t)}${day(later.t) === day(said) ? '' : day(later.t)}` : '';
  if (sp.now) return sp.to ? `${what} until about ${near(sp.to)}${day(sp.to)}${more}` : `${what} on and off for the whole forecast`;
  return `${what} from about ${near(sp.from)}${day(sp.from)}${sp.to ? ` until ${near(sp.to)}${day(sp.from) === day(sp.to) ? '' : day(sp.to)}` : ''}${more}`;
}
/** What the bars show: the next six hours by the quarter of an hour or, when the rain only comes later, the next 24 by the hour. */
export function barsOf(d, now = Date.now()) {
  const from = Math.max(0, d.t.findIndex((t) => t > now) - 1), at = (i) => ({ t: d.t[i], rate: d.rain[i], snow: d.snow?.[i] || 0, sure: d.p_rain?.[i] ?? 1 });
  const all = d.t.slice(from).map((_, i) => at(from + i)), first = spellOf(all)?.from;
  if (first == null || first <= now + 6 * 36e5) return { hours: 6, list: all.filter((x) => x.t <= now + 6 * 36e5) };
  const list = [];
  for (let t = Math.floor(now / 36e5) * 36e5; t < now + 24 * 36e5; t += 36e5) {
    const xs = all.filter((x) => x.t >= t && x.t < t + 36e5);
    if (xs.length) list.push({ ...xs.reduce((a, b) => (b.rate > a.rate ? b : a)), t, rate: xs.reduce((s, x) => s + x.rate, 0) / xs.length });
  }
  return { hours: 24, list };
}
/** Them drawn: the taller the heavier, the paler the less certain. */
export function PlaceBars({ d }) {
  const { hours, list } = barsOf(d);
  if (!list.length) return null;
  const top = Math.max(2, ...list.map((x) => x.rate)), named = (x, k) => (hours === 6 ? x.t % 36e5 === 0 : k % 4 === 0);
  return (
    <div className="hv-bars" role="img" aria-label="Rain here over the next hours">
      <div className="hv-bars-row">
        {list.map((x) => <i key={x.t} style={x.rate < 0.05 ? { height: 2 } : { height: `${Math.max(8, Math.sqrt(x.rate / top) * 100)}%`, background: `rgb(${rainColour(x.rate, x.snow).join(',')})`, opacity: 0.35 + 0.65 * Math.min(1, x.sure) }} />)}
      </div>
      <div className="hv-bars-hours">{list.map((x, k) => (named(x, k) ? <span key={x.t} style={{ left: `${((k + 0.5) / list.length) * 100}%` }}>{hm(x.t).slice(0, 2)}</span> : null))}</div>
    </div>
  );
}
