/* The Forecast Confidence graphic: one function draws it on a canvas, for the preview, the JPG, the PNG and
   every frame of the GIF.

   1080 × 1920. `safe` keeps everything that is read clear of TikTok's caption, buttons and tabs (nothing below
   1440, nothing right of 900 from 760 down); the full layout uses the whole frame. `t` draws the line on from
   left to right (0 to 1); a day's number appears, whole and final, once the line has reached it: it never
   counts up. */
import { sampleCurve, splitAtAverage, confidenceSentence } from './confidenceCurve';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';

export const GW = 1080, GH = 1920;
const FONT = "'Archivo', 'Inter', 'Segoe UI', system-ui, sans-serif";
export const LOOKS = {
  dark: { bg: ['#0c1a33', '#081120'], ink: '#ffffff', ink2: '#b9c8dd', ink3: '#8da0ba', rule: 'rgba(255,255,255,0.11)', up: '#37cc8c', down: '#ff6b66', avg: '#cdd8e6' },
  light: { bg: ['#ffffff', '#eaf1f9'], ink: '#0b1629', ink2: '#3f5169', ink3: '#62748b', rule: 'rgba(11,22,41,0.11)', up: '#0f9459', down: '#d63a36', avg: '#4a5c73' },
};
export const TITLE = 'Forecast confidence';

const fmt = (iso, o) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
export function rangeText(days) {
  const a = days[0].date, b = days[days.length - 1].date;
  const same = a.slice(0, 7) === b.slice(0, 7);
  return `${fmt(a, { weekday: 'short', day: 'numeric', ...(same ? {} : { month: 'short' }) })} to ${fmt(b, { weekday: 'short', day: 'numeric', month: 'long' })}`;
}

function wrap(ctx, text, maxW) {
  const out = [];
  let line = '';
  for (const w of text.split(' ')) {
    const next = line ? `${line} ${w}` : w;
    if (line && ctx.measureText(next).width > maxW) { out.push(line); line = w; } else line = next;
  }
  return [...out, line];
}

