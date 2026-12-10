/* Model Data's Ensemble view (9 Dec 2026, at the user's request: "make it so the person can see a ensembles
   individual runs on the map, have a full ensemble map like showing low pressure tracks and etc, so the person can
   select a Low pressure or High Pressure and then can move the timeline to see each ensemble member and the
   pressure of that ensemble and the tracks, so spaghetti plots. Also make it so you can see the data in a graph as
   well on a new dedicated ensemble page on the model data page to see what ever model with their individual runs,
   also have a control run and a average show").

   Its own mode of the page, beside Forecast, Chances and Long range, and its own map and controls (nothing of the
   forecast map's is taken over). One row of choices: the ensemble, its run, the layer, and whose forecast is on the
   map: the average of all members, the control run, or any one member. Over it:

   - Lows and Highs: every Low and High the members have (server/ensemble.js, mdata/tracks.py). Pick one and each
     member's track of it is drawn, with its centre and central pressure at the time on the timeline; the control
     run and the middle track stand out. Beside it: the central pressure against time, a line a member.
   - Spaghetti: the line of one value (1000 hPa, 0 °C...) through every member at the time on show.
   - Press the map and the graph beside it is that place: every member's value through the run.

   The map draws with the page's own drawing (lib/modelViewer drawScene) on the wide grid; the tracks and lines
   are this file's, handed to it as `extraDraw`. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Info, Loader2, X } from 'lucide-react';
import { MAP_STYLES, drawScene, fieldLayer, fmtValue, scaleFor, scaleRamp, staticUrl, withGrid } from '@/lib/modelViewer';
import { GRIDS } from '@/lib/modelGrids';
import { dateTimeWords } from '@/lib/dateFmt';
import Timeline from '@/components/modeldata/Timeline';
import { ENS_FIELDS, ENS_INFO, ensStatus, fromGrid, loadEnsStep, loadPoint, loadTracks, memberColour, spaghetti, toGrid } from '@/lib/ensembleData';
import './ensemble.css';

const HOUR = 3600e3;
const when = (ms) => dateTimeWords(ms, 'en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '');
const day = (ms) => dateTimeWords(ms, 'en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
const runWords = (iso) => `${dateTimeWords(iso, 'en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit' }).replace(',', '')}Z`;
const PLACES = [['London', 51.51, -0.13], ['Cardiff', 51.48, -3.18], ['Birmingham', 52.48, -1.9], ['Manchester', 53.48, -2.24], ['Belfast', 54.6, -5.93], ['Edinburgh', 55.95, -3.19], ['Aberdeen', 57.15, -2.1]];
const LOW_C = '#d63b3b', HIGH_C = '#2f6fe0';
const imgs = {};
const image = (src) => (imgs[src] ||= new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => { delete imgs[src]; rej(new Error('image')); }; i.src = src; }));
const whoName = (who) => (who === 'avg' ? 'Average of all members' : who === 'ctl' ? 'Control run' : `Member ${who}`);

/* ── a graph: a thin line a member, the control and the average bold ────────────────────────────── */
function Plume({ t, times, members, control, avg, avgName, unit, digits = 0, nowMs, who, onPick, extra }) {
  const W = 520, H = 230, L = 46, R = 10, TOP = 10, B = 26;
  const [hover, setHover] = useState(null);
  const all = [];
  for (const m of members) for (const v of m) if (v != null) all.push(v);
  for (const v of control || []) if (v != null) all.push(v);
  if (all.length < 2 || times.length < 2) return <p>Not enough of the run is in yet to draw this.</p>;
  let lo = Infinity, hi = -Infinity;
  for (const v of all) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const pad = (hi - lo) * 0.07 || 1, y0 = lo - pad, y1 = hi + pad;
  const t0 = times[0], t1 = times[times.length - 1];
  const X = (ms) => L + ((ms - t0) / Math.max(1, t1 - t0)) * (W - L - R);
  const Y = (v) => TOP + ((y1 - v) / (y1 - y0)) * (H - TOP - B);
  const path = (vals) => { let d = '', pen = false; vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${X(times[i]).toFixed(1)},${Y(v).toFixed(1)}`; pen = true; }); return d; };
  const rough = (y1 - y0) / 5, mag = 10 ** Math.floor(Math.log10(rough || 1)), tick = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= rough) || rough;
  const ticks = [];
  for (let y = Math.ceil(y0 / tick) * tick; y <= y1; y += tick) ticks.push(Math.round(y * 1000) / 1000);
  const days = [];
  for (let d = Math.ceil(t0 / 864e5) * 864e5; d <= t1; d += 864e5) days.push(d);
  const every = Math.max(1, Math.ceil(days.length / 8));
  const at = (e) => {
    const r = e.currentTarget.getBoundingClientRect(), sx = ((e.clientX - r.left) / r.width) * W;
    const ms = t0 + Math.max(0, Math.min(1, (sx - L) / (W - L - R))) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - ms) < Math.abs(times[best] - ms)) best = i;
    return best;
  };
  let nowI = 0;
  for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - nowMs) < Math.abs(times[nowI] - nowMs)) nowI = i;
  const shown = hover ?? (Math.abs(times[nowI] - nowMs) < 4 * HOUR ? nowI : null);
  const f = (v) => (v == null ? 'none' : fmtValue(Math.round(v * 10 ** digits) / 10 ** digits, unit));
  const row = shown == null ? null : (() => {
    const v = members.map((m) => m[shown]).filter((x) => x != null).sort((a, b) => a - b);
    return { ms: times[shown], n: v.length, lo: v[0], hi: v[v.length - 1], avg: avg?.[shown], ctl: control?.[shown], mine: typeof who === 'number' ? members[who - 1]?.[shown] : null };
  })();
  const text = !row ? 'Point at the graph, or drag along it, to read the members at a time.'
    : !row.n ? `${when(row.ms)}: no member has it here.`
      : `${when(row.ms)} · lowest ${f(row.lo)} · ${avgName.toLowerCase()} ${f(row.avg)} · highest ${f(row.hi)}${control ? ` · control ${f(row.ctl)}` : ''}${typeof who === 'number' ? ` · member ${who} ${f(row.mine)}` : ''}${extra ? extra(shown) : ''}`;
  return (
    <>
      <svg className="ens-plot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Every member through the run"
        onPointerMove={(e) => setHover(at(e))} onPointerLeave={() => setHover(null)} onClick={(e) => onPick?.(at(e))}>
        {ticks.map((y) => (
          <g key={y}>
            <line x1={L} x2={W - R} y1={Y(y)} y2={Y(y)} stroke={t.line} strokeWidth="1" />
            <text x={L - 6} y={Y(y) + 4} textAnchor="end" fontSize="11" fill={t.ink2}>{y}</text>
          </g>
        ))}
        {days.map((d, i) => (
          <g key={d}>
            <line x1={X(d)} x2={X(d)} y1={TOP} y2={H - B} stroke={t.line} strokeWidth="1" />
            {i % every === 0 && <text x={X(d) + 3} y={H - 8} fontSize="10.5" fill={t.ink2}>{dateTimeWords(d + 12 * HOUR, 'en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric' })}</text>}
          </g>
        ))}
        {members.map((m, i) => (who === i + 1 ? null : <path key={i} d={path(m)} fill="none" stroke={memberColour(i + 1, t.light, 0.5)} strokeWidth="1" />))}
        {avg && <path d={path(avg)} fill="none" stroke={t.accent} strokeWidth="3" strokeLinejoin="round" />}
        {control && <path d={path(control)} fill="none" stroke={t.ink} strokeWidth="2.4" strokeLinejoin="round" strokeDasharray={who === 'ctl' ? undefined : '7 4'} />}
        {typeof who === 'number' && members[who - 1] && <path d={path(members[who - 1])} fill="none" stroke={memberColour(who, t.light, 1)} strokeWidth="2.8" strokeLinejoin="round" />}
        {nowMs >= t0 && nowMs <= t1 && <line x1={X(nowMs)} x2={X(nowMs)} y1={TOP} y2={H - B} stroke={t.ink} strokeWidth="1.4" strokeDasharray="3 3" opacity="0.7" />}
        {hover != null && <line x1={X(times[hover])} x2={X(times[hover])} y1={TOP} y2={H - B} stroke={t.accent} strokeWidth="1.2" />}
        <text x={L - 6} y={TOP + 2} textAnchor="end" fontSize="10" fill={t.faint}>{unit}</text>
      </svg>
      <div className="ens-read">{text}</div>
      <div className="ens-legend">
        <span><svg width="22" height="8"><line x1="1" x2="21" y1="4" y2="4" stroke={memberColour(7, t.light, 0.8)} strokeWidth="1.2" /></svg>Each member</span>
        <span><svg width="22" height="8"><line x1="1" x2="21" y1="4" y2="4" stroke={t.accent} strokeWidth="3" /></svg>{avgName}</span>
        {control && <span><svg width="22" height="8"><line x1="1" x2="21" y1="4" y2="4" stroke={t.ink} strokeWidth="2.4" strokeDasharray="7 4" /></svg>Control run</span>}
        {typeof who === 'number' && <span><svg width="22" height="8"><line x1="1" x2="21" y1="4" y2="4" stroke={memberColour(who, t.light, 1)} strokeWidth="2.8" /></svg>{`Member ${who}`}</span>}
      </div>
    </>
  );
}

export default function EnsembleView({ t, phone, cat, mapStyle = 'dark', active = true, style }) {
  const light = !!t.light;
  const sty = MAP_STYLES[mapStyle]?.base ? mapStyle : light ? 'light' : 'dark';
  const list = useMemo(() => (cat?.ensembles || []).filter((e) => ENS_INFO[e.id] && e.runs?.length), [cat]);
  const [ensId, setEnsId] = useState('ecmwf_ens');
  const E = list.find((e) => e.id === ensId) || list[0] || null;
  const [runIso, setRunIso] = useState(null);
  const run = E ? E.runs.find((r) => r.run === runIso) || E.runs.find((r) => r.steps?.length > 20) || E.runs[0] : null;
  const steps = useMemo(() => run?.steps || [], [run]);
  const runMs = run ? Date.parse(run.run) : 0;
  const times = useMemo(() => steps.map((h) => runMs + h * HOUR), [steps, runMs]);
  const fields = useMemo(() => (E?.fields || []).filter((f) => ENS_FIELDS[f]), [E]);
  const [fieldKey, setFieldKey] = useState('mslp');
  const field = fields.includes(fieldKey) ? fieldKey : fields[0] || 'mslp';
  const F = ENS_FIELDS[field];
  const unit = cat?.ens_fields?.[field]?.unit || '';
  const [who, setWho] = useState('avg');                   // 'avg' | 'ctl' | a member's number
  const [idx, setIdx] = useState(0);
  const step = steps[Math.min(idx, steps.length - 1)] ?? 0;
  const nowMs = runMs + step * HOUR;
  const [showLH, setShowLH] = useState(true);
  const [showSpag, setShowSpag] = useState(false);
  const [levels, setLevels] = useState({});
  const level = levels[field] ?? F.level;
  const [selId, setSelId] = useState(null);
  const [pin, setPin] = useState({ name: 'London', lat: 51.51, lon: -0.13 });
  const [tab, setTab] = useState('map');                   // a phone shows one at a time: 'map' | 'graphs'
  const [info, setInfo] = useState(false);
  const members = E?.members ? E.members - (ENS_INFO[E.id].control === 'row' ? 1 : 0) : 0;

  /* a new ensemble or run: start at the time nearest now, nothing picked */
  const runKey = E && run ? `${E.id}|${run.run}` : '';
  useEffect(() => {
    if (!runKey) return;
    let best = 0;
    times.forEach((ms, i) => { if (Math.abs(ms - Date.now()) < Math.abs(times[best] - Date.now())) best = i; });
    setIdx(best);
    setSelId(null);
  }, [runKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  /* ── the Lows and Highs ── */
  const [tracks, setTracks] = useState(null);              // { systems, ... } | { state: 'making', done, total } | { error }
  useEffect(() => {
    if (!runKey || !active) return undefined;
    const ac = new AbortController();
    let timer = 0;
    setTracks(null);
    const load = () => loadTracks(E.id, run.run, ac.signal).then((j) => {
      setTracks(j);
      if (!j.systems || j.steps.length < steps.length) timer = setTimeout(load, j.systems ? 60000 : 7000);   // still coming in
    }).catch((e) => { if (e.name !== 'AbortError') { setTracks({ error: e.message }); timer = setTimeout(load, 20000); } });
    load();
    return () => { ac.abort(); clearTimeout(timer); };
  }, [runKey, active]);   // eslint-disable-line react-hooks/exhaustive-deps
  const systems = tracks?.systems || null;
  /* the tracks count steps in their own list (the steps made when they were worked out) */
  const tk = useMemo(() => (systems ? tracks.steps.indexOf(step) : -1), [systems, tracks, step]);
  const sel = systems?.find((s) => s.id === selId) || null;
  const pickSystem = (s) => {
    if (!s || s.id === selId) { setSelId(null); return; }
    setSelId(s.id);
    setShowLH(true);
    if (tk < s.first || tk > s.last) { const h = tracks.steps[s.peak[0]], i = steps.indexOf(h); if (i >= 0) setIdx(i); }
  };

  /* ── the members at the time on show ── */
  const cache = useRef(new Map());
  const [es, setEs] = useState(null);
  const [wait, setWait] = useState(null);
  const stepKey = runKey ? `${runKey}|${field}|${step}` : '';
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!stepKey || !active) return undefined;
    const hit = cache.current.get(stepKey);
    if (hit) { setEs(hit); setWait(null); return undefined; }
    const ac = new AbortController();
    let timer = 0, tries = 0;
    setWait({ text: 'Loading the members' });
    const go = async () => {
      try {
        const st = await ensStatus(E.id, run.run, field, step, ac.signal);
        if ((st.done || []).includes(step)) {
          const got = await loadEnsStep(E.id, run.run, field, step, ac.signal);
          cache.current.set(stepKey, got);
          while (cache.current.size > (phone ? 3 : 6)) cache.current.delete(cache.current.keys().next().value);
          setEs(got);
          setWait(null);
        } else if ((st.missing || []).includes(step)) setWait({ text: 'This layer has no map at this time', stuck: true });
        else if (tries++ < 80) {
          setWait({ text: `The server is fetching the members: ${(st.done || []).length} of ${(st.steps || steps).length} times ready` });
          timer = setTimeout(go, 3500);
        } else setWait({ text: 'The members are taking too long: try another time or layer', stuck: true });
      } catch (e) { if (e.name !== 'AbortError') { setWait({ text: 'The members could not be loaded', stuck: true }); } }
    };
    go();
    return () => { ac.abort(); clearTimeout(timer); };
  }, [stepKey, active, again]);   // eslint-disable-line react-hooks/exhaustive-deps
  const esNow = es && `${runKey}|${es.field}|${es.step}` === stepKey ? es : null;
  /* the control run was still being fetched when this time was loaded: it is asked for again while it is wanted */
  const controlComing = !!esNow?.controlComing && who === 'ctl';
  useEffect(() => {
    if (!controlComing) return undefined;
    const timer = setTimeout(() => { cache.current.delete(stepKey); setAgain((n) => n + 1); }, 6000);
    return () => clearTimeout(timer);
  }, [controlComing, stepKey, es]);

  /* ── the map ── */
  const [statics, setStatics] = useState(null);
  const [base, setBase] = useState(null);
  useEffect(() => {
    let on = true;
    Promise.all([fetch(staticUrl('lines.json', 'eu')).then((r) => r.json()), fetch(staticUrl('cities.json', 'eu')).then((r) => r.json())])
      .then(([lines, cities]) => { if (on) setStatics({ lines, cities }); }).catch(() => {});
    return () => { on = false; };
  }, []);
  useEffect(() => {
    let on = true;
    image(staticUrl(MAP_STYLES[sty].base, 'eu')).then((im) => { if (on) setBase(im); }).catch(() => {});
    return () => { on = false; };
  }, [sty]);

  const boxRef = useRef(null), canvasRef = useRef(null), view = useRef(null), raf = useRef(0), sized = useRef(0);
  const colours = useRef(new Map()), smooths = useRef(new Map());
  const S = useRef({});                                    // what the next draw reads
  const pinG = useMemo(() => toGrid(pin.lon, pin.lat), [pin]);
  S.current = { sty, base, statics, es: esNow, who, F, showLH, showSpag, level, systems, sel, tk, light, t, pinG, pin, unit, members };

  const draw = useCallback(() => {
    raf.current = 0;
    const c = canvasRef.current, v = view.current;
    if (!c || !v || !c.width) return;
    const s = S.current, ctx = c.getContext('2d');
    const d = c.width / Math.max(1, c.clientWidth);
    const ink = s.light ? '#0B1A31' : '#F5F8FC', halo = s.light ? 'rgba(255,255,255,0.9)' : 'rgba(6,10,18,0.85)';
    const extraDraw = (g, { X, Y }) => {
      const gx0 = (0 - c.width / 2) / v.s + v.cx, gx1 = (c.width / 2) / v.s + v.cx, gy0 = (0 - c.height / 2) / v.s + v.cy, gy1 = (c.height / 2) / v.s + v.cy;
      const line = (pts, upto) => { g.beginPath(); let pen = false; for (const p of pts) { if (upto != null && p[0] > upto) break; if (pen) g.lineTo(X(p[4]), Y(p[5])); else { g.moveTo(X(p[4]), Y(p[5])); pen = true; } } g.stroke(); };
      const label = (txt, x, y, size, colour, weight = 700, alignRight = false) => {
        g.font = `${weight} ${size * d}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
        g.textAlign = alignRight ? 'right' : 'left'; g.textBaseline = 'middle'; g.lineJoin = 'round';
        g.lineWidth = 3.2 * d; g.strokeStyle = halo; g.strokeText(txt, x, y);
        g.fillStyle = colour; g.fillText(txt, x, y);
      };
      g.save();
      g.lineJoin = 'round'; g.lineCap = 'round';
      /* spaghetti: the line of one value through every member */
      if (s.showSpag && s.es) {
        const sp = spaghetti(s.es, s.level);
        const segs = (a) => {
          g.beginPath();
          for (let i = 0; i < a.length; i += 4) {
            if ((a[i] < gx0 && a[i + 2] < gx0) || (a[i] > gx1 && a[i + 2] > gx1) || (a[i + 1] < gy0 && a[i + 3] < gy0) || (a[i + 1] > gy1 && a[i + 3] > gy1)) continue;
            g.moveTo(X(a[i]), Y(a[i + 1])); g.lineTo(X(a[i + 2]), Y(a[i + 3]));
          }
          g.stroke();
        };
        g.lineWidth = 1.1 * d;
        sp.members.forEach((a, i) => { if (s.who !== i + 1) { g.strokeStyle = memberColour(i + 1, s.light, 0.62); segs(a); } });
        g.lineWidth = 4.6 * d; g.strokeStyle = halo; segs(sp.mean);
        g.lineWidth = 3 * d; g.strokeStyle = s.t.accent; segs(sp.mean);
        if (sp.control) { g.lineWidth = 4 * d; g.strokeStyle = halo; segs(sp.control); g.lineWidth = 2.2 * d; g.strokeStyle = ink; g.setLineDash(s.who === 'ctl' ? [] : [7 * d, 4 * d]); segs(sp.control); g.setLineDash([]); }
        if (typeof s.who === 'number' && sp.members[s.who - 1]) { g.lineWidth = 4.4 * d; g.strokeStyle = halo; segs(sp.members[s.who - 1]); g.lineWidth = 2.8 * d; g.strokeStyle = memberColour(s.who, s.light, 1); segs(sp.members[s.who - 1]); }
      }
      /* Lows and Highs */
      if (s.showLH && s.systems) {
        const badge = (x, y, kind, r) => {
          g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fillStyle = kind === 'L' ? LOW_C : HIGH_C; g.fill();
          g.lineWidth = 1.6 * d; g.strokeStyle = '#fff'; g.stroke();
          g.font = `800 ${r * 1.15}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.fillText(kind, x, y + 0.5 * d);
        };
        if (!s.sel) {
          /* every system there at this time: its middle track, and its letter where it is now */
          for (const sy of s.systems) {
            const now = sy.median.find((p) => p[0] === s.tk);
            if (!now) continue;
            g.lineWidth = 2 * d; g.strokeStyle = sy.kind === 'L' ? 'rgba(214,59,59,0.75)' : 'rgba(47,111,224,0.75)'; g.setLineDash([5 * d, 4 * d]);
            line(sy.median);
            g.setLineDash([]);
            const x = X(now[4]), y = Y(now[5]);
            badge(x, y, sy.kind, 11 * d);
            label(`${Math.round(now[3])}`, x + 15 * d, y - 6 * d, 12.5, ink, 800);
            label(`${now[6]} of ${s.members + (sy.tracks['0'] ? 1 : 0)}`, x + 15 * d, y + 8 * d, 10.5, ink, 600);
          }
        } else {
          const sy = s.sel, col = sy.kind === 'L' ? LOW_C : HIGH_C;
          const dots = [];
          for (const [m, pts] of Object.entries(sy.tracks)) {
            if (m === '0') continue;
            const mine = s.who === Number(m);
            if (mine) continue;
            g.lineWidth = 1.1 * d; g.strokeStyle = memberColour(Number(m), s.light, 0.3); line(pts);
            g.strokeStyle = memberColour(Number(m), s.light, 0.85); line(pts, s.tk);
            const now = pts.find((p) => p[0] === s.tk);
            if (now) dots.push({ m: Number(m), x: X(now[4]), y: Y(now[5]), p: now[3] });
          }
          /* the middle of the members' tracks */
          g.lineWidth = 5 * d; g.strokeStyle = halo; line(sy.median);
          g.lineWidth = 3 * d; g.strokeStyle = col; g.setLineDash([8 * d, 5 * d]); line(sy.median); g.setLineDash([]);
          const ctl = sy.tracks['0'];
          if (ctl) {
            g.lineWidth = 4.6 * d; g.strokeStyle = halo; line(ctl);
            g.lineWidth = 2.6 * d; g.strokeStyle = ink; line(ctl);
            const now = ctl.find((p) => p[0] === s.tk);
            if (now) dots.push({ m: 0, x: X(now[4]), y: Y(now[5]), p: now[3] });
          }
          if (typeof s.who === 'number' && sy.tracks[s.who]) {
            const pts = sy.tracks[s.who];
            g.lineWidth = 5 * d; g.strokeStyle = halo; line(pts);
            g.lineWidth = 3 * d; g.strokeStyle = memberColour(s.who, s.light, 1); line(pts);
            const now = pts.find((p) => p[0] === s.tk);
            if (now) dots.push({ m: s.who, x: X(now[4]), y: Y(now[5]), p: now[3], mine: true });
          }
          /* each member's centre now, and its pressure where there is room for it (the control and the member
             picked first, then the deepest Lows or strongest Highs) */
          for (const o of dots) {
            g.beginPath(); g.arc(o.x, o.y, (o.m === 0 || o.mine ? 5.5 : 3.6) * d, 0, 6.2832);
            g.fillStyle = o.m === 0 ? ink : memberColour(o.m, s.light, 1); g.fill();
            g.lineWidth = 1.2 * d; g.strokeStyle = halo; g.stroke();
          }
          dots.sort((a, b) => (b.m === 0) - (a.m === 0) || !!b.mine - !!a.mine || (sy.kind === 'L' ? a.p - b.p : b.p - a.p));
          const used = [];
          for (const o of dots) {
            const txt = o.m === 0 ? `Control ${Math.round(o.p)}` : o.mine ? `Member ${o.m}: ${Math.round(o.p)}` : `${Math.round(o.p)}`;
            const w = (txt.length * 6.6 + 8) * d, h = 14 * d, bx = o.x + 7 * d, by = o.y - h / 2;
            if (used.some((u) => bx < u[0] + u[2] && bx + w > u[0] && by < u[1] + u[3] && by + h > u[1])) continue;
            used.push([bx, by, w, h]);
            label(txt, bx, o.y, o.m === 0 || o.mine ? 12 : 10.5, ink, o.m === 0 || o.mine ? 800 : 650);
          }
          const mid = sy.median.find((p) => p[0] === s.tk);
          if (mid) badge(X(mid[4]), Y(mid[5]), sy.kind, 9 * d);
        }
      }
      /* the place the graph is of */
      if (s.pinG) {
        const x = X(s.pinG[0]), y = Y(s.pinG[1]);
        g.beginPath(); g.arc(x, y, 5 * d, 0, 6.2832); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2.4 * d; g.strokeStyle = s.t.accent; g.stroke();
        const fr = s.es?.frame(s.who), cellI = fr ? Math.floor(s.pinG[0] / fr.k) : -1, cellJ = fr ? Math.floor(s.pinG[1] / fr.k) : -1;
        const val = fr && cellI >= 0 && cellJ >= 0 && cellI < fr.nx && cellJ < fr.ny ? fr.table[fr.q[cellJ * fr.nx + cellI]] : NaN;
        label(Number.isNaN(val) ? s.pin.name : `${s.pin.name} · ${fmtValue(Math.round(val * 10 ** s.F.digits) / 10 ** s.F.digits, s.unit)}`, x + 9 * d, y, 12, ink, 750);
      }
      g.restore();
    };
    withGrid('eu', () => {
      const fr = s.es ? s.es.frame(s.who) : null;
      const layer = fr ? fieldLayer(fr, s.F.scale, true, colours.current, smooths.current, false) : null;
      drawScene(ctx, { x: 0, y: 0, w: c.width, h: c.height }, v, { style: s.sty, basemap: s.base, lines: s.statics?.lines, cities: s.statics?.cities,
        data: layer, dataAlpha: s.showSpag ? 0.4 : 1, smooth: true, extraDraw }, {});
    });
  }, []);
  const redraw = useCallback(() => { if (!raf.current) raf.current = requestAnimationFrame(draw); }, [draw]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(redraw);                                       // after every render: whatever changed is on the map

  /* the canvas as big as its box; the first view: the North Atlantic and Europe */
  useEffect(() => {
    const box = boxRef.current, c = canvasRef.current;
    if (!box || !c) return undefined;
    const fit = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(box.clientWidth * dpr), h = Math.round(box.clientHeight * dpr);
      if (!w || !h) return;
      const first = !view.current, was = sized.current;   // (a phone's map is taken away while its graphs show: a new canvas is 300 wide)
      c.width = w; c.height = h;
      sized.current = w;
      if (first) {
        const pts = [[-48, 36], [28, 36], [-48, 70], [28, 70], [-10, 33], [-10, 72]].map(([lo, la]) => toGrid(lo, la));
        const x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0])), y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
        view.current = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, s: Math.max(w / (x1 - x0), h / (y1 - y0)) * 0.92 };
      } else if (was) view.current.s *= w / was;
      redraw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [redraw, tab, phone, runKey === '']);   // eslint-disable-line react-hooks/exhaustive-deps

  const zoomAt = useCallback((px, py, f) => {
    const c = canvasRef.current, v = view.current;
    if (!c || !v) return;
    const least = Math.min(c.width / GRIDS.eu.nx, c.height / GRIDS.eu.ny) * 0.9, most = 14 * (c.width / Math.max(1, c.clientWidth));
    const s1 = Math.max(least, Math.min(most, v.s * f));
    const gx = (px - c.width / 2) / v.s + v.cx, gy = (py - c.height / 2) / v.s + v.cy;
    view.current = { s: s1, cx: gx - (px - c.width / 2) / s1, cy: gy - (py - c.height / 2) / s1 };
    redraw();
  }, [redraw]);
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return undefined;
    const wheel = (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect(), d = c.width / r.width;
      zoomAt((e.clientX - r.left) * d, (e.clientY - r.top) * d, Math.exp(-e.deltaY * 0.0016));
    };
    c.addEventListener('wheel', wheel, { passive: false });
    return () => c.removeEventListener('wheel', wheel);
  }, [zoomAt, tab, phone, runKey === '']);   // eslint-disable-line react-hooks/exhaustive-deps

  const ptrs = useRef(new Map()), gest = useRef(null);
  const [dragging, setDragging] = useState(false);
  const press = (px, py) => {
    /* a member's centre, a Low or High, or else a place for the graph */
    const c = canvasRef.current, v = view.current, s = S.current, d = c.width / Math.max(1, c.clientWidth);
    const X = (gx) => (gx - v.cx) * v.s + c.width / 2, Y = (gy) => (gy - v.cy) * v.s + c.height / 2;
    if (s.showLH && s.systems) {
      if (s.sel) {
        let best = null;
        for (const [m, pts] of Object.entries(s.sel.tracks)) {
          const now = pts.find((p) => p[0] === s.tk);
          if (!now) continue;
          const dd = Math.hypot(X(now[4]) - px, Y(now[5]) - py);
          if (dd < 16 * d && (!best || dd < best.dd)) best = { m: Number(m), dd };
        }
        if (best) { const w = best.m === 0 ? 'ctl' : best.m; setWho((o) => (o === w ? 'avg' : w)); return; }
      } else {
        let best = null;
        for (const sy of s.systems) {
          const now = sy.median.find((p) => p[0] === s.tk);
          if (!now) continue;
          const dd = Math.hypot(X(now[4]) - px, Y(now[5]) - py);
          if (dd < 24 * d && (!best || dd < best.dd)) best = { sy, dd };
        }
        if (best) { setSelId(best.sy.id); return; }
      }
    }
    const [lon, lat] = fromGrid((px - c.width / 2) / v.s + v.cx, (py - c.height / 2) / v.s + v.cy);
    if (lat > -10 && lat < 89) setPin({ name: 'The place pressed', lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 });
  };
  const pt = (e) => { const c = canvasRef.current, r = c.getBoundingClientRect(), d = c.width / r.width; return [(e.clientX - r.left) * d, (e.clientY - r.top) * d]; };
  const down = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    ptrs.current.set(e.pointerId, pt(e));
    const all = [...ptrs.current.values()];
    gest.current = all.length === 1 ? { at: all[0], view: { ...view.current }, moved: false }
      : { pinch: Math.hypot(all[0][0] - all[1][0], all[0][1] - all[1][1]), moved: true };
  };
  const move = (e) => {
    if (!ptrs.current.has(e.pointerId) || !gest.current) return;
    const p = pt(e);
    ptrs.current.set(e.pointerId, p);
    const all = [...ptrs.current.values()], g = gest.current, c = canvasRef.current, d = c.width / Math.max(1, c.clientWidth);
    if (all.length >= 2) {
      const dist = Math.hypot(all[0][0] - all[1][0], all[0][1] - all[1][1]);
      if (g.pinch) zoomAt((all[0][0] + all[1][0]) / 2, (all[0][1] + all[1][1]) / 2, dist / g.pinch);
      g.pinch = dist; g.moved = true;
      return;
    }
    if (!g.at) return;
    const dx = p[0] - g.at[0], dy = p[1] - g.at[1];
    if (!g.moved && Math.hypot(dx, dy) < 6 * d) return;
    if (!g.moved) { g.moved = true; setDragging(true); }
    view.current = { ...g.view, cx: g.view.cx - dx / g.view.s, cy: g.view.cy - dy / g.view.s };
    redraw();
  };
  const up = (e) => {
    const g = gest.current, p = ptrs.current.get(e.pointerId);
    ptrs.current.delete(e.pointerId);
    if (g && !g.moved && p && e.type === 'pointerup') press(p[0], p[1]);
    gest.current = ptrs.current.size ? { moved: true } : null;
    setDragging(false);
  };

  /* ── every member at the place pinned ── */
  const [point, setPoint] = useState(null);
  const graphsOn = active && (!phone || tab === 'graphs');
  const pointKey = runKey ? `${runKey}|${field}|${pin.lat}|${pin.lon}` : '';
  useEffect(() => {
    if (!pointKey || !graphsOn) return undefined;
    const ac = new AbortController();
    let timer = 0;
    setPoint(null);
    const load = () => loadPoint(E.id, run.run, field, pin.lat, pin.lon, ac.signal).then((j) => {
      setPoint(j);
      if (j.state !== 'complete') timer = setTimeout(load, j.members ? 30000 : 6000);
    }).catch((e) => { if (e.name !== 'AbortError') setPoint({ error: e.message }); });
    timer = setTimeout(load, 350);                          // a moment, so that a run of presses asks once
    return () => { ac.abort(); clearTimeout(timer); };
  }, [pointKey, graphsOn]);   // eslint-disable-line react-hooks/exhaustive-deps
  const pointAvg = useMemo(() => (!point?.members ? null : point.times.map((_, i) => {
    const v = point.members.map((m) => m[i]).concat(point.control ? [point.control[i]] : []).filter((x) => x != null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  })), [point]);

  /* the Low or High picked: each member's central pressure through its life, by the tracks' own steps */
  const sysPlot = useMemo(() => {
    if (!sel || !tracks?.steps) return null;
    const ks = [];
    for (let k = sel.first; k <= sel.last; k++) ks.push(k);
    const col = (pts) => { const by = new Map((pts || []).map((p) => [p[0], p[3]])); return ks.map((k) => by.get(k) ?? null); };
    const n = tracks.members;
    return { ks, times: ks.map((k) => runMs + tracks.steps[k] * HOUR), members: Array.from({ length: n }, (_, i) => col(sel.tracks[i + 1])),
      control: sel.tracks['0'] ? col(sel.tracks['0']) : null, avg: col(sel.median), count: new Map(sel.median.map((p) => [p[0], p[6]])) };
  }, [sel, tracks, runMs]);
  /* each member's pressure in it now */
  const nowCells = useMemo(() => {
    if (!sel || tk < 0) return null;
    const at = (m) => sel.tracks[m]?.find((p) => p[0] === tk)?.[3] ?? null;
    const out = [];
    if (sel.tracks['0']) out.push({ who: 'ctl', name: 'Control', p: at('0') });
    for (let m = 1; m <= (tracks.members || 0); m++) out.push({ who: m, name: `Member ${m}`, p: at(m) });
    return out;
  }, [sel, tk, tracks]);

  /* over the forecast map, as Long range is: the page's own colour, so nothing of the map behind shows round it */
  const shell = { ...style, background: light ? 'rgba(226,235,245,0.96)' : 'rgba(6,11,20,0.96)', backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)',
    borderRadius: phone ? 22 : 12, padding: phone ? 0 : 8, boxSizing: 'border-box' };
  if (!E || !run) {
    return <div className={`ens${phone ? ' is-phone' : ''}`} style={shell}><div className="ens-card"><h3>Ensemble</h3><p>No ensemble run is ready yet: back in a few minutes.</p></div></div>;
  }

  const sysName = (s) => `${s.kind === 'L' ? 'Low' : 'High'} ${s.id.slice(1)}`;
  const sysLine = (s) => `${s.kind === 'L' ? 'Deepest' : 'Strongest'} ${Math.round(s.peak[1])} hPa near ${s.near}, ${day(runMs + tracks.steps[s.peak[0]] * HOUR)}`;
  const onNow = (s) => tk >= s.first && tk <= s.last;
  const stepWho = (dir) => {
    const order = ['avg', ...(esNow?.control || ENS_INFO[E.id].control ? ['ctl'] : []), ...Array.from({ length: members }, (_, i) => i + 1)];
    const i = order.indexOf(who);
    setWho(order[(i + dir + order.length) % order.length]);
  };
  const ramp = (() => { try { return scaleRamp(F.scale); } catch { return null; } })();
  const keyTicks = scaleFor(F.scale).ticks || [];
  const noControl = who === 'ctl' && esNow && !esNow.control;
  const total = members + (ENS_INFO[E.id].control ? 1 : 0);

  const bar = (
    <div className="ens-bar">
      {phone && (
        <div className="ens-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'map'} className={tab === 'map' ? 'is-on' : ''} onClick={() => setTab('map')}>Map</button>
          <button role="tab" aria-selected={tab === 'graphs'} className={tab === 'graphs' ? 'is-on' : ''} onClick={() => setTab('graphs')}>Graphs</button>
        </div>
      )}
      <label className="ens-f"><span>Ensemble</span>
        <select value={E.id} onChange={(e) => { setEnsId(e.target.value); setRunIso(null); setWho('avg'); }}>
          {list.map((e) => <option key={e.id} value={e.id}>{ENS_INFO[e.id].name}</option>)}
        </select>
      </label>
      <label className="ens-f"><span>Run</span>
        <select value={run.run} onChange={(e) => setRunIso(e.target.value)}>
          {E.runs.map((r) => <option key={r.run} value={r.run}>{runWords(r.run)}</option>)}
        </select>
      </label>
      <label className="ens-f"><span>Layer</span>
        <select value={field} onChange={(e) => setFieldKey(e.target.value)}>
          {fields.map((f) => <option key={f} value={f}>{ENS_FIELDS[f].name}</option>)}
        </select>
      </label>
      <div className="ens-f"><span>On the map</span>
        <div className="ens-row">
          <button type="button" className="ens-btn is-sq" aria-label="The one before" onClick={() => stepWho(-1)}><ChevronLeft size={16} /></button>
          <select value={String(who)} onChange={(e) => setWho(e.target.value === 'avg' || e.target.value === 'ctl' ? e.target.value : Number(e.target.value))} aria-label="Whose forecast is on the map">
            <option value="avg">Average of all members</option>
            {ENS_INFO[E.id].control && <option value="ctl">Control run</option>}
            {Array.from({ length: members }, (_, i) => <option key={i + 1} value={i + 1}>{`Member ${i + 1}`}</option>)}
          </select>
          <button type="button" className="ens-btn is-sq" aria-label="The next one" onClick={() => stepWho(1)}><ChevronRight size={16} /></button>
        </div>
      </div>
      <div className="ens-f"><span>Over it</span>
        <div className="ens-row">
          <button type="button" className={`ens-btn${showLH ? ' is-on' : ''}`} aria-pressed={showLH} onClick={() => setShowLH((o) => !o)}>Lows and Highs</button>
          <button type="button" className={`ens-btn${showSpag ? ' is-on' : ''}`} aria-pressed={showSpag} onClick={() => setShowSpag((o) => !o)}>Spaghetti</button>
          {showSpag && (
            <select value={level} onChange={(e) => setLevels((o) => ({ ...o, [field]: Number(e.target.value) }))} aria-label="The value the spaghetti lines follow">
              {F.levels.map((l) => <option key={l} value={l}>{`${l} ${unit}`}</option>)}
            </select>
          )}
        </div>
      </div>
      <span className="ens-grow" />
      <button type="button" className={`ens-btn is-sq${info ? ' is-on' : ''}`} aria-label="What this shows" aria-pressed={info} onClick={() => { if (phone && !info) setTab('graphs'); setInfo((o) => !o); }}><Info size={16} /></button>
    </div>
  );

  const chips = systems && showLH && (
    <div className="ens-chips">
      {systems.map((s) => (
        <button key={s.id} type="button" className={`ens-chip${s.id === selId ? ' is-on' : ''}${onNow(s) ? '' : ' is-off'}`} aria-pressed={s.id === selId} onClick={() => pickSystem(s)}>
          <i className={`ens-lh is-${s.kind}`}>{s.kind}</i>{`${sysName(s)} · ${Math.round(s.peak[1])} hPa · ${dateTimeWords(runMs + tracks.steps[s.peak[0]] * HOUR, 'en-GB', { timeZone: 'Europe/London', weekday: 'short' })}`}
        </button>
      ))}
    </div>
  );

  const mapPart = (
    <>
      <div className="ens-map" ref={boxRef}>
        <canvas ref={canvasRef} className={dragging ? 'is-drag' : ''} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        <div className="ens-tag">
          {`${ENS_INFO[E.id].name} · ${whoName(who)} · ${F.name}`}
          <small>{sel ? `${sysName(sel)}: ${onNow(sel) ? `${nowCells ? nowCells.filter((c) => c.p != null).length : 0} of ${total} have it now` : `not there at this time (it lasts ${day(runMs + tracks.steps[sel.first] * HOUR)} to ${day(runMs + tracks.steps[sel.last] * HOUR)})`}`
            : showSpag ? `Each line: where one member has ${level} ${unit}` : showLH && systems ? 'Press an L or H for every member’s track of it' : 'Press the map for a place’s graph'}</small>
        </div>
        {(wait || noControl) && <div className="ens-wait">{noControl ? (esNow.controlComing ? 'The server is fetching the control run' : 'The control run is not held for this time') : wait.text}{(wait && !wait.stuck && !noControl) || (noControl && esNow.controlComing) ? '…' : ''}</div>}
        {ramp && esNow && !noControl && (
          <div className="ens-key"><b>{`${F.name} (${unit})`}</b><i style={{ background: ramp }} /><div><span>{keyTicks[0]}</span><span>{keyTicks[Math.floor(keyTicks.length / 2)]}</span><span>{keyTicks[keyTicks.length - 1]}</span></div></div>
        )}
        <div className="ens-zoom">
          <button type="button" aria-label="Zoom in" onClick={() => { const c = canvasRef.current; zoomAt(c.width / 2, c.height / 2, 1.5); }}>+</button>
          <button type="button" aria-label="Zoom out" onClick={() => { const c = canvasRef.current; zoomAt(c.width / 2, c.height / 2, 1 / 1.5); }}>−</button>
        </div>
      </div>
      {phone && chips}
      <div className="ens-foot">
        <div className="ens-when">{when(nowMs)}<small>{`${step} hours into the run`}</small></div>
        <button type="button" className="ens-btn is-sq" aria-label="The time before" onClick={() => setIdx((i) => Math.max(0, i - 1))}><ChevronLeft size={16} /></button>
        <Timeline times={times} idx={Math.min(idx, times.length - 1)} onPick={setIdx} loaded={() => true} label={when} />
        <button type="button" className="ens-btn is-sq" aria-label="The time after" onClick={() => setIdx((i) => Math.min(times.length - 1, i + 1))}><ChevronRight size={16} /></button>
      </div>
    </>
  );

  const infoCard = info && (
    <div className="ens-card ens-info">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}><h3 style={{ flex: 1 }}>What an ensemble is</h3>
        <button type="button" className="ens-btn is-sq" aria-label="Close" onClick={() => setInfo(false)}><X size={15} /></button></div>
      <h4>What it is</h4>
      <p>One forecast model run many times over, each run (a member) started from a slightly different picture of today’s weather. Where the members agree, the forecast is firm; where they fan out, it is not.</p>
      <h4>How to read it</h4>
      <p>The average smooths the members into the likeliest broad pattern, but hides the storms that only some of them have. The control run is the member started from the best picture of today. On the map, pick an L or an H to see where each member takes that Low or High and how deep it makes it; switch on Spaghetti to see one pressure or temperature line in every member at once. Tight lines mean agreement, a tangle means doubt.</p>
      <h4>Why it matters for the UK</h4>
      <p>Our weather turns on where Atlantic Lows track and how deep they get. A Low that passes north of Scotland in most members but crosses England in a few is a storm risk worth watching, days before any single forecast can settle it.</p>
      <h4>Which ensembles are here</h4>
      <p>{`${ENS_INFO[E.id].name}: ${ENS_INFO[E.id].about}`}</p>
      <p style={{ marginTop: 6 }}>Shown: ECMWF ENS, ECMWF AIFS ENS, NOAA GEFS and DWD ICON-EU-EPS. The Met Office’s ensemble (MOGREPS) is not published as open data, so it cannot be shown.</p>
      <h4>How the Lows and Highs are found</h4>
      <p>In every member, a Low is a place where the pressure is lower than everywhere within about 200 km and at least 3 hPa lower than 300 km away. Centres are joined through time into tracks, and tracks that stay close to each other in different members are counted as the same Low. One that fewer than a fifth of the members have is left out.</p>
    </div>
  );

  const side = (
    <>
      {infoCard}
      {sel && sysPlot && (
        <div className="ens-card">
          <h3>{`${sysName(sel)}: central pressure`}</h3>
          <p>{`${sysLine(sel)}. Closest to the UK: about ${sel.uk[1].toLocaleString('en-GB')} km, ${day(runMs + tracks.steps[sel.uk[0]] * HOUR)}. ${sel.n} of ${tracks.members + (tracks.control ? 1 : 0)} have it.`}</p>
          <Plume t={t} times={sysPlot.times} members={sysPlot.members} control={sysPlot.control} avg={sysPlot.avg} avgName="Middle member" unit="hPa" nowMs={nowMs} who={who}
            onPick={(i) => { const j = steps.indexOf(tracks.steps[sysPlot.ks[i]]); if (j >= 0) setIdx(j); }}
            extra={(i) => ` · ${sysPlot.count.get(sysPlot.ks[i]) || 0} have it`} />
        </div>
      )}
      {sel && nowCells && (
        <div className="ens-card">
          <h3>{`${sysName(sel)}: each member at ${when(nowMs)}`}</h3>
          <p>Its central pressure in every member. Press one to pick it out on the map and the graphs.</p>
          <div className="ens-cells">
            {nowCells.map((c) => (
              <button key={c.who} type="button" className={`ens-cell${who === c.who ? ' is-on' : ''}${c.p == null ? ' is-none' : ''}`} aria-pressed={who === c.who}
                style={{ borderLeftColor: c.who === 'ctl' ? t.ink : memberColour(c.who, light, 1) }} onClick={() => setWho((o) => (o === c.who ? 'avg' : c.who))}>
                <small>{c.name}</small><b>{c.p == null ? 'none' : `${Math.round(c.p)} hPa`}</b>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="ens-card">
        <h3>Lows and Highs</h3>
        {!tracks ? <p><Loader2 size={13} className="animate-spin" style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />Loading the tracks…</p>
          : tracks.error ? <p>{tracks.error}</p>
            : !systems ? <p>{tracks.tracking ? 'Working out the tracks from every member’s pressure: a minute or two the first time a run is opened.' : `This run’s pressure is still being fetched: ${tracks.done || 0} of ${tracks.total || steps.length} times ready.`}</p>
              : (
                <>
                  <p>{`${systems.length} found in this run. Pick one for every member’s track of it. Faded ones are not there at the time on show.`}</p>
                  <div className="ens-list">
                    {systems.map((s) => (
                      <button key={s.id} type="button" className={`ens-sys${s.id === selId ? ' is-on' : ''}${onNow(s) ? '' : ' is-off'}`} aria-pressed={s.id === selId} onClick={() => pickSystem(s)}>
                        <i className={`ens-lh is-${s.kind}`}>{s.kind}</i>
                        <span style={{ opacity: 1 }}><b>{sysName(s)}</b><span>{sysLine(s)}</span></span>
                        <em>{`${s.n} of ${tracks.members + (tracks.control ? 1 : 0)}`}</em>
                      </button>
                    ))}
                  </div>
                </>
              )}
      </div>
      <div className="ens-card">
        <h3>{`${F.name} at ${pin.name === 'The place pressed' ? `${Math.abs(pin.lat).toFixed(2)}°${pin.lat >= 0 ? 'N' : 'S'} ${Math.abs(pin.lon).toFixed(2)}°${pin.lon >= 0 ? 'E' : 'W'}` : pin.name}`}</h3>
        <p>Every member through the run. Press the map to move the place, or pick one:</p>
        <div className="ens-places">
          {PLACES.map(([name, lat, lon]) => <button key={name} type="button" className={pin.name === name ? 'is-on' : ''} onClick={() => setPin({ name, lat, lon })}>{name}</button>)}
        </div>
        {!point ? <p style={{ marginTop: 10 }}><Loader2 size={13} className="animate-spin" style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />Reading every member here…</p>
          : point.error ? <p style={{ marginTop: 10 }}>{point.error}</p>
            : !point.members ? <p style={{ marginTop: 10 }}>{`The server is fetching this layer’s members: ${point.done || 0} of ${point.total || steps.length} times ready.`}</p>
              : <Plume t={t} times={point.times} members={point.members} control={point.control} avg={pointAvg} avgName="Average" unit={unit} digits={F.digits} nowMs={nowMs} who={who}
                  onPick={(i) => { const j = steps.indexOf(point.steps[i]); if (j >= 0) setIdx(j); }} />}
      </div>
    </>
  );

  return (
    <div className={`ens${phone ? ' is-phone' : ''}`} style={{ ...shell, ...(phone ? { gridTemplateRows: 'auto minmax(0, 1fr)' } : null) }}>
      {phone ? (
        <>
          {bar}
          {tab === 'map' ? <div className="ens-main">{mapPart}</div> : <div className="ens-side">{side}</div>}
        </>
      ) : (
        <>
          <div className="ens-main">{bar}{mapPart}</div>
          <div className="ens-side">{side}</div>
        </>
      )}
    </div>
  );
}
