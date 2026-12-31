import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { CloudSun, Upload, ChevronRight, MapPin, Plus, Archive, Edit2, Images, Maximize2 } from 'lucide-react';
import { format, isValid, isPast } from 'date-fns';
import { toZonedTime } from 'date-fns-tz';
import ForecastFurtherInfo from './ForecastFurtherInfo';
import { ThunderstormRisks, GraphicLevelPill } from '@/components/graphics/GraphicMeta';
import { CONDITION_CONFIG, DEFAULT_CFG, RichText, condsOf, levelsOf } from '@/components/graphics/graphicParts';
import { activeGraphics } from '@/components/graphics/graphicForm';
import useGraphicPublisher from '@/components/graphics/useGraphicPublisher';
import { sized, sizedSet } from '@/lib/sizedImage';
import { plainText, richTextCss } from '@/lib/cleanHtml';
import GraphicViewer from '@/components/graphics/GraphicViewer';


/* ─────────────────────────────────────────────
   BST FORMATTING
───────────────────────────────────────────── */
const BST_TZ = 'Europe/London';

function formatBST(iso, fmt = 'dd MMM, HH:mm') {
  if (!iso) return null;
  const d = new Date(iso);
  if (!isValid(d)) return null;
  const zoned = toZonedTime(d, BST_TZ);
  return format(zoned, fmt);
}

