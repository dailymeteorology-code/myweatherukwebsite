/* Graphic Studio, Past & Future: the Scenarios graphic. The ways a day could go, each with its map, its likelihood and its support, on a board like Snow
   Watch's (30 Dec 2026, at the user's request; the first one was of 29 Dec). Two ways to make one:
     From the models   two to five scenarios worked out from the ensembles (server/scenarioRuns.js), their shares and support the data's own
     My own forecast   one to six scenarios with the editor's own likelihoods, words and maps, begun blank or from the models' ones
   and in both the maps can be drawn on (ScenarioPad.jsx). The drawing is scenarioDraw.js, the words src/lib/scenarioWords.js. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CalendarDays, Check, Copy, Download, FolderOpen, Layers, Loader2, PenLine, Plus, RefreshCw, RotateCcw, Save, SlidersHorizontal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { mwuk } from '@/api/mwuk';
import { authHeaders } from '@/lib/session';
import { downloadCanvas, loadImage } from '@/lib/canvasGraphic';
import { loadCountries } from '@/lib/countryOutlines';
import { newId } from '@/lib/scenarioMarks';
import { dayWords, effectWords, modelName, sourceWords, supportOf, trackWords, whenWords } from '@/lib/scenarioWords';
import { Btn, Field, Popover, SavedList, Section, Seg, StudioLayout } from '@/components/studio/StudioUI';
import useHistory from '@/components/studio/useHistory';
import ScenarioPad, { ICONS } from './ScenarioPad';
import { drawScenarios, fullness, landOf, LAYERS, loadFont, placesOf, ranksOf, SIZES, TREND, TREND_NAME, VIEWS } from './scenarioDraw';

const FROM = [['all', 'All models'], ['ecmwf_ens', 'ECMWF'], ['aifs_ens', 'ECMWF AI'], ['gefs', 'GFS'], ['icon_eps', 'ICON']];
const ABOUT = {
  all: 'Every run of all four ensembles, each counting once: 171 forecasts as far as five days ahead, 131 beyond (ICON ends there).',
  ecmwf_ens: 'The 50 runs of ECMWF’s ensemble, up to 15 days ahead.', aifs_ens: 'The 50 runs of ECMWF’s AI ensemble, up to 15 days ahead. It gives no gusts.',
  gefs: 'The 31 runs of the American GFS ensemble, up to 16 days ahead.', icon_eps: 'The 40 runs of the German ICON ensemble, up to 5 days ahead.',
};
const COUNT = ['', 'one scenario', 'two scenarios', 'three scenarios', 'four scenarios', 'five scenarios', 'six scenarios'], MOST = 6, DRAFT = 'mwuk_scenario_draft';
const dayIn = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const nameOfDay = (day) => (day.endsWith('-01-01') ? 'New Year’s Day' : day.endsWith('-12-25') ? 'Christmas Day' : new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }));
const titleFor = (day, n) => (n > 1 ? `${nameOfDay(day)}: ${COUNT[n]}` : `${nameOfDay(day)}: the forecast`);
const runTime = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', timeZone: 'UTC' }).replace(/, (\d+)/, ', $1Z');
const sum = (cards) => cards.reduce((a, c) => a + (c.pct || 0), 0);

/* a scenario as the editor holds it; `base` is the models' scenario its map comes from, or null for a blank map */
const blank = (pct) => ({ id: newId(), base: null, pct, was: '', trend: 'none', name: '', when: '', text: '', marks: [] });
const cardFrom = (s, i) => { const u = supportOf(s); return { ...blank(s.pct), base: i, was: s.was == null || u.id === 'none' ? '' : `was ${s.was}%`, trend: u.id, name: trackWords(s).replace(/^The low /, 'Low '), when: whenWords(s), text: effectWords(s) }; };
const cardsFrom = (data) => data.scenarios.map(cardFrom);
const LOOK = { layout: 'wide', view: 'uk', layer: 'snow', simple: false, show: { model: true, track: true, isobars: true, towns: true, figures: true } };
const fresh = () => ({ mode: 'models', look: LOOK, models: { data: null, title: '', note: '', cards: [] }, own: { data: null, day: dayIn(2), title: titleFor(dayIn(2), 3), note: '', cards: [50, 30, 20].map(blank) } });
/* a saved graphic: since 30 Dec 2026 (v 5) as it is held here; before, the models' three with their words */
function opened(s) {
  if (s.v >= 5) return { ...fresh(), mode: s.mode, look: { ...LOOK, ...s.look }, [s.mode]: s.board };
  const cards = cardsFrom(s.data).map((c, i) => ({ ...c, name: s.texts[i]?.head || '', text: s.texts[i]?.text || '' }));
  return { ...fresh(), look: { ...LOOK, layout: s.layout, view: s.view === 'far' ? 'far' : 'uk', layer: s.layer === 'gust' ? 'gust' : 'wet', show: { ...LOOK.show, ...s.show } }, models: { data: s.data, title: s.title, note: '', cards } };
}
/* what the figures and the bars on the picture are, in a line beside the key */
const FIGURES = { snow: 'By the towns: how many of the scenario’s forecasts have snow there.', wet: 'By the towns: the day’s rain and melted snow, the middle forecast.', gust: 'By the towns: the day’s strongest gust, the middle forecast.' };
const draftKept = () => { try { const d = JSON.parse(localStorage.getItem(DRAFT)); return d && Date.now() - d.at < 4 * 864e5 && d.doc?.own?.cards ? d.doc : null; } catch { return null; } };

