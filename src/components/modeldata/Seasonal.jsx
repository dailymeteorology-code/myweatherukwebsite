/* MWUK Long Range (30 Nov 2026; remade 10 Dec 2026 for the 1.10 update, at the user's request: "make the 3 month and
   1 month likelihood cards better and make it much much much more accurate"). The chance of a cold, dry, calm or a
   mild, wet, windy month and three months, for any place in the UK or Europe.

   The 1-month outlook (26 Dec 2026: "make each Long Range forecast and model much much better") is made from its own days
   (tools/modeldata/mdata/lr_month.py): the next 30 days, or the calendar month ahead, and what it says comes with how sure
   it is and how often such forecasts have been right. What is said is worked out in longrange/monthly.js.
   The three months (26 Dec 2026: "improve how it sees the data, how much data it uses and what kind of data it uses") are
   their months put together (mdata/lr_season.py): the first as the 1-month outlook has it, the second and third as is usual
   now, the normal moved by how far the climate has warmed since 1950. Until the server has made them that way, and if it
   cannot, they are the seasonal models' (mdata/seasonal.py, lr_hindcast.py), without a record of their own.

   Two views, each chosen from the Long range picker (LongRange.jsx; how accurate they have been is in longrange/SkillView.jsx):
     OutlookView     the 1-month or 3-month card: the main message first, then the Met Office-style likelihood boxes the
                     user liked, how sure we are (the skill such forecasts have really had) and what it means
     ChanceMapsView  temperature, rain or wind on a map of the UK or Europe: the next 30 days, month by month, and the
                     three months together
   Both download as a picture, and the ones with several steps as an animation or video too. */
import React, { useMemo, useRef, useState } from 'react';
import { Thermometer, CloudRain, Wind, MapPin, ArrowUp, ArrowDown, ArrowUpDown, Loader2 } from 'lucide-react';
import { ChartHead, Explainer, Choice } from '@/components/modeldata/longrange/LrInfo';
import LrDownload from '@/components/modeldata/longrange/LrDownload';
import { aChance } from '@/lib/frostKey';
import { MapCanvas, useWidth, HtmlKey, GreyKey, drawGreyKey, greyOf, useGrey } from '@/components/modeldata/longrange/MapViews';
import { MONTHS, ymName, ymShort, sampler, drawMap, drawKey, loadOutlines, PAL, issuedText, sign, fmtDay, dayMs } from '@/components/modeldata/longrange/lrCommon';
import { NO_GAIN, NOTHING, LEAN, showsGrey, threeChances } from '@/components/modeldata/longrange/weekly';
import { areaOf, shownNothing, monthSays, monthRecord, skillLevel, knownDays, leansOneWay, sideOf, seasonSignals, longTest, daysOf, spells, halves } from '@/components/modeldata/longrange/monthly';
import { breakdownNews } from '@/components/modeldata/longrange/vortex';

/* the three weathers, each with its own colours (as the outlook the user showed: blue / red, brown / teal,
   olive / purple), light and strong */
export const VARS = {
  t: { name: 'Temperature', short: 'Temperature', icon: Thermometer, lo: 'Cold', hi: 'Mild', loWord: 'colder', hiWord: 'milder',
    loC: ['#B9D5F2', '#3778BD'], hiC: ['#F2C6CE', '#C8435F'], unit: '°C' },
  p: { name: 'Precipitation', short: 'Rain', icon: CloudRain, lo: 'Dry', hi: 'Wet', loWord: 'drier', hiWord: 'wetter',
    loC: ['#CDB3A6', '#5F3F31'], hiC: ['#C5DDD6', '#4A8A7A'], unit: '%' },
  w: { name: 'Wind speed', short: 'Wind', icon: Wind, lo: 'Calm', hi: 'Windy', loWord: 'calmer', hiWord: 'windier',
    loC: ['#F0DDA0', '#94782A'], hiC: ['#DCCDE6', '#7B3F9C'], unit: 'm/s' },
};
const MID_C = ['#EDEDEF', '#6F6F7B'];

/* places: the UK, its regions (each the mean of its towns) and a few European cities */
export const REGIONS = [
  { id: 'uk', name: 'the UK', pts: null },
  { id: 'sco', name: 'Scotland', pts: [[55.86, -4.25], [55.95, -3.19], [57.15, -2.09], [57.48, -4.22], [56.46, -2.97]] },
  { id: 'ni', name: 'Northern Ireland', pts: [[54.6, -5.93], [54.6, -7.3], [55.0, -7.31]] },
  { id: 'wal', name: 'Wales', pts: [[51.48, -3.18], [52.41, -4.08], [53.05, -3.0], [51.62, -3.94]] },
  { id: 'neng', name: 'Northern England', pts: [[53.48, -2.24], [53.8, -1.55], [54.97, -1.61], [54.89, -2.93], [53.74, -0.33]] },
  { id: 'mid', name: 'the Midlands and East', pts: [[52.48, -1.9], [52.95, -1.15], [52.63, 1.3], [52.2, 0.12]] },
  { id: 'seng', name: 'Southern England', pts: [[51.51, -0.13], [51.45, -2.59], [50.9, -1.4], [50.72, -3.53], [51.88, -0.52], [51.28, 1.08]] },
];
REGIONS[0].pts = REGIONS.slice(1).flatMap((r) => r.pts);
/* a place's name on its own, as a heading or in the list: with a capital */
const placeTitle = (p) => (p.id === 'uk' ? 'The whole UK' : p.name[0].toUpperCase() + p.name.slice(1));

/* ── the numbers ── */
const gainOf = (sea) => { const x = sea?.days || sea?.three; return [x?.gain_grid, x?.gain_range || [0, 1]]; };        // where past forecasts were better, and its range: the same for the month and the three months
function samplersOf(sea, period, reach = 2) {
  if (!sea || !period) return null;
  const g = sea.grid, [G, [g0, g1]] = gainOf(sea);
  const out = {};
  for (const [k, v] of Object.entries(period.vars)) {
    const pct = !!v.pct, [a0, a1] = (pct ? v.pct_range : v.anom_range) || [0, 1];         // the wind's difference is a share of normal
    out[k] = { lo: sampler(g, v.lo, 0, 100, reach), hi: sampler(g, v.hi, 0, 100, reach), anom: sampler(g, pct ? v.pct : v.anom, a0, a1, reach), unit: pct ? '%' : VARS[k].unit,
      up: v.up ? sampler(g, v.up, 0, 100, reach) : null, gain: v.gain && G ? sampler(G, v.gain, g0, g1) : null, days: v.made === 'days', record: v.record, method: v.method, skillUk: v.skill_uk,
      parts: v.parts ? Object.entries(v.parts).map(([n, b]) => [n, sampler(g, b, a0, a1, reach)]) : [] };
  }
  return out;
}
/* the three chances at a place (a region: the mean of its towns), to the nearest 5% as the outlook gives them */
export function chancesAt(s, place) {
  if (!s) return null;
  const pts = place.pts || [[place.lat, place.lon]];
  const mean = (f) => { const x = f ? pts.map(([la, lo]) => f(la, lo)).filter((v) => v != null) : []; return x.length ? x.reduce((a, b) => a + b, 0) / x.length : null; };
  const lo = mean(s.lo), hi = mean(s.hi);
  if (lo == null || hi == null) return null;
  const c = { ...threeChances(lo, hi), rawLo: lo, rawHi: hi, anom: mean(s.anom), unit: s.unit, days: s.days, method: s.method, skillUk: s.skillUk };
  if (!s.days) return c;
  Object.assign(c, { up: mean(s.up), gain: mean(s.gain), record: s.record, area: areaOf(place), parts: Object.fromEntries(s.parts.map(([n, f]) => [n, mean(f)])) });
  return { ...c, nothing: shownNothing(c, c.area) };
}
/* which way it leans, and how strongly (from how far above the normal chance) */
export function lean(c) {
  const rl = c.rawLo / 20, rh = c.rawHi / 20;
  const top = Math.max(rl, rh);
  const strength = top >= 2 ? 'strong' : top >= 1.5 ? 'clear' : top >= 1.2 ? 'slight' : 'none';
  if (rl >= 1.2 && rh >= 1.2) return { side: 'both', strength };
  if (top < 1.2) return { side: 'mid', strength };
  return { side: rh > rl ? 'hi' : 'lo', strength };
}
/* the expected difference is given where the forecast leans one way: beside "no strong signal" a number would read as one */
const tells = (k, c) => c?.anom != null && (c.days ? leansOneWay(k, c) : lean(c).side !== 'mid');
/* how sure: the skill these forecasts have really had (cross-validated; for the seasonal models, for the UK at this time of year) */
export function skillOf(c, k) {
  if (c?.days) return { ...skillLevel(c.record?.[c.area]?.rpss), note: monthRecord(k, c, c.area) };
  if (k === 'w') return { level: 0, word: 'Not tested yet', note: 'it has not been checked against past forecasts yet, so it is kept close to the normal chances' };
  if (!c || c.method !== 'calibrated' || c.skillUk == null) return { level: 0, word: 'Not measured yet', note: 'this run was made before the calibration: its chances are drawn back to normal by fixed weights' };
  const pct = Math.round(c.skillUk * 100);
  return { ...skillLevel(c.skillUk), note: pct > 0 ? `past forecasts like this one for this time of year beat simply expecting the normal by ${pct}%` : 'past forecasts like this one for this time of year were no better than expecting the normal, so its chances stay close to normal' };
}

