/* What an outlook graphic is made of (24 Dec 2026, the user: "make it so the auto Thunderstorm outlooks are made with the
   same graphic as the normal hand made ones on the admin page").

   The drawing tools in Admin (StormOutlookGraphicTool, SnowOutlookGraphicTool) and the outlooks the server makes by itself
   (graphics/OutlookGraphic.jsx) are drawn from these same pieces: the photo behind, the title and its day, the risk key with its
   confidence meter, the hazards, the discussion, the areas with their rounded outlines, and the export to a picture. What one of
   them shows, the other shows alike. The glass, the footer, the timeline pill and the map are shared already
   (studio/graphicGlass, tcm/StormOutlookTimelinePill, studio/studioGeo). */
import React, { useId } from 'react';
import { toCanvas } from 'html-to-image';
import { AlertTriangle, CloudLightning, FileText, Tornado, Wind } from 'lucide-react';
import { glass, GlassSheen, captureBackdrop } from '@/components/studio/graphicGlass';
import { shadeColor } from '@/components/studio/areaTiming';
import { RISK_META, RISK_PALETTES, LEVEL_RANGE } from '@/components/tcm/riskConfig';

/* ── sizes ─────────────────────────────────────────────────────────────────────────────────────────────────────── */
export const GRAPHIC_W = 640, GRAPHIC_H = 760;
/* The map box: 450 x 666, `top` px from the top of the graphic, its left edge 130 px left of the middle. The drawing layers are
   that box grown by DRAW_PAD on every side, in the box's own 0..1000 units. Areas, arrows and labels are stored in the box's
   0..1 space; this lets them lie outside the box, anywhere on the graphic. */
export const DRAW_PAD = 700;
export const mapBox = (top) => ({ position: 'absolute', top, left: '50%', marginLeft: -130, width: 450, height: 666, zIndex: 3, borderRadius: 12, overflow: 'hidden' });
export const drawBox = (top) => ({ position: 'absolute', top: top - DRAW_PAD, left: `calc(50% - ${130 + DRAW_PAD}px)`, width: 450 + 2 * DRAW_PAD, height: 666 + 2 * DRAW_PAD });
export const DRAW_VB = `${(-DRAW_PAD / 450) * 1000} ${(-DRAW_PAD / 666) * 1000} ${((450 + 2 * DRAW_PAD) / 450) * 1000} ${((666 + 2 * DRAW_PAD) / 666) * 1000}`;
export const FONT = "'Archivo','DM Sans',system-ui,sans-serif";
/** The size of the drawing layer's lines in a layer that is in the graphic's own px (the map of Europe's): its units are .45 px by .67. */
export const SHEET_S = 0.56;
/** A map view's zoom (studioGeo.viewZoom) for the drawing layers, in DRAW_VB's units. */
export const drawZoomOf = (z) => (z.zoomed
  ? `translate(${(1000 * (0.5 - z.cx * z.k)).toFixed(1)} ${(1000 * (0.5 - z.cy * z.k)).toFixed(1)}) scale(${z.k.toFixed(3)})` : undefined);

/** whole days from one 'YYYY-MM-DD' to another */
export const dayDiff = (a, b) => Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 864e5);

/* ── shapes and colours ────────────────────────────────────────────────────────────────────────────────────────── */
/* Darken a hex/rgb colour towards black by `amount` (0..1): an area's outline is a darker shade of its own colour, a conditional
   area's a darker one still. Accepts #rgb, #rrggbb, or rgb()/rgba(). */
