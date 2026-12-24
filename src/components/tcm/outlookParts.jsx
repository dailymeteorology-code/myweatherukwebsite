/* The pieces the Thunderstorm Outlook, the Snow Outlook and their archives share (9 Dec 2026): the look (flat on
   computers, the app's grouped cards on phones, light and dark), UK dates and times, and one day's outlook as a card:
   the graphic when there was a real chance of it, otherwise one plain line and no graphic.

   The outlooks themselves are made on the server: thunderstorms once per TCM NOVA Main Run (server/tcmOutlook.js),
   snow once per run of MWUK FROST (server/snowOutlook.js, 24 Dec 2026). Since 24 December 2026 what they show is kept
   and drawn here in the hand-made graphic (graphics/OutlookGraphic); those from before are pictures. */
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CloudLightning, CloudSnow, Sun, Download, Loader2 } from 'lucide-react';
import OutlookGraphic, { pictureName, pictureOf } from '@/components/graphics/OutlookGraphic';
import PictureViewer from '@/components/graphics/PictureViewer';
import { GRAPHIC_H, GRAPHIC_W, STORM_LEVELS, saveBlob } from '@/components/graphics/outlookKit';
import { RISKS } from '@/lib/stormRisk';
import { variantOf } from '@/lib/graphicVariants';

const UK = 'Europe/London';
const F_LONG = new Intl.DateTimeFormat('en-GB', { timeZone: UK, weekday: 'long', day: 'numeric', month: 'long' });
const F_SHORT = new Intl.DateTimeFormat('en-GB', { timeZone: UK, weekday: 'short', day: 'numeric', month: 'short' });
const F_MONTH = new Intl.DateTimeFormat('en-GB', { timeZone: UK, month: 'long', year: 'numeric' });
const F_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: UK, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const F_KEY = new Intl.DateTimeFormat('en-CA', { timeZone: UK, year: 'numeric', month: '2-digit', day: '2-digit' });

export const noon = (date) => new Date(`${date}T12:00:00Z`);
export const longDay = (date) => F_LONG.format(noon(date));
export const shortDay = (date) => F_SHORT.format(noon(date));
export const monthOf = (date) => F_MONTH.format(noon(date));
export const ukToday = () => F_KEY.format(new Date());
/** "today 17:05", "yesterday 21:10", "Tue 17 Nov 17:05" */
export function madeAt(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const k = F_KEY.format(d), now = Date.now();
  const day = k === F_KEY.format(new Date(now)) ? 'today' : k === F_KEY.format(new Date(now - 864e5)) ? 'yesterday' : F_SHORT.format(d);
  return `${day} ${F_TIME.format(d)}`;
}
/** which day of the three the outlook was made for, in words */
export function dayWord(date) {
  const t = ukToday();
  if (date === t) return 'Today';
  if (date === F_KEY.format(new Date(noon(t).getTime() + 864e5))) return 'Tomorrow';
  return F_LONG.format(noon(date)).split(' ')[0];
}
export const LEAD_WORDS = ['Made on the day', 'Made the day before', 'Made two days before', 'Made three days before'];

/* the storm map's six risk levels in the colours of the graphic's key; and the three steps of the chance the outlooks before 24 December 2026 went by */
export const LEVEL_COLOUR = { ...Object.fromEntries(STORM_LEVELS.map((l) => [l.short, l.color])), low: '#facc15', medium: '#fb923c', high: '#ef4444' };
export const LEVEL_NAME = { ...Object.fromEntries(RISKS.map((r) => [r.key, `${r.word} risk`])), low: 'Low chance', medium: 'Medium chance', high: 'High chance' };

/* the two outlooks: their names, addresses, the model they come from, and their levels as the graphic's key has them. The snow levels are said by
   what they mean: MWUK FROST's own map has names of its own for its four */
