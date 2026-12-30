/* The written forecast for a place (Location Weather, 15 Nov 2026): Today, Tonight and Tomorrow in
   a few plain sentences, and the handful of things that matter most today (the Today card's chips).

   Built only from the page's own shaped forecast (ukvLocation.js shape): every time, temperature and
   amount it names is the forecast's own, rounded as the rest of the page rounds it, so the words never
   say a number the hours and charts do not show. The day's parts are the days card's (the MWUK Mix and
   the Met Office Global: 06:00-18:00 and 18:00-06:00); the times inside them are the UKV's hours
   (hourly to T+54, then three-hourly), which carry the visibility, the ground temperature and TCM NOVA. */
import { amountOf, snowIn, newLying, spellOf, condLabel, howDry, isWet, hhmm, thunderRisk, riskOfThunder, stormHours, thunderOver, worthSaying, snowChance, rateOf, bandOf, uvWord, sunTimes, ukDay, beginsAt, fogLikely, nextHourFrom, rainSoon, heaviestSaid } from '../ukvLocation.js';
import { daqiWord } from './outside.js';
import { roadIce, fogSpells } from './situations.js';

const DIRS = ['northerly', 'north-easterly', 'easterly', 'south-easterly', 'southerly', 'south-westerly', 'westerly', 'north-westerly'];
const dirWord = (deg) => (deg == null ? '' : DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]);
const clock = (ms) => (hhmm(ms) === '00:00' ? 'midnight' : hhmm(ms));
const low = (s) => (s ? s[0].toLowerCase() + s.slice(1) : s);
const sum = (hs, of) => hs.reduce((s, h) => s + (h.span > 0 ? of(h) ?? 0 : 0), 0);
const maxBy = (hs, f) => hs.reduce((a, b) => ((f(b) ?? -Infinity) > (f(a) ?? -Infinity) ? b : a), hs[0]);

/* the sky over a part's dry hours, as the days card words it */
function skyWord(hs, isDay) {
  if (!hs.length) return null;
  const c = hs.reduce((s, h) => s + (h.tcc ?? 50), 0) / hs.length;
  if (hs.filter((h) => h.cond === 'fog' && fogLikely([h])).length >= Math.max(2, hs.length / 2)) return 'Foggy';
  if (isDay && hs.filter((h) => h.cond === 'hot').length >= 2) return 'Hot and sunny';
  return c < 15 ? (isDay ? 'Sunny' : 'Clear')
    : c < 38 ? (isDay ? 'Mostly sunny' : 'Mostly clear')
      : c < 62 ? (isDay ? 'Sunny spells' : 'Clear spells')
        : c < 82 ? 'Mostly cloudy' : c < 94 ? 'Cloudy' : 'Overcast';
}

/* the wet spell in a part: when it starts, peaks and clears (two dry hours in a row), and whether more
   follows; worded like the hourly card's summary, with each time once. An hour's rain begins where the hour does
   (beginsAt), and never before now */
function wetWords(hs, isDay) {
  const nowMs = Date.now();
  const from = (h) => { const b = h.begins ?? (h.span > 0 ? beginsAt(h) : h.t); return b < nowMs ? nextHourFrom(nowMs) : b; };
  const wet = hs.map((h) => isWet(h.cond));
  const i0 = wet.indexOf(true);
  if (i0 < 0) return null;
  let k = -1;
  for (let j = i0; j < hs.length; j++) if (!wet[j] && (j === hs.length - 1 || !wet[j + 1])) { k = j; break; }
  const spell = hs.slice(i0, k < 0 ? hs.length : k);
  const peak = maxBy(spell, rateOf);
  const start = spell[0];
  const what = condLabel(start.cond, isDay);
  const again = k >= 0 && wet.slice(k).some(Boolean);
  const heaviest = (h, named = start) => (h && h !== start ? `, ${heaviestSaid(h, named)} around ${clock(from(h))}` : ''), harder = bandOf(rateOf(peak)) > bandOf(rateOf(start)) ? peak : null;
  let s;
  if (i0 === 0 && k < 0) {
    /* wet all through: named by what falls in most of it ("Drizzle at times throughout" stood over 5.7 mm, for that is how it began) */
    const whole = spellOf(spell), usual = condLabel(whole.usual.cond, isDay);
    s = whole.peak === start ? `${what} at first, then ${low(usual)} at times` : `${usual} at times throughout${heaviest(whole.peak, whole.usual)}`;
  } else if (i0 === 0) s = `${what}${heaviest(harder)}, clearing by ${clock(from(hs[k]))}`;
  else {
    s = `${what} from about ${clock(from(start))}${heaviest(harder)}`;
    if (k >= 0) s += `, clearing by ${clock(from(hs[k]))}`;
  }
  /* wet from the start: the sky to say is the one after it clears, before "with more later" */
  const more = again ? ', with more later' : '';
  return { text: i0 === 0 ? s : s + more, more, spell, all: i0 === 0 && k < 0, first: i0 === 0, after: k >= 0 ? hs.slice(k) : [] };
}

