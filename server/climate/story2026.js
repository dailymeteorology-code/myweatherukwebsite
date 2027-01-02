/**
 * The News story on 2026 follows the Met Office's figures by itself (2 Jan 2027, the user: "auto update the article when the official figures
 * come out"). It was written while December was still from the site's own day record; the Met Office gives its December figures in the first
 * days of January.
 *
 * Twice an hour the server looks whether they are in (the climate maps read the same series, kept for six hours, so this costs nothing) and
 * then writes the sentences that held our own numbers again, from the official ones. PIECES below is all it can ever touch: in one story, each
 * sentence only while it still reads word for word as it did on 2 January. A sentence changed by hand since then is left alone. Once nothing
 * of the old wording is left, it stops looking.
 *
 * The story's pictures with December in them are drawn anew by the page (src/components/news/yearStory.js).
 */
import { seriesOf, standing } from './index.js';
import { COUNTRIES } from './field.js';

export const STORY = '6afe9d5e7b6d51e2948a7b44';
const NAME = { UK: 'the UK', England: 'England', Wales: 'Wales', Scotland: 'Scotland', Northern_Ireland: 'Northern Ireland' };
const ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const whole = (n) => Math.round(n).toLocaleString('en-GB'), pct = (x) => `${Math.round(x * 100)}%`, one = (x) => (Math.round(x * 1000) / 1000).toFixed(1);
/* the difference as the story gives it: 1.35 is 1.3 there (1.3497 before it was rounded to three places) */
const off = (s) => (Math.ceil(Math.round(Math.abs(s.anom) * 1000) / 100 - 0.5) / 10).toFixed(1);
const way = (s) => (s.value >= s.normal ? 'above' : 'below'), and = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0] || '');
/** "warmest", "third warmest", "joint third warmest"; '' past the tenth. */
const place = (s, word) => (s.rank > 10 ? '' : `${s.joint ? 'joint ' : ''}${s.rank === 1 ? '' : `${ORD[s.rank]} `}${word}`);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const line = (f, c) => {
  const t = f.year.Tmean[c], r = f.year.Rainfall[c], p = place(t, 'warmest');
  return `- **${c === 'UK' ? 'United Kingdom' : NAME[c]}:** ${one(t.value)}°C, ${off(t)}°C ${way(t)} average.${p ? ` The ${p}${c === 'UK' ? ' year since records began in 1884' : t.rank === 1 ? ' on record' : ''}.` : ''} Rain: ${whole(r.value)} mm, ${pct(r.anom)}${c === 'UK' ? ' of average' : ''}.`;
};
const sunny = (f) => {
  const s = f.year.Sunshine, u = s.UK, more = Math.round((u.anom - 1) * 100), first = COUNTRIES.filter((c) => c !== 'UK' && s[c]?.rank === 1 && s[c].high), p = u.high ? place(u, 'sunniest') : '';
  return `${more >= 5 ? 'It was a very bright year as well. ' : ''}The UK had ${whole(u.value)} hours of sunshine, ${more > 0 ? `${more}% more than normal` : more < 0 ? `${-more}% less than normal` : 'as much as normal'}${p ? `, which makes it the ${p} year since records began in 1910` : ''}.${first.length ? ` ${and(first.map((c) => NAME[c]))} had ${first.length > 1 ? 'their' : 'its'} sunniest year on record.` : ''}`;
};

