/* The site in another language, applied to the page as it renders.

   The pages are written in English. A language's dictionary (strings/<code>.json, made from the
   site's own text by tools/i18n/extract.mjs) maps that English to the language:

     text       whole pieces of text, as they appear in a text node or an attribute
     patterns   text with values in it, each value as {0}, {1}… ("{0} min read")
     words      month and weekday names, for dates the browser writes in English
     short      a shorter word for places with little room: inside an element marked data-tight ("Auj." for "Aujourd’hui")

   A MutationObserver translates every text node and every placeholder, title, aria-label and alt
   as it appears or changes, and the page title. Only the node's value is changed, never the node,
   so React keeps working on the same nodes; when React writes new English the observer translates
   it again. Switching back to English puts every original back. Anything marked translate="no" (or
   class "notranslate"), and code, inputs and editable text, are left alone. */

const ATTRS = ['placeholder', 'title', 'aria-label', 'aria-valuetext', 'alt'];
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA', 'INPUT', 'KBD', 'SAMP']);

let dict = null;            // the language now on the page, compiled
let observer = null;
let titleObserver = null;
const nodes = new WeakMap(); // text node -> { src, out }
const attrs = new WeakMap(); // element -> { [attr]: { src, out } }
const seen = new Set();      // text nodes and elements changed, to put back (pruned as they leave the page)

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* German writes its nouns with a capital even inside a sentence, its adjectives without: the first words that lose theirs */
const DE_SMALL = /^(?:sehr|meist|überwiegend|teilweise|zeitweise|vereinzelt|sonnig|heiter|wolkig|klar|bewölkt|bedeckt|neblig|dicht|heiß|warm|mild|kühl|kalt|trocken|windig|gefrierend|gefühlt|leicht|schwach|gering|niedrig|mäßig|frisch|stark|kräftig|heftig|hoh|erhöht|wärmer|kälter|nasser|höher|niedriger|stärker|schwächer|weniger|mehr|später|früher)(?:e[rsnm]?)?(?=[\s,.]|$)/i;
/* a value that runs on into the sentence's next clause ("rain, clearing by 21:00", "rain for the next 12 hours, heavy snow around 03:00"), or holds
   the rest of the clause itself ("Heavy {0}" of "rain for the next 12 hours": the adjective went to the end of it). A time after a comma is part of
   its date ("Wed 30 Dec, 03:00") */
const NEXT_CLAUSE = /, (?:then|with|clearing|heaviest|mainly|around|feeling|gusting|staying|\d(?!\d:\d)|[a-z ]+ around )|^[a-z ]+ (?:for the next \d|at times|from about \d)/;

/* the Met Office's warnings may be of two kinds at once, in any pair of these: "Snow & Ice", "Rain & Wind" */
const KIND = '(?:rain|snow|ice|wind|fog|thunderstorms?|lightning|extreme heat)';
const KINDS = new RegExp(`^${KIND}(?: & ${KIND})+$`, 'i'), AND = { es: ' y ', pl: ' i ', zh: '和', fr: ' et ', de: ' und ' };

/* a date's own order and signs: "25 de diciembre de 2026", "Freitag, 25. Dezember", "1er mai", "2026年12月25日" */
const ES_MONTH = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre';
const DE_MONTH = 'Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|Jan\\.|Feb\\.|Apr\\.|Aug\\.|Sept\\.|Okt\\.|Nov\\.|Dez\\.';
/* Polish: a month on its own or with its year is in the nominative ("styczeń 2027"), after a day in the genitive, as the dictionary has
   it ("25 stycznia"); what a pattern puts before it changes its ending: "od stycznia 2027", "w styczniu 2027" */