const signed = (a) => `${Math.round(a) > 0 ? '+' : Math.round(a) < 0 ? '−' : ''}${Math.abs(Math.round(a))}%`;
const fmtAnom = (k, a, unit, days) => (a == null ? '' : k === 'p' ? `${signed(days ? Math.round(a / 5) * 5 : a)} rain` : k === 't' ? `${sign(a)} °C` : unit === '%' ? `${signed(a)} wind` : `${sign(a)} m/s`);
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/* it leans that way, but weather that is unusual for the time of year is no likelier than it always is (whole sentences: they are translated) */
const A_LITTLE = {
  t: { hi: 'Temperature: a little milder than usual, but within the normal range.', lo: 'Temperature: a little colder than usual, but within the normal range.' },
  p: { hi: 'Rain: a little wetter than usual, but within the normal range.', lo: 'Rain: a little drier than usual, but within the normal range.' },
  w: { hi: 'Wind: a little windier than usual, but within the normal range.', lo: 'Wind: a little calmer than usual, but within the normal range.' },
};
/* the main message and what it means, in plain words */
function message(ch, whenWord, periodNoun, winter) {
  const ks = Object.keys(VARS).filter((k) => ch[k] && !ch[k].nothing);
  const L = ks.map((k) => {
    const c = ch[k], by = lean(c), side = sideOf(k, c, by.side);
    return { k, c, strength: by.strength, side, slight: by.side === 'mid' && side !== 'mid', top: Math.max(c.rawLo, c.rawHi) / 20 };
  });
  const tilted = L.filter((l) => l.side === 'hi' || l.side === 'lo').sort((a, b) => (a.k === 't' ? -0.15 : 0) + b.top - a.top - (b.k === 't' ? -0.15 : 0));
  let title, sub;
  if (!tilted.length) {
    title = `No strong signal: a near-normal ${periodNoun} is most likely`;
    sub = 'None of temperature, rain or wind leans clearly either way.';
  } else {
    const T = tilted[0], V = VARS[T.k];
    const p = T.side === 'hi' ? T.c.hi : T.c.lo;
    const word = T.side === 'hi' ? V.hiWord : V.loWord;
    title = p > T.c.mid ? `${cap(word)} than normal is the most likely outcome` : `${cap(word)} than normal is favoured`;
    sub = `${T.side === 'hi' ? V.hi : V.lo}: ${aChance(`${p}%`)} chance, ${(p / 20).toFixed(1)}× the normal 20%.`;
  }
  const phrase = (l) => {
    const V = VARS[l.k];
    if (l.side === 'hi') return `${V.short} leans ${V.hi.toLowerCase()} (${l.c.hi}%)`;
    if (l.side === 'lo') return `${V.short} leans ${V.lo.toLowerCase()} (${l.c.lo}%)`;
    if (l.side === 'both') return `${V.short}: both extremes a little more likely`;
    return `${V.short}: no strong signal`;
  };
  const others = L.filter((l) => !tilted.length || l.k !== tilted[0].k).map(phrase);
  if (others.length) sub += ` ${others.join('. ')}.`;
  const means = L.map((l) => {
    const V = VARS[l.k], c = l.c;
    if (l.slight) return A_LITTLE[l.k][l.side];
    if (l.k === 't') {
      if (l.side === 'hi') return `More mild days than cold ones overall. ${winter ? 'Frost and snow can still happen, ' : 'Cooler spells can still happen, '}but a cold ${periodNoun} overall is ${c.lo < 15 ? 'less likely than usual' : 'about as likely as usual'} (${c.lo}%).`;
      if (l.side === 'lo') return `A better chance than usual of a cold ${periodNoun}: ${winter ? 'more frost and ice, and snow at times' : 'more cool, fresh days'}. Mild spells can still happen.`;
    }
    if (l.k === 'p') {
      if (l.side === 'hi') return 'Wetter than usual is favoured: more rain overall, and more chance of flooding where the ground is already wet.';
      if (l.side === 'lo') return `Drier than usual is favoured: fewer wet days overall${winter ? ', and more cold, clear nights when high pressure sits nearby' : ''}.`;
    }
    if (l.k === 'w') {
      if (l.side === 'hi') return 'Windier than usual is favoured: a better chance of gales and storms.';
      if (l.side === 'lo') return `Calmer than usual is favoured: more still days${winter ? ', with fog and frost when skies clear' : ''}.`;
    }
    if (l.side === 'both') return `${V.short}: both extremes a little more likely than usual, so a ${periodNoun} of ups and downs.`;
    return whenWord ? `${V.short}: no strong signal, so plan for typical ${whenWord} weather.` : `${V.short}: no strong signal, so plan for the usual weather for the time of year.`;
  });
  means.push('These are chances, not certainties: even at twice the normal chance, the other outcomes still happen often.');
  return { title, sub, means };
}

