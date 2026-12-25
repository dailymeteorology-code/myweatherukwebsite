/* TCM V3's maps as pictures (25 December 2026): a day's risk areas over the counties, as the report prints them and as "Save the risk map"
   keeps them. They are painted by the page's own painter from the run's own values, so a picture always shows what the map shows. */
import { FONT, loadImage } from '@/lib/canvasGraphic';
import { boxAt, mercX, mercY, paint, ready } from '@/lib/outlookPaint';
import { V3_LOOK } from '@/lib/stormLooks';
import { paintStrikes, projectorTransform, strikeWords, ukDay } from '@/lib/stormStrikes';
import { dayLong } from '@/components/frost/frostModel';
import { loadEurope, ringOf } from '@/components/studio/europeGeo';
import { CITY_DB } from '@/components/tcm/cityDB';
import { UK_IRELAND_COUNTIES } from '@/components/tcm/ukIrelandMask';
import { HAZARD_WORD, keyOfV3, levelOfScore } from '@/components/tcm/v3View';

const INKS = {
  light: { sea: '#dde6ee', land: '#ffffff', far: '#eef2f6', line: 'rgba(11,26,49,0.42)', ink: '#0b1a31', soft: '#48566d', ground: '#ffffff' },
  dark: { sea: '#0d1a2e', land: '#22314a', far: '#182539', line: 'rgba(222,232,246,0.4)', ink: '#ffffff', soft: '#b6c2d5', ground: '#08101f' },
};
const at24 = (ms, opts) => new Date(ms).toLocaleString('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', ...opts });
/** "15:00 on Friday 25 December": a picture is looked at on other days too, so never "today". */
export const whenOf = (ms) => `${at24(ms, { hour: '2-digit', minute: '2-digit' })} on ${dayLong(ukDay(ms))}`;

/** Draws a day's risk areas on a canvas: `at` places it (outlookPaint boxAt), `around` holds the countries round about (loadEurope). */
export function drawV3Map(ctx, { v3, day, hazard, at, w, h, dark = false, around = null, line = 0.6 }) {
  const c = INKS[dark ? 'dark' : 'light'], X = (x) => (x - at.x0) * at.scale, Y = (y) => (y - at.y0) * at.scale, home = new Path2D(), far = new Path2D();
  const ring = (path, points) => { points.forEach(([x, y], i) => (i ? path.lineTo(X(x), Y(y)) : path.moveTo(X(x), Y(y)))); path.closePath(); };
  for (const { geometry: g } of UK_IRELAND_COUNTIES.features) for (const poly of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) for (const r of poly) ring(home, r.map(([lon, lat]) => [mercX(lon), mercY(lat)]));
  /* their lines come as longitude and the web map's own degrees */
  if (around) for (const k of around.countries) if (k.name !== 'United Kingdom' && k.name !== 'Ireland') for (const p of k.polys) for (const r of p.rings) ring(far, ringOf(around, r).map(([lon, m]) => [lon / 360 + 0.5, 0.5 - m / 360]));
  ctx.fillStyle = c.sea; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = c.far; ctx.fill(far, 'evenodd');
  ctx.fillStyle = c.land; ctx.fill(home, 'evenodd');
  ctx.drawImage(paint(ready(v3.field(day, hazard), v3.grid, V3_LOOK, { style: 'outlook' }), at, w, h), 0, 0);
  ctx.strokeStyle = c.line; ctx.lineWidth = line; ctx.stroke(far); ctx.stroke(home);
}

const W = 1080, H = 1920, KEY = 156, EDGE = 56, BOX = [[49.6, -11.2], [61.1, 3.3]];
const TOWNS = ['London', 'Birmingham', 'Manchester', 'Newcastle upon Tyne', 'Plymouth', 'Norwich', 'Cardiff', 'Edinburgh', 'Glasgow', 'Aberdeen', 'Inverness', 'Belfast', 'Dublin', 'Cork', 'Galway'];

