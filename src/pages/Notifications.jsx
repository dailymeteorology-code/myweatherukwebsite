/* Notifications (4 Dec 2026): what MyWeatherUK sends to this person's computer and phone, and when.

     This device         turn notifications on or off here, send a test; their other devices
     Where               where I am (this device's location) or a place they choose
     Through the day     the forecast at times they choose: Morning, Afternoon, Evening, Overnight
     Rain, sleet, snow   starting soon, stopping soon, stopping then starting again, and how far ahead
     Lightning           strikes inside a circle they set, with a map of it
     Warnings            Met Office warnings that cover their spot, from the level they choose
     Warning sounds      (9 Dec 2026) whether a warning plays its own sound: they must say yes or no; each of
                         the three sounds can be heard here, and a made-up warning of each level sent as a test
     Quiet hours         rain and lightning alerts wait until morning
     Admin               (the admin only) any kind of test, to a device they pick

   The choices are kept with the account on the server (server/notify), which sends everything; this page only
   changes them. The look is the Settings page's. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bell, BellOff, MapPin, Navigation, Search, Sun, CloudRain, Zap, AlertTriangle, Moon, Clock, Loader2, Check,
  Smartphone, Monitor, Trash2, Send, ShieldAlert, Share, PlusSquare, Settings as SettingsIcon, Volume2, Play, Square,
} from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { useTheme } from '@/components/ThemeContext';
import { adTokens, ADMIN_FONT } from '@/components/admin/adminTheme';
import {
  api, enableHere, disableHere, currentEndpoint, pushSupported, permission, isIOS, isStandalone,
  reportsHere, setReportsHere, sendHere, playWarningSound, stopWarningSound,
} from '@/lib/notify';

const SLOT_INFO = {
  morning: ['Morning', 'The day ahead'],
  afternoon: ['Afternoon', 'The afternoon and evening'],
  evening: ['Evening', 'The evening and night'],
  overnight: ['Overnight', 'Overnight and tomorrow morning'],
};
const AHEAD = [[15, '15 min'], [30, '30 min'], [60, '1 hour']];
const LEVELS = [['yellow', 'Yellow and above'], ['amber', 'Amber and red'], ['red', 'Red only']];
const TESTS = [['hello', 'Hello'], ['daily', 'Forecast'], ['precip', 'Rain'], ['lightning', 'Lightning'], ['warning', 'Warning'],
  ['warning-yellow', 'Yellow'], ['warning-amber', 'Amber'], ['warning-red', 'Red']];
/* the three warning sounds: one alarm at three strengths */
const SOUNDS = [
  ['red', 'Red warning', 'The full alarm. An amber warning of snow, wind, rain or thunderstorms sounds the same.'],
  ['amber', 'Amber warning', 'A softer, shorter alarm, for every other amber warning.'],
  ['yellow', 'Yellow warning', 'One quiet tone.'],
];
const KIND_ICON = { daily: Sun, precip: CloudRain, lightning: Zap, warning: AlertTriangle, test: Bell };

