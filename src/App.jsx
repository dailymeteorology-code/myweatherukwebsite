import { Toaster } from "@/components/ui/toaster"
import { Toaster as SonnerToaster } from "@/components/ui/sonner"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import NavigationTracker from '@/lib/NavigationTracker'
import { pagesConfig } from './pages.config'
import { lazyPage, warmPages } from '@/lib/lazyPage';
import { BrowserRouter as Router, Route, Routes, useLocation } from 'react-router-dom';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import RequireAccount from '@/components/auth/AccountGate';
import { ACCOUNT_PAGES } from '@/lib/accountAccess';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import SiteDisabled from '@/pages/SiteDisabled';
const AdminSettings = lazyPage(() => import('@/pages/AdminSettings'));
import AdminOnlyRoute from '@/components/AdminOnlyRoute';
const Lightning = lazyPage(() => import('@/pages/Lightning'));
const WeatherPatterns = lazyPage(() => import('@/pages/WeatherPatterns'));
const TCMOutlooks = lazyPage(() => import('@/pages/TCMOutlooks'));
const Status = lazyPage(() => import('@/pages/Status'));
const News = lazyPage(() => import('@/pages/News'));
const ModelData = lazyPage(() => import('@/pages/ModelData'));
const TCMArchive = lazyPage(() => import('@/pages/TCMArchive'));
const MyWeatherArchive = lazyPage(() => import('@/pages/MyWeatherArchive'));
const ActiveGraphics = lazyPage(() => import('@/pages/ActiveGraphics'));
const WeatherScenarios = lazyPage(() => import('@/pages/WeatherScenarios'));
const ForecastVerification = lazyPage(() => import('@/pages/ForecastVerification'));
const LiveStream = lazyPage(() => import('@/pages/LiveStream'));
const TCMVerification = lazyPage(() => import('@/pages/TCMVerification'));
const TCMOutlook = lazyPage(() => import('@/pages/TCMOutlook'));
const TCMOutlookArchive = lazyPage(() => import('@/pages/TCMOutlookArchive'));
const Login = lazyPage(() => import('@/pages/Login'));
const Register = lazyPage(() => import('@/pages/Register'));
const ForgotPassword = lazyPage(() => import('@/pages/ForgotPassword'));
const ResetPassword = lazyPage(() => import('@/pages/ResetPassword'));
const Notifications = lazyPage(() => import('@/pages/Notifications'));
import NotifyHere from '@/components/notify/NotifyHere';
import { Navigate } from 'react-router-dom';
import { memo, useState, useEffect, useLayoutEffect, useRef, useMemo } from 'react';
import '@/components/app/app-screens.css';
import { SectionActiveContext } from '@/components/app/sectionActive';
import ScreenBoundary from '@/components/app/ScreenBoundary';
const TCMScreen = lazyPage(() => import('@/components/tcm/TCMScreen'));
const HomeClassic = lazyPage(() => import('@/pages/HomeClassic'));
import { prefetchRadar } from '@/components/radar/radarFeed';
import { motion } from 'framer-motion';
import { mwuk } from '@/api/mwuk';

const PHONE_Q = '(max-width: 767.98px)';
const { Pages, Layout, mainPage } = pagesConfig;
const mainPageKey = mainPage ?? Object.keys(Pages)[0];
const MainPage = mainPageKey ? Pages[mainPageKey] : <></>;

