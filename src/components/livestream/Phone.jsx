/* An iPhone or iPad as a camera of the stream (30 Dec 2026): opened from the QR code, it sends its picture straight to the stream's window. It has to stay open and
   on; Safari stops a camera that is out of sight. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Mic, MicOff, Moon, RefreshCw } from 'lucide-react';
import { createLink, useLink } from './link';
import { createSender } from './video';
import './panel.css';

const NAME = 'mwuk-live-phone';
const kind = () => (/iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1) ? 'iPad' : /iPhone/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Phone' : 'Camera');
/* the names an iPhone gives its lenses, as people call them */
const lensName = (l, i) => { const t = l.toLowerCase(); return /front|user|facetime/.test(t) ? 'Front' : /ultra/.test(t) ? 'Ultra wide' : /tele/.test(t) ? 'Zoomed in' : /triple|dual/.test(t) ? 'Automatic' : /back|rear|environment/.test(t) ? 'Back' : l || `Camera ${i + 1}`; };

export default function Phone({ camKey }) {
  const [name, setName] = useState(() => { try { return localStorage.getItem(NAME) || kind(); } catch { return kind(); } }), [on, setOn] = useState(false);
  return on ? <Filming camKey={camKey} name={name} first={on} /> : <Start name={name} setName={setName} go={(s) => { try { localStorage.setItem(NAME, name); } catch { /* not kept */ } setOn(s); }} />;
}
const ask = (video, audio) => navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 }, ...video }, audio: audio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: true } : false });
const why = (e) => (e?.name === 'NotAllowedError' ? 'The camera was not allowed. In Safari press the button beside the address, then Website Settings, and set Camera to Allow.' : e?.name === 'NotReadableError' ? 'The camera is being used by another app. Close it and try again.' : 'The camera could not be opened.');

