/* Back, the way a person expects it (4 Dec 2026, the user: "back buttons across the app/ website dont work").

   Two things were wrong. A Back button went to the browser's last entry, whatever it was: on a phone each tab
   of the app keeps its own place, so the last entry was often another tab (Settings opened from More, a look at
   the Radar, back to More, and "Back" went to the Radar). And nothing a page opened over itself (a day, an
   hour, the radar over the whole screen, a forecast opened from the search) was known to the browser, so the
   phone's own Back, or the browser's, left the page instead of closing it.

   useTrail     keeps the page that each entry of this visit's history holds (Layout.jsx).
   useBack      a Back button's press: on a phone the page before if it is in the same tab, else the tab's first
                page; on a computer the page before, or the home page when there is none.
   useBackCloses  while something is open over a page, the phone's or the browser's Back closes it. */
import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { tabOf } from '@/components/app/AppTabBar';

const KEY = 'mwuk-trail';
const PHONE = '(max-width: 767.98px)';                 // where the tab bar shows (app-tabbar.css)
let trail = null;
const read = () => {
  if (trail) return trail;
  try { trail = JSON.parse(sessionStorage.getItem(KEY) || '{}') || {}; } catch { trail = {}; }
  return trail;
};
const indexNow = () => { const i = window.history.state?.idx; return Number.isInteger(i) ? i : null; };

/** Note the page each history entry holds (react-router numbers them: history.state.idx). */
export function useTrail() {
  const location = useLocation();
  useEffect(() => {
    const i = indexNow();
    if (i == null) return;
    const t = read();
    t[i] = location.pathname + location.search;
    for (const k of Object.keys(t)) if (Number(k) < i - 60) delete t[k];
    try { sessionStorage.setItem(KEY, JSON.stringify(t)); } catch { /* storage blocked */ }
  }, [location.key, location.pathname, location.search]);
}

/** What a Back button does. */
export function useBack() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return useCallback(() => {
    const i = indexNow();
    const before = i != null && i > 0 ? read()[i - 1] : null;
    if (!window.matchMedia?.(PHONE).matches) {
      if (i != null && i > 0) navigate(-1); else navigate('/');
      return;
    }
    const tab = tabOf(pathname);
    if (before && tabOf(before.split('?')[0]) === tab) { navigate(-1); return; }
    navigate(pathname === tab.path ? '/' : tab.path, { replace: true });
  }, [navigate, pathname]);
}

/* While `open`, the page holds one more history entry (the same address), and leaving it backwards calls
   `close`. Closed any other way (its own cross, Escape), the entry is taken back off. Entries are counted by
   depth, so a sheet over an opened forecast closes first and the forecast after it.

   A page loaded again with something open (pulled down to refresh, or a tab the phone had put to sleep) keeps
   that entry though nothing is open any more, and Back then did nothing once. So each mark carries the name of
   the page load that made it (an older one counts for nothing), and what an earlier load left is stepped back
   over at the start: every entry of it holds the same address, so nothing is seen to move. */
let depth = 0;
const BOOT = Math.random().toString(36).slice(2);
const over = (s) => (s && s.mwukBoot === BOOT ? s.mwukOver || 0 : 0);
if (typeof window !== 'undefined') {
  try {
    const n = window.history.state?.mwukOver;
    if (Number.isInteger(n) && n > 0 && n < 6) window.history.go(-n);
  } catch { /* history not to be had */ }
}
export function useBackCloses(open, close) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open || typeof window === 'undefined') return undefined;
    const mine = ++depth;
    const path = window.location.pathname;
    let left = false;
    try { window.history.pushState({ ...(window.history.state || {}), mwukOver: mine, mwukBoot: BOOT }, ''); } catch { depth -= 1; return undefined; }
    const onPop = () => {
      /* another page's entries (this one can be a tab kept in the background) are not its business */
      if (left || window.location.pathname !== path) return;
      if (over(window.history.state) >= mine) return;
      left = true;
      closeRef.current?.();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      depth = Math.max(0, depth - 1);
      if (!left && window.location.pathname === path && over(window.history.state) === mine) window.history.back();
    };
  }, [open]);
}
