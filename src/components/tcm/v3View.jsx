/* TCM V3's own parts of the TCM & MWUK page on computers and tablets (25 December 2026): its map, a place that was pressed, its three
   days side by side, and what the scores mean. The page around them is pages/TCMOutlooksV3.jsx on components/tcm/stormFrame.jsx; a run is
   lib/tcmApp.js's v3Of. Everything here is read from the run itself. */
import React, { useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import L from 'leaflet';
import { ready } from '@/lib/outlookPaint';
import { AREAS } from '@/lib/stormArea';
import { V3_LOOK } from '@/lib/stormLooks';
import { levelOfRisk } from '@/lib/stormRisk';
import { V3_HAZARDS } from '@/lib/tcmApp';
import { runWhen } from '@/lib/runWords';
import { CITY_DB } from '@/components/tcm/cityDB';
import { showOn } from '@/components/tcm/outlookLayer';
import { KeyWords } from '@/components/tcm/riskWords';
import { ZoomStrip, useStormMap } from '@/components/tcm/stormFrame';
import { useStrikeLayer } from '@/components/tcm/strikeOverlay';
import { dayLong, dayShort } from '@/components/frost/frostModel';

/** The areas the model is run for. */
export const V3_AREAS = { uk: AREAS.uk, fr: { id: 'fr', name: 'France', view: [[41.2, -5.4], [51.4, 9.8]], minZoom: 4 } };
/** "Low … risk" */
export const HAZARD_WORD = { thunderstorm: 'thunderstorm', lightning: 'lightning', hail: 'hail', tornado: 'tornado' };
/** The level of a score (0-100): { word, colour, … }, or null for none. */
export const levelOfScore = (v) => levelOfRisk(V3_LOOK.place(v));
export const keyOfV3 = V3_LOOK.key.map((k) => ({ label: k.label, css: `rgb(${k.rgb.join(',')})` }));

/* where a place is: the town within 25 km, and its latitude and longitude */
const km = (a, b) => 111.2 * Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180));
export function nearTown(p) {
  const [c, d] = CITY_DB.reduce((best, x) => { const y = km(p, x); return y < best[1] ? [x, y] : best; }, [null, 25]);
  return !c ? 'A place on the map' : d < 5 ? c.name : `Near ${c.name}`;
}
export const placeOf = ({ lat, lon }) => `${Math.abs(lat).toFixed(2)}°${lat < 0 ? 'S' : 'N'} ${Math.abs(lon).toFixed(2)}°${lon < 0 ? 'W' : 'E'}`;

export function V3Map({ area, v3, day, hazard, style, dark, strikes, pick, onPick, onHover }) {
  const overlay = useRef(null), now = useRef(null);
  now.current = v3 && { v3, day, hazard };
  const [el, map, go] = useStormMap((m) => {
    m.on('mousemove', ({ latlng: { lat, lng: lon } }) => { const x = now.current, v = x ? x.v3.at(lat, lon, x.day, x.hazard) : NaN; onHover(Number.isFinite(v) ? { v } : null); });
    m.on('mouseout', () => onHover(null));
    m.on('click', ({ latlng: { lat, lng: lon } }) => onPick({ lat, lon }));
  }, area, style, dark);
  useStrikeLayer(map, strikes);
  useEffect(() => { showOn(overlay, map.current, v3 && ready(v3.field(day, hazard), v3.grid, V3_LOOK, { style })); }, [v3, day, hazard, style, map]);
  useEffect(() => {
    if (!pick || !map.current) return undefined;
    const pin = L.circleMarker([pick.lat, pick.lon], { radius: 7, color: '#0b1a31', weight: 2.5, fillColor: '#fff', fillOpacity: 1, interactive: false, pane: 'markerPane' }).addTo(map.current);
    return () => { pin.remove(); };
  }, [pick, map]);
  return <><div ref={el} className="sf-map" aria-label="Map of TCM V3's risk areas. Click anywhere for that place's three days." /><ZoomStrip go={go} /></>;
}

/* a score as its level, under a bar in the level's colour */
const Score = ({ v }) => { const l = levelOfScore(v); return <><i style={l ? { background: l.colour } : undefined} aria-hidden="true" />{l ? l.word : 'None'}<small>{Math.round(v)}</small></>; };

/** The three days of a place: each hazard's level and score. */
export function V3Place({ v3, pick }) {
  if (!Number.isFinite(v3.at(pick.lat, pick.lon, 0, 'thunderstorm'))) return <p>TCM V3 makes no forecast here.</p>;
  const noon = `${v3.days[0].date.replace(/-/g, '')}T1500Z`;
  return (
    <>
      <table className="sf-table is-grid">
        <thead><tr><th />{v3.days.map((d) => <th key={d.date}>{dayShort(d.date)}</th>)}</tr></thead>
        <tbody>
          {V3_HAZARDS.map((h) => <tr key={h.id}><td className="is-main">{h.name}</td>{v3.days.map((d) => <td key={d.date}><Score v={v3.at(pick.lat, pick.lon, d.i, h.id)} /></td>)}</tr>)}
        </tbody>
      </table>
      <p className="is-small">The numbers are scores out of 100, not chances.</p>
      <p className="is-small"><Link className="sf-link" to={`/ModelData?m=gfs&v=cape&t=${noon}&pin=${pick.lat.toFixed(4)},${pick.lon.toFixed(4)}&pn=${encodeURIComponent(pick.name || nearTown(pick))}&tool=sounding`}>The air above this place</Link></p>
    </>
  );
}

