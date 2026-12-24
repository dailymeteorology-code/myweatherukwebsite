/* Takes an outlook the site made by itself (server/tcmOutlook.js) into a drawing tool, to be changed by hand from there: its areas, its
   timeline, its hazards and how sure the models are, its words and, in Europe, the part of the map it shows. The tool puts them in
   (`onStart(doc)`); this only lists the days there are. */
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Btn } from '@/components/studio/StudioUI';

const dayName = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

export default function AutoOutlookPanel({ europe = false, onStart }) {
  const [days, setDays] = useState(null), [err, setErr] = useState(null);
  useEffect(() => {
    let live = true;
    setDays(null); setErr(null);
    fetch(`/api/tcm-outlook/latest${europe ? '?region=europe' : ''}`, { cache: 'no-store' })
      .then((r) => { if (!r.ok) throw new Error(`The automatic outlooks are not answering right now (${r.status}).`); return r.json(); })
      .then((j) => { if (live) setDays(j.days || []); }).catch((e) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [europe]);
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
