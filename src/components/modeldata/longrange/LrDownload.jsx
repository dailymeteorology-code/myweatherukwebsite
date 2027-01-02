/* Long range: "Download" for every chart and map (1.10 update, 10 Dec 2026, at the user's request: "being able to
   download and gif/ video each graph and map"). One button, three plain choices: a picture (PNG) of what is on the
   screen, an animation (GIF) and a video (MP4) stepping through its weeks, months or days. Every frame is drawn
   whole (the logo, the title, the frame's own date, the chart, the key, the source and when it was issued), so a
   paused frame never shows a number that belongs to another. The GIF and MP4 makers are the Model Data page's own
   (src/lib/modelViewer.js). */
import { useImmersive } from '@/components/app/immersive';
import React, { useEffect, useRef, useState } from 'react';
import { Download, Loader2, X } from 'lucide-react';

let logoImg = null;
function loadLogo() {
  if (logoImg) return Promise.resolve(logoImg);
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => { logoImg = img; res(img); };
    img.onerror = () => res(null);
    img.src = '/logo.png';
  });
}

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
function wrap(ctx, text, maxW) {
  const words = String(text).split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const nx = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(nx).width > maxW && cur) { lines.push(cur); cur = w; } else cur = nx;
  }
  if (cur) lines.push(cur);
  return lines;
}

/* one whole frame: spec { title, source, issued, light, W, H, label(i), body(ctx, i, box) } */
export async function composeFrame(ctx, spec, i, logo) {
  const { W, H, light } = spec;
  const pad = Math.round(W * 0.04);
  const ink = light ? '#0B1A31' : '#F2F6FB', sub = light ? '#3D4C63' : '#C3CEDD', accent = light ? '#0A6FDB' : '#5AAEFF';
  ctx.save();
  ctx.fillStyle = light ? '#F3F6FA' : '#0A111D';
  ctx.fillRect(0, 0, W, H);
  // the head: the logo, the title and this frame's own label
  const lh = Math.round(W * 0.07);
  let tx = pad;
  if (logo) {
    const lw = (logo.width / logo.height) * lh;
    ctx.drawImage(logo, pad, pad, lw, lh);
    tx = pad + lw + Math.round(W * 0.02);
  }
  const fsT = Math.round(W * 0.036), fsS = Math.round(W * 0.026);
  ctx.fillStyle = ink;
  ctx.font = `800 ${fsT}px ${FONT}`;
  ctx.textBaseline = 'top';
  const tl = wrap(ctx, spec.title, W - tx - pad).slice(0, 2);
  tl.forEach((l, k) => ctx.fillText(l, tx, pad + k * fsT * 1.15));
  let y = pad + tl.length * fsT * 1.15 + 4;
  const label = spec.label ? spec.label(i) : '';
  if (label) {
    ctx.fillStyle = accent;
    ctx.font = `750 ${fsS}px ${FONT}`;
    const ll = wrap(ctx, label, W - tx - pad).slice(0, 2);
    ll.forEach((l, k) => ctx.fillText(l, tx, y + k * fsS * 1.2));
    y += ll.length * fsS * 1.2;
  }
  const top = Math.max(pad + lh, y) + Math.round(W * 0.025);
  // the foot: the source and the issue time
  const fsF = Math.max(11, Math.round(W * 0.017));
  ctx.font = `550 ${fsF}px ${FONT}`;
  const src = wrap(ctx, spec.source || '', W - 2 * pad).slice(0, 3);
  const footH = (src.length + 1) * fsF * 1.35 + pad * 0.6;
  const box = { x: pad, y: top, w: W - 2 * pad, h: H - top - footH - pad * 0.4 };
  ctx.restore();
  ctx.save();
  await spec.body(ctx, i, box);
  ctx.restore();
  ctx.save();
  ctx.fillStyle = sub;
  ctx.font = `550 ${fsF}px ${FONT}`;
  ctx.textBaseline = 'top';
  let fy = H - footH;
  for (const l of src) { ctx.fillText(l, pad, fy); fy += fsF * 1.35; }
  ctx.font = `750 ${fsF}px ${FONT}`;
  ctx.fillStyle = ink;
  ctx.fillText(spec.issued ? `Issued ${spec.issued}` : '', pad, fy);
  ctx.textAlign = 'right';
  ctx.fillStyle = accent;
  ctx.fillText('myweatheruk.com', W - pad, fy);
  ctx.restore();
}

