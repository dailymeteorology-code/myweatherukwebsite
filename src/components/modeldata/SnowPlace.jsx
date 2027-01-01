/* Snow Watch at one place (29 Dec 2026, the user: "make it so you can search up a location and it shows the data for the location"). What every forecast
   brings there is counted on the server (server/snowwatch, /place) and drawn by lib/snowPlace.js, the picture to download included. Until somebody looks
   for a place it shows the first town of the list; the one they choose is kept for their next visit, on their own device only. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import { loadLogo } from './ensemble/save';
import { Canvas, Head, Save, Steps, Strip, fileStamp, pictureFile, useWidth } from './snowParts';
import { KINDS, TALL, clock, islesLand, islesProjection, look, runText, updatedText, yesOf } from '@/lib/snowWatch';
import { PLACE_POSTER, apart, bandsOf, columnAt, columnsOf, driftLayout, drawDrift, drawPlacePoster, drawWays, drawWindow, ifItSnows, modelsOf, paneDay, paneHours, seriesOf, sureWord, wayWords, waysOf, windowLayout } from '@/lib/snowPlace';

const KEEP = 'snowwatch.place';
const kept = () => { try { const p = JSON.parse(localStorage.getItem(KEEP)); return p?.name && Number.isFinite(p.lat) && Number.isFinite(p.lon) ? p : null; } catch { return null; } };

/* the place somebody chose, and every forecast there. `got` holds the numbers together with the watch they belong to, as their lists follow its
   forecasts one by one; `again`: the page's numbers are older than the server's */
export function usePlace(watch, again) {
  const [own, setOwn] = useState(kept), [got, setGot] = useState(null);
  const at = own || watch?.places[0];
  const pick = useCallback((p) => { setOwn(p); try { if (p) localStorage.setItem(KEEP, JSON.stringify(p)); else localStorage.removeItem(KEEP); } catch { /* not kept: no matter */ } }, []);
  const lat = at?.lat, lon = at?.lon, name = at?.name, region = at?.region;
  useEffect(() => {
    if (!watch || lat == null) return undefined;
    const ac = new AbortController();
    let timer = null, tries = 0;
    const load = async () => {
      try {
        const r = await fetch(`/api/snow-watch/place?lat=${lat}&lon=${lon}`, { cache: 'no-store', signal: ac.signal }), j = await r.json().catch(() => ({}));
        if (ac.signal.aborted) return;
        if (r.ok && j.updated === watch.updated && (j.days ? j.days[0] : j).snow.length === watch.lines.length) { setGot({ watch, place: { name, region, lat, lon }, data: j }); return; }
        if (r.ok && j.updated > watch.updated) { again(); return; }                 // the page asks for the newer numbers, and this is asked again with them
        if (r.status === 404) { setGot({ watch, place: { name, region, lat, lon }, err: j.error || 'Snow Watch covers the UK and Ireland.' }); return; }
        throw new Error(`HTTP ${r.status}`);
      } catch {
        if (ac.signal.aborted) return;
        tries += 1;
        if (tries < 4) timer = setTimeout(load, tries * 4000);
        else setGot({ watch, place: { name, region, lat, lon }, err: 'The numbers for this place could not be loaded. Try again in a few minutes.' });
      }
    };
    load();
    return () => { ac.abort(); clearTimeout(timer); };
  }, [watch, lat, lon, name, region, again]);
  return { own, pick, got: got && got.place.lat === lat && got.place.lon === lon ? got : null, name, region };
}

