/* Whether the sky moves (30 Dec 2026, the user: "fix the animations on PC"). Windows with its animation effects switched off, which many do
   to make a computer quicker, tells every page "reduce motion", and the sky stood still on all of those. So a computer's sky moves unless it
   is switched off here (the bar's "more" menu); a phone or a tablet, where the setting is made for the eyes, stays still until it is
   switched on. With the setting on there is never any lightning. */
const KEY = 'lw-sky-moves';
const says = (q) => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches;
export const calm = () => says('(prefers-reduced-motion: reduce)');
export function skyMoves() {
  let own = null;
  try { own = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  return own === '1' || (own !== '0' && !(calm() && says('(pointer: coarse)')));
}
export function setSkyMoves(on) { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* for this visit only */ } }
