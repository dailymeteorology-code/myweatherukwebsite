/* The land behind the charts drawn by hand (synoptic chart, weather types, areas of interest, solar eclipse, monthly climate), from the
   site's own country outlines, in Mercator so that the shapes look right. A tool gets every country as an SVG path in the frame's pixels, and
   all of them in one (`landPathD`) for a <clipPath> that keeps a drawn area off the sea. */
import { landPaths } from './countryOutlines.js';

export const UK_AND_IRELAND = ['United Kingdom', 'Ireland', 'Isle of Man'];

/* Three frames: the UK and Ireland alone, as large as they go; with the sea and the land around, enough of it to put a low in; and from
   Iceland to Italy, for a full chart. The first shows only its own countries, the others all the land there is. */
export const MAP_EXTENTS = {
  'uk': { id: 'uk', label: 'UK & Ireland', bbox: { lonMin: -11.0, lonMax: 2.5, latMin: 49.5, latMax: 61.0 }, countries: UK_AND_IRELAND },
  'uk-france': { id: 'uk-france', label: 'UK + N France + Atlantic', bbox: { lonMin: -18.0, lonMax: 8.0, latMin: 47.0, latMax: 62.0 } },
  'nw-europe': { id: 'nw-europe', label: 'NW Europe + Atlantic', bbox: { lonMin: -32.0, lonMax: 20.0, latMin: 42.0, latMax: 68.0 } },
};
export const EXTENT_LIST = Object.values(MAP_EXTENTS);

/* what earlier versions kept of the outlines they fetched took a good part of what a browser lets the site keep */
try { for (const k of Object.keys(localStorage)) if (/^(synoptic_rings|uk_coastline)_v1_/.test(k)) localStorage.removeItem(k); } catch { /* no storage */ }

const D = 180 / Math.PI;
const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + lat / D / 2)) * D;             // in degrees, as the longitudes
const invMercY = (y) => (2 * Math.atan(Math.exp(y / D)) - Math.PI / 2) * D;

/* The box is made to fit the frame by its tighter side and centred in it: stretched to fill it, Britain came out visibly fat. */
function fit({ bbox, viewW, viewH }) {
  const top = mercY(bbox.latMax), wide = bbox.lonMax - bbox.lonMin, tall = top - mercY(bbox.latMin), s = Math.min(viewW / wide, viewH / tall);
  return { top, s, x0: (viewW - wide * s) / 2, y0: (viewH - tall * s) / 2 };
}
/** (lon, lat) -> [x, y] in the frame's pixels. */
export function makeProjector(frame) {
  const { top, s, x0, y0 } = fit(frame), { lonMin } = frame.bbox;
  return (lon, lat) => [x0 + (lon - lonMin) * s, y0 + (top - mercY(lat)) * s];
}
/** (x, y) in the frame's pixels -> [lon, lat]. */
export function makeInverseProjector(frame) {
  const { top, s, x0, y0 } = fit(frame), { lonMin } = frame.bbox;
  return (x, y) => [lonMin + (x - x0) / s, invMercY(top - (y - y0) / s)];
}

/** The land of a frame { bbox, viewW, viewH }: { paths, landPathD, project, unproject }. */
export async function loadLand(frame, countries = null) {
  const project = makeProjector(frame), unproject = makeInverseProjector(frame);
  const [w, n] = unproject(0, 0), [e, s] = unproject(frame.viewW, frame.viewH);
  const paths = await landPaths({ project, box: { w, s, e, n }, names: countries });
  return { paths, landPathD: paths.join(' '), project, unproject };
}
export function loadSynopticGeo({ extent = 'uk', viewW, viewH }) {
  const { bbox, countries } = MAP_EXTENTS[extent] || MAP_EXTENTS.uk;
  return loadLand({ bbox, viewW, viewH }, countries);
}