/* Each page is a script of its own (3 Dec 2026, lib/lazyPage.jsx). The one the address names is asked for at
   once, as this file is read and before anything is drawn, so it arrives with the site's own script and not
   after it; the app's other sections follow once the first page is up and the browser has nothing to do, so
   going to them afterwards is as instant as it was when everything came in one script. */
{
  const first = `/${window.location.pathname.split('/')[1] || ''}`.toLowerCase();
  const small = window.matchMedia(PHONE_Q).matches;
  const byPath = {
    '/': small ? Pages.Home : HomeClassic, '/home': small ? Pages.Home : HomeClassic, '/hub': small ? Pages.Hub : HomeClassic,
    '/locationweather': Pages.LocationWeather, '/modeldata': ModelData, '/snowwatch': ModelData, '/m': ModelData, '/warnings': Pages.Warnings, '/radar': Pages.Radar, '/more': Pages.More,
    '/tcmoutlooks': small ? TCMScreen : TCMOutlooks, '/tcmnova': small ? TCMScreen : TCMOutlooks, '/tcmv5': small ? TCMScreen : TCMOutlooks, '/tcmfrost': small ? TCMScreen : TCMOutlooks, '/tcmhyper': small ? TCMScreen : TCMOutlooks,
    '/lightning': Lightning, '/weatherpatterns': WeatherPatterns, '/weatherscenarios': WeatherScenarios, '/news': News, '/status': Status,
    '/forecastverification': ForecastVerification, '/livestream': LiveStream, '/login': Login, '/register': Register,
    '/settings': Pages.Settings, '/adminsettings': AdminSettings, '/tcmarchive': TCMArchive, '/myweatherarchive': MyWeatherArchive, '/activegraphics': ActiveGraphics,
    '/tcmoutlook': TCMOutlook, '/tcmoutlookarchive': TCMOutlookArchive, '/snowoutlook': TCMOutlook, '/snowoutlookarchive': TCMOutlookArchive,
  };
  byPath[first]?.preload?.();
  warmPages(small
    ? [Pages.Home, ModelData, TCMScreen, Pages.Warnings, Pages.Radar, Pages.More]
    : [HomeClassic, Pages.LocationWeather, ModelData, TCMOutlooks, Lightning, WeatherPatterns, WeatherScenarios, News]);
}

const LayoutWrapper = ({ children, currentPageName }) => Layout
  ? <Layout currentPageName={currentPageName}>{children}</Layout>
  : <>{children}</>;

/* ─── The app frame (17 Nov 2026, the iOS-app redesign) ───────────────────────
   "This is an app, not a website, we are not changing pages, we are going into a new section." The tab bar's
   sections (components/app/AppTabBar.jsx) are each made once, the first time they are opened, and then kept:
   the others stay mounted but hidden while one shows, so going back to a section is instant and it is as you
   left it (the place on Home, the map and its layer on Model Data, how far down you had scrolled). Each section
   keeps the address it last had (its own <Routes location>), so a hidden one never reacts to another's. Pages
   opened from More come and go as before, sliding in as an iOS app pushes a screen. The Layout, and with it the
   tab bar, is made once for all of them. This replaced PageWrapper, whose fade out, wait, fade in, progress bar
   and page-name flash made every tap feel like loading a new page. */
const SECTIONS = [
  { id: 'home', test: (p) => p === '/' || p === '/Home' || p === '/LocationWeather' },
  { id: 'model', test: (p) => p === '/ModelData' || p === '/SnowWatch' },
  { id: 'tcm', test: (p) => /^\/tcm(outlooks|nova|hyper|v5|frost)\/?$/i.test(p) },
  { id: 'warnings', test: (p) => p === '/Warnings' },
  { id: 'radar', test: (p) => p === '/Radar' },
  { id: 'more', test: (p) => p === '/More' },
];
/* On a computer (3 Dec 2026, the user: "on PC have the website go back to how it was which was the home page being
   first not the location weather") "/" is the home page again (pages/HomeClassic.jsx) and Location Weather is a
   page of its own, kept like the others. Phones keep the app's Home: the weather where you are, at either address. */
const sectionOf = (p, phone = true) => (!phone && p === '/LocationWeather' ? 'place' : SECTIONS.find((s) => s.test(p))?.id || null);
/* pages the sections show, so they are not routed twice */
const IN_SECTIONS = new Set(['Home', 'LocationWeather', 'Warnings', 'Radar', 'More']);

/* the landing page: the admin's choice (SiteSettings.landing_page), else the main page. News is a page of its own, not one of pages.config's */
const LANDING = { ...Pages, News };
function LandingSection({ phone }) {
  const [Page, setPage] = useState(() => MainPage);
  const [named, setNamed] = useState(null);
  useEffect(() => {
    mwuk.entities.SiteSettings.list().then((list) => {
      const lp = list[0]?.landing_page;
      setNamed(lp || null);
      setPage(() => (lp && LANDING[lp]) || MainPage);
    }).catch(() => {});
  }, []);
  /* a computer opens on the home page unless the admin's landing-page setting names some other page */
  if (!phone && (!named || named === 'Home' || named === 'Hub')) return <HomeClassic />;
  return <Page />;
}

