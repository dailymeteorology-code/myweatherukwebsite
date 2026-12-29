/* The home page as it was before the app redesign of 17 Nov 2026, back for computers on 3 Dec 2026 at the user's
   request ("on PC have the website go back to how it was which was the home page being first not the location
   weather"). Phones keep the app's Home (the weather where you are) and its tabs. This is the file from before
   5.59.000, less the pull to refresh and the first-visit pop-ups (the Layout shows those now). */
import React, { useState, useEffect, useLayoutEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { mwuk } from '@/api/mwuk';
import { useWarnings } from '@/hooks/useWarnings';
import { useQuery } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'framer-motion';
import {
  AlertTriangle, CloudSun, RefreshCw, Loader2, ChevronDown,
  ExternalLink, History } from
'lucide-react';
import WarningCard from '@/components/WarningCard';
import SocialLinks from '@/components/SocialLinks';
import ForecastSection from '@/components/ForecastSection';
import { sized, sizedSet } from '@/lib/sizedImage';
import SeverityFilter from '@/components/SeverityFilter';
// SectionNavigation (the old hamburger) removed — SiteNav in the layout now
// owns page-to-page navigation site-wide.
import WarningsMapModal from '@/components/WarningsMapModal';
import WarningsArchiveModal from '@/components/warnings/WarningsArchiveModal';
import CountdownDisplay from '@/components/CountdownDisplay';
import LocationRadar from '@/components/location/LocationRadar';
import CityConditions from '@/components/home/CityConditions';
import WarningsRefreshBadge from '@/components/home/WarningsRefreshBadge';
import { ConditionChips, ThunderstormRisks } from '@/components/graphics/GraphicMeta';
import { useTheme } from '@/components/ThemeContext';
import { season, FestiveWordmark } from '@/components/nav/WinterTheme';

// ─── Theme CSS injection ──────────────────────────────────────────────────────
const THEME_STYLES = `
  /* The old palette, cut to the six colours still read elsewhere: the Settings sheet and the
     corner version label are on every page and take theirs from here. Nothing on this page
     uses them any more. */
  :root {
    --bg-card:        rgba(255,255,255,0.05);
    --bg-surface:     rgba(255,255,255,0.04);
    --border:         rgba(255,255,255,0.07);
    --text-primary:   #f1f5f9;
    --text-secondary: #94a3b8;
    --text-muted:     rgba(148,163,184,0.45);
  }
  .light-mode {
    --bg-card:        rgba(255,255,255,0.85);
    --bg-surface:     rgba(255,255,255,0.7);
    --border:         rgba(14,165,233,0.15);
    --text-primary:   #0f172a;
    --text-secondary: #334155;
    --text-muted:     rgba(51,65,85,0.5);
  }

  /* ═══════════════════════════════════════════════════════════════════════
     LIQUID GLASS
     ───────────────────────────────────────────────────────────────────────
     Every surface on the home page is one material: a translucent pane that
     blurs and brightens whatever is behind it, edged with a hairline and lit
     along its top edge. Depth does the work that rules and boxes used to —
     there is not a single divider left on the page.

     THE THREE PARTS THAT MAKE IT READ AS GLASS, none of which is optional:

       · "backdrop-filter: blur() saturate()" — the blur alone looks like
         frosted plastic. The saturation lift is what makes colour bleed
         through the way it does through real glass.
       · "inset 0 1px 0" highlight — a single lit pixel along the top edge.
         This is the specular catch on a bevel, and it is the difference
         between a pane of glass and a grey rectangle.
       · a two-part shadow — one tight and dark for contact, one wide and soft
         for lift. A single shadow reads as a sticker.

     LIGHT AND DARK ARE NOT THE SAME MATERIAL. In the dark the pane is white
     at very low alpha: it brightens what is behind it. In the light it is
     white at high alpha: it hides what is behind it, and needs a real border
     and a stronger shadow to separate at all, because a pale pane on a pale
     ground has no contrast of its own to lean on. Inverting one set of
     numbers for the other gives you milky soup in the light and a smudge in
     the dark, which is the usual way this goes wrong.
     ═══════════════════════════════════════════════════════════════════════ */

  :root {
    --glass-fill:        rgba(255,255,255,0.055);
    --glass-fill-strong: rgba(255,255,255,0.085);
    --glass-hairline:    rgba(255,255,255,0.10);
    --glass-highlight:   rgba(255,255,255,0.14);
    --glass-shadow:      0 1px 2px rgba(0,0,0,0.30), 0 16px 40px -12px rgba(0,0,0,0.60);
    --glass-blur:        22px;

    --ink-1: #f2f6fc;
    --ink-2: #9fb0c6;
    --ink-3: rgba(159,176,198,0.62);
    --sky:   #0ea5e9;

    --tint-sky:   rgba(56,189,248,0.16);
    --tint-amber: rgba(251,191,36,0.16);
    --tint-red:   rgba(248,113,113,0.16);

    /* The wordmark's accent. Bright enough to carry on the dark ground without
       glowing; the light theme takes it down to a deeper blue, because the same
       sky blue on a near-white page is barely a colour at all. */
    --accent-uk: #56b6f5;
    --page-bg:   #070c16;
    /* Strong enough to give the panes something to refract. Below about 0.2
       in the dark the glass has nothing behind it and reads as flat grey. */
    --ambient-a: rgba(14,165,233,0.30);
    --ambient-b: rgba(129,140,248,0.24);
    --ambient-c: rgba(45,212,191,0.16);
  }

  .light-mode {
    --glass-fill:        rgba(255,255,255,0.68);
    --glass-fill-strong: rgba(255,255,255,0.86);
    --glass-hairline:    rgba(15,23,42,0.07);
    --glass-highlight:   rgba(255,255,255,0.92);
    --glass-shadow:      0 1px 2px rgba(15,23,42,0.05), 0 18px 40px -14px rgba(15,23,42,0.20);

    --ink-1: #0b1220;
    --ink-2: #4a5b70;
    --ink-3: rgba(74,91,112,0.74);

    --tint-sky:   rgba(2,132,199,0.10);
    --tint-amber: rgba(180,83,9,0.10);
    --tint-red:   rgba(190,18,60,0.09);

    --accent-uk: #1d74c4;
    --page-bg:   #eef3fb;
    --ambient-a: rgba(14,165,233,0.26);
    --ambient-b: rgba(129,140,248,0.20);
    --ambient-c: rgba(45,212,191,0.14);
  }

  /* The summer theme (Admin Settings → Site Control). It used to repaint a beach scene —
     a sky-gradient hero, waves, seagulls, a golden footer — that went with the old hero;
     on the glass page only its footer and a few colour swaps were left, and they turned
     the warnings countdown dark-on-dark. Now it warms the light behind the glass instead:
     sun-gold where the sky blue was, sea-green below, and a warm "UK". Text and panes keep
     their contrast in both themes. */
  .summer-theme {
    --ambient-a: rgba(251,191,36,0.30);
    --ambient-b: rgba(14,165,233,0.24);
    --ambient-c: rgba(45,212,191,0.22);
    --accent-uk: #fbbf24;
  }
  .summer-theme.light-mode {
    --ambient-a: rgba(251,191,36,0.34);
    --accent-uk: #c2410c;
  }

  /* The page's ground colour.
     A RULE, NOT AN INLINE STYLE. Setting the background SHORTHAND inline to a
     var() left the element with every background longhand empty and no colour
     at all — the shorthand expands at parse time and the custom property is not
     substituted until computed-value time, so the colour was simply dropped and
     the page fell through to whatever the layout painted underneath. In a
     stylesheet the same declaration resolves normally. */
  .lg-page { background: var(--page-bg); transition: background 500ms ease; }

  /* ── the pane ──────────────────────────────────────────────────────────── */
  .lg-pane {
    position: relative;
    border-radius: 24px;
    background: var(--glass-fill);
    border: 1px solid var(--glass-hairline);
    -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(180%);
    backdrop-filter: blur(var(--glass-blur)) saturate(180%);
    box-shadow: var(--glass-shadow), inset 0 1px 0 var(--glass-highlight);
  }
  .lg-pane-strong { background: var(--glass-fill-strong); }
  /* the status line scrolls to #activeWarnings, the admin overview to #forecasts:
     land them below the fixed site bar rather than under it */
  .lg-page [id] { scroll-margin-top: 64px; }

  /* Interactive panes lift very slightly. Any more and glass reads as plastic. */
  .lg-lift { transition: transform 260ms cubic-bezier(0.22,0.61,0.36,1), box-shadow 260ms ease; }
  @media (hover: hover) {
    .lg-lift:hover {
      transform: translateY(-3px);
      box-shadow: var(--glass-shadow), 0 26px 52px -18px rgba(0,0,0,0.42),
                  inset 0 1px 0 var(--glass-highlight);
    }
  }

  /* ── the ground the panes float on ─────────────────────────────────────── */
  .lg-ambient { position: fixed; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }
  /* PERFORMANCE: the orbs used to be three ~450px elements with filter:blur(90px)
     drifting forever. Because they never stopped moving, every frosted-glass
     pane in front of them had to re-blur its backdrop on EVERY frame — the
     main source of lag across the site. They are now plain radial gradients
     that do not move: same glow, no per-frame work. */
  .lg-ambient i { position: absolute; display: block; border-radius: 50%; transition: background 600ms ease; }
  .lg-orb-a { width: 70vw; height: 70vw; top: -24vw; left: -20vw;  background: radial-gradient(circle, var(--ambient-a) 0%, transparent 62%); }
  .lg-orb-b { width: 62vw; height: 62vw; top: 12vh;  right: -22vw; background: radial-gradient(circle, var(--ambient-b) 0%, transparent 62%); }
  .lg-orb-c { width: 60vw; height: 60vw; bottom: -22vw; left: 12vw; background: radial-gradient(circle, var(--ambient-c) 0%, transparent 62%); }

  /* ── type ──────────────────────────────────────────────────────────────── */
  /* Fluid rather than stepped: the page has to hold at 360px and at 2560px,
     and a handful of breakpoints leaves the in-between sizes looking wrong.
     The wordmark never actually got its size: a stray closing brace just above
     this rule made the browser throw the rule away, so "MyWeatherUK" rendered
     as 16px body text. */
  .lg-display { font-size: clamp(2.75rem, 9.5vw, 5.4rem); font-weight: 800;
                letter-spacing: -0.045em; line-height: 1; color: var(--ink-1);
                text-wrap: balance; }
  .lg-title   { font-size: clamp(1.15rem, 2.6vw, 1.5rem); font-weight: 650;
                letter-spacing: -0.02em; color: var(--ink-1); }
  .lg-eyebrow { font-size: 0.68rem; font-weight: 700; letter-spacing: 0.16em;
                text-transform: uppercase; color: var(--ink-3); }
  .lg-body    { font-size: clamp(0.92rem, 1.6vw, 1rem); line-height: 1.62; color: var(--ink-2); }

  /* The live dot on the status line. Its own keyframes: it used Tailwind's "ping", which
     only exists in the stylesheet while some class on the site happens to use it. */
  @keyframes lg-ping { 75%, 100% { transform: scale(2.4); opacity: 0; } }
  .lg-ping { animation: lg-ping 1.8s cubic-bezier(0,0,0.2,1) infinite; }
  .lg-status { cursor: pointer; font: inherit; color: inherit; transition: transform 200ms ease, box-shadow 200ms ease; }
  .lg-status:focus-visible { outline: 2px solid var(--accent-uk); outline-offset: 3px; }
  @media (hover: hover) { .lg-status:hover { transform: translateY(-1px); } }

  /* ── motion ────────────────────────────────────────────────────────────── */
  /* Vestibular safety, and it also makes the page far cheaper on a laptop
     that is already working hard to composite this many blurs. */
  @media (prefers-reduced-motion: reduce) {
    .lg-ping { animation: none !important; }
    .lg-lift, .lg-status { transition: none !important; }
    .lg-lift:hover, .lg-status:hover { transform: none !important; }
  }

  /* backdrop-filter is nearly universal now, but where it is missing the panes
     would be near-invisible washes. Fall back to an opaque fill. */
  @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
    :root      { --glass-fill: rgba(22,30,46,0.90); --glass-fill-strong: rgba(26,35,54,0.95); }
    .light-mode { --glass-fill: rgba(255,255,255,0.94); --glass-fill-strong: #fff; }
  }
`;
function injectThemeStyles() {
  let el = document.getElementById('home-theme-vars');
  if (!el) {
    el = document.createElement('style');
    el.id = 'home-theme-vars';
    document.head.appendChild(el);
  }
  if (el.textContent !== THEME_STYLES) el.textContent = THEME_STYLES;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────


// ─── Section header ──────────────────────────────────────────────────────────

/* ── Section heading ──────────────────────────────────────────────────────────
   An eyebrow and a title, and nothing else.

   The old one carried a rounded icon chip that rotated on hover, a title, a
   desktop subtitle, a separate mobile subtitle and a slot for controls — five
   pieces of furniture above every section, repeated six times down the page.
   Almost all of it restated what the section underneath already showed. What
   survives is the label you need to find your place while scrolling. */
function SectionHeader({ eyebrow, title, action }) {
  return (
    <div className="flex items-end justify-between gap-4 mb-4 md:mb-5">
      <div className="min-w-0">
        {eyebrow && <p className="lg-eyebrow" style={{ margin: '0 0 7px' }}>{eyebrow}</p>}
        <h2 className="lg-title" style={{ margin: 0 }}>{title}</h2>
      </div>
      {action && <div className="flex items-center gap-2 shrink-0">{action}</div>}
    </div>
  );
}

/* A section: a band of vertical rhythm, and the width the whole page shares. */
function Section({ id, children, className = '' }) {
  return (
    <motion.section
      id={id}
      className={`mx-auto w-full px-4 sm:px-6 ${className}`}
      style={{ maxWidth: 1120, paddingTop: 'clamp(28px, 5vw, 56px)' }}
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.55, ease: [0.22, 0.61, 0.36, 1] }}>
      {children}
    </motion.section>
  );
}

