/* The Scenarios graphic in words (29 Dec 2026): what each scenario's card says, and whether it gains or loses support. The figures are the
   server's (tools/modeldata/mdata/day_scenarios.py); every sentence can be written over in the studio. */

/** Points of a hundred that a scenario's share must move from one run to the next to count as more than chance. */
export const SAME_WITHIN = 5;

export const RANKS = ['Most likely', 'Less likely', 'Least likely'];

/** The names of the three by their shares, highest first. Shares that are equal are not told apart. */
export function rankNames(pcts) {
  const [a, b, c] = pcts;
  if (a === b && b === c) return ['Equally likely', 'Equally likely', 'Equally likely'];
  if (a === b) return ['Joint most likely', 'Joint most likely', 'Least likely'];
  if (b === c) return ['Most likely', 'Joint least likely', 'Joint least likely'];
  return RANKS;
}

/** Whether a scenario gains or loses support since the run before: { id, label, detail }. `change` is in points of a hundred, `was` the share then
    (told where the two make the share on the card; with a model missing from the run before, the change is). */
export function supportOf({ change, was, pct }) {
  if (change == null) return { id: 'none', label: 'Support not known', detail: 'no run before to compare' };
  const id = Math.abs(change) < SAME_WITHIN ? 'same' : change > 0 ? 'gaining' : 'losing';
  const detail = pct - change === was ? `was ${was}% in the last run` : `${change > 0 ? 'up' : 'down'} ${Math.abs(change)} points on the last run`;
  return { id, label: { same: 'Same support', gaining: 'Gaining support', losing: 'Losing support' }[id], detail };
}

const NAMES = { n_scotland: 'northern Scotland', s_scotland: 'southern Scotland', n_ireland: 'Northern Ireland', n_england: 'northern England', wales: 'Wales', midlands: 'the Midlands',
  e_england: 'East Anglia', sw_england: 'southwest England', se_england: 'southeast England' };
const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
/* neighbours told in fewer words */
function places(ids) {
  let left = [...ids];
  const out = [], join = (parts, name) => { if (parts.every((p) => left.includes(p))) { left = left.filter((p) => !parts.includes(p)); out.push(name); } };
  if (ids.length >= 8) return 'much of the UK';
  join(['n_england', 'midlands', 'e_england', 'sw_england', 'se_england'], 'England');
  join(['n_scotland', 's_scotland'], 'Scotland');
  join(['sw_england', 'se_england', 'e_england'], 'southern England');
  return list([...out, ...left.map((p) => NAMES[p])]);
}
const uk = (o) => Object.entries(o || {}).filter(([k]) => NAMES[k]);
const top = (o, least, most = 3) => uk(o).filter(([, v]) => v >= least).sort((a, b) => b[1] - a[1]).slice(0, most).map(([k]) => k);
const start = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/* the track's latitude where it crosses a meridian, null where it does not reach it */
function latAt(track, lon) {
  for (let i = 1; i < track.length; i += 1) {
    const a = track[i - 1], b = track[i];
    if (a.lon !== b.lon && (a.lon - lon) * (b.lon - lon) <= 0) return a.lat + ((b.lat - a.lat) * (lon - a.lon)) / (b.lon - a.lon);
  }
  return null;
}

/** Where the low goes, in a few words. */
export function trackWords(card) {
  const { low, track } = card;
  if (!low) return 'No single low near the UK';
  if (low.lon < -9) return `Slower: the low is still ${low.lat < 50 ? 'southwest' : low.lat > 58 ? 'northwest' : 'west'} of Ireland`;
  const lat = latAt(track, -2.5);
  if (lat == null) return low.lon > 3 ? 'The low stays over the North Sea' : `The low stays ${low.lat > 58.7 ? 'north' : low.lat < 50 ? 'south' : 'west'} of the UK`;
  if (lat > 59.2) return 'The low passes north of Scotland';
  if (lat > 56.8) return 'The low crosses northern Scotland';
  if (lat > 55) return 'The low crosses southern Scotland';
  if (lat > 53.4) return 'The low crosses northern England';
  if (lat > 52) return 'The low crosses Wales and the Midlands';
  if (lat > 50.8) return 'The low crosses southern England';
  if (lat > 49.4) return 'The low runs along the Channel';
  return 'The low passes south, over France';
}

/** What it brings the UK, in two short sentences at most. */
export function effectWords(card) {
  const { gust, snow, rain } = card.regions || {}, out = [];
  const likely = top(snow, 50, 4), possible = top(snow, 30, 9).filter((k) => !likely.includes(k)).slice(0, 2);
  if (likely.length) out.push(`Snow likely in ${places(likely)}${likely.length < 3 && possible.length ? `, possible in ${places(possible)}` : ''}.`);
  else if (possible.length) out.push(`Snow possible in ${places(possible)}.`);
  const strong = uk(gust).sort((a, b) => b[1] - a[1])[0];
  if (strong && strong[1] >= 45) {
    const where = top(gust, Math.max(45, strong[1] - 8), 2), speed = Math.round(strong[1] / 5) * 5;
    out.push(`${strong[1] >= 70 ? 'Damaging gusts' : strong[1] >= 55 ? 'Strong gusts' : 'Windy, with gusts'} near ${speed} mph in ${places(where)}.`);
  }
  const wet = top(rain, 20, 2);
  if (out.length < 2 && wet.length) out.push(`Heavy rain in ${places(wet)}.`);
  if (out.length < 2 && !likely.length && !possible.length && snow) out.push('Little or no snow.');
  if (out.length < 2 && strong && strong[1] < 45) out.push('No strong winds for the UK.');
  return start(out.slice(0, 2).join(' '));
}

/** What the three are made from, in one line: "171 forecasts: ECMWF 12Z, …". */
const SHORT = { ecmwf_ens: 'ECMWF', aifs_ens: 'ECMWF AI', gefs: 'GFS', icon_eps: 'ICON' };
export const modelName = (id) => SHORT[id] || id;
const day = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const hour = (iso) => `${iso.slice(11, 13)}Z`;
export function sourceWords(data) {
  const same = new Set(data.models.map((m) => m.run.slice(0, 10))).size === 1;
  const runs = data.models.map((m) => `${modelName(m.id)} ${hour(m.run)}${same ? '' : ` ${day(m.run)}`}`);
  return `${data.members} forecasts from ${list(runs)}${same ? `, ${day(data.models[0].run)}` : ''}`;
}

/** "Friday 1 January 2027" */
export const dayWords = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).replace(',', '');
