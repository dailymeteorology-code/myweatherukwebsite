/* ════════════════════════════════════════════════════════════════════════════
   MWUK FROST — MyWeatherUK's own snow model, as a view of the TCM & MWUK page.
   ────────────────────────────────────────────────────────────────────────────
   Every six hours the model blends every forecast of eleven models and
   ensembles, each brought down to 2 km over the UK and Ireland's hills and to
   5 km over Europe's (tools/tcm-frost), into the chance of snow, a four-level
   snow risk, the snow that settles and lies, and the air behind it, ten days
   ahead. The site keeps the last day or two of runs (server/tcmFrost.js).

   It had a page of its own until 17 Dec 2026 (the user: "add the MWUK FROST
   model to the TCM page as an option to select and have the view for it the same
   as on the TCM views"). So it is laid out exactly as TCM NOVA is, from the same
   pieces (components/tcm/stormFrame.jsx): the bar with the area and the run, the
   layers beside the map, the ten days at its foot. A day opens as the whole day;
   "Every 3 hours" steps through the run. What FROST has of its own stays: click
   the map for a spot's ten days, snow by place, and how the model works. Europe
   and every map the model makes since 24 Dec 2026
   (components/frost/frostLayers.js). Phones: components/tcm/TCMScreen.jsx. /TCMFrost opens here.
   ════════════════════════════════════════════════════════════════════════════ */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { useLocation } from 'react-router-dom';
import { Database, Loader2 } from 'lucide-react';
import { useSectionActive } from '@/components/app/sectionActive';
import { snowRiskLevel } from '@/lib/frostKey';
import { runLine, runWhen } from '@/lib/runWords';
import { clocksOf } from '@/lib/runClock';
import RunClock from '@/components/tcm/RunClock';
import { AREAS, SNOW_AREAS } from '@/lib/stormArea';
import { Areas, Bar, Days, Field, Frame, Key, Layers, More, Now, Past, RunField, Say, Seg, Sep, Spot, Steps, StyleSeg, Title, Track, ZoomStrip, useStormMap, useStormPage } from '@/components/tcm/stormFrame';
import { useMapStyle } from '@/components/tcm/mapStyle';
import { LAYERS, colourOf, frostField, frostReady, highestIn, inRun, keyOf, loadTerrain, riskOver, unitOf, valueAt } from '@/components/frost/frostMap';
import { GROUPS, INGREDIENTS, MAIN, valueText } from '@/components/frost/frostLayers';
import { showOn } from '@/components/tcm/outlookLayer';
import { dayLabel, dayLong, dayShort, hourText, keyOfRun, outlookLine, runDays, settles, useFrostPeaks, useFrostPlaces, useFrostPoint, useFrostRuns, validOf } from '@/components/frost/frostModel';
import { HowBody, PlacesList, PointBody, SourcesList, pickSub, pickTitle } from '@/components/frost/frostParts';

const NONE = '#94a3b8';
const wordOf = (risk) => (risk == null ? '…' : snowRiskLevel(risk)?.name || 'None');