/* The page's one button style: a glass chip. Quiet enough to sit three-in-a-row
   without any of them shouting, and big enough to hit on a phone. */
const quietBtn = {
  display: 'inline-flex', alignItems: 'center', gap: 7,
  minHeight: 38, padding: '0 14px', borderRadius: 12,
  cursor: 'pointer', fontFamily: 'inherit',
  fontSize: '0.82rem', fontWeight: 600, letterSpacing: '-0.01em',
  background: 'var(--glass-fill)', border: '1px solid var(--glass-hairline)',
  color: 'var(--ink-2)',
};

/* A glass pane. `pad` is off for panes whose child brings its own padding —
   the radar and the city rail both bleed to their own edges. */
function Pane({ children, pad = true, strong = false, className = '', style }) {
  return (
    <div
      className={`lg-pane ${strong ? 'lg-pane-strong' : ''} ${className}`}
      style={{ padding: pad ? 'clamp(16px, 3vw, 26px)' : 0, overflow: 'hidden', ...style }}>
      {children}
    </div>
  );
}

// ─── Empty state ──────────────────────────────────────────────────────────────

function EmptyState({ icon: Icon, iconColor, title, body }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
      transition={{ duration: 0.35 }}
      style={{ textAlign: 'center', padding: 'clamp(26px, 6vw, 46px) 12px' }}>
      <Icon style={{ width: 44, height: 44, margin: '0 auto 12px', color: iconColor }} />
      <h3 style={{
        margin: '0 0 6px', fontSize: '1.05rem', fontWeight: 700,
        letterSpacing: '-0.015em', color: 'var(--ink-1)',
      }}>{title}</h3>
      <p style={{ margin: 0, fontSize: '0.88rem', lineHeight: 1.55, color: 'var(--ink-2)' }}>{body}</p>
    </motion.div>
  );
}

