/* Imports a TCM NOVA run into the thunderstorm graphic (the newest Main Run, or any Main Run or
   Hyper-Short run of the last 48 hours; on a map of Europe, Europe's runs): its risk as editable areas, level for level (TSTM to HIGH;
   or its chance of lightning, cut at the graphic's own percentages), optionally its severe
   probability as Severe areas, its 3-hourly frames as the timeline, and its hazard probabilities as
   the Hazards card's percentages.

   Each is over a London day, the timeline's window or any dates and times: at any time of it
   (lib/novaOutlook.js spanField) or the average of its maps, inside the map view, and the areas come
   Detailed (NOVA's own look), Smooth or Broad (fewer, rounder areas, the way an outlook is drawn by hand).

   "Split by time" matches the areas with the run's 3-hourly frames (lib/areaEvents): each gets
   its first and last hours, an area two separate spells share is cut in two, and the graphic
   orders them first, second… with outlines from white to grey.

   On a map of Europe the areas are found over the whole of it first, and "Fit the map to the event" then
   frames the part the most dangerous of them is in: the areas, the timeline and the hazards are that part's. */
import React, { useEffect, useState } from 'react';
import { DownloadCloud, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { NOVA_LEVELS, novaRecentRuns, novaRun, runName, novaField, riskField, boxMask, contourLevels, levelOver, peak, framesIn, spanField, timingFrames, SHAPES } from '@/lib/novaOutlook';
import { meansDay } from '@/lib/novaChance';
import { buildCells, shiftTimeline, parseLocal, toLocalInput, hourKey, marksFromStamps, periodTimeline, periodDays } from '@/components/studio/studioTimeline';
import { Btn, Seg, Field } from '@/components/studio/StudioUI';
import { MAP_BBOX, latLonToBox } from '@/components/studio/studioGeo';

const dayDiff = (a, b) => Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 864e5);
const dayName = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const padBox = (b) => (b ? { lonMin: b.lonMin - 0.5, lonMax: b.lonMax + 0.5, latMin: b.latMin - 0.35, latMax: b.latMax + 0.35 } : null);
/* a part of Europe as it is seen, and with the room round it an area may run on into: under the cards and past the graphic's edges */
const frameBox = ([w, s, e, n], x = 0, y = 0) => ({ lonMin: w - x * (e - w), lonMax: e + x * (e - w), latMin: Math.max(-80, s - y * (n - s)), latMax: Math.min(80, n + y * (n - s)) });
const dayBounds = (d) => { const a = new Date(`${d}T00:00:00`), b = new Date(a); b.setDate(b.getDate() + 1); return [a.getTime(), b.getTime()]; };
/* the days a run covers: its day maps (Main Run), else the days of its frames (Hyper-Short) */
const runDays = (m) => (m.days?.length ? m.days
  : [...new Set((m.frames || []).filter((f) => f.valid).map((f) => new Date(f.valid).toLocaleDateString('en-CA')))].map((date) => ({ date })));
const runKey = (r) => `${r.product}|${r.run_id}`;

/* the choices that are a matter of taste are remembered */
const PREF_KEY = 'mwuk_studio_import';
const readPrefs = () => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); } catch { return {}; } };

/** `levels`: the graphic's base ladder, lowest first, each with its `short` code (TSTM … HIGH, as
    NOVA's levels have them) and `keyMin` (its key's lower bound, 0..1). `hazardFields`: { hazardId: NOVA field }.
    `europe`: on a map of Europe, { box (what is seen of it), fit(shapes) -> a promise of the frame of the event they make }. */