const CSS = `
${adTokens('.nt-root', '.nt-root.is-light')}
.nt-root { position: relative; min-height: 100vh; min-height: 100dvh; background: var(--ad-bg); color: var(--ad-text); font-family: ${ADMIN_FONT};
  -webkit-font-smoothing: antialiased; overflow-x: clip; padding-bottom: calc(72px + env(safe-area-inset-bottom, 0px)); }
.nt-root *, .nt-root *::before, .nt-root *::after { box-sizing: border-box; }
.nt-root svg { display: inline-block; flex-shrink: 0; }
.nt-ambient { position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }
.nt-ambient i { position: absolute; display: block; border-radius: 50%; }
.nt-ambient i:nth-child(1) { width: 70vw; height: 70vw; top: -26vw; left: -18vw; background: radial-gradient(circle, var(--ad-orb-a), transparent 62%); }
.nt-ambient i:nth-child(2) { width: 60vw; height: 60vw; top: 18vh; right: -24vw; background: radial-gradient(circle, var(--ad-orb-b), transparent 62%); }
.nt-wrap { position: relative; z-index: 1; width: min(860px, 100%); margin: 0 auto; padding: clamp(14px, 3vw, 28px) clamp(12px, 2.6vw, 24px) 40px; display: flex; flex-direction: column; gap: 16px; }
.nt-glass { position: relative; background: var(--ad-surface); border: 1px solid var(--ad-border); border-radius: 24px;
  -webkit-backdrop-filter: blur(24px) saturate(180%); backdrop-filter: blur(24px) saturate(180%); box-shadow: var(--ad-shadow), inset 0 1px 0 var(--ad-highlight); }
.nt-hero { padding: clamp(20px, 3.4vw, 32px); overflow: hidden; }
.nt-hero::before { content: ''; position: absolute; inset: 0; pointer-events: none; border-radius: inherit;
  background: radial-gradient(110% 90% at 0% 0%, color-mix(in srgb, var(--ad-sky) 16%, transparent), transparent 55%), radial-gradient(90% 80% at 100% 0%, color-mix(in srgb, var(--ad-violet) 13%, transparent), transparent 60%); }
.nt-hero > * { position: relative; }
.nt-eyebrow { display: inline-flex; align-items: center; gap: 6px; margin: 0; font-size: 11px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; color: var(--ad-sky); }
.nt-eyebrow svg { width: 13px; height: 13px; }
.nt-hero h1 { margin: 10px 0 0; font-size: clamp(30px, 5vw, 44px); font-weight: 800; letter-spacing: -.035em; line-height: 1.04; }
.nt-hero p { margin: 10px 0 0; max-width: 640px; font-size: 15px; line-height: 1.6; color: var(--ad-text-mid); }
.nt-chip { display: inline-flex; align-items: center; gap: 7px; margin-top: 16px; padding: 7px 12px; border-radius: 99px; font-size: 12.5px; font-weight: 700;
  color: var(--k); background: color-mix(in srgb, var(--k) 12%, transparent); border: 1px solid color-mix(in srgb, var(--k) 32%, transparent); }
.nt-chip svg { width: 14px; height: 14px; }
.nt-sec { padding: clamp(18px, 2.8vw, 26px); }
.nt-sec.is-off > :not(.nt-head) { opacity: .45; pointer-events: none; }
.nt-head { display: flex; align-items: flex-start; gap: 13px; margin-bottom: 16px; }
.nt-head > span { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 13px; color: var(--k, var(--ad-sky)); background: color-mix(in srgb, var(--k, var(--ad-sky)) 14%, transparent); }
.nt-head > span svg { width: 20px; height: 20px; }
.nt-head h2 { margin: 0; font-size: 19px; font-weight: 800; letter-spacing: -.015em; }
.nt-head p { margin: 3px 0 0; font-size: 13.5px; line-height: 1.5; color: var(--ad-text-mid); }
.nt-row { display: flex; align-items: center; justify-content: space-between; gap: 14px; padding: 12px 0; border-top: 1px solid var(--ad-border); }
.nt-row:first-of-type { border-top: 0; padding-top: 0; }
.nt-row b { display: block; font-size: 14.5px; }
.nt-row small { display: block; margin-top: 2px; font-size: 13px; color: var(--ad-text-dim); overflow-wrap: anywhere; }
.nt-row .nt-right { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
.nt-switch { position: relative; width: 50px; height: 30px; flex-shrink: 0; border-radius: 99px; border: 0; cursor: pointer; background: var(--ad-border3); transition: background .2s; }
.nt-switch::after { content: ''; position: absolute; top: 3px; left: 3px; width: 24px; height: 24px; border-radius: 50%; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.3); transition: transform .2s; }
.nt-switch[aria-checked='true'] { background: linear-gradient(135deg, #0ea5e9, #6366f1); }
.nt-switch[aria-checked='true']::after { transform: translateX(20px); }
.nt-switch:disabled { opacity: .6; cursor: wait; }
.nt-seg { display: inline-flex; padding: 3px; gap: 2px; border-radius: 13px; background: var(--ad-surface3); border: 1px solid var(--ad-border); flex-wrap: wrap; }
.nt-seg button { font: inherit; font-size: 13px; font-weight: 700; padding: 7px 12px; border-radius: 10px; border: 0; cursor: pointer; color: var(--ad-text-mid); background: transparent; }
.nt-seg button:hover { color: var(--ad-text); }
.nt-seg button.on { color: #fff; background: linear-gradient(135deg, #0ea5e9, #6366f1); }
.nt-time { font: inherit; font-size: 14px; font-weight: 700; padding: 7px 10px; border-radius: 11px; color: var(--ad-text); background: var(--ad-surface3); border: 1px solid var(--ad-border2); color-scheme: inherit; }
.nt-root:not(.is-light) .nt-time { color-scheme: dark; }
.nt-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 10px 16px; border-radius: 13px; font: inherit; font-size: 13.5px; font-weight: 700; cursor: pointer;
  text-decoration: none; color: var(--ad-text); background: var(--ad-surface2); border: 1px solid var(--ad-border2); white-space: nowrap; }
.nt-btn:hover:not(:disabled) { border-color: var(--ad-border3); background: var(--ad-surface); }
.nt-btn:disabled { opacity: .55; cursor: default; }
.nt-btn svg { width: 16px; height: 16px; }
.nt-btn.is-primary { color: #fff; border-color: transparent; background: linear-gradient(135deg, #0ea5e9, #6366f1); }
.nt-btn.is-small { padding: 7px 11px; font-size: 12.5px; }
.nt-btns { display: flex; flex-wrap: wrap; gap: 8px; }
.nt-picks { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.nt-pick { display: flex; align-items: flex-start; gap: 10px; padding: 13px 14px; border-radius: 16px; font: inherit; text-align: left; cursor: pointer;
  color: var(--ad-text); background: var(--ad-surface3); border: 1px solid var(--ad-border); }
.nt-pick svg { width: 18px; height: 18px; margin-top: 1px; color: var(--ad-text-mid); }
.nt-pick b { display: block; font-size: 14.5px; }
.nt-pick small { display: block; margin-top: 2px; font-size: 12.5px; color: var(--ad-text-dim); }
.nt-pick.on { border-color: color-mix(in srgb, var(--ad-sky) 60%, transparent); background: color-mix(in srgb, var(--ad-sky) 11%, var(--ad-surface2)); box-shadow: 0 0 0 1px color-mix(in srgb, var(--ad-sky) 45%, transparent); }
.nt-pick.on svg { color: var(--ad-sky); }
.nt-search { position: relative; margin-top: 12px; }
.nt-search input { width: 100%; font: inherit; font-size: 15px; padding: 11px 14px 11px 38px; border-radius: 14px; color: var(--ad-text); background: var(--ad-surface3); border: 1px solid var(--ad-border2); outline: none; }
.nt-search input:focus { border-color: color-mix(in srgb, var(--ad-sky) 60%, transparent); }
.nt-search > svg { position: absolute; left: 12px; top: 12px; width: 17px; height: 17px; color: var(--ad-text-dim); }
.nt-results { margin-top: 6px; display: flex; flex-direction: column; border-radius: 14px; overflow: hidden; border: 1px solid var(--ad-border); }
.nt-results button { font: inherit; font-size: 14px; text-align: left; padding: 10px 14px; border: 0; border-top: 1px solid var(--ad-border); cursor: pointer; color: var(--ad-text); background: var(--ad-surface2); }
.nt-results button:first-child { border-top: 0; }
.nt-results button:hover { background: var(--ad-surface); }
.nt-results small { color: var(--ad-text-dim); margin-left: 6px; }
.nt-spot { display: flex; align-items: center; gap: 8px; margin-top: 12px; font-size: 13.5px; color: var(--ad-text-mid); }
.nt-spot svg { width: 15px; height: 15px; color: var(--ad-sky); }
.nt-spot b { color: var(--ad-text); }
.nt-checks { display: flex; flex-direction: column; gap: 2px; margin: 4px 0 6px; }
.nt-check { display: flex; align-items: center; gap: 10px; padding: 8px 0; font-size: 14px; cursor: pointer; }
.nt-check input { width: 18px; height: 18px; accent-color: #0ea5e9; }
.nt-range { width: 100%; accent-color: #0ea5e9; }
.nt-map { display: block; width: 100%; aspect-ratio: 2 / 1; margin-top: 12px; border-radius: 16px; border: 1px solid var(--ad-border); object-fit: cover; background: var(--ad-surface3); }
.nt-note { margin: 10px 0 0; font-size: 13px; line-height: 1.55; color: var(--ad-text-mid); }
.nt-steps { margin: 10px 0 0; padding: 12px 14px; border-radius: 14px; font-size: 13.5px; line-height: 1.6; color: var(--ad-text-mid); background: var(--ad-surface3); border: 1px dashed var(--ad-border2); }
.nt-steps b { color: var(--ad-text); }
.nt-steps svg { width: 14px; height: 14px; vertical-align: -2px; }
.nt-error { margin-top: 12px; padding: 10px 12px; border-radius: 12px; font-size: 13px; color: var(--ad-red); background: var(--ad-red-low); }
.nt-ok { margin-top: 12px; padding: 10px 12px; border-radius: 12px; font-size: 13px; color: var(--ad-green); background: color-mix(in srgb, var(--ad-green) 12%, transparent); }
.nt-saved { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; font-weight: 700; color: var(--ad-green); }
.nt-saved svg { width: 14px; height: 14px; }
.nt-hist { display: flex; flex-direction: column; }
.nt-hist > div { display: flex; gap: 11px; padding: 11px 0; border-top: 1px solid var(--ad-border); }
.nt-hist > div:first-child { border-top: 0; padding-top: 0; }
.nt-hist svg { width: 17px; height: 17px; margin-top: 2px; color: var(--ad-text-mid); }
.nt-hist b { display: block; font-size: 14px; }
.nt-hist p { margin: 2px 0 0; font-size: 13px; line-height: 1.5; color: var(--ad-text-mid); }
.nt-hist time { display: block; margin-top: 3px; font-size: 11.5px; color: var(--ad-text-dim); }
.nt-select { font: inherit; font-size: 14px; padding: 9px 12px; border-radius: 12px; color: var(--ad-text); background: var(--ad-surface3); border: 1px solid var(--ad-border2); max-width: 100%; }
.nt-admin { border-color: color-mix(in srgb, var(--ad-violet) 40%, transparent); }
.nt-sound { display: flex; align-items: center; gap: 12px; padding: 12px 0; border-top: 1px solid var(--ad-border); }
.nt-sound img { width: 44px; height: 44px; border-radius: 12px; flex-shrink: 0; }
.nt-sound > div:nth-child(2) { flex: 1; min-width: 0; }
.nt-sound b { display: block; font-size: 14.5px; }
.nt-sound small { display: block; margin-top: 2px; font-size: 13px; line-height: 1.45; color: var(--ad-text-dim); }
.nt-sound .nt-btns { flex-shrink: 0; flex-wrap: nowrap; }
.nt-ask { display: flex; align-items: center; gap: 8px; margin: 0 0 12px; padding: 10px 12px; border-radius: 12px; font-size: 13.5px; font-weight: 700; color: var(--ad-amber); background: color-mix(in srgb, var(--ad-amber) 12%, transparent); }
.nt-ask svg { width: 16px; height: 16px; }
@media (max-width: 600px) { .nt-sound { flex-wrap: wrap; } .nt-sound .nt-btns { width: 100%; padding-left: 56px; } }
@media (max-width: 600px) { .nt-picks { grid-template-columns: minmax(0, 1fr); } .nt-row.wrap { flex-direction: column; align-items: flex-start; } }
@media (prefers-reduced-motion: reduce) { .nt-root * { transition: none !important; } }
`;

