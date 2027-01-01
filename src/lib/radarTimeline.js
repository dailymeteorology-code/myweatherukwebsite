/* The radar's timeline (28 Dec 2026, the user: "also auto generate frames for missing 5 min frames between the 15 min uploads").

   The Met Office's radar has an image every 15 minutes. Between two of them, and on from the newest until the next is in, the server works
   out a picture for every five minutes (tools/modeldata/mdata/between.py: the rain of the images moved along its own motion). After those comes
   the forecast's rain, an hour at a time. This is their order, their addresses, where each stands on a slider and how long it is
   shown while playing, for the Radar tab (components/radar/radarFeed.js) and the home page's and Location Weather's radar
   (components/location/LocationRadar.jsx); Model Data's live radar (pages/ModelData.jsx) has a timeline of its own and takes the rest from
   here. A picture worked out is never taken for an image: it has a kind of its own, and the pages say "estimated". */

const QUARTER = 15 * 60e3;
const stamp = (iso) => iso.replace(/[-:]/g, '').slice(0, 13);            // lib/ukRadar radarStamp (this file is free of the page's parts, for its tests)

/** The frames of /api/location/radar's answer in the order of their times: { kind: 'radar' (an image), 'between' (worked out) or
    'ahead' (forecast), valid (ms), url, typeUrl (its kinds of precipitation, or null) }. One between says the images it is made from: `from`
    and `to` (ms; `to` null: the newest one carried on). `at`: the cut wanted, as in the address; `km`: its cells for the radar's own. */
export function radarFrames(index, at, km = '') {
  const typed = new Set(index?.pastTyped || []);
  const cut = (q) => `/api/location/radar/frame?${q}&${at}`;
  const kinds = (t) => cut(`src=radar&t=${t}&kind=type`) + (index?.told?.[t] ? `&v=${index.told[t]}` : '');      // (told again: another address)
  const images = (index?.past || []).map((t) => ({
    kind: 'radar', valid: Date.parse(t), url: cut(`src=radar&t=${stamp(t)}`) + km, typeUrl: typed.has(t) ? kinds(stamp(t)) : null,
  }));
  const real = new Set(images.map((f) => f.valid));
  const between = (index?.between || []).map((b) => ({
    kind: 'between', valid: Date.parse(b.valid), from: Date.parse(b.from), to: b.to ? Date.parse(b.to) : null,
    url: cut(`src=radar&t=${b.t}`) + km, typeUrl: kinds(b.t),
  })).filter((f) => !real.has(f.valid));
  /* MWUK SHORT's first hours have the radar in them and are made again as newer images come in: `r`, the image's time, gives them
     another address then */
  const ahead = (index?.future || []).map((f) => {
    const q = `src=${f.src || 'ukv'}&run=${f.run}&h=${f.h}`, r = f.r ? `&r=${f.r}` : '';
    return { kind: 'ahead', valid: Date.parse(f.valid), run: f.run, url: cut(q) + r, typeUrl: f.typed ? cut(`${q}&kind=type`) + r : null };
  });
  return inOrder([...images, ...between, ...ahead]);
}

/** Frames in order of time, with no hour of the forecast before the last that comes from the radar. */
export function inOrder(frames) {
  const seen = frames.filter((f) => f.kind !== 'ahead').sort((a, b) => a.valid - b.valid);
  const last = seen.length ? seen[seen.length - 1].valid : -Infinity;
  return [...seen, ...frames.filter((f) => f.kind === 'ahead' && f.valid > last)];
}

/** How much of the timeline lies between a frame and the next: 1 for a quarter of an hour of the radar, 1 for an hour of the forecast, so
    that pictures between two images neither lengthen it nor slow it down. */
const gap = (a, b) => (b.kind === 'ahead' ? 1 : Math.min(1, (b.valid - a.valid) / QUARTER));

/** Where each frame stands along the timeline, 0 to 1. */
export function radarPlaces(frames) {
  let sum = 0;
  const at = frames.map((f, i) => { if (i) sum += gap(frames[i - 1], f); return sum; });
  return at.map((x) => (sum ? x / sum : 0));
}

/** The number of the frame nearest to a place (0 to 1) along the timeline. */
export function frameNear(places, x) {
  let best = 0;
  places.forEach((p, i) => { if (Math.abs(p - x) < Math.abs(places[best] - x)) best = i; });
  return best;
}

/** The last frame that comes from the radar, an image or carried on from one: where the forecast begins (-1: none). */
export const lastSeen = (frames) => { for (let i = frames.length - 1; i >= 0; i--) if (frames[i].kind !== 'ahead') return i; return -1; };

/** How long frame i is shown while playing: `beat` for a quarter of an hour, and `rest` where the radar ends and at the end. */
export const holdOf = (frames, i, beat, rest) => (i >= frames.length - 1 || i === lastSeen(frames) ? rest : beat * gap(frames[i], frames[i + 1]));

/** How wide a frame's mark is on a timeline of marks: as much of it as passes until the next one, and for the last of the radar's as much
    as has passed since the one before. */
export const shareOf = (frames, i) => {
  const a = frames[i], b = frames[i + 1];
  if (a.kind === 'ahead' || !b) return 1;
  return b.kind !== 'ahead' ? gap(a, b) : i ? gap(frames[i - 1], a) : 1;
};

/** The time (ms) of a picture worked out, from its name in the live list ("20261228T1620-5-10"), or null for anything else: an image goes by
    its time. */
export function betweenTime(name) {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)-\d/.exec(name);
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) : null;
}

/** Whether this visitor's pictures between are worth fetching: not when their browser asks to save data. */
export const wantsBetween = () => !(typeof navigator !== 'undefined' && navigator.connection?.saveData);
