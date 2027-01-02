/* TCM Verification: each finished day, the thunderstorm risk TCM NOVA gave for the whole day with the
   lightning recorded that day on top: for the UK & Ireland (the Main Run) or for Europe (?area=europe).

   The forecast is the run made the evening before (the first run of the day where there is none);
   any other Main Run that covered the day can be picked instead. server/tcmArchive/verify.js works
   out, per risk level, the area it covered, the strikes that fell inside it and how much of it saw
   lightning near by. What a run's day map says, and so what it is checked against, changed on 23
   December 2026: a result carries its `field`, `near_km`, which strikes counted (`strikes.net`), and
   whether its levels are the risk's (`risk`) or those of the older chance of lightning within 10 km.

   Europe (2 January 2027) is checked the same way, by server/tcmArchive/verifyEurope.js: its run's map north of 34 N. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Target, Zap, ChevronLeft, ChevronRight, Loader2, CloudLightning, Info } from 'lucide-react';
import { useTheme } from '@/components/ThemeContext';
import VfPage, { Stat } from '@/components/verification/VfPage';
import VfMap, { strikeColour } from '@/components/verification/VfMap';
import { loadEurope, loadLand, mercator, traceRings } from '@/components/verification/landOutline';
import { archiveJson, checkedLook, europeOnly, europeStrikes, fetchField, valueAt, LEVEL, levelColour, fetchStrikes, london, hhmm, dayShort, dayLong } from '@/components/verification/novaMaps';
import { useMapStyle } from '@/components/tcm/mapStyle';
import { STYLES, boxAt, paint, ready } from '@/lib/outlookPaint';
import { AREAS } from '@/lib/stormArea';
import { levelOfRisk } from '@/lib/stormRisk';
import { readField, tally } from '@/lib/novaRuns';
import { partOf } from '@/lib/novaAreas';

/* the map a result was worked out from: the risk, or for a run from before 23 December 2026 its chance of lightning within 10 km */
const mapOf = (v) => (v.risk ? 'risk' : v.field || 'p_lightning');
const inEurope = (v) => v.area === 'europe';
const runOf = (v) => ({ run_id: v.run.run_id, product: inEurope(v) ? 'europe' : 'main', archive: true, grid: v.run.grid, fields: { risk: v.risk } });
const dayMap = (v) => fetchField(runOf(v), mapOf(v), { day: v.date }).then((d) => (inEurope(v) ? europeOnly(d, v.run.grid) : d));
const netOf = (v) => v?.strikes?.net || 'mo';
const near = (km) => (km === 40 ? '25 miles' : `${km} km`);
/* the lightning drawn on a day's map, or its small one */
const dayStrikes = (v, size) => (inEurope(v) ? europeStrikes(v.date, size) : fetchStrikes(v.date, undefined, netOf(v)));

/* a day's small map: TW pixels wide. Of Europe's run only the part that is on it is made ready (metres on the run's own map) */
const TW = 228;
const small = (box, more) => {
  const [[south, west], [north, east]] = box, { at, h } = boxAt(box, TW);
  return { at, h, P: mercator({ west, east, north, south }, TW, h), ...more };
};
const SMALL = {
  uk: small(AREAS.uk.box, { land: loadLand, map: async (v) => [await dayMap(v), v.run.grid] }),
  europe: small([[33.5, -25], [71.5, 45]], {
    land: loadEurope,
    map: async (v) => {
      const { grid, cut } = partOf(v.run.grid, { x0: 1150000, y0: 1160000, nx: 635, ny: 454 });
      return [cut(europeOnly(await readField(runOf(v), mapOf(v), { day: v.date }), v.run.grid)), grid];          // (not kept: a month of whole maps would be 100 MB)
    },
  }),
};

/* Europe's map, and the line its check ends at: a little of the land south of it shows that it goes on */
const EUROPE_VIEW = [[32.3, -11], [66.5, 33]], EUROPE_EDGE = { lat: 34, west: -46, east: 62, lon: -4, text: 'Checked north of this line' };

