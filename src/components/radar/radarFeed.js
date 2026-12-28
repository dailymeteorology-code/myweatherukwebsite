/* ════════════════════════════════════════════════════════════════════════════
   The Radar tab's frames, fetched ahead and kept while the app is open (17 Nov 2026, the user: "make the radar
   loading significantly faster, to a point it is basically instant").

   A few seconds after the app opens on a phone, the list of radar scans and the newest scan (with its
   precipitation type, about 210 KB) are fetched in the background, so the Radar tab shows the newest scan the
   moment it is first opened. The rest of the last three hours, newest first, and the forecast's next nine hours
   come when the tab is opened, six at a time, each usable as soon as it is in. Nothing is turned into a picture
   here: the tab draws a frame from its bytes when it is shown (lib/ukRadar drawRadarFrame).

   The data are the Location page's radar (server/locationWeather.js /api/location/radar and its frames). The
   same list names the forecast's run and hours: MWUK SHORT's since 23 Dec 2026 (the user: "make it so the MWUK
   SHORT model replaces the UKV model for the radar forecast"), which the server keeps made for each hour's run.

   Last of all come the pictures worked out for the five minutes between the scans (28 Dec 2026, the user: "also auto generate frames
   for missing 5 min frames between the 15 min uploads"; lib/radarTimeline). Each is on the timeline once it is in, and none are fetched
   for a browser that asks to save data.
   ════════════════════════════════════════════════════════════════════════════ */
import { parseRadarCrop } from '@/lib/ukRadar';
import { radarFrames, wantsBetween } from '@/lib/radarTimeline';
import { foldCells } from '@/lib/foldCells';

const INDEX_FRESH = 60e3;             // a list of scans younger than this is used as it is
const PARALLEL = 6;
/* the pictures worked out between the scans are twice as many as the scans, 2.4 MB each: they are kept folded up (lib/foldCells), the scans
   and the forecast as they are (Storm chase reads those cell by cell) */
const folded = (url, crop) => (/[?&]t=\d{8}T\d{4}-/.test(url) ? foldCells(crop, crop.head.nx, crop.head.ny) : crop);

let index = null, indexAt = 0, indexP = null, indexTried = false;
const bytes = new Map();              // url -> crop when in, null when it failed, a promise while on its way
const readyOnce = new Set();          // frames that have been ready: they stay ready (no flicker on a refresh)
const standIn = new Map();            // a time (ms) that is ahead or worked out -> its picture as it was last in, on show until its newer one has come
let queue = [], running = 0;
const subs = new Set();
let snap = { frames: [], run: null, state: 'loading', newest: null };
let emitPending = false;

/* every frame the timeline has (lib/radarTimeline): the radar's scans ('radar'), what is worked out between them ('between'), then the
   forecast's hours ('ahead') */
const listFrames = () => radarFrames(index, 'scope=uk', '&km=1').filter((f) => f.kind !== 'between' || wantsBetween());

/* A frame is ready when its rain is in and its type is not still on its way (a type that failed, or that comes
   later, leaves the rain in the radar's own colours until it is in). One whose rain failed is left out; an hour ahead
   whose newer picture has not come, or failed, keeps the one it had; one worked out between two scans is there once both its
   rain and its type are in, so that playing never waits for it, and it too keeps the one it had while its newer one (made with
   the scan that has come in since) is on its way: the time someone is looking at never goes from under them. */
const isIn = (v) => v != null && !(v instanceof Promise);
function build() {
  const frames = [];
  for (const f of listFrames()) {
    const crop = bytes.get(f.url), was = f.kind === 'radar' ? null : standIn.get(f.valid);
    const t = f.typeUrl ? bytes.get(f.typeUrl) : undefined;
    if (crop === null || (f.kind === 'between' && !(isIn(crop) && isIn(t)))) { if (was) frames.push(was); continue; }
    const ready = isIn(crop) && (readyOnce.has(f.url) || !(t instanceof Promise));
    if (ready) readyOnce.add(f.url);
    const one = { ...f, crop: isIn(crop) ? crop : null, tcrop: isIn(t) ? t : null, ready };
    if (ready && f.kind !== 'radar') standIn.set(f.valid, one);
    frames.push(ready ? one : was || one);
  }
  const settled = indexTried && !indexP && !running && !queue.length;
  const fc = index?.forecast;
  return {
    frames,
    run: fc ? { model: fc.model, name: fc.name, tag: fc.run, runMs: Date.parse(fc.init) } : null,
    state: frames.some((f) => f.ready) ? 'ready' : settled ? 'none' : 'loading',
    newest: Date.parse(index?.past?.at(-1)) || null,          // the newest scan the server has, whether or not it is in here yet
    readAt: indexAt || null,                                  // and when it said so: back after hours, the list is an old one until it is read again
  };
}
/* Told at most every 120 ms (17 Nov 2026, the user: the Radar tab "very laggy"): the frames of a first load come in
   one by one, about forty of them, and the tab was drawn again for each, while the tab bar was still sliding. A
   change after a quiet spell is told at once. */
