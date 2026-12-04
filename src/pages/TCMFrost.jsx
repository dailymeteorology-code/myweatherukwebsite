/* MWUK FROST — MyWeatherUK's own snow model, on a page of its own (Forecast menu).

   Every six hours the model blends every forecast of eight models and their ensembles, each brought
   down to 2 km over the UK and Ireland's hills (tools/tcm-frost), into the chance of snow, a
   four-level snow risk and the snow expected, ten days ahead. The site keeps the last 48 hours of
   runs (server/tcmFrost.js). This page shows a run.

   Rebuilt on 4 Dec 2026 (the user: "make the MWUK FROST page much better and more mobile friendly, for
   the mobile version make it look like a actual app"):

     the outlook: one line for the ten days, the highest risk anywhere and when
     the map: any of its four layers at any of its times, a button for each day (that day's highest
       risk), the UK and Ireland or one country, the hills shaded beneath; tap anywhere for that
       spot's ten days
     snow by place: two dozen towns and snowy spots, each a row with its ten days as a strip of
       colour and its snowiest day in words (it was a table that ran off a phone's side)
     the run, and how the model works and what each risk level means (the i at the top)

   On a phone it is laid out as an app's screen: a large title, the map first and as tall as the
   screen allows, the days in a grid (nothing scrolls sideways), lists of rows, and a spot's ten
   days in a sheet that slides up. On a computer the map and the lists sit side by side.

   Liquid glass in the site's light and dark themes; the map is always dark, which snow reads best
   on. The map is drawn by components/frost/frostMap, nothing here depends on another page. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Info, Loader2, MapPin, Pause, Play, Snowflake, X } from 'lucide-react';
import { useTheme } from '@/components/ThemeContext';
import { projection } from '@/lib/modelGrids';
import { ukZone } from '@/lib/ukZone';
import { SNOW_RISK_LEVELS, SNOW_RISK_NAMES, snowRiskLevel, cmText } from '@/lib/frostKey';
import { LAYERS, NX, NY, REGIONS, colourOf, drawMap, fetchRuns, fieldCanvas, fit, frostFrame, groundCanvas, loadLines, loadTerrain } from '@/components/frost/frostMap';

const H = 3600e3;
const londonDay = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const londonMidnight = (day) => {
  const t = Date.parse(`${day}T00:00:00Z`);
  return t - Number(new Date(t).toLocaleString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hourCycle: 'h23' })) * H;
};
const nextDay = (day) => new Date(Date.parse(`${day}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
const clock = (ms) => new Date(ms).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
const weekday = (ms, long) => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: long ? 'long' : 'short' });
const dateShort = (ms) => new Date(ms).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' });
/* "Today", "Tomorrow", "Sun 15" */
function dayName(day, today = londonDay(Date.now())) {
  if (day === today) return 'Today';
  if (day === nextDay(today)) return 'Tomorrow';
  const t = Date.parse(`${day}T12:00:00Z`);
  return `${new Date(t).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short' })} ${Number(day.slice(8))}`;
}
/* "today", "tomorrow", "on Sunday", and "on Sunday 22nd" from a week out */
function onDay(day, today = londonDay(Date.now())) {
  if (day === today) return 'today';
  if (day === nextDay(today)) return 'tomorrow';
  const t = Date.parse(`${day}T12:00:00Z`), n = Number(day.slice(8));
  const wd = new Date(t).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long' });
  const th = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th';
  return (t - Date.parse(`${today}T12:00:00Z`)) / 864e5 >= 6 ? `on ${wd} ${n}${th}` : `on ${wd}`;
}
const runName = (r) => `${String(new Date(r.run).getUTCHours()).padStart(2, '0')}Z ${dateShort(Date.parse(r.run))}`;
const pct = (p) => (p == null ? '—' : p < 1 ? '<1%' : `${Math.round(p)}%`);
const validOf = (run, L) => Date.parse(run.run) + L * H;
const P_UK = projection('uk');

/* towns and snowy spots for the table, north to south */
const PLACES = [
  ['Lerwick', 60.155, -1.145], ['Kirkwall', 58.981, -2.96], ['Inverness', 57.478, -4.224], ['Aviemore', 57.195, -3.825],
  ['Braemar', 57.006, -3.397], ['Aberdeen', 57.149, -2.094], ['Fort William', 56.82, -5.105], ['Glasgow', 55.861, -4.251],
  ['Edinburgh', 55.953, -3.188], ['Leadhills', 55.42, -3.76], ['Newcastle', 54.978, -1.617], ['Alston', 54.811, -2.438],
  ['Belfast', 54.597, -5.93], ['Leeds', 53.8, -1.549], ['Manchester', 53.481, -2.242], ['Buxton', 53.259, -1.911],
  ['Dublin', 53.349, -6.26], ['Birmingham', 52.486, -1.89], ['Brecon', 51.946, -3.388], ['Cardiff', 51.481, -3.179],
  ['London', 51.507, -0.128], ['Princetown', 50.544, -3.99],
];

/* the London days a run covers: the lead at each day's end (the 24 hours to it are the day), and
   the one nearest its midday */
function runDays(run) {
  if (!run?.leads?.length) return [];
  const t0 = Date.parse(run.run), last = validOf(run, run.leads[run.leads.length - 1]);
  const near = (ms, tol) => {
    let best = null, gap = Infinity;
    for (const L of run.leads) { const g = Math.abs(validOf(run, L) - ms); if (g <= tol && g < gap) { best = L; gap = g; } }
    return best;
  };
  const out = [];
  for (let d = londonDay(t0 + H); ; d = nextDay(d)) {
    const start = londonMidnight(d), end = londonMidnight(nextDay(d));
    if (start > last) break;
    out.push({ day: d, end: end <= last + 1.5 * H ? near(end, 1.5 * H) : null, mid: near(start + 12 * H, 3 * H) ?? near(Math.min(last, start + 18 * H), 6 * H), part: start < t0 });
  }
  return out;
}

