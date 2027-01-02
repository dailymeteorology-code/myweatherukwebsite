/* The sounding viewer (1.10 update, 10 Dec 2026, the user: "add a click or press on anywhere on the radar mode for a
   sounding and the person being able to see it in 2D and 3D, make the 3D extremely cool").

   <SoundingSheet lat lon t onClose /> opens the air above a place at a time (t: ms, Date or ISO; now when left out).
   Phones: a bottom sheet (the app's look); computers: a flat panel down the right-hand side. The map underneath keeps
   its own gestures: the sheet is drawn in a portal on <body>, with no backdrop.

   It shows: the place's name, the model, run and valid time, a step back and on by an hour, and a 2D / 3D switch.
   2D: a skew-T (skewtDraw.js) and a hodograph. 3D: Sounding3D (soundingGL.js, raw WebGL2). Both: the key numbers,
   each with a one-line meaning, and a plain summary. An 'i' explains what a sounding is. Downloads: the 2D chart as a
   PNG; the 3D view as a PNG, a GIF or an MP4 of one turn. */
import { useImmersive } from '@/components/app/immersive';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, Loader2, X } from 'lucide-react';
import { useUnits } from '@/components/useUnits';
import { fetchSounding, fmtRun, fmtValid, gfsRun, keyNumbers, nearestStep, placeName, fmtLatLon, resample, stepBeside, summary } from './soundingData';
import { drawHodograph, drawSkewT, exportSkewTPng, palette, skewFrame } from './skewtDraw';
import Sounding3D, { LEGEND } from './Sounding3D';

const FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Inter, Roboto, sans-serif";
const MODE_KEY = 'mwuk-sounding-mode';

function theme(dark, phone) {
  return dark ? {
    dark, phone, bg: phone ? '#0E1624' : 'rgba(9,15,27,0.97)', ink: '#F5F8FC', ink2: 'rgba(228,236,247,0.68)', ink3: 'rgba(228,236,247,0.46)',
    line: 'rgba(255,255,255,0.12)', track: 'rgba(255,255,255,0.07)', on: '#F5F8FC', onInk: '#0B1A31', accent: '#4DA3FF', card: 'rgba(255,255,255,0.045)', err: '#fca5a5',
  } : {
    dark, phone, bg: phone ? '#F6F8FB' : 'rgba(251,253,255,0.98)', ink: '#0B1A31', ink2: 'rgba(11,26,49,0.62)', ink3: 'rgba(11,26,49,0.42)',
    line: 'rgba(11,26,49,0.1)', track: 'rgba(11,26,49,0.055)', on: '#0B1A31', onInk: '#FFFFFF', accent: '#0A6FDB', card: '#FFFFFF', err: '#b91c1c',
  };
}

