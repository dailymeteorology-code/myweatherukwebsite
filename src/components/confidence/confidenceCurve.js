/* The Forecast Confidence Index's shared maths: the curves, where they cross, and the words.

   Used by the graph on the Weather Patterns page (SVG) and by the admin graphic (canvas), so both split
   green from red at exactly the same place. */

/** A smooth curve through daily values that never overshoots them (monotone cubic), sampled `n` times a day.
    -> [[x in days, value], ...] */
export function sampleCurve(vals, n = 24) {
  const N = vals.length;
  if (N < 2) return vals.map((v, i) => [i, v]);
  const d = [], m = [];
  for (let i = 0; i < N - 1; i++) d.push(vals[i + 1] - vals[i]);
  m[0] = d[0]; m[N - 1] = d[N - 2];
  for (let i = 1; i < N - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
  const out = [];
  for (let i = 0; i < N - 1; i++) {
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([i + t, (2 * t3 - 3 * t2 + 1) * vals[i] + (t3 - 2 * t2 + t) * m[i] + (3 * t2 - 2 * t3) * vals[i + 1] + (t3 - t2) * m[i + 1]]);
    }
  }
  out.push([N - 1, vals[N - 1]]);
  return out;
}

/** The index and average curves cut where they cross. -> [{ above, line: [[x, y]], base: [[x, y]] }], left to
    right; `base` is the average under the same stretch, so line + reversed base is the area between them. */
export function splitAtAverage(index, average) {
  const a = sampleCurve(index), b = sampleCurve(average);
  const parts = [];
  let cur = null;
  const open = (above, x, y) => { cur = { above, line: [[x, y]], base: [[x, y]] }; parts.push(cur); };
  for (let i = 0; i < a.length; i++) {
    const x = a[i][0], ya = a[i][1], yb = b[i][1], above = ya >= yb;
    if (!cur) { cur = { above, line: [], base: [] }; parts.push(cur); }
    else if (above !== cur.above) {
      const g0 = a[i - 1][1] - b[i - 1][1], g1 = ya - yb, t = g0 / (g0 - g1 || 1e-9);
      const cx = a[i - 1][0] + (x - a[i - 1][0]) * t, cy = a[i - 1][1] + (ya - a[i - 1][1]) * t;
      cur.line.push([cx, cy]); cur.base.push([cx, cy]);
      open(above, cx, cy);
    }
    cur.line.push([x, ya]); cur.base.push([x, yb]);
  }
  return parts;
}

/* ── words ──────────────────────────────────────────────────────────────── */

const NEAR = 3;                                    // points either side of the average that count as usual
const STATE = { up: 'higher than usual', same: 'close to usual', down: 'lower than usual' };
export const stateOf = (d) => (d.index - d.average > NEAR ? 'up' : d.index - d.average < -NEAR ? 'down' : 'same');
/** What a value means in a word ("Low confidence"). */
export const levelOf = (v) => (v >= 75 ? 'High' : v >= 50 ? 'Medium' : v >= 25 ? 'Low' : 'Very low');

export const longDay = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });

/* how far a day `g` points above the average is from what each word says */
const MISS = { up: (g) => Math.max(0, NEAR - g), same: (g) => Math.max(0, Math.abs(g) - NEAR), down: (g) => Math.max(0, NEAR + g) };

/** The days as at most three stretches of one state each, cut where the words miss the days by least
    (a stretch more has to be worth it, so small wobbles do not make the sentence longer). */
function stretches(days) {
  const gap = days.map((d) => d.index - d.average);
  let best = { miss: Infinity, st: [] };
  const from = (i, st, miss) => {
    if (miss >= best.miss) return;
    if (i === days.length) { best = { miss, st }; return; }
    for (const s of Object.keys(STATE)) {
      if (st[st.length - 1]?.s === s) continue;
      let m = miss + (st.length ? 2 : 0);
      for (let j = i; j < days.length; j++) {
        m += MISS[s](gap[j]);
        if (st.length < 2 || j === days.length - 1) from(j + 1, [...st, { s, days: days.slice(i, j + 1) }], m);
      }
    }
  };
  from(0, [], 0);
  return best.st;
}

/** One plain sentence about the days shown. */
export function confidenceSentence(days) {
  if (!days?.length) return '';
  const st = stretches(days), end = (x) => longDay(x.days[x.days.length - 1].date);
  if (st.length === 1) return `Confidence is ${STATE[st[0].s]} right through to ${end(st[0])}.`;
  if (st.length === 2) return `Confidence is ${STATE[st[0].s]} until ${end(st[0])}, then ${STATE[st[1].s]}.`;
  return `Confidence is ${STATE[st[0].s]} until ${end(st[0])}, ${STATE[st[1].s]} until ${end(st[1])}, then ${STATE[st[2].s]}.`;
}
