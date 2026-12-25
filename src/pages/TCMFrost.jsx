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
   pieces (components/tcm/novaShell.jsx): header and run picker, day tabs, the
   headline, days and layers on the left, tabs and the map on the right. A day
   opens as the whole day; "3-hourly view" steps through the run. What FROST has
   of its own stays: click the map for a spot's ten days, snow by place, and how
   the model works. Europe and every map the model makes since 24 Dec 2026
   (components/frost/frostLayers.js). Phones: components/tcm/TCMScreen.jsx. /TCMFrost opens here.
   ════════════════════════════════════════════════════════════════════════════ */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { useLocation } from 'react-router-dom';
import { Activity, CloudSnow, Clock, Database, Info, Layers, Loader2, Map as MapIcon, MapPin, Mountain, Percent, RefreshCw, Ruler, Snowflake, TriangleAlert, X } from 'lucide-react';
import { useSectionActive } from '@/components/app/sectionActive';
import { snowRiskLevel } from '@/lib/frostKey';
import { runWhen } from '@/lib/runWords';
import { AREAS, SNOW_AREAS } from '@/lib/stormArea';
import {
  T, MONO, card, pill, SectionTitle, HeaderBar, runLine, DayTabs, HeadlineCard, Columns, DayList, LayerList, TabRow,
  WholeDayBar, TimeBar, useAreaMap, MAP_BOX, useMapStyle, AreaSwitch, StylePick, KeyRow, UnderMouse,
} from '@/components/tcm/novaShell';
import { PastRun, RunButton } from '@/components/tcm/runList';
import { LAYERS, frostField, frostReady, highestIn, inRun, keyOf, loadTerrain, unitOf, valueAt } from '@/components/frost/frostMap';
import { GROUPS, INGREDIENTS, MAIN, valueText } from '@/components/frost/frostLayers';
import { showOn } from '@/components/tcm/outlookLayer';
import { clock, dateShort, dayLabel, dayLong, dayShort, hourText, keyOfRun, nextRunAt, outlookLine, runDays, settles, useFrostPeaks, useFrostPlaces, useFrostPoint, useFrostRuns, validOf } from '@/components/frost/frostModel';
import { HowBody, PlacesList, PointBody, SourcesList, pickSub, pickTitle } from '@/components/frost/frostParts';

const NONE = '#94a3b8';
const ICONS = { risk: TriangleAlert, chance: Percent, day: CloudSnow, total: Ruler, cm1: Percent, lying: Mountain, lyingChance: Percent };
/* the risk levels in colours that can be read as text on white (none, Low, Moderate, High, Severe) */
const INK = [NONE, '#3b82c4', '#1c7ed6', '#7048e8', '#d6336c'];
const wordOf = (risk) => (risk == null ? '…' : snowRiskLevel(risk)?.name || 'None');

