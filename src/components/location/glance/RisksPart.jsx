/* The risks at the place (warnings, floods, a storm near by, thunderstorms, snow, ice), and whether there are any: each card looks for itself and
   stays away when it has nothing, so the page asks what is there. With none, or where they are not covered, the page shows no Risks at all
   (2 Jan 2027, the user: "in locations which the risks section is not covered or there are none dont have the risk section show"). On a phone the
   cards are kept while another part is on show, so that one that turns up (a storm coming near) brings the part back. */
import React, { useLayoutEffect, useRef } from 'react';

export default function RisksPart({ onHas, children, ...rest }) {
  const box = useRef(null);
  useLayoutEffect(() => {
    const el = box.current, look = () => onHas(!!el.querySelector('.lw-card'));
    const mo = new MutationObserver(look);
    mo.observe(el, { childList: true, subtree: true });
    look();
    return () => { mo.disconnect(); onHas(false); };
  }, [onHas]);
  return <div ref={box} {...rest}>{children}</div>;
}