function Section({ icon: Icon, title, desc, k, off = false, className = '', aside = null, children }) {
  return (
    <section className={`nt-glass nt-sec ${off ? 'is-off ' : ''}${className}`} style={k ? { '--k': k } : undefined}>
      <div className="nt-head">
        <span><Icon /></span>
        <div style={{ flex: 1 }}><h2>{title}</h2>{desc && <p>{desc}</p>}</div>
        {aside}
      </div>
      {children}
    </section>
  );
}
const Switch = ({ on, label, onChange, disabled }) => (
  <button type="button" role="switch" aria-checked={!!on} aria-label={label} className="nt-switch" disabled={disabled} onClick={() => onChange(!on)} />
);
const ago = (t) => new Date(t).toLocaleString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/* ── this device: on, off, test ── */
function ThisDevice({ me, setMe, endpoint, setEndpoint }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const on = !!endpoint && me.devices.some((d) => d.endpoint === endpoint);
  const ios = isIOS(), standalone = isStandalone();
  const blocked = permission() === 'denied';

  const toggle = async (want) => {
    setBusy(true); setMsg(null);
    try {
      const v = want ? await enableHere() : await disableHere();
      setMe(v);
      setEndpoint(await currentEndpoint());
      if (want) setMsg({ ok: 'Notifications are on for this device.' });
    } catch (e) { setMsg({ error: e.message }); }
    setBusy(false);
  };
  const test = async () => {
    setBusy(true); setMsg(null);
    try {
      const v = await api('POST', 'test', { kind: 'hello' });
      setMe(v);
      setMsg(v.sent ? { ok: 'Sent. It should arrive in a few seconds.' } : { error: 'It could not be delivered. Turn notifications off and on again here.' });
    } catch (e) { setMsg({ error: e.message }); }
    setBusy(false);
  };
  const remove = async (id) => {
    try { setMe(await api('DELETE', `devices/${id}`)); setEndpoint(await currentEndpoint()); } catch (e) { setMsg({ error: e.message }); }
  };

  return (
    <Section icon={on ? Bell : BellOff} title="This device" desc="Notifications come to each computer or phone you turn them on for.">
      <div className="nt-row">
        <div><b>Notifications on this device</b><small>{on ? 'On.' : blocked ? 'Blocked in this browser\'s settings.' : 'Off.'}</small></div>
        <div className="nt-right">
          {busy && <Loader2 className="animate-spin" style={{ width: 18, height: 18 }} />}
          <Switch on={on} label="Notifications on this device" onChange={toggle} disabled={busy || (!pushSupported() && !on)} />
        </div>
      </div>
      {ios && !standalone && (
        <div className="nt-steps">
          <b>On an iPhone or iPad</b>, notifications only work from the Home Screen:
          tap <Share /> <b>Share</b> in Safari, then <PlusSquare /> <b>Add to Home Screen</b>, open MyWeatherUK from there, and come back to this page.
        </div>
      )}
      {!ios && !pushSupported() && <p className="nt-note">This browser cannot show notifications from websites. Try Chrome, Edge, Firefox or Safari.</p>}
      {on && <div className="nt-btns" style={{ marginTop: 6 }}><button type="button" className="nt-btn" onClick={test} disabled={busy}><Send />Send a test</button></div>}
      {me.devices.length > 0 && (
        <div style={{ marginTop: 14 }}>
          {me.devices.map((d) => (
            <div key={d.id} className="nt-row">
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                {d.kind === 'app' || /iPhone|iPad|Android/.test(d.name) ? <Smartphone style={{ width: 18, height: 18, marginTop: 2 }} /> : <Monitor style={{ width: 18, height: 18, marginTop: 2 }} />}
                <div><b>{d.name || 'A device'}{d.endpoint && d.endpoint === endpoint ? ' (this one)' : ''}</b><small>Added {ago(d.added)}{d.last ? ` · last sent ${ago(d.last)}` : ''}</small></div>
              </div>
              <button type="button" className="nt-btn is-small" onClick={() => remove(d.id)}><Trash2 />Remove</button>
            </div>
          ))}
        </div>
      )}
      {msg?.error && <div className="nt-error" role="alert">{msg.error}</div>}
      {msg?.ok && <div className="nt-ok" role="status">{msg.ok}</div>}
    </Section>
  );
}