const CSS = `
.tv-detail { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(320px, 1fr); gap: 16px; padding: 14px; }
.tv-side { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.tv-table { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
.tv-table th { text-align: left; font-size: 10.5px; font-weight: 750; letter-spacing: .08em; text-transform: uppercase; color: var(--ad-text-dim); padding: 0 8px 8px; }
.tv-table td { padding: 8px; border-top: 1px solid var(--ad-border); white-space: nowrap; }
.tv-table td:first-child { padding-left: 0; } .tv-table th:first-child { padding-left: 0; }
.tv-table td small { color: var(--ad-text-dim); margin-left: 4px; }
.tv-bar { position: relative; height: 6px; border-radius: 4px; background: var(--ad-surface3); overflow: hidden; margin-top: 4px; min-width: 70px; }
.tv-bar i { position: absolute; inset: 0 auto 0 0; border-radius: 4px; background: var(--k); }
.tv-sum { padding: 13px 15px; border-radius: 16px; background: var(--ad-surface3); border: 1px solid var(--ad-border); font-size: 13.5px; line-height: 1.55; }
.tv-sum b { color: var(--ad-text); }
.tv-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; padding: 14px; }
.tv-card { display: flex; flex-direction: column; padding: 0; border-radius: 18px; overflow: hidden; cursor: pointer; font: inherit; text-align: left; color: var(--ad-text);
  background: var(--ad-surface3); border: 1px solid var(--ad-border); transition: border-color .15s, transform .15s, box-shadow .15s; }
.tv-card:hover { transform: translateY(-1px); border-color: var(--ad-border3); }
.tv-card.on { border-color: var(--c); box-shadow: 0 0 0 1px var(--c); }
.tv-card canvas { display: block; width: 100%; height: auto; background: var(--ad-surface3); }
.tv-card > div { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 6px; }
.tv-card b { font-size: 14px; }
.tv-card small { font-size: 12px; color: var(--ad-text-dim); }
.tv-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.tv-dot { display: inline-block; width: 9px; height: 9px; border-radius: 3px; flex: none; }
.tv-split { display: flex; height: 6px; border-radius: 4px; overflow: hidden; background: var(--ad-surface2); }
.tv-split i { display: block; height: 100%; }
.tv-areas { margin-top: 16px; }
.tv-areas button { padding: 8px 16px; font-size: 13.5px; }
@media (max-width: 1050px) { .tv-detail { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 640px) { .tv-detail, .tv-grid { padding: 8px; } .tv-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; } .tv-card > div { padding: 8px 9px 10px; }
  .tv-table th { padding: 0 5px 8px; letter-spacing: .04em; } .tv-table td { padding: 8px 5px; } .tv-table :is(th, td):last-child { padding-right: 0; } .tv-bar { min-width: 56px; } }
`;

const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
/* "24 December" */
const dayMonth = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
/* a share that is not quite all, or not quite none, is not rounded to it */
const share = (x) => (x == null ? '—' : x < 1 && x >= 0.995 ? 'over 99%' : x > 0 && x < 0.005 ? 'under 1%' : pct(x));
const km2 = (a) => (a >= 1e6 ? `${(a / 1e6).toFixed(1)} million km²` : a >= 1e4 ? `${Math.round(a / 1000).toLocaleString()}k km²` : `${a.toLocaleString()} km²`);
/* whether a run was made on a day itself, not before it */
const madeOn = (c, date) => new Date(c.init_utc).toLocaleDateString('en-CA', { timeZone: 'Europe/London' }) === date;
const runName = (c) => `${london(c.init_utc, { weekday: 'short', day: 'numeric', month: 'short' })} ${hhmm(c.init_utc)}`;

/** What the day's numbers say, in a sentence or two. */
function summary(v) {
  const n = v.strikes.on_grid, ts = v.levels[0], mr = v.levels[1];
  if (!v.strikes.data) return <>There is no lightning record for this day, so it cannot be checked.</>;
  if (!n) {
    return ts.area_km2
      ? <>No lightning was recorded on the map. The outlook had <b>{km2(ts.area_km2)}</b> at Low or above{mr.area_km2 ? <>, <b>{km2(mr.area_km2)}</b> of it Marginal or higher</> : null}: a false alarm.</>
      : <>No lightning was recorded and the outlook had no risk area: a quiet day called right.</>;
  }
  return (
    <>
      <b>{mr.strikes.toLocaleString()}</b> of the <b>{n.toLocaleString()}</b> strikes ({pct(mr.strikes_frac)}) fell inside the Marginal-or-higher area,
      and <b>{ts.strikes.toLocaleString()}</b> ({pct(ts.strikes_frac)}) inside any risk area.
      {mr.area_km2 ? <> Lightning came within {near(v.near_km)} of <b>{pct(mr.lit_frac)}</b> of the Marginal area.</> : <> The outlook had no Marginal area.</>}
    </>
  );
}