/* the search: towns, villages and postcodes of the UK and Ireland from the site's own place search */
function Box({ t, phone, onPick }) {
  const [q, setQ] = useState(''), [hits, setHits] = useState(null), [dead, setDead] = useState(false), [busy, setBusy] = useState(false), [open, setOpen] = useState(false), [cursor, setCursor] = useState(0), all = useRef(null), field = useRef(null);
  useEffect(() => {
    const s = q.trim();
    if (s.length < 2) { setHits(null); setBusy(false); return undefined; }
    const ac = new AbortController(), timer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/location/search?q=${encodeURIComponent(s)}`, { signal: ac.signal });
        if (!r.ok) throw new Error(`the search answered ${r.status}`);
        const j = (await r.json()).results || [];
        if (!ac.signal.aborted) { setHits(j); setDead(false); setCursor(0); setOpen(true); setBusy(false); }
      } catch { if (!ac.signal.aborted) { setHits([]); setDead(true); setOpen(true); setBusy(false); } }
    }, 160);
    setBusy(true);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [q]);
  useEffect(() => { const off = (e) => { if (!all.current?.contains(e.target)) setOpen(false); }; document.addEventListener('pointerdown', off); return () => document.removeEventListener('pointerdown', off); }, []);
  const take = (h) => { onPick({ name: h.name, region: h.region || '', lat: h.lat, lon: h.lon }); setQ(''); setHits(null); setOpen(false); field.current?.blur(); };
  const key = (e) => {
    if (e.key === 'Escape') { setOpen(false); return; }
    if (!hits?.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); setCursor((c) => (c + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length); }
    if (e.key === 'Enter') { e.preventDefault(); take(hits[cursor]); }
  };
  const list = open && hits != null && q.trim().length >= 2;
  return (
    <div ref={all} style={{ position: 'relative', flex: '1 1 auto', minWidth: 0 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', height: 40, padding: '0 11px', borderRadius: t.flat ? 9 : 999, background: t.track, boxShadow: `inset 0 0 0 1.5px ${t.line}` }}>
        <Search aria-hidden="true" size={16} style={{ color: t.ink2, flexShrink: 0 }} />
        <input ref={field} type="text" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} onFocus={() => setOpen(true)} placeholder={phone ? 'Town or postcode' : 'Search a town, village or postcode'} aria-label="Search a place in the UK or Ireland" role="combobox" aria-expanded={list} aria-controls="snowwatch-places" aria-autocomplete="list" autoComplete="off" spellCheck={false} enterKeyHint="search"
          style={{ flex: 1, minWidth: 0, border: 'none', outline: 'none', background: 'none', color: t.ink, fontSize: phone ? 16 : 14, fontWeight: 600, padding: 0 }} />
        {busy ? <Loader2 className="animate-spin" size={16} style={{ color: t.ink2, flexShrink: 0 }} /> : q && <button type="button" onClick={() => { setQ(''); field.current?.focus(); }} aria-label="Clear search" style={{ border: 'none', background: 'none', padding: 4, cursor: 'pointer', color: t.ink2, display: 'grid' }}><X size={15} /></button>}
      </div>
      {list && (
        <div id="snowwatch-places" role="listbox" aria-label="Places" style={{ position: 'absolute', zIndex: 20, left: 0, right: 0, top: 45, maxHeight: 300, overflowY: 'auto', borderRadius: t.flat ? 10 : 16, padding: 5, background: t.light ? '#FFFFFF' : '#152034', boxShadow: `0 0 0 1px ${t.line}, 0 14px 34px rgba(4,12,28,0.28)` }}>
          {hits.length ? hits.map((h, i) => (
            <button key={`${h.name}${h.lat}${h.lon}`} type="button" role="option" aria-selected={i === cursor} onClick={() => take(h)} onPointerMove={() => setCursor(i)}
              style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', cursor: 'pointer', borderRadius: t.flat ? 7 : 12, padding: '8px 10px', background: i === cursor ? t.track : 'none', color: t.ink, fontSize: 14, fontWeight: 700, lineHeight: 1.3 }}>
              <span translate="no">{h.name}</span>{h.region && <span style={{ display: 'block', fontSize: 12, fontWeight: 550, color: t.ink2 }}>{h.region}</span>}
            </button>
          )) : <p style={{ margin: 0, padding: '9px 10px', fontSize: 13, lineHeight: 1.45, color: t.ink2 }}>{dead ? 'The place search is not answering. Try again in a moment.' : 'No place in the UK or Ireland has this name. Try a nearby town or a postcode.'}</p>}
        </div>
      )}
    </div>
  );
}

/* the chance, in the size it deserves, a word for it, and how much */
function Numbers({ t, phone, simple, cols, pct, fine }) {
  const range = fine ? null : ifItSnows(cols), of = cols.filter((c) => c.snow >= 0.95).length;
  return (
    <div style={{ display: 'flex', gap: '4px 16px', alignItems: 'center', flexWrap: 'wrap' }}>
      <div style={{ fontSize: simple ? (phone ? 74 : 96) : (phone ? 58 : 68), fontWeight: 850, letterSpacing: '-0.035em', lineHeight: 0.95, color: t.ink, fontVariantNumeric: 'tabular-nums' }}>{pct}%</div>
      <div style={{ flex: '1 1 190px', minWidth: 0 }}>
        <b style={{ display: 'block', fontSize: simple ? 19 : 16, fontWeight: 850, lineHeight: 1.25, color: KINDS.snow[t.light ? 'light' : 'dark'][3] }}>{sureWord(pct)}</b>
        <span style={{ display: 'block', fontSize: 13.5, fontWeight: 650, lineHeight: 1.4, color: t.ink }}>{fine ? 'The chance of 1 cm of snow or more settling' : `${of} of ${cols.length} forecasts bring 1 cm of snow or more`}</span>
        {fine && fine.most >= 0.95 && <span style={{ display: 'block', fontSize: 13.5, fontWeight: 650, lineHeight: 1.4, color: t.ink3 }}>{`Best estimate: ${fine.snow < 0.95 ? 'under 1' : Math.round(fine.snow)} cm. It could reach ${Math.round(fine.most)} cm`}</span>}
        {range && <span style={{ display: 'block', fontSize: 13.5, fontWeight: 650, lineHeight: 1.4, color: t.ink3 }}>{range[0] === range[1] ? `If it settles: most likely about ${range[0]} cm` : `If it settles: most likely ${range[0]} to ${range[1]} cm`}</span>}
      </div>
    </div>
  );
}

/* every forecast as a column of snow. The flags and the pointer's words are the page's own, for its languages */
const NAMES = { rain: 'Rain, mm', ice: 'Ice', gust: 'Gusts, mph' };
const one = (v) => (v == null ? null : v < 0.05 ? '0' : v < 1 ? '<1' : String(Math.round(v)));
function Drift({ t, phone, watch, cols, kinds, hot, setHot }) {
  const [ref, W] = useWidth(), [at, setAt] = useState(null), H = phone ? 228 : 262, k = phone ? 0.94 : 1, others = kinds.filter((q) => q !== 'snow');
  const lay = useMemo(() => (W ? driftLayout(cols, W, H, k) : null), [cols, W, H, k]), c = look(t.light);
  const draw = useMemo(() => () => (ctx) => drawDrift(ctx, { W, H, cols, light: t.light, hot, k, lay }), [W, H, cols, t.light, hot, k, lay]);
  const find = (e) => { const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, col = columnAt(cols, lay, x); setHot(col?.l || null); setAt(col ? { x, y: e.clientY - r.top, col } : null); };
  const off = () => { setHot(null); setAt(null); }, src = at && watch.sources[at.col.l.s];
  return (
    <div ref={ref} style={{ minWidth: 0 }}>
      <Head t={t} phone={phone} title="The drift" sub="Every forecast is one column of snow, the deepest first" />
      <div style={{ position: 'relative', height: H }}>
        {lay && <Canvas W={W} H={H} prepare={draw} label="How deep the snow lies in every forecast" style={{ touchAction: 'pan-y', borderRadius: t.flat ? 10 : 14 }}
          onPointerMove={(e) => { if (e.pointerType === 'mouse') find(e); }} onPointerLeave={(e) => { if (e.pointerType === 'mouse') off(); }} onPointerUp={(e) => { if (e.pointerType !== 'mouse') find(e); }} />}
        {lay?.flags.map((f) => (
          <span key={f.share} style={{ position: 'absolute', pointerEvents: 'none', left: f.x, top: f.y, width: f.w, height: f.h, boxSizing: 'border-box', padding: `${3 * k}px 0 0 ${7 * k}px`, background: c.low, color: c.lowInk, clipPath: `polygon(0 0, 100% 0, calc(100% - ${7 * k}px) 50%, 100% 100%, 0 100%)`, whiteSpace: 'nowrap', overflow: 'hidden', lineHeight: 1.12 }}>
            <b style={{ display: 'block', fontSize: 14 * k, fontWeight: 850 }}>{`${f.cm} cm+`}</b><span style={{ display: 'block', fontSize: 10.5 * k, fontWeight: 700 }}>{f.words}</span>
          </span>
        ))}
        {lay && !lay.yes && <div style={{ position: 'absolute', left: lay.x0, right: 8, top: '34%', textAlign: 'center', fontSize: 14, fontWeight: 750, color: c.ink }}>Hardly any forecast has snow settling here</div>}
        {at && hot && (
          <div style={{ ...t.glass, position: 'absolute', zIndex: 3, pointerEvents: 'none', left: Math.max(4, Math.min(W - 204, at.x + 14)), top: Math.max(4, Math.min(H - 92, at.y - 40)), width: 200, boxSizing: 'border-box', borderRadius: 9, padding: '8px 10px', fontSize: 12, lineHeight: 1.45, color: t.ink3 }}>
            <b style={{ display: 'block', color: t.ink }}>{`${src.name} ${runText(src.run)}`}</b>
            <div>{`Forecast ${at.col.l.m + 1} of ${src.members}`}</div>
            <div style={{ fontWeight: 700, color: t.ink }}>{`${one(at.col.snow)} cm of snow`}</div>
            {others.map((q) => at.col[q] != null && <div key={q}>{q === 'rain' ? `${one(at.col.rain)} mm of rain` : q === 'ice' ? (at.col.ice ? 'Ice' : 'No ice') : `Gusts of ${at.col.gust} mph`}</div>)}
          </div>
        )}
      </div>
      {others.length > 0 && lay && (
        <div style={{ display: 'grid', gap: 9, marginTop: 11 }}>
          {others.map((q) => (
            <div key={q} style={{ marginLeft: lay.x0, width: lay.x1 - lay.x0 }}>
              <div style={{ display: 'flex', gap: '3px 10px', flexWrap: 'wrap', justifyContent: 'space-between', marginBottom: 4 }}><b style={{ fontSize: 12.5, color: t.ink }}>{NAMES[q]}</b>{q !== 'ice' && <Steps t={t} kind={q} />}</div>
              <Strip t={t} values={seriesOf(cols, q)} kind={q} height={14} label={`${NAMES[q]}: ${KINDS[q].yesText} in ${yesOf(seriesOf(cols, q), q)}% of the forecasts`} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* a pane for every six hours, with snow in it as high as the chance of some */
const IN_PANE = { rain: 'Rain', ice: 'Ice', gust: 'Gusts of 50 mph or more' };
function Panes({ t, phone, six, kinds, simple }) {
  const [ref, W] = useWidth(), k = phone ? 0.94 : 1.08, foot = simple ? 0 : 19 * k, rows = Math.ceil(six.length / 4), H = Math.round(rows > 1 ? (phone ? 262 : 292) * (rows / 2) + rows * foot : (phone ? 170 : 196) + foot), others = kinds.filter((q) => q !== 'snow');
  const lay = useMemo(() => (W ? windowLayout(six, W, H, k, foot) : null), [six, W, H, k, foot]);
  const draw = useMemo(() => () => (ctx) => drawWindow(ctx, { W, H, six, kinds, light: t.light, k, lay }), [W, H, six, kinds, t.light, k, lay]);
  return (
    <div ref={ref} style={{ minWidth: 0 }}>
      <Head t={t} phone={phone} title="When could it fall?" sub="The higher the snow in a pane, the likelier it snows in those six hours" />
      <div style={{ position: 'relative', height: H }}>
        {lay && <Canvas W={W} H={H} prepare={draw} label={six.map((s) => `${paneDay(s)} ${paneHours(s)}: ${s.snow}%`).join(', ')} />}
        {lay?.panes.map((p, i) => (
          <span key={p.s.at} style={{ position: 'absolute', left: p.x - 4, width: p.w + 8, top: p.y - lay.bar - 18 * k, textAlign: 'center', whiteSpace: 'nowrap', fontSize: 12, fontWeight: 750, lineHeight: 1.2, color: t.ink3, fontVariantNumeric: 'tabular-nums' }}>{i % 4 === 0 && <><b style={{ color: t.ink }}>{paneDay(p.s)}</b>{' '}</>}<span>{paneHours(p.s)}</span></span>
        ))}
      </div>
      {(others.length > 0 || !simple) && (
        <p style={{ margin: '7px 0 0', fontSize: 12, lineHeight: 1.45, color: t.ink2, display: 'flex', gap: '2px 14px', flexWrap: 'wrap' }}>
          {others.map((q) => <span key={q} style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontWeight: 700, color: t.ink3 }}><i style={{ width: 9, height: 9, borderRadius: 5, background: KINDS[q].dot }} />{IN_PANE[q]}</span>)}
          {!simple && <span>Under each pane: the temperature, the middle of all the forecasts</span>}
        </p>
      )}
    </div>
  );
}

/* where the low has to go for it to snow there */
function Ways({ t, phone, watch, place, cols }) {
  const [ref, W] = useWidth(), mw = Math.round(Math.min(208, W * 0.46)), H = Math.round(mw * TALL), ways = useMemo(() => waysOf(watch, cols), [watch, cols]);
  const view = useMemo(() => islesProjection(mw || 1, H || 1), [mw, H]), bands = useMemo(() => bandsOf(watch, ways, view, H), [watch, ways, view, H]);
  const draw = useMemo(() => async () => { const land = await islesLand(mw, H, view); return (ctx) => drawWays(ctx, { W: mw, H, watch, bands, place, land, view, light: t.light }); }, [mw, H, watch, bands, place, view, t.light]);
  /* the words beside their paths, moved apart where the map is too small for them all */
  const gap = 77, tall = Math.max(H, bands.length * gap), down = Math.round((tall - H) / 2), mid = bands.map(({ y0, y1 }) => down + (y0 + y1) / 2), put = apart(mid, gap, gap / 2, tall - gap / 2);
  return (
    <div ref={ref} style={{ minWidth: 0 }}>
      <Head t={t} phone={phone} title={`Where must ${watch.event.name} go?`} sub="The chance of 1 cm or more here, for each path of the low" />
      {W > 0 && (
        <div style={{ position: 'relative', height: tall }}>
          <div style={{ position: 'absolute', left: 0, top: down }}><Canvas W={mw} H={H} prepare={draw} label="The paths of the low, darker where they bring snow here" /></div>
          <svg aria-hidden="true" width={16} height={tall} style={{ position: 'absolute', left: mw + 3, top: 0, overflow: 'visible' }}>{mid.map((y, i) => <path key={bands[i].way.id} d={`M0 ${y}H4L11 ${put[i]}H16`} fill="none" stroke={t.ink2} strokeOpacity="0.6" strokeWidth="1.5" strokeLinejoin="round" />)}</svg>
          {bands.map(({ way }, i) => (
            <div key={way.id} style={{ position: 'absolute', left: mw + 25, right: 0, top: put[i], transform: 'translateY(-50%)', lineHeight: 1.25 }}>
              <b style={{ fontSize: 21, fontWeight: 850, letterSpacing: '-0.02em', color: t.ink, fontVariantNumeric: 'tabular-nums' }}>{way.pct == null ? '–' : `${way.pct}%`}</b>
              <span style={{ display: 'block', fontSize: 12.5, fontWeight: 750, color: t.ink }}>{way.name}</span>
              <span style={{ display: 'block', fontSize: 12, color: t.ink2 }}>{wayWords(way)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* whether the models agree */
function Models({ t, phone, watch, cols }) {
  return (
    <div style={{ minWidth: 0 }}>
      <Head t={t} phone={phone} title="Do the models agree?" sub="The chance of 1 cm or more here in each of them" />
      <div style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr) 42px', gap: '8px 10px', alignItems: 'center' }}>
        {modelsOf(watch, cols).map((s) => (
          <div key={s.id} title={`${s.name} ${runText(s.run)}: ${s.yes} of ${s.of} forecasts`} style={{ display: 'contents' }}>
            <span translate="no" style={{ fontSize: 12.5, fontWeight: 700, color: t.ink, whiteSpace: 'nowrap' }}>{s.name}</span>
            <span aria-hidden="true" style={{ height: 14, borderRadius: 4, background: t.track, overflow: 'hidden' }}><i style={{ display: 'block', height: '100%', width: `${s.pct}%`, minWidth: s.pct ? 3 : 0, borderRadius: 4, background: KINDS.snow.dot }} /></span>
            <b style={{ fontSize: 13.5, textAlign: 'right', color: t.ink, fontVariantNumeric: 'tabular-nums' }}>{s.pct}%</b>
          </div>
        ))}
      </div>
    </div>
  );
}

/* the chance at every update */
function Moved({ t, phone, rows }) {
  const h = rows.slice(phone ? -10 : -14), most = Math.max(30, ...h.map((r) => r.pct));
  if (h.length < 2) return null;
  return (
    <div style={{ minWidth: 0 }}>
      <Head t={t} phone={phone} title="How the forecasts have moved" sub="The share of them with 1 cm or more, at every update" />
      <div role="img" aria-label={h.map((r) => `${updatedText(r.at)}: ${r.pct}%`).join(', ')} style={{ display: 'flex', gap: 5, height: 104, alignItems: 'flex-end' }}>
        {h.map((r) => (
          <span key={r.at} title={`${updatedText(r.at)}: ${r.pct}%`} style={{ flex: '1 1 0', maxWidth: 64, minWidth: 0, display: 'grid', gap: 3, textAlign: 'center' }}>
            <b style={{ fontSize: 12.5, color: t.ink, fontVariantNumeric: 'tabular-nums' }}>{r.pct}%</b>
            <i style={{ height: Math.max(2, (60 * r.pct) / most), borderRadius: 4, background: KINDS.snow.dot }} />
            <span style={{ fontSize: 11, color: t.ink2, whiteSpace: 'nowrap', overflow: 'hidden' }}>{clock(r.at)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export default function SnowPlace({ t, phone, spot, watch, kinds, simple, hot, setHot }) {
  const { own, pick, got, name, region } = spot, fits = got?.data && got.watch.updated === watch.updated;
  /* its columns hold the page's own forecasts, so that one brought forward here is brought forward everywhere */
  const cols = useMemo(() => (fits ? columnsOf(watch, got.data) : null), [fits, watch, got]), fine = fits ? got.data.fine : null, pct = fine ? Math.round(fine.p1) : cols?.length ? yesOf(seriesOf(cols, 'snow'), 'snow') : null;
  const two = { display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'repeat(auto-fit, minmax(min(430px, 100%), 1fr))', gap: phone ? 22 : '26px 34px', alignItems: 'start' }, part = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: phone ? 22 : 26 };
  const picture = async () => [await pictureFile(PLACE_POSTER.W, PLACE_POSTER.H, async (ctx) => drawPlacePoster(ctx, { watch: got.watch, place: got.place, data: got.data, kinds, simple, logo: await loadLogo() })),
    `MyWeatherUK_Snow_Watch_${name.replace(/[^A-Za-z0-9]+/g, '_')}_${simple ? 'Simple_' : ''}${fileStamp(got.watch.updated)}.png`];
  return (
    <section aria-label="Snow Watch at one place">
      <div style={{ display: 'flex', gap: '10px 20px', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', marginBottom: 14 }}>
        <div style={{ minWidth: 0, flex: '1 1 280px' }}>
          <h3 style={{ margin: 0, fontSize: phone ? 19 : 22, fontWeight: 850, letterSpacing: '-0.02em', lineHeight: 1.2, color: t.ink, display: 'flex', gap: 7, alignItems: 'flex-start' }}>{own && <MapPin aria-hidden="true" size={phone ? 20 : 22} style={{ color: '#E11D48', flexShrink: 0, marginTop: 2 }} />}<span>{`Will it snow in ${name}?`}</span></h3>
          <p style={{ margin: '2px 0 0', fontSize: 12.5, lineHeight: 1.45, color: t.ink2 }}>{region || 'Search for your own town: every forecast is read there'}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flex: phone ? '1 1 100%' : '0 1 460px', minWidth: 0 }}>
          <Box t={t} phone={phone} onPick={pick} />
          {cols && <Save t={t} quiet make={picture} />}
        </div>
      </div>
      {!cols && <p style={{ margin: 0, padding: '14px 0', fontSize: 13.5, lineHeight: 1.5, color: t.ink2, display: 'flex', gap: 9, alignItems: 'center' }}>{!got?.err && <Loader2 className="animate-spin" size={16} />}{got?.err || 'Reading every forecast there…'}</p>}
      {cols && (
        <div style={two}>
          <div style={part}>
            <Numbers t={t} phone={phone} simple={simple} cols={cols} pct={pct} fine={fine} />
            {!simple && <Drift t={t} phone={phone} watch={watch} cols={cols} kinds={kinds} hot={hot} setHot={setHot} />}
            {!simple && watch.paths && <Models t={t} phone={phone} watch={watch} cols={cols} />}
            {!simple && <Moved t={t} phone={phone} rows={got.data.history} />}
          </div>
          <div style={part}>
            <Panes t={t} phone={phone} six={got.data.six} kinds={kinds} simple={simple} />
            {!simple && watch.paths && <Ways t={t} phone={phone} watch={watch} place={got.place} cols={cols} />}
            {!simple && !watch.paths && <Models t={t} phone={phone} watch={watch} cols={cols} />}
          </div>
        </div>
      )}
      {cols && <p style={{ margin: '14px 0 0', fontSize: 12, lineHeight: 1.45, color: t.ink2 }}>{fine && !watch.paths ? 'The large number comes from the detailed map. The columns and the panes are the global forecasts, which work in boxes of about 25 km.' : fine ? 'The large number comes from the detailed maps above. The columns, the panes and the paths are the global forecasts, which work in boxes of about 25 km.' : 'The forecasts work in boxes of about 25 km. Hills inside such a box get more snow than it says, and coasts and towns often less.'}</p>}
    </section>
  );
}
