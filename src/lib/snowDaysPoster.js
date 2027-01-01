/* Snow Watch over chosen days as a picture to download, 4 to 5 for a post (1 Jan 2027): everything the page has for the day chosen, drawn by the page's own
   functions. The large map of how much, the regions with their hours, the map of the chance, each model by itself and the likeliest towns. */
import { drawFine, fit, PLACES, scaleOf } from './snowFine.js';
import { box, text, updatedText } from './snowWatch.js';
import { PARTS, PINK, SPLIT, amount, bytesOf, chanceColour, drawMini, inkOn, longDay, weekday } from './snowDays.js';

export const DAYS_POSTER = { W: 2160, H: 2700 };
const INK = '#0B1A31', SUB = '#4A5A72', P = 60, GAP = 26;
function sheet(ctx, x, y, w, h, title, sub) {
  ctx.save(); ctx.shadowColor = 'rgba(16,42,84,0.12)'; ctx.shadowBlur = 36; ctx.shadowOffsetY = 8; ctx.fillStyle = '#FFFFFF'; box(ctx, x, y, w, h, 30); ctx.fill(); ctx.restore();
  if (title) text(ctx, title, x + 30, y + 58, { size: 42, weight: 850, colour: INK, width: w - 60 });
  if (sub) text(ctx, sub, x + 30, y + 98, { size: 27, weight: 600, colour: SUB, width: w - 60 });
}
function map(ctx, { x, y, w, h, a, id, ground, size, names, title, sub, key }) {
  ctx.save(); box(ctx, x, y, w, h, 30); ctx.clip(); ctx.translate(x, y);
  const v = fit(w, h, PLACES.all), tall = key.h;
  drawFine(ctx, { W: w, H: h, view: v, a, id, ground, q: 1, size, values: true, names, keep: [[0, 0, key.w + 40, tall + 30]] });
  ctx.restore();
  const s = scaleOf(id, true), x0 = x + 20, y0 = y + 20, cw = (key.w - 44) / s.at.length, z = key.z;
  ctx.fillStyle = 'rgba(255,255,255,0.93)'; box(ctx, x0, y0, key.w, tall, 20); ctx.fill();
  text(ctx, title, x0 + 22, y0 + 46 * z, { size: 40 * z, weight: 850, colour: INK, width: key.w - 44 });
  text(ctx, sub, x0 + 22, y0 + 82 * z, { size: 25 * z, weight: 600, colour: SUB, width: key.w - 44 });
  s.at.forEach((n, k) => { ctx.fillStyle = s.colours[k]; ctx.fillRect(x0 + 22 + k * cw, y0 + 100 * z, cw - 3, 22 * z); text(ctx, `${n < 1 ? '<1' : n}${k === s.at.length - 1 ? '+' : ''}`, x0 + 22 + k * cw, y0 + 150 * z, { size: 26 * z, weight: 750, colour: INK, width: cw - 2 }); });
}

