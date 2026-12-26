/* Long range: how good the outlooks have been (26 Dec 2026; the table of 30 Nov is where it came from). For each outlook and
   each weather: how much better its chances were than always giving the normal ones, and how often it was on the right side
   of normal, for the UK or for Europe; under it, what the changes of 26 December did to the same past forecasts.
   The numbers come with the forecast: seasonal.next30 and seasonal.days (tools/modeldata/mdata/lr_month.py), seasonal.three
   (mdata/lr_season.py) or, until that is there, seasonal.verification (mdata/lr_hindcast.py). Every one is from years the fit
   had not seen. */
import React, { useState } from 'react';
import { Thermometer, CloudRain, Wind } from 'lucide-react';
import { ChartHead, Explainer, Choice } from './LrInfo';
import LrDownload from './LrDownload';
import { issuedText } from './lrCommon';
import { skillRows, changeRows, skillLevel, longTest } from './monthly';

const COLS = [['t', 'Temperature', Thermometer], ['p', 'Rain', CloudRain], ['w', 'Wind', Wind]];
const SHADE = [0, 0.1, 0.16, 0.24, 0.36, 0.5];              // how strong a cell's green is, by its level
const better = (r) => `${Math.round(r * 100)}% better`;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/* what a cell says: its word, how much better than the normal chances, how often on the right side */
function cellSays(c) {
  if (!c) return { word: 'Not tested yet', lines: [], level: 0 };
  if (c.none) return { word: 'No better', lines: ['than the average'], level: 0 };
  const { level, word } = skillLevel(c.rpss);
  return { word, level, lines: [better(c.rpss), c.hit != null && `right ${Math.round(c.hit / 10)} of 10`].filter(Boolean) };
}

function Cell({ c, t, phone }) {
  const s = cellSays(c);
  return (
    <td style={{ borderRadius: t.flat ? 6 : 10, padding: phone ? '7px 2px' : '8px 10px', textAlign: 'center', verticalAlign: 'middle', background: s.level ? `rgba(46, 158, 106, ${SHADE[s.level]})` : t.track }}>
      <div style={{ fontSize: phone ? 12.5 : 15, fontWeight: s.level ? 850 : 700, color: s.level ? t.ink : t.ink2 }}>{s.word}</div>
      {s.lines.map((l) => <div key={l} style={{ fontSize: phone ? 11 : 12, fontWeight: 650, lineHeight: 1.35, color: s.level ? t.ink3 : t.ink2 }}>{l}</div>)}
    </td>
  );
}

