/* TCM NOVA's nightly calibration in plain words. Every sentence on its page (components/tcm/NightlyCalibration.jsx) is made here from
   the night's own numbers, which the server's job writes (tools/tcm-nova/nova/nightly/, /api/nova/nightly): how the day's maps
   did, which numbers were changed and in which line, what each does to a chance, and whether it helps. */

/** The parts of the page: the UK's equation, and the few numbers Europe and Hyper-Short have on top of their own fits. */
export const PARTS = [['main', 'UK and Ireland'], ['europe', 'Europe and North Africa'], ['hyper', 'Hyper-Short']];
export const partOf = (product) => (product === 'europe' || product === 'hyper' ? product : 'main');

/* what each number is, in the order of the file. One rule holds for them all: a higher number, higher chances where it applies */
export const NUMBERS = {
  const: ['Starting point', 'Where every chance begins, before the weather is read.'],
  low: ['Cold-air storm index', 'Cold, showery weather that has little storm energy.'],
  'low*cold': ['Cold-air index, very cold aloft', 'The index’s extra weight when it is very cold 5 km up.'],
  flash20warm: ['Lightning in the UKV, close by', 'The lightning the UKV model itself forecasts within 20 km, in milder air.'],
  flash80warm: ['Lightning in the UKV, wider area', 'The lightning the UKV model itself forecasts within 80 km, in milder air.'],
  nouk: ['Beyond the UKV', 'The starting point more than 54 hours ahead, where the UKV’s lightning ends.'],
  'low*nouk': ['Cold-air index, beyond the UKV', 'The index’s extra weight more than 54 hours ahead.'],
  lead: ['Further ahead', 'How chances change with every two days ahead.'],
  'low*lead': ['Cold-air index, further ahead', 'How its weight changes with every two days ahead.'],
  'flash20warm*lead': ['Lightning in the UKV, further ahead', 'How its weight changes with every two days ahead.'],
  v5: ['General storm index', 'The classic ingredients together: energy, moisture, lift and wind shear.'],
  'v5*lead': ['General storm index, further ahead', 'How its weight changes with every two days ahead.'],
  cape: ['Storm energy (CAPE)', 'The energy in the air that storms feed on.'],
  'cape*lead': ['Storm energy, further ahead', 'How its weight changes with every two days ahead.'],
};
const TRIMS = {
  level: ['Overall level', 'Raises or lowers every chance.'],
  later: ['Further ahead', 'Raises or lowers chances the further ahead a map is.'],
  sharp: ['Contrast', 'Above 1, high chances get higher and low ones lower.'],
  africa: ['North Africa', 'Raises or lowers the chances there only.'],
  mediterranean: ['The Mediterranean', 'Raises or lowers the chances there only.'],
  north: ['The north and the Atlantic', 'Raises or lowers the chances there only.'],
};

/* the everyday weather a change is shown on (nova/nightly/tell.py), the likeliest to move first */
const CASES = {
  showers: ['Cold showers under very cold air', '18 hours ahead'],
  two_days: ['Cold showers', '2 days ahead'],
  front: ['A cold front', '12 hours ahead'],
  far: ['Cold and unsettled', '3½ days ahead'],
  summer: ['A hot, humid summer day', '15 hours ahead'],
  quiet: ['A quiet day', '1 day ahead'],
};
const PLACES = { mediterranean: 'the Mediterranean', africa: 'North Africa', north: 'the north and the Atlantic' };
const AHEAD = { 2: '2 hours ahead', 12: '12 hours ahead', 24: '1 day ahead', 72: '3 days ahead' };

const MODELS = { ukv: 'UKV', icon_d2: 'ICON-D2', icon_eu: 'ICON-EU', ifs: 'ECMWF IFS', aifs: 'ECMWF AIFS', mo_global: 'Met Office Global', gfs: 'GFS' };

/** A chance (0 to 1) as a percentage, to a tenth: what a night does to a chance is a matter of tenths. */
export const percent = (v) => (v == null ? '–' : `${(v * 100).toFixed(1)}%`);
/** The same in as few digits as say something. */
export const short = (v) => { if (v == null) return '–'; const p = v * 100; return p > 0 && p < 0.1 ? 'under 0.1%' : `${p < 10 ? Number(p.toFixed(1)) : Math.round(p)}%`; };
const count = (n) => Number(n || 0).toLocaleString('en-GB');
const changedOf = (a, b) => Object.keys(b || a || {}).filter((k) => (a?.[k] ?? null) !== (b?.[k] ?? null));

