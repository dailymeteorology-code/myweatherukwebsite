/* What a warning says in figures, for its picture (30 Dec 2026, at the user's request: "if it is a storm mention it in, have like wind strengths,
   how much snow, how much rain and etc, depending on the warning type, then just a simple description").

   Nothing here is worked out or guessed: the figures are read from the warning's own text, where the Met Office writes them in much the same way
   every time ("2-5 cm above 200 m", "Peak gusts of 60-70 mph are possible in exposed areas"), each with the place or the chance the same clause
   gives it. A warning that names no amount has none here. */

/* the storms whose names are written without their accents in the Met Office's text */
const ACCENTS = { Eric: 'Éric' };
const NOT_NAMES = /^(Force|Surge|Overflow|Prediction|Damage|Conditions|Warning|Watch)$/;

/** The storm a warning names: "Storm Éric", or ''. */
export function stormOf(w) {
  const m = textOf(w).match(/\bStorm (\p{Lu}[\p{L}’'-]+)/u);
  return m && !NOT_NAMES.test(m[1]) ? `Storm ${ACCENTS[m[1]] || m[1]}` : '';
}
/* a warning's words: the live ones' and the archive's names for them, and our own warnings' */
const textOf = (w) => [w?.headline, w?.title, w?.description, w?.furtherDetails ?? w?.further_details, w?.isManual || w?.is_manual ? w?.impacts : ''].filter((t) => typeof t === 'string').join('\n');

/* what each kind of warning is measured in */
const KINDS = {
  snow: { unit: 'cm', noun: 'snow' }, rain: { unit: 'mm', noun: 'rain' }, wind: { unit: 'mph', noun: 'gusts' },
  sight: { unit: 'm', noun: 'visibility' }, heat: { unit: '°C', noun: 'temperature' },
};
function kindsFor(type) {
  const t = String(type || '').toLowerCase(), out = [];
  if (/wind|gale|storm/.test(t) && !/thunder/.test(t)) out.push('wind');
  if (/snow|ice|blizzard/.test(t)) out.push('snow');
  if (/rain|thunder|flood/.test(t)) out.push('rain');
  if (/thunder/.test(t)) out.push('wind');
  if (/fog|mist/.test(t)) out.push('sight');
  if (/heat|hot|cold/.test(t)) out.push('heat');
  return out;
}

const UNITS = { cm: '(?:cm|centimetres?)', mm: '(?:mm|millimetres?)', mph: '(?:mph|miles per hour)', m: '(?:m|metres?)', '°C': '(?:°\\s?C|C|degrees(?: celsius)?)' };
const BEFORE = '(?:\\b(no more than|not more than|up to|as much as|as high as|as low as|in excess of|more than|over|above|exceed(?:ing)?|at least|less than|below|under|around|about|near|nearly|close to)\\s+)?(?:to\\s+)?(?:down to\\s+)?(?:around\\s+)?';
const RANGE = '(-?\\d+(?:\\.\\d+)?)(?:\\s*(?:-|–|to|or)\\s*(\\d+(?:\\.\\d+)?))?\\s*';
/* where one amount's words end and the next one's begin */
const TURN = /;|,?\s+(?:with|whilst|while|whereas|but|although|though perhaps)\s|,?\s+and\s+(?:perhaps|possibly|up to|as much as|locally|even)\s/i;
const HEIGHT = /\b(?:above|over)\s+(?:about\s+|around\s+)?(\d+)(?:\s*(?:-|–|to)\s*(\d+))?\s*(?:m|metres)\b/i;

function valueOf(kind, word, a, b, after) {
  const { unit } = KINDS[kind], q = (word || '').toLowerCase(), top = b ?? a, n = (v) => String(v).replace('-', '−');
  const amount = `${b ? `${n(a)}–${n(b)}` : n(a)} ${unit}`, one = `${n(top)} ${unit}`;
  if (kind === 'sight') return /less than|below|under/.test(q) ? `Under ${n(a)} m` : /^\s*or less/i.test(after) ? `${n(a)} m or less` : `Down to ${n(a)} m`;
  if (/no more than|not more than|up to|as much as|as high as/.test(q)) return `Up to ${one}`;
  if (/excess|more than|over|above|exceed|at least/.test(q)) return /at least/.test(q) ? `At least ${amount}` : `Over ${amount}`;
  if (/less than|below|under/.test(q)) return `Under ${amount}`;
  return b || !q ? amount : `About ${amount}`;
}

/* the place or the time an amount is given for, in a few words */
function whereOf(before, after) {
  const time = after.match(/^[^.,]{0,28}?\b(?:in|within)\s+((?:less than |under )?(?:an|one|two|three|four|five|six|\d+)(?:\s*(?:-|–|to|or)\s*(?:two|three|four|five|six|\d+))?\s+hours?)\b/i);
  if (time) return { text: `in ${time[1].toLowerCase()}` };
  const up = after.match(HEIGHT) || before.match(HEIGHT);
  if (up) return { height: [Number(up[1]), Number(up[2] || up[1])] };
  const named = after.match(/\bover ((?:the )?\p{Lu}[\p{L}’'-]+(?: \p{Lu}[\p{L}’'-]+)*)/u);
  if (named) return { text: `over ${named[1]}` };
  const both = `${before} ${after}`;
  const said = [[/\bwettest\b/i, 'in the wettest spots'], [/\bexposed (hills|coasts|areas|locations|spots)\b/i, (m) => `${/hills|coasts/i.test(m[1]) ? 'on' : 'in'} exposed ${m[1].toLowerCase()}`],
    [/\bcoasts?\b/i, 'around coasts'], [/\bhigh(?:er)? (?:ground|routes)\b|\b(?:on|over|across) (?:the )?hills\b/i, 'on higher ground'], [/\blow(?:er)? levels\b/i, 'at lower levels'],
    [/\bmany areas\b/i, 'in many areas'], [/\bwidely\b|\bmost places\b/i, 'widely'], [/\binland\b/i, 'inland'], [/\blocally\b|\b(?:some|a few) (?:places|locations|spots)\b|\bin places\b/i, 'in places']];
  for (const [find, say] of said) { const m = both.match(find); if (m) return { text: typeof say === 'function' ? say(m) : say }; }
  return {};
}

/** The amounts in a warning's text, in the order it gives them: [{ kind, value: '2–5 cm', about: 'snow above 300 m', chance: true where the text
    calls it a small chance }], three at the most. */
export function factsOf(w, most = 3) {
  const found = [];
  for (const kind of kindsFor(w?.type)) {
    const { unit, noun } = KINDS[kind];
    for (const sentence of textOf(w).split(/(?<=[.!?])\s+(?=[\p{Lu}\d])|\n+/u)) {
      if (kind === 'sight' && !/visibilit/i.test(sentence)) continue;
      const find = new RegExp(`${BEFORE}(?<![\\d.])${RANGE}${UNITS[unit]}(?![\\w²³])`, 'giu'), hits = [...sentence.matchAll(find)];
      let from = 0;
      hits.forEach((m, i) => {
        const end = m.index + m[0].length, rest = sentence.slice(end, hits[i + 1]?.index ?? sentence.length), turn = rest.search(TURN);
        const after = turn >= 0 ? rest.slice(0, turn) : rest, before = sentence.slice(from, m.index);
        from = end + after.length;
        if (kind === 'wind' && /mean speed|average/i.test(before)) return;
        found.push({ kind, noun, value: valueOf(kind, m[1], m[2], m[3], after), chance: /\b(?:small|slight|low) chance\b/i.test(before), ...whereOf(before, after) });
      });
    }
  }
  /* the same amount for two heights (the north's and the south's): one, for the heights between them */
  const out = [];
  for (const f of found) {
    const same = out.find((o) => o.kind === f.kind && o.value === f.value);
    if (!same) { out.push({ ...f }); continue; }
    if (same.height && f.height) same.height = [Math.min(same.height[0], f.height[0]), Math.max(same.height[1], f.height[1])];
    same.chance = same.chance && f.chance;
  }
  return out.slice(0, most).map(({ kind, noun, value, chance, text, height }) => {
    const where = height ? `above ${height[0] === height[1] ? height[0] : `${height[0]}–${height[1]}`} m` : text || '';
    return { kind, value, about: where ? `${noun} ${where}` : noun, chance };
  });
}
