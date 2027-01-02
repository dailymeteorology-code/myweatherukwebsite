/* What the News pages know about a story besides its text: its category's mark, the picture that stands for it, its date and how long it takes
   to read (2 Jan 2027, for the new News page).

   A story without a picture of its own gets one of the site's own skies (public/story-skies, drawn by the Location page's sky): by what its
   title is about, else by its category, and never the sky of the two stories before it. */
import { BarChart3, CloudLightning, CloudSun, Megaphone, Newspaper, Thermometer } from 'lucide-react';
import { coverOf } from '@/lib/article';

/* the NewsArticle categories (the admin editor's NEWS_CATS) */
export const CATS = { Analysis: BarChart3, Storm: CloudLightning, Climate: Thermometer, Forecast: CloudSun, Update: Megaphone };
export const iconOf = (a) => CATS[a.category] || Newspaper;

const BY_WORD = [[/snow|blizzard|\bice\b|beast from/i, 'snow'], [/aurora|northern lights/i, 'aurora'], [/storm|thunder|lightning/i, 'storm'], [/\bwinds?\b|gale/i, 'wind'], [/frost|cold|freez/i, 'frost'],
  [/rain|flood|wettest/i, 'rain'], [/driest|drought|\bheat|hottest|warmest|summer/i, 'hot']];
const BY_KIND = { Analysis: ['clear', 'sunrise', 'wind'], Storm: ['storm', 'rain', 'wind'], Climate: ['hot', 'clear', 'frost'], Forecast: ['clear', 'wind', 'sunrise'], Update: ['sunrise', 'clear', 'aurora', 'night'] };
/** The sky of every story: { id: name }. `articles` newest first. */
export function skiesOf(articles) {
  const out = {}, last = [];
  for (const a of [...articles].reverse()) {
    const own = BY_WORD.find(([re]) => re.test(a.title))?.[1], list = BY_KIND[a.category] || ['clear', 'sunrise', 'night'];
    const sky = own && own !== last.at(-1) ? own : list.find((s) => !last.slice(-2).includes(s)) || list[0];
    out[a.id] = sky; last.push(sky);
  }
  return out;
}

/** A picture's address at a width: the site's own uploads come through its resizer. */
export const sized = (src, w) => src.replace(/^\/uploads\/([\w.-]+\.(?:jpe?g|png|webp))$/i, `/api/img/$1?w=${w}`);
/** The story's own picture, or null. */
export const pictureOf = coverOf;

export const dateOf = (iso, opts = { day: 'numeric', month: 'long', year: 'numeric' }) => {
  const d = new Date(iso || '');
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', opts);
};
export const minutesOf = (body) => Math.max(1, Math.round((body || '').replace(/\[\[[^\]]*\]\]/g, '').split(/\s+/).filter(Boolean).length / 220));
