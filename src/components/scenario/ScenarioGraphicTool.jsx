/* Graphic Studio, Past & Future: the Scenarios graphic (29 Dec 2026, at the user's request). Three ways a day could go, from one model's ensemble or
   from all of them together, each with its likelihood and whether it gains, keeps or loses support since the last run. The working out is the server's
   (server/scenarioRuns.js), the drawing scenarioDraw.js, the words src/lib/scenarioWords.js; everything written on the graphic can be changed here. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Check, Download, FolderOpen, Layers, Loader2, PenLine, RefreshCw, RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { mwuk } from '@/api/mwuk';
import { authHeaders } from '@/lib/session';
import { downloadCanvas, loadImage } from '@/lib/canvasGraphic';
import { loadCountries } from '@/lib/countryOutlines';
import { dayWords, effectWords, modelName, rankNames, sourceWords, supportOf, trackWords } from '@/lib/scenarioWords';
import { Btn, Field, Popover, SavedList, Section, Seg, StudioLayout } from '@/components/studio/StudioUI';
import { drawScenarios, landOf, LAYERS, loadFont, SIZES, SUPPORT, VIEWS } from './scenarioDraw';

const FROM = [['all', 'All models'], ['ecmwf_ens', 'ECMWF'], ['aifs_ens', 'ECMWF AI'], ['gefs', 'GFS'], ['icon_eps', 'ICON']];
const ABOUT = {
  all: 'Every run of all four ensembles, each counting once: 171 forecasts as far as five days ahead, 131 beyond (ICON ends there).',
  ecmwf_ens: 'The 50 runs of ECMWF’s ensemble, up to 15 days ahead.', aifs_ens: 'The 50 runs of ECMWF’s AI ensemble, up to 15 days ahead. It gives no gusts.',
  gefs: 'The 31 runs of the American GFS ensemble, up to 16 days ahead.', icon_eps: 'The 40 runs of the German ICON ensemble, up to 5 days ahead.',
};
const dayIn = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const titleFor = (day) => (day.endsWith('-01-01') ? 'New Year’s Day: three scenarios' : day.endsWith('-12-25') ? 'Christmas Day: three scenarios'
  : `${new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })}: three scenarios`);
const wordsFor = (data) => data.scenarios.map((s) => ({ head: trackWords(s), text: effectWords(s) }));
const runTime = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', timeZone: 'UTC' }).replace(/, (\d+)/, ', $1Z');

async function askServer(day, from, again, live, tell) {
  for (let first = true; live(); first = false) {
    const r = await fetch(`/api/pastfuture/scenarios?day=${day}&from=${from}${again && first ? '&again=1' : ''}`, { headers: authHeaders() });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.state === 'failed') throw new Error(j.error || 'The server did not answer. Try again in a minute.');
    if (j.state === 'ready') return j;
    tell(j);
    await new Promise((ok) => { setTimeout(ok, 2000); });
  }
  return null;
}

export default function ScenarioGraphicTool({ siteLogoUrl }) {
  const [day, setDay] = useState(() => dayIn(3)), [from, setFrom] = useState('all');
  const [data, setData] = useState(null), [job, setJob] = useState(null), [error, setError] = useState('');
  const [title, setTitle] = useState(''), [texts, setTexts] = useState([]);
  const [layout, setLayout] = useState('wide'), [view, setView] = useState('uk'), [layer, setLayer] = useState('wet');
  const [show, setShow] = useState({ track: true, isobars: true, towns: true });
  const [assets, setAssets] = useState(null), [exporting, setExporting] = useState(false);
  const [saved, setSaved] = useState(null), [listing, setListing] = useState(false), [open, setOpen] = useState(false), [saving, setSaving] = useState('');
  const canvas = useRef(null), turn = useRef(0);

  useEffect(() => {
    let live = true;
    Promise.all([loadImage('/geo/relief-dark.webp'), loadImage(siteLogoUrl).then((i) => i || loadImage('/logo.png')), loadCountries().catch(() => null), loadFont()])
      .then(([relief, logo, countries]) => live && setAssets({ relief, logo, land: countries && landOf(countries) }));
    return () => { live = false; };
  }, [siteLogoUrl]);
  useEffect(() => () => { turn.current += 1; }, []);                          // leaving the tool ends the asking

  const load = useCallback(async (again = false) => {
    const mine = turn.current += 1, live = () => turn.current === mine;
    setError(''); setJob({ done: 0, total: 0, what: 'Looking for the newest runs' });
    try {
      const j = await askServer(day, from, again, live, setJob);
      if (!j || !live()) return;
      setData(j); setTitle(titleFor(j.day)); setTexts(wordsFor(j));
    } catch (e) { if (live()) setError(e.message); } finally { if (live()) setJob(null); }
  }, [day, from]);

  const spec = useMemo(() => (data && assets ? { data, title, dateLine: dayWords(data.day), texts, source: sourceWords(data), layout, view, layer, show, assets } : null), [data, assets, title, texts, layout, view, layer, show]);
  const [W, H] = SIZES[layout];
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
  }, [spec, paint]);

  const download = async () => {
    setExporting(true);
    await new Promise((ok) => { setTimeout(ok, 30); });
    try { const c = document.createElement('canvas'); paint(c, 2); downloadCanvas(c, `scenarios-${data.day}-${layout}.jpg`); } catch (e) { toast.error(`The picture could not be made: ${e.message}`); } finally { setExporting(false); }
  };
  const save = async () => {
    setSaving('busy');
    try {
      await mwuk.entities.WeatherGraphic.create({ title: `${title} · ${from === 'all' ? 'All models' : modelName(from)}`, published: false, is_forecast: false,
        graphic_tool_state: { _scenarioTool: true, v: 4, data, title, texts, layout, view, layer, show } });
      setSaving('done'); setTimeout(() => setSaving(''), 1800);
    } catch { setSaving(''); toast.error('It could not be saved. Try again in a minute.'); }
  };
  const list = async () => {
    setOpen(true); setListing(true);
    try { setSaved((await mwuk.entities.WeatherGraphic.filter({}, '-created_date', 100)).filter((g) => g.graphic_tool_state?._scenarioTool && g.graphic_tool_state.v >= 4)); } catch { toast.error('The saved graphics could not be read.'); } finally { setListing(false); }
  };
  const reopen = (g) => {
    const s = g.graphic_tool_state;
    turn.current += 1; setJob(null); setError('');
    setData(s.data); setDay(s.data.day); setFrom(s.data.which); setTitle(s.title); setTexts(s.texts); setLayout(s.layout); setView(s.view); setLayer(s.layer); setShow(s.show); setOpen(false);
  };

  const stale = data && (data.day !== day || data.which !== from), names = data ? rankNames(data.scenarios.map((s) => s.pct)) : [];
  const setText = (i, k, v) => setTexts((t) => t.map((x, n) => (n === i ? { ...x, [k]: v } : x)));
  const pc = job?.total ? Math.round((100 * job.done) / job.total) : 0;

  const controls = (
    <>
      <Section id="scg-from" icon={Layers} color="#38bdf8" title="Day and models" sub={data && !stale ? `${dayWords(data.day)} · ${data.members} forecasts` : 'Choose, then work them out'}>
        <Field label="Day"><input type="date" className="sg-input" value={day} min={dayIn(0)} max={dayIn(15)} onChange={(e) => e.target.value && setDay(e.target.value)} /></Field>
        <div><span className="sg-label">Ensemble</span><Seg value={from} onChange={setFrom} options={FROM} /></div>
        <p className="sg-note">{ABOUT[from]}</p>
        <div className="sg-row">
          <Btn primary color="#0ea5e9" icon={job ? Loader2 : Layers} disabled={!!job} onClick={() => load(false)}>{job ? 'Working them out…' : 'Work out the scenarios'}</Btn>
          {data && !stale && !job && <Btn icon={RefreshCw} onClick={() => load(true)}>Look for newer runs</Btn>}
        </div>
        {job && (
          <div role="status">
            <div style={{ height: 7, borderRadius: 9, background: 'var(--sg-field)', overflow: 'hidden' }}><div style={{ height: '100%', width: `${pc}%`, background: 'var(--sg-accent)', transition: 'width .4s' }} /></div>
            <p className="sg-note" style={{ marginTop: 6 }}>{job.total && job.done === job.total ? 'Sorting the forecasts…' : job.total ? `Reading ${job.what}: ${pc}%` : `${job.what}…`} The first time for a day can take a quarter of an hour or more with all models, less with one. It goes on if you leave this page.</p>
          </div>
        )}
        {error && <p className="sg-note" role="alert" style={{ color: 'var(--sg-red)' }}>{error}</p>}
        {stale && !job && <p className="sg-note" style={{ color: 'var(--sg-amber)' }}>The graphic still shows {dayWords(data.day)}, {data.which === 'all' ? 'all models' : modelName(data.which)}.</p>}
      </Section>

      <Section id="scg-look" icon={SlidersHorizontal} color="#a78bfa" title="Look" sub={`${LAYERS[layer]} · ${layout === 'wide' ? 'Wide' : 'Tall'} · ${VIEWS[view].label}`}>
        <div><span className="sg-label">Forecast</span><Seg value={layer} onChange={setLayer} options={Object.entries(LAYERS)} /></div>
        <div><span className="sg-label">Shape</span><Seg value={layout} onChange={setLayout} options={[['wide', 'Wide 16:9'], ['tall', 'Tall 9:16']]} /></div>
        <div><span className="sg-label">Map</span><Seg value={view} onChange={setView} options={Object.entries(VIEWS).map(([id, v]) => [id, v.label])} /></div>
        <div><span className="sg-label">On the maps</span>
          <div className="sg-row">{[['track', 'Track'], ['isobars', 'Isobars'], ['towns', 'Town figures']].map(([k, l]) => <Btn key={k} sm on={show[k]} onClick={() => setShow((s) => ({ ...s, [k]: !s[k] }))}>{l}</Btn>)}</div>
        </div>
      </Section>

      {data && (
        <Section id="scg-words" icon={PenLine} color="#34d399" title="Words" sub="Written from the data, yours to change"
          right={<Btn sm icon={RotateCcw} onClick={() => { setTitle(titleFor(data.day)); setTexts(wordsFor(data)); }}>Start again</Btn>}>
          <Field label="Title"><input className="sg-input" value={title} maxLength={70} onChange={(e) => setTitle(e.target.value)} /></Field>
          {data.scenarios.map((s, i) => (
            <div key={i} className="sg-panel">
              <span className="sg-label" style={{ margin: 0 }}>{names[i]} · {s.pct}%</span>
              <input className="sg-input" aria-label={`Scenario ${i + 1}, heading`} value={texts[i]?.head || ''} maxLength={90} onChange={(e) => setText(i, 'head', e.target.value)} />
              <textarea className="sg-input" aria-label={`Scenario ${i + 1}, text`} rows={3} value={texts[i]?.text || ''} maxLength={220} onChange={(e) => setText(i, 'text', e.target.value)} />
            </div>
          ))}
        </Section>
      )}

      {data && (
        <Section id="scg-support" icon={CalendarDays} color="#fbbf24" title="Support, model by model" sub="Share of each ensemble, and the run before">
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
              <thead><tr>{['', ...names].map((h, i) => <th key={i} style={{ textAlign: h ? 'right' : 'left', padding: '4px 6px', color: 'var(--sg-dim)', fontWeight: 650 }}>{h}</th>)}</tr></thead>
              <tbody>
                {data.models.map((m) => (
                  <tr key={m.id} style={{ borderTop: '1px solid var(--sg-border)' }}>
                    <td style={{ padding: '6px' }}><b>{modelName(m.id)}</b><br /><small className="sg-note">{runTime(m.run)}{m.last ? `, before ${runTime(m.last)}` : ''}</small></td>
                    {data.scenarios.map((s, i) => { const b = s.by[m.id]; return <td key={i} style={{ textAlign: 'right', padding: '6px' }}><b>{Math.round((100 * b.now) / b.of)}%</b>{b.wasOf ? <><br /><small className="sg-note">was {Math.round((100 * b.was) / b.wasOf)}%</small></> : null}</td>; })}
                  </tr>
                ))}
                <tr style={{ borderTop: '1px solid var(--sg-border2)' }}>
                  <td style={{ padding: '6px' }}><b>Together</b></td>
                  {data.scenarios.map((s, i) => { const u = supportOf(s); return <td key={i} style={{ textAlign: 'right', padding: '6px' }}><b>{s.pct}%</b><br /><small style={{ fontWeight: 700, color: `color-mix(in srgb, ${SUPPORT[u.id]} 70%, var(--sg-text))` }}>{u.label}</small></td>; })}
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
    <div className="sg-toolbar">
      <Btn primary color="#0ea5e9" icon={exporting ? Loader2 : Download} disabled={!spec || exporting} onClick={download}>{exporting ? 'Making the picture…' : 'Download JPG'}</Btn>
      <Btn on={saving === 'done'} color="#22c55e" icon={saving === 'busy' ? Loader2 : saving === 'done' ? Check : Save} disabled={!data || !!saving} onClick={save}>{saving === 'done' ? 'Saved' : 'Save'}</Btn>
      <Btn icon={FolderOpen} data-pop-toggle onClick={() => (open ? setOpen(false) : list())}>Saved</Btn>
      {open && <Popover title="Saved scenarios" onClose={() => setOpen(false)}><SavedList items={saved || []} loading={listing} onOpen={reopen}
        onDelete={async (g) => { try { await mwuk.entities.WeatherGraphic.delete(g.id); setSaved((l) => l.filter((x) => x.id !== g.id)); } catch { toast.error('It could not be deleted.'); } }} /></Popover>}
    </div>
  );
  const preview = data
    ? <canvas ref={canvas} className="sg-canvas" width={W} height={H} style={{ width: layout === 'wide' ? '100%' : 'min(100%, 620px)', margin: '0 auto' }} role="img" aria-label={`${title}, ${dayWords(data.day)}`} />
    : <div className="sg-panel" style={{ minHeight: 260, alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}><b>No scenarios yet</b><p className="sg-note">Choose a day and the models, then press “Work out the scenarios”.</p></div>;
  return <StudioLayout controls={controls} toolbar={toolbar} preview={preview} />;
}