// ─── Loading spinner ──────────────────────────────────────────────────────────

function LoadingSpinner({ label }) {
  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="flex flex-col items-center justify-center gap-3"
      style={{ padding: 'clamp(26px, 6vw, 46px) 12px', color: 'var(--ink-2)' }}>
      <Loader2 className="w-8 h-8 animate-spin" />
      {label && <p style={{ margin: 0, fontSize: '0.88rem' }}>{label}</p>}
    </motion.div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function HomeClassic() {
  // ── Theme ──
  // Home shares the app-wide theme state (the same ThemeContext the hamburger
  // menu and the theme-toggle button use). Previously Home kept its OWN local
  // isDark that the toggle never updated, so switching theme didn't refresh
  // Home's custom `light-mode` variables until a full reload. Reading from the
  // shared context keeps the whole page in sync the moment the theme flips.
  const { isDark } = useTheme();

  useLayoutEffect(() => {
    injectThemeStyles();
  }, []);

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('light-mode', !isDark);
  }, [isDark]);

  // ── Summer theme. A site setting (Admin Settings → Site Control), so every visitor gets it
  //    once the settings arrive; the last value seen is kept in this browser so a returning
  //    visitor's first paint is already right instead of changing a moment later.
  const SUMMER_KEY = 'mwuk_summer_theme';
  const [summerThemeOn, setSummerThemeOn] = useState(() => {
    try { return localStorage.getItem(SUMMER_KEY) === 'true'; } catch { return false; }
  });
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('summer-theme', summerThemeOn);
    // Home only: strip it on the way out so it does not leak onto other routes.
    return () => document.documentElement.classList.remove('summer-theme');
  }, [summerThemeOn]);

  // ── The warnings: the Met Office's and our own, as every page has them (hooks/useWarnings.js) ──
  const {
    mergedActive, mergedUpcoming, mergedAll, loadingWarnings, unread, refreshing, lastUpdated, nextUpdate, warningsSource,
    fetchWarnings, deleteManualWarning, statusDot, statusText, redWildfire, now,
  } = useWarnings();

  // ── UI ──
  const [isOwner, setIsOwner] = useState(false);
  const [severityFilter, setSeverityFilter] = useState(null);
  /* null = follow the content: whichever of in-force / upcoming has something
     in it. Once the reader picks a tab, their pick sticks. */
  const [warnTab, setWarnTab] = useState(null);
  const [showWarningsMap, setShowWarningsMap] = useState(false);
  /* a warning card opens the map on its own warning: that day, its area, its details beside it */
  const [mapFocus, setMapFocus] = useState(null);
  const openWarningMap = (warning = null) => { setMapFocus(warning); setShowWarningsMap(true); };
  const [showWarningsArchive, setShowWarningsArchive] = useState(false);


  // ── Auth bootstrap ──
  useEffect(() => {
    mwuk.auth.me().
    then((user) => setIsOwner(user?.role === 'admin')).
    catch(() => setIsOwner(false));
  }, []);


  // ── Remote queries ──
  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: async () => {try {const l = await mwuk.entities.SiteSettings.list();return l?.[0] || null;} catch {return null;}},
    // every 30 s rather than every 5: an admin's change still shows within the half-minute,
    // and visitors are not each asking twelve times a minute for something that rarely changes
    refetchInterval: 30000, retry: 2, retryDelay: 1000
  });
  useEffect(() => {
    if (typeof settings?.summer_theme !== 'boolean') return;
    setSummerThemeOn(settings.summer_theme);
    try { localStorage.setItem(SUMMER_KEY, String(settings.summer_theme)); } catch { /* private mode */ }
  }, [settings?.summer_theme]);
  /* /#forecasts (the admin overview's "Graphics in force" and "Add a forecast graphic") lands on
     the graphics — from another page, and from this one, where following the
     link does not remount the page, so it watches the location rather than reading it once. */
  const location = useLocation();
  useEffect(() => {
    if (location.hash !== '#forecasts') return undefined;
    const t = setTimeout(() => document.getElementById('forecasts')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 500);
    return () => clearTimeout(t);
  }, [location.hash, location.key]);

  const { data: featuredGraphics = [] } = useQuery({
    queryKey: ['featuredGraphics'],
    queryFn: async () => (await mwuk.entities.WeatherGraphic.filter({ is_featured: true, published: true }, '-created_date', 6)) || [],
    retry: 2, retryDelay: 1000
  });

  const { data: forecasts = [], isLoading: graphicsLoading, isError: graphicsFailed } = useQuery({
    queryKey: ['forecasts'],
    queryFn: async () => (await mwuk.entities.WeatherGraphic.filter({ is_forecast: true }, '-created_date', 50)) || [],
    retry: 2, retryDelay: 1000, refetchInterval: (q) => (q.state.status === 'error' ? 30e3 : false)
  });

  /* A MyWeatherUK graphic in force is the most important thing we publish, so while one is
     (not archived, not expired) the graphics section moves up to sit right under the title. */
  const graphicsOnTop = forecasts.some((f) => !f.is_archived && (!f.expires_at || new Date(f.expires_at) > now));

  const filteredWarnings = severityFilter ? mergedActive.filter((w) => w.severity === severityFilter) : mergedActive;
  const filteredUpcoming = severityFilter ? mergedUpcoming.filter((w) => w.severity === severityFilter) : mergedUpcoming;

  /* the status line under the title takes you to them, on the tab it is talking about */
  const goToWarnings = () => {
    setSeverityFilter(null);
    setWarnTab(mergedActive.length || !mergedUpcoming.length ? 'active' : 'upcoming');
    document.getElementById('activeWarnings')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  /* The admin's countdown (Admin Settings → Site Control): switched on, with a target, and set
     to show on the home page. */
  const showCountdown = !!(settings?.countdown_enabled && settings?.countdown_target
    && settings?.countdown_display === 'homepage');

  /* An amber or red warning in force moves the whole warnings block — active,
     upcoming, and the map and past-warnings buttons that belong to them — above
     the city strip. It is the one thing on the page that might need acting on,
     and on a red day it was otherwise four scrolls below Tokyo's temperature.
     Yellow does not qualify: yellows are common enough that promoting them
     would simply be the layout most of the time, which is the arrangement this
     is meant to be an exception to.

     It reads the real warnings rather than the filtered list — a visitor
     narrowing the view to Yellow should not shuffle the page. */
  const promoteWarnings = mergedActive.some(
    (w) => w.severity === 'Amber' || w.severity === 'Red'
  );

  /* Held in a variable rather than written twice: two copies of two hundred
     lines is two copies to keep in step, and they would not stay in step. */
  /* ── Warnings ───────────────────────────────────────────────────────────────
     One pane, two tabs, where there used to be two full-width sections, a rule
     between them, an orphaned row of buttons underneath and a link below that.
     Active and upcoming warnings are the same thing at different times; putting
     them side by side is both shorter and easier to read, and it means the
     panel says "nothing in force" once instead of twice. */
  const tabs = [
    { id: 'active', label: 'In force', rows: filteredWarnings, upcoming: false },
    { id: 'upcoming', label: 'Upcoming', rows: filteredUpcoming, upcoming: true },
  ];
  /* Default to whichever tab has something in it: on a quiet day "In force" is
     empty and "Upcoming" is where the news is. */
  const fallbackTab = filteredWarnings.length === 0 && filteredUpcoming.length > 0 ? 'upcoming' : 'active';
  const currentTab = tabs.find((t) => t.id === (warnTab || fallbackTab)) || tabs[0];

  const warningsBlock = (
      <Section id="activeWarnings">
        <SectionHeader
          eyebrow="Met Office"
          title="Weather warnings"
          action={
            <>
              <WarningsRefreshBadge
                lastUpdated={lastUpdated}
                nextUpdate={nextUpdate}
                source={warningsSource} />
              {isOwner && (
                <>
                  <button
                    type="button" onClick={() => fetchWarnings()} disabled={loadingWarnings}
                    aria-label="Refresh warnings"
                    style={{
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      width: 34, height: 34, borderRadius: 11, cursor: 'pointer',
                      background: 'var(--glass-fill)', border: '1px solid var(--glass-hairline)',
                      color: 'var(--ink-2)',
                    }}>
                    <motion.span
                      style={{ display: 'flex' }}
                      animate={refreshing ? { rotate: 360 } : {}}
                      transition={{ duration: 0.8, repeat: refreshing ? Infinity : 0, ease: 'linear' }}>
                      {loadingWarnings ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                    </motion.span>
                  </button>
                </>
              )}
            </>
          } />

        <Pane>
          {/* Tabs and the severity filter share one row — on a phone the filter
              wraps underneath rather than squeezing the tabs. */}
          <div className="flex items-center gap-2 flex-wrap" style={{ marginBottom: 16 }}>
            {tabs.length > 1 && (
              <div
                role="tablist"
                style={{
                  display: 'inline-flex', gap: 2, padding: 3, borderRadius: 13,
                  background: 'var(--glass-fill)', border: '1px solid var(--glass-hairline)',
                }}>
                {tabs.map((t) => {
                  const on = t.id === currentTab.id;
                  return (
                    <button
                      key={t.id} type="button" role="tab" aria-selected={on}
                      onClick={() => setWarnTab(t.id)}
                      style={{
                        /* 38px so it is a comfortable tap target on a phone;
                           the padding alone left it at 33. */
                        position: 'relative', minHeight: 38, padding: '0 15px', borderRadius: 10,
                        border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                        fontSize: '0.82rem', fontWeight: 650, letterSpacing: '-0.01em',
                        background: on ? 'var(--glass-fill-strong)' : 'transparent',
                        boxShadow: on ? 'var(--glass-shadow), inset 0 1px 0 var(--glass-highlight)' : 'none',
                        color: on ? 'var(--ink-1)' : 'var(--ink-2)',
                        transition: 'background 200ms ease, color 200ms ease',
                      }}>
                      {t.label}
                      {t.rows.length > 0 && (
                        <span style={{
                          marginLeft: 7, padding: '1px 7px', borderRadius: 99,
                          fontSize: '0.68rem', fontWeight: 800,
                          background: 'var(--tint-amber)', color: 'var(--ink-1)',
                        }}>{t.rows.length}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            <div style={{ marginLeft: 'auto' }}>
              <SeverityFilter value={severityFilter} onChange={setSeverityFilter} />
            </div>
          </div>

          <AnimatePresence mode="wait">
            {loadingWarnings ? (
              <LoadingSpinner key="loading" label="Fetching Met Office warnings…" />
            ) : currentTab.rows.length > 0 ? (
              <motion.div
                key={`rows-${currentTab.id}-${severityFilter}`}
                className="grid md:grid-cols-2 gap-3 md:gap-4"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {currentTab.rows.map((warning, index) => (
                  <div
                    key={warning.id ?? `${warning.type}-${warning.severity}-${warning.validFrom}-${warning.validTo}-${index}`}
                    className="relative">
                    <WarningCard
                      warning={warning} index={index} isUpcoming={currentTab.upcoming}
                      isOwner={isOwner} onDelete={deleteManualWarning} onOpen={openWarningMap} />
                  </div>
                ))}
              </motion.div>
            ) : unread ? (
              <EmptyState key="unread" icon={AlertTriangle} iconColor="var(--ink-3)"
                title="The warnings could not be loaded" body="Please try again in a minute, or look at the Met Office’s own page below." />
            ) : (
              <EmptyState
                key={`empty-${currentTab.id}-${severityFilter}`}
                icon={CloudSun} iconColor="var(--accent-uk)"
                title={severityFilter
                  ? `No ${severityFilter} warnings ${currentTab.upcoming ? 'upcoming' : 'in force'}`
                  : currentTab.upcoming ? 'Nothing upcoming' : 'Nothing in force'}
                body={currentTab.upcoming
                  ? 'The Met Office has issued no warnings for the days ahead.'
                  : 'The Met Office has no weather warnings in force for the UK.'} />
            )}
          </AnimatePresence>

          {/* The three ways out of this panel, together, at the foot of the
              thing they belong to — rather than floating below the section. */}
          <div className="flex flex-wrap items-center gap-2" style={{ marginTop: 18 }}>
            <button type="button" onClick={() => openWarningMap()} style={quietBtn}>
              <AlertTriangle style={{ width: 14, height: 14 }} /> Warning map
            </button>
            {/* Every warning on record, in its own liquid-glass sheet like the map: a calendar,
                a year at a glance, search and filters, and each warning's map and full detail. */}
            <button type="button" onClick={() => setShowWarningsArchive(true)} style={quietBtn}>
              <History style={{ width: 14, height: 14 }} /> Archive
            </button>
            <a
              href="https://www.metoffice.gov.uk/weather/warnings-and-advice/uk-warnings"
              target="_blank" rel="noopener noreferrer"
              style={{ ...quietBtn, marginLeft: 'auto', textDecoration: 'none' }}>
              Met Office <ExternalLink style={{ width: 13, height: 13 }} />
            </a>
          </div>
        </Pane>
      </Section>
    );

  // ────────────────────────────────────────────────────────────────────────────

  return (
    <div
      className="lg-page min-h-screen scroll-smooth relative">

      {/* ── The ground ──────────────────────────────────────────────────────────
          Three slow orbs behind everything. Glass needs something to refract:
          on a flat fill the panes are just grey rectangles, because there is
          nothing behind them for the blur to bend. This is what they are made
          of. It is fixed, so the panes move over it as you scroll and the light
          behind them shifts — which is the whole illusion. */}
      <div className="lg-ambient" aria-hidden="true">
        <i className="lg-orb-a" /><i className="lg-orb-b" /><i className="lg-orb-c" />
      </div>

      {/* The light/dark switch now lives in the nav bar beside Account, where
          it is one control among the site's others and is on every page rather
          than only this one. It used to be a fixed circle floating over the
          bottom-right corner, on top of whatever happened to be under it. */}



      <main style={{ position: 'relative', zIndex: 1, paddingBottom: 'clamp(40px, 8vw, 88px)' }}>

        {/* ══ OPENING ═══════════════════════════════════════════════════════════
            What replaced the old hero: no particle field, no pulsing orbs, no
            giant gradient wordmark, no row of social icons. A logo, the name,
            one line, and the single fact a weather site exists to tell you —
            whether anything is in force right now. Everything else that used to
            be crammed in here had somewhere better to be. */}
        <header
          className="mx-auto w-full px-4 sm:px-6"
          style={{
            maxWidth: 1120,
            paddingTop: 'clamp(40px, 9vw, 92px)',
            paddingBottom: 'clamp(4px, 1vw, 10px)',
            textAlign: 'center',
          }}>
          <motion.div
            initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.75, ease: [0.22, 0.61, 0.36, 1] }}>

            {settings?.logo_url && (
              <motion.img
                src={sized(settings.logo_url, 320)} alt=""
                style={{
                  height: 'clamp(56px, 11vw, 92px)', width: 'auto',
                  margin: '0 auto clamp(16px, 3vw, 24px)', display: 'block',
                  objectFit: 'contain',
                  filter: 'drop-shadow(0 8px 26px rgba(0,0,0,0.28))',
                }}
                initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: 0.06, duration: 0.7, ease: [0.22, 0.61, 0.36, 1] }} />
            )}

            {/* "UK" carries the accent, so the wordmark reads as MyWeather ·
                UK rather than one long run of letters. Split on the suffix
                rather than hard-coding the string: an admin can rename the
                site, and a name that does not end in UK simply renders whole. */}
            <h1 className="lg-display" translate="no" style={{ margin: 0 }}>
              {(() => {
                const name = settings?.site_name || 'MyWeatherUK';
                /* December to February the name wears its winter dress, as it does in the top bar */
                const dress = season();
                if (dress.christmas) return <FestiveWordmark name={name} christmas />;
                if (!/UK$/.test(name) || name.length < 3) return name;
                return (
                  <>
                    {name.slice(0, -2)}
                    <span style={{ color: 'var(--accent-uk)' }}>UK</span>
                  </>
                );
              })()}
            </h1>

            {settings?.description && (
              <p className="lg-body max-[999px]:hidden" style={{
                margin: 'clamp(10px, 2vw, 16px) auto 0',
                /* Wide enough that the site's own description reads as two or
                   three lines rather than a narrow column of six. */
                maxWidth: '54ch', textWrap: 'balance',
              }}>
                {settings.description}
              </p>
            )}
            {/* On a phone or tablet the site's line stands here instead of the description: the top
                bar, which carries it beside Account on wider screens, has no room for it below
                1000 px (SiteNav.jsx). */}
            <p className="lg-body flex flex-wrap justify-center min-[1000px]:hidden" style={{
              margin: 'clamp(10px, 2vw, 16px) auto 0', columnGap: 16, rowGap: 2, letterSpacing: '0.01em',
            }}>
              <span style={{ whiteSpace: 'nowrap', fontWeight: 700, color: 'var(--ink-1)' }}>Alert. Aware. Safe</span>
              <span style={{ whiteSpace: 'nowrap' }}>For A Brighter Future</span>
            </p>

            {/* The status line. A live dot and a sentence — the same information
                the old pill and its amber count badge carried between them. */}
            <AnimatePresence>
              {!loadingWarnings && (
                <motion.button
                  type="button" onClick={goToWarnings}
                  aria-label={`${statusText}. Go to the weather warnings.`}
                  initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                  transition={{ delay: 0.18, duration: 0.5 }}
                  className="lg-pane lg-status"
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 10,
                    padding: '10px 18px', borderRadius: 99,
                    marginTop: 'clamp(18px, 3.5vw, 28px)',
                  }}>
                  <span style={{ position: 'relative', display: 'flex', width: 9, height: 9 }}>
                    <span className="lg-ping" style={{
                      position: 'absolute', inset: 0, borderRadius: 99, background: statusDot, opacity: 0.75,
                    }} />
                    <span style={{ position: 'relative', width: 9, height: 9, borderRadius: 99, background: statusDot }} />
                  </span>
                  <span style={{ fontSize: '0.9rem', fontWeight: 650, color: 'var(--ink-1)' }}>
                    {statusText}
                  </span>
                  <ChevronDown aria-hidden="true" style={{ width: 15, height: 15, color: 'var(--ink-3)', marginRight: -4 }} />
                </motion.button>
              )}
            </AnimatePresence>
          </motion.div>
        </header>

        {/* ══ MYWEATHERUK GRAPHICS, when one is in force: straight under the title ══ */}
        {graphicsOnTop && <div id="forecasts"><ForecastSection forecasts={forecasts} isOwner={isOwner} /></div>}

        {/* A red wildfire warning is the one thing allowed to interrupt. */}
        {redWildfire && (
          <Section>
            <motion.div
              initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
              className="lg-pane"
              style={{
                display: 'flex', alignItems: 'center', gap: 13,
                padding: 'clamp(14px, 3vw, 18px) clamp(16px, 3vw, 22px)',
                background: 'var(--tint-red)',
                borderColor: 'rgba(248,113,113,0.42)',
              }}>
              <AlertTriangle style={{ width: 20, height: 20, color: '#f87171', flexShrink: 0 }} />
              <p style={{
                margin: 0, fontSize: '0.88rem', fontWeight: 700, letterSpacing: '-0.01em',
                color: 'var(--ink-1)',
              }}>
                The UK Government has issued a nationwide wildfire warning
              </p>
            </motion.div>
          </Section>
        )}

        {showCountdown && (
          <Section>
            <CountdownDisplay
              target={settings.countdown_target}
              title={settings.countdown_title}
              description={settings.countdown_description} />
          </Section>
        )}

        {/* An amber or red warning outranks everything below the fold. */}
        {promoteWarnings && warningsBlock}

        {/* ══ CONDITIONS ════════════════════════════════════════════════════════ */}
        <Section id="cityConditions">
          <SectionHeader eyebrow="Right now" title="Around the world" />
          <Pane pad={false} style={{ padding: 'clamp(12px, 2.4vw, 18px)' }}>
            <CityConditions />
          </Pane>
        </Section>

        {!promoteWarnings && warningsBlock}

        {/* ══ RADAR ═════════════════════════════════════════════════════════════ */}
        <Section id="liveRadar">
          <SectionHeader eyebrow="Met Office" title="Rain radar" />
          {/* The Met Office 1 km radar for the last three hours, then MWUK SHORT's rain for the next
              few, in the Model Data page's colours, light or dark with the page (it brings its own
              ground and controls, so the pane only gives it an edge and a shadow). */}
          <Pane pad={false}>
            <LocationRadar scope="uk" light={!isDark} />
          </Pane>
        </Section>

        {/* ══ FORECASTS ═════════════════════════════════════════════════════════
            Rendered once. It used to appear in two places in the tree, the same
            component with the same props, picked between by whether the list was
            empty — which only moved where its empty state landed. */}
        {!graphicsOnTop && <div id="forecasts"><ForecastSection forecasts={forecasts} isOwner={isOwner} loading={graphicsLoading} failed={graphicsFailed} /></div>}


        {/* ══ GRAPHICS ══════════════════════════════════════════════════════════ */}
        {featuredGraphics?.length > 0 && (
          <Section id="graphics">
            <SectionHeader
              eyebrow="Published"
              title="Latest graphics" />
            <div
              style={{
                display: 'grid', gap: 'clamp(12px, 2vw, 18px)',
                gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))',
              }}>
              {featuredGraphics.map((graphic, index) => (
                <motion.a
                  key={graphic.id}
                  href={graphic.image_url} target="_blank" rel="noopener noreferrer"
                  className="lg-pane lg-lift"
                  style={{ display: 'block', textDecoration: 'none' }}
                  initial={{ opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={{ delay: Math.min(index * 0.06, 0.3), duration: 0.45 }}>
                  <img
                    src={sized(graphic.image_url, 800)} srcSet={sizedSet(graphic.image_url, [480, 800, 1200])}
                    sizes="(min-width: 640px) 360px, 100vw" alt={graphic.title} loading="lazy" decoding="async"
                    style={{ display: 'block', width: '100%', aspectRatio: '16 / 9', objectFit: 'cover' }} />
                  <div style={{ padding: 'clamp(13px, 2.4vw, 17px)' }}>
                    <h3 style={{
                      margin: 0, fontSize: '0.98rem', fontWeight: 650,
                      letterSpacing: '-0.015em', color: 'var(--ink-1)',
                    }}>
                      {graphic.title}
                    </h3>
                    {graphic.description && (
                      <p style={{
                        margin: '5px 0 0', fontSize: '0.84rem', lineHeight: 1.5, color: 'var(--ink-2)',
                        display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }}>
                        {graphic.description}
                      </p>
                    )}
                    <ConditionChips graphic={graphic} max={3} className="mt-2.5" />
                    <ThunderstormRisks data={graphic.thunderstorm_data} className="mt-1.5" />
                  </div>
                </motion.a>
              ))}
            </div>
          </Section>
        )}

      </main>

      <WarningsMapModal isOpen={showWarningsMap} onClose={() => { setShowWarningsMap(false); setMapFocus(null); }} warnings={mergedAll} focus={mapFocus} />
      <WarningsArchiveModal isOpen={showWarningsArchive} onClose={() => setShowWarningsArchive(false)} />

      {/* ══ FOOTER ══════════════════════════════════════════════════════════════
          Where the social links live now. They were in the hero, competing with
          the forecast for the first screen; this is what a footer is for. */}
      <footer style={{ position: 'relative', zIndex: 1 }}>
        <div
          className="mx-auto w-full px-4 sm:px-6"
          style={{
            maxWidth: 1120,
            paddingTop: 'clamp(28px, 5vw, 48px)',
            paddingBottom: 'calc(clamp(28px, 5vw, 48px) + env(safe-area-inset-bottom, 0px))',
          }}>
          <div className="lg-pane" style={{
            padding: 'clamp(18px, 3.2vw, 26px)',
            display: 'flex', flexWrap: 'wrap', alignItems: 'center',
            gap: 'clamp(12px, 3vw, 20px)',
          }}>
            <div style={{ minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: '0.86rem', fontWeight: 650, color: 'var(--ink-1)' }}>
                © {new Date().getFullYear()} {settings?.site_name || 'MyWeatherUK'}
              </p>
              <p style={{ margin: '3px 0 0', fontSize: '0.78rem', color: 'var(--ink-3)' }}>
                Location Weather: our own MWUK forecast in the UK and Europe, the Met Office and ECMWF elsewhere
              </p>
            </div>
            <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
              <p style={{
                margin: '0 0 7px', fontSize: '0.74rem', fontWeight: 700,
                letterSpacing: '0.04em', color: 'var(--ink-3)',
              }}>
                Our Social Media Pages:
              </p>
              <SocialLinks settings={settings} />
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
