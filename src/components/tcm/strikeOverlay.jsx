/* The strikes over the storm models' maps: the hook that reads and follows them, and the Leaflet layer that draws
   them, for the phone's TCM & MWUK screen, TCM NOVA and TCM V3 (22 Dec 2026; the drawing is in lib/stormStrikes.js).
   The strikes come from this site's own archive (server/lightning), of both networks over the UK and Ireland, each strike
   once: the Met Office's alone hears a good quarter fewer of the places that had lightning, and the models are made and
   checked with both (23 Dec 2026). Beyond, Blitzortung's. */
import React, { useEffect, useState } from 'react';
import L from 'leaflet';
import { addStrikes, dropBefore, emptyStrikes, paintStrikes, projectorTransform, strikePaths, strikeWindow } from '@/lib/stormStrikes';

const EVERY = 30e3;
/** The strikes to draw, or null while off or being read. `map`: { day } or { from, to } (ms), what the map is for. */
export function useStormStrikes({ on, span, map, region = 'uk' }) {
  const [S, setS] = useState(null);
  const mapKey = map ? map.day || `${map.from}|${map.to}` : '';
  useEffect(() => {
    if (!on) { setS(null); return undefined; }
    let alive = true, timer = 0, seq = 0, set = null;
    const w = strikeWindow(span, map);
    if (w.future) { setS({ ...emptyStrikes(), future: true }); return undefined; }
    const show = () => { if (alive) setS({ ...set }); };                       // the same columns in a new object, so the map redraws
    const read = async () => {
      const q = span === 'hour' ? strikeWindow('hour').query : w.query;
      const r = await fetch(`/api/lightning/strikes?${q}&region=${region}&uk=all`);
      if (!r.ok) throw new Error(`${r.status}`);
      const j = await r.json();
      if (!alive) return;
      set = { ...emptyStrikes(), from: j.from, to: j.to, day: w.key.startsWith('day|') ? w.key.slice(4) : null };
      addStrikes(set, j.strikes);
      set.total = Math.max(j.total || 0, set.t.length);
      seq = j.seq;
      show();
    };
    const follow = async () => {
      if (document.visibilityState !== 'visible') return;
      if (!set) { await read(); return; }
      const r = await fetch(`/api/lightning/live?after=${seq}&region=${region}&uk=all`);
      if (!r.ok) return;
      const j = await r.json();
      if (!alive) return;
      if (j.reset) { await read(); return; }
      seq = j.seq;
      let gone = 0;
      if (span === 'hour') { set.from = Date.now() - 36e5; set.to = Date.now(); gone = dropBefore(set, set.from); }
      const more = addStrikes(set, j.strikes, set.from, span === 'hour' ? Infinity : set.to);
      set.total += more - gone;
      if (more || gone) show();
    };
    setS(null);
    read().catch(() => { if (alive) setS({ ...emptyStrikes(), error: true }); });
    if (w.live) timer = setInterval(() => follow().catch(() => { /* tried again in half a minute */ }), EVERY);
    return () => { alive = false; clearInterval(timer); };
  }, [on, span, mapKey, region]); // eslint-disable-line react-hooks/exhaustive-deps
  return S;
}

/* a little more than the view is drawn, so a drag does not show a bare edge at once */
const AIR = 0.12;
export const StrikeCanvas = L.Layer.extend({
  initialize(look = {}) { this._look = look; this._S = null; },
  onAdd(map) {
    this._map = map;
    const pane = map.getPane('strikes') || map.createPane('strikes');
    pane.style.zIndex = 640; pane.style.pointerEvents = 'none';                // over the risk, under the place names
    this._c = L.DomUtil.create('canvas', 'leaflet-zoom-hide sx-strikes', pane);
    this._c.style.position = 'absolute';
    map.on('moveend zoomend resize viewreset', this._draw, this);
    this._draw();
  },
  onRemove(map) { map.off('moveend zoomend resize viewreset', this._draw, this); L.DomUtil.remove(this._c); this._map = null; },
  set(S, look) { this._S = S; if (look) this._look = look; this._draw(); return this; },
  _draw() {
    const map = this._map, c = this._c;
    if (!map || !c) return;
    const size = map.getSize(), dpr = Math.min(window.devicePixelRatio || 1, 2), px = Math.round(size.x * AIR), py = Math.round(size.y * AIR);
    const W = size.x + 2 * px, H = size.y + 2 * py;
    L.DomUtil.setPosition(c, map.containerPointToLayerPoint([-px, -py]));
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); c.style.width = `${W}px`; c.style.height = `${H}px`; }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!this._S?.t?.length) return;
    const k = 256 * map.getZoomScale(map.getZoom(), 0), at = map.latLngToContainerPoint([0, 0]);  // the web map's middle, 0.5 from its west and its north
    paintStrikes(ctx, this._S, { ax: k, bx: at.x + px - k / 2, ay: k, by: at.y + py - k / 2 }, { W, H, ...this._look });
  },
});

/** Keep a map's strike layer in step with the strikes (null: none). `mapRef` is a ref to the Leaflet map, or the map. */
export function useStrikeLayer(mapRef, S, look = null, ready = true) {
  const [layer] = useState(() => ({ at: null, on: null }));
  useEffect(() => {
    const m = mapRef && 'current' in mapRef ? mapRef.current : mapRef;
    if (!m || !ready) return;
    if (!S) { layer.at?.remove(); layer.at = null; return; }
    if (layer.on !== m) { layer.at?.remove(); layer.at = null; layer.on = m; }
    if (!layer.at) layer.at = new StrikeCanvas(look || {}).addTo(m);
    layer.at.set(S, look || undefined);
  }, [S, look, ready]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The strikes inside an SVG drawn over a map (TCM V3's pages). `projector` as TCMLeafletBase gives it; `colour` one
    colour for all, or none for the shades by time; `from` and `to` (ms) leave only the strikes of a step. */
export function StrikeMarks({ projector, S, colour = null, edge = 'rgba(8,14,28,0.92)', from, to }) {
  if (!projector || !S?.t.length) return null;
  const T = projectorTransform(projector.project);
  return (
    <g pointerEvents="none">
      {strikePaths(S, T, { W: projector.size.x, H: projector.size.y, fill: colour ? () => colour : null, from, to })
        .map((g) => <path key={g.fill} d={g.d} fill={g.fill} stroke={edge || 'none'} strokeWidth={edge ? g.line : 0} strokeLinejoin="round" paintOrder="stroke" />)}
    </g>
  );
}
/** The three hours a step of TCM V3's animation or radar stands for: its own time to the next step's. */
export const stepWindow = (run, step, on) => {
  const t = run ? new Date(run).getTime() + step * 3 * 36e5 : NaN;
  return on && Number.isFinite(t) ? { from: t, to: t + 3 * 36e5 } : {};
};
