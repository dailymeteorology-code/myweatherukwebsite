/* Long range (15 Nov 2026, at the user's request: "long range models like for the MJO and for the
   Stratospheric Vortex"). Two charts drawn from data the server makes every 6 hours
   (tools/modeldata/mdata/longrange.py, /api/modeldata/longrange):

   - The polar vortex: the westerly wind round the Arctic at 60°N and 10 hPa (about 30 km up), the
     usual measure of its strength (longrange/VortexView.jsx).
   - The MJO: where the tropics' storms are the likeliest to be in each of the next five weeks, with the
     usual phase diagram (longrange/MjoView.jsx). The centres publish their MJO forecasts only as
     pictures, so this one is worked out here (mdata/lr_mjo.py).

   From 10 Dec 2026 (the 1.10 update) one picker, "Show", chooses among every outlook, map, driver and index, and
   each downloads as a picture, animation or video.

   Every value is the models' own; nothing here is smoothed or invented. */
import React, { useEffect, useMemo, useState } from 'react';
import { OutlookView, ChanceMapsView, REGIONS } from '@/components/modeldata/Seasonal';
import { SkillView } from '@/components/modeldata/longrange/SkillView';
import LrPicker from '@/components/modeldata/longrange/LrPicker';
import { SeaView } from '@/components/modeldata/longrange/SeaView';
import { WeeklyMaps } from '@/components/modeldata/longrange/WeeklyView';
import { IndexView } from '@/components/modeldata/longrange/IndexView';
import { EnsoView } from '@/components/modeldata/longrange/EnsoView';
import { VortexView } from '@/components/modeldata/longrange/VortexView';
import { MjoView } from '@/components/modeldata/longrange/MjoView';
import { Loader2 } from 'lucide-react';

function useLongRange() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    let on = true, timer = null;
    const load = async () => {
      try {
        const r = await fetch('/api/modeldata/longrange', { cache: 'no-store' });
        if (r.status === 503) { setErr('The long-range charts are being made: back in a few minutes.'); timer = setTimeout(load, 30000); return; }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        if (on) { setData(j); setErr(null); }
      } catch (e) { if (on) setErr(`The long-range data could not be loaded (${e.message}).`); }
    };
    load();
    return () => { on = false; clearTimeout(timer); };
  }, []);
  return [data, err];
}

/* the picker's list: what can be shown, grouped (1.10 update, 10 Dec 2026) */
const VIEW_KEY = 'mwuk.longrange.view';
function groupsFor(data) {
  const sea = data?.seasonal;
  const has = (x) => !!x;
  return [
    { label: 'Outlooks', items: [
      { id: 'month', label: '1-month outlook', hint: sea?.next30 ? 'The next 30 days, and the calendar month ahead' : 'Cold or mild, dry or wet, calm or windy: the month ahead', disabled: !sea?.periods?.length },
      { id: 'season', label: '3-month outlook', hint: 'The three months ahead, and month by month', disabled: !sea?.periods?.length },
      { id: 'skill', label: 'How accurate are the outlooks?', hint: sea?.next30 ? 'How often they have been right, and how far out' : 'Tested on 15 years of real forecasts', disabled: !sea?.verification },
    ] },
    { label: 'Maps', items: [
      { id: 'map-t', label: 'Temperature chances (map)', hint: sea?.next30 ? 'The next 30 days, the months and the three months' : 'Month by month and the three months, UK and Europe', disabled: !sea?.months?.length },
      { id: 'map-p', label: 'Rain chances (map)', hint: sea?.next30 ? 'The next 30 days, the months and the three months' : 'Month by month and the three months, UK and Europe', disabled: !sea?.months?.length },
      { id: 'map-w', label: 'Wind chances (map)', hint: sea?.next30 ? 'The next 30 days, the months and the three months' : 'Month by month and the three months, UK and Europe', disabled: !sea?.months?.length },
      { id: 'week-t', label: 'Temperature week by week', hint: 'The next five weeks, and how sure each one is', disabled: !has(data?.weekly) },
      { id: 'week-p', label: 'Rain week by week', hint: 'The next five weeks, and how sure each one is', disabled: !has(data?.weekly) },
      { id: 'week-m', label: 'Pressure week by week', hint: 'The next five weeks, and how sure each one is', disabled: !has(data?.weekly) },
      { id: 'week-z', label: 'Upper air (500 hPa) week by week', hint: 'The next five weeks: ridges and troughs', disabled: !has(data?.weekly) },
    ] },
    { label: 'Drivers', items: [
      { id: 'vortex', label: 'The polar vortex', hint: 'Strong or weak, and the chance it breaks down: the next five weeks', disabled: !data?.vortex },
      { id: 'mjo', label: 'The MJO', hint: 'The tropics\' storms, and where they are heading: the next five weeks', disabled: !data?.mjo?.days?.length },
      { id: 'enso', label: 'El Niño and La Niña', hint: 'The Pacific sea temperature, eight months ahead', disabled: !data?.drivers?.enso },
      { id: 'sst', label: 'Sea temperatures', hint: 'Now and the next six months', disabled: !data?.drivers?.sst },
    ] },
    { label: 'Indices', items: [
      { id: 'nao', label: 'The NAO forecast', hint: 'The North Atlantic\'s westerlies, strong or blocked: the next five weeks', disabled: !data?.indices?.nao },
      { id: 'ao', label: 'The AO forecast', hint: 'Arctic air held back or let loose: the next five weeks', disabled: !data?.indices?.ao },
    ] },
  ];
}

