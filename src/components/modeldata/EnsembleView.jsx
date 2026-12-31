/* Model Data's Ensemble view (9 Dec 2026, at the user's request: "make it so the person can see a ensembles
   individual runs on the map, have a full ensemble map like showing low pressure tracks and etc, so the person can
   select a Low pressure or High Pressure and then can move the timeline to see each ensemble member and the
   pressure of that ensemble and the tracks, so spaghetti plots. Also make it so you can see the data in a graph as
   well on a new dedicated ensemble page on the model data page to see what ever model with their individual runs,
   also have a control run and a average show").

   10 Dec 2026, the user: "make the UI spacing and everything on the ensemble page better and more like the forecast
   one. Also add trends and ensemble graphs for lots of variables like fog density and snow depth and like most
   likely patterns. Also being able to download and gif/ video each graph and map." So it is laid out as Forecast
   is: its choices (Ensemble, Run, Layer, On the map) in the page's top bar, the map edge to edge, the time along
   the bottom with Play and Download; on a computer a panel beside the map, on a phone a column of tools down the
   right whose panels rise from the bottom. The panel holds:

   - Graphs (ensemble/Graphs.jsx): every member at a place through the run, for every field the ensemble
     publishes, or the chance of a threshold through the run (frost, a wet day, fog, snow lying...).
   - Weather patterns (ensemble/Patterns.jsx): the pattern most members have each day, and how they split.
   - Lows and Highs (server/ensemble.js, mdata/tracks.py): pick one and each member's track of it is drawn, with
     its centre and central pressure at the time on the timeline; the control run and the middle track stand out.

   Over the map, Spaghetti draws the line of one value (1000 hPa, 0 °C...) through every member. Every graph and
   the map download as a picture, a GIF or a video (ensemble/save.jsx).

   The map draws with the page's own drawing (lib/modelViewer drawScene) on the wide grid; the tracks and lines
   are this file's, handed to it as `extraDraw`. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BarChart3, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Download, Info, Layers, LineChart, Loader2, Maximize, Pause, Play, Wind, X, ZoomIn, ZoomOut } from 'lucide-react';
import { MAP_STYLES, drawScene, fieldLayer, fmtValue, scaleFor, scaleRamp, staticUrl, withGrid } from '@/lib/modelViewer';
import { GRIDS } from '@/lib/modelGrids';
import { dateTimeWords } from '@/lib/dateFmt';
import { useImmersive } from '@/components/app/immersive';
import Timeline from '@/components/modeldata/Timeline';
import { ENS_FIELDS, ENS_INFO, FIRST_GRAPHS, ensStatus, fromGrid, loadEnsStep, loadTracks, memberColour, spaghetti, toGrid } from '@/lib/ensembleData';
import Graphs, { SOURCE } from './ensemble/Graphs';
import Patterns from './ensemble/Patterns';
import GraphCanvas from './ensemble/GraphCanvas';
import { SaveButton, SaveRow, loadLogo } from './ensemble/save';
import { dayWords, drawExportFrame, drawPlume, drawReadout, fmtNum, palette, whenWords } from './ensemble/draw';
import './ensemble.css';

const HOUR = 3600e3;
const when = whenWords;
const day = dayWords;
const runWords = (iso) => `${dateTimeWords(iso, 'en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit' }).replace(',', '')}Z`;
const runHourZ = (iso) => `${String(new Date(iso).getUTCHours()).padStart(2, '0')}Z`;
const LOW_C = '#d63b3b', HIGH_C = '#2f6fe0';
/* the units, where the catalogue (made by mdata/ens.py) has not named them yet */
const UNITS = { mslp: 'hPa', t2: '°C', tmin: '°C', tmax: '°C', td2: '°C', t850: '°C', z500: 'dam', frzl: 'm', wind: 'mph', gust: 'mph', precip_6h: 'mm', precip_24h: 'mm',
  snow_24h: 'cm', snow_depth: 'cm', cape: 'J/kg', tcc: '%', lcc: '%', vis: 'km', pw: 'mm' };
const imgs = {};
const image = (src) => (imgs[src] ||= new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => { delete imgs[src]; rej(new Error('image')); }; i.src = src; }));
const whoName = (who) => (who === 'avg' ? 'Average of all members' : who === 'ctl' ? 'Control run' : `Member ${who}`);
const PANELS = [['graphs', 'Graphs', LineChart], ['patterns', 'Weather patterns', BarChart3], ['lows', 'Lows and Highs', Wind]];

/* a panel rising from the bottom of the screen (phones), as Forecast's are: drag the handle down or tap outside to
   close. Drawn into the page's own frame, so it covers its top bar as theirs do. */
function Sheet({ t, host, title, onClose, children, tall }) {
  const [dy, setDy] = useState(0);
  const start = useRef(null);
  const down = (e) => { if (e.target.closest('button')) return; start.current = e.clientY; e.currentTarget.setPointerCapture?.(e.pointerId); };
  const move = (e) => { if (start.current != null) setDy(Math.max(0, e.clientY - start.current)); };
  const up = () => { if (start.current == null) return; start.current = null; if (dy > 70) onClose(); setDy(0); };
  const body = (
    <>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, zIndex: 44, background: 'rgba(2,6,14,0.45)' }} />
      <div role="dialog" aria-modal="true" aria-label={title} className="ensx-sheet" style={{ ...t.glass, backdropFilter: 'none', WebkitBackdropFilter: 'none', background: t.solid,
        maxHeight: tall ? '86%' : '64%', transform: `translateY(${dy}px)`, transition: start.current == null ? 'transform .2s ease' : 'none' }}>
        <div className="ensx-sheet-head" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <i aria-hidden="true" />
          <div><span>{title}</span><button type="button" className="ensx-ib" aria-label="Close" title="Close" onClick={onClose}><X size={15} /></button></div>
        </div>
        <div className="ensx-sheet-body">{children}</div>
      </div>
    </>
  );
  return host ? createPortal(body, host) : body;
}

