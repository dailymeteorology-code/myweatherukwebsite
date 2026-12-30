/* What is in force for the place, in one slim line under the temperature (30 Dec 2026): the most serious first, how many more there are, and a
   press to all of them. The cards themselves are behind Risks. */
import React from 'react';
import { AlertTriangle, ChevronRight, HeartPulse, Snowflake, Waves, Wind } from 'lucide-react';
import { severityFill, severityInk, warningIcon, warningName } from '@/components/location/LocationWarnings';
import { spanWords } from '@/lib/warningRules';
import { eventSay } from '@/lib/location/event';
import { FLOOD_LEVELS, HEALTH_COLOURS } from '@/lib/location/outside';

const sevRank = { Red: 0, Amber: 1, Yellow: 3 };
export function alertsOf({ warnings = [], unread, outside, event }) {
  const out = warnings.map((w) => ({ key: `w${w.id}`, rank: sevRank[w.severity] ?? 3, colour: severityFill(w.severity), ink: severityInk(w.severity), Icon: warningIcon(w.type), name: warningName(w), when: spanWords(w), card: 'warnings', id: w.id }));
  const f = outside?.floods?.england || [];
  for (const x of f) { const L = FLOOD_LEVELS[x.level]; out.push({ key: `f${x.link}${x.area}`, rank: x.level === 1 ? 0.5 : x.level === 2 ? 2 : 4, colour: L.colour, ink: L.ink, Icon: Waves, name: L.name, when: x.area, card: 'alerts' }); }
  for (const x of outside?.floods?.scotland || []) out.push({ key: `s${x.link || x.title}`, rank: 4, colour: '#f59e0b', ink: '#241300', Icon: Waves, name: 'Flood alert', when: x.title, card: 'alerts' });
  const ev = eventSay(event);
  if (ev) out.push({ key: 'event', rank: 3.2, colour: '#c450cf', ink: '#fff', Icon: ev.snow ? Snowflake : Wind, name: ev.title, when: ev.from ? `${spanWords({ validFrom: event.first, validTo: event.last })} · ${ev.more.toLowerCase()}` : ev.more, card: 'event' });
  for (const a of outside?.health || []) { const [colour, ink] = HEALTH_COLOURS[a.status] || HEALTH_COLOURS.Yellow; out.push({ key: `h${a.kind}`, rank: a.status === 'Red' ? 1 : a.status === 'Amber' ? 3.5 : 5, colour, ink, Icon: HeartPulse, name: `${a.status} ${a.kind}-health alert`, when: a.to ? spanWords({ validFrom: a.from, validTo: a.to }) : a.region, card: 'alerts' }); }
  if (unread) out.push({ key: 'unread', rank: 9, colour: '#64748b', ink: '#fff', Icon: AlertTriangle, name: 'Warnings could not be read', when: 'Trying again', card: 'warnings' });
  return out.sort((a, b) => a.rank - b.rank);
}

export default function AlertLine({ items, onOpen, all = false }) {
  if (!items.length) return null;
  const shown = all ? items.slice(0, 3) : items.slice(0, 1), more = items.length - shown.length;
  return (
    <div className="lx-alerts">
      {shown.map((a, i) => (
        <button key={a.key} type="button" className="lx-alert" onClick={() => onOpen(a)}>
          <span className="lx-alert-ico" style={{ background: a.colour, color: a.ink }}><a.Icon size={15} strokeWidth={2.4} /></span>
          <span className="lx-alert-say"><b>{a.name}</b><small>{a.when}</small></span>
          {more > 0 && i === shown.length - 1 && <em>{`+${more}`}</em>}
          <ChevronRight size={16} />
        </button>
      ))}
    </div>
  );
}
