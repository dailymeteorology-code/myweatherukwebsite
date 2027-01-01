/* "From the models" for the snow and wind graphics: risk areas built from the model fields the
   Model Data page already has (lib/modelGuide), contoured at the graphic's own key and dropped in
   as editable areas.

   What each graphic takes is set in lib/graphicVariants (`guide`):
   - Snow chance / Snow risk: the chance, across 100 ECMWF ENS and AIFS ENS members, of 24 hours'
     snowfall reaching 1 cm (chance) or 5 cm (risk) within about 15 miles.
   - Snow accumulation: several models combined (ICON, ECMWF and GFS unless others are picked; their main runs, or their ensembles
     as well: lib/snowModels), or the snowfall over the span of the ensemble median or the UKV 2 km.
   - Wind: gusts, the UKV 2 km hourly maximum or the ECMWF ENS median.
   On a map of Europe DWD's ICON-EU (7 km) is used where the UK's has the UKV; the areas are found over the whole of it first,
   and "Fit the map to the event" then frames the part the most of the highest levels is in: the areas and the timeline are that part's.
   Over a day or any period of time, as the peak or the average, in Detailed, Smooth or Broad
   shapes (the same choices as the TCM NOVA import, and remembered with them). With the UKV, the
   period is picked from the hours its runs on the server cover. The day or period becomes the
   graphic's timeline window and its outlook day or days, and each stamp is marked by itself (31 Dec
   2026): for gusts with the level of the strongest gust near it, for snow with what has settled by
   then where snow is falling (lib/snowBlend), never higher than the areas.

   "Split by time" (lib/areaEvents) gives each area its first and last hours, cuts an area two
   separate spells share, and the graphic orders them first, second… with outlines from white to
   grey: gusts from the same frames they are built from (UKV hourly, or the ensemble's 6-hourly
   medians), snow from when the UKV has it falling (0.1 mm an hour or more) inside its range. */
import React, { useEffect, useMemo, useState } from 'react';
import { DownloadCloud, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Btn, Seg, Field } from '@/components/studio/StudioUI';
import { MAP_BBOX, latLonToBox } from '@/components/studio/studioGeo';
import { parseLocal, hourKey, toLocalInput, buildCells, stepHours, cellLevels, marksFromStamps, periodTimeline, periodDays } from '@/components/studio/studioTimeline';
import { EUROPE_WIDE, SHAPES } from '@/lib/novaOutlook';
import {
  ensChance, ensMedian, detAccum, detStat, maxWithin, contourField, boxMaskOf, peakOf, dayBounds, nearestSynoptic, detTiming, ensTiming,
  detCoverage, FINE,
} from '@/lib/modelGuide';
import { coarsenMax } from '@/lib/areaEvents';
import { SNOW_FIRST, SNOW_MODELS, runWords, runsOfModels } from '@/lib/snowBlend';
import { snowAtStamps, snowFromModels, snowRuns } from '@/lib/snowModels';

const HOUR = 3600e3, SIX_H = 6 * HOUR;
/* the model of each map that goes by the hour, and what it calls the snow that fell, the gusts, and the snow falling */
const DET = {
  ukv: { id: 'ukv', name: 'the UKV', fell: 'snow_acc', gust: 'gust_max', falling: 'snow_1h' },
  icon_europe: { id: 'icon_europe', name: 'ICON-EU', fell: 'snow_acc', gust: 'gust10', falling: 'snow_rate' },
};
/* the ground the event is looked for on: the ensembles' own map goes from Canada to the Urals */
const ALL_EUROPE = { lonMin: -26, lonMax: 48, latMin: 32, latMax: 72.5 };
const hourLabel = (ms) => new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '');
const padBox = (b) => (b ? { lonMin: b.lonMin - 0.5, lonMax: b.lonMax + 0.5, latMin: b.latMin - 0.35, latMax: b.latMax + 0.35 } : null);
/* a part of Europe as it is seen, and with the room round it an area may run on into: under the cards and past the graphic's edges */
const frameBox = ([w, s, e, n], x = 0, y = 0) => ({ lonMin: w - x * (e - w), lonMax: e + x * (e - w), latMin: Math.max(-80, s - y * (n - s)), latMax: Math.min(80, n + y * (n - s)) });
const dayLabel = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
/* the 6-hourly synoptic times inside (from, to], at least the one nearest the end */
const synopticIn = (from, to) => {
  const out = [];
  for (let t = Math.ceil((from + 1) / SIX_H) * SIX_H; t <= to; t += SIX_H) out.push(t);
  return out.length ? out : [nearestSynoptic(to)];
};
/* "Fri 1 Jan, 00:00 to Sat 2 Jan, 00:00" and what each model of a combined snow forecast brought, in words */
const brought = (m) => [m.main && `main run ${runWords(m.main)}`, m.ens && `${m.members} ensemble forecasts ${runWords(m.ens)}`].filter(Boolean).join(' and ');
const PREF_KEY = 'mwuk_studio_import';
const readPrefs = () => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); } catch { return {}; } };

