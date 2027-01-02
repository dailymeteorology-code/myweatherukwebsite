/* Climate Graph (Admin › Graphic Studio): how a month, a year or any period turned out against the average, as a
   1080 × 1920 picture or a GIF of its bars coming in. It is the graph of "This month" and "This year" on Location
   Weather, for a place or for a whole country or region.

   A month, a period and every day of a year are MyWeatherUK's own day record (/api/location/days and
   /api/climate/days, from 1 January 2025); month by month and year by year for an area are the Met Office's monthly
   figures (/api/climate/months, from 1884). A saved graphic keeps its figures, so it reopens as it was made. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { BarChart3, Bookmark, CalendarRange, Check, Download, FolderOpen, Loader2, MapPin, Moon, Play, Sun, Type, X } from 'lucide-react';
import { StudioSplit, Section, Btn, Seg, Field, SavedList, Popover } from '@/components/studio/StudioUI';
import { saveStudioGraphic, listStudioGraphics, deleteStudioGraphic } from '@/components/studio/studioSaves';
import { loadImage } from '@/lib/canvasGraphic';
import { MONTHS, climateSentence, dayBars, dayText, lenOf, monthBars, yearBars } from '@/components/climate/climateGraph';
import { climateGif, drawClimate, GW, GH } from '@/components/climate/climateGraphDraw';

const TOOL = 'climate', COLOR = '#0ea5e9', FIRST = '2025-01-01', FIRST_YEAR = 1884;
const AREAS = [['UK', 'United Kingdom'], ['England', 'England'], ['Wales', 'Wales'], ['Scotland', 'Scotland'], ['Northern_Ireland', 'Northern Ireland'],
  ['East_Anglia', 'East Anglia'], ['Midlands', 'Midlands'], ['England_SE_and_Central_S', 'South-east and central southern England'], ['England_SW_and_S_Wales', 'South-west England and south Wales'],
  ['England_E_and_NE', 'East and north-east England'], ['England_NW_and_N_Wales', 'North-west England and north Wales'], ['Scotland_N', 'Northern Scotland'], ['Scotland_E', 'Eastern Scotland'], ['Scotland_W', 'Western Scotland']];
const areaName = (id) => AREAS.find(([k]) => k === id)?.[1] || '';
const KINDS = [['month', 'A month'], ['year', 'Month by month'], ['years', 'Year by year'], ['period', 'A period'], ['all', 'Every day']];
const HINT = {
  month: 'Each day of the month: its high, its low and its rain.', year: 'The twelve months of a year, each with its average high and low and its rain.',
  years: 'The same month in every year, or whole years, one beside the other.', period: 'Any run of days, from 1 January 2025.', all: 'Every day of the year side by side.',
};
/* the countries the Monthly Climate map has its own figures for: a whole month or year shows the same ones */
const COUNTRIES = ['UK', 'England', 'Wales', 'Scotland', 'Northern_Ireland'];
const MEASURED = 'Measured by MyWeatherUK: the Met Office 2 km analysis with airport reports, and the radar’s rain';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const plus = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const range = (a, b) => (a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8))} to ${dayText(b, { day: 'numeric', month: 'long' })}`
  : `${dayText(a, { day: 'numeric', month: a.slice(0, 4) === b.slice(0, 4) ? 'long' : 'short', ...(a.slice(0, 4) === b.slice(0, 4) ? {} : { year: 'numeric' }) })} to ${dayText(b, { day: 'numeric', month: a.slice(0, 4) === b.slice(0, 4) ? 'long' : 'short', ...(a.slice(0, 4) === b.slice(0, 4) ? {} : { year: 'numeric' }) })}`);
const json = async (url, signal) => {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || `HTTP ${r.status}`);
  return r.json();
};

/** The figures for a choice: { bars, kind, title, place, sentence name, going, source }. */
async function figuresFor(q, signal) {
  const now = today(), thisYear = Number(now.slice(0, 4)), byPlace = q.where === 'place', kind = q.kind;
  let from = `${q.year}-01-01`, to = `${q.year}-12-31`;
  if (kind === 'month') { from = `${q.month}-01`; to = `${q.month}-${String(lenOf(Number(q.month.slice(0, 4)), Number(q.month.slice(5)) - 1)).padStart(2, '0')}`; }
  if (kind === 'period') { [from, to] = q.from <= q.to ? [q.from, q.to] : [q.to, q.from]; }
  const wantDays = kind !== 'years' && (byPlace || kind !== 'year' || q.year === thisYear);
  const got = wantDays || byPlace ? await json(byPlace ? `/api/location/days?lat=${q.place.lat}&lon=${q.place.lon}&from=${from}&to=${to}` : `/api/climate/days?area=${q.area}&from=${from}&to=${to}`, signal) : null;
  const area = byPlace ? got.area : q.area, series = area ? await json(`/api/climate/months?area=${area}`, signal) : null, usual = series?.usual || null;
  const name = byPlace ? q.place.name : areaName(q.area), days = got?.days || [];
  if (kind === 'years') {
    if (!series) throw new Error('Year by year needs a place in the UK');
    const month = q.yearsOf === 'year' ? null : Number(q.yearsOf), bars = yearBars(series, { month, from: Math.min(q.y0, q.y1), to: Math.max(q.y0, q.y1) });
    if (!bars.length) throw new Error('There is nothing for those years');
    return { kind: 'years', bars, month, title: month == null ? 'Year by year' : `${MONTHS[month]}, year by year`, place: `${areaName(area)}, ${bars[0].id} to ${bars.at(-1).id}`, name: '', going: false, source: `Met Office monthly figures for ${areaName(area)}, from 1884` };
  }
  const going = to >= now, same = !byPlace && COUNTRIES.includes(q.area);
  let given = null, own = {};
  if (same && !going && kind !== 'period') {
    const f = await json(`/api/climate/map/figures?from=${from.slice(0, 7)}&months=${kind === 'month' ? 1 : 12}`, signal).catch(() => null), T = f?.Tmean?.[q.area], R = f?.Rainfall?.[q.area];
    if (T && R) given = { temp: { value: T.value, off: T.anom }, rain: { value: R.value, share: R.anom } };
  }
  if (kind === 'year') {
    /* a month the Met Office has not given yet, as the map has it: our own record, held to their figures */
    if (same && series?.years?.[q.year] && !going) {
      const about = await json('/api/climate/map/about', signal).catch(() => null), s = series.years[q.year] = { ...series.years[q.year] };
      for (const [k, v] of [['tmax', 'Tmax'], ['tmin', 'Tmin'], ['rain', 'Rainfall']]) { s[k] = [...s[k]]; for (const [id, x] of Object.entries(about?.[v]?.own || {})) if (id.startsWith(String(q.year)) && s[k][+id.slice(5) - 1] == null) { s[k][+id.slice(5) - 1] = x[q.area]; own[id] = 1; } }
    }
    const bars = monthBars(q.year, { days, series: byPlace ? null : series?.years, usual });
    if (!bars.some((b) => b.hi != null)) throw new Error(byPlace && q.year < 2025 ? 'A place has figures from 2025. Choose a region for earlier years.' : 'There is nothing for that year yet');
    const ours = byPlace || !series?.years?.[q.year], late = Object.keys(own).map((k) => MONTHS[+k.slice(5) - 1]);
    return { kind: 'months', bars, given, title: going ? `${q.year} so far` : String(q.year), place: `${name}, month by month`, name: String(q.year), going, source: ours ? MEASURED : `Met Office monthly figures for ${q.area === 'UK' ? 'the ' : ''}${name}${going ? '. The last month so far: measured by MyWeatherUK' : late.length ? `. ${late.join(' and ')}: our own record, provisional` : ''}` };
  }
  const bars = dayBars(days, usual, from, to);
  if (!bars.length) throw new Error('There is nothing for those days yet');
  const m = kind === 'month' ? MONTHS[Number(q.month.slice(5)) - 1] : '';
  const words = kind === 'month' ? { title: `${m} ${q.month.slice(0, 4)}`, place: `${name}, day by day${going ? ' so far' : ''}`, name: going ? m : `${m} ${q.month.slice(0, 4)}` }
    : kind === 'all' ? { title: `Every day of ${q.year}`, place: `${name}${going ? ', so far' : ''}`, name: String(q.year) } : { title: range(bars[0].id, bars.at(-1).id), place: `${name}, day by day`, name: '' };
  return { kind: 'days', bars, given: kind === 'period' ? null : given, going, source: MEASURED, ...words };
}

/** A town or postcode, with suggestions from the site's own search. */
function PlaceField({ place, onPick }) {
  const [q, setQ] = useState(place.name), [hits, setHits] = useState([]), [open, setOpen] = useState(false);
  useEffect(() => { setQ(place.name); }, [place]);
  useEffect(() => {
    const s = q.trim();
    if (!open || s.length < 2) { setHits([]); return undefined; }
    const ac = new AbortController();
    const t = setTimeout(() => json(`/api/location/search?q=${encodeURIComponent(s)}`, ac.signal).then((r) => setHits((r.results || []).slice(0, 6))).catch(() => {}), 220);
    return () => { clearTimeout(t); ac.abort(); };
  }, [q, open]);
  const pick = (h) => { onPick({ name: h.name, lat: Number(h.lat.toFixed(3)), lon: Number(h.lon.toFixed(3)) }); setOpen(false); };
  return (
    <div>
      <input className="sg-input" value={q} placeholder="Town, city or postcode" aria-label="Town, city or postcode" onFocus={(e) => { setOpen(true); e.target.select(); }} onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && hits[0]) pick(hits[0]); if (e.key === 'Escape') setOpen(false); }} />
      {open && hits.length > 0 && (
        <div className="sg-list" style={{ marginTop: 6 }}>
          {hits.map((h) => <button key={`${h.lat},${h.lon},${h.name}`} type="button" className="sg-item" style={{ cursor: 'pointer', color: 'inherit', font: 'inherit', textAlign: 'left' }} onClick={() => pick(h)}><MapPin size={13} /><span><b>{h.name}</b>{h.region ? `, ${h.region}` : ''}</span></button>)}
        </div>
      )}
    </div>
  );
}

const Pick = ({ value, onChange, options, label }) => (
  <select className="sg-input" value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
);

export default function ClimateGraphTool({ siteLogoUrl }) {
  const now = today(), thisYear = Number(now.slice(0, 4)), lately = plus(now, -7), lastYear = Number(plus(now, -40).slice(0, 4));   // in its first days a month or a year has nothing to show yet
  const [q, setQ] = useState(() => ({ where: 'area', area: 'UK', place: { name: 'London', lat: 51.507, lon: -0.128 }, kind: 'month', month: lately.slice(0, 7), year: lastYear, yearsOf: String(Number(lately.slice(5, 7)) - 1), y0: 1960, y1: thisYear, from: plus(now, -30), to: plus(now, -1) }));
  const [fig, setFig] = useState(null), [status, setStatus] = useState({ busy: true, text: 'Loading…' });
  const [saved, setSaved] = useState(null);              // a graphic opened from Saved keeps its own figures until a choice changes
  const [show, setShow] = useState({ temp: true, rain: true }), [look, setLook] = useState('dark'), [safe, setSafe] = useState(true);
  const [title, setTitle] = useState(''), [words, setWords] = useState('');
  const [list, setList] = useState(null), [pop, setPop] = useState(false), [saving, setSaving] = useState(''), [job, setJob] = useState(null), [logo, setLogo] = useState(null);
  const cv = useRef(null), stop = useRef(false), anim = useRef(0);
  const set = (o) => { setSaved(null); setQ((p) => ({ ...p, ...o })); };

  useEffect(() => { let live = true; loadImage(siteLogoUrl).then((i) => i || loadImage('/logo.png')).then((i) => live && setLogo(i)); return () => { live = false; }; }, [siteLogoUrl]);
  useEffect(() => {
    if (saved) return undefined;
    const ac = new AbortController();
    setStatus({ busy: true, text: 'Loading…' });
    const t = setTimeout(() => figuresFor(q, ac.signal).then((f) => { setFig(f); setStatus({ text: f.place }); })
      .catch((e) => { if (e.name !== 'AbortError') { setFig(null); setStatus({ error: true, text: e.message }); } }), 120);
    return () => { clearTimeout(t); ac.abort(); };
  }, [q, saved]);

  const auto = fig ? climateSentence({ ...fig, show, brief: true }) : '';
  const opts = useMemo(() => (fig ? { kind: fig.kind, bars: fig.bars, given: fig.given || null, show, look, safe, logo, title: title.trim() || fig.title, place: fig.place, sentence: words.trim() || auto, source: fig.source } : null), [fig, show, look, safe, logo, title, words, auto]);
  const paint = useCallback((t = 1) => { const c = cv.current?.getContext('2d'); if (c && opts) drawClimate(c, { ...opts, t }); }, [opts]);
  useEffect(() => {
    cancelAnimationFrame(anim.current);
    paint();
    document.fonts?.ready.then(() => paint());
    return () => cancelAnimationFrame(anim.current);
  }, [paint]);
  const play = () => {
    cancelAnimationFrame(anim.current);
    const t0 = performance.now();
    const tick = (n) => { const u = Math.min(1, (n - t0) / 2200); paint(u); if (u < 1) anim.current = requestAnimationFrame(tick); };
    anim.current = requestAnimationFrame(tick);
  };

  const file = () => `MyWeatherUK_${`${opts.title} ${fig.place}`.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70)}`;
  const give = (blob, ext) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${file()}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  const still = (ext) => {
    const c = document.createElement('canvas');
    c.width = GW; c.height = GH;
    drawClimate(c.getContext('2d'), opts);
    c.toBlob((b) => (b ? give(b, ext) : toast.error('The picture could not be made')), ext === 'jpg' ? 'image/jpeg' : 'image/png', 0.95);
  };
  const gif = async () => {
    stop.current = false;
    setJob(0);
    try {
      const b = await climateGif(opts, { onProgress: setJob, stopped: () => stop.current });
      if (b) { give(b, 'gif'); toast.success(`GIF made, ${(b.size / 1e6).toFixed(1)} MB`); }
    } catch (e) { toast.error(`The GIF could not be made: ${e.message}`); } finally { setJob(null); }
  };

  const listSaved = async () => { try { setList(await listStudioGraphics({ basic: false, keep: (s) => s.tool === TOOL })); } catch { setList([]); toast.error('The saved graphics could not be loaded.'); } };
  const save = async () => {
    setSaving('busy');
    try {
      await saveStudioGraphic({ basic: false, title: `${opts.title} · ${fig.place}`, state: { tool: TOOL, v: 1, q, fig, show, look, safe, title, words } });
      setSaving('done');
      setTimeout(() => setSaving(''), 1600);
      if (pop) listSaved();
    } catch (e) { setSaving(''); toast.error(`It could not be saved: ${e.message}`); }
  };
  const open = (g) => {
    const s = g.state;
    setPop(false); setSaved(g.title); setQ((p) => ({ ...p, ...s.q })); setFig(s.fig); setShow(s.show || { temp: true, rain: true }); setLook(s.look === 'light' ? 'light' : 'dark');
    setSafe(s.safe !== false); setTitle(s.title || ''); setWords(s.words || '');
    setStatus({ text: 'Saved graphic' });
  };
  const remove = async (g) => { try { await deleteStudioGraphic({ basic: false, id: g.id }); setList((l) => l.filter((x) => x.id !== g.id)); } catch (e) { toast.error(`It could not be deleted: ${e.message}`); } };

  const recent = Array.from({ length: thisYear - 2024 }, (_, k) => thisYear - k), every = Array.from({ length: thisYear - FIRST_YEAR + 1 }, (_, k) => thisYear - k);
  const yearOpts = (a) => a.map((y) => [y, String(y)]), mon = q.month.slice(5), monY = q.month.slice(0, 4);
  const flip = (k) => setShow((s) => (s[k] && !s[k === 'temp' ? 'rain' : 'temp'] ? s : { ...s, [k]: !s[k] }));
  const ready = !!opts && job == null && !status.busy;
  const controls = (
    <>
      <Section id="clim-what" icon={CalendarRange} color={COLOR} title="What it shows" sub={KINDS.find(([k]) => k === q.kind)[1]}>
        <Seg value={q.kind} onChange={(kind) => set({ kind, ...(kind === 'all' && q.year < 2025 ? { year: thisYear } : {}) })} color={COLOR} options={KINDS} />
        <p className="sg-note">{HINT[q.kind]}</p>
        {q.kind === 'month' && (
          <div className="sg-grid2">
            <Field label="Month"><Pick label="Month" value={mon} options={MONTHS.map((m, i) => [String(i + 1).padStart(2, '0'), m])} onChange={(v) => set({ month: `${monY}-${v}` })} /></Field>
            <Field label="Year"><Pick label="Year" value={monY} options={yearOpts(recent)} onChange={(v) => set({ month: `${v}-${mon}` })} /></Field>
          </div>
        )}
        {(q.kind === 'year' || q.kind === 'all') && <Field label="Year"><Pick label="Year" value={q.year} options={yearOpts(q.kind === 'year' && q.where === 'area' ? every : recent)} onChange={(v) => set({ year: Number(v) })} /></Field>}
        {q.kind === 'years' && (
          <>
            <Field label="Compare"><Pick label="Compare" value={q.yearsOf} options={[['year', 'Whole years'], ...MONTHS.map((m, i) => [String(i), `Every ${m}`])]} onChange={(v) => set({ yearsOf: v })} /></Field>
            <div className="sg-grid2">
              <Field label="From"><Pick label="From" value={q.y0} options={yearOpts(every)} onChange={(v) => set({ y0: Number(v) })} /></Field>
              <Field label="To"><Pick label="To" value={q.y1} options={yearOpts(every)} onChange={(v) => set({ y1: Number(v) })} /></Field>
            </div>
          </>
        )}
        {q.kind === 'period' && (
          <div className="sg-grid2">
            <Field label="From"><input type="date" className="sg-input" value={q.from} min={FIRST} max={now} onChange={(e) => e.target.value && set({ from: e.target.value })} /></Field>
            <Field label="To"><input type="date" className="sg-input" value={q.to} min={FIRST} max={now} onChange={(e) => e.target.value && set({ to: e.target.value })} /></Field>
          </div>
        )}
        <div><span className="sg-label">Show</span><div className="sg-row"><Btn sm on={show.temp} color="#f97316" onClick={() => flip('temp')}>Temperature</Btn><Btn sm on={show.rain} color="#3b82f6" onClick={() => flip('rain')}>Rain</Btn></div></div>
      </Section>
      <Section id="clim-where" icon={MapPin} color="#22c55e" title="Where" sub={q.where === 'place' ? q.place.name : areaName(q.area)}>
        <Seg value={q.where} onChange={(where) => set({ where, ...(where === 'place' && q.kind === 'year' && q.year < 2025 ? { year: thisYear } : {}) })} color="#22c55e" options={[['area', 'Country or region'], ['place', 'A place']]} />
        {q.where === 'place' ? <PlaceField place={q.place} onPick={(place) => set({ place })} /> : <Pick label="Country or region" value={q.area} options={AREAS} onChange={(area) => set({ area })} />}
        {q.where === 'place' && q.kind === 'years' && <p className="sg-note">Year by year goes back to 1884, so it uses the Met Office’s figures for the region the place is in.</p>}
        <span className="sg-status" style={{ '--c': status.error ? '#f87171' : status.busy ? '#facc15' : '#4ade80', alignSelf: 'flex-start' }}><i />{status.text}</span>
      </Section>
      <Section id="clim-look" icon={Type} color="#a78bfa" title="Words and layout">
        <Field label="Title"><input className="sg-input" value={title} maxLength={34} placeholder={fig?.title || ''} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Sentence (empty: written for you)"><textarea className="sg-input" rows={4} maxLength={230} value={words} placeholder={auto} onChange={(e) => setWords(e.target.value)} /></Field>
        <div><span className="sg-label">Layout</span><Seg value={safe ? 'safe' : 'full'} onChange={(v) => setSafe(v === 'safe')} options={[['safe', 'TikTok safe'], ['full', 'Full picture']]} /></div>
      </Section>
      <Section id="clim-files" icon={Download} color="#0284c7" title="Download" sub={`${GW} × ${GH} px, GIF ${GW / 2} × ${GH / 2}`}>
        {job == null ? (
          <div className="sg-row">
            <Btn primary color="#0284c7" icon={Download} disabled={!ready} onClick={() => still('jpg')}>Download JPG</Btn>
            <Btn icon={Download} disabled={!ready} onClick={() => still('png')}>PNG</Btn>
            <Btn icon={Download} disabled={!ready} onClick={gif}>GIF (animated)</Btn>
          </div>
        ) : (
          <div className="sg-row">
            <span className="sg-status" style={{ '--c': '#facc15' }}><i />Making the GIF: {Math.round(job * 100)}%</span>
            <Btn sm danger icon={X} onClick={() => { stop.current = true; }}>Stop</Btn>
          </div>
        )}
      </Section>
    </>
  );
  const preview = (
    <div style={{ width: 480, maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="sg-toolbar">
        <Seg value={look} onChange={setLook} options={[['dark', 'Dark', Moon], ['light', 'Light', Sun]]} />
        <Btn sm icon={Play} disabled={!ready} onClick={play}>Play</Btn>
        <span className="sg-grow" />
        <Btn sm icon={saving === 'busy' ? Loader2 : saving === 'done' ? Check : Bookmark} disabled={!!saving || !opts} onClick={save}>{saving === 'done' ? 'Saved it' : 'Save'}</Btn>
        <Btn sm icon={FolderOpen} on={pop} data-pop-toggle onClick={() => { if (!pop) { setList(null); listSaved(); } setPop(!pop); }}>Saved</Btn>
        {pop && <Popover title="Saved graphics" onClose={() => setPop(false)}><SavedList items={list || []} loading={!list} onOpen={open} onDelete={remove} /></Popover>}
      </div>
      {opts
        ? <canvas ref={cv} className="sg-canvas" width={GW} height={GH} style={{ width: '100%', opacity: status.busy ? 0.55 : 1, transition: 'opacity .15s' }} role="img" aria-label={`${opts.title}, ${fig.place}. ${opts.sentence}`} />
        : <div style={{ display: 'grid', placeItems: 'center', aspectRatio: `${GW} / ${GH}`, borderRadius: 14, background: 'var(--sg-field)', color: 'var(--sg-mid)', padding: 24, textAlign: 'center' }}><span><BarChart3 size={22} style={{ margin: '0 auto 8px' }} />{status.text}</span></div>}
    </div>
  );
  return <StudioSplit controls={controls} preview={preview} />;
}