/* ── the likelihood boxes (as the user's pictures: a row a weather, three boxes a row) ── */
function Arrow({ r, c, size = 24 }) {
  if (r >= 1.15) return <ArrowUp size={size} strokeWidth={3} color={c} aria-label="more likely than normal" />;
  if (r <= 0.85) return <ArrowDown size={size} strokeWidth={3} color={c} aria-label="less likely than normal" />;
  return <ArrowUpDown size={size * 0.75} strokeWidth={2.6} color={c} aria-label="about the normal chance" />;
}
export function boxesOf(k, c) {
  const V = VARS[k];
  const b = [
    { key: 'lo', word: V.lo, p: c.lo, r: c.lo / 20, col: V.loC },
    { key: 'mid', word: 'Near average', p: c.mid, r: c.mid / 60, col: MID_C },
    { key: 'hi', word: V.hi, p: c.hi, r: c.hi / 20, col: V.hiC },
  ];
  const most = b.reduce((a, x) => (x.p > a.p ? x : a));
  return b.map((x) => ({ ...x, most: x === most }));
}
function Dots({ level, colour, off }) {
  return (
    <span aria-hidden="true" style={{ display: 'inline-flex', gap: 3, verticalAlign: 'middle' }}>
      {[1, 2, 3, 4, 5].map((i) => <span key={i} style={{ width: 8, height: 8, borderRadius: 9, background: i <= level ? colour : off }} />)}
    </span>
  );
}
/* "chance the month is": whole, so that it can be translated */
const CHANCE_IS = { month: 'chance the month is', season: 'chance the season is', days: 'chance it is' };
/* what a box's word means: how unusual the month or season would be */
const ONE_IN_FIVE = { t: { lo: 'the coldest 1 in 5', hi: 'the mildest 1 in 5' }, p: { lo: 'the driest 1 in 5', hi: 'the wettest 1 in 5' }, w: { lo: 'the calmest 1 in 5', hi: 'the windiest 1 in 5' } };
const NOTHING_HERE = 'No better than the average here, this far ahead';
const NOTHING_WHY = { month: 'Past forecasts were not clearly better than expecting an average month, so none is given.', season: 'Past forecasts were not clearly better than expecting an average season, so none is given.' };
const whyNothing = (span) => NOTHING_WHY[span === 'season' ? 'season' : 'month'];
function LikelihoodRow({ k, c, span, phone }) {
  const V = VARS[k];
  const Icon = V.icon;
  const sk = skillOf(c, k);
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', margin: '0 0 6px 2px' }}>
        <Icon size={16} color="#2b2b2b" style={{ alignSelf: 'center' }} />
        <span style={{ fontSize: 15, fontWeight: 800, color: '#2b2b2b' }}>{V.name}</span>
        {tells(k, c) && <span style={{ fontSize: 12.5, fontWeight: 700, color: '#4a4a4a' }}>expected {fmtAnom(k, c.anom, c.unit, c.days)}</span>}
      </div>
      {c.nothing ? (
        <div style={{ borderRadius: 6, border: '4px solid #fff', background: '#C6CBD3', padding: phone ? '11px 12px' : '14px 16px', color: '#2b2b2b' }}>
          <div style={{ fontSize: phone ? 15 : 17, fontWeight: 850, lineHeight: 1.25 }}>{NOTHING_HERE}</div>
          <div style={{ fontSize: phone ? 12.5 : 13.5, fontWeight: 600, lineHeight: 1.45, marginTop: 3, color: '#3a3a3a' }}>{whyNothing(span)}</div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', borderRadius: 6, overflow: 'hidden', border: '4px solid #fff', background: '#fff', gap: 4 }}>
          {boxesOf(k, c).map((b) => (
            <div key={b.key} style={{ display: 'grid', gridTemplateRows: '1fr auto', outline: b.most ? `3px solid ${b.col[1]}` : 'none', outlineOffset: -3, position: 'relative' }}>
              <div style={{ background: b.col[0], textAlign: 'center', padding: phone ? '9px 1px 8px' : '12px 6px 11px' }}>
                {b.most && <div style={{ fontSize: phone ? 8.5 : 10.5, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: b.col[1], marginBottom: 2 }}>Most likely</div>}
                <div style={{ fontSize: phone ? 25 : 36, fontWeight: 850, lineHeight: 1, color: b.col[1] }}>{b.p}%</div>
                <div style={{ fontSize: phone ? 9.5 : 12, fontWeight: 600, color: '#333', margin: '4px 0 3px', lineHeight: 1.2 }}>{CHANCE_IS[span]}</div>
                <div style={{ fontSize: phone ? (b.word.length > 8 ? 11.5 : 16.5) : (b.word.length > 8 ? 18 : 26), fontWeight: 850, lineHeight: 1.05, color: b.col[1], textTransform: 'uppercase', letterSpacing: phone ? 0 : '0.01em' }}>{b.word}</div>
                <div style={{ fontSize: phone ? 9.5 : 12, fontWeight: 600, color: '#333', marginTop: 3, lineHeight: 1.2 }}>{ONE_IN_FIVE[k][b.key] || 'the 3 in 5 between'}</div>
              </div>
              <div style={{ background: b.col[1], color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: phone ? 3 : 8, padding: phone ? '6px 3px' : '7px 6px' }}>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: phone ? 16 : 24, fontWeight: 850, lineHeight: 1 }}>{b.r.toFixed(1)}×</div>
                  <div style={{ fontSize: phone ? 9 : 11.5, fontWeight: 600, opacity: 0.95, marginTop: 2 }}>the normal chance</div>
                </div>
                {!phone && <Arrow r={b.r} c={b.col[0]} />}
              </div>
            </div>
          ))}
        </div>
      )}
      {halves(k, c) && <div style={{ margin: '7px 2px 0', fontSize: phone ? 13 : 14, fontWeight: 800, color: '#2b2b2b' }}>{halves(k, c)}</div>}
      {!c.nothing && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '6px 2px 0', fontSize: 12, color: '#3a3a3a', flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 800 }}>{c.days ? 'Past forecasts:' : 'How sure:'}</span>
          <Dots level={sk.level} colour="#2b2b2b" off="rgba(0,0,0,0.15)" />
          <span style={{ fontWeight: 750 }}>{sk.word}</span>
          {!phone && !c.days && <span style={{ color: '#555' }}>· {sk.note}</span>}
        </div>
      )}
      {c.days && sk.note && <div style={{ margin: '3px 2px 0', fontSize: 12, lineHeight: 1.45, fontWeight: 600, color: '#4a4a4a' }}>{sk.note}</div>}
    </div>
  );
}

/* the answer: one sentence for each weather, what it looks like and how sure that is */
function Answer({ ch, phone, span }) {
  return (
    <div aria-live="polite" style={{ margin: '6px 0 16px' }}>
      <div style={{ display: 'grid', gap: phone ? 6 : 7 }}>{Object.keys(VARS).map((k) => {
        const Icon = VARS[k].icon;
        return (
          <div key={k} style={{ display: 'flex', alignItems: 'flex-start', gap: phone ? 8 : 11 }}>
            <Icon size={phone ? 19 : 23} color={ch[k]?.nothing ? '#6d727b' : VARS[k].hiC[1]} style={{ flexShrink: 0, marginTop: phone ? 1 : 2 }} />
            <span style={{ fontSize: phone ? 16.5 : 21, fontWeight: ch[k]?.nothing ? 700 : 850, lineHeight: 1.25, letterSpacing: '-0.01em', color: ch[k]?.nothing ? '#555b65' : '#2b2b2b' }}>{monthSays(k, ch[k])}</span>
          </div>
        );
      })}</div>
      <div style={{ fontSize: phone ? 12.5 : 13.5, fontWeight: 600, lineHeight: 1.45, marginTop: 9, color: '#4a4a4a' }}>{span === 'season' ? 'The boxes give the chance of a season that is unusual for the time of year. Near average is six seasons in ten, so it usually has the highest chance.'
        : 'The boxes give the chance of a month that is unusual for the time of year. Near average is six months in ten, so it usually has the highest chance.'}</div>
    </div>
  );
}

/* what the three months rest on at this place, the strongest first (worked out in longrange/monthly.js) */
function Signals({ list, t }) {
  if (!list.length) return null;
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 13.5, fontWeight: 800, color: t.ink, marginBottom: 4 }}>{list.length > 1 ? 'The strongest signals' : 'The strongest signal'}</div>
      {list.map((x) => <p key={x} style={{ margin: '3px 0', fontSize: 13, lineHeight: 1.5, fontWeight: 650, color: t.ink3 }}>{x}</p>)}
    </div>
  );
}