/* a day's small map: land, the combined risk in levels, the strikes */
function Thumb({ v, dark }) {
  const ref = useRef(null), S = SMALL[inEurope(v) ? 'europe' : 'uk'], TH = S.h;
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { rootMargin: '300px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!seen || !v.run) return undefined;
    let alive = true;
    Promise.all([
      S.land(),
      S.map(v),
      v.strikes.on_grid ? dayStrikes(v, 'small') : Promise.resolve({ strikes: [] }),
    ]).then(([land, [data, grid], s]) => {
      if (!alive || !ref.current) return;
      const cv = ref.current, ctx = cv.getContext('2d');
      const { P } = S;
      ctx.fillStyle = dark ? '#0c1524' : '#dde7f2';
      ctx.fillRect(0, 0, TW, TH);
      ctx.fillStyle = dark ? '#1b2637' : '#ffffff';
      traceRings(ctx, land.context, P, 0.8); ctx.fill();
      traceRings(ctx, land.counties, P, 0.8); ctx.fill();
      ctx.drawImage(paint(ready(data, grid, checkedLook(v), { style: 'outlook' }), S.at, TW, TH, { line: 1.1 }), 0, 0);
      ctx.strokeStyle = dark ? 'rgba(226,232,240,.35)' : 'rgba(15,23,42,.3)';
      ctx.lineWidth = 0.5;
      traceRings(ctx, land.counties, P, 0.8); ctx.stroke();
      const st = s.strikes, t0 = st[0]?.[0], span = Math.max((st.at(-1)?.[0] ?? 0) - t0, 1);
      for (const [t, la, lo] of st) {
        const [x, y] = P(lo, la);
        ctx.fillStyle = strikeColour((t - t0) / span);
        ctx.fillRect(x - 1, y - 1, 2, 2);
      }
    }).catch(() => {});
    return () => { alive = false; };
  }, [seen, v, dark]); // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={ref} width={TW} height={TH} style={{ aspectRatio: `${TW} / ${TH}` }} aria-hidden="true" />;
}

function DayCard({ v, area, on, onPick, dark }) {
  if (v.pending) {
    return <div className="tv-card"><div className="vf-skel" style={{ aspectRatio: `${TW} / ${SMALL[area].h}`, borderRadius: 0 }} /><div><b>{dayShort(v.date)}</b><small>Being worked out…</small></div></div>;
  }
  const L = LEVEL[v.peak.level], n = v.strikes.on_grid;
  const mr = v.levels[1].strikes, ts = v.levels[0].strikes;
  return (
    <button type="button" className={`tv-card${on ? ' on' : ''}`} onClick={onPick}>
      <Thumb v={v} dark={dark} />
      <div>
        <div className="tv-row"><b>{dayShort(v.date)}</b><span style={{ flex: 1 }} /><span className="vf-chip"><i className="tv-dot" style={{ background: levelColour(L, L ? 1 : 0.4) }} />{L ? L.word : 'No risk'}</span></div>
        <small><Zap style={{ width: 12, height: 12, verticalAlign: -2, color: '#facc15' }} /> {v.strikes.data ? `${n.toLocaleString()} strike${n === 1 ? '' : 's'}` : 'no lightning record'}{n ? ` · ${pct(v.levels[1].strikes_frac)} inside Marginal+` : ''}</small>
        {n > 0 && (
          <div className="tv-split" title="Strikes inside Marginal or higher · inside Low only · outside the outlook">
            <i style={{ width: `${(mr / n) * 100}%`, background: LEVEL.MRGL.colour }} />
            <i style={{ width: `${((ts - mr) / n) * 100}%`, background: LEVEL.TSTM.colour }} />
          </div>
        )}
      </div>
    </button>
  );
}

