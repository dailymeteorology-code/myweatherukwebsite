/* ═════════════════════════════════════════════════════════════════════
   ClimateAnomalyGraphicTool — "Monthly Climate": how a month, a season, a
   year or any run of months turned out across the UK, as one map and its
   key, or a year as twelve small maps. Light or dark, 2160 × 3840.

   The figures (no Open-Meteo): the Met Office's monthly statistics and its
   1991–2020 averages on 2 km squares, with the site's own day record for the
   detail from 2025 on (/api/climate/map, server/climate). A month the Met
   Office has not given yet comes from that record, and says so.

   The drawing is src/components/climate/climateMap.js.
   ═════════════════════════════════════════════════════════════════════ */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2, Thermometer, CloudRain, Sun, Snowflake, Droplets, Moon, CalendarRange } from 'lucide-react';
import { mwuk } from '@/api/mwuk';
import { loadImage } from '@/lib/canvasGraphic';
import { StudioSplit, Section, Btn, Seg, Field } from '@/components/studio/StudioUI';
import { KINDS, MONTHS, SEASONS, MAP_W, MAP_H, periodName, headline, loadClimateMap, loadGridLand, drawClimateMap, drawYearMaps } from '@/components/climate/climateMap';

const ICONS = { Tmean: Thermometer, Tmax: Thermometer, Tmin: Thermometer, Rainfall: CloudRain, Sunshine: Sun, Raindays1mm: Droplets, AirFrost: Snowflake };
const SHORT = { Tmean: 'Mean temp', Tmax: 'Max temp', Tmin: 'Min temp', Rainfall: 'Rainfall', Sunshine: 'Sunshine', Raindays1mm: 'Rain days', AirFrost: 'Air frosts' };
const PERIODS = [['month', 'A month'], ['season', 'A season'], ['year', 'A year'], ['twelve', '12 maps'], ['months', 'Any months']];
const count = (id) => +id.slice(0, 4) * 12 + +id.slice(5) - 1;

/** The period a choice stands for: [year, first month, how many]. */
export function periodOf(p) {
  if (p.kind === 'month') return [p.y, p.m, 1];
  if (p.kind === 'season') return [p.s === 11 ? p.y - 1 : p.y, p.s, 3];
  if (p.kind === 'months') return [p.y, p.m, (p.y2 - p.y) * 12 + p.m2 - p.m + 1];
  return [p.y, 0, 12];
}

