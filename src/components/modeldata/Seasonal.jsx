/* MWUK Long Range (30 Nov 2026; remade 10 Dec 2026 for the 1.10 update, at the user's request: "make the 3 month and
   1 month likelihood cards better and make it much much much more accurate"). The chance of a cold, dry, calm or a
   mild, wet, windy month and three months, for any place in the UK or Europe, from tools/modeldata/mdata/seasonal.py:
   every member of the NMME seasonal models and NOAA CFSv2's runs of the past week, now CALIBRATED on 15 years of the
   same models' real forecasts (mdata/lr_hindcast.py), against the observed 1991-2020 climate.

   Three views, each chosen from the Long range picker (LongRange.jsx):
     OutlookView     the 1-month or 3-month card: the main message first, the Met Office-style likelihood boxes the
                     user liked, how sure we are (the skill such forecasts have really had) and what it means
     ChanceMapsView  temperature, rain or wind on a map of the UK or Europe, month by month and the three months
     SkillView       how accurate the outlooks have been, before and after the calibration
   Every one downloads as a picture, and the month-by-month ones as an animation or video too. */
import React, { useMemo, useState } from 'react';
import { Thermometer, CloudRain, Wind, MapPin, ArrowUp, ArrowDown, ArrowUpDown, Loader2 } from 'lucide-react';
import { ChartHead, Explainer, Choice } from '@/components/modeldata/longrange/LrInfo';
import LrDownload from '@/components/modeldata/longrange/LrDownload';
import { aChance } from '@/lib/frostKey';
import { MapCanvas, HtmlKey } from '@/components/modeldata/longrange/MapViews';
import { MONTHS, MON3, ymName, ymShort, sampler, drawMap, drawKey, loadOutlines, PAL, issuedText, sign } from '@/components/modeldata/longrange/lrCommon';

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

