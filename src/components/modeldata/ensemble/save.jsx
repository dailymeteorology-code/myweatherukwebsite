/* Downloads for the Ensemble view (10 Dec 2026, the user: "being able to download and gif/ video each graph and
   map"): a picture (PNG), an animated GIF or a video (MP4) of any graph or the map, made in the browser with Model
   Data's own makers (lib/modelViewer makeGif, makeVideo). Each carries the MyWeatherUK logo, its title, the
   ensemble and run, and the time it shows. An animation steps through the times one by one, each frame's numbers
   the true ones for its time. */
import React, { useEffect, useRef, useState } from 'react';
import { Download, Film, Image as ImageIcon, Loader2, Clapperboard, X } from 'lucide-react';
import { canMakeVideo, download, makeGif, makeVideo } from '@/lib/modelViewer';

let logoP = null;
/** The site's logo, for the corner of every download. */
export const loadLogo = () => (logoP ||= new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = '/logo.png'; }));

/* the frames of an animation: each time held `hold` ms, the first a moment longer, the last longer still */
export function plan(count, hold, fps) {
  const out = [];
  const tick = 1000 / fps;
  for (let i = 0; i < count; i++) {
    const ms = hold + (i === 0 ? 600 : 0) + (i === count - 1 ? 1500 : 0);
    const n = Math.max(1, Math.round(ms / tick));
    for (let k = 0; k < n; k++) out.push({ i, same: k > 0, delay: tick });
  }
  return out;
}

/** Make and save one download. job: 'png' | 'gif' | 'mp4'. spec: { name, W, H, count, hold, render(i, ctx, W, H) } */
export async function save(job, spec, onProgress, cancelled) {
  if (job === 'png') {
    const cv = document.createElement('canvas');
    cv.width = spec.W; cv.height = spec.H;
    await spec.render(spec.still ?? spec.count - 1, cv.getContext('2d'), spec.W, spec.H);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
    if (blob) download(blob, `${spec.name}.png`);
    return !!blob;
  }
  const gif = job === 'gif';
  /* a GIF holds each frame as long as it needs; a video repeats it at 30 frames a second */
  const W = gif ? Math.round(spec.W * spec.gifScale / 2) * 2 : spec.W, H = gif ? Math.round(spec.H * spec.gifScale / 2) * 2 : spec.H;
  const steps = gif ? Array.from({ length: spec.count }, (_, i) => ({ i, delay: spec.hold + (i === 0 ? 600 : 0) + (i === spec.count - 1 ? 1500 : 0) }))
    : plan(spec.count, spec.hold, 30);
  const render = (k, ctx) => spec.render(steps[k].i, ctx, W, H);
  const blob = await (gif ? makeGif : makeVideo)({ count: steps.length, W, H, fps: 30, render, same: (k) => !!steps[k].same,
    delayOf: (k) => Math.round(steps[k].delay), onProgress, cancelled });
  if (blob) download(blob, `${spec.name}.${gif ? 'gif' : 'mp4'}`);
  return !!blob;
}

/** The download buttons of a graph or the map: Picture, GIF and Video, with the progress of the one being made.
    make(job) -> a spec for save() (or a promise of one), or null when there is nothing to save yet. */
export function SaveRow({ make, still = false, note, onClose }) {
  const [busy, setBusy] = useState(null);                  // { job, p } while one is being made
  const [err, setErr] = useState(null);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const go = async (job) => {
    setErr(null);
    stop.current = false;
    setBusy({ job, p: 0, what: 'Getting ready' });
    try {
      const spec = await make(job, (what) => setBusy((b) => (b ? { ...b, what } : b)));
      if (!spec) { setErr('Nothing to save yet: wait for the data to load.'); return; }
      await save(job, spec, (p) => setBusy((b) => (b ? { ...b, p, what: null } : b)), () => stop.current);
    } catch (e) {
      setErr(e?.message || 'It could not be made.');
    } finally { setBusy(null); }
  };
  const video = canMakeVideo();
  return (
    <div className="ensx-save" role="group" aria-label="Download">
      {busy ? (
        <div className="ensx-save-busy" role="status">
          <Loader2 size={14} className="animate-spin" />
          <span>{busy.what || `Making the ${busy.job === 'png' ? 'picture' : busy.job === 'gif' ? 'GIF' : 'video'}: ${Math.round(busy.p * 100)}%`}</span>
          <i style={{ width: `${Math.round(busy.p * 100)}%` }} />
          <button type="button" className="ensx-btn" onClick={() => { stop.current = true; }}>Stop</button>
        </div>
      ) : (
        <>
          <button type="button" className="ensx-btn" onClick={() => go('png')}><ImageIcon size={14} />Picture</button>
          {!still && <button type="button" className="ensx-btn" onClick={() => go('gif')}><Film size={14} />GIF</button>}
          {!still && <button type="button" className="ensx-btn" disabled={!video} title={video ? 'An MP4 video' : 'This browser cannot make video files; Chrome, Edge, Safari and recent Firefox can.'} onClick={() => go('mp4')}><Clapperboard size={14} />Video</button>}
          {onClose && <button type="button" className="ensx-btn is-sq" aria-label="Close" onClick={onClose}><X size={14} /></button>}
        </>
      )}
      {(err || note) && <div className="ensx-save-note">{err || note}</div>}
    </div>
  );
}

/** The small download button in a card's head. */
export function SaveButton({ on, onClick }) {
  return (
    <button type="button" className={`ensx-icon${on ? ' is-on' : ''}`} aria-pressed={!!on} aria-label="Download this graph" title="Download: a picture, a GIF or a video" onClick={onClick}>
      <Download size={15} />
    </button>
  );
}
