/* Snow Watch: the picture to download, 4 to 5 for a post. Everything that is on the page is on it: the vote, the lows, what falls with
   the low where it was put, and the towns, with the rain, the ice and the wind beside the snow where they were chosen. "Simple" is the
   same sheet with the plain version of each. Drawn by the same functions as the page (snowWatch.js), at twice its measures. */
import {
  FONT, KINDS, SURE, TALL, VOTES, box, chanceAt, chanceField, clock, dayMonth, drawGround, drawHill, drawIsles, drawLow, drawLows, drawSteps, drawStrip, drawSure, drawVote, drawWay, fieldAt, glowOf, hillOf,
  hourText, inOrder, islesLand, islesProjection, look, nearPlace, passing, piecesOf, snowShare, sourcesText, stripOf, sureScale, text, townOrder, updatedText, valueAt, voteColour, wayOf, wideLand, wideProjection, wrapText,
} from './snowWatch';
import { PLACES, drawFine, fit, loadGround, loadLayer, scaleOf } from './snowFine';

export const POSTER = { W: 2160, H: 2700 };
const INK = '#0B1A31', SUB = '#4A5A72', PAGE = '#EEF3F9', PAD = 72, GAP = 32, FOOT = 160;
const YES = { snow: '1 cm+', rain: '10 mm+', ice: 'chance', gust: '50 mph+' };
const TITLE = { snow: 'Snow lying, cm', rain: 'Rain, mm', ice: 'Chance of ice, %', gust: 'Gusts, mph' };
const KEY = { snow: 'Snow, cm', rain: 'Rain, mm', ice: 'Ice', gust: 'Gusts, mph' };       // under the strips, where a narrow place is enough
const LIKELY = { snow: 'Snow, 1 cm or more', rain: 'Rain, 10 mm or more', ice: 'Ice', gust: 'Gusts, 50 mph or more' };

/* a white sheet with a soft edge, as the cards of the page, with its title and the line under it */
function sheet(ctx, x, y, w, h, title = null, sub = null) {
  ctx.save();
  ctx.shadowColor = 'rgba(16,42,84,0.12)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 10;
  ctx.fillStyle = '#FFFFFF'; box(ctx, x, y, w, h, 34); ctx.fill();
  ctx.restore();
  if (title) text(ctx, title, x + 36, y + 70, { size: 48, weight: 850, colour: INK, width: w - 72 });
  if (sub) text(ctx, sub, x + 36, y + 117, { size: 34, weight: 650, colour: SUB, width: w - 72 });
}
/* something drawn in its own corner, cut to a rounded frame */
function framed(ctx, x, y, w, h, draw, r = 22) {
  ctx.save(); box(ctx, x, y, w, h, r); ctx.clip(); ctx.translate(x, y); draw(ctx); ctx.restore();
}

/* the largest size, up to `size`, at which all of these words have room */
function evenSize(ctx, words, size, weight, width) {
  ctx.save(); ctx.font = `${weight} ${size}px ${FONT}`;
  const most = Math.max(...words.map((s) => ctx.measureText(s).width));
  ctx.restore();
  return most > width ? (size * width) / most : size;
}

/* the vote: its seats, or its three bands, over the three groups */
function vote(ctx, { x, y, w, h, watch, simple }) {
  sheet(ctx, x, y, w, h);
  const vw = w - 96, vh = Math.round(vw * 0.535), gap = 30, gw = (vw - 2 * gap) / 3, top = y + 36 + vh + 34;
  ctx.save(); ctx.translate(x + 48, y + 36); drawVote(ctx, { W: vw, H: vh, watch, simple }); ctx.restore();
  VOTES.forEach((q, i) => {
    const gx = x + 48 + i * (gw + gap);
    ctx.fillStyle = voteColour(q.v); box(ctx, gx, top, gw, 14, 7); ctx.fill();
    text(ctx, `${watch.votes.pct[i]}%`, gx, top + 92, { size: 80, weight: 850, colour: INK });
    text(ctx, q.name, gx, top + 136, { size: 35, weight: 800, colour: INK, width: gw });
  });
}

