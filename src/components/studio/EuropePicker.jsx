/* Picks the part of Europe an outlook graphic shows: fitted to the areas drawn on it (the region the event is in, never all of Europe
   unless it is asked for), one of a few set parts, or any countries, clicked on a small map or in a list. Closer, wider and the arrows
   move the frame by hand. The chosen countries are white, the ones round them grey. */
import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, RotateCcw, Scan, Search, X, ZoomIn, ZoomOut } from 'lucide-react';
import { EUROPE_VIEWS, reframe } from '@/components/studio/graphicMap';
import { europeZoom, landPaths, shaped } from '@/components/studio/europeGeo';
import { WINDOW } from '@/lib/europeFrame';
import { Btn, Seg } from '@/components/studio/StudioUI';

const GROUPS = [
  ['Western Europe', ['United Kingdom', 'Ireland', 'France', 'Belgium', 'Netherlands', 'Luxembourg', 'Germany', 'Switzerland', 'Liechtenstein', 'Austria']],
  ['Southern Europe', ['Portugal', 'Spain', 'Andorra', 'Italy', 'San Marino', 'Malta', 'Greece', 'Cyprus']],
  ['Northern Europe', ['Iceland', 'Faroe Islands', 'Norway', 'Sweden', 'Finland', 'Denmark', 'Estonia', 'Latvia', 'Lithuania']],
  ['Eastern Europe', ['Poland', 'Czechia', 'Slovakia', 'Hungary', 'Romania', 'Moldova', 'Ukraine', 'Belarus', 'Russia']],
  ['The Balkans', ['Slovenia', 'Croatia', 'Bosnia and Herzegovina', 'Serbia', 'Montenegro', 'Kosovo', 'Albania', 'North Macedonia', 'Bulgaria']],
  ['Turkey and the Middle East', ['Turkey', 'Georgia', 'Armenia', 'Azerbaijan', 'Syria', 'Lebanon', 'Israel', 'Palestine', 'Jordan', 'Iraq']],
  ['North Africa', ['Morocco', 'Western Sahara', 'Algeria', 'Tunisia', 'Libya', 'Egypt']],
];
const SMALL = europeZoom(shaped([-24, 26, 46, 71.4], 0, 7));

/** map: the graphic's (graphicMap). region, areas, frame: as they are kept. onChange({ region, areas, frame }).
    onFit: fits the frame to the areas drawn (null: there are none yet); fitWord: what to. */
