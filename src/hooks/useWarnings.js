/* The weather warnings, shared by the Hub and the Warnings tab (17 Nov 2026, the iOS-app redesign). The
   helpers and the merging are pages/Home.jsx's own, moved here unchanged. */
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { mwuk } from '@/api/mwuk';
import { SEV_RANK, areaOf, isWithdrawn, rankOf, spanOf, stillTheirs } from '@/lib/warningRules';
import { areaByName } from '@/lib/ukWarningAreas';

// ─── Helpers ─────────────────────────────────────────────────────────────────

/* the cards' order: the most serious first, then the one that starts first */
const worstFirst = (a, b) => { const [x] = spanOf(a), [y] = spanOf(b); return rankOf(b) - rankOf(a) || (x < y ? -1 : x > y ? 1 : 0); };

export const SEV_DOT = { Yellow: '#facc15', Amber: '#f59e0b', Red: '#ef4444' };

export function classifyWarnings(allWarnings) {
  const now = new Date();
  const active = [],upcoming = [],past = [];
  for (const w of allWarnings) {
    if (isWithdrawn(w)) { past.push(w); continue; }
    const from = w.validFrom ? new Date(w.validFrom) : null;
    const to = w.validTo ? new Date(w.validTo) : null;
    if (to && to < now) past.push(w);else
    if (from && from > now) upcoming.push(w);else
    active.push(w);
  }
  return { active, upcoming, past };
}

/**
 * The next scheduled warnings refresh: the next ten-minute slot (SLOT_MINUTES in
 * server/functions/getMetOfficeWarnings.js). This said ":00 or :30", a cadence
 * the server stopped using, so a record without `next_at` counted down to the
 * wrong time.
 *
 * The server fetches on those boundaries and nowhere else — opening the page
 * never triggers a fetch — so this countdown is the same for every visitor.
 * When the cached record carries the server's own `next_at`, that wins; this is
 * only the fallback for a record written before that field existed.
 */
const SLOT_MINUTES = 10;
export function getNextRefreshTime(record) {
  const fromServer = record?.next_at ? new Date(record.next_at) : null;
  if (fromServer && !Number.isNaN(fromServer.getTime()) && fromServer > new Date()) {
    return fromServer;
  }
  const next = new Date();
  next.setSeconds(0, 0);
  next.setMinutes(Math.floor(next.getMinutes() / SLOT_MINUTES) * SLOT_MINUTES + SLOT_MINUTES);
  return next;
}

export function normaliseManualWarning(w) {
  return {
    ...w,
    validFrom: w.valid_from ?? null,
    validTo: w.valid_to ?? null,
    affectedAreas: w.areas ?? [],
    // WarningMap reads `regions` (array) / `region` to draw polygons — manual
    // warnings store their areas under `areas`, so mirror them onto `regions`
    // so the map renders for manual warnings exactly like Met Office ones.
    regions: Array.isArray(w.regions) ? w.regions : (w.areas ?? []),
    isManual: true
  };
}

export function classifyManualWarnings(warnings, now) {
  const active = [],upcoming = [],past = [];
  for (const w of warnings) {
    const from = w.validFrom ? new Date(w.validFrom) : null;
    const to = w.validTo ? new Date(w.validTo) : null;
    if (to && to <= now) past.push(w);else
    if (from && from > now) upcoming.push(w);else
    active.push(w);
  }
  return { active, upcoming, past };
}

/**
 * The warnings as every page has them: the Met Office's (CachedWarnings, kept fresh by the server and pushed here as it changes) and our
 * own (ManualWarning, published). One of ours with a hand-drawn area takes over from the Met Office's it was drawn for
 * (lib/warningRules.js). Used by both home pages, the Warnings tab and the Live page.
 */
/* `poll` (ms): read the warnings again on that beat while the page is in view, quietly (the Warnings tab: every
   minute, 17 Nov 2026). The server checks the Met Office every minute and pushes a change as it lands; the
   re-read covers a phone that dropped that push while it slept. */