/* the temperature day by day against normal: a bar a day, so that a cold start or end is seen though the month as a whole is mild */
function DayBars({ days, phone }) {
  const box = useRef(null), W = Math.max(260, useWidth(box, phone ? 320 : 640));
  const [pick, setPick] = useState(null);
  const H = phone ? 118 : 132, TOP = 16, B = 18, n = days.length, cold = VARS.t.loC[1], mild = VARS.t.hiC[1];
  const top = Math.max(1, ...days.map((d) => d[1])), low = Math.min(-1, ...days.map((d) => d[1])), k = (H - TOP - B) / (top - low), zero = TOP + top * k, w = W / n;
  const say = spells(days), d = pick == null ? null : days[pick];
  const at = (e) => { const r = e.currentTarget.getBoundingClientRect(); setPick(Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * n)))); };
  return (
    <div ref={box} style={{ margin: '0 0 18px' }}>
      <div style={{ fontSize: 13.5, fontWeight: 800, color: '#2b2b2b', margin: '0 2px 3px' }}>Temperature day by day, against normal</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 14px', margin: '0 2px 2px', fontSize: phone ? 12.5 : 13, fontWeight: 750, minHeight: 18 }} aria-live="polite">
        {d ? <span style={{ color: '#2b2b2b' }}>{`${fmtDay(d[0])}: ${sign(d[1])} °C`}</span>
          : [say.lo && [say.lo, cold], say.hi && [say.hi, mild]].filter(Boolean).sort((a, b) => a[0][0] - b[0][0]).map(([s, c]) => <span key={c} style={{ color: c }}>{fmtDay(s[0])}{s[1] !== s[0] && <> – <span>{fmtDay(s[1])}</span></>}<span>{`: ${sign(s[2])} °C`}</span></span>)}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block', touchAction: 'pan-y' }} role="img" aria-label="How far each day's expected temperature is from normal"
        onPointerDown={at} onPointerMove={(e) => { if (e.pointerType === 'mouse' || e.buttons) at(e); }} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setPick(null); }}>
        {days.map(([ms, v], i) => (
          <rect key={ms} x={i * w + w * 0.11} width={w * 0.78} y={v >= 0 ? zero - v * k : zero} height={Math.max(1.5, Math.abs(v) * k)} rx={1.5} fill={v < 0 ? cold : mild} opacity={pick == null || pick === i ? 1 : 0.45} />
        ))}
        <line x1={0} x2={W} y1={zero} y2={zero} stroke="#2b2b2b" strokeWidth={1.2} />
        {days.map(([ms], i) => i % 7 === 0 && n - i > 2 && <text key={ms} x={i * w + 1} y={H - 4} fontSize={11} fontWeight="650" fill="#4a4a4a">{fmtDay(ms)}</text>)}
      </svg>
      <div style={{ fontSize: 12, fontWeight: 600, lineHeight: 1.45, color: '#4a4a4a', margin: '4px 2px 0' }}>The further ahead, the more the days draw in towards what is usual now: a forecast that far off cannot name single cold or mild days.</div>
    </div>
  );
}

/* how much of the calendar month is known already: its days in a row, by what they come from */
function KnownBar({ m, t }) {
  const parts = knownDays(m);
  if (!parts.length) return null;
  const col = { gone: t.ink, near: t.accent, far: t.accent, beyond: t.ink2 }, op = { gone: 1, near: 1, far: 0.45, beyond: 0.3 };
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 13.5, fontWeight: 800, color: t.ink, marginBottom: 6 }}>How much of the month is known</div>
      <div aria-hidden="true" style={{ display: 'flex', gap: 2, height: 10, marginBottom: 7 }}>
        {parts.map(([, n, id]) => <span key={id} style={{ flex: `${n} 1 0`, borderRadius: 3, background: col[id], opacity: op[id] }} />)}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', fontSize: 12.5, fontWeight: 650, color: t.ink3 }}>
        {parts.map(([l, n, id]) => (
          <span key={id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, background: col[id], opacity: op[id] }} />{`${l}: ${n}`}
          </span>
        ))}
      </div>
    </div>
  );
}

/* the outlook on a canvas (the PNG, GIF and MP4 downloads) */
function drawOutlook(ctx, b, { ch, msg, says, span }) {
  const ink = '#2b2b2b';
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  ctx.save();
  ctx.fillStyle = '#D8D8D8';
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(b.x, b.y, b.w, b.h, 18) : ctx.rect(b.x, b.y, b.w, b.h); ctx.fill();
  const pad = b.w * 0.035;
  let y = b.y + pad;
  const fs = b.w / 30;
  ctx.fillStyle = ink; ctx.textBaseline = 'top';
  ctx.font = `850 ${fs * 1.15}px ${FONT}`;
  const wrap = (txt, maxW) => {
    const out = []; let cur = '';
    for (const w of txt.split(' ')) { const nx = cur ? `${cur} ${w}` : w; if (ctx.measureText(nx).width > maxW && cur) { out.push(cur); cur = w; } else cur = nx; }
    if (cur) out.push(cur); return out;
  };
  if (says) {
    ctx.font = `850 ${fs * 0.95}px ${FONT}`;
    for (const x of says) for (const l of wrap(x, b.w - 2 * pad)) { ctx.fillText(l, b.x + pad, y); y += fs * 1.15; }
  } else {
    for (const l of wrap(msg.title, b.w - 2 * pad)) { ctx.fillText(l, b.x + pad, y); y += fs * 1.3; }
    ctx.font = `600 ${fs * 0.72}px ${FONT}`; ctx.fillStyle = '#3a3a3a';
    for (const l of wrap(msg.sub, b.w - 2 * pad).slice(0, 3)) { ctx.fillText(l, b.x + pad, y + 2); y += fs * 0.95; }
  }
  y += fs * 0.5;
  const rowH = (b.h - (y - b.y) - pad - fs * 4.6) / 3;
  for (const k of Object.keys(VARS)) {
    const c = ch[k];
    if (!c) continue;
    const V = VARS[k];
    ctx.fillStyle = ink; ctx.font = `800 ${fs * 0.8}px ${FONT}`;
    ctx.fillText(`${V.name}${tells(k, c) ? `   (expected ${fmtAnom(k, c.anom, c.unit, c.days)})` : ''}`, b.x + pad, y);
    const sk = skillOf(c, k);
    ctx.font = `700 ${fs * 0.6}px ${FONT}`; ctx.textAlign = 'right'; ctx.fillStyle = '#444';
    if (!c.nothing) ctx.fillText(`${c.days ? 'Past forecasts' : 'How sure'}: ${sk.word}`, b.x + b.w - pad, y + 3);
    ctx.textAlign = 'left';
    const by = y + fs * 1.05, bh = rowH - fs * 1.3, bw = (b.w - 2 * pad - 8) / 3;
    if (c.nothing) {
      ctx.fillStyle = '#C6CBD3'; ctx.fillRect(b.x + pad, by, b.w - 2 * pad, bh);
      ctx.fillStyle = ink; ctx.font = `850 ${fs * 0.8}px ${FONT}`; ctx.fillText(NOTHING_HERE, b.x + pad + fs * 0.6, by + bh * 0.24);
      ctx.fillStyle = '#3a3a3a'; ctx.font = `600 ${fs * 0.58}px ${FONT}`; wrap(whyNothing(span), b.w - 2 * pad - fs * 1.2).forEach((l, i) => ctx.fillText(l, b.x + pad + fs * 0.6, by + bh * 0.24 + fs * (1.15 + i * 0.75)));
      y = by + bh + fs * 0.6;
      continue;
    }
    boxesOf(k, c).forEach((x, i) => {
      const bx = b.x + pad + i * (bw + 4);
      const top = bh * 0.68;
      ctx.fillStyle = x.col[0]; ctx.fillRect(bx, by, bw, top);
      ctx.fillStyle = x.col[1]; ctx.fillRect(bx, by + top, bw, bh - top);
      if (x.most) { ctx.strokeStyle = x.col[1]; ctx.lineWidth = 5; ctx.strokeRect(bx + 2.5, by + 2.5, bw - 5, bh - 5); }
      ctx.textAlign = 'center';
      ctx.fillStyle = x.col[1];
      if (x.most) { ctx.font = `800 ${fs * 0.42}px ${FONT}`; ctx.fillText('MOST LIKELY', bx + bw / 2, by + top * 0.07); }
      ctx.font = `850 ${fs * 1.35}px ${FONT}`; ctx.fillText(`${x.p}%`, bx + bw / 2, by + top * 0.2);
      ctx.font = `850 ${fs * (x.word.length > 8 ? 0.7 : 0.95)}px ${FONT}`; ctx.fillText(x.word.toUpperCase(), bx + bw / 2, by + top * 0.6);
      ctx.fillStyle = '#333'; ctx.font = `600 ${fs * 0.44}px ${FONT}`; ctx.fillText(ONE_IN_FIVE[k][x.key] || 'the 3 in 5 between', bx + bw / 2, by + top * 0.84);
      ctx.fillStyle = '#fff'; ctx.font = `850 ${fs * 0.85}px ${FONT}`;
      ctx.fillText(`${x.r.toFixed(1)}× normal`, bx + bw / 2, by + top + (bh - top) * 0.26);
      ctx.textAlign = 'left';
    });
    y = by + bh + fs * 0.6;
  }
  ctx.fillStyle = ink; ctx.font = `800 ${fs * 0.68}px ${FONT}`;
  ctx.fillText('What it means', b.x + pad, y); y += fs * 0.9;
  ctx.font = `550 ${fs * 0.56}px ${FONT}`; ctx.fillStyle = '#333';
  for (const m of msg.means.slice(0, 4)) for (const l of wrap(`• ${m}`, b.w - 2 * pad).slice(0, 2)) { if (y > b.y + b.h - fs * 0.6) break; ctx.fillText(l, b.x + pad, y); y += fs * 0.7; }
  ctx.restore();
}

