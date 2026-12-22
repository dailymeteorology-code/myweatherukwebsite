/* What needs a MyWeatherUK account (3 Dec 2026, the user: "make it so that some models on the model data page
   and some other features on the website need you to have an account to work, but don't pick common options for
   model data. Also for all MWUK and TCM models you need to have an account on the model data page and overall.
   But you can view TCM V3, that is the only model where you don't need an account").

   One list for both sides: the server (server/accountGate.js) refuses the data to anyone not signed in, and the
   pages (components/auth/AccountGate.jsx) say so in plain words with the way to sign in. Plain data only: the
   server imports this file as it is.

   9 Dec 2026 (the user, for the first update after the launch: "remove the thing that you need to log in to see
   stuff"): nothing on the site needs an account to be SEEN any more, so every list below is empty. The lists and
   both locks stay, so a model, a route or a page can be put behind an account again by naming it here. What an
   account is still for is what belongs to a person: saved places and settings across devices, notifications. */

/* Model Data: MyWeatherUK's own models, and the less common ones. The everyday models (Met Office UKV and
   Global, ECMWF IFS and AIFS, GFS, GEFS mean, ICON-EU, AROME, ECMWF ENS mean) stay open to everyone. */
export const MWUK_MODELS = [];          // were: consensus, mix, frost
export const SPECIALIST_MODELS = [];    // were: aigfs, aifs_ensm, gefs_aer, gdps, meps, arpege, replay
export const ACCOUNT_MODELS = new Set([...MWUK_MODELS, ...SPECIALIST_MODELS]);
export const modelNeedsAccount = (id) => ACCOUNT_MODELS.has(String(id || ''));

/* The data behind the TCM models (TCM NOVA, TCM V5, TCM FROST and the TCM archive and verification). TCM V3
   (/api/tcm-v3) is the one TCM model open to everyone, and so is the Met Office lightning the TCM pages draw
   (/api/nova/lightning/day): that is observed lightning, not a TCM model. */
const OPEN_API = [/^\/api\/nova\/lightning\/day\b/];
const ACCOUNT_API = [];                 // were: /api/nova/, /api/frost/, /api/tcm-v5/, /api/tcm-archive/

/** Does this API path need an account? (path without the query string) */
export function apiNeedsAccount(path) {
  const p = String(path || '');
  if (OPEN_API.some((r) => r.test(p))) return false;
  if (ACCOUNT_API.some((r) => r.test(p))) return true;
  const m = /^\/api\/modeldata\/(?:frames|made)\/([^/]+)\//.exec(p);
  return !!(m && modelNeedsAccount(decodeURIComponent(m[1])));
}

/* Pages that need an account, and what each is called on the sign-in prompt. TCM & MWUK is open on its TCM V3
   view and, when they are named here, asks for an account on TCM NOVA and MWUK FROST (the page itself decides:
   pages/TCMOutlooks.jsx, components/tcm/TCMScreen.jsx). */
export const ACCOUNT_PAGES = {
  /* none since 9 Dec 2026. A page named here is locked again (App.jsx wraps these in RequireAccount, which
     lets a page with no name through; tcmfrost is a view of TCM & MWUK, which checks it itself): tcmfrost 'MWUK FROST', tcmarchive 'the TCM Archive', tcmverification
     'TCM Verification', forecastverification 'Forecast Verification', weatherscenarios 'Weather Scenarios' */
};
