/* Active Graphics (31 Dec 2026, the user: "create a new active Graphics page, where all my active graphics show, have the same or even better
   tool as on the hub page for when I upload graphics there").

   Every MyWeatherUK graphic in force, large, then those whose time has yet to start. An update stands in place of the forecast it updates,
   which can be opened from it. The page looks again every minute, and a graphic leaves by itself when its time is up. Its times are the UK's
   clock wherever it is read.
   For the admin the whole page takes pictures: dropped anywhere, pasted or chosen, one or several (graphics/useGraphicPublisher.jsx, the
   home page's tool), and each graphic can be edited, given more time, ended or archived where it stands.
   Addresses: /ActiveGraphics, ?g=<id> opens one graphic, ?add=1 opens the sheet (the admin overview's button). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Archive, CalendarClock, ChevronDown, ChevronRight, Clock3, CloudSun, Edit2, ImagePlus, Loader2, MapPin, Maximize2, Plus, RefreshCw, Share2, Upload,
} from 'lucide-react';
import { mwuk } from '@/api/mwuk';
import { useTheme } from '@/components/ThemeContext';
import { ThunderstormRisks, GraphicLevelPill } from '@/components/graphics/GraphicMeta';
import { CONDITION_CONFIG, DEFAULT_CFG, RichText, condsOf, levelsOf } from '@/components/graphics/graphicParts';
import { activeGraphics, momentOf, placeName, progressOf } from '@/components/graphics/graphicForm';
import useGraphicPublisher from '@/components/graphics/useGraphicPublisher';
import GraphicViewer from '@/components/graphics/GraphicViewer';
import ForecastFurtherInfo from '@/components/ForecastFurtherInfo';
import { plainText, richTextCss } from '@/lib/cleanHtml';
import { sized, sizedSet } from '@/lib/sizedImage';

const WHEN = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const at = (v) => { const t = typeof v === 'number' ? v : momentOf(v); return t == null ? '' : WHEN.format(t); };
const H = 36e5;

const CSS = `
.ag-page { --glass-fill: rgba(255,255,255,.055); --glass-fill-strong: rgba(255,255,255,.1); --glass-hairline: rgba(255,255,255,.11); --glass-highlight: rgba(255,255,255,.15);
  --glass-shadow: 0 1px 2px rgba(0,0,0,.3), 0 18px 44px -14px rgba(0,0,0,.6); --ink-1: #f2f6fc; --ink-2: #a9b9ce; --ink-3: #8496ad; --page-bg: #070c16; --accent: #56b6f5; --on-accent: #04121f;
  --amb-a: rgba(14,165,233,.28); --amb-b: rgba(129,140,248,.22); --tint: rgba(56,189,248,.14); --bad: #f87171;
  position: relative; min-height: 100vh; background: var(--page-bg); color: var(--ink-1);
  font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Segoe UI Variable Display', 'Segoe UI', Inter, Roboto, sans-serif; -webkit-font-smoothing: antialiased; }
.ag-page.is-light { --glass-fill: rgba(255,255,255,.7); --glass-fill-strong: rgba(255,255,255,.92); --glass-hairline: rgba(15,23,42,.09); --glass-highlight: rgba(255,255,255,.92);
  --glass-shadow: 0 1px 2px rgba(15,23,42,.05), 0 18px 40px -14px rgba(15,23,42,.2); --ink-1: #0b1220; --ink-2: #44556a; --ink-3: #5d6f85; --page-bg: #eef3fb; --accent: #1668b3; --on-accent: #fff;
  --amb-a: rgba(14,165,233,.22); --amb-b: rgba(129,140,248,.18); --tint: rgba(2,132,199,.1); --bad: #c81e1e; }
.ag-amb { position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }
.ag-amb i { position: absolute; display: block; width: 68vw; height: 68vw; border-radius: 50%; }
.ag-amb i:nth-child(1) { top: -24vw; left: -20vw; background: radial-gradient(circle, var(--amb-a), transparent 62%); }
.ag-amb i:nth-child(2) { top: 16vh; right: -24vw; background: radial-gradient(circle, var(--amb-b), transparent 62%); }
.ag-wrap { position: relative; z-index: 1; max-width: 1280px; margin: 0 auto; padding: 0 16px 72px; }
.ag-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px 24px; flex-wrap: wrap; padding: clamp(22px, 4.4vw, 44px) 0 clamp(16px, 2.6vw, 26px); }
.ag-head h1 { margin: 0; font-size: clamp(2rem, 6vw, 3.4rem); font-weight: 750; letter-spacing: -.035em; line-height: 1.04; }
.ag-head p { margin: 9px 0 0; font-size: clamp(.95rem, 1.6vw, 1.05rem); line-height: 1.5; color: var(--ink-2); }
.ag-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ag-btn { display: inline-flex; align-items: center; justify-content: center; gap: 7px; min-height: 40px; padding: 0 15px; border-radius: 13px; cursor: pointer; font: inherit; font-size: .88rem; font-weight: 620; text-decoration: none; white-space: nowrap;
  color: var(--ink-1); background: var(--glass-fill-strong); border: 1px solid var(--glass-hairline); transition: filter .15s, background .15s; }
.ag-btn:hover { filter: brightness(1.08); } .ag-btn:disabled { opacity: .5; cursor: default; }
.ag-btn.is-main { color: var(--on-accent); background: var(--accent); border-color: transparent; }
.ag-btn svg { width: 15px; height: 15px; flex-shrink: 0; }
.ag-btn:focus-visible, .ag-shot:focus-visible, .ag-chip:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.ag-chips { display: flex; flex-wrap: wrap; gap: 7px; margin-bottom: 18px; }
.ag-chip { display: inline-flex; align-items: center; gap: 7px; min-height: 36px; padding: 0 14px; border-radius: 99px; cursor: pointer; font: inherit; font-size: .85rem; font-weight: 600; color: var(--ink-2); background: var(--glass-fill); border: 1px solid var(--glass-hairline); }
.ag-chip[aria-pressed='true'] { color: var(--page-bg); background: var(--ink-1); }
.ag-chip i, .ag-tag i { width: 8px; height: 8px; border-radius: 99px; flex-shrink: 0; }
.ag-h2 { display: flex; align-items: baseline; gap: 10px; margin: 34px 2px 14px; font-size: clamp(1.2rem, 2.4vw, 1.5rem); font-weight: 680; letter-spacing: -.02em; }
.ag-h2:first-child { margin-top: 4px; } .ag-h2 span { font-size: .86rem; font-weight: 550; letter-spacing: 0; color: var(--ink-3); }
.ag-page section + section { margin-top: 44px; }
.ag-glass { position: relative; border-radius: 26px; background: var(--glass-fill); border: 1px solid var(--glass-hairline); -webkit-backdrop-filter: blur(22px) saturate(180%); backdrop-filter: blur(22px) saturate(180%); box-shadow: var(--glass-shadow), inset 0 1px 0 var(--glass-highlight); }
.ag-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 370px), 1fr)); gap: 20px; align-items: start; }
.ag-card { display: flex; flex-direction: column; min-width: 0; }
.ag-media { padding: 10px 10px 0; }
.ag-shot { position: relative; display: block; width: 100%; padding: 0; border: 0; border-radius: 18px; overflow: hidden; cursor: zoom-in; background: rgba(0,0,0,.16); }
.ag-shot img { display: block; width: 100%; height: auto; }
.ag-shot.is-none { display: grid; place-items: center; aspect-ratio: 4 / 5; cursor: default; color: var(--ink-3); }
.ag-body { display: flex; flex-direction: column; gap: 13px; padding: 16px 18px 18px; min-width: 0; }
.ag-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.ag-tag { display: inline-flex; align-items: center; gap: 6px; padding: 4px 11px; border-radius: 99px; font-size: .78rem; font-weight: 600; white-space: nowrap; background: var(--glass-fill-strong); border: 1px solid var(--glass-hairline); }
.ag-title { margin: 0; font-size: 1.24rem; font-weight: 700; letter-spacing: -.02em; line-height: 1.22; text-wrap: balance; overflow-wrap: break-word; }
.ag-time b { display: flex; align-items: center; gap: 8px; font-size: .95rem; font-weight: 650; } .ag-time b svg { width: 16px; height: 16px; color: var(--accent); flex-shrink: 0; }
.ag-time b.is-bad, .ag-time b.is-bad svg { color: var(--bad); }
.ag-time small { display: block; margin-top: 3px; font-size: .82rem; line-height: 1.45; color: var(--ink-2); }
.ag-bar { height: 5px; margin-top: 9px; border-radius: 99px; overflow: hidden; background: color-mix(in srgb, var(--ink-3) 28%, transparent); } .ag-bar i { display: block; height: 100%; border-radius: 99px; background: var(--accent); }
.ag-desc { font-size: .93rem; line-height: 1.6; color: var(--ink-2); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; } .ag-desc.is-open { display: block; }
.ag-link { align-self: flex-start; margin-top: -7px; padding: 0; border: 0; background: none; font: inherit; font-size: .87rem; font-weight: 650; color: var(--accent); cursor: pointer; }
.ag-locs { display: flex; gap: 8px; font-size: .88rem; line-height: 1.5; color: var(--ink-2); } .ag-locs svg { width: 15px; height: 15px; flex-shrink: 0; margin-top: 3px; }
.ag-note { padding: 10px 13px; border-radius: 14px; font-size: .88rem; line-height: 1.5; background: var(--tint); border: 1px solid var(--glass-hairline); } .ag-note b { display: block; font-size: .8rem; color: var(--ink-2); }
.ag-more summary { display: flex; align-items: center; gap: 6px; cursor: pointer; list-style: none; font-size: .87rem; font-weight: 620; color: var(--ink-2); } .ag-more summary::-webkit-details-marker { display: none; }
.ag-more summary svg { width: 15px; height: 15px; transition: transform .15s; } .ag-more[open] summary svg { transform: rotate(180deg); }
.ag-old { display: flex; align-items: center; gap: 11px; width: 100%; margin-top: 8px; padding: 7px; border-radius: 14px; text-align: left; font: inherit; color: inherit; cursor: pointer; background: var(--glass-fill); border: 1px solid var(--glass-hairline); }
.ag-old img { width: 44px; height: 58px; border-radius: 9px; object-fit: cover; object-position: top; flex-shrink: 0; } .ag-old b { display: block; font-size: .87rem; font-weight: 620; line-height: 1.3; } .ag-old span span { font-size: .79rem; color: var(--ink-3); }
.ag-own { display: grid; gap: 8px; padding-top: 13px; border-top: 1px solid var(--glass-hairline); } .ag-own .ag-btn { min-height: 36px; padding: 0 12px; font-size: .82rem; } .ag-own > span { font-size: .78rem; font-weight: 600; color: var(--ink-3); }
.ag-one { max-width: 1120px; }
@media (min-width: 760px) { .ag-two { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (min-width: 900px) {
  .ag-one .ag-card { display: grid; grid-template-columns: minmax(0, 1.08fr) minmax(0, 1fr); align-items: start; } .ag-one .ag-media { padding: 14px; } .ag-one .ag-body { padding: 24px 26px 26px 10px; gap: 16px; }
  .ag-one .ag-title { font-size: 1.8rem; line-height: 1.14; } .ag-one .ag-desc { -webkit-line-clamp: 12; }
}
.ag-empty { display: flex; flex-direction: column; align-items: center; gap: 9px; padding: clamp(36px, 7vw, 64px) 22px; text-align: center; color: var(--ink-2); } .ag-empty > svg { width: 34px; height: 34px; color: var(--ink-3); } .ag-empty b { font-size: 1.14rem; color: var(--ink-1); } .ag-empty span { max-width: 46ch; line-height: 1.5; } .ag-empty .ag-btn { margin-top: 9px; }
.ag-drop { display: flex; align-items: center; justify-content: center; gap: 13px; width: 100%; margin-bottom: 22px; padding: 17px; border-radius: 22px; cursor: pointer; font: inherit; text-align: left; color: var(--ink-1); background: var(--glass-fill); border: 1.5px dashed color-mix(in srgb, var(--ink-3) 70%, transparent); }
.ag-drop:hover { border-color: var(--accent); } .ag-drop > svg { width: 24px; height: 24px; color: var(--accent); flex-shrink: 0; } .ag-drop b { display: block; font-size: .97rem; font-weight: 650; } .ag-drop span span { font-size: .84rem; color: var(--ink-3); }
.ag-over { position: fixed; inset: 0; z-index: 75; display: grid; place-items: center; padding: 22px; pointer-events: none; background: rgba(4,10,20,.62); } .ag-over div { display: grid; justify-items: center; gap: 10px; padding: 40px 50px; border-radius: 30px; border: 2px dashed #7cc8ff; color: #fff; background: rgba(10,20,36,.86); font-size: 1.2rem; font-weight: 680; text-align: center; } .ag-over svg { width: 36px; height: 36px; color: #7cc8ff; }
@media (pointer: coarse) { .ag-drop { display: none; } }   /* nothing to drop or paste there: Add graphic chooses them */
@media (max-width: 640px) { .ag-body .ag-row .ag-btn { padding: 0 12px; } .ag-head .ag-row { width: 100%; } .ag-head .ag-btn { flex: 1; } .ag-one .ag-body .ag-title { font-size: 1.4rem; } }
${richTextCss('.ag-desc', '.ag-page.is-light', '.ag-page:not(.is-light)')}
`;

/* how long, in words: "5 h 20 min", "3 days" */
function span(ms) {
  const m = Math.max(1, Math.round(ms / 6e4)), h = Math.floor(m / 60);
  if (h >= 48) return `${Math.round(h / 24)} days`;
  return h ? `${h} h${m % 60 && h < 10 ? ` ${m % 60} min` : ''}` : `${m} min`;
}

function Times({ g, soon, now }) {
  const from = momentOf(g.in_force_from), to = momentOf(g.expires_at), done = soon ? null : progressOf(g, now), short = !soon && to != null && to - now < 3 * H;
  const issued = Date.parse(g.created_date || '') || null, changed = Date.parse(g.updated_date || '') || null;
  return (
    <div className="ag-time">
      <b className={short ? 'is-bad' : undefined}>
        {soon ? <CalendarClock /> : <Clock3 />}
        <span>{soon ? `Starts in ${span(from - now)}` : to == null ? 'In force' : `Ends in ${span(to - now)}`}</span>
      </b>
      <small>{from != null ? (to != null ? `From ${at(from)} until ${at(to)}` : `From ${at(from)}`) : to != null ? `Until ${at(to)}` : 'Until further notice'}</small>
      {done != null && <div className="ag-bar" aria-hidden="true"><i style={{ width: `${Math.round(done * 100)}%` }} /></div>}
      {issued && <small>{changed && changed - issued > 6e4 ? `Issued ${at(issued)}, changed ${at(changed)}` : `Issued ${at(issued)}`}</small>}
    </div>
  );
}

function Card({ item, now, eager, isOwner, tool, onOpen, onInfo }) {
  const { graphic: g, earlier, soon } = item;
  const [more, setMore] = useState(false);
  const places = (g.locations_impacted || []).map(placeName).filter(Boolean), long = plainText(g.description).length > 260, busy = tool.busy === g.id;
  const end = momentOf(g.expires_at);
  const share = async () => {
    const url = `${window.location.origin}/ActiveGraphics?g=${encodeURIComponent(g.id)}`;
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) { try { await navigator.share({ title: g.title, url }); } catch { /* put away */ } return; }
    try { await navigator.clipboard.writeText(url); toast.success('Link copied'); } catch { window.prompt('Copy this link', url); }
  };
  return (
    <article className="ag-glass ag-card" id={`g-${g.id}`}>
      <div className="ag-media">
        {g.image_url ? (
          <button type="button" className="ag-shot" onClick={() => onOpen(g)} aria-label={`View full size: ${g.title || 'Forecast graphic'}`}>
            <img src={sized(g.image_url, 1600)} srcSet={sizedSet(g.image_url, [480, 800, 1200, 1600])} sizes="(min-width: 1300px) 620px, (min-width: 800px) 50vw, 100vw" alt={g.title || 'Forecast graphic'} loading={eager ? 'eager' : 'lazy'} decoding="async" />
          </button>
        ) : <div className="ag-shot is-none"><CloudSun size={34} /></div>}
      </div>
      <div className="ag-body">
        <div className="ag-tags">
          {condsOf(g).map((c) => <span key={c} className="ag-tag"><i style={{ background: (CONDITION_CONFIG[c] || DEFAULT_CFG).accent }} />{c}</span>)}
          {levelsOf(g).map((l) => <GraphicLevelPill key={l} level={l} style={{ fontSize: '.78rem', padding: '4px 11px' }} />)}
          {g.forecast_update_label && <span className="ag-tag"><i style={{ background: g.is_initial_forecast ? '#38bdf8' : '#f59e0b' }} />{g.forecast_update_label}</span>}
        </div>
        <h3 className="ag-title">{g.title || 'Forecast'}</h3>
        <Times g={g} soon={soon} now={now} />
        <ThunderstormRisks data={g.thunderstorm_data} />
        {g.update_reason && <div className="ag-note"><b>What changed</b><span>{g.update_reason}</span></div>}
        {plainText(g.description) && (
          <>
            <div className={`ag-desc${more ? ' is-open' : ''}`}><RichText html={g.description} auto={g.auto_colour !== false} /></div>
            {long && <button type="button" className="ag-link" onClick={() => setMore((v) => !v)} aria-expanded={more}>{more ? 'Show less' : 'Read more'}</button>}
          </>
        )}
        {places.length > 0 && <div className="ag-locs"><MapPin /><span>{places.join(', ')}</span></div>}
        <div className="ag-row">
          <button type="button" className="ag-btn is-main" onClick={() => onInfo(g)}>Further info<ChevronRight /></button>
          {g.image_url && <button type="button" className="ag-btn" onClick={() => onOpen(g)}><Maximize2 />Full size</button>}
          <button type="button" className="ag-btn" onClick={share}><Share2 />Share</button>
        </div>
        {earlier.length > 0 && (
          <details className="ag-more">
            <summary><ChevronDown />{`Earlier versions (${earlier.length})`}</summary>
            {earlier.map((e) => (
              <button key={e.id} type="button" className="ag-old" onClick={() => onOpen(e)}>
                {e.image_url && <img src={sized(e.image_url, 480)} alt="" loading="lazy" />}
                <span><b>{e.title || 'Forecast'}</b><span>{`Issued ${at(Date.parse(e.created_date))}`}</span></span>
              </button>
            ))}
          </details>
        )}
        {isOwner && (
          <div className="ag-own">
            <div className="ag-row">
              <button type="button" className="ag-btn" disabled={busy} onClick={() => tool.openEdit(g)}><Edit2 />Edit</button>
              <label className="ag-btn"><Upload />Replace picture<input type="file" accept="image/*" hidden disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) tool.replaceImage(g, f); }} /></label>
              <button type="button" className="ag-btn" disabled={busy} onClick={() => tool.archive(g, earlier)}><Archive />Archive</button>
              {busy && <Loader2 size={18} className="animate-spin" aria-label="Saving" />}
            </div>
            <span>When it ends</span>
            <div className="ag-row">
              {[6, 12, 24].map((h) => { const to = Math.max(end ?? now, now) + h * H; return <button key={h} type="button" className="ag-btn" disabled={busy} title={`Ends ${at(to)}`} onClick={() => tool.endAt(g, to, `Now ends ${at(to)}`)}>+{h} h</button>; })}
              <button type="button" className="ag-btn" disabled={busy} onClick={() => tool.endAt(g, Date.now() - 6e4, 'Ended. It is in the archive', earlier)}>End now</button>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}

export default function ActiveGraphics() {
  const { isDark } = useTheme();
  const [params, setParams] = useSearchParams();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30e3); return () => clearInterval(t); }, []);
  const { data: user } = useQuery({ queryKey: ['current-user'], queryFn: async () => { try { return await mwuk.auth.me(); } catch { return null; } }, staleTime: 5 * 60e3, retry: false });
  const isOwner = user?.role === 'admin';
  /* the same question as the home page's, so the two share one answer */
  const { data: rows, isLoading, isError, refetch } = useQuery({
    queryKey: ['forecasts'], queryFn: async () => (await mwuk.entities.WeatherGraphic.filter({ is_forecast: true }, '-created_date', 50)) || [],
    refetchInterval: 60e3, retry: 2, retryDelay: 1000,
  });
  const items = useMemo(() => activeGraphics(rows, now), [rows, now]);
  const tool = useGraphicPublisher({ active: items.map((i) => i.graphic) });
  const [only, setOnly] = useState(null), [viewing, setViewing] = useState(null), [info, setInfo] = useState(null), [over, setOver] = useState(false);
  const picker = useRef(null);

  const kinds = useMemo(() => [...new Set(items.flatMap((i) => condsOf(i.graphic)))], [items]);
  const kind = kinds.includes(only) ? only : null;
  const shown = kind ? items.filter((i) => condsOf(i.graphic).includes(kind)) : items;
  const sections = [['In force now', shown.filter((i) => !i.soon)], ['Coming up', shown.filter((i) => i.soon)]].filter(([, l]) => l.length);
  const ordered = sections.flatMap(([, l]) => l.map((i) => i.graphic)).filter((g) => g.image_url), n = items.filter((i) => !i.soon).length, later = items.length - n;
  const seen = viewing ? ordered.findIndex((g) => g.id === viewing.id) : -1;

  /* what the address asks for, once */
  const asked = params.get('g'), add = params.get('add'), answered = useRef(false);
  useEffect(() => {
    if (answered.current || !(asked || add) || !rows || (add && user === undefined)) return;
    answered.current = true;
    if (add) { if (isOwner) tool.openNew(); } else {
      const hit = items.find((i) => i.graphic.id === asked || i.earlier.some((e) => e.id === asked));
      if (hit) { setTimeout(() => document.getElementById(`g-${hit.graphic.id}`)?.scrollIntoView({ block: 'start' }), 60); if (hit.graphic.image_url) setViewing(hit.graphic); }
    }
    setParams({}, { replace: true });
  });

  /* the admin: a picture dropped anywhere on the page, or pasted, starts a graphic (the sheet takes over both once it is open) */
  const takes = useRef(null);
  takes.current = isOwner && !tool.isOpen && !viewing && !info ? tool.openNew : null;
  useEffect(() => {
    if (!isOwner) return undefined;
    const pics = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    const drag = (e) => { if (!pics(e)) return; e.preventDefault(); if (takes.current) setOver(true); };
    const leave = (e) => { if (!e.relatedTarget) setOver(false); };
    const drop = (e) => { if (!pics(e)) return; e.preventDefault(); setOver(false); takes.current?.([...e.dataTransfer.files]); };
    const paste = (e) => { const f = [...(e.clipboardData?.files || [])].filter((x) => x.type.startsWith('image/')); if (f.length && takes.current) { e.preventDefault(); takes.current(f); } };
    const all = [['dragover', drag], ['dragleave', leave], ['drop', drop], ['paste', paste]];
    all.forEach(([k, f]) => window.addEventListener(k, f));
    return () => all.forEach(([k, f]) => window.removeEventListener(k, f));
  }, [isOwner]);

  return (
    <div className={`ag-page${isDark ? '' : ' is-light'}`}>
      <style>{CSS}</style>
      <div className="ag-amb" aria-hidden="true"><i /><i /></div>
      <div className="ag-wrap">
        <header className="ag-head">
          <div>
            <h1>Active Graphics</h1>
            <p>{!rows ? 'Every MyWeatherUK forecast graphic in force' : !items.length ? 'None in force right now' : later ? `${n} in force now, ${later} coming up` : `${n} in force now`}</p>
          </div>
          <div className="ag-row">
            {isOwner && <button type="button" className="ag-btn is-main" onClick={() => tool.openNew()}><Plus />Add graphic</button>}
            <Link to="/MyWeatherArchive" className="ag-btn"><Archive />Archive</Link>
          </div>
        </header>

        {isOwner && (
          <button type="button" className="ag-drop" onClick={() => picker.current?.click()}>
            <ImagePlus />
            <span><b>Drop graphics anywhere on this page</b><span>or click to choose them, one or several. Ctrl + V pastes one.</span></span>
          </button>
        )}
        <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) tool.openNew(f); }} />

        {kinds.length > 1 && items.length > 1 && (
          <div className="ag-chips" role="group" aria-label="Weather">
            <button type="button" className="ag-chip" aria-pressed={!kind} onClick={() => setOnly(null)}>All</button>
            {kinds.map((c) => <button key={c} type="button" className="ag-chip" aria-pressed={kind === c} onClick={() => setOnly(c)}><i style={{ background: (CONDITION_CONFIG[c] || DEFAULT_CFG).accent }} />{c}</button>)}
          </div>
        )}

        {isLoading && !rows ? (
          <div className="ag-glass ag-empty"><Loader2 className="animate-spin" /><span>Loading…</span></div>
        ) : isError && !rows ? (
          <div className="ag-glass ag-empty"><CloudSun /><b>The graphics could not be loaded.</b><span>Please try again in a minute.</span><button type="button" className="ag-btn" onClick={() => refetch()}><RefreshCw />Try again</button></div>
        ) : !items.length ? (
          <div className="ag-glass ag-empty"><CloudSun /><b>No graphics in force right now</b><span>A new forecast graphic shows here as soon as it is issued.</span><Link to="/MyWeatherArchive" className="ag-btn"><Archive />See past graphics</Link></div>
        ) : sections.map(([title, list], s) => (
          <section key={title}>
            <h2 className="ag-h2">{title}{list.length > 1 && <span>{list.length}</span>}</h2>
            <div className={`ag-grid${list.length === 1 ? ' ag-one' : list.length === 2 || list.length === 4 ? ' ag-two' : ''}`} style={list.length === 1 ? { gridTemplateColumns: 'minmax(0, 1fr)' } : undefined}>
              {list.map((item, i) => <Card key={item.graphic.id} item={item} now={now} eager={s === 0 && i < 3} isOwner={isOwner} tool={tool} onOpen={setViewing} onInfo={setInfo} />)}
            </div>
          </section>
        ))}
      </div>

      {over && <div className="ag-over" aria-hidden="true"><div><ImagePlus />Let go to add</div></div>}
      {isOwner && tool.sheet}
      {info && <ForecastFurtherInfo forecast={info} onClose={() => setInfo(null)} onView={(g) => { setInfo(null); setViewing(g); }} />}
      {viewing && (
        <GraphicViewer graphic={viewing} onClose={() => setViewing(null)}
          onPrev={seen > 0 ? () => setViewing(ordered[seen - 1]) : null} onNext={seen >= 0 && seen < ordered.length - 1 ? () => setViewing(ordered[seen + 1]) : null} />
      )}
    </div>
  );
}