function Start({ name, setName, go }) {
  const [no, setNo] = useState(null), [busy, setBusy] = useState(false);
  const start = async () => { setBusy(true); setNo(null); try { if (!navigator.mediaDevices?.getUserMedia) throw new Error('none'); go(await ask({ facingMode: { ideal: 'environment' } }, false)); } catch (e) { setNo(why(e)); setBusy(false); } };
  return <div className="lf"><div className="lf-start"><img src="/logo.png" alt="MyWeatherUK" /><h1>Film for the live stream</h1><p>This device sends its camera to the stream. Plug it in, and leave this page open.</p><input type="text" value={name} maxLength={40} aria-label="Name of this camera" onChange={(e) => setName(e.target.value)} /><button type="button" className="go" disabled={busy} onClick={start}>{busy ? 'Opening the camera…' : 'Start'}</button>{no && <p className="no">{no}</p>}</div></div>;
}
function Filming({ camKey, name, first }) {
  const link = useMemo(() => createLink({ as: 'camera', key: camKey, name }), [camKey, name]), snap = useLink(link), stream = useRef(first), tx = useRef(null), v = useRef(null);
  const [lenses, setLenses] = useState([]), [lens, setLens] = useState(() => first.getVideoTracks()[0]?.getSettings().deviceId || ''), [mic, setMic] = useState(false), [air, setAir] = useState(false), [dim, setDim] = useState(false), [no, setNo] = useState(null), [ver, setVer] = useState(0), state = useRef({});
  state.current = { lens, mic };
  const show = () => { const e = v.current; if (e && e.srcObject !== stream.current) { e.srcObject = stream.current; e.play().catch(() => {}); } };
  useEffect(() => { show(); tx.current = createSender(link, () => stream.current); navigator.mediaDevices.enumerateDevices().then((d) => setLenses(d.filter((x) => x.kind === 'videoinput').map((x, i) => ({ id: x.deviceId, name: lensName(x.label, i) })))).catch(() => {}); return () => { tx.current.stop(); link.stop(); stream.current.getTracks().forEach((t) => t.stop()); }; }, [link]);
  const open = useCallback(async (video, audio) => {
    setNo(null); const old = stream.current; old.getVideoTracks().forEach((t) => t.stop());        // an iPhone gives one camera at a time
    try { const s = await ask(video, audio); old.getTracks().forEach((t) => t.stop()); stream.current = s; show(); setLens(s.getVideoTracks()[0]?.getSettings().deviceId || ''); setMic(!!s.getAudioTracks().length); await tx.current.swap(s); setVer((x) => x + 1); } catch (e) { setNo(why(e)); }
  }, []);
  const go = useRef(open); go.current = open;
  /* asked from the panel: another lens, or the sound */
  useEffect(() => link.hear((m) => { if (m.k !== 'say') return; if (m.data?.lens) go.current({ deviceId: { exact: m.data.lens } }, state.current.mic); if (m.data?.mic && !state.current.mic) go.current(state.current.lens ? { deviceId: { exact: state.current.lens } } : {}, true); if (m.data?.air != null) setAir(!!m.data.air); }), [link]);
  /* what the panel says of this phone */
  useEffect(() => {
    let bat = null, alive = true; const tell = () => { if (!alive) return; const s = stream.current.getVideoTracks()[0]?.getSettings() || {}; link.about({ name, lens, lenses, mic, w: s.width, h: s.height, ...(bat ? { battery: Math.round(bat.level * 100) } : {}) }); };
    navigator.getBattery?.().then((b) => { bat = b; tell(); }).catch(() => {}); tell(); const t = setInterval(tell, 60e3); return () => { alive = false; clearInterval(t); };
  }, [link, snap.me, name, lens, lenses, mic, ver]);
  /* the screen stays on; back from another app the camera is opened again if it was taken away */
  useEffect(() => {
    let lock = null; const hold = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* an older one: set Auto-Lock to Never */ } };
    const seen = () => { if (document.hidden) return; hold(); const t = stream.current.getVideoTracks()[0]; if (!t || t.readyState === 'ended' || t.muted) setTimeout(() => { const u = stream.current.getVideoTracks()[0]; if (!u || u.readyState === 'ended' || u.muted) go.current(state.current.lens ? { deviceId: { exact: state.current.lens } } : { facingMode: 'environment' }, state.current.mic); }, 900); else v.current?.play().catch(() => {}); };
    hold(); document.addEventListener('visibilitychange', seen); return () => { document.removeEventListener('visibilitychange', seen); lock?.release?.().catch(() => {}); };
  }, []);
  const stage = snap.who.some((w) => w.as !== 'panel'), over = snap.state === 'over' || snap.state === 'full', said = over ? (snap.state === 'full' ? 'Too many cameras are connected' : 'This link has been changed: scan the new code') : snap.state !== 'on' ? 'Joining…' : !stage ? 'Waiting for the stream to open' : air ? 'On air' : 'Ready, not on air';
  const pick = lenses.filter((l, i) => lenses.findIndex((x) => x.name === l.name) === i);
  return (<div className="lf"><video ref={v} muted playsInline autoPlay style={{ transform: /Front/.test(lenses.find((l) => l.id === lens)?.name || '') ? 'scaleX(-1)' : undefined }} />
    <div className="lf-top"><span className={air && stage && !over ? 'air' : stage && !over ? 'ok' : ''}>{no || said}</span></div>
    <div className="lf-low">{pick.length > 1 && pick.map((l) => <button key={l.id} type="button" className={l.name === lenses.find((x) => x.id === lens)?.name ? 'on' : ''} onClick={() => open({ deviceId: { exact: l.id } }, mic)}>{l.name}</button>)}<button type="button" onClick={() => open(lens ? { deviceId: { exact: lens } } : {}, !mic)}>{mic ? <Mic size={17} /> : <MicOff size={17} />}{mic ? 'Sound on' : 'Sound off'}</button><button type="button" onClick={() => setDim(true)}><Moon size={17} />Dark screen</button>{no && <button type="button" onClick={() => open({ facingMode: 'environment' }, mic)}><RefreshCw size={17} />Try again</button>}</div>
    {dim && <button type="button" className="lf-dark" onClick={() => setDim(false)}>Still filming. Press to see it.</button>}
  </div>);
}
