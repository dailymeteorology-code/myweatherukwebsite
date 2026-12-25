/* TCM V3's report, to print or to keep as a PDF (25 December 2026; the one before it printed a hail size, a rain rate and a wind shear that
   the run does not hold). One page of what the run says: the three days as maps, every hazard's level and score, what storms could bring
   and the towns with the highest scores. It is written into a window of its own, which then asks to print. */
import { boxAt } from '@/lib/outlookPaint';
import { V3_HAZARDS } from '@/lib/tcmApp';
import { dayLong } from '@/components/frost/frostModel';
import { loadEurope } from '@/components/studio/europeGeo';
import { drawV3Map, whenOf } from '@/components/tcm/v3Picture';
import { dayFacts, keyOfV3, levelOfScore, madeFrom, townsAt } from '@/components/tcm/v3View';

const BOX = [[49.6, -11.2], [61.1, 2.3]], W = 560;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/* one day's risk areas, as a picture */
function mapOf(v3, day, hazard, around) {
  const { at, h } = boxAt(BOX, W), cv = document.createElement('canvas');
  cv.width = W; cv.height = h;
  drawV3Map(cv.getContext('2d'), { v3, day, hazard, at, w: W, h, around });
  return cv.toDataURL('image/png');
}

const CSS = `@page{size:A4;margin:13mm}*{box-sizing:border-box;margin:0}body{font:11.5px/1.45 Inter,system-ui,"Segoe UI",sans-serif;color:#0b1a31;max-width:184mm;margin:0 auto;-webkit-print-color-adjust:exact;print-color-adjust:exact}
header{display:flex;align-items:center;gap:14px;padding-bottom:10px;border-bottom:1px solid #cfd6df}header img{height:46px}h1{font-size:21px;line-height:1.2;letter-spacing:-.01em}header p,.sub{color:#48566d}h2{font-size:13.5px;margin:15px 0 6px}
.maps{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:12px}.maps img{display:block;height:278px;border:1px solid #cfd6df}.maps b{display:block;font-size:12.5px;margin-bottom:4px}.maps p{margin-top:4px}
.key{display:flex;flex-wrap:wrap;gap:3px 14px;margin-top:8px;color:#48566d}i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{padding:4px 10px 4px 0;text-align:left;border-bottom:1px solid #e1e6ec;vertical-align:top}th{color:#48566d;font-weight:600}td:first-child{font-weight:600;width:34%}
.towns{columns:3;column-gap:22px}.towns p{break-inside:avoid;display:flex;gap:6px;padding:2.5px 0;border-bottom:1px solid #e1e6ec}.towns b{flex:1;font-weight:600}footer{margin-top:14px;padding-top:8px;border-top:1px solid #cfd6df;color:#48566d}`;

/** Opens the report for a run (lib/tcmApp.js v3Of) and asks to print it. False when the browser keeps the window shut. */
export async function openV3Report({ v3, day, hazard, region, area }) {
  const win = window.open('', '_blank');
  if (!win) return false;
  const around = await loadEurope().catch(() => null);
  const name = V3_HAZARDS.find((h) => h.id === hazard).name, dot = (l) => `<i style="background:${l ? l.colour : '#d5dbe3'}"></i>`, level = (v) => { const l = levelOfScore(v); return `${dot(l)}${l ? l.word : 'None'} <span class="sub">${Math.round(v)}</span>`; };
  const head = `<tr><th></th>${v3.days.map((d) => `<th>${dayLong(d.date)}</th>`).join('')}</tr>`, row = (label, cell) => `<tr><td>${esc(label)}</td>${v3.days.map((d) => `<td>${cell(d)}</td>`).join('')}</tr>`;
  const maps = region === 'uk' ? `<div class="maps">${v3.days.map((d) => `<div><b>${dayLong(d.date)}</b><img src="${mapOf(v3, d.i, hazard, around)}" alt=""><p>${level(v3.scoreOf(d.i, hazard))}</p></div>`).join('')}</div><p class="key">${keyOfV3.map((k) => `<span><i style="background:${k.css}"></i>${k.label}</span>`).join('')}</p>` : '';
  const towns = townsAt(v3, day, hazard, region), made = madeFrom(v3);
  win.document.write(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>TCM V3, ${esc(name)}, ${v3.days[0].date}</title><style>${CSS}</style></head><body>
<header><img src="${window.location.origin}/logo.png" alt="MyWeatherUK"><div><h1>${esc(name)}: three days ahead</h1><p>TCM V3 for ${esc(area)}. Run of ${esc(whenOf(v3.runStartMs))}, UK time.</p></div></header>
${maps}
<h2>Each day</h2><p class="sub">The highest level anywhere on the map, with its score out of 100. The scores are not chances.</p><table>${head}${V3_HAZARDS.map((h) => row(h.name, (d) => level(v3.scoreOf(d.i, h.id)))).join('')}</table>
<h2>Where storms are possible, at the hour they are likeliest</h2><table>${head}${dayFacts(v3).map(([label, of]) => row(label, (d) => esc(of(d)))).join('')}</table><p class="sub">The ranges leave out the lowest and the highest 5% of places.</p>
<h2>Towns with the highest scores, ${dayLong(v3.days[day].date)}</h2>${towns.length ? `<div class="towns">${towns.map((c) => { const l = levelOfScore(c.v); return `<p>${dot(l)}<b>${esc(c.name)}</b>${l.word} <span class="sub">${Math.round(c.v)}</span></p>`; }).join('')}</div>` : '<p>No town reaches the lowest level on this day.</p>'}
<footer>${made.length ? `Made from ${esc(made.join(', '))}. ` : ''}myweatheruk.com</footer></body></html>`);
  win.document.close();
  setTimeout(() => { win.focus(); win.print(); }, 600);
  return true;
}
