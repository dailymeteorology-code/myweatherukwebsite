/* The 2-D sounding, drawn on a canvas (one drawing for the screen and the PNG): a skew-T log-p chart with the
   temperature, the dew point, the rising air's path, its warm (CAPE) and cold (CIN) parts shaded, the wind barbs,
   the cloud base / free-rise / tops marks and the freezing level; and a hodograph. */
import { KT, MPH, moistAdiabat, dewOfMix, N_GRID, fmtValid, fmtRun } from './soundingData';

export const FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Inter, Roboto, sans-serif";

/* text with a ring of the background behind it, readable over the lines */
function halo(ctx, text, x, y, pal, s) {
  ctx.save(); ctx.lineJoin = 'round'; ctx.lineWidth = 3 * s; ctx.strokeStyle = pal.bg; ctx.strokeText(text, x, y); ctx.restore();
  ctx.fillText(text, x, y);
}

export function palette(dark) {
  return dark ? {
    dark, bg: '#0b1322', panel: 'rgba(255,255,255,0.035)', ink: '#f2f6fc', ink2: 'rgba(226,234,246,0.7)', ink3: 'rgba(226,234,246,0.45)',
    grid: 'rgba(255,255,255,0.10)', zero: 'rgba(96,165,250,0.75)', dry: 'rgba(251,146,60,0.22)', moist: 'rgba(74,222,128,0.22)', mix: 'rgba(192,132,252,0.26)',
    t: '#ff5a5f', td: '#34d399', parcel: '#f8fafc', cape: 'rgba(255,90,95,0.24)', cin: 'rgba(96,165,250,0.22)', frz: '#60a5fa', accent: '#4DA3FF',
  } : {
    dark, bg: '#f6f8fb', panel: '#ffffff', ink: '#0b1a31', ink2: 'rgba(11,26,49,0.66)', ink3: 'rgba(11,26,49,0.42)',
    grid: 'rgba(11,26,49,0.09)', zero: 'rgba(37,99,235,0.7)', dry: 'rgba(194,65,12,0.2)', moist: 'rgba(21,128,61,0.22)', mix: 'rgba(124,58,237,0.22)',
    t: '#dc2626', td: '#059669', parcel: '#0b1a31', cape: 'rgba(220,38,38,0.17)', cin: 'rgba(37,99,235,0.15)', frz: '#2563eb', accent: '#0A6FDB',
  };
}

const P0 = 1050, P1 = 100, T0 = -40, T1 = 40;

/** The chart's frame for a size: where a pressure and a temperature fall. */
export function skewFrame(W, H, s = 1) {
  const L = 44 * s, R = 50 * s, TOP = 10 * s, B = 24 * s;
  const PW = W - L - R, PH = H - TOP - B;
  const Y = (p) => H - B - ((Math.log(P0) - Math.log(p)) / (Math.log(P0) - Math.log(P1))) * PH;
  const X = (tc, p) => L + ((tc - T0) / (T1 - T0)) * PW + (H - B - Y(p)) * (PW / PH) * 1.1;
  const P = (y) => Math.exp(Math.log(P0) - ((H - B - y) / PH) * (Math.log(P0) - Math.log(P1)));
  return { L, R, TOP, B, PW, PH, X, Y, P, W, H, s };
}