const PL_MONTHS = [['stycznia', 'styczeń', 'styczniu'], ['lutego', 'luty', 'lutym'], ['marca', 'marzec', 'marcu'], ['kwietnia', 'kwiecień', 'kwietniu'], ['maja', 'maj', 'maju'], ['czerwca', 'czerwiec', 'czerwcu'],
  ['lipca', 'lipiec', 'lipcu'], ['sierpnia', 'sierpień', 'sierpniu'], ['września', 'wrzesień', 'wrześniu'], ['października', 'październik', 'październiku'], ['listopada', 'listopad', 'listopadzie'], ['grudnia', 'grudzień', 'grudniu']];
const PL_GEN = PL_MONTHS.map((m) => m[0]).join('|');
const plMonth = (from, to) => (w) => PL_MONTHS.find((m) => m[from] === w)?.[to] ?? w;
const PL_NAMED = PL_MONTHS.map((m) => m[1]).join('|');
/* a warning's colour, which goes with "ostrzeżenie" there */
const PL_LEVEL = { Żółty: 'żółte', Pomarańczowy: 'pomarańczowe', Czerwony: 'czerwone' };
const plEndings = (s) => s.replace(/(?<=Ostrzeżenie )(?:Żółty|Pomarańczowy|Czerwony)/g, (w) => PL_LEVEL[w]).replace(new RegExp(`(?<=(?:^| )(?:od|do|z|ze|dla|około|przebiegu?) )(?:${PL_NAMED})(?!\\p{L})`, 'gu'), plMonth(1, 0))
  .replace(new RegExp(`(?<=(?:^| )[wW] )(?:${PL_NAMED})(?!\\p{L})`, 'gu'), plMonth(1, 2));
const DATE_ORDER = {
  pl: [[new RegExp(`^(?:${PL_MONTHS.map((m) => m[0]).join('|')})(?= \\d{4}$)`), plMonth(0, 1)],
    /* "January–March 2027", "December 2026–February 2027" */
    [new RegExp(`^(${PL_GEN})( \\d{4})?–(${PL_GEN})(?= \\d{4}$)`), (m, a, y, b) => `${plMonth(0, 1)(a)}${y || ''}–${plMonth(0, 1)(b)}`]],
  es: [[new RegExp(`(\\d) (${ES_MONTH})\\b`, 'g'), '$1 de $2'], [new RegExp(`\\b(${ES_MONTH}) (\\d{4})\\b(?!:)`, 'g'), '$1 de $2']],
  de: [[new RegExp(`(\\d)([–-])(\\d{1,2}) (?=${DE_MONTH})`, 'g'), '$1.$2$3. '], [new RegExp(`(\\d) (?=${DE_MONTH})`, 'g'), '$1. '], [/(tag|woch) (?=\d{1,2}\.)/g, '$1, ']],
  fr: [[/(?<![\d:.])1 (?=janv|févr|mars|avr|mai|juin|juil|août|sept|oct|nov|déc)/g, '1er ']],
  zh: [[/(\d{1,2})月–(\d{1,2})月 (\d{4})(?![:\d])/g, (m, a, b, y) => (Number(a) < Number(b) ? `${y}年${a}月–${b}月` : `${y - 1}年${a}月–${y}年${b}月`)],
    [/(\d{1,2}(?:[–-]\d{1,2})?) (\d{1,2}月)/g, '$2$1日'], [/(\d{1,2}月(?:\d{1,2}(?:[–-]\d{1,2})?日)?) (\d{4})(?![:\d])/g, '$2年$1']],
};

/** A dictionary, ready to use: patterns as regular expressions, bucketed by their first word.
    code is the language: German keeps a capital where English had lower case (its nouns), and
    Chinese has no case. */