/* the towns of an area with the highest scores, each named once */
const AT_HOME = { uk: new Set(['England', 'Scotland', 'Wales', 'Northern Ireland', 'Ireland']), fr: new Set(['France']) };
export function townsAt(v3, day, hazard, region) {
  const seen = new Set();
  return CITY_DB.filter((c) => AT_HOME[region].has(c.country)).map((c) => ({ ...c, v: v3.at(c.lat, c.lon, day, hazard) })).filter((c) => levelOfScore(c.v)).sort((a, b) => b.v - a.v || a.name.localeCompare(b.name))
    .filter((c) => !seen.has(c.name) && seen.add(c.name)).slice(0, 12);
}
const span = (r, unit) => {
  if (!r || !(r.max > 0)) return '–';
  const [a, b] = [r.min, r.max].map((x) => Math.round(x).toLocaleString('en-GB'));
  return a === b ? `${b} ${unit}` : `${a} to ${b} ${unit}`;
};

/** What the run says of the places where storms are possible, at the hour they are likeliest there, day by day: [name, (day) => words]. */
export function dayFacts(v3) {
  const of = (d) => v3.summary[d.i], sub = (k) => (d) => { const s = of(d); return s?.stormyCells ? `${Math.round(s.sub?.[k] ?? 0)} of 100` : '–'; }, range = (k, unit) => (d) => { const s = of(d); return s?.stormyCells ? span(s.ranges?.[k], unit) : '–'; };
  return [
    ['Share of the area', (d) => { const s = of(d), p = s?.totalCells ? (100 * s.stormyCells) / s.totalCells : 0; return !p ? 'None' : p < 1 ? 'Under 1%' : `${Math.round(p)}%`; }],
    ['Gusts', range('gust', 'mph')], ['Energy for storms (CAPE)', range('cape', 'J/kg')], ['Freezing level', range('freezingLvl', 'm')],
    ['Damaging gusts, score', sub('strongWinds')], ['Flash flooding, score', sub('flashFlood')], ['Rotating storms (supercells), score', sub('supercell')],
  ];
}

/** The run's three days side by side, and the towns with the highest scores on the day on show. */
export function V3Days({ v3, day, hazard, region, onPlace }) {
  const towns = useMemo(() => townsAt(v3, day, hazard, region), [v3, day, hazard, region]), name = V3_HAZARDS.find((h) => h.id === hazard).name;
  const row = (label, cell) => <tr key={label}><td className="is-main">{label}</td>{v3.days.map((d) => <td key={d.date}>{cell(d)}</td>)}</tr>;
  const head = <thead><tr><th />{v3.days.map((d) => <th key={d.date} className={d.i === day ? 'is-on' : ''}>{dayShort(d.date)}</th>)}</tr></thead>;
  return (
    <>
      <h2>Day by day</h2>
      <p>The highest level each day, anywhere on the map, with its score out of 100.</p>
      <table className="sf-table is-grid">{head}<tbody>{V3_HAZARDS.map((h) => row(h.name, (d) => <Score v={v3.scoreOf(d.i, h.id)} />))}</tbody></table>
      <h3>Where storms are possible</h3>
      <p>What the air is like there at the hour storms are likeliest.</p>
      <table className="sf-table">{head}<tbody>{dayFacts(v3).map(([label, cell]) => row(label, cell))}</tbody></table>
      <p className="is-small">The ranges leave out the lowest and the highest 5% of places.</p>
      <h3>{`${name}: towns with the highest scores`}</h3>
      <p>{dayLong(v3.days[day].date)}</p>
      {towns.length ? (
        <table className="sf-table"><tbody>
          {towns.map((c) => { const l = levelOfScore(c.v); return <tr key={c.name}><td className="is-main"><button type="button" className="sf-link" onClick={() => onPlace(c)}>{c.name}</button></td><td>{c.country}</td><td><i className="sf-dot" style={{ background: l.colour }} aria-hidden="true" />{l.word}</td><td>{Math.round(c.v)}</td></tr>; })}
        </tbody></table>
      ) : <p>No town reaches the lowest level on this day.</p>}
    </>
  );
}

/* the forecasts a run was made from, under their own names (the run's `models`) */
const MADE_FROM = { ukv_aws: 'UKV (Met Office, 2 km)', mo_global_aws: 'Met Office Global', ifs_aws: 'ECMWF IFS', ifs_ens_aws: 'ECMWF IFS ensemble', aifs_aws: 'ECMWF AIFS', aifs_ens_aws: 'ECMWF AIFS ensemble', gfs_aws: 'NOAA GFS', gefs_aws: 'NOAA GEFS ensemble' };
export const madeFrom = (run) => (run?.models || []).map((m) => MADE_FROM[m]).filter(Boolean);
/** What the scores mean, what each level can bring (`levels`: the words by the names the levels have inside the model), and what the run was made from. */
const INSIDE = ['Very Low', 'Low', 'Marginal', 'Slight', 'Moderate', 'High'];
export function V3Words({ hazard, levels, run }) {
  const made = madeFrom(run);
  return (
    <>
      <h2>{V3_HAZARDS.find((h) => h.id === hazard).name}</h2>
      <KeyWords engine="v3" />
      <h3>What each level can bring</h3>
      <table className="sf-table"><tbody>{V3_LOOK.key.map((k, i) => <tr key={k.label}><td className="is-main"><i className="sf-dot" style={{ background: `rgb(${k.rgb.join(',')})` }} aria-hidden="true" />{k.label}</td><td>{levels[INSIDE[i]]}</td></tr>)}</tbody></table>
      <h3>How it is made</h3>
      <p>TCM V3 runs twice a day, for three days ahead, on points about 40 km apart. Each day is given as a whole.</p>
      {made.length > 0 && <p>This run was made from <span>{made.join(', ')}</span>.</p>}
      {run?.builtAt && <p>{`Made at ${runWhen(run.builtAt)}, UK time.`}</p>}
    </>
  );
}
