/* Long range: the one picker for every chart and map (1.10 update, 10 Dec 2026, at the user's request: "make it a
   pull down menu to select the map or graph the person wants to see"). One labelled control, "Show", grouped
   (Outlooks, Maps, Drivers, Indices): on computers a plain drop-down list, on phones a sheet from the bottom. */
import { useImmersive } from '@/components/app/immersive';
import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check, X } from 'lucide-react';

export default function LrPicker({ t, phone, groups, value, onChange, open, setOpen }) {
  useImmersive(open); // the phone's tab bar steps away meanwhile
  const all = groups.flatMap((g) => g.items);
  const cur = all.find((i) => i.id === value) || all[0];
  useEffect(() => {
    if (!open) return undefined;
    const k = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, setOpen]);
  if (!phone) {
    return (
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 750, color: t.ink2 }}>
        Show
        <span style={{ position: 'relative', display: 'inline-flex' }}>
          <select value={cur.id} onChange={(e) => onChange(e.target.value)} aria-label="Which chart or map to show"
            style={{ appearance: 'none', WebkitAppearance: 'none', font: 'inherit', fontSize: 14, fontWeight: 750, color: t.ink, background: t.track, boxShadow: t.trackShadow,
              border: 'none', borderRadius: t.flat ? 8 : 999, padding: '8px 34px 8px 12px', cursor: 'pointer', minWidth: 260 }}>
            {groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.items.map((i) => <option key={i.id} value={i.id} disabled={i.disabled}>{i.label}{i.disabled ? ' (not ready yet)' : ''}</option>)}
              </optgroup>
            ))}
          </select>
          <ChevronDown size={16} style={{ position: 'absolute', right: 11, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', color: t.ink2 }} />
        </span>
      </label>
    );
  }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}
        style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', border: 'none', cursor: 'pointer', textAlign: 'left',
          padding: '10px 14px', borderRadius: 16, background: t.track, boxShadow: t.trackShadow, color: t.ink }}>
        <span style={{ fontSize: 12, fontWeight: 750, color: t.ink2 }}>Show</span>
        <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cur.label}</span>
        <ChevronDown size={18} color={t.ink2} />
      </button>
      {/* on the page itself, not inside the panel: a blurred panel would hold a fixed sheet inside it */}
      {open && typeof document !== 'undefined' && createPortal(
        <div role="dialog" aria-modal="true" aria-label="Which chart or map to show" onClick={() => setOpen(false)}
          style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.38)', display: 'flex', alignItems: 'flex-end' }}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxHeight: '78vh', overflowY: 'auto', background: t.solid, color: t.ink,
            borderRadius: '22px 22px 0 0', padding: '8px 14px calc(env(safe-area-inset-bottom, 0px) + 18px)', boxShadow: '0 -10px 40px rgba(0,0,0,0.3)' }}>
            <div style={{ width: 40, height: 5, borderRadius: 3, background: t.line, margin: '2px auto 8px' }} />
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 4 }}>
              <div style={{ fontSize: 17, fontWeight: 800, flex: 1 }}>Show</div>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" style={{ border: 'none', background: t.track, color: t.ink2, width: 32, height: 32, borderRadius: 99, display: 'grid', placeItems: 'center', cursor: 'pointer' }}><X size={16} /></button>
            </div>
            {groups.map((g) => (
              <div key={g.label} style={{ marginTop: 10 }}>
                <div style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: t.ink2, margin: '0 4px 4px' }}>{g.label}</div>
                <div style={{ borderRadius: 14, background: t.track, overflow: 'hidden' }}>
                  {g.items.map((i, k) => (
                    <button key={i.id} type="button" disabled={i.disabled} onClick={() => { onChange(i.id); setOpen(false); }}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', border: 'none', background: 'transparent', cursor: i.disabled ? 'default' : 'pointer', textAlign: 'left',
                        padding: '12px 14px', color: t.ink, opacity: i.disabled ? 0.45 : 1, borderTop: k ? `1px solid ${t.line}` : 'none' }}>
                      <span style={{ flex: 1 }}>
                        <span style={{ display: 'block', fontSize: 15, fontWeight: i.id === cur.id ? 800 : 650 }}>{i.label}</span>
                        {i.hint && <span style={{ display: 'block', fontSize: 12, color: t.ink2, marginTop: 1 }}>{i.disabled ? 'Not ready yet' : i.hint}</span>}
                      </span>
                      {i.id === cur.id && <Check size={18} color={t.accent} />}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