const Pick = ({ value, onChange, options, label, width }) => (
  <select className="sg-input" style={width ? { width } : undefined} value={value} aria-label={label} onChange={(e) => onChange(+e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
);

export default function ClimateAnomalyGraphicTool({ siteLogoUrl = '' }) {
  const canvasRef = useRef(null);
  const [logo, setLogo] = useState(null), [geo, setGeo] = useState(null), [about, setAbout] = useState(null);
  const [variable, setVariable] = useState('Tmean'), [show, setShow] = useState('anomaly'), [theme, setTheme] = useState('light'), [handle, setHandle] = useState('myweatheruk.com');
  const [p, setP] = useState(null);                   // { kind, y, m, s, y2, m2 }
  const [got, setGot] = useState(null), [busy, setBusy] = useState(true), [error, setError] = useState(''), [saving, setSaving] = useState(false);
  const kind = KINDS[variable], span = about?.[variable];

  useEffect(() => {
    let live = true;
    (async () => {
      const url = siteLogoUrl || (await mwuk.entities.SiteSettings.list().catch(() => []))[0]?.logo_url;
      const i = (url && await loadImage(url)) || await loadImage('/logo.png');
      if (live) setLogo(i);
    })();
    loadGridLand().then((g) => live && setGeo(g)).catch((e) => live && setError(e.message));
    fetch('/api/climate/map/about').then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; }).then((j) => {
      if (!live) return;
      setAbout(j);
      const last = j.Tmean.last, y = +last.slice(0, 4), m = +last.slice(5) - 1;
      setP((c) => c || { kind: 'month', y, m, s: 5, y2: y, m2: m });
    }).catch((e) => { if (live) { setError(`The Met Office's figures could not be loaded: ${e.message}`); setBusy(false); } });
    return () => { live = false; };
  }, [siteLogoUrl]);

  const period = p && periodOf(p), [y, m, n] = period || [], valid = !!p && n >= 1 && n <= 12;
  const ends = span && valid && p.kind !== 'twelve' && y * 12 + m + n - 1 > count(span.last);
  useEffect(() => {
    if (!p || !span) return undefined;
    let live = true;
    setError('');
    if (!valid) { setBusy(false); return undefined; }
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        if (p.kind !== 'twelve') { const map = await loadClimateMap(variable, y, m, n); if (live) setGot({ map, key: `${variable}|${y}|${m}|${n}` }); } else {
          const maps = Array(12).fill(null), at = [...Array(12).keys()].filter((i) => y * 12 + i <= count(span.last) && y * 12 + i >= count(span.first));
          if (!at.length) throw new Error('There are no figures for that year.');
          for (let i = 0; i < at.length && live; i += 3) { const part = await Promise.all(at.slice(i, i + 3).map((k) => loadClimateMap(variable, y, k, 1))); part.forEach((x, k) => { maps[at[i + k]] = x; }); }
          const whole = at.length === 12 ? await loadClimateMap(variable, y, 0, 12).catch(() => null) : null;
          if (live) setGot({ maps, whole, year: y, key: `${variable}|${y}|12maps` });
        }
      } catch (e) { if (live) { setGot(null); setError(e.message); } } finally { if (live) setBusy(false); }
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [variable, p, span, valid, y, m, n]);

  const look = useMemo(() => ({ geo, show: kind.actual ? show : 'anomaly', look: theme, logo, handle }), [geo, show, theme, logo, handle, kind]);
  const fits = got && (got.map || got.maps.find(Boolean))?.var === variable;
  const draw = (cv, scale) => {
    const ctx = cv.getContext('2d');
    if (got.maps) drawYearMaps(ctx, { ...got, ...look, scale }); else drawClimateMap(ctx, { map: got.map, ...look, scale });
  };
  useEffect(() => {
    if (!fits || !geo || !canvasRef.current) return undefined;
    let live = true;
    (document.fonts?.ready || Promise.resolve()).then(() => live && canvasRef.current && draw(canvasRef.current, 1));
    return () => { live = false; };
  }, [got, look, fits]);   // eslint-disable-line react-hooks/exhaustive-deps

  const name = !p || !valid ? '…' : p.kind === 'twelve' ? `${y}, month by month` : periodName(y, m, n);
  const download = async () => {
    setSaving(true);
    await new Promise((r) => { setTimeout(r, 30); });
    try {
      const c = document.createElement('canvas');
      c.width = MAP_W * 2; c.height = MAP_H * 2;
      draw(c, 2);
      const blob = await new Promise((r) => { c.toBlob(r, 'image/jpeg', 0.94); });
      if (!blob) throw new Error('the picture could not be made');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `MyWeatherUK_${variable.toLowerCase()}_${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}${show === 'actual' && kind.actual ? '_actual' : ''}.jpg`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  };

  const years = useMemo(() => { if (!span) return []; const a = +span.first.slice(0, 4), z = +span.last.slice(0, 4); return Array.from({ length: z - a + 1 }, (_, i) => [z - i, String(z - i)]); }, [span]);
  const set = (o) => setP((c) => ({ ...c, ...o }));
  const settled = fits && !busy, words = settled && got.map ? headline(got.map) : null, own = (!settled ? [] : got.map?.own || got.maps?.flatMap((x) => x?.own || []) || []).map((k) => MONTHS[+k.slice(5) - 1]);
  const monthOpts = MONTHS.map((t, i) => [i, t]);

  const controls = (
    <>
      <Section id="climate-what" icon={ICONS[variable]} color={kind.accent} title="What" sub={`${kind.label} · ${name}`}>
        <div className="sg-row">
          {Object.entries(KINDS).map(([id, v]) => <Btn key={id} sm on={variable === id} color={v.accent} icon={ICONS[id]} onClick={() => setVariable(id)}>{SHORT[id]}</Btn>)}
        </div>
        {kind.actual && <div><span className="sg-label">Show</span><Seg value={show} onChange={setShow} color={kind.accent} options={[['anomaly', 'Against average'], ['actual', kind.ratio ? 'How much fell' : 'The temperature']]} /></div>}
      </Section>
      {p && (
        <Section id="climate-when" icon={CalendarRange} color="#0ea5e9" title="When" sub={name}>
          <Seg value={p.kind} onChange={(k) => set({ kind: k })} color="#0ea5e9" options={PERIODS} />
          <div className="sg-grid2">
            {p.kind === 'month' && <Field label="Month"><Pick label="Month" value={p.m} options={monthOpts} onChange={(v) => set({ m: v })} /></Field>}
            {p.kind === 'season' && <Field label="Season"><Pick label="Season" value={p.s} options={[2, 5, 8, 11].map((k) => [k, SEASONS[k]])} onChange={(v) => set({ s: v })} /></Field>}
            {p.kind !== 'months' && <Field label="Year"><Pick label="Year" value={p.y} options={years} onChange={(v) => set({ y: v })} /></Field>}
          </div>
          {p.kind === 'months' && (
            <div className="sg-grid2">
              <Field label="From"><div className="sg-row" style={{ flexWrap: 'nowrap' }}><Pick label="From month" value={p.m} options={monthOpts} onChange={(v) => set({ m: v })} /><Pick label="From year" width={92} value={p.y} options={years} onChange={(v) => set({ y: v })} /></div></Field>
              <Field label="To"><div className="sg-row" style={{ flexWrap: 'nowrap' }}><Pick label="To month" value={p.m2} options={monthOpts} onChange={(v) => set({ m2: v })} /><Pick label="To year" width={92} value={p.y2} options={years} onChange={(v) => set({ y2: v })} /></div></Field>
            </div>
          )}
          {p.kind === 'season' && p.s === 11 && <p className="sg-note">Winter {p.y} is December {p.y - 1} to February {p.y}.</p>}
          {!valid && <p className="sg-note" style={{ color: 'var(--sg-amber)' }}>The last month must be the first one or up to 11 months after it.</p>}
          {ends && <p className="sg-note" style={{ color: 'var(--sg-amber)' }}>The figures go up to {periodName(+span.last.slice(0, 4), +span.last.slice(5) - 1, 1)}.</p>}
          {words && <p className="sg-note">UK {words.value}. {[words.from, words.place].filter(Boolean).join('. ')}.</p>}
          {own.length > 0 && <p className="sg-note">{[...new Set(own)].join(' and ')}: from MyWeatherUK&apos;s own day record, until the Met Office&apos;s figures are out. The map then follows them by itself.</p>}
          {error && <p className="sg-note" style={{ color: 'var(--sg-red)' }}>{error}</p>}
        </Section>
      )}
      <Section id="climate-look" icon={Sun} color="#f59e0b" title="Look" sub={`${theme === 'light' ? 'Light' : 'Dark'} · ${handle}`}>
        <Seg value={theme} onChange={setTheme} options={[['light', 'Light', Sun], ['dark', 'Dark', Moon]]} />
        <Field label="Name at the bottom"><input className="sg-input" value={handle} maxLength={40} onChange={(e) => setHandle(e.target.value)} /></Field>
      </Section>
      <Section id="climate-export" icon={Download} color="#0284c7" title="Download" sub={`${MAP_W * 2} × ${MAP_H * 2}`}>
        <Btn primary color="#0284c7" icon={saving ? Loader2 : Download} disabled={!fits || busy || saving} onClick={download}>{saving ? 'Making the picture…' : 'Download JPG'}</Btn>
        <p className="sg-note">
          Met Office monthly figures since 1884 (rain since 1836, sunshine since 1910) and its 1991–2020 averages, on 2 km squares. From January 2025 the detail of temperature and rain
          comes from MyWeatherUK&apos;s own day record, held to the Met Office&apos;s figures for every region. Earlier years, sunshine, rain days and frosts are drawn from the regions and stations alone.
        </p>
      </Section>
    </>
  );
  return (
    <StudioSplit controls={controls} preview={(
      <div style={{ position: 'relative', width: 405, maxWidth: '100%' }}>
        <canvas ref={canvasRef} width={MAP_W} height={MAP_H} className="sg-canvas" role="img" aria-label={`${kind.label}, ${name}`} style={{ width: '100%', aspectRatio: `${MAP_W} / ${MAP_H}`, opacity: busy || !fits ? 0.45 : 1, transition: 'opacity .15s' }} />
        {(busy || (!fits && !error)) && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}><Loader2 className="animate-spin" size={28} /></div>}
      </div>
    )} />
  );
}