export function darkenColor(input, amount = 0.45) {
  if (!input) return '#000000';
  let r, g, b;
  const s = String(input).trim();
  if (s[0] === '#') {
    let hex = s.slice(1);
    if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
    r = parseInt(hex.slice(0, 2), 16);
    g = parseInt(hex.slice(2, 4), 16);
    b = parseInt(hex.slice(4, 6), 16);
  } else {
    const m = s.match(/rgba?\(([^)]+)\)/);
    if (!m) return '#000000';
    const parts = m[1].split(',').map(p => parseFloat(p));
    [r, g, b] = parts;
  }
  if (![r, g, b].every(Number.isFinite)) return '#000000';
  const k = 1 - Math.max(0, Math.min(1, amount));
  const d = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `#${[d(r), d(g), d(b)].map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

/* Ray-casting point-in-polygon test. `pt` and `poly` points are [x,y] in the same (normalised 0..1) space. */
export function pointInPolygon(pt, poly) {
  if (!poly || poly.length < 3) return false;
  const [x, y] = pt;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    const intersect = ((yi > y) !== (yj > y)) &&
      (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/* An area's outline, rounded: the points are thinned to about 1 % of the map apart (what a pointer or a model's grid adds between
   them is jitter), every corner is cut three times over (Chaikin, on the closed ring), and a spline runs through what is left. */
export function thinPoints(pts, minDist = 0.010) {
  if (!pts || pts.length < 2) return pts || [];
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [px, py] = out[out.length - 1];
    const [cx, cy] = pts[i];
    if (Math.hypot(cx - px, cy - py) >= minDist) out.push(pts[i]);
  }
  return out;
}
function chaikinClosed(pts, iterations = 3) {
  let ring = pts;
  for (let it = 0; it < iterations; it++) {
    const n = ring.length;
    if (n < 3) return ring;
    const next = [];
    for (let i = 0; i < n; i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[(i + 1) % n];
      next.push([ax + (bx - ax) * 0.25, ay + (by - ay) * 0.25]);
      next.push([ax + (bx - ax) * 0.75, ay + (by - ay) * 0.75]);
    }
    ring = next;
  }
  return ring;
}
export function smoothPoints(pts, minDist = 0.010) {
  if (!pts || pts.length < 4) return pts || [];
  const dec = thinPoints(pts, minDist);
  if (dec.length < 4) return dec;
  return chaikinClosed(dec, 3);
}
/** An area's points (0..1 of the map box) as an SVG path in the drawing layer's units, rounded. */
export function pointsToPath(pts, minDist) {
  const s = smoothPoints(pts, minDist);
  if (!s || s.length < 2) return '';
  if (s.length < 4) {
    let d = `M ${s[0][0] * 1000} ${s[0][1] * 1000}`;
    for (let i = 1; i < s.length; i++) d += ` L ${s[i][0] * 1000} ${s[i][1] * 1000}`;
    return d + ' Z';
  }
  const n = s.length;
  const pt = (i) => s[((i % n) + n) % n];
  let d = `M ${pt(0)[0] * 1000} ${pt(0)[1] * 1000}`;
  for (let i = 0; i < n; i++) {
    const p0 = pt(i - 1), p1 = pt(i), p2 = pt(i + 1), p3 = pt(i + 2);
    d += ` C ${(p1[0] + (p2[0] - p0[0]) / 6) * 1000} ${(p1[1] + (p2[1] - p0[1]) / 6) * 1000},` +
         ` ${(p2[0] - (p3[0] - p1[0]) / 6) * 1000} ${(p2[1] - (p3[1] - p1[1]) / 6) * 1000},` +
         ` ${p2[0] * 1000} ${p2[1] * 1000}`;
  }
  return d + ' Z';
}

/* ── levels ────────────────────────────────────────────────────────────────────────────────────────────────────── */
/* Conditional Severe sits BETWEEN High and Severe. Like Severe it flags the *potential* for severe weather, but it depends on
   uncertain ingredients coming together: a dashed BLACK outline with a plain translucent-grey fill and NO hatching (Severe keeps
   the hatch). */
export const COND_SEVERE_ID = 'Conditional Severe';
const COND_SEVERE_COLOR = '#0b0f1a';   // near-black dashed outline
export const COND_SEVERE = {
  id: COND_SEVERE_ID, short: 'COND SVRE', range: 'COND SVR',
  color: COND_SEVERE_COLOR, fill: 'rgba(200,205,215,0.18)', border: COND_SEVERE_COLOR,
};
export const isSevereId = (id) => id === 'Severe';
export const isCondSevereId = (id) => id === COND_SEVERE_ID;

/* A graphic's ladder from the site's own levels (tcm/riskConfig: their % ranges): `own`, its colour, fill and short name for each;
   `severe`, what the key says beside Severe. Conditional Severe goes in just before Severe. */
export function ladder(own, severe) {
  const out = [];
  for (const r of RISK_META) {
    if (r.level === 'No Risk') continue;
    let [lo, hi] = LEVEL_RANGE[r.level] || [0, 0];
    if (r.level === 'High') hi = 100;
    const pal = RISK_PALETTES.thunderstorm[r.level], g = own[r.level];
    if (r.level === 'Severe') out.push(COND_SEVERE);
    out.push({
      id: r.level,
      short: g ? g[2] : (r.level === 'Severe' ? 'SVRE' : r.level.toUpperCase()),
      range: r.level === 'Severe' ? severe : `${lo}-${hi}%`,
      color: g ? g[0] : pal.color,
      fill: g ? g[1] : pal.fill,
      border: g ? g[0] : pal.border,
    });
  }
  if (!out.includes(COND_SEVERE)) out.push(COND_SEVERE);
  return out;
}
/** The thunderstorm outlook's levels, lowest first. */
export const STORM_LEVELS = ladder({
  'Very Low': ['#60a5fa', 'rgba(96,165,250,0.34)', 'TSTM'], 'Low': ['#86efac', 'rgba(134,239,172,0.38)', 'MRGL'],
  'Marginal': ['#facc15', 'rgba(250,204,21,0.42)', 'SLGT'], 'Slight': ['#fb923c', 'rgba(249,115,22,0.45)', 'ENH'],
  'Moderate': ['#f87171', 'rgba(248,113,113,0.45)', 'MDT'], 'High': ['#a78bfa', 'rgba(167,139,250,0.45)', 'HIGH'],
}, 'SVR TSTMS');

/* Forecaster confidence, as a 5-box meter in the Risk Key card. The three original ids ('low' / 'medium' / 'high') are kept
   byte-for-byte so previously-saved graphics still resolve. */
export const CONFIDENCE_STEPS = 5;
export const CONFIDENCE_LEVELS = [
  { id: 'very-low',  label: 'Very Low',  short: 'V.LOW',  bars: 1, color: '#f87171' },
  { id: 'low',       label: 'Low',       short: 'LOW',    bars: 2, color: '#fb923c' },
  { id: 'medium',    label: 'Medium',    short: 'MEDIUM', bars: 3, color: '#facc15' },
  { id: 'high',      label: 'High',      short: 'HIGH',   bars: 4, color: '#4ade80' },
  { id: 'very-high', label: 'Very High', short: 'V.HIGH', bars: 5, color: '#22c55e' },
];
const CONFIDENCE_BY_ID = Object.fromEntries(CONFIDENCE_LEVELS.map(c => [c.id, c]));

/* ── the thunderstorm outlook's hazards and photo ──────────────────────────────────────────────────────────────── */
export const STORM_HAZARDS = [
  { id: 'lightning', label: 'High Lightning', Icon: CloudLightning, color: '#ec4899', hatched: false },
  { id: 'hail',      label: 'Large Hail',     Icon: null,           color: '#22d3ee', hatched: false, customIcon: 'hail' },
  { id: 'flood',     label: 'Flash Flooding', Icon: null,           color: '#3b82f6', hatched: false, customIcon: 'flood' },
  { id: 'tornado',   label: 'Tornado',        Icon: Tornado,        color: '#f97316', hatched: false },
  { id: 'wind',      label: 'Strong Winds',   Icon: Wind,           color: '#0ea5e9', hatched: false },
  { id: 'severe',    label: 'Severe',         Icon: AlertTriangle,  color: '#a5b4fc', hatched: true  },
];
export const STORM_BG_URL = '/uploads/storm-bg.png';

export function HailIcon({ size = 12, color = '#22d3ee' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path d="M6 16a4 4 0 0 1-.7-7.9A5 5 0 0 1 17 9a3 3 0 0 1 1 5.83" stroke={color} strokeWidth="1.8" strokeLinecap="round"/>
      <circle cx="8" cy="20" r="1.5" fill={color}/>
      <circle cx="12" cy="19" r="1.5" fill={color}/>
      <circle cx="16" cy="20" r="1.5" fill={color}/>
      <circle cx="10" cy="22" r="1.2" fill={color} opacity="0.7"/>
      <circle cx="14" cy="22" r="1.2" fill={color} opacity="0.7"/>
    </svg>
  );
}
export function FloodHouseIcon({ size = 12, color = '#3b82f6' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <path d="M3 12 L12 4 L21 12" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
      <path d="M5 12 L5 20 L19 20 L19 12" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
      <path d="M5 16 Q7 15 9 16 Q11 17 13 16 Q15 15 17 16 Q18.5 16.7 19 17 L19 20 L5 20 Z" fill={color} opacity="0.85"/>
      <path d="M5 16 Q7 15 9 16 Q11 17 13 16 Q15 15 17 16 Q18.5 16.7 19 17" stroke="#93c5fd" strokeWidth="1" strokeLinecap="round"/>
    </svg>
  );
}

/* ── the pieces ────────────────────────────────────────────────────────────────────────────────────────────────── */
/** The photo behind the graphic, darkened. `filter`: how much; `shade`: the wash over it. */
export function GraphicPhoto({ src, filter = 'blur(1.4px) brightness(0.58)', shade = 'linear-gradient(180deg, rgba(8,11,22,0.56) 0%, rgba(8,11,22,0.35) 38%, rgba(8,11,22,0.38) 70%, rgba(8,11,22,0.62) 100%)' }) {
  return (
    <>
      <img src={src} alt="" crossOrigin="anonymous" style={{
        position: 'absolute', inset: 0, width: '100%', height: '100%',
        objectFit: 'cover', pointerEvents: 'none', filter,
      }} />
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: shade }} />
    </>
  );
}
/** The faint grain over the photo. */
export const GraphicGrain = () => (
  <div style={{
    position: 'absolute', inset: 0, opacity: 0.04, pointerEvents: 'none',
    backgroundImage: 'radial-gradient(rgba(255,255,255,0.6) 0.5px, transparent 0.5px)',
    backgroundSize: '22px 22px',
  }} />
);

/* `own`: one the admin typed, which breaks onto a second line before it reaches Shetland */
export const GraphicTitle = ({ size = 31, own = false, children }) => (
  <span style={{
    fontSize: size, maxWidth: own ? 470 : undefined,
    fontWeight: 800, color: '#fff', letterSpacing: '-0.02em',
    lineHeight: 0.98, textTransform: 'uppercase',
    textShadow: '0 2px 8px rgba(0,0,0,0.5)',
    display: 'inline-flex', alignItems: 'center', gap: 12,
  }}>{children}</span>
);
/** A title of the admin's own: as large as the graphic's usual one, and smaller when it is longer, so that it keeps to one line for as
    long as it can be read. */
export const titleSize = (text, base = 31) => Math.max(19, Math.min(base, Math.round(600 / Math.max(1, text.length))));
/** The line the admin may add under the title. */
export const TitleLine = ({ children }) => (
  <span style={{ fontSize: 15, fontWeight: 650, color: '#e2e8f0', lineHeight: 1.2, maxWidth: 470, textShadow: '0 1px 6px rgba(0,0,0,0.6)' }}>{children}</span>
);
const chip = { padding: '2px 9px', borderRadius: 5, fontSize: 9, fontWeight: 800, textTransform: 'uppercase' };
/** The outlook's day (and second day) under the title, and "Extended" three days or more ahead. */
export function DayChips({ from, to = null, extended = null, children }) {
  const f = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3, flexWrap: 'wrap' }}>
      <span style={{ ...chip, background: 'rgba(148,163,184,0.20)', color: '#e2e8f0', letterSpacing: '0.10em', border: '1px solid rgba(148,163,184,0.38)' }}>
        {to ? `${f(from)} → ${f(to)}` : f(from)}</span>
      {extended != null && (
        <span style={{ ...chip, background: 'rgba(167,139,250,0.22)', color: '#c4b5fd', letterSpacing: '0.13em', border: '1px solid rgba(167,139,250,0.5)' }}>
          Extended · Day {extended}</span>
      )}
      {children}
    </div>
  );
}

/** Beside the day on a graphic of Europe: that it is one, and whose clock its times are on. */
export const EuropeChips = () => (
  <>
    <span style={{ ...chip, background: 'rgba(125,140,232,0.24)', color: '#c7d2fe', border: '1px solid rgba(125,140,232,0.5)', letterSpacing: '0.13em' }}>Europe</span>
    <span style={{ ...chip, background: 'none', borderColor: 'transparent', padding: '2px 2px', color: 'rgba(226,232,240,0.72)', letterSpacing: '0.10em' }}>UK time</span>
  </>
);
export const EUROPE_NOTICE = 'Not official · Guidance only · Refer to national weather services';

const cardHead = {
  position: 'relative', zIndex: 1, borderBottom: '1px solid rgba(255,255,255,0.10)',
  fontSize: 8.5, fontWeight: 800, color: 'rgba(148,163,184,0.95)', textTransform: 'uppercase',
};
const rule = (margin) => <div style={{ height: 1, ...margin, background: 'linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.18) 30%, rgba(255,255,255,0.18) 70%, transparent 100%)' }} />;

/** The risk key: a row for each of `levels` ({ id, short, range, color, fill, dbz? }), the forecaster's `confidence` (an id of
    CONFIDENCE_LEVELS) and a `note`. `unit` (MPH): the levels' own names are values and the right column names them. `radar`: the
    radar graphic's rain rates. `mode`: the glass (graphicGlass). `nowrap`: short names stay on one line. `words`: the right column
    is words, not figures. */
export function KeyCard({ levels, title = 'Risk Key', radar = false, confidence = null, note = null, unit = null, nowrap = false, words = false, mode = false }) {
  const named = !!unit && !radar, c = !radar && confidence ? CONFIDENCE_BY_ID[confidence] : null;
  const firstSevere = levels.findIndex(r => isSevereId(r.id) || isCondSevereId(r.id));
  return (
    <div style={{ ...glass({ padding: '8px 10px', borderRadius: 14, alignSelf: 'flex-start', width: named ? 186 : 170 }, mode) }}>
      <GlassSheen />
      <span style={{ ...cardHead, display: 'block', marginBottom: 6, paddingBottom: 6, letterSpacing: '0.22em' }}>{title}</span>
      <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', gap: 0 }}>
        {levels.map((r, idx) => (
          <React.Fragment key={r.id}>
            {idx === firstSevere ? (
              <div style={{ margin: '4px 0 2px' }}>
                <div style={{ height: 1, background: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.32) 20%, rgba(255,255,255,0.32) 80%, transparent)' }} />
                <span style={{ display: 'block', marginTop: 3, fontSize: 7, fontWeight: 800, letterSpacing: '0.12em', color: 'rgba(255,255,255,0.55)', textTransform: 'uppercase' }}>Other:</span>
              </div>
            ) : idx > 0 ? rule({ marginLeft: 8, marginRight: 8, marginTop: 4, marginBottom: 4 }) : null}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {/* Severe: black/indigo hatch. Conditional Severe: flat grey fill inside a dashed grey outline, no hatch.
                  Everything else: solid colour chip. The radar ramp includes very dark greens and reds that would otherwise vanish
                  against the dark glass card: a hairline keeps every band's chip readable. */}
              <span style={{
                width: 28, height: 11, borderRadius: 3, flexShrink: 0,
                ...(isSevereId(r.id) ? {
                  background: 'transparent',
                  backgroundImage: 'repeating-linear-gradient(45deg, #312e81 0 3px, transparent 3px 7px)',
                  border: `1.5px solid ${r.color}`,
                  boxSizing: 'border-box',
                } : isCondSevereId(r.id) ? {
                  background: r.fill,
                  border: `1.5px dashed ${r.color}`,
                  boxSizing: 'border-box',
                } : {
                  background: r.color,
                  ...(radar ? { border: '1px solid rgba(255,255,255,0.28)', boxSizing: 'border-box' } : {}),
                }),
              }} />
              <span style={{
                fontSize: 10, fontWeight: 700, color: '#e8edf6', letterSpacing: '0.04em', ...(nowrap ? { whiteSpace: 'nowrap' } : {}),
              }}>{r.short}{named && !isSevereId(r.id) && <span style={{ marginLeft: 2, fontSize: 7.5, fontWeight: 800, color: 'rgba(232,237,246,0.75)' }}>{unit}</span>}</span>
              <span style={{ marginLeft: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', lineHeight: 1.15 }}>
                <span style={named ? {
                  fontSize: 8, fontWeight: 800, letterSpacing: '0.06em', whiteSpace: 'nowrap',
                  color: 'rgba(255,255,255,0.72)',
                } : words ? {
                  fontSize: 9.5, fontWeight: 700, whiteSpace: 'nowrap', color: 'rgba(255,255,255,0.78)',
                } : {
                  fontSize: 9, fontWeight: 700,
                  color: 'rgba(255,255,255,0.65)', fontFamily: 'monospace',
                }}>{r.range}</span>
                {/* Radar bands also carry the dBZ span they came from */}
                {r.dbz && <span style={{ fontSize: 7.5, fontWeight: 700, color: 'rgba(255,255,255,0.42)', fontFamily: 'monospace' }}>{r.dbz}</span>}
              </span>
            </div>
          </React.Fragment>
        ))}
      </div>
      {/* Forecaster confidence: boxes fill left to right up to the level, so it is read at a glance */}
      {c && (
        <div style={{
          position: 'relative', zIndex: 1, marginTop: 9, paddingTop: 8,
          borderTop: '1px solid rgba(255,255,255,0.10)',
          display: 'flex', flexDirection: 'column', gap: 5,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <span style={{ fontSize: 8, fontWeight: 800, letterSpacing: '0.18em', color: 'rgba(148,163,184,0.95)', textTransform: 'uppercase' }}>Confidence</span>
            <span style={{ marginLeft: 'auto', fontSize: 10, fontWeight: 800, color: c.color, letterSpacing: '0.10em', textTransform: 'uppercase' }}>{c.label}</span>
          </div>
          <div style={{ display: 'flex', gap: 3 }}>
            {Array.from({ length: CONFIDENCE_STEPS }, (_, i) => {
              const filled = i < c.bars;
              return (
                <span key={i} style={{
                  flex: 1, height: 9, borderRadius: 2, boxSizing: 'border-box',
                  background: filled ? c.color : 'rgba(148,163,184,0.16)',
                  border: `1px solid ${filled ? c.color : 'rgba(148,163,184,0.30)'}`,
                  boxShadow: filled ? `0 0 6px ${c.color}66` : 'none',
                }} />
              );
            })}
          </div>
        </div>
      )}
      <span style={{
        position: 'relative', zIndex: 1, display: 'block', marginTop: 8,
        fontSize: 7.5, fontWeight: 700, letterSpacing: named ? '0.04em' : '0.07em',
        color: 'rgba(255,255,255,0.45)', textTransform: 'uppercase', ...(named ? { whiteSpace: 'nowrap' } : {}),
      }}>{note}</span>
    </div>
  );
}

/** The hazards ({ id, label, Icon or customIcon, color, hatched }), each with its chance (`pct`: { id: 0..100 }) when it has one.
    Compact: a slim row for each, its chance at the end of the same row, so percentages never widen the card into the map. */
export function HazardsCard({ hazards, pct = {}, title = 'Hazards', width = 160, mode = false }) {
  return (
    <div style={{ ...glass({ padding: '8px 9px 9px', borderRadius: 13, alignSelf: 'flex-start', width }, mode) }}>
      <GlassSheen />
      <span style={{ ...cardHead, display: 'block', marginBottom: 6, paddingBottom: 5, letterSpacing: '0.2em' }}>{title}</span>
      <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', gap: 3 }}>
        {hazards.map(h => {
          /* a name that would be cut off beside its per cent is written smaller, so that all of it can be read */
          const HIcon = h.Icon, p = pct[h.id], size = p != null && h.label.length > 16 ? Math.max(7.6, (9.5 * 16) / h.label.length) : 9.5;
          return (
            <div key={h.id} style={{
              display: 'flex', alignItems: 'center', gap: 5,
              padding: '3px 6px 3px 3px', borderRadius: 8,
              background: h.hatched
                ? 'repeating-linear-gradient(45deg, rgba(0,0,0,0.45) 0 5px, rgba(49,46,129,0.38) 5px 10px)'
                : `linear-gradient(90deg, ${h.color}30 0%, ${h.color}0e 100%)`,
              boxShadow: `inset 3px 0 0 ${h.color}`,
            }}>
              <div style={{
                width: 19, height: 19, borderRadius: 6, flexShrink: 0, marginLeft: 3,
                background: `linear-gradient(135deg, ${h.color}, ${h.color}cc)`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                {h.customIcon === 'hail' ? <HailIcon size={12} color="#fff" /> :
                 h.customIcon === 'flood' ? <FloodHouseIcon size={12} color="#fff" /> :
                 HIcon ? <HIcon style={{ width: 11, height: 11, color: '#fff' }} strokeWidth={2.5} /> : null}
              </div>
              <span style={{
                flex: 1, minWidth: 0, fontSize: size, fontWeight: 750, color: '#fff',
                lineHeight: 1.12, letterSpacing: '-0.005em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              }}>{h.label}</span>
              {p != null && (
                <span style={{
                  flexShrink: 0, fontSize: 11, fontWeight: 800, color: '#fff', lineHeight: 1,
                  letterSpacing: '-0.01em', fontVariantNumeric: 'tabular-nums',
                }}>{p}<span style={{ fontSize: 8, fontWeight: 800, color: 'rgba(255,255,255,0.72)', marginLeft: 1 }}>%</span></span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The forecaster's own words, cut at nine lines so they never run under the footer. `size`: of its letters; a narrow card takes less
    room round them. */
export function DiscussionCard({ text, width = 220, lines = 9, size = 11, mode = false }) {
  return (
    <div style={{ ...glass({ padding: width < 200 ? '9px 10px' : '11px 13px', borderRadius: 14, alignSelf: 'flex-start', width }, mode) }}>
      <GlassSheen />
      <span style={{ ...cardHead, display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, paddingBottom: 7, fontSize: 9, letterSpacing: '0.20em' }}>
        <FileText style={{ width: 12, height: 12, color: '#93c5fd' }} strokeWidth={2.2} /> Discussion
      </span>
      <p style={{
        position: 'relative', zIndex: 1, margin: 0,
        fontSize: size, fontWeight: 500, lineHeight: 1.5,
        color: 'rgba(226,232,240,0.95)', whiteSpace: 'pre-wrap',
        display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden',
      }}>{text}</p>
    </div>
  );
}

/** The Severe tier's hatch: diagonal lines only, so what lies under it still shows. Goes in the drawing layer's <defs>. `s`: as RiskArea's. */
export const SevereHatch = ({ s = 1 }) => (
  <pattern id="severeHatch" patternUnits="userSpaceOnUse" width={10 * s} height={10 * s} patternTransform="rotate(45)">
    <line x1="0" y1="0" x2="0" y2={10 * s} stroke="#312e81" strokeWidth={4 * s} strokeOpacity="0.85" />
  </pattern>
);
/** A dash pattern at a line size `s`. */
export const dashes = (a, b, s = 1) => (s === 1 ? `${a} ${b}` : `${(a * s).toFixed(1)} ${(b * s).toFixed(1)}`);
/** One risk area in the drawing layer. m: its level ({ fill, border }); d: its path; `s`: the size of its lines, 1 in the units of DRAW_VB
    (a layer in the graphic's own px takes SHEET_S); `lines`: its outline alone; `holes`: its path has gaps inside it; `stroke`: its outline's
    colour, or its shade from white (0) to grey (1). */
export function RiskArea({ level, m, d, cond = false, stroke = null, opacity = 1, s = 1, lines = false, holes = false }) {
  const severe = isSevereId(level), condSevere = isCondSevereId(level), areaCond = cond && !severe && !condSevere;
  return (
    <g opacity={opacity}>
      {condSevere && <path d={d} fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth={8 * s} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={dashes(12, 9, s)} />}
      {severe && !lines && <path d={d} fill="url(#severeHatch)" stroke="none" />}
      <path d={d}
        fill={severe || lines ? 'none' : m.fill} fillRule={holes ? 'evenodd' : undefined}
        stroke={typeof stroke === 'string' ? stroke : stroke != null ? shadeColor(stroke) : darkenColor(m.border, areaCond ? 0.4 : 0.2)}
        strokeWidth={(severe ? 6 : condSevere ? 5.5 : areaCond ? 5 : 4) * s}
        strokeLinejoin="round" strokeLinecap="round"
        strokeDasharray={condSevere ? dashes(12, 9, s) : areaCond ? dashes(13, 8, s) : 'none'} />
    </g>
  );
}

/* a level's own colour without its transparency, and how see-through it is */
const solidOf = (fill) => String(fill || '').replace(/^rgba\(([^,]+),([^,]+),([^,]+),[^)]*\)$/, 'rgb($1,$2,$3)');
const alphaOf = (fill) => { const m = /^rgba\([^,]+,[^,]+,[^,]+,([^)]+)\)$/.exec(String(fill || '')); return m ? Number(m[1]) : 1; };
/** The areas are drawn a little see-through, so that the map shows under them. */
export const AREA_COVER = 0.7;
/** Every risk area of a graphic, each in the colour its level has in the key. Laid over one another as they are, the see-through areas mixed:
    on the map Marginal came out teal and the highest level in the colour of the one below it. So what lies under a higher area is cut out of
    the lower ones, and the higher one is filled as densely as the pile of them was.
    areas: [{ level: its id, rank: its place in the key, m: its colours, d: its path, cond, stroke, holes, shown: 0..1 while the timeline
    plays }], in the order drawn; `cover`: how strong they are, 0..1; `s`: the size of the lines (RiskArea); `tidy`: an outline stops where
    another area covers it, instead of running on across it (31 Dec 2026, the user, of the snow graphics). */
export function RiskAreas({ areas, cover = AREA_COVER, s = 1, tidy = false }) {
  const uid = useId().replace(/:/g, '');
  const plain = areas.filter((a) => !isSevereId(a.level) && !isCondSevereId(a.level));
  const rule = (a) => (a.holes ? 'evenodd' : undefined), seen = (a) => a.shown ?? 1;
  let through = 1;
  const layers = [...new Set(plain.map((a) => a.rank))].sort((a, b) => a - b).map((rank) => {
    const own = plain.filter((a) => a.rank === rank);
    through *= 1 - alphaOf(own[0].m.fill) * cover;
    /* `flat` levels (the snow graphics') are each as strong as the next, so an area on the map is the colour it has in the key */
    return { rank, own, above: plain.filter((a) => a.rank > rank), alpha: own[0].m.flat ? alphaOf(own[0].m.fill) * cover : 1 - through };
  });
  return (
    <>
      {layers.map(({ rank, own, above, alpha }) => (
        <g key={rank} opacity={alpha} mask={above.length ? `url(#ra${uid}-${rank})` : undefined}>
          {above.length > 0 && (
            <mask id={`ra${uid}-${rank}`}>
              <rect x="-20000" y="-20000" width="40000" height="40000" fill="#fff" />
              {above.map((a, i) => <path key={i} d={a.d} fill="#000" fillRule={rule(a)} opacity={seen(a)} />)}
            </mask>
          )}
          {own.map((a, i) => <path key={i} d={a.d} fill={solidOf(a.m.fill)} fillRule={rule(a)} opacity={seen(a)} />)}
        </g>
      ))}
      {areas.map((a, i) => {
        const lines = !isSevereId(a.level) && !isCondSevereId(a.level);
        const line = <RiskArea key={i} lines={lines} level={a.level} m={a.m} d={a.d} cond={a.cond} stroke={a.stroke} opacity={seen(a) * (tidy ? 1 : cover)} s={s} holes={a.holes} />;
        const over = tidy && lines ? plain.filter((b) => b !== a && b.rank >= a.rank) : [];
        if (!over.length) return line;
        return (
          <g key={i} mask={`url(#rl${uid}-${i})`}>
            <mask id={`rl${uid}-${i}`} maskUnits="userSpaceOnUse" x="-20000" y="-20000" width="40000" height="40000">
              <rect x="-20000" y="-20000" width="40000" height="40000" fill="#fff" />
              {over.map((b, k) => <path key={k} d={b.d} fill="#000" fillRule={rule(b)} opacity={seen(b)} />)}
            </mask>
            {line}
          </g>
        );
      })}
    </>
  );
}

