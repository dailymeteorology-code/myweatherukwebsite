/* The Climate Graph: one function draws it on a canvas, for the preview, the JPG, the PNG and every frame of the GIF.

   1080 × 1920: the period's own figures in large type, then two charts one above the other on the same days, months or
   years: the highs and lows (a bar from the low to the high, in the temperature colours the site uses everywhere) and the
   rain. The 1991-2020 average is the soft shape behind them: one for each month, a band across days and years. The numbers
   are written on the bars while there is room (up to 14), and on the highest, the lowest and the wettest when there is not.

   `safe` keeps everything that is read clear of TikTok's caption, buttons and tabs (nothing below 1440, nothing right
   of 900 from 760 down). `t` (0 to 1) brings the bars in from left to right, each one whole: a number never counts up. */
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { tempColour } from '@/components/location/LocationCharts';
import { MONTHS, against, dayText, extremes, lenOf, minus } from './climateGraph';

export const GW = 1080, GH = 1920;
const FONT = "'Archivo', 'Inter', 'Segoe UI', system-ui, sans-serif";
export const LOOKS = {
  dark: { bg: ['#0e1a30', '#060c18'], halo: 'rgba(9,17,32,.92)', ink: '#ffffff', ink2: '#b7c5d9', ink3: '#8496b0', rule: 'rgba(255,255,255,.08)', base: 'rgba(255,255,255,.30)', rain: '#56b6f5', rain2: '#2b7fd0', avg: 'rgba(255,255,255,.15)', hot: '#ff7a5c', shade: 0 },
  light: { bg: ['#f7fafd', '#dfe9f3'], halo: 'rgba(244,248,252,.94)', ink: '#0b1524', ink2: '#51617a', ink3: '#74849b', rule: 'rgba(11,21,36,.08)', base: 'rgba(11,21,36,.34)', rain: '#2f93e0', rain2: '#1a64b0', avg: 'rgba(40,62,94,.17)', hot: '#d9432f', shade: 0.08 },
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

/** The period's own two figures, large above the charts: [{ big, small }]. Years side by side have none. `given`: the same
    figures as the Monthly Climate map has for a country ({ temp: { value, off }, rain: { value, share } }), so the two agree. */
export function figures({ kind, bars, show, given = null }) {
  if (kind === 'years') return [];
  const b0 = against(bars), a = { off: given?.temp ? given.temp.off : b0.off, rain: given?.rain ? given.rain.value : b0.rain, share: given?.rain ? given.rain.share : b0.share }, out = [], t = bars.filter((b) => b.hi != null && b.lo != null && !(b.partial && kind === 'days'));
  if (show.temp && t.length) {
    const w = (b) => (kind === 'months' ? b.days || lenOf(Number(b.id.slice(0, 4)), Number(b.id.slice(5)) - 1) : 1), W = t.reduce((q, b) => q + w(b), 0);
    const m = given?.temp ? given.temp.value : t.reduce((q, b) => q + (w(b) * (b.hi + b.lo)) / 2, 0) / W, off = a.off == null ? null : Math.abs(a.off).toFixed(1);
    out.push({ big: `${minus(m, 1)}°C`, small: off == null ? 'mean temperature' : Number(off) < 0.1 ? 'average temperature' : `${off}°C ${a.off < 0 ? 'colder' : 'warmer'} than average` });
  }
  if (show.rain && a.rain != null) out.push({ big: `${a.rain < 10 ? a.rain.toFixed(1) : Math.round(a.rain).toLocaleString('en-GB')} mm`, small: a.share == null ? 'of rain' : `of rain, ${Math.round(a.share * 100)}% of average` });
  return out;
}

export function drawClimate(ctx, { kind, bars, show = { temp: true, rain: true }, look = 'dark', safe = true, title = '', place = '', sentence = '', source = '', logo = null, given = null, t = 1 }) {
  const L = LOOKS[look] || LOOKS.dark, N = bars.length;
  const font = (size, weight) => { ctx.font = `${weight} ${size}px ${FONT}`; };
  const text = (s, x, y, size, weight, colour, align = 'left') => { font(size, weight); ctx.fillStyle = colour; ctx.textAlign = align; ctx.textBaseline = 'alphabetic'; ctx.fillText(s, x, y); };
  const g = ctx.createLinearGradient(0, 0, 0, GH);
  g.addColorStop(0, L.bg[0]); g.addColorStop(1, L.bg[1]);
  ctx.fillStyle = g; ctx.fillRect(0, 0, GW, GH);

  /* the heading */
  const top = safe ? 176 : 76, x0 = 60, accent = show.temp ? L.hot : L.rain;
  if (logo) { const q = 118, lx = GW - 56 - q, ly = top - 4; ctx.save(); ctx.beginPath(); ctx.arc(lx + q / 2, ly + q / 2, q / 2, 0, 2 * Math.PI); ctx.clip(); ctx.drawImage(logo, lx, ly, q, q); ctx.restore(); }
  const room = GW - 2 * x0 - 150, fitted = (str, weight, size, most) => { font(size, weight); const w = ctx.measureText(str).width; return w > most ? Math.max(24, Math.floor((size * most) / w)) : size; };
  text(place, x0, top + 30, fitted(place, 800, 36, room), 800, accent);
  const size = fitted(title, 900, 88, room);
  text(title, x0 - 3, top + 48 + size * 0.78, size, 900, L.ink);
  let y = top + 48 + size * 0.78;
  const big = figures({ kind, bars, show, given });
  if (big.length) {
    y += 104;
    big.forEach((q, i) => { const x = x0 + i * 490; text(q.big, x, y, 66, 900, L.ink); text(q.small, x, y + 40, fitted(q.small, 600, 28, 450), 600, L.ink2); });
    y += 40;
  }
  font(33, 550);
  const lines = wrap(ctx, sentence, GW - 2 * x0).slice(0, big.length ? 3 : 5);
  lines.forEach((l, i) => text(l, x0, y + 66 + i * 44, 33, 550, L.ink2));
  if (!N) return;

  /* the two charts share their days, months or years */
  const l = 122, r = safe ? 880 : 1016, w = (r - l) / N, X = (i) => l + (i + 0.5) * w, xEnd = l + (r - l) * t;
  const all = w >= 46, bar = Math.max(2, Math.min(34, all ? w * 0.4 : w * 0.66)), wide = Math.min(58, w * 0.82);
  const head = y + 66 + Math.max(0, lines.length - 1) * 44 + (lines.length ? 52 : 0), bottom = safe ? 1268 : 1650, gap = 104;
  const both = show.temp && show.rain, H = bottom - head - 48 - (both ? gap : 0);
  const T = show.temp ? { t: head + 48, b: head + 48 + (both ? H * 0.62 : H) } : null;
  const R = show.rain ? { t: T ? T.b + gap : head + 48, b: bottom } : null;
  const x = extremes(bars);
  const rule = (q) => { ctx.lineWidth = 1.5; ctx.strokeStyle = L.rule; ctx.beginPath(); ctx.moveTo(l - 8, q); ctx.lineTo(r + 8, q); ctx.stroke(); };
  const halo = (s, px, q, sz, colour = L.ink) => { font(sz, 800); ctx.textAlign = 'center'; ctx.lineJoin = 'round'; ctx.lineWidth = 8; ctx.strokeStyle = L.halo; ctx.strokeText(s, px, q); text(s, px, q, sz, 800, colour, 'center'); };
  /* a label over one bar among many stays inside the chart */
  const inside = (s, i, sz) => { font(sz, 800); const h = ctx.measureText(s).width / 2; return Math.max(l + h - 6, Math.min(r - h + 6, X(i))); };
  const labels = axisLabels(kind, bars, w);
  if (kind === 'days' && N > 45) {
    ctx.lineWidth = 1.5; ctx.strokeStyle = L.rule;
    for (const q of labels) if (q.first) { ctx.beginPath(); ctx.moveTo(l + q.first * w, (T || R).t - 10); ctx.lineTo(l + q.first * w, bottom + 14); ctx.stroke(); }
  }
  /* the average, as a soft shape behind the bars: one for each month, or one band across the days and years. from(b), to(b): its two edges */
  const usual = (from, to, round = true) => {
    ctx.fillStyle = L.avg;
    if (kind === 'months') { bars.forEach((b, i) => { const a = from(b), z = to(b); if (a == null || z == null) return; const q = Math.min(wide / 2, round ? 99 : 9, Math.abs(z - a) / 2); ctx.beginPath(); ctx.roundRect(X(i) - wide / 2, Math.min(a, z), wide, Math.abs(z - a), round ? q : [q, q, 0, 0]); ctx.fill(); }); return; }
    const ok = bars.map((b, i) => [i, from(b), to(b)]).filter((q) => q[1] != null && q[2] != null);
    if (!ok.length) return;
    const ends = [[ok[0][0] - 0.5, ok[0][1], ok[0][2]], ...ok, [ok.at(-1)[0] + 0.5, ok.at(-1)[1], ok.at(-1)[2]]];
    ctx.beginPath(); ends.forEach(([i, a], k) => (k ? ctx.lineTo(X(i), a) : ctx.moveTo(X(i), a))); ends.reverse().forEach(([i, , z]) => ctx.lineTo(X(i), z)); ctx.closePath(); ctx.fill();
  };
  const shown = (i) => X(i) + bar / 2 <= xEnd + 1;

  if (T) {
    const v = bars.flatMap((b) => [b.hi, b.lo, b.nHi, b.nLo]).filter((q) => q != null);
    const lo = Math.min(...v), hi = Math.max(...v), pad = Math.max(1.2, (hi - lo) * 0.09), a = lo - pad * (all ? 1.4 : 1), b = Math.max(hi + pad * (all ? 1.3 : 1.7), a + 6);
    const Y = (c) => T.b - ((c - a) / (b - a)) * (T.b - T.t);
    text(kind === 'days' ? 'Highest and lowest temperature, °C' : 'Average high and low, °C', x0, T.t - 24, 26, 700, L.ink2);
    for (const q of ticks(a, b, 5)) { rule(Y(q)); text(minus(q, q % 1 ? 1 : 0), l - 22, Y(q) + 8, 24, 600, L.ink3, 'right'); }
    usual((d) => (d.nHi == null ? null : Y(d.nHi)), (d) => (d.nLo == null ? null : Y(d.nLo)));
    bars.forEach((d, i) => {
      if (d.hi == null || d.lo == null || !shown(i)) return;
      const y1 = Y(d.hi), h = Math.max(bar, Y(d.lo) - y1), f = ctx.createLinearGradient(0, y1, 0, y1 + h);
      f.addColorStop(0, tint(d.hi, L.shade)); f.addColorStop(1, tint(d.lo, L.shade));
      ctx.globalAlpha = d.partial ? 0.65 : 1; ctx.fillStyle = f; ctx.beginPath(); ctx.roundRect(X(i) - bar / 2, y1, bar, h, bar / 2); ctx.fill(); ctx.globalAlpha = 1;
    });
    bars.forEach((d, i) => {
      if (d.hi == null || d.lo == null || !shown(i)) return;
      const y1 = Y(d.hi), y2 = Math.max(y1 + bar, Y(d.lo)), one = kind === 'months' ? 0 : kind === 'years' && !all ? 1 : 0, dg = (c) => `${minus(one ? c : Math.round(c), one)}°`;
      /* clear of the average's shape where that reaches further */
      const up = kind === 'months' && d.nHi != null ? Math.min(y1, Y(d.nHi)) : y1, down = kind === 'months' && d.nLo != null ? Math.max(y2, Y(d.nLo)) : y2;
      if (all) { halo(dg(d.hi), X(i), up - 13, 29); halo(dg(d.lo), X(i), down + 34, 27, L.ink2); return; }
      if (d === x.high) halo(dg(d.hi), inside(dg(d.hi), i, 34), y1 - 14, 34);
      if (d === x.low) halo(dg(d.lo), inside(dg(d.lo), i, 34), y2 + 38, 34);
    });
  }
  if (R) {
    const most = Math.max(kind === 'days' ? 5 : 20, ...bars.map((b) => Math.max(b.rain ?? 0, kind === 'days' ? 0 : b.nRain ?? 0))) * 1.14, Y = (q) => R.b - (q / most) * (R.b - R.t);
    text('Rain, mm', x0, R.t - 24, 26, 700, L.ink2);
    for (const q of ticks(0, most, T ? 3 : 5)) { if (q) rule(Y(q)); text(String(q), l - 22, Y(q) + 8, 24, 600, L.ink3, 'right'); }
    if (kind !== 'days') usual((d) => (d.nRain == null ? null : Y(d.nRain)), (d) => (d.nRain == null ? null : R.b), false);
    bars.forEach((d, i) => {
      if (!(d.rain >= 0.1) || !shown(i)) return;
      const y1 = Math.min(R.b - 3, Y(d.rain)), k = Math.min(bar / 2, R.b - y1), f = ctx.createLinearGradient(0, y1, 0, R.b);
      f.addColorStop(0, L.rain); f.addColorStop(1, L.rain2); ctx.fillStyle = f;
      ctx.globalAlpha = d.partial ? 0.65 : 1; ctx.beginPath(); ctx.roundRect(X(i) - bar / 2, y1, bar, R.b - y1, [k, k, 0, 0]); ctx.fill(); ctx.globalAlpha = 1;
    });
    bars.forEach((d, i) => {
      if (!(d.rain >= 0.1) || !shown(i)) return;
      const s = d.rain < 10 && kind === 'days' ? d.rain.toFixed(1) : String(Math.round(d.rain)), up = kind === 'months' && d.nRain != null ? Math.min(Y(d.rain), Y(d.nRain)) : Y(d.rain);
      if (all) halo(s, X(i), up - 12, 27); else if (d === x.wet) halo(s, inside(s, i, 32), Y(d.rain) - 13, 32);
    });
    ctx.lineWidth = 2; ctx.strokeStyle = L.base; ctx.beginPath(); ctx.moveTo(l - 8, R.b); ctx.lineTo(r + 8, R.b); ctx.stroke();
  }
  for (const q of labels) {
    if (q.a) text(q.a, X(q.i), bottom + 36, 22, 600, L.ink2, 'center');
    text(q.b, X(q.i), bottom + (q.a ? 68 : 42), kind === 'days' && N <= 45 ? 27 : 25, 700, q.a ? L.ink : L.ink2, 'center');
  }

  /* the key, and where the figures are from */
  const ky = bottom + (safe ? 110 : 128);
  let kx = x0;
  const word = (s, w0) => { text(s, kx + w0 + 14, ky, 26, 700, L.ink2); kx += w0 + 14 + ctx.measureText(s).width + 40; };
  if (T) { const f = ctx.createLinearGradient(kx, 0, kx + 46, 0); [2, 9, 16, 23].forEach((c, i) => f.addColorStop(i / 3, tint(c, L.shade))); ctx.fillStyle = f; ctx.beginPath(); ctx.roundRect(kx, ky - 20, 46, 20, 10); ctx.fill(); word('Low to high', 46); }
  if (R) { ctx.fillStyle = L.rain; ctx.beginPath(); ctx.roundRect(kx, ky - 21, 22, 22, 6); ctx.fill(); word('Rain', 22); }
  if (T || kind !== 'days') { ctx.fillStyle = L.avg; ctx.beginPath(); ctx.roundRect(kx, ky - 22, 34, 24, 8); ctx.fill(); word('1991–2020 average', 34); }
  if (source) { font(21, 500); wrap(ctx, source, (safe ? 850 : GW - x0) - x0).slice(0, 2).forEach((s, i) => text(s, x0, ky + 40 + i * 27, 21, 500, L.ink3)); }
  if (!safe) text('myweatheruk.com', x0, GH - 44, 30, 800, L.ink);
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
