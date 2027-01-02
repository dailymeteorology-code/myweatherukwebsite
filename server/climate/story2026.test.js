import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PIECES, STORY, doubt, follow, look, official } from './story2026.js';
import { COUNTRIES } from './field.js';

/* the story as it stands, and the figures it was written from */
const body = JSON.parse(fs.readFileSync(new URL('../../public/static-data/NewsArticle.json', import.meta.url), 'utf8')).find((a) => a.id === STORY).body;
/* a made-up series: every year of a nation the same each month, 2026 from twelve numbers */
const OLD = { UK: 9.14, England: 9.962, Wales: 9.414, Scotland: 7.692, Northern_Ireland: 9.134 }, RAIN = { UK: 1162.67, England: 869.557, Wales: 1464.763, Scotland: 1572.64, Northern_Ireland: 1156.323 };
const MINE = { UK: 10.341, England: 11.512, Wales: 10.763, Scotland: 8.322, Northern_Ireland: 9.976 }, WET = { UK: 1099.88, England: 789.62, Wales: 1285.15, Scotland: 1539.5, Northern_Ireland: 1255.53 };
const DEC = { UK: [6.74, 4.197], England: [7.67, 4.717], Wales: [7.5, 4.863], Scotland: [5.02, 3.06], Northern_Ireland: [6.39, 4.727] };
function made({ december = true, sun = december, dec = DEC, ann = MINE, rain = WET } = {}) {
  const S = (v, year, usual, out, decOf) => {
    const regions = {}, seasons = {};
    for (const c of COUNTRIES) {
      regions[c] = {}; seasons[c] = {};
      for (let y = 1884; y <= 2026; y++) {
        const wet = v !== 'Tmean', a = y === 2026 ? year[c] : usual[c], months = Array(12).fill(wet ? a / 12 : a);
        if (!wet) months[11] = y === 2026 ? decOf[c][0] : y === 2015 ? 7.9 : decOf[c][1];
        regions[c][y] = months;
        seasons[c][y] = { ann: a };
      }
      /* the years that stand between, so that the ranks are the real ones */
      if (v === 'Tmean') { const more = { Scotland: [2022, 2014, 2025], Northern_Ireland: [2022, 2025], UK: [], England: [], Wales: [] }[c]; for (const y of more) seasons[c][y].ann = year[c] + 0.05; if (c === 'UK') [[2025, 10.1], [2022, 10.03], [2023, 9.97], [2014, 9.9], [2024, 9.8]].forEach(([y, x]) => { seasons.UK[y].ann = x; }); }
      if (!out) { regions[c][2026] = [...regions[c][2026]]; regions[c][2026][11] = null; delete seasons[c][2026]; }
    }
    return { src: { regions }, seasons };
  };
  const all = { Tmean: S('Tmean', ann, OLD, december, dec), Rainfall: S('Rainfall', rain, RAIN, december), Sunshine: S('Sunshine', { UK: 1603, England: 1801, Wales: 1700, Scotland: 1320, Northern_Ireland: 1330 }, { UK: 1400, England: 1500, Wales: 1400, Scotland: 1200, Northern_Ireland: 1260 }, sun) };
  return async (v) => all[v];
}
const store = (text) => { const row = { id: STORY, title: 'as it was', body: text, published: true }, other = { id: 'x', body: PIECES[0].was }; return { n: 0, row, other, get(e, id) { return e === 'NewsArticle' && id === STORY ? this.row : null; }, update(e, id, patch) { assert.equal(e, 'NewsArticle'); assert.equal(id, STORY); assert.deepEqual(Object.keys(patch), ['body']); this.n++; this.row = { ...this.row, ...patch }; } }; };

test('every sentence it may change is in the story, once', () => {
  for (const p of PIECES) assert.equal(body.split(p.was).length, 2, p.was.slice(0, 50));
});
test('with our own figures the numbers come out as they were written', async () => {
  const f = await official(made());
  for (const p of PIECES.slice(0, 8)) assert.equal(p.now(f), p.was);
  assert.match(PIECES.find((p) => p.was.startsWith('- **December')).now(f), /^- \*\*December:\*\* 6\.7°C, 2\.\d°C warmer\. \d+ mm, \d+%\. The second warmest\.$/);
  assert.equal(doubt(f), null);
});
test('nothing changes while December is not out', async () => {
  const db = store(body);
  assert.equal(await look(db, made({ december: false })), 'waiting');
  assert.equal(db.n, 0);
});
test('the official figures go in, and then it is finished', async () => {
  const db = store(body), dec = { ...DEC, UK: [6.9, 4.2], England: [7.9, 4.7], Wales: [7.6, 4.9] }, read = made({ dec, ann: { ...MINE, UK: 10.36, Scotland: 8.36 }, rain: { ...WET, UK: 1121 } });
  assert.equal(await look(db, read), 'finished');
  assert.equal(db.n, 1);
  const t = db.row.body;
  assert.match(t, /was 10\.4°C\. That is 1\.2°C above normal/);
  assert.match(t, /Updated with the Met Office's official figures on \d{1,2} \w+ 20\d\d\./);
  assert.match(t, /- \*\*December:\*\* 6\.9°C, 2\.6°C warmer\./);
  assert.match(t, /England was 3\.1°C warmer than normal and Wales 2\.6°C\./);
  assert.match(t, /mildest December since 2015\./);
  assert.match(t, /The UK had 1,603 hours of sunshine, 15% more than normal, which makes it the sunniest year since records began in 1910\./);
  assert.match(t, /Rain: 1,121 mm, 96% of average/);
  assert.doesNotMatch(t, /our own figures|on our figures|MyWeatherUK's (own )?record|still to be published|undefined|NaN/i);
  /* and nothing else did: the lines without a piece are the same, the pictures too */
  const a = body.split('\n'), b = t.split('\n');
  assert.equal(a.length, b.length);
  a.forEach((l, i) => { if (!PIECES.some((p) => l.includes(p.was))) assert.equal(b[i], l); });
  assert.equal(db.row.title, 'as it was');
  assert.equal(await look(db, read), 'finished');
  assert.equal(db.n, 1);
});
test('sunshine may come later, and a sentence changed by hand is left', async () => {
  const db = store(body.replace('- **England:** 11.5°C, 1.5°C', '- **England:** about 11.5°C, 1.5°C'));
  assert.equal(await look(db, made({ sun: false })), 'updated');
  assert.match(db.row.body, /about 11\.5°C/);
  assert.match(db.row.body, /still to be published/);
  assert.equal(await look(db, made()), 'finished');
  assert.equal(db.n, 2);
  assert.doesNotMatch(db.row.body, /still to be published/);
});
test('figures that do not bear the story out wait for a person', async () => {
  const db = store(body);
  assert.match(await look(db, made({ ann: { ...MINE, UK: 9.9 } })), /^held/);
  assert.equal(db.n, 0);
});
test('follow() leaves another text alone', async () => {
  const f = await official(made());
  assert.deepEqual(follow('Something else.', f), { body: 'Something else.', changed: 0, left: 0 });
});