export function SkillView({ sea, t, phone }) {
  const [info, setInfo] = useState(false);
  const [area, setArea] = useState('uk');
  const V = sea?.verification, D = sea?.days, T = sea?.three;
  const rows = skillRows(sea, area), changed = changeRows(sea);
  if (!rows.length) return <p style={{ fontSize: 13, color: t.ink2 }}>The accuracy check appears here once the calibration has been fitted.</p>;
  const yrs = T ? T.tested.map((x) => x.slice(0, 4)) : V?.vars?.t_season?.years || V?.vars?.t_month?.years;
  const from = D?.tested?.[0]?.slice(0, 4), to = D?.tested?.[1]?.slice(0, 4);
  const where = area === 'uk' ? 'the UK' : 'Europe';
  const guess = sea?.next30 && COLS.map(([k]) => Math.round((sea.next30.vars?.[k]?.record?.uk?.guess ?? 50) / 10));
  const tested = [from && `The 30 days and the month: forecasts of ${from}–${to}.`, yrs && `The three months: forecasts of ${yrs[0]}–${yrs[1]}.`, 'Each year was forecast by a version that had never seen it.'].filter(Boolean);
  const source = D ? `Forecasts: NOAA GEFS, ECMWF, NMME and CFSv2. Checked against ERA5 and, for rain after January 2023, GPCP.` : V?.source;

  const draw = (ctx, b) => {
    const fs = b.w / 36, ink = t.light ? '#0B1A31' : '#F2F6FB', sub = t.light ? '#3D4C63' : '#C3CEDD';
    const x0 = b.w * 0.31, cw = (b.w - x0) / 3, gap = fs * 0.35;
    ctx.save(); ctx.textBaseline = 'top';
    ctx.fillStyle = sub; ctx.textAlign = 'center'; ctx.font = `750 ${fs * 0.95}px ${FONT}`;
    COLS.forEach(([, name], i) => ctx.fillText(name, b.x + x0 + cw * (i + 0.5), b.y));
    const top = b.y + fs * 1.7, rh = Math.min((b.h - fs * 2) / rows.length, fs * 6.2);
    rows.forEach((r, i) => {
      const y = top + i * rh;
      ctx.fillStyle = ink; ctx.textAlign = 'left'; ctx.font = `750 ${fs * 0.95}px ${FONT}`;
      const words = r.label.split(' '), ls = [''];
      for (const w of words) { const nx = ls[ls.length - 1] ? `${ls[ls.length - 1]} ${w}` : w; if (ctx.measureText(nx).width > x0 - fs) ls.push(w); else ls[ls.length - 1] = nx; }
      ls.forEach((l, n) => ctx.fillText(l, b.x, y + rh / 2 + (n - ls.length / 2) * fs * 1.15));
      COLS.forEach(([k], c) => {
        const s = cellSays(r[k]), x = b.x + x0 + cw * c + gap / 2, n = s.lines.length;
        ctx.fillStyle = s.level ? `rgba(46, 158, 106, ${SHADE[s.level]})` : t.light ? '#DDE3EA' : '#1C2636';
        ctx.fillRect(x, y + gap / 2, cw - gap, rh - gap);
        ctx.textAlign = 'center'; ctx.fillStyle = s.level ? ink : sub; ctx.font = `850 ${fs * 1.1}px ${FONT}`;
        const h = fs * 1.35 + n * fs * 1.05, y0 = y + (rh - h) / 2;
        ctx.fillText(s.word, x + (cw - gap) / 2, y0);
        ctx.font = `650 ${fs * 0.82}px ${FONT}`; ctx.fillStyle = sub;
        s.lines.forEach((l, m) => ctx.fillText(l, x + (cw - gap) / 2, y0 + fs * 1.4 + m * fs * 1.05));
      });
    });
    ctx.restore();
  };
  const getSpec = () => ({
    name: `Long_range_accuracy_${area}`, W: 1080, H: 1350, light: t.light, count: 1, title: `How accurate are the MWUK outlooks for ${where}?`,
    label: () => 'How much better than always giving the normal chances, and how often on the right side of normal', source: `${tested.join(' ')} ${source}`, issued: issuedText(D?.made || V?.made), body: (ctx, i, b) => draw(ctx, b),
  });

  return (
    <div>
      <ChartHead t={t} phone={phone} title="How accurate are the outlooks?" info infoOpen={info} onInfo={() => setInfo((x) => !x)}
        sub="How much better each has been than always giving the normal chances, and how often it was on the right side of normal."
        right={<LrDownload t={t} getSpec={getSpec} frames={false} />} />
      {info && <Explainer t={t} onClose={() => setInfo(false)} sections={[
        ['What the numbers are', ['"20% better" means that the error in the chances it gave was 20% smaller than if it had said "20% cold, 60% near average, 20% mild" every time. 0% is no better than that; 100% would be perfect. A forecast that is too sure of itself is marked down.']],
        guess && ['Right 8 of 10', [`How often the weather ended on the side of normal the forecast said: warmer or colder, wetter or drier, windier or calmer. Over the UK a guess from recent years would be right ${guess[0]} times in 10 for temperature, because the climate has warmed, ${guess[1]} for rain and ${guess[2]} for wind. So for temperature the percentage tells you more.`]],
        ['How it was tested', [from && `The next 30 days and the month: the forecasts were made again from the models\' archived runs of ${from} to ${to}, always with corrections worked out from the other years only.`,
          T && `The three months: put together again for every start from ${yrs[0]} to ${yrs[1]}, with the warming worked out from the years before each only.`,
          ...longTest(T?.long?.t),
          !T && yrs && `The three months: on NOAA CPC\'s archive of every real-time NMME forecast from ${yrs[0]} to ${yrs[1]}, in the same way. The wind for the three months has not been tested yet.`]],
        ['Why it matters for the UK', ['The UK sits at the end of the Atlantic storm track, where the weather more than two weeks ahead is mostly chance. Knowing where a forecast has been good, and where it has not, tells you how much to lean on it: a lot in the first two weeks, a little for the temperature of the month, and hardly at all for rain or wind further ahead.']],
      ].filter(Boolean)} />}
      <div style={{ margin: '4px 0 8px' }}>
        <Choice t={t} small label="Area" value={area} onChange={setArea} items={[['uk', 'UK'], ['eu', 'Europe']]} />
      </div>
      <table style={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'separate', borderSpacing: phone ? 4 : 5, color: t.ink }}>
        <colgroup><col style={{ width: phone ? '28%' : '34%' }} /><col /><col /><col /></colgroup>
        <thead>
          <tr>
            <td />
            {COLS.map(([k, name, Icon]) => (
              <th key={k} scope="col" style={{ padding: '4px 2px', fontSize: phone ? 11 : 12.5, fontWeight: 750, color: t.ink2, textAlign: 'center' }}>
                <Icon size={16} style={{ display: 'block', margin: '0 auto 2px' }} /><span>{name}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row" style={{ padding: '4px 6px 4px 0', textAlign: 'left', fontSize: phone ? 12.5 : 14, fontWeight: 750, lineHeight: 1.3 }}>{r.label}</th>
              {COLS.map(([k]) => <Cell key={k} c={r[k]} t={t} phone={phone} />)}
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ margin: '8px 0 0', fontSize: 12.5, lineHeight: 1.5, color: t.ink3 }}>{tested.map((x) => <span key={x}>{x}{' '}</span>)}</p>
      {changed.length > 0 && (
        <div style={{ marginTop: 14, padding: phone ? '10px 12px' : '12px 16px', borderRadius: t.flat ? 10 : 16, background: t.track }}>
          <div style={{ fontSize: 13.5, fontWeight: 800, color: t.ink }}>What the new outlooks changed</div>
          <p style={{ margin: '3px 0 8px', fontSize: 12.5, lineHeight: 1.5, color: t.ink3 }}>{`The same past forecasts, made the old way and the new way: how much better than always giving the normal chances, for ${where}.`}</p>
          <table style={{ borderCollapse: 'collapse', fontSize: phone ? 12.5 : 13.5, color: t.ink }}>
            <thead><tr>{['', 'Before', 'Now', 'Forecasts'].map((h) => <th key={h} scope="col" style={{ padding: phone ? '2px 8px 4px 0' : '2px 18px 4px 0', textAlign: 'left', fontSize: 12, fontWeight: 700, color: t.ink2 }}>{h}</th>)}</tr></thead>
            <tbody>
              {changed.map((r) => (
                <tr key={r.id}>
                  <th scope="row" style={{ padding: phone ? '3px 8px 3px 0' : '3px 14px 3px 0', textAlign: 'left', fontWeight: 700 }}>{r.label}</th>
                  <td style={{ padding: phone ? '3px 8px 3px 0' : '3px 14px 3px 0', fontWeight: 650, whiteSpace: 'nowrap', color: t.ink2 }}>{better(r[area][0])}</td>
                  <td style={{ padding: phone ? '3px 8px 3px 0' : '3px 14px 3px 0', fontWeight: 850, whiteSpace: 'nowrap' }}>{better(r[area][1])}</td>
                  <td style={{ padding: '3px 0', fontWeight: 650, color: t.ink2 }}>{r.n}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p style={{ margin: '8px 0 0', fontSize: 11.5, color: t.ink2 }}>{source}</p>
    </div>
  );
}
