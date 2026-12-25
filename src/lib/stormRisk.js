/* The risk levels of TCM NOVA's storm maps, in one place (23 Dec 2026, the user: "the TCM NOVA is most clearly over
   exaggerating risk and there are like weird like large blobs of high risk area"). The maps, the words beside them, the
   Location page, the day's check against the lightning and the server all take them from here.

   Until then a level was a chance of ANY lightning within 25 miles: "High" from 60 %, which a warm sea reaches on most
   winter days and a third of Europe on a summer's day. Official outlooks keep the upper levels for SEVERE storms, and so
   do these:

     TSTM  General thunderstorms   lightning is possible: a chance of 3 % or more
     MRGL  Marginal                lightning is fairly likely (40 %), or a small chance of severe storms (5 %)
     SLGT  Slight                  lightning is very likely (80 %), or severe storms are possible (15 %)
     ENH   Enhanced                severe storms are likelier: 30 %
     MDT   Moderate                                            45 %
     HIGH  High                                                60 %, a major outbreak

   Lightning alone never makes more than Slight. "Severe" is hail of 2 cm or more, damaging gusts or a tornado, all within
   25 miles of a place, in the three hours round a map's time or at any time of a whole day.

   Drawn over 434 past days (April 2021 to December 2025, every fourth day) High comes somewhere in Europe about once a year,
   Moderate five times and Enhanced some twenty times. On the UK's archived runs of autumn 2026 the general area held 97 % of
   the strikes of the day to come on a sixth of the map, and Marginal or higher 83 % of them on 1.4 % of it. A few big days have
   most of those strikes: with every day counted the same, the general area held 72 % (tools/tcm-nova/NOVA3.md). */

/* code, name and colour of each level; `word`: what it is called on a phone and on the Location page; `rule`: where it starts */
export const RISKS = [
  { key: 'TSTM', code: 'TSTM', name: 'General thunderstorms', word: 'Low', rgb: [125, 211, 252], colour: '#7dd3fc', means: 'Lightning is possible', rule: 'A 3% chance of lightning or more' },
  { key: 'MRGL', code: 'MRGL', name: 'Marginal', word: 'Marginal', rgb: [74, 222, 128], colour: '#4ade80', means: 'Lightning is fairly likely, or a small chance of severe storms', rule: 'A 40% chance of lightning, or 5% of a severe storm' },
  { key: 'SLGT', code: 'SLGT', name: 'Slight', word: 'Slight', rgb: [250, 204, 21], colour: '#facc15', means: 'Lightning is very likely, or severe storms are possible', rule: 'An 80% chance of lightning, or 15% of a severe storm' },
  { key: 'ENH', code: 'ENH', name: 'Enhanced', word: 'Enhanced', rgb: [251, 146, 60], colour: '#fb923c', means: 'Severe storms in several places', rule: 'A 30% chance of a severe storm' },
  { key: 'MDT', code: 'MDT', name: 'Moderate', word: 'Moderate', rgb: [239, 68, 68], colour: '#ef4444', means: 'Severe storms are likely', rule: 'A 45% chance of a severe storm' },
  { key: 'HIGH', code: 'HIGH', name: 'High', word: 'High', rgb: [192, 38, 211], colour: '#c026d3', means: 'A major outbreak of severe storms', rule: 'A 60% chance of a severe storm' },
];

/* the risk is one number: 1 where TSTM starts, 2 where MRGL does, up to 6 for HIGH. Between the starts it runs straight in
   the log odds of the chance, so that a map of it has smooth, evenly spaced outlines */
const LIGHTNING = [[0.01, 0], [0.03, 1], [0.4, 2], [0.8, 3], [0.995, 3.9]];
const SEVERE = [[0.005, 0], [0.02, 1], [0.05, 2], [0.15, 3], [0.3, 4], [0.45, 5], [0.6, 6], [0.9, 6.9]];
const odds = (p) => Math.log(p / (1 - p));
const rise = (steps) => {
  const s = steps.map(([p, r]) => [p, odds(p), r]);
  return (p) => {
    if (!(p > s[0][0])) return p === p ? 0 : NaN;                                                 // NaN stays: off the map
    for (let k = 1; k < s.length; k += 1) if (p < s[k][0]) return s[k - 1][2] + ((odds(p) - s[k - 1][1]) / (s[k][1] - s[k - 1][1])) * (s[k][2] - s[k - 1][2]);
    return s[s.length - 1][2];
  };
};
export const ofLightning = rise(LIGHTNING);
export const ofSevere = rise(SEVERE);

/** The risk (0 to 6.9) of a chance of lightning and of severe weather (0-1 each; without the second: 0). */
export const riskOf = (p, severe = 0) => Math.max(ofLightning(p), ofSevere(severe > 0 ? severe : 0));
/** The level of a risk: { key, name, word, rgb, colour, … }, or null below the first. */
export const levelOfRisk = (r) => (r >= 1 - 1e-6 ? RISKS[Math.min(RISKS.length, Math.floor(r + 1e-6)) - 1] : null);
/** The level of the chances as a page shows them, in whole per cent (0-100): "40%" is never called less than the key says. */
export const levelOfChances = (p, severe = 0) => levelOfRisk(riskOf(Math.round(p) / 100, Math.round(severe || 0) / 100));
/** A map of the risk from maps of the two chances. */
export function riskMap(p, severe) {
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 1) out[i] = riskOf(p[i], severe ? severe[i] : 0);
  return out;
}

/* as the server sends it: a byte a cell, 36 steps a level, 255 where the map says nothing */
export const RISK_DTYPE = 'risk8', PER_LEVEL = 36;
/** A chance (0 to 1) in per cent. No forecast is certain: from 95.5 on it is "more than 95". */
export const inPct = (p) => (p >= 0.955 ? '>95%' : `${Math.round(100 * p)}%`);
export const toByte = (r) => (r === r ? Math.min(254, Math.round(r * PER_LEVEL)) : 255);
export const fromByte = (b) => (b === 255 ? NaN : b / PER_LEVEL);
/** The ground a level must cover to name a whole day: a few cells do not make an outlook. */
export const NAMES_DAY_KM2 = { main: 500, mainh: 500, hyper: 500, europe: 2500, europeh: 2500 };