const SNOW_WORDS = { 'V LOW': 'Isolated snow', LOW: 'Sleet or snow', MRGL: 'Falling snow', SLGT: 'Some snow settling', MOD: 'Disruptive snow', HIGH: 'Significant snow' };
export const OUTLOOKS = {
  storm: { name: 'Thunderstorms', title: 'Thunderstorm Outlook', page: 'TCMOutlook', archive: 'TCMOutlookArchive', api: 'tcm-outlook', model: 'TCM NOVA', modelPage: 'TCMNova', Icon: CloudLightning,
    colour: LEVEL_COLOUR, words: LEVEL_NAME, low: 'low', every: 'Every Thunderstorm Outlook, day by day, with what was said two days before, the day before and on the day.', first: 'The first outlooks arrive with the next TCM NOVA Main Run.', none: 'No thunderstorms expected' },
  snow: { name: 'Snow', title: 'Snow Outlook', page: 'SnowOutlook', archive: 'SnowOutlookArchive', api: 'snow-outlook', model: 'MWUK FROST', modelPage: 'TCMFrost', Icon: CloudSnow,
    colour: Object.fromEntries(variantOf('risk').levels.map((l) => [l.short, l.color])), words: SNOW_WORDS, low: 'V LOW', every: 'Every Snow Outlook, day by day, with what was said two days before, the day before and on the day.', first: 'The first outlooks arrive with the next MWUK FROST run.', none: 'No snow expected' },
};

export const graphicUrl = (name) => `/api/tcm-outlook/graphic/${encodeURIComponent(name)}`;

