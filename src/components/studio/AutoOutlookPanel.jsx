/* Takes an outlook the site made by itself (thunderstorms: server/tcmOutlook.js; snow: server/snowOutlook.js) into a drawing tool, to be
   changed by hand from there: its areas, its timeline, its hazards and how sure the models are, its words and, in Europe, the part of the
   map it shows. The panel lists the days there are; `fromOutlook` turns a day's document into what the tools keep, and the tool puts it in. */
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Btn } from '@/components/studio/StudioUI';
import { shapesOfRings } from '@/components/studio/graphicMap';
import { buildCells, marksFromStamps } from '@/components/studio/studioTimeline';

const dayName = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

/** A day's document as a tool's own state. levels: the tool's levels ({ id, short }: the document speaks of them by their short names);
    severity: { [level id]: rank }; hazardOf: the tool's name for a hazard, where it is another. */
export function fromOutlook(doc, { levels, severity, hazardOf = {} }) {
  const levelOf = Object.fromEntries(levels.map((l) => [l.short, l.id])), next = new Date(`${doc.date}T12:00:00`);
  next.setDate(next.getDate() + 1);
  const tl = { v: 2, from: `${doc.date}T00:00`, to: `${next.toLocaleDateString('en-CA')}T00:00`, gran: '3h', risk: {}, over: {} };
  const hazards = (doc.hazards || []).map((h) => [hazardOf[h.id] || h.id, h.pct]);
  return {
    timeline: { ...tl, risk: marksFromStamps(buildCells(tl), (doc.stamps || []).map((s) => levelOf[s.level] || null), severity) },
    shapes: (doc.areas || []).flatMap((a) => shapesOfRings(a.rings).map((s) => ({ riskLevel: levelOf[a.level], ...s }))).filter((s) => s.riskLevel),
    hazards: hazards.map(([id]) => id), hazardPct: Object.fromEntries(hazards),
    view: doc.view ? { region: 'eu:own', areas: doc.view.lands || [], frame: doc.view.box } : { region: 'uk', areas: [] },
    said: `The automatic outlook for ${new Date(`${doc.date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} is on the graphic: change anything you like.`,
  };
}

/** kind: 'storm' or 'snow' */
export default function AutoOutlookPanel({ kind = 'storm', europe = false, onStart }) {
  const [days, setDays] = useState(null), [err, setErr] = useState(null);
  useEffect(() => {
    let live = true;
    setDays(null); setErr(null);
    fetch(`/api/${kind === 'snow' ? 'snow' : 'tcm'}-outlook/latest${europe ? '?region=europe' : ''}`, { cache: 'no-store' })
      .then((r) => { if (!r.ok) throw new Error(`The automatic outlooks are not answering right now (${r.status}).`); return r.json(); })
      .then((j) => { if (live) setDays(j.days || []); }).catch((e) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [kind, europe]);
  return (
    <div className="sg-panel">
      <span className="sg-label" style={{ margin: 0 }}>The automatic outlook for {europe ? 'Europe' : 'the UK & Ireland'}</span>
      {err && <p className="sg-note" style={{ color: 'var(--sg-amber)' }}>{err}</p>}
      {!err && !days && <p className="sg-note"><Loader2 className="sg-spin" style={{ width: 12, height: 12, verticalAlign: -2 }} /> Loading…</p>}
      {days?.map((d) => (
        <div key={d.date} style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <Btn sm color="#38bdf8" disabled={!d.doc} onClick={() => onStart(d.doc)} title={d.doc ? 'Replace the areas, the timeline and the cards with this day’s' : 'No graphic was made for this day'}>{dayName(d.date)}</Btn>
          <span className="sg-note" style={{ flex: 1 }}>{d.headline}{d.doc ? '' : ' (no graphic)'}</span>
        </div>
      ))}
      {days && <p className="sg-note">It replaces everything drawn, the timeline, the hazards, the confidence and the discussion. All of it can be changed afterwards, and Undo brings back what was there.</p>}
    </div>
  );
}