/** The hours a model's runs on the server cover (hourly, from the newest run's start to the furthest
    step any run has), loaded while `on`: { cover, hours, model }. */
export function useModelHours(on, model = 'ukv') {
  const [cover, setCover] = useState(null);
  useEffect(() => {
    setCover(null);
    if (!on) return undefined;
    let live = true;
    detCoverage(model).then((c) => live && setCover(c)).catch(() => live && setCover(null));
    return () => { live = false; };
  }, [on, model]);
  const hours = useMemo(() => {
    if (!cover) return [];
    const out = [];
    for (let t = Math.ceil(cover.start / HOUR) * HOUR; t <= cover.end; t += HOUR) out.push(t);
    return out;
  }, [cover]);
  return { cover, hours, model };
}

/** A period of a model's hours ({ from, to } as 'YYYY-MM-DDTHH:mm'), at least three hours long, with
    quick choices. A value outside what the model covers starts as its next 24 hours. */
export function ModelPeriod({ cover, hours, model = 'ukv', value, onChange, color = '#38bdf8' }) {
  const last = hours[hours.length - 1], { name } = DET[model];
  /* from the next whole hour (or the model's first) for `h` hours, or the whole run */
  const setPeriod = (h) => {
    if (!hours.length) return;
    const a = Math.max(hours[0], Math.ceil(Date.now() / HOUR) * HOUR), b = h ? Math.min(last, a + h * HOUR) : last;
    onChange({ from: toLocalInput(new Date(a)), to: toLocalInput(new Date(b)) });
  };
  useEffect(() => {
    if (!hours.length) return;
    const a = parseLocal(value?.from)?.getTime(), b = parseLocal(value?.to)?.getTime();
    if (!(a >= hours[0] && b <= last && a < b)) setPeriod(24);
  }, [hours]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!hours.length) return <p className="sg-note"><Loader2 className="sg-spin" style={{ width: 12, height: 12, verticalAlign: -2 }} /> Finding the hours {name} covers…</p>;
  const opt = (t) => { const v = toLocalInput(new Date(t)); return <option key={t} value={v}>{hourLabel(t)}</option>; };
  return (
    <>
      <div className="sg-grid2">
        <Field label="From">
          <select className="sg-input" value={value?.from || ''} onChange={(e) => {
            const f = e.target.value, a = parseLocal(f).getTime();
            /* an end now under three hours after the start moves on to a day after it */
            onChange({ from: f, to: (parseLocal(value?.to)?.getTime() ?? 0) >= a + 3 * HOUR ? value.to : toLocalInput(new Date(Math.min(last, a + 24 * HOUR))) });
          }}>{hours.slice(0, -3).map(opt)}</select>
        </Field>
        <Field label="To">
          <select className="sg-input" value={value?.to || ''} onChange={(e) => onChange({ ...value, to: e.target.value })}>
            {hours.filter((t) => t >= (parseLocal(value?.from)?.getTime() ?? 0) + 3 * HOUR).map(opt)}
          </select>
        </Field>
      </div>
      <div className="sg-row">
        {[['Next 12 h', 12], ['Next 24 h', 24], ['Next 48 h', 48], ['Whole run', 0]].map(([l, h]) => <Btn key={l} sm color={color} onClick={() => setPeriod(h)}>{l}</Btn>)}
      </div>
      <p className="sg-note">{name[0].toUpperCase() + name.slice(1)} here runs from {hourLabel(hours[0])} to {hourLabel(last)} (the {new Date(cover.run).toISOString().slice(11, 13)}Z run reaches furthest).</p>
    </>
  );
}

