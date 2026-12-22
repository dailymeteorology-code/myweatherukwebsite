/* The Climate Graph: one function draws it on a canvas, for the preview, the JPG, the PNG and every frame of the GIF.

   1080 × 1920, two charts one above the other on the same days, months or years: the highs and lows (a bar from the low
   to the high, in the temperature colours the site uses everywhere) and the rain, each with its 1991-2020 average as a
   dashed line. Every bar is named by the axis; the numbers are written on the bars while there is room (up to 14), and
   on the highest, the lowest and the wettest when there is not.

   `safe` keeps everything that is read clear of TikTok's caption, buttons and tabs (nothing below 1440, nothing right
   of 900 from 760 down). `t` (0 to 1) brings the bars in from left to right, each one whole: a number never counts up. */
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { tempColour } from '@/components/location/LocationCharts';
import { MONTHS, dayText, extremes, minus } from './climateGraph';

export const GW = 1080, GH = 1920;
const FONT = "'Archivo', 'Inter', 'Segoe UI', system-ui, sans-serif";
export const LOOKS = {
  dark: { bg: ['#0c1a33', '#081120'], ink: '#ffffff', ink2: '#b9c8dd', ink3: '#8da0ba', rule: 'rgba(255,255,255,0.11)', base: 'rgba(255,255,255,0.34)', rain: '#5aa9ff', avg: '#dbe5f1', shade: 0 },
  light: { bg: ['#ffffff', '#eaf1f9'], ink: '#0b1629', ink2: '#3f5169', ink3: '#5c6e85', rule: 'rgba(11,22,41,0.11)', base: 'rgba(11,22,41,0.42)', rain: '#1f78d6', avg: '#33455c', shade: 0.14 },
};

/* the site's temperature colours; a little deeper on white, where the yellows would fade */
const tint = (t, shade) => { const c = tempColour(t).match(/\d+/g).map(Number); return `rgb(${c.map((v) => Math.round(v * (1 - shade))).join(',')})`; };

function wrap(ctx, text, maxW) {
  const out = [];
  let line = '';
  for (const w of text.split(' ')) {
    const next = line ? `${line} ${w}` : w;
    if (line && ctx.measureText(next).width > maxW) { out.push(line); line = w; } else line = next;
  }
  return line ? [...out, line] : out;
}
/** Round numbers across a range, about `n` of them. */
export function ticks(lo, hi, n) {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw) || 10 * p, out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

/** The labels under the bars: [{ i, a (small, above), b (large), span? }] */
export function axisLabels(kind, bars, w) {
  if (kind === 'months') return bars.map((b, i) => ({ i, b: MONTHS[Number(b.id.slice(5)) - 1].slice(0, w < 56 ? 1 : 3) }));
  if (kind === 'years') {
    const step = [1, 2, 5, 10, 20, 50].find((s) => s * w >= 78) || 50;
    return bars.map((b, i) => ({ i, b: b.id, y: Number(b.id) })).filter((l) => l.y % step === 0);
  }
  if (bars.length > 45) {                                                   // months, each in the middle of its days
    const out = [];
    bars.forEach((b, i) => { const m = b.id.slice(0, 7); if (out.at(-1)?.m === m) out.at(-1).to = i; else out.push({ m, from: i, to: i }); });
    return out.map((l) => ({ i: (l.from + l.to) / 2, first: l.from, b: MONTHS[Number(l.m.slice(5)) - 1].slice(0, (l.to - l.from + 1) * w < 56 ? 1 : 3), few: (l.to - l.from + 1) * w < 24 })).filter((l) => !l.few);
  }
  if (w >= 46) return bars.map((b, i) => ({ i, a: dayText(b.id, { weekday: 'short' }), b: String(Number(b.id.slice(8))) }));
  const d = (b) => Number(b.id.slice(8));
  return bars.map((b, i) => ({ i, b: String(d(b)), d: d(b) })).filter((l) => l.d === 1 || (l.d % 5 === 0 && l.d !== 30) || (l.d === 30 && bars.length > 20));
}