/* the vote at every update, the newest at the right */
function moved(ctx, { x, y, w, h, watch }) {
  sheet(ctx, x, y, w, h, 'How the vote has moved', 'A column for every update');
  const rows = watch.history.slice(-16), x0 = x + 640, room = w - 640 - 36, gap = 10, cw = Math.min(210, (room - gap * (rows.length - 1)) / rows.length), left = x0 + room - rows.length * cw - (rows.length - 1) * gap, ch = h - 36 - 34 - 34;
  const day = (r) => dayMonth(r.at), every = Math.ceil(rows.length / 10);
  rows.forEach((r, i) => {
    const cx = left + i * (cw + gap), top = y + 18 + 34;
    text(ctx, `${snowShare(r)}%`, cx + cw / 2, top - 8, { size: 27, weight: 850, colour: INK, align: 'center', width: cw });
    let at = top;
    for (const k of [2, 1, 0]) { const part = (ch * r.pct[k]) / 100; if (part <= 0) continue; ctx.fillStyle = voteColour(VOTES[k].v); ctx.fillRect(cx, at, cw, Math.max(1, part - 2)); at += part; }
    if (i % every === 0 || i === rows.length - 1) text(ctx, rows.length < 10 && (i === 0 || day(r) !== day(rows[i - 1])) ? `${day(r)} ${clock(r.at)}` : clock(r.at), cx + cw / 2, y + h - 18, { size: 24, weight: 650, colour: SUB, align: 'center', width: cw + gap });
  });
}

/* the lows at the hour they reach England, or the way that most of them take */
async function lows(ctx, { x, y, w, h, watch, simple }) {
  const k = watch.crosses, at = k ? Math.round((Date.parse(k.median) - Date.parse(watch.event.track[0])) / 3600e3) : 36;
  sheet(ctx, x, y, w, h, simple ? `Where ${watch.event.name} goes` : `Where is ${watch.event.name}?`, simple ? '8 out of 10 forecasts keep it in the pink band' : `${hourText(watch, at)}. One dot is one forecast`);
  const mw = w - 48, mh = h - 164, view = wideProjection(mw, mh, { w: -30, e: 6.5, s: 46.6, n: 61.3 }), land = await wideLand(mw, mh, view);
  framed(ctx, x + 24, y + 140, mw, mh, (c) => {
    if (simple) { drawWay(c, { W: mw, H: mh, watch, view, land, way: wayOf(watch), k: 2 }); return; }
    drawGround(c, { W: mw, H: mh, land, glow: glowOf(watch, mw, mh, view), dot: 9.5 });
    drawLows(c, { W: mw, H: mh, watch, view, h: at, dot: 9.5, tail: 5 });
  });
}