export function compile(raw, code) {
  const text = new Map(Object.entries(raw.text || {}));
  const words = raw.words || {}, short = new Map(Object.entries(raw.short || {}));
  const buckets = new Map(), leading = [];
  for (const [src, out] of Object.entries(raw.patterns || {})) {
    /* of values side by side ("{2}{3}{4}") only the last can hold anything: looking for where one ends and the next begins
       would take minutes on a long sentence, and find nothing else */
    const value = (p) => /^\{\d+\}$/.test(p || ''), bits = src.split(/(\{\d+\})/);
    const re = new RegExp(`^${bits.map((p, i) => (value(p) ? (bits[i + 1] === '' && value(bits[i + 2]) ? '()' : '(.*?)') : esc(p))).join('')}$`, 's');
    const order = [...src.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1]));
    /* a phrase whose last value ends it ("Light {0}") is not for a whole sentence ("Light rain, clearing by 21:00."):
       only a value after a stop or a colon may be one ("From TCM NOVA. {1}") */
    const phrase = /\{\d+\}$/.test(src) && !/(^|[.!?:;·(–—]\s*)\{\d+\}$/.test(src);
    const pieces = src.split(/\{\d+\}/);
    /* its longest fixed piece: a text without it cannot match, and that is quick to see */
    const must = pieces.reduce((a, b) => (b.length > a.length ? b : a), '');
    /* "the A14": one thing, not a list that begins with one ("the Netherlands, Belgium and Germany (west)") */
    const single = src === 'the {0}';
    const entry = { re, out, order, phrase, must, single, fixed: pieces.join('').length };
    const first = src.match(/^[^{\s]+(?=\s|$)/)?.[0];      // its first word, where that is whole: "~{0} s left" begins with a value ("~5")
    if (first) { if (!buckets.has(first)) buckets.set(first, []); buckets.get(first).push(entry); } else leading.push(entry);
  }
  /* the most specific first: "gusts near {0} mph" before "gusts {0} mph"; of two alike, the one with fewer values */
  const bySpecific = (a, b) => b.fixed - a.fixed || a.order.length - b.order.length;
  for (const list of buckets.values()) list.sort(bySpecific);
  leading.sort(bySpecific);
  const wordRe = Object.keys(words).length ? new RegExp(`\\b(${Object.keys(words).sort((a, b) => b.length - a.length).map(esc).join('|')})\\b`, 'g') : null;
  return { text, words, short, wordRe, buckets, leading, small: code === 'zh' ? null : code === 'de' ? DE_SMALL : /^/, and: AND[code] || ' & ', comma: code === 'zh' ? '，' : ', ', stop: code === 'zh' ? '。' : '.',
    colon: code === 'zh' ? '：' : code === 'fr' ? ' : ' : ': ',
    /* Polish: midnight's ending after "until", "from" and "about" */
    dates: DATE_ORDER[code] || [],
    /* Chinese: no space where a value and the words round it are all Chinese */
    fix: code === 'pl' ? (s) => plEndings(s.replace(/(^| )(do|od|około) północ(?!y)/g, '$1$2 północy'))
      : code === 'zh' ? (s) => s.replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu, '') : null, cache: new Map() };
}

/* a lowercase English word that is not a unit or a time ("the", "next"; not "min" or "pm") */
const UNITS = new Set(['min', 'mins', 'mph', 'kph', 'kmh', 'hrs', 'sec', 'secs', 'kts', 'utc', 'bst', 'gmt']);
/* the small words inside a place's name are not English left over: "Wells-next-the-Sea", "Bo’ness", "Newcastle upon Tyne" */
const NAMES = /\p{Lu}[\p{L}’']*(?:-[\p{L}’']+)*-\p{Lu}[\p{L}’']*|\p{Lu}\p{L}*[’']\p{L}+/gu;
const englishLeft = (v) => v.replace(NAMES, ' ').replace(/(\p{Lu}\p{L}+) upon (?=\p{Lu})/gu, '$1 ').split(/[^A-Za-z]+/).some((w) => /^[a-z]{3,}$/.test(w) && !UNITS.has(w));

/* text the code lowercased ("elevated lightning risk"), found under its capital, and lowercased again */
function lowered(d, s) {
  if (!/^[a-z]/.test(s)) return null;
  const out = d.text.get(s.charAt(0).toUpperCase() + s.slice(1));
  if (out == null) return null;
  return d.small?.test(out) ? out.charAt(0).toLowerCase() + out.slice(1) : out;
}

