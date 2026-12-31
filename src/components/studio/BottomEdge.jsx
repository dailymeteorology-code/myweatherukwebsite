/* Where a graphic ends (31 Dec 2026, the user: "make it so I can move where the graphic ends from the bottom"): its bottom edge is dragged up or
   down on the preview. The top, the map and the drawings stay where they are; the logo and the line at the bottom go with the edge, and the
   photograph fills what is added. The JPG, the video and a saved graphic have the same height.

   A graphic's own state is its height in its pixels, or null for the usual one. The handle lies just under the preview, not in the graphic, so it is
   never on a picture. */
import React, { useRef } from 'react';
import { GripHorizontal, RotateCcw } from 'lucide-react';
import { GRAPHIC_H } from '@/components/graphics/outlookKit';

const LEAST = 420, MOST = 1140, STICKS = 8;          // MOST: 9:16, a whole phone screen
export const EDGE_H = 36;                            // the strip under the preview the handle is in
const ROOM = 68;                                     // above the cards and below them, for the logo

/** The height a graphic has: as chosen, but never so short that its cards would run into the logo at the bottom (`cards`: their height at full
    size; they shrink to 62 % at most), nor longer than its map (a map of Europe is the whole graphic and ends with it). */
export function heightOf(chosen, cards = 0, europe = false) {
  const least = Math.min(GRAPHIC_H, Math.max(LEAST, Math.ceil(cards * 0.62) + ROOM));
  return Math.max(least, Math.min(europe ? GRAPHIC_H : MOST, chosen ?? GRAPHIC_H));
}

/** The handle on the bottom edge. `height` as it is, `onChange(height or null)`, `scale` of the preview; `limit(h)` keeps to what is possible. */
export default function BottomEdge({ height, scale, limit, onChange }) {
  const from = useRef(null);
  const set = (h) => { const x = limit(Math.round(h)); onChange(Math.abs(x - GRAPHIC_H) <= STICKS ? null : x); };
  const own = height !== GRAPHIC_H;
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 0, zIndex: 20, display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
      <div style={{ position: 'absolute', bottom: 4, display: 'flex', gap: 6, pointerEvents: 'auto' }}>
        <button type="button" role="slider" aria-label="Bottom edge of the graphic" aria-orientation="vertical" aria-valuemin={limit(0)} aria-valuemax={limit(9999)} aria-valuenow={height}
          title="Drag up or down to set where the graphic ends. Double-click for the usual height"
          onPointerDown={(e) => { if (e.button) return; e.preventDefault(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); from.current = { y: e.clientY + window.scrollY, h: height }; }}
          onPointerMove={(e) => { if (from.current) set(from.current.h + (e.clientY + window.scrollY - from.current.y) / scale); }}
          onPointerUp={() => { from.current = null; }} onPointerCancel={() => { from.current = null; }}
          onDoubleClick={() => onChange(null)}
          onKeyDown={(e) => { const d = { ArrowDown: 10, ArrowUp: -10 }[e.key]; if (d) { e.preventDefault(); onChange(limit(height + d) === GRAPHIC_H ? null : limit(height + d)); } }}
          style={{
            display: 'flex', alignItems: 'center', gap: 6, height: 26, padding: '0 14px', borderRadius: 999, cursor: 'ns-resize', touchAction: 'none', userSelect: 'none',
            background: 'rgba(10,18,36,0.88)', border: '1px solid rgba(125,170,255,0.6)', color: '#e2e8f0', fontSize: 11.5, fontWeight: 700, whiteSpace: 'nowrap', boxShadow: '0 2px 10px rgba(0,0,0,0.45)',
          }}>
          <GripHorizontal style={{ width: 15, height: 15 }} /> Bottom edge
        </button>
        {own && (
          <button type="button" onClick={() => onChange(null)} title="Back to the usual height"
            style={{ display: 'flex', alignItems: 'center', gap: 5, height: 26, padding: '0 11px', borderRadius: 999, cursor: 'pointer', background: 'rgba(10,18,36,0.88)', border: '1px solid rgba(148,163,184,0.45)', color: '#cbd5e1', fontSize: 11.5, fontWeight: 700 }}>
            <RotateCcw style={{ width: 12, height: 12 }} /> Reset
          </button>
        )}
      </div>
    </div>
  );
}

/** Behind the logo and the lines at the bottom of a shortened graphic, where the map runs under them: dark enough to read them on. */
export function BottomShade({ height }) {
  if (height >= GRAPHIC_H - 40) return null;
  return <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 118, zIndex: 5, pointerEvents: 'none', background: 'linear-gradient(to bottom, rgba(8,13,26,0) 0%, rgba(8,13,26,0.86) 40%, rgba(8,13,26,0.97) 62%, rgba(8,13,26,0.98) 100%)' }} />;
}