/* the TCM & MWUK tab: on a phone the app's own screen (components/tcm/TCMScreen.jsx, 17 Nov 2026); computers and
   tablets have the full TCM NOVA, TCM V3 and MWUK FROST views (pages/TCMOutlooks.jsx) */
function usePhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(PHONE_Q).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(PHONE_Q);
    if (!mq) return undefined;
    const on = () => setPhone(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return phone;
}
function TCMSection() {
  const phone = usePhone();
  if (phone) return <TCMScreen />;
  return (
    <Routes>
      <Route path="/TCMNova" element={<TCMOutlooks forceEngine="nova" />} />
      <Route path="/TCMV5" element={<TCMOutlooks forceEngine="nova" />} />
      <Route path="/TCMHyper" element={<TCMOutlooks forceEngine="nova" product="hyper" />} />
      <Route path="/TCMFrost" element={<TCMOutlooks forceEngine="frost" />} />
      <Route path="*" element={<TCMOutlooks />} />
    </Routes>
  );
}

function SectionScreen({ id, phone }) {
  if (id === 'home') return <LandingSection phone={phone} />;
  if (id === 'place') { const Place = Pages.LocationWeather; return <Place />; }
  if (id === 'model') return <ModelData />;
  if (id === 'tcm') return <TCMSection />;
  const Page = Pages[{ warnings: 'Warnings', radar: 'Radar', more: 'More' }[id]];
  return Page ? <Page /> : null;
}

/* One kept section. Memoised (17 Nov 2026, the user: the Radar tab "very laggy"): the app frame draws again on
   every change of address, and each section used to be drawn again with it, every tab kept behind the one on show
   (Home's whole forecast, Model Data, TCM...), on every tap of the tab bar and every address Model Data writes.
   Now a section is drawn again only when it comes on show, goes, or its own address changes. */
const Section = memo(function Section({ id, loc, on, phone }) {
  return (
    /* a hidden section keeps its full size, out of sight (app-screens.css): hidden with display: none, every
       page that measures itself (Model Data's map, the radar, the charts) read a size of nothing and Model
       Data drew itself with a negative corner and took the app down */
    <div className="app-section" data-section={id} data-off={on ? undefined : ''}
      aria-hidden={on ? undefined : true} {...(on ? {} : { inert: '' })}>
      <SectionActiveContext.Provider value={on}>
        <ScreenBoundary>
          <Routes location={loc}>
            <Route path="*" element={<SectionScreen id={id} phone={phone} />} />
          </Routes>
        </ScreenBoundary>
      </SectionActiveContext.Provider>
    </div>
  );
});

/* the old public Graphic Studio's address: the admin's own studio for the admin, the home page for everyone else */
function StudioMoved() {
  const { user } = useAuth() || {};
  return <Navigate to={user?.role === 'admin' ? '/AdminSettings#storm-graphic' : '/'} replace />;
}

