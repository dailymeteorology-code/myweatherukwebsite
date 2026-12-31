/* Snow Watch: the small pieces its parts share (SnowWatch, SnowPlace, SnowOutlooks). */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { KINDS, drawStrip } from '@/lib/snowWatch';

/* the width of an element, whenever it comes and however it changes: [ref, width] */
export function useWidth() {
  const [w, setW] = useState(0), seen = useRef(null);
  const ref = useCallback((el) => {
    seen.current?.disconnect();
    seen.current = null;
    if (!el) return;
    setW(el.clientWidth);
    seen.current = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    seen.current.observe(el);
  }, []);
  return [ref, w];
}

export const sharp = () => Math.min(3, Math.max(1, window.devicePixelRatio || 1));
/* a canvas as sharp as the screen. `prepare` gives (a promise of) what paints it, so a coastline still loading never leaves it half drawn */
export function Canvas({ W, H, prepare, label, style, ...rest }) {
  const ref = useRef(null);
  useEffect(() => {
    let on = true;
    if (!W || !H) return undefined;
    Promise.resolve(prepare()).then((paint) => {
      const cv = ref.current;
      if (!on || !cv) return;
      const r = sharp();
      cv.width = Math.round(W * r); cv.height = Math.round(H * r);
      const ctx = cv.getContext('2d');
      ctx.scale(r, r);
      paint(ctx);
    }).catch(() => { /* drawn again with the next numbers */ });
    return () => { on = false; };
  }, [W, H, prepare]);
  return <canvas ref={ref} role="img" aria-label={label} style={{ width: W, height: H, display: 'block', ...style }} {...rest} />;
}

/* a title within the page, and a line under it */
export function Head({ t, phone, title, sub, right }) {
  return (
    <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
      <div style={{ minWidth: 0 }}>
        <h3 style={{ margin: 0, fontSize: phone ? 16 : 17, fontWeight: 800, letterSpacing: '-0.01em', color: t.ink }}>{title}</h3>
        {sub && <p style={{ margin: '2px 0 0', fontSize: 12.5, lineHeight: 1.45, color: t.ink2 }}>{sub}</p>}
      </div>
      {right}
    </div>
  );
}

/* the colours of a kind with their numbers */
export function Steps({ t, kind }) {
  const s = KINDS[kind];
  return (
    <span style={{ display: 'inline-flex', gap: '3px 8px', flexWrap: 'wrap', alignItems: 'center' }}>
      {s.at.map((v, i) => (
        <span key={v} style={{ display: 'inline-flex', gap: 4, alignItems: 'center', fontSize: 11.5, fontWeight: 700, color: t.ink3, fontVariantNumeric: 'tabular-nums' }}>
          <i style={{ width: 15, height: 11, borderRadius: 3, background: s[t.light ? 'light' : 'dark'][i] }} />{v}{i === s.at.length - 1 && kind !== 'ice' ? '+' : ''}
        </span>
      ))}
    </span>
  );
}

/* a strip: a canvas one pixel high, a pixel a forecast, made as wide as its place */
export function Strip({ t, values, kind, height, label }) {
  const ref = useRef(null);
  useEffect(() => { const cv = ref.current; cv.width = values.length * 4; cv.height = 4; drawStrip(cv.getContext('2d'), { W: cv.width, H: 4, values, kind, light: t.light }); }, [values, kind, t.light]);
  return <canvas ref={ref} role="img" aria-label={label} style={{ width: '100%', height, display: 'block', imageRendering: 'pixelated', borderRadius: 3 }} />;
}

/* a picture made when it is asked for, and saved. make() gives [the picture, its name] */
export function Save({ t, make, name = 'Download', quiet = false }) {
  const [state, setState] = useState(null);
  const go = async () => {
    setState('busy');
    try {
      const [[blob, file], { download }] = await Promise.all([make(), import('@/lib/modelViewer')]);
      if (!blob) throw new Error('no picture');
      download(blob, file);
      setState(null);
    } catch { setState('err'); }
  };
  return (
    <button type="button" onClick={go} disabled={state === 'busy'} style={{ border: 'none', cursor: 'pointer', display: 'inline-flex', gap: 7, alignItems: 'center', padding: '8px 13px', borderRadius: t.flat ? 8 : 999, background: quiet ? t.track : t.on, color: quiet ? t.ink : t.onInk, fontSize: 13, fontWeight: 750, whiteSpace: 'nowrap', flexShrink: 0 }}>
      {state === 'busy' ? <Loader2 className="animate-spin" size={15} /> : <Download size={15} />}{state === 'err' ? 'Try again' : name}
    </button>
  );
}
/* a canvas of W x H, drawn on, as a PNG */
export async function pictureFile(W, H, draw) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  await draw(cv.getContext('2d'));
  const file = await new Promise((r) => cv.toBlob(r, 'image/png'));
  cv.width = 0;                                                      // (its memory back at once)
  return file;
}
/* the hour of an update, for a file's name */
export const fileStamp = (iso) => `${iso.slice(0, 16).replace(/[-:]/g, '')}Z`;