export function drawDaysPoster(ctx, { watch, fine, day, rows, ground, logo, much, chance, simple = false }) {
  const { W, H } = DAYS_POSTER, d = fine.days.indexOf(day), date = day.date;
  ctx.fillStyle = '#EAF0F7'; ctx.fillRect(0, 0, W, H);
  let right = W - P;
  if (logo) { const lh = 150, lw = (logo.width / logo.height) * lh; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(logo, W - P - lw, 40, lw, lh); right = W - P - lw - 40; }
  text(ctx, `Snow risk for ${weekday(date)}`, P, 128, { size: 104, weight: 850, colour: INK, width: right - P });
  text(ctx, `${longDay(date)}, from ${day.forecasts} forecasts`, P, 188, { size: 42, weight: 650, colour: SUB, width: right - P });

  const top = 226, h1 = 1400, w1 = 1140, x2 = P + w1 + GAP, w2 = W - P - x2, y2 = top + h1 + GAP, h2 = H - 84 - y2;
  map(ctx, { x: P, y: top, w: w1, h: h1, a: much, id: `d${d}_snow`, ground, size: 2.3, names: 250000, title: 'How much snow', sub: 'The likeliest amount lying on the ground, cm', key: { w: 620, h: 168, z: 1 } });

  /* the regions, from north to south */
  sheet(ctx, x2, top, w2, h1, 'Region by region', simple ? 'Chance of 1 cm of snow or more, %' : 'Right: chance of 1 cm or more. Cells: chance that snow falls, %');
  const x = x2 + 30, w = w2 - 60, y0 = top + 176, each = (h1 - 196) / rows.length, cw = w / 8;
  if (simple) SPLIT.reduce((at, s) => { ctx.fillStyle = s.light; box(ctx, at, top + 122, 24, 24, 6); ctx.fill(); return at + 34 + text(ctx, s.name, at + 34, top + 143, { size: 25, weight: 700, colour: INK }) + 26; }, x);
  else PARTS.forEach((p, i) => text(ctx, p.slice(0, 2), x + i * cw, top + 150, { size: 25, weight: 750, colour: SUB }));
  rows.forEach((r, i) => {
    const y = y0 + i * each;
    if (i) { ctx.fillStyle = '#DCE4EE'; ctx.fillRect(x, y - 10, w, 2); }
    text(ctx, `${r.chance}%`, x + w, y + 36, { size: 42, weight: 850, colour: INK, align: 'right' });
    text(ctx, r.name, x, y + 34, { size: 32, weight: 800, colour: INK, width: w - 120 });
    if (simple) { let at = x; [r.most, r.parts, r.little].forEach((n, k) => { const ww = (w * n) / 100; ctx.fillStyle = SPLIT[k].light; if (n) ctx.fillRect(at, y + 50, Math.max(0, ww - 3), 28); at += ww; }); } else r.when.forEach((p, k) => {
      const c = chanceColour(p, true); ctx.fillStyle = c || '#E9EEF5'; box(ctx, x + k * cw, y + 50, cw - 5, 34, 7); ctx.fill();
      if (p >= 10) text(ctx, String(p), x + k * cw + (cw - 5) / 2, y + 76, { size: 25, weight: 800, colour: c ? inkOn(c) : SUB, align: 'center' });
    });
  });

  /* the chance, and beside it the models and the towns */
  const w3 = 660, x4 = P + w3 + GAP, w4 = W - P - x4, hm = simple ? 0 : 420;
  map(ctx, { x: P, y: y2, w: w3, h: h2, a: chance, id: `d${d}_snow_1`, ground, size: 1.75, names: 400000, title: 'How likely', sub: 'Chance of 1 cm of snow or more, %', key: { w: 430, h: 130, z: 0.78 } });
  if (!simple) {
    sheet(ctx, x4, y2, w4, hm, 'Each model by itself', null);
    const n = day.models.length, gap = 14, mw = Math.min(200, Math.floor((w4 - 60 - gap * (n - 1)) / n)), mh = 275;
    day.models.forEach((m, i) => {
      const mx = x4 + 30 + i * (mw + gap);
      ctx.save(); box(ctx, mx, y2 + 80, mw, mh, 14); ctx.clip(); ctx.translate(mx, y2 + 80);
      drawMini(ctx, { W: mw, H: mh, bytes: bytesOf(m.p), small: fine.small, ground, light: true, k: 1.4 });
      ctx.restore();
      text(ctx, m.name.replace(/^(Met Office|DWD|NOAA|NCEP) (?=[A-Z])/, '').replace('AIFS ENS', 'AIFS'), mx, y2 + 394, { size: 24, weight: 800, colour: INK, width: mw });
    });
  }
  const yt = y2 + (hm ? hm + GAP : 0), ht = h2 - (hm ? hm + GAP : 0), per = Math.floor((ht - 120) / 56);
  const towns = watch.places.map((p) => ({ name: p.name, v: fine.towns[p.name]?.days[d] })).filter((p) => p.v?.p1 != null).sort((a, b) => b.v.p1 - a.v.p1 || b.v.most - a.v.most).slice(0, 2 * per), col = (w4 - 60 - 44) / 2;
  sheet(ctx, x4, yt, w4, ht, 'Town by town', 'Chance of 1 cm of snow or more, and the amount it could reach');
  towns.forEach((p, i) => {
    const tx = x4 + 30 + Math.floor(i / per) * (col + 44), ty = yt + 128 + (i % per) * 56, bar = col - 190 - 90 - 150;
    text(ctx, p.name, tx, ty + 30, { size: 29, weight: 800, colour: INK, width: 182 });
    ctx.fillStyle = '#E9EEF5'; box(ctx, tx + 190, ty + 9, bar, 22, 8); ctx.fill();
    if (p.v.p1 >= 1) { ctx.fillStyle = PINK; box(ctx, tx + 190, ty + 9, Math.max(8, (bar * p.v.p1) / 100), 22, 8); ctx.fill(); }
    text(ctx, `${Math.round(p.v.p1)}%`, tx + 190 + bar + 84, ty + 31, { size: 30, weight: 850, colour: INK, align: 'right' });
    if (p.v.most >= 0.1) text(ctx, amount(p.v.most), tx + col, ty + 30, { size: 25, weight: 650, colour: SUB, align: 'right', width: 140 });
  });
  text(ctx, `Updated ${updatedText(fine.updated)}. Snow lying on the ground, new on that day and at its deepest. Contains data from the Met Office, ECMWF, DWD, NOAA, Météo-France and Environment Canada.`, P, H - 32, { size: 25, weight: 550, colour: SUB, width: W - 2 * P - 420 });
  text(ctx, 'myweatheruk.com', W - P, H - 30, { size: 42, weight: 850, colour: '#0A5FC2', align: 'right' });
}