function formatExpiryBST(iso) {
  return formatBST(iso, 'dd MMM yyyy, HH:mm');
}
/* ─────────────────────────────────────────────
   GRAPHICS ON THE HOME PAGE — liquid glass
   The newest graphic in force gets the big pane: the graphic on one side (kept in view while
   the details scroll), everything about it on the other, stacked on a phone. Any others sit
   in a rail underneath and swap into the big pane when tapped. Every colour comes from the
   home page's glass tokens (--glass-*, --ink-*), so it follows the light and dark themes like
   the rest of the page. Images are web-sized copies (lib/sizedImage); the full-size upload
   only loads in the viewer.
───────────────────────────────────────────── */
const FG_CSS = `
.fg-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; }
.fg-head-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.fg-btn { display: inline-flex; align-items: center; gap: 7px; min-height: 38px; padding: 0 14px; border-radius: 12px; cursor: pointer; font: inherit; font-size: 0.82rem; font-weight: 600; letter-spacing: -0.01em; text-decoration: none; white-space: nowrap; background: var(--glass-fill); border: 1px solid var(--glass-hairline); color: var(--ink-2); -webkit-backdrop-filter: blur(16px) saturate(160%); backdrop-filter: blur(16px) saturate(160%); transition: background .15s, color .15s; }
.fg-btn:hover { background: var(--glass-fill-strong); color: var(--ink-1); }
.fg-btn.is-primary { background: var(--ink-1); color: var(--page-bg); border-color: transparent; }
.fg-btn.is-primary:hover { opacity: .9; color: var(--page-bg); }
.fg-count { font-size: .76rem; font-weight: 700; color: var(--ink-2); padding: 6px 11px; border-radius: 99px; background: var(--glass-fill); border: 1px solid var(--glass-hairline); }
.fg-count-sm { font-size: .7rem; padding: 1px 7px; border-radius: 99px; background: var(--glass-fill-strong); }
.fg-feature { display: grid; grid-template-columns: minmax(0, 1fr); }
.fg-media { position: relative; padding: clamp(10px, 1.8vw, 16px); }
@media (min-width: 900px) {
  .fg-feature { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .fg-media { position: sticky; top: 72px; align-self: start; }
  .fg-body { padding-left: 6px !important; }
}
.fg-media-btn { position: relative; display: block; width: 100%; padding: 0; border: 0; background: none; cursor: zoom-in; }
.fg-img { display: block; width: 100%; height: auto; max-height: min(80vh, 820px); object-fit: contain; border-radius: 18px; background: rgba(0,0,0,.16); box-shadow: inset 0 1px 0 var(--glass-highlight), 0 18px 40px -16px rgba(0,0,0,.55); }
.fg-zoom { position: absolute; right: 12px; bottom: 12px; display: inline-flex; gap: 6px; align-items: center; padding: 7px 12px; border-radius: 99px; font-size: .76rem; font-weight: 600; color: #fff; background: rgba(10,16,28,.5); border: 1px solid rgba(255,255,255,.22); -webkit-backdrop-filter: blur(14px) saturate(160%); backdrop-filter: blur(14px) saturate(160%); pointer-events: none; }
.fg-icon { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 11px; cursor: pointer; color: #fff; background: rgba(10,16,28,.5); border: 1px solid rgba(255,255,255,.22); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); }
.fg-icon:hover { background: rgba(10,16,28,.72); }
.fg-body { display: flex; flex-direction: column; gap: 14px; min-width: 0; padding: clamp(16px, 2.6vw, 28px); }
.fg-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.fg-chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; border-radius: 99px; font-size: .78rem; font-weight: 600; color: var(--ink-1); background: var(--glass-fill-strong); border: 1px solid var(--glass-hairline); white-space: nowrap; }
.fg-chip i { width: 8px; height: 8px; border-radius: 99px; flex-shrink: 0; }
.fg-risks { gap: 6px !important; }
.fg-risks > span { font-size: .76rem !important; }
.fg-title { margin: 0; font-size: clamp(1.3rem, 2.8vw, 1.85rem); font-weight: 700; letter-spacing: -0.025em; line-height: 1.15; color: var(--ink-1); text-wrap: balance; }
.fg-times { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
.fg-time { padding: 10px 12px; border-radius: 14px; background: var(--glass-fill); border: 1px solid var(--glass-hairline); }
.fg-time span { display: block; font-size: .66rem; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: var(--ink-3); }
.fg-time b { display: block; margin-top: 2px; font-size: .92rem; font-weight: 650; color: var(--ink-1); }
.fg-desc { font-size: .96rem; line-height: 1.68; color: var(--ink-2); max-height: 11.5em; overflow: hidden; -webkit-mask-image: linear-gradient(180deg, #000 68%, transparent); mask-image: linear-gradient(180deg, #000 68%, transparent); }
.fg-desc.is-open { max-height: none; -webkit-mask-image: none; mask-image: none; }
.fg-more { align-self: flex-start; margin-top: -6px; padding: 0; border: 0; background: none; color: var(--accent-uk); font: inherit; font-size: .88rem; font-weight: 650; cursor: pointer; }
.fg-locs { display: flex; gap: 8px; align-items: flex-start; font-size: .88rem; line-height: 1.5; color: var(--ink-2); }
.fg-locs svg { flex-shrink: 0; margin-top: 3px; color: var(--ink-3); }
.fg-note { padding: 10px 12px; border-radius: 14px; background: var(--tint-sky); border: 1px solid var(--glass-hairline); font-size: .88rem; line-height: 1.5; color: var(--ink-1); }
.fg-note b { display: block; margin-bottom: 2px; font-size: .66rem; letter-spacing: .1em; text-transform: uppercase; color: var(--ink-3); }
.fg-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 2px; }
.fg-dot { width: 7px; height: 7px; border-radius: 99px; background: #38bdf8; }
.fg-rail { display: flex; gap: 12px; overflow-x: auto; scroll-snap-type: x proximity; padding: 14px 2px 8px; scrollbar-width: none; }
.fg-rail::-webkit-scrollbar { display: none; }
.fg-mini { flex: 0 0 auto; width: 240px; display: flex; flex-direction: column; padding: 8px; text-align: left; font: inherit; cursor: pointer; scroll-snap-align: start; }
.fg-mini.is-on { box-shadow: var(--glass-shadow), inset 0 0 0 2px var(--accent-uk); }
.fg-mini-img img, .fg-mini-img .fg-noimg { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; object-position: top; border-radius: 16px; }
.fg-mini-body { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 10px 6px 4px; }
.fg-mini-title { font-size: .9rem; font-weight: 650; line-height: 1.3; color: var(--ink-1); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.fg-mini-time { font-size: .76rem; color: var(--ink-3); }
.fg-noimg { aspect-ratio: 4 / 3; display: grid; place-items: center; align-content: center; gap: 8px; color: var(--ink-3); border-radius: 18px; background: var(--glass-fill); }
.fg-empty { display: flex; align-items: center; gap: 14px; padding: 20px 22px; color: var(--ink-3); }
.fg-empty b { display: block; font-size: 1rem; color: var(--ink-1); }
.fg-empty span { display: block; margin-top: 2px; font-size: .88rem; color: var(--ink-2); }
${richTextCss('.fg-desc', 'html.light-mode', 'html:not(.light-mode)')}
`;