/* ── the map: one time, or one whole day, of one layer ───────────────────── */
function FrostMap({ area, run, layer, style, dark, lead, day, pick, onPick, onHover }) {
  const overlay = useRef(null), field = useRef(null), ground = useRef(null), pin = useRef(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [got, setGot] = useState(null);                     // the field read, and which layer it is
  const heightAt = (p) => ground.current?.at(p.lat, p.lng);
  const [el, map, go] = useStormMap((m) => {
    m.on('mousemove', ({ latlng }) => {
      const v = field.current ? valueAt(field.current, latlng.lat, latlng.lng) : null;
      onHover(v == null ? null : { v, lat: latlng.lat, lon: latlng.lng, z: heightAt(latlng) });
    });
    m.on('mouseout', () => onHover(null));
    m.on('click', ({ latlng }) => onPick({ lat: latlng.lat, lon: latlng.lng, z: heightAt(latlng) }));
  }, area, style, dark);
  useEffect(() => {
    let alive = true;
    ground.current = null;
    loadTerrain(area.id).then((t) => { if (alive) ground.current = t; }).catch(() => { /* the heights are an extra */ });
    return () => { alive = false; };
  }, [area]);
  const what = day ? `day ${day.date}` : `T+${lead}`;
  useEffect(() => {
    if (!run || (!day && lead == null)) return undefined;
    let alive = true;
    setBusy(true); setErr(null);
    frostField(run, layer, { lead, day }).then((f) => {
      if (!alive) return;
      field.current = f;
      setGot({ f, layer });
    }).catch((e) => { if (alive) { setErr(String(e.message || e)); setGot(null); field.current = null; } })
      .finally(() => alive && setBusy(false));
    return () => { alive = false; };
  }, [keyOfRun(run), layer, what]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the other area picked: nothing of the last one stays under its name */
  useEffect(() => { setGot(null); field.current = null; onHover(null); }, [area]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { showOn(overlay, map.current, got && frostReady(got.f, got.layer, { style, light: !dark })); }, [got, style, dark, map]);
  useEffect(() => {
    pin.current?.remove(); pin.current = null;
    if (!pick || !map.current) return;
    pin.current = L.marker([pick.lat, pick.lon], { icon: L.divIcon({ className: 'fr-pin', iconSize: [14, 14], html: '<i></i>' }), interactive: false, keyboard: false }).addTo(map.current);
    /* a place from the list: brought into view, left of what is said about it */
    if (pick.name) { const p = pick; setTimeout(() => map.current?.setView([p.lat, p.lon + (area.id === 'uk' ? 1.2 : 2.4)], area.id === 'uk' ? 7 : 6, { animate: false }), 300); }
  }, [pick]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div ref={el} className="sf-map" aria-label={`Map of MWUK FROST's ${LAYERS[layer].label.toLowerCase()}. Click anywhere on land for that spot's ten days.`} />
      <ZoomStrip go={go} />
      {err ? <div className="sf-busy is-bad" role="alert">Not in this run: {LAYERS[layer].label}</div> : busy && <div className="sf-busy" role="status"><Loader2 className="animate-spin" aria-hidden="true" />Loading field…</div>}
    </>
  );
}

/* the key: the layer's steps, each with its unit */
const keyItems = (layer, light) => keyOf(layer, light).map((k) => ({ label: `${k.label}${unitOf(layer) === 'cm' ? ' cm' : ''}`, css: k.a == null ? `rgb(${k.rgb.join(',')})` : `rgba(${k.rgb.join(',')},${k.a})` }));

/* ── page ────────────────────────────────────────────────────────────────── */
const areaId = (id) => SNOW_AREAS.find((a) => a.id === id)?.id || null;
export default function TCMFrost() {
  const active = useSectionActive(), { dark } = useStormPage();
  /* the area: the one the address asks for (?area=europe), or the one last looked at */
  const asked = areaId(new URLSearchParams(useLocation().search).get('area'));
  const [region, setRegion] = useState(() => { if (asked) return asked; try { return areaId(localStorage.getItem('frost_area')) || 'uk'; } catch { return 'uk'; } });
  useEffect(() => { if (asked) setRegion(asked); }, [asked]);
  const pickArea = (id) => { setRegion(id); setPick(null); setPlaying(false); try { localStorage.setItem('frost_area', id); } catch { /* blocked */ } };
  const area = AREAS[region], europe = region === 'europe';
  const { runs, error, reload } = useFrostRuns(active, region);
  const [pinned, setPinned] = useState(null);               // a run the user chose; null = follow the latest
  const run = runs?.length ? runs.find((r) => r.tag === pinned) || runs[0] : null;
  const onLatest = !!run && run === runs[0];
  const runKey = keyOfRun(run);
  const days = useMemo(() => runDays(run, !onLatest), [runKey, onLatest]); // eslint-disable-line react-hooks/exhaustive-deps
  const peaks = useFrostPeaks(run, days);
  const [tab, setTab] = useState('about');                  // which section is open below the map
  const [wanted, setLayer] = useState('risk');
  const layer = !run || inRun(run, wanted) ? wanted : 'risk';     // an earlier run has fewer maps
  const [style, setStyle] = useMapStyle();
  const [date, setDate] = useState(null);                   // the day on show, kept from run to run; null = the first
  const [stepped, setStepped] = useState(() => { try { return localStorage.getItem('frost_3h') === '1'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem('frost_3h', stepped ? '1' : '0'); } catch { /* blocked */ } }, [stepped]);
  const [at, setAt] = useState(null);                       // stepping through the run: the time on show (ms)
  const [playing, setPlaying] = useState(false);
  const [hover, setHover] = useState(null);
  const [pick, setPick] = useState(null);
  const point = useFrostPoint(pick, run);
  const places = useFrostPlaces(run, tab === 'places');

  /* (a day the run does not have: its last, or its first if that is later) */
  const day = days.find((d) => d.date === date) || (date && days.length && date > days[days.length - 1].date ? days[days.length - 1] : days[0]) || null;
  /* every time from the first day on show to the last day's end */
  const leads = useMemo(() => days.flatMap((d) => d.leads), [days]);
  /* (no time picked: the first still to come, on a later day the day's first) */
  const leadNow = !stepped || !day ? null : day.leads.find((l) => validOf(run, l) === at) ?? day.leads.find((l) => validOf(run, l) >= Date.now()) ?? day.leads[day.leads.length - 1];
  const li = leads.indexOf(leadNow);
  const goLead = useCallback((i) => {
    const to = leads[Math.max(0, Math.min(leads.length - 1, i))];
    if (to == null) return;
    setAt(validOf(run, to)); setDate(days.find((d) => d.leads.includes(to)).date);
  }, [leads, days]); // eslint-disable-line react-hooks/exhaustive-deps
  /* another run: the day and the time on show stay */
  const pickRun = (id) => { if (day) setDate(day.date); if (leadNow != null) setAt(validOf(run, leadNow)); setPlaying(false); setPinned(id); };
  useEffect(() => {
    if (!playing || !stepped || !active) return undefined;
    const t = setTimeout(() => goLead(li + 1 < leads.length ? li + 1 : 0), 900);
    return () => clearTimeout(t);
  }, [playing, stepped, active, li, leads.length, goLead]);

  /* the highest value anywhere of each layer, for the day or the time on show, and the level that names it (riskOver) */
  const [tops, setTops] = useState({}), [named, setNamed] = useState(null);
  useEffect(() => {
    if (!run || !day) return undefined;
    let alive = true;
    const of = leadNow == null ? { day } : { lead: leadNow };
    setTops({}); setNamed(null);
    MAIN.filter((k) => inRun(run, k)).forEach((k) => frostField(run, k, of).then((f) => { const { v } = highestIn(f); if (alive) setTops((t) => ({ ...t, [k]: v })); }).catch(() => {}));
    Promise.all([frostField(run, 'risk', of), loadTerrain(run.region).catch(() => null)]).then(([f, t]) => { if (alive) setNamed(riskOver(f, t)); }).catch(() => {});
    return () => { alive = false; };
  }, [runKey, day?.date, leadNow]); // eslint-disable-line react-hooks/exhaustive-deps

  const lv = named && snowRiskLevel(named.risk), L0 = LAYERS[layer], line = outlookLine(days, peaks), whole = leadNow == null;
  const dayTabs = days.map((d) => { const p = peaks[d.date], l = p && snowRiskLevel(p.risk); return { key: d.date, label: dayShort(d.date), word: p ? l?.name || '' : '…', colour: l?.colour || 'var(--sf-track)', on: d.date === day?.date }; });
  const pickDay = (d) => { setDate(d.key); setAt(null); setPlaying(false); };
  const step = (d) => { setPlaying(false); if (whole) { const to = days[days.indexOf(day) + d]; if (to) pickDay({ key: to.date }); } else goLead(li + d); };
  /* the run's total is never less than one day of it: the two are stored a rounding apart */
  const top = (k) => (k === 'total' && tops.day > tops.total ? tops.day : tops[k]);
  const has = (k) => !run || inRun(run, k), item = (k) => ({ key: k, label: LAYERS[k].label }), needs = INGREDIENTS.filter(([k]) => run && inRun(run, k));
  const listed = new Set([...MAIN, ...(needs.length > 3 ? needs.map(([k]) => k) : [])]);
  const layerGroups = [
    { name: whole ? 'Highest · whole day' : 'Highest · this time', items: MAIN.filter(has).map((k) => {
      const v = top(k), rgb = v == null ? null : colourOf(k, v, !dark);
      return k === 'risk' ? { ...item(k), value: wordOf(named?.risk), colour: lv?.colour || null } : { ...item(k), value: v == null ? '…' : LAYERS[k].short(v).replace(/^none$/, 'None'), colour: rgb && `rgb(${rgb.join(',')})` };
    }) },
    { name: 'What snow needs', items: needs.length > 3 ? needs.map(([key, label]) => ({ key, label })) : [] },
    ...GROUPS.map(([name, keys]) => ({ name, fold: true, items: keys.filter((k) => run && inRun(run, k) && !listed.has(k)).map(item) })),
  ];
  const time = whole || !day ? null : hourText(run, leadNow, day), vars = `fr-vars${dark ? '' : ' fr-light'}`;

  return (
    <Frame>
      <div className="sf-screen">
        <Bar outlook="snow" europe={europe}>
          <Areas areas={SNOW_AREAS} area={region} onPick={pickArea} />
          <Sep />
          <RunField runs={(runs || []).map((r) => ({ id: r.tag, at: Date.parse(r.run) }))} value={!run || onLatest ? null : run.tag} onPick={pickRun} />
          <Field label="Layer" value={L0.label} kind="is-layer" list>{(close) => <Layers groups={layerGroups} current={layer} onPick={(k) => { setLayer(k); close(); }} />}</Field>
        </Bar>

        <div className="sf-side">
          <Title colour={!run ? null : layer === 'risk' ? lv?.colour || NONE : null} when={!day ? null : whole ? `${dayLong(day.date)} · whole day` : `${dayLabel(day.date)} ${time}`}
            head={!run ? (error ? 'MWUK FROST could not be loaded' : runs ? 'No published MWUK FROST run yet' : 'Loading the latest run…') : layer !== 'risk' ? L0.label
              : !named ? 'Reading the run…' : lv ? `${lv.name} snow risk${named.high ? ' on high ground' : ''}` : named.spot ? 'No wider snow risk' : 'No snow risk'}>
            {!run ? (runs || error) && <Say>{error || 'The model runs every six hours.'}</Say> : (
              <>
                <Say>{sentence(whole ? L0.dayWords : L0.what)}</Say>
                {layer === 'risk' && whole && tops.day >= 0.2 && <Say><b>{LAYERS.day.short(tops.day)}</b> <span>the most snow anywhere</span></Say>}
                {layer !== 'risk' && top(layer) != null && !L0.low && !L0.nearest && <Say><b>{L0.unit && L0.unit !== 'cm' ? `${L0.short(top(layer))} ${L0.unit}` : L0.short(top(layer))}</b> <span>the highest value anywhere</span></Say>}
                {layer === 'risk' && line && <Say>{line}</Say>}
                {whole && day?.part && <Say>Only part of this day is in this run.</Say>}
                {!onLatest && <Past at={Date.parse(run.run)} onLatest={() => pickRun(null)} />}
              </>
            )}
          </Title>
          <Layers groups={layerGroups} current={layer} onPick={setLayer} />
        </div>

        <div className="sf-stage">
          <FrostMap area={area} run={run} layer={layer} style={style} dark={dark} lead={leadNow} day={whole ? day : null} pick={pick} onPick={setPick} onHover={setHover} />
          {!run && <div className="sf-empty"><div>{runs || error ? <Database /> : <Loader2 className="animate-spin" />}<b>{error ? 'MWUK FROST could not be loaded' : runs ? 'No published MWUK FROST run yet' : 'Loading the latest run…'}</b></div></div>}
          {hover ? <div className="sf-under">{`${valueText(layer, hover.v)}${hover.z > 0 && layer !== 'height' ? ` · about ${Math.round(hover.z / 10) * 10} m up` : ''}`}</div>
            : run && !pick && <div className="sf-under">Click the map for a spot’s ten days</div>}
          {pick && <Spot title={pickTitle(pick)} sub={pickSub(pick)} onClose={() => setPick(null)} className={vars}><PointBody pick={pick} point={point} europe={europe} /></Spot>}
        </div>

        <div className="sf-keys">
          <Key name={L0.label} items={keyItems(layer, !dark)} unit={unitOf(layer) === 'cm' ? null : unitOf(layer)} />
          {!L0.smooth && <StyleSeg value={style} onPick={setStyle} />}
        </div>

        <div className="sf-dock">
          <div className="sf-dayrow">
            <Days days={dayTabs} onPick={pickDay} />
            {run && <Seg label="What the map shows" items={[{ id: 'day', name: 'Whole day' }, { id: 'time', name: 'Every 3 hours', note: 'Every 3 hours for five days, then every 6 hours' }]} value={whole ? 'day' : 'time'} onPick={(v) => { setStepped(v === 'time'); setPlaying(false); setAt(null); }} />}
          </div>
          {run && day && (
            <div className="sf-timerow">
              <Steps playing={playing} setPlaying={(f) => { if (whole) setStepped(true); setPlaying(f); }} onPrev={() => step(-1)} onNext={() => step(1)} back={whole ? 'Previous day' : 'Previous time'} on={whole ? 'Next day' : 'Next time'} />
              <Track count={leads.length} index={whole ? leads.indexOf(day.leads[0]) : li} span={whole ? [leads.indexOf(day.leads[0]), leads.indexOf(day.leads[day.leads.length - 1])] : null} words={whole ? dayLong(day.date) : `${dayLabel(day.date)} ${time}`}
                onIndex={(i) => { setPlaying(false); setStepped(true); goLead(i); }} ticks={days.map((d) => ({ i: leads.indexOf(d.leads[0]), text: dayShort(d.date).split(' ')[0], strong: true }))} />
              <Now main={whole ? 'Whole day' : time} small={dayLabel(day.date)} />
            </div>
          )}
        </div>
      </div>

      <More tabs={[['about', 'About this map'], ['places', 'Snow by place'], ['overview', 'Sources & method'], ['status', 'Run status']]} tab={tab} setTab={setTab}>
        <div className={vars}>
          {tab === 'about' && (
            <>
              <h2>{L0.label}</h2>
              <p>{L0.about}</p>
              {run && <p>{europe ? 'The values beside the layers are the highest anywhere in Europe, often on the mountains.' : 'The values beside the layers are the highest anywhere in the UK and Ireland, often on the mountains.'}</p>}
              {run && <p>{settles(run) ? 'The chances were compared with airport reports on three days of this winter and came true about as often as they said. What each risk level means is under Sources & method.'
                : <>The amounts are <b>fresh snow falling</b>, not the depth lying. The chances are the share of the forecasts blended, <b>not yet checked</b> against snow that fell. What each risk level means is under Sources & method.</>}</p>}
            </>
          )}
          {run && tab === 'places' && <><h2>Snow by place, day by day</h2><PlacesList rows={places} onPick={(p) => { setPick(p); window.scrollTo({ top: 0, behavior: 'smooth' }); }} /></>}
          {run && tab === 'overview' && <><h2>How this run was made</h2><p>{`${run.members} forecasts from ${settles(run) ? 'eleven models and ensembles' : 'eight models and their ensembles'}, blended at ${europe ? 5 : 2} km`}</p><HowBody run={run} /><h3>What went into this run</h3><SourcesList run={run} /></>}
          {run && tab === 'status' && (
            <>
              <h2>{runLine(run.run, onLatest)}</h2>
              <p>Finished at {runWhen(run.created)} · {run.members} forecasts · {run.leads.length} times, to ten days ahead · {String(run.engine || '').replace(/^(tcm|mwuk)-frost-/, 'MWUK FROST ')}</p>
              {(run.sources || []).some((s) => s.problems) && <p>With gaps: {run.sources.filter((s) => s.problems).map((s) => s.label).join(', ')}</p>}
              <p><button type="button" className="sf-link" onClick={reload}>Check for new runs</button></p>
              <h3>The next run</h3>
              <RunClock ids={clocksOf('frost', !europe)} onNew={reload} />
            </>
          )}
          {!run && tab !== 'about' && <p>{error || (runs ? 'No published MWUK FROST run yet' : 'Loading the latest run…')}</p>}
        </div>
      </More>
    </Frame>
  );
}
/* "the risk over the whole day" on a line of its own */
const sentence = (s) => `${s[0].toUpperCase()}${s.slice(1)}.`;