/* ── where: here, or a place ── */
function Where({ prefs, change, setMe }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);       // "a place" picked, none searched for yet
  const here = prefs.place.mode === 'here' && !choosing;

  useEffect(() => {
    if (here || q.trim().length < 2) { setResults([]); return undefined; }
    const t = setTimeout(() => {
      fetch(`/api/location/search?q=${encodeURIComponent(q.trim())}`).then((r) => r.json()).then((j) => setResults((j.results || []).filter((p) => ['GB', 'IE', 'IM', 'JE', 'GG'].includes(p.cc) || !p.cc).slice(0, 6))).catch(() => setResults([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, here]);

  const useHere = async () => {
    setErr(null); setBusy(true); setChoosing(false);
    try {
      await change({ place: { mode: 'here' } }, true);
      setReportsHere(true);
      const r = await sendHere(true);
      if (r.outside) setErr('This device is outside the UK and Ireland just now, so notifications stay with the last place it was in them.');
      setMe((m) => ({ ...m, prefs: { ...m.prefs, place: r.place } }));
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const pick = (p) => {
    setReportsHere(false);
    setQ(''); setResults([]); setChoosing(false);
    change({ place: { mode: 'place', lat: p.lat, lon: p.lon, name: p.name } }, true);
  };

  return (
    <Section icon={MapPin} title="Where" desc="Your forecasts, rain alerts, lightning circle and warnings are all for this spot.">
      <div className="nt-picks" role="radiogroup" aria-label="Where">
        <button type="button" role="radio" aria-checked={here} className={`nt-pick${here ? ' on' : ''}`} onClick={useHere} disabled={busy}>
          <Navigation /><span><b>Where I am</b><small>Where this device is, each time you open MyWeatherUK on it</small></span>
        </button>
        <button type="button" role="radio" aria-checked={!here} className={`nt-pick${!here ? ' on' : ''}`} onClick={() => {
          if (!here) return;
          setReportsHere(false);
          if (Number.isFinite(prefs.place.lat)) change({ place: { mode: 'place', lat: prefs.place.lat, lon: prefs.place.lon, name: prefs.place.name } }, true);
          else setChoosing(true);
        }}>
          <MapPin /><span><b>A place I choose</b><small>Home, work, anywhere in the UK or Ireland</small></span>
        </button>
      </div>
      {!here && (
        <div className="nt-search">
          <Search />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search for a town, city or postcode" aria-label="Search for a place" />
          {results.length > 0 && (
            <div className="nt-results">
              {results.map((p) => <button key={`${p.name}${p.lat}${p.lon}`} type="button" onClick={() => pick(p)}>{p.name}{p.region && <small>{p.region}</small>}</button>)}
            </div>
          )}
        </div>
      )}
      <div className="nt-spot">
        {busy ? <Loader2 className="animate-spin" /> : <MapPin />}
        {Number.isFinite(prefs.place.lat)
          ? <span>Notifications are for <b>{prefs.place.name || 'your spot'}</b>{here && prefs.place.at ? ` (as of ${ago(prefs.place.at)})` : ''}.</span>
          : <span>{here ? 'Tap “Where I am” to share this device\'s location.' : 'Search for a place.'}</span>}
      </div>
      {err && <div className="nt-error" role="alert">{err}</div>}
      <p className="nt-note">Your spot is kept to about a kilometre, and only used for your notifications.</p>
    </Section>
  );
}

/* ── the warning sounds: yes or no, hear each one, send a test of each ── */
function WarningSounds({ me, setMe, prefs, change }) {
  const [playing, setPlaying] = useState(null);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const choice = prefs.sound?.on ?? null;
  useEffect(() => () => stopWarningSound(), []);
  const hear = (name) => {
    setMsg(null);
    if (playing === name) { stopWarningSound(); setPlaying(null); return; }
    setPlaying(name);
    playWarningSound(name).catch((e) => setMsg({ error: e.message })).finally(() => setPlaying((p) => (p === name ? null : p)));
  };
  const test = async (name) => {
    setBusy(name); setMsg(null);
    try {
      const v = await api('POST', 'test', { kind: `warning-${name}` });
      setMe(v);
      setMsg(v.sent ? { ok: choice === true ? 'Sent. It should arrive in a few seconds, with its sound.' : 'Sent. It should arrive in a few seconds, with your device\'s usual sound, as warning sounds are not turned on.' }
        : { error: 'It could not be delivered. Turn notifications off and on again for this device.' });
    } catch (e) { setMsg({ error: e.message }); }
    setBusy(null);
  };
  return (
    <Section icon={Volume2} title="Warning sounds" desc="Each warning level has its own sound, so you know how serious it is without looking." k="#ef4444">
      {choice == null && <p className="nt-ask" role="status"><AlertTriangle />Choose whether warnings play their sound.</p>}
      <div className="nt-row wrap">
        <div><b>Play a sound with each warning</b><small>{choice === true ? 'Yes: each warning plays its own sound.' : choice === false ? 'No: warnings arrive with your device\'s usual notification sound.' : 'Not chosen yet.'}</small></div>
        <div className="nt-seg" role="radiogroup" aria-label="Play a sound with each warning">
          <button type="button" role="radio" aria-checked={choice === true} className={choice === true ? 'on' : ''} onClick={() => change({ sound: { on: true } }, true)}>Yes, play them</button>
          <button type="button" role="radio" aria-checked={choice === false} className={choice === false ? 'on' : ''} onClick={() => change({ sound: { on: false } }, true)}>No sounds</button>
        </div>
      </div>
      {SOUNDS.map(([name, label, say]) => (
        <div key={name} className="nt-sound" role="group" aria-label={label}>
          <img src={`/notify/warn-${name}.png`} alt="" />
          <div><b>{label}</b><small>{say}</small></div>
          <div className="nt-btns">
            <button type="button" className="nt-btn is-small" onClick={() => hear(name)}>
              {playing === name ? <Square /> : <Play />}{playing === name ? 'Stop' : 'Hear it'}
            </button>
            <button type="button" className="nt-btn is-small" onClick={() => test(name)} disabled={!!busy || me.devices.length === 0}>
              {busy === name ? <Loader2 className="animate-spin" /> : <Send />}Send a test
            </button>
          </div>
        </div>
      ))}
      {msg?.error && <div className="nt-error" role="alert">{msg.error}</div>}
      {msg?.ok && <div className="nt-ok" role="status">{msg.ok}</div>}
      <p className="nt-note">A warning shows a yellow, amber or red warning sign in place of the MyWeatherUK logo. Rain and lightning alerts show their own symbols.</p>
      <p className="nt-note">On the website, the sound plays while MyWeatherUK is open on the device. With it closed, the notification still arrives, with your device's usual sound. A website is not allowed to sound through silent mode or Do Not Disturb.</p>
    </Section>
  );
}

/* ── the admin's test bench ── */
function AdminTest({ me, setMe }) {
  const [device, setDevice] = useState('');
  const [kind, setKind] = useState('hello');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    if (!me.devices.some((d) => d.id === device)) {
      const phone = me.devices.find((d) => d.kind === 'app' || /iPhone|iPad|Android/.test(d.name));
      setDevice((phone || me.devices[0])?.id || '');
    }
  }, [me.devices, device]);
  const send = async () => {
    setBusy(true); setMsg(null);
    try {
      const v = await api('POST', 'test', { kind, device });
      setMe(v);
      setMsg(v.sent ? { ok: 'Sent. It should arrive in a few seconds.' } : { error: 'It could not be delivered to that device. Turn notifications off and on again on it.' });
    } catch (e) { setMsg({ error: e.message }); }
    setBusy(false);
  };
  return (
    <Section icon={ShieldAlert} title="Admin: send a test" desc="Any kind of notification, now, to one of your devices. Rain uses the live radar when it has something to say, and Warning a live warning when there is one." k="var(--ad-violet)" className="nt-admin">
      {me.devices.length === 0 ? (
        <p className="nt-note">Turn notifications on on your phone first (open this page on it, signed in as the admin). It then shows here.</p>
      ) : (
        <>
          <div className="nt-row wrap">
            <div><b>Send to</b></div>
            <select className="nt-select" value={device} onChange={(e) => setDevice(e.target.value)} aria-label="Device">
              {me.devices.map((d) => <option key={d.id} value={d.id}>{d.name || 'A device'}</option>)}
            </select>
          </div>
          <div className="nt-row wrap">
            <div><b>What</b></div>
            <div className="nt-seg" role="radiogroup" aria-label="Kind of test">
              {TESTS.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={kind === id} className={kind === id ? 'on' : ''} onClick={() => setKind(id)}>{label}</button>)}
            </div>
          </div>
          <div className="nt-btns" style={{ marginTop: 8 }}>
            <button type="button" className="nt-btn is-primary" onClick={send} disabled={busy || !device}>{busy ? <Loader2 className="animate-spin" /> : <Send />}Send now</button>
          </div>
        </>
      )}
      {msg?.error && <div className="nt-error" role="alert">{msg.error}</div>}
      {msg?.ok && <div className="nt-ok" role="status">{msg.ok}</div>}
    </Section>
  );
}

export default function Notifications() {
  const { isDark } = useTheme();
  const { user } = useAuth();
  const [me, setMe] = useState(null);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);
  const [endpoint, setEndpoint] = useState(null);
  const [mapKm, setMapKm] = useState(null);
  const pending = useRef(null), timer = useRef(null), savedTimer = useRef(null);

  useEffect(() => { document.title = 'Notifications · MyWeatherUK'; }, []);
  useEffect(() => {
    api('GET', 'me').then(setMe).catch((e) => setError(e.message));
    currentEndpoint().then(setEndpoint);
  }, []);
  /* "where I am": refresh it while the page is open */
  useEffect(() => {
    if (me?.prefs.place.mode === 'here' && reportsHere()) sendHere(false).then((r) => setMe((m) => ({ ...m, prefs: { ...m.prefs, place: r.place } }))).catch(() => {});
  }, [me?.prefs.place.mode]);  // eslint-disable-line react-hooks/exhaustive-deps

  /* a change shows at once and is saved a moment later (several quick changes go as one) */
  const change = useCallback((patch, now = false) => {
    setMe((m) => ({ ...m, prefs: { ...m.prefs, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, Array.isArray(v) ? v : { ...m.prefs[k], ...v }])) } }));
    pending.current = { ...(pending.current || {}), ...patch };
    clearTimeout(timer.current);
    return new Promise((ok, no) => {
      timer.current = setTimeout(async () => {
        const body = pending.current; pending.current = null;
        try {
          const v = await api('PUT', 'prefs', body);
          setMe((m) => ({ ...v, prefs: pending.current ? m.prefs : v.prefs }));
          setSaved(true); clearTimeout(savedTimer.current); savedTimer.current = setTimeout(() => setSaved(false), 1600);
          setError(null); ok(v);
        } catch (e) { setError(e.message); no(e); }
      }, now ? 0 : 600);
    });
  }, []);

  useEffect(() => { if (me && mapKm == null) setMapKm(me.prefs.lightning.km); }, [me, mapKm]);
  useEffect(() => {
    if (!me) return undefined;
    const t = setTimeout(() => setMapKm(me.prefs.lightning.km), 400);
    return () => clearTimeout(t);
  }, [me?.prefs.lightning.km]);  // eslint-disable-line react-hooks/exhaustive-deps

  const savedChip = saved ? <span className="nt-saved"><Check />Saved</span> : null;

  if (!me) {
    return (
      <div className={`nt-root${isDark ? '' : ' is-light'}`}>
        <style>{CSS}</style>
        <main className="nt-wrap">
          <div className="nt-glass nt-sec">{error ? <div className="nt-error" role="alert">{error}</div> : <Loader2 className="animate-spin" aria-label="Loading" />}</div>
        </main>
      </div>
    );
  }
  const { prefs } = me;
  const anyDevice = me.devices.length > 0;
  const spot = Number.isFinite(prefs.place.lat);
  const setSlot = (id, patch) => change({ daily: prefs.daily.map((s) => (s.id === id ? { ...s, ...patch } : s)) });

  return (
    <div className={`nt-root${isDark ? '' : ' is-light'}`}>
      <style>{CSS}</style>
      <div className="nt-ambient" aria-hidden="true"><i /><i /></div>
      <main className="nt-wrap">
        <header className="nt-glass nt-hero">
          <p className="nt-eyebrow"><Bell />MyWeatherUK</p>
          <h1>Notifications</h1>
          <p>Your forecast at the times you choose, and a heads-up when rain is about to start or stop, lightning is nearby, or a Met Office warning covers you.</p>
          <span className="nt-chip" style={{ '--k': anyDevice && spot ? 'var(--ad-green)' : 'var(--ad-amber)' }} role="status">
            {anyDevice && spot ? <Check /> : <AlertTriangle />}
            {!anyDevice ? 'Turn notifications on for a device to start.' : !spot ? 'Choose where your notifications are for.' : `On for ${me.devices.length} device${me.devices.length === 1 ? '' : 's'}, for ${prefs.place.name || 'your spot'}.`}
          </span>
        </header>

        <ThisDevice me={me} setMe={setMe} endpoint={endpoint} setEndpoint={setEndpoint} />
        <Where prefs={prefs} change={change} setMe={setMe} />

        <Section icon={Clock} title="Through the day" desc="The forecast for the hours ahead, at the times you choose (UK time)." aside={savedChip}>
          {prefs.daily.map((s) => (
            <div key={s.id} className="nt-row">
              <div><b>{SLOT_INFO[s.id][0]}</b><small>{SLOT_INFO[s.id][1]}</small></div>
              <div className="nt-right">
                <input type="time" className="nt-time" value={s.time} step={300} disabled={!s.on} aria-label={`${SLOT_INFO[s.id][0]} time`}
                  onChange={(e) => { if (/^\d\d:\d\d$/.test(e.target.value)) setSlot(s.id, { time: e.target.value }); }} />
                <Switch on={s.on} label={SLOT_INFO[s.id][0]} onChange={(on) => setSlot(s.id, { on })} />
              </div>
            </div>
          ))}
        </Section>

        <Section icon={CloudRain} title="Rain, sleet and snow" desc="From the live radar, for your spot." k="#0ea5e9"
          aside={<Switch on={prefs.precip.on} label="Rain, sleet and snow alerts" onChange={(on) => change({ precip: { on } })} />}>
          <div className={prefs.precip.on ? '' : 'nt-dim'} style={prefs.precip.on ? undefined : { opacity: 0.45, pointerEvents: 'none' }}>
            <div className="nt-checks">
              {[['start', 'When it is about to start'], ['stop', 'When it is about to stop'], ['restart', 'When it will stop, then start again']].map(([k, label]) => (
                <label key={k} className="nt-check"><input type="checkbox" checked={prefs.precip[k]} onChange={(e) => change({ precip: { [k]: e.target.checked } })} />{label}</label>
              ))}
            </div>
            <div className="nt-row wrap">
              <div><b>How much warning</b><small>Up to how far ahead to tell you</small></div>
              <div className="nt-seg" role="radiogroup" aria-label="How far ahead">
                {AHEAD.map(([v, label]) => <button key={v} type="button" role="radio" aria-checked={prefs.precip.ahead === v} className={prefs.precip.ahead === v ? 'on' : ''} onClick={() => change({ precip: { ahead: v } })}>{label}</button>)}
              </div>
            </div>
          </div>
        </Section>

        <Section icon={Zap} title="Lightning nearby" desc="When lightning strikes inside your circle. Each alert has a little map of it." k="#f59e0b"
          aside={<Switch on={prefs.lightning.on} label="Lightning alerts" onChange={(on) => change({ lightning: { on } })} />}>
          <div style={prefs.lightning.on ? undefined : { opacity: 0.45, pointerEvents: 'none' }}>
            <div className="nt-row wrap" style={{ alignItems: 'center' }}>
              <div style={{ flex: 1, width: '100%' }}>
                <b>Within {prefs.lightning.km} km</b>
                <input className="nt-range" type="range" min={5} max={100} step={5} value={prefs.lightning.km} aria-label="Lightning circle in kilometres"
                  onChange={(e) => change({ lightning: { km: Number(e.target.value) } })} />
              </div>
            </div>
            {spot && mapKm
              ? <img className="nt-map" alt={`Map of the ${mapKm} km circle around ${prefs.place.name || 'your spot'}, with lightning of the last 15 minutes`}
                src={`/api/notify/map.png?lat=${prefs.place.lat}&lon=${prefs.place.lon}&km=${mapKm}`} />
              : <p className="nt-note">Choose where your notifications are for to see your circle.</p>}
            <p className="nt-note">Yellow dots are strikes of the last 5 minutes, orange 5 to 10, red 10 to 15. You hear again after 30 minutes if it carries on, or sooner if it comes much closer.</p>
          </div>
        </Section>

        <Section icon={AlertTriangle} title="Met Office warnings" desc="When a warning is issued or updated for an area that includes your spot." k="#eab308"
          aside={<Switch on={prefs.warnings.on} label="Warning alerts" onChange={(on) => change({ warnings: { on } })} />}>
          <div style={prefs.warnings.on ? undefined : { opacity: 0.45, pointerEvents: 'none' }}>
            <div className="nt-seg" role="radiogroup" aria-label="Which warnings">
              {LEVELS.map(([v, label]) => <button key={v} type="button" role="radio" aria-checked={prefs.warnings.level === v} className={prefs.warnings.level === v ? 'on' : ''} onClick={() => change({ warnings: { level: v } })}>{label}</button>)}
            </div>
          </div>
        </Section>

        <WarningSounds me={me} setMe={setMe} prefs={prefs} change={change} />

        <Section icon={Moon} title="Quiet hours" desc="Rain and lightning alerts wait. Warnings and the forecasts you chose still come." k="var(--ad-violet)"
          aside={<Switch on={prefs.quiet.on} label="Quiet hours" onChange={(on) => change({ quiet: { on } })} />}>
          <div className="nt-row" style={prefs.quiet.on ? undefined : { opacity: 0.45, pointerEvents: 'none' }}>
            <div><b>From</b></div>
            <div className="nt-right">
              <input type="time" className="nt-time" value={prefs.quiet.from} step={300} aria-label="Quiet from" onChange={(e) => { if (/^\d\d:\d\d$/.test(e.target.value)) change({ quiet: { from: e.target.value } }); }} />
              <b>to</b>
              <input type="time" className="nt-time" value={prefs.quiet.to} step={300} aria-label="Quiet until" onChange={(e) => { if (/^\d\d:\d\d$/.test(e.target.value)) change({ quiet: { to: e.target.value } }); }} />
            </div>
          </div>
        </Section>

        {user?.role === 'admin' && <AdminTest me={me} setMe={setMe} />}

        <Section icon={Bell} title="Recent notifications" desc="The last ones sent to you.">
          {me.history.length ? (
            <div className="nt-hist">
              {me.history.map((h) => {
                const I = KIND_ICON[h.kind] || Bell;
                return <div key={`${h.t}${h.title}`}><I /><div><b>{h.title}</b><p>{h.body}</p><time>{ago(h.t)}</time></div></div>;
              })}
            </div>
          ) : <p className="nt-note" style={{ margin: 0 }}>None yet.</p>}
        </Section>

        {error && <div className="nt-error" role="alert">{error}</div>}
        <p className="nt-note" style={{ textAlign: 'center' }}><Link to="/Settings" style={{ color: 'inherit' }}><SettingsIcon style={{ width: 13, height: 13, verticalAlign: -2 }} /> Settings</Link></p>
      </main>
    </div>
  );
}
