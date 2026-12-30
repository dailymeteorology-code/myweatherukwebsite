/* The weather warnings that cover ONE place, for its page: the Met Office's and our own.
 *
 * The Met Office's are read, parsed and kept by the server (entity: CachedWarnings), with the real polygons it draws on its own map.
 * Nothing here fetches anything from the Met Office: it reads that list and answers one question: is this town inside any of those shapes,
 * and when.
 *
 * Region and county names are deliberately NOT used as a fallback for the Met Office's. A warning's county list is far coarser than its
 * polygon, so falling back to it would tell somebody in a county's far corner that they are warned when the shape plainly misses them.
 */
import { mwuk } from '@/api/mwuk';
import { areaOf, insideGeometries, isWithdrawn, placesNamed, rankOf, spanOf, stillTheirs } from '@/lib/warningRules';
import { outlinesOf } from '@/lib/ukWarningAreas';

const SEVERITY_COLOUR = { Yellow: '#facc15', Amber: '#f97316', Red: '#ef4444' };

/** As the page shows one: `headline` its one line, `description` the full text, `startMs` and `endMs` null where it is open-ended. */
function shown(w, { id, headline, description, whatToExpect = [], area = null, isManual = false }) {
  const [from, to] = spanOf(w);
  return {
    id: id || `${w.type}-${w.severity}-${from}`,
    type: w.type || 'Weather',
    severity: w.severity || 'Yellow',
    colour: SEVERITY_COLOUR[w.severity] || SEVERITY_COLOUR.Yellow,
    headline: headline || '',
    description: description || '',
    whatToExpect,
    area,                                       // its outlines, for the map; null for the whole of the UK
    validFrom: w.validFrom ?? w.valid_from ?? null,
    validTo: w.validTo ?? w.valid_to ?? null,
    startMs: Number.isFinite(from) ? from : null,
    endMs: Number.isFinite(to) ? to : null,
    isManual,
  };
}

/* One of our own covers the place when it lies in its drawing, or, with none, in one of the places it names. With neither (or with names
   nobody knows) it is for the whole of the UK: the nationwide wildfire alert, which the Met Office does not issue. */
async function oursHere(w, lat, lon) {
  const area = areaOf(w) || await outlinesOf(placesNamed(w));
  return { area, covers: area ? insideGeometries(area, lat, lon) : true };
}

/**
 * Every warning, in force or still to come, whose area holds this point: the most serious first. One of ours takes over from the Met
 * Office's only where it says at least as much (lib/warningRules.js), as on the map and the home page. Null when the list could not be read.
 */
export async function fetchAllWarningsForPoint(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
  const now = Date.now();
  const [records, rows] = await Promise.all([
    mwuk.entities.CachedWarnings.list('-fetched_at', 1).catch(() => null),
    mwuk.entities.ManualWarning.list().catch(() => []),
  ]);
  if (!records) return null;
  const stands = (w) => !isWithdrawn(w) && spanOf(w)[1] > now;
  const own = (rows || []).filter((w) => w.is_published !== false && stands(w));
  const met = stillTheirs((records[0]?.all_warnings || []).filter(stands), own, now)
    .filter((w) => insideGeometries(areaOf(w), lat, lon))
    .map((w) => shown(w, {
      id: w.id || w.warningId, headline: w.headline || w.description, description: w.furtherDetails || (w.headline ? w.description : ''),
      whatToExpect: Array.isArray(w.whatToExpect) ? w.whatToExpect : [], area: areaOf(w),
    }));
  const here = await Promise.all(own.map((w) => oursHere(w, lat, lon)));
  const mine = own.flatMap((w, i) => (here[i].covers ? [shown(w, { id: w.id, headline: w.title, description: w.description, area: here[i].area, isManual: true })] : []));
  return [...met, ...mine].sort((a, b) => rankOf(b) - rankOf(a) || (a.startMs ?? 0) - (b.startMs ?? 0));
}