function AppFrame() {
  const location = useLocation();
  const phone = usePhone();
  const active = sectionOf(location.pathname, phone);
  /* each section opened so far, with the address it last had */
  const [kept, setKept] = useState(() => (active ? { [active]: location } : {}));
  /* The Radar and TCM tabs made ready unseen once the app has settled (phones, where the tab bar has them; 17 Nov
     2026, the user: Radar "basically instant", TCM "much much faster"): the radar's newest scan fetched
     (components/radar/radarFeed.js), then each tab made, hidden, with its map laid out and its picture drawn, so a
     tap only has to show it. One at a time, each when the phone has a moment. */
  const snow = /^\/snowwatch\/?$/i.test(location.pathname);
  const movedAt = useRef(0);                              // when another screen was last opened
  useEffect(() => {
    if (!window.matchMedia?.(PHONE_Q).matches) return undefined;
    /* Snow Watch has the phone to itself (31 Dec 2026, the user: "the constant crashing on mobile"): nothing is made ready behind it, and what was and has
       never been opened goes. It is made ready again when Snow Watch is left. */
    if (snow) { setKept((k) => (Object.values(k).some((l) => l.key === 'ahead') ? Object.fromEntries(Object.entries(k).filter(([, l]) => l.key !== 'ahead')) : k)); return undefined; }
    const timers = [], idles = [];
    const later = (fn) => idles.push(window.requestIdleCallback ? window.requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 500));
    /* never while a screen has only just been opened (1 Jan 2027, the user: "the radar jitter when going onto the radar on mobile"): the TCM tab was
       being made behind the Radar as it opened, and held the phone up */
    const ahead = (id, pathname, ms) => timers.push(setTimeout(() => later(() => {
      const quiet = movedAt.current ? performance.now() - movedAt.current : Infinity;
      if (quiet < 5000) { ahead(id, pathname, 5000 - quiet); return; }
      setKept((k) => (k[id] ? k : { ...k, [id]: { pathname, search: '', hash: '', state: null, key: 'ahead' } }));
    }), ms));
    timers.push(setTimeout(prefetchRadar, 2500));
    ahead('radar', '/Radar', 2600);
    ahead('tcm', '/TCMOutlooks', 6000);
    return () => { timers.forEach(clearTimeout); idles.forEach((h) => (window.cancelIdleCallback || clearTimeout)(h)); };
  }, [snow]);
  useEffect(() => {
    if (active) setKept((k) => (k[active] === location ? k : { ...k, [active]: location }));
  }, [active, location]);
  const sections = active ? { ...kept, [active]: location } : kept;

  /* each screen's scroll position: kept as you scroll, given back when you return to a section; a page opened
     from More starts at the top */
  const scrolls = useRef({});
  const showing = useRef(active || location.pathname);
  useEffect(() => {
    const save = () => { scrolls.current[showing.current] = window.scrollY; };
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, []);
  useLayoutEffect(() => {
    const key = active || location.pathname;
    if (showing.current === key) return;
    showing.current = key;
    movedAt.current = performance.now();
    window.scrollTo(0, active ? (scrolls.current[key] || 0) : 0);
  }, [active, location.pathname]);

  return (
    <LayoutWrapper currentPageName={active || location.pathname.slice(1) || 'Home'}>
      {Object.entries(sections).map(([id, loc]) => <Section key={id} id={id} loc={loc} on={id === active} phone={phone} />)}
      {!active && (
        <div key={location.pathname} className="app-push">
          <ScreenBoundary resetKey={location.pathname}>
          <Routes>
            {Object.entries(Pages).filter(([path]) => !IN_SECTIONS.has(path)).map(([path, Page]) => (
              <Route key={path} path={`/${path}`} element={<Page />} />
            ))}
            <Route path="/AdminSettings" element={<AdminOnlyRoute><AdminSettings /></AdminOnlyRoute>} />
            <Route path="/Lightning" element={<Lightning />} />
            {/* The page was "TCM Lightning" for its whole life, so every bookmark, share and in-app deep link
                still points at the old paths. They redirect rather than 404. */}
            <Route path="/TCMLightning" element={<Navigate to="/Lightning" replace />} />
            <Route path="/TCM" element={<Navigate to="/Lightning" replace />} />
            <Route path="/WeatherCriteria" element={<Navigate to="/" replace />} />
            <Route path="/News" element={<News />} />
            {/* pages for signed-in visitors (3 Dec 2026, lib/accountAccess.js ACCOUNT_PAGES; the server locks their data too).
                /TCMFrost, the snow model, is a view of the TCM & MWUK section above since 17 Dec 2026, which holds to the same list */}
            <Route path="/WeatherPatterns" element={<WeatherPatterns />} />
            <Route path="/Status" element={<Status />} />
            {/* the live tracker of a named storm is a part of Snow Watch (30 Dec 2026, components/modeldata/StormTracker.jsx) */}
            <Route path="/StormTracker" element={<Navigate to="/SnowWatch?storm=full" replace />} />
            {/* Snow Watch is a view of the Model Data section above; this is its address typed in small letters */}
            <Route path="/SnowWatch" element={<Navigate to="/SnowWatch" replace />} />
            <Route path="/TCMArchive" element={<RequireAccount what={ACCOUNT_PAGES.tcmarchive}><TCMArchive /></RequireAccount>} />
            {/* the 3-day Thunderstorm Outlook from TCM NOVA and its day-by-day archive (9 Dec 2026, server/tcmOutlook.js) */}
            <Route path="/TCMOutlook" element={<TCMOutlook />} />
            <Route path="/TCMOutlookArchive" element={<TCMOutlookArchive />} />
            {/* the same for snow, from MWUK FROST (24 Dec 2026, server/snowOutlook.js) */}
            <Route path="/SnowOutlook" element={<TCMOutlook kind="snow" />} />
            <Route path="/SnowOutlookArchive" element={<TCMOutlookArchive kind="snow" />} />
            <Route path="/MyWeatherArchive" element={<MyWeatherArchive />} />
            <Route path="/ActiveGraphics" element={<ActiveGraphics />} />
            <Route path="/WeatherScenarios" element={<RequireAccount what={ACCOUNT_PAGES.weatherscenarios}><WeatherScenarios /></RequireAccount>} />
            <Route path="/ForecastVerification" element={<RequireAccount what={ACCOUNT_PAGES.forecastverification}><ForecastVerification /></RequireAccount>} />
            {/* two older pages of graphics, long gone: their links land on the page there is now */}
            <Route path="/MyWeatherGraphics" element={<Navigate to="/ActiveGraphics" replace />} />
            <Route path="/Graphics" element={<Navigate to="/ActiveGraphics" replace />} />
            {/* the public Graphic Studio is gone (4 Dec 2026, the user: "just keep it on the admin page"): graphics
                are made in Admin Settings → Graphic Studio, and old links land there for the admin, home for
                everyone else */}
            <Route path="/GraphicStudio" element={<StudioMoved />} />
            <Route path="/ThunderstormStudio" element={<StudioMoved />} />
            <Route path="/ModelFeedback" element={<Navigate to="/ForecastVerification" replace />} />
            <Route path="/TCMVerification" element={<RequireAccount what={ACCOUNT_PAGES.tcmverification}><TCMVerification /></RequireAccount>} />
            {/* notifications on computers and phones (4 Dec 2026, server/notify) */}
            <Route path="/Notifications" element={<RequireAccount what="notifications" why="Get your forecast at the times you choose, and alerts when rain is about to start or stop, lightning is nearby or a Met Office warning covers you. An account is free and takes under a minute."><Notifications /></RequireAccount>} />
            {/* the Newsletter and Subscription pages were taken off the site on 3 Dec 2026: old links land somewhere real */}
            <Route path="/NewsletterSignup" element={<Navigate to="/News" replace />} />
            <Route path="/Subscription" element={<Navigate to="/" replace />} />
            {/* the first admin page, which Admin Settings had long taken over (gone on 29 Dec 2026) */}
            <Route path="/Dashboard" element={<Navigate to="/AdminSettings" replace />} />
            <Route path="*" element={<PageNotFound />} />
          </Routes>
          </ScreenBoundary>
        </div>
      )}
    </LayoutWrapper>
  );
}

