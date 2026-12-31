/* An outlook the site made by itself, in the hand-made graphic (24 Dec 2026, the user: "make it so the auto Thunderstorm outlooks
   are made with the same graphic as the normal hand made ones on the admin page … Also do the same for Snow risk").

   The server keeps what an outlook shows, not a picture of it (`doc`, server/tcmOutlook.js for thunderstorms and server/snowOutlook.js
   for snow; `kind` says which): its areas in longitude and latitude,
   the timeline's levels, the hazards, how sure the models are, the words. This draws it with the pieces the drawing tools in Admin
   use (graphics/outlookKit, studio/graphicGlass, studio/studioGeo), at any width, and makes the same picture of it to save or share.

   <OutlookGraphic doc text onOpen />   the graphic, as wide as its place; pressed, it opens large
   pictureOf(doc)                       the same as a JPEG, 2560 px wide */
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CloudLightning, CloudSnow, Droplets, Zap } from 'lucide-react';
import { mwuk } from '@/api/mwuk';
import {
  GRAPHIC_W, GRAPHIC_H, FONT, DRAW_VB, SHEET_S, EUROPE_NOTICE, STORM_LEVELS, STORM_HAZARDS, STORM_BG_URL, mapBox, drawBox, drawZoomOf,
  GraphicPhoto, GraphicGrain, GraphicTitle, DayChips, EuropeChips, KeyCard, HazardsCard, DiscussionCard, RiskAreas, drawGraphic, jpegOf,
} from '@/components/graphics/outlookKit';
import { GlassBackdropContext, GraphicFooter } from '@/components/studio/graphicGlass';
import { CountyLand, TownLabels, latLonToBox, loadCounties, resolveView, useCounties, viewZoom } from '@/components/studio/studioGeo';
import { EuropeLabels, EuropeLand, Fading, europeZoom, graphicPoint, loadEurope, useEurope } from '@/components/studio/europeGeo';
import TimelinePill from '@/components/tcm/StormOutlookTimelinePill';
import { RISKS } from '@/lib/stormRisk';
import { variantOf } from '@/lib/graphicVariants';

const BACK = '#06040f', MAP_TOP = 20;
const SNOW = variantOf('risk'), snowHazard = (id) => SNOW.hazards.find((h) => h.id === id);
const KINDS = {
  /* the key's levels, named by the storm map's own words: its levels are not steps of one chance, so the key has no per cents */
  storm: {
    title: 'Thunderstorm Outlook', Icon: Zap, photo: STORM_BG_URL, border: 'rgba(125,140,232,0.55)', caption: 'Risk of lightning within 25 miles', madeBy: 'TCM NOVA', file: 'thunderstorm-outlook',
    levels: RISKS.map((r) => ({ ...STORM_LEVELS.find((l) => l.short === r.key), id: r.key, range: r.word })),
    hazards: [
      { ...STORM_HAZARDS[0], label: 'Lightning' }, { ...STORM_HAZARDS[1] }, { ...STORM_HAZARDS[4], label: 'Damaging Gusts' },
      { id: 'rain', label: 'Heavy Rain', Icon: Droplets, color: '#3b82f6' }, { ...STORM_HAZARDS[3] }, { ...STORM_HAZARDS[5], label: 'Severe Storms' },
    ],
  },
  /* the Snow Risk graphic drawn by hand: its levels, its colours, its photo */
  snow: {
    title: SNOW.title, Icon: CloudSnow, photo: SNOW.backgrounds.find((b) => b.id === 'night').url, border: 'rgba(125,190,232,0.55)', caption: 'Risk of disruption from snow and ice', madeBy: 'MWUK FROST', file: SNOW.file,
    levels: SNOW.levels.map((l, i) => ({ ...l, id: l.short, range: SNOW.words[i] })),
    hazards: [
      snowHazard('snow'), { ...snowHazard('settle'), label: 'Settling, 1 cm+' },
      { ...snowHazard('heavysnow'), label: 'Heavy, 5 cm+', color: '#818cf8' }, { ...snowHazard('blizzard'), label: 'Drifting' }, snowHazard('freezingrain'),
    ],
  },
};
/* the outlooks of Snow Watch (server/snowwatch/outlook.js) are the same graphic, from every ensemble in place of MWUK FROST */
export const kindOf = (doc) => { const K = KINDS[doc?.kind] || KINDS.storm; return doc?.by === 'watch' ? { ...K, madeBy: 'Snow Watch', caption: `From ${doc.forecasts} forecasts of ${doc.models} ensembles`, file: 'snow-watch-outlook' } : K; };