/* "December 2026", "Dec–Feb 2026" or "Dec 2026–Feb 2027" */
export const spanLabel = (months) => (months.length === 1 ? `${ymName(months[0])} ${months[0].slice(0, 4)}`
  : months[0].slice(0, 4) === months[2].slice(0, 4) ? `${ymShort(months[0])}–${ymShort(months[2])} ${months[2].slice(0, 4)}`
    : `${ymShort(months[0])} ${months[0].slice(0, 4)}–${ymShort(months[2])} ${months[2].slice(0, 4)}`);
const sourcesLine = (sea) => `NMME ${sea.nmme?.init ? `${MONTHS[+sea.nmme.init.slice(4, 6) - 1]} ${sea.nmme.init.slice(0, 4)}` : ''} (${(sea.nmme?.models || []).map((m) => m.replace(/_/g, ' ')).join(', ')}) and NOAA CFSv2's ${sea.cfs?.runs || 0} runs of the past week, calibrated on CPC's real-time NMME forecasts since 2011; normal 1991–2020 (GHCN-CAMS, GPCP, NCEP/NCAR).`;

/* what the 1-month outlook is made of, and the three months */
const NORMAL = 'Normal: ERA5, 1991–2020.';
function daysSource(sea, share) {
  const d = sea.days || {}, late = d.run_late && d.run_late !== d.run, x = d.extended?.run;
  return `NOAA GEFS ${fmtDay(dayMs(d.run.slice(0, 10)))} 00Z run (31 members, via AWS${late ? `; days 15 to 35 from the ${fmtDay(dayMs(d.run_late.slice(0, 10)))} run` : ''})${d.ecmwf?.length ? ', with ECMWF\'s ensemble (50 members) for the first two weeks' : ''}, corrected on their past forecasts.${x ? ` Temperature after that: also ECMWF's extended range of ${fmtDay(dayMs(x))} (CC BY 4.0).` : ''}${share > 0 ? ` Rain: ${Math.round(share * 100)}% from the seasonal models (NMME and CFSv2).` : ''}`;
}
const monthSource = (sea, share) => `${daysSource(sea, share)} ${NORMAL}`;
const laterSource = () => `The second and third month show how far the climate has warmed, from ERA5 since 1950 and NASA's global temperatures. ${NORMAL}`;
const seasonSource = (sea) => {                         // short enough for the three lines the picture has for it
  const d = sea.days || {}, first = sea.three.lead != null && d.run;
  return `${first ? `The first month is the 1-month outlook's, from the NOAA GEFS run of ${fmtDay(dayMs(d.run.slice(0, 10)))} 00Z${d.ecmwf?.length ? ' and ECMWF\'s ensemble' : ''}. ` : ''}${laterSource()}`;
};

const HOW_SURE = 'The words at the top say which way it looks and how sure that is: "almost certainly" is a chance of 95% or more, "very likely" 85%, "likely" 70%, "leaning" 58%.';
const BOXES_MEAN = 'Cold, dry and calm are the lowest fifth of the 1991–2020 climate at that place; mild, wet and windy the highest fifth; near average the three fifths between. So the normal chance is 20%, 60% and 20%, and "2.0× the normal chance" means twice as likely as usual. The box with the highest chance is marked "Most likely".';
function monthInfo(sea) {
  const r = sea.next30?.vars?.t || sea.periods?.[0]?.vars?.t, d = sea.days || {};
  return [
    ['What this is', ['What the next 30 days, or the calendar month ahead, look like as a whole against normal: temperature, rain and wind, for the UK, a region or any place you pick on the maps.',
      'It is about the average of the whole period. A mild month can still have a cold week in it: the bars of the temperature day by day show those, and so do the week by week maps.']],
    ['How to read it', [HOW_SURE, BOXES_MEAN]],
    ['How good it has been', [
      r?.record?.n > 0 && `Tested on ${r.record.n} past forecasts since ${(d.tested?.[0] || '2020').slice(0, 4)}: each year was forecast by a version that had never seen it. The line under each weather says how often it was on the right side of normal, and how far out it was.`,
      r?.honest && `The chances are tested too: when the forecast said ${r.honest[0]}%, it was right ${r.honest[1]} times in 100.`,
      'Rain and wind can only be told a week or two ahead. While the calendar month is more than 10 days off, those forecasts have been no better than the average, and the page says so instead of giving one.'].filter(Boolean)],
    ['How it is made', [`Each day of the period is the best that is known of it. Days gone are as they were. The next two weeks come from NOAA's GEFS (31 forecasts) and ECMWF's ensemble (50). ${d.extended ? 'The three after that come from GEFS and, for temperature, from ECMWF\'s extended range as well (101 forecasts, 46 days ahead).' : 'The three after that come from GEFS.'}`,
      'The models\' own errors are measured on their past forecasts and taken out, and what is left is believed only as far as it has come true before. The rest is what is usual now: the 1991–2020 normal, for temperature moved by how far the climate has warmed there.',
      d.sea_days >= 20 && 'The air over the seas near by counts for temperature too, because it changes slowly: when it has been warmer than usual for the last 30 days, the weeks ahead tend to be milder.',
      'While the month is more than 8 days off, rain also keeps part of the seasonal models\' outlook. NOAA\'s CFSv2 runs of the past days were tried as well and left out, because they did not clearly help.',
      'The wind is worked out from the pressure maps, which the models forecast best, so it is given as a share of the normal wind.'].filter(Boolean)],
    ['Why it matters for the UK', ['It says whether the month as a whole is likely to be cold or mild, wet or dry, windy or calm: useful for heating, travel, farming and flood risk, before a daily forecast can say anything.']],
  ];
}

const SEASON_IS = 'The chance that the three months ahead turn out cold, near average or mild; dry, near average or wet; calm, near average or windy, for the UK, a region or any place you pick on the maps.';
const PICK = 'Pick a region above, or tap a place on the maps.';
const TILT = `A tilt, not a promise: even at 2× the normal chance, a cold month is still less likely than not. ${PICK}`;
const TILT3 = `A tilt, not a promise: even at 2× the normal chance, a cold season is still less likely than not. ${PICK}`;
function seasonInfo(sea) {
  const T = sea.three, r = sea.periods.find((p) => p.key === 'season')?.vars?.t, n = T.record.t.reduce((a, g) => a + g.n, 0);
  return [
    ['What this is', [SEASON_IS, 'It is about the average of all three months. A mild season can still have a cold month in it, and a wet one a dry month.']],
    ['How to read it', [HOW_SURE, BOXES_MEAN, TILT3]],
    ['How good it has been', [
      `Tested on ${n} past forecasts since ${T.tested[0].slice(0, 4)}: each year was forecast by a version that had never seen it. The line under each weather says how often it was on the right side of normal, and how far out it was.`,
      ...longTest(T.long?.t),
      r?.honest && `The chances are tested too: when the forecast said ${r.honest[0]}%, it was right ${r.honest[1]} times in 100.`,
      'Rain and wind can only be told while the first of the three months is close or has begun. Further ahead nothing we tried was clearly better than the average, and the page says so instead of giving a forecast.'].filter(Boolean)],
    ['How it is made', ['The three months are their months put together by their days, so this outlook always agrees with the 1-month outlook. The first month is that outlook\'s own: the days gone, the two-week and the five-week forecasts.',
      'The second and third month are what is usual now for the place and the time of year: the 1991–2020 normal, moved by how far the climate has warmed there. That comes from every month since 1950 (ERA5) and from the temperature of the whole world (NASA).',
      'Much more was tried on past years and left out, because it did not clearly help: the seasonal models\' own temperature, rain and pressure patterns, and 25 measures of the state of the climate, among them El Niño, the polar vortex, the winds high over the Equator, sea ice, snow and the warmth of the Atlantic.']],
    ['Why it matters for the UK', ['It says which way the season as a whole is tilted, for heating, farming, water and flood planning. This far ahead the warming climate is the strongest signal: a cold season can still come, but less often than it used to.']],
  ];
}

