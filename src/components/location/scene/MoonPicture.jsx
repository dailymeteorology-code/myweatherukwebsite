/* The Moon as it looks from a place at a moment (2 Jan 2027, the user: "make the moon forecast moon ultra realistic"): NASA's pictures of it lit from
   the Sun's true side, turned and tilted as it stands in that sky (moon.js);
   while it is below the horizon, as it stands at its highest. */
import React, { useEffect, useRef, useState } from 'react';
import { moonImage, moonMaps, moonState } from './moon';

export default function MoonPicture({ t, lat = 51.5, lon = -0.1, size = 132, style }) {
  const ref = useRef(null), [there, setThere] = useState(false), at = Math.round(t / 9e5) * 9e5;
  useEffect(() => {
    const c = ref.current; let on = true;
    const px = Math.round(size * Math.min(3, Math.max(1.5, window.devicePixelRatio || 1)));
    moonMaps(px > 210).catch(() => moonMaps()).then((maps) => {
      if (!on) return;
      const m = moonState(at, lat, lon); if (m.el < 0) m.tilt = m.axis + (lat < 0 ? 180 : 0);
      c.width = px; c.height = px; c.getContext('2d').putImageData(moonImage(m, maps, px, { glow: 1.5 }), 0, 0); setThere(true);
    }).catch(() => {});
    return () => { on = false; };
  }, [at, lat, lon, size]);
  return <canvas ref={ref} aria-hidden="true" style={{ display: 'block', width: size, height: size, maxWidth: '100%', borderRadius: '50%', opacity: there ? 1 : 0, transition: 'opacity 0.4s ease', filter: 'drop-shadow(0 0 14px rgba(190, 210, 255, 0.22))', ...style }} />;
}
