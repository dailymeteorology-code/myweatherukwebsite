/* Cards in one place, swiped left and right (Location Weather, 17 Nov 2026, the user: "the thunderstorm, snow risk
   and the night sky forecast and the two weeks ahead on 1 card which is scrollable from left to right and right to
   left"). Each child is a page the width of the card; a page whose card has nothing to say takes no room and gets
   no name. The box takes the height of the page on show, so a short page leaves no gap under it. A page's own id
   (ids: one per child, or null) lets a link or a "matters today" chip bring it into view, sideways too.

   4 Dec 2026 (the user: "fix the swiping between the TCM views and ensemble average as it doesnt work properly"):
   a swipe that began on the thunderstorm or the snow card's bars went nowhere, since those charts kept sideways
   movement for themselves (location.css gives it back to the deck: there a bar is read by pressing it); only
   the two-weeks card, which has no such chart, could be swiped from anywhere. The dots are now the cards' names
   (names: one per child), so each can be gone to with one press, on a computer too, where nothing can be swiped;
   the name on show follows the swipe, and is worked out again when a card arrives or goes. */
import React, { useCallback, useEffect, useRef, useState } from 'react';

/* a flick: one finger, mostly sideways, at least FLICK_PX, quicker than FLICK_MS (as DayView's day swipe) */
const FLICK_PX = 56, FLICK_MS = 320;

export default function SwipeCards({ children, ids = [], names = [], label }) {
  const ref = useRef(null);
  const [pages, setPages] = useState([]);            // the page elements with something in them
  const [at, setAt] = useState(0);
  const [height, setHeight] = useState(null);

  /* which pages have a card in them (cards come and go as their data arrive) */
  const recount = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const full = [...el.children].filter((p) => p.childElementCount > 0);
    setPages((old) => (old.length === full.length && old.every((p, i) => p === full[i]) ? old : full));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    recount();
    const mo = new MutationObserver(recount);
    mo.observe(el, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [recount]);

  /* the page on show: the one nearest the left edge of the box */
  const where = useCallback(() => {
    const el = ref.current;
    if (!el || !pages.length) return;
    let best = 0;
    pages.forEach((p, i) => { if (Math.abs(p.offsetLeft - el.scrollLeft) < Math.abs(pages[best].offsetLeft - el.scrollLeft)) best = i; });
    setAt(best);
  }, [pages]);
  useEffect(where, [where]);
  /* the box as tall as the page on show, following it as it grows or shrinks */
  useEffect(() => {
    const p = pages[Math.min(at, pages.length - 1)];
    if (!p) { setHeight(null); return undefined; }
    const fit = () => setHeight(p.offsetHeight);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(p);
    return () => ro.disconnect();
  }, [pages, at]);

  const go = (i) => {
    const el = ref.current, p = pages[i];
    if (el && p) el.scrollTo({ left: p.offsetLeft, behavior: 'smooth' });
  };
  const nameOf = (p) => names[[...(ref.current?.children || [])].indexOf(p)] || '';
  /* 9 Dec 2026: a chart keeps a slow sideways slide (it is read that way); a quick flick across it changes the card, but for the
     risks' own (RiskSlider.jsx), which are read at any speed */
  const flick = useRef(null);
  const onTouchStart = (e) => {
    const t = e.touches[0];
    flick.current = e.touches.length === 1 && e.target.closest?.('.lw-pchart') && !e.target.closest('.lw-rtouch') ? { x: t.clientX, y: t.clientY, at: Date.now() } : null;
  };
  const onTouchEnd = (e) => {
    const f = flick.current;
    flick.current = null;
    const t = e.changedTouches[0];
    if (!f || !t) return;
    const dx = t.clientX - f.x, dy = t.clientY - f.y;
    if (Date.now() - f.at > FLICK_MS || Math.abs(dx) < FLICK_PX || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
    const next = Math.max(0, Math.min(pages.length - 1, at + (dx < 0 ? 1 : -1)));
    if (next !== at) go(next);
  };

  return (
    <div className="lw-swipe-wrap">
      {pages.length > 1 && (
        <div className="lw-swipe-tabs" role="tablist" aria-label={label}>
          {pages.map((p, i) => (
            <button key={i} type="button" role="tab" aria-selected={i === at} className={i === at ? 'is-on' : undefined} onClick={() => go(i)}>{nameOf(p)}</button>
          ))}
        </div>
      )}
      <div ref={ref} className="lw-swipe" onScroll={where} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} role="group" aria-roledescription="carousel" aria-label={label}
        style={height ? { height } : undefined}>
        {React.Children.map(children, (child, i) => (
          <div className="lw-swipe-page" id={ids[i] || undefined}>{child}</div>
        ))}
      </div>
    </div>
  );
}