/* the maps: what falls with the low where it was put, or how likely it is. One large, or two by two with the hill of the forecasts among them */
async function maps(ctx, { x, y, w, h, watch, kinds, lat, simple, fine }) {
  const near = nearPlace(watch, lat);
  sheet(ctx, x, y, w, h, simple ? 'How likely is it?' : `With the low near ${near}`, simple ? `All the forecasts together, ${watch.event.days}` : `${passing(watch, lat)} of ${watch.forecasts} forecasts pass within 30 miles`);
  const one = kinds.length === 1, rows = simple && kinds.length < 3 && !one ? 1 : 2, key = simple && !one ? 92 : 54, head = one ? 0 : 48;
  const room = h - 148 - 24, cellH = one ? room : room / rows, cellW = one ? w - 72 : (w - 96) / 2, mh = Math.min(cellH - head - key - (one ? 0 : 14), (one && !simple ? cellW - 170 : cellW) * TALL), mw = Math.round(mh / TALL), H = Math.round(mh);
  const view = islesProjection(mw, H), land = await islesLand(mw, H, view), hill = hillOf(watch);
  const free = simple && kinds.length === 2 ? cellH - H - head - key : 0;           // below two maps side by side: the towns where each is likeliest
  const cell = (i) => (one ? [x + 36, y + 148 + (room - H - key) / 2] : [x + 36 + (i % 2) * (cellW + 24), y + 148 + Math.floor(i / 2) * cellH]);
  /* how likely the snow and the gusts are: the detailed maps, where they are made */
  const near500 = simple && fine ? await loadGround().then(async (ground) => ({ ground, ...Object.fromEntries(await Promise.all([['snow', 'snow_1'], ['gust', 'gust_50']].filter(([q]) => kinds.includes(q)).map(async ([q, id]) => [q, { id, a: await loadLayer(fine, id) }]))) })).catch(() => null) : null;
  kinds.forEach((q, i) => {
    if (near500?.[q]) {
      const [cx, cy] = cell(i), { id, a } = near500[q], s = scaleOf(id, true), ky = cy + head + H, cw = mw / s.at.length;
      if (!one) text(ctx, LIKELY[q], cx, cy + 34, { size: 34, weight: 800, colour: INK, width: cellW });
      framed(ctx, cx, cy + head, mw, H, (c) => drawFine(c, { W: mw, H, view: fit(mw, H, PLACES.all), a, id, ground: near500.ground, q: 1, size: 2.1, roads: false, names: 180000, pin: watch.places.find((p) => p.mine) }));
      s.at.forEach((v, j) => { ctx.fillStyle = s.colours[j]; ctx.fillRect(cx + j * cw, ky + 12, cw - 3, 18); text(ctx, `${v}${j === s.at.length - 1 ? '%+' : ''}`, cx + j * cw, ky + 54, { size: 24, weight: 700, colour: SUB, width: cw - 3 }); });
      return;
    }
    const [cx, cy] = cell(i), a = simple ? chanceField(watch, q) : fieldAt(watch, q, lat);
    if (!one) text(ctx, simple ? LIKELY[q] : TITLE[q], cx, cy + 34, { size: 34, weight: 800, colour: INK, width: cellW });
    framed(ctx, cx, cy + head, mw, H, (c) => {
      drawIsles(c, { W: mw, H, watch, kind: q, a, land, view, k: one ? 2 : 1.6, lat: simple ? null : lat, mark: false, pin: watch.places.find((p) => p.mine), scale: simple ? sureScale(q) : KINDS[q] });
      if (!simple) drawLow(c, ...view.project(watch.event.meridian, lat), one ? 30 : 21, look(true));
      if (!a) text(c, 'Too few forecasts', mw / 2, 60, { size: 30, weight: 750, colour: INK, align: 'center' });
    });
    const ky = cy + head + H;
    if (!simple) drawSteps(ctx, cx, ky + 40, q, { size: one ? 30 : 26, box: one ? [40, 24] : [28, 20], width: cellW - 8 });
    else if (one) drawSure(ctx, cx, ky + 40, q, { size: 30, box: [34, 24], width: mw });
    else SURE.words.forEach((s, j, all) => { const z = evenSize(ctx, all, 26, 650, cellW / 2 - 50), kx = cx + (j % 2) * (cellW / 2), yy = ky + 34 + Math.floor(j / 2) * 38; ctx.fillStyle = KINDS[q].light[j]; box(ctx, kx, yy - 20, 28, 21, 6); ctx.fill(); text(ctx, s, kx + 36, yy, { size: z, weight: 650, colour: INK }); });
  });
  if (simple) {
    const lines = inOrder(watch), likeliest = (q) => watch.places.map((p, j) => ({ name: p.name, yes: chanceAt(p, q, stripOf(lines, q, j)) ?? 0 })).sort((a, b) => b.yes - a.yes);
    if (free > 260) {
      kinds.forEach((q, i) => {
        const [cx, cy] = cell(i), yy = cy + head + H + key + 30, n = Math.min(4, Math.floor((free - 90) / 62));
        text(ctx, 'Likeliest in', cx, yy + 34, { size: 34, weight: 800, colour: INK, width: mw });
        likeliest(q).slice(0, n).forEach((p, j) => {
          const ty = yy + 98 + j * 62;
          ctx.fillStyle = KINDS[q].dot; box(ctx, cx, ty - 32, 10, 42, 5); ctx.fill();
          text(ctx, p.name, cx + 28, ty, { size: 34, weight: 700, colour: INK, width: mw - 140 });
          text(ctx, `${p.yes}%`, cx + mw, ty, { size: 38, weight: 850, colour: INK, align: 'right' });
        });
      });
    }
    if (kinds.length !== 3) return;                                // the fourth cell of three maps: the same
    const [cx, cy] = cell(3), step = H / 3;
    text(ctx, 'Where it is likeliest', cx, cy + 34, { size: 34, weight: 800, colour: INK, width: mw });
    kinds.forEach((q, i) => {
      const [best] = likeliest(q), yy = cy + head + i * step + 34;
      ctx.fillStyle = KINDS[q].dot; box(ctx, cx, yy, 12, step - 62, 6); ctx.fill();
      text(ctx, KINDS[q].name, cx + 32, yy + 30, { size: 30, weight: 700, colour: SUB });
      text(ctx, best.name, cx + 32, yy + 72, { size: 38, weight: 800, colour: INK, width: mw - 36 });
      text(ctx, `${best.yes}%`, cx + 32, yy + 122, { size: 50, weight: 850, colour: INK });
    });
    return;
  }
  /* the hill: beside the one map, or in a cell of its own */
  const put = (hx, hy, hw) => {                                     // as wide as there is room
    ctx.save(); ctx.translate(hx, hy); drawHill(ctx, { W: hw, H, watch, view, hill, lat, k: one ? 1.9 : 1.75, names: one ? 0 : 92 }); ctx.restore(); };
  if (one) {
    const [cx, cy] = cell(0), hw = cellW - mw, all = hill.map((r) => r.n[0] + r.n[1] + r.n[2]), most = Math.max(...all, 1e-6);
    put(cx + mw, cy, hw);
    /* its name at the top, where the hill leaves room for it */
    const free = hill.every((r, j) => { const v = view.project(0, r.lat)[1]; return v < -10 || v > 110 || (all[j] / most) * hw < hw - 150; });
    if (free) ['Forecasts', 'by path'].forEach((s, j) => text(ctx, s, cx + cellW, cy + 32 + j * 36, { size: 28, weight: 750, colour: SUB, align: 'right' }));
    return;
  }
  if (kinds.length < 4) { const [cx, cy] = cell(kinds.length); text(ctx, 'Forecasts by path', cx, cy + 34, { size: 34, weight: 800, colour: INK, width: cellW }); put(cx - 6, cy + head, cellW + 6); }
  if (kinds.length === 2) {                                        // the fourth cell: the numbers for the towns that get the most
    const [cx, cy] = cell(3), f = kinds.map((q) => fieldAt(watch, q, lat)), n = Math.min(8, Math.floor(H / 70)), step = H / n;
    text(ctx, 'What falls where', cx, cy + 34, { size: 34, weight: 800, colour: INK, width: cellW });
    const best = watch.places.map((p) => ({ name: p.name, v: kinds.map((q, i) => valueAt(watch.grid, f[i], p.lat, p.lon, KINDS[q].mul)) })).sort((a, b) => (b.v[0] ?? 0) - (a.v[0] ?? 0)).slice(0, n);
    best.forEach((p, j) => {
      const yy = cy + head + j * step + step / 2;
      text(ctx, p.name, cx, yy - 2, { size: 29, weight: 750, colour: INK, width: cellW });
      text(ctx, p.v.map((v, i) => (v == null ? '' : `${v > 0 && v < 1 ? '<1' : Math.round(v)}${kinds[i] === 'ice' ? '% ice' : ` ${KINDS[kinds[i]].unit}`}`)).filter(Boolean).join(', '), cx, yy + 28, { size: 27, weight: 600, colour: SUB, width: cellW });
    });
  }
}