/** `guide`: the variant's recipe (lib/graphicVariants onMap); `levels`: its base ladder ({ id, short }) lowest first.
    `europe`: on a map of Europe, { box (what is seen of it), fit(shapes) -> a promise of the frame of the event they make }. */
export default function ModelGuidePanel({ guide, levels, view, europe = null, validDate, timeline, noTimeline = false, onImport }) {
  const det = europe ? DET.icon_europe : DET.ukv;
  const days = useMemo(() => {
    const out = [], d = new Date();
    for (let i = 0; i < 7; i++) { out.push(d.toLocaleDateString('en-CA')); d.setDate(d.getDate() + 1); }
    return out;
  }, []);
  const [span, setSpan] = useState(days.includes(validDate) ? validDate : days[0]);
  const [custom, setCustom] = useState(() => ({ from: timeline?.from || '', to: timeline?.to || '' }));
  const [source, setSource] = useState(guide.sources?.[0]?.[0] || 'ens');
  const [kept, setPrefs] = useState(() => ({ stat: 'peak', shape: 'smooth', timed: true, fit: true, snowModels: SNOW_FIRST, snowWith: 'both', snowHow: 'middle', ...readPrefs() }));
  const prefs = noTimeline ? { ...kept, timed: false } : kept;       // without a timeline an area's hours show nowhere
  const [marks, setMarks] = useState(!noTimeline);       // the timeline's stamps marked from the same models
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const [combined, setCombined] = useState(null);   // what the models of the last combined snow forecast brought
  const pref = (k) => (v) => setPrefs((p) => { const n = { ...p, [k]: v }; try { localStorage.setItem(PREF_KEY, JSON.stringify({ ...readPrefs(), ...n })); } catch { /* storage blocked */ } return n; });
  const isDay = span !== 'custom';
  const hasStat = guide.kind !== 'amount';
  const usesDet = source === det.id && guide.kind !== 'chance';
  /* several models' snow combined: the ones on this map, and those picked (never none) */
  const blends = source === 'blend' && guide.kind === 'amount';
  const offered = SNOW_MODELS.filter((m) => !(europe && m.uk)), picked = offered.filter((m) => prefs.snowModels.includes(m.id));
  const pickModel = (id) => { const on = prefs.snowModels.includes(id); if (!on || picked.length > 1) pref('snowModels')(on ? prefs.snowModels.filter((x) => x !== id) : [...prefs.snowModels, id]); };

  /* the run of each of them that is the newest for the time picked, looked at again every minute */
  const [runs, setRuns] = useState(null), ids = picked.map((m) => m.id).join();
  useEffect(() => {
    setRuns(null);
    if (!blends) return undefined;
    const [from, to] = isDay ? dayBounds(span) : [parseLocal(custom.from)?.getTime(), parseLocal(custom.to)?.getTime()];
    if (!(from < to)) return undefined;
    let live = true;
    const look = () => snowRuns({ ids: ids.split(','), ensembles: prefs.snowWith === 'both', from, to, europe: !!europe }).then((r) => live && setRuns(r)).catch(() => {});
    look();
    const t = setInterval(look, 60e3);
    return () => { live = false; clearInterval(t); };
  }, [blends, ids, prefs.snowWith, span, custom.from, custom.to, !!europe]); // eslint-disable-line react-hooks/exhaustive-deps

  const { cover, hours } = useModelHours(usesDet, det.id);
  /* with the hourly model, only the days it reaches */
  const shownDays = usesDet && cover ? days.filter((d) => dayBounds(d)[0] < cover.end && dayBounds(d)[1] > cover.start) : days;
  useEffect(() => { if (span !== 'custom' && !shownDays.includes(span)) setSpan(shownDays[0] || 'custom'); }, [shownDays.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (mode) => {
    setBusy(true);
    setStatus('Finding the model runs…');
    setCombined(null);
    try {
      let from, to;
      if (isDay) [from, to] = dayBounds(span);
      else { from = parseLocal(custom.from)?.getTime(); to = parseLocal(custom.to)?.getTime(); }
      if (!(from < to)) throw new Error('The end has to be after the start.');
      if (usesDet && !isDay && to - from < 3 * HOUR) throw new Error(`Pick at least three hours of ${det.name}.`);
      /* the view, or the whole map: nothing beyond its edges, where it would land under the cards */
      const box = view && !view.whole ? padBox(view.box) : MAP_BBOX;
      const opts = { onStatus: setStatus };
      const how = prefs.stat === 'mean' ? 'mean' : 'peak';
      const steps = [];
      /* each hour's strongest gust inside the view, read as the frames go by, for the timeline; on a map of Europe the view may only be
         found afterwards, so there the hours are kept, coarser */
      const ukMask = usesDet && !europe ? boxMaskOf({ nx: FINE.nx, ny: FINE.ny, k: 1 }, box) : null, hourly = [], EACH = 3;
      const onHour = (st) => hourly.push(europe ? { t: st.t, data: coarsenMax(st.data, st.nx, st.ny, EACH) } : { t: st.t, v: peakOf(st, ukMask) });
      let field;
      if (guide.kind === 'chance') {
        field = await ensChance(['ecmwf_ens', 'aifs_ens'], 'snow_24h', isDay ? [nearestSynoptic(to)] : synopticIn(from, to), guide.threshold, how, opts);
        if (field) field = maxWithin(field, 1);
      } else if (blends) {
        field = await snowFromModels({
          ids: picked.length ? picked.map((m) => m.id) : SNOW_FIRST, ensembles: prefs.snowWith === 'both', how: prefs.snowHow, from, to,
          box: europe ? ALL_EUROPE : box, europe: !!europe,
        }, opts);
        if (!field) throw new Error('None of these models reaches that time yet.');
        field.used = [`${field.models.map((m) => m.name).join(', ')} combined`];
        field.runs = runsOfModels(field.models);
      } else if (guide.kind === 'amount') {
        field = usesDet
          ? await detAccum(det.id, det.fell, from, to, opts)
          : await ensMedian('ecmwf_ens', 'snow_24h', [nearestSynoptic(to)], 'last', opts);
      } else {
        field = usesDet
          ? await detStat(det.id, det.gust, from, to, how, { ...opts, onStep: onHour })
          : await ensMedian('ecmwf_ens', 'gust', synopticIn(from, to), how, { ...opts, onStep: (st) => steps.push(st) });
      }
      if (!field) throw new Error(`No ${usesDet ? det.name.replace('the ', '') : 'ensemble'} run covers that time yet.`);
      const scale = guide.scale ?? 1;
      if (scale !== 1) field = { ...field, data: field.data.map((v) => v * scale) };
      const thr = levels.map((l, i) => ({ id: l.id, min: guide.mins[i] }));
      const out = { mode, day: isDay ? span : null, runs: field.runs || field.used || [] }, wide = europe ? EUROPE_WIDE : 1;
      /* `mask`: the ground the areas may lie on; `seen`: the ground that is on the graphic, which the highest value and the timeline are
         of (on a map of Europe the areas may run on past it) */
      let mask, seen, shown = box;
      if (europe) {
        let part = [europe.box.lonMin, europe.box.latMin, europe.box.lonMax, europe.box.latMax];
        if (prefs.fit) {
          setStatus('Finding the event…');
          const all = contourField(field, thr, boxMaskOf(field, ALL_EUROPE), prefs.shape, null, wide).flatMap((l) => l.areas.map((a) => ({ riskLevel: l.id, points: a.ring.map(([lat, lon]) => latLonToBox(lat, lon)) })));
          out.frame = await europe.fit(all);
          if (out.frame) part = out.frame;
        }
        shown = frameBox(part);
        seen = boxMaskOf(field, shown);
        mask = boxMaskOf(field, frameBox(part, 0.6, 0.4));
      } else seen = mask = boxMaskOf(field, box);
      /* when each area happens: gusts from their own frames, snow from when the hourly model has it falling */
      let timing = null;
      if (prefs.timed) {
        setStatus('Timing the areas…');
        if (guide.kind === 'gust') timing = usesDet ? await detTiming(det.id, det.gust, from, to, field, (i, min) => min / scale, opts, wide) : ensTiming(steps, field, (i, min) => min / scale, wide);
        else timing = await detTiming(det.id, det.falling, from, to, field, () => 0.1, opts, wide);
      }
      /* each level's areas in time order, so the first in the span is the first on the graphic */
      const areas = contourField(field, thr, mask, prefs.shape, timing, wide).flatMap((l) => l.areas
        .map((a) => ({ riskLevel: l.id, ring: a.ring, ...(a.from != null ? { from: hourKey(a.from), to: hourKey(a.to), t: a.from } : {}) }))
        .sort((a, b) => (a.t ?? 0) - (b.t ?? 0)))
        .map(({ t, ...a }) => a);
      const spells = new Set(areas.filter((a) => a.from).map((a) => `${a.from}|${a.to}`)).size;
      out.areas = areas;
      /* the day or period: the graphic's timeline window, its day or days, and each stamp's level */
      let marked = false;
      if (!isDay || marks) {
        const tl = isDay ? periodTimeline(timeline, toLocalInput(new Date(from)), toLocalInput(new Date(to))) : periodTimeline(timeline, custom.from, custom.to);
        [out.day, out.day2] = periodDays(from, to);
        if (marks) {
          const cells = buildCells(tl), rank = Object.fromEntries(thr.map((t, i) => [t.id, i]));
          const top = Math.max(-1, ...areas.map((a) => rank[a.riskLevel] ?? -1));
          const levelOf = (v) => { let id = null; for (const t of thr) if (v >= t.min && rank[t.id] <= top) id = t.id; return id; };
          let lv = cells.map(() => null);
          if (guide.kind === 'gust') {
            const near = usesDet && europe ? coarsenMax(Float32Array.from(seen), field.nx, field.ny, EACH) : null;
            const peaks = !usesDet ? steps.map((st) => ({ t: st.t, v: peakOf(st, seen) })) : near ? hourly.map((h) => ({ t: h.t, v: peakOf(h, near) })) : hourly;
            const tol = Math.max(stepHours(tl.gran) / 2, usesDet ? 0.5 : 3) * HOUR;
            lv = cells.map((c) => { const by = peaks.filter((p) => Math.abs(p.t - c.ms) <= tol); return by.length ? levelOf(Math.max(...by.map((p) => p.v)) * scale) : null; });
          } else if (top >= 0) {
            setStatus('Filling the timeline…');
            const day = { id: 'ecmwf_ens', v: 'snow_24h' };
            const forecasts = blends ? SNOW_MODELS.filter((m) => field.models.some((f) => f.id === m.id)).map((m) => ({ main: m.main, ens: prefs.snowWith === 'both' ? m.ens : null }))
              : usesDet ? [{ main: [{ id: det.id }] }] : guide.kind === 'chance' ? [{ ens: day }, { ens: { id: 'aifs_ens', v: 'snow_24h' } }] : [{ ens: day }];
            /* the ensemble's amount is of the 24 hours at the end */
            const since = guide.kind === 'amount' && !blends && !usesDet ? Math.max(from, to - 24 * HOUR) : from;
            const vals = await snowAtStamps({ forecasts, from: since, to, box: shown, europe: !!europe, how: blends ? prefs.snowHow : 'middle', chance: guide.kind === 'chance' ? guide.threshold : null,
              stamps: cells.map((c) => c.ms), km2: SHAPES[prefs.shape].minKm2 * wide * wide }).catch((e) => { console.warn('[model guide]', e); return null; });
            if (vals) lv = vals.map(levelOf);
          }
          marked = lv.some(Boolean);
          /* adding to the areas there are: the marks there are stay where they are higher */
          if (mode === 'append') { const was = cellLevels(cells, timeline?.risk, rank); lv = lv.map((id, i) => ((rank[was[i]] ?? (was[i] ? 99 : -1)) > (rank[id] ?? -1) ? was[i] : id)); }
          else tl.over = {};
          tl.risk = marksFromStamps(cells, lv, rank);
        }
        out.timeline = tl;
      }
      onImport(out);
      if (blends) { const most = field.mostIn(shown); setCombined({ ...field, models: field.models.map((m, i) => ({ ...m, most: most[i] })) }); }
      const pk = peakOf(field, seen);
      const word = hasStat && how === 'mean' ? 'highest average' : 'peak';
      const timed = !prefs.timed ? '' : spells > 1 ? ` · ${spells} spells, first to last` : timing ? '' : guide.kind === 'gust' ? ' · one time only, nothing to split' : ` · not timed (beyond ${det.name})`;
      setStatus(`${(field.used || []).join(' + ')} · ${word} ${guide.fmt(pk)}${timed}`);
      toast.success(`${areas.length} area${areas.length === 1 ? '' : 's'} from the models, ${word} ${guide.fmt(pk)}${spells > 1 ? `, in ${spells} spells` : ''}${marked ? ', timeline filled in' : marks && areas.length ? ', but its hours could not be found: mark the timeline by hand' : ''}`);
    } catch (e) {
      console.error('[model guide]', e);
      setStatus(null);
      toast.error(e.message || 'The model fields could not be read');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sg-panel">
      <p className="sg-note"><b>{guide.title}</b> {guide.note}</p>
      <div>
        <span className="sg-label">Over</span>
        <Seg value={span} onChange={setSpan} color="#38bdf8" options={[...shownDays.map((d) => [d, dayLabel(d)]), ['custom', 'Period…']]} />
      </div>
      {!isDay && usesDet && <ModelPeriod cover={cover} hours={hours} model={det.id} value={custom} onChange={setCustom} />}
      {!isDay && !usesDet && (
        <div className="sg-grid2">
          <Field label="From"><input type="datetime-local" className="sg-input" value={custom.from} max={custom.to} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} /></Field>
          <Field label="To"><input type="datetime-local" className="sg-input" value={custom.to} min={custom.from} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} /></Field>
        </div>
      )}
      {guide.sources && (
        <div>
          <span className="sg-label">Model</span>
          <Seg value={source} onChange={setSource} color="#38bdf8" options={guide.sources} />
        </div>
      )}
      {blends && (
        <>
          <div>
            <span className="sg-label">Models to combine</span>
            <div className="sg-row">{offered.map((m) => <Btn key={m.id} sm on={picked.includes(m)} color="#38bdf8" onClick={() => pickModel(m.id)}>{m.name}</Btn>)}</div>
          </div>
          <div>
            <span className="sg-label">Model runs for this time</span>
            <div className="sg-runs">
              {!runs ? <span>Looking at the newest runs…</span> : runs.map((m) => (
                <span key={m.id}><b>{m.name}</b> {m.main || m.ens ? [m.main && `main run ${runWords(m.main)}`, m.ens && `ensemble ${runWords(m.ens)}`].filter(Boolean).join(', ') : 'no run reaches this time yet'}</span>
              ))}
            </div>
          </div>
          <div className="sg-row">
            <div>
              <span className="sg-label">Forecasts</span>
              <Seg value={prefs.snowWith} onChange={pref('snowWith')} color="#38bdf8" options={[['main', 'Main runs only'], ['both', 'Main runs and ensembles']]} />
            </div>
            <div>
              <span className="sg-label">Amount</span>
              <Seg value={prefs.snowHow} onChange={pref('snowHow')} color="#38bdf8" options={[['middle', 'Middle'], ['average', 'Average']]} />
            </div>
          </div>
        </>
      )}
      <div className="sg-row">
        {hasStat && (
          <div>
            <span className="sg-label">Value</span>
            <Seg value={prefs.stat} onChange={pref('stat')} color="#38bdf8" options={[['peak', 'Peak'], ['mean', 'Average']]} />
          </div>
        )}
        <div>
          <span className="sg-label">Shapes</span>
          <Seg value={prefs.shape} onChange={pref('shape')} color="#38bdf8" options={Object.entries(SHAPES).map(([k, v]) => [k, v.label])} />
        </div>
        {!noTimeline && <div>
          <span className="sg-label">Timing</span>
          <Btn sm on={prefs.timed} color="#38bdf8" onClick={() => pref('timed')(!prefs.timed)} title="Give each area its hours, and split areas two spells share">Split by time</Btn>
          <Btn sm on={marks} color="#38bdf8" onClick={() => setMarks((v) => !v)} title={guide.kind === 'gust' ? 'Mark each hour of the timeline with the level of the strongest gust near it' : 'Mark each hour of the timeline with what has settled by then, where snow is falling'}>Fill the timeline</Btn>
        </div>}
        {europe && (
          <div>
            <span className="sg-label">Map</span>
            <Btn sm on={prefs.fit} color="#38bdf8" onClick={() => pref('fit')(!prefs.fit)} title="Show only the part of Europe the event is in">Fit the map to the event</Btn>
          </div>
        )}
      </div>
      <div className="sg-row">
        <Btn primary color="#0ea5e9" icon={busy ? Loader2 : DownloadCloud} disabled={busy} onClick={() => run('replace')}>{busy ? 'Working…' : 'Build areas, replacing'}</Btn>
        <Btn disabled={busy} onClick={() => run('append')}>Add to areas</Btn>
      </div>
      {status && <span className="sg-status" style={{ '--c': busy ? '#facc15' : '#4ade80' }}><i />{status}</span>}
      {combined && (
        <p className="sg-note">
          {combined.models.map((m) => <React.Fragment key={m.id}><b>{m.name}</b>: {brought(m)}, up to {guide.fmt(m.most)}.<br /></React.Fragment>)}
          {combined.left.length > 0 && <>Left out, as they have no map for that time: {combined.left.join(', ')}.<br /></>}
          Snow that settles between {hourLabel(combined.from)} and {hourLabel(combined.to)}.
        </p>
      )}
      <p className="sg-note">
        {europe ? (prefs.fit ? 'The map goes to the part of Europe the event is in. ' : 'Inside the part of Europe on the graphic only. ') : view && !view.whole ? `Inside the ${view.label} view only. ` : ''}
        {guide.kind === 'chance' ? (isDay ? 'A day is its 24-hour snowfall. ' : 'Over dates and times, the 24-hour snowfall ending at each 6-hourly step inside them. ') : ''}
        {blends ? `Every model counts the same, however many forecasts it has${prefs.snowWith === 'both' ? '; its main run has a quarter of its say, its ensemble the rest' : ''}. ${prefs.snowHow === 'middle' ? 'Middle: as many forecasts have more snow as have less. ' : 'Average: a few forecasts with a lot of snow raise it. '}It is the new snow that settles, not all that falls. ` : ''}
        {guide.kind === 'amount' && !blends ? (usesDet ? `The total of ${det.name} is what falls between the start and the end. ` : 'The ensemble gives the 24 hours ending at the end. ') : ''}
        {hasStat ? (prefs.stat === 'mean' ? 'Average shows how long it lasts at each place. ' : 'Peak is the most at any time. ') : ''}
        {prefs.timed ? (guide.kind === 'gust' ? 'Split by time times each area from the same frames. ' : `Split by time times each area by when ${det.name} has snow falling there (within its range). `) : ''}
        Levels follow this graphic's key ({levels.map((l, i) => `${l.short} ${guide.fmt(guide.mins[i])}`).join(', ')}).
        {noTimeline ? ' The outlook day moves to the day or period picked.' : isDay && !marks ? ' Picking a day moves the outlook day to it.' : ` The ${isDay ? 'day' : 'period'} becomes the graphic's timeline${marks ? (guide.kind === 'gust' ? ', each hour marked at the strongest gust near it' : guide.kind === 'chance' ? ', each hour marked with the chance reached by then, where snow is falling' : ', each hour marked with what has settled by then, where snow is falling') : ''}.`} A field the server has not built yet takes a minute or two the first time.
      </p>
    </div>
  );
}
