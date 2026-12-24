// The thunderstorm graphic's lightning overlay: the Met Office strikes for the UK and Ireland, or
// those over Europe (the site's own lightning record), polled while the overlay is on
// (useStormLightning). The rest of what this module once held (the graphic's map layers, levels
// and styles) lives in the graphic and studio/ now.
import { useState, useEffect, useMemo, useRef } from 'react';
import { MAP_BBOX } from '@/components/studio/studioGeo';
import { ukZone } from '@/lib/ukZone';

function strikeTimeMs(t) {
  if (t == null) return NaN;
  if (typeof t === 'string') {
    const n = Number(t);
    if (Number.isFinite(n)) return strikeTimeMs(n);
    const parsed = Date.parse(t);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  if (t > 1e15) return Math.round(t / 1e6);
  if (t > 1e12) return t;
  return t * 1000;
}

// --- Lightning overlay hook: Met Office lightning -------------------------------
// The strikes are the Met Office's (LEELA, through /api/nova/lightning/day): every UK &
// Ireland strike for a UK calendar day, the same feed as the TCM pages and the site's live
// lightning layer, read on the server and cached there for three minutes. It used to be pieced
// together in the browser from Base44 functions and a Base44 table that the self-hosted site
// does not have, a Blitzortung relay on Render and a live Blitzortung socket, so it loaded
// nothing or only part of the day. Today (from UK midnight) and yesterday are read, so a
// rolling window can reach back past midnight, and both are read again every minute while the
// overlay is on. Used by StormOutlookGraphicTool (the snow and wind graphics have no lightning); the colour, outline
// and window settings stay theirs (saved with the graphic) and are passed in.
const LIGHTNING_POLL_MS = 60_000;
/* On a map of Europe the strikes are the lightning record's (server/lightning): Blitzortung's, and the Met Office's
   over the UK and Ireland, so none is counted twice. A summer's day has some hundred thousand: only what is newer than
   the last look (and the quarter of an hour before it, for strikes that come in late) is asked for each minute. */
const EUROPE_BACK_MS = 24 * 3600e3, EUROPE_LATE_MS = 15 * 60e3;
const ukDayKey = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

/** 'BST' or 'GMT' at a moment (ms). */
const ukZoneAt = (ms) => ukZone(ms);

/** region: 'uk' or 'europe'; within: the part of the map the count and the peak hour are of ({ lonMin, latMin, lonMax, latMax }; null: all). */
export function useStormLightning({
  lightningWindow, setLightningWindow, windowMinutes, setWindowMinutes, region = 'uk', within = null,
}) {
  const europe = region === 'europe';
  const [showLightning, setShowLightning] = useState(false);
  const [strikes, setStrikes] = useState(null);
  const [loadingStrikes, setLoadingStrikes] = useState(false);
  const [lightningError, setLightningError] = useState(null);
  const [liveStatus, setLiveStatus] = useState(null);

  const strikeStoreRef = useRef(new Map());
  const showLightningRef = useRef(false);
  const pollRef = useRef(null);
  const liveDirtyRef = useRef(false);
  const todayStartRef = useRef(null);
  const europeRef = useRef({ list: [], to: 0 });

  const inUKIreland = (lat, lon) =>
    lon >= MAP_BBOX.lonMin && lon <= MAP_BBOX.lonMax &&
    lat >= MAP_BBOX.latMin && lat <= MAP_BBOX.latMax;

  const addStrike = (lat, lon, rawT) => {
    lat = Number(lat); lon = Number(lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
    if (!inUKIreland(lat, lon)) return false;
    const tMs = strikeTimeMs(rawT);
    if (!Number.isFinite(tMs)) return false;
    const key = `${tMs}_${lat.toFixed(4)}_${lon.toFixed(4)}`;
    if (strikeStoreRef.current.has(key)) return false;
    strikeStoreRef.current.set(key, { lat, lon, t: tMs });
    return true;
  };

  /* today = since UK midnight (the server's day bounds); a window = the last N minutes */
  const flushStrikes = () => {
    const all = europe ? europeRef.current.list : Array.from(strikeStoreRef.current.values());
    const nowMs = Date.now();
    if (!lightningWindow) {
      const start = todayStartRef.current ?? new Date(`${ukDayKey(nowMs)}T00:00:00`).getTime();
      setStrikes(all.filter(s => s.t >= start));
      return;
    }
    const startMs = nowMs - windowMinutes * 60_000;
    setStrikes(all.filter(s => s.t >= startMs && s.t <= nowMs));
  };

  /* today's and yesterday's strikes from the Met Office; how many were new */
  const loadMetOffice = async () => {
    const now = Date.now();
    const days = [ukDayKey(now), ukDayKey(now - 86_400_000)];
    const bodies = await Promise.all(days.map(async (d) => {
      const r = await fetch(`/api/nova/lightning/day?date=${d}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`the Met Office lightning feed answered ${r.status}`);
      return r.json();
    }));
    let added = 0;
    for (const b of bodies) {
      if (b.day === days[0] && b.from) todayStartRef.current = Date.parse(b.from);
      for (const [t, lat, lon] of b.strikes || []) if (addStrike(lat, lon, t)) added++;
    }
    if (/unavailable/i.test(bodies[0]?.source || '')) throw new Error('The Met Office lightning feed is not answering right now.');
    return added;
  };

  const loadEurope = async () => {
    const now = Date.now(), had = europeRef.current, from = had.to ? had.to - EUROPE_LATE_MS : now - EUROPE_BACK_MS;
    const r = await fetch(`/api/lightning/strikes?from=${from}&to=${now + 60e3}&region=europe`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`the lightning record answered ${r.status}`);
    const { strikes: s = [] } = await r.json(), kept = had.list.filter((x) => x.t < from && x.t >= now - EUROPE_BACK_MS), before = had.list.length;
    for (let i = 0; i + 3 < s.length; i += 4) kept.push({ t: s[i], lat: s[i + 1], lon: s[i + 2] });
    todayStartRef.current = new Date(`${ukDayKey(now)}T00:00:00`).getTime();
    europeRef.current = { list: kept, to: now };
    return kept.length !== before || s.length;
  };
  const loadStrikes = () => (europe ? loadEurope() : loadMetOffice());

  const stopLightning = () => {
    showLightningRef.current = false;
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    setLiveStatus(null);
  };

  /* while the overlay is on, new strikes arrive every minute */
  const loadRef = useRef(loadStrikes);
  loadRef.current = loadStrikes;                         // the map's own, also after it has changed
  const startPolling = () => {
    if (pollRef.current) return;
    pollRef.current = setInterval(async () => {
      if (!showLightningRef.current) return;
      try {
        if (await loadRef.current()) liveDirtyRef.current = true;
        setLiveStatus('connected');
        setLightningError(null);
      } catch (err) {
        setLiveStatus('unavailable');
        setLightningError(err?.message || 'The lightning feed is not answering right now.');
      }
    }, LIGHTNING_POLL_MS);
  };

  const load = async () => {
    setLoadingStrikes(true);
    setLightningError(null);
    try {
      await loadStrikes();
      flushStrikes();
      setLiveStatus('connected');
      if (europe) { if (!europeRef.current.list.length) setLightningError('No lightning over Europe in the last 24 hours. New strikes appear within a few minutes.'); }
      else if (strikeStoreRef.current.size === 0) setLightningError('No lightning over the UK or Ireland yet today (Met Office). New strikes appear within a few minutes.');
    } catch (err) {
      setLiveStatus('unavailable');
      setLightningError(err?.message || 'Could not load the lightning.');
    } finally {
      setLoadingStrikes(false);
    }
    startPolling();
  };

  const toggleLightning = async () => {
    if (showLightning) { setShowLightning(false); stopLightning(); return; }
    setShowLightning(true);
    showLightningRef.current = true;
    strikeStoreRef.current = new Map();
    europeRef.current = { list: [], to: 0 };
    setStrikes([]);
    setLiveStatus('connecting');
    await load();
  };
  /* the other map's strikes when the graphic is taken to it while they are on */
  const regionRef = useRef(region);
  useEffect(() => {
    if (regionRef.current === region) return;
    regionRef.current = region;
    if (!showLightningRef.current) return;
    strikeStoreRef.current = new Map();
    europeRef.current = { list: [], to: 0 };
    setStrikes([]);
    setLiveStatus('connecting');
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [region]);

  const refreshLightning = async () => {
    if (!showLightning || loadingStrikes) return;
    await load();
  };

  useEffect(() => () => stopLightning(), []);

  useEffect(() => {
    if (!showLightning) return;
    flushStrikes();
    const iv = setInterval(() => {
      if (liveDirtyRef.current || lightningWindow) { liveDirtyRef.current = false; flushStrikes(); }
    }, 5_000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showLightning, lightningWindow, windowMinutes, region]);

  const inView = useMemo(() => (within && Array.isArray(strikes) ? strikes.filter((s) => s.lon >= within.lonMin && s.lon <= within.lonMax && s.lat >= within.latMin && s.lat <= within.latMax) : strikes), [strikes, within]);
  const lightningStats = useMemo(() => {
    const list = Array.isArray(inView) ? inView : [];
    if (!list.length) return { count: 0, peakHour: null, peakCount: 0 };
    /* by the hour itself rather than the clock's hour: the night the clocks go back has two
       01:00s, each its own hour, with its own BST or GMT */
    const buckets = new Map();
    for (const s of list) { const k = Math.floor(new Date(s.t ?? s.time).getTime() / 3600e3); if (Number.isFinite(k)) buckets.set(k, (buckets.get(k) || 0) + 1); }
    let peakK = null, peakCount = -1;
    for (const [k, c] of buckets) if (c > peakCount || (c === peakCount && k < peakK)) { peakCount = c; peakK = k; }
    const peakMs = peakK * 3600e3;
    return { count: list.length, peakHour: new Date(peakMs).getHours(), peakCount, peakMs, peakZone: ukZoneAt(peakMs) };
  }, [inView]);

  const tzAbbr = ukZoneAt(Date.now());   // the UK's clock now, worked out each render (it follows a clock change)
  const fmtHour = (h) => `${String(h).padStart(2, '0')}:00`;

  return {
    showLightning, setShowLightning, strikes, loadingStrikes, lightningError, liveStatus,
    toggleLightning, refreshLightning, lightningStats, fmtHour, tzAbbr, stopLightning,
  };
}