/** Saves a day's risk map as an upright picture, with the lightning strikes (lib/stormStrikes) where they are given. */
export async function saveV3Picture({ v3, day, hazard, dark = false, strikes = null }) {
  const [around, logo] = await Promise.all([loadEurope().catch(() => null), loadImage('/logo.png'), document.fonts?.ready]);
  const c = INKS[dark ? 'dark' : 'light'], { at, h } = boxAt(BOX, W), top = H - KEY - h, cv = document.createElement('canvas'), ctx = cv.getContext('2d');
  cv.width = W; cv.height = H;
  ctx.fillStyle = c.ground; ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.translate(0, top); ctx.beginPath(); ctx.rect(0, 0, W, h); ctx.clip();
  drawV3Map(ctx, { v3, day, hazard, at, w: W, h, dark, around, line: 1.1 });
  const place = (lat, lon) => [(mercX(lon) - at.x0) * at.scale, (mercY(lat) - at.y0) * at.scale];
  if (strikes) paintStrikes(ctx, strikes, projectorTransform(place), { W, H: h, k: 1.7 });
  ctx.font = `600 23px ${FONT}`; ctx.lineJoin = 'round'; ctx.lineWidth = 6; ctx.strokeStyle = c.land;
  for (const t of CITY_DB.filter((x) => TOWNS.includes(x.name))) {
    const [x, y] = place(t.lat, t.lon), word = t.name.replace(' upon Tyne', ''), left = word === 'Glasgow' || x + 14 + ctx.measureText(word).width > W - 16;
    ctx.fillStyle = c.ink; ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 7); ctx.fill();
    ctx.textAlign = left ? 'right' : 'left';
    ctx.strokeText(word, x + (left ? -12 : 12), y + 8); ctx.fillText(word, x + (left ? -12 : 12), y + 8);
  }
  ctx.restore();

  const say = (text, y, size, weight, colour) => { ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = colour; ctx.fillText(text, EDGE, y); };
  const level = levelOfScore(v3.scoreOf(day, hazard)), word = HAZARD_WORD[hazard];
  ctx.textAlign = 'left';
  say(`${word[0].toUpperCase()}${word.slice(1)} risk`, 92, 62, 750, c.ink);
  say(dayLong(v3.days[day].date), 146, 37, 600, c.ink);
  say(`${level ? `Highest level: ${level.word}` : 'No risk on the map'}. TCM V3, run of ${whenOf(v3.runStartMs)}`, 193, 24.5, 500, c.soft);
  if (strikes && !strikes.future && !strikes.error) {
    const n = strikeWords(strikes, 'map').count, t = (ms) => at24(ms, { hour: '2-digit', minute: '2-digit' });
    say(`Lightning: ${n}${strikes.day ? (strikes.day === ukDay() ? ` up to ${t(Date.now())}` : ' on this day') : `, ${t(strikes.from)} to ${t(Math.min(strikes.to, Date.now()))}`}`, 228, 24.5, 500, c.soft);
  }
  if (logo) ctx.drawImage(logo, W - EDGE - 146, 44, 146, 146 * (logo.height / logo.width));

  const step = (W - 2 * EDGE) / keyOfV3.length, y0 = H - KEY + 30;
  keyOfV3.forEach((k, i) => {
    ctx.fillStyle = k.css; ctx.fillRect(EDGE + i * step, y0, step, 16);
    ctx.font = `600 24.5px ${FONT}`; ctx.fillStyle = c.ink; ctx.fillText(k.label, EDGE + i * step, y0 + 48);
  });
  ctx.font = `500 22px ${FONT}`; ctx.fillStyle = c.soft; ctx.fillText('myweatheruk.com', EDGE, y0 + 92);

  const blob = await new Promise((done) => { cv.toBlob(done, 'image/png'); }), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `myweatheruk-${hazard}-risk-${v3.days[day].date}.png`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
}
