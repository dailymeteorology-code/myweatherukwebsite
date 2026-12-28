/* Is a live feed working? (26 Dec 2026: the Met Office sent no radar after its 14:15 picture, and the maps went on showing that one as
   the latest.) One rule for the notice over the live maps (components/LiveOutage.jsx) and for the Status page (server/status.js): the
   age of the newest picture, in minutes. Past `late` it is later than it usually gets here; past `down` it is not live any more.
   Since 28 Dec 2026 the maps of now go on without the radar (tools/modeldata/mdata/now.py): only the weather's rain needs it. */
export const FEEDS = {
  radar: { late: 45, down: 75, from: 'The Met Office' },
  now: { late: 50, down: 75, from: 'The Met Office' },
  sat: { late: 75, down: 120, from: 'EUMETSAT' },
};
export const feedOf = (src) => (src.startsWith('radar') ? 'radar' : src.startsWith('sat_') ? 'sat' : 'now');

/** { state: 'ok' | 'late' | 'down', at: the newest picture's time (ms), or null } */
export function feedHealth(feed, newest, now = Date.now()) {
  const at = typeof newest === 'number' ? newest : Date.parse(newest), mins = (now - at) / 60e3, f = FEEDS[feed];
  if (!Number.isFinite(mins)) return { state: 'down', at: null };
  return { state: mins <= f.late ? 'ok' : mins <= f.down ? 'late' : 'down', at };
}
/* a feed is judged by the picture it always has: the satellite's by its infrared (the daylight ones rest at night) */
const BY = { radar: 'radar', now: 'now_t2', sat: 'sat_ir' };
const ofFeed = (feed, products, now) => ({ feed, ...feedHealth(feed, products?.[BY[feed]]?.times?.at(-1), now) });
/** The maps of now while they come without the radar: its own health, state 'part'; else null. */
export function withoutRadar(products, now = Date.now()) {
  const radar = ofFeed('radar', products, now);
  return radar.state === 'down' && ofFeed('now', products, now).state !== 'down' ? { ...radar, state: 'part' } : null;
}
/** A live layer's feed, from the live catalogue's products: { feed, state, at }. The weather while the radar is down goes on with the
    forecast's rain: that is the radar's outage, and state 'part'. */
export function layerHealth(src, products, now = Date.now()) {
  return (src === 'now_wx' && withoutRadar(products, now)) || ofFeed(feedOf(src), products, now);
}
/** "14:15", or "25 Dec, 14:15" when that was not today (UK time). */
export function sinceWords(at, now = Date.now()) {
  const of = (t, o) => new Date(t).toLocaleString('en-GB', { timeZone: 'Europe/London', ...o }), day = { day: 'numeric', month: 'short' }, clock = { hour: '2-digit', minute: '2-digit' };
  return of(at, day) === of(now, day) ? of(at, clock) : `${of(at, day)}, ${of(at, clock)}`;
}