/* the list of the towns, the likeliest first: a strip with every forecast, or a bar with the share of them */
function towns(ctx, { x, y, w, h, watch, kinds, simple }) {
  sheet(ctx, x, y, w, h);
  const lines = inOrder(watch), n = lines.length, colW = kinds.length > 2 ? 108 : 124, yesW = colW * kinds.length + 12, nameW = 226, sx = x + 36 + nameW, sw = w - 72 - nameW - yesW;
  const rows = watch.places.map((p, i) => ({ ...p, of: kinds.map((q) => { const values = stripOf(lines, q, i); return { kind: q, values, yes: chanceAt(p, q, values) }; }) })).sort((a, b) => townOrder(a, b, (r) => r.of[0].yes));
  text(ctx, 'Town by town', x + 36, y + 70, { size: 48, weight: 850, colour: INK, width: w - 72 - yesW });
  text(ctx, simple ? 'How likely it is in each' : 'One thin line is one forecast', x + 36, y + 117, { size: 34, weight: 650, colour: SUB, width: w - 72 - yesW });
  kinds.forEach((q, i) => {
    const cx = x + w - 36 - colW * (kinds.length - 1 - i);
    text(ctx, KINDS[q].name, cx, y + 76, { size: 33, weight: 800, colour: INK, align: 'right', width: colW - 12 });
    text(ctx, YES[q], cx, y + 114, { size: 28, weight: 650, colour: SUB, align: 'right', width: colW - 12 });
    if (kinds.length > 1 || simple) { ctx.fillStyle = KINDS[q].dot; box(ctx, cx - colW + 20, y + 126, colW - 20, 8, 4); ctx.fill(); }
  });
  const nameZ = evenSize(ctx, rows.map((r) => r.name), simple ? 41 : 37, 750, nameW - 18);
  let top = y + 154;
  if (!simple) {                                                   // where the low passes, over the strips' own columns
    for (const p of piecesOf(watch, lines)) {
      const cx = sx + (p.from / n) * sw, pw = (p.n / n) * sw;
      ctx.fillStyle = '#C4CFDD'; ctx.fillRect(cx, top, 3, 36);
      if (pw > 150) text(ctx, `${watch.paths.find((q) => q.id === p.id).short} ${Math.round((p.n / n) * 100)}%`, cx + 12, top + 27, { size: 27, weight: 750, colour: SUB, width: pw - 16 });
    }
    text(ctx, 'Low passes', x + 36, top + 27, { size: 27, weight: 750, colour: SUB });
    top += 52;
  }
  const cols = kinds.length > 2 ? 2 : 1, keyRows = Math.ceil(kinds.length / cols), keyH = simple ? 0 : 20 + keyRows * 44, rh = (y + h - keyH - 26 - top) / rows.length, gapY = Math.max(10, rh * (simple ? 0.34 : 0.22)), inner = kinds.length > 2 ? 3 : 5, bar = (rh - gapY - (kinds.length - 1) * inner) / kinds.length;
  rows.forEach((row, j) => {
    const ry = top + j * rh + gapY / 2, mid = ry + (rh - gapY) / 2 + 14;
    text(ctx, row.name, x + 36, mid, { size: nameZ, weight: row.mine ? 850 : 750, colour: row.mine ? '#C2123B' : INK });
    row.of.forEach((q, i) => {
      const yy = ry + i * (bar + inner);
      if (simple) {
        ctx.fillStyle = '#E9EDF3'; box(ctx, sx, yy, sw, bar, 10); ctx.fill();
        if (q.yes) { ctx.fillStyle = KINDS[q.kind].dot; box(ctx, sx, yy, Math.max(8, (sw * q.yes) / 100), bar, 10); ctx.fill(); }
      } else framed(ctx, sx, yy, sw, bar, (c) => drawStrip(c, { W: sw, H: bar, values: q.values, kind: q.kind }), 7);
      text(ctx, q.yes == null ? '–' : `${q.yes}%`, x + w - 36 - colW * (kinds.length - 1 - i), mid, { size: kinds.length > 2 ? 36 : 42, weight: 850, colour: INK, align: 'right' });
    });
  });
  if (!simple) kinds.forEach((q, i) => {
    const kw = (w - 72) / cols, kx = x + 36 + (i % cols) * kw, ky = y + h - keyH + 18 + Math.floor(i / cols) * 44, kn = cols > 1 ? 166 : nameW, z = cols > 1 ? 27 : 29;
    text(ctx, KEY[q], kx, ky, { size: z + 1, weight: 750, colour: INK, width: kn - 14 });
    if (q === 'ice') { ctx.fillStyle = KINDS.ice.light[2]; box(ctx, kx + kn, ky - 22, 38, 23, 6); ctx.fill(); text(ctx, 'wet ground freezes', kx + kn + 50, ky, { size: z, weight: 650, colour: SUB, width: kw - kn - 60 }); } else drawSteps(ctx, kx + kn, ky, q, { size: z, box: [z * 1.3, z * 0.8], width: kw - kn - 24 });
  });
}