/** The night's part for one of PARTS, whatever its shape in the file: { use, why, part, days, cases, changed, record }. */
export function sideOf(night, part) {
  const uk = part === 'main', x = uk ? night.uk : night.trims?.[part], key = uk ? 'uk' : part;
  return { ...x, key, changed: x ? changedOf(x.before, x.after) : [], maps: night.maps?.[part], record: night.record?.[key] || { better: 0, days: 0 }, scores: night.scores?.[key] };
}

/* how far the everyday chances moved, all together: 0.05 = up by a twentieth */
const SPLIT = 0.1;                                         // where the maps showed a real risk: a chance of 10 % or more
/* how often lightning came against what was said, only where the maps gave SPLIT or more; null when that was hardly anywhere */
const riskAreas = (m) => { const s = (m.steps || []).filter((x) => x.from >= SPLIT && x.n), sum = (f) => s.reduce((a, x) => a + f(x), 0), n = sum((x) => x.n), said = sum((x) => x.n * x.said); return n >= 200 && said > 0 ? sum((x) => x.n * x.came) / said : null; };
const moved = (cases) => { const l = (cases || []).map((c) => Math.log(Math.max(c.after, 1e-4) / Math.max(c.before, 1e-4))); return l.length ? Math.expm1(l.reduce((a, b) => a + b, 0) / l.length) : 0; };

/** The sentences on top: how the day went, and what was done about it. Where the two point opposite ways (less lightning than said, and still higher
    chances), why: the maps were too low just where they showed a risk, or the other days since the start say so. */
export function headline(night, part) {
  const s = sideOf(night, part), m = s.maps;
  if (!m?.maps || (s.why && !m.struck && !m.all?.n)) return ['No maps of that day could be checked.', 'Nothing was changed.'];
  const { said, came } = m.all, any = night.lightning?.[part === 'europe' ? 'europe' : 'uk'];
  const went = !m.struck ? (any ? 'No lightning came at the times of these maps.' : 'No lightning came.') : came > said * 1.15 ? 'Lightning came more often than the maps had said.'
    : came < said * 0.87 ? 'Lightning came less often than the maps had said.' : 'Lightning came about as often as the maps had said.';
  if (s.why) return [went, 'Nothing was changed: these maps were too short a look ahead to learn from.'];
  if (s.use === 'trial') return [went, 'Nothing is changed yet: what it learned is still on trial.'];
  if (s.use === 'first') return [went, 'The numbers go back towards the first ones, which have done better lately.'];
  const by = moved(s.cases);
  if (!s.changed.length || Math.abs(by) < 0.003) return [went, 'Storm chances stay almost as they were.'];
  if (s.part < 1) return [went, by > 0 ? 'Storm chances go up, by as much as one night is allowed to change them.' : 'Storm chances go down, by as much as one night is allowed to change them.'];
  const little = Math.abs(by) < 0.05, did = by > 0 ? (little ? 'Storm chances go up a little.' : 'Storm chances go up.') : little ? 'Storm chances go down a little.' : 'Storm chances go down.';
  const less = m.struck && came < said * 0.87, more = m.struck && came > said * 1.15, there = riskAreas(m);
  if (less && by > 0 && there > 1.05) return ['Lightning came less often than the maps had said overall, but more often where they gave 10% or more.', did];
  if (more && by < 0 && there != null && there < 0.95) return ['Lightning came more often than the maps had said overall, but less often where they gave 10% or more.', did];
  if ((less && by > 0) || (more && by < 0)) return [went, did, s.days > 1 ? `The numbers follow all ${s.days} days since the calibration began, not this one alone.` : null].filter(Boolean);
  return [went, did];
}

/** The line under it: what was looked at. */
export function basis(night, part) {
  const m = night.maps?.[part], n = part === 'main' || part === 'hyper' ? night.lightning?.uk : night.lightning?.europe, off = night.lightning?.hours_missing;
  if (!m?.maps) return [];
  return [
    m.maps === 1 ? (n ? `One map was checked against the day’s ${count(n)} lightning strikes.` : 'One map was checked. No lightning was recorded.')
      : n === 1 ? `${count(m.maps)} maps were checked against the one lightning strike of the day.` : n ? `${count(m.maps)} maps were checked against the day’s ${count(n)} lightning strikes.` : `${count(m.maps)} maps were checked. No lightning was recorded.`,
    off ? (off === 1 ? 'The lightning network was down for an hour. Maps of that hour are left out.' : `The lightning network was down for ${off} hours. Maps of those hours are left out.`) : null,
  ].filter(Boolean);
}

