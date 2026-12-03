/**
 * pages.config.js - Page routing configuration
 * 
 * This file is AUTO-GENERATED. Do not add imports or modify PAGES manually.
 * Pages are auto-registered when you create files in the ./pages/ folder.
 * 
 * THE ONLY EDITABLE VALUE: mainPage
 * This controls which page is the landing page (shown when users visit the app).
 * 
 * Example file structure:
 * 
 *   import HomePage from './pages/HomePage';
 *   import Dashboard from './pages/Dashboard';
 *   import Settings from './pages/Settings';
 *   
 *   export const PAGES = {
 *       "HomePage": HomePage,
 *       "Dashboard": Dashboard,
 *       "Settings": Settings,
 *   }
 *   
 *   export const pagesConfig = {
 *       mainPage: "HomePage",
 *       Pages: PAGES,
 *   };
 * 
 * Example with Layout (wraps all pages):
 *
 *   import Home from './pages/Home';
 *   import Settings from './pages/Settings';
 *   import __Layout from './Layout.jsx';
 *
 *   export const PAGES = {
 *       "Home": Home,
 *       "Settings": Settings,
 *   }
 *
 *   export const pagesConfig = {
 *       mainPage: "Home",
 *       Pages: PAGES,
 *       Layout: __Layout,
 *   };
 *
 * To change the main page from HomePage to Dashboard, use find_replace:
 *   Old: mainPage: "HomePage",
 *   New: mainPage: "Dashboard",
 *
 * The mainPage value must match a key in the PAGES object exactly.
 */
import { lazyPage } from './lib/lazyPage';
import __Layout from './Layout.jsx';

/* each page a script of its own, fetched when it is first opened (3 Dec 2026, lib/lazyPage.jsx) */
const Dashboard = lazyPage(() => import('./pages/Dashboard'));
const Hub = lazyPage(() => import('./pages/Home'));                     // the old home page: the Hub since 17 Nov 2026
const LocationWeather = lazyPage(() => import('./pages/LocationForecast'));
const Warnings = lazyPage(() => import('./pages/Warnings'));
const More = lazyPage(() => import('./pages/More'));
const Radar = lazyPage(() => import('./pages/Radar'));                  // the app's Radar tab (17 Nov 2026)
const RequestAccess = lazyPage(() => import('./pages/RequestAccess'));
const Settings = lazyPage(() => import('./pages/Settings'));
const Subscription = lazyPage(() => import('./pages/Subscription'));


export const PAGES = {
    "Dashboard": Dashboard,
    /* 17 Nov 2026, the iOS-app redesign: "Home" is the weather where you are (the landing page setting
       names it), the old home page is the Hub, and the app's Warnings and More tabs are pages of their own */
    "Home": LocationWeather,
    "Hub": Hub,
    "LocationWeather": LocationWeather,
    "More": More,
    "Radar": Radar,
    "Warnings": Warnings,
    "RequestAccess": RequestAccess,
    "Settings": Settings,
    "Subscription": Subscription,
}

export const pagesConfig = {
    mainPage: "Home",
    Pages: PAGES,
    Layout: __Layout,
};