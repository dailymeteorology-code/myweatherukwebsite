/* Whether the section a component is in is the one on screen (17 Nov 2026, the app frame in App.jsx). The tab
   bar's sections stay mounted while another shows, so a page that animates, polls or writes the address can ask
   this and rest while it is out of sight. Outside a section (a page opened from More) it is always true. */
import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';

export const SectionActiveContext = createContext(true);
export const useSectionActive = () => useContext(SectionActiveContext);

/* What the phone's tab bar lies on (26 Dec 2026). The bar's glass follows the site's light or dark look, but Model Data has its
   own: on a light map under the dark look, the chosen tab's blue name was lost on the grey glass. A page with its own look
   says which it is while it is the open one, and the bar goes by that. */
let over = null;
const heard = new Set();
const say = (v) => { over = v; heard.forEach((f) => f()); };
export function useBarOver(light, open = true) {
  useEffect(() => {
    if (!open) return undefined;
    say(light ? 'light' : 'dark');
    return () => say(null);
  }, [light, open]);
}
const hear = (f) => { heard.add(f); return () => heard.delete(f); };
export const useWhatIsUnder = () => useSyncExternalStore(hear, () => over);