const FORCE = ['calm', 'light', 'light', 'light', 'moderate', 'fresh', 'strong', 'very strong', 'gale-force', 'severe gale-force', 'storm-force', 'storm-force', 'hurricane-force'];
const forceOf = (mph) => { const lim = [1, 3, 7, 12, 18, 24, 31, 38, 46, 54, 63, 72]; const f = lim.findIndex((x) => (mph ?? 0) < x); return f < 0 ? 12 : f; };

/* The day's own high can come outside its daylight hours, as milder air arrives in the evening or leaves before dawn. The
   days' list has it (midnight to midnight), so the words name it too (26 Dec 2026: "Highs of 9" beside a day of 12) */
function warmerOutside(model, day, part, U) {
  if (part?.hi == null) return null;
  const hs = model.full.filter((h) => h.t2 != null && h.t > Date.now() && (h.t > part.to || h.t < part.from) && ukDay(h.t) === day);
  const top = hs.length ? maxBy(hs, (h) => h.t2) : null;
  if (!top || Math.round(top.t2) - Math.round(part.hi) < 2) return null;
  const what = `${Math.round(U.temp(top.t2))}${U.tempUnit}`;
  return top.t > part.to ? `Warmer in the evening, ${what} by ${clock(top.t)}.` : `Warmest before dawn, ${what} at ${clock(top.t)}.`;
}

