/* A full-screen view in the app (17 Nov 2026, the user: "when you press play the forecast, have the navigation bar
   disappear"): while one is open the tab bar steps down out of sight (app-tabbar.css, html[data-immersive]).
   Counted, so two at once do not bring the bar back when the first closes. 2 January 2027 (the user: "make it so when in the
   selection menu the bottom navigation bar disappears on mobile"): every menu and sheet asks for it, not Model Data's alone, and only
   while its own section is the one on screen. */
import { useEffect } from 'react';
import { useSectionActive } from './sectionActive';

let open = 0;
export function useImmersive(wanted = true) {
  const on = useSectionActive() && !!wanted;
  useEffect(() => {
    if (!on) return undefined;
    open += 1;
    document.documentElement.setAttribute('data-immersive', '');
    return () => {
      open = Math.max(0, open - 1);
      if (!open) document.documentElement.removeAttribute('data-immersive');
    };
  }, [on]);
}
