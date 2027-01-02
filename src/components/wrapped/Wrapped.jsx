/* MyWeather Wrapped (2 Jan 2027, the user: "a spotify [wrapped] like thing for the location the person is in ... which covers the entire screen
   and then it uses your location"): a place's 2026 as a story, one idea a slide. It asks where first, unless the page that opened it knows.

   The figures: /api/climate/year. Their words: lib/yearWords.js. The pictures: art.jsx. The picture to share: card.js. When it shows: when.js.
   On by a tap, the arrows or the space bar, back by the left third or the left arrow; held or paused it stands still. For a reader who asked for
   less movement nothing moves, and it goes on only when told. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Download, Loader2, LocateFixed, MapPin, Newspaper, Pause, Play, RotateCcw, Share2, X } from 'lucide-react';
import { usePreferences } from '@/lib/preferences';
import { useBackCloses } from '@/lib/appBack';
import { slidesOf, unitsFor } from '@/lib/yearWords';
import PlaceSearch from './PlaceSearch';
import Art, { Rings } from './art';
import { LOOK } from './shape';
import { fetchYear, known, locate, troubleOf } from './year';
import { YEAR } from './when';
import { said } from '@/lib/i18n/translator';
import './wrapped.css';

const STORY = '/News?a=6afe9d5e7b6d51e2948a7b44';
const SECONDS = { open: 9, rain: 9, rank: 8, who: 9 };
/* how wide the large words are, in their own size: the longest of them that must stand on one line */
let pen = null;
function wide(text, whole) {
  pen ||= document.createElement('canvas').getContext('2d');
  pen.font = "900 100px Inter, 'Segoe UI', sans-serif";
  return Math.max(1, ...(whole ? [text] : text.split(/\s+/)).map((w) => pen.measureText(w).width / 100 - 0.04 * w.length)) * 1.03;
}
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function Ask({ note, busy, onPlace, onLocate }) {
  const here = useMemo(known, []);
  return (
    <div className="yw-slide is-ask" style={{ '--ink': LOOK.ask.ink }}>
      <div className="yw-art"><Rings id="ask" /></div>
      <div className="yw-words">
        <p className="yw-kicker">MyWeather Wrapped</p>
        <h2 className="yw-ask" id="yw-title">Your 2026, told by the weather</h2>
        <p className="yw-text">Your hottest day, your wettest, and how your year compares with the rest of the UK. Where did you spend it?</p>
        <div className="yw-where">
          {here && <button type="button" className="yw-go" disabled={busy} onClick={() => onPlace(here)}><MapPin /><span>{`Start with ${here.name}`}</span></button>}
          <button type="button" className={here ? 'yw-go is-second' : 'yw-go'} disabled={busy} onClick={onLocate}>{busy ? <Loader2 className="yw-spin" /> : <LocateFixed />}<span>Use my location</span></button>
          <PlaceSearch onPick={onPlace} label={here ? 'Or search somewhere else' : 'Or search a town or postcode'} />
        </div>
        {note && <p className="yw-note" role="alert">{note}</p>}
      </div>
    </div>
  );
}

function End({ d, pic, onAgain, onOther, onClose }) {
  const canShare = !!pic?.file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [pic.file] });
  const share = async () => { try { await navigator.share({ files: [pic.file], title: `${d.name}: 2026 in weather` }); } catch { /* put away */ } };
  return (
    <div className="yw-end">
      <div className="yw-pic">{pic?.url ? <img src={pic.url} alt={`The weather of 2026 in ${d.name}, as a picture to share`} /> : pic?.failed ? <p>The picture could not be made. Please try again.</p> : <Loader2 className="yw-spin" />}</div>
      <div className="yw-do">
        <h2><span>That was 2026 in</span> <b translate="no">{d.name}</b></h2>
        {canShare && <button type="button" className="yw-go" onClick={share}><Share2 /><span>Share</span></button>}
        {pic?.url && <a className={`yw-go${canShare ? ' is-second' : ''}`} href={pic.url} download={pic.file.name}><Download /><span>Save the picture</span></a>}
        <div className="yw-more">
          <button type="button" onClick={onAgain}><RotateCcw /><span>Play again</span></button>
          <button type="button" onClick={onOther}><MapPin /><span>Another place</span></button>
          <Link to={STORY} onClick={onClose}><Newspaper /><span>The story of 2026</span></Link>
        </div>
      </div>
    </div>
  );
}