/* one part of the day (from..to, ms): two or three sentences */
function partWords(model, part, from, to, U, day = null) {
  /* the part's hours; one that starts now begins with now itself (the radar and the analysis), so the
     words agree with the hero and the hourly summary */
  const nowMs = Date.now();
  const startsNow = from <= nowMs + 60e3 && to > nowMs;
  const later = model.full.filter((h) => h.t > from && h.t <= to + 1 && (!startsNow || h.t > nowMs + 30 * 60e3));
  const hs = startsNow && model.now?.cond ? [{ ...model.now, t: nowMs }, ...later] : later;
  if (!hs.length && !part) return null;
  /* "sunny" only while the sun is up over most of what is left of the part (16 Nov 2026: the last of
     "today" after a winter sunset read "Sunny spells") */
  const isDay = hs.length ? hs.filter((h) => h.isDay).length >= hs.length / 2 : part ? part.kind === 'day' : true;
  const deg = (c) => (c == null ? null : `${Math.round(U.temp(c))}${U.tempUnit}`);
  const out = [];

  /* the weather: the sky, and the wet spell if there is one; a frosty start to a day */
  const thisHour = nextHourFrom(nowMs), soon = startsNow ? rainSoon(model) : null;            // the hour we are in is now's (the radar's), not the forecast's
  const wet = wetWords(startsNow ? hs.flatMap((h, i) => (i === 0 ? (soon ? [h, soon] : [h]) : h.t > thisHour ? [h] : [])) : hs, isDay);
  const dry = hs.filter((h) => !isWet(h.cond));
  const sky = skyWord(dry.length ? dry : hs, isDay) || (part ? condLabel(part.cond, isDay) : null);
  const firstHours = hs.filter((h) => h.t <= from + 3 * 36e5);
  /* a start: one that the day gets out of (at 40 below, or on a day that never thaws, it is no start) */
  const warmest = part?.hi ?? Math.max(...hs.map((h) => h.t2 ?? -99));
  const frostyStart = isDay && Math.round(warmest) > 0 && firstHours.some((h) => (h.ground ?? 9) <= 0 || (h.t2 ?? 9) <= 0.5);
  const how = howDry(part?.pRain ?? null, warmest);
  let weather;
  if (wet?.all) weather = wet.text;
  else if (wet?.first) { const then = skyWord(wet.after.filter((h) => !isWet(h.cond)), isDay); weather = `${wet.text}${then ? `, then ${low(then)}` : ''}${wet.more}`; }
  else if (wet) weather = `${sky}, with ${low(wet.text)}`;
  else weather = sky && hs.length >= 4 ? (/possible|likely/.test(how) ? `${sky}, ${how}` : `${sky.replace(' and ', ', ')} and ${how}`) : sky || null;       // "Hot, sunny and dry"
  if (weather && frostyStart) weather = `A frosty start, then ${low(weather)}`;
  if (weather) {
    /* how much, when it is worth saying: rain in mm, snow as the depth that settles */
    const rain = sum(hs, amountOf), snow = sum(hs, snowIn), deep = newLying(hs);
    if (deep >= 0.5 && snow >= rain / 2) weather += `, ${deep >= 10 ? Math.round(deep) : deep.toFixed(deep >= 1 ? 0 : 1)} cm of snow possible`;
    else if (rain >= 2) weather += `, around ${U.fmtRain(rain, rain >= 10 ? 0 : 1)} in all`;
    out.push(`${weather}.`);
  }

  /* the temperature: the day's high or the night's low, and the feel when the wind takes much off it */
  const hi = part?.hi ?? (hs.length ? Math.max(...hs.map((h) => h.t2).filter((v) => v != null)) : null);
  const lo = part?.lo ?? (hs.length ? Math.min(...hs.map((h) => h.t2).filter((v) => v != null)) : null);
  /* by the part, not by the light left in it: the last of a winter's "today" is dark, and its high is still what is asked for */
  const daily = part ? part.kind === 'day' : isDay;
  if (daily && hi != null && Number.isFinite(hi)) {
    /* the feel at the warmest hour, when the wind takes 4 degrees or more off it (not the morning's
       coldest feel beside the afternoon's high) */
    const warm = hs.length ? maxBy(hs, (h) => h.t2) : null;
    const feels = warm?.feels;
    out.push(`Highs of ${deg(hi)}${feels != null && warm.t2 - feels >= 4 ? `, feeling more like ${deg(feels)} in the wind` : ''}.`);
    const more = day ? warmerOutside(model, day, part, U) : null;
    if (more) out.push(more);
    else if (Math.round(hi) < 0 && hi > -6) out.push('Staying below freezing.');                 // (colder than that, the high says it)
  } else if (!daily && lo != null && Number.isFinite(lo)) {
    const frost = lo <= -3 ? 'A hard frost' : lo <= 0 ? 'A frost' : hs.some((h) => (h.ground ?? 9) <= 0) ? 'A ground frost' : null;
    /* a night too warm to sleep well: a low of 20 C or more (16 C: a warm, uncomfortable night) */
    if (lo >= 20 && !model.world) out.push(`Too warm for many to sleep, with lows of ${deg(lo)}.`);
    else if (lo >= 16) out.push(`A warm night, lows of ${deg(lo)}.`);
    else out.push(lo <= -15 ? `A bitterly cold night, lows of ${deg(lo)}.` : frost ? `${frost}, with lows of ${deg(lo)}.` : `Lows of ${deg(lo)}.`);
  }

  /* the wind, when it is worth a mention */
  const strongest = hs.length ? maxBy(hs, (h) => h.wind) : null;
  const gust = hs.length ? Math.max(...hs.map((h) => h.gust ?? 0)) : 0;
  if (strongest && (forceOf(strongest.wind) >= 5 || gust >= 30)) {
    const f = FORCE[forceOf(strongest.wind)];
    out.push(`${f[0].toUpperCase() + f.slice(1)} ${dirWord(strongest.wdir)} winds${gust >= 30 ? `, gusting ${U.fmtWind(gust)}` : ''}.`);
  }

  /* the one hazard most worth knowing in the part: thunder (TCM NOVA), snow, ice, fog, then high UV */
  const storm = thunderOver(stormHours(model, nowMs, to).filter((x) => startsNow || x.t > from), model.nova?.day);
  /* past NOVA's map, thunder where the forecast itself has it (the day's symbol does), unless the weather above began with it */
  const thunderAt = storm || /hunder/.test(out[0] || '') ? null : hs.find((h) => h.cond === 'thunder' || h.cond === 'thunderShowers');
  const sc = snowChance(Math.max(0, ...hs.map((h) => h.snowCond ?? 0)));
  const icy = hs.find((h, i) => (h.ground ?? 9) <= 0 && hs.slice(Math.max(0, i - 3), i + 1).some((x) => (x.precip ?? 0) >= 0.2 || (x.rh ?? 0) >= 97));
  /* the spell of fog the part begins in, or the first that forms in it (situations.js): as sure as the whole of it, so that the part says the
     same of it as the chip, its pop-up and the line at the top */
  const fog = hs.length ? fogSpells(model, nowMs, 60)?.spells.find((s) => (startsNow && s.here) || s.hours.some((h) => h.t > from && h.t <= to + 1)) : null;
  const uv = isDay && hs.length ? Math.max(...hs.map((h) => h.uvi ?? 0)) : 0;
  if (worthSaying(storm)) out.push(`${riskOfThunder(thunderRisk(storm))}, mainly around ${clock(storm.t)}.`);
  else if (thunderAt) out.push(`Thunderstorms possible around ${clock(thunderAt.t)}.`);
  else if (sc && sc.level >= 3 && !(wet && wet.spell.some((h) => h.kind === 'snow'))) out.push(`A ${sc.word.toLowerCase()} chance of snow.`);
  else if (icy) out.push(`Icy patches on untreated surfaces from about ${clock(icy.t)}.`);
  else if (fog && fog.from <= Math.max(from, nowMs)) {               // it is there as the part begins: until when
    const dense = fog.hours.some((h) => h.vis < 0.2 && h.t <= to + 1 && (startsNow || h.t > from)), half = daily ? 'day' : 'night';
    const what = !fog.likely ? 'Fog patches possible' : dense ? 'Dense fog' : 'Fog';
    if (fog.open || fog.to > to) out.push(startsNow ? `${what} for the rest of the ${half}.` : `${what} all ${half}.`);
    else out.push(fog.likely ? `${what} at first, clearing by ${clock(fog.to)}.` : `Fog patches possible until about ${clock(fog.to)}.`);
  } else if (fog) out.push(!fog.likely ? `Fog patches possible from about ${clock(fog.from)}.` : `${fog.hours[0].vis < 0.2 ? 'Dense fog' : 'Fog patches'} forming by ${clock(fog.from)}.`);
  else if (uv >= 6) out.push(`UV ${uvWord(uv).toLowerCase()} around the middle of the day.`);
  return out.join(' ');
}

