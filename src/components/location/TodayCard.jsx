/* The Today card (Location Weather, 15 Nov 2026): the forecast in words for today, tonight and
   tomorrow (src/lib/location/forecastText.js), and the few things that matter most today as chips,
   each taking you to the card that says more. It sits under the hero and any warnings, so the day reads
   at a glance before anything else; it is one of the top cards the rain and snow land on
   (SkyBackdrop.jsx TOP_CARDS). */
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Sun, Moon, CloudLightning, Snowflake, AlertTriangle, CloudRain, CloudFog, Wind, Thermometer, ThermometerSnowflake, SunMedium, ChevronRight, Waves, Leaf, X,
} from 'lucide-react';
import { useUnits } from '@/components/useUnits';
import { writtenForecast, mattersToday } from '@/lib/location/forecastText';
import { severityFill, severityInk } from '@/components/location/LocationWarnings';
import { fogSpells } from '@/lib/location/situations';
import { FogPanel } from '@/components/location/SituationCards';
import { ukDay, hhmm } from '@/lib/ukvLocation';

const ICON = {
  warning: AlertTriangle, thunder: CloudLightning, snow: Snowflake, ice: Snowflake, rain: CloudRain, fog: CloudFog,
  wind: Wind, heat: Thermometer, cold: ThermometerSnowflake, frost: ThermometerSnowflake, uv: SunMedium, flood: Waves, air: Leaf,
};

/* `onFogDay(day, 'fog')`: opens that day's view on its fog layer (the pop-up's "hour by hour"). */
export default function TodayCard({ model, warnings, onCard, outside = null, onFogDay = null }) {
  const U = useUnits();
  const parts = useMemo(() => writtenForecast(model, U), [model, U]);
  const fog = useMemo(() => fogSpells(model), [model]);
  /* fog always has its chip while there is some in the next 36 hours: the chip is where its detail now is */
  const matters = useMemo(() => {
    const list = mattersToday(model, warnings, U, outside);
    if (fog && !list.some((m) => m.kind === 'fog')) {
      const first = fog.spells[0];
      list.push({ key: 'fog', kind: 'fog', label: first.level >= 2 ? 'Dense fog' : 'Fog', sub: `from ${hhmm(Math.max(first.from, Date.now()))}`, card: 'roads', rank: 5 });
    }
    return list;
  }, [model, warnings, U, outside, fog]);
  const [fogOpen, setFogOpen] = useState(false);
  useEffect(() => {
    if (!fogOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setFogOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fogOpen]);
  if (!parts.length && !matters.length) return null;
  const night = parts[0]?.key === 'tonight';
  return (
    <section className="lw-glass lw-card lw-today" aria-label="The forecast in words">
      <div className="lw-title">{night ? <Moon /> : <Sun />}The forecast in words</div>
      <div className="lw-today-text">
        {parts.map((p) => <p key={p.key}><b>{p.label}</b>{p.text}</p>)}
      </div>
      {matters.length > 0 && (
        <div className="lw-today-chips" role="list" aria-label="What matters today">
          {matters.map((m) => {
            const Icon = ICON[m.kind] || AlertTriangle;
            const tone = m.warning ? { '--chip': severityFill(m.warning.severity), '--chip-ink': severityInk(m.warning.severity) } : undefined;
            return (
              <button key={m.key} type="button" role="listitem" className={`lw-today-chip${m.warning ? ' is-warning' : ''}`} style={tone}
                onClick={() => (m.kind === 'fog' && fog ? setFogOpen(true) : onCard?.(m.card, m))} aria-haspopup={m.kind === 'fog' && fog ? 'dialog' : undefined} aria-label={`${m.label}${m.sub ? `, ${m.sub}` : ''}. Show more.`}>
                <Icon size={15} strokeWidth={2.2} />
                <span><b>{m.label}</b>{m.sub ? <small>{m.sub}</small> : null}</span>
                <ChevronRight size={14} className="lw-today-go" />
              </button>
            );
          })}
        </div>
      )}
      {/* on the page itself, not in this card: a glass card holds anything fixed inside it to the card */}
      {fogOpen && fog && createPortal(
        <div className="lw-sh-wrap lw-pop-wrap" onClick={() => setFogOpen(false)}
          onTouchStart={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()}>
          <div className="lw-pop lw-glass" role="dialog" aria-modal="true" aria-label="Fog" onClick={(e) => e.stopPropagation()}>
            <div className="lw-title"><CloudFog />Fog<span className="lw-title-aside">Next 36 hours</span>
              <button type="button" className="lw-icon-btn lw-pop-x" onClick={() => setFogOpen(false)} aria-label="Close"><X size={16} /></button>
            </div>
            <FogPanel fog={fog} />
            {onFogDay && (
              <button type="button" className="lw-chip lw-pop-go" onClick={() => { setFogOpen(false); onFogDay(ukDay(Math.max(fog.spells[0].from, Date.now())), 'fog'); }}>
                Fog hour by hour<ChevronRight size={14} />
              </button>
            )}
          </div>
        </div>,
        document.querySelector('.lw-page') || document.body,
      )}
    </section>
  );
}