export default function EuropePicker({ map, region, areas, frame, context = true, onChange, onContext, onFit = null, fitWord = 'the risk areas' }) {
  const { data, marked } = map;
  const [open, setOpen] = useState(false), [q, setQ] = useState(''), [hover, setHover] = useState(null);
  const paths = useMemo(() => (data && open ? landPaths(data, SMALL).land : {}), [data, open]);
  const chosen = useMemo(() => new Set(marked || (region === 'eu' ? [] : areas)), [marked, region, areas]);
  /* a country taken in or out: the frame stays where it is once it has been fitted or moved, else it follows the countries */
  const toggle = (name) => {
    const next = chosen.has(name) ? [...chosen].filter((c) => c !== name) : [...chosen, name];
    onChange(next.length ? { region: 'eu:own', areas: next, frame } : { region: 'eu', areas: [], frame: null });
  };
  const move = (by) => onChange({ region, areas, frame: reframe(map.frame, by) });
  const find = q.trim().toLowerCase(), named = GROUPS.map(([g, list]) => [g, list.filter((c) => data?.byName[c] && (!find || c.toLowerCase().includes(find)))]).filter(([, l]) => l.length);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="sg-row">
        <Btn sm primary={!!onFit} color="#a78bfa" icon={Scan} disabled={!onFit} onClick={() => onFit?.()} title="Show the part of Europe the event is in">Fit to {fitWord}</Btn>
        {!onFit && <span className="sg-note">Draw or import areas, then fit the map to them.</span>}
      </div>
      <div className="sg-row">
        {EUROPE_VIEWS.map((v) => <Btn key={v.id} sm on={region === v.id} onClick={() => onChange({ region: v.id, areas: [], frame: null })}>{v.label}</Btn>)}
        <Btn sm on={region === 'eu:own' || open} color="#a78bfa" onClick={() => setOpen((v) => !v)}>Choose countries…</Btn>
      </div>
      <div className="sg-row">
        <Btn sm icon={ZoomIn} onClick={() => move({ f: 0.85 })}>Closer</Btn>
        <Btn sm icon={ZoomOut} onClick={() => move({ f: 1 / 0.85 })}>Wider</Btn>
        <Btn sm icon={ArrowLeft} onClick={() => move({ dx: -0.08 })} aria-label="Move the map's view west" title="West" />
        <Btn sm icon={ArrowRight} onClick={() => move({ dx: 0.08 })} aria-label="Move the map's view east" title="East" />
        <Btn sm icon={ArrowUp} onClick={() => move({ dy: 0.08 })} aria-label="Move the map's view north" title="North" />
        <Btn sm icon={ArrowDown} onClick={() => move({ dy: -0.08 })} aria-label="Move the map's view south" title="South" />
        {frame && <Btn sm icon={RotateCcw} onClick={() => onChange({ region, areas, frame: null })} title="Back to the whole of what is chosen">Reset</Btn>}
      </div>
      {marked && (
        <div className="sg-row" style={{ justifyContent: 'space-between' }}>
          <span className="sg-note">Countries outside the view</span>
          <Seg value={context ? 'grey' : 'hide'} onChange={(v) => onContext(v === 'grey')} options={[['grey', 'Grey'], ['hide', 'Hidden']]} />
        </div>
      )}
      {open && (
        <div className="sg-panel">
          {!data && <p className="sg-note">Loading countries…</p>}
          {data && (
            <>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                <div style={{ flex: '0 0 auto', width: 210, position: 'relative' }}>
                  <svg viewBox={`${WINDOW.x0} ${WINDOW.y0} ${WINDOW.x1 - WINDOW.x0} ${WINDOW.y1 - WINDOW.y0}`} style={{ width: '100%', display: 'block', borderRadius: 10 }} role="group" aria-label="Click countries to add or remove them">
                    {Object.entries(paths).map(([name, d]) => {
                      const on = chosen.has(name);
                      return (
                        <path key={name} d={d} fillRule="evenodd" onClick={() => toggle(name)} onMouseEnter={() => setHover(name)} onMouseLeave={() => setHover(null)}
                          style={{
                            cursor: 'pointer', transition: 'fill .12s', stroke: on ? '#7c3aed' : 'var(--sg-border3)', strokeWidth: 0.8,
                            fill: on ? 'color-mix(in srgb, #a78bfa 70%, transparent)' : hover === name ? 'var(--sg-border3)' : 'var(--sg-surface2)',
                          }}><title>{name}</title></path>
                      );
                    })}
                  </svg>
                  <span className="sg-note" style={{ position: 'absolute', left: 4, bottom: 2, fontWeight: 700, color: 'var(--sg-text)' }}>{hover || ' '}</span>
                </div>
                <div style={{ flex: '1 1 180px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ position: 'relative' }}>
                    <Search style={{ position: 'absolute', left: 10, top: 10, width: 14, height: 14, color: 'var(--sg-faint)' }} />
                    <input className="sg-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a country" style={{ paddingLeft: 30 }} />
                  </div>
                  <div className="sg-row" style={{ justifyContent: 'space-between' }}>
                    <span className="sg-note"><b>{chosen.size || 'No'}</b> {chosen.size === 1 ? 'country' : 'countries'} chosen</span>
                    {region === 'eu:own' && <Btn sm danger icon={X} onClick={() => onChange({ region: 'eu', areas: [], frame: null })}>Clear</Btn>}
                  </div>
                  <div className="sg-list" style={{ maxHeight: 300 }}>
                    {named.map(([g, list]) => (
                      <div key={g} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        <b className="sg-note" style={{ color: 'var(--sg-text)' }}>{g}</b>
                        <div className="sg-row" style={{ gap: 4 }}>{list.map((c) => <Btn key={c} sm on={chosen.has(c)} color="#a78bfa" onClick={() => toggle(c)}>{c}</Btn>)}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <p className="sg-note">The chosen countries are white and their places are named; the ones round them are grey. The map shows all of them, unless it has been fitted or moved.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