/* ── the picture ───────────────────────────────────────────────────────────────────────────────────────────────── */
/* Wait until every <img> inside `root` has finished loading (or errored): a half-loaded image serialises as a blank box. Each gets
   2 s, so a slow or blocked one can't hang the export. */
export function waitForImages(root) {
  const imgs = Array.from(root.querySelectorAll('img'));
  return Promise.all(imgs.map(img => {
    if (img.complete && img.naturalWidth > 0) return Promise.resolve();
    return new Promise(resolve => {
      const done = () => resolve();
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
      setTimeout(done, 2000);
    });
  }));
}
/* True if the raster holds a picture rather than a flat fill: a foreignObject that failed leaves every point the same colour. */
function hasContent(canvas) {
  try {
    const ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
    const pts = [[0.5, 0.08], [0.2, 0.25], [0.5, 0.3], [0.8, 0.45], [0.2, 0.55], [0.5, 0.6], [0.35, 0.8], [0.7, 0.85], [0.5, 0.95]];
    const seen = new Set();
    for (const [fx, fy] of pts) {
      const d = ctx.getImageData(Math.floor(w * fx), Math.floor(h * fy), 1, 1).data;
      seen.add(`${d[0]},${d[1]},${d[2]}`);
    }
    return seen.size > 2;
  } catch {
    return true;   // cannot check: assume it worked rather than downgrade
  }
}
const twoFrames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