export default function Wrapped({ place, onClose }) {
  const { prefs } = usePreferences(), U = useMemo(() => unitsFor(prefs.units), [prefs.units]);
  const [d, setD] = useState(null), [busy, setBusy] = useState(!!place), [note, setNote] = useState('');
  const [i, setI] = useState(0), [still, setStill] = useState(false), [held, setHeld] = useState(false), [pic, setPic] = useState(null);
  const box = useRef(null), job = useRef(null), press = useRef(null), quiet = useMemo(calm, []);
  useBackCloses(true, onClose);
  /* the large words are fitted to the letters they are drawn with: again when those have come */
  const [, lettered] = useState(false);
  useEffect(() => { let on = true; document.fonts?.load('900 40px Inter').then(() => { if (on) lettered(true); }, () => {}); return () => { on = false; }; }, []);

  const start = useCallback(async (find, unasked = false) => {
    job.current?.abort();
    const ac = new AbortController();
    job.current = ac; setBusy(true); setNote('');
    try {
      const p = await find(), y = await fetchYear(p, ac.signal);
      if (!ac.signal.aborted) { setD(y); setI(0); setStill(false); setPic(null); }
    } catch (e) {
      if (!ac.signal.aborted && !unasked) setNote(troubleOf(e));
    } finally { if (!ac.signal.aborted) setBusy(false); }
  }, []);
  /* a reader who lets this site have their location already: it starts there by itself, without asking again */
  useEffect(() => {
    let on = true;
    if (place) start(async () => place);
    else navigator.permissions?.query?.({ name: 'geolocation' }).then((p) => { if (on && p.state === 'granted' && !job.current) start(() => locate(6e3), true); }, () => {});
    return () => { on = false; job.current?.abort(); job.current = null; };
  }, [place, start]);

  const slides = useMemo(() => (d ? slidesOf(d, U) : []), [d, U]), s = slides[i], last = i === slides.length - 1;
  const go = useCallback((n) => setI((k) => Math.max(0, Math.min(slides.length - 1, k + n))), [slides.length]);

  /* the picture is made while the story plays, so that it is ready at the end */
  useEffect(() => {
    if (!d || (i < 2 && !last)) return undefined;
    if (pic) return undefined;
    let alive = true;
    import('./card').then(({ drawCard }) => drawCard(d, U)).then((blob) => {
      if (alive) setPic({ url: URL.createObjectURL(blob), file: new File([blob], `myweather-wrapped-${YEAR}-${d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.jpg`, { type: 'image/jpeg' }) });
    }).catch(() => { if (alive) setPic({ failed: true }); });
    return () => { alive = false; };
  }, [d, U, i < 2 && !last]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (pic?.url) URL.revokeObjectURL(pic.url); }, [pic]);

  /* the page behind stands still; the keys; a tab out of sight waits */
  useEffect(() => {
    const was = document.documentElement.style.overflow, from = document.activeElement, hide = () => setHeld(document.hidden);
    document.documentElement.style.overflow = 'hidden';
    box.current?.focus({ preventScroll: true });
    document.addEventListener('visibilitychange', hide);
    return () => { document.documentElement.style.overflow = was; document.removeEventListener('visibilitychange', hide); from?.focus?.({ preventScroll: true }); };
  }, []);
  const keys = (e) => {
    if (e.key === 'Escape') { onClose(); return; }
    if (e.key === 'Tab') {
      const all = [...box.current.querySelectorAll('button:not(:disabled),a[href],input')].filter((x) => x.offsetParent), a = all[0], z = all.at(-1);
      if (e.shiftKey ? document.activeElement === a || document.activeElement === box.current : document.activeElement === z) { e.preventDefault(); (e.shiftKey ? z : a)?.focus(); }
      return;
    }
    if (!d || e.target.closest('input')) return;
    if (e.key === 'ArrowRight') go(1); else if (e.key === 'ArrowLeft') go(-1);
    else if ((e.key === ' ' || e.key === 'Enter') && !e.target.closest('button,a')) { e.preventDefault(); go(1); }
  };
  /* a tap goes on (or back, on the left); a longer press holds */
  const down = (e) => { if (!d || last || e.target.closest('button,a,input') || (e.button ?? 0) > 0) return; press.current = { t: performance.now(), x: e.clientX, y: e.clientY }; setHeld(true); };
  const up = (e) => {
    const p = press.current;
    press.current = null; setHeld(false);
    if (!p || e.type === 'pointercancel') return;
    const dx = e.clientX - p.x;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - p.y)) go(dx < 0 ? 1 : -1);
    else if (performance.now() - p.t < 350) go(e.clientX < window.innerWidth * 0.3 ? -1 : 1);
  };
  const look = d ? LOOK[s.id] : LOOK.ask, dark = look.ink !== '#ffffff', words = s?.big || '', number = /\d/.test(words) && words.length <= 9;

  return (
    <div ref={box} className={`yw${still || held ? ' is-held' : ''}${quiet ? ' is-calm' : ''}${dark ? ' is-dark-ink' : ''}`} style={{ background: look.bg, color: look.ink, '--bg': look.bg }} role="dialog" aria-modal="true" aria-label="MyWeather Wrapped" tabIndex={-1}
      onKeyDown={keys} onPointerDown={down} onPointerUp={up} onPointerCancel={up}>
      {!d && !(place && busy) && <Ask note={note} busy={busy} onPlace={(p) => start(async () => p)} onLocate={() => start(locate)} />}
      {!d && place && busy && <div className="yw-slide is-ask"><div className="yw-art"><Rings id="ask" /></div><div className="yw-words" role="status"><p className="yw-kicker">MyWeather Wrapped</p><h2 className="yw-ask">{place.name}</h2><Loader2 className="yw-spin" /></div></div>}
      {d && (
        <div key={`${d.lat}|${i}`} className={`yw-slide is-${s.id}`}>
          <Art id={s.id} d={d} U={U} />
          {last ? <End d={d} pic={pic} onAgain={() => setI(0)} onOther={() => { setD(null); setNote(''); }} onClose={onClose} /> : (
            <div className="yw-words" aria-live="polite">
              <p className="yw-kicker">{s.kicker}</p>
              <h2 className={number ? 'yw-big' : 'yw-big is-name'} style={{ '--w': wide(s.id === 'open' ? words : said(words), number).toFixed(3) }} translate={s.id === 'open' ? 'no' : undefined}>{words}</h2>
              <p className="yw-text">{s.text}</p>
              {s.more && <p className="yw-sub">{s.more}</p>}
            </div>
          )}
        </div>
      )}
      <div className="yw-top">
        {d && <div className="yw-bars" aria-hidden="true">{slides.map((x, k) => <i key={x.id}><u key={k === i ? `on${i}` : 'off'} className={k < i || last ? 'is-full' : k === i ? 'is-on' : ''} style={k === i ? { animationDuration: `${SECONDS[x.id] || 7}s` } : undefined} onAnimationEnd={k === i && !quiet ? () => go(1) : undefined} /></i>)}</div>}
        <div className="yw-head">
          <img src="/icons/logo-320.webp" alt="MyWeatherUK" width="36" height="36" />
          {d && <span>{last ? '' : <b translate="no">{d.name}</b>}</span>}
          {d && !last && !quiet && <button type="button" onClick={() => setStill((x) => !x)} aria-label={still ? 'Play' : 'Pause'}>{still ? <Play /> : <Pause />}</button>}
          {d ? <button type="button" onClick={onClose} aria-label="Close"><X /></button> : <button type="button" className="yw-skip" onClick={onClose}>Not now</button>}
        </div>
      </div>
      {d && <div className="yw-arrows">{i > 0 ? <button type="button" onClick={() => go(-1)} aria-label="Back"><ArrowLeft /></button> : <span />}{!last && <button type="button" onClick={() => go(1)} aria-label="Next"><ArrowRight /></button>}</div>}
    </div>
  );
}