export async function getJson(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

export function usePhone() {
  const q = '(max-width: 767.98px)';
  const [phone, setPhone] = useState(() => (typeof window !== 'undefined' ? window.matchMedia(q).matches : false));
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setPhone(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return phone;
}

/* the outlooks' two maps (24 Dec 2026): the UK and Ireland, and the part of Europe where the event is. The address says which (?area=europe) */
const OUTLOOK_AREAS = [['uk', 'UK & Ireland'], ['europe', 'Europe']];
export function useOutlookArea() {
  const [params, setParams] = useSearchParams(), area = params.get('area') === 'europe' ? 'europe' : 'uk';
  const pick = useCallback((a) => setParams((p) => { const q = new URLSearchParams(p); if (a === 'europe') q.set('area', a); else q.delete('area'); return q; }, { replace: true }), [setParams]);
  return [area, pick];
}
/** An outlook's address for an area, and a page's. */
export const outlookApi = (what, area, kind = 'storm') => `/api/${OUTLOOKS[kind].api}/${what}${area === 'europe' ? '?region=europe' : ''}`;
export const outlookPage = (page, area) => `/${page}${area === 'europe' ? '?area=europe' : ''}`;
/** What the outlook is of, and where: two switches side by side. `page`: 'page' or 'archive', which the first one stays on. */
export function OutlookSwitches({ kind, page = 'page', area, onArea }) {
  const go = useNavigate();
  return (
    <div className="ol-segs">
      <div className="ol-seg" role="radiogroup" aria-label="Outlook">
        {Object.entries(OUTLOOKS).map(([id, o]) => <button key={id} type="button" role="radio" aria-checked={kind === id} onClick={() => { if (id !== kind) go(outlookPage(o[page], area), { replace: true }); }}>{o.name}</button>)}
      </div>
      <div className="ol-seg" role="radiogroup" aria-label="Area">
        {OUTLOOK_AREAS.map(([id, name]) => <button key={id} type="button" role="radio" aria-checked={area === id} onClick={() => onArea(id)}>{name}</button>)}
      </div>
    </div>
  );
}

/* the graphic of an outlook, its large view and its download */
function DrawnOutlook({ issue, phone }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false), { doc } = issue;
  const shut = useCallback(() => setOpen(false), []);
  /* a phone shares it from the large view; a computer simply saves it */
  const save = async () => {
    if (phone) { setOpen(true); return; }
    setBusy(true); setFailed(false);
    try { saveBlob(await pictureOf(doc), pictureName(doc)); } catch (e) { console.warn('[outlook]', e?.message || e); setFailed(true); }
    setBusy(false);
  };
  return (
    <>
      <OutlookGraphic doc={doc} text={issue.text} onOpen={() => setOpen(true)} />
      <p className="ol-text">{issue.text}</p>
      <div className="ol-foot">
        <span className="ol-made">{failed ? 'The picture could not be made just now.' : `Made ${madeAt(issue.made_utc)}`}</span>
        <button type="button" className="ol-dl" onClick={save} disabled={busy}>
          {busy ? <Loader2 className="ol-spin" aria-hidden="true" /> : <Download aria-hidden="true" />}{busy ? 'Making the picture…' : phone ? 'Share or save' : 'Download'}
        </button>
      </div>
      {open && <PictureViewer label={issue.text} title={issue.headline} name={pictureName(doc)} ratio={GRAPHIC_W / GRAPHIC_H} make={() => pictureOf(doc)} live={() => <OutlookGraphic doc={doc} text={issue.text} />} onClose={shut} />}
    </>
  );
}

/** One day's outlook: the graphic, or one line when nothing much is expected. */
export function OutlookCard({ issue, title, sub, phone = false, kind = 'storm' }) {
  const own = OUTLOOKS[kind], Quiet = kind === 'snow' && issue?.peak_pct >= 5 ? CloudSnow : Sun;
  if (!issue || issue.missing) {
    return (
      <article className="ol-card is-none">
        <header className="ol-card-head"><h3>{title}</h3>{sub && <small>{sub}</small>}</header>
        <p className="ol-none">No outlook has been made for this day yet.</p>
      </article>
    );
  }
  if (!issue.expected) {
    return (
      <article className="ol-card is-none">
        <header className="ol-card-head"><h3>{title}</h3>{sub && <small>{sub}</small>}</header>
        <p className="ol-quiet"><Quiet aria-hidden="true" />{kind === 'snow' || issue.v >= 2 ? issue.headline : 'No thunderstorms expected'}</p>
        {(kind === 'snow' || issue.v >= 2) && issue.peak_pct >= 3 && <p className="ol-text">{issue.text.split('. ').slice(1).join('. ')}</p>}
        <p className="ol-made">{`Made ${madeAt(issue.made_utc)}`}</p>
      </article>
    );
  }
  const colour = own.colour[issue.level] || own.colour[own.low];
  return (
    <article className="ol-card is-risk" style={{ '--lv': colour }}>
      <header className="ol-card-head"><h3>{title}</h3>{sub && <small>{sub}</small>}</header>
      <p className="ol-level"><own.Icon aria-hidden="true" />{own.words[issue.level] || own.words[own.low]}</p>
      {issue.doc ? <DrawnOutlook issue={issue} phone={phone} /> : (
        <>
          {issue.graphic && (
            <a className="ol-pic" href={graphicUrl(issue.graphic)} target="_blank" rel="noreferrer" title="Open the graphic full size">
              <img src={graphicUrl(issue.graphic)} alt={issue.text} loading="lazy" width="1080" height="1920" />
            </a>
          )}
          <p className="ol-text">{issue.text}</p>
          <div className="ol-foot">
            <span className="ol-made">{`Made ${madeAt(issue.made_utc)}`}</span>
            {issue.graphic && <a className="ol-dl" href={graphicUrl(issue.graphic)} download={`thunderstorm-outlook-${issue.graphic}`}><Download aria-hidden="true" />Download</a>}
          </div>
        </>
      )}
    </article>
  );
}

export const OUTLOOK_CSS = `
.ol-page { --ol-ink: #f5f7fb; --ol-ink2: rgba(235,238,245,0.68); --ol-ink3: rgba(235,238,245,0.42);
  --ol-cell: rgba(255,255,255,0.045); --ol-line: rgba(255,255,255,0.1); --ol-press: rgba(255,255,255,0.07); --ol-accent: #7dd3fc; --ol-back: #0b1220;
  color: var(--ol-ink); min-height: 70vh; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui, sans-serif; }
.ol-page.ol-light { --ol-ink: #0b1220; --ol-ink2: rgba(30,41,59,0.74); --ol-ink3: rgba(30,41,59,0.48);
  --ol-cell: #ffffff; --ol-line: rgba(15,23,42,0.1); --ol-press: rgba(15,23,42,0.04); --ol-accent: #0369a1; --ol-back: #ffffff; }
.ol-page *, .ol-page *::before, .ol-page *::after { box-sizing: border-box; }
.ol-wrap { max-width: 1440px; margin: 0 auto; padding: 28px 24px 56px; }
.ol-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.ol-head h1 { margin: 0; font-size: 2rem; line-height: 1.15; font-weight: 750; letter-spacing: -0.02em; }
.ol-head p { margin: 6px 0 0; max-width: 720px; font-size: .95rem; line-height: 1.5; color: var(--ol-ink2); }
.ol-links { display: flex; gap: 8px; flex-wrap: wrap; }
.ol-link { display: inline-flex; align-items: center; gap: 7px; min-height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--ol-line);
  background: var(--ol-cell); color: var(--ol-ink); font: inherit; font-size: .9rem; font-weight: 600; text-decoration: none; cursor: pointer; }
.ol-link:hover { background: var(--ol-press); }
.ol-link svg { width: 16px; height: 16px; }
.ol-segs { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 18px; }
.ol-seg { display: inline-flex; gap: 2px; padding: 3px; border-radius: 11px; border: 1px solid var(--ol-line); background: var(--ol-cell); }
.ol-seg button { min-height: 36px; padding: 0 16px; border: 0; border-radius: 8px; background: none; color: var(--ol-ink2); font: inherit; font-size: .9rem; font-weight: 650; cursor: pointer; }
.ol-seg button:hover { color: var(--ol-ink); }
.ol-seg button[aria-checked=true] { background: var(--ol-ink); color: var(--ol-back); }
.ol-seg button:focus-visible { outline: 2px solid #0a84ff; outline-offset: 2px; }
.ol-page.is-phone .ol-segs { flex-direction: column; gap: 8px; margin-top: 14px; }
.ol-page.is-phone .ol-seg { display: flex; }
.ol-page.is-phone .ol-seg button { flex: 1; min-height: 40px; padding: 0 4px; font-size: .84rem; }
.ol-note { margin: 18px 0 0; padding: 14px 16px; border-radius: 12px; border: 1px solid var(--ol-line); background: var(--ol-cell); font-size: .92rem; color: var(--ol-ink2); line-height: 1.5; }
/* the days in their order; one with a graphic gets the room for it, one without only what its line needs */
.ol-days { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 22px; align-items: flex-start; }
.ol-days > .ol-card.is-risk { flex: 1 1 400px; max-width: 668px; }
.ol-days > .ol-card.is-none { flex: 1 1 240px; max-width: 360px; }
.ol-days.is-quiet > .ol-card { max-width: none; }
.ol-card { border: 1px solid var(--ol-line); background: var(--ol-cell); border-radius: 14px; padding: 14px; min-width: 0; }
.ol-days > .ol-card.is-risk, .ol-issues > .ol-card.is-risk { content-visibility: auto; contain-intrinsic-size: auto 760px; }
.og-open { position: absolute; inset: 0; width: 100%; height: 100%; padding: 0; border: 0; background: none; border-radius: inherit; cursor: zoom-in; }
.ol-card.is-risk { border-color: color-mix(in srgb, var(--lv) 45%, var(--ol-line)); }
.ol-card-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.ol-card-head h3 { margin: 0; font-size: 1.12rem; font-weight: 720; letter-spacing: -0.01em; }
.ol-card-head small { font-size: .82rem; color: var(--ol-ink3); text-align: right; }
.ol-level { display: inline-flex; align-items: center; gap: 7px; margin: 8px 0 10px; padding: 4px 10px 4px 8px; border-radius: 99px; font-size: .84rem; font-weight: 700;
  color: var(--ol-ink); background: color-mix(in srgb, var(--lv) 22%, transparent); border: 1px solid color-mix(in srgb, var(--lv) 55%, transparent); }
.ol-level svg { width: 15px; height: 15px; color: var(--lv); }
.ol-pic { display: block; border-radius: 10px; overflow: hidden; background: #0a3558; aspect-ratio: 1080 / 1920; }
.ol-pic img { display: block; width: 100%; height: 100%; object-fit: cover; }
.ol-text { margin: 12px 0 0; font-size: .95rem; line-height: 1.5; }
.ol-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 10px; }
.ol-made { margin: 0; font-size: .82rem; color: var(--ol-ink3); }
.ol-dl { display: inline-flex; align-items: center; gap: 6px; padding: 0; border: 0; background: none; font: inherit; font-size: .85rem; font-weight: 650; color: var(--ol-accent); text-decoration: none; cursor: pointer; }
.ol-dl:disabled { opacity: .7; cursor: default; }
.ol-dl svg { width: 15px; height: 15px; }
.ol-spin { animation: ol-spin 1s linear infinite; }
@keyframes ol-spin { to { transform: rotate(360deg); } }
.ol-quiet { display: flex; align-items: center; gap: 10px; margin: 14px 0 6px; font-size: 1.05rem; font-weight: 650; }
.ol-quiet svg { width: 22px; height: 22px; color: #fbbf24; flex: none; }
.ol-none { margin: 14px 0 4px; font-size: .95rem; color: var(--ol-ink2); }
.ol-rule { margin: 26px 2px 0; font-size: .85rem; line-height: 1.55; color: var(--ol-ink3); max-width: 860px; }
.ol-error { margin-top: 22px; padding: 16px; border-radius: 12px; border: 1px solid var(--ol-line); background: var(--ol-cell); color: var(--ol-ink2); }

/* the archive */
.ol-arch { display: grid; grid-template-columns: minmax(280px, 360px) minmax(0, 1fr); gap: 18px; margin-top: 22px; align-items: start; }
.ol-list { border: 1px solid var(--ol-line); background: var(--ol-cell); border-radius: 14px; overflow: hidden; }
.ol-month { margin: 0; padding: 10px 14px 6px; font-size: .78rem; font-weight: 750; letter-spacing: .08em; text-transform: uppercase; color: var(--ol-ink3); }
.ol-row { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 54px; padding: 8px 14px; border: 0; border-top: 1px solid var(--ol-line);
  background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.ol-row:hover { background: var(--ol-press); }
.ol-row.is-on { background: color-mix(in srgb, var(--ol-accent) 12%, transparent); }
.ol-dot { flex: none; width: 12px; height: 12px; border-radius: 50%; background: var(--ol-line); }
.ol-row-main { flex: 1; min-width: 0; }
.ol-row-main b { display: block; font-size: .95rem; font-weight: 650; }
.ol-row-main span { display: block; font-size: .84rem; color: var(--ol-ink2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ol-issues { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr)); gap: 16px; align-items: start; }
.ol-detail h2 { margin: 0 0 12px; font-size: 1.3rem; font-weight: 720; letter-spacing: -0.015em; }
.ol-empty { padding: 22px 16px; color: var(--ol-ink2); font-size: .95rem; }

/* phones: the app's look, one column */
.ol-page.is-phone .ol-wrap { padding: 14px 14px calc(88px + env(safe-area-inset-bottom, 0px)); }
.ol-page.is-phone .ol-head h1 { font-size: 1.9rem; }
.ol-page.is-phone .ol-arch { grid-template-columns: minmax(0, 1fr); gap: 14px; }
.ol-page.is-phone .ol-days { flex-direction: column; align-items: stretch; flex-wrap: nowrap; gap: 14px; }
.ol-page.is-phone .ol-days > .ol-card { flex: none; max-width: none; }
.ol-page.is-phone .ol-dl { min-height: 40px; }
.ol-page.is-phone .ol-card, .ol-page.is-phone .ol-list { border-radius: 16px; }
.ol-page.is-phone .ol-issues { grid-template-columns: minmax(0, 1fr); }
.ol-link:focus-visible, .ol-row:focus-visible, .ol-pic:focus-visible, .ol-dl:focus-visible, .og-open:focus-visible { outline: 2px solid #0a84ff; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .ol-spin { animation-duration: 3s; } }
`;