async function pointAt(lat, lon, tag) {
  const r = await fetch(`/api/frost/point?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}${tag ? `&run=${tag}` : ''}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`MWUK FROST: ${r.status}`);
  return r.json();
}

/* a phone: the app's layout (the same width the site's shell changes at) */
const PHONE_Q = '(max-width: 767.98px)';
function usePhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(PHONE_Q).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(PHONE_Q);
    if (!mq) return undefined;
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}
const dayShort = (day) => `${new Date(Date.parse(`${day}T12:00:00Z`)).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short' })} ${Number(day.slice(8))}`;
const dayLetter = (day) => new Date(Date.parse(`${day}T12:00:00Z`)).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'narrow' });

/* ── the map ─────────────────────────────────────────────────────────────── */
function FrostMap({ run, layer, lead, region, pin, onPick, tall }) {
  const wrap = useRef(null), cv = useRef(null);
  const [w, setW] = useState(0);
  const [terrain, setTerrain] = useState(null);
  const [lines, setLines] = useState(null);
  const [frame, setFrame] = useState(null);
  const [hover, setHover] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    loadTerrain().then(setTerrain).catch((e) => setErr(e.message));
    loadLines().then(setLines).catch(() => {});
  }, []);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!run || lead == null) return undefined;
    let live = true;
    frostFrame(run.tag, LAYERS[layer].v, lead).then((f) => live && setFrame({ f, layer })).catch(() => live && setFrame(null));
    const i = run.leads.indexOf(lead);                    // the next time ready for playing
    if (i >= 0 && i + 1 < run.leads.length) frostFrame(run.tag, LAYERS[layer].v, run.leads[i + 1]).catch(() => {});
    return () => { live = false; };
  }, [run, layer, lead]);
  const ground = useMemo(() => (terrain ? groundCanvas(terrain) : null), [terrain]);
  const field = useMemo(() => (frame ? fieldCanvas(frame.f, frame.layer) : null), [frame]);
  const box = REGIONS[region].box;
  /* as tall as its area's shape asks, up to `tall` of the screen: on a phone the whole map with its
     slider and its days in one screen */
  const h = w ? Math.round(Math.max(280, Math.min(w * ((box[3] - box[1]) / (box[2] - box[0])), (typeof window !== 'undefined' ? window.innerHeight : 900) * tall))) : 0;
  useEffect(() => {
    const c = cv.current;
    if (!c || !w || !h) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    drawMap(c.getContext('2d'), { w, h, dpr, box, ground, field, lines: lines?.lines, cities: lines?.cities, pin });
  }, [w, h, ground, field, lines, region, pin]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = (e) => {
    const r = cv.current.getBoundingClientRect();
    const { s, ox, oy } = fit(box, w, h);
    const gx = (e.clientX - r.left - ox) / s, gy = (e.clientY - r.top - oy) / s;
    return { gx, gy, x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const move = (e) => {
    if (!frame || !w || e.pointerType === 'touch') return;      // a finger taps for the spot's ten days instead
    const p = at(e), i = Math.floor(p.gy), j = Math.floor(p.gx);
    if (i < 0 || j < 0 || i >= frame.f.head.ny || j >= frame.f.head.nx) { setHover(null); return; }
    const k = i * frame.f.head.nx + j, b = frame.f.q[k];
    setHover({ ...p, v: b === 255 ? null : frame.f.table[b], z: terrain ? terrain.h[k] : null });
  };
  const L = LAYERS[layer];
  const said = (v) => (v == null ? 'outside the model' : layer === 'risk' ? `${SNOW_RISK_NAMES[Math.round(v)] === 'None' ? 'No' : SNOW_RISK_NAMES[Math.round(v)]} risk`
    : layer === 'chance' ? `${pct(v)} chance of snow` : v < 0.2 ? 'no snow' : `${cmText(v)} of snow`);

  return (
    <div ref={wrap} className="fr-map" style={{ height: h || 420 }}>
      <canvas ref={cv} style={{ width: w, height: h }} onPointerMove={move} onPointerLeave={() => setHover(null)}
        onClick={(e) => { const p = at(e); if (p.gx >= 0 && p.gy >= 0 && p.gx < NX && p.gy < NY) onPick(p); }} aria-label={`Map of ${L.label.toLowerCase()} from MWUK FROST. Tap anywhere on land for that spot's ten days.`} role="img" />
      {(!ground || !field) && !err && <div className="fr-map-wait"><Loader2 size={18} className="fr-spin" /> {run ? 'Drawing the map…' : 'Loading the runs…'}</div>}
      {err && <div className="fr-map-wait">The map could not load ({err}).</div>}
      {hover && hover.v !== undefined && (
        <div className="fr-readout" style={{ left: Math.min(hover.x + 14, w - 190), top: Math.max(8, hover.y - 44) }}>
          <b>{said(hover.v)}</b>{hover.z > 0 ? <span>about {Math.round(hover.z / 10) * 10} m up</span> : null}
        </div>
      )}
    </div>
  );
}

/* the key of a layer */
function Key({ layer }) {
  const L = LAYERS[layer];
  return (
    <div className="fr-key" aria-label={`Key: ${L.label}`}>
      {L.key.map(([v, label]) => {
        const c = colourOf(layer, v);
        return <span key={v}><i style={{ background: c ? `rgb(${c[0]},${c[1]},${c[2]})` : 'transparent' }} />{label}</span>;
      })}
      {L.unit && <em>{L.unit}</em>}
    </div>
  );
}

/* a spot's ten days: the chance of snow each period (coloured by its risk) and each day's row */
function Bars({ point }) {
  const now = Date.now();
  const steps = point.steps.map((s, k) => ({ ...s, t: Date.parse(s.valid), t0: k ? Date.parse(point.steps[k - 1].valid) : Date.parse(point.run) })).filter((s) => s.t > now);
  if (!steps.length) return null;
  const t0 = Math.max(steps[0].t0, now), t1 = steps[steps.length - 1].t, span = t1 - t0;
  const top = Math.max(30, ...steps.map((s) => s.chance * 1.1));
  return (
    <svg className="fr-bars" viewBox="0 0 1000 120" preserveAspectRatio="none" role="img" aria-label="The chance of snow falling here in each period of the next ten days">
      {[25, 50, 75].filter((v) => v < top).map((v) => <line key={v} x1="0" x2="1000" y1={120 - (v / top) * 116} y2={120 - (v / top) * 116} className="fr-guide" />)}
      {steps.map((s) => {
        const x0 = ((Math.max(s.t0, t0) - t0) / span) * 1000, x1 = ((s.t - t0) / span) * 1000;
        const lv = snowRiskLevel(s.risk), hh = Math.max(s.chance >= 1 ? 3 : 1, (s.chance / top) * 116);
        return <rect key={s.lead} x={x0 + 0.6} width={Math.max(0.8, x1 - x0 - 1.2)} y={120 - hh} height={hh} rx="1.5"
          fill={lv ? lv.colour : s.chance >= 1 ? '#dce7f5' : 'rgba(150,170,195,0.25)'}><title>{`${dateShort(s.t)} ${clock(s.t)}: ${pct(s.chance)} chance of snow${lv ? `, ${lv.name} risk` : ''}`}</title></rect>;
      })}
    </svg>
  );
}
/* each day of a spot as a row: the day, its risk, the snow expected and the chance of 1 cm */
function DayRows({ days, today }) {
  return (
    <div className="fr-list fr-dayrows">
      {days.map((d) => {
        const lv = snowRiskLevel(d.risk);
        return (
          <div key={d.date} className="fr-row" style={{ '--c': lv ? lv.colour : 'transparent' }}>
            <i className="fr-row-bar" aria-hidden="true" />
            <span className="fr-row-main"><b>{dayName(d.date, today)}</b><small>{lv ? `${lv.name} risk` : d.p0 >= 5 ? `${pct(d.p0)} chance of a dusting` : 'No snow expected'}</small></span>
            <span className="fr-row-val"><b>{d.cm >= 0.2 ? cmText(d.cm) : '—'}</b><small>1 cm or more {pct(d.p1)}</small></span>
          </div>
        );
      })}
    </div>
  );
}
/* the snowiest of a place's days: the highest risk, then the best chance of 1 cm */
const worstDay = (days) => days.reduce((a, b) => (!a || b.risk > a.risk || (b.risk === a.risk && b.p1 > a.p1) ? b : a), null);
function PointBody({ pick, point, loading, error }) {
  const today = londonDay(Date.now());
  const days = (point?.days || []).filter((d) => d.date >= today);
  const worst = worstDay(days);
  const wlv = worst && snowRiskLevel(worst.risk);
  return (
    <>
      {loading && <p className="fr-note"><Loader2 size={14} className="fr-spin" /> Loading the ten days…</p>}
      {error && <p className="fr-note">{error}</p>}
      {!loading && !error && !point && <p className="fr-note">MWUK FROST covers the land of the UK and Ireland: pick a spot on land.</p>}
      {point && (
        <>
          <p className="fr-lead">{wlv ? `A ${wlv.name.toLowerCase()} risk of snow ${onDay(worst.date, today)}: a ${pct(worst.p1)} chance of 1 cm or more${worst.cm >= 0.2 ? `, ${cmText(worst.cm)} expected` : ''}.`
            : days.some((d) => d.p0 >= 5) ? 'Little chance of snow in the next ten days.' : 'No snow expected in the next ten days.'}</p>
          <p className="fr-cap">The chance of snow falling, through the ten days</p>
          <Bars point={point} />
          <DayRows days={days} today={today} />
          <p className="fr-note">Each day is 00:00 to 24:00. The amounts are fresh snow falling, not the depth lying.</p>
          <Link className="fr-go" to={`/LocationWeather?lat=${pick.lat.toFixed(4)}&lon=${pick.lon.toFixed(4)}${pick.name ? `&name=${encodeURIComponent(pick.name)}` : ''}`}>The full forecast for here <ChevronRight size={16} /></Link>
        </>
      )}
    </>
  );
}
const coords = (pick) => `${pick.lat.toFixed(2)}°N ${Math.abs(pick.lon).toFixed(2)}°${pick.lon < 0 ? 'W' : 'E'}`;
const pickTitle = (pick) => pick.name || coords(pick);
const pickSub = (pick) => `${pick.name ? coords(pick) : 'The spot you picked'}${pick.z > 0 ? ` · about ${Math.round(pick.z / 10) * 10} m up` : ''}`;

/* a sheet over the page: up from the foot of a phone's screen, a dialog in the middle of a computer's */
function Sheet({ title, sub, light, onClose, children }) {
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    const was = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', key); document.body.style.overflow = was; };
  }, [onClose]);
  return createPortal(
    <div className={`fr-vars fr-sheet-root${light ? ' fr-light' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
      <div className="fr-sheet-back" onClick={onClose} />
      <div className="fr-sheet">
        <i className="fr-sheet-grab" aria-hidden="true" />
        <header className="fr-sheet-head">
          <div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
          <button type="button" className="fr-icon" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </header>
        <div className="fr-sheet-body">{children}</div>
      </div>
    </div>, document.body);
}

/* how the model works and what each level means: behind the i at the top */
function HowBody({ run }) {
  return (
    <div className="fr-how">
      <h3>What the risk levels mean</h3>
      <div className="fr-list">
        {SNOW_RISK_LEVELS.map((l) => (
          <div key={l.level} className="fr-row" style={{ '--c': l.colour }}>
            <i className="fr-row-bar" aria-hidden="true" />
            <span className="fr-row-main"><b>{l.name}</b><small>{l.rule} in 24 hours</small></span>
          </div>
        ))}
      </div>
      <h3>The forecasts</h3>
      <p>The Met Office UKV (2 km) and Global, ECMWF’s IFS and AIFS, and NOAA’s GFS, with the ECMWF IFS (50 members), ECMWF AIFS (50) and NOAA GEFS (30) ensembles: {run ? `${run.members} forecasts in this run` : 'about 136 forecasts a run'}, all public open data. Where a model’s 06Z or 18Z run stops short of ten days, its longer run carries it on.</p>
      <h3>Down to 2 km</h3>
      <p>Each forecast is brought down to every 2 km of the UK and Ireland: its temperature moved to the real height of the ground with the model’s own lapse rate, the snow line set by the wet bulb, more snow where hills rise above the model’s smoothed ones, and the snow’s depth from its water by a ratio that depends on the temperature.</p>
      <h3>Blended</h3>
      <p>The UKV leads the first day or two, the ensembles carry the spread later. The chance of snow is the share of forecasts with at least 0.2 cm; the amount is their probability-matched mean (the pattern of the average, the amounts of the forecasts themselves); the risk comes from the chances of 24-hour totals.</p>
      <h3>Honestly</h3>
      <p>MWUK FROST is new and not yet checked against snow that fell: its chances are the forecasts’ own. Amounts are fresh snow falling, not the depth lying, which melting and drifting change.</p>
      <p className="fr-note">The same runs are on <Link to="/ModelData">Model Data</Link> (pick MWUK FROST, or lay its snow over any model with the Snow overlay) and in each place’s <Link to="/LocationWeather">Location Weather</Link>.</p>
    </div>
  );
}

/* ── the page ────────────────────────────────────────────────────────────── */
export default function TCMFrost() {
  const { isDark } = useTheme();
  const phone = usePhone();
  const [runs, setRuns] = useState(null);
  const [err, setErr] = useState(null);
  const [tag, setTag] = useState('');
  const [layer, setLayer] = useState('risk');
  const [region, setRegion] = useState('ukie');
  const [li, setLi] = useState(null);                       // the time on show: an index into the run's leads
  const [playing, setPlaying] = useState(false);
  const [peaks, setPeaks] = useState({});                   // day -> { risk, cm }
  const [peaksDone, setPeaksDone] = useState(false);
  const [table, setTable] = useState(null);                 // the places' days
  const [pick, setPick] = useState(null);
  const [point, setPoint] = useState({ data: null, loading: false, error: null });
  const [how, setHow] = useState(false);

  useEffect(() => {
    let live = true;
    const get = () => fetchRuns().then((rs) => live && setRuns(rs)).catch((e) => live && setErr(e.message));
    get();
    const t = setInterval(get, 10 * 60e3);
    return () => { live = false; clearInterval(t); };
  }, []);
  const run = useMemo(() => (runs?.length ? runs.find((r) => r.tag === tag) || runs[0] : null), [runs, tag]);
  const runKey = run ? `${run.tag}|${run.created}` : '';
  const days = useMemo(() => runDays(run), [runKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the time first shown: the end of the first day with any risk (or of today) */
  useEffect(() => {
    if (!run) return;
    setLi((cur) => {
      if (cur != null && cur < run.leads.length) return cur;
      const d = days.find((x) => x.end != null && x.day >= londonDay(Date.now())) || days[0];
      return Math.max(0, run.leads.indexOf(d?.end ?? run.leads[0]));
    });
  }, [runKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /* each day's highest risk and most snow anywhere, for its button and the outlook */
  useEffect(() => {
    if (!run) return undefined;
    let live = true;
    setPeaks({}); setPeaksDone(false);
    (async () => {
      for (const d of days) {
        if (d.end == null) continue;
        try {
          const [r, a] = await Promise.all([frostFrame(run.tag, 'snow_risk', d.end), frostFrame(run.tag, 'snow_24h', d.end)]);
          let risk = 0, cm = 0;
          for (let i = 0; i < r.q.length; i++) { const b = r.q[i]; if (b !== 255 && b > risk) risk = b; }
          for (let i = 0; i < a.q.length; i++) { const b = a.q[i]; if (b !== 255 && a.table[b] > cm) cm = a.table[b]; }
          if (!live) return;
          setPeaks((p) => ({ ...p, [d.day]: { risk, cm } }));
        } catch { /* a day still to come in a run being mirrored */ }
      }
      if (live) setPeaksDone(true);
    })();
    return () => { live = false; };
  }, [runKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the places, day by day */
  useEffect(() => {
    if (!run) return undefined;
    let live = true;
    setTable(null);
    Promise.all(PLACES.map(([name, lat, lon]) => pointAt(lat, lon, run.tag).then((p) => ({ name, lat, lon, p })).catch(() => ({ name, lat, lon, p: null }))))
      .then((rows) => live && setTable(rows));
    return () => { live = false; };
  }, [runKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the spot picked */
  useEffect(() => {
    if (!pick || !run) return undefined;
    let live = true;
    setPoint({ data: null, loading: true, error: null });
    pointAt(pick.lat, pick.lon, run.tag).then((p) => live && setPoint({ data: p, loading: false, error: null }))
      .catch((e) => live && setPoint({ data: null, loading: false, error: e.message }));
    return () => { live = false; };
  }, [pick, runKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /* playing: a step every 0.7 s, round to the start at the end */
  useEffect(() => {
    if (!playing || !run) return undefined;
    const t = setInterval(() => setLi((i) => ((i ?? 0) + 1) % run.leads.length), 700);
    return () => clearInterval(t);
  }, [playing, runKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const lead = run && li != null ? run.leads[Math.min(li, run.leads.length - 1)] : null;
  const shownMs = run && lead != null ? validOf(run, lead) : null;
  const shownDay = shownMs ? londonDay(shownMs - 1) : null;  // a day's end (00:00) belongs to that day
  const goDay = (d) => {
    const L = layer === 'chance' ? d.mid : d.end ?? d.mid;
    if (L != null) { setPlaying(false); setLi(run.leads.indexOf(L)); }
  };
  const onPick = useCallback(({ gx, gy }) => {
    const [lon, lat] = P_UK.fromGrid(gx, gy);
    loadTerrain().then((t) => {
      const k = Math.floor(gy) * t.nx + Math.floor(gx);
      setPick({ lat, lon, gx, gy, z: t.h[k] });
    }).catch(() => setPick({ lat, lon, gx, gy }));
  }, []);
  const sideRef = useRef(null);
  const pickPlace = (row) => {
    const [gx, gy] = P_UK.toGrid(row.lon, row.lat);
    setPick({ lat: row.lat, lon: row.lon, gx, gy, name: row.name });
    if (!phone) sideRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  const closePick = useCallback(() => setPick(null), []);
  const closeHow = useCallback(() => setHow(false), []);
  const nextRun = run ? Date.parse(run.run) + 6 * H + 8.75 * H : null;
  const today = londonDay(Date.now());
  const tableDays = (table || []).find((r) => r.p)?.p.days.map((d) => d.date).filter((d) => d >= today) || [];

  /* the outlook: the highest risk anywhere in the days ahead, and when */
  const outlook = useMemo(() => {
    if (!run) return { c: null, title: err ? 'MWUK FROST could not be loaded' : 'Loading the latest run…', text: err || 'The snow model runs every six hours.' };
    const ahead = days.filter((d) => d.day >= today && peaks[d.day]);
    if (!ahead.length) return { c: null, title: 'Reading the run…', text: 'Looking through each of the ten days.' };
    const top = ahead.reduce((a, d) => (peaks[d.day].risk > peaks[a.day].risk ? d : a), ahead[0]);
    const pk = peaks[top.day], lv = snowRiskLevel(pk.risk);
    const risky = ahead.filter((d) => peaks[d.day].risk >= 1);
    const most = ahead.reduce((a, d) => (peaks[d.day].cm > peaks[a.day].cm ? d : a), ahead[0]);
    const wait = peaksDone ? '' : ' Still reading the later days.';
    if (!lv) {
      return { c: null, title: 'No snow risk in the days ahead',
        text: `${peaks[most.day].cm >= 0.5 ? `A little on the highest ground ${onDay(most.day, today)} at most (up to ${cmText(peaks[most.day].cm)}).` : 'Nothing of note anywhere in the UK and Ireland.'}${wait}` };
    }
    return { c: lv.colour, title: `${lv.name} snow risk ${onDay(top.day, today)}`,
      text: `The highest anywhere in the UK and Ireland${pk.cm >= 0.5 ? `, with up to ${cmText(pk.cm)} on the highest ground` : ''}. ${risky.length === 1 ? 'The only day with a risk.' : `${risky.length} of the next ${ahead.length} days have a risk somewhere.`}${wait}` };
  }, [peaks, peaksDone, days, run, err, today]);

  /* a phone's row of four has room for short names only */
  const LAYER_NAMES = phone ? { risk: 'Risk', chance: 'Chance', day: '24 hours', total: 'Total' } : null;
  const REGION_NAMES = phone ? { ukie: 'All', scotland: 'Scotland', england: 'Eng & Wales', ireland: 'Ireland' } : null;
  const whenText = shownMs ? `${weekday(shownMs)} ${new Date(shownMs).toLocaleDateString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' })}` : '';
  /* the days with a button: from today on, and ten at most (a run's last hours can start an eleventh) */
  const dayButtons = days.filter((d) => d.day >= today && (d.end != null || d.mid != null)).slice(0, 10);
  const stripCols = { gridTemplateColumns: `repeat(${tableDays.length || 1}, 1fr)` };

  const places = (
    <section className="fr-card fr-glass fr-places">
      <header className="fr-card-head"><div><p className="fr-eyebrow">Snow by place</p><h2>Ten days, town by town</h2></div></header>
      {!table && <p className="fr-note"><Loader2 size={14} className="fr-spin" /> Loading the places…</p>}
      {table && (
        <div className="fr-list">
          <div className="fr-place is-head" aria-hidden="true">
            <span />
            <span className="fr-strip" style={stripCols}>{tableDays.map((d) => <em key={d}>{dayLetter(d)}</em>)}</span>
            <span />
          </div>
          {table.map((row) => {
            const ds = (row.p?.days || []).filter((d) => d.date >= today);
            const w = worstDay(ds), lv = w && snowRiskLevel(w.risk);
            const sl = ds.reduce((x, y) => (!x || y.p0 > x.p0 ? y : x), null);    // with no risk: the day a dusting is likeliest
            const said = !row.p ? 'No forecast here' : lv ? `${lv.name} risk ${onDay(w.date, today)}${w.cm >= 0.5 ? ` · ${cmText(w.cm)}` : ''}` : sl && sl.p0 >= 5 ? `Slight chance ${onDay(sl.date, today)}` : 'No snow expected';
            return (
              <button key={row.name} type="button" className="fr-place" onClick={() => pickPlace(row)} aria-label={`${row.name}: ${said}. Its ten days.`}>
                <span className="fr-place-name"><b>{row.name}</b><small>{said}</small></span>
                <span className="fr-strip" style={stripCols}>
                  {tableDays.map((d) => {
                    const x = ds.find((y) => y.date === d), l = x && snowRiskLevel(x.risk);
                    return <i key={d} style={l ? { background: l.colour } : undefined} className={!l && x?.p0 >= 5 ? 'is-slight' : ''}
                      title={x ? `${dayName(d, today)}: ${l ? `${l.name} risk, ` : ''}${cmText(x.cm)} expected; 1 cm or more ${pct(x.p1)}` : ''} />;
                  })}
                </span>
                <ChevronRight size={16} className="fr-chev" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
      <div className="fr-legend">
        {SNOW_RISK_LEVELS.map((l) => <span key={l.level}><i style={{ background: l.colour }} />{l.name}</span>)}
        <span><i className="is-slight" />Slight chance</span>
      </div>
    </section>
  );

  const runCard = run && (
    <section className="fr-card fr-glass fr-runcard">
      <header className="fr-card-head"><div><p className="fr-eyebrow">The run</p><h2>{tag ? `Run ${runName(run)}` : `Latest · ${runName(run)}`}</h2></div></header>
      <div className="fr-list">
        <label className="fr-row">
          <span className="fr-row-main"><b>Run on show</b></span>
          <select className="fr-select" value={tag} onChange={(e) => { setTag(e.target.value); setLi(null); }} aria-label="MWUK FROST run">
            <option value="">Latest · {runName(runs[0])}</option>
            {runs.map((r) => <option key={r.tag} value={r.tag}>Run {runName(r)}</option>)}
          </select>
        </label>
        <div className="fr-row"><span className="fr-row-main"><b>Forecasts blended</b></span><span className="fr-row-val"><b>{run.members}</b></span></div>
        <div className="fr-row"><span className="fr-row-main"><b>Model runs used</b></span><span className="fr-row-val"><b>{(run.sources || []).filter((s) => !/_long$/.test(s.name) || s.key === 'ukv').length}</b></span></div>
        {!tag && nextRun > Date.now() && <div className="fr-row"><span className="fr-row-main"><b>Next run</b></span><span className="fr-row-val"><b>about {clock(nextRun)} {ukZone(nextRun)}</b></span></div>}
        <button type="button" className="fr-row is-link" onClick={() => setHow(true)}>
          <span className="fr-row-main"><b>How MWUK FROST works</b><small>The forecasts it blends and what each risk level means</small></span>
          <ChevronRight size={16} className="fr-chev" aria-hidden="true" />
        </button>
      </div>
    </section>
  );

  return (
    <div className={`fr-page fr-vars${isDark ? '' : ' fr-light'}${phone ? ' is-phone' : ''}`}>
      <style>{CSS}</style>
      <div className="fr-ambient" aria-hidden="true"><i /><i /><i /></div>
      <div className="fr-wrap">
        <header className="fr-hero">
          {!phone && <Link to="/" className="fr-back"><ChevronLeft size={16} /> Home</Link>}
          <div className="fr-hero-row">
            <div>
              <p className="fr-eyebrow"><Snowflake size={12} /> MyWeatherUK’s snow model</p>
              <h1 className="fr-title">MWUK FROST</h1>
              <p className="fr-sub">Snow for the next ten days, every 2 km of the UK and Ireland.</p>
            </div>
            <button type="button" className="fr-info" onClick={() => setHow(true)} aria-label="How MWUK FROST works and what the risk levels mean"><Info size={20} /></button>
          </div>
        </header>

        {runs && !runs.length && <div className="fr-card fr-glass fr-note">The first MWUK FROST run is on its way: the model runs every six hours.</div>}

        <section className="fr-outlook fr-glass" style={{ '--c': outlook.c || 'rgba(150,170,195,0.5)' }} aria-label="The outlook">
          <span className="fr-outlook-badge" aria-hidden="true"><Snowflake size={20} /></span>
          <div><b>{outlook.title}</b><span>{outlook.text}</span></div>
        </section>

        <div className="fr-cols">
          <section id="fr-map" className="fr-card fr-glass fr-mapcard">
            <div className="fr-ctl">
              <span className="fr-ctl-name">Show</span>
              <div className="fr-seg" role="group" aria-label="What the map shows">
                {Object.entries(LAYERS).map(([k, l]) => <button key={k} type="button" aria-pressed={layer === k} onClick={() => setLayer(k)}>{LAYER_NAMES?.[k] || l.label}</button>)}
              </div>
            </div>
            <div className="fr-stage">
              <FrostMap run={run} layer={layer} lead={lead} region={region} pin={pick} onPick={onPick} tall={phone ? 0.5 : 0.72} />
              {shownMs && (
                <div className="fr-when">
                  <span><b>{whenText}</b> {clock(shownMs)} {ukZone(shownMs)}</span>
                  <small>{LAYERS[layer].what}</small>
                </div>
              )}
              <Key layer={layer} />
            </div>
            {run && (
              <div className="fr-time">
                <button type="button" className="fr-icon" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={16} /> : <Play size={16} />}</button>
                <input type="range" min={0} max={run.leads.length - 1} value={li ?? 0} onChange={(e) => { setPlaying(false); setLi(Number(e.target.value)); }} aria-label="Time" />
                <span className="fr-time-label">{shownMs ? `${weekday(shownMs)} ${clock(shownMs)}` : ''}</span>
              </div>
            )}
            {dayButtons.length > 0 && (
              <div className="fr-days" role="group" aria-label="Day">
                {dayButtons.map((d) => {
                  const pk = peaks[d.day], lv = pk && snowRiskLevel(pk.risk);
                  return (
                    <button key={d.day} type="button" aria-pressed={shownDay === d.day} onClick={() => goDay(d)} style={{ '--c': lv ? lv.colour : 'rgba(150,170,195,0.35)' }}
                      title={pk ? `${dayName(d.day, today)}: ${lv ? `${lv.name} risk somewhere` : 'no snow risk anywhere'}${pk.cm >= 0.2 ? `, up to ${cmText(pk.cm)} on the highest ground` : ''}` : dayName(d.day, today)}>
                      <b>{d.day === today ? 'Today' : dayShort(d.day)}</b>
                      <span><i />{pk ? (lv ? lv.short : 'None') : d.end == null ? 'Part' : '…'}</span>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="fr-ctl">
              <span className="fr-ctl-name">Area</span>
              <div className="fr-seg is-area" role="group" aria-label="Area">
                {Object.entries(REGIONS).map(([k, r]) => <button key={k} type="button" aria-pressed={region === k} onClick={() => setRegion(k)}>{REGION_NAMES?.[k] || r.label}</button>)}
              </div>
            </div>
            <p className="fr-hint"><MapPin size={13} /> Tap anywhere on the land for that spot’s ten days.</p>
          </section>

          <div className="fr-side" ref={sideRef}>
            {!phone && pick && (
              <section className="fr-card fr-glass fr-point">
                <header className="fr-card-head">
                  <div><p className="fr-eyebrow"><MapPin size={12} /> {pickSub(pick)}</p><h2>{pickTitle(pick)}</h2></div>
                  <button type="button" className="fr-icon" onClick={closePick} aria-label="Close"><X size={16} /></button>
                </header>
                <PointBody pick={pick} point={point.data} loading={point.loading} error={point.error} />
              </section>
            )}
            {places}
            {runCard}
          </div>
        </div>
      </div>

      {phone && pick && (
        <Sheet title={pickTitle(pick)} sub={pickSub(pick)} light={!isDark} onClose={closePick}>
          <PointBody pick={pick} point={point.data} loading={point.loading} error={point.error} />
        </Sheet>
      )}
      {how && <Sheet title="How MWUK FROST works" sub="MyWeatherUK’s own snow model" light={!isDark} onClose={closeHow}><HowBody run={run} /></Sheet>}
    </div>
  );
}

const CSS = `
.fr-vars { --glass-fill: rgba(255,255,255,0.055); --glass-fill-strong: rgba(255,255,255,0.1); --glass-hairline: rgba(255,255,255,0.11);
  --glass-highlight: rgba(255,255,255,0.15); --glass-shadow: 0 1px 2px rgba(0,0,0,.3), 0 16px 40px -12px rgba(0,0,0,.6);
  --ink-1: #f2f6fc; --ink-2: #a3b3c8; --ink-3: rgba(163,179,200,.7); --page-bg: #060b15; --sheet-bg: #111a2a; --accent: #4dabf7; --slight: rgba(220,231,245,.34);
  --amb-a: rgba(77,171,247,.16); --amb-b: rgba(132,94,247,.16); --amb-c: rgba(165,216,255,.12);
  color: var(--ink-1); font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Segoe UI Variable Display', 'Segoe UI', Inter, Roboto, sans-serif;
  -webkit-font-smoothing: antialiased; }
.fr-vars.fr-light { --glass-fill: rgba(255,255,255,0.7); --glass-fill-strong: rgba(255,255,255,0.94); --glass-hairline: rgba(15,23,42,0.09);
  --glass-highlight: rgba(255,255,255,0.92); --glass-shadow: 0 1px 2px rgba(15,23,42,.05), 0 18px 40px -14px rgba(15,23,42,.2);
  --ink-1: #0b1220; --ink-2: #475a71; --ink-3: rgba(71,90,113,.72); --page-bg: #eef3fb; --sheet-bg: #f4f7fc; --accent: #1c7ed6; --slight: rgba(71,90,113,.3);
  --amb-a: rgba(77,171,247,.14); --amb-b: rgba(132,94,247,.12); --amb-c: rgba(165,216,255,.2); }
.fr-vars *, .fr-vars *::before, .fr-vars *::after { box-sizing: border-box; }
.fr-page { position: relative; min-height: 100vh; background: var(--page-bg); }
.fr-ambient { position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }
.fr-ambient i { position: absolute; display: block; border-radius: 50%; }
.fr-ambient i:nth-child(1) { width: 70vw; height: 70vw; top: -26vw; left: -22vw; background: radial-gradient(circle, var(--amb-a), transparent 62%); }
.fr-ambient i:nth-child(2) { width: 62vw; height: 62vw; top: 10vh; right: -24vw; background: radial-gradient(circle, var(--amb-b), transparent 62%); }
.fr-ambient i:nth-child(3) { width: 64vw; height: 64vw; bottom: -26vw; left: 10vw; background: radial-gradient(circle, var(--amb-c), transparent 62%); }
.fr-wrap { position: relative; z-index: 1; max-width: 1280px; margin: 0 auto; padding: 0 20px 72px; }
.fr-glass { position: relative; border-radius: 22px; background: var(--glass-fill); border: 1px solid var(--glass-hairline);
  -webkit-backdrop-filter: blur(22px) saturate(180%); backdrop-filter: blur(22px) saturate(180%); box-shadow: var(--glass-shadow), inset 0 1px 0 var(--glass-highlight); }

/* the top */
.fr-hero { padding: 28px 0 16px; }
.fr-hero-row { display: flex; align-items: flex-end; justify-content: space-between; gap: 14px; }
.fr-back { display: inline-flex; align-items: center; gap: 4px; margin-bottom: 16px; padding: 6px 12px 6px 8px; border-radius: 99px; font-size: .84rem; font-weight: 600; color: var(--ink-2); text-decoration: none; background: var(--glass-fill); border: 1px solid var(--glass-hairline); }
.fr-back:hover { color: var(--ink-1); background: var(--glass-fill-strong); }
.fr-eyebrow { display: flex; align-items: center; gap: 6px; margin: 0 0 4px; font-size: .7rem; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: var(--ink-3); }
.fr-title { margin: 0; font-size: clamp(2rem, 4vw, 2.8rem); font-weight: 750; letter-spacing: -.03em; line-height: 1.08; }
.fr-sub { margin: 6px 0 0; font-size: 1rem; line-height: 1.45; color: var(--ink-2); }
.fr-info { flex: 0 0 auto; display: grid; place-items: center; width: 42px; height: 42px; border-radius: 99px; border: 1px solid var(--glass-hairline); background: var(--glass-fill-strong); color: var(--accent); cursor: pointer; }
.fr-info:hover { color: var(--ink-1); }

/* the outlook */
.fr-outlook { display: flex; align-items: center; gap: 14px; padding: 14px 18px; }
.fr-outlook-badge { flex: 0 0 auto; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 12px; color: #071120; background: var(--c); }
.fr-outlook div { display: grid; gap: 2px; min-width: 0; }
.fr-outlook b { font-size: 1.08rem; letter-spacing: -.01em; line-height: 1.25; }
.fr-outlook span { font-size: .86rem; line-height: 1.4; color: var(--ink-2); }

/* the two columns of a computer */
.fr-cols { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(340px, 1fr); gap: 16px; align-items: start; margin-top: 16px; }
.fr-side { display: grid; gap: 16px; min-width: 0; scroll-margin-top: 80px; }
.fr-card { padding: 18px; min-width: 0; }
.fr-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.fr-card-head h2 { margin: 0; font-size: 1.22rem; font-weight: 700; letter-spacing: -.02em; }
.fr-note { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin: 12px 0 0; font-size: .84rem; line-height: 1.5; color: var(--ink-2); }
.fr-how p.fr-note { display: block; margin-top: 16px; }
.fr-note a { color: var(--accent); font-weight: 650; text-decoration: none; }
.fr-lead { margin: 0 0 12px; font-size: 1.02rem; line-height: 1.45; font-weight: 600; }
.fr-cap { margin: 0; font-size: .72rem; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; color: var(--ink-3); }

/* the map and its controls: each control named, one row each */
.fr-ctl { display: flex; align-items: center; gap: 12px; }
.fr-ctl + .fr-stage { margin-top: 12px; }
.fr-ctl-name { flex: 0 0 auto; min-width: 38px; font-size: .7rem; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: var(--ink-3); }
.fr-seg { flex: 1; display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 2px; padding: 3px; min-width: 0; border-radius: 13px; background: var(--glass-fill); border: 1px solid var(--glass-hairline); }
.fr-seg button { border: 0; min-width: 0; min-height: 34px; padding: 4px 6px; border-radius: 10px; font: inherit; font-size: .82rem; font-weight: 650; color: var(--ink-2); background: transparent; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fr-seg button[aria-pressed='true'] { color: var(--ink-1); background: var(--glass-fill-strong); box-shadow: 0 1px 3px rgba(0,0,0,.16), inset 0 1px 0 var(--glass-highlight); }
.fr-stage { position: relative; border-radius: 16px; overflow: hidden; background: #09121f; }
.fr-map { position: relative; width: 100%; }
.fr-map canvas { display: block; cursor: crosshair; touch-action: manipulation; }
.fr-map-wait { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 8px; font-size: .9rem; color: #c8d6e8; }
.fr-readout { position: absolute; display: grid; gap: 1px; padding: 6px 10px; border-radius: 10px; font-size: .78rem; color: #f2f6fc; background: rgba(6,12,22,.82); border: 1px solid rgba(255,255,255,.14); pointer-events: none; white-space: nowrap; }
.fr-readout span { color: #a3b3c8; font-size: .72rem; }
.fr-when { position: absolute; top: 10px; left: 10px; display: grid; gap: 2px; padding: 7px 11px; border-radius: 13px; font-size: .88rem; color: #f2f6fc; background: rgba(6,12,22,.66); border: 1px solid rgba(255,255,255,.12); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); max-width: calc(100% - 20px); pointer-events: none; }
.fr-when b { font-weight: 700; }
.fr-when small { font-size: .72rem; line-height: 1.3; color: #a3b3c8; }
.fr-key { position: absolute; left: 10px; bottom: 10px; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; padding: 6px 10px; border-radius: 11px; font-size: .72rem; font-weight: 650; color: #dbe5f2; background: rgba(6,12,22,.66); border: 1px solid rgba(255,255,255,.12); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); max-width: calc(100% - 20px); pointer-events: none; }
.fr-key span { display: inline-flex; align-items: center; gap: 4px; }
.fr-key i { width: 12px; height: 9px; border-radius: 3px; }
.fr-key em { font-style: normal; color: #a3b3c8; }
.fr-time { display: flex; align-items: center; gap: 12px; margin-top: 12px; }
.fr-time input { flex: 1; min-width: 0; height: 28px; accent-color: var(--accent); }
.fr-time-label { font-size: .84rem; font-weight: 650; color: var(--ink-1); font-variant-numeric: tabular-nums; min-width: 78px; text-align: right; white-space: nowrap; }
.fr-icon { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 99px; border: 1px solid var(--glass-hairline); background: var(--glass-fill-strong); color: var(--ink-1); cursor: pointer; flex: 0 0 auto; }
.fr-days { display: grid; grid-template-columns: repeat(auto-fit, minmax(74px, 1fr)); gap: 6px; margin: 12px 0; }
.fr-days button { display: grid; gap: 3px; min-width: 0; padding: 8px 8px 7px; border-radius: 12px; text-align: left; font: inherit; color: var(--ink-1); cursor: pointer;
  background: var(--glass-fill); border: 1px solid var(--glass-hairline); box-shadow: inset 0 3px 0 -1px var(--c); }
.fr-days button[aria-pressed='true'] { background: var(--glass-fill-strong); border-color: var(--accent); box-shadow: inset 0 3px 0 -1px var(--c), 0 0 0 1px var(--accent); }
.fr-days b { font-size: .8rem; white-space: nowrap; }
.fr-days span { display: inline-flex; align-items: center; gap: 5px; font-size: .74rem; font-weight: 650; color: var(--ink-2); white-space: nowrap; }
.fr-days span i { flex: 0 0 auto; width: 8px; height: 8px; border-radius: 50%; background: var(--c); }
.fr-hint { display: flex; align-items: center; gap: 6px; margin: 12px 0 0; font-size: .8rem; color: var(--ink-3); }
.fr-spin { animation: fr-spin 1s linear infinite; }
@keyframes fr-spin { to { transform: rotate(360deg); } }

/* lists of rows, as an app has them */
.fr-list { border-radius: 14px; overflow: hidden; background: var(--glass-fill); border: 1px solid var(--glass-hairline); }
.fr-row { position: relative; display: flex; align-items: center; gap: 12px; width: 100%; min-height: 50px; padding: 9px 14px; border: 0; background: none; color: inherit; font: inherit; text-align: left; }
.fr-row + .fr-row, .fr-place + .fr-place { border-top: 1px solid var(--glass-hairline); }
.fr-row.is-link { cursor: pointer; }
.fr-row.is-link:hover, .fr-place:hover { background: var(--glass-fill); }
.fr-row-bar { flex: 0 0 auto; width: 5px; align-self: stretch; margin: 2px 0; border-radius: 3px; background: var(--c); box-shadow: inset 0 0 0 1px var(--glass-hairline); }
.fr-row-main { flex: 1; display: grid; gap: 1px; min-width: 0; }
.fr-row-main b { font-size: .95rem; font-weight: 600; }
.fr-row-main small, .fr-row-val small { font-size: .78rem; line-height: 1.35; color: var(--ink-2); }
.fr-row-val { display: grid; gap: 1px; text-align: right; flex: 0 0 auto; }
.fr-row-val b { font-size: .95rem; font-weight: 650; font-variant-numeric: tabular-nums; }
.fr-chev { flex: 0 0 auto; color: var(--ink-3); }
.fr-select { height: 34px; max-width: 62%; padding: 0 10px; border-radius: 10px; font: inherit; font-size: .86rem; font-weight: 650; color: var(--ink-1); background: var(--glass-fill-strong); border: 1px solid var(--glass-hairline); cursor: pointer; }
.fr-select option { color: #111; }

/* snow by place */
.fr-place { display: grid; grid-template-columns: minmax(0, 1fr) minmax(120px, 46%) 16px; align-items: center; gap: 10px; width: 100%; min-height: 54px; padding: 8px 10px 8px 14px; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.fr-place.is-head { min-height: 0; padding-top: 7px; padding-bottom: 5px; cursor: default; }
.fr-place.is-head:hover { background: none; }
.fr-place-name { display: grid; gap: 1px; min-width: 0; }
.fr-place-name b { font-size: .95rem; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fr-place-name small { font-size: .76rem; line-height: 1.3; color: var(--ink-2); }
.fr-strip { display: grid; gap: 3px; align-items: center; }
.fr-strip i { display: block; height: 18px; border-radius: 4px; background: var(--glass-fill); box-shadow: inset 0 0 0 1px var(--glass-hairline); }
.fr-strip i[style] { box-shadow: none; }
.fr-strip i.is-slight, .fr-legend i.is-slight { background: var(--slight); box-shadow: none; }
.fr-strip em { font-style: normal; font-size: .68rem; font-weight: 700; text-align: center; color: var(--ink-3); }
.fr-legend { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 12px; font-size: .78rem; font-weight: 600; color: var(--ink-2); }
.fr-legend span { display: inline-flex; align-items: center; gap: 6px; }
.fr-legend i { width: 14px; height: 11px; border-radius: 3px; }

/* a spot's ten days */
.fr-bars { display: block; width: 100%; height: 96px; margin: 6px 0 12px; }
.fr-guide { stroke: var(--glass-hairline); stroke-width: 1; stroke-dasharray: 4 4; vector-effect: non-scaling-stroke; }
.fr-go { display: flex; align-items: center; justify-content: center; gap: 4px; min-height: 46px; margin-top: 12px; border-radius: 13px; font-size: .95rem; font-weight: 650; text-decoration: none; color: #fff; background: var(--accent); }
.fr-how h3 { margin: 18px 0 6px; font-size: .98rem; font-weight: 700; }
.fr-how h3:first-child { margin-top: 0; }
.fr-how p { margin: 0; font-size: .9rem; line-height: 1.55; color: var(--ink-2); }

/* the sheet */
.fr-sheet-root { position: fixed; inset: 0; z-index: 1300; display: flex; align-items: center; justify-content: center; }
.fr-sheet-back { position: absolute; inset: 0; background: rgba(2,6,14,.55); -webkit-backdrop-filter: blur(3px); backdrop-filter: blur(3px); animation: fr-fade .2s ease both; }
.fr-sheet { position: relative; display: flex; flex-direction: column; width: min(600px, calc(100% - 32px)); max-height: min(86vh, 860px); border-radius: 24px; background: var(--sheet-bg); border: 1px solid var(--glass-hairline); box-shadow: 0 30px 80px -20px rgba(0,0,0,.7); animation: fr-pop .24s cubic-bezier(.22,1,.36,1) both; }
.fr-sheet-grab { display: none; }
.fr-sheet-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 18px 18px 10px; }
.fr-sheet-head h2 { margin: 0; font-size: 1.3rem; font-weight: 700; letter-spacing: -.02em; }
.fr-sheet-head p { margin: 2px 0 0; font-size: .82rem; color: var(--ink-2); }
.fr-sheet-body { padding: 4px 18px 20px; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }
@keyframes fr-fade { from { opacity: 0; } }
@keyframes fr-pop { from { opacity: 0; transform: translateY(12px) scale(.98); } }
@keyframes fr-up { from { transform: translateY(100%); } }

/* a narrower computer window: one column */
@media (max-width: 1023.98px) { .fr-cols { grid-template-columns: minmax(0, 1fr); } }

/* a phone: an app's screen */
.is-phone .fr-wrap { padding: 0 12px 28px; }
.is-phone .fr-hero { padding: 6px 4px 12px; }
.is-phone .fr-title { font-size: 34px; letter-spacing: -.02em; }
.is-phone .fr-sub { font-size: 15px; font-weight: 550; }
.is-phone .fr-eyebrow { font-size: .66rem; }
.is-phone .fr-glass { border-radius: 20px; }
.is-phone .fr-outlook { padding: 12px 14px; gap: 12px; }
.is-phone .fr-outlook b { font-size: 1rem; }
.is-phone .fr-outlook span { font-size: .82rem; }
.is-phone .fr-cols { gap: 12px; margin-top: 12px; }
.is-phone .fr-side { gap: 12px; }
.is-phone .fr-card { padding: 12px; }
.is-phone .fr-card-head { margin: 2px 4px 10px; }
.is-phone .fr-card-head h2 { font-size: 1.15rem; }
.is-phone .fr-ctl-name { display: none; }
.is-phone .fr-seg button { min-height: 38px; font-size: .84rem; padding: 4px 2px; }
.is-phone .fr-seg.is-area { grid-auto-flow: row; grid-template-columns: .62fr 1fr 1.28fr .9fr; }
.is-phone .fr-days { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 5px; }
.is-phone .fr-days button { padding: 8px 6px 7px; min-height: 50px; }
.is-phone .fr-days b { font-size: .78rem; }
.is-phone .fr-days span { font-size: .72rem; gap: 4px; }
.is-phone .fr-icon { width: 40px; height: 40px; }
.is-phone .fr-time-label { min-width: 70px; }
.is-phone .fr-when { font-size: .8rem; padding: 6px 10px; }
.is-phone .fr-when small { font-size: .68rem; }
.is-phone .fr-key { font-size: .68rem; gap: 3px 8px; padding: 5px 8px; }
.is-phone .fr-place { grid-template-columns: minmax(0, 1fr) minmax(112px, 40%) 14px; gap: 8px; min-height: 58px; padding-left: 12px; }
.is-phone .fr-row { min-height: 54px; padding: 9px 12px; }
@media (max-width: 767.98px) {
  .fr-sheet-root { align-items: flex-end; }
  .fr-sheet { width: 100%; max-height: 88dvh; border-radius: 22px 22px 0 0; border-bottom: 0; padding-bottom: env(safe-area-inset-bottom, 0px); animation: fr-up .3s cubic-bezier(.22,1,.36,1) both; }
  .fr-sheet-grab { display: block; flex: 0 0 auto; width: 38px; height: 5px; margin: 8px auto 0; border-radius: 3px; background: var(--ink-3); opacity: .6; }
  .fr-sheet-head { padding: 10px 16px 8px; }
  .fr-sheet-body { padding: 4px 16px 22px; }
}
@media (prefers-reduced-motion: reduce) { .fr-sheet, .fr-sheet-back { animation: none; } }
`;