export async function drawPoster(ctx, { watch, kinds = ['snow'], lat = null, simple = false, fine = null, logo }) {
  const { W, H } = POSTER, place = lat ?? watch.crosses?.lat ?? 51, k = watch.crosses, hour = (iso) => clock(new Date(Math.round(Date.parse(iso) / 3600e3) * 3600e3).toISOString());
  ctx.fillStyle = PAGE; ctx.fillRect(0, 0, W, H);
  /* the question, and whose it is */
  let right = W - PAD;
  if (logo) { const lh = 180, lw = (logo.width / logo.height) * lh; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(logo, W - PAD - lw, 48, lw, lh); right = W - PAD - lw - 40; }
  text(ctx, watch.event.question, PAD, 146, { size: 112, weight: 850, colour: INK, width: right - PAD });
  text(ctx, k ? `${watch.event.name}: it reaches England at about ${hour(k.median)} on ${dayMonth(k.median)}, in 8 out of 10 forecasts between ${hour(k.early)} and ${hour(k.late)}` : `${watch.event.name}: ${watch.event.days}`, PAD, 212, { size: 42, weight: 600, colour: SUB, width: right - PAD });

  const top = 258, h1 = 772, w1 = 1080, trend = !simple && watch.history.length > 1 ? 176 : 0, y2 = top + h1 + GAP + (trend ? trend + GAP : 0), h2 = H - FOOT - y2;
  vote(ctx, { x: PAD, y: top, w: w1, h: h1, watch, simple });
  await lows(ctx, { x: PAD + w1 + GAP, y: top, w: W - 2 * PAD - w1 - GAP, h: h1, watch, simple });
  if (trend) moved(ctx, { x: PAD, y: top + h1 + GAP, w: W - 2 * PAD, h: trend, watch });
  const wm = kinds.length === 1 ? (simple ? 830 : 940) : simple && kinds.length === 2 ? 960 : 760;
  await maps(ctx, { x: PAD, y: y2, w: wm, h: h2, watch, kinds, lat: place, simple, fine });
  towns(ctx, { x: PAD + wm + GAP, y: y2, w: W - 2 * PAD - wm - GAP, h: h2, watch, kinds, simple });

  /* the foot */
  const small = { size: 26, weight: 550, colour: SUB }, fw = W - 2 * PAD - 460;
  const src = [`The vote: 1 cm of snow or more lying on at least half of ${watch.event.south} is "much", on at least a tenth "parts".`,
    `Snow is the snow lying on the ground, new in ${watch.event.days}. Updated ${updatedText(watch.updated)}. Contains data from ${sourcesText(watch.sources)}.${!simple && watch.lines.some((l) => l.v < 0) ? ' Rings: a model without snow of its own.' : ''}`].flatMap((s) => wrapText(ctx, s, fw, small));
  src.slice(0, 4).forEach((l, i) => text(ctx, l, PAD, H - FOOT + 42 + i * 31, small));
  text(ctx, 'myweatheruk.com', W - PAD, H - FOOT + 90, { size: 46, weight: 850, colour: '#0A5FC2', align: 'right' });
}
