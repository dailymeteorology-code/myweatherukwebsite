/* What MWUK FROST's view shows beside its map, the same on a computer (pages/TCMFrost.jsx) and on a phone
   (components/tcm/TCMScreen.jsx): a spot's ten days, snow by place, how the model works and what went into the run.
   Their look is frost.css: put them inside .fr-vars (with .fr-light on a light page). */
import { useImmersive } from '@/components/app/immersive';
import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { ChevronRight, Loader2, X } from 'lucide-react';
import { aChance, SNOW_RISK_LEVELS, snowRiskLevel, cmText } from '@/lib/frostKey';
import { runWhen } from '@/lib/runWords';
import { clock, dateShort, dayLetter, dayName, londonDay, onDay, pct, settles } from './frostModel';
import './frost.css';

/* the chance of snow each period (coloured by its risk), through a spot's ten days */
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
          className={lv ? undefined : s.chance >= 1 ? 'fr-bar-slight' : 'fr-bar-none'} fill={lv ? lv.colour : undefined}><title>{`${dateShort(s.t)} ${clock(s.t)}: ${pct(s.chance)} chance of snow${lv ? `, ${lv.name} risk` : ''}`}</title></rect>;
      })}
    </svg>
  );
}
/* the snowiest of a place's days: the highest risk, then the best chance of 1 cm */
const worstDay = (days) => days.reduce((a, b) => (!a || b.risk > a.risk || (b.risk === a.risk && b.p1 > a.p1) ? b : a), null);

/* from today on, ten at most: a run's last hours can start an eleventh */
const tenDays = (days, today) => (days || []).filter((d) => d.date >= today).slice(0, 10);

/* a spot's ten days. pick: { lat, lon, name? } */
export function PointBody({ pick, europe = false, point: { data: point, loading, error } }) {
  const today = londonDay(Date.now());
  const days = tenDays(point?.days, today);
  const worst = worstDay(days), wlv = worst && snowRiskLevel(worst.risk);
  if (loading) return <p className="fr-note"><Loader2 size={14} className="fr-spin" /> Loading the ten days…</p>;
  if (error) return <p className="fr-note">{error}</p>;
  if (!point) return <p className="fr-note">{europe ? 'MWUK FROST covers the land of Europe: pick a spot on land.' : 'MWUK FROST covers the land of the UK and Ireland: pick a spot on land.'}</p>;
  return (
    <>
      <p className="fr-lead">{wlv ? `A ${wlv.name.toLowerCase()} risk of snow ${onDay(worst.date, today)}: ${aChance(pct(worst.p1))} chance of 1 cm or more${worst.cm >= 0.2 ? `, ${cmText(worst.cm)} expected` : ''}.`
        : days.some((d) => d.p0 >= 5) ? 'Little chance of snow in the next ten days.' : 'No snow expected in the next ten days.'}</p>
      <p className="fr-cap">The chance of snow falling, through the ten days</p>
      <Bars point={point} />
      <div className="fr-list">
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
      <p className="fr-note">{`Each day is 00:00 to 24:00. ${settles(point) ? 'The amounts are new snow that settles, after what melts on warm or wet ground.' : 'The amounts are fresh snow falling, not the depth lying.'}`}</p>
      <Link className="fr-go" to={`/LocationWeather?lat=${pick.lat.toFixed(4)}&lon=${pick.lon.toFixed(4)}${pick.name ? `&name=${encodeURIComponent(pick.name)}` : ''}`}>The full forecast for here <ChevronRight size={16} /></Link>
    </>
  );
}
const coords = (p) => `${p.lat.toFixed(2)}°N ${Math.abs(p.lon).toFixed(2)}°${p.lon < 0 ? 'W' : 'E'}`;
export const pickTitle = (p) => p.name || coords(p);
export const pickSub = (p) => `${p.name ? coords(p) : 'The spot you picked'}${p.z > 0 ? ` · about ${Math.round(p.z / 10) * 10} m up` : ''}`;

