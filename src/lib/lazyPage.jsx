/* Pages loaded when they are first opened (3 Dec 2026, the user: "make the overall app/ website loading much much
   faster"). The whole site used to arrive as one script of 4.9 MB (1.2 MB on the wire): every page, the graphic
   studio, Model Data, the admin settings and the charts, read and run before the first page could draw, on a
   phone several seconds of nothing. Now each page is a script of its own:

     lazyPage(() => import('@/pages/X'))   the page as a component; its script is fetched the first time it draws
     Page.preload()                        fetch it now (the page the address names, as the site starts)
     warmPages([PageA, PageB, ...])        fetch these once the first page is up and the browser is idle, one at a
                                           time, so the tabs open at once afterwards; not for a visitor who has
                                           asked for less data

   A script that cannot be fetched (the site was updated while this tab stayed open, or the connection dropped)
   reloads the page once to pick up the new site, and after that leaves the error to the screen's own boundary
   (components/app/ScreenBoundary.jsx), which offers to try again. */
import React, { lazy, Suspense, useState } from 'react';

/* Kept per page (29 Dec 2026): it used to be one note for them all, which any other page that loaded wiped, so a page whose script
   kept failing reloaded the tab over and over. And a page that had failed stayed failed, whatever "Try again" said: React's lazy()
   remembers its first answer, so a failure now gets a new one. */
let count = 0;

function PageLoading() {
  return (
    <div role="status" aria-label="Loading" style={{ minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <span className="animate-spin" style={{ width: 28, height: 28, borderRadius: '50%', border: '3px solid rgba(128,160,200,0.28)', borderTopColor: '#4da3ff' }} />
    </div>
  );
}

export function lazyPage(load, { fallback } = {}) {
  const RELOADED = `mwuk-script-reload-${count += 1}`;
  let p = null, Inner = null;
  const once = () => (p ||= load().then((m) => {
    try { sessionStorage.removeItem(RELOADED); } catch { /* storage blocked */ }
    return m;
  }, (e) => {
    p = null;                                              // asked for again the next time
    let last = 0;
    try { last = Number(sessionStorage.getItem(RELOADED)) || 0; } catch { /* storage blocked */ }
    if (navigator.onLine !== false && Date.now() - last > 60e3) {
      try { sessionStorage.setItem(RELOADED, String(Date.now())); } catch { /* storage blocked */ }
      window.location.reload();
      return new Promise(() => {});                        // the page is on its way out
    }
    Inner = lazy(once);                                    // the next try asks again
    throw e;
  }));
  Inner = lazy(once);
  function LazyPage(props) {
    const [Page] = useState(() => Inner);                  // the one it began with, until it is opened afresh
    return <Suspense fallback={fallback === undefined ? <PageLoading /> : fallback}><Page {...props} /></Suspense>;
  }
  LazyPage.preload = () => once().catch(() => {});
  return LazyPage;
}

export function warmPages(pages, { after = 2500 } = {}) {
  if (navigator.connection?.saveData) return;
  const idle = window.requestIdleCallback ? (fn) => window.requestIdleCallback(fn, { timeout: 4000 }) : (fn) => setTimeout(fn, 400);
  const list = pages.filter((x) => x?.preload);
  const next = () => { const page = list.shift(); if (page) idle(() => page.preload().then(next)); };
  const start = () => setTimeout(next, after);
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
