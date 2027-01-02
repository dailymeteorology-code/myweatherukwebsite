/* The parts of a phone's page, in one menu (30 Dec 2026, the user: "make the top 5 options into a drop down menu to select"): a button that says
   which part is on show, and the list of them under it. What is in force at the place is counted on Risks, and on the button while Risks is
   not the part on show. */
import { useImmersive } from '@/components/app/immersive';
import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, CloudSun, History, LayoutGrid, Radar, TriangleAlert } from 'lucide-react';

const LOOK = { forecast: [CloudSun, 'The next hours and ten days'], radar: [Radar, 'Rain now and in the next hours'], risks: [TriangleAlert, 'Warnings, snow, thunder and floods'], details: [LayoutGrid, 'Wind, sun, pressure, air and more'], past: [History, 'The month and the days so far'] };

export default function PartMenu({ parts, value, onChange, alerts = [], barRef }) {
  const [open, setOpen] = useState(false), box = useRef(null);
  useImmersive(open); // the phone's tab bar steps away meanwhile
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); }, esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc); };
  }, [open]);
  const [Icon] = LOOK[value] || LOOK.forecast, n = alerts.length ? <em style={{ background: alerts[0].colour, color: alerts[0].ink }}>{alerts.length}</em> : null;
  return (
    <div ref={barRef} className="lx-tabs">
      <div ref={box} className="lx-pm">
        <button type="button" className="lx-pm-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <Icon size={18} /><b>{parts.find(([k]) => k === value)?.[1]}</b>{value !== 'risks' && n}<ChevronDown size={17} className="lx-pm-chev" />
        </button>
        {open && (
          <div className="lx-pm-list" role="menu">
            {parts.map(([k, name]) => {
              const [I, say] = LOOK[k];
              return (
                <button key={k} type="button" role="menuitemradio" aria-checked={k === value} onClick={() => { setOpen(false); onChange(k); }}>
                  <I size={19} /><span><b>{name}</b><small>{say}</small></span>{k === 'risks' && n}{k === value && <Check size={17} />}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