/* the three months as the seasonal models have them (see the top of this file) */
const OUTLOOK_INFO = (sea) => [
  ['What this is', [SEASON_IS]],
  ['What the boxes mean', [BOXES_MEAN]],
  ['How sure we are', ['Each forecast here has been tested against what really happened: 15 years of the same models\' real forecasts (every month since August 2011), each year checked with a fit made without it. "How sure" says how much better than simply expecting a normal month such forecasts were, for the UK at this time of year: temperature usually has some skill (much of it from the climate warming since 1991–2020), rain and wind very little. Where there is little skill, the chances stay close to normal, as they should.']],
  ['Where it comes from', ['Every member of the North American Multi-Model Ensemble\'s newest run (NOAA CPC) and NOAA CFSv2\'s four runs a day from the past week. Three honest forecasts are then blended, in the mix that scored best when tested on 15 years of real forecasts: the models\' members drawn back towards normal; the warming observed since 1991–2020 on its own; and the models calibrated on their own record (each model family counted by how well it has done, a fitted share of their signal and the spread of their real errors). Temperature leans most on the warming trend, rain mostly on the members kept close to normal, because that is what has worked.',
    sea?.verification ? null : 'This run is not calibrated yet: the chances are drawn back towards normal by fixed weights.']],
  ['How to read it', [TILT]],
];

/* ── the 1-month or 3-month card ── */
const isWinter = (ym) => [12, 1, 2].includes(+ym.slice(4));
export function OutlookView({ sea, t, phone, span, place: placeIn, setPlace, places, vortex }) {
  const [info, setInfo] = useState(false);
  const [which, setWhich] = useState('next30');                // the 1-month outlook: the next 30 days, or the calendar month
  const place = placeIn || REGIONS[0];
  const month = sea?.periods?.find((p) => p.key === span);
  const rolling = span === 'month' && which === 'next30' && sea?.next30 ? sea.next30 : null;
  const period = rolling || month;
  const s = useMemo(() => samplersOf(sea, period), [sea, period]);
  const ch = useMemo(() => (s ? Object.fromEntries(Object.keys(VARS).map((k) => [k, chancesAt(s[k], place)])) : {}), [s, place]);
  const ym = period?.months?.[0], from = period?.from || (ym && `${ym.slice(0, 4)}-${ym.slice(4)}-01`), to = period?.to || (ym && new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(4), 0)).toISOString().slice(0, 10));
  const daily = useMemo(() => {
    const D = span === 'month' ? sea?.daily : null, pts = place.pts || [[place.lat, place.lon]];
    const at = (b) => { const f = sampler(D.grid, b, ...D.range), x = pts.map(([la, lo]) => f(la, lo)).filter((v) => v != null); return x.length ? x.reduce((a, c) => a + c, 0) / x.length : null; };
    const out = D && from ? daysOf(D, from, to, at) : [];
    return out.length >= 28 ? out : null;
  }, [sea, span, from, to, place]);
  if (!period) return <p style={{ fontSize: 13, color: t.ink2 }}>No forecast for this period yet.</p>;
  const months = rolling ? [rolling.from, rolling.to].map((d) => d.slice(0, 7).replace('-', '')) : period.months;
  const when = rolling ? `${fmtDay(dayMs(rolling.from))} – ${fmtDay(dayMs(rolling.to))}` : spanLabel(months);
  const whenWord = rolling ? null : months.length === 1 ? ymName(months[0]) : `${ymName(months[0])} to ${ymName(months[2])}`;
  const word = span === 'month' ? 'month' : 'season';
  const winter = months.some(isWinter);
  const news = areaOf(place) === 'uk' ? breakdownNews(vortex) : null;
  const byDays = Object.values(ch).some((c) => c?.days);        // made from its days: it says how sure it is in words
  const msg = message(ch, whenWord, span === 'month' ? 'month' : 'three months', winter);
  const three = span === 'season' && byDays && !!sea.three;
  const source = three ? seasonSource(sea) : byDays ? monthSource(sea, rolling ? 0 : sea.days?.month?.share) : sourcesLine(sea);
  const issued = issuedText((byDays && sea.days?.made) || sea.updated);
  const title = span === 'season' ? `3-month outlook: ${when}` : rolling ? '1-month outlook: the next 30 days' : `1-month outlook: ${when}`;
  // the downloads: the card; for three months, each month and then the three together
  const frames = span === 'season' ? [...(sea.months || []).map((p) => ({ p, label: `${ymName(p.months[0])} ${p.months[0].slice(0, 4)}`, word: 'month' })), { p: period, label: when, word: 'season' }] : [{ p: period, label: when, word: 'month' }];
  const getSpec = () => ({
    name: `${span === 'month' ? '1-month' : '3-month'}_outlook_${place.name.replace(/[^A-Za-z0-9]+/g, '_')}_${rolling ? rolling.from : months[0]}`,
    W: 1080, H: 1350, light: t.light, count: frames.length, current: frames.length - 1, delay: () => 2600,
    title: `MWUK ${span === 'month' ? '1-month' : '3-month'} outlook: ${place.name === 'the UK' ? 'the UK' : place.name}`,
    label: (i) => (rolling ? `The next 30 days, ${when}` : `${frames[i].label}: likelihood of a cold or mild, dry or wet, calm or windy ${frames[i].word === 'month' ? 'month' : 'three months'}`),
    source, issued,
    body: async (ctx, i, b) => {
      const f = frames[i];
      const ss = samplersOf(sea, f.p);
      const c = Object.fromEntries(Object.keys(VARS).map((k) => [k, ss[k] ? chancesAt(ss[k], place) : null]));
      const fm = f.p.months || months, ww = rolling ? null : fm.length === 1 ? ymName(fm[0]) : `${ymName(fm[0])} to ${ymName(fm[2])}`;
      drawOutlook(ctx, b, { ch: c, msg: message(c, ww, f.word === 'month' ? 'month' : 'three months', fm.some(isWinter)), says: Object.values(c).some((x) => x?.days) ? Object.keys(VARS).map((k) => monthSays(k, c[k])) : null, span: f.word });
    },
  });
  return (
    <div>
      <ChartHead t={t} phone={phone} title={title} info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub={three ? 'What the three months as a whole look like against normal, how sure that is, and how good such forecasts have been.'
          : span === 'month' && byDays ? 'What the month as a whole looks like against normal, how sure that is, and how good such forecasts have been.'
          : `How likely a cold or mild, dry or wet, calm or windy ${span === 'month' ? 'month' : 'three months'} is, against the normal chance (1991–2020).`}
        right={<LrDownload t={t} getSpec={getSpec} frames={frames.length > 1} />} />
      {info && <Explainer t={t} sections={three ? seasonInfo(sea) : span === 'month' && byDays ? monthInfo(sea) : OUTLOOK_INFO(sea)} onClose={() => setInfo(false)} />}
      {span === 'month' && sea.next30 && month && (
        <div style={{ margin: '4px 0 8px' }}>
          <Choice t={t} label="Which 30 days" value={rolling ? 'next30' : 'month'} onChange={setWhich} items={[['next30', 'The next 30 days'], ['month', `${ymName(month.months[0])} ${month.months[0].slice(0, 4)}`]]} />
        </div>
      )}
      <PlacePicker t={t} place={place} setPlace={setPlace} places={places} />
      <div style={{ background: '#D8D8D8', borderRadius: t.flat ? 10 : 16, padding: phone ? '14px 10px 4px' : '18px 20px 6px', color: '#2b2b2b' }}>
        <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#555' }}>{when} · {placeTitle(place)}</div>
        {byDays ? <Answer ch={ch} phone={phone} span={span} /> : (
          <>
            <div style={{ fontSize: phone ? 19 : 25, fontWeight: 850, lineHeight: 1.15, margin: '4px 0 4px', letterSpacing: '-0.01em' }}>{msg.title}</div>
            <div style={{ fontSize: phone ? 13 : 14.5, fontWeight: 600, color: '#3a3a3a', lineHeight: 1.45, marginBottom: 14 }}>{msg.sub}</div>
          </>
        )}
        {Object.keys(VARS).map((k) => ch[k] && (
          <React.Fragment key={k}>
            <LikelihoodRow k={k} c={ch[k]} span={rolling ? 'days' : word} phone={phone} />
            {k === 't' && byDays && daily && !ch.t.nothing && <DayBars days={daily} phone={phone} />}
          </React.Fragment>
        ))}
      </div>
      <div style={{ margin: '12px 0 0', padding: phone ? '10px 12px' : '12px 16px', borderRadius: t.flat ? 10 : 16, background: t.track }}>
        {three && <Signals list={seasonSignals(ch, ymName(months[0]))} t={t} />}
        {byDays && !rolling && !three && <KnownBar m={sea.days?.month} t={t} />}
        {news && (
          <div style={{ marginBottom: 10 }}>
            <div style={{ fontSize: 13.5, fontWeight: 800, color: t.ink, marginBottom: 4 }}>Watch the polar vortex</div>
            {news.map((x) => <p key={x} style={{ margin: '3px 0', fontSize: 13, lineHeight: 1.5, color: t.ink3 }}>{x}</p>)}
          </div>
        )}
        <div style={{ fontSize: 13.5, fontWeight: 800, color: t.ink, marginBottom: 4 }}>What it means</div>
        {msg.means.map((m) => <p key={m} style={{ margin: '3px 0', fontSize: 13, lineHeight: 1.5, color: t.ink3 }}>{m}</p>)}
      </div>
      {span === 'season' && (sea.months || []).length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: t.ink2, margin: '4px 0 6px' }}>Month by month</div>
          <MonthStrip sea={sea} place={place} t={t} />
        </div>
      )}
      <p style={{ margin: '10px 0 0', fontSize: 11.5, lineHeight: 1.45, color: t.ink2 }}>Updated {issued}. {source}</p>
    </div>
  );
}