/* ── the map: one time, or one whole day, of one layer ───────────────────── */
function FrostMap({ area, run, layer, style, lead, day, pick, onPick, onHover }) {
  const overlay = useRef(null), field = useRef(null), ground = useRef(null), pin = useRef(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [got, setGot] = useState(null);                     // the field read, and which layer it is
  const heightAt = (p) => ground.current?.at(p.lat, p.lng);
  const [el, map] = useAreaMap((m) => {
    m.on('mousemove', ({ latlng }) => {
      const v = field.current ? valueAt(field.current, latlng.lat, latlng.lng) : null;
      onHover(v == null ? null : { v, lat: latlng.lat, lon: latlng.lng, z: heightAt(latlng) });
    });
    m.on('mouseout', () => onHover(null));
    m.on('click', ({ latlng }) => onPick({ lat: latlng.lat, lon: latlng.lng, z: heightAt(latlng) }));
  }, area, style);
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
  useEffect(() => { showOn(overlay, map.current, got && frostReady(got.f, got.layer, { style, light: true })); }, [got, style, map]);
  useEffect(() => {
    pin.current?.remove(); pin.current = null;
    if (!pick || !map.current) return;
    pin.current = L.marker([pick.lat, pick.lon], { icon: L.divIcon({ className: 'fr-pin', iconSize: [14, 14], html: '<i></i>' }), interactive: false, keyboard: false }).addTo(map.current);
    /* a place from the list: brought into view, left of the card over the map */
    if (pick.name) { const p = pick; setTimeout(() => map.current?.setView([p.lat, p.lon + (area.id === 'uk' ? 1.2 : 2.4)], area.id === 'uk' ? 7 : 6, { animate: false }), 300); }
  }, [pick]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div style={{ position: 'relative' }}>
      <div ref={el} style={MAP_BOX} aria-label={`Map of MWUK FROST's ${LAYERS[layer].label.toLowerCase()}. Click anywhere on land for that spot's ten days.`} />
      {busy && <div style={{ position: 'absolute', top: 10, left: 54, zIndex: 20, ...pill('#fff', T.mid) }}>Loading field…</div>}
      {err && <div style={{ position: 'absolute', top: 10, left: 54, zIndex: 20, ...pill('#fef2f2', '#b91c1c') }}>Not in this run: {LAYERS[layer].label}</div>}
    </div>
  );
}

/* the key: the layer's steps, each with its unit */
const keyItems = (layer) => keyOf(layer, true).map((k) => ({ label: `${k.label}${unitOf(layer) === 'cm' ? ' cm' : ''}`, css: k.a == null ? `rgb(${k.rgb.join(',')})` : `rgba(${k.rgb.join(',')},${k.a})` }));

/* ── page ────────────────────────────────────────────────────────────────── */
const areaId = (id) => SNOW_AREAS.find((a) => a.id === id)?.id || null;
export default function TCMFrost() {
  const active = useSectionActive();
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
  const [tab, setTab] = useState('map');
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
  const leadNow = !stepped || !day ? null : day.leads.find((l) => validOf(run, l) === at) ?? day.leads[0];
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

  /* the highest value anywhere of each layer, for the day or the time on show */
  const [tops, setTops] = useState({});
  useEffect(() => {
    if (!run || !day) return undefined;
    let alive = true;
    setTops({});
    MAIN.filter((k) => inRun(run, k)).forEach((k) => frostField(run, k, leadNow == null ? { day } : { lead: leadNow })
      .then((f) => { const { v } = highestIn(f); if (alive) setTops((t) => ({ ...t, [k]: v })); }).catch(() => {}));
    return () => { alive = false; };
  }, [runKey, day?.date, leadNow]); // eslint-disable-line react-hooks/exhaustive-deps

  const pk = day && peaks[day.date], lv = pk && snowRiskLevel(pk.risk);
  const cards = days.map((d) => {
    const p = peaks[d.date], l = p && snowRiskLevel(p.risk);
    return { key: d.date, label: dayLabel(d.date), short: dayShort(d.date), word: wordOf(p?.risk), colour: l?.colour || '#cbd5e1', ink: INK[p?.risk || 0], on: d.date === day?.date };
  });
  const pickDay = (d) => { setDate(d.key); setAt(null); setPlaying(false); };
  const layerItems = MAIN.filter((k) => !run || inRun(run, k)).map((k) => {
    const l = LAYERS[k];
    /* the run's total is never less than one day of it: the two are stored a rounding apart */
    const v = k === 'total' && tops.day > tops.total ? tops.day : tops[k], cmLayer = !!l.unit;
    return { key: k, label: l.label, icon: ICONS[k], value: v == null ? '…' : l.short(v), share: v == null ? 0 : cmLayer ? Math.sqrt(v / l.top) : v / l.top,
      colour: k === 'risk' ? snowRiskLevel(v)?.colour || NONE : '#4dabf7' };
  });
  const nextRun = nextRunAt(runs);
  const L0 = LAYERS[layer], line = outlookLine(days, peaks), cm = pk?.cm;
  const groups = GROUPS.map(([name, keys]) => [name, keys.filter((k) => run && inRun(run, k))]).filter(([, keys]) => keys.length), needs = INGREDIENTS.filter(([k]) => run && inRun(run, k));

  return (
    <div style={{ minHeight: '100vh', background: T.bg, color: T.text, fontFamily: 'inherit' }}>
      <HeaderBar icon={Snowflake} title="MWUK FROST" status={run ? 'PUBLISHED' : runs ? 'NO RUN' : 'LOADING'} good={!!run} sub="MYWEATHERUK · SNOW MODEL">
        <RunButton runs={(runs || []).map((r) => ({ id: r.tag, at: Date.parse(r.run) }))} value={!run || onLatest ? null : run.tag} onPick={pickRun} />
        <button type="button" onClick={reload} style={{ ...pill(T.soft, T.mid), cursor: 'pointer' }} title="Check for new runs" aria-label="Check for new runs"><RefreshCw style={{ width: 13, height: 13 }} /></button>
        <AreaSwitch areas={SNOW_AREAS} area={region} onPick={pickArea} />
      </HeaderBar>

      {cards.length > 0 && <DayTabs days={cards} onPick={pickDay} />}
      <div style={{ maxWidth: 1360, margin: '0 auto', padding: '16px' }}>
        {run && !onLatest && <PastRun at={Date.parse(run.run)} onLatest={() => pickRun(null)} />}
        <HeadlineCard icon={Snowflake} colour={lv ? INK[lv.level] : NONE} eyebrow={`${area.name.toUpperCase()} · MWUK FROST · ${day ? dayLabel(day.date).toUpperCase() : '—'}`}
          title={!pk ? (error && !run ? 'MWUK FROST could not be loaded' : 'Reading the run…') : lv ? `${lv.name} snow risk${pk.high ? ' on high ground' : ''}` : pk.spot ? 'No wider snow risk' : 'No snow risk'}
          text={run ? <><b>{runLine(run.run, onLatest)}</b> · {`${run.members} forecasts from ${settles(run) ? 'eleven models and ensembles' : 'eight models and their ensembles'}, blended at ${europe ? 5 : 2} km`}{line && <><br />{line}</>}</> : error || 'Waiting for the first published run.'}
          chip={wordOf(pk?.risk)} value={cm == null ? '—' : cm < 0.1 ? '0' : cm < 2 ? cm.toFixed(1) : Math.round(cm)} unit={cm == null ? '' : ' cm'} valueLabel="MOST SNOW ANYWHERE · DAY" />

        <Columns
          left={(
            <>
              <div className="nova-long-days" style={{ ...card, padding: 12 }}>
                <SectionTitle icon={Clock} text="Forecast days" />
                <DayList days={cards} onPick={pickDay} />
              </div>
              <div style={{ ...card, padding: 12 }}>
                <SectionTitle icon={Snowflake} text={leadNow == null ? 'Snow · whole day' : 'Snow · this time'} />
                <LayerList items={layerItems} current={layer} onPick={(k) => { setLayer(k); setTab('map'); }} valueWidth={60} barWidth={28} />
                <div style={{ fontSize: '0.68rem', color: T.mid, lineHeight: 1.5, padding: '8px 4px 0' }}>{europe ? 'The highest anywhere in Europe, often on the mountains.' : 'The highest anywhere in the UK and Ireland, often on the mountains.'}</div>
              </div>
            </>
          )}
          right={(
            <>
              <TabRow tab={tab} setTab={setTab} tabs={[['map', 'Map', MapIcon], ['places', 'Snow by place', MapPin], ['overview', 'Sources & method', Database], ['status', 'Run status', Activity]]} />

              {!run && (
                <div style={{ ...card, padding: 28, textAlign: 'center', color: T.mid }}>
                  {runs || error ? <Database style={{ width: 22, height: 22, color: T.sky, display: 'inline-block' }} /> : <Loader2 className="animate-spin" style={{ width: 22, height: 22, color: T.sky, display: 'inline-block' }} />}
                  <div style={{ fontWeight: 800, color: T.text, marginTop: 8 }}>{error ? 'MWUK FROST could not be loaded' : runs ? 'No published MWUK FROST run yet' : 'Loading the latest run…'}</div>
                  <div style={{ fontSize: '0.78rem', marginTop: 4 }}>{error || 'The model runs every six hours.'}</div>
                </div>
              )}

              {run && tab === 'map' && (
                <>
                  <div style={{ ...card, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <Layers style={{ width: 15, height: 15, color: T.mid }} />
                      <select value={layer} onChange={(e) => setLayer(e.target.value)} aria-label="Map layer"
                        style={{ ...pill('#fff', T.text), padding: '7px 10px', cursor: 'pointer', fontFamily: 'inherit' }}>
                        {groups.map(([name, keys]) => <optgroup key={name} label={name}>{keys.map((k) => <option key={k} value={k}>{LAYERS[k].label}</option>)}</optgroup>)}
                      </select>
                      <StylePick value={style} onPick={setStyle} />
                      <span style={{ fontSize: '0.72rem', color: T.mid }}>Click the map for a spot’s ten days</span>
                    </div>
                    {needs.length > 3 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: '0.72rem', color: T.mid }}>
                        <span style={{ fontWeight: 800, color: T.text }}>What snow needs</span>
                        {needs.map(([k, name]) => (
                          <button key={k} type="button" onClick={() => setLayer(k)} aria-pressed={layer === k}
                            style={{ ...pill(layer === k ? '#fff7ed' : '#fff', layer === k ? '#c2410c' : T.mid), borderColor: layer === k ? '#fdba74' : T.border, cursor: 'pointer', fontFamily: 'inherit' }}>{name}</button>
                        ))}
                      </div>
                    )}
                    <KeyRow name={L0.label} items={keyItems(layer)} unit={unitOf(layer) === 'cm' ? null : unitOf(layer)} />
                  </div>
                  <div style={{ ...card, padding: 8, position: 'relative' }}>
                    <FrostMap area={area} run={run} layer={layer} style={style} lead={leadNow} day={leadNow == null ? day : null} pick={pick} onPick={setPick} onHover={setHover} />
                    {hover && <UnderMouse>{`${valueText(layer, hover.v)}${hover.z > 0 && layer !== 'height' ? ` · about ${Math.round(hover.z / 10) * 10} m up` : ''} · ${hover.lat.toFixed(2)}, ${hover.lon.toFixed(2)}`}</UnderMouse>}
                    {pick && (
                      <section className="fr-vars fr-light fr-spot" aria-label={pickTitle(pick)}>
                        <header>
                          <div><h2>{pickTitle(pick)}</h2><p>{pickSub(pick)}</p></div>
                          <button type="button" className="fr-icon" onClick={() => setPick(null)} aria-label="Close"><X size={15} /></button>
                        </header>
                        <div><PointBody pick={pick} point={point} europe={europe} /></div>
                      </section>
                    )}
                  </div>
                  {day && (
                    <WholeDayBar title={leadNow == null ? `${dayLong(day.date)} · whole day` : `${dayLabel(day.date)} ${hourText(run, leadNow, day)}`}
                      checked={stepped} onChange={(v) => { setStepped(v); setPlaying(false); setAt(null); }} label="3-hourly view"
                      notes={<span style={{ ...pill(T.soft, T.mid) }}>{leadNow == null ? L0.dayWords : L0.what}{leadNow == null && day.part ? ' (part day in this run)' : ''}</span>} />
                  )}
                  {leadNow != null && (
                    <TimeBar title={`${dayLabel(day.date)} ${hourText(run, leadNow, day)}`} count={leads.length} index={li} onIndex={(i) => { setPlaying(false); goLead(i); }}
                      playing={playing} setPlaying={setPlaying} onPrev={() => { setPlaying(false); goLead(li - 1); }} onNext={() => { setPlaying(false); goLead(li + 1); }}
                      badges={(
                        <>
                          <span style={{ ...pill(T.soft, T.mid), fontFamily: MONO }}>valid · T+{leadNow}</span>
                          <span style={{ ...pill(onLatest ? '#dcfce7' : '#eef2ff', onLatest ? '#15803d' : '#4338ca'), marginLeft: 'auto' }}>{runLine(run.run, onLatest)}</span>
                        </>
                      )}
                      ends={[`${dateShort(validOf(run, leads[0]))} ${clock(validOf(run, leads[0]))}`, 'every 3 h for five days, then every 6 h', `${dateShort(validOf(run, leads[leads.length - 1]))} ${clock(validOf(run, leads[leads.length - 1]))}`]} />
                  )}
                  <div style={{ ...card, padding: 12, fontSize: '0.72rem', color: T.mid, lineHeight: 1.6, display: 'flex', gap: 8 }}>
                    <Info style={{ width: 15, height: 15, flexShrink: 0, color: T.sky }} />
                    <span><b>{L0.label}</b> {L0.about}<br />{settles(run)
                      ? 'The chances were compared with airport reports on three days of this winter and came true about as often as they said. What each risk level means is under Sources & method.'
                      : <>The amounts are <b>fresh snow falling</b>, not the depth lying. The chances are the share of the forecasts blended, <b>not yet checked</b> against snow that fell. What each risk level means is under Sources & method.</>}</span>
                  </div>
                </>
              )}

              {run && tab === 'places' && (
                <div className="fr-vars fr-light" style={{ ...card, padding: 16 }}>
                  <h3 style={{ margin: '0 0 10px', fontWeight: 800 }}>Snow by place, day by day</h3>
                  <PlacesList rows={places} onPick={(p) => { setPick(p); setTab('map'); }} />
                </div>
              )}

              {run && tab === 'overview' && (
                <div className="fr-vars fr-light fr-how" style={{ ...card, padding: 16 }}>
                  <HowBody run={run} />
                  <h3>What went into this run</h3>
                  <SourcesList run={run} />
                </div>
              )}

              {run && tab === 'status' && (
                <div style={{ ...card, padding: 16, fontSize: '0.78rem', color: T.mid, lineHeight: 1.6 }}>
                  <h3 style={{ margin: '0 0 6px', color: T.text, fontWeight: 800 }}>Run status</h3>
                  <div style={{ color: T.text, fontSize: '0.9rem', fontWeight: 800 }}>{runLine(run.run, onLatest)}</div>
                  <div>Finished at {runWhen(run.created)} · {run.members} forecasts · {run.leads.length} times, to ten days ahead · {String(run.engine || '').replace(/^(tcm|mwuk)-frost-/, 'MWUK FROST ')}</div>
                  {(run.sources || []).some((s) => s.problems) && <div>With gaps: {run.sources.filter((s) => s.problems).map((s) => s.label).join(', ')}</div>}
                  <div style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${T.border}`, fontSize: '0.72rem', color: T.faint }}>
                    {nextRun > Date.now() ? `Next run due about ${runWhen(nextRun)}, UK time` : 'The next run is being made'}
                  </div>
                </div>
              )}
            </>
          )} />
      </div>
    </div>
  );
}