// ─── Loading screen ───────────────────────────────────────────────────────
/* THE WHOLE THING IS THE WORDMARK, lit. What came before ran a radar sweep,
   three ripple rings, three orbiting dots, a pulsing core, a striking bolt, a
   full-screen lightning flash and a progress bar simultaneously — eight ideas
   inside two seconds, which is busy rather than impressive, and none of it said
   whose site you were waiting for.

   Now: isobars drifting behind, a single glint crossing the name, one light
   running the progress line. The keyframes live in index.css. */

/** The theme, as index.html stamped it before the first paint (from the saved preferences), so
 *  the loader matches the page from its first frame. */
const loaderIsDark = () => document.documentElement.classList.contains('dark');

function loaderPalette(isDark) {
  return isDark ? {
    bg: 'radial-gradient(ellipse 80% 62% at 50% 38%, #111d33 0%, #0a1220 55%, #070c16 100%)',
    scrim: 'rgba(7,12,22,0.72)',
    ink: '#eaf2fd',
    accent: '#56b6f5',
    isobar: 'rgba(125,175,235,0.18)',
    glint: 'rgba(255,255,255,0.92)',
    track: 'rgba(255,255,255,0.10)',
    sub: 'rgba(150,172,200,0.72)',
  } : {
    bg: 'radial-gradient(ellipse 80% 62% at 50% 38%, #e9f1fd 0%, #f5f9ff 55%, #ffffff 100%)',
    scrim: 'rgba(245,249,255,0.74)',
    ink: '#0d1726',
    accent: '#1d74c4',
    isobar: 'rgba(29,116,196,0.16)',
    /* Tinted, not white. The dark theme's glint is white because white over
       pale letters reads as a flash of light; the same white over the light
       theme's near-black letters wipes them out instead, which looks like a
       rendering fault rather than a highlight. A blue lift keeps the letters
       legible the whole way through and reads as a reflection crossing them. */
    glint: 'rgba(96,170,240,0.92)',
    track: 'rgba(13,23,38,0.11)',
    sub: 'rgba(71,92,117,0.8)',
  };
}

