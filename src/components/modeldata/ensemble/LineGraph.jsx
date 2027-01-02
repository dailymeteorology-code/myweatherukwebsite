/* The Ensemble view's first tab (2 Jan 2027, the user: "make the ensemble page better. With the first thing open being a line graph with every ensemble and
   every variable to choose from and every model available to choose from"): one place, one variable, and up to eight forecasts on one graph, each in a
   colour of its own. An ensemble is every member as a thin line, bands for half of them and for eight in ten, and the middle as a thick line; a single
   model is a dashed line. Under the graph stand the values at the time pointed at, each at its own forecast's own time.

   The values come from server/ensemblePlace.js, read from the very maps of Model Data; what is offered and the sums are lib/ensembleLine.js, the drawing
   lineDraw.js. Computers: the choices in the page's top bar, the forecasts in a panel beside the graph. Phones: the choices on the page, in panels from
   the bottom. */
import React, { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Download, Info, Loader2, MapPin, Plus, X } from 'lucide-react';
import { API } from '@/lib/modelViewer';
import { dateTimeWords } from '@/lib/dateFmt';
import { useLanguage } from '@/lib/i18n';
import { said } from '@/lib/i18n/translator';
import { useImmersive } from '@/components/app/immersive';
import { LINE_FIELDS, LINE_GROUPS, MOST, forecasts, readAt, seriesOf, spanOf, timesOf, withForecast, withoutForecast } from '@/lib/ensembleLine';
import { colourOf, drawLines, drawPicture, ground, timeText } from './lineDraw';
import PlaceSearch, { firstPlace, keepPlace } from './PlaceSearch';
import { loadLogo, save } from './save';
import Sheet from './Sheet';
import './linegraph.css';

const KEEP = 'ens.line', DAYS = [[3, '3 days'], [7, '7 days'], [0, 'All']], RUNS = ['Newest', 'One before', 'Two before', 'Three before'];
const kept = () => { try { return JSON.parse(localStorage.getItem(KEEP)) || {}; } catch { return {}; } };
const runText = (iso) => `${dateTimeWords(iso, 'en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit' }).replace(',', '')}Z`;
const say = (v, F) => (v == null ? '–' : (Math.round(v * 10 ** F.digits) / 10 ** F.digits || 0).toFixed(v >= 100 || (F.floor === 0 && v === 0) ? 0 : F.digits).replace('-', '−'));
const withUnit = (v, F) => (v == null ? '–' : `${say(v, F)}${F.unit === '%' ? '' : ' '}${F.unit}`);

/* ── the forecasts' values at the place: asked for one by one, and again while the server is still making them ── */
const answers = new Map();                                   // what was asked -> { at, a } or { at, none }
function useLines(srcs, f, place, back, on) {
  const [, again] = useReducer((n) => n + 1, 0);
  const at = `${f}|${place.lat.toFixed(3)}|${place.lon.toFixed(3)}|${back}`, want = srcs.join(',');
  useEffect(() => {
    if (!on || !want) return undefined;
    const ac = new AbortController(), timers = [], [v, lat, lon, b] = at.split('|');
    for (const src of want.split(',')) {
      const key = `${src}|${at}`, later = (ms) => timers.push(setTimeout(load, ms));
      let tries = 0;
      const load = async () => {
        if (document.hidden) { later(5000); return; }
        try {
          const r = await fetch(`${API}/ens/line?src=${src}&f=${v}&lat=${lat}&lon=${lon}&back=${b}`, { signal: ac.signal, cache: 'no-store' });
          const a = await r.json().catch(() => ({}));
          if (ac.signal.aborted) return;
          if (r.status === 400 || r.status === 404) { answers.set(key, { at: Date.now(), none: true }); again(); return; }
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          answers.delete(key); answers.set(key, { at: Date.now(), a });
          while (answers.size > 120) answers.delete(answers.keys().next().value);
          again();
          tries += 1;
          later(a.state === 'complete' ? (a.newer ? 30e3 : 10 * 60e3) : tries < 15 ? 6000 : 20e3);
        } catch {
          if (ac.signal.aborted) return;
          if (!answers.get(key)?.a) { answers.set(key, { at: Date.now(), down: true }); again(); }
          later(12e3);
        }
      };
      const hit = answers.get(key);
      if (hit?.a?.state === 'complete' && !hit.a.newer && Date.now() - hit.at < 5 * 60e3) later(5 * 60e3); else load();
    }
    return () => { ac.abort(); timers.forEach(clearTimeout); };
  }, [want, at, on]);
  return (src) => answers.get(`${src}|${at}`);
}