export function useWarnings({ poll = 0, active = true } = {}) {
  const queryClient = useQueryClient();
  const [warnings, setWarnings] = useState([]);
  const [upcomingWarnings, setUpcomingWarnings] = useState([]);
  const [allWarnings, setAllWarnings] = useState([]);
  const [loadingWarnings, setLoadingWarnings] = useState(true);
  const [unread, setUnread] = useState(false);        // the list could not be read, and there is no earlier one to show
  const [lastUpdated, setLastUpdated] = useState(null);
  const [nextUpdate, setNextUpdate] = useState(null);
  const [warningsSource, setWarningsSource] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  const have = useRef(false);
  const take = useCallback((record) => {
    const all = Array.isArray(record?.all_warnings) ? record.all_warnings : [];
    const { active: inForce, upcoming } = classifyWarnings(all);
    setWarnings(inForce); setUpcomingWarnings(upcoming); setAllWarnings(all);
    setLastUpdated(record?.fetched_at ? new Date(record.fetched_at) : null);
    setWarningsSource(record?.source || null);
    setNextUpdate(getNextRefreshTime(record));
    have.current = true; setUnread(false);
  }, []);
  /* true: read; false: read, and the server has none yet; null: it could not be read (three tries, or one on the quiet beat). What was
     on the page stays then: "no warnings" is said only when the list says so. */
  const loadWarningsFromDB = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoadingWarnings(true);
    let found = null;
    for (let tries = quiet ? 1 : 3; tries > 0 && found === null; tries -= 1) {
      try {
        const record = (await mwuk.entities.CachedWarnings.list())?.[0];
        take(record); found = !!record;
      } catch (error) {
        if (tries > 1) await new Promise((ok) => { setTimeout(ok, 1500); });
        else if (!quiet) console.error('Error loading warnings:', error);
      }
    }
    if (found === null && !have.current) setUnread(true);
    if (!quiet) setLoadingWarnings(false);
    return found;
  }, [take]);

  /* the quiet re-read on a beat, and as soon as the page comes back into view */
  useEffect(() => {
    if (!poll || !active) return undefined;
    const again = () => { if (!document.hidden) loadWarningsFromDB({ quiet: true }); };
    const id = setInterval(again, poll);
    document.addEventListener('visibilitychange', again);
    again();
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', again); };
  }, [poll, active, loadWarningsFromDB]);

  /* with no list to show at all, it is asked for again until there is one */
  useEffect(() => {
    if (!unread) return undefined;
    const id = setInterval(() => { if (!document.hidden) loadWarningsFromDB({ quiet: true }); }, 20e3);
    return () => clearInterval(id);
  }, [unread, loadWarningsFromDB]);

  /* the admin's Refresh: the server asks the Met Office now */
  const fetchWarnings = useCallback(async () => {
    setRefreshing(true); setLoadingWarnings(true);
    try { await mwuk.refreshWarnings(); } catch (error) { console.error('Error fetching:', error); }
    await loadWarningsFromDB();
    setRefreshing(false);
  }, [loadWarningsFromDB]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const found = await loadWarningsFromDB();
      /* an empty cache (a fresh deployment, or after it was cleared): one background fetch, so the
         warnings load without an admin pressing Refresh */
      if (!cancelled && found === false) {
        mwuk.refreshWarnings()
          .then(() => loadWarningsFromDB())
          .catch((e) => console.warn('[warnings] cold-start fetch failed:', e?.message));
      }
    })();
    const unsub = mwuk.entities.CachedWarnings.subscribe((event) => {
      if (event.type === 'create' || event.type === 'update') take(event.data);
    });
    return () => { cancelled = true; unsub(); };
  }, [loadWarningsFromDB, take]);

  /* our own; a read that fails leaves the ones already here */
  const { data: rawManualWarnings } = useQuery({
    queryKey: ['manualWarnings'],
    queryFn: async () => (await mwuk.entities.ManualWarning.list('-valid_from')) || [],
    refetchInterval: 30000, retry: 2, retryDelay: 1000,
  });
  const ours = useMemo(() => (rawManualWarnings || []).filter((w) => w.is_published).map(normaliseManualWarning), [rawManualWarnings]);
  /* one without a drawing: the outlines of the places it names, or of the whole UK, so that the maps have it too */
  const bare = ours.filter((w) => !areaOf(w));
  const { data: outlines } = useQuery({
    queryKey: ['warningOutlines', bare.map((w) => [w.id, w.regions])],
    enabled: bare.length > 0, staleTime: Infinity,
    queryFn: async () => Object.fromEntries(await Promise.all(bare.map(async (w) => [w.id, await areaByName(w.regions)]))),
  });

  const { mergedActive, mergedUpcoming, mergedAll } = useMemo(() => {
    const normalisedManual = ours.map((w) => (outlines?.[w.id] ? { ...w, polygons: outlines[w.id] } : w));
    const { active: manualActive, upcoming: manualUpcoming } = classifyManualWarnings(normalisedManual, now);
    const theirs = (list) => stillTheirs(list, [...manualActive, ...manualUpcoming], now.getTime());
    return {
      mergedActive: [...theirs(warnings), ...manualActive].sort(worstFirst),
      mergedUpcoming: [...theirs(upcomingWarnings), ...manualUpcoming].sort(worstFirst),
      mergedAll: [...theirs(allWarnings), ...normalisedManual],
    };
  }, [ours, outlines, warnings, upcomingWarnings, allWarnings, now]);

  /* an admin can delete a manual warning straight from its card */
  const deleteManualWarning = useCallback(async (warning) => {
    if (!warning?.id || !warning?.isManual) return;
    if (!window.confirm(`Delete "${warning.title || warning.type + ' Warning'}"? This cannot be undone.`)) return;
    try {
      await mwuk.entities.ManualWarning.delete(warning.id);
      queryClient.invalidateQueries({ queryKey: ['manualWarnings'] });
    } catch (e) {
      console.error('Failed to delete warning:', e);
      window.alert('Could not delete the warning. Please try again.');
    }
  }, [queryClient]);

  /* the status line: never counts upcoming warnings as in force; its dot takes the worst in force */
  const worstActive = mergedActive.reduce(
    (worst, w) => ((SEV_RANK[w.severity] || 0) > (SEV_RANK[worst] || 0) ? w.severity : worst), null);
  const unknown = unread && !mergedActive.length && !mergedUpcoming.length;
  const statusDot = SEV_DOT[worstActive] || (unknown ? '#94a3b8' : mergedUpcoming.length ? '#38bdf8' : '#34d399');
  const statusText = unknown ? 'The warnings could not be loaded' : mergedActive.length
    ? `${mergedActive.length} warning${mergedActive.length === 1 ? '' : 's'} in force`
      + (mergedUpcoming.length ? ` · ${mergedUpcoming.length} upcoming` : '')
    : mergedUpcoming.length
      ? `No warnings in force · ${mergedUpcoming.length} upcoming`
      : 'No weather warnings in force';
  /* a red "Wild Fire" manual warning is called out as a nationwide government alert */
  const redWildfire = mergedActive.some(
    (w) => (w.type || '').toLowerCase() === 'wild fire' && (w.severity || '').toLowerCase() === 'red');

  return {
    mergedActive, mergedUpcoming, mergedAll, loadingWarnings, unread: unknown, refreshing, lastUpdated, nextUpdate, warningsSource,
    fetchWarnings, deleteManualWarning, worstActive, statusDot, statusText, redWildfire, now,
  };
}