/* the button: getSpec() is asked at the moment of the download, so it is always the chart as it is now */
export default function LrDownload({ t, getSpec, frames = true, style }) {
  const [open, setOpen] = useState(false);
  useImmersive(open); // the phone's tab bar steps away meanwhile
  const [busy, setBusy] = useState(null);                 // { job, p }
  const [err, setErr] = useState(null);
  const cancel = useRef(false);
  const wrapRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  const run = async (job) => {
    setOpen(false);
    setErr(null);
    cancel.current = false;
    const spec = getSpec();
    if (!spec) return;
    const logo = await loadLogo();
    const mv = await import('@/lib/modelViewer');
    const name = `MyWeatherUK_${spec.name}`;
    setBusy({ job, p: 0 });
    try {
      if (job === 'png') {
        const cv = document.createElement('canvas');
        cv.width = spec.W; cv.height = spec.H;
        await composeFrame(cv.getContext('2d'), spec, spec.current ?? 0, logo);
        const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
        mv.download(blob, `${name}.png`);
      } else if (job === 'gif') {
        const n = spec.count;
        const blob = await mv.makeGif({
          count: n, W: spec.W, H: spec.H, cancelled: () => cancel.current,
          delayOf: (i) => (spec.delay ? spec.delay(i) : 900) + (i === n - 1 ? 1600 : 0),
          render: (i, ctx) => composeFrame(ctx, spec, i, logo),
          onProgress: (p) => setBusy({ job, p }),
        });
        if (blob) mv.download(blob, `${name}.gif`);
      } else {
        const n = spec.count, fps = 30;
        const hold = (i) => Math.max(1, Math.round(((spec.delay ? spec.delay(i) : 900) + (i === n - 1 ? 1600 : 0)) / 1000 * fps));
        const plan = [];
        for (let i = 0; i < n; i++) for (let k = 0; k < hold(i); k++) plan.push(i);
        const blob = await mv.makeVideo({
          count: plan.length, W: spec.W, H: spec.H, fps, cancelled: () => cancel.current,
          same: (v) => v > 0 && plan[v] === plan[v - 1],
          render: (v, ctx) => composeFrame(ctx, spec, plan[v], logo),
          onProgress: (p) => setBusy({ job, p }),
        });
        if (blob) mv.download(blob, `${name}.mp4`);
      }
    } catch (e) {
      setErr(e.message || 'The download could not be made.');
    } finally {
      setBusy(null);
    }
  };

  const btn = {
    border: 'none', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 11px',
    borderRadius: t.flat ? 8 : 999, fontSize: 12.5, fontWeight: 750, background: t.track, color: t.ink, boxShadow: t.trackShadow, whiteSpace: 'nowrap',
  };
  const canVideo = typeof window !== 'undefined' && typeof window.VideoEncoder !== 'undefined';
  return (
    <div ref={wrapRef} style={{ position: 'relative', display: 'inline-block', ...style }}>
      {busy ? (
        <span style={{ ...btn, cursor: 'default' }} role="status">
          <Loader2 className="animate-spin" size={14} />
          {busy.job === 'png' ? 'Making the picture…' : `Making the ${busy.job === 'gif' ? 'GIF' : 'video'}… ${Math.round(busy.p * 100)}%`}
          {busy.job !== 'png' && (
            <button type="button" onClick={() => { cancel.current = true; }} aria-label="Stop" title="Stop"
              style={{ border: 'none', background: 'transparent', color: t.ink2, cursor: 'pointer', display: 'grid', placeItems: 'center', padding: 0 }}><X size={14} /></button>
          )}
        </span>
      ) : (
        <button type="button" style={btn} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu">
          <Download size={14} />Download
        </button>
      )}
      {open && (
        <div role="menu" style={{
          position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 30, minWidth: 210, padding: 6,
          borderRadius: t.flat ? 10 : 16, background: t.solid, boxShadow: '0 10px 30px rgba(0,0,0,0.25)', border: `1px solid ${t.line}`,
        }}>
          {[['png', 'Picture (PNG)', 'What is on the screen now'],
            ...(frames ? [['gif', 'Animation (GIF)', 'Steps through every frame'], ['mp4', 'Video (MP4)', canVideo ? 'Steps through every frame' : 'Not in this browser']] : [])]
            .map(([k, l, d]) => (
              <button key={k} type="button" role="menuitem" disabled={k === 'mp4' && !canVideo} onClick={() => run(k)} style={{
                display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'transparent', cursor: k === 'mp4' && !canVideo ? 'default' : 'pointer',
                padding: '8px 10px', borderRadius: 8, color: t.ink, opacity: k === 'mp4' && !canVideo ? 0.5 : 1,
              }}>
                <div style={{ fontSize: 13, fontWeight: 750 }}>{l}</div>
                <div style={{ fontSize: 11.5, color: t.ink2 }}>{d}</div>
              </button>
            ))}
        </div>
      )}
      {err && <div role="alert" style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 30, width: 240, fontSize: 12, padding: '8px 10px', borderRadius: 10, background: t.solid, color: '#C0392B', border: `1px solid ${t.line}` }} onClick={() => setErr(null)}>{err}</div>}
    </div>
  );
}