/* a phrase of the dictionary written as a sentence of its own ("The risk over the whole day.") */
function asSentence(d, s) {
  if (!/^[A-Z].*[^.]\.$/.test(s)) return null;
  const out = d.text.get(s.charAt(0).toLowerCase() + s.slice(1, -1));
  return out == null ? null : out.charAt(0).toUpperCase() + out.slice(1) + d.stop;
}

/* a phrase that takes a date apart ("run {0} {1}Z" with "29" and "Dec 12"): each language has its own order for the two */
const MONTH = /^(Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec|January|February|March|April|August|September|October|November|December)\b/;
const cutsDate = (core, vals) => vals.some((v, k) => /(^|\s)\d{1,2}$/.test(v) && MONTH.test(vals[k + 1] ?? '') && core.includes(`${v} ${vals[k + 1]}`));

/* dates and times as the browser writes them: only names, numbers and punctuation */
const DATEISH = /^[\p{L}\s\d,.:–\-/()+]+$/u;
function dateWords(d, s) {
  if (!d.wordRe || !DATEISH.test(s)) return null;
  /* a date the code wrote in capitals ("TUE 22 DEC"); without a number it could be a name ("SAT") */
  if (/\d/.test(s) && /[A-Z]{3}/.test(s) && s === s.toUpperCase()) {
    const out = dateWords(d, s.replace(/[A-Z]{3,}/g, (w) => w[0] + w.slice(1).toLowerCase()));
    return out && out.toUpperCase();
  }
  const rest = s.replace(d.wordRe, '').replace(/\b(at|am|pm|BST|GMT|UTC|\d\dZ)\b/gi, '');      // "29 Dec 13Z": a model run's hour
  if (/\p{L}/u.test(rest)) return null;
  d.wordRe.lastIndex = 0;
  const out = s.replace(d.wordRe, (w) => d.words[w]);
  return out === s ? null : d.dates.reduce((t, [re, to]) => t.replace(re, to), out);
}