/* light or dark, as the site has it (the `dark` class on <html>), followed as it changes */
function useDark() {
  const get = () => document.documentElement.classList.contains('dark');
  const [dark, setDark] = useState(get);
  useEffect(() => {
    const mo = new MutationObserver(() => setDark(get()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);
  return dark;
}
function usePhoneLayout() {
  const q = '(max-width: 767.98px)';
  const [phone, setPhone] = useState(() => window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q); const on = () => setPhone(m.matches); m.addEventListener('change', on); return () => m.removeEventListener('change', on); }, []);
  return phone;
}
function useWidth(ref) {
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

const INFO = [
  'A sounding is a slice through the air above one place, from the ground to about 16 km up: how warm it is, how moist, and how the wind blows at each height. Weather balloons measure them twice a day; this one comes from NOAA’s GFS weather model, so it can be shown anywhere and at any hour.',
  'How to read the 2D chart (a skew-T): height goes up the chart, the red line is the air temperature and the green line the dew point (how moist the air is). Where the two lines meet the air is saturated, which means cloud. The temperature lines are tilted to the right, so the lines lean over as the air cools with height.',
  'The dashed line is a bubble of air lifted from the ground. Where it is warmer than the air around it, it keeps rising on its own, like a hot-air balloon: that warm gap, shaded red, is the storm energy (CAPE). Shaded blue below it is the lid (CIN) the bubble must be pushed through first. Cloud base is where the bubble makes cloud; Tops is where it stops rising, the height storm clouds can reach.',
  'The wind barbs and the hodograph (the round chart) show how the wind changes with height. When it strengthens and turns a lot (strong shear), storms can organise, last for hours and even rotate.',
  'In 3D the same chart is wrapped around a column of air standing on the ground at the place: the further from the middle a line is, the warmer (tilted the same way as the chart). Cloud is drawn where the air is saturated, a shower or thunderstorm cloud as tall as the rising air can go, arrows show the wind at each kilometre, and the blue ring is the 0 °C level.',
  'Why it matters for UK storms: most British thunderstorms need storm energy, a weak lid and something to lift the air (a front, a sea breeze, hills, the day’s heating). Shear decides whether they are short-lived showers or organised storms; the freezing level decides whether showers bring hail, sleet or snow.',
];

function Btn({ t, children, onClick, title, on, disabled, style }) {
  return (
    <button type="button" onClick={onClick} title={title} aria-label={title} disabled={disabled} aria-pressed={on}
      style={{ border: 'none', cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.35 : 1, height: 32, minWidth: 32, padding: '0 9px', borderRadius: t.phone ? 999 : 7,
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, fontFamily: FONT, fontSize: 12.5, fontWeight: 650,
        color: on ? t.onInk : t.ink2, background: on ? t.on : t.track, flexShrink: 0, ...style }}>{children}</button>
  );
}

function SkewTCanvas({ snd, g, dark, U, width }) {
  const ref = useRef(null);
  const [hover, setHover] = useState(null);
  const H = Math.round(Math.min(width * 1.12, 640));
  useEffect(() => {
    const c = ref.current;
    if (!c || !width) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    c.width = Math.round(width * dpr); c.height = Math.round(H * dpr);
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawSkewT(ctx, width, H, snd, g, palette(dark), { hover, U });
  }, [snd, g, dark, width, H, hover, U]);
  const pick = (e) => {
    const r = ref.current.getBoundingClientRect();
    const F = skewFrame(width, H);
    const y = e.clientY - r.top;
    setHover(y >= F.TOP && y <= H - F.B ? F.P(y) : null);
  };
  return (
    <canvas ref={ref} style={{ width, height: H, display: 'block', touchAction: 'pan-y' }} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHover(null)}
      role="img" aria-label="Skew-T chart: temperature, dew point and rising air with height" />
  );
}

function Hodo({ snd, dark, size }) {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current, dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    c.width = size * dpr; c.height = size * dpr;
    const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawHodograph(ctx, size, snd, palette(dark));
  }, [snd, dark, size]);
  return <canvas ref={ref} style={{ width: size, height: size, display: 'block', flexShrink: 0 }} role="img" aria-label="Hodograph: how the wind changes with height" />;
}

