/* Two monitors (31 Dec 2026, the user: "add a mode where the data is split between 2 monitors (note there is a gap between the monitors so it cant be a continuous
   thing)"): the map fills the one, the numbers that belong to it the other. Each is a whole picture of its own, and nothing runs from one to the other. */

/** What the data screen can show, for the panel. */
export const SHOWS = [['follow', 'Follow the map'], ['storm', 'The storm'], ['ahead', 'Where it goes next'], ['models', 'Every model'], ['warnings', 'Warnings'], ['snow', 'Snow on the ground'], ['snowrisk', 'Chance of snow'], ['lightning', 'Lightning'], ['wind', 'Strongest winds'], ['cities', 'Cities now']];
const BY_PART = { now: 'storm', near: 'storm', ahead: 'ahead', models: 'models', lightning: 'lightning', snowrisk: 'snowrisk', snow: 'snow', wind: 'wind' };

/** What the data screen shows now: { page, key, view: the part of the map whose towns it is about }. It goes with the map: with the away mode's part, a warning that is read, or what lies on the map. */
export function secondOf(show) {
  const pick = show?.two?.shows, a = show?.away || {}, scene = show?.scenes?.[show.live], types = Object.values(scene?.slots || {}).map((s) => s?.type), on = show?.map?.layers || {}, seen = Array.isArray(show?.map?.view?.radar) ? show.map.view.radar : null;
  if (pick && pick !== 'follow' && SHOWS.some(([k]) => k === pick)) return { page: pick, key: null };
  if (a.on) { const n = a.now; return n?.part === 'warnings' && n.key ? { page: 'warning', key: n.key } : { page: BY_PART[n?.part] || 'cities', key: n?.key || null, view: n?.view || null }; }
  if (show?.read) return { page: 'warning', key: show.read };
  if (types.includes('storm')) return { page: on.models ? 'models' : 'storm', key: null };
  if (types.includes('radar')) return { page: on.risk ? 'snowrisk' : on.snow ? 'snow' : 'cities', key: null, view: seen };
  return { page: types.includes('warnings') ? 'warnings' : 'cities', key: null };
}

/** How far the change from one part to the next is: 'leave' (the old goes), 'move' (the map is on its way) or 'say'. */
export const phaseOf = (show) => (show?.away?.on && (!show.two?.shows || show.two.shows === 'follow') ? show.away.now?.phase || 'say' : 'say');
/** Whether weather goes over the map as it changes from a scene to this one, so that the data waits for it too. */
export const crossed = (show, from) => (show?.away?.on ? !!show.away.now?.cross : from != null && from !== show?.live && !['cut', 'glide'].includes(show?.trans?.pick || 'strike'));

/* the cards that say the same as a page of the data screen: they are left off the map while it is open */
const SAME = { storm: ['storm', 'stormeta'], ahead: ['storm', 'stormeta'], models: ['models'], warnings: ['warncard', 'warncount'], warning: ['warncard'], snow: ['snow'], snowrisk: ['odds'], lightning: ['strikes'], wind: ['windiest', 'cities'], cities: ['cities', 'windiest', 'coldest'] };
/** The show for the map's own screen: without what the other one has. */
export function mapOnly(show) {
  const no = SAME[secondOf(show).page] || [], over = show.over || {}; if (!Object.values(over).some((o) => no.includes(o?.type))) return show;
  return { ...show, over: Object.fromEntries(Object.entries(over).filter(([, o]) => !no.includes(o?.type))) };
}
/** Whether the data screen is open, of the windows that have joined. */
export const DATA = 'data', dataOpen = (who) => (who || []).some((w) => w.as === 'stage' && w.device === DATA);

/* ── its window: opened at the press, then moved to the monitor where the stream is not, if the browser may know of it ── */
const AT = 'mwuk-live-at';
/** The stream's window says where on the screens it is, for whoever opens the other one. */
export const standsAt = () => { try { localStorage.setItem(AT, JSON.stringify([window.screenX + window.outerWidth / 2, window.screenY + window.outerHeight / 2])); } catch { /* not kept */ } };
/** The monitor for the data: the first one that does not have the point in it. */
export const otherOf = (screens, [x, y]) => { const has = (s) => x >= s.left && x < s.left + s.width && y >= s.top && y < s.top + s.height; return screens.length > 1 ? screens.find((s) => !has(s)) || null : null; };
/* Each window by itself (`noopener`): opened by one another they share one processor core, and the stream waited for the panel and the data screen to be drawn
   (31 Dec 2026, the user: "fix the lag"). One that is opened again closes the one before it, and finds its own place on the screens. */
export const openAlone = (path, more = '') => window.open(path, '_blank', `noopener${more}`);
const PLACE = 'mwuk-live-place';
export function onlyOne(kind) {
  if (typeof BroadcastChannel !== 'function' || !new URLSearchParams(window.location.search).has('own')) return () => {};
  const c = new BroadcastChannel('mwuk-live-windows'); c.onmessage = ({ data }) => { if (data === kind) window.close(); }; c.postMessage(kind); return () => c.close();
}
/** The data screen goes to the monitor that was found for it. */
export function takePlace() {
  const go = () => { try { const v = JSON.parse(localStorage.getItem(PLACE)); if (!v || Math.abs(Date.now() - v[4]) > 6e4) return; localStorage.removeItem(PLACE); window.moveTo(v[0], v[1]); window.resizeTo(v[2], v[3]); } catch { /* where it is */ } }, on = (e) => { if (e.key === PLACE && e.newValue) go(); };
  go(); window.addEventListener('storage', on); return () => window.removeEventListener('storage', on);
}
export function openData() {
  try { localStorage.removeItem(PLACE); } catch { /* not kept */ }
  openAlone('/LiveStream?screen=data&own=1', ',popup=yes,width=1280,height=720');
  if ('getScreenDetails' in window) window.getScreenDetails().then((d) => {
    let at = null; try { at = JSON.parse(localStorage.getItem(AT)); } catch { /* not known */ }
    const s = otherOf([...d.screens], at || [window.screenX + 20, window.screenY + 20]); if (s) localStorage.setItem(PLACE, JSON.stringify([s.availLeft, s.availTop, s.availWidth, s.availHeight, Date.now()]));
  }).catch(() => {});
}