/* the parts to write: today (what is left of 06:00-18:00), tonight (18:00-06:00), tomorrow (06:00-18:00) */
export function writtenForecast(model, U) {
  const ol = model?.outlook?.days || [];
  const nowMs = Date.now();
  const today = ol.find((d) => d.isToday) || null;
  const iToday = today ? ol.indexOf(today) : -1;
  const tomorrow = iToday >= 0 ? ol[iToday + 1] || null : ol[0] || null;
  const parts = [];
  /* once the sun has set, what is left of "today" is the evening: tonight says it */
  const sunset = today ? sunTimes(today.day, model.lat, model.lon).set : null;
  if (today?.dayPart && today.dayPart.to > nowMs + 30 * 60e3 && !(sunset && nowMs >= sunset)) {
    const p = today.dayPart;
    const text = partWords(model, p, Math.max(nowMs, p.from), p.to, U, today.day);
    if (text) parts.push({ key: 'today', label: 'Today', text });
  }
  if (today?.nightPart) {
    const p = today.nightPart;
    const text = partWords(model, p, Math.max(nowMs, p.from), p.to, U);
    if (text) parts.push({ key: 'tonight', label: 'Tonight', text });
  }
  if (tomorrow?.dayPart) {
    const p = tomorrow.dayPart;
    const text = partWords(model, p, p.from, p.to, U, tomorrow.day);
    if (text) parts.push({ key: 'tomorrow', label: 'Tomorrow', text });
  }
  return parts;
}

