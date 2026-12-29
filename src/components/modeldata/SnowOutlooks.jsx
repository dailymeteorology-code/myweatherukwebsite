/* Snow Watch: the outlook of each day watched (29 Dec 2026, the user: "add a outlook to the snow watch section for the snow"). The server makes them from
   every forecast at each update (server/snowwatch/outlook.js); they are drawn by the site's own outlook graphic, so that a level, a colour or a word means
   the same here as on the Snow Outlook. Side by side on a computer, one day at a time on a phone. */
import React, { useCallback, useState } from 'react';
import { CloudSnow, Expand } from 'lucide-react';
import OutlookGraphic, { pictureName, pictureOf } from '@/components/graphics/OutlookGraphic';
import PictureViewer from '@/components/graphics/PictureViewer';
import { GRAPHIC_H, GRAPHIC_W } from '@/components/graphics/outlookKit';
import { variantOf } from '@/lib/graphicVariants';
import { Choice } from './longrange/LrInfo';
import { Head, Save } from './snowParts';

const noon = (date) => new Date(`${date}T12:00:00Z`);
const longDay = (date) => noon(date).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'long', day: 'numeric', month: 'long' });
const shortDay = (date) => noon(date).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' });
const COLOUR = Object.fromEntries(variantOf('risk').levels.map((l) => [l.short, l.color]));

function Day({ t, phone, d }) {
  const [open, setOpen] = useState(false), shut = useCallback(() => setOpen(false), []);
  return (
    <article style={{ minWidth: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 9, alignContent: 'start' }}>
      <header>
        {!phone && <b style={{ display: 'block', fontSize: 13.5, color: t.ink2 }}>{longDay(d.date)}</b>}
        <p style={{ margin: '1px 0 0', fontSize: 15, fontWeight: 800, lineHeight: 1.3, color: t.ink, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          {d.expected ? <i aria-hidden="true" style={{ width: 13, height: 13, borderRadius: 4, marginTop: 3.5, flexShrink: 0, background: COLOUR[d.level], boxShadow: '0 0 0 1px rgba(0,0,0,0.25)' }} /> : <CloudSnow aria-hidden="true" size={18} style={{ flexShrink: 0, marginTop: 1, color: t.ink2 }} />}{d.headline}
        </p>
      </header>
      {d.doc && (
        <div style={{ position: 'relative' }}>
          <OutlookGraphic doc={d.doc} text={d.text} />
          <button type="button" onClick={() => setOpen(true)} aria-label="Open the graphic large" title="Open the graphic large" style={{ position: 'absolute', inset: 0, border: 'none', background: 'none', padding: 0, cursor: 'zoom-in', borderRadius: 18 }}>
            <span aria-hidden="true" style={{ position: 'absolute', right: 10, top: 10, width: 32, height: 32, borderRadius: 9, display: 'grid', placeItems: 'center', background: 'rgba(8,12,28,0.62)', color: '#fff' }}><Expand size={16} /></span>
          </button>
        </div>
      )}
      <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5, color: t.ink3 }}>{d.expected ? d.text : d.text.split('. ').slice(1).join('. ') || d.text}</p>
      {d.doc && <div><Save t={t} quiet name="Download" make={async () => [await pictureOf(d.doc), pictureName(d.doc)]} /></div>}
      {open && <PictureViewer label={d.text} title={d.headline} name={pictureName(d.doc)} ratio={GRAPHIC_W / GRAPHIC_H} make={() => pictureOf(d.doc)} live={() => <OutlookGraphic doc={d.doc} text={d.text} />} onClose={shut} />}
    </article>
  );
}

export default function SnowOutlooks({ t, phone, outlook }) {
  const days = outlook.days, [at, setAt] = useState(null);
  /* on a phone the first day with snow in it, until another is chosen */
  const one = days.find((d) => d.date === at) || days.find((d) => d.expected) || days[0], shown = phone ? [one] : days;
  return (
    <div>
      <Head t={t} phone={phone} title="Snow Watch outlook" sub="Where snow could fall and settle, from all the forecasts together" />
      {phone && days.length > 1 && <div style={{ margin: '2px 0 12px' }}><Choice t={t} label="Day" value={one.date} onChange={setAt} items={days.map((d) => [d.date, shortDay(d.date)])} /></div>}
      <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0, 1fr)' : 'repeat(auto-fit, minmax(min(430px, 100%), 1fr))', gap: phone ? 24 : '26px 34px', alignItems: 'start' }}>
        {shown.map((d) => <Day key={d.date} t={t} phone={phone} d={d} />)}
      </div>
    </div>
  );
}