function barb(ctx, x, y, u, v, colour, s) {
  const sp = Math.hypot(u, v) * KT;
  ctx.strokeStyle = colour; ctx.fillStyle = colour; ctx.lineWidth = 1.4 * s; ctx.lineCap = 'round';
  if (sp < 2.5) { ctx.beginPath(); ctx.arc(x, y, 3 * s, 0, Math.PI * 2); ctx.stroke(); return; }
  const dir = Math.atan2(-u, -v);                         // where it comes from, clockwise from north
  const dx = Math.sin(dir), dy = -Math.cos(dir), nx = -dy, ny = dx, len = 24 * s;
  const ex = x + dx * len, ey = y + dy * len;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ey); ctx.stroke();
  let left = Math.round(sp / 5) * 5, at = 0;
  while (left >= 50) {
    const bx = ex - dx * at, by = ey - dy * at;
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + nx * 9 * s - dx * 3 * s, by + ny * 9 * s - dy * 3 * s); ctx.lineTo(bx - dx * 6 * s, by - dy * 6 * s); ctx.fill();
    left -= 50; at += 7 * s;
  }
  while (left >= 10) {
    const bx = ex - dx * at, by = ey - dy * at;
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + nx * 10 * s + dx * 3 * s, by + ny * 10 * s + dy * 3 * s); ctx.stroke();
    left -= 10; at += 4 * s;
  }
  if (left >= 5) {
    const a = at === 0 ? 4 * s : at, bx = ex - dx * a, by = ey - dy * a;
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + nx * 5.5 * s + dx * 2 * s, by + ny * 5.5 * s + dy * 2 * s); ctx.stroke();
  }
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const fromCompass = (u, v) => COMPASS[Math.round((((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360) / 22.5) % 16];

/** Draw the skew-T. `hover` (a pressure) adds a read-out line. Sizes scale with `s`. */
export function drawSkewT(ctx, W, H, snd, g, pal, { s = 1, hover = null, U = null } = {}) {
  const F = skewFrame(W, H, s);
  const { L, R, TOP, B, PW, PH, X, Y } = F;
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = pal.panel;
  ctx.fillRect(L, TOP, PW, PH);
  ctx.save();
  ctx.beginPath(); ctx.rect(L, TOP, PW, PH); ctx.clip();
  const path = (pts) => { ctx.beginPath(); pts.forEach(([p, t], i) => (i ? ctx.lineTo(X(t, p), Y(p)) : ctx.moveTo(X(t, p), Y(p)))); };
  /* guides: isotherms, dry and moist adiabats, mixing ratio */
  ctx.lineWidth = 1 * s;
  for (let tc = -130; tc <= 40; tc += 10) {
    ctx.strokeStyle = tc === 0 ? pal.zero : pal.grid; ctx.lineWidth = (tc === 0 ? 1.3 : 1) * s;
    path([[P0, tc], [P1, tc]]); ctx.stroke();
  }
  ctx.lineWidth = 0.9 * s; ctx.strokeStyle = pal.dry;
  for (let th = 240; th <= 470; th += 10) {
    const pts = [];
    for (let p = P0; p >= P1; p -= 25) pts.push([p, th * (p / 1000) ** 0.2857 - 273.15]);
    path(pts); ctx.stroke();
  }
  ctx.strokeStyle = pal.moist; ctx.setLineDash([5 * s, 4 * s]);
  for (let tw = -16; tw <= 32; tw += 4) { path(moistAdiabat(tw, P0, 200, 12)); ctx.stroke(); }
  ctx.strokeStyle = pal.mix; ctx.setLineDash([2 * s, 4 * s]);
  for (const w of [1, 2, 4, 8, 12, 20]) { const pts = []; for (let p = P0; p >= 600; p -= 25) pts.push([p, dewOfMix(w, p)]); path(pts); ctx.stroke(); }
  ctx.setLineDash([]);

  /* the warm (CAPE) and cold (CIN) areas between the rising air and its surroundings */
  const idx = (h) => Math.max(0, Math.min(N_GRID - 1, Math.round((h / 16) * (N_GRID - 1))));
  const fill = (i0, i1, pick, colour) => {
    if (i1 - i0 < 1) return;
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) { const pt = pick(g.parcel[i], g.t[i]); const x = X(pt, g.p[i]), y = Y(g.p[i]); if (i === i0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    for (let i = i1; i >= i0; i--) ctx.lineTo(X(g.t[i], g.p[i]), Y(g.p[i]));
    ctx.closePath(); ctx.fillStyle = colour; ctx.fill();
  };
  if (g.lfc != null && g.el != null && g.sbCape >= 10) {
    fill(idx(g.lfc), idx(g.el), (pc, te) => (Number.isFinite(pc) ? Math.max(pc, te) : te), pal.cape);
    fill(0, idx(g.lfc), (pc, te) => (Number.isFinite(pc) ? Math.min(pc, te) : te), pal.cin);
  }
  /* the freezing level */
  if (g.frz > 0.02) {
    const pf = g.pAt(g.frz);
    ctx.strokeStyle = pal.frz; ctx.lineWidth = 1.2 * s; ctx.setLineDash([6 * s, 4 * s]);
    ctx.beginPath(); ctx.moveTo(L, Y(pf)); ctx.lineTo(L + PW, Y(pf)); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = pal.frz; ctx.font = `700 ${10 * s}px ${FONT}`; ctx.textAlign = 'right';
    halo(ctx, `0 °C at ${g.frz.toFixed(1)} km`, L + PW - 6 * s, Y(pf) - 4 * s, pal, s);
  }
  /* the profile */
  const prof = [snd.surface, ...snd.levels];
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.strokeStyle = pal.parcel; ctx.lineWidth = 1.7 * s; ctx.setLineDash([6 * s, 4 * s]);
  path(snd.parcels.surface.path.filter(([p]) => p >= P1)); ctx.stroke(); ctx.setLineDash([]);
  ctx.lineWidth = 2.8 * s;
  ctx.strokeStyle = pal.td; path(prof.map((l) => [l.p, l.td])); ctx.stroke();
  ctx.strokeStyle = pal.t; path(prof.map((l) => [l.p, l.t])); ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = pal.grid; ctx.lineWidth = 1 * s; ctx.strokeRect(L, TOP, PW, PH);
  /* axes */
  ctx.font = `${10 * s}px ${FONT}`; ctx.fillStyle = pal.ink2; ctx.textAlign = 'right';
  const zOf = (p) => snd.levels.find((l) => l.p === p)?.z;
  for (const p of [1000, 850, 700, 500, 400, 300, 200, 150, 100]) {
    if (Y(p) < TOP + 4 * s) continue;
    ctx.fillStyle = pal.ink2; ctx.textAlign = 'right'; ctx.fillText(String(p), L - 5 * s, Y(p) + 3.5 * s);
    const z = zOf(p);
    if (z != null && p < 1000) { ctx.textAlign = 'left'; ctx.fillStyle = pal.ink3; ctx.fillText(`${(z / 1000).toFixed(1)} km`, L + 4 * s, Y(p) - 3 * s); }
  }
  ctx.save(); ctx.translate(11 * s, TOP + PH / 2); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.fillStyle = pal.ink3; ctx.fillText('pressure, hPa', 0, 0); ctx.restore();
  ctx.textAlign = 'center'; ctx.fillStyle = pal.ink2;
  for (let tc = -30; tc <= 30; tc += 10) ctx.fillText(`${tc}°`, X(tc, P0), H - B + 14 * s);
  /* cloud base, free rise, tops */
  const sb = snd.parcels.surface;
  const marks = [[sb.lcl, 'Cloud base', pal.ink], ...(sb.cape >= 10 ? [[sb.lfc, 'Rises freely', pal.t], [sb.el, 'Tops', '#a78bfa']] : [])].filter(([p]) => p && p > P1);
  let lastY = -1e9;
  ctx.font = `800 ${9.5 * s}px ${FONT}`; ctx.textAlign = 'right';
  for (const [p, label, colour] of marks.sort((a, b) => b[0] - a[0])) {
    let y = Y(p);
    ctx.strokeStyle = colour; ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.moveTo(L + PW - 2 * s, y); ctx.lineTo(L + PW - 14 * s, y); ctx.stroke();
    if (lastY - y < 11 * s && lastY > -1e8) y = lastY - 11 * s;
    ctx.fillStyle = colour; halo(ctx, label, L + PW - 17 * s, y + 3.5 * s, pal, s);
    lastY = y;
  }
  /* wind barbs */
  let last = Infinity;
  for (const l of prof) {
    const y = Y(l.p);
    if (last - y < 15 * s || y < TOP) continue;
    barb(ctx, W - R + 25 * s, y, l.u, l.v, pal.ink2, s);
    last = y;
  }
  /* the read-out */
  if (hover != null && hover <= prof[0].p && hover >= P1) {
    const y = Y(hover);
    const at = (k) => { for (let i = 0; i + 1 < prof.length; i++) { const a = prof[i], b = prof[i + 1]; if (hover <= a.p && hover >= b.p) { const f = (Math.log(a.p) - Math.log(hover)) / (Math.log(a.p) - Math.log(b.p)); return a[k] + f * (b[k] - a[k]); } } return null; };
    const t = at('t'), td = at('td'), u = at('u'), v = at('v'), z = at('z');
    ctx.strokeStyle = pal.ink2; ctx.lineWidth = 1 * s; ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(L + PW, y); ctx.stroke();
    if (t != null) {
      ctx.fillStyle = pal.t; ctx.beginPath(); ctx.arc(X(t, hover), y, 3.5 * s, 0, 7); ctx.fill();
      ctx.fillStyle = pal.td; ctx.beginPath(); ctx.arc(X(td, hover), y, 3.5 * s, 0, 7); ctx.fill();
      const fT = U ? U.fmtTemp : (c) => `${Math.round(c)}°C`;
      const fW = U ? U.fmtWind : (m) => `${Math.round(m)} mph`;
      const lines = [`${((z - snd.surface.z) / 1000).toFixed(1)} km up · ${Math.round(hover)} hPa`, `Air ${fT(t)} · dew point ${fT(td)}`,
        `Wind ${fW(Math.hypot(u, v) * MPH)} from the ${fromCompass(u, v)}`];
      ctx.font = `650 ${10.5 * s}px ${FONT}`;
      const bw = Math.max(...lines.map((x) => ctx.measureText(x).width)) + 14 * s, bh = lines.length * 14 * s + 8 * s;
      const bx = L + 6 * s, by = Math.min(H - B - bh - 4 * s, Math.max(TOP + 4 * s, y + (y > TOP + PH / 2 ? -bh - 8 * s : 8 * s)));
      ctx.fillStyle = pal.dark ? 'rgba(8,14,26,0.9)' : 'rgba(255,255,255,0.95)';
      ctx.strokeStyle = pal.grid; ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 7 * s); ctx.fill(); ctx.stroke();
      ctx.fillStyle = pal.ink; ctx.textAlign = 'left';
      lines.forEach((x, i) => ctx.fillText(x, bx + 7 * s, by + 15 * s + i * 14 * s));
    }
  }
  ctx.restore();
  return F;
}

/** The hodograph: the wind's end point at each height (mph), coloured by height band, with the storm motion. */
export function drawHodograph(ctx, size, snd, pal, { s = 1 } = {}) {
  const zs = snd.surface.z;
  const pts = [snd.surface, ...snd.levels].map((l, i) => ({ h: i === 0 ? 0 : (l.z - zs) / 1000, u: l.u * MPH, v: l.v * MPH })).filter((p) => p.h <= 10.5);
  const max = Math.max(30, Math.ceil(Math.max(...pts.map((p) => Math.hypot(p.u, p.v)), 1) / 20) * 20);
  const c = size / 2, k = (size / 2 - 10 * s) / max;
  const XY = (u, v) => [c + u * k, c - v * k];
  ctx.save();
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = pal.panel; ctx.beginPath(); ctx.arc(c, c, size / 2 - 2 * s, 0, 7); ctx.fill();
  ctx.strokeStyle = pal.grid; ctx.lineWidth = 1 * s;
  const ring = max > 80 ? 40 : 20;
  for (let r = ring; r <= max; r += ring) { ctx.beginPath(); ctx.arc(c, c, r * k, 0, 7); ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(c - max * k, c); ctx.lineTo(c + max * k, c); ctx.moveTo(c, c - max * k); ctx.lineTo(c, c + max * k); ctx.stroke();
  const band = (h) => (h <= 1 ? pal.t : h <= 3 ? pal.td : h <= 6 ? '#3b82f6' : '#a855f7');
  ctx.lineWidth = 3 * s; ctx.lineCap = 'round';
  for (let i = 1; i < pts.length; i++) {
    const a = XY(pts[i - 1].u, pts[i - 1].v), b = XY(pts[i].u, pts[i].v);
    ctx.strokeStyle = band(pts[i].h); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  }
  ctx.font = `700 ${9 * s}px ${FONT}`; ctx.fillStyle = pal.ink2; ctx.textAlign = 'left';
  for (const hk of [1, 3, 6, 9]) {
    const i = pts.findIndex((p) => p.h >= hk);
    if (i > 0) { const [x, y] = XY(pts[i].u, pts[i].v); ctx.fillText(`${hk}`, x + 4 * s, y - 3 * s); }
  }
  const [su, sv] = snd.indices.storm || [0, 0];
  const [x, y] = XY(su * MPH, sv * MPH);
  ctx.fillStyle = pal.ink; ctx.beginPath(); ctx.arc(x, y, 4 * s, 0, 7); ctx.fill();
  ctx.fillStyle = pal.ink3; ctx.font = `${9 * s}px ${FONT}`; ctx.fillText(`${ring} mph rings`, 6 * s, size - 6 * s);
  ctx.restore();
}

/* ── exports: a header with the logo, the place, the model and the time ─────────────────────── */
let logoP = null;
export const loadLogo = () => (logoP ||= new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = '/logo.png'; }));

export function drawHeader(ctx, W, meta, pal, logo, s = 1, overlay = false) {
  const h = 84 * s;
  if (!overlay) { ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, W, h); }
  let x = 24 * s;
  if (logo) { const lh = 50 * s, lw = (logo.width / logo.height) * lh; ctx.drawImage(logo, x, (h - lh) / 2, lw, lh); x += lw + 16 * s; }
  ctx.textAlign = 'left'; ctx.fillStyle = pal.ink;
  if (overlay) { ctx.shadowColor = pal.dark ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.8)'; ctx.shadowBlur = 8 * s; }
  ctx.font = `800 ${25 * s}px ${FONT}`;
  ctx.fillText(`The air above ${meta.place}`, x, 38 * s, W - x - 20 * s);
  ctx.font = `600 ${15 * s}px ${FONT}`; ctx.fillStyle = pal.ink2;
  ctx.fillText(`${meta.model} · run ${fmtRun(meta.run)} · ${fmtValid(Date.parse(meta.valid))}`, x, 62 * s, W - x - 20 * s);
  ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
  return h;
}

