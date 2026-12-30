/* Snow Watch: the two detailed maps as a picture to download, as they are framed on the page (30 Dec 2026). */
import { drawFine, scaleOf } from './snowFine.js';
import { box, text, updatedText } from './snowWatch.js';

export const FINE_POSTER = { W: 2160, H: 2700 };
export function drawFinePoster(ctx, { watch, fine, maps, ground, view, pin, logo, light = true }) {
  const { W, H } = FINE_POSTER, P = 60, ink = light ? '#0B1A31' : '#F3F7FC', sub = light ? '#4A5A72' : '#A9B8CC';
  ctx.fillStyle = light ? '#F3F7FB' : '#0A1220'; ctx.fillRect(0, 0, W, H);
  let right = W - P;
  if (logo) { const lh = 150, lw = (logo.width / logo.height) * lh; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(logo, W - P - lw, 40, lw, lh); right = W - P - lw - 40; }
  text(ctx, watch.event.name, P, 128, { size: 104, weight: 850, colour: ink, width: right - P });
  text(ctx, `Snow and gusts, ${watch.event.days}`, P, 188, { size: 42, weight: 650, colour: sub, width: right - P });
  const top = 226, foot = 84, gap = 26, each = (H - top - foot - gap) / 2;
  maps.forEach((m, i) => {
    const y = top + i * (each + gap), w = W - 2 * P;
    ctx.save();
    box(ctx, P, y, w, each, 30); ctx.clip(); ctx.translate(P, y);
    /* as much as the page shows, over a wider sheet */
    const mpx = Math.max((view.W * view.m) / w, (view.H * view.m) / each);
    drawFine(ctx, { W: w, H: each, view: { x: view.x, y: view.y, m: mpx }, a: m.a, id: m.id, ground, light, q: 1, size: 2.5, watch, pin, values: true, names: names(mpx) });
    ctx.restore();
    /* its name and its key, on the sea in the top left */
    const s = scaleOf(m.id, light), bw = 760, bh = 196, x0 = P + 24, y0 = y + 24;
    ctx.fillStyle = light ? 'rgba(255,255,255,0.93)' : 'rgba(12,20,34,0.92)'; box(ctx, x0, y0, bw, bh, 22); ctx.fill();
    text(ctx, m.title, x0 + 26, y0 + 56, { size: 46, weight: 850, colour: ink, width: bw - 52 });
    text(ctx, m.sub, x0 + 26, y0 + 96, { size: 27, weight: 600, colour: sub, width: bw - 52 });
    const cw = (bw - 52) / s.at.length;
    s.at.forEach((v, k) => {
      ctx.fillStyle = s.colours[k]; ctx.fillRect(x0 + 26 + k * cw, y0 + 116, cw - 4, 26);
      text(ctx, s.words ? s.words[k] : `${v < 1 ? '<1' : v}${k === s.at.length - 1 ? '+' : ''}`, x0 + 26 + k * cw, y0 + 176, { size: s.words ? 24 : 28, weight: 750, colour: ink, width: cw - 4 });
    });
  });
  text(ctx, `Updated ${updatedText(fine.updated)}. Snow lying on the ground at its deepest. Contains data from the Met Office, DWD, ECMWF, NOAA and Environment Canada.`, P, H - 32, { size: 26, weight: 550, colour: sub, width: W - 2 * P - 440 });
  text(ctx, 'myweatheruk.com', W - P, H - 30, { size: 42, weight: 850, colour: light ? '#0A5FC2' : '#7FB0FF', align: 'right' });
}
/* the towns named on the picture: by how far in it is, as its words are larger than the page's */
const names = (m) => (m > 330 ? 250000 : m > 220 ? 120000 : m > 140 ? 60000 : m > 90 ? 25000 : 9000);