/* ── the canvas: as big as its box; a mouse over it, a finger along it or the arrow keys read a time ── */
function Graph({ g, o, light, label, height, onPoint, onPick, onKey }) {
  const box = useRef(null), cv = useRef(null), geo = useRef(null), down = useRef(false), [size, setSize] = useState([0, 0]);
  useLayoutEffect(() => {
    const el = box.current, fit = () => setSize([Math.round(el.clientWidth), Math.round(el.clientHeight)]), ro = new ResizeObserver(fit);
    fit(); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const c = cv.current, [w, h] = size;
    if (!c || !w || !h) return;
    const d = Math.min(3, Math.max(1, window.devicePixelRatio || 1)), ctx = c.getContext('2d');
    c.width = Math.round(w * d); c.height = Math.round(h * d);
    ctx.setTransform(d, 0, 0, d, 0, 0); ctx.clearRect(0, 0, w, h);
    geo.current = g ? drawLines(ctx, { x: 0, y: 0, w, h }, g, ground(light), o) : null;
  });
  const at = (e) => (geo.current ? geo.current.at(e.clientX - e.currentTarget.getBoundingClientRect().left) : null);
  return (
    <div ref={box} className="lgx-graph" style={height ? { height } : undefined}>
      <canvas ref={cv} role="img" aria-label={label} tabIndex={0}
        onPointerDown={(e) => { down.current = true; onPick(at(e)); }} onPointerUp={() => { down.current = false; }} onPointerCancel={() => { down.current = false; }}
        onPointerMove={(e) => { const ms = at(e); if (ms == null) return; if (e.pointerType === 'mouse' && !down.current) onPoint(ms); else onPick(ms); }}
        onPointerLeave={() => { down.current = false; onPoint(null); }}
        onKeyDown={(e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); onKey(d); } }} />
    </div>
  );
}

