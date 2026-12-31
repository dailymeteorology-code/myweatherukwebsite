/* A camera's picture, wherever it stands: a phone's or an iPad's (video.js), or this computer's own camera or screen. */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';

export const Note = ({ icon, children }) => <div className="ls-note"><img src="/logo.png" alt="" /><p>{children}</p>{icon}</div>;

export function Camera({ stream, cam = {}, wait, tall, sound, onReady }) {
  const v = useRef(null), b = useRef(null), [shape, setShape] = useState(null), done = useRef(onReady); done.current = onReady;
  useEffect(() => {
    if (!stream) return undefined;
    const e = v.current; let alive = true;
    for (const x of [e, b.current]) if (x && x.srcObject !== stream) { x.srcObject = stream; x.play().catch(() => {}); }
    const size = () => { if (alive && e.videoWidth) { setShape(e.videoWidth / e.videoHeight); done.current?.(); } };
    e.addEventListener('resize', size); e.addEventListener('loadeddata', size); size();
    return () => { alive = false; e.removeEventListener('resize', size); e.removeEventListener('loadeddata', size); };
  }, [stream]);
  /* the sound may only be on once this window has been touched: it is tried again at each press */
  useEffect(() => { const e = v.current; if (!e) return undefined; e.muted = !sound; e.volume = Math.max(0, Math.min(1, cam.volume ?? 1)); if (!sound) return undefined; const go = () => e.play().catch(() => { e.muted = true; e.play().catch(() => {}); }); go(); const again = () => { e.muted = false; go(); }; window.addEventListener('pointerdown', again); return () => window.removeEventListener('pointerdown', again); }, [sound, cam.volume, stream]);
  const turn = cam.turn || 0, side = turn % 180 !== 0, ratio = shape ? (side ? 1 / shape : shape) : 1.78, whole = cam.fit === 'whole' || (cam.fit !== 'fill' && !tall && ratio < 1);
  const box = useRef(null), [dim, setDim] = useState([16, 9]);
  useEffect(() => { const ro = new ResizeObserver(() => box.current && setDim([box.current.offsetWidth, box.current.offsetHeight])); ro.observe(box.current); return () => ro.disconnect(); }, []);
  const size = side ? { width: dim[1], height: dim[0], left: (dim[0] - dim[1]) / 2, top: (dim[1] - dim[0]) / 2 } : { width: dim[0], height: dim[1], left: 0, top: 0 };
  return (<div className="ls-cam" ref={box}>
    {whole && <video ref={(e) => { b.current = e; if (e && stream && e.srcObject !== stream) { e.srcObject = stream; e.play().catch(() => {}); } }} muted playsInline autoPlay className="soft" />}
    <video ref={v} muted playsInline autoPlay style={{ ...size, objectFit: whole ? 'contain' : 'cover', transform: `rotate(${turn}deg) scale(${(cam.mirror ? -1 : 1) * (cam.zoom || 1)},${cam.zoom || 1})`, visibility: stream ? 'visible' : 'hidden' }} />
    {!stream && <Note>{wait}</Note>}
  </div>);
}

/* this computer's own screen or camera: only the window it was chosen in has it */
export const own = { screen: null, webcam: null }, ownSubs = new Set();
const keepOwn = (k, s) => { own[k]?.getTracks().forEach((t) => t.stop()); own[k] = s; if (s) s.getVideoTracks()[0]?.addEventListener('ended', () => { if (own[k] === s) keepOwn(k, null); }); ownSubs.forEach((f) => f()); };
export function Own({ kind, canMove, cam, tall, onReady }) {
  const s = useSyncExternalStore((f) => { ownSubs.add(f); return () => ownSubs.delete(f); }, () => own[kind]), [no, setNo] = useState(null);
  const pick = async () => { setNo(null); try { keepOwn(kind, kind === 'screen' ? await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true }) : await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } } })); } catch (e) { setNo(e?.name === 'NotAllowedError' ? 'Not allowed. Press again and choose Allow.' : 'It could not be opened.'); } };
  useEffect(() => { if (!s) onReady?.(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (s) return <Camera stream={s} cam={kind === 'screen' ? { fit: 'whole' } : cam} tall={tall} onReady={onReady} />;
  return <Note icon={canMove ? <button type="button" className="ls-pick" onClick={pick}>{kind === 'screen' ? 'Choose the window or screen' : "Turn on this computer's camera"}</button> : null}>{no || (kind === 'screen' ? "This computer's screen" : "This computer's camera")}</Note>;
}
export const useOwn = (kind) => useSyncExternalStore((f) => { ownSubs.add(f); return () => ownSubs.delete(f); }, () => own[kind]);