let LOGO = null, logoLoad = null;
const loadLogo = () => {
  logoLoad ||= mwuk.entities.SiteSettings.list().then((l) => (LOGO = l?.[0]?.logo_url || null)).catch(() => { logoLoad = null; return null; });
  return logoLoad;
};
function useLogo() {
  const [url, setUrl] = useState(LOGO);
  useEffect(() => { let live = true; loadLogo().then((u) => { if (live && u) setUrl(u); }); return () => { live = false; }; }, []);
  return url;
}

/* an area's outline: a smooth curve through the points the server gives (evenly spaced along it), in the units `to` gives */
const inLayer = (lon, lat) => latLonToBox(lat, lon).map((v) => v * 1000);
function curve(ring, to = inLayer) {
  const p = ring.map(([lon, lat]) => to(lon, lat)), n = p.length, at = (i) => p[((i % n) + n) % n], f = (v) => v.toFixed(1);
  let d = `M${f(p[0][0])} ${f(p[0][1])}`;
  for (let i = 0; i < n; i += 1) {
    const a = at(i - 1), b = at(i), c = at(i + 1), e = at(i + 2);
    d += `C${f(b[0] + (c[0] - a[0]) / 6)} ${f(b[1] + (c[1] - a[1]) / 6)} ${f(c[0] - (e[0] - b[0]) / 6)} ${f(c[1] - (e[1] - b[1]) / 6)} ${f(c[0])} ${f(c[1])}`;
  }
  return `${d}Z`;
}

const asArea = (a, d) => ({ level: a.level.id, rank: a.rank, m: a.level, d, holes: true });

/* the UK and Ireland: the counties, the areas over them, the towns */
function UkMap({ doc, areas, near }) {
  const counties = useCounties(), view = useMemo(() => resolveView(counties, 'uk'), [counties]), zoom = useMemo(() => viewZoom(view), [view]);
  const drawn = useMemo(() => areas.map((a) => asArea(a, a.rings.map((r) => curve(r)).join(''))), [areas]);
  return (
    <>
      <div style={mapBox(MAP_TOP)}>
        <div style={{ position: 'absolute', inset: 0, transform: zoom.transform, transformOrigin: '0 0' }}><CountyLand data={counties} view={view} k={zoom.k} /></div>
      </div>
      <svg viewBox={DRAW_VB} preserveAspectRatio="none" style={{ ...drawBox(MAP_TOP), pointerEvents: 'none', zIndex: 3 }}>
        <g transform={drawZoomOf(zoom)}><RiskAreas areas={drawn} /></g>
      </svg>
      <div style={{ ...mapBox(MAP_TOP), pointerEvents: 'none' }}>
        <div style={{ position: 'absolute', inset: 0, transform: zoom.transform, transformOrigin: '0 0' }}><TownLabels data={counties} view={view} k={zoom.k} also={near} /></div>
      </div>
    </>
  );
}

