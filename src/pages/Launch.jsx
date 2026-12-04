/* The launch screen (4 Dec 2026): what everyone but the admin sees until the site opens (server/launch).

     a countdown to the launch, by the server's clock
     the energy core (components/launch/core.js), which charges up as the next teaser nears
     a new teaser every three hours: the core pulls in, bursts, and the teaser comes out of the flash;
       the ones already out are tiles below it and drift past, blurred, behind everything
     music and sound effects (components/launch/sound.js), on unless the person turns them off
     at zero: one last burst, and the site opens

   The teasers come from the server only when their time has come, so there is nothing to read ahead here.
   The admin can see this page at /Launch: "See a reveal" and "See them all" show it as it will be. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Sparkles, Server, MapPin, Radar, AlertTriangle, Zap, Layers, Wind, Languages, CalendarRange, History, Palette,
  Target, Cpu, Orbit, Snowflake, CloudLightning, BellRing, KeyRound, Lock, X, Volume2, VolumeX,
} from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/lib/AuthContext';
import { createCore } from '@/components/launch/core';
import { createSound, soundWanted } from '@/components/launch/sound';

const ICONS = {
  sparkles: Sparkles, server: Server, 'map-pin': MapPin, radar: Radar, 'alert-triangle': AlertTriangle, zap: Zap, layers: Layers, wind: Wind,
  languages: Languages, 'calendar-range': CalendarRange, history: History, palette: Palette, target: Target, cpu: Cpu, orbit: Orbit,
  snowflake: Snowflake, 'cloud-lightning': CloudLightning, 'bell-ring': BellRing, 'key-round': KeyRound,
};
const SEEN_KEY = 'mwuk_launch_seen';
const TZ = 'Europe/London';
const two = (n) => String(Math.max(0, n)).padStart(2, '0');
const when = (ms) => new Date(ms).toLocaleString('en-GB', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit' });
const launchDay = (ms) => {
  const d = new Date(ms);
  const day = d.toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
  const time = d.toLocaleTimeString('en-GB', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).replace(':00', '');
  return `${day} · ${time}`;
};

export async function fetchLaunch(as = null) {
  const token = base44.auth.getToken?.();
  const r = await fetch(`/api/launch${as != null ? `?as=${Math.round(as)}` : ''}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: 'no-store' });
  if (!r.ok) throw new Error(`launch ${r.status}`);
  return r.json();
}

const CSS = `
.ln-root { position: fixed; inset: 0; z-index: 5000; overflow-x: hidden; overflow-y: auto; color: #e8f1ff; background: #02040b;
  font-family: Poppins, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; -webkit-font-smoothing: antialiased; }
.ln-root *, .ln-root *::before, .ln-root *::after { box-sizing: border-box; }
.ln-bg, .ln-bg i, .ln-veil, .ln-canvas { position: fixed; inset: 0; pointer-events: none; }
.ln-bg i { display: block; background-size: cover; background-position: center; filter: blur(9px) saturate(1.3) brightness(.66); transform: scale(1.14); opacity: 0;
  transition: opacity 2.4s ease; animation: ln-drift 26s ease-in-out infinite alternate; }
.ln-bg i.on { opacity: .85; }
@keyframes ln-drift { from { transform: scale(1.14) translate3d(-1.5%, -1%, 0); } to { transform: scale(1.2) translate3d(1.5%, 1%, 0); } }
.ln-veil { background: radial-gradient(130% 95% at 50% 30%, rgba(4,10,26,.3), rgba(2,4,11,.66) 60%, rgba(2,4,11,.93) 100%),
  radial-gradient(60% 45% at 50% 30%, rgba(14,165,233,.14), transparent 70%); }
.ln-canvas { width: 100%; height: 100%; }
.ln-flash { position: fixed; inset: 0; pointer-events: none; background: radial-gradient(circle at 50% var(--fy, 30%), #fff, #bfe9ff 38%, rgba(125,211,252,.0) 78%); opacity: 0; }
.ln-flash.go { animation: ln-flash 1.5s ease-out forwards; }
@keyframes ln-flash { 0% { opacity: 0; } 6% { opacity: 1; } 100% { opacity: 0; } }
.ln-wrap { position: relative; z-index: 2; min-height: 100%; width: min(1180px, 100%); margin: 0 auto; padding: 18px clamp(14px, 3vw, 28px) 40px; display: flex; flex-direction: column; align-items: center; }
.ln-top { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.ln-sound { display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 14px 0 11px; border-radius: 99px; font: inherit; font-size: 13px; font-weight: 600; color: #dbeafe; cursor: pointer;
  background: rgba(8,16,36,.6); border: 1px solid rgba(125,211,252,.3); -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px); transition: border-color .2s ease, color .2s ease; }
.ln-sound:hover, .ln-sound:focus-visible { border-color: rgba(255,255,255,.7); color: #fff; outline: none; }
.ln-sound svg { width: 18px; height: 18px; flex-shrink: 0; }
.ln-sound.is-off { color: rgba(186,230,253,.6); }
.ln-sound.is-wait { border-color: rgba(125,211,252,.75); color: #fff; animation: ln-glow 1.8s ease-in-out infinite; }
.ln-brand { display: flex; align-items: center; gap: 10px; font-family: 'Baloo 2', Poppins, sans-serif; font-weight: 800; font-size: 20px; letter-spacing: -.01em; color: #fff; }
.ln-brand img { width: 34px; height: 34px; border-radius: 9px; }
.ln-stage { width: 100%; height: clamp(250px, 40vh, 430px); flex-shrink: 0; }
.ln-eyebrow { margin: 0; font-size: clamp(11px, 1.5vw, 13px); font-weight: 700; letter-spacing: .34em; text-transform: uppercase; color: #7dd3fc; text-align: center; text-shadow: 0 0 22px rgba(56,189,248,.7); }
.ln-title { margin: 8px 0 0; font-size: clamp(26px, 5vw, 50px); font-weight: 800; letter-spacing: -.03em; line-height: 1.05; text-align: center;
  background: linear-gradient(180deg, #fff 30%, #a5d8ff); -webkit-background-clip: text; background-clip: text; color: transparent; }
.ln-date { margin: 8px 0 0; font-size: clamp(13px, 1.8vw, 16px); font-weight: 600; color: rgba(226,238,255,.72); text-align: center; }
.ln-count { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: clamp(8px, 1.6vw, 16px); width: min(660px, 100%); margin-top: 22px; }
.ln-unit { position: relative; padding: clamp(12px, 2.2vw, 20px) 6px clamp(10px, 1.8vw, 16px); border-radius: clamp(16px, 2.4vw, 24px); text-align: center; overflow: hidden;
  background: linear-gradient(180deg, rgba(125,211,252,.13), rgba(99,102,241,.07)); border: 1px solid rgba(125,211,252,.28);
  box-shadow: 0 0 44px -14px rgba(56,189,248,.65), inset 0 1px 0 rgba(255,255,255,.14); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); }
.ln-unit b { display: block; font-size: clamp(34px, 8.6vw, 76px); font-weight: 800; line-height: 1; letter-spacing: -.03em; font-variant-numeric: tabular-nums; color: #fff; text-shadow: 0 0 26px rgba(125,211,252,.75); }
.ln-unit small { display: block; margin-top: 6px; font-size: clamp(9px, 1.3vw, 11.5px); font-weight: 700; letter-spacing: .22em; text-transform: uppercase; color: rgba(186,230,253,.8); }
.ln-next { display: inline-flex; align-items: center; gap: 10px; margin-top: 18px; padding: 9px 16px; border-radius: 99px; font-size: 13.5px; font-weight: 600; color: #dbeafe;
  background: rgba(8,16,36,.6); border: 1px solid rgba(125,211,252,.3); -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px); }
.ln-next i { width: 8px; height: 8px; border-radius: 50%; background: #38bdf8; box-shadow: 0 0 0 0 rgba(56,189,248,.7); animation: ln-ping 1.6s ease-out infinite; }
.ln-next.hot { border-color: rgba(255,255,255,.7); color: #fff; }
.ln-next.hot i { animation-duration: .5s; background: #fff; }
.ln-next b { font-variant-numeric: tabular-nums; color: #fff; }
@keyframes ln-ping { to { box-shadow: 0 0 0 12px rgba(56,189,248,0); } }
.ln-sec { width: 100%; margin-top: 34px; }
.ln-sec h2 { display: flex; align-items: center; gap: 12px; margin: 0 0 14px; font-size: 12px; font-weight: 700; letter-spacing: .26em; text-transform: uppercase; color: rgba(186,230,253,.85); }
.ln-sec h2::before, .ln-sec h2::after { content: ''; flex: 1; height: 1px; background: linear-gradient(90deg, transparent, rgba(125,211,252,.35)); }
.ln-sec h2::after { transform: scaleX(-1); }
.ln-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 12px; }
.ln-tile { position: relative; aspect-ratio: 16 / 11; border-radius: 18px; overflow: hidden; padding: 0; font: inherit; text-align: left; color: #fff; cursor: pointer;
  background: linear-gradient(140deg, rgba(14,165,233,.3), rgba(79,70,229,.3)); border: 1px solid rgba(125,211,252,.34); box-shadow: 0 14px 34px -18px rgba(14,165,233,.9);
  transition: transform .25s ease, border-color .25s ease, box-shadow .25s ease; }
.ln-tile:hover, .ln-tile:focus-visible { transform: translateY(-3px) scale(1.02); border-color: rgba(255,255,255,.7); box-shadow: 0 18px 44px -16px rgba(56,189,248,1); outline: none; }
.ln-tile img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: top center; opacity: .78; }
.ln-tile::after { content: ''; position: absolute; inset: 0; background: linear-gradient(180deg, rgba(2,6,18,.05) 20%, rgba(2,6,18,.9)); }
.ln-tile > span { position: absolute; z-index: 1; }
.ln-tile .n { top: 9px; left: 11px; font-size: 11px; font-weight: 700; letter-spacing: .14em; color: rgba(224,242,254,.9); }
.ln-tile .ic { top: 50%; left: 50%; transform: translate(-50%, -64%); color: rgba(224,242,254,.95); filter: drop-shadow(0 0 14px rgba(125,211,252,.95)); }
.ln-tile .ic svg { width: 40px; height: 40px; }
.ln-tile .t { left: 12px; right: 12px; bottom: 10px; font-size: 13.5px; font-weight: 700; line-height: 1.25; }
.ln-tile .new { top: 8px; right: 9px; padding: 3px 8px; border-radius: 99px; font-size: 10px; font-weight: 800; letter-spacing: .12em; color: #02122b; background: #7dd3fc; box-shadow: 0 0 16px rgba(125,211,252,.9); }
.ln-tile.is-locked { cursor: default; background: rgba(8,14,32,.5); border: 1px dashed rgba(125,211,252,.22); box-shadow: none; color: rgba(186,230,253,.55); display: grid; place-items: center; }
.ln-tile.is-locked:hover { transform: none; border-color: rgba(125,211,252,.22); box-shadow: none; }
.ln-tile.is-locked::after { display: none; }
.ln-tile.is-locked div { text-align: center; font-size: 12px; font-weight: 600; letter-spacing: .04em; }
.ln-tile.is-locked svg { width: 20px; height: 20px; display: block; margin: 0 auto 7px; opacity: .7; }
.ln-tile.is-next { border-color: rgba(125,211,252,.6); color: #e0f2fe; animation: ln-glow 2.4s ease-in-out infinite; }
@keyframes ln-glow { 50% { box-shadow: 0 0 30px -6px rgba(56,189,248,.8); } }
.ln-foot { margin-top: 34px; display: flex; flex-wrap: wrap; justify-content: center; gap: 8px 18px; font-size: 12.5px; color: rgba(186,230,253,.55); text-align: center; }
.ln-foot a, .ln-foot button { font: inherit; color: rgba(186,230,253,.8); background: none; border: 0; padding: 0; cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
.ln-admin { position: fixed; z-index: 6; left: 50%; bottom: 14px; transform: translateX(-50%); display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; padding: 8px 10px; border-radius: 16px;
  background: rgba(8,14,32,.86); border: 1px solid rgba(167,139,250,.5); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); max-width: calc(100% - 20px); }
.ln-admin span { align-self: center; padding: 0 6px; font-size: 12px; font-weight: 700; color: #c4b5fd; }
.ln-admin button, .ln-admin a { font: inherit; font-size: 12.5px; font-weight: 600; padding: 7px 11px; border-radius: 10px; color: #fff; background: rgba(124,58,237,.35); border: 1px solid rgba(167,139,250,.5); cursor: pointer; text-decoration: none; }
.ln-spot { position: fixed; inset: 0; z-index: 8; display: grid; place-items: center; padding: 18px; background: rgba(2,4,11,.72); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); animation: ln-fade .35s ease both; }
.ln-spot.is-reveal { background: rgba(2,4,11,.5); animation: ln-fade 1.2s ease .2s both; }
@keyframes ln-fade { from { opacity: 0; } }
.ln-card { position: relative; width: min(600px, 100%); border-radius: 26px; overflow: hidden; background: linear-gradient(160deg, #0b1b3d, #0a1028 70%); border: 1px solid rgba(125,211,252,.5);
  box-shadow: 0 0 0 1px rgba(255,255,255,.06), 0 0 90px -10px rgba(56,189,248,.85), 0 40px 80px -30px #000; animation: ln-pop .4s cubic-bezier(.2,1.2,.3,1) both; }
.ln-spot.is-reveal .ln-card { animation: ln-emerge 1.5s cubic-bezier(.16,1.1,.3,1) .15s both; }
@keyframes ln-pop { from { opacity: 0; transform: scale(.92) translateY(10px); } }
@keyframes ln-emerge { 0% { opacity: 0; transform: scale(.04) rotate(-8deg); filter: brightness(6) blur(10px); } 45% { opacity: 1; filter: brightness(2.4) blur(0); } 100% { transform: none; filter: none; } }
.ln-card-pic { position: relative; aspect-ratio: 16 / 9; display: grid; place-items: center; background: radial-gradient(80% 90% at 50% 40%, rgba(56,189,248,.4), rgba(79,70,229,.2) 55%, transparent), #060d22; }
.ln-card-pic img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: top center; }
.ln-card-pic svg { width: 84px; height: 84px; color: #e0f2fe; filter: drop-shadow(0 0 26px rgba(125,211,252,1)); }
.ln-card-pic::after { content: ''; position: absolute; inset: 0; background: linear-gradient(180deg, transparent 55%, #0a1230); }
.ln-card-body { padding: 4px 24px 24px; }
.ln-card-body small { font-size: 11.5px; font-weight: 700; letter-spacing: .26em; text-transform: uppercase; color: #7dd3fc; }
.ln-card-body h3 { margin: 6px 0 0; font-size: clamp(24px, 4.4vw, 34px); font-weight: 800; letter-spacing: -.025em; line-height: 1.1; color: #fff; }
.ln-card-body p { margin: 9px 0 0; font-size: 15.5px; line-height: 1.55; color: rgba(226,238,255,.8); }
.ln-close { position: absolute; z-index: 2; top: 12px; right: 12px; display: grid; place-items: center; width: 36px; height: 36px; border-radius: 50%; color: #fff; background: rgba(2,6,18,.6); border: 1px solid rgba(255,255,255,.25); cursor: pointer; }
.ln-close svg { width: 18px; height: 18px; }
.ln-open { position: fixed; inset: 0; z-index: 9; display: grid; place-items: center; background: #fff; color: #06122b; font-size: clamp(26px, 6vw, 56px); font-weight: 800; letter-spacing: -.03em; animation: ln-fade .8s ease both; }
@media (max-width: 520px) { .ln-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px; } .ln-admin { bottom: 8px; } }
@media (prefers-reduced-motion: reduce) { .ln-bg i, .ln-tile.is-next, .ln-next i, .ln-sound.is-wait { animation: none; } .ln-spot.is-reveal .ln-card { animation: ln-pop .4s ease both; } .ln-flash.go { animation-duration: .6s; } }
`;

export default function Launch({ info: first = null, preview = false }) {
  const { user } = useAuth();
  const [info, setInfo] = useState(first);
  const [now, setNow] = useState(() => (first ? first.now : Date.now()));
  const [spot, setSpot] = useState(null);            // { teaser, reveal }
  const [bg, setBg] = useState(0);
  const [opening, setOpening] = useState(false);
  const [flashN, setFlashN] = useState(0);            // each flash is a new element, so its animation runs again
  const offset = useRef(first ? first.now - Date.now() : 0);
  const sim = useRef(false);                         // the admin looking at another time
  const canvasRef = useRef(null), stageRef = useRef(null), flashRef = useRef(null), core = useRef(null);
  const revealing = useRef(false), holdUntil = useRef(0);
  const sound = useRef(null), soundLocked = useRef(true), soundCameOn = useRef(0);
  const [snd, setSnd] = useState(() => ({ on: soundWanted(), locked: true, supported: true }));

  const take = useCallback((j) => { offset.current = j.now - Date.now(); setInfo(j); setNow(j.now); return j; }, []);
  const load = useCallback((as = null) => fetchLaunch(as).then(take), [take]);
  useEffect(() => { if (!first) load().catch(() => {}); }, [first, load]);
  useEffect(() => { document.title = 'MyWeatherUK · opening soon'; }, []);

  /* the clock, the server's */
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() + offset.current), 250);
    return () => clearInterval(id);
  }, []);

  /* the sound: on unless turned off; a browser only lets it start once the page has been touched */
  useEffect(() => {
    const s = createSound({ onState: (st) => { if (soundLocked.current && !st.locked) soundCameOn.current = Date.now(); soundLocked.current = st.locked; setSnd(st); } });
    sound.current = s;
    return () => { sound.current = null; s.destroy(); };
  }, []);
  const toggleSound = () => {
    const s = sound.current;
    if (!s) return;
    const st = s.state();
    /* the tap that starts the sound is not also the tap that turns it off */
    if (st.on && (st.locked || Date.now() - soundCameOn.current < 600)) { s.unlock(); return; }
    s.setOn(!st.on);
  };
  const closeSpot = () => { sound.current?.close(); setSpot(null); };

  /* the core */
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const c = createCore(canvasRef.current, { reduced });
    core.current = c;
    let raf = 0;
    const follow = () => {
      const r = stageRef.current?.getBoundingClientRect();
      if (r) c.place(r.left + r.width / 2, r.top + r.height * 0.52, Math.max(40, Math.min(108, Math.min(r.width, r.height) * 0.2)));
      if (r && flashRef.current) flashRef.current.style.setProperty('--fy', `${Math.round(r.top + r.height * 0.52)}px`);
      raf = requestAnimationFrame(follow);
    };
    follow();
    return () => { cancelAnimationFrame(raf); c.destroy(); };
  }, []);

  const teasers = info?.teasers || [];
  const pics = useMemo(() => teasers.filter((t) => t.image).map((t) => t.image), [teasers]);
  useEffect(() => {
    if (pics.length < 2) return undefined;
    const id = setInterval(() => setBg((b) => b + 1), 9000);
    return () => clearInterval(id);
  }, [pics.length]);

  /* a reveal: the core pulls in and bursts, and the teaser comes out of the flash */
  const reveal = useCallback((getTeaser) => {
    if (revealing.current || !core.current) return;
    revealing.current = true;
    setSpot(null);
    const got = Promise.resolve().then(getTeaser).catch(() => null);
    let done = false;
    const flash = async () => {
      if (done) return;
      done = true;
      setFlashN((n) => n + 1);
      const t = await got;
      if (t) { setSpot({ teaser: t, reveal: true }); try { localStorage.setItem(SEEN_KEY, String(t.i + 1)); } catch { /* private mode */ } }
      setTimeout(() => { revealing.current = false; }, 2500);
    };
    core.current.burst(flash);
    sound.current?.burst();
    setTimeout(flash, 2300);                         // a tab that is not being drawn still gets its teaser
  }, []);

  /* the newest one, if this visitor has not seen it come out */
  const greeted = useRef(false);
  useEffect(() => {
    if (!info || greeted.current || !teasers.length) return;
    greeted.current = true;
    let seen = 0;
    try { seen = Number(localStorage.getItem(SEEN_KEY)) || 0; } catch { seen = 0; }
    if (seen < teasers.length) { const t = teasers.at(-1); setTimeout(() => reveal(() => t), 1400); }
  }, [info, teasers, reveal]);

  /* its time has come: the next teaser, or the launch itself */
  const left = info?.at ? info.at - now : null;
  const toNext = info?.next ? info.next - now : null;
  useEffect(() => {
    if (!info) return;
    const charge = toNext != null && toNext < 600e3 ? 1 - Math.max(0, toNext) / 600e3 : left != null && left < 600e3 ? 1 - Math.max(0, left) / 600e3 : 0.05;
    core.current?.setCharge(charge);
    sound.current?.setCharge(charge);
    if (toNext != null && toNext <= 0 && !revealing.current && Date.now() > holdUntil.current) {
      const want = teasers.length;
      reveal(async () => {
        for (let k = 0; k < 6; k++) {
          const j = await load(sim.current ? Date.now() + offset.current : null).catch(() => null);
          const t = j?.teasers?.find((x) => x.i === want);
          if (t) return t;
          await new Promise((r) => setTimeout(r, 700));
        }
        holdUntil.current = Date.now() + 60e3;
        return null;
      });
    }
  }, [info, toNext, left, teasers.length, reveal, load]);
  /* the launch: one last burst, then the site as soon as the server says it is open. This follows "has it opened",
     not the clock itself, so the tick of the clock does not cancel the wait. */
  const isOpen = left != null && left <= 0;
  useEffect(() => {
    if (!isOpen) return undefined;
    setOpening(true);
    core.current?.burst(() => setFlashN((n) => n + 1));
    sound.current?.launch();
    if (sim.current || preview) { const id = setTimeout(() => setOpening(false), 4500); return () => clearTimeout(id); }
    const id = setInterval(() => { fetchLaunch().then((j) => { if (!j.locked) window.location.replace('/'); }).catch(() => {}); }, 3000);
    return () => clearInterval(id);
  }, [isOpen, preview]);

  /* the last ten seconds before a teaser, and before the launch, are counted aloud */
  const lastS = toNext != null && toNext > 0 && toNext <= 10e3 ? Math.ceil(toNext / 1000) : left != null && left > 0 && left <= 10e3 ? Math.ceil(left / 1000) : null;
  useEffect(() => { if (lastS != null) sound.current?.tick(lastS === 1); }, [lastS]);

  const parts = left == null ? null : (() => {
    const s = Math.max(0, Math.floor(left / 1000));
    return [[Math.floor(s / 86400), 'Days'], [Math.floor((s % 86400) / 3600), 'Hours'], [Math.floor((s % 3600) / 60), 'Minutes'], [s % 60, 'Seconds']];
  })();
  const nextText = toNext == null ? null : (() => {
    const s = Math.max(0, Math.ceil(toNext / 1000));
    return `${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
  })();
  const adminLook = (as) => { sim.current = as != null; greeted.current = true; holdUntil.current = 0; setSpot(null); setOpening(false); load(as).catch(() => {}); };
  const SpotIcon = spot ? ICONS[spot.teaser.icon] || Sparkles : null;

  return (
    <div className="ln-root">
      <style>{CSS}</style>
      <div className="ln-bg" aria-hidden="true">
        {pics.map((src, i) => <i key={src} className={i === bg % pics.length ? 'on' : ''} style={{ backgroundImage: `url(${src})` }} />)}
      </div>
      <div className="ln-veil" aria-hidden="true" />
      <canvas ref={canvasRef} className="ln-canvas" aria-hidden="true" />
      <div key={flashN} ref={flashRef} className={`ln-flash${flashN ? ' go' : ''}`} aria-hidden="true" />

      <main className="ln-wrap">
        <div className="ln-top">
          <div className="ln-brand"><img src="/logo.png" alt="" />MyWeatherUK</div>
          {snd.supported && (
            <button type="button" className={`ln-sound${!snd.on ? ' is-off' : snd.locked ? ' is-wait' : ''}`} aria-pressed={snd.on} onClick={toggleSound}
              title={snd.on ? 'Turn the music and sound effects off' : 'Turn the music and sound effects on'}>
              {snd.on ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}
              <span>{!snd.on ? 'Sound off' : snd.locked ? 'Tap for sound' : 'Sound on'}</span>
            </button>
          )}
        </div>
        <div ref={stageRef} className="ln-stage" aria-hidden="true" />
        <p className="ln-eyebrow">A new era begins</p>
        <h1 className="ln-title">The new MyWeatherUK</h1>
        {info?.at && <p className="ln-date">{launchDay(info.at)}</p>}
        {parts && (
          <div className="ln-count" role="timer" aria-label={`Opens in ${parts.map(([v, l]) => `${v} ${l.toLowerCase()}`).join(', ')}`}>
            {parts.map(([v, l]) => <div key={l} className="ln-unit" aria-hidden="true"><b>{two(v)}</b><small>{l}</small></div>)}
          </div>
        )}
        {nextText && (
          <div className={`ln-next${toNext < 60e3 ? ' hot' : ''}`} role="status">
            <i aria-hidden="true" />{toNext <= 0 ? 'A new teaser is coming out now' : <>Next teaser in <b>{nextText}</b></>}
          </div>
        )}

        {info && (
          <section className="ln-sec" aria-label="Teasers">
            <h2>Teasers · {teasers.length} of {info.total}</h2>
            <div className="ln-grid">
              {teasers.map((t) => {
                const I = ICONS[t.icon] || Sparkles;
                return (
                  <button key={t.id} type="button" className="ln-tile" onClick={() => { sound.current?.open(); setSpot({ teaser: t, reveal: false }); }} aria-label={`Teaser ${t.i + 1}: ${t.title}`}>
                    {t.image ? <img src={t.image} alt="" loading="lazy" /> : <span className="ic"><I /></span>}
                    <span className="n">{two(t.i + 1)}</span>
                    {t.i === teasers.length - 1 && teasers.length > 1 && <span className="new">NEW</span>}
                    <span className="t">{t.title}</span>
                  </button>
                );
              })}
              {(info.slots || []).slice(teasers.length).map((at, k) => (
                <div key={at} className={`ln-tile is-locked${k === 0 ? ' is-next' : ''}`}><div><Lock />{when(at)}</div></div>
              ))}
            </div>
          </section>
        )}

        <div className="ln-foot">
          <span>A new teaser every three hours until we open.</span>
          {user ? <span>Signed in as {user.full_name || user.email}.</span> : <Link to="/login?from_url=%2F">Admin sign in</Link>}
        </div>
        {(preview || info?.admin) && <div style={{ height: 70 }} />}
      </main>

      {spot && (
        <div className={`ln-spot${spot.reveal ? ' is-reveal' : ''}`} role="dialog" aria-modal="true" aria-label={spot.teaser.title} onClick={(e) => { if (e.target === e.currentTarget) closeSpot(); }}>
          <div className="ln-card">
            <button type="button" className="ln-close" onClick={closeSpot} aria-label="Close"><X /></button>
            <div className="ln-card-pic">{spot.teaser.image ? <img src={spot.teaser.image} alt="" /> : <SpotIcon />}</div>
            <div className="ln-card-body">
              <small>{spot.reveal ? 'New teaser' : 'Teaser'} · {two(spot.teaser.i + 1)} of {info?.total}</small>
              <h3>{spot.teaser.title}</h3>
              <p>{spot.teaser.line}</p>
            </div>
          </div>
        </div>
      )}
      {opening && <div className="ln-open" role="status">MyWeatherUK is open</div>}

      {info?.admin && (
        <div className="ln-admin">
          <span>Admin preview</span>
          <button type="button" onClick={() => adminLook(null)}>As it is now</button>
          {info.slots && <button type="button" onClick={() => { const real = Date.now(); const nx = info.slots.find((s) => s > real) ?? info.at; adminLook(nx - 12e3); }}>See a reveal</button>}
          <button type="button" onClick={() => adminLook(info.at - 3 * 3600e3 + 60e3)}>See them all</button>
          <button type="button" onClick={() => adminLook(info.at - 12e3)}>See the launch</button>
          <Link to="/">Back to the site</Link>
        </div>
      )}
    </div>
  );
}