export default function SoundingSheet({ lat, lon, t, onClose, top }) {
  useImmersive(); // the phone's tab bar steps away meanwhile
  const dark = useDark(), phone = usePhoneLayout(), U = useUnits();
  const T = useMemo(() => theme(dark, phone), [dark, phone]);
  const [mode, setMode] = useState(() => { try { return localStorage.getItem(MODE_KEY) === '3d' ? '3d' : '2d'; } catch { return '2d'; } });
  const [info, setInfo] = useState(false);
  const [R, setR] = useState(null);
  const [step, setStep] = useState(null);
  const [snd, setSnd] = useState(null);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState(null);
  const [retry, setRetry] = useState(0);
  const [place, setPlace] = useState(() => fmtLatLon(lat, lon));
  const [menu, setMenu] = useState(false);
  const [job, setJob] = useState(null);           // { label, p } while an export is made
  const cancelRef = useRef(false);
  const view3d = useRef(null);
  const body = useRef(null);
  const width = useWidth(body);
  const wantMs = useMemo(() => (t == null ? Date.now() : new Date(t).getTime()), [t]);

  useEffect(() => { try { localStorage.setItem(MODE_KEY, mode); } catch { /* storage blocked */ } }, [mode]);
  useEffect(() => { let live = true; setPlace(fmtLatLon(lat, lon)); placeName(lat, lon).then((n) => live && setPlace(n)).catch(() => {}); return () => { live = false; }; }, [lat, lon]);
  /* the run, and the step nearest the time asked for */
  useEffect(() => {
    let live = true;
    gfsRun().then((r) => { if (!live) return; setR(r); setStep(nearestStep(r, wantMs)); })
      .catch(() => { if (live) { setErr('The list of model runs could not be read. Check the connection and try again.'); setBusy(false); } });
    return () => { live = false; };
  }, [wantMs, retry]);
  /* the profile */
  useEffect(() => {
    if (!R || step == null) return undefined;
    const ac = new AbortController();
    setBusy(true); setErr(null);
    /* a moment's wait, so stepping through several hours asks the server only for the one stopped at */
    const timer = setTimeout(() => {
      fetchSounding({ run: R.run, step, lat, lon, signal: ac.signal })
        .then((j) => { setSnd(j); setBusy(false); })
        .catch((e) => { if (e.name !== 'AbortError') { setErr(e.message); setBusy(false); } });
    }, snd ? 280 : 0);
    return () => { clearTimeout(timer); ac.abort(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [R, step, lat, lon, retry]);
  /* Esc closes */
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') { if (menu) setMenu(false); else onClose?.(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose, menu]);

  const g = useMemo(() => (snd ? resample(snd) : null), [snd]);
  const nums = useMemo(() => (snd ? keyNumbers(snd, U) : []), [snd, U]);
  const meta = useMemo(() => (snd ? { place, model: 'GFS model (NOAA)', run: snd.run, valid: snd.valid } : null), [snd, place]);
  const fmt = useMemo(() => ({ temp: (c) => U.fmtTemp(c) }), [U]);
  const nowStep = R ? nearestStep(R, Date.now()) : null;
  const validMs = R && step != null ? R.t0 + step * 3600e3 : null;

  /* the computer's panel sits below the site's bar (the radar screen's top), unless told */
  const [panelTop, setPanelTop] = useState(top ?? 0);
  useEffect(() => {
    if (top != null || phone) return;
    const el = document.querySelector('.rs');
    setPanelTop(el ? Math.max(0, Math.round(el.getBoundingClientRect().top)) : 0);
  }, [top, phone]);

  /* the phone sheet: pulled down by its handle to close */
  const [drag, setDrag] = useState(0);
  const dragFrom = useRef(null);
  const handle = {
    onPointerDown: (e) => { dragFrom.current = e.clientY; e.currentTarget.setPointerCapture?.(e.pointerId); },
    onPointerMove: (e) => { if (dragFrom.current != null) setDrag(Math.max(0, e.clientY - dragFrom.current)); },
    onPointerUp: () => { if (drag > 90) onClose?.(); setDrag(0); dragFrom.current = null; },
    onPointerCancel: () => { setDrag(0); dragFrom.current = null; },
  };

  const [shown, setShown] = useState(false);
  useEffect(() => { const r = requestAnimationFrame(() => setShown(true)); return () => cancelAnimationFrame(r); }, []);

  const safeName = (place || 'place').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  const fileBase = snd ? `sounding-${safeName}-${snd.valid.slice(0, 13).replace(/[-:T]/g, '')}` : 'sounding';
  const exportAs = useCallback(async (kind) => {
    setMenu(false);
    if (!snd) return;
    const { download } = await import('@/lib/modelViewer');
    cancelRef.current = false;
    const label = { png2: 'Making the picture…', png3: 'Making the picture…', gif: 'Making the GIF…', mp4: 'Making the video…' }[kind];
    setJob({ label, p: 0 });
    try {
      let blob = null, ext = 'png';
      const prog = (p) => setJob({ label, p });
      if (kind === 'png2') blob = await exportSkewTPng(snd, g, palette(dark), meta, nums, U);
      else if (kind === 'png3') blob = await view3d.current.png();
      else if (kind === 'gif') { blob = await view3d.current.gif(prog, () => cancelRef.current); ext = 'gif'; }
      else if (kind === 'mp4') { blob = await view3d.current.mp4(prog, () => cancelRef.current); ext = 'mp4'; }
      if (blob) download(blob, `${fileBase}${kind === 'png2' ? '' : '-3d'}.${ext}`);
      setJob(null);
    } catch (e) {
      setJob({ label: e?.message || 'That could not be made in this browser.', p: null, failed: true });
      setTimeout(() => setJob(null), 5000);
    }
  }, [snd, g, dark, meta, nums, U, fileBase]);
  const [videoOk, setVideoOk] = useState(false);
  useEffect(() => { import('@/lib/modelViewer').then((m) => setVideoOk(m.canMakeVideo())).catch(() => {}); }, []);

  const h3d = phone ? 'min(56dvh, 460px)' : `${Math.max(380, Math.min(620, (typeof window !== 'undefined' ? window.innerHeight : 800) - panelTop - 250))}px`;

  const nowBtn = R && nowStep !== step ? <Btn t={T} title="Back to now" onClick={() => setStep(nowStep)}>Now</Btn> : null;
  const stepper = (
    <>
      <Btn t={T} title="An hour earlier" onClick={() => setStep(stepBeside(R, step, -1))} disabled={!R || stepBeside(R, step, -1) == null}><ChevronLeft size={16} /></Btn>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: T.ink, minWidth: 128, flex: phone ? 1 : 'none', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>{validMs ? fmtValid(validMs) : '…'}</div>
      <Btn t={T} title="An hour later" onClick={() => setStep(stepBeside(R, step, 1))} disabled={!R || stepBeside(R, step, 1) == null}><ChevronRight size={16} /></Btn>
      {!phone && nowBtn}
    </>
  );
  const header = (
    <div style={{ display: 'grid', gap: 8, padding: phone ? '2px 14px 10px' : '14px 16px 10px', borderBottom: `1px solid ${T.line}` }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h2 style={{ margin: 0, minWidth: 0, fontSize: phone ? 17 : 18, lineHeight: 1.22, fontWeight: 800, letterSpacing: '-0.01em', color: T.ink, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
              The air above {place}
            </h2>
            <button type="button" onClick={() => setInfo((o) => !o)} aria-expanded={info} aria-label="What a sounding is and how to read it" title="What a sounding is and how to read it"
              style={{ border: 'none', cursor: 'pointer', width: 24, height: 24, borderRadius: 999, display: 'inline-grid', placeItems: 'center', flexShrink: 0,
                fontFamily: 'Georgia, "Times New Roman", serif', fontStyle: 'italic', fontWeight: 700, fontSize: 14, lineHeight: 1,
                color: info ? T.onInk : T.accent, background: info ? T.on : T.track, boxShadow: info ? 'none' : `inset 0 0 0 1.5px ${T.accent}` }}>i</button>
          </div>
          <div style={{ marginTop: 3, fontSize: 12, color: T.ink2, lineHeight: 1.4 }}>
            {snd ? `GFS model (NOAA) · run ${fmtRun(snd.run)}` : 'GFS model (NOAA)'}
          </div>
        </div>
        <div style={{ position: 'relative', display: 'flex', gap: 6 }}>
          <Btn t={T} title="Download" onClick={() => setMenu((m) => !m)} disabled={!snd || !!job} on={menu}><Download size={15} /></Btn>
          {menu && (
            <div role="menu" style={{ position: 'absolute', right: 38, top: 36, zIndex: 5, background: T.dark ? '#121c2e' : '#fff', border: `1px solid ${T.line}`, borderRadius: phone ? 14 : 8,
              boxShadow: '0 12px 32px rgba(0,0,0,0.3)', padding: 5, display: 'grid', minWidth: 200 }}>
              {(mode === '2d' ? [['png2', 'Chart picture (PNG)']] : [['png3', '3D picture (PNG)'], ['gif', '3D turn, animated (GIF)'], ...(videoOk ? [['mp4', '3D turn, video (MP4)']] : [])]).map(([k, l]) => (
                <button key={k} type="button" role="menuitem" onClick={() => exportAs(k)} style={{ textAlign: 'left', border: 'none', background: 'transparent', cursor: 'pointer',
                  padding: '9px 10px', borderRadius: 6, fontFamily: FONT, fontSize: 13, fontWeight: 600, color: T.ink }}>{l}</button>
              ))}
            </div>
          )}
          <Btn t={T} title="Close (Esc)" onClick={onClose}><X size={16} /></Btn>
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <div style={{ display: 'inline-flex', padding: 2, gap: 2, borderRadius: phone ? 999 : 8, background: T.track, flexShrink: 0 }}>
          {[['2d', '2D'], ['3d', '3D']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setMode(k)} aria-pressed={mode === k} style={{ border: 'none', cursor: 'pointer', fontFamily: FONT, fontSize: 12.5, fontWeight: 700,
              padding: '6px 16px', borderRadius: phone ? 999 : 6, color: mode === k ? T.onInk : T.ink2, background: mode === k ? T.on : 'transparent' }}>{l}</button>
          ))}
        </div>
        <div style={{ flex: 1 }} />
        {phone ? nowBtn : stepper}
      </div>
      {phone && <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>{stepper}</div>}
      {info && (
        <div style={{ background: T.track, borderRadius: phone ? 14 : 8, padding: '10px 12px', fontSize: 12.5, lineHeight: 1.5, color: T.ink, display: 'grid', gap: 7, opacity: 0.92 }}>
          {INFO.map((p, i) => <p key={i} style={{ margin: 0 }}>{p}</p>)}
        </div>
      )}
    </div>
  );

  const legend = (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', fontSize: 11.5, color: T.ink2 }}>
      {LEGEND(dark).filter(([, l]) => mode === '3d' || l !== '0 °C level').map(([c, l, kind]) => (
        <span key={l} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          {kind === 'ring' ? <span style={{ width: 9, height: 9, borderRadius: 9, border: `2px solid ${c}` }} />
            : kind === 'fill' ? <span style={{ width: 13, height: 9, borderRadius: 2, background: c }} />
              : <span style={{ width: 15, height: 0, borderTop: `${kind === 'dash' ? '2px dashed' : '3px solid'} ${c}` }} />}
          {l}
        </span>
      ))}
    </div>
  );

  const numbers = snd && (
    <div style={{ display: 'grid', gridTemplateColumns: width > 520 || (!phone && width > 400) ? '1fr 1fr' : '1fr', gap: 8 }}>
      {nums.map((n) => (
        <div key={n.k} style={{ background: T.card, border: `1px solid ${T.line}`, borderRadius: phone ? 14 : 8, padding: '9px 11px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
            <span style={{ fontSize: 12, color: T.ink2, fontWeight: 600 }}>{n.label}</span>
            <b style={{ fontSize: 15, color: T.ink, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{n.value}</b>
          </div>
          <div style={{ fontSize: 11.5, color: T.ink2, lineHeight: 1.4, marginTop: 2 }}>{n.meaning}</div>
        </div>
      ))}
    </div>
  );

  const content = (
    <div ref={body} style={{ display: 'grid', gap: 12, padding: phone ? '12px 14px calc(18px + env(safe-area-inset-bottom, 0px))' : '14px 16px 20px', minWidth: 0 }}>
      {!snd && busy && (
        <div style={{ display: 'flex', gap: 9, alignItems: 'center', fontSize: 13, color: T.ink2, padding: '30px 4px', justifyContent: 'center' }}>
          <Loader2 className="animate-spin" style={{ width: 16, height: 16 }} />Fetching the air above this place from the GFS model… (a few seconds)
        </div>
      )}
      {err && (
        <div style={{ display: 'grid', gap: 8, justifyItems: 'start', padding: '8px 2px' }}>
          <div style={{ fontSize: 13, color: T.err, lineHeight: 1.45 }}>{err}</div>
          <Btn t={T} title="Try again" onClick={() => setRetry((n) => n + 1)}>Try again</Btn>
        </div>
      )}
      {snd && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: T.ink, lineHeight: 1.45 }}>
            {busy && <Loader2 className="animate-spin" style={{ width: 14, height: 14, flexShrink: 0, color: T.ink2 }} />}
            <span>{summary(snd, U)}</span>
          </div>
          {mode === '2d' ? (
            <>
              {width > 0 && <SkewTCanvas snd={snd} g={g} dark={dark} U={U} width={width} />}
              {legend}
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <Hodo snd={snd} dark={dark} size={phone ? 132 : 150} />
                <div style={{ fontSize: 12, color: T.ink2, lineHeight: 1.5, display: 'grid', gap: 3 }}>
                  <b style={{ color: T.ink, fontSize: 12.5 }}>How the wind changes with height</b>
                  <span>The line traces the wind from the ground up: red to 1 km, green to 3 km, blue to 6 km, purple above. A long, curving line means strong shear.</span>
                  <span>The dot is where storms would move.</span>
                </div>
              </div>
            </>
          ) : (
            <>
              <Sounding3D ref={view3d} g={g} lat={lat} lon={lon} dark={dark} phone={phone} height={h3d} fmt={fmt} meta={meta} />
              {legend}
              <div style={{ fontSize: 11.5, color: T.ink2, lineHeight: 1.45 }}>
                Further from the middle is warmer. Arrows show the wind at each kilometre, coloured by speed; cloud is drawn where the air is saturated.
              </div>
            </>
          )}
          {numbers}
        </>
      )}
      {job && (
        <div style={{ position: 'sticky', bottom: 8, justifySelf: 'center', display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', borderRadius: 999,
          background: T.dark ? '#18253c' : '#0B1A31', color: '#fff', fontSize: 12.5, fontWeight: 650, boxShadow: '0 8px 24px rgba(0,0,0,0.3)' }}>
          {!job.failed && <Loader2 className="animate-spin" style={{ width: 14, height: 14 }} />}
          {job.label}{job.p ? ` ${Math.round(job.p * 100)}%` : ''}
          {!job.failed && job.p != null && (job.label.includes('GIF') || job.label.includes('video')) && (
            <button type="button" onClick={() => { cancelRef.current = true; setJob(null); }} style={{ border: 'none', background: 'rgba(255,255,255,0.16)', color: '#fff', borderRadius: 999, padding: '3px 9px', cursor: 'pointer', fontSize: 12 }}>Cancel</button>
          )}
        </div>
      )}
    </div>
  );

  const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sheet = phone ? (
    <div role="dialog" aria-label={`The air above ${place}`} style={{
      position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 1300, maxHeight: '90dvh', display: 'flex', flexDirection: 'column',
      background: T.bg, color: T.ink, fontFamily: FONT, borderRadius: '22px 22px 0 0', boxShadow: '0 -10px 40px rgba(0,0,0,0.35)',
      transform: `translateY(${shown ? drag : 40}px)`, opacity: shown ? 1 : 0, transition: dragFrom.current != null || reduced ? 'none' : 'transform .32s cubic-bezier(.2,.8,.2,1), opacity .25s',
    }}>
      <div {...handle} style={{ padding: '8px 0 6px', display: 'grid', placeItems: 'center', touchAction: 'none', cursor: 'grab' }}>
        <div style={{ width: 38, height: 5, borderRadius: 9, background: T.line.replace(/0\.1\d?\)/, '0.3)') }} />
      </div>
      {header}
      <div style={{ overflowY: 'auto', overscrollBehavior: 'contain', WebkitOverflowScrolling: 'touch', flex: 1, minHeight: 0 }}>{content}</div>
    </div>
  ) : (
    <div role="dialog" aria-label={`The air above ${place}`} style={{
      position: 'fixed', right: 0, top: panelTop, bottom: 0, width: 'min(480px, 100vw)', zIndex: 1300, display: 'flex', flexDirection: 'column',
      background: T.bg, color: T.ink, fontFamily: FONT, borderLeft: `1px solid ${T.line}`, boxShadow: '-12px 0 36px rgba(0,0,0,0.22)',
      backdropFilter: 'blur(20px) saturate(160%)', WebkitBackdropFilter: 'blur(20px) saturate(160%)',
      transform: `translateX(${shown ? 0 : 30}px)`, opacity: shown ? 1 : 0, transition: reduced ? 'none' : 'transform .28s cubic-bezier(.2,.8,.2,1), opacity .22s',
    }}>
      {header}
      <div style={{ overflowY: 'auto', overscrollBehavior: 'contain', flex: 1, minHeight: 0 }}>{content}</div>
    </div>
  );
  return createPortal(sheet, document.body);
}
