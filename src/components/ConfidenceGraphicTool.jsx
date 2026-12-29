/* Forecast Confidence graphic (Admin › Graphic Studio): the Forecast Confidence Index as a 1080 × 1920 picture,
   or a GIF of its line drawing itself on.

   The numbers are the last finished index (/api/confidence, worked out by the server after every Weather
   Patterns run) and are kept with a saved graphic, so it reopens exactly as it was made. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Bookmark, CalendarDays, Check, Download, FolderOpen, Gauge, Loader2, Moon, Play, RefreshCw, Sun, Type, X } from 'lucide-react';
import { StudioSplit, Section, Btn, Seg, Field, SavedList, Popover } from '@/components/studio/StudioUI';
import { saveStudioGraphic, listStudioGraphics, deleteStudioGraphic } from '@/components/studio/studioSaves';
import { loadImage } from '@/lib/canvasGraphic';
import { confidenceSentence } from '@/components/confidence/confidenceCurve';
import { confidenceGif, drawConfidence, rangeText, GW, GH, TITLE } from '@/components/confidence/confidenceDraw';

const TOOL = 'confidence', COLOR = '#22a06b';
const ukWhen = (iso) => {
  const d = new Date(iso), f = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', ...o }).format(d);
  return `${f({ weekday: 'long', day: 'numeric', month: 'long' })}, ${f({ hour: '2-digit', minute: '2-digit' })}`;
};
const pickDays = (issue) => issue.days.map(({ date, index, average }) => ({ date, index, average }));

export default function ConfidenceGraphicTool({ siteLogoUrl }) {
  const [src, setSrc] = useState(null);                 // { days, issued, runs, centres }
  const [status, setStatus] = useState({ busy: true, text: 'Loading the last run…' });
  const [saved, setSaved] = useState(null);             // the graphic opened from Saved, if any
  const [span, setSpan] = useState(14);
  const [look, setLook] = useState('dark');
  const [safe, setSafe] = useState(true);
  const [title, setTitle] = useState('');
  const [words, setWords] = useState('');
  const [list, setList] = useState(null), [pop, setPop] = useState(false), [saving, setSaving] = useState('');
  const [job, setJob] = useState(null);
  const [logo, setLogo] = useState(null);
  const cv = useRef(null), stop = useRef(false), anim = useRef(0);

  const load = useCallback(() => {
    setStatus({ busy: true, text: 'Loading the last run…' });
    setSaved(null);
    fetch('/api/confidence').then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then(({ issue }) => {
      if (!issue) { setStatus({ error: true, text: 'The first run has not finished yet' }); return; }
      setSrc({ days: pickDays(issue), issued: issue.issued, runs: issue.runs, centres: issue.centres });
      setStatus({ text: `Last run: ${ukWhen(issue.issued)}` });
    }).catch((e) => setStatus({ error: true, text: `It could not be loaded (${e.message})` }));
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { let live = true; loadImage(siteLogoUrl).then((i) => i || loadImage('/logo.png')).then((i) => live && setLogo(i)); return () => { live = false; }; }, [siteLogoUrl]);

  const days = useMemo(() => src?.days.slice(0, span) || null, [src, span]);
  const auto = days ? confidenceSentence(days) : '';
  const opts = useMemo(() => (days ? {
    days, look, safe, logo, title: title.trim() || TITLE, sentence: words.trim(),
    runText: `${src.runs} runs from ${src.centres} forecast centres. Last run ${new Date(src.issued).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '')}`,
  } : null), [days, look, safe, logo, title, words, src]);
  const paint = useCallback((t = 1) => { const c = cv.current?.getContext('2d'); if (c && opts) drawConfidence(c, { ...opts, t }); }, [opts]);
  useEffect(() => {
    cancelAnimationFrame(anim.current);
    paint();
    document.fonts?.ready.then(() => paint());
    return () => cancelAnimationFrame(anim.current);
  }, [paint]);
  const play = () => {
    cancelAnimationFrame(anim.current);
    const t0 = performance.now();
    const tick = (now) => { const u = Math.min(1, (now - t0) / 2000); paint(1 - (1 - u) ** 1.7); if (u < 1) anim.current = requestAnimationFrame(tick); };
    anim.current = requestAnimationFrame(tick);
  };

  const give = (blob, ext) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `MyWeatherUK_forecast-confidence_${days[0].date}_${span}-days.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  const still = (ext) => {
    const c = document.createElement('canvas');
    c.width = GW; c.height = GH;
    drawConfidence(c.getContext('2d'), opts);
    c.toBlob((b) => (b ? give(b, ext) : toast.error('The picture could not be made')), ext === 'jpg' ? 'image/jpeg' : 'image/png', 0.95);
  };
  const gif = async () => {
    stop.current = false;
    setJob(0);
    try {
      const b = await confidenceGif(opts, { onProgress: setJob, stopped: () => stop.current });
      if (b) { give(b, 'gif'); toast.success(`GIF made, ${(b.size / 1e6).toFixed(1)} MB`); }
    } catch (e) { toast.error(`The GIF could not be made: ${e.message}`); } finally { setJob(null); }
  };

  const listSaved = async () => { try { setList(await listStudioGraphics({ basic: false, keep: (s) => s.tool === TOOL })); } catch { setList([]); toast.error('The saved graphics could not be loaded.'); } };
  const save = async () => {
    setSaving('busy');
    try {
      await saveStudioGraphic({ basic: false, title: `Forecast Confidence · ${rangeText(days)}`, state: { tool: TOOL, v: 1, src, span, look, safe, title, words } });
      setSaving('done');
      setTimeout(() => setSaving(''), 1600);
      if (pop) listSaved();
    } catch (e) { setSaving(''); toast.error(`It could not be saved: ${e.message}`); }
  };
  const open = (g) => {
    const s = g.state;
    setPop(false); setSaved(g.title); setSrc(s.src); setSpan(s.span === 7 ? 7 : 14); setLook(s.look === 'light' ? 'light' : 'dark');
    setSafe(s.safe !== false); setTitle(s.title || ''); setWords(s.words || '');
    setStatus({ text: `Saved graphic, from the run of ${ukWhen(s.src.issued)}` });
  };
  const remove = async (g) => { try { await deleteStudioGraphic({ basic: false, id: g.id }); setList((l) => l.filter((x) => x.id !== g.id)); } catch (e) { toast.error(`It could not be deleted: ${e.message}`); } };

  const ready = !!opts && job == null;
  const controls = (
    <>
      <Section id="conf-data" icon={CalendarDays} color={COLOR} title="Days" sub={days ? rangeText(days) : 'The next two weeks'}>
        <Seg value={span} onChange={setSpan} color={COLOR} options={[[14, '14 days'], [7, '7 days']]} />
        <div className="sg-row">
          <span className="sg-status" style={{ '--c': status.error ? '#f87171' : status.busy ? '#facc15' : '#4ade80' }}><i />{status.text}</span>
          <Btn sm icon={RefreshCw} onClick={load}>{saved ? 'Use the last run' : 'Refresh'}</Btn>
        </div>
        <p className="sg-note">How well all the models and their ensembles agree, day by day: 100 is full agreement. Green is above what is usual that many days ahead, red is below it.</p>
      </Section>
      <Section id="conf-look" icon={Type} color="#a78bfa" title="Words and layout">
        <Field label="Title"><input className="sg-input" value={title} maxLength={34} placeholder={TITLE} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Sentence (empty: written for you)"><textarea className="sg-input" rows={3} maxLength={190} value={words} placeholder={auto} onChange={(e) => setWords(e.target.value)} /></Field>
        <div><span className="sg-label">Layout</span><Seg value={safe ? 'safe' : 'full'} onChange={(v) => setSafe(v === 'safe')} options={[['safe', 'TikTok safe'], ['full', 'Full picture']]} /></div>
      </Section>
      <Section id="conf-files" icon={Download} color="#0284c7" title="Download" sub={`${GW} × ${GH} px, GIF ${GW / 2} × ${GH / 2}`}>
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
        ? <canvas ref={cv} className="sg-canvas" width={GW} height={GH} style={{ width: '100%' }} role="img" aria-label={`Forecast confidence graphic. ${words.trim() || auto}`} />
        : <div style={{ display: 'grid', placeItems: 'center', aspectRatio: `${GW} / ${GH}`, borderRadius: 14, background: 'var(--sg-field)', color: 'var(--sg-mid)', padding: 24, textAlign: 'center' }}><span><Gauge size={22} style={{ margin: '0 auto 8px' }} />{status.text}</span></div>}
    </div>
  );
  return <StudioSplit controls={controls} preview={preview} />;
}
