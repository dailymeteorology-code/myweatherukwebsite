/* DayAheadGraphicTool: the Graphic Studio's "Day Ahead".

   One picture split into four maps (weather, temperature, wind gusts, pressure) that moves through the morning,
   afternoon, evening and overnight, the whole picture's light changing with the time of day. It goes out as a GIF
   that loops, a video (MP4), or a still of each part.

   The numbers are the Model Data page's own frames, the UKV unless another model is chosen (dayahead/dayAheadData);
   the picture is drawn by dayahead/dayAheadDraw, and the preview, the GIF, the video and the stills are all that
   same drawing. A saved graphic keeps the choices, and the model run where there is one: it opens as it was while
   the server still has that run, and with the newest one after that. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, CalendarDays, Check, Download, FolderOpen, ImageIcon, Loader2, Pause, Play, RefreshCw, Type, Video, X } from 'lucide-react';
import { toast } from 'sonner';
import { StudioSplit, Section, Btn, Seg, Field, SavedList, Popover } from '@/components/studio/StudioUI';
import { saveStudioGraphic, listStudioGraphics, deleteStudioGraphic } from '@/components/studio/studioSaves';
import { loadCounties, loadTowns } from '@/components/studio/studioGeo';
import { loadImage } from '@/lib/canvasGraphic';
import { canMakeVideo, download, makeVideo } from '@/lib/modelViewer';
import { PARTS, MODELS, catalog, dayName, daysFor, loadDay, planRuns, runName, ukDay, wholeRuns } from '@/components/dayahead/dayAheadData';
import { FORMATS, drawDay, drawMoment, iconsOf } from '@/components/dayahead/dayAheadDraw';
import { buildLand } from '@/components/dayahead/dayAheadMaps';
import { makeDayGif } from '@/components/dayahead/dayAheadGif';

const TOOL = 'dayahead', COLOR = '#f97316';
const FADE = 0.6;                                             // seconds from one part to the next
const TITLE = 'YOUR DAY AHEAD';
/* tomorrow once today is half over, as a forecast for the day ahead */
const firstDay = () => ukDay(Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hourCycle: 'h23' }).format(new Date())) >= 10 ? 1 : 0);
const ALL = PARTS.map((p) => p.id);
const LAYER = { t2: 'temperatures', gust_max: 'gusts', gust10: 'gusts', wdir10: 'wind directions', wx: 'weather types', mslp: 'pressure' };

/* the map's fixed parts and the icons, kept for as long as the page is open */
let stageP = null;
const stage = () => (stageP ||= Promise.all([loadCounties().then(buildLand), loadTowns(), document.fonts?.ready]).then(([land, towns]) => ({ land, towns })).catch((e) => { stageP = null; throw e; }));
const iconP = {};
const iconImg = (name) => (iconP[name] ||= loadImage(`/icons/wx/${name}.svg`));

