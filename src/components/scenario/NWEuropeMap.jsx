/**
 * Base maps for the Scenario Forecast boards: black sea, white land, thin grey
 * country borders (the MyWeather scenario-board look), in two views that share
 * one frame size so the board layout never changes:
 *
 *   nweu — Iceland to Scandinavia, the Atlantic to central Europe
 *   uk   — the British Isles filling the height of the frame
 *
 * Both are Mercator, so shapes stay true. Drawings are stored in lon/lat and
 * projected through the active view, which is what lets the user switch views
 * without anything moving off its place.
 */
import React, { useEffect, useState } from 'react';
import { landPaths } from '@/lib/countryOutlines';

export const VIEW_W = 600, VIEW_H = 540;
const D2R = Math.PI / 180;
const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * D2R) / 2));
const invMercY = (y) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / D2R;

/** A view centred on lonC spanning latMin..latMax; the longitude span follows from the frame's aspect. */
function makeView(id, label, lonC, latMin, latMax) {
  const yTop = mercY(latMax), yBot = mercY(latMin);
  const lonSpan = ((yTop - yBot) * VIEW_W) / VIEW_H / D2R;
  const bbox = { lonMin: lonC - lonSpan / 2, lonMax: lonC + lonSpan / 2, latMin, latMax };
  return {
    id, label, bbox,
    project: (lon, lat) => [((lon - bbox.lonMin) / lonSpan) * VIEW_W, ((yTop - mercY(lat)) / (yTop - yBot)) * VIEW_H],
    unproject: (x, y) => [bbox.lonMin + (x / VIEW_W) * lonSpan, invMercY(yTop - (y / VIEW_H) * (yTop - yBot))],
  };
}

export const VIEWS = {
  nweu: makeView('nweu', 'NW Europe', 1.5, 46.5, 71.5),
  uk: makeView('uk', 'UK', -3.6, 49.4, 61.1),
};

/** The frame boards were saved in before drawings were stored in lon/lat (0..1 of a 600-wide map). */
export function legacyToGeo([nx, ny]) {
  const b = { lonMin: -28, lonMax: 20, latMin: 44, latMax: 64 };
  const yTop = mercY(b.latMax), yBot = mercY(b.latMin);
  return [b.lonMin + nx * (b.lonMax - b.lonMin), invMercY(yTop - ny * (yTop - yBot))];
}

const drawn = new Map();                                       // the views' land, once worked out
/** Land outlines for a view, projected (null until loaded). */
export function useLandPaths(view) {
  const [paths, setPaths] = useState(() => drawn.get(view.id) || null);
  useEffect(() => {
    let live = true;
    if (drawn.has(view.id)) { setPaths(drawn.get(view.id)); return undefined; }
    const { lonMin: w, lonMax: e, latMin: s, latMax: n } = view.bbox;
    landPaths({ project: view.project, box: { w, s, e, n } }).then((p) => { drawn.set(view.id, p); if (live) setPaths(p); });
    return () => { live = false; };
  }, [view]);
  return paths;
}

export default function NWEuropeMap({ view = VIEWS.nweu }) {
  const paths = useLandPaths(view);
  return (
    <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} preserveAspectRatio="xMidYMid meet"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
      <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill="#151515" />
      {paths && (
        <g fill="#ffffff" stroke="#b8b8b8" strokeWidth={view.id === 'uk' ? 0.8 : 0.55} strokeLinejoin="round">
          {paths.map((d, i) => <path key={i} d={d} />)}
        </g>
      )}
    </svg>
  );
}