export function PlacePicker({ t, place, setPlace, places, hint = 'or tap any place on the chance maps' }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0 10px', flexWrap: 'wrap' }}>
      <MapPin size={15} color={t.ink2} />
      <select value={place.id} onChange={(e) => setPlace((places || REGIONS).find((r) => r.id === e.target.value) || REGIONS[0])} aria-label="Where"
        style={{ font: 'inherit', fontSize: 13, fontWeight: 700, padding: '6px 10px', borderRadius: t.flat ? 8 : 10, border: 'none', background: t.track, color: t.ink }}>
        {(places || REGIONS).map((r) => <option key={r.id} value={r.id}>{placeTitle(r)}</option>)}
      </select>
      <span style={{ fontSize: 12, color: t.ink2 }}>{hint}</span>
    </div>
  );
}

function MonthStrip({ sea, place, t }) {
  const rows = useMemo(() => (sea.months || []).map((p) => {
    const ss = samplersOf(sea, p);
    const out = { ym: p.months[0] };
    for (const k of Object.keys(p.vars)) out[k] = chancesAt(ss[k], place);
    return out;
  }), [sea, place]);
  return (
    <>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
      {rows.map((r) => (
        <div key={r.ym} style={{ borderRadius: t.flat ? 10 : 14, padding: '8px 10px', background: t.track }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: t.ink, marginBottom: 4 }}>{ymName(r.ym)}</div>
          {Object.keys(VARS).map((k) => {
            const c = r[k], V = VARS[k];
            if (!c) return null;
            if (c.nothing) return <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 12, fontWeight: 600, color: t.ink2, padding: '2px 0' }} title={NOTHING_HERE}><span>{V.short}</span><span>–</span></div>;
            const side = sideOf(k, c, lean(c).side, true);
            const w = side === 'hi' ? V.hi : side === 'lo' ? V.lo : 'Near avg';
            const col = side === 'hi' ? V.hiC[1] : side === 'lo' ? V.loC[1] : t.ink2;
            const p = side === 'hi' ? c.hi : side === 'lo' ? c.lo : c.mid;
            return (
              <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 12, fontWeight: 750, color: t.light ? col : t.ink, padding: '2px 0' }}>
                <span style={{ color: t.ink2, fontWeight: 600 }}>{V.short}</span><span>{w} {p}%</span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
    {rows.some((r) => Object.keys(VARS).some((k) => r[k]?.nothing)) && <p style={{ margin: '6px 2px 0', fontSize: 12, lineHeight: 1.45, color: t.ink2 }}>– means that past forecasts this far ahead were not clearly better than the average.</p>}
    </>
  );
}

/* ── the chance maps ── */
const spanOf = (k, unit) => (k === 't' ? 3 : k === 'p' ? 60 : unit === '%' ? 20 : 1.5);
const madeByDays = (period) => Object.values(period?.vars || {}).some((v) => v.made === 'days');
function chanceLayer(sea, period, k, mode, light) {
  const S = samplersOf(sea, period, 4)?.[k];
  if (!S) return null;
  const read = mode === 'lean' ? (la, lo) => { const a = S.lo(la, lo), b = S.hi(la, lo); return a == null || b == null ? null : (b - a) / 100; } : S.anom;
  const span = mode === 'lean' ? LEAN : spanOf(k, S.unit), grey = greyOf(light);
  return {
    value: (la, lo) => { const v = read(la, lo); if (v == null) return null; const g = S.gain?.(la, lo); return g != null && g < NO_GAIN ? NOTHING : v; },
    colour: (v) => (v === NOTHING ? grey : PAL[k](v / span)), landOnly: k === 't',
  };
}
function chanceKey(k, mode, unit) {
  const V = VARS[k];
  if (mode === 'lean') return { from: -LEAN, to: LEAN, labels: [[-LEAN, `${V.lo} more likely`], [0, 'no lean'], [LEAN, `${V.hi} more likely`]], colour: (d) => PAL[k](d / LEAN), title: `Which way ${V.name.toLowerCase()} leans` };
  const s = spanOf(k, unit);
  const f = (x) => (unit === '%' ? `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x)}%` : `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x)} ${unit}`);
  return { from: -s, to: s, labels: [[-s, f(-s)], [-s / 2, f(-s / 2)], [0, 'normal'], [s / 2, f(s / 2)], [s, f(s)]], colour: (a) => PAL[k](a / s), title: `Expected ${V.name.toLowerCase()} against the 1991–2020 normal` };
}
const CHANCE_INFO = (k, days, three) => [
  ['What it is', [days ? `The chance of a ${VARS[k].lo.toLowerCase()} or ${VARS[k].hi.toLowerCase()} month (or three months) at every place in the UK and Europe, from the same forecasts as the outlook cards.`
    : `The chance of a ${VARS[k].lo.toLowerCase()} or ${VARS[k].hi.toLowerCase()} month (or three months) at every place in the UK and Europe, from the same calibrated forecast as the outlook cards.`]],
  ['How to read it', ['"Which way it leans": the stronger the colour, the more one side is favoured over the other; pale means no strong signal. "Difference from normal": the forecast\'s best estimate of the month\'s average against 1991–2020.',
    'Step through the months, or the three months together. Tap any place to see its own chances; the outlook cards use the same place.',
    days ? 'Grey means that past forecasts this far ahead were not clearly better there than expecting an average month, so nothing is drawn.' : null,
    k !== 't' ? null : three ? 'Temperature is shown over land only.' : 'Temperature is shown over land only: the observed record it is judged against is a land record.']],
  three ? ['Where it comes from', ['The next 30 days and the first month are made from their own days, by the daily models. The three months together are their months put together.',
    'The second and third month show how far the climate has warmed. For rain and wind nothing has been clearly better than the average that far ahead, so those maps are grey.']]
    : days ? ['Where it comes from', ['The next 30 days and the first month are made from their own days, by the daily models. The later months and the three months together come from the seasonal models, which know much less: expect paler maps.']] : null,
  ['Why it matters for the UK', ['Seasonal forecasts are more useful over big areas and long spans than for one town in one week: look at the broad pattern and how it changes month by month.']],
].filter(Boolean);

export function ChanceMapsView({ sea, t, phone, varKey, place, setPlace }) {
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState('lean');
  const [view, setView] = useState('uk');
  const [info, setInfo] = useState(false);
  const steps = useMemo(() => {
    const out = sea?.next30 ? [{ p: sea.next30, label: 'The next 30 days', short: 'Next 30 days', days: `${fmtDay(dayMs(sea.next30.from))} – ${fmtDay(dayMs(sea.next30.to))}` }] : [];
    out.push(...(sea?.months || []).map((p) => ({ p, label: `${ymName(p.months[0])} ${p.months[0].slice(0, 4)}`, short: ymShort(p.months[0]) })));
    const season = sea?.periods?.find((p) => p.key === 'season');
    if (season) out.push({ p: season, label: `${spanLabel(season.months)} together`, short: `${ymShort(season.months[0])}–${ymShort(season.months[2])}` });
    return out;
  }, [sea]);
  const at = Math.min(step, steps.length - 1);
  const st = steps[at];
  const layer = useMemo(() => (st ? chanceLayer(sea, st.p, varKey, mode, t.light) : null), [sea, st, varKey, mode, t.light]);
  const ss = useMemo(() => (st ? samplersOf(sea, st.p) : null), [sea, st]);
  const grey = useGrey(view, layer, 1);
  if (!st || !layer) return <p style={{ fontSize: 13, color: t.ink2 }}>No map for this yet.</p>;
  const V = VARS[varKey];
  const K = chanceKey(varKey, mode, ss[varKey].unit);
  const picked = place?.id === 'pt' ? place : null, shown = place || REGIONS[0];            // a marked place on the map; the place the words are about
  const c = ss[varKey] ? chancesAt(ss[varKey], shown) : null;
  const made = steps.some((x) => madeByDays(x.p));
  const three = !!sea.three;
  const first = sea.periods?.find((p) => p.key === 'month')?.months[0];
  const sourceOf = (x) => {
    if (!madeByDays(x.p)) return sourcesLine(sea);
    if (x.p === sea.next30) return monthSource(sea, 0);
    if (x.p.months.length > 1) return seasonSource(sea);
    return three && x.p.months[0] !== first ? laterSource() : monthSource(sea, sea.days?.month?.share);
  };
  const getSpec = () => ({
    name: `${V.short}_chances_${mode}_${view}_${steps[0].p.from || steps[0].p.months[0]}`, W: 1080, H: 1350, light: t.light, count: steps.length, current: at, delay: () => 1800,
    title: `${V.name}: ${mode === 'lean' ? 'which way it leans' : 'difference from normal'}`, label: (i) => (steps[i].days ? `${steps[i].label}, ${steps[i].days}` : steps[i].label),
    source: made ? `The next 30 days and the first month: NOAA GEFS and ECMWF's ensemble, corrected on their past forecasts. Later months: ${three ? 'how far the climate has warmed (ERA5 since 1950)' : 'the NMME models and NOAA CFSv2, calibrated on theirs'}. Normal: 1991–2020.` : sourcesLine(sea), issued: issuedText(sea.updated),
    body: async (ctx, i, b) => {
      await loadOutlines();
      const L = chanceLayer(sea, steps[i].p, varKey, mode, t.light), S = samplersOf(sea, steps[i].p)[varKey];
      const mw = Math.min(b.w, b.h - 122), x = b.x + b.w * 0.06, y = b.y + mw + 38;                  // a square, as on the page: the frame its data fills
      drawMap(ctx, b.x + (b.w - mw) / 2, b.y, mw, mw, { view, light: t.light, layer: L, step: 2, place: picked });
      drawKey(ctx, x, y, b.w * 0.88, { ...chanceKey(varKey, mode, S.unit), light: t.light, h: 18 });
      if (showsGrey(view, L, 1)) drawGreyKey(ctx, x, y + 50, b.w * 0.88, t.light);
    },
  });
  return (
    <div>
      <ChartHead t={t} phone={phone} title={`${V.name}: chances on the map`} info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub={made ? 'The next 30 days, month by month, and the three months together: which way each leans, and how strongly.' : 'Month by month and the three months together, from the calibrated forecast behind the outlook cards.'}
        right={<LrDownload t={t} getSpec={getSpec} />} />
      {info && <Explainer t={t} sections={CHANCE_INFO(varKey, made, three)} onClose={() => setInfo(false)} />}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        <Choice t={t} small={phone} label="When" value={at} onChange={setStep} items={steps.map((x, i) => [i, phone ? x.short : x.label])} />
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        <Choice t={t} small label="Show" value={mode} onChange={setMode} items={[['lean', 'Which way it leans'], ['anom', 'Difference from normal']]} />
        <Choice t={t} small label="Area" value={view} onChange={setView} items={[['uk', 'UK'], ['seu', 'Europe']]} />
      </div>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: phone ? '1fr' : 'minmax(0, 1.25fr) minmax(250px, 1fr)', alignItems: 'start' }}>
        <div>
          <MapCanvas view={view} light={t.light} layer={layer} place={picked} aspect={1.0} maxW={560}
            onPick={(p) => setPlace({ id: 'pt', lat: p.lat, lon: p.lon, name: `${p.lat.toFixed(1)}°N ${Math.abs(p.lon).toFixed(1)}°${p.lon < 0 ? 'W' : 'E'}` })}
            label={`${V.name} map, ${st.label}: tap a place to see its chances`} />
          <HtmlKey t={t} {...K} />
          {grey && <GreyKey t={t} />}
        </div>
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 800, color: t.ink, marginBottom: 4 }}><span>{placeTitle(shown)}</span>{' · '}<span>{st.days || st.label}</span></div>
          {c?.days && <div style={{ fontSize: phone ? 16.5 : 18, fontWeight: 850, lineHeight: 1.25, color: t.ink, margin: '2px 0 8px' }}>{monthSays(varKey, c)}</div>}
          {c && !c.nothing ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
              {boxesOf(varKey, c).map((b) => (
                <div key={b.key} style={{ background: b.col[0], borderRadius: 8, textAlign: 'center', padding: '8px 4px', outline: b.most ? `2px solid ${b.col[1]}` : 'none', outlineOffset: -2 }}>
                  <div style={{ fontSize: 20, fontWeight: 850, color: b.col[1] }}>{b.p}%</div>
                  <div style={{ fontSize: 11, fontWeight: 800, color: b.col[1], textTransform: 'uppercase' }}>{b.word}</div>
                  <div style={{ fontSize: 11, fontWeight: 650, color: '#333' }}>{`${b.r.toFixed(1)}× normal`}</div>
                </div>
              ))}
            </div>
          ) : !c && <p style={{ fontSize: 12.5, color: t.ink2, lineHeight: 1.5, margin: 0 }}>No forecast for this place.</p>}
          {tells(varKey, c) && !c.days && <p style={{ margin: '6px 0 0', fontSize: 12.5, fontWeight: 650, color: t.ink3 }}>Expected: {fmtAnom(varKey, c.anom, c.unit)} against 1991–2020.</p>}
          {c && (c.days ? <p style={{ margin: '8px 0 0', fontSize: 12.5, lineHeight: 1.45, fontWeight: 600, color: t.ink3 }}>{skillOf(c, varKey).note}</p>
            : <p style={{ margin: '4px 0 0', fontSize: 12, color: t.ink2 }}>How sure (the UK at this time of year): {skillOf(c, varKey).word}.</p>)}
          <p style={{ margin: '10px 0 0', fontSize: 12.5, lineHeight: 1.45, color: t.ink2 }}>Tap the map for any other place: the 1-month and 3-month outlooks switch to it too.</p>
        </div>
      </div>
      <p style={{ margin: '10px 0 0', fontSize: 11.5, lineHeight: 1.45, color: t.ink2 }}>{sourceOf(st)}</p>
    </div>
  );
}

export function SeasonalLoading({ t }) {
  return <div style={{ ...t.glass, borderRadius: 22, padding: 14, display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: t.ink2 }}><Loader2 className="animate-spin" size={16} />MWUK Long Range is being made…</div>;
}

export default OutlookView;