function DayDetail({ date, area, run, setRun, dark, prev, next, go }) {
  const europe = area === 'europe';
  const [v, setV] = useState(null);
  const [waiting, setWaiting] = useState(false);            // the server is still working this run's day out
  const [err, setErr] = useState(null);
  const [data, setData] = useState(null);
  const [strikes, setStrikes] = useState(null);
  const [show, setShow] = useState(true);
  const [style, setStyle] = useMapStyle();
  const [hover, setHover] = useState(null);

  useEffect(() => {
    let alive = true, timer = null;
    setV(null); setErr(null); setData(null); setWaiting(false);
    const q = new URLSearchParams({ ...(europe && { area }), ...(run && { run }) }).toString();
    const load = () => archiveJson(`/api/tcm-archive/verification/${date}${q ? `?${q}` : ''}`).then((x) => {
      if (!alive) return;
      setWaiting(!!x.pending);
      if (x.pending) timer = setTimeout(load, 2500); else setV(x);
    }).catch(() => { if (alive) setErr('This day could not be loaded.'); });
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [date, area, run]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!v) return undefined;
    let alive = true;
    dayMap(v)
      .then((d) => { if (alive) setData(d); }).catch(() => { if (alive) setErr('The forecast map could not be loaded.'); });
    return () => { alive = false; };
  }, [v, date]);
  const net = v ? netOf(v) : null, settled = v?.final;
  useEffect(() => {
    if (!net) return undefined;
    let alive = true;
    setStrikes(null);
    dayStrikes({ date, area, strikes: { net } }, 'map').then((s) => { if (alive) setStrikes(s); }).catch(() => { if (alive) setStrikes({ strikes: [], total: 0 }); });
    return () => { alive = false; };
  }, [date, area, net, settled]);

  const grid = v?.run.grid;
  const field = useMemo(() => (data && grid ? ready(data, grid, checkedLook(v), { style }) : null), [data, grid, style, v]);
  const read = hover && data && grid ? valueAt(data, grid, hover[0], hover[1]) : null;
  const L = v ? LEVEL[v.peak.level] : null, levelAt = (x) => (v.risk ? levelOfRisk(x) : LEVEL[[...v.levels].reverse().find((l) => x >= l.p)?.key]);

  return (
    <section className="vf-glass vf-card">
      <div className="vf-head is-day"><CloudLightning />
        <h2>{dayLong(date)}</h2>
        {v && <span className="vf-chip"><i className="tv-dot" style={{ background: levelColour(L, L ? 1 : 0.4) }} />{L ? `${L.word} risk` : 'No risk'}</span>}
        <span className="vf-sp" />
        <button type="button" className="vf-btn is-icon" disabled={!prev} onClick={() => go(prev)} aria-label="Day before"><ChevronLeft /></button>
        <button type="button" className="vf-btn is-icon" disabled={!next} onClick={() => go(next)} aria-label="Day after"><ChevronRight /></button>
      </div>
      {err && <div className="vf-body"><div className="vf-error">{err}</div></div>}
      {!err && (
        <div className="tv-detail">
          <div style={{ position: 'relative', minWidth: 0 }}>
            <VfMap dark={dark} style={style} field={field} strikes={show ? strikes?.strikes : null} fit={europe ? EUROPE_VIEW : undefined} edge={europe ? EUROPE_EDGE : null} onHover={(la, lo) => setHover(la == null ? null : [la, lo])} height="min(70vh, 660px)" />
            {hover && read != null && <div className="vf-read"><b>{levelAt(read) ? `${levelAt(read).word} risk` : 'No risk'}</b>{v.risk ? '' : ` · chance of lightning ${pct(read)}`}</div>}
            {(!field || strikes === null) && <div className="vf-busy"><Loader2 className="vf-spin" />{waiting ? 'Being worked out…' : 'Loading'}</div>}
          </div>
          <div className="tv-side">
            <div>
              <label className="vf-label" htmlFor="tv-run">Forecast from the run made</label>
              <select id="tv-run" className="vf-input" value={v?.run.run_id || ''} onChange={(e) => setRun(e.target.value === v?.default_run ? null : e.target.value)} disabled={!v}>
                {(v?.choices || []).map((c) => (
                  <option key={c.run_id} value={c.run_id}>{runName(c)}{c.run_id !== v.default_run ? '' : madeOn(c, date) ? ' · the first of the day (default)' : ' · the day before (default)'}{c.complete ? '' : ' · part of the day'}</option>
                ))}
              </select>
            </div>
            <div className="tv-row">
              <div className="vf-seg" role="radiogroup" aria-label="Style">
                {STYLES.map((s) => <button key={s.id} type="button" role="radio" aria-checked={style === s.id} title={s.note} className={style === s.id ? 'on' : ''} onClick={() => setStyle(s.id)}>{s.name}</button>)}
              </div>
              <button type="button" className={`vf-btn${show ? ' is-on' : ''}`} style={{ '--c': '#facc15' }} onClick={() => setShow((s) => !s)} aria-pressed={show}><Zap />Strikes{strikes ? ` · ${(europe ? strikes.total : strikes.strikes.length).toLocaleString()}` : ''}</button>
            </div>
            {!v && <div className="vf-skel" style={{ height: 240 }} />}
            {v && (
              <>
                <div className="vf-stats" style={{ marginTop: 0, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                  <Stat label="In the forecast area" value={v.strikes.data ? v.strikes.on_grid.toLocaleString() : '—'} note={v.strikes.total !== v.strikes.on_grid ? `strikes; ${v.strikes.total.toLocaleString()} recorded in all` : `strikes · ${v.strikes.source}`} />
                  <Stat label="Inside Marginal+" value={pct(v.levels[1].strikes_frac)} note={`${v.levels[1].strikes.toLocaleString()} strikes`} />
                </div>
                <div className="tv-sum">{summary(v)}{v.strikes.data && v.strikes.gap_h > 0 && ` No lightning could be recorded in ${v.strikes.gap_h} hour${v.strikes.gap_h === 1 ? '' : 's'} of this day, so some strikes are missing.`}</div>
                <table className="tv-table">
                  <thead><tr><th>Level</th><th>Area</th><th>Strikes inside</th><th>Saw lightning</th></tr></thead>
                  <tbody>
                    {v.levels.map((x) => {
                      const Lx = LEVEL[x.key];
                      return (
                        <tr key={x.key}>
                          <td><span className="vf-chip"><i className="tv-dot" style={{ background: Lx.colour }} />{Lx.word}</span></td>
                          <td>{x.area_km2 ? km2(x.area_km2) : '—'}</td>
                          <td>{x.strikes.toLocaleString()}<small>{pct(x.strikes_frac)}</small><div className="tv-bar" style={{ '--k': Lx.colour }}><i style={{ width: `${(x.strikes_frac || 0) * 100}%` }} /></div></td>
                          <td>{x.area_km2 ? pct(x.lit_frac) : '—'}<div className="tv-bar" style={{ '--k': Lx.colour }}><i style={{ width: `${(x.lit_frac || 0) * 100}%` }} /></div></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="vf-note" style={{ margin: 0 }}>
                  <Info style={{ width: 13, height: 13, verticalAlign: -2 }} /> The map is from the run made {runName(v.run)}, {v.same_day ? 'on the day itself' : `${v.run.lead_h} hours before the day began`}:
                  {' '}{v.risk ? 'the risk at any time of the day, from the chances of lightning and of severe storms within 25 miles.' : 'the chance of lightning within 10 km, the highest each place reached in any three hours of the day (the way maps were made until 23 December 2026).'} {v.strikes.from_utc ? `Only lightning after ${hhmm(v.strikes.from_utc)} counts, when the run was made. ` : ''}<b>Strikes inside</b> is how much of the day’s lightning each level caught;
                  <b> saw lightning</b> is how much of the level had a strike within {near(v.near_km)}. {v.final ? '' : 'The day’s lightning is still settling, so these can change for a few hours.'}
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export default function TCMVerification() {
  const { isDark } = useTheme();
  const [params, setParams] = useSearchParams();
  const [days, setDays] = useState(null);
  const [err, setErr] = useState(null);
  const top = useRef(null);
  const area = params.get('area') === 'europe' ? 'europe' : 'uk', europe = area === 'europe';
  const date = params.get('date');
  const run = params.get('run');

  useEffect(() => {
    let alive = true, timer = null;
    setDays(null); setErr(null);
    const load = () => archiveJson(`/api/tcm-archive/verification${europe ? '?area=europe' : ''}`).then((r) => {
      if (!alive) return;
      setDays(r.days);
      if (r.days.some((d) => d.pending)) timer = setTimeout(load, 8000);
    }).catch(() => { if (alive) setErr('Verification could not be loaded.'); });
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [europe]);

  const ready = useMemo(() => (days || []).filter((d) => !d.pending), [days]);
  const current = date && days?.some((d) => d.date === date) ? date : ready[0]?.date || null;
  const i = days ? days.findIndex((d) => d.date === current) : -1;
  const go = (d, scroll = false) => {
    setParams((p) => { const n = new URLSearchParams(p); n.set('date', d); n.delete('run'); return n; }, { replace: true });
    if (scroll) top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const setArea = (a) => setParams((p) => { const n = new URLSearchParams(p); if (a === 'uk') n.delete('area'); else n.set('area', a); n.delete('run'); return n; }, { replace: true });
  const setRun = (r) => setParams((p) => { const n = new URLSearchParams(p); if (r) n.set('run', r); else n.delete('run'); return n; }, { replace: true });

  const T = useMemo(() => tally(ready), [ready]);

  const numbers = days && ready.length > 0 && (
    <>
      <div className="vf-stats">
        <Stat label="Days checked" value={T.all.days} note={`${T.all.lit} with lightning`} />
        <Stat label="Strikes" value={T.now.strikes.toLocaleString()} note={T.since ? `in the forecast area since ${dayMonth(T.since)}` : 'in the forecast area'} />
        <Stat label="Inside any risk" value={share(T.now.any)} note="Low or above" />
        <Stat label="Inside Marginal+" value={share(T.now.marginal)} note={T.since ? 'of these strikes' : 'of all the strikes'} />
      </div>
      <p className="vf-note" style={{ margin: '10px 0 0' }}>
        {T.now.seen != null && `Lightning came within ${near(T.now.near)} of ${share(T.now.seen)} of the area given any risk.`}
        {T.since && <>{' '}{`Counted for TCM NOVA as it is now, in use since ${dayMonth(T.since)}. The versions before it had ${share(T.before.any)} of ${T.before.strikes.toLocaleString()} strikes inside any risk, over ${T.before.days} days.`}</>}
      </p>
    </>
  );
  const hero = (
    <>
      <div className="vf-seg tv-areas" role="radiogroup" aria-label="Area">
        {['uk', 'europe'].map((a) => <button key={a} type="button" role="radio" aria-checked={area === a} className={area === a ? 'on' : ''} onClick={() => setArea(a)}>{AREAS[a].name}</button>)}
      </div>
      {numbers}
      {europe && (
        <p className="vf-note" style={{ margin: '10px 0 0' }}>
          Europe here is everything north of 34° north, with the Atlantic beside it. Less lightning is picked up over the far Atlantic, North Africa and east of the Black Sea, so some strikes there are missing. TCM NOVA’s maps for Europe began on 22 December 2026.
        </p>
      )}
    </>
  );

  return (
    <VfPage title="TCM Verification" accent="#facc15" accent2="#f97316" css={CSS} hero={hero}
      lede="Each finished day: the thunderstorm risk TCM NOVA gave for the whole day, with the lightning recorded that day drawn over it. How much of the lightning fell inside the risk areas, and how much of the risk areas saw any.">
      {err && <div className="vf-error">{err}</div>}
      {!err && days === null && <div className="vf-skel" style={{ height: 420, borderRadius: 24 }} />}
      {!err && days?.length === 0 && (
        <section className="vf-glass vf-card"><div className="vf-empty"><Target /><b>No finished days yet</b><p>Each day is checked once it is over and the run that forecast it is in the TCM Archive.</p></div></section>
      )}
      {current && (
        <div ref={top} style={{ scrollMarginTop: 80 }}>
          <DayDetail key={`${area}|${current}`} date={current} area={area} run={run} setRun={setRun} dark={isDark}
            prev={days[i + 1]?.date} next={i > 0 ? days[i - 1].date : null} go={(d) => go(d)} />
        </div>
      )}
      {days?.length > 0 && (
        <section className="vf-glass vf-card">
          <div className="vf-head"><Target /><h2>Every day</h2><small>{days.length} day{days.length === 1 ? '' : 's'}, newest first</small></div>
          <div className="tv-grid">
            {days.map((d) => <DayCard key={`${area}|${d.date}`} v={d} area={area} on={d.date === current} dark={isDark} onPick={() => go(d.date, true)} />)}
          </div>
        </section>
      )}
    </VfPage>
  );
}
