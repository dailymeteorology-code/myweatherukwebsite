/* MyWeather Wrapped: when it shows, and how it is opened (2 Jan 2027, the user: "a spotify [wrapped] like thing for the location the person is
   in. Which appears on the Home page on PC as the first thing the person see ... But on Mobile it is on the Location weather page").

   By itself: on a computer's (or tablet's) home page, once, until the end of January 2027. Its button on that page and its card on a phone's
   Location Weather stay until CARD_UNTIL. After that it still opens from the News story on 2026 and at myweatheruk.com/?wrapped. */
export const YEAR = 2026;
/** Shown to everyone: false while it is being made over (it then opens only at myweatheruk.com/?wrapped). */
export const READY = false;
const AUTO_UNTIL = Date.parse('2027-02-01T00:00:00Z'), CARD_UNTIL = Date.parse('2027-02-15T00:00:00Z');
const KEY = `mwuk-wrapped-${YEAR}`, ASK = 'mwuk-wrapped-open';
export const isHome = (path) => path === '/' || path.toLowerCase() === '/home';

/** Shown in this page load: What's New then waits for another visit (components/app/WhatsNew.jsx). */
export const seen = { now: false };
const onAir = () => window.name === 'mwuk-on-air';                 // a page shown on the live stream
const reader = () => !/bot|crawl|spider|lighthouse/i.test(navigator.userAgent);       // a search engine reads the page, not the story over it
/** Whether it should open by itself on this page now. Without a memory to say it has been, it would come back every time: then it does not. */
export function autoDue(path, now = Date.now()) {
  if (!READY || now >= AUTO_UNTIL || onAir() || !reader() || !isHome(path) || !window.matchMedia('(min-width: 768px)').matches) return false;
  try { localStorage.setItem(`${KEY}-try`, '1'); localStorage.removeItem(`${KEY}-try`); return !localStorage.getItem(KEY); } catch { return false; }
}
export function noteShown() { try { localStorage.setItem(KEY, '1'); } catch { /* no memory */ } }
export function wasOpened() { try { return !!localStorage.getItem(KEY); } catch { return false; } }
export const cardDue = (now = Date.now()) => READY && now < CARD_UNTIL && !onAir();

/** Opens it: for a place ({ lat, lon, name }), or asking for one. */
export const openWrapped = (place = null) => window.dispatchEvent(new CustomEvent(ASK, { detail: place }));
export function onOpenWrapped(f) { const on = (e) => f(e.detail || null); window.addEventListener(ASK, on); return () => window.removeEventListener(ASK, on); }