export default function LongRange({ t, phone, style, onMap }) {
  const [data, err] = useLongRange();
  const touch = useMemo(() => typeof window !== 'undefined' && !!window.matchMedia?.('(hover: none)').matches, []);   // phones and tablets: press, not point
  const [view, setViewRaw] = useState(() => { try { return localStorage.getItem(VIEW_KEY) || 'month'; } catch { return 'month'; } });
  const setView = (id) => { setViewRaw(id); try { localStorage.setItem(VIEW_KEY, id); } catch { /* private mode */ } };
  const [sheet, setSheet] = useState(false);
  const [place, setPlace] = useState(REGIONS[0]);
  const places = place.id === 'pt' ? [...REGIONS, place] : REGIONS;
  const v = data?.vortex;
  const groups = useMemo(() => groupsFor(data), [data]);
  const allItems = groups.flatMap((g) => g.items);
  const cur = allItems.find((i) => i.id === view && !i.disabled) || allItems.find((i) => !i.disabled) || allItems[0];
  const card = { ...t.glass, borderRadius: t.flat ? t.rad?.(14) ?? 14 : 22, padding: phone ? '14px 14px 12px' : '16px 18px 14px', minWidth: 0 };
  const id = cur?.id;
  const sea = data?.seasonal;
  let body = null;
  if (data) {
    if (id === 'month' || id === 'season') body = <OutlookView sea={sea} t={t} phone={phone} span={id} place={place.id === 'pt' ? place : place} setPlace={setPlace} places={places} />;
    else if (id === 'skill') body = <SkillView sea={sea} t={t} phone={phone} />;
    else if (id?.startsWith('map-')) body = <ChanceMapsView sea={sea} t={t} phone={phone} varKey={id.slice(4)} place={place} setPlace={setPlace} />;
    else if (id?.startsWith('week-')) body = <WeeklyMaps key={id} t={t} phone={phone} data={data.weekly} varKey={id.slice(5)} place={place} setPlace={setPlace} places={places} />;
    else if (id === 'enso') body = <EnsoView t={t} phone={phone} e={data.drivers?.enso} />;
    else if (id === 'sst') body = <SeaView t={t} phone={phone} s={data.drivers?.sst} />;
    else if (id === 'nao' || id === 'ao') body = <IndexView key={id} t={t} phone={phone} d={data.indices} k={id} />;
    else if (id === 'vortex') body = <VortexView t={t} phone={phone} touch={touch} v={v} onMap={onMap} />;
    else if (id === 'mjo') body = <MjoView t={t} phone={phone} m={data.mjo} />;
  }
  return (
    <div className="md-noscroll md-long" style={{ ...style, overflowY: 'auto', display: 'grid', gap: 10, alignContent: 'start', borderRadius: t.flat ? 0 : 24,
      background: t.light ? 'rgba(226,235,245,0.94)' : 'rgba(6,11,20,0.94)', backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)' }}>
      {!data && (
        <div style={{ ...card, display: 'flex', gap: 10, alignItems: 'center', fontSize: 13, color: t.ink2 }}>
          {!err && <Loader2 className="animate-spin" style={{ width: 16, height: 16 }} />}{err || 'Loading the long-range charts…'}
        </div>
      )}
      {data && (
        <section style={{ ...card, maxWidth: 1180, width: '100%', justifySelf: 'center', boxSizing: 'border-box' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <div style={{ fontSize: phone ? 18 : 20, fontWeight: 850, letterSpacing: '-0.015em', color: t.ink }}>Long range</div>
            <LrPicker t={t} phone={phone} groups={groups} value={cur?.id} onChange={setView} open={sheet} setOpen={setSheet} />
          </div>
          {body}
        </section>
      )}
    </div>
  );
}
