/* The picture at the end of MyWeather Wrapped: a place's 2026 on one card, 1080 x 1920, to share or keep. Nothing to read above y 176, below
   y 1440 or right of x 900 under y 760, where the apps that show such pictures have their own buttons; the days of the year fill the foot. */
import { loadImage } from '@/lib/canvasGraphic';
import { cardOf, character, unitsFor } from '@/lib/yearWords';
import { said } from '@/lib/i18n/translator';
import { LOOK, dayLines, rings } from './shape';

const W = 1080, H = 1920, L = 72, R = 900, FONT = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI Variable Display', 'Segoe UI', Roboto, Arial, sans-serif";

export async function drawCard(d, U = unitsFor()) {
  const c = document.createElement('canvas'), logo = await loadImage('/icons/logo-320.webp'), t = said;
  /* the site's own letters, if they come within a few seconds */
  await Promise.race([Promise.all([620, 800, 900].map((w) => document.fonts.load(`${w} 40px Inter`))).catch(() => {}), new Promise((ok) => { setTimeout(ok, 4000); })]);
  c.width = W; c.height = H;
  const x = c.getContext('2d'), look = LOOK.end;
  const fit = (s, weight, size, most) => { let z = size; do { x.font = `${weight} ${z}px ${FONT}`; z -= 2; } while (z > 18 && x.measureText(s).width > most); return z + 2; };
  const track = (px) => { if ('letterSpacing' in x) x.letterSpacing = `${px}px`; };
  x.fillStyle = look.bg; x.fillRect(0, 0, W, H);
  /* the rings, low on the right, behind the year's days */
  x.save(); x.translate(1010, 330); x.rotate(0.5); x.scale(1.36, 1.36);
  rings(look.seed, look.rings.length).forEach((p, k) => { x.fillStyle = look.rings[k]; x.fill(new Path2D(p)); });
  x.restore();
  const shade = x.createLinearGradient(0, 0, W, 0); shade.addColorStop(0, 'rgba(20,16,51,.94)'); shade.addColorStop(0.5, 'rgba(20,16,51,.62)'); shade.addColorStop(1, 'rgba(20,16,51,0)');
  x.fillStyle = shade; x.fillRect(0, 0, W, 1000);
  const fade = x.createLinearGradient(0, 560, 0, 860); fade.addColorStop(0, 'rgba(20,16,51,0)'); fade.addColorStop(1, 'rgba(20,16,51,1)');
  x.fillStyle = fade; x.fillRect(0, 560, W, H - 560);

  /* the year's days, right across the foot */
  const lines = dayLines(d.daily), x0 = 0, dw = W / d.daily.length, y0 = 1478, h = 400;
  for (const l of lines) { x.fillStyle = l.colour; x.fillRect(x0 + l.x * dw, y0 + l.top * h, dw * 0.8, Math.max(3, (l.foot - l.top) * h)); }

  x.textBaseline = 'alphabetic'; x.fillStyle = '#fff';
  if (logo) { x.save(); x.beginPath(); x.arc(L + 42, 176 + 42, 42, 0, 7); x.clip(); x.drawImage(logo, L, 176, 84, 84); x.restore(); }
  x.font = `800 32px ${FONT}`; x.fillText('MyWeather Wrapped', L + 104, 212);
  x.font = `600 27px ${FONT}`; x.fillStyle = 'rgba(255,255,255,.82)'; x.fillText('myweatheruk.com', L + 104, 248);

  x.fillStyle = '#fff'; track(-3);
  const title = t('My 2026 in weather'); fit(title, 800, 50, 760); x.fillText(title, L, 362);
  const size = fit(d.name, 900, 132, 830); x.fillText(d.name, L - 4, 362 + 30 + size * 0.8);
  let y = 362 + 30 + size * 0.8 + 62;
  track(0);
  x.fillStyle = 'rgba(255,255,255,.92)';
  const say = t(d.temp.off >= 0 ? `${U.degOne(d.temp.mean)} on average, ${U.off(d.temp.off)} warmer than normal` : `${U.degOne(d.temp.mean)} on average, ${U.off(d.temp.off)} colder than normal`);
  fit(say, 650, 36, 760); x.fillText(say, L, y);
  const who = character(d);
  if (who) {
    const name = t(who.name);
    x.font = `850 38px ${FONT}`;
    const w = Math.min(760, x.measureText(name).width + 56);
    y += 40; x.fillStyle = '#ffd23e'; x.beginPath(); x.roundRect(L, y, w, 70, 35); x.fill();
    x.fillStyle = '#2b0f00'; fit(name, 850, 38, w - 50); x.fillText(name, L + 28, y + 48);
    y += 70;
  }

  /* the figures, two to a row */
  const cells = cardOf(d, U).slice(0, 6), top = Math.max(y + 92, 812), rowH = (1424 - top) / 3, cw = (R - L) / 2;
  cells.forEach(([label, value, when], k) => {
    const cx = L + (k % 2) * cw, cy = top + Math.floor(k / 2) * rowH;
    x.fillStyle = 'rgba(255,255,255,.78)'; const words = t(label); fit(words, 620, 29, cw - 24); x.fillText(words, cx, cy);
    x.fillStyle = '#fff'; track(-3); fit(value, 880, 92, cw - 44); x.fillText(value, cx - 3, cy + 88); track(0);
    if (when) { const say2 = t(when); x.fillStyle = 'rgba(255,255,255,.78)'; fit(say2, 620, 29, cw - 24); x.fillText(say2, cx, cy + 128); }
  });
  return new Promise((ok, no) => { c.toBlob((b) => (b ? ok(b) : no(new Error('no picture'))), 'image/jpeg', 0.93); });
}
