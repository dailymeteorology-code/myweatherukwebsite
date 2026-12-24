/**
 * The maps an outlook is made of (server/tcmOutlook.js), and what a real chance is on each: the numbers below are the whole definition.
 *
 * THE UK AND IRELAND: a graphic when the chance of lightning within 25 miles is `from` or more over at least `km2` of land, or the risk over
 * land is Marginal or higher. On 41 to 43 days of 19 October to 21 December 2026 (each week from an equation fitted without it) that makes a
 * graphic for 16 of the days themselves, 17 of the days before and 20 two days before, with lightning over land on 13, 14 and 15 of them, and
 * for every day whose lightning reached 8,000 km2 of land (10, 8 and 9). The rule until 24 December 2026, 15 % over 2,000 km2, made 11, 10 and
 * 9 with 10, 9 and 8 right, and had none for 2, 2 and 3 of those larger days.
 *
 * EUROPE (24 Dec 2026, the user: "introduce a European graphic, but have it only show in the broad region where the thunderstorm event is
 * happening, not to show the whole of Europe"): there is thunder somewhere in Europe on almost every day, so a graphic needs an event: a
 * Marginal or higher risk over `event` of land (about the size of Wales). It shows the part of the map that event is in (`frame`), and its
 * level, its times, its hazards and its words are those of that part; a risk elsewhere is named in one sentence. Its areas are drawn as
 * broadly on the graphic as the UK's are. The storm model's own map reaches from the Sahel to the Arctic since the end of December 2026:
 * the outlook looks at Europe's `part` of it, or a storm over Chad would be the event of the day.
 */
import { BROAD } from './shapes.js';
import { regionsIn, townNear, ukGeo } from './ukPlaces.js';
import { countriesIn, euGeo, frameOf, landsUnder, placeNear } from './euPlaces.js';
import { EUROPE_PART } from '../../src/lib/novaAreas.js';

export const MAPS = {
  uk: {
    id: 'uk', product: 'main', geo: ukGeo, named: regionsIn, near: townNear, broad: BROAD,
    from: 0.08, km2: 500, level: 1,
    sea: [35, 110],                 // the areas run out over the sea this far as they are (km), and are gone by the second
    coast: 40, shore: 12,           // the chance on the coasts counts this far out, then less over as much again; the hazards' within `shore` of land
    peak: 200,                      // "up to": reached over this much ground (km2), not in one cell
    soft: [1, 2], block: 2,         // cells the risk and the chance are smoothed over; cells a side to one of the timeline's
  },
  europe: {
    id: 'europe', product: 'europe', geo: euGeo, named: countriesIn, near: placeNear,
    broad: { close: 60, grow: 25, thin: 55, widen: 22, round: 50, inside: 20, least: [9000, 5000, 4000, 4000, 4000, 4000], hole: 45000, gap: 32 },
    part: EUROPE_PART,
    from: 0.15, km2: 5000, level: 2, event: 20000, sea: [200, 350], coast: 60, shore: 30, peak: 1000, soft: [1, 1], block: 1,
    frame: frameOf, lands: landsUnder,
  },
};