/** Pressure contours, drifting.
 *
 *  A weather site's loading screen may as well be a weather chart. Each curve
 *  repeats every 40 user units and slides by exactly 40, so the loop returns to
 *  an identical frame and there is no seam; the differing durations are what
 *  separate them into depth rather than one sheet sliding. */
function LoaderIsobars({ colour }) {
  const paths = useMemo(() => {
    const PERIOD = 40;
    return [0, 1, 2, 3, 4, 5].map((i) => {
      const y = 11 + i * 15.5;
      const amp = 3.2 + (i % 3) * 1.6;
      const phase = i * 1.07;
      const pts = [];
      for (let x = -60; x <= 180; x += 4) {
        const yy = y + Math.sin((x / PERIOD) * Math.PI * 2 + phase) * amp;
        pts.push(`${x},${yy.toFixed(2)}`);
      }
      return { d: `M${pts.join(' L')}`, dur: 20 + i * 6 };
    });
  }, []);

  return (
    <svg
      viewBox="0 0 120 100" preserveAspectRatio="none" aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
      {paths.map((p, i) => (
        <path
          key={i} className="mwuk-isobar" d={p.d} fill="none" stroke={colour}
          strokeWidth="0.5" strokeLinecap="round"
          style={{ animation: `mwuk-isobar ${p.dur}s linear infinite` }} />
      ))}
    </svg>
  );
}

/** The name, with a highlight travelling across the letters.
 *
 *  Two stacked copies: the readable one underneath carrying the two-tone
 *  colour, and an identical copy on top whose fill is a mostly-transparent
 *  gradient clipped to the glyphs. Only the second one animates, so the glint
 *  passes THROUGH the wordmark instead of over it, and "UK" keeps its accent —
 *  which a single clipped gradient could not do. */
function LoaderWordmark({ P, size }) {
  const type = {
    fontFamily: 'Archivo, system-ui, sans-serif',
    fontWeight: 800, fontSize: size, letterSpacing: '-0.035em',
    lineHeight: 1, whiteSpace: 'nowrap',
  };
  return (
    <span style={{ position: 'relative', display: 'inline-block' }}>
      <span translate="no" style={{ ...type, color: P.ink }}>
        MyWeather<span style={{ color: P.accent }}>UK</span>
      </span>
      <span
        aria-hidden="true" className="mwuk-glint"
        style={{
          ...type, position: 'absolute', left: 0, top: 0,
          backgroundImage: `linear-gradient(104deg, transparent 43%, ${P.glint} 50%, transparent 57%)`,
          backgroundSize: '260% 100%', backgroundRepeat: 'no-repeat',
          WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent',
          animation: 'mwuk-glint 2.9s ease-in-out infinite',
        }}>
        MyWeatherUK
      </span>
    </span>
  );
}

function LoaderTrack({ P, width }) {
  return (
    <div style={{ position: 'relative', width, height: 2, borderRadius: 99, background: P.track, overflow: 'hidden' }}>
      <span
        className="mwuk-runner"
        style={{
          position: 'absolute', top: 0, bottom: 0, left: 0, width: '38%', borderRadius: 99,
          background: `linear-gradient(90deg, transparent, ${P.accent}, transparent)`,
          animation: 'mwuk-runner 1.45s cubic-bezier(0.45, 0.05, 0.35, 1) infinite',
        }} />
    </div>
  );
}

/**
 * Full-screen loader, shown while auth and settings bootstrap.
 *
 * `compact` renders the same mark smaller and over a translucent scrim rather
 * than an opaque background, for use above a page that is already drawn.
 */