export function drawClimate(ctx, { kind, bars, show = { temp: true, rain: true }, look = 'dark', safe = true, title = '', place = '', sentence = '', source = '', logo = null, t = 1 }) {
  const L = LOOKS[look] || LOOKS.dark, N = bars.length;
  const font = (size, weight) => { ctx.font = `${weight} ${size}px ${FONT}`; };
  const text = (s, x, y, size, weight, colour, align = 'left') => { font(size, weight); ctx.fillStyle = colour; ctx.textAlign = align; ctx.textBaseline = 'alphabetic'; ctx.fillText(s, x, y); };
  const g = ctx.createLinearGradient(0, 0, 0, GH);
  g.addColorStop(0, L.bg[0]); g.addColorStop(1, L.bg[1]);
  ctx.fillStyle = g; ctx.fillRect(0, 0, GW, GH);

  /* the heading */
  const top = safe ? 190 : 96, x0 = 64;
  if (logo) { const s = 118; ctx.drawImage(logo, GW - x0 - s, top - 8, s, s * (logo.height / logo.width)); }
  let size = 84;
  font(size, 800);
  const room = GW - 2 * x0 - 150;
  if (ctx.measureText(title).width > room) size = Math.max(44, Math.floor((size * room) / ctx.measureText(title).width));
  text(title, x0 - 3, top + 74, size, 800, L.ink);
  text(place, x0, top + 134, 36, 600, L.ink2);
  font(40, 600);
  const lines = wrap(ctx, sentence, GW - 2 * x0).slice(0, 5);
  lines.forEach((l, i) => text(l, x0, top + 218 + i * 52, 40, 600, L.ink));
  if (!N) return;

  /* the two charts share their days, months or years */
  const l = 128, r = safe ? 872 : 1010, w = (r - l) / N, X = (i) => l + (i + 0.5) * w, xEnd = l + (r - l) * t;
  const bar = Math.max(2, Math.min(40, w >= 46 ? w * 0.44 : w * 0.68));
  const head = top + 218 + Math.max(1, lines.length) * 52 + 34, bottom = safe ? 1236 : 1620, gap = 96;
  const both = show.temp && show.rain, H = bottom - head - 44 - (both ? gap : 0);
  const T = show.temp ? { t: head + 44, b: head + 44 + (both ? H * 0.64 : H) } : null;
  const R = show.rain ? { t: T ? T.b + gap : head + 44, b: bottom } : null;
  const x = extremes(bars), all = w >= 46;
  const rule = (y) => { ctx.lineWidth = 2; ctx.strokeStyle = L.rule; ctx.beginPath(); ctx.moveTo(l - 12, y); ctx.lineTo(r + 12, y); ctx.stroke(); };
  const halo = (s, px, y, sz, colour = L.ink) => { font(sz, 800); ctx.textAlign = 'center'; ctx.lineJoin = 'round'; ctx.lineWidth = 9; ctx.strokeStyle = L.bg[0]; ctx.strokeText(s, px, y); text(s, px, y, sz, 800, colour, 'center'); };
  /* a label over one bar among many stays inside the chart */
  const inside = (s, i, sz) => { font(sz, 800); const h = ctx.measureText(s).width / 2; return Math.max(l + h - 6, Math.min(r - h + 6, X(i))); };
  const labels = axisLabels(kind, bars, w);
  if (kind === 'days' && N > 45) {
    ctx.lineWidth = 2; ctx.strokeStyle = L.rule;
    for (const q of labels) if (q.first) { ctx.beginPath(); ctx.moveTo(l + q.first * w, (T || R).t - 10); ctx.lineTo(l + q.first * w, bottom + 14); ctx.stroke(); }
  }
  /* an average: one dashed line over days, a step across each month */
  const dashed = (key, Y) => {
    ctx.save(); ctx.setLineDash(kind === 'months' ? [10, 8] : [15, 11]); ctx.lineWidth = 3.5; ctx.strokeStyle = L.avg;
    if (kind === 'months') bars.forEach((b, i) => { if (b[key] != null) { ctx.beginPath(); ctx.moveTo(X(i) - w * 0.42, Y(b[key])); ctx.lineTo(X(i) + w * 0.42, Y(b[key])); ctx.stroke(); } });
    else { ctx.beginPath(); let on = false; bars.forEach((b, i) => { if (b[key] == null) { on = false; return; } if (!on) ctx.moveTo(X(i) - w / 2, Y(b[key])); ctx.lineTo(X(i), Y(b[key])); on = true; if (i === N - 1) ctx.lineTo(X(i) + w / 2, Y(b[key])); }); ctx.stroke(); }
    ctx.restore();
  };
  const shown = (i) => X(i) + bar / 2 <= xEnd + 1;

  if (T) {
    const v = bars.flatMap((b) => [b.hi, b.lo, b.nHi, b.nLo]).filter((q) => q != null);
    const lo = Math.min(...v), hi = Math.max(...v), pad = Math.max(1.2, (hi - lo) * 0.09), a = lo - pad * (all ? 1.5 : 1), b = Math.max(hi + pad * (all ? 1.5 : 1), a + 6);
    const Y = (c) => T.b - ((c - a) / (b - a)) * (T.b - T.t);
    text(kind === 'days' ? 'Highest and lowest temperature, °C' : 'Average high and low, °C', l - 12, T.t - 26, 27, 650, L.ink2);
    for (const q of ticks(a, b, 5)) { rule(Y(q)); text(minus(q, q % 1 ? 1 : 0), l - 28, Y(q) + 9, 26, 600, L.ink3, 'right'); }
    dashed('nHi', Y); dashed('nLo', Y);
    bars.forEach((d, i) => {
      if (d.hi == null || d.lo == null || !shown(i)) return;
      const y1 = Y(d.hi), h = Math.max(bar, Y(d.lo) - y1), f = ctx.createLinearGradient(0, y1, 0, y1 + h);
      f.addColorStop(0, tint(d.hi, L.shade)); f.addColorStop(1, tint(d.lo, L.shade));
      ctx.globalAlpha = d.partial ? 0.65 : 1; ctx.fillStyle = f; ctx.beginPath(); ctx.roundRect(X(i) - bar / 2, y1, bar, h, bar / 2); ctx.fill(); ctx.globalAlpha = 1;
    });
    bars.forEach((d, i) => {
      if (d.hi == null || d.lo == null || !shown(i)) return;
      const y1 = Y(d.hi), y2 = Math.max(y1 + bar, Y(d.lo)), dg = (c) => `${minus(kind === 'years' && !all ? c : Math.round(c), kind === 'years' && !all ? 1 : 0)}°`;
      if (all) { halo(dg(d.hi), X(i), y1 - 13, 30); halo(dg(d.lo), X(i), y2 + 35, 28, L.ink2); return; }
      if (d === x.high) halo(dg(d.hi), inside(dg(d.hi), i, 34), y1 - 14, 34);
      if (d === x.low) halo(dg(d.lo), inside(dg(d.lo), i, 34), y2 + 38, 34);
    });
  }
  if (R) {
    const most = Math.max(kind === 'days' ? 5 : 20, ...bars.map((b) => Math.max(b.rain ?? 0, kind === 'days' ? 0 : b.nRain ?? 0))) * 1.12, Y = (q) => R.b - (q / most) * (R.b - R.t);
    text('Rain, mm', l - 12, R.t - 26, 27, 650, L.ink2);
    for (const q of ticks(0, most, T ? 3 : 5)) { if (q) rule(Y(q)); text(String(q), l - 28, Y(q) + 9, 26, 600, L.ink3, 'right'); }
    ctx.fillStyle = L.rain;
    bars.forEach((d, i) => {
      if (!(d.rain >= 0.1) || !shown(i)) return;
      const y = Math.min(R.b - 3, Y(d.rain)), k = Math.min(8, bar / 2, R.b - y);
      ctx.globalAlpha = d.partial ? 0.65 : 1; ctx.beginPath(); ctx.roundRect(X(i) - bar / 2, y, bar, R.b - y, [k, k, 0, 0]); ctx.fill(); ctx.globalAlpha = 1;
    });
    if (kind !== 'days') dashed('nRain', Y);
    bars.forEach((d, i) => {
      if (!(d.rain >= 0.1) || !shown(i)) return;
      const s = d.rain < 10 && kind === 'days' ? d.rain.toFixed(1) : String(Math.round(d.rain)), y = Math.min(Y(d.rain), kind !== 'days' && all && d.nRain != null && Math.abs(Y(d.nRain) - Y(d.rain)) < 44 ? Y(d.nRain) : 1e4);
      if (all) halo(s, X(i), y - 13, 28); else if (d === x.wet) halo(s, inside(s, i, 32), Y(d.rain) - 13, 32);
    });
    ctx.lineWidth = 2.5; ctx.strokeStyle = L.base; ctx.beginPath(); ctx.moveTo(l - 12, R.b); ctx.lineTo(r + 12, R.b); ctx.stroke();
  }
  for (const q of labels) {
    if (q.a) text(q.a, X(q.i), bottom + 38, 23, 600, L.ink2, 'center');
    text(q.b, X(q.i), bottom + (q.a ? 72 : 46), kind === 'days' && N <= 45 ? 28 : 27, q.a || kind === 'days' ? 750 : 650, q.a ? L.ink : L.ink2, 'center');
  }

  /* the key, and where the figures are from */
  let y = bottom + (safe ? 122 : 146), kx = x0;
  const word = (s, w0) => { text(s, kx + w0 + 16, y, 27, 650, L.ink2); kx += w0 + 16 + ctx.measureText(s).width + 36; };
  if (T) { const f = ctx.createLinearGradient(kx, 0, kx + 50, 0); [2, 9, 16, 23].forEach((c, i) => f.addColorStop(i / 3, tint(c, L.shade))); ctx.fillStyle = f; ctx.beginPath(); ctx.roundRect(kx, y - 18, 50, 15, 8); ctx.fill(); word('Low to high', 50); }
  if (R) { ctx.fillStyle = L.rain; ctx.beginPath(); ctx.roundRect(kx, y - 22, 22, 22, 5); ctx.fill(); word('Rain', 22); }
  ctx.save(); ctx.strokeStyle = L.avg; ctx.lineWidth = 3.5; ctx.setLineDash([12, 8]); ctx.beginPath(); ctx.moveTo(kx, y - 10); ctx.lineTo(kx + 52, y - 10); ctx.stroke(); ctx.restore();
  word('1991–2020 average', 52);
  if (source) { font(24, 500); wrap(ctx, source, (safe ? 836 : GW - x0) - x0).slice(0, 2).forEach((s, i) => text(s, x0, y + 50 + i * 32, 24, 500, L.ink3)); }
  ctx.textAlign = 'left';
}

const breathe = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); r(); }; c.port2.postMessage(0); });

/** The bars coming in from left to right, then held. -> a GIF, as a Blob (null when stopped). */
export async function climateGif(opts, { scale = 0.5, hold = 4000, onProgress, stopped } = {}) {
  const w = Math.round(GW * scale), h = Math.round(GH * scale), steps = Math.min(40, Math.max(12, opts.bars.length));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const frame = (t) => { ctx.setTransform(scale, 0, 0, scale, 0, 0); drawClimate(ctx, { ...opts, t }); return ctx.getImageData(0, 0, w, h).data; };
  const palette = quantize(frame(1), 256, { format: 'rgb565' });          // the finished picture has every colour
  const gif = GIFEncoder();
  for (let k = 0; k <= steps; k++) {
    if (stopped?.()) return null;
    gif.writeFrame(applyPalette(frame(k / steps), palette, 'rgb565'), w, h, { palette: k ? undefined : palette, delay: k === steps ? hold : 70, repeat: 0 });
    onProgress?.(k / steps);
    await breathe();
  }
  gif.finish();
  return new Blob([gif.bytes()], { type: 'image/gif' });
}