const Mark = ({ slot, kind, light }) => <i className={`lgx-mark is-${kind}`} style={{ color: colourOf(slot, light) }} aria-hidden="true" />;
/* "Half 1.3 to 2.6 · all 0.9 to 4.3": words too short for the dictionary of the whole site, so they are kept here: to, half, all */
const SMALL = { en: ['to', 'Half', 'all'], es: ['a', 'Mitad', 'todos'], pl: ['do', 'Połowa', 'wszystkie'], zh: ['至', '一半', '全部'], fr: ['à', 'Moitié', 'tous'], de: ['bis', 'Hälfte', 'alle'] };
const Switch = ({ on, set, title, text }) => <button type="button" className={`ensx-row${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => set(!on)}><span><b>{title}</b><small>{text}</small></span><i className="ensx-switch" /></button>;

export default function LineGraph({ t, phone, cat, active = true, style, headSlot, top = 64, tabs }) {
  const light = !!t.light;
  const [place, setPlace] = useState(firstPlace), [first] = useState(kept);
  const [f, setF] = useState(() => (LINE_FIELDS[first.f] ? first.f : 't2')), F = LINE_FIELDS[f];
  const [chosen, setChosen] = useState(() => (Array.isArray(first.chosen) ? first.chosen.filter((x) => x?.id && x.slot >= 0 && x.slot < MOST).slice(0, MOST) : null));
  const [days, setDays] = useState(() => (DAYS.some(([d]) => d === first.days) ? first.days : phone ? 7 : 0)), [every, setEvery] = useState(first.every !== false), [bands, setBands] = useState(first.bands !== false);
  const [back, setBack] = useState(0), [hover, setHover] = useState(null), [pin, setPin] = useState(null), [open, setOpen] = useState(null), [busy, setBusy] = useState(false);
  const { lang } = useLanguage(), small = SMALL[lang] || SMALL.en;
  const [nowMs, setNow] = useState(() => Date.now()), [narrow, setNarrow] = useState(() => window.innerWidth < 1180), rootRef = useRef(null), [host, setHost] = useState(null);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60e3), fit = () => setNarrow(window.innerWidth < 1180); window.addEventListener('resize', fit); return () => { clearInterval(id); window.removeEventListener('resize', fit); }; }, []);
  useEffect(() => { setHost(rootRef.current?.closest('.md-strata') || null); }, []);
  useImmersive(phone && active && !!open);
  const shut = () => setOpen(null), toggle = (k) => setOpen((o) => (o === k ? null : k));
  useEffect(() => { const esc = (e) => { if (e.key === 'Escape') setOpen(null); }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc); }, []);

  /* what there is: everywhere, and at this place */
  const all = useMemo(() => forecasts(cat, 54, -2), [cat]), here = useMemo(() => forecasts(cat, place.lat, place.lon), [cat, place.lat, place.lon]);
  const mine = useMemo(() => {
    const has = (chosen || []).filter((x) => all.some((y) => y.id === x.id));
    return has.length || (chosen && !chosen.length) || !all.length ? has : withForecast([], (all.find((x) => x.id === 'mwuk_ens') || all[0]).id);
  }, [chosen, all]);
  useEffect(() => { if (chosen) { try { localStorage.setItem(KEEP, JSON.stringify({ f, chosen, days, every, bands })); } catch { /* not kept: no matter */ } } }, [f, chosen, days, every, bands]);
  const toggleOne = (id) => setChosen(mine.some((x) => x.id === id) ? withoutForecast(mine, id) : withForecast(mine, id));
  const pickField = (v) => {
    setF(v); setHover(null);
    const has = (id) => here.find((x) => x.id === id)?.has(v), one = here.find((x) => x.has(v));
    setChosen(!mine.some((x) => has(x.id)) && one ? withForecast(mine, one.id) : mine);      // none of them gives it: the first that does is put on
  };
  const pickPlace = (p) => { if (!p) return; setPlace(p); keepPlace(p); shut(); };

  const rows = mine.map((c) => { const h = here.find((x) => x.id === c.id), a = all.find((x) => x.id === c.id); return { ...a, ...h, ...c, here: !!h, gives: !!h?.has(f) }; });
  const answer = useLines(rows.filter((r) => r.gives).map((r) => r.src), f, place, back, active);
  for (const r of rows) { r.got = r.gives ? answer(r.src) : null; r.a = r.got?.a || null; }
  const keyOf = rows.map((r) => `${r.id}${r.slot}${r.a ? `${r.a.run}${r.a.steps?.length}${r.got.at}` : ''}`).join();
  const g = useMemo(() => {
    const series = rows.map((r) => ({ id: r.id, slot: r.slot, kind: r.kind, short: r.short, s: seriesOf(r.a) })), span = spanOf(series.map((x) => x.s), nowMs, days);
    return { F, series, span, times: span ? timesOf(series.map((x) => x.s), span) : [] };
  }, [keyOf, f, days, nowMs]);   // eslint-disable-line react-hooks/exhaustive-deps
  const drawn = g.series.some((x) => x.s), nearest = (ms) => g.times.reduce((b, x) => (Math.abs(x - ms) < Math.abs(b - ms) ? x : b), g.times[0] ?? null);
  const point = hover ?? pin, cursor = point != null && g.times.length ? nearest(point) : null, shown = cursor ?? (g.times.length ? nearest(nowMs) : null);
  const step = (d) => { const i = g.times.indexOf(shown), n = g.times[i + d]; if (n != null) { setHover(null); setPin(n); } };
  const waiting = rows.some((r) => r.gives && !r.got);

  /* what a row says when it has no value to give */
  const why = (r) => {
    if (!r.here) return 'Does not cover this place.';
    if (!r.gives) return 'Does not give this.';
    if (!r.got) return 'Reading…';
    if (r.got.none) return 'Has nothing for this place.';
    if (r.got.down) return 'Not answering just now: it is asked again in a moment.';
    const s = g.series.find((x) => x.id === r.id)?.s;
    if (!s) return r.a.state === 'complete' ? 'Has nothing for this place.' : `Being fetched: ${r.a.done || 0} of ${r.a.total} times are in.`;
    if (shown != null && shown > s.times.at(-1)) return `Ends ${timeText(s.times.at(-1))}.`;
    return 'Nothing at this time.';
  };
  const more = (r) => (r.a.newer ? `the ${String(new Date(r.a.newer).getUTCHours()).padStart(2, '0')}Z run is on its way` : r.a.state === 'partial' && r.a.done < 0.95 * r.a.total ? `still coming in, ${r.a.done} of ${r.a.total}` : '');
  const runLine = (r, word = '') => (!r.a?.run ? null : <><span>{`${word}${runText(r.a.run)}`}</span>{more(r) && <> · <span>{more(r)}</span></>}</>);
  const values = rows.map((r) => ({ r, v: shown == null ? null : readAt(g.series.find((x) => x.id === r.id)?.s, shown) }));

  /* ── the picture ── */
  const where = place.name === 'Your location' ? 'at your location' : `in ${place.name}`, title = `${F.name} ${where}`;
  /* the heading in another language: the name, and the place as it is written there ("Temperatura: London") */
  const heading = lang === 'en' ? title : <span><span>{F.name}</span><span translate="no">: </span><span translate={place.name === 'Your location' ? undefined : 'no'}>{place.name}</span></span>;
  const download = async (tall) => {
    if (!drawn || busy) return;
    setBusy(true);
    try {
      const on = rows.filter((r) => g.series.find((x) => x.id === r.id)?.s), logo = await loadLogo();
      await document.fonts?.ready;
      await save('png', { name: `MyWeatherUK_${f}_${place.name.replace(/[^\p{L}\d]+/gu, '-')}_${new Date(nowMs).toISOString().slice(0, 13).replace(/[-T]/g, '')}Z`, W: tall ? 1080 : 1600, H: tall ? 1920 : 1000, count: 1,
        render: (_, ctx, W, H) => drawPicture(ctx, W, H, { logo, title: lang === 'en' ? title : `${said(F.name)}: ${place.name === 'Your location' ? said(place.name) : place.name}`, light, g, o: { nowMs, every, bands, names: !tall }, keys: on.map((r) => ({ slot: r.slot, kind: r.kind, text: lang === 'en' ? `${r.name}, run ${runText(r.a.run)}` : `${said(r.name)}, ${said(runText(r.a.run))}` })),
          sub: on.some((r) => r.kind === 'ens') ? ['Thick line: the middle of the members.', bands && 'Bands: half of them, and eight in ten.', on.some((r) => r.kind !== 'ens') && 'Dashed: a single model.'].filter(Boolean).map(said).join(' ') : said('Each line is one model.'),
          source: `${said('Data')}: ${[...new Set(on.map((r) => (/^MWUK/.test(r.name) ? 'MyWeatherUK' : /^Met Office|^MET Norway/.exec(r.name)?.[0] || r.name.split(' ')[0])))].join(', ')}` }) });
      shut();
    } finally { setBusy(false); }
  };

  /* ── the choices ── */
  const gives = (v) => here.filter((x) => x.has(v)), fieldsOf = (group) => Object.keys(LINE_FIELDS).filter((v) => LINE_FIELDS[v].group === group && gives(v).length);
  const onlyOne = (v) => { const e = gives(v); return e.length === 1 ? e[0].short : null; };
  const badge = <span className="mdb-badge" aria-hidden="true"><img src={`/icons/wx/${F.icon}.svg`} alt="" draggable={false} /></span>;
  const full = mine.length >= MOST;
  const pickRow = (x) => {
    const c = mine.find((y) => y.id === x.id), ok = x.has(f);
    return (
      <button key={x.id} type="button" role="checkbox" aria-checked={!!c} className={`lgx-pick${c ? ' is-on' : ''}${ok ? '' : ' is-off'}`} disabled={!c && full} onClick={() => toggleOne(x.id)}>
        {c ? <Mark slot={c.slot} kind={x.kind} light={light} /> : <i className="lgx-plus" aria-hidden="true"><Plus size={14} /></i>}
        <span><b>{x.name}</b><small>{!ok ? (phone || x.kind === 'ens' ? 'Does not give this' : 'none') : x.kind === 'ens' ? `${x.members} members, ${x.days} days` : `${x.km} km`}</small></span>
        {c && <Check size={16} className="lgx-tick" aria-hidden="true" />}
      </button>
    );
  };
  const chooser = (
    <div className="lgx-choose">
      <div className="lgx-count">{full ? 'Eight are on the graph: take one off to add another.' : 'Up to eight at once, each in its own colour.'}</div>
      <div className="ensx-sub">Ensembles</div>
      <div className="lgx-picks">{here.filter((x) => x.kind === 'ens').map(pickRow)}</div>
      <div className="ensx-sub">Single models</div>
      <div className="lgx-picks is-two">{here.filter((x) => x.kind === 'model').map(pickRow)}</div>
      <div className="ensx-sub">On the graph</div>
      <Switch on={every} set={setEvery} title="Every member" text="A thin line for each one" />
      <Switch on={bands} set={setBands} title="Bands" text="Where half of them are, and eight in ten" />
      {phone && <label className="ensx-line"><span>Run</span><select value={back} onChange={(e) => setBack(Number(e.target.value))}>{RUNS.map((r, i) => <option key={r} value={i}>{r}</option>)}</select></label>}
    </div>
  );
  const fieldTiles = LINE_GROUPS.filter((x) => fieldsOf(x).length).map((x) => (
    <React.Fragment key={x}>
      <div className="ensx-sub">{x}</div>
      <div className="ensx-layers">
        {fieldsOf(x).map((v) => (
          <button key={v} type="button" className={v === f ? 'is-on' : ''} aria-pressed={v === f} onClick={() => { pickField(v); shut(); }}>
            <span className="mdb-badge" aria-hidden="true"><img src={`/icons/wx/${LINE_FIELDS[v].icon}.svg`} alt="" draggable={false} /></span><span>{LINE_FIELDS[v].name}{onlyOne(v) && <small>{`${onlyOne(v)} only`}</small>}</span>
          </button>
        ))}
      </div>
    </React.Fragment>
  ));
  const about = (
    <div className="ens-info">
      <h4>What it is</h4>
      <p>An ensemble is one forecast made many times over, each time from a slightly different picture of today’s weather. Each of those forecasts is a member. This graph shows what every member says for one place.</p>
      <h4>How to read it</h4>
      <p>Each thin line is one member. The thick line is the middle of them, the darker band holds half of them and the paler band eight in ten. Close together, the forecast is sure; spread wide, it is not. A dashed line is a single model, one forecast on its own. Point at the graph, or drag a finger along it, and the values are written underneath.</p>
      <h4>Why it matters for the UK</h4>
      <p>Our weather often turns on where a low from the Atlantic goes. One forecast can look certain and still be wrong; the members show how much could change, and from which day.</p>
      <h4>MWUK’s and MWUK SHORT’s own ten</h4>
      <p>Each of the ten follows one real forecast: a run of the Met Office, ECMWF, NOAA, DWD, Météo-France or Environment Canada. Where that one ends, another run carries it on. They are set around our own forecast, which is their thick line, and as far from it as our forecasts have been wrong at that range during 2026. In that test the real temperature, wind and pressure fell inside the ten about 82 times in 100, as it should with ten members. Rain and snow follow the models themselves and were not tested in the same way.</p>
    </div>
  );
  const saveBox = (
    <div className="lgx-save">
      <p className="lgx-note">The graph as it is now, with its key and the logo.</p>
      <div className="ensx-btns">
        <button type="button" className="ensx-btn" disabled={!drawn || busy} onClick={() => download(false)}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}Wide picture</button>
        <button type="button" className="ensx-btn" disabled={!drawn || busy} onClick={() => download(true)}><Download size={15} />Tall picture</button>
      </div>
    </div>
  );

  /* ── the graph and what it says ── */
  const tools = (
    <>
      <button type="button" className={`ensx-icon${open === 'info' ? ' is-on' : ''}`} aria-label="What this graph shows" title="What this graph shows" aria-expanded={open === 'info'} onClick={() => toggle('info')}><Info size={18} /></button>
      <button type="button" className={`ensx-icon${open === 'save' ? ' is-on' : ''}`} aria-label="Download" title="Download a picture of the graph" aria-expanded={open === 'save'} onClick={() => toggle('save')}><Download size={18} /></button>
    </>
  );
  const range = (
    <div className="ensx-seg is-small lgx-days" role="group" aria-label="How far ahead">
      {DAYS.map(([d, text]) => <button key={d} type="button" className={days === d ? 'is-on' : ''} aria-pressed={days === d} onClick={() => { setDays(d); setHover(null); }}>{text}</button>)}
    </div>
  );
  const empty = !mine.length ? 'Choose a forecast to draw.' : waiting ? `Reading the forecasts for ${place.name === 'Your location' ? 'your location' : place.name}` : rows.some((r) => r.gives && r.a && r.a.state !== 'complete') ? 'The server is fetching this. It draws itself here as it comes in, usually within a few minutes.'
    : rows.some((r) => r.gives) ? 'These forecasts have nothing for this place.' : 'None of the forecasts chosen gives this here. Choose another.';
  const graph = (
    <div className="lgx-plot" style={phone ? { height: 'clamp(240px, 35vh, 400px)' } : undefined}>
      <Graph g={drawn ? g : null} light={light} label={`${title}: ${rows.map((r) => r.name).join(', ')}`} o={{ nowMs, cursor, every, bands, names: !phone }} onPoint={setHover} onPick={(ms) => { if (ms != null) { setHover(null); setPin(ms); } }} onKey={step} />
      {!drawn && <div className="lgx-empty">{(waiting || /fetching/.test(empty)) && <Loader2 size={18} className="animate-spin" aria-hidden="true" />}<span>{empty}</span></div>}
    </div>
  );
  const part = (a, b) => (say(a, F) === say(b, F) ? say(a, F) : `${say(a, F)} ${small[0]} ${say(b, F)}`);
  const off = (v) => (v.at !== shown ? ` at ${dateTimeWords(v.at, 'en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })}` : '');
  const readout = (
    <div className="lgx-read" aria-live="off">
      <div className="lgx-when">
        <b>{shown == null ? ' ' : timeText(shown)}</b>
        <button type="button" className="ensx-ib" aria-label="Previous time" onClick={() => step(-1)} disabled={shown == null}><ChevronLeft size={20} /></button>
        <button type="button" className="ensx-ib" aria-label="Next time" onClick={() => step(1)} disabled={shown == null}><ChevronRight size={20} /></button>
      </div>
      {phone ? values.map(({ r, v }) => (
        <div key={r.id} className="lgx-row">
          <Mark slot={r.slot} kind={r.kind} light={light} />
          <div><b>{r.name}</b>{v ? null : <small>{why(r)}</small>}{v?.p25 != null && <small><span>{`${small[1]} ${part(v.p25, v.p75)} · ${small[2]} ${part(v.lo, v.hi)}`}</span>{off(v)}</small>}{v && v.p25 == null && off(v) && <small>{off(v).trim().replace('at', 'At')}</small>}{r.a?.run && <small>{runLine(r, 'Run ')}</small>}</div>
          {v && <strong>{withUnit(v.value, F)}</strong>}
        </div>
      )) : (
        <table>
          <thead><tr><th>Forecast</th><th>{rows.some((r) => r.kind === 'ens') ? 'Middle' : 'Value'}</th>{rows.some((r) => r.kind === 'ens') && <><th>Half of them</th><th>Eight in ten</th><th>All of them</th></>}<th>Run</th></tr></thead>
          <tbody>
            {values.map(({ r, v }) => (
              <tr key={r.id}>
                <td><Mark slot={r.slot} kind={r.kind} light={light} /><span>{r.name}</span></td>
                {v ? <><td><strong>{withUnit(v.value, F)}</strong>{off(v)}</td>{rows.some((x) => x.kind === 'ens') && (v.p25 == null ? <td colSpan={3} className="is-dim">One model on its own</td> : <><td>{part(v.p25, v.p75)}</td><td>{part(v.p10, v.p90)}</td><td>{part(v.lo, v.hi)}</td></>)}</>
                  : <td colSpan={rows.some((x) => x.kind === 'ens') ? 4 : 1} className="is-dim">{why(r)}</td>}
                <td className="is-dim">{runLine(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
  const shell = { ...style, background: light ? '#E2EBF5' : '#060B14', boxSizing: 'border-box' }, head = (el) => (headSlot ? createPortal(el, headSlot) : null);
  const chip = (
    <button type="button" className="md-layer-btn ensx-chip" onClick={() => toggle('field')} aria-expanded={open === 'field'} aria-label="Choose what the graph shows">
      {badge}<span style={{ flex: 1, minWidth: 0 }}><b>{F.name}</b><small>{`${LINE_GROUPS.reduce((n, x) => n + fieldsOf(x).length, 0)} to choose from`}</small></span><ChevronDown size={16} style={{ opacity: 0.7, flexShrink: 0 }} />
    </button>
  );
  const names = rows.map((r) => r.short), someNames = !names.length ? 'None' : names.length === 1 ? names[0] : `${names[0]} + ${names.length - 1}`;

  /* ── a phone ── */
  if (phone) {
    const sheets = { place: ['Place', <PlaceSearch key="p" place={place} onPick={pickPlace} />, true], field: ['Show on the graph', fieldTiles, true], picks: ['Forecasts', chooser, true], info: ['About this graph', about, true], save: ['Download', saveBox, false] };
    const s = sheets[open];
    return (
      <div ref={rootRef} className="ensx is-phone lgx" style={shell}>
        {head(chip)}
        <div className="lgx-scroll" style={{ paddingTop: top }}>
          <div className="lgx-top">{tabs}{tools}</div>
          <div className="lgx-fields">
            <button type="button" className="lgx-field" aria-expanded={open === 'place'} onClick={() => toggle('place')}><small>Place</small><b translate={place.name === 'Your location' ? undefined : 'no'}>{place.name}</b><ChevronDown size={16} aria-hidden="true" /></button>
            <button type="button" className="lgx-field" aria-expanded={open === 'picks'} onClick={() => toggle('picks')}><small>Forecasts</small><b>{someNames}</b><ChevronDown size={16} aria-hidden="true" /></button>
          </div>
          <div className="ens-card lgx-card">
            <div className="lgx-head"><h3>{heading}</h3></div>
            {range}
            {graph}
            {readout}
          </div>
        </div>
        {s && <Sheet t={t} host={host} title={s[0]} tall={s[2]} onClose={shut}>{s[1]}</Sheet>}
      </div>
    );
  }

  /* ── a computer ── */
  const fields = (
    <>
      {tabs}
      {t.flat && <span className="md-sep" aria-hidden="true" />}
      <button type="button" className="md-field lgx-btnfield" aria-expanded={open === 'place'} onClick={() => toggle('place')}><span className="md-field-lab">Place</span><span className="md-field-size" translate={place.name === 'Your location' ? undefined : 'no'}>{place.name}</span><ChevronDown className="md-field-chev" /></button>
      <label className="md-field-layer ensx-layer" title="Choose what the graph shows">
        {badge}
        <span style={{ minWidth: 0 }}><span className="md-field-lab">Show</span><span className="md-field-val">{F.name}</span></span>
        <ChevronDown className="md-field-chev" />
        <select value={f} onChange={(e) => pickField(e.target.value)} aria-label="What the graph shows">
          {LINE_GROUPS.filter((x) => fieldsOf(x).length).map((x) => <optgroup key={x} label={x}>{fieldsOf(x).map((v) => <option key={v} value={v}>{LINE_FIELDS[v].name}{onlyOne(v) ? ` (${onlyOne(v)} only)` : ''}</option>)}</optgroup>)}
        </select>
      </label>
      <div className="md-field" title="Which of each forecast's runs"><span className="md-field-lab">Run</span><span className="md-field-size" aria-hidden="true">{RUNS[back]}</span>
        <select className="md-field-sel" value={back} onChange={(e) => setBack(Number(e.target.value))} aria-label="Run">{RUNS.map((r, i) => <option key={r} value={i}>{r}</option>)}</select><ChevronDown className="md-field-chev" /></div>
      {narrow && <button type="button" className="md-field lgx-btnfield" aria-expanded={open === 'picks'} onClick={() => toggle('picks')}><span className="md-field-lab">Forecasts</span><span className="md-field-size">{someNames}</span><ChevronDown className="md-field-chev" /></button>}
    </>
  );
  const pops = { place: ['Place', <PlaceSearch key="p" place={place} onPick={pickPlace} focus />], info: ['About this graph', about], save: ['Download', saveBox], ...(narrow ? { picks: ['Forecasts', chooser] } : {}) }, p = pops[open];
  return (
    <div ref={rootRef} className={`ensx lgx${t.flat ? ' is-flat' : ''}${narrow ? ' is-narrow' : ''}`} style={shell}>
      {head(fields)}
      {!headSlot && <div className="ensx-bar" style={{ ...t.strip }}>{fields}</div>}
      <div className="lgx-main">
        <div className="lgx-head"><h3><MapPin size={17} aria-hidden="true" /><span>{heading}</span></h3>{range}{tools}</div>
        {graph}
        {readout}
        {p && (
          <div className={`ensx-pop lgx-pop is-${open}`} role="dialog" aria-label={p[0]} style={{ ...t.glass, background: t.solid }}>
            <div className="ensx-head"><h3>{p[0]}</h3><button type="button" className="ensx-icon" aria-label="Close" onClick={shut}><X size={16} /></button></div>
            {p[1]}
          </div>
        )}
      </div>
      {!narrow && <div className="ensx-side lgx-side" style={{ ...t.strip }}><div className="ensx-side-body"><h3 className="lgx-side-h">Forecasts</h3>{chooser}</div></div>}
    </div>
  );
}
