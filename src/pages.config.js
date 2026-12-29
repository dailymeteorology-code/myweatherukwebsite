/* The pages with an address of their own name (/Hub, /Radar, /More …) inside the site's frame (Layout.jsx), and which of them "/" shows when the
   admin has not chosen one (App.jsx, LandingPage). The other pages have their routes in App.jsx. */
import { lazyPage } from './lib/lazyPage';
import __Layout from './Layout.jsx';

/* each page a script of its own, fetched when it is first opened (3 Dec 2026, lib/lazyPage.jsx) */
const Hub = lazyPage(() => import('./pages/Home'));                     // the old home page: the Hub since 17 Nov 2026
const LocationWeather = lazyPage(() => import('./pages/LocationForecast'));
const Warnings = lazyPage(() => import('./pages/Warnings'));
const More = lazyPage(() => import('./pages/More'));
const Radar = lazyPage(() => import('./pages/Radar'));                  // the app's Radar tab (17 Nov 2026)
const Settings = lazyPage(() => import('./pages/Settings'));


export const PAGES = {
    /* 17 Nov 2026, the iOS-app redesign: "Home" is the weather where you are (the landing page setting
       names it), the old home page is the Hub, and the app's Warnings and More tabs are pages of their own */
    "Home": LocationWeather,
    "Hub": Hub,
    "LocationWeather": LocationWeather,
    "More": More,
    "Radar": Radar,
    "Warnings": Warnings,
    "Settings": Settings,
};

export const pagesConfig = {
    mainPage: "Home",
    Pages: PAGES,
    Layout: __Layout,
};