function Chip({ dot, children }) {
  return <span className="fg-chip">{dot && <i style={{ background: dot }} />}{children}</span>;
}
function TimeTile({ label, value, tone }) {
  return <div className="fg-time"><span>{label}</span><b style={tone ? { color: tone } : undefined}>{value}</b></div>;
}
function GraphicImage({ forecast, widths, sizes, className, eager }) {
  const url = forecast.image_url;
  if (!url) return <div className="fg-noimg"><CloudSun size={32} /><span>No graphic</span></div>;
  return (
    <img src={sized(url, widths[widths.length - 1])} srcSet={sizedSet(url, widths)} sizes={sizes} alt={forecast.title || 'Forecast graphic'}
      className={className} loading={eager ? 'eager' : 'lazy'} decoding="async" />
  );
}

function FeaturedGraphic({ forecast, isOwner, onEdit, onArchive, onFurtherInfo, onUpdateImage, onOpen }) {
  const [more, setMore] = useState(false);
  const issuedAt = formatBST(forecast.created_date);
  const expiresAt = formatExpiryBST(forecast.expires_at);
  const inForceAt = formatBST(forecast.in_force_from);
  const wasEdited = forecast.updated_date && forecast.created_date
    && new Date(forecast.updated_date).getTime() - new Date(forecast.created_date).getTime() > 5000;
  const lastUpdatedAt = wasEdited ? formatBST(forecast.updated_date) : null;
  const hasDetails = forecast.impact_level || forecast.locations_impacted?.length > 0 || forecast.in_force_from;
  const expiringSoon = forecast.expires_at && !isPast(new Date(forecast.expires_at))
    && new Date(forecast.expires_at) - Date.now() < 3 * 60 * 60 * 1000;
  const subtypes = forecast.condition_subtypes || [];
  const longText = plainText(forecast.description).length > 380;
  return (
    <motion.article className="lg-pane fg-feature" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}>
      <div className="fg-media">
        <button type="button" className="fg-media-btn" onClick={() => forecast.image_url && onOpen(forecast)} aria-label="View the graphic full size">
          <GraphicImage forecast={forecast} widths={[480, 800, 1200, 1600]} sizes="(min-width: 900px) 540px, 100vw" className="fg-img" eager />
          {forecast.image_url && <span className="fg-zoom"><Maximize2 size={13} />Full size</span>}
        </button>
      </div>

      <div className="fg-body">
        <div className="fg-chips">
          {condsOf(forecast).map((c) => <Chip key={c} dot={(CONDITION_CONFIG[c] || DEFAULT_CFG).accent}>{c}</Chip>)}
          {levelsOf(forecast).map((l) => <GraphicLevelPill key={l} level={l} style={{ fontSize: '.76rem', padding: '4px 11px' }} />)}
          {forecast.forecast_update_label && <Chip dot={forecast.is_initial_forecast ? '#38bdf8' : '#f59e0b'}>{forecast.forecast_update_label}</Chip>}
          {expiringSoon && <Chip dot="#ef4444">Expiring soon</Chip>}
        </div>

        <h3 className="fg-title">{forecast.title || 'Forecast'}</h3>

        <div className="fg-times">
          {inForceAt && <TimeTile label="In force" value={inForceAt} />}
          {issuedAt && <TimeTile label="Issued" value={issuedAt} />}
          {expiresAt && <TimeTile label="Expires" value={expiresAt} tone={isPast(new Date(forecast.expires_at)) ? '#f87171' : undefined} />}
          {lastUpdatedAt && <TimeTile label="Updated" value={lastUpdatedAt} />}
        </div>

        <ThunderstormRisks data={forecast.thunderstorm_data} className="fg-risks" />

        {subtypes.length > 0 && <div className="fg-chips">{subtypes.map((s) => <Chip key={s}>{s}</Chip>)}</div>}

        {forecast.description && (
          <>
            <div className={`fg-desc${more || !longText ? ' is-open' : ''}`}><RichText html={forecast.description} auto={forecast.auto_colour !== false} /></div>
            {longText && <button type="button" className="fg-more" onClick={() => setMore((m) => !m)}>{more ? 'Show less' : 'Read more'}</button>}
          </>
        )}

        {forecast.locations_impacted?.length > 0 && (
          /* places can carry their own risk, so they are objects, not strings: joining them printed "[object Object]" */
          <div className="fg-locs"><MapPin size={14} /><span>{forecast.locations_impacted.map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean).join(', ')}</span></div>
        )}

        {forecast.update_reason && lastUpdatedAt && (
          <div className="fg-note"><b>What changed</b>{forecast.update_reason}</div>
        )}

        <div className="fg-actions">
          <button type="button" className="fg-btn is-primary" onClick={() => onFurtherInfo(forecast)}>
            Further info{hasDetails && <i className="fg-dot" />}<ChevronRight size={14} />
          </button>
          {forecast.image_url && <button type="button" className="fg-btn" onClick={() => onOpen(forecast)}><Maximize2 size={14} />View full size</button>}
          {/* the owner's tools sit with the other buttons, not over the graphic */}
          {isOwner && <button type="button" className="fg-btn" onClick={() => onEdit(forecast)}><Edit2 size={14} />Edit</button>}
          {isOwner && (
            <label className="fg-btn" title="Replace the graphic's image">
              <Upload size={14} />Replace image
              <input type="file" style={{ display: 'none' }} accept="image/*" onChange={(e) => onUpdateImage(e, forecast)} />
            </label>
          )}
          {/* This used to be a button called "Archive", next to the heading's "Archive" link to the
              archive page, and it archived the graphic on one tap: on 20 Oct 2026 that took the
              graphic for the next night off the home page. It now says what it does and asks. */}
          {isOwner && (
            <button type="button" className="fg-btn" onClick={() => {
              if (window.confirm(`Take "${forecast.title || 'this graphic'}" off the home page and move it to the archive?\n\nIt can be put back from the archive.`)) onArchive(forecast);
            }}><Archive size={14} />Move to archive</button>
          )}
        </div>
      </div>
    </motion.article>
  );
}