async function askServer(q, again, live, tell) {
  for (let first = true; live(); first = false) {
    const r = await fetch(`/api/pastfuture/scenarios?day=${q.day}&from=${q.from}&n=${q.n}${again && first ? '&again=1' : ''}`, { headers: authHeaders() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.state === 'failed') throw new Error(j.error || 'The server did not answer. Try again in a minute.');
    if (j.state === 'ready') return j;
    tell(j);
    await new Promise((ok) => { setTimeout(ok, 2000); });
  }
  return null;
}

export default function ScenarioGraphicTool({ siteLogoUrl }) {
  const [doc, setDoc] = useState(() => draftKept() || fresh());
  const [day, setDay] = useState(() => dayIn(2)), [from, setFrom] = useState('all'), [n, setN] = useState(3);
  const [job, setJob] = useState(null), [error, setError] = useState('');
  const [assets, setAssets] = useState(null), [exporting, setExporting] = useState(false), [drawing, setDrawing] = useState(null), [level, setLevel] = useState('simple');
  const [saved, setSaved] = useState(null), [listing, setListing] = useState(false), [open, setOpen] = useState(false), [saving, setSaving] = useState('');
  const canvas = useRef(null), turn = useRef(0), shown = useRef(null), history = useHistory(doc, setDoc);
  const { mode, look } = doc, own = mode === 'own', board = doc[mode], { cards, data } = board, theDay = own ? board.day : data?.day;

  useEffect(() => {
    let live = true;
    const icons = Promise.all(Object.keys(ICONS).map((id) => loadImage(`/icons/wx/${id}.svg`).then((im) => [id, im]))).then(Object.fromEntries);
    Promise.all([loadImage('/geo/relief-dark.webp'), loadImage(siteLogoUrl).then((i) => i || loadImage('/logo.png')), loadCountries().catch(() => null), icons, loadFont()])
      .then(([relief, logo, countries, wx]) => live && setAssets({ relief, logo, land: countries && landOf(countries), icons: wx }));
    return () => { live = false; };
  }, [siteLogoUrl]);
  useEffect(() => () => { turn.current += 1; }, []);                          // leaving the tool ends the asking
  /* what is being made is kept in this browser: a page closed by mistake loses nothing */
  useEffect(() => { const id = setTimeout(() => { try { localStorage.setItem(DRAFT, JSON.stringify({ at: Date.now(), doc })); } catch { /* no room: then not */ } }, 900); return () => clearTimeout(id); }, [doc]);

  const put = useCallback((patch) => setDoc((d) => ({ ...d, [d.mode]: { ...d[d.mode], ...(typeof patch === 'function' ? patch(d[d.mode]) : patch) } })), []);
  const setCard = useCallback((i, patch) => put((b) => ({ cards: b.cards.map((c, k) => (k === i ? { ...c, ...(typeof patch === 'function' ? patch(c) : patch) } : c)) })), [put]);
  const setLook = (patch) => setDoc((d) => ({ ...d, look: { ...d.look, ...patch } }));
  /* the cards changed in number or order; a title the editor has not touched goes with their number */
  const setCards = (next) => put((b) => { const to = typeof next === 'function' ? next(b.cards) : next; return { cards: to, title: b.title === titleFor(b.day, b.cards.length) ? titleFor(b.day, to.length) : b.title }; });

  const load = useCallback(async (again = false) => {
    const mine = turn.current += 1, live = () => turn.current === mine;
    setError(''); setJob({ done: 0, total: 0, what: 'Looking for the newest runs' });
    try {
      const j = await askServer({ day, from, n }, again, live, setJob);
      if (!j || !live()) return;
      /* what was drawn stays on the map of the same number */
      setDoc((d) => ({ ...d, models: { data: j, title: titleFor(j.day, j.scenarios.length), note: '', cards: cardsFrom(j).map((c, i) => ({ ...c, marks: d.models.data?.day === j.day ? d.models.cards[i]?.marks || [] : [] })) } }));
    } catch (e) { if (live()) setError(e.message); } finally { if (live()) setJob(null); }
  }, [day, from, n]);

  const names = useMemo(() => ranksOf(cards), [cards]), withMaps = !!data && cards.some((c) => c.base != null);
  const spec = useMemo(() => {
    if (!assets || !cards.length) return null;
    const source = data && withMaps ? sourceWords(data) : '', { show, layer } = look;
    const note = [withMaps && show.model && show.towns && show.figures && FIGURES[layer], !own && !look.simple && data.models.length > 1 && 'Bars: the share of each model’s forecasts.', board.note].filter(Boolean).join(' ');
    return { ...look, cards, data, assets, title: board.title, note, sub: theDay ? dayWords(theDay) : '', share: own ? 'chance' : 'of forecasts', bars: !own, source: own ? `The likelihoods are MyWeatherUK’s own forecast${source ? `. Maps drawn over the middle of groups from ${source}` : ''}` : source };
  }, [assets, look, cards, data, board.title, board.note, theDay, own, withMaps]);
  const [W, H] = SIZES[look.layout], places = useMemo(() => placesOf(look.layout, Math.max(1, cards.length), fullness(cards, look.simple)), [look.layout, look.simple, cards]);
  const at = drawing != null && cards.length ? Math.min(drawing, cards.length - 1) : null;
  const paint = useCallback((c, k) => {
    c.width = W * k; c.height = H * k;
    const ctx = c.getContext('2d');
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawScenarios(ctx, spec);
  }, [W, H, spec]);
  useEffect(() => {
    if (!spec || !canvas.current) return undefined;
    const id = requestAnimationFrame(() => paint(canvas.current, 1));
    return () => cancelAnimationFrame(id);
  }, [spec, paint, at]);

  const download = async () => {
    setExporting(true);
    await new Promise((ok) => { setTimeout(ok, 30); });
    try { const c = document.createElement('canvas'); paint(c, 2); downloadCanvas(c, `${own ? 'forecast' : 'scenarios'}-${theDay}-${look.layout}.jpg`); } catch (e) { toast.error(`The picture could not be made: ${e.message}`); } finally { setExporting(false); }
  };
  const save = async () => {
    setSaving('busy');
    try {
      await mwuk.entities.WeatherGraphic.create({ title: `${board.title} · ${own ? 'My own' : data.which === 'all' ? 'All models' : modelName(data.which)}`, published: false, is_forecast: false,
        graphic_tool_state: { _scenarioTool: true, v: 5, mode, look, board: withMaps ? board : { ...board, data: null } } });
      setSaving('done'); setTimeout(() => setSaving(''), 1800);
    } catch { setSaving(''); toast.error('It could not be saved. Try again in a minute.'); }
  };
  const list = async () => {
    setOpen(true); setListing(true);
    try { setSaved((await mwuk.entities.WeatherGraphic.filter({}, '-created_date', 100)).filter((g) => g.graphic_tool_state?._scenarioTool && g.graphic_tool_state.v >= 4)); } catch { toast.error('The saved graphics could not be read.'); } finally { setListing(false); }
  };
  const reopen = (g) => {
    const d = opened(g.graphic_tool_state);
    turn.current += 1; setJob(null); setError(''); setDrawing(null); setOpen(false); setDoc(d);
    if (d.mode === 'models') { setDay(d.models.data.day); setFrom(d.models.data.which); setN(d.models.data.scenarios.length); }
  };
  const draw = (i) => { setDrawing(i); if (i != null) setTimeout(() => shown.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60); };
  /* a click on a map in the picture opens it for drawing */
  const onPicture = (e) => { const r = e.currentTarget.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * W, y = ((e.clientY - r.top) / r.height) * H, i = places.findIndex(({ map: m }) => x > m.x && x < m.x + m.w && y > m.y && y < m.y + m.h); if (i >= 0) draw(i); };

  const have = doc.models.data, stale = !own && have && (have.day !== day || have.which !== from || have.scenarios.length !== n);
  const pc = job?.total ? Math.round((100 * job.done) / job.total) : 0, total = sum(cards);
  const even = () => setCards((l) => { const all = sum(l) || l.length, parts = l.map((c) => ((sum(l) ? c.pct : 1) * 100) / all), to = parts.map(Math.floor); let left = 100 - to.reduce((a, b) => a + b, 0); parts.map((p, i) => [p - to[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { to[i] += 1; left -= 1; } }); return l.map((c, i) => ({ ...c, pct: to[i] })); });
  const many = (k) => setCards((l) => (k <= l.length ? l.slice(0, k) : [...l, ...Array.from({ length: k - l.length }, () => blank(Math.max(0, Math.round((100 - sum(l)) / (k - l.length)))))]));
  const shift = (i, by) => setCards((l) => { const to = [...l]; [to[i], to[i + by]] = [to[i + by], to[i]]; return to; });

  const controls = (
    <>
      <Section id="scg-from" icon={Layers} color="#38bdf8" title="Scenarios" sub={own ? `My own forecast · ${COUNT[cards.length]}` : data ? `${dayWords(data.day)} · ${data.members} forecasts` : 'Choose, then work them out'}>
        <Seg value={mode} onChange={(m) => { setDrawing(null); setDoc((d) => ({ ...d, mode: m })); }} options={[['models', 'From the models'], ['own', 'My own forecast']]} />
        {!own && (
          <>
            <div className="sg-grid2">
              <Field label="Day"><input type="date" className="sg-input" value={day} min={dayIn(0)} max={dayIn(15)} onChange={(e) => e.target.value && setDay(e.target.value)} /></Field>
              <div><span className="sg-label">How many scenarios</span><Seg value={n} onChange={setN} options={[2, 3, 4, 5].map((k) => [k, String(k)])} /></div>
            </div>
            <div><span className="sg-label">Ensemble</span><Seg value={from} onChange={setFrom} options={FROM} /></div>
            <p className="sg-note">{ABOUT[from]}</p>
            <div className="sg-row">
              <Btn primary color="#0ea5e9" icon={job ? Loader2 : Layers} disabled={!!job} onClick={() => load(false)}>{job ? 'Working them out…' : 'Work out the scenarios'}</Btn>
              {data && !stale && !job && <Btn icon={RefreshCw} onClick={() => load(true)}>Look for newer runs</Btn>}
            </div>
            {job && (
              <div role="status">
                <div style={{ height: 7, borderRadius: 9, background: 'var(--sg-field)', overflow: 'hidden' }}><div style={{ height: '100%', width: `${pc}%`, background: 'var(--sg-accent)', transition: 'width .4s' }} /></div>
                <p className="sg-note" style={{ marginTop: 6 }}>{job.total && job.done === job.total ? 'Sorting the forecasts…' : job.total ? `Reading ${job.what}: ${pc}%` : `${job.what}…`} The first time for a day takes about 5 to 10 minutes with all models, 2 with one. It goes on if you leave this page.</p>
              </div>
            )}
            {error && <p className="sg-note" role="alert" style={{ color: 'var(--sg-red)' }}>{error}</p>}
            {stale && !job && <p className="sg-note" style={{ color: 'var(--sg-amber)' }}>The graphic still shows {dayWords(have.day)}, {have.which === 'all' ? 'all models' : modelName(have.which)}, {COUNT[have.scenarios.length]}.</p>}
          </>
        )}
        {own && (
          <>
            <div className="sg-grid2">
              <Field label="Day"><input type="date" className="sg-input" value={board.day} onChange={(e) => { const to = e.target.value; if (to) put((b) => ({ day: to, title: b.title === titleFor(b.day, b.cards.length) ? titleFor(to, b.cards.length) : b.title })); }} /></Field>
              <div><span className="sg-label">How many scenarios</span><Seg value={cards.length} onChange={many} options={Array.from({ length: MOST }, (_, i) => [i + 1, String(i + 1)])} /></div>
            </div>
            <div className="sg-row">
              {have && <Btn icon={Copy} onClick={() => put(() => ({ data: have, day: have.day, title: titleFor(have.day, have.scenarios.length), note: '', cards: doc.models.cards.map((c) => ({ ...c, id: newId(), was: '' })) }))}>Start from the models’ {COUNT[have.scenarios.length]}</Btn>}
              <Btn icon={RotateCcw} onClick={() => { setDrawing(null); put(fresh().own); }}>Start blank</Btn>
            </div>
            <p className="sg-note">{have ? 'Undo brings back what was there.' : 'The maps are blank for you to draw on. To begin from the models instead, work out their scenarios first under “From the models”.'}</p>
          </>
        )}
      </Section>

      <Section id="scg-look" icon={SlidersHorizontal} color="#a78bfa" title="Look" sub={`${look.layout === 'wide' ? 'Wide' : 'Tall'} · ${VIEWS[look.view].label}${withMaps ? ` · ${LAYERS[look.layer]}` : ''}`}>
        <div><span className="sg-label">Shape</span><Seg value={look.layout} onChange={(v) => setLook({ layout: v })} options={[['wide', 'Wide 16:9'], ['tall', 'Tall 9:16']]} /></div>
        <div><span className="sg-label">Map</span><Seg value={look.view} onChange={(v) => setLook({ view: v })} options={Object.entries(VIEWS).map(([id, v]) => [id, v.label])} /></div>
        {withMaps && <div><span className="sg-label">The models’ weather</span><Seg value={look.show.model ? look.layer : 'none'} onChange={(v) => setLook(v === 'none' ? { show: { ...look.show, model: false } } : { layer: v, show: { ...look.show, model: true } })} options={[...Object.entries(LAYERS), ['none', 'None']]} /></div>}
        <div><span className="sg-label">On the maps</span>
          <div className="sg-row">{[...(withMaps ? [['track', 'Path of the low'], ['isobars', 'Isobars']] : []), ['towns', 'Towns'], ...(withMaps && look.show.towns && look.show.model ? [['figures', 'Figures by the towns']] : [])].map(([k, l]) => <Btn key={k} sm on={look.show[k]} onClick={() => setLook({ show: { ...look.show, [k]: !look.show[k] } })}>{l}</Btn>)}</div>
        </div>
        <div><span className="sg-label">Under the maps</span><Seg value={look.simple ? 'less' : 'all'} onChange={(v) => setLook({ simple: v === 'less' })} options={[['all', own ? 'Smaller text' : 'Everything'], ['less', own ? 'Larger maps' : 'Words only, larger maps']]} /></div>
      </Section>

      {(own || data) && (
        <Section id="scg-words" icon={PenLine} color="#34d399" title={own ? 'Likelihoods and words' : 'Words'} sub={own ? `Together ${total}%` : 'Written from the data, yours to change'}
          right={own ? null : <Btn sm icon={RotateCcw} onClick={() => put((b) => ({ title: titleFor(b.data.day, b.cards.length), note: '', cards: cardsFrom(b.data).map((c, i) => ({ ...c, marks: b.cards[i].marks })) }))}>Start again</Btn>}>
          <Field label="Title"><input className="sg-input" value={board.title} maxLength={70} onChange={(e) => put({ title: e.target.value })} /></Field>
          <Field label="Note beside the key"><input className="sg-input" value={board.note} maxLength={170} placeholder="Nothing" onChange={(e) => put({ note: e.target.value })} /></Field>
          {own && cards.length > 1 && (
            <div className="sg-row">
              {total !== 100 && <Btn sm color="#fbbf24" on icon={Check} onClick={even}>Make them add to 100%</Btn>}
              <Btn sm onClick={() => setCards((l) => [...l].sort((a, b) => b.pct - a.pct))}>Likeliest first</Btn>
              {total !== 100 && <span className="sg-note" style={{ color: 'var(--sg-amber)' }}>Together they are {total}%.</span>}
            </div>
          )}
          {cards.map((c, i) => (
            <div key={c.id} className="sg-panel">
              <div className="sg-row">
                <b style={{ flex: 1, fontSize: 13 }}>Scenario {i + 1}{names.names[i] ? ` · ${names.names[i]}` : ''}{own ? '' : ` · ${c.pct}%`}</b>
                {own && cards.length > 1 && <><Btn sm icon={ArrowLeft} aria-label="Earlier" title="Earlier" disabled={!i} onClick={() => shift(i, -1)} /><Btn sm icon={ArrowRight} aria-label="Later" title="Later" disabled={i === cards.length - 1} onClick={() => shift(i, 1)} /></>}
                {own && cards.length < MOST && <Btn sm icon={Copy} aria-label="Copy this scenario" title="Copy this scenario" onClick={() => setCards((l) => [...l.slice(0, i + 1), { ...l[i], id: newId() }, ...l.slice(i + 1)])} />}
                {own && cards.length > 1 && <Btn sm danger icon={Trash2} aria-label="Delete this scenario" title="Delete this scenario" onClick={() => setCards((l) => l.filter((_, k) => k !== i))} />}
              </div>
              {own && (
                <div className="sg-row" style={{ flexWrap: 'nowrap' }}>
                  <input type="range" className="sg-range" style={{ flex: 1, minWidth: 0 }} min={0} max={100} value={c.pct} aria-label={`Scenario ${i + 1}, likelihood`} onChange={(e) => setCard(i, { pct: Number(e.target.value) })} />
                  <input type="number" className="sg-input" style={{ width: 70 }} min={0} max={100} value={c.pct} aria-label={`Scenario ${i + 1}, likelihood in per cent`} onChange={(e) => setCard(i, { pct: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) })} />
                  <b>%</b>
                </div>
              )}
              <input className="sg-input" aria-label={`Scenario ${i + 1}, name`} placeholder="Name, for example: Through the Channel" value={c.name} maxLength={60} onChange={(e) => setCard(i, { name: e.target.value })} />
              <input className="sg-input" aria-label={`Scenario ${i + 1}, time`} placeholder="Time, for example: Fri 1 Jan, about 10:00" value={c.when} maxLength={48} onChange={(e) => setCard(i, { when: e.target.value })} />
              <textarea className="sg-input" aria-label={`Scenario ${i + 1}, text`} placeholder="What it would bring" rows={3} value={c.text} maxLength={320} onChange={(e) => setCard(i, { text: e.target.value })} />
              {own && <div><span className="sg-label">Support</span><Seg value={c.trend} onChange={(t) => setCard(i, { trend: t })} options={[['none', 'Not shown'], ...Object.keys(TREND).map((t) => [t, TREND_NAME[t].split(' ')[0]])]} /></div>}
              {own && data && <Field label="Map"><select className="sg-input" value={c.base == null ? '' : c.base} onChange={(e) => setCard(i, { base: e.target.value === '' ? null : Number(e.target.value) })}><option value="">Blank</option>{data.scenarios.map((s, k) => <option key={k} value={k}>The models’ scenario {k + 1} ({s.pct}%)</option>)}</select></Field>}
              <div className="sg-row"><Btn sm icon={PenLine} color="#34d399" on={at === i} onClick={() => draw(i)}>Draw on its map{c.marks.length ? ` (${c.marks.length})` : ''}</Btn></div>
            </div>
          ))}
          {own && cards.length < MOST && <Btn icon={Plus} onClick={() => many(cards.length + 1)}>Add a scenario</Btn>}
        </Section>
      )}

      {!own && data && (
        <Section id="scg-support" icon={CalendarDays} color="#fbbf24" title="Support, model by model" sub="Share of each ensemble, and the run before">
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
              <thead><tr>{['', ...data.scenarios.map((_, i) => String(i + 1))].map((h, i) => <th key={i} style={{ textAlign: h ? 'right' : 'left', padding: '4px 6px', color: 'var(--sg-dim)', fontWeight: 650 }}>{h ? `Scenario ${h}` : ''}</th>)}</tr></thead>
              <tbody>
                {data.models.map((m) => (
                  <tr key={m.id} style={{ borderTop: '1px solid var(--sg-border)' }}>
                    <td style={{ padding: '6px' }}><b>{modelName(m.id)}</b><br /><small className="sg-note">{runTime(m.run)}{m.last ? `, before ${runTime(m.last)}` : ''}</small></td>
                    {data.scenarios.map((s, i) => { const b = s.by[m.id]; return <td key={i} style={{ textAlign: 'right', padding: '6px' }}><b>{Math.round((100 * b.now) / b.of)}%</b>{b.wasOf ? <><br /><small className="sg-note">was {Math.round((100 * b.was) / b.wasOf)}%</small></> : null}</td>; })}
                  </tr>
                ))}
                <tr style={{ borderTop: '1px solid var(--sg-border2)' }}>
                  <td style={{ padding: '6px' }}><b>Together</b></td>
                  {data.scenarios.map((s, i) => { const u = supportOf(s); return <td key={i} style={{ textAlign: 'right', padding: '6px' }}><b>{s.pct}%</b><br /><small style={{ fontWeight: 700, color: TREND[u.id] ? `color-mix(in srgb, ${TREND[u.id]} 70%, var(--sg-text))` : undefined }}>{u.label}</small></td>; })}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="sg-note">A change of less than 5 points counts as the same: so small a step can be chance.{data.leftOut?.length ? ` Not in it: ${data.leftOut.map((m) => modelName(m.id)).join(', ')} (no run reaches that day, or it could not be read).` : ''}</p>
        </Section>
      )}
    </>
  );
  const toolbar = (
    <div className="sg-toolbar" ref={shown} style={{ scrollMarginTop: 120 }}>
      {cards.length > 0 && <Seg value={at == null ? 'all' : at} onChange={(v) => draw(v === 'all' ? null : v)} options={[['all', 'Whole graphic'], ...cards.map((_, i) => [i, `Draw on ${i + 1}`, PenLine])]} />}
      <span className="sg-grow" />
      <Btn primary color="#0ea5e9" icon={exporting ? Loader2 : Download} disabled={!spec || exporting} onClick={download}>{exporting ? 'Making the picture…' : 'Download JPG'}</Btn>
      <Btn on={saving === 'done'} color="#22c55e" icon={saving === 'busy' ? Loader2 : saving === 'done' ? Check : Save} disabled={!cards.length || !!saving} onClick={save}>{saving === 'done' ? 'Saved' : 'Save'}</Btn>
      <Btn icon={FolderOpen} data-pop-toggle onClick={() => (open ? setOpen(false) : list())}>Saved</Btn>
      {open && <Popover title="Saved scenarios" onClose={() => setOpen(false)}><SavedList items={saved || []} loading={listing} onOpen={reopen}
        onDelete={async (g) => { try { await mwuk.entities.WeatherGraphic.delete(g.id); setSaved((l) => l.filter((x) => x.id !== g.id)); } catch { toast.error('It could not be deleted.'); } }} /></Popover>}
    </div>
  );
  const preview = !cards.length
    ? <div className="sg-panel" style={{ minHeight: 260, alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}><b>No scenarios yet</b><p className="sg-note">Choose a day and the models, then press “Work out the scenarios”. Or choose “My own forecast” and draw it yourself.</p></div>
    : at != null && spec
      ? <ScenarioPad place={places[at]} card={cards[at]} scene={data && cards[at].base != null ? data.scenarios[cards[at].base] : null} grid={data?.grid} spec={spec} name={names.names[at]} share={spec.share} first={names.first[at]} level={level} setLevel={setLevel} history={history} others={cards.length - 1}
          onMarks={(f) => setCard(at, (c) => ({ marks: f(c.marks || []) }))} onCopyAll={(m) => { put((b) => ({ cards: b.cards.map((c, k) => (k === at ? c : { ...c, marks: [...(c.marks || []), { ...m, id: newId() }] })) })); toast.success('It is on every scenario’s map now.'); }} />
      : <canvas ref={canvas} className="sg-canvas" width={W} height={H} onClick={onPicture} title="Click a map to draw on it" style={{ cursor: 'pointer', width: look.layout === 'wide' ? '100%' : 'min(100%, 620px)', margin: '0 auto' }} role="img" aria-label={`${board.title}, ${theDay ? dayWords(theDay) : ''}`} />;
  return <StudioLayout controls={controls} toolbar={toolbar} preview={preview} />;
}