/* The graphics' font, to go inside each picture: a picture is drawn from a file that can load nothing of its own. The library would read
   it afresh for every picture, and once a slow line has cost it one of the files it leaves the font out of every picture that follows; so
   it is read here, tried three times over, and kept once it is whole. Null when it cannot be had: the library then tries its own way. */
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Archivo:wght@500;600;700;800;900&display=swap';
let fontInside = null;
const dataUrl = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(blob); });
async function read(url, how) {
  const r = await fetch(url, { signal: AbortSignal.timeout?.(12000) });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  return r[how]();
}
async function graphicFont() {
  for (let go = 0; !fontInside && go < 3; go++) {
    try {
      const faces = new Map();                                   // each file, for one part of the alphabet, holds every weight
      for (const [, part, body] of (await read(FONT_CSS, 'text')).matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*{([^}]*)}/g)) {
        const url = body.match(/url\(([^)]+)\)/)?.[1], w = Number(body.match(/font-weight:\s*(\d+)/)?.[1]);
        if (!/^latin/.test(part) || !url || !w) continue;
        const f = faces.get(url) || { range: body.match(/unicode-range:\s*([^;]+)/)?.[1], w: [] };
        f.w.push(w); faces.set(url, f);
      }
      if (!faces.size) throw new Error('no font in the stylesheet');
      /* a face for each weight, as the page has them: one for all would draw the weights between them (650, 750) thinner than on screen */
      const css = await Promise.all([...faces].map(async ([url, f]) => {
        const file = await dataUrl(await read(url, 'blob'));
        return f.w.map((w) => `@font-face{font-family:'Archivo';font-style:normal;font-weight:${w};src:url(${file}) format('woff2');${f.range ? `unicode-range:${f.range};` : ''}}`);
      }));
      fontInside = css.flat().join('\n');
    } catch (err) {
      console.warn('[graphic export] the font could not be read:', err?.message || err);
      await new Promise(r => setTimeout(r, 400 * (go + 1)));
    }
  }
  return fontInside;
}