/** The 2-D chart as a picture (1080 x 1350): header, skew-T, hodograph and the key numbers. */
export async function exportSkewTPng(snd, g, pal, meta, nums, U) {
  const W = 1080, H = 1350, s = 2;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = pal.bg; ctx.fillRect(0, 0, W, H);
  const logo = await loadLogo();
  const top = drawHeader(ctx, W, meta, pal, logo, 1.2) + 6;
  const chartH = 860;
  const sub = document.createElement('canvas'); sub.width = W - 20; sub.height = chartH;
  drawSkewT(sub.getContext('2d'), W - 20, chartH, snd, g, pal, { s: 1.7, U });
  ctx.drawImage(sub, 10, top);
  const y0 = top + chartH + 14, hs = 330;
  const hc = document.createElement('canvas'); hc.width = hs; hc.height = hs;
  drawHodograph(hc.getContext('2d'), hs, snd, pal, { s: 1.6 });
  ctx.drawImage(hc, 24, y0);
  ctx.textAlign = 'left';
  const colW = (W - hs - 72) / 2;
  nums.forEach((n, i) => {
    const x = hs + 48 + (i % 2) * colW, y = y0 + 8 + Math.floor(i / 2) * 104;
    ctx.fillStyle = pal.ink2; ctx.font = `600 ${17}px ${FONT}`; ctx.fillText(n.label, x, y + 18, colW - 14);
    ctx.fillStyle = pal.ink; ctx.font = `800 ${30}px ${FONT}`; ctx.fillText(n.value, x, y + 52, colW - 14);
    ctx.fillStyle = pal.ink3; ctx.font = `${14}px ${FONT}`;
    wrap(ctx, n.meaning, x, y + 74, colW - 14, 17, 2);
  });
  ctx.fillStyle = pal.ink3; ctx.font = `${14}px ${FONT}`; ctx.textAlign = 'right';
  ctx.fillText('Red: air temperature · green: dew point · dashed: rising air · myweatheruk.com', W - 24, H - 16);
  return new Promise((res) => cv.toBlob(res, 'image/png'));
}

export function wrap(ctx, text, x, y, w, lh, maxLines = 3) {
  const words = text.split(' ');
  let line = '', n = 0;
  for (const wd of words) {
    const t = line ? `${line} ${wd}` : wd;
    if (ctx.measureText(t).width > w && line) { ctx.fillText(line, x, y + n * lh); n += 1; line = wd; if (n >= maxLines) return; } else line = t;
  }
  if (line && n < maxLines) ctx.fillText(line, x, y + n * lh);
}
