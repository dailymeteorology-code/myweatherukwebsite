/* How a typed name is compared with a place's: shared by the search of the UK and Ireland (placeSearch.js) and of the world
   (worldPlaces.js). Case, accents, apostrophes and hyphens make no difference, and "St" is "Saint". */
export const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[’'.,]/g, '').replace(/[-–/]/g, ' ').replace(/\bsaint\b/g, 'st').replace(/\s+/g, ' ').trim();

/** What kind of place it is, in points. */
export const KIND = { city: 30, town: 22, village: 12, suburb: 6, hamlet: 4, postcode: 40, other: 2 };

/** Optimal string alignment distance (Damerau-Levenshtein without repeated edits). */
export function osa(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
/** How well a name matches what was typed: 0 (not at all) to 100 (exactly). */
export function matchScore(q, n) {
  if (n === q) return 90;                                                  // a big town that starts so can still outrank a hamlet
  if (n.startsWith(q)) return 82 - Math.min(8, (n.length - q.length) * 0.15);
  if (n.split(' ').some((w, i) => i > 0 && w.startsWith(q))) return 62;
  if (q.length >= 4) {                                                     // a typo: well below any true match
    const d = osa(q, n.slice(0, q.length));
    if (d <= (q.length >= 7 ? 2 : 1)) return 34 - d * 8;
  }
  return 0;
}