/* ── the numbers ── */
function samplersOf(sea, period, reach = 2) {
  if (!sea || !period) return null;
  const g = sea.grid;
  const out = {};
  for (const [k, v] of Object.entries(period.vars)) {
    const [a0, a1] = v.anom_range || [0, 1];
    out[k] = { lo: sampler(g, v.lo, 0, 100, reach), hi: sampler(g, v.hi, 0, 100, reach), anom: sampler(g, v.anom, a0, a1, reach),
      agree: sampler(g, v.agree, 0, 100, reach), sources: v.sources || [], method: v.method, skillUk: v.skill_uk };
  }
  return out;
}
/* the three chances at a place (a region: the mean of its towns), rounded to 5 % as the outlook gives them */
export function chancesAt(s, place) {
  if (!s) return null;
  const pts = place.pts || [[place.lat, place.lon]];
  let lo = 0, hi = 0, an = 0, ag = 0, n = 0, na = 0;
  for (const [la, lo_] of pts) {
    const a = s.lo(la, lo_), b = s.hi(la, lo_);
    if (a == null || b == null) continue;
    lo += a; hi += b; n++;
    const x = s.anom(la, lo_);
    if (x != null) { an += x; na++; }
    ag += s.agree?.(la, lo_) ?? 0;
  }
  if (!n) return null;
  lo /= n; hi /= n;
  const r5 = (x) => Math.max(5, Math.round(x / 5) * 5);
  const L = r5(lo), H = r5(hi);
  return { lo: L, mid: 100 - L - H, hi: H, rawLo: lo, rawHi: hi, anom: na ? an / na : null, agree: ag / n, method: s.method, skillUk: s.skillUk };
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
/* how sure: the skill these forecasts have really had (cross-validated, for the UK at this time of year) */
export function skillOf(c, k) {
  if (k === 'w') return { level: 0, word: 'Not measured', note: 'no record of past wind forecasts is open to check it against, so it is kept close to the normal chances' };
  if (!c || c.method !== 'calibrated' || c.skillUk == null) return { level: 0, word: 'Not measured yet', note: 'this run was made before the calibration: its chances are drawn back to normal by fixed weights' };
  const r = c.skillUk;
  const [level, word] = r <= 0.005 ? [1, 'Very low'] : r < 0.03 ? [2, 'Low'] : r < 0.08 ? [3, 'Modest'] : r < 0.15 ? [4, 'Fair'] : [5, 'Good'];
  const pct = Math.round(r * 100);
  return { level, word, note: pct > 0 ? `past forecasts like this one for this time of year beat simply expecting the normal by ${pct}%` : 'past forecasts like this one for this time of year were no better than expecting the normal, so its chances stay close to normal' };
}

const fmtAnom = (k, a) => (a == null ? '' : k === 'p' ? `${a > 0 ? '+' : a < 0 ? '−' : ''}${Math.abs(Math.round(a))}% rain` : k === 't' ? `${sign(a)} °C` : `${sign(a)} m/s`);
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/* the main message and what it means, in plain words */
function message(ch, whenWord, periodNoun, winter) {
  const ks = Object.keys(VARS).filter((k) => ch[k]);
  const L = ks.map((k) => ({ k, c: ch[k], ...lean(ch[k]), top: Math.max(ch[k].rawLo, ch[k].rawHi) / 20 }));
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
    return `${V.short}: no strong signal, so plan for typical ${whenWord} weather.`;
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
function LikelihoodRow({ k, c, span, phone, t }) {
  const V = VARS[k];
  const Icon = V.icon;
  const sk = skillOf(c, k);
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', margin: '0 0 6px 2px' }}>
        <Icon size={16} color="#2b2b2b" style={{ alignSelf: 'center' }} />
        <span style={{ fontSize: 15, fontWeight: 800, color: '#2b2b2b' }}>{V.name}</span>
        {c.anom != null && <span style={{ fontSize: 12.5, fontWeight: 700, color: '#4a4a4a' }}>expected {fmtAnom(k, c.anom)}</span>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', borderRadius: 6, overflow: 'hidden', border: '4px solid #fff', background: '#fff', gap: 4 }}>
        {boxesOf(k, c).map((b) => (
          <div key={b.key} style={{ display: 'grid', gridTemplateRows: '1fr auto', outline: b.most ? `3px solid ${b.col[1]}` : 'none', outlineOffset: -3, position: 'relative' }}>
            <div style={{ background: b.col[0], textAlign: 'center', padding: phone ? '9px 3px 8px' : '12px 6px 11px' }}>
              {b.most && <div style={{ fontSize: phone ? 8.5 : 10.5, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: b.col[1], marginBottom: 2 }}>Most likely</div>}
              <div style={{ fontSize: phone ? 25 : 36, fontWeight: 850, lineHeight: 1, color: b.col[1] }}>{b.p}%</div>
              <div style={{ fontSize: phone ? 9.5 : 12, fontWeight: 600, color: '#333', margin: '4px 0 3px', lineHeight: 1.2 }}>chance the {span} is</div>
              <div style={{ fontSize: phone ? (b.word.length > 8 ? 12.5 : 17) : (b.word.length > 8 ? 18 : 26), fontWeight: 850, lineHeight: 1.05, color: b.col[1], textTransform: 'uppercase', letterSpacing: '0.01em' }}>{b.word}</div>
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
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '6px 2px 0', fontSize: 12, color: '#3a3a3a', flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 800 }}>How sure:</span>
        <Dots level={sk.level} colour="#2b2b2b" off="rgba(0,0,0,0.15)" />
        <span style={{ fontWeight: 750 }}>{sk.word}</span>
        {!phone && <span style={{ color: '#555' }}>· {sk.note}</span>}
      </div>
    </div>
  );
}

/* the outlook on a canvas (the PNG, GIF and MP4 downloads) */
function drawOutlook(ctx, b, { ch, word, msg, light }) {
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
  for (const l of wrap(msg.title, b.w - 2 * pad)) { ctx.fillText(l, b.x + pad, y); y += fs * 1.3; }
  ctx.font = `600 ${fs * 0.72}px ${FONT}`; ctx.fillStyle = '#3a3a3a';
  for (const l of wrap(msg.sub, b.w - 2 * pad).slice(0, 3)) { ctx.fillText(l, b.x + pad, y + 2); y += fs * 0.95; }
  y += fs * 0.5;
  const rowH = (b.h - (y - b.y) - pad - fs * 4.6) / 3;
  for (const k of Object.keys(VARS)) {
    const c = ch[k];
    if (!c) continue;
    const V = VARS[k];
    ctx.fillStyle = ink; ctx.font = `800 ${fs * 0.8}px ${FONT}`;
    ctx.fillText(`${V.name}${c.anom != null ? `   (expected ${fmtAnom(k, c.anom)})` : ''}`, b.x + pad, y);
    const sk = skillOf(c, k);
    ctx.font = `700 ${fs * 0.6}px ${FONT}`; ctx.textAlign = 'right'; ctx.fillStyle = '#444';
    ctx.fillText(`How sure: ${sk.word}`, b.x + b.w - pad, y + 3);
    ctx.textAlign = 'left';
    const by = y + fs * 1.05, bh = rowH - fs * 1.3, bw = (b.w - 2 * pad - 8) / 3;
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
      ctx.font = `850 ${fs * (x.word.length > 8 ? 0.7 : 0.95)}px ${FONT}`; ctx.fillText(x.word.toUpperCase(), bx + bw / 2, by + top * 0.66);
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
  void light; void word;
}

/* "December 2026", "Dec–Feb 2026" or "Dec 2026–Feb 2027" */
export const spanLabel = (months) => (months.length === 1 ? `${ymName(months[0])} ${months[0].slice(0, 4)}`
  : months[0].slice(0, 4) === months[2].slice(0, 4) ? `${ymShort(months[0])}–${ymShort(months[2])} ${months[2].slice(0, 4)}`
    : `${ymShort(months[0])} ${months[0].slice(0, 4)}–${ymShort(months[2])} ${months[2].slice(0, 4)}`);
const sourcesLine = (sea) => `NMME ${sea.nmme?.init ? `${MONTHS[+sea.nmme.init.slice(4, 6) - 1]} ${sea.nmme.init.slice(0, 4)}` : ''} (${(sea.nmme?.models || []).map((m) => m.replace(/_/g, ' ')).join(', ')}) and NOAA CFSv2's ${sea.cfs?.runs || 0} runs of the past week, calibrated on CPC's real-time NMME forecasts since 2011; normal 1991–2020 (GHCN-CAMS, GPCP, NCEP/NCAR). NOAA, keyless.`;

const OUTLOOK_INFO = (sea) => [
  ['What this is', ['The chance that the month ahead, and the three months ahead, turn out cold, near average or mild; dry, near average or wet; calm, near average or windy, for the UK, a region or any place you pick on the maps.']],
  ['What the boxes mean', ['Cold, dry and calm are the lowest fifth of the 1991–2020 climate at that place; mild, wet and windy the highest fifth; near average the three fifths between. So the normal chance is 20%, 60% and 20%, and "2.0× the normal chance" means twice as likely as usual. The box with the highest chance is marked "Most likely".']],
  ['How sure we are', ['Each forecast here has been tested against what really happened: 15 years of the same models\' real forecasts (every month since August 2011), each year checked with a fit made without it. "How sure" says how much better than simply expecting a normal month such forecasts were, for the UK at this time of year: temperature usually has some skill (much of it from the climate warming since 1991–2020), rain and wind very little. Where there is little skill, the chances stay close to normal, as they should.']],
  ['Where it comes from', ['Every member of the North American Multi-Model Ensemble\'s newest run (NOAA CPC) and NOAA CFSv2\'s four runs a day from the past week. Three honest forecasts are then blended, in the mix that scored best when tested on 15 years of real forecasts: the models\' members drawn back towards normal; the warming observed since 1991–2020 on its own; and the models calibrated on their own record (each model family counted by how well it has done, a fitted share of their signal and the spread of their real errors). Temperature leans most on the warming trend, rain mostly on the members kept close to normal, because that is what has worked.',
    sea?.verification ? null : 'This run is not calibrated yet: the chances are drawn back towards normal by fixed weights.']],
  ['How to read it', ['A tilt, not a promise: even at 2× the normal chance, a cold month is still less likely than not. Pick a region above, or tap a place on the maps.']],
];

/* ── the 1-month or 3-month card ── */
export function OutlookView({ sea, t, phone, span, place: placeIn, setPlace, places }) {
  const [info, setInfo] = useState(false);
  const period = sea?.periods?.find((p) => p.key === span);
  const place = placeIn || REGIONS[0];
  const s = useMemo(() => samplersOf(sea, period), [sea, period]);
  const ch = useMemo(() => (s ? Object.fromEntries(Object.keys(VARS).map((k) => [k, chancesAt(s[k], place)])) : {}), [s, place]);
  if (!period) return <p style={{ fontSize: 13, color: t.ink2 }}>No forecast for this period yet.</p>;
  const months = period.months;
  const when = spanLabel(months);
  const whenWord = months.length === 1 ? ymName(months[0]) : `${ymName(months[0])} to ${ymName(months[2])}`;
  const word = span === 'month' ? 'month' : 'season';
  const winter = months.some((ym) => [12, 1, 2].includes(+ym.slice(4)));
  const msg = message(ch, whenWord, span === 'month' ? 'month' : 'three months', winter);
  // the downloads: the card; for three months, each month and then the three together
  const frames = span === 'season' ? [...(sea.months || []).map((p) => ({ p, label: `${ymName(p.months[0])} ${p.months[0].slice(0, 4)}`, word: 'month' })), { p: period, label: when, word: 'season' }] : [{ p: period, label: when, word: 'month' }];
  const getSpec = () => ({
    name: `${span === 'month' ? '1-month' : '3-month'}_outlook_${place.name.replace(/[^A-Za-z0-9]+/g, '_')}_${months[0]}`,
    W: 1080, H: 1350, light: t.light, count: frames.length, current: frames.length - 1, delay: () => 2600,
    title: `MWUK ${span === 'month' ? '1-month' : '3-month'} outlook: ${place.name === 'the UK' ? 'the UK' : place.name}`,
    label: (i) => `${frames[i].label}: likelihood of a cold or mild, dry or wet, calm or windy ${frames[i].word === 'month' ? 'month' : 'three months'}`,
    source: sourcesLine(sea), issued: issuedText(sea.updated),
    body: async (ctx, i, b) => {
      const f = frames[i];
      const ss = samplersOf(sea, f.p);
      const c = Object.fromEntries(Object.keys(VARS).map((k) => [k, ss[k] ? chancesAt(ss[k], place) : null]));
      const ww = f.p.months.length === 1 ? ymName(f.p.months[0]) : `${ymName(f.p.months[0])} to ${ymName(f.p.months[2])}`;
      drawOutlook(ctx, b, { ch: c, word: f.word, msg: message(c, ww, f.word === 'month' ? 'month' : 'three months', winter), light: t.light });
    },
  });
  return (
    <div>
      <ChartHead t={t} phone={phone} title={`${span === 'month' ? '1-month' : '3-month'} outlook: ${when}`} info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub={`How likely a cold or mild, dry or wet, calm or windy ${span === 'month' ? 'month' : 'three months'} is, against the normal chance (1991–2020).`}
        right={<LrDownload t={t} getSpec={getSpec} frames={frames.length > 1} />} />
      {info && <Explainer t={t} sections={OUTLOOK_INFO(sea)} onClose={() => setInfo(false)} />}
      <PlacePicker t={t} place={place} setPlace={setPlace} places={places} />
      <div style={{ background: '#D8D8D8', borderRadius: t.flat ? 10 : 16, padding: phone ? '14px 10px 4px' : '18px 20px 6px', color: '#2b2b2b' }}>
        <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#555' }}>{when} · {place.name === 'the UK' ? 'The whole UK' : place.name}</div>
        <div style={{ fontSize: phone ? 19 : 25, fontWeight: 850, lineHeight: 1.15, margin: '4px 0 4px', letterSpacing: '-0.01em' }}>{msg.title}</div>
        <div style={{ fontSize: phone ? 13 : 14.5, fontWeight: 600, color: '#3a3a3a', lineHeight: 1.45, marginBottom: 14 }}>{msg.sub}</div>
        {Object.keys(VARS).map((k) => ch[k] && <LikelihoodRow key={k} k={k} c={ch[k]} span={word} phone={phone} t={t} />)}
      </div>
      <div style={{ margin: '12px 0 0', padding: phone ? '10px 12px' : '12px 16px', borderRadius: t.flat ? 10 : 16, background: t.track }}>
        <div style={{ fontSize: 13.5, fontWeight: 800, color: t.ink, marginBottom: 4 }}>What it means</div>
        {msg.means.map((m) => <p key={m} style={{ margin: '3px 0', fontSize: 13, lineHeight: 1.5, color: t.ink3 }}>{m}</p>)}
      </div>
      {span === 'season' && (sea.months || []).length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 800, letterSpacing: '0.05em', textTransform: 'uppercase', color: t.ink2, margin: '4px 0 6px' }}>Month by month</div>
          <MonthStrip sea={sea} place={place} t={t} />
        </div>
      )}
      <p style={{ margin: '10px 0 0', fontSize: 11.5, lineHeight: 1.45, color: t.ink2 }}>Updated {issuedText(sea.updated)}. {sourcesLine(sea)}</p>
    </div>
  );
}

export function PlacePicker({ t, place, setPlace, places, hint = 'or tap any place on the chance maps' }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0 10px', flexWrap: 'wrap' }}>
      <MapPin size={15} color={t.ink2} />
      <select value={place.id} onChange={(e) => setPlace((places || REGIONS).find((r) => r.id === e.target.value) || REGIONS[0])} aria-label="Where"
        style={{ font: 'inherit', fontSize: 13, fontWeight: 700, padding: '6px 10px', borderRadius: t.flat ? 8 : 10, border: 'none', background: t.track, color: t.ink }}>
        {(places || REGIONS).map((r) => <option key={r.id} value={r.id}>{r.id === 'uk' ? 'The whole UK' : r.name}</option>)}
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
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
      {rows.map((r) => (
        <div key={r.ym} style={{ borderRadius: t.flat ? 10 : 14, padding: '8px 10px', background: t.track }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: t.ink, marginBottom: 4 }}>{ymName(r.ym)}</div>
          {Object.keys(VARS).map((k) => {
            const c = r[k];
            if (!c) return null;
            const l = lean(c), V = VARS[k];
            const w = l.side === 'hi' ? V.hi : l.side === 'lo' ? V.lo : 'Near avg';
            const col = l.side === 'hi' ? V.hiC[1] : l.side === 'lo' ? V.loC[1] : t.ink2;
            const p = l.side === 'hi' ? c.hi : l.side === 'lo' ? c.lo : c.mid;
            return (
              <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 6, fontSize: 12, fontWeight: 750, color: t.light ? col : t.ink, padding: '2px 0' }}>
                <span style={{ color: t.ink2, fontWeight: 600 }}>{V.short}</span><span>{w} {p}%</span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/* ── the chance maps ── */
const MAP_SPAN = { t: 3, p: 40, w: 1.5 };
function chanceLayer(sea, period, k, mode) {
  const ss = samplersOf(sea, period, 4);
  const S = ss?.[k];
  if (!S) return null;
  if (mode === 'lean') return { value: (la, lo) => { const a = S.lo(la, lo), b = S.hi(la, lo); return a == null || b == null ? null : (b - a) / 100; }, colour: (d) => PAL[k](d / 0.35), landOnly: k === 't' };
  return { value: S.anom, colour: (a) => PAL[k](a / MAP_SPAN[k]), landOnly: k === 't' };
}
function chanceKey(k, mode) {
  const V = VARS[k];
  if (mode === 'lean') return { from: -0.35, to: 0.35, labels: [[-0.35, `${V.lo} more likely`], [0, 'no lean'], [0.35, `${V.hi} more likely`]], colour: (d) => PAL[k](d / 0.35), title: `Which way ${V.name.toLowerCase()} leans` };
  const s = MAP_SPAN[k];
  const f = (x) => (k === 'p' ? `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x)}%` : `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x)} ${V.unit}`);
  return { from: -s, to: s, labels: [[-s, f(-s)], [-s / 2, f(-s / 2)], [0, 'normal'], [s / 2, f(s / 2)], [s, f(s)]], colour: (a) => PAL[k](a / s), title: `Expected ${V.name.toLowerCase()} against the 1991–2020 normal` };
}
const CHANCE_INFO = (k) => [
  ['What it is', [`The chance of a ${VARS[k].lo.toLowerCase()} or ${VARS[k].hi.toLowerCase()} month (or three months) at every place in the UK and Europe, from the same calibrated forecast as the outlook cards.`]],
  ['How to read it', ['"Which way it leans": the stronger the colour, the more one side is favoured over the other; pale means no strong signal. "Difference from normal": the forecast\'s best estimate of the month\'s average against 1991–2020.',
    'Step through the months, or the three months together. Tap any place to see its own chances; the outlook cards use the same place.',
    k === 't' ? 'Temperature is shown over land only: the observed record it is judged against is a land record.' : null]],
  ['Why it matters for the UK', ['Seasonal forecasts are more useful over big areas and long spans than for one town in one week: look at the broad pattern and how it changes month by month.']],
];

export function ChanceMapsView({ sea, t, phone, varKey, place, setPlace }) {
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState('lean');
  const [view, setView] = useState('uk');
  const [info, setInfo] = useState(false);
  const steps = useMemo(() => {
    const out = (sea?.months || []).map((p) => ({ p, label: `${ymName(p.months[0])} ${p.months[0].slice(0, 4)}`, short: ymShort(p.months[0]) }));
    const season = sea?.periods?.find((p) => p.key === 'season');
    if (season) out.push({ p: season, label: `${spanLabel(season.months)} together`, short: `${ymShort(season.months[0])}–${ymShort(season.months[2])}` });
    return out;
  }, [sea]);
  const st = steps[Math.min(step, steps.length - 1)];
  const layer = useMemo(() => (st ? chanceLayer(sea, st.p, varKey, mode) : null), [sea, st, varKey, mode]);
  const ss = useMemo(() => (st ? samplersOf(sea, st.p) : null), [sea, st]);
  if (!st || !layer) return <p style={{ fontSize: 13, color: t.ink2 }}>No map for this yet.</p>;
  const V = VARS[varKey];
  const K = chanceKey(varKey, mode);
  const picked = place?.id === 'pt' ? place : null;
  const c = picked && ss?.[varKey] ? chancesAt(ss[varKey], picked) : null;
  const getSpec = () => ({
    name: `${V.short}_chances_${mode}_${view}_${steps[0].p.months[0]}`, W: 1080, H: 1350, light: t.light, count: steps.length, current: Math.min(step, steps.length - 1), delay: () => 1800,
    title: `${V.name}: ${mode === 'lean' ? 'which way it leans' : 'difference from normal'}`, label: (i) => steps[i].label,
    source: sourcesLine(sea), issued: issuedText(sea.updated),
    body: async (ctx, i, b) => {
      await loadOutlines();
      const L = chanceLayer(sea, steps[i].p, varKey, mode);
      const mapH = b.h - 90;
      const mw = Math.min(b.w, mapH / 1.0);
      drawMap(ctx, b.x + (b.w - mw) / 2, b.y, mw, mapH, { view, light: t.light, layer: L, step: 2, place: picked });
      drawKey(ctx, b.x + b.w * 0.06, b.y + mapH + 38, b.w * 0.88, { ...K, light: t.light, h: 18 });
    },
  });
  return (
    <div>
      <ChartHead t={t} phone={phone} title={`${V.name}: chances on the map`} info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub={`Month by month and the three months together, from the calibrated forecast behind the outlook cards.`}
        right={<LrDownload t={t} getSpec={getSpec} />} />
      {info && <Explainer t={t} sections={CHANCE_INFO(varKey)} onClose={() => setInfo(false)} />}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        <Choice t={t} small={phone} label="When" value={Math.min(step, steps.length - 1)} onChange={setStep} items={steps.map((x, i) => [i, phone ? x.short : x.label])} />
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
        <Choice t={t} small label="Show" value={mode} onChange={setMode} items={[['lean', 'Which way it leans'], ['anom', 'Difference from normal']]} />
        <Choice t={t} small label="Area" value={view} onChange={setView} items={[['uk', 'UK'], ['eu', 'Europe']]} />
      </div>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: phone ? '1fr' : 'minmax(0, 1.25fr) minmax(250px, 1fr)', alignItems: 'start' }}>
        <div>
          <MapCanvas view={view} light={t.light} layer={layer} place={picked} aspect={1.0} maxW={560}
            onPick={(p) => setPlace({ id: 'pt', lat: p.lat, lon: p.lon, name: `${p.lat.toFixed(1)}°N ${Math.abs(p.lon).toFixed(1)}°${p.lon < 0 ? 'W' : 'E'}` })}
            label={`${V.name} map, ${st.label}: tap a place to see its chances`} />
          <HtmlKey t={t} {...K} />
        </div>
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 800, color: t.ink, marginBottom: 4 }}>{c ? `${picked.name}, ${st.label}` : 'Tap the map for any place'}</div>
          {c ? (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
              {boxesOf(varKey, c).map((b) => (
                <div key={b.key} style={{ background: b.col[0], borderRadius: 8, textAlign: 'center', padding: '8px 4px', outline: b.most ? `2px solid ${b.col[1]}` : 'none', outlineOffset: -2 }}>
                  <div style={{ fontSize: 20, fontWeight: 850, color: b.col[1] }}>{b.p}%</div>
                  <div style={{ fontSize: 11, fontWeight: 800, color: b.col[1], textTransform: 'uppercase' }}>{b.word}</div>
                  <div style={{ fontSize: 11, fontWeight: 650, color: '#333' }}>{b.r.toFixed(1)}× normal</div>
                </div>
              ))}
            </div>
          ) : <p style={{ fontSize: 12.5, color: t.ink2, lineHeight: 1.5, margin: 0 }}>Its chances appear here, and the 1-month and 3-month outlooks switch to it.</p>}
          {c?.anom != null && <p style={{ margin: '6px 0 0', fontSize: 12.5, fontWeight: 650, color: t.ink3 }}>Expected: {fmtAnom(varKey, c.anom)} against 1991–2020.</p>}
          {c && <p style={{ margin: '4px 0 0', fontSize: 12, color: t.ink2 }}>How sure (the UK at this time of year): {skillOf(c, varKey).word}.</p>}
        </div>
      </div>
      <p style={{ margin: '10px 0 0', fontSize: 11.5, lineHeight: 1.45, color: t.ink2 }}>{sourcesLine(sea)}</p>
    </div>
  );
}

/* ── how accurate: the calibration's leave-one-year-out check ── */
const PERIOD_NAMES = { month: 'The month ahead', m2: 'The second month', m3: 'The third month', season: 'The three months ahead' };
export function SkillView({ sea, t, phone }) {
  const [info, setInfo] = useState(false);
  const V = sea?.verification;
  if (!V) return <p style={{ fontSize: 13, color: t.ink2 }}>The accuracy check appears here once the calibration has been fitted.</p>;
  const rows = [];
  for (const k of ['t', 'p']) for (const per of ['month', 'season']) {
    const r = V.vars[`${k}_${per}`];
    if (r) rows.push({ k, per, r });
  }
  const pct = (x) => { if (x == null) return '–'; const r = Math.round(x * 100); return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)}%`; };
  const col = (x) => (x == null ? t.ink2 : x > 0.005 ? '#2E9E6A' : x < -0.005 ? '#D6465A' : t.ink2);
  const yrs = rows[0]?.r?.years;
  const draw = (ctx, b) => {
    const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    const fs = b.w / 34;
    ctx.save();
    ctx.fillStyle = t.light ? '#0B1A31' : '#F2F6FB'; ctx.textBaseline = 'top';
    const cx = [b.x, b.x + b.w * 0.46, b.x + b.w * 0.64, b.x + b.w * 0.82];
    ctx.font = `800 ${fs * 0.8}px ${FONT}`;
    ['', 'Before', 'After', 'Trend alone'].forEach((h, i) => ctx.fillText(h, cx[i], b.y));
    let y = b.y + fs * 1.6;
    for (const { k, per, r } of rows) {
      ctx.font = `750 ${fs * 0.78}px ${FONT}`; ctx.fillStyle = t.light ? '#0B1A31' : '#F2F6FB';
      ctx.fillText(`${VARS[k].short}, ${per === 'month' ? 'month ahead' : 'three months'}`, cx[0], y);
      [r.before?.uk?.rpss, r.after?.uk?.rpss, r.trend_only?.uk?.rpss].forEach((v, i) => { ctx.fillStyle = col(v); ctx.font = `850 ${fs}px ${FONT}`; ctx.fillText(pct(v), cx[i + 1], y - 2); });
      y += fs * 1.8;
    }
    ctx.font = `550 ${fs * 0.62}px ${FONT}`; ctx.fillStyle = t.light ? '#3D4C63' : '#C3CEDD';
    const notes = ['How much better than simply expecting the normal chances (20%, 60%, 20%) the forecasts were, for the UK (ranked probability skill score). 0% = no better; negative = worse.',
      `Tested on every real-time NMME forecast from ${yrs?.[0]} to ${yrs?.[1]}, each year left out of the fit it was tested on.`];
    for (const n of notes) { ctx.fillText(n.slice(0, 95), b.x, y); if (n.length > 95) { y += fs * 0.8; ctx.fillText(n.slice(95, 190), b.x, y); } y += fs * 1.1; }
    ctx.restore();
  };
  const getSpec = () => ({ name: 'Long_range_accuracy', W: 1600, H: 1000, light: t.light, count: 1, title: 'How accurate are the MWUK long-range outlooks?', label: () => 'The UK, before and after the calibration', source: V.source, issued: issuedText(V.made), body: (ctx, i, b) => draw(ctx, b) });
  return (
    <div>
      <ChartHead t={t} phone={phone} title="How accurate are these outlooks?" info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub="Every forecast method here has been tested on what really happened. This is the record, for the UK and for Europe."
        right={<LrDownload t={t} getSpec={getSpec} frames={false} />} />
      {info && <Explainer t={t} onClose={() => setInfo(false)} sections={[
        ['What the numbers are', ['The ranked probability skill score: how much better the chances were than simply saying "20% cold, 60% near average, 20% mild" every time. +10% means a real, useful edge; 0% no better than the normal chances; below 0, worse (an over-confident forecast is punished).']],
        ['Before and after', ['"Before" is the way MWUK Long Range worked until December 2026 (the models\' members with fixed confidence weights). "After" is the forecast now used: a blend of that, the warming trend alone and the models calibrated on their record, in the mix that tested best. "Trend alone" is a forecast with no models at all, only the warming since 1991–2020: it shows how much of the skill comes from the climate changing rather than from the models.']],
        ['How it was tested', [`On CPC's archive of every real-time NMME forecast (${yrs?.[0]}–${yrs?.[1]}), never re-run with hindsight. Each year was forecast with a fit made from the other years only (leave-one-year-out), so the scores are what a forecaster would have had, not a fit to the answers.`]],
        ['Honestly', ['UK seasonal forecasting is hard: the UK sits at the end of the Atlantic storm track, where the weather is mostly chaos. Temperature has some skill (largely from the warming climate and the sea temperatures), rain and wind very little. That is why most of these chances stay close to normal, and why a forecast that leans strongly is worth noticing.']],
      ]} />}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: t.ink }}>
          <thead>
            <tr style={{ textAlign: 'left', color: t.ink2, fontSize: 12 }}>
              <th style={{ padding: '6px 4px' }}>Forecast</th><th>Area</th><th>Before</th><th>After</th><th>Trend alone</th>{!phone && <th>Winter (UK)</th>}
            </tr>
          </thead>
          <tbody>
            {rows.flatMap(({ k, per, r }) => ['uk', 'europe'].map((a) => (
              <tr key={`${k}${per}${a}`} style={{ borderTop: `1px solid ${t.line}` }}>
                {a === 'uk' ? <td rowSpan={2} style={{ padding: '7px 4px', fontWeight: 750 }}>{VARS[k].short}, {PERIOD_NAMES[per].toLowerCase()}</td> : null}
                <td style={{ color: t.ink2 }}>{a === 'uk' ? 'UK' : 'Europe'}</td>
                <td style={{ fontWeight: 800, color: col(r.before?.[a]?.rpss) }}>{pct(r.before?.[a]?.rpss)}</td>
                <td style={{ fontWeight: 850, color: col(r.after?.[a]?.rpss) }}>{pct(r.after?.[a]?.rpss)}</td>
                <td style={{ fontWeight: 700, color: col(r.trend_only?.[a]?.rpss) }}>{pct(r.trend_only?.[a]?.rpss)}</td>
                {!phone && <td style={{ color: col(a === 'uk' ? r.after?.uk_winter?.rpss : null) }}>{a === 'uk' ? `${pct(r.before?.uk_winter?.rpss)} → ${pct(r.after?.uk_winter?.rpss)}` : ''}</td>}
              </tr>
            )))}
          </tbody>
        </table>
      </div>
      <p style={{ margin: '10px 0 0', fontSize: 12.5, lineHeight: 1.5, color: t.ink3 }}>
        Skill score against the normal chances (higher is better; 0% is no better than climate). Tested on {rows[0]?.r?.cases} real forecasts per line, {yrs?.[0]}–{yrs?.[1]}, each year left out of its own fit. Wind is not in the open record and is not scored.
      </p>
      <p style={{ margin: '6px 0 0', fontSize: 11.5, color: t.ink2 }}>{V.source}</p>
    </div>
  );
}

export function SeasonalLoading({ t }) {
  return <div style={{ ...t.glass, borderRadius: 22, padding: 14, display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: t.ink2 }}><Loader2 className="animate-spin" size={16} />MWUK Long Range is being made…</div>;
}

export default OutlookView;
void MON3;