/** The finished graphic as a canvas, drawn by the browser itself (html-to-image: an SVG foreignObject), so its pixels are what the
    preview shows. The caller has already switched its panels to their export look; `setBackdrop` hands them the graphic without its
    glass, blurred, to lay in behind each (studio/graphicGlass). `scales`: largest first; a size the browser cannot draw comes back
    blank rather than failing, so each is checked before it is taken. */
export async function drawGraphic(node, { background, setBackdrop, scales = [8, 6, 4], width = GRAPHIC_W, height = GRAPHIC_H, again = false }) {
  const fontEmbedCSS = (await graphicFont()) || undefined;
  await twoFrames();
  await waitForImages(node);
  if (!again) try {                                                              // `again`: a film's next frame, its glass and pictures at hand
    setBackdrop(await captureBackdrop(node, { width, height, backgroundColor: background, fontEmbedCSS }));
    await twoFrames();
    await waitForImages(node);
  } catch (err) {
    console.warn('[graphic export] no glass backdrop, flat panels instead:', err?.message || err);
  }
  for (const pixelRatio of scales) {
    try {
      const c = await toCanvas(node, {
        width, height, pixelRatio,
        backgroundColor: background,                                                    // JPEG has no alpha: the corners outside the frame
        style: { transform: 'none', transformOrigin: 'top left', margin: '0' },         // the preview is scaled to fit; the export is not
        cacheBust: !again,                                                               // past any cached picture that lacks CORS headers
        fontEmbedCSS,
      });
      if (hasContent(c)) return c;
      console.warn(`[graphic export] blank raster at ${pixelRatio}x, stepping down`);
    } catch (err) {
      console.warn(`[graphic export] ${pixelRatio}x failed, stepping down:`, err?.message || err);
    }
  }
  throw new Error('every export size came back empty');
}
/** A canvas as a JPEG at the top of what the format offers. */
export const jpegOf = (canvas, quality = 1) => new Promise((resolve, reject) => {
  canvas.toBlob(b => (b ? resolve(b) : reject(new Error('the image could not be encoded'))), 'image/jpeg', quality);
});
/** Saves a blob as a file. */
export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.download = name;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);       // give the download a moment to take it first
}