function MiniGraphic({ forecast, active, onSelect }) {
  const cond = condsOf(forecast)[0];
  return (
    <button type="button" className={`lg-pane lg-lift fg-mini${active ? ' is-on' : ''}`} onClick={() => onSelect(forecast.id)} aria-pressed={active} role="listitem">
      <span className="fg-mini-img"><GraphicImage forecast={forecast} widths={[480]} sizes="240px" /></span>
      <span className="fg-mini-body">
        {cond && <Chip dot={(CONDITION_CONFIG[cond] || DEFAULT_CFG).accent}>{cond}</Chip>}
        <span className="fg-mini-title">{forecast.title || 'Forecast'}</span>
        {forecast.created_date && <span className="fg-mini-time">Issued {formatBST(forecast.created_date)}</span>}
      </span>
    </button>
  );
}

/* ─────────────────────────────────────────────
   MAIN SECTION
───────────────────────────────────────────── */
export default function ForecastSection({ forecasts = [], isOwner, loading = false, failed = false }) {
  const [furtherInfoForecast, setFurtherInfoForecast] = useState(null);
  const [selected, setSelected] = useState(null);           // the graphic in the big pane (default: the newest)
  const [viewing, setViewing] = useState(null);             // the graphic open full screen

  const activeForecasts   = forecasts.filter(f => !f.is_archived && (!f.expires_at || !isPast(new Date(f.expires_at))));
  const archivedForecasts = forecasts.filter(f => f.is_archived || (f.expires_at && isPast(new Date(f.expires_at))));

  /* an update and the forecast it updates are one graphic, as on the Active Graphics page */
  const count = activeGraphics(activeForecasts, Date.now()).length;

  const featured = activeForecasts.find((f) => f.id === selected) || activeForecasts[0] || null;
  /* issued in the last day: the heading says so */
  const fresh = activeForecasts.some((f) => f.created_date && Date.now() - new Date(f.created_date).getTime() < 24 * 3600e3);
  /* adding and editing: the same tool as on the Active Graphics page */
  const tool = useGraphicPublisher({ active: activeForecasts });

  return (
    <section className="mx-auto w-full px-4 sm:px-6" style={{ maxWidth: 1120, paddingTop: 'clamp(28px, 5vw, 56px)' }}>
      <style>{FG_CSS}</style>

      <div className="fg-head">
        <div style={{ minWidth: 0 }}>
          <p className="lg-eyebrow" style={{ margin: '0 0 7px' }}>{fresh ? 'Just issued' : activeForecasts.length ? 'In force' : 'Issued by us'}</p>
          <h2 className="lg-title" style={{ margin: 0 }}>MyWeatherUK Graphics</h2>
        </div>
        <div className="fg-head-actions">
          {count > 0 && <span className="fg-count">{count} active</span>}
          {activeForecasts.length > 0 && <Link to="/ActiveGraphics" className="fg-btn"><Images size={14} />Active Graphics</Link>}
          {isOwner && (
            <button type="button" className="fg-btn" onClick={() => tool.openNew()}><Plus size={14} />Add graphic</button>
          )}
          <Link to="/MyWeatherArchive" className="fg-btn">
            <Archive size={14} />Archive
            {archivedForecasts.length > 0 && <span className="fg-count-sm">{archivedForecasts.length}</span>}
          </Link>
        </div>
      </div>

      {featured ? (
        <>
          <FeaturedGraphic
            key={featured.id}
            forecast={featured}
            isOwner={isOwner}
            onEdit={tool.openEdit}
            onArchive={tool.archive}
            onFurtherInfo={setFurtherInfoForecast}
            onUpdateImage={(e, f) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) tool.replaceImage(f, file); }}
            onOpen={setViewing}
          />
          {activeForecasts.length > 1 && (
            <div className="fg-rail" role="list" aria-label="Other graphics in force">
              {activeForecasts.map((f) => (
                <MiniGraphic key={f.id} forecast={f} active={f.id === featured.id} onSelect={setSelected} />
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="lg-pane fg-empty">
          <CloudSun size={28} />
          <div>
            <b>{loading ? 'Loading…' : failed ? 'The graphics could not be loaded.' : 'No graphics in force right now'}</b>
            {!loading && <span>{failed ? 'Please try again in a minute.' : 'New MyWeatherUK forecasts appear here, and move to the top of the page, as soon as they are issued.'}</span>}
          </div>
        </div>
      )}

      {isOwner && tool.sheet}

      {furtherInfoForecast && (
        <ForecastFurtherInfo
          forecast={furtherInfoForecast}
          onClose={() => setFurtherInfoForecast(null)}
          onView={(f) => { setFurtherInfoForecast(null); setViewing(f); }}
        />
      )}

      {viewing && <GraphicViewer graphic={viewing} onClose={() => setViewing(null)} />}
    </section>
  );
}