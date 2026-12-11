/* Long range: the "i" beside every chart's title (what it is, how to read it, why it matters for the UK, in plain
   words, opened under the title), and the title row they share with the Download button. */
import React from 'react';

export function InfoButton({ t, open, onClick, label }) {
  return (
    <button type="button" onClick={onClick} aria-expanded={open} aria-label={label} title={label} style={{
      border: 'none', cursor: 'pointer', width: 26, height: 26, borderRadius: 999, display: 'inline-grid', placeItems: 'center', flexShrink: 0,
      fontFamily: 'Georgia, "Times New Roman", serif', fontStyle: 'italic', fontWeight: 700, fontSize: 15, lineHeight: 1,
      color: open ? t.onInk : t.accent, background: open ? t.on : t.track, boxShadow: open ? t.onShadow : `inset 0 0 0 1.5px ${t.accent}`,
    }}>i</button>
  );
}

export function Explainer({ t, sections, onClose }) {
  return (
    <div role="region" aria-label="About this chart" style={{ background: t.track, boxShadow: t.trackShadow, borderRadius: t.flat ? 10 : 16, padding: '12px 14px 4px', margin: '2px 0 12px', position: 'relative' }}>
      <button type="button" onClick={onClose} aria-label="Close" title="Close" style={{ position: 'absolute', top: 8, right: 8, border: 'none', cursor: 'pointer', width: 24, height: 24,
        borderRadius: 999, background: t.idle, color: t.ink3, fontSize: 15, lineHeight: 1 }}>×</button>
      {sections.map(([head, items]) => (
        <div key={head} style={{ marginBottom: 10 }}>
          <h3 style={{ margin: '0 0 5px', fontSize: 13.5, fontWeight: 800, color: t.ink, paddingRight: 28 }}>{head}</h3>
          {items.filter(Boolean).map((it, i) => (Array.isArray(it) ? (
            <div key={i} style={{ display: 'flex', gap: 9, alignItems: 'flex-start', margin: '0 0 5px' }}>
              <span style={{ flexShrink: 0, marginTop: 4 }}>{it[0]}</span>
              <span style={{ fontSize: 12.5, lineHeight: 1.5, color: t.ink3 }}>{it[1]}</span>
            </div>
          ) : <p key={i} style={{ margin: '0 0 6px', fontSize: 12.5, lineHeight: 1.5, color: t.ink3 }}>{it}</p>))}
        </div>
      ))}
    </div>
  );
}

/* the head of a chart: its title, the "i", a line of what it shows, and the Download button on the right */
export function ChartHead({ t, phone, title, sub, info, infoOpen, onInfo, right }) {
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', marginBottom: 6 }}>
      <div style={{ minWidth: 0, flex: '1 1 260px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: phone ? 17 : 19, fontWeight: 800, letterSpacing: '-0.015em', color: t.ink }}>{title}</h2>
          {info && <InfoButton t={t} open={infoOpen} onClick={onInfo} label={`What this is, and how to read it`} />}
        </div>
        {sub && <p style={{ margin: '3px 0 0', fontSize: 12.5, lineHeight: 1.45, color: t.ink2 }}>{sub}</p>}
      </div>
      {right && <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>{right}</div>}
    </div>
  );
}

/* a row of plain choices (the flat look on computers, the app's pills on phones) */
export function Choice({ t, items, value, onChange, label, small }) {
  return (
    <span role="group" aria-label={label} style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
      {items.map(([k, l]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)} style={{
          border: 'none', cursor: 'pointer', padding: small ? '5px 10px' : '7px 12px', borderRadius: t.flat ? 7 : 999, fontSize: small ? 11.5 : 12.5, fontWeight: 750, whiteSpace: 'nowrap',
          background: value === k ? t.on : t.track, color: value === k ? t.onInk : t.ink2, boxShadow: value === k ? t.onShadow : 'none',
        }}>{l}</button>
      ))}
    </span>
  );
}