export default function NovaImportPanel({ view, europe = null, timeline, validDate, levels, hazardFields, onImport }) {
  const [runs, setRuns] = useState(null);       // the last 48 hours' runs, newest first
  const [pick, setPick] = useState(null);       // the run chosen ('main|main-20261023T1400Z')
  const [m, setM] = useState(null);             // its manifest
  const [err, setErr] = useState(null);
  const [span, setSpan] = useState('day0');
  const [custom, setCustom] = useState(() => ({ from: timeline.from, to: timeline.to }));
  const [prefs, setPrefs] = useState(() => ({ by: 'risk', stat: 'peak', shape: 'smooth', timed: true, fit: true, ...readPrefs() }));
  const [want, setWant] = useState({ areas: true, severe: false, timeline: true, hazards: true });
  const [busy, setBusy] = useState(false);
  const pref = (k) => (v) => setPrefs((p) => { const n = { ...p, [k]: v }; try { localStorage.setItem(PREF_KEY, JSON.stringify({ ...readPrefs(), ...n })); } catch { /* storage blocked */ } return n; });

  /* the runs to choose from; the newest Main Run first in mind */
  useEffect(() => {
    let live = true;
    novaRecentRuns(48, europe ? ['europe'] : undefined).then((rs) => {
      if (!live) return;
      if (!rs.length) { setErr('No TCM NOVA run in the last 48 hours.'); return; }
      setRuns(rs);
      setPick(runKey(rs.find((r) => r.product === 'main') || rs[0]));
    }).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- the graphic gives each map its own panel
  useEffect(() => {
    if (!pick) return undefined;
    let live = true;
    const [product, id] = pick.split('|');
    setM(null);
    novaRun(product, id).then((x) => live && setM(x)).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [pick]);
  /* open on the outlook day when the run has it */
  useEffect(() => {
    if (!m) return;
    const i = runDays(m).findIndex((d) => d.date === validDate);
    setSpan(i >= 0 ? `day${i}` : 'window');
  }, [m]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <p className="sg-note" style={{ color: 'var(--sg-amber)' }}>{err}</p>;
  const runPicker = runs && (
    <Field label="Run">
      <select className="sg-input" value={pick || ''} onChange={(e) => setPick(e.target.value)}>
        {runs.map((r) => <option key={runKey(r)} value={runKey(r)}>{runName(r)} · {r.horizon_h} h</option>)}
      </select>
    </Field>
  );
  if (!m) return <div className="sg-panel">{runPicker}<p className="sg-note"><Loader2 className="sg-spin" style={{ width: 12, height: 12, verticalAlign: -2 }} /> Loading the TCM NOVA run…</p></div>;

  const days = runDays(m).slice(0, 4);
  const day = span.startsWith('day') ? days[Number(span.slice(3))]?.date : null;
  /* by NOVA's risk levels, or by its chance of lightning at the key's percentages */
  const byRisk = prefs.by !== 'key', source = byRisk ? 'risk' : 'p_thunder';
  const thr = levels.map((l) => ({ id: l.id, min: byRisk ? NOVA_LEVELS.find((n) => n.id === l.short)?.min ?? Infinity : l.keyMin }));
  const init = new Date(m.init_utc);
  const toggle = (k) => setWant((w) => ({ ...w, [k]: !w[k] }));
  const statWord = prefs.stat === 'mean' ? 'average' : 'chance', any = meansDay(m) ? 'At any time' : 'Highest';

  const run = async (mode) => {
    setBusy(true);
    try {
      /* the view, or the whole map: nothing beyond its edges, where it would land under the cards. `seen`: the ground the chances
         and the timeline are of; on a map of Europe the areas may run on past it */
      let mask = null, seen = null;
      const look = (frame) => { seen = boxMask(m.grid, frameBox(frame)); mask = boxMask(m.grid, frameBox(frame, 0.6, 0.4)); };
      if (europe) look([europe.box.lonMin, europe.box.latMin, europe.box.lonMax, europe.box.latMax]);
      else seen = mask = boxMask(m.grid, view && !view.whole ? padBox(view.box) : MAP_BBOX);
      /* the span the areas and hazards are taken over */
      let from, to;
      if (day) [from, to] = dayBounds(day);
      else if (span === 'custom') { from = parseLocal(custom.from)?.getTime(); to = parseLocal(custom.to)?.getTime(); }
      if (span !== 'window' && !(from < to)) throw new Error('The end has to be after the start.');
      /* the window the timeline will have: chosen dates and times become the timeline itself (in
         steps that keep it readable) and the outlook's day or days; a day moves the window to it */
      let tl = day && day !== validDate ? shiftTimeline(timeline, dayDiff(validDate, day)) : timeline;
      const out = { mode, day, ...(want.areas ? { words: byRisk } : {}) };
      if (span === 'custom') {
        tl = periodTimeline(timeline, custom.from, custom.to);
        [out.day, out.day2] = periodDays(from, to);
        out.timeline = tl;   // the window, even when its marks are not imported
      }
      const cells = buildCells(tl);
      if (span === 'window') { from = cells[0]?.ms; to = cells[cells.length - 1]?.end; }
      if (!(from < to)) throw new Error('The end has to be after the start.');
      const spanFrames = framesIn(m, from, to);
      if (span === 'custom' && !spanFrames.length) throw new Error('Those dates and times are outside this NOVA run.');
      const fieldOver = (name) => spanField(m, day ? { day, own: true } : { from, to }, name, prefs.stat);        // the hours still to come

      if (want.areas || want.severe) {
        const p = await fieldOver('p_thunder');
        if (!p) throw new Error('Those dates are outside this NOVA run.');
        const shown = byRisk ? await fieldOver('risk') : p;
        if (europe && prefs.fit) {
          const all = contourLevels(shown, m.grid, thr, null, prefs.shape).flatMap((l) => l.areas.map((a) => ({ riskLevel: l.id, points: a.ring.map(([lat, lon]) => latLonToBox(lat, lon)) })));
          out.frame = await europe.fit(all);
          if (out.frame) look(out.frame);
        }
        out.peak = peak(p, seen);
        /* each level's areas in time order, so the first in the day is the first on the graphic */
        const asAreas = (levels) => levels.flatMap((l) => l.areas
          .map((a) => ({ riskLevel: l.id, ring: a.ring, ...(a.from != null ? { from: hourKey(a.from), to: hourKey(a.to), t: a.from } : {}) }))
          .sort((a, b) => (a.t ?? 0) - (b.t ?? 0)))
          .map(({ t, ...a }) => a);
        const timing = async (name, whole) => (prefs.timed ? timingFrames(m, spanFrames, name, mask, prefs.stat === 'mean' ? null : whole) : null);
        if (want.areas) out.areas = asAreas(contourLevels(shown, m.grid, thr, mask, prefs.shape, await timing(source, shown)));
        if (want.severe) {
          const s = await fieldOver('p_severe');
          out.areas = [...(out.areas || []), ...asAreas(contourLevels(s, m.grid, [{ id: 'Severe', min: 0.15 }], mask, prefs.shape, await timing('p_severe', s)))];
        }
      }
      if (want.timeline && cells.length) {
        /* each stamp takes the frames within 90 minutes of it (NOVA is 3-hourly) */
        const winFrames = framesIn(m, cells[0].ms - 90 * 60e3, cells[cells.length - 1].ms + 90 * 60e3 + 1);
        const order = Object.fromEntries(thr.map((t, i) => [t.id, i]));
        const tops = await Promise.all(winFrames.map(async (f) => ({ t: f.t, id: levelOver(await (byRisk ? riskField(m, { lead: f.lead }) : novaField(m, { lead: f.lead }, 'p_thunder')), m.grid, thr, seen) })));
        const stampLv = cells.map((c) => tops.filter((p) => p.id && Math.abs(p.t - c.ms) <= 90 * 60e3).reduce((best, p) => (best == null || order[p.id] > order[best] ? p.id : best), null));
        out.timeline = { ...tl, v: 2, risk: marksFromStamps(cells, stampLv, order) };
      }
      if (want.hazards && (day || spanFrames.length)) {
        const entries = await Promise.all(Object.entries(hazardFields).map(async ([id, f]) => { const d = await fieldOver(f); return [id, d ? Math.round(100 * peak(d, seen)) : 0]; }));
        out.hazards = Object.fromEntries(entries);
      }
      onImport(out);
      const n = out.areas?.length || 0;
      const spells = new Set((out.areas || []).filter((a) => a.from).map((a) => `${a.from}|${a.to}`)).size;
      toast.success(`TCM NOVA imported: ${n} area${n === 1 ? '' : 's'}${spells > 1 ? ` in ${spells} spells, first to last` : ''}${out.peak != null ? `, highest ${statWord} of lightning ${Math.round(out.peak * 100)}%` : ''}${out.timeline ? ', timeline filled' : ''}${out.hazards ? ', hazard chances set' : ''}`);
    } catch (e) {
      console.error('[nova import]', e);
      toast.error(e.message || 'TCM NOVA import failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sg-panel">
      {runPicker}
      <span className="sg-note">
        <b>{runName(m)}</b> · {m.horizon_h} h{m.product === 'hyper' ? (m.step_min === 15 ? ', every 15 min at first, hourly later' : `, every ${m.step_min || 30} min`) : ', 3-hourly'}
        {m.calibration && /uncal/i.test(m.calibration) ? ' · uncalibrated' : ''}
      </span>
      <div>
        <span className="sg-label">Over</span>
        <Seg value={span} onChange={setSpan} color="#818cf8" options={[
          ...days.map((d, i) => [`day${i}`, `${dayName(d.date)}${d.stats?.p_thunder ? ` · ${Math.round(d.stats.p_thunder.max * 100)}%` : ''}`]),
          ['window', 'Timeline window'], ['custom', 'Dates & times…'],
        ]} />
      </div>
      {span === 'custom' && (
        <div className="sg-grid2">
          <Field label="From"><input type="datetime-local" className="sg-input" value={custom.from} max={custom.to} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} /></Field>
          <Field label="To"><input type="datetime-local" className="sg-input" value={custom.to} min={custom.from} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} /></Field>
        </div>
      )}
      {span === 'custom' && <p className="sg-note">This run goes from {toLocalInput(init).replace('T', ' ')} for {m.horizon_h} hours, in steps of {m.product === 'hyper' ? (m.step_min === 15 ? '15 minutes at first and an hour later' : `${m.step_min || 30} minutes`) : '3 hours'}.</p>}
      <div className="sg-row">
        <div>
          <span className="sg-label">Value</span>
          <Seg value={prefs.stat} onChange={pref('stat')} color="#818cf8" options={[['peak', any], ['mean', 'Average']]} />
        </div>
        <div>
          <span className="sg-label">Shapes</span>
          <Seg value={prefs.shape} onChange={pref('shape')} color="#818cf8" options={Object.entries(SHAPES).map(([k, v]) => [k, v.label])} />
        </div>
      </div>
      <div>
        <span className="sg-label">Levels</span>
        <Seg value={byRisk ? 'risk' : 'key'} onChange={pref('by')} color="#818cf8" options={[['risk', 'NOVA’s risk levels'], ['key', 'Chance of lightning, by the key’s %']]} />
      </div>
      <div className="sg-row">
        <Btn sm on={want.areas} color="#818cf8" onClick={() => toggle('areas')}>Risk areas</Btn>
        <Btn sm on={want.severe} color="#818cf8" onClick={() => toggle('severe')}>Severe ≥15%</Btn>
        <Btn sm on={want.timeline} color="#818cf8" onClick={() => toggle('timeline')}>Timeline</Btn>
        <Btn sm on={want.hazards} color="#818cf8" onClick={() => toggle('hazards')}>Hazard chances</Btn>
        <Btn sm on={prefs.timed} color="#818cf8" onClick={() => pref('timed')(!prefs.timed)} title="Give each area its hours from NOVA's 3-hourly frames, and split areas two spells share">Split by time</Btn>
        {europe && <Btn sm on={prefs.fit} color="#818cf8" onClick={() => pref('fit')(!prefs.fit)} title="Show only the part of Europe the most dangerous areas are in">Fit the map to the event</Btn>}
      </div>
      <div className="sg-row">
        <Btn primary color="#6366f1" icon={busy ? Loader2 : DownloadCloud} disabled={busy} onClick={() => run('replace')}>{busy ? 'Importing…' : 'Import, replacing areas'}</Btn>
        <Btn disabled={busy} onClick={() => run('append')}>Add to areas</Btn>
      </div>
      <p className="sg-note">
        {europe ? (prefs.fit ? 'The map goes to the part of Europe the event is in, and the timeline and the chances are that part’s. ' : 'Inside the part of Europe on the graphic only. ') : view && !view.whole ? `Inside the ${view.label} view only. ` : ''}
        {byRisk ? 'NOVA’s risk levels: TSTM from a 3% chance of lightning, MRGL from 40% (or 5% of a severe storm), SLGT from 80% (or 15%); ENH, MDT and HIGH only for severe storms, from 30, 45 and 60%. '
          : 'By the key’s percentages: the chance of lightning within 25 miles, so a showery day with no severe storms can reach HIGH. '}
        {prefs.stat === 'mean' ? 'Average: the mean of the 3-hourly frames at each place, so it shows how long a risk lasts. ' : meansDay(m) ? 'At any time: the chance that it happens at some point in those hours. ' : 'Highest: the highest chance of any of the maps in those hours. '}
        {prefs.shape === 'detailed' ? 'Detailed keeps NOVA\'s own outlines.' : prefs.shape === 'smooth' ? 'Smooth gives fewer, rounder areas.' : 'Broad gives a few big, simple areas, the way an outlook is drawn by hand.'}
        {prefs.timed ? ' Split by time gives each area its own hours (first, second…) and outlines them white to grey, cutting an area that two spells share.' : ''}
        {' '}The timeline always takes each hour's highest chance. Areas stay editable.
        {day ? ' Picking a day moves the outlook day (and the timeline) to it.' : ''}
        {span === 'custom' ? ' The dates and times become the timeline on the graphic, and its outlook day or days.' : ''}
      </p>
    </div>
  );
}