/** The three figures of the day. */
export function figures(night, part) {
  const m = night.maps?.[part];
  if (!m?.all?.n) return [];
  return [
    { value: m.struck ? `${Math.round(m.with_a_risk * 100)}%` : '–', text: m.struck ? 'of the places lightning reached had a risk on the map' : 'No place was reached by lightning' },
    { value: short(m.all.said), text: 'was the average chance on the maps' },
    { value: short(m.all.came), text: 'of places had lightning' },
  ];
}

const FROM = [0, 0.005, 0.03, 0.1, 0.2, 0.4, 0.6, 0.8];
const RANGE = ['Under 0.5%', '0.5 to 3%', '3 to 10%', '10 to 20%', '20 to 40%', '40 to 60%', '60 to 80%', 'Over 80%'];
/** The chart's rows: what the maps said, in steps, and how often lightning came there. A step few places were in says little. */
export function steps(night, part) {
  return (night.maps?.[part]?.steps || []).map((s, i) => ({ ...s, name: RANGE[FROM.indexOf(s.from)] || RANGE[i], places: s.n === 1 ? '1 place' : `${count(s.n)} places`, few: s.n < 200 })).filter((s) => s.n >= 20);
}

/* where a trim's number is told: "Where the model gives 40%", "1 day ahead, North Africa" */
const place = (part, c) => ({ name: `Where the model gives ${Math.round(c.said * 100)}%`,
  when: part === 'europe' ? `${AHEAD[c.lead] || `${c.lead} hours ahead`}, ${PLACES[c.part] || 'central Europe'}` : AHEAD[c.lead] || `${c.lead} hours ahead` });
/* before and after, and whether a tenth of a per cent can show it */
const pair = (c) => ({ before: c.before, after: c.after, same: percent(c.before) === percent(c.after) });

/** Every number of the part that changed, the one that does most first: its name, what it is, its line in the file before and after,
    and what it does on its own (`does.same`: less than a tenth of a per cent). */
export function numbersOf(night, part) {
  const s = sideOf(night, part), uk = part === 'main', words = uk ? NUMBERS : TRIMS, root = uk ? 'uk.' : `trim.${part}.`;
  const lines = Object.fromEntries((night.lines || []).filter((l) => l.key?.startsWith(root)).map((l) => [l.key.slice(root.length), l]));
  const size = (e) => (e ? Math.abs(Math.log(Math.max(e.after, 1e-4) / Math.max(e.before, 1e-4))) : 0);
  return [...s.changed].sort((p, q) => size(s.effects?.[q]) - size(s.effects?.[p])).map((k) => {
    const l = lines[k], e = s.effects?.[k], a = s.before?.[k] ?? null, b = s.after?.[k] ?? null;
    return { key: k, name: words[k]?.[0] || k, what: words[k]?.[1] || '', before: a, after: b, up: b > (a ?? (k === 'sharp' ? 1 : 0)),
      line: l?.line ?? null, was: l ? l.was : a == null ? null : `"${k}": ${a},`, is: l ? l.is : b == null ? null : `"${k}": ${b},`,
      does: e ? { ...(uk ? { name: CASES[e.id]?.[0] || e.id, when: CASES[e.id]?.[1] || '' } : place(part, e)), ...pair(e) } : null };
  });
}

/** What the changes come to together: everyday weather before and after. On trial: what they would come to. */
export function casesOf(night, part) {
  const s = sideOf(night, part);
  if (part === 'main') return Object.keys(CASES).map((id) => (s.cases || []).find((c) => c.id === id)).filter(Boolean).map((c) => ({ key: c.id, name: CASES[c.id][0], when: CASES[c.id][1], ...pair(c) }));
  return ((s.use === 'trial' && s.would_cases) || s.cases || []).map((c) => ({ key: `${c.lead}${c.said}${c.part}`, ...place(part, c), ...pair(c) }));
}

/* the hours ahead the models are marked for, each on its own (nova/weights.py) */
const SPAN = { 0: 'first 6 hours', 1: '6 to 24 hours ahead', 2: '1 to 3 days ahead', 3: 'over 3 days ahead' };
/** The file's lines that are the weather models' marks: how well each one's rain has matched the radar, and on how many days. */
export const recordLines = (night) => (night.lines || []).filter((l) => /^shares\.\d\.\w+\.(n|fss)$/.test(l.key || '') && l.is).map((l) => {
  const [, w, m, what] = l.key.split('.');
  return { ...l, name: `${MODELS[m] || m}, ${SPAN[w] || ''}`, what: what === 'n' ? 'Days counted' : 'Match with the radar’s rain (1 is perfect)' };
});

