/* A place's year: which place, and its figures (GET /api/climate/year, server/climate/year.js). For MyWeather Wrapped and the News story's
   own look back (components/news/PlaceYear.jsx). */
import { localPlaces, placeWith } from '@/lib/location/places';
import { YEAR } from './when';

/* the place this browser already knows: its home, or where Location Weather last found it */
const near = (p) => p.lat > 49.8 && p.lat < 61 && p.lon > -8.7 && p.lon < 2;           // the UK and a little round it: the server knows the line itself
export function known() {
  const home = placeWith(localPlaces(), 'home');
  if (home && near(home)) return home;
  try { const h = JSON.parse(localStorage.getItem('lw-last-here') || 'null'); return h?.name && Number.isFinite(h.lat) && Number.isFinite(h.lon) && near(h) ? h : null; } catch { return null; }
}
/** Where the reader is, by the browser. */
export const locate = (timeout = 12e3) => new Promise((ok, no) => {
  if (!navigator.geolocation) { no(new Error('none')); return; }
  navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lon: p.coords.longitude }), no, { timeout, maximumAge: 30 * 60e3 });
});
/** A place's year, its name with it. Throws an Error with words to show. */
export async function fetchYear(p, signal) {
  const q = new URLSearchParams({ lat: p.lat.toFixed(4), lon: p.lon.toFixed(4), year: String(YEAR), ...(p.name ? { name: p.name } : { find: '1' }) });
  let r;
  try { r = await fetch(`/api/climate/year?${q}`, { signal }); } catch (e) { if (signal?.aborted) throw e; throw new Error('There is no connection just now. Please try again in a moment.'); }
  const body = await r.json().catch(() => ({}));
  if (r.ok) return { ...body, name: body.name || 'Your place' };
  throw new Error(body.code === 'OUTSIDE_UK' ? 'This look back covers the UK. Search for a place there.' : r.status === 503 ? 'The year is still being put together. Try again in a few minutes.' : 'The year could not be read. Try again in a moment.');
}
/** What to say when a place could not be had. */
export const troubleOf = (e) => (e instanceof Error ? (e.message === 'none' ? 'This browser cannot say where it is. Search for your town instead.' : e.message)
  : e?.code === 1 ? 'Your location was not shared. Search for your town instead.' : 'Your location could not be found. Search for your town instead.');