/** A piece of English in the language on the page, or null to leave it as it is. */
export function translate(d, s) {
  if (!d) return null;
  const core = s.replace(/\s+/g, ' ').trim();
  if (!core || !/\p{L}/u.test(core)) return null;
  let out = d.cache.get(core);
  if (out === undefined) {
    let spare = null;
    out = d.text.get(core) ?? lowered(d, core) ?? asSentence(d, core);
    if (out == null) {
      const first = core.match(/^[^\s]+/)?.[0];
      for (const e of [...(d.buckets.get(first) || []), ...d.leading]) {
        const m = core.includes(e.must) && core.match(e.re);
        if (!m) continue;
        /* each value is translated too, when it is text ("{0} Risk" with "High"). A value running
           across a " · " or a "; ", or into the next sentence (those are for the splits below), or still
           holding English words, means the pattern is too loose for this text: the next is tried */
        const vals = e.order.map((_, k) => m[k + 1] ?? '');
        if (e.phrase && /[.!?]$/.test(vals[vals.length - 1])) continue;
        if (e.single && /,| and |\(/.test(vals[0])) continue;
        /* a pattern that begins in the middle of a list ("Mostly cloudy, highs" of "14°C, 0% chance of rain"): the list's own parts
           come first, where each of them has a translation */
        if (vals[0].includes(', ') && core.startsWith(vals[0]) && !/ · |[.!?] [A-Z]/.test(core)) {
          const parts = core.split(', ').map((p) => translate(d, p));
          if (parts.every((t) => t != null)) { out = parts.join(d.comma); break; }
        }
        const done = vals.map((v) => translate(d, v));
        if (e.phrase && done[done.length - 1] != null && NEXT_CLAUSE.test(vals[vals.length - 1])) continue;
        if (vals.some((v, k) => v.includes(' · ') || v.includes('; ') || /[.!?] [A-Z]/.test(v) || (done[k] == null && englishLeft(v)))) continue;
        const said = e.out.replace(/\{(\d+)\}/g, (_, i) => { const k = e.order.indexOf(Number(i)); return done[k] ?? vals[k]; })
          .replace(/(\p{L})\.\.(?=[ ,;]|$)/gu, '$1.');      // a value that has its stop ("36 Min.") at the sentence's end
        if (cutsDate(core, vals)) { spare ??= d.fix ? d.fix(said) : said; continue; }      // only where nothing else fits
        out = d.fix ? d.fix(said) : said;
        break;
      }
    }
    if (out == null) out = dateWords(d, core);
    if (out == null && KINDS.test(core)) {
      const done = core.split(' & ').map((p) => translate(d, p));
      if (done.every((t) => t != null)) out = done.map((t, i) => (i && d.small?.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t)).join(d.and);
    }
    /* what stands after a label of its own (": Watching for storms", after "Operational") */
    if (out == null && /^[:,·] /.test(core)) {
      const t = translate(d, core.slice(2));
      if (t != null) out = (core[0] === ':' ? d.colon : `${core[0]} `) + t;
    }
    /* pieces joined with " · " in the code ("3 warnings in force · 3 upcoming"): each on its own */
    if (out == null && core.includes(' · ')) {
      const parts = core.split(' · ');
      const done = parts.map((p) => translate(d, p));
      if (done.some((t) => t != null)) out = parts.map((p, i) => done[i] ?? p).join(' · ');
    }
    /* sentences built one after another ("Light rain, clearing by 21:00. Gusts up to 44 mph around 15:00.") */
    if (out == null && /[.!?] [A-Z]/.test(core)) {
      const parts = core.split(/(?<=[.!?]) (?=[A-Z])/), said = [];
      /* some of them may stand in the dictionary as one text (a model's description, with "Next run: …" after it): the longest first */
      for (let i = 0, n; i < parts.length; i += n) {
        for (n = parts.length - i; n > 1 && !d.text.has(parts.slice(i, i + n).join(' ')); n--);
        const p = parts.slice(i, i + n).join(' ');
        said.push([p, n > 1 ? d.text.get(p) : translate(d, p)]);
      }
      if (said.some(([, t]) => t != null)) out = said.map(([p, t]) => t ?? p).reduce((a, b) => a + (/[。！？]$/.test(a) ? '' : ' ') + b);
    }
    /* one sentence without a translation of its own: its words without the full stop */
    if (out == null && /[^.]\.$/.test(core)) {
      const t = translate(d, core.slice(0, -1));
      if (t != null) out = /[.。]$/.test(t) ? t : t + d.stop;          // "12 godz." has its stop already
    }
    /* a list, or a sentence's clauses, joined with ", " ("peak CAPE around 501 J/kg, gusts near 63 mph", "Sunny spells, with
       light rain from about 09:00, clearing by 14:00"): only when every one of them has a translation */
    if (out == null && core.includes(', ')) {
      const done = core.split(', ').map((p) => translate(d, p));
      if (done.every((t) => t != null)) out = done.join(d.comma);
    }
    /* a list whose parts may hold commas ("Yellow warning of rain from 09:00; Red warning of wind all day"): the same */
    if (out == null && core.includes('; ')) {
      const done = core.split('; ').map((p) => translate(d, p));
      if (done.every((t) => t != null)) out = done.join(d.comma === ', ' ? '; ' : '；');
    }
    out ??= spare;
    if (d.cache.size > 20000) d.cache.clear();
    d.cache.set(core, out);
  }
  if (out == null) return null;
  const lead = s.match(/^\s*/)[0], tail = s.match(/\s*$/)[0];
  return lead + out + tail;
}

const skipped = (el) => {
  for (let e = el; e && e !== document.body; e = e.parentElement) {
    if (SKIP.has(e.tagName) || e.isContentEditable || e.getAttribute?.('translate') === 'no' || e.classList?.contains('notranslate')) return true;
  }
  return false;
};

function doText(n) {
  const rec = nodes.get(n), cur = n.nodeValue;
  if (rec && cur === rec.out) return;                 // our own translation
  if (!dict || !cur || skipped(n.parentElement)) { if (rec) nodes.delete(n); return; }
  const core = cur.trim(), tight = dict.short.has(core) && n.parentElement?.closest('[data-tight]');
  const out = tight ? cur.replace(core, dict.short.get(core)) : translate(dict, cur);
  if (out == null || out === cur) { if (rec) nodes.delete(n); return; }
  nodes.set(n, { src: cur, out });
  seen.add(n);
  n.nodeValue = out;
}

function doAttr(el, a) {
  const cur = el.getAttribute(a);
  const recs = attrs.get(el) || {};
  if (recs[a] && cur === recs[a].out) return;
  /* a box to type in keeps what is typed, but its hint is the page's own wording */
  const own = el.getAttribute('translate') === 'no' || el.classList?.contains('notranslate');
  if (!dict || cur == null || own || skipped(el.parentElement)) { delete recs[a]; return; }
  const out = translate(dict, cur);
  if (out == null || out === cur) { delete recs[a]; return; }
  recs[a] = { src: cur, out };
  attrs.set(el, recs);
  seen.add(el);
  el.setAttribute(a, out);
}

function walk(root) {
  if (root.nodeType === Node.TEXT_NODE) { doText(root); return; }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  if (SKIP.has(root.tagName)) { for (const a of ATTRS) if (root.hasAttribute(a)) doAttr(root, a); return; }
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = tw.currentNode; n; n = tw.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) doText(n);
    else for (const a of ATTRS) if (n.hasAttribute(a)) doAttr(n, a);
  }
}