export default function DayAheadGraphicTool({ siteLogoUrl = '' }) {
  const [cat, setCat] = useState(null);
  const [model, setModel] = useState('ukv');
  const [day, setDay] = useState(firstDay);
  const [run, setRun] = useState('');                         // '' = the newest
  const [parts, setParts] = useState(ALL);
  const [seconds, setSeconds] = useState(3);
  const [title, setTitle] = useState('');
  const [format, setFormat] = useState('tall');
  const [data, setData] = useState(null);
  const [drawn, setDrawn] = useState(null);
  const [status, setStatus] = useState({ busy: true, text: 'Looking for the newest run…' });
  const [playing, setPlaying] = useState(true);
  const [at, setAt] = useState(0);                            // the part on show
  const [again, setAgain] = useState(0);
  const [job, setJob] = useState(null);                       // { kind, p } while a file is being made
  const [saved, setSaved] = useState(null);
  const [pop, setPop] = useState(false);
  const [saving, setSaving] = useState('');
  const cvRef = useRef(null);
  const clock = useRef(0);                                    // seconds into the loop
  const stop = useRef(false);

  /* ── which models, days and runs there are ── */
  useEffect(() => {
    let live = true;
    catalog(again > 0).then((c) => live && setCat(c)).catch((e) => live && setStatus({ busy: false, error: true, text: e.message }));
    return () => { live = false; };
  }, [again]);
  const models = useMemo(() => (cat ? MODELS.filter((m) => daysFor(cat, m.id, parts).length) : MODELS.slice(0, 1)), [cat, parts]);
  const days = useMemo(() => (cat ? daysFor(cat, model, parts) : []), [cat, model, parts]);
  const runs = useMemo(() => (cat ? wholeRuns(cat, model, day, parts) : []), [cat, model, day, parts]);
  /* a saved run the server no longer has, or one that does not reach this day: the newest instead */
  const useRun = run && runs.some((r) => r.run === run) ? run : '';
  const plan = useMemo(() => (cat ? planRuns(cat, model, day, parts, useRun) : null), [cat, model, day, parts, useRun]);
  const planKey = plan ? `${model}|${day}|${ALL.map((id) => plan[id]?.run || '').join()}` : '';

  /* ── the numbers ── */
  useEffect(() => {
    if (!planKey) return undefined;
    let live = true;
    const want = Object.keys(plan).length, name = MODELS.find((m) => m.id === model).name;
    setData(null);
    if (!want) { setStatus({ busy: false, error: true, text: `${name} has nothing for ${dayName(day)}. Pick another day or model.` }); return undefined; }
    setStatus({ busy: true, text: `Reading ${name}…` });
    loadDay({
      model, day, plan, alive: () => live,
      onPart: (n, of) => live && setStatus({ busy: true, text: `Reading ${name}: ${n} of ${of} parts of the day` }),
      onWait: (v) => live && v && setStatus({ busy: true, text: `The server is making the ${LAYER[v] || v} for this run…` }),
    }).then((d) => {
      if (!live || !d) return;
      setData(d);
      const used = [...new Set(d.map((x) => x.run))];
      setStatus({ busy: false, text: `${name}, ${used.map(runName).join(' and ')}` });
    }).catch((e) => live && setStatus({ busy: false, error: true, text: e.message }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey, again]);

  /* ── the picture ── */
  const draw = useCallback(async (d, f) => {
    const [{ land, towns }, logo, ...imgs] = await Promise.all([stage(), loadImage(siteLogoUrl).then((i) => i || loadImage('/logo.png')), ...iconsOf(d).map(iconImg)]);
    const icons = Object.fromEntries(iconsOf(d).map((n, i) => [n, imgs[i]]));
    return drawDay(d, { format: f, land, towns, logo, icons, title: title.trim() || TITLE });
  }, [siteLogoUrl, title]);
  useEffect(() => {
    if (!data) { setDrawn(null); return undefined; }
    let live = true;
    const t = setTimeout(() => draw(data, format).then((s) => live && setDrawn({ s, format })).catch((e) => live && setStatus({ busy: false, error: true, text: `The picture could not be drawn: ${e.message}` })), 120);
    return () => { live = false; clearTimeout(t); };
  }, [data, format, draw]);

  /* ── the preview: the same loop the GIF plays ── */
  const F = FORMATS[drawn?.format || format];
  const show = useCallback(() => {
    const ctx = cvRef.current?.getContext('2d'), s = drawn?.s;
    if (!ctx || !s?.length) return;
    const each = seconds + FADE, t = clock.current % (each * s.length), i = Math.floor(t / each), into = t - i * each - seconds;
    const f = into > 0 && s.length > 1 ? into / FADE : 0, b = (i + 1) % s.length;
    drawMoment(ctx, s[i], f ? s[b] : null, f);
    setAt(f >= 0.5 ? b : i);
  }, [drawn, seconds]);
  useEffect(() => { show(); }, [show]);
  useEffect(() => {
    if (!playing || !drawn || job) return undefined;
    let id = 0, last = performance.now();
    const tick = (now) => { clock.current += Math.min(0.1, (now - last) / 1000); last = now; show(); id = requestAnimationFrame(tick); };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, drawn, show, job]);
  const goTo = (i) => { setPlaying(false); clock.current = i * (seconds + FADE); show(); };

  /* ── the files ── */
  const fileName = (part, ext) => `MyWeatherUK_day-ahead_${day}${part ? `_${part}` : ''}.${ext}`;
  const run1 = async (kind, make) => {
    if (!drawn || job) return;
    stop.current = false;
    setJob({ kind, p: 0 });
    try { await make(); } catch (e) { console.error('[day ahead]', e); toast.error(`That did not work: ${e.message}`); } finally { setJob(null); }
  };
  const onProgress = (p) => setJob((j) => j && { ...j, p });
  const gif = () => run1('gif', async () => {
    const s = drawn.s, frames = [], n = 6;
    s.forEach((a, i) => {
      frames.push({ draw: (c) => drawMoment(c, a, null, 0), ms: seconds * 1000 });
      if (s.length > 1) for (let k = 1; k <= n; k++) frames.push({ draw: (c) => drawMoment(c, a, s[(i + 1) % s.length], k / (n + 1)), ms: (FADE * 1000) / n });
    });
    const blob = await makeDayGif({ W: F.W, H: F.H, box: F.box, frames, onProgress, stopped: () => stop.current });
    if (!blob) return;
    download(blob, fileName('', 'gif'));
    toast.success(`GIF made, ${(blob.size / 1e6).toFixed(1)} MB`);
  });
  const video = () => run1('mp4', async () => {
    const s = drawn.s, fps = 30, hold = Math.round(seconds * fps), fade = s.length > 1 ? Math.round(FADE * fps) : 0, each = hold + fade;
    const blob = await makeVideo({
      count: each * s.length, W: F.W, H: F.H, fps, onProgress, cancelled: () => stop.current,
      same: (v) => v % each > 0 && v % each < hold,
      render: (v, c) => { const i = Math.floor(v / each), k = v % each - hold; drawMoment(c, s[i], k >= 0 ? s[(i + 1) % s.length] : null, k >= 0 ? (k + 1) / (fade + 1) : 0); },
    });
    if (blob) { download(blob, fileName('', 'mp4')); toast.success(`Video made, ${(blob.size / 1e6).toFixed(1)} MB`); }
  });
  const stills = (which) => run1('jpg', async () => {
    for (const i of which) {
      const cv = document.createElement('canvas');
      cv.width = F.W; cv.height = F.H;
      drawMoment(cv.getContext('2d'), drawn.s[i], null, 0);
      download(await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.95)), fileName(data[i].part.id, 'jpg'));
      await new Promise((r) => setTimeout(r, 350));           // a browser drops downloads that come all at once
    }
  });

  /* ── saved graphics ── */
  const listSaved = useCallback(async () => {
    try { setSaved(await listStudioGraphics({ basic: false, keep: (s) => s.tool === TOOL })); } catch { setSaved([]); toast.error('The saved graphics could not be loaded.'); }
  }, []);
  const save = async () => {
    setSaving('busy');
    const used = [...new Set((data || []).map((d) => d.run))];
    try {
      await saveStudioGraphic({
        basic: false, title: `Day Ahead · ${dayName(day)}`,
        state: { tool: TOOL, v: 1, day, model, run: useRun || (used.length === 1 ? used[0] : ''), parts, seconds, title, format },
      });
      setSaving('done'); setTimeout(() => setSaving(''), 1600);
      if (pop) listSaved();
    } catch (e) { setSaving(''); toast.error(`It could not be saved: ${e.message}`); }
  };
  const open = ({ state: s }) => {
    setPop(false);
    setModel(MODELS.some((m) => m.id === s.model) ? s.model : 'ukv');
    setDay(s.day || firstDay()); setRun(s.run || ''); setParts(Array.isArray(s.parts) && s.parts.length ? s.parts : ALL);
    setSeconds(Number(s.seconds) || 3); setTitle(s.title || ''); setFormat(FORMATS[s.format] ? s.format : 'tall');
  };
  const remove = async (g) => { try { await deleteStudioGraphic({ basic: false, id: g.id }); setSaved((l) => l.filter((x) => x.id !== g.id)); } catch (e) { toast.error(`It could not be deleted: ${e.message}`); } };

  const togglePart = (id) => setParts((l) => { const n = ALL.filter((x) => (x === id ? !l.includes(x) : l.includes(x))); return n.length ? n : l; });
  const ready = !!drawn && !job;
  const short = data && data.length < parts.length ? parts.filter((id) => !data.some((d) => d.part.id === id)).map((id) => PARTS.find((p) => p.id === id).name.toLowerCase()) : [];
  const lateRun = data && new Set(data.map((d) => d.run)).size > 1;
  const gap = data ? Math.max(...data.map((d) => d.step)) : 1;
  const listed = days.some((d) => d.day === day);

  const controls = (
    <>
      <Section id="day-data" icon={CalendarDays} color={COLOR} title="Day and model" sub={dayName(day)}>
        <div className="sg-grid2">
          <Field label="Day">
            <select className="sg-input" value={day} onChange={(e) => { setDay(e.target.value); setRun(''); }}>
              {!listed && <option value={day}>{dayName(day)}</option>}
              {days.map((d) => <option key={d.day} value={d.day}>{d.day === ukDay() ? 'Today, ' : d.day === ukDay(1) ? 'Tomorrow, ' : ''}{dayName(d.day)}{d.n < parts.length ? ` (${d.n} of ${parts.length} parts)` : ''}</option>)}
            </select>
          </Field>
          <Field label="Model">
            <select className="sg-input" value={model} onChange={(e) => { setModel(e.target.value); setRun(''); }}>
              {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </Field>
          <Field label="Model run">
            <select className="sg-input" value={useRun} onChange={(e) => setRun(e.target.value)}>
              <option value="">Newest</option>
              {runs.map((r) => <option key={r.run} value={r.run}>{runName(r.run)}</option>)}
            </select>
          </Field>
        </div>
        <div>
          <span className="sg-label">Parts of the day</span>
          <div className="sg-row">{PARTS.map((p) => <Btn key={p.id} sm on={parts.includes(p.id)} color={COLOR} onClick={() => togglePart(p.id)}>{p.name}</Btn>)}</div>
        </div>
        <div className="sg-row">
          <span className="sg-status" style={{ '--c': status.error ? '#f87171' : status.busy ? '#facc15' : '#4ade80' }}><i />{status.text}</span>
          <Btn sm icon={RefreshCw} onClick={() => setAgain((n) => n + 1)}>Refresh</Btn>
        </div>
        {short.length > 0 && <p className="sg-note"><b>Left out:</b> the {short.join(' and ')}. No run on the server covers {short.length > 1 ? 'them' : 'it'}.</p>}
        {lateRun && <p className="sg-note">The parts of the day that had begun before the newest run come from an earlier run. Each picture names its own.</p>}
        <p className="sg-note">
          <b>Temperature</b> is the highest in the morning and in the afternoon, the temperature in the middle of the evening, and the lowest overnight.
          {' '}<b>Wind</b> is the strongest gust, and the arrows point the way it blows at that hour. <b>Pressure</b> is the chart in the middle of each part.
          {' '}<b>Weather</b> is what most of the area within about 12 km has for most of the time: rain or snow shows once it falls for 30% of it, as showers from 15%, and thunder from 5%.
          {gap > 1 && ' This model has a value every 3 hours here, so a peak between them can be missed.'}
        </p>
      </Section>

      <Section id="day-look" icon={Type} color="#a78bfa" title="Look" sub={`${FORMATS[format].label}, ${seconds} seconds a part`}>
        <Field label="Title"><input className="sg-input" value={title} maxLength={40} onChange={(e) => setTitle(e.target.value)} placeholder={TITLE} /></Field>
        <div><span className="sg-label">Shape</span><Seg value={format} onChange={setFormat} options={Object.entries(FORMATS).map(([k, f]) => [k, f.label])} /></div>
        {format === 'safe' && <p className="sg-note">Everything that is read is kept clear of TikTok's own buttons and caption, so the maps are smaller. Use it for the video.</p>}
        <Field label={`Seconds on each part: ${seconds}`}><input type="range" className="sg-range" style={{ width: '100%' }} min="1.5" max="8" step="0.5" value={seconds} onChange={(e) => { const i = at; setSeconds(Number(e.target.value)); clock.current = i * (Number(e.target.value) + FADE); }} /></Field>
      </Section>

      <Section id="day-files" icon={Download} color="#0284c7" title="Download" sub={`${F.W} × ${F.H} px`}>
        {job && job.kind !== 'jpg' ? (
          <div className="sg-row">
            <span className="sg-status" style={{ '--c': '#facc15' }}><i />{job.kind === 'gif' ? 'Making the GIF' : 'Making the video'}: {Math.round(job.p * 100)}%</span>
            <Btn sm danger icon={X} onClick={() => { stop.current = true; }}>Stop</Btn>
          </div>
        ) : (
          <div className="sg-row">
            <Btn primary color="#0284c7" icon={Download} disabled={!ready} onClick={gif}>Download GIF</Btn>
            <Btn icon={Video} disabled={!ready || !canMakeVideo()} title={canMakeVideo() ? undefined : 'This browser cannot make videos'} onClick={video}>Video (MP4)</Btn>
            <Btn icon={ImageIcon} disabled={!ready} onClick={() => stills([at])}>Picture of this part</Btn>
            <Btn icon={ImageIcon} disabled={!ready} onClick={() => stills(drawn.s.map((_, i) => i))}>All {drawn?.s.length || 4} pictures</Btn>
          </div>
        )}
      </Section>
    </>
  );

  const preview = (
    <div style={{ width: F.W > F.H ? 780 : 560, maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="sg-toolbar">
        <Btn sm icon={playing ? Pause : Play} disabled={!drawn} onClick={() => setPlaying((v) => !v)}>{playing ? 'Pause' : 'Play'}</Btn>
        {(data || []).map((d, i) => <Btn key={d.part.id} sm on={at === i} color={COLOR} disabled={!drawn} onClick={() => goTo(i)}>{d.part.name}</Btn>)}
        <span className="sg-grow" />
        <Btn sm icon={saving === 'busy' ? Loader2 : saving === 'done' ? Check : Bookmark} disabled={!!saving || !data} onClick={save}>{saving === 'done' ? 'Saved it' : 'Save'}</Btn>
        <Btn sm icon={FolderOpen} on={pop} data-pop-toggle onClick={() => { if (!pop) { setSaved(null); listSaved(); } setPop(!pop); }}>Saved</Btn>
        {pop && <Popover title="Saved graphics" onClose={() => setPop(false)}><SavedList items={saved || []} loading={!saved} onOpen={open} onDelete={remove} /></Popover>}
      </div>
      <div style={{ position: 'relative', aspectRatio: `${F.W} / ${F.H}` }}>
        <canvas ref={cvRef} className="sg-canvas" width={F.W} height={F.H} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', background: '#0e1b3a' }}
          role="img" aria-label={data?.[at] ? `Day ahead graphic: ${data[at].part.name}, ${dayName(day)}` : 'Day ahead graphic'} />
        {!drawn && (
          <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#dbe6fb', fontSize: 14, textAlign: 'center', padding: 24 }}>
            <span>{status.error ? status.text : <><Loader2 className="sg-spin" style={{ display: 'inline', width: 18, height: 18, marginRight: 8, verticalAlign: -3 }} />{status.busy ? status.text : 'Drawing…'}</>}</span>
          </div>
        )}
      </div>
    </div>
  );
  return <StudioSplit controls={controls} preview={preview} />;
}