function PageLoader({ compact = false, note }) {
  const isDark = loaderIsDark();
  const P = loaderPalette(isDark);

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: compact ? 0.18 : 0.3 }}
      style={{
        position: 'fixed', inset: 0, zIndex: 9998,
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        gap: compact ? 18 : 26,
        background: compact ? P.scrim : P.bg,
        backdropFilter: compact ? 'blur(10px) saturate(130%)' : undefined,
        overflow: 'hidden',
      }}>
      <LoaderIsobars colour={P.isobar} />

      <div className="mwuk-breathe"
           style={{ position: 'relative', display: 'flex', flexDirection: 'column',
                    alignItems: 'center', gap: compact ? 16 : 22,
                    animation: 'mwuk-breathe 3.6s ease-in-out infinite' }}>
        <LoaderWordmark P={P} size={compact ? 'clamp(20px, 5vw, 30px)' : 'clamp(26px, 7vw, 46px)'} />
        <LoaderTrack P={P} width={compact ? 120 : 164} />
      </div>

      {note && (
        <p style={{
          position: 'relative', margin: 0,
          fontFamily: 'Archivo, system-ui, sans-serif', fontSize: 10, fontWeight: 700,
          letterSpacing: '0.22em', textTransform: 'uppercase', color: P.sub,
        }}>
          {note}
        </p>
      )}
    </motion.div>
  );
}

// ─── Main authenticated app ───────────────────────────────────────────────
const AuthenticatedApp = () => {
  const { isLoadingAuth, isLoadingPublicSettings, authError, user } = useAuth();
  const [siteSettings, setSiteSettings] = useState(null);
  const [accessGranted, setAccessGranted] = useState(() => localStorage.getItem('site_access_granted') === 'true');

  useEffect(() => {
    mwuk.entities.SiteSettings.list().then((list) => setSiteSettings(list[0] || null)).catch(() => {});
    /* a closed site opens by itself when its countdown ends: the server sees to that when the settings are read (server/index.js), and a page
       that is open at the time does it here */
    const over = (s) => s?.site_disabled && s.countdown_enabled && s.countdown_target && new Date(s.countdown_target) <= new Date();
    const id = setInterval(() => setSiteSettings((s) => (over(s) ? { ...s, site_disabled: false } : s)), 30000);
    return () => clearInterval(id);
  }, []);

  if (isLoadingPublicSettings || isLoadingAuth) {
    return <PageLoader note="Loading" />;
  }

  if (siteSettings?.site_disabled && user?.role !== 'admin' && !accessGranted) {
    /* signing in stays open while the site is closed, or its owner could not get back in to open it (28 Dec 2026) */
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="*" element={<SiteDisabled settings={siteSettings} onAccessGranted={() => setAccessGranted(true)} />} />
      </Routes>
    );
  }

  if (authError) {
    if (authError.type === 'user_not_registered') return <UserNotRegisteredError />;
    // NOTE: we intentionally do NOT force a redirect to /login on auth_required.
    // The site is public — visitors can browse without logging in. Pages that
    // must stay private (e.g. AdminSettings) are still gated by AdminOnlyRoute /
    // ProtectedRoute below, which redirect to /login only for THOSE routes.
  }

  return (
    <div>
      <NotifyHere />

      {/* The site's version (5.##.###, version.json) is at the foot of More, and nowhere else (17 Nov 2026, at
          the user's request); it used to float in the bottom-left corner of every page. */}
      <Routes>
        {/* Live streaming renders outside the app frame: no Layout chrome, nothing around it. */}
        <Route path="/LiveStream" element={<LiveStream />} />
        <Route path="/livestream" element={<LiveStream />} />
        {/* signing in: full-screen pages of their own, without the app's frame */}
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        {/* everything else: the app (AppFrame above) */}
        <Route path="*" element={<AppFrame />} />
      </Routes>
    </div>
  );
};

function App() {
  return (
    <AuthProvider>
      <QueryClientProvider client={queryClientInstance}>
        {/* a page opens at once, also while the one before it is still busy drawing */}
        <Router useTransitions={false}>
          <NavigationTracker />
          <AuthenticatedApp />
        </Router>
        <Toaster />
        <SonnerToaster />
      </QueryClientProvider>
    </AuthProvider>
  );
}

export default App;