/* towns and snowy spots, each a row with its ten days as a strip of colour and its snowiest day in words */
export function PlacesList({ rows, onPick }) {
  const today = londonDay(Date.now());
  if (!rows) return <p className="fr-note"><Loader2 size={14} className="fr-spin" /> Loading the places…</p>;
  const dates = tenDays(rows.find((r) => r.p)?.p.days, today).map((d) => d.date);
  const cols = { gridTemplateColumns: `repeat(${dates.length || 1}, 1fr)` };
  return (
    <>
      <div className="fr-list">
        <div className="fr-place is-head" aria-hidden="true">
          <span />
          <span className="fr-strip" style={cols}>{dates.map((d) => <em key={d}>{dayLetter(d)}</em>)}</span>
          <span />
        </div>
        {rows.map((row) => {
          const ds = tenDays(row.p?.days, today);
          const w = worstDay(ds), lv = w && snowRiskLevel(w.risk);
          const sl = ds.reduce((x, y) => (!x || y.p0 > x.p0 ? y : x), null);    // with no risk: the day a dusting is likeliest
          const said = !row.p ? 'No forecast here' : lv ? `${lv.name} risk ${onDay(w.date, today)}${w.cm >= 0.5 ? ` · ${cmText(w.cm)}` : ''}` : sl && sl.p0 >= 5 ? `Slight chance ${onDay(sl.date, today)}` : 'No snow expected';
          return (
            <button key={row.name} type="button" className="fr-place" onClick={() => onPick({ lat: row.lat, lon: row.lon, name: row.name })} aria-label={`${row.name}: ${said}. Its ten days.`}>
              <span className="fr-place-name"><b>{row.name}</b><small>{said}</small></span>
              <span className="fr-strip" style={cols}>
                {dates.map((d) => {
                  const x = ds.find((y) => y.date === d), l = x && snowRiskLevel(x.risk);
                  return <i key={d} style={l ? { background: l.colour } : undefined} className={!l && x?.p0 >= 5 ? 'is-slight' : ''}
                    title={!x ? '' : [dayName(d, today), l && `${l.name} risk`, x.cm != null && (x.cm < 0.2 ? 'No snow expected' : `${cmText(x.cm)} of snow`), `1 cm or more: ${pct(x.p1)}`].filter(Boolean).join(' · ')} />;
                })}
              </span>
              <ChevronRight size={16} className="fr-chev" aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <div className="fr-legend">
        {SNOW_RISK_LEVELS.map((l) => <span key={l.level}><i style={{ background: l.colour }} />{l.name}</span>)}
        <span><i className="is-slight" />Slight chance</span>
      </div>
    </>
  );
}

/* how the model works, and what each level means */
export function HowBody({ run }) {
  const settling = !run || settles(run), europe = run?.region === 'europe';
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
      {settling ? (
        <>
          <h3>The forecasts</h3>
          <p>{`The Met Office UKV (2 km, its last four runs) and Global, the German weather service’s ICON-D2 and ICON-EU, ECMWF’s IFS and AIFS, and NOAA’s GFS, with the ECMWF IFS (50 members), ECMWF AIFS (50), ICON-EU (40) and NOAA GEFS (30) ensembles: ${run ? `${run.members} forecasts in this run` : 'about 180 forecasts a run'}, all public open data. Where a run stops short of ten days, the same model’s last longer one carries it on.`}</p>
          <h3>Rain or snow</h3>
          <p>{europe ? 'Each forecast is brought down to every 5 km of Europe, at the real height of the ground.' : 'Each forecast is brought down to every 2 km of the UK and Ireland, at the real height of the ground.'} Rules fitted to what 1,100 European airports reported then say how likely rain, sleet and snow are, model by model: near freezing some make too much snow, others too little.</p>
          <h3>What settles</h3>
          <p>The amounts are new snow that settles. How deep it lies, how it packs down, and how it melts in mild air, sun, rain or on warm ground were fitted to 110,000 days of snow depth at weather stations.</p>
          <h3>Blended</h3>
          <p>The UKV and ICON-D2 lead the first two days, the ensembles carry the spread later. Near freezing a forecast counts partly as rain and partly as snow, as often as its rule has come true. The chance of snow is the share of forecasts with at least 0.2 cm; the amount is their probability-matched mean (the pattern of the average, the amounts of the forecasts themselves); the risk comes from the chances of 24-hour totals.</p>
          {europe && (<><h3>The UK and Ireland</h3><p>Over the UK and Ireland this map shows the UK’s own run, so a place reads the same on both maps.</p></>)}
          <h3>What snow needs</h3>
          <p>The maps of cold, moisture and lift are made from the whole depth of the air over Europe, every 10 km, in ICON-EU, ECMWF’s IFS and AIFS, the Met Office Global and GFS. They show why it should snow, or why not. The amounts and chances do not depend on them.</p>
          <h3>The time of year</h3>
          <p>How often snow usually falls at a place is worked out from its height, its place on the map and the date, from every fourth day of 2021 to 2025. It is there to compare a forecast with, and does not change it.</p>
          <h3>Honestly</h3>
          <p>The rules were tested on days and winters they had not seen. A smaller version of the whole model, without the German forecasts, was then run for three past days of this winter, and its chances for the next two days were compared with what 895 airports in Europe reported. They came true about as often as they said: of the chances near 20%, 20% came true; of those near 40%, 45%; near 60%, 62%; near 80%, 76%. Brief flurries are seen more often than that, because the chance stands for at least 0.2 cm. Drifting is not in the amounts.</p>
        </>
      ) : (<>
      <h3>The forecasts</h3>
      <p>The Met Office UKV (2 km) and Global, ECMWF’s IFS and AIFS, and NOAA’s GFS, with the ECMWF IFS (50 members), ECMWF AIFS (50) and NOAA GEFS (30) ensembles: {run ? `${run.members} forecasts in this run` : 'about 136 forecasts a run'}, all public open data. Where a model’s 06Z or 18Z run stops short of ten days, its longer run carries it on.</p>
      <h3>Down to 2 km</h3>
      <p>Each forecast is brought down to every 2 km of the UK and Ireland: its temperature moved to the real height of the ground with the model’s own lapse rate, the snow line set by the wet bulb, more snow where hills rise above the model’s smoothed ones, and the snow’s depth from its water by a ratio that depends on the temperature.</p>
      <h3>Blended</h3>
      <p>The UKV leads the first day or two, the ensembles carry the spread later. The chance of snow is the share of forecasts with at least 0.2 cm; the amount is their probability-matched mean (the pattern of the average, the amounts of the forecasts themselves); the risk comes from the chances of 24-hour totals.</p>
      <h3>Honestly</h3>
      <p>MWUK FROST is new and not yet checked against snow that fell: its chances are the forecasts’ own. Amounts are fresh snow falling, not the depth lying, which melting and drifting change.</p>
      </>)}
      <p className="fr-note">The same runs are on <Link to="/ModelData">Model Data</Link> (pick MWUK FROST, or lay its snow over any model with the Snow overlay) and in each place’s <Link to="/LocationWeather">Location Weather</Link>.</p>
    </div>
  );
}

/* the forecasts that went into a run, and the run each came from */
export function SourcesList({ run }) {
  const list = (run?.sources || []).filter((s) => !/_long$/.test(s.name) || s.key === 'ukv');
  if (!list.length) return null;
  return (
    <div className="fr-list">
      {list.map((s) => (
        <div key={s.name} className="fr-row">
          <span className="fr-row-main"><b>{s.label}</b>{s.run && <small>its run of {runWhen(s.run)}</small>}</span>
          <span className="fr-row-val"><b>{s.members}</b><small>{s.members === 1 ? 'forecast' : 'forecasts'}</small></span>
        </div>
      ))}
    </div>
  );
}

/* a phone's sheet, up from the foot of the screen */
export function Sheet({ title, sub, light, onClose, children }) {
  useImmersive(); // the phone's tab bar steps away meanwhile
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
