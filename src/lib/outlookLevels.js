/* The risk levels of the thunderstorm outlooks drawn by hand. They are stored under older names; their maps have long printed TSTM, MRGL,
   SLGT, ENH, MDT and HIGH, the levels of the TCM NOVA maps (lib/stormRisk), and since 28 Dec 2026 the words beside them, Settings and the
   emails say the same: a stored "Marginal" is a Slight risk. From the lowest to the highest. */
export const OUTLOOK_LEVELS = [
  { stored: 'Very Low', name: 'General thunderstorms', word: 'Low' },
  { stored: 'Low', name: 'Marginal', word: 'Marginal' },
  { stored: 'Marginal', name: 'Slight', word: 'Slight' },
  { stored: 'Slight', name: 'Enhanced', word: 'Enhanced' },
  { stored: 'Moderate', name: 'Moderate', word: 'Moderate' },
  { stored: 'High', name: 'High', word: 'High' },
  { stored: 'Severe', name: 'Severe', word: 'Severe' },
];
const BY = Object.fromEntries(OUTLOOK_LEVELS.map((l) => [l.stored, l]));
/** What a stored level is called ("Marginal" -> "Slight"). */
export const outlookLevelName = (stored) => BY[stored]?.name || (stored === 'Conditional Severe' ? 'Conditional severe' : stored);
/** Its one word, for "a … risk of thunderstorms". */
export const outlookLevelWord = (stored) => BY[stored]?.word || stored;