export default function EnsembleView({ t, phone, cat, mapStyle = 'dark', active = true, style, headSlot, top = 64 }) {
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
  const units = useMemo(() => Object.fromEntries(Object.keys(ENS_FIELDS).map((f) => [f, { unit: cat?.ens_fields?.[f]?.unit || UNITS[f] || '' }])), [cat]);
  const [fieldKey, setFieldKey] = useState('mslp');
  const field = fields.includes(fieldKey) ? fieldKey : fields[0] || 'mslp';
  const F = ENS_FIELDS[field];
  const unit = units[field]?.unit || '';
  const [who, setWho] = useState('avg');                   // 'avg' | 'ctl' | a member's number
  const [idx, setIdx] = useState(0);
  const step = steps[Math.min(idx, steps.length - 1)] ?? 0;
  const nowMs = runMs + step * HOUR;
  const [playing, setPlaying] = useState(false);
  const [showLH, setShowLH] = useState(true);
  const [showSpag, setShowSpag] = useState(false);
  const [levels, setLevels] = useState({});
  const level = levels[field] ?? F.level;
  const [selId, setSelId] = useState(null);
  const [pin, setPin] = useState({ name: 'London', lat: 51.51, lon: -0.13 });
  const [panel, setPanel] = useState('graphs');            // the computer's side panel
  const [sheet, setSheet] = useState(null);                // a phone's open panel: 'choose' | 'map' | 'graphs' | 'patterns' | 'lows' | 'save' | 'info'
  const [pop, setPop] = useState(null);                    // a computer's card over the map: 'choose' | 'map' | 'save'
  /* a tablet (under 1180 wide, as Forecast's): one chip in the top bar for the choices, as on a phone */
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 1180);
  useEffect(() => { const f = () => setNarrow(window.innerWidth < 1180); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  const [info, setInfo] = useState(false);
  const [shown, setShown] = useState(() => [...FIRST_GRAPHS]);
  const [setts, setSetts] = useState({});
  const [saveSys, setSaveSys] = useState(false);
  const members = E?.members ? E.members - (ENS_INFO[E.id].control === 'row' ? 1 : 0) : 0;
  const rootRef = useRef(null);
  const [host, setHost] = useState(null);
  useEffect(() => { setHost(rootRef.current?.closest('.md-strata') || null); }, []);
  useImmersive(phone && active && !!sheet);

  /* a new ensemble or run: start at the time nearest now, nothing picked */
  const runKey = E && run ? `${E.id}|${run.run}` : '';
  useEffect(() => {
    if (!runKey) return;
    let best = 0;
    times.forEach((ms, i) => { if (Math.abs(ms - Date.now()) < Math.abs(times[best] - Date.now())) best = i; });
    setIdx(best);
    setSelId(null);
    setPlaying(false);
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
  const tkOf = useCallback((h) => (systems ? tracks.steps.indexOf(h) : -1), [systems, tracks]);
  const tk = tkOf(step);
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
    const keep = phone ? 3 : 6;
    const put = (k, got) => { cache.current.set(k, got); while (cache.current.size > keep) cache.current.delete(cache.current.keys().next().value); };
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
          put(stepKey, got);
          setEs(got);
          setWait(null);
          /* the next time too, ready for Play and the step button */
          const next = steps[steps.indexOf(step) + 1], nk = `${runKey}|${field}|${next}`;
          if (next != null && (st.done || []).includes(next) && !cache.current.has(nk)) loadEnsStep(E.id, run.run, field, next, ac.signal).then((g) => put(nk, g)).catch(() => {});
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
  /* Play: on to the next time once this one is on the map */
  useEffect(() => {
    if (!playing || !active || (!esNow && !wait?.stuck)) return undefined;
    const timer = setTimeout(() => setIdx((i) => (i + 1 >= steps.length ? 0 : i + 1)), 650);
    return () => clearTimeout(timer);
  }, [playing, active, esNow, wait, steps.length]);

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

  /* the map, into any rectangle at any scale: the screen's canvas, or a download's frame (d: pixels a point) */
  const paint = useCallback((ctx, rect, v, s, d, chrome, caches) => {
    const ink = s.light ? '#0B1A31' : '#F5F8FC', halo = s.light ? 'rgba(255,255,255,0.9)' : 'rgba(6,10,18,0.85)';
    const extraDraw = (g, { X, Y }) => {
      const gx0 = -rect.w / 2 / v.s + v.cx, gx1 = rect.w / 2 / v.s + v.cx, gy0 = -rect.h / 2 / v.s + v.cy, gy1 = rect.h / 2 / v.s + v.cy;
      const line = (pts, upto) => { g.beginPath(); let pen = false; for (const p of pts) { if (upto != null && p[0] > upto) break; if (pen) g.lineTo(X(p[4]), Y(p[5])); else { g.moveTo(X(p[4]), Y(p[5])); pen = true; } } g.stroke(); };
      const label = (txt, x, y, size, colour, weight = 700) => {
        g.font = `${weight} ${size * d}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
        g.textAlign = 'left'; g.textBaseline = 'middle'; g.lineJoin = 'round';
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
            if (m === '0' || s.who === Number(m)) continue;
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
      /* the place the graphs are of */
      if (s.pinG) {
        const x = X(s.pinG[0]), y = Y(s.pinG[1]);
        g.beginPath(); g.arc(x, y, 5 * d, 0, 6.2832); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2.4 * d; g.strokeStyle = s.t.accent; g.stroke();
        const fr = s.es?.frame(s.who), cellI = fr ? Math.floor(s.pinG[0] / fr.k) : -1, cellJ = fr ? Math.floor(s.pinG[1] / fr.k) : -1;
        const val = fr && cellI >= 0 && cellJ >= 0 && cellI < fr.nx && cellJ < fr.ny ? fr.table[fr.q[cellJ * fr.nx + cellI]] : NaN;
        const name = s.pin.name === 'The place pressed' ? 'Here' : s.pin.name;
        label(Number.isNaN(val) ? name : `${name} · ${fmtValue(Math.round(val * 10 ** s.F.digits) / 10 ** s.F.digits, s.unit)}`, x + 9 * d, y, 12, ink, 750);
      }
      g.restore();
    };
    withGrid('eu', () => {
      const fr = s.es ? s.es.frame(s.who) : null;
      const layer = fr ? fieldLayer(fr, s.F.scale, true, caches[0], caches[1], false) : null;
      drawScene(ctx, rect, v, { style: s.sty, basemap: s.base, lines: s.statics?.lines, cities: s.statics?.cities,
        data: layer, dataAlpha: s.showSpag ? 0.4 : 1, smooth: true, extraDraw, chrome }, {});
    });
  }, []);
  const draw = useCallback(() => {
    raf.current = 0;
    const c = canvasRef.current, v = view.current;
    if (!c || !v || !c.width) return;
    paint(c.getContext('2d'), { x: 0, y: 0, w: c.width, h: c.height }, v, S.current, c.width / Math.max(1, c.clientWidth), null, [colours.current, smooths.current]);
  }, [paint]);
  const redraw = useCallback(() => { if (!raf.current) raf.current = requestAnimationFrame(draw); }, [draw]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  useEffect(redraw);                                       // after every render: whatever changed is on the map

  /* the first view: the North Atlantic and Europe (on a phone, from Iceland to the Alps) */
  const home = useCallback((w, h) => {
    const box = phone ? [[-25, 44], [15, 44], [-25, 64], [15, 64]] : [[-48, 36], [28, 36], [-48, 70], [28, 70], [-10, 33], [-10, 72]];
    const pts = box.map(([lo, la]) => toGrid(lo, la));
    const x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0])), y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 + (phone ? (y1 - y0) * 0.06 : 0), s: (phone ? Math.min(w / (x1 - x0), h / (y1 - y0)) : Math.max(w / (x1 - x0), h / (y1 - y0))) * 0.92 };
  }, [phone]);
  useEffect(() => {
    const box = boxRef.current, c = canvasRef.current;
    if (!box || !c) return undefined;
    const fit = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(box.clientWidth * dpr), h = Math.round(box.clientHeight * dpr);
      if (!w || !h) return;
      const first = !view.current, was = sized.current;
      c.width = w; c.height = h;
      sized.current = w;
      if (first) view.current = home(w, h);
      else if (was) view.current.s *= w / was;
      redraw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [redraw, home, runKey === '']);   // eslint-disable-line react-hooks/exhaustive-deps

  const zoomAt = useCallback((px, py, f) => {
    const c = canvasRef.current, v = view.current;
    if (!c || !v) return;
    const least = Math.min(c.width / GRIDS.eu.nx, c.height / GRIDS.eu.ny) * 0.9, most = 14 * (c.width / Math.max(1, c.clientWidth));
    const s1 = Math.max(least, Math.min(most, v.s * f));
    const gx = (px - c.width / 2) / v.s + v.cx, gy = (py - c.height / 2) / v.s + v.cy;
    view.current = { s: s1, cx: gx - (px - c.width / 2) / s1, cy: gy - (py - c.height / 2) / s1 };
    redraw();
  }, [redraw]);
  const zoomBy = (f) => { const c = canvasRef.current; if (c) zoomAt(c.width / 2, c.height / 2, f); };
  const resetView = () => { const c = canvasRef.current; if (c) { view.current = home(c.width, c.height); redraw(); } };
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
  }, [zoomAt, runKey === '']);   // eslint-disable-line react-hooks/exhaustive-deps

  const ptrs = useRef(new Map()), gest = useRef(null);
  const [dragging, setDragging] = useState(false);
  const press = (px, py) => {
    /* a member's centre, a Low or High, or else a place for the graphs */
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
        if (best) { setSelId(best.sy.id); if (!phone) setPanel('lows'); return; }
      }
    }
    const [lon, lat] = fromGrid((px - c.width / 2) / v.s + v.cx, (py - c.height / 2) / v.s + v.cy);
    if (lat > -10 && lat < 89) { setPin({ name: 'The place pressed', lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 }); if (!phone) setPanel('graphs'); }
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

  /* the Low or High picked: each member's central pressure through its life, by the tracks' own steps */
  const sysPlot = useMemo(() => {
    if (!sel || !tracks?.steps) return null;
    const ks = [];
    for (let k = sel.first; k <= sel.last; k++) ks.push(k);
    const col = (pts) => { const by = new Map((pts || []).map((p) => [p[0], p[3]])); return ks.map((k) => by.get(k) ?? null); };
    const n = tracks.members;
    return { ks, times: ks.map((k) => runMs + tracks.steps[k] * HOUR), members: Array.from({ length: n }, (_, i) => col(sel.tracks[i + 1])),
      control: sel.tracks['0'] ? col(sel.tracks['0']) : null, mean: col(sel.median), count: new Map(sel.median.map((p) => [p[0], p[6]])) };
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
  const [sysHover, setSysHover] = useState(null);

  /* the whole page over the forecast map, its own colour behind, so nothing of the map behind shows round it */
  const shell = { ...style, background: light ? '#E2EBF5' : '#060B14', boxSizing: 'border-box' };
  const head = (el) => (headSlot ? createPortal(el, headSlot) : null);
  if (!E || !run) {
    return (
      <div ref={rootRef} className={`ensx${phone ? ' is-phone' : ''}`} style={{ ...shell, display: 'grid', placeItems: 'center', padding: 16 }}>
        <div className="ens-card" style={{ maxWidth: 420 }}><h3>Ensemble</h3><p>No ensemble run is ready yet: back in a few minutes.</p></div>
      </div>
    );
  }

  const name = ENS_INFO[E.id].name;
  const sysName = (s) => `${s.kind === 'L' ? 'Low' : 'High'} ${s.id.slice(1)}`;
  const sysLine = (s) => `${s.kind === 'L' ? 'Deepest' : 'Strongest'} ${Math.round(s.peak[1])} hPa near ${s.near}, ${day(runMs + tracks.steps[s.peak[0]] * HOUR)}`;
  const onNow = (s) => tk >= s.first && tk <= s.last;
  const whoList = ['avg', ...(ENS_INFO[E.id].control ? ['ctl'] : []), ...Array.from({ length: members }, (_, i) => i + 1)];
  const stepWho = (dir) => { const i = whoList.indexOf(who); setWho(whoList[(i + dir + whoList.length) % whoList.length]); };
  const ramp = (() => { try { return scaleRamp(F.scale); } catch { return null; } })();
  const keyTicks = scaleFor(F.scale).ticks || [];
  const noControl = who === 'ctl' && esNow && !esNow.control;
  const total = members + (ENS_INFO[E.id].control ? 1 : 0);
  const chooseEns = (id) => { setEnsId(id); setRunIso(null); setWho('avg'); };
  const stepDay = (dir) => {
    const target = nowMs + dir * 24 * HOUR;
    let best = idx;
    times.forEach((ms, i) => { if (Math.abs(ms - target) < Math.abs(times[best] - target)) best = i; });
    if (best === idx) best = Math.max(0, Math.min(times.length - 1, idx + dir));
    setPlaying(false); setIdx(best);
  };
  const goTo = (h) => { const i = steps.indexOf(h); if (i >= 0) { setPlaying(false); setIdx(i); } };
  const goToDay = (date) => {
    const target = Date.parse(`${date}T12:00:00Z`);
    let best = -1;
    times.forEach((ms, i) => { if (Math.abs(ms - target) <= 6 * HOUR && (best < 0 || Math.abs(ms - target) < Math.abs(times[best] - target))) best = i; });
    if (best >= 0) { setPlaying(false); setIdx(best); }
  };

  /* ── downloads of the map: the picture on show, or the times from it on, each frame its own members ── */
  const mapSave = async (job, say) => {
    const c = canvasRef.current, v = view.current;
    if (!c || !v) return null;
    const logo = await loadLogo();
    const W = phone ? 1080 : 1600, H = Math.round(Math.max(0.56, Math.min(phone ? 1.78 : 1, c.height / c.width)) * W / 2) * 2;
    const k = W / c.width;
    const v2 = { cx: v.cx, cy: v.cy, s: v.s * k * Math.max(1, (c.height / c.width) / (H / W)) };
    const d = W / Math.max(1, c.clientWidth);
    const base0 = { ...S.current };
    let list = [step];
    if (job !== 'png') {
      say?.('Finding the times that are ready');
      const st = await ensStatus(E.id, run.run, field, step);
      const done = new Set(st.done || []);
      list = steps.slice(idx).filter((h) => done.has(h)).slice(0, 40);
      if (list.length < 2) throw new Error('Not enough of the run is ready after this time for an animation.');
    }
    const caches = [new Map(), new Map()];
    const got = new Map([[step, esNow]]);
    const sub = base0.showSpag ? `Spaghetti: where each member has ${base0.level} ${unit}` : base0.sel ? `${sysName(base0.sel)}: every member's track` : `${name} · ${total} members`;
    return {
      name: `MyWeatherUK_ensemble_${E.id}_${run.run.slice(0, 13).replace(/[-:T]/g, '')}Z_${field}_${who}_${job === 'png' ? `T${step}` : `T${list[0]}-T${list[list.length - 1]}`}`,
      W, H, gifScale: 0.62, count: list.length, hold: 700, still: 0,
      render: async (i, ctx, w, h) => {
        const hh = list[i];
        let e = got.get(hh);
        if (!e) { e = await loadEnsStep(E.id, run.run, field, hh); got.clear(); got.set(hh, e); }
        const s = { ...base0, es: e, tk: tkOf(hh) };
        const ms = runMs + hh * HOUR;
        const kk = w / W;
        paint(ctx, { x: 0, y: 0, w, h }, { ...v2, s: v2.s * kk }, s, d * kk, {
          variable: `${F.name} · ${whoName(who)}`, unit, valid: new Date(ms).toISOString(), logo, scale: scaleFor(F.scale), sub,
          source: `Data: ${SOURCE[E.id] || 'open data'}`, badge: [`${ENS_INFO[E.id].short} ${runHourZ(run.run)}`, `T+${hh}`] }, caches);
      },
    };
  };
  /* the Low or High picked: its central pressure graph */
  const sysSave = async (job) => {
    if (!sysPlot) return null;
    const logo = await loadLogo();
    const n = sysPlot.times.length;
    return {
      name: `MyWeatherUK_ensemble_${E.id}_${run.run.slice(0, 13).replace(/[-:T]/g, '')}Z_${sel.id}_pressure`, W: 1600, H: 1000, gifScale: 0.6, count: n, hold: 260,
      render: (i, ctx, W, H) => {
        const anim = job !== 'png';
        drawExportFrame(ctx, W, H, { logo, title: `${sysName(sel)}: central pressure in every member`, sub: `${name} · run ${runWords(run.run)} · ${sysLine(sel)}`, light, accent: t.accent,
          source: `Data: ${SOURCE[E.id] || 'open data'}`, when: anim ? when(sysPlot.times[i]) : `${day(sysPlot.times[0])} to ${day(sysPlot.times[n - 1])}` }, (cx, box, PP, u) => {
          drawPlume(cx, { x: box.x, y: box.y, w: box.w, h: box.h - 40 * u }, { ...sysPlot, unit: 'hPa' }, PP, { s: 1.6 * u, upto: anim ? i : null, cursor: anim ? i : null });
          drawReadout(cx, box, anim ? sysRead(i) : 'Each thin line is one member; the bold line is the middle track; the dashed line the control run.', PP, 1.5 * u);
        });
      },
    };
  };
  function sysRead(i) {
    if (i == null || !sysPlot) return 'Point at the graph to read the members at a time.';
    const v = sysPlot.members.map((m) => m[i]).filter((x) => x != null).sort((a, b) => a - b);
    const have = sysPlot.count.get(sysPlot.ks[i]) || 0;
    if (!v.length) return `${when(sysPlot.times[i])}: no member has it then.`;
    return `${when(sysPlot.times[i])} · ${have} have it · lowest ${fmtNum(v[0], 'hPa')} · middle ${fmtNum(sysPlot.mean[i], 'hPa')} · highest ${fmtNum(v[v.length - 1], 'hPa')}${sysPlot.control ? ` · control ${fmtNum(sysPlot.control[i], 'hPa')}` : ''}`;
  }

  /* ── the choices ── */
  const fieldOpts = fields.map((f) => <option key={f} value={f}>{ENS_FIELDS[f].name}</option>);
  const whoOpts = whoList.map((w) => <option key={w} value={String(w)}>{whoName(w)}</option>);
  const setWhoText = (v) => setWho(v === 'avg' || v === 'ctl' ? v : Number(v));
  const badge = <span className="mdb-badge" aria-hidden="true"><img src={`/icons/wx/${F.icon}.svg`} alt="" draggable={false} /></span>;
  const field_ = (label, text, el, title) => (
    <div className="md-field" title={title}>
      <span className="md-field-lab">{label}</span>
      <span className="md-field-size" aria-hidden="true">{text}</span>
      {el}
      <ChevronDown className="md-field-chev" />
    </div>
  );
  const topFields = (
    <>
      {t.flat && <span className="md-sep" aria-hidden="true" />}
      {field_('Ensemble', name, <select className="md-field-sel" value={E.id} onChange={(e) => chooseEns(e.target.value)} aria-label="Ensemble">
        {list.map((e) => <option key={e.id} value={e.id}>{ENS_INFO[e.id].name}</option>)}</select>, ENS_INFO[E.id].about)}
      {field_('Run', runWords(run.run), <select className="md-field-sel" value={run.run} onChange={(e) => setRunIso(e.target.value)} aria-label="Run">
        {E.runs.map((r) => <option key={r.run} value={r.run}>{runWords(r.run)}</option>)}</select>)}
      <label className="md-field-layer ensx-layer" title="Choose what the map shows">
        {badge}
        <span style={{ minWidth: 0 }}><span className="md-field-lab">Layer</span><span className="md-field-val">{F.name}</span></span>
        <ChevronDown className="md-field-chev" />
        <select value={field} onChange={(e) => setFieldKey(e.target.value)} aria-label="Layer">{fieldOpts}</select>
      </label>
      {field_('On the map', whoName(who), <select className="md-field-sel" value={String(who)} onChange={(e) => setWhoText(e.target.value)} aria-label="Whose forecast is on the map">{whoOpts}</select>,
        'The average of every member, the control run, or any one member')}
    </>
  );
  const phoneChip = (
    <button type="button" className="md-layer-btn ensx-chip" onClick={() => (phone ? setSheet('choose') : setPop((o) => (o === 'choose' ? null : 'choose')))} aria-expanded={phone ? sheet === 'choose' : pop === 'choose'} aria-label="Choose the ensemble, run, layer and member" style={{ background: t.chip || undefined }}>
      {badge}
      <span style={{ flex: 1, minWidth: 0 }}>
        <b>{F.name}</b>
        <small>{`${ENS_INFO[E.id].short} · ${who === 'avg' ? 'Average' : who === 'ctl' ? 'Control' : `Member ${who}`} · run ${runHourZ(run.run)} ${day(runMs).split(' ').slice(0, 2).join(' ')}`}</small>
      </span>
      <ChevronDown size={16} style={{ opacity: 0.7, flexShrink: 0 }} />
    </button>
  );

  const chooser = (
    <div className="ensx-choose">
      <div className="ensx-sub">Ensemble</div>
      <div className="ensx-list">
        {list.map((e) => (
          <button key={e.id} type="button" className={e.id === E.id ? 'is-on' : ''} aria-pressed={e.id === E.id} onClick={() => chooseEns(e.id)}>
            <b>{ENS_INFO[e.id].name}</b><small>{`${e.members} members · ${(e.fields || []).filter((f) => ENS_FIELDS[f]).length} fields`}</small>
          </button>
        ))}
      </div>
      <label className="ensx-line"><span>Run</span><select value={run.run} onChange={(e) => setRunIso(e.target.value)}>{E.runs.map((r) => <option key={r.run} value={r.run}>{runWords(r.run)}</option>)}</select></label>
      <div className="ensx-line"><span>On the map</span>
        <div className="ensx-row-c">
          <button type="button" className="ensx-ib" aria-label="The one before" onClick={() => stepWho(-1)}><ChevronLeft size={16} /></button>
          <select value={String(who)} onChange={(e) => setWhoText(e.target.value)} aria-label="Whose forecast is on the map">{whoOpts}</select>
          <button type="button" className="ensx-ib" aria-label="The next one" onClick={() => stepWho(1)}><ChevronRight size={16} /></button>
        </div>
      </div>
      <div className="ensx-sub">Layer</div>
      <div className="ensx-layers">
        {fields.map((f) => (
          <button key={f} type="button" className={f === field ? 'is-on' : ''} aria-pressed={f === field} onClick={() => { setFieldKey(f); setSheet(null); setPop(null); }}>
            <span className="mdb-badge" aria-hidden="true"><img src={`/icons/wx/${ENS_FIELDS[f].icon}.svg`} alt="" draggable={false} /></span>{ENS_FIELDS[f].name}
          </button>
        ))}
      </div>
    </div>
  );

  const mapSettings = (
    <div className="ensx-set">
      <div className="ensx-sub">Over the map</div>
      <button type="button" className={`ensx-row${showLH ? ' is-on' : ''}`} aria-pressed={showLH} onClick={() => setShowLH((o) => !o)}>
        <span><b>Lows and Highs</b><small>Where the members put each Low and High; pick one for its tracks</small></span><i className="ensx-switch" />
      </button>
      <button type="button" className={`ensx-row${showSpag ? ' is-on' : ''}`} aria-pressed={showSpag} onClick={() => setShowSpag((o) => !o)}>
        <span><b>Spaghetti</b><small>One value's line in every member at once</small></span><i className="ensx-switch" />
      </button>
      {showSpag && (
        <label className="ensx-line"><span>The line follows</span>
          <select value={level} onChange={(e) => setLevels((o) => ({ ...o, [field]: Number(e.target.value) }))} aria-label="The value the spaghetti lines follow">
            {F.levels.map((l) => <option key={l} value={l}>{`${l} ${unit}`}</option>)}
          </select>
        </label>
      )}
      <div className="ensx-sub">The view</div>
      <div className="ensx-btns">
        <button type="button" className="ensx-btn" onClick={resetView}><Maximize size={14} />North Atlantic and Europe</button>
      </div>
    </div>
  );

  const infoCard = (
    <div className="ens-card ens-info">
      <div className="ensx-head"><h3>What an ensemble is</h3><button type="button" className="ensx-icon" aria-label="Close" onClick={() => (phone ? setSheet(null) : setInfo(false))}><X size={15} /></button></div>
      <h4>What it is</h4>
      <p>One forecast model run many times over, each run (a member) started from a slightly different picture of today’s weather. Where the members agree, the forecast is firm; where they fan out, it is not.</p>
      <h4>How to read it</h4>
      <p>The average smooths the members into the likeliest broad pattern, but hides the storms that only some of them have. The control run is the member started from the best picture of today. On the map, pick an L or an H to see where each member takes that Low or High and how deep it makes it; switch on Spaghetti (in Map) to see one pressure or temperature line in every member at once. Tight lines mean agreement, a tangle means doubt. Graphs shows every member at one place, or the chance of frost, rain, fog or snow through the run.</p>
      <h4>Why it matters for the UK</h4>
      <p>Our weather turns on where Atlantic Lows track and how deep they get. A Low that passes north of Scotland in most members but crosses England in a few is a storm risk worth watching, days before any single forecast can settle it.</p>
      <h4>Which ensembles are here</h4>
      <p>{`${name}: ${ENS_INFO[E.id].about}`}</p>
      <p style={{ marginTop: 6 }}>Shown: ECMWF ENS, ECMWF AIFS ENS, NOAA GEFS and DWD ICON-EU-EPS, all from their open data. Each publishes its own list of fields, so some graphs are only for some of them. The Met Office’s ensemble (MOGREPS) is not published as open data, so it cannot be shown.</p>
      <h4>How the Lows and Highs are found</h4>
      <p>In every member, a Low is a place where the pressure is lower than everywhere within about 200 km and at least 3 hPa lower than 300 km away. Centres are joined through time into tracks, and tracks that stay close to each other in different members are counted as the same Low. One that fewer than a fifth of the members have is left out.</p>
    </div>
  );

  const lowsPanel = (
    <>
      {sel && sysPlot && (
        <div className="ens-card">
          <div className="ensx-head"><i className={`ens-lh is-${sel.kind}`}>{sel.kind}</i><h3>{`${sysName(sel)}: central pressure`}</h3><SaveButton on={saveSys} onClick={() => setSaveSys((o) => !o)} /></div>
          <p>{`${sysLine(sel)}. Closest to the UK: about ${sel.uk[1].toLocaleString('en-GB')} km, ${day(runMs + tracks.steps[sel.uk[0]] * HOUR)}. ${sel.n} of ${tracks.members + (tracks.control ? 1 : 0)} have it.`}</p>
          {saveSys && <SaveRow make={sysSave} onClose={() => setSaveSys(false)} />}
          <GraphCanvas height={phone ? 180 : 200} label={`${sysName(sel)}: central pressure`} deps={[sysPlot, who, nowMs, sysHover, light]}
            draw={(ctx, box) => drawPlume(ctx, box, { ...sysPlot, unit: 'hPa' }, palette(light, t.accent), { who, cursor: sysHover, nowMs })}
            onHover={setSysHover} onPick={(i) => goTo(tracks.steps[sysPlot.ks[i]])} />
          <div className="ens-read">{sysRead(sysHover ?? (() => { const k = sysPlot.ks.indexOf(tk); return k < 0 ? null : k; })())}</div>
          <div className="ens-legend">
            <span><i className="ensx-key" style={{ background: t.accent, height: 3 }} />Middle track</span>
            {sysPlot.control && <span><i className="ensx-key is-dash" />Control run</span>}
            <span><i className="ensx-key" style={{ background: 'hsla(200,70%,55%,0.7)', height: 1 }} />Each member</span>
          </div>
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
        <div className="ensx-head"><h3>Lows and Highs</h3>
          {!showLH && <button type="button" className="ensx-btn" onClick={() => setShowLH(true)}>Show on the map</button>}</div>
        {!tracks ? <p className="ensx-wait"><Loader2 size={13} className="animate-spin" />Loading the tracks…</p>
          : tracks.error ? <p className="ensx-wait">{tracks.error}</p>
            : !systems ? <p className="ensx-wait">{tracks.tracking ? 'Working out the tracks from every member’s pressure: a minute or two the first time a run is opened.' : `This run’s pressure is still being fetched: ${tracks.done || 0} of ${tracks.total || steps.length} times ready.`}</p>
              : (
                <>
                  <p>{`${systems.length} found in this run. Pick one for every member’s track of it. Faded ones are not there at the time on show.`}</p>
                  <div className="ens-list">
                    {systems.map((s) => (
                      <button key={s.id} type="button" className={`ens-sys${s.id === selId ? ' is-on' : ''}${onNow(s) ? '' : ' is-off'}`} aria-pressed={s.id === selId} onClick={() => pickSystem(s)}>
                        <i className={`ens-lh is-${s.kind}`}>{s.kind}</i>
                        <span><b>{sysName(s)}</b><span>{sysLine(s)}</span></span>
                        <em>{`${s.n} of ${tracks.members + (tracks.control ? 1 : 0)}`}</em>
                      </button>
                    ))}
                  </div>
                </>
              )}
      </div>
    </>
  );
  const graphsPanel = (on) => (
    <Graphs t={t} phone={phone} E={E} list={list} units={units} run={run} steps={steps} nowMs={nowMs} who={who} pin={pin} setPin={setPin}
      shown={shown.filter((f) => fields.includes(f)).length ? shown : fields.slice(0, 2)} setShown={setShown} setts={setts} setSetts={setSetts} onTime={goTo} active={on} />
  );
  const patternsPanel = (on) => <Patterns t={t} phone={phone} list={list} lines={statics?.lines} nowMs={nowMs} onDay={goToDay} active={on} />;

  /* ── the map's words: what is on it, a key, and what is still coming ── */
  const tagText = sel ? `${sysName(sel)}: ${onNow(sel) ? `${nowCells ? nowCells.filter((c) => c.p != null).length : 0} of ${total} have it now` : `not there at this time (it lasts ${day(runMs + tracks.steps[sel.first] * HOUR)} to ${day(runMs + tracks.steps[sel.last] * HOUR)})`}`
    : showSpag ? `Each line: where one member has ${level} ${unit}` : showLH && systems ? 'Press an L or H for every member’s track of it' : 'Press the map for a place’s graphs';
  const timeLabel = (
    <span className="mdt-time">
      <b><i>{day(nowMs)}</i>{` · ${dateTimeWords(nowMs, 'en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })}`}</b>
      <span>{`T+${step} · ${ENS_INFO[E.id].short} ${runHourZ(run.run)}`}</span>
    </span>
  );
  const playBtn = (
    <button type="button" className="mdt-play" onClick={() => setPlaying((p) => !p)} title={playing ? 'Pause' : 'Play'} aria-label={playing ? 'Pause' : 'Play'} style={phone ? { width: 48, height: 48 } : undefined}>
      {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />}
    </button>
  );
  const slider = <Timeline times={times} idx={Math.min(idx, times.length - 1)} onPick={(i) => { setPlaying(false); setIdx(i); }} loaded={() => true} label={when} />;
  const mapBits = (
    <>
      <canvas ref={canvasRef} className={dragging ? 'is-drag' : ''} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      <div className="ensx-tag" style={phone ? { top: top + 4, right: 76 } : null}>
        <b>{`${whoName(who)} · ${F.name}`}</b>
        <small>{tagText}</small>
      </div>
      {(wait || noControl) && (
        <div className="ensx-wait-map" style={phone ? { top: top + 64 } : null}>
          {!(wait?.stuck) && <Loader2 size={13} className="animate-spin" />}
          {noControl ? (esNow.controlComing ? 'The server is fetching the control run' : 'The control run is not held for this time') : wait.text}
        </div>
      )}
      {ramp && esNow && !noControl && (
        <div className="ensx-mkey" style={phone ? { bottom: 'calc(var(--app-tabbar-space, 0px) + 128px)' } : null}>
          <b>{`${F.short || F.name} (${unit})`}</b><i style={{ background: ramp }} /><div><span>{keyTicks[0]}</span><span>{keyTicks[Math.floor(keyTicks.length / 2)]}</span><span>{keyTicks[keyTicks.length - 1]}</span></div>
        </div>
      )}
    </>
  );

  /* ── a phone: the map edge to edge, tools down the right, the time at the foot, panels from the bottom ── */
  if (phone) {
    const tool = (icon, label, key, short) => (
      <button key={key} type="button" onClick={() => setSheet((o) => (o === key ? null : key))} aria-pressed={sheet === key} aria-label={label} title={label} className={`md-ptool${sheet === key ? ' is-on' : ''}`}>{icon}<span className="md-ptool-name">{short || label}</span></button>
    );
    const sheets = {
      choose: ['Ensemble, run and layer', (
        chooser
      ), true],
      map: ['Map', mapSettings, false],
      graphs: ['Graphs', <div className="ensx-stack">{graphsPanel(sheet === 'graphs')}</div>, true],
      patterns: ['Weather patterns', <div className="ensx-stack">{patternsPanel(sheet === 'patterns')}</div>, true],
      lows: ['Lows and Highs', <div className="ensx-stack">{lowsPanel}</div>, true],
      save: ['Download', (
        <div className="ensx-stack">
          <p className="ensx-fine" style={{ marginTop: 0 }}>The map as it is now, with the logo, the time and the key. An animation runs from the time on show (up to 40 times). Each graph has its own download button.</p>
          <SaveRow make={mapSave} />
        </div>
      ), false],
      info: ['About ensembles', infoCard, true],
    };
    const open = sheet && sheets[sheet];
    return (
      <div ref={rootRef} className="ensx is-phone" style={shell}>
        {head(phoneChip)}
        <div className="ensx-map" ref={boxRef}>{mapBits}</div>
        <div className="md-ptools" style={{ ...t.capsule, position: 'absolute', right: 8, top, zIndex: 3 }}>
          {tool(<Layers size={20} />, 'Map', 'map')}
          {tool(<LineChart size={20} />, 'Graphs', 'graphs')}
          {tool(<BarChart3 size={20} />, 'Weather patterns', 'patterns', 'Patterns')}
          {tool(<Wind size={20} />, 'Lows and Highs', 'lows', 'Tracks')}
          {tool(<Download size={20} />, 'Download', 'save')}
          {tool(<Info size={20} />, 'About ensembles', 'info', 'About')}
        </div>
        <div className="md-phone-bar md-dock" style={{ ...t.glass, position: 'absolute', left: 8, right: 8, bottom: 'calc(var(--app-tabbar-space, 0px) + 8px)', borderRadius: 22, padding: '6px 8px 4px 6px', display: 'grid', gap: 0, zIndex: 3 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {playBtn}
            <div className="md-dock-time" style={{ flex: 1, minWidth: 0 }}>{timeLabel}</div>
            <button type="button" className="ensx-ib is-round" aria-label="Previous time" title="Previous time" onClick={() => { setPlaying(false); setIdx((i) => Math.max(0, i - 1)); }}><ChevronLeft size={24} /></button>
            <button type="button" className="ensx-ib is-round" aria-label="Next time" title="Next time" onClick={() => { setPlaying(false); setIdx((i) => Math.min(times.length - 1, i + 1)); }}><ChevronRight size={24} /></button>
          </div>
          <div style={{ display: 'flex', minWidth: 0, padding: '0 2px' }}>{slider}</div>
        </div>
        {open && <Sheet t={t} host={host} title={open[0]} tall={open[2]} onClose={() => setSheet(null)}>{open[1]}</Sheet>}
      </div>
    );
  }

  /* ── a computer: the choices in the top bar, the map beside a panel, the time along the foot ── */
  const ib = (title, onClick, icon) => <button type="button" className="ensx-ib" title={title} aria-label={title} onClick={onClick}>{icon}</button>;
  return (
    <div ref={rootRef} className={`ensx${t.flat ? ' is-flat' : ''}`} style={shell}>
      {head(narrow ? phoneChip : topFields)}
      {!headSlot && <div className="ensx-bar" style={{ ...t.strip }}>{narrow ? phoneChip : topFields}</div>}
      <div className="ensx-map" ref={boxRef}>
        {mapBits}
        <div className="ensx-zoom" style={{ ...t.strip }}>
          {ib('Zoom in', () => zoomBy(1.4), <ZoomIn size={15} />)}
          {ib('Zoom out', () => zoomBy(1 / 1.4), <ZoomOut size={15} />)}
          {ib('North Atlantic and Europe', resetView, <Maximize size={14} />)}
        </div>
        {pop === 'choose' && (
          <div className="ensx-pop" style={{ ...t.glass, background: t.solid, top: 10, left: 10, width: 380 }}>
            <div className="ensx-head"><h3>Ensemble, run and layer</h3><button type="button" className="ensx-icon" aria-label="Close" onClick={() => setPop(null)}><X size={15} /></button></div>
            {chooser}
          </div>
        )}
        {pop === 'map' && (
          <div className="ensx-pop" style={{ ...t.glass, background: t.solid, bottom: 10, right: 54 }}>
            <div className="ensx-head"><h3>Map</h3><button type="button" className="ensx-icon" aria-label="Close" onClick={() => setPop(null)}><X size={15} /></button></div>
            {mapSettings}
          </div>
        )}
        {pop === 'save' && (
          <div className="ensx-pop" style={{ ...t.glass, background: t.solid, bottom: 10, right: 54 }}>
            <div className="ensx-head"><h3>Download the map</h3><button type="button" className="ensx-icon" aria-label="Close" onClick={() => setPop(null)}><X size={15} /></button></div>
            <p className="ensx-fine" style={{ marginTop: 0 }}>The map as it is now, with the logo, the time and the key. An animation runs from the time on show (up to 40 times). Each graph in the panel has its own download button.</p>
            <SaveRow make={mapSave} />
          </div>
        )}
      </div>
      <div className="ensx-side" style={{ ...t.strip }}>
        <div className="ensx-side-head">
          <div className="ensx-seg is-panel" role="tablist" aria-label="Panel">
            {PANELS.map(([k, l, Icon]) => (
              <button key={k} type="button" role="tab" aria-selected={panel === k} className={panel === k ? 'is-on' : ''} onClick={() => setPanel(k)}><Icon size={14} />{l}</button>
            ))}
          </div>
          <button type="button" className={`ensx-icon${info ? ' is-on' : ''}`} aria-pressed={info} aria-label="What an ensemble is" title="What an ensemble is" onClick={() => setInfo((o) => !o)}><Info size={16} /></button>
        </div>
        <div className="ensx-side-body">
          {info && infoCard}
          {panel === 'graphs' && graphsPanel(active)}
          {panel === 'patterns' && patternsPanel(active)}
          {panel === 'lows' && lowsPanel}
        </div>
      </div>
      <div className="ensx-foot" style={{ ...t.strip }}>
        {ib('Back a day', () => stepDay(-1), <ChevronsLeft size={16} />)}
        {ib('Previous time', () => { setPlaying(false); setIdx((i) => Math.max(0, i - 1)); }, <ChevronLeft size={16} />)}
        {playBtn}
        {ib('Next time', () => { setPlaying(false); setIdx((i) => Math.min(times.length - 1, i + 1)); }, <ChevronRight size={16} />)}
        {ib('On a day', () => stepDay(1), <ChevronsRight size={16} />)}
        <div style={{ flex: 1, minWidth: 160, display: 'flex', padding: '0 8px' }}>{slider}</div>
        {timeLabel}
        <button type="button" className="md-act" aria-pressed={pop === 'map'} title="Over the map: Lows and Highs, spaghetti" onClick={() => setPop((o) => (o === 'map' ? null : 'map'))}>
          <Layers size={16} />Map
        </button>
        <button type="button" className="md-act" aria-pressed={pop === 'save'} title="Download the map: a picture (PNG), a GIF or a video" onClick={() => setPop((o) => (o === 'save' ? null : 'save'))}>
          <Download size={16} />Download
        </button>
      </div>
    </div>
  );
}
