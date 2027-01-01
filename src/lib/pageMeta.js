/* What each page of the site is called and what is on it (29 Dec 2026). Two readers of one list: the browser's tab, set as the address changes
   (lib/NavigationTracker.jsx), and the page as the server sends it (server/pageHead.js), which is what a search engine lists and what a link
   shows when somebody shares it. Every page used to be "MyWeatherUK" with the same line under it. The words are the menu's own
   (components/nav/SiteNav.jsx). Plain data only: the server reads this file as it is. */

export const SITE = 'MyWeatherUK';

/* hidden: not a page to find through a search engine */
const PAGES = {
  '/': { title: '', description: 'UK weather warnings, live radar, lightning tracking and storm outlooks.' },
  '/Hub': { title: 'Hub', description: 'Our graphics, live lightning, the weather across the UK and Ireland and the rain radar.' },
  '/LocationWeather': { title: 'Location Weather', description: 'Ten days of weather for any town in the world, from our own model MWUK in the UK and across Europe.' },
  '/Warnings': { title: 'Warnings', description: 'Met Office and MyWeatherUK warnings in force and upcoming, on a map and in the archive.' },
  '/Radar': { title: 'Radar', description: 'The live rain radar with lightning and warnings, and where the rain is heading in the hours ahead.' },
  '/ModelData': { title: 'Model Data', description: 'Maps from MWUK, the Met Office, ECMWF, GFS and more, with live radar and satellite, and outlooks for the weeks and months ahead.' },
  '/SnowWatch': { title: 'Snow Watch', description: 'The chance of snow for every region, town and postcode, hour by hour, from more than two hundred forecasts.' },
  '/Lightning': { title: 'Lightning', description: 'Live strikes worldwide, past days to replay, and AI lightning warnings.' },
  '/TCMOutlooks': { title: 'TCM & MWUK', description: 'Our own models: thunderstorms from TCM NOVA and TCM V3, the next 24 hours from Hyper-Short, and snow for the next ten days from MWUK FROST.' },
  '/TCMNova': { title: 'TCM NOVA', description: 'Our thunderstorm model for the UK, Europe and North Africa: the risk hour by hour and day by day.' },
  '/TCMHyper': { title: 'Hyper-Short', description: 'Our thunderstorm model for the next 24 hours.' },
  '/TCMFrost': { title: 'MWUK FROST', description: 'Our snow model: the chance of snow and how much, for the next ten days across the UK and Europe.' },
  '/TCMOutlook': { title: 'Thunderstorm Outlook', description: 'Where thunderstorms may form in the next three days, from TCM NOVA.' },
  '/TCMOutlookArchive': { title: 'Thunderstorm Outlook Archive', description: 'Every Thunderstorm Outlook since they began, day by day.' },
  '/SnowOutlook': { title: 'Snow Outlook', description: 'Where snow may fall in the next three days, from MWUK FROST.' },
  '/SnowOutlookArchive': { title: 'Snow Outlook Archive', description: 'Every Snow Outlook since they began, day by day.' },
  '/WeatherPatterns': { title: 'Weather Patterns', description: 'The pattern most likely for each of the next two weeks, and how sure the forecast is.' },
  '/WeatherScenarios': { title: 'Weather Scenarios', description: 'A library of the weather the UK can get, month by month and region by region.' },
  '/ActiveGraphics': { title: 'Active Graphics', description: 'Every forecast graphic of ours in force, and those coming up.' },
  '/MyWeatherArchive': { title: 'Archive', description: 'Every graphic we have issued, to look back on once it has ended.' },
  '/ForecastVerification': { title: 'Forecast Verification', description: 'Our forecast graphics with the lightning that followed drawn on top.' },
  '/TCMVerification': { title: 'TCM Verification', description: 'Each day’s TCM NOVA lightning risk against the lightning that came.' },
  '/TCMArchive': { title: 'TCM Archive', description: 'TCM NOVA’s runs over a day old: the UK, Europe and the Hyper-Short.' },
  '/News': { title: 'News', description: 'Weather stories and analysis for the UK and Ireland.' },
  '/Notifications': { title: 'Notifications', description: 'Forecasts, rain, lightning and warnings on your phone and computer.' },
  '/Status': { title: 'Status', description: 'Is every model, live feed and service working? Checked every minute.' },
  '/Settings': { title: 'Settings', description: 'Units, language and your account.', hidden: true },
  '/More': { title: 'More', description: 'Every page of MyWeatherUK.', hidden: true },
  '/AdminSettings': { title: 'Admin', description: 'Run the site: warnings, graphics, news and settings.', hidden: true },
  '/LiveStream': { title: 'Live Stream', description: 'MyWeatherUK live.', hidden: true },
  '/login': { title: 'Sign in', description: 'Sign in to MyWeatherUK.', hidden: true },
  '/register': { title: 'Create an account', description: 'Create a MyWeatherUK account.', hidden: true },
  '/forgot-password': { title: 'Forgot your password?', description: 'Choose a new password for your MyWeatherUK account.', hidden: true },
  '/reset-password': { title: 'New password', description: 'Choose a new password for your MyWeatherUK account.', hidden: true },
};

/* addresses that lead to another page (App.jsx) */
const OLD = {
  '/Home': '/', '/WeatherCriteria': '/', '/Subscription': '/', '/NewsletterSignup': '/News', '/TCMLightning': '/Lightning', '/TCM': '/Lightning',
  '/TCMV5': '/TCMNova', '/ModelFeedback': '/ForecastVerification', '/Graphics': '/ActiveGraphics', '/MyWeatherGraphics': '/ActiveGraphics',
  '/StormTracker': '/SnowWatch', '/Dashboard': '/AdminSettings', '/GraphicStudio': '/AdminSettings', '/ThunderstormStudio': '/AdminSettings',
};

const AT = new Map(Object.entries(PAGES).map(([path, page]) => [path.toLowerCase(), { path, ...page }]));
for (const [from, to] of Object.entries(OLD)) AT.set(from.toLowerCase(), AT.get(to.toLowerCase()));

/** The page at an address (capitals and a last slash make no difference, as in the browser), or null where there is none. */
export const pageAt = (address) => AT.get(String(address || '/').toLowerCase().replace(/\/+$/, '') || '/') || null;

/** Its title as the tab shows it: "Lightning · MyWeatherUK". */
export const titleOf = (name) => (name ? `${name} · ${SITE}` : SITE);

/** The pages a search engine is told about. */
export const openPages = () => [...new Set(AT.values())].filter((p) => !p.hidden);