function onMutations(list) {
  for (const m of list) {
    if (m.type === 'characterData') doText(m.target);
    else if (m.type === 'attributes') doAttr(m.target, m.attributeName);
    else for (const n of m.addedNodes) walk(n);
  }
}

/* the page title, which lives in <head> */
let titleSrc = null;
function doTitle() {
  const cur = document.title;
  if (dict && cur === titleSrc?.out) return;
  if (!dict) return;
  const out = translate(dict, cur);
  titleSrc = out && out !== cur ? { src: cur, out } : null;
  if (titleSrc) document.title = out;
}

/** A piece of English in the language on the page, for words drawn in a picture, which the observer never sees. */
export const said = (s) => translate(dict, s) ?? s;

/** Put the language `raw` (a dictionary, or null for English) on the page and keep it there. */
export function applyLanguage(raw, code) {
  observer?.disconnect();
  titleObserver?.disconnect();
  /* everything back to English first */
  for (const n of seen) {
    if (n.nodeType === Node.TEXT_NODE) {
      const rec = nodes.get(n);
      if (rec && n.nodeValue === rec.out) n.nodeValue = rec.src;
      nodes.delete(n);
    } else {
      const recs = attrs.get(n) || {};
      for (const [a, r] of Object.entries(recs)) if (n.getAttribute(a) === r.out) n.setAttribute(a, r.src);
      attrs.delete(n);
    }
  }
  seen.clear();
  if (titleSrc && document.title === titleSrc.out) document.title = titleSrc.src;
  titleSrc = null;
  document.documentElement.lang = code || 'en';
  dict = raw ? compile(raw, code) : null;
  if (!dict) return;
  walk(document.body);
  doTitle();
  observer = new MutationObserver(onMutations);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  const t = document.querySelector('title');
  if (t) { titleObserver = new MutationObserver(doTitle); titleObserver.observe(t, { subtree: true, childList: true, characterData: true }); }
}

/* nodes React has removed are dropped from the list now and then, so it does not grow without end */
setInterval(() => { for (const n of seen) if (!n.isConnected) seen.delete(n); }, 60000).unref?.();
