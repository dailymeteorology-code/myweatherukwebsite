/* The warned area on a map, in a place's opened warning (30 Dec 2026, at the user's request: "see the warning area map on the weather warnings
   section … but only when I expand it"). The map of the picture you can save (warnings/warningImage.js), framed on the area, with the place you
   looked up marked on it. A still picture, not a map to drag: the page scrolls past it with a finger as past anything else on it. Dark, as the
   page's radar is. It is only drawn, and its code and outlines only fetched, once the warning is opened. */
import React, { useEffect, useRef, useState } from 'react';

export default function WarningAreaMap({ warning, place }) {
  const canvas = useRef(null), box = useRef(null), [state, setState] = useState('loading'), [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current, see = () => setWidth(Math.round(el.clientWidth));
    see();
    const ro = new ResizeObserver(see);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { polygons, severity, type } = warning, { lat, lon, name } = place;
  useEffect(() => {
    if (!width) return undefined;
    let gone = false;
    const height = box.current.clientHeight, dpr = Math.min(3, Math.max(1.5, window.devicePixelRatio || 1));
    import('@/components/warnings/warningImage')
      .then(({ drawWarningArea }) => drawWarningArea({ polygons, severity }, { width, height, dpr, look: 'dark', place: { lat, lon, name } }))
      .then((picture) => {
        const c = canvas.current;
        if (gone || !c) return;
        c.width = picture.width; c.height = picture.height;
        c.getContext('2d').drawImage(picture, 0, 0);
        setState('ready');
      })
      .catch(() => { if (!gone) setState('failed'); });
    return () => { gone = true; };
  }, [polygons, severity, width, lat, lon, name]);
  return (
    <div ref={box} className="lw-warn-map">
      <canvas ref={canvas} role="img" aria-label={`Map of the area of the ${type.toLowerCase()} warning`} style={{ opacity: state === 'ready' ? 1 : 0 }} />
      {state !== 'ready' && <span role="status">{state === 'loading' ? 'Loading the map…' : 'The map could not be loaded just now.'}</span>}
    </div>
  );
}