/* every sentence that rests on December: what it needs, how it read on 2 January 2027, and how it reads with the official figures (f) */
const T = ['Tmean', 'Rainfall'];
export const PIECES = [
  { needs: T, was: 'was 10.3°C. That is 1.2°C above normal, and it beats the old record of 10.1°C, which was only a year old.', now: (f) => `was ${one(f.year.Tmean.UK.value)}°C. That is ${off(f.year.Tmean.UK)}°C above normal, and it beats the old record of 10.1°C, which was only a year old.` },
  { needs: T, was: 'Northern Ireland had its third warmest and Scotland its fourth.', now: (f) => {
    const n = place(f.year.Tmean.Northern_Ireland, 'warmest'), s = f.year.Tmean.Scotland;
    return n && s.rank <= 10 ? `Northern Ireland had its ${n} and Scotland its ${s.joint ? 'joint ' : ''}${ORD[s.rank]}.` : 'Scotland and Northern Ireland were warmer than normal as well.';
  } },
  { needs: T, was: '- **United Kingdom:** 10.3°C, 1.2°C above average. The warmest year since records began in 1884. Rain: 1,100 mm, 95% of average.', now: (f) => line(f, 'UK') },
  { needs: T, was: '- **England:** 11.5°C, 1.5°C above average. The warmest on record. Rain: 790 mm, 91%.', now: (f) => line(f, 'England') },
  { needs: T, was: '- **Wales:** 10.8°C, 1.3°C above average. The warmest on record. Rain: 1,285 mm, 88%.', now: (f) => line(f, 'Wales') },
  { needs: T, was: '- **Scotland:** 8.3°C, 0.6°C above average. The fourth warmest. Rain: 1,540 mm, 98%.', now: (f) => line(f, 'Scotland') },
  { needs: T, was: '- **Northern Ireland:** 10.0°C, 0.8°C above average. The third warmest. Rain: 1,256 mm, 109%.', now: (f) => line(f, 'Northern_Ireland') },
  { needs: T, was: 'The six warmest years the UK has had are now 2026, 2025, 2022, 2023, 2014 and 2024.', now: (f) => `The six warmest years the UK has had are now ${and(f.warmest.slice(0, 6).map(String))}.` },
  { needs: T, was: "These figures are provisional. January to November are the Met Office's own. December is from MyWeatherUK's record of every day, because the Met Office publishes its December figures on Monday 4 January. They could move the year by a few hundredths of a degree, which is not enough to change the record.",
    now: (f) => `Updated with the Met Office's official figures on ${f.day}. All twelve months are now the Met Office's own. They stay provisional until it has finished checking every reading.` },
  { needs: T, was: '- **December:** 6.7°C, 2.5°C warmer. 119 mm, 93%. About the third warmest, on our own figures.', now: (f) => {
    const t = f.december.Tmean.UK, r = f.december.Rainfall.UK, p = place(t, 'warmest');
    return `- **December:** ${one(t.value)}°C, ${off(t)}°C warmer. ${whole(r.value)} mm, ${pct(r.anom)}.${p ? ` The ${p}.` : ''}`;
  } },
  { needs: T, was: "December 2026 against the average, from MyWeatherUK's own record. Most of England and Wales was around 3°C warmer than normal.", now: (f) => `December 2026 against the average. England was ${off(f.december.Tmean.England)}°C warmer than normal and Wales ${off(f.december.Tmean.Wales)}°C.` },
  { needs: T, was: "The last month was mild almost throughout: 6.7°C, two and a half degrees above normal. On our figures it was the UK's mildest December since 2015.", now: (f) => {
    const t = f.december.Tmean.UK;
    return `The last month was mild almost throughout: ${one(t.value)}°C, ${off(t)}°C above normal. It was the UK's mildest December ${t.last ? `since ${t.last}` : 'on record'}.`;
  } },
  { needs: T, was: "at 95% of the UK's average.", now: (f) => `at ${pct(f.year.Rainfall.UK.anom)} of the UK's average.` },
  { needs: T, was: 'Northern Ireland was the one nation wetter than average.', now: (f) => {
    const wet = COUNTRIES.filter((c) => c !== 'UK' && f.year.Rainfall[c].anom >= 1.005).map((c) => NAME[c]);
    return wet.length === 1 ? `${wet[0]} was the one nation wetter than average.` : wet.length ? `${and(wet)} were wetter than average.` : 'None of the four nations was wetter than average.';
  } },
  { needs: ['Sunshine'], was: "It was a very bright year as well. By the end of November the UK had already had 1,561 hours of sunshine, more than a normal full year brings. England and Wales had never had a sunnier January to November. December's sunshine is still to be published, so we do not know yet where the year will finish.", now: sunny },
  { needs: T, was: "January to November are the Met Office's provisional figures. December's temperature and rain are from MyWeatherUK's record of every day.", now: () => "All twelve months are the Met Office's provisional figures." },
];