/** How much each weather model counts, 12 hours, a day and a half and three days ahead: [{ name, at: [{ now, was }] }], the first column's largest first. */
export function shares(night) {
  const a = night.shares?.before || {}, b = night.shares?.after || {}, leads = ['12', '36', '72'].filter((h) => b[h]);
  const all = [...new Set(leads.flatMap((h) => Object.keys(b[h])))];
  return all.map((k) => ({ key: k, name: MODELS[k] || k, at: leads.map((h) => ({ now: b[h][k] ?? null, was: a[h]?.[k] ?? null })) })).sort((x, y) => (y.at[0]?.now ?? 0) - (x.at[0]?.now ?? 0));
}
/** The models whose rain was closest to the radar's that day, best first. */
export function closest(night) {
  const s = {};
  for (const w of Object.values(night.shares?.marks || {})) { const v = Object.values(w), mean = v.reduce((p, q) => p + q, 0) / v.length; if (mean > 0.02) for (const [k, x] of Object.entries(w)) (s[k] ||= []).push(x / mean); }
  return Object.entries(s).filter(([, v]) => v.length > 1).map(([k, v]) => [MODELS[k] || k, v.reduce((p, q) => p + q, 0) / v.length]).sort((p, q) => q[1] - p[1]).slice(0, 2).map(([n]) => n);
}

/** Whether it helps, from the days since: a sentence. */
export function helps(night, part) {
  const { use, record: { better, days } } = sideOf(night, part), x = Math.abs(better * 100).toFixed(1);
  if (part === 'hyper' && use === 'trial') {
    return days < 2 ? 'What it learns is tried on the days that follow and used once it has made less error over five days or more.'
      : better >= 0.0005 ? `On trial for ${days} days: it would have made ${x}% less error so far. It is used from the fifth day on, if that holds.`
        : better <= -0.0005 ? `On trial for ${days} days: it would have made ${x}% more error, so it is not used.` : `On trial for ${days} days: it would have made no difference so far.`;
  }
  if (days < 5) return days < 2 ? 'Too early to tell: the first night has just been made.' : `Too early to tell: only ${days} nights so far.`;
  return better >= 0.0005 ? `Over the last ${days} days the learned numbers made ${x}% less error than the ones TCM NOVA began with.`
    : better <= -0.0005 ? `Over the last ${days} days the learned numbers made ${x}% more error than the ones TCM NOVA began with.`
      : `Over the last ${days} days the learned numbers did as well as the ones TCM NOVA began with.`;
}
/** Each night's gain in per cent, oldest first, for its chart: only days that were tried with numbers of an earlier night. */
export function gains(nights, part) {
  const key = part === 'main' ? 'uk' : part;
  return [...(nights || [])].reverse().filter((n) => n.loss?.[key]?.first && n.loss[key].learned != null).slice(1).map((n) => ({ name: shortDay(n.day), value: (1 - n.loss[key].learned / n.loss[key].first) * 100 }));
}

/* the test before it was switched on (docs/NIGHTLY.md): this autumn played back, each day with only what the days before it had taught.
   Weeks by their first day, and how much less error the learned numbers made, in per cent */
export const AUTUMN = {
  main: { better: 0.8, days: 38, good: 5, weeks: [['9 Nov', 1.0], ['16 Nov', 0.5], ['23 Nov', -5.4], ['30 Nov', 0.9], ['7 Dec', 2.7], ['14 Dec', 0.8], ['21 Dec', -2.2]] },
  europe: { better: 1.8, days: 45, good: 6, weeks: [['10 Nov', 1.4], ['17 Nov', 0.6], ['24 Nov', 3.9], ['1 Dec', 3.5], ['8 Dec', 0.8], ['15 Dec', 1.7], ['22 Dec', -1.0]] },
};
/** What is tried beside it every night. */
export const tried = (night) => (night.tried || []).map((t) => ({ key: t.way, name: t.way === 'recent' ? 'Learning mostly from the last ten days' : 'Letting the numbers move more freely',
  so: t.days < 5 ? 'too early to tell' : Math.abs(t.better) < 0.0005 ? 'no difference so far' : t.better > 0 ? `${(t.better * 100).toFixed(1)}% less error so far` : `${(-t.better * 100).toFixed(1)}% more error so far` }));

const at = (day) => new Date(`${day}T12:00:00Z`);
export const shortDay = (day) => at(day).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
export const longDay = (day) => at(day).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