/** The chip of a spell of fog (situations.js fogSpells): there, coming, or no more than possible. */
export function fogChip(s, nowMs = Date.now()) {
  const now = s.here || s.from <= nowMs + 10 * 60e3, at = clock(s.from);
  return { key: 'fog', kind: 'fog', card: 'roads', rank: 5, label: !s.likely ? 'Fog patches' : s.level >= 2 ? 'Dense fog' : 'Fog',
    sub: s.likely ? (now ? 'now' : `from ${at}`) : now ? 'possible now' : `possible from ${at}` };
}

/* ── what matters most today ─────────────────────────────────────────────────────────────────────
   From now until 06:00 tomorrow: the warnings for the place, then the weather in order of how much it
   changes a day: thunderstorms, snow, ice, heavy rain, fog, gales, heat, cold, frost, strong gusts,
   high UV. Each names the card that says more. Three at most. */
export function mattersToday(model, warnings, U, outside = null) {
  if (!model) return [];
  const nowMs = Date.now();
  const ol = model.outlook?.days || [];
  const today = ol.find((d) => d.isToday);
  const end = today?.nightPart?.to ?? nowMs + 18 * 36e5;
  const hs = model.full.filter((h) => h.t > nowMs - 30 * 60e3 && h.t <= end);
  const deg = (c) => `${Math.round(U.temp(c))}${U.tempUnit}`;
  const since = (ms) => (ms <= nowMs + 10 * 60e3 ? 'now' : `from ${clock(ms)}`);
  const out = [];
  for (const w of warnings || []) {
    if (w.startMs && w.endMs && w.startMs < end && w.endMs > nowMs) {
      out.push({ key: `w${w.id}`, kind: 'warning', warning: w, label: `${w.severity} warning: ${String(w.type).toLowerCase()}`, card: 'warnings', rank: 0 });
    }
  }
  /* the outside feeds (src/lib/location/outside.js, Phase E): flood warnings nearby, UKHSA's health
     alerts for the region, and air that is moderate or worse today */
  const fl = outside?.floods?.england?.[0];
  if (fl) out.push({ key: 'flood', kind: 'flood', label: fl.level === 1 ? 'Severe flood warning nearby' : fl.level === 2 ? 'Flood warning nearby' : 'Flood alert nearby', sub: fl.area, card: 'alerts', rank: fl.level <= 2 ? 0.5 : 4.5 });
  else if (outside?.floods?.scotland?.length) out.push({ key: 'flood', kind: 'flood', label: outside.floods.scotland.some((x) => !(x.level > 2)) ? 'Flood warnings in Scotland' : 'Flood alerts in Scotland', card: 'alerts', rank: 4.5 });
  for (const a of outside?.health || []) {
    const to = Date.parse(a.to);
    out.push({ key: `h${a.kind}`, kind: a.kind === 'heat' ? 'heat' : 'cold', label: `${a.status} ${a.kind}-health alert`, sub: Number.isFinite(to) ? `until ${ukDay(to) === ukDay(nowMs) ? clock(to) : new Date(to).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'Europe/London' })}` : null, card: 'alerts', rank: a.status === 'Yellow' ? 3.5 : 1.5 });
  }
  const aq = outside?.air?.days?.find((d) => d.day === ukDay(nowMs));
  if (aq && aq.v >= 4) out.push({ key: 'air', kind: 'air', label: `Air quality ${daqiWord(aq.v).toLowerCase()}`, sub: `index ${aq.v} of 10`, card: 'tiles', rank: aq.v >= 7 ? 1.6 : 9.5 });
  if (!hs.length) return out.sort((a, b) => a.rank - b.rank).slice(0, 3);
  const storm = thunderOver(stormHours(model, nowMs, end), model.nova?.day);
  if (worthSaying(storm)) out.push({ key: 'thunder', kind: 'thunder', label: `Thunderstorms: ${thunderRisk(storm).word.toLowerCase()} risk`, sub: `around ${clock(storm.t)}`, card: 'thunder', rank: 1 });
  const scH = maxBy(hs, (h) => h.snowCond ?? 0);
  const sc = snowChance(scH?.snowCond);
  if (sc && sc.level >= 3) out.push({ key: 'snow', kind: 'snow', label: `Snow: ${sc.word.toLowerCase()} chance`, sub: `around ${clock(scH.t)}`, card: 'settle|snow', rank: 2 });
  /* ice and fog as their own card sees them (situations.js), before 06:00 tomorrow */
  const ice = roadIce(model, nowMs)?.spells.find((s) => s.from < end);
  if (ice) out.push({ key: 'ice', kind: 'ice', label: ice.level >= 2 ? 'Icy roads and paths' : 'Frost or ice in places', sub: since(ice.from), card: 'roads', rank: 3 });
  const wets = hs.filter((h) => h.t > nowMs), wetPeak = wets.length ? maxBy(wets, rateOf) : null;           // what falls from the hour we are in on, an hour by its start as in the rain card
  if (wetPeak && (rateOf(wetPeak) >= 4 || sum(wets, amountOf) >= 15)) out.push({ key: 'rain', kind: 'rain', label: 'Heavy rain', sub: beginsAt(wetPeak) <= nowMs ? 'now' : `around ${clock(beginsAt(wetPeak))}`, card: 'precip', rank: 4 });
  const fog = fogSpells(model, nowMs)?.spells.find((s) => s.from < end);
  if (fog) out.push(fogChip(fog, nowMs));
  const gusty = maxBy(hs, (h) => h.gust);
  if ((gusty.gust ?? 0) >= 50) out.push({ key: 'gale', kind: 'wind', label: `Gusts of ${U.fmtWind(gusty.gust)}`, sub: `around ${clock(gusty.t)}`, card: 'tiles', rank: 6 });
  const hot = maxBy(hs, (h) => h.t2);
  if ((hot.t2 ?? 0) >= 27) out.push({ key: 'heat', kind: 'heat', label: `Hot: up to ${deg(hot.t2)}`, sub: `around ${clock(hot.t)}`, card: 'tiles', rank: 7 });
  const tonightLo = today?.nightPart?.lo;
  if (tonightLo != null && tonightLo >= 20) out.push({ key: 'warmnight', kind: 'heat', label: 'Too warm to sleep well', sub: `low of ${deg(tonightLo)}`, card: 'days', rank: 7.5 });
  const cold = hs.reduce((a, b) => ((b.feels ?? 99) < (a.feels ?? 99) ? b : a), hs[0]);
  if ((cold.feels ?? 99) <= -5) out.push({ key: 'cold', kind: 'cold', label: `Feels like ${deg(cold.feels)}`, sub: `around ${clock(cold.t)}`, card: 'tiles', rank: 8 });
  const frost = hs.find((h) => (h.t2 ?? 9) <= 0);
  if (frost && !ice && !hs.every((h) => (h.t2 ?? 0) <= -3)) out.push({ key: 'frost', kind: 'frost', label: 'Frost', sub: frost === hs[0] && (model.now?.t2 ?? 9) <= 0 ? 'now' : `from ${clock(frost.t)}`, card: 'tiles', rank: 9 });
  if ((gusty.gust ?? 0) >= 40 && (gusty.gust ?? 0) < 50) out.push({ key: 'gusts', kind: 'wind', label: `Gusts of ${U.fmtWind(gusty.gust)}`, sub: `around ${clock(gusty.t)}`, card: 'tiles', rank: 10 });
  const uvH = maxBy(hs, (h) => h.uvi ?? 0);
  if ((uvH.uvi ?? 0) >= 6) out.push({ key: 'uv', kind: 'uv', label: `UV ${uvWord(uvH.uvi).toLowerCase()}`, sub: `around ${clock(uvH.t)}`, card: 'tiles', rank: 11 });
  return out.sort((a, b) => a.rank - b.rank).slice(0, 3);
}
