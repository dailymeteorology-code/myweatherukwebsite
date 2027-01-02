import React, { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import AppTabBar from '@/components/app/AppTabBar';
import FirstVisitNotices from '@/components/app/FirstVisitNotices';
import WhatsNew from '@/components/app/WhatsNew';
import WrappedHost from '@/components/wrapped/WrappedHost';
import SiteNav from '@/components/nav/SiteNav';
import MobileHeader from '@/components/MobileHeader';
import { useTheme } from '@/components/ThemeContext';
import { useTrail } from '@/lib/appBack';




function LayoutContent({ children, currentPageName }) {
  const { isDark } = useTheme();
  const location = useLocation();
  useTrail();                                   // which page each step of this visit's history holds, for Back (lib/appBack.js)
  const [userRole, setUserRole] = useState(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  // AdminSettings runs its own tabbed chrome, so the site nav stays off it.
  const showSiteNav = !location.pathname.startsWith('/AdminSettings');
  /* The iOS-app redesign (17 Nov 2026): the pages built as an app's screens (the home page, the Hub, Warnings,
     Radar, Model Data, More) carry their own titles and bars, so the phone's website bar ("MyWeather" and the logo)
     stays off them, as an app has none; its room goes to the screen. */
  const path = location.pathname;
  const isHome = path === '/' || path === '/Home';
  const appScreen = isHome || ['/LocationWeather', '/Hub', '/Warnings', '/Radar', '/ModelData', '/SnowWatch', '/TCMOutlooks', '/TCMNova', '/TCMHyper', '/TCMV5', '/TCMFrost', '/More'].includes(path);

  useEffect(() => {
    (async () => {
      try {
        const { mwuk } = await import('@/api/mwuk');
        const user = await mwuk.auth.me();
        setUserRole(user?.role);
        setIsAuthenticated(true);
      } catch {
        setIsAuthenticated(false);
      }
    })();
  }, []);

  return (
    <div className={isDark ? 'bg-slate-900 min-h-screen' : 'bg-slate-50 min-h-screen'}
      style={{ paddingLeft: 'env(safe-area-inset-left, 0px)', paddingRight: 'env(safe-area-inset-right, 0px)' }}>
      {!appScreen && <MobileHeader />}
      {showSiteNav && <SiteNav userRole={userRole} isAuthenticated={isAuthenticated} />}
        {/* room for the floating tab bar on phones (its height lives in app-tabbar.css); no pull to refresh
            (17 Nov 2026, at the user's request) */}
        <div className="pb-[var(--app-tabbar-space)] md:pb-0">
          {children}
        </div>
      <AppTabBar />
      {isHome && window.name !== 'mwuk-on-air' && <FirstVisitNotices />}
      {/* MyWeather Wrapped: a place's 2026 as a story, by itself on a computer's home page in January 2027 (components/wrapped) */}
      <WrappedHost />
      {/* the update's news, on the first three visits after it (WhatsNew.jsx) */}
      <WhatsNew />
    </div>
  );
}

export default function Layout({ children, currentPageName }) {
  return (
    <LayoutContent currentPageName={currentPageName}>
      {children}
    </LayoutContent>
  );
}