/** Why the official figures cannot be put in without a person looking first, or null: the story says it was the warmest year, so they must say so too. */
export function doubt(f) {
  const y = f.year.Tmean, d = f.december.Tmean.UK;
  if (['UK', 'England', 'Wales'].some((c) => y[c].rank !== 1 || y[c].joint)) return 'the year is not the warmest in every record the story says it is';
  if (Math.abs(y.UK.value - 10.34) > 0.1 || Math.abs(d.value - 6.74) > 0.8) return 'the figures are far from our own';
  if (['Scotland', 'Northern_Ireland'].some((c) => !y[c].high)) return 'a nation was colder than normal';
  return null;
}
/* the sentences that say the figures are ours, or still to come: they always change, so they tell whether there is anything left to do */
const open = (body) => PIECES.filter((p) => /our (own )?figures|MyWeatherUK's (own )?record|still to be published/.test(p.was) && body.includes(p.was)).length;
/** The story's text with each sentence that can be put right put right: { body, changed, left } (`left`: how many still say December is ours or to come). */
export function follow(body, f) {
  let out = body, changed = 0;
  for (const p of PIECES) {
    if (!p.needs.every((v) => f.ready.includes(v)) || out.split(p.was).length !== 2) continue;
    const now = p.now(f);
    if (now !== p.was) { out = out.replace(p.was, () => now); changed++; }
  }
  return { body: out, changed, left: open(out) };
}

/** The Met Office's own figures, with no month of ours among them: { ready: the variables whose December is out for every nation, … }. */
export async function official(read = seriesOf, now = new Date()) {
  const S = Object.fromEntries(await Promise.all(['Tmean', 'Rainfall', 'Sunshine'].map(async (v) => [v, await read(v)])));
  const ready = Object.keys(S).filter((v) => COUNTRIES.every((c) => S[v].src.regions[c]?.[2026]?.length === 12 && S[v].src.regions[c][2026].every((x) => x != null)));
  const of = (v, m, n) => Object.fromEntries(COUNTRIES.map((c) => [c, standing(v, S[v].src.regions[c], S[v].seasons[c], 2026, m, n)]));
  const year = {}, december = {};
  for (const v of ready) { year[v] = of(v, 0, 12); december[v] = of(v, 11, 1); }
  const rows = S.Tmean.src.regions.UK, ann = (y) => standing('Tmean', rows, S.Tmean.seasons.UK, y, 0, 12)?.value;
  return { ready, year, december, warmest: ready.includes('Tmean') ? Object.keys(rows).map(Number).filter((y) => ann(y) != null).sort((a, b) => ann(b) - ann(a) || b - a) : [],
    day: new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' }).format(now) };
}

/** One look: 'finished' (nothing of the old wording is left), 'waiting', 'updated' or 'held: …'. */
export async function look(db, read) {
  const row = db.get('NewsArticle', STORY);
  if (!row?.body || !open(row.body)) return 'finished';
  const f = await official(read), both = T.every((v) => f.ready.includes(v));
  if (!both) return 'waiting';
  const why = doubt(f);
  if (why) return `held: ${why}`;
  const was = db.get('NewsArticle', STORY).body, r = follow(was, f);          // read again: it may have been edited while the figures came in
  if (!r.changed) return r.left ? 'waiting' : 'finished';
  db.update('NewsArticle', STORY, { body: r.body });
  return r.left ? 'updated' : 'finished';
}
export function startStory(db, { every = 30 * 60e3, first = 6 * 60e3 } = {}) {
  let said = '';
  const again = async () => {
    const r = await look(db).catch((e) => `no answer: ${e.message}`);
    if (r !== said) { said = r; console.log(`[the story of 2026] ${r}`); }
    if (r !== 'finished') setTimeout(again, every).unref?.();
  };
  setTimeout(again, first).unref?.();
}
