/* A warning on a phone, as a page of its own (30 Dec 2026, the user: "when pressing on a warning it opens a scrollable page with the top half looking
   like the 9:16 download option and scrolling down having the Further detail, what to expect bullet point, what to do and affected areas, and issued
   and updated times (don't show updated if not updated)"). The top is that very picture (warningImage.js), drawn in the page's own light or dark;
   below it, in this order, what the Met Office wrote. It has an address of its own (/Warnings?w=…), so going back closes it. */
import { useImmersive } from '@/components/app/immersive';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft } from 'lucide-react';
import { groupAreas } from '@/components/warnings/MetOfficeWarning';
import { isUpdated, updatedAt } from '@/components/warnings/warningState';
import { ukZone } from '@/lib/ukZone';
import SavePicture from './SavePicture';
import { drawWarningPicture } from './warningImage';
import './warning-page.css';

const TZ = 'Europe/London';
const asDate = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };
const when = (d) => `${d.toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' })} ${ukZone(d)}, ${d.toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' })}`;
const paragraphs = (t) => String(t || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
const upper = (t) => t.charAt(0).toUpperCase() + t.slice(1);
/** The Met Office's advice is a sentence and a list run together, "…, so to keep safe: do this; do that; do the other.": told apart here, not a word changed. */
export function advice(text) {
  return paragraphs(text).map((p) => {
    const at = p.indexOf(': '), rest = at > 0 ? p.slice(at + 2).split(/;\s+/) : [];
    return rest.length > 1 ? { says: `${p.slice(0, at)}:`, list: rest.map((x) => upper(x.replace(/[.;]$/, ''))) } : { says: p, list: [] };
  });
}
const List = ({ items }) => <ul>{items.map((t) => <li key={t}>{t}</li>)}</ul>;

export default function WarningPage({ warning: w, all, dark, logoUrl, onClose }) {
  useImmersive(); // the phone's tab bar steps away meanwhile
  const stage = useRef(null), page = useRef(null), [state, setState] = useState('drawing'), [down, setDown] = useState(false), look = dark ? 'dark' : 'light';
  useEffect(() => {
    let gone = false;
    setState('drawing');
    drawWarningPicture(w, { shape: 'tall', look, logoUrl })
      .then((c) => { if (!gone && stage.current) { stage.current.replaceChildren(c); setState('ready'); } })
      .catch(() => { if (!gone) setState('failed'); });
    return () => { gone = true; };
  }, [w, look, logoUrl]);
  useEffect(() => {
    const over = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    page.current?.focus({ preventScroll: true });
    const key = (e) => { if (e.key === 'Escape' && !document.querySelector('.sp')) onClose(); };
    document.addEventListener('keydown', key);
    return () => { document.body.style.overflow = over; document.removeEventListener('keydown', key); };
  }, [onClose]);

  const from = asDate(w.validFrom), to = asDate(w.validTo), issued = asDate(w.issuedDate), changed = isUpdated(w) ? updatedAt(w) : null;
  const expect = Array.isArray(w.whatToExpect) ? w.whatToExpect.filter(Boolean) : [], full = paragraphs(w.furtherDetails);
  const own = !full.length && w.isManual ? paragraphs(w.impacts && w.impacts !== w.description ? w.impacts : '') : [], todo = advice(w.whatShouldIDo);
  const groups = groupAreas(w).filter((g) => g?.region);
  const says = [`${w.severity} warning: ${w.type}.`, w.description, from && `From ${when(from)}`, to && `until ${when(to)}.`].filter(Boolean).join(' ');
  return createPortal(
    <div ref={page} className={`wp${dark ? ' is-dark' : ''} is-${String(w.severity || 'Yellow').toLowerCase()}`} role="dialog" aria-modal="true" aria-label={`${w.severity} warning: ${w.type}`} tabIndex={-1}>
      <div className={`wp-bar${down ? ' is-down' : ''}`}>
        <button type="button" onClick={onClose} aria-label="Back"><ArrowLeft /></button>
        <b aria-hidden="true">{`${w.severity} · ${w.type}`}</b>
        <SavePicture className="wp-save" warning={w} all={all} dark={dark} logoUrl={logoUrl} />
      </div>
      <div className="wp-scroll" onScroll={(e) => setDown(e.currentTarget.scrollTop > 24)}>
        <div className="wp-top">
          <div ref={stage} className={`wp-picture is-${state}`} role="img" aria-label={says} />
          {state === 'failed' && <p className="wp-plain">{says}</p>}
        </div>
        <div className="wp-body">
          {(full.length > 0 || own.length > 0) && <section><h2>Further detail</h2>{[...full, ...own].map((t) => <p key={t}>{t}</p>)}</section>}
          {expect.length > 0 && <section><h2>What to expect</h2><List items={expect} /></section>}
          {todo.length > 0 && <section><h2>What to do</h2>{todo.map((p) => <React.Fragment key={p.says}><p>{p.says}</p>{p.list.length > 0 && <List items={p.list} />}</React.Fragment>)}</section>}
          {groups.length > 0 && (
            <section><h2>Affected areas</h2>
              {groups.map((g) => <div key={g.region} className="wp-area"><h3>{g.region}</h3>{g.authorities.length > 0 && <p>{g.authorities.join(', ')}</p>}</div>)}
            </section>
          )}
          {(issued || changed) && (
            <section>
              <dl>
                {issued && <div><dt>Issued</dt><dd>{when(issued)}</dd></div>}
                {changed && <div><dt>Updated</dt><dd>{when(changed)}</dd></div>}
              </dl>
              {changed && w.updateDescription && <p className="wp-soft">{w.updateDescription}</p>}
              <p className="wp-soft">{w.isManual ? 'Issued by MyWeatherUK' : 'Issued by the Met Office'}</p>
            </section>
          )}
        </div>
      </div>
    </div>, document.body);
}
