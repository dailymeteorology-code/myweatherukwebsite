import { useEffect, useState } from 'react';

/** Runs `go` at once, then every `ms` while the page is in view, and when it comes back into view after that long: a page left open kept
    what it was opened with (28 Dec 2026). Returns what stops it. */
export function keepFresh(go, ms) {
  let at = 0;
  const run = () => { if (!document.hidden && Date.now() - at >= ms * 0.95) { at = Date.now(); go(); } };
  run();
  const id = setInterval(run, ms);
  document.addEventListener('visibilitychange', run);
  return () => { clearInterval(id); document.removeEventListener('visibilitychange', run); };
}

/** The readings of an answer, each under its place (`key`: the places asked for, "lat,lon|lat,lon"), over those there were. */
export const byPlace = (was, key, list) => ({ ...was, ...Object.fromEntries(key.split('|').map((k, i) => [k, list?.[i]]).filter(([, n]) => n)) });
/** What it is like now at up to twelve places (/api/location/now, the reading each place's own page shows), as new as five minutes: one for each
    of `places`, undefined until it is there. They are kept by place, not by number: with one taken off the list the others had each
    other's temperatures until the next answer (28 Dec 2026). */
export function useNowAt(places) {
  const [now, setNow] = useState({});
  const key = places.map((p) => `${p.lat},${p.lon}`).join('|');
  useEffect(() => {
    if (!key) return undefined;
    const ac = new AbortController();
    const stop = keepFresh(() => {
      fetch(`/api/location/now?p=${key}`, { signal: ac.signal }).then((r) => (r.ok ? r.json() : null)).then((j) => j && setNow((was) => byPlace(was, key, j.places))).catch(() => {});
    }, 5 * 60e3);
    return () => { stop(); ac.abort(); };
  }, [key]);
  return places.map((p) => now[`${p.lat},${p.lon}`]);
}