export function drawConfidence(ctx, { days, look = 'dark', safe = true, title = TITLE, sentence = '', logo = null, runText = '', t = 1 }) {
  const L = LOOKS[look] || LOOKS.dark, N = days.length;
  const text = (s, x, y, size, weight, colour, align = 'left') => { ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = colour; ctx.textAlign = align; ctx.textBaseline = 'alphabetic'; ctx.fillText(s, x, y); };
  const g = ctx.createLinearGradient(0, 0, 0, GH);
  g.addColorStop(0, L.bg[0]); g.addColorStop(1, L.bg[1]);
  ctx.fillStyle = g; ctx.fillRect(0, 0, GW, GH);

  /* the heading: title, the days, what it is */
  const top = safe ? 190 : 96, x0 = 64;
  if (logo) { const s = 118; ctx.drawImage(logo, GW - x0 - s, top - 8, s, s * (logo.height / logo.width)); }
  let size = 84;
  ctx.font = `800 ${size}px ${FONT}`;
  const room = GW - 2 * x0 - 150;
  if (ctx.measureText(title).width > room) size = Math.floor((size * room) / ctx.measureText(title).width);
  text(title, x0 - 3, top + 74, size, 800, L.ink);
  text(`${rangeText(days)}, UK and Ireland`, x0, top + 134, 36, 600, L.ink2);

  /* the sentence, above the graph: it is what most people will read */
  const words = sentence || confidenceSentence(days);
  ctx.font = `600 40px ${FONT}`;
  const lines = wrap(ctx, words, GW - 2 * x0).slice(0, 4);
  lines.forEach((l, i) => text(l, x0, top + 218 + i * 52, 40, 600, L.ink));

  /* the graph */
  const P = { l: 128, r: safe ? 872 : 1010, t: top + 218 + lines.length * 52 + 66, b: safe ? 1216 : 1560 };
  const X = (i) => P.l + ((P.r - P.l) * i) / (N - 1), Y = (v) => P.t + (P.b - P.t) * (1 - v / 100);
  ctx.lineWidth = 2; ctx.strokeStyle = L.rule;
  for (const v of [0, 25, 50, 75, 100]) {
    ctx.beginPath(); ctx.moveTo(P.l - 16, Y(v)); ctx.lineTo(P.r + 16, Y(v)); ctx.stroke();
    text(String(v), P.l - 30, Y(v) + 9, 26, 600, L.ink3, 'right');
  }
  text('100 = every model agrees', P.l - 16, P.t - 22, 26, 600, L.ink3);

  const xEnd = P.l - 20 + (P.r - P.l + 40) * t;
  const trace = (pts, first = true) => pts.forEach(([x, y], i) => (i || !first ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
  const average = sampleCurve(days.map((d) => d.average));
  const parts = splitAtAverage(days.map((d) => d.index), days.map((d) => d.average));
  /* the average is there from the start; the index is drawn on over it */
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, xEnd, GH); ctx.clip();
  for (const p of parts) {
    ctx.beginPath(); trace(p.line); trace(p.base.slice().reverse(), false); ctx.closePath();
    ctx.globalAlpha = look === 'light' ? 0.2 : 0.26; ctx.fillStyle = p.above ? L.up : L.down; ctx.fill(); ctx.globalAlpha = 1;
  }
  ctx.restore();
  ctx.save(); ctx.setLineDash([15, 12]); ctx.lineWidth = 4; ctx.strokeStyle = L.avg; ctx.beginPath(); trace(average); ctx.stroke(); ctx.restore();
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, xEnd, GH); ctx.clip();
  ctx.lineWidth = 10; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const p of parts) { ctx.strokeStyle = p.above ? L.up : L.down; ctx.beginPath(); trace(p.line); ctx.stroke(); }
  ctx.restore();

  /* each day's dot and number, on the side away from the average, and the dates */
  const big = N <= 7;
  days.forEach((d, i) => {
    const up = d.index >= d.average, on = X(i) <= xEnd;
    if (on) {
      ctx.beginPath(); ctx.arc(X(i), Y(d.index), big ? 13 : 9, 0, 7); ctx.fillStyle = up ? L.up : L.down; ctx.fill();
      ctx.lineWidth = 4; ctx.strokeStyle = L.bg[0]; ctx.stroke();
      const s = big ? 42 : 31;
      const y = up ? Y(d.index) - (big ? 30 : 22) : Y(d.index) + (big ? 58 : 43);
      /* on a steep stretch the number steps to the open side of the line: right of it above a fall, left below */
      const fall = Y(days[Math.min(N - 1, i + 1)].index) - Y(days[Math.max(0, i - 1)].index);
      const x = X(i) + (up ? 1 : -1) * Math.max(-1, Math.min(1, fall / 170)) * (big ? 30 : 22);
      ctx.lineJoin = 'round'; ctx.lineWidth = 8; ctx.strokeStyle = L.bg[0]; ctx.font = `800 ${s}px ${FONT}`; ctx.textAlign = 'center';
      ctx.strokeText(String(Math.round(d.index)), x, y);
      text(String(Math.round(d.index)), x, y, s, 800, L.ink, 'center');
    }
    text(fmt(d.date, { weekday: 'short' }), X(i), P.b + 48, big ? 32 : 24, 600, L.ink2, 'center');
    text(fmt(d.date, { day: 'numeric' }), X(i), P.b + (big ? 90 : 82), big ? 36 : 30, 800, L.ink, 'center');
  });

  /* the key */
  let y = P.b + (safe ? 136 : 160), x = x0;
  for (const [c, s, dash] of [[L.up, 'Above average'], [L.down, 'Below average'], [L.avg, 'Average', true]]) {
    ctx.save(); ctx.strokeStyle = c; ctx.lineWidth = dash ? 4 : 10; ctx.lineCap = dash ? 'butt' : 'round';
    if (dash) ctx.setLineDash([13, 9]);
    ctx.beginPath(); ctx.moveTo(x + 5, y - 10); ctx.lineTo(x + 48, y - 10); ctx.stroke(); ctx.restore();
    text(s, x + 64, y, 29, 650, L.ink2);
    x += 64 + ctx.measureText(s).width + 38;
  }
  if (runText) text(runText, x0, y + (safe ? 56 : 76), 25, 500, L.ink3);
  ctx.textAlign = 'left';
}

const breathe = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });

/** The line drawing itself on, then held. -> a GIF, as a Blob (null when stopped). */
export async function confidenceGif(opts, { scale = 0.5, steps = 34, hold = 3500, onProgress, stopped } = {}) {
  const w = Math.round(GW * scale), h = Math.round(GH * scale);
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const frame = (t) => { ctx.setTransform(scale, 0, 0, scale, 0, 0); drawConfidence(ctx, { ...opts, t }); return ctx.getImageData(0, 0, w, h).data; };
  const palette = quantize(frame(1), 256, { format: 'rgb565' });          // the finished picture has every colour
  const gif = GIFEncoder();
  for (let k = 0; k <= steps; k++) {
    if (stopped?.()) return null;
    const u = k / steps, t = 1 - (1 - u) ** 1.7;
    gif.writeFrame(applyPalette(frame(t), palette, 'rgb565'), w, h, { palette: k ? undefined : palette, delay: k === steps ? hold : 60, repeat: 0 });
    onProgress?.(u);
    await breathe();
  }
  gif.finish();
  return new Blob([gif.bytes()], { type: 'image/gif' });
}