let lastEmit = 0;
function changed() {
  if (emitPending) return;
  emitPending = true;
  setTimeout(() => {
    emitPending = false;
    lastEmit = Date.now();
    snap = build();
    subs.forEach((fn) => fn(snap));
  }, Math.max(0, 120 - (Date.now() - lastEmit)));
}

/* fetched six at a time; `first` puts them at the front of the line */
function want(urls, first = false) {
  const fresh = urls.filter((u) => u && !bytes.has(u));
  queue = queue.filter((u) => !fresh.includes(u));
  queue = first ? [...fresh, ...queue] : [...queue, ...fresh];
  pump();
}
function pump() {
  while (running < PARALLEL && queue.length) {
    const url = queue.shift();
    if (bytes.has(url)) continue;
    running++;
    const p = fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => (b ? folded(url, parseRadarCrop(b)) : null)).catch(() => null)
      .then((crop) => {
        running--;
        if (bytes.get(url) === p) bytes.set(url, crop);      // unless let go meanwhile
        changed();
        pump();
      });
    bytes.set(url, p);
  }
}

/* the list of scans, read again when older than a minute (or when asked) */
function readIndex(force = false) {
  if (indexP) return indexP;
  if (!force && index && Date.now() - indexAt < INDEX_FRESH) return Promise.resolve(index);
  indexP = fetch('/api/location/radar').then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((ix) => { index = ix; indexAt = Date.now(); return ix; })
    .catch(() => index)
    .finally(() => { indexP = null; indexTried = true; changed(); });
  return indexP;
}
/* Crops no longer on the timeline are let go, and rain that failed may be tried again. A type that failed is
   not asked for again (it is usually one the analysis has not made yet; the next scan's will be there). */
function tidy() {
  const frames = listFrames();
  const keep = new Set(frames.flatMap((f) => [f.url, f.typeUrl]).filter(Boolean));
  const rain = new Set(frames.map((f) => f.url));
  for (const [u, v] of bytes) if (!keep.has(u) || (v === null && rain.has(u))) bytes.delete(u);
  for (const u of readyOnce) if (!rain.has(u)) readyOnce.delete(u);
  const times = new Set(frames.map((f) => f.valid));
  for (const t of standIn.keys()) if (!times.has(t)) standIn.delete(t);
  queue = queue.filter((u) => keep.has(u));
}

/** The newest scan and its type, fetched quietly ahead of the Radar tab (once the app has settled). */
export function prefetchRadar() {
  readIndex().then(() => {
    const past = listFrames().filter((f) => f.kind === 'radar');
    const last = past[past.length - 1];
    if (last) want([last.url, last.typeUrl], true);
  });
}

/** Everything the timeline needs: the newest scan first, then the older ones newest first, then the forecast's
    hours, then what is worked out between the scans. `force` reads the list again however young it is. */
export function loadRadar(force = false) {
  readIndex(force).then(() => {
    tidy();
    const past = listFrames().filter((f) => f.kind === 'radar').reverse();
    want(past.flatMap((f) => [f.url, f.typeUrl]), true);
    want(listFrames().filter((f) => f.kind === 'ahead').flatMap((f) => [f.url, f.typeUrl]));
    want(listFrames().filter((f) => f.kind === 'between').reverse().flatMap((f) => [f.url, f.typeUrl]));
    changed();
  });
}

/** Told of every change (frames in, a new scan, the forecast's run); also given the frames as they are now. */
export function subscribeRadar(fn) {
  subs.add(fn);
  snap = build();
  fn(snap);
  return () => subs.delete(fn);
}