/* even-odd: is a place inside a level's areas? */
function within(areas, lon, lat) {
  return areas.some((a) => {
    let ins = false;
    for (const r of a.rings) for (let i = 0, j = r.length - 1; i < r.length; j = i, i += 1) if ((r[i][1] > lat) !== (r[j][1] > lat) && lon < ((r[j][0] - r[i][0]) * (lat - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) ins = !ins;
    return ins;
  });
}
/* the part of Europe the event is in: the countries it lies on in white, the ones round them grey */
function EuropeMap({ doc, areas, near }) {
  const uid = useId().replace(/:/g, ''), europe = useEurope(), zoom = useMemo(() => europeZoom(doc.view.box, MAP_TOP), [doc]), marked = useMemo(() => new Set(doc.view.lands || []), [doc]);
  const drawn = useMemo(() => { const to = graphicPoint(zoom); return areas.map((a) => asArea(a, a.rings.map((r) => curve(r, to)).join(''))); }, [areas, zoom]);
  const inside = useMemo(() => { const from = Math.min(1, areas.length ? Math.max(...areas.map((a) => a.rank)) : 0), some = areas.filter((a) => a.rank >= from); return (lon, lat) => within(some, lon, lat); }, [areas]);
  return (
    <>
      <EuropeLand data={europe} zoom={zoom} marked={marked} />
      <svg viewBox={`0 0 ${GRAPHIC_W} ${GRAPHIC_H}`} style={{ position: 'absolute', left: 0, top: 0, width: GRAPHIC_W, height: GRAPHIC_H, pointerEvents: 'none', zIndex: 3 }}>
        <defs><Fading id={`oa${uid}`} /></defs>
        <g mask={`url(#oa${uid})`}><RiskAreas areas={drawn} s={SHEET_S} /></g>
      </svg>
      <EuropeLabels data={europe} zoom={zoom} marked={marked} first={near} inside={inside} />
    </>
  );
}

/** The graphic itself, 640 x 760, as it is drawn and as it is saved. `picture`: for saving (its glass is laid in as a picture). */
const Sheet = React.forwardRef(function Sheet({ doc, logo, picture = false, backdrop = null, scale = 1 }, ref) {
  const K = kindOf(doc), { Icon } = K, glassMode = picture ? (backdrop ? 'backdrop' : true) : false, europe = doc.region === 'europe', Map = europe ? EuropeMap : UkMap;
  const areas = useMemo(() => (doc.areas || []).map((a) => ({ level: K.levels.find((l) => l.id === a.level), rank: K.levels.findIndex((l) => l.id === a.level), rings: a.rings })).filter((a) => a.level), [doc, K]);
  const near = useMemo(() => (doc.near ? [doc.near] : null), [doc]);
  const stamps = (doc.stamps || []).map((s, i, all) => ({ label: s.label, weekday: s.day, newDay: i > 0 && all[i - 1].day !== s.day }));
  /* the days' names stand alone, so each language has its own */
  const on = (doc.stamps || []).filter((s) => s.level), at = (s) => <><span>{s.day}</span>{` ${s.label}:00`}</>;
  const valid = !on.length ? null : on.length === 1 ? at(on[0]) : <>{at(on[0])}{' → '}{at(on[on.length - 1])}</>;
  const hazards = K.hazards.filter((h) => doc.hazards?.some((x) => x.id === h.id)), pct = Object.fromEntries((doc.hazards || []).map((h) => [h.id, h.pct]));
  /* the cards on the left are drawn smaller together when they would reach the footer */
  const head = useRef(null), [fit, setFit] = useState(1);
  useLayoutEffect(() => {
    const el = head.current;
    if (!el) return undefined;
    const measure = () => setFit(Math.max(0.62, Math.min(1, (GRAPHIC_H - 14 - 54) / Math.max(1, el.offsetHeight))));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const o = new ResizeObserver(measure);                 // its words may become another language's
    o.observe(el);
    return () => o.disconnect();
  }, [doc]);
  return (
    <GlassBackdropContext.Provider value={backdrop}>
      <div ref={ref} data-graphic-root="" style={{
        width: GRAPHIC_W, height: GRAPHIC_H, position: 'relative', overflow: 'hidden', borderRadius: 24, fontFamily: FONT, background: BACK, flexShrink: 0, userSelect: 'none',
        border: `3px solid ${K.border}`, boxSizing: 'border-box', transform: scale === 1 ? 'none' : `scale(${scale})`, transformOrigin: 'top left', color: '#fff', textAlign: 'left', lineHeight: 1.5,
        textRendering: 'geometricPrecision',                 // letters as wide on the screen as in the saved picture, so both break their lines alike
      }}>
        <GraphicPhoto src={K.photo} />
        <GraphicGrain />
        <div style={{ position: 'absolute', top: 14, left: 18, right: 18, bottom: 54, zIndex: 5, pointerEvents: 'none' }}>
          <div ref={head} style={{ transformOrigin: 'top left', transform: fit < 1 ? `scale(${fit})` : 'none', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <GraphicTitle size={31}><Icon style={{ width: 28, height: 28, color: '#ffffff' }} strokeWidth={2.4} fill="#ffffff" /> {K.title}</GraphicTitle>
              <DayChips from={doc.date}>{europe && <EuropeChips />}</DayChips>
            </div>
            {stamps.length > 0 && <TimelinePill stamps={stamps} stampRisks={doc.stamps.map((s) => s.level)} levels={K.levels} validLabel={valid} exportMode={picture} />}
            <KeyCard levels={K.levels} confidence={doc.confidence} mode={glassMode} words />
            {hazards.length > 0 && <HazardsCard hazards={hazards} pct={pct} width={170} mode={glassMode} />}
            {/* as wide as the key, so that it never lies over the west of Ireland */}
            {doc.text && <DiscussionCard text={doc.text} width={170} size={9.6} lines={15} mode={glassMode} />}
          </div>
        </div>
        <Map doc={doc} areas={areas} near={near} />
        <GraphicFooter logoUrl={logo} FallbackIcon={CloudLightning} handle="@MyWeatherUK" version={K.madeBy} caption={K.caption} forecastLabel="Automatic" update
          validDate={doc.date} validUntil={doc.until} issuedAt={doc.issued} regionLabel={europe ? 'Europe' : 'UK & Ireland'}
          notice={europe ? EUROPE_NOTICE : undefined} />
      </div>
    </GlassBackdropContext.Provider>
  );
});

/** The graphic as wide as the place it is in. text: what it says, for those who cannot see it; onOpen: pressed. */
export default function OutlookGraphic({ doc, text, onOpen = null, className = '' }) {
  const wrap = useRef(null), logo = useLogo(), [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const measure = () => setW(el.clientWidth);
    measure();
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  const k = w / GRAPHIC_W;
  return (
    <div ref={wrap} className={className} style={{ position: 'relative', width: '100%', aspectRatio: `${GRAPHIC_W} / ${GRAPHIC_H}`, overflow: 'hidden', borderRadius: 24 * k, background: BACK }}>
      <div role="img" aria-label={text || doc.text}><div inert="" aria-hidden="true">{k > 0 && <Sheet doc={doc} logo={logo} scale={k} />}</div></div>
      {onOpen && <button type="button" className="og-open" onClick={onOpen} aria-label="Open the graphic large" title="Open the graphic large" />}
    </div>
  );
}

export const pictureName = (doc) => `${kindOf(doc).file}-${doc.region === 'europe' ? 'europe-' : ''}${doc.date}.jpg`;
/** The graphic as a JPEG (2560 x 3040, less where the browser cannot draw that), drawn out of sight. */
export async function pictureOf(doc) {
  const logo = await loadLogo();
  await (doc.region === 'europe' ? loadEurope() : loadCounties());
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-${GRAPHIC_W + 200}px;top:0;width:${GRAPHIC_W}px;height:${GRAPHIC_H}px;pointer-events:none`;
  host.setAttribute('aria-hidden', 'true');
  document.body.appendChild(host);
  const root = createRoot(host), node = { current: null };
  const draw = (backdrop) => flushSync(() => root.render(<Sheet ref={node} doc={doc} logo={logo} picture backdrop={backdrop} />));
  try {
    draw(null);
    return await jpegOf(await drawGraphic(node.current, { background: BACK, setBackdrop: draw, scales: [4, 3, 2] }), 0.95);
  } finally {
    root.unmount();
    host.remove();
  }
}
