/* the pages' translator (src/lib/i18n): node --test server/translator.test.js */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compile, translate } from '../src/lib/i18n/translator.js';
import { MODEL_ABOUT } from '../src/lib/modelHelp.js';

const raw = (c) => JSON.parse(fs.readFileSync(new URL(`../src/lib/i18n/strings/${c}.json`, import.meta.url), 'utf8'));
const dict = Object.fromEntries(['es', 'pl', 'zh', 'fr', 'de'].map((c) => [c, compile(raw(c), c)]));

test('a date is written the way each language writes it', () => {
  const says = {
    'Friday 25 December 2026': ['viernes 25 de diciembre de 2026', 'piątek 25 grudnia 2026', '星期五 2026年12月25日', 'vendredi 25 décembre 2026', 'Freitag, 25. Dezember 2026'],
    '1 May': ['1 de mayo', '1 maja', '5月1日', '1er mai', '1. Mai'],
    '5 December, 09:00 UTC': ['5 de diciembre, 09:00 UTC', '5 grudnia, 09:00 UTC', '12月5日, 09:00 UTC', '5 décembre, 09:00 UTC', '5. Dezember, 09:00 UTC'],
    '20–27 October': ['20–27 de octubre', '20–27 października', '10月20–27日', '20–27 octobre', '20.–27. Oktober'],
    'December 2026': ['diciembre de 2026', 'grudzień 2026', '2026年12月', 'décembre 2026', 'Dezember 2026'],
    'Fri 25 Dec': ['vie 25 dic', 'pt. 25 gru', '周五 12月25日', 'ven. 25 déc.', 'Fr. 25. Dez.'],
    '21 March 14:00': ['21 de marzo 14:00', '21 marca 14:00', '3月21日 14:00', '21 mars 14:00', '21. März 14:00'],
  };
  for (const [en, out] of Object.entries(says)) assert.deepEqual(Object.keys(dict).map((c) => translate(dict[c], en)), out, en);
});

test('a date inside a sentence keeps that order', () => {
  const s = 'Made every hour from the newest run for the UK (1 May, 09:00 UTC).';
  assert.equal(translate(dict.de, s), 'Jede Stunde aus dem neuesten Lauf für Großbritannien (1. Mai, 09:00 UTC) erstellt.');
  assert.equal(translate(dict.zh, s), '每小时根据最新的英国运行（5月1日, 09:00 UTC）制作。');
  assert.equal(translate(dict.fr, s), 'Fait chaque heure à partir du calcul le plus récent pour le Royaume-Uni (1er mai, 09:00 UTC).');
});

test('a Polish month has the ending that its place in the sentence asks for', () => {
  const says = {
    'Forecast, January 2027': 'Prognoza, styczeń 2027', 'from January 2027': 'od stycznia 2027', 'since December 2026': 'od grudnia 2026', 'from October 2026 to March 2027': 'od października 2026 do marca 2027',
    'into May': 'w maju', '25 January 2027': '25 stycznia 2027', 'from 25 January 2027': 'od 25 stycznia 2027', January: 'styczeń',
  };
  for (const [en, pl] of Object.entries(says)) assert.equal(translate(dict.pl, en), pl, en);
});

test('a span of months has its year once, where the language puts it', () => {
  const says = {
    'January–March 2027': ['enero–marzo de 2027', 'styczeń–marzec 2027', '2027年1月–3月', 'janvier–mars 2027', 'Januar–März 2027'],
    'December 2026–February 2027': ['diciembre de 2026–febrero de 2027', 'grudzień 2026–luty 2027', '2026年12月–2027年2月', 'décembre 2026–février 2027', 'Dezember 2026–Februar 2027'],
  };
  for (const [en, out] of Object.entries(says)) assert.deepEqual(Object.keys(dict).map((c) => translate(dict[c], en)), out, en);
});

test('the storm card says where the rain is and which way it goes', () => {
  const at = (d) => `Heavy rain (4.0 mm/h) about 29 km to the ${d}, here in about 15 minutes.`, goes = (d) => `The rain is moving ${d}wards at about 30 mph.`;
  assert.equal(translate(dict.zh, at('west')), '西方约 29 km 处有强降雨（4.0 mm/h），约 15 分钟后到达这里。');
  assert.equal(translate(dict.fr, goes('east')), 'La pluie se déplace vers l’est à environ 30 mph.');
  assert.equal(translate(dict.de, goes('south-west')), 'Der Regen zieht nach Südwesten, mit etwa 30 mph.');
  for (const c of Object.keys(dict)) for (const d of ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west']) {
    for (const s of [at(d), goes(d)]) assert.doesNotMatch(translate(dict[c], s) ?? 'the', /\b(the|wards|about|here)\b/, `${c} ${s}`);
  }
});

test('a list is read part by part, not cut in two by a word in the middle of it', () => {
  const s = 'Mostly cloudy, highs of 14°C, 0% chance of rain';
  assert.equal(translate(dict.de, s), 'Überwiegend bewölkt, Höchstwerte von 14°C, 0% Regenchance');
  assert.equal(translate(dict.pl, s), 'Przeważnie pochmurno, maksimum 14°C, 0% szansy na deszcz');
  assert.equal(translate(dict.zh, s), '大部多云，最高气温 14°C，0% 降雨几率');
  assert.match(translate(dict.fr, `${s}. No snow in the forecast.`), /, maximales de 14°C, .*\. Pas de neige/);
});

test('no text, however long, holds the page up', () => {
  const long = 'In the north, and in the far east, there will be showers, some of them heavy, with hail, and near the coast a strong wind, which eases later, but not before midnight, and '.repeat(6);
  const t0 = performance.now();
  for (const c of ['es', 'de']) for (const s of [`${long}then it is over.`, long, `${long.replaceAll(',', ';')}.`]) translate(dict[c], s);
  /* and the texts the patterns themselves are made of, over and over, with an end that fits none of them */
  for (const p of Object.keys(raw('fr').patterns).filter((k) => k.split(/\{\d+\}/).length > 3)) {
    const s = p.replace(/\{\d+\}/g, ' and so on, 12% ').repeat(40).slice(0, 900);
    const q = performance.now();
    translate(dict.fr, `${s} ¤`);
    assert.ok(performance.now() - q < 1500, `${p} took ${Math.round(performance.now() - q)} ms`);
  }
  assert.ok(performance.now() - t0 < 45000, `${Math.round(performance.now() - t0)} ms`);
});

test('a phrase written as a sentence of its own is that phrase, with its capital and stop', () => {
  assert.equal(translate(dict.de, 'The risk over the whole day.'), 'Das Risiko über den ganzen Tag.');
  assert.equal(translate(dict.es, 'The risk over the whole day.')[0], 'E');
  assert.match(translate(dict.zh, 'The risk over the whole day.'), /。$/);
  assert.equal(translate(dict.de, 'The risk over the 24 hours to this time.'), 'Das Risiko in den 24 Stunden bis zu diesem Zeitpunkt.');
});

test('a day with its time, and a range with its unit', () => {
  assert.equal(translate(dict.de, 'Today 15:15'), 'Heute 15:15');
  assert.equal(translate(dict.pl, 'Tomorrow 03:00'), 'Jutro 03:00');
  assert.equal(translate(dict.fr, '31 to 45 mph'), '31 à 45 mph');
  assert.equal(translate(dict.de, '610 to 1,050 m'), '610 bis 1,050 m');
  assert.equal(translate(dict.de, 'Thunderstorms: towns with the highest scores'), 'Gewitter: Orte mit den höchsten Werten');
});

test('a weather word and its adjective stay together in every form of the coming hours', () => {
  const says = { 'Heavy rain for the next 12 hours.': 'Lluvia intensa durante las próximas 12 horas.', 'Heavy rain at times throughout': 'Lluvia intensa a ratos en todo el periodo', 'Snow now, heavy rain around 21:00.': 'Nieve ahora, lluvia fuerte hacia 21:00.' };
  for (const [en, es] of Object.entries(says)) assert.equal(translate(dict.es, en), es);
  assert.equal(translate(dict.de, 'Snow now, turning to rain in about 33 min and stopping in about 50 min.'), 'Schnee jetzt, Regen in etwa 33 Min., Ende in etwa 50 Min.');
  assert.equal(translate(dict.zh, 'Heavy snow for the next 12 hours, rain around 03:00 overnight.'), '未来 12 小时大雪，夜间 03:00 前后有雨。');
});

test('the moon is lit by the sun, not by lightning', () => {
  assert.deepEqual(['es', 'pl', 'zh', 'fr', 'de'].map((c) => translate(dict[c], '% lit')), ['% iluminada', '% oświetlenia', '% 被照亮', '% éclairée', '% beleuchtet']);
});

test('the next hour\'s rain is one whole sentence in every language', () => {
  const says = {
    'Light rain now, turning heavy rain in about 10 min and stopping in about 16 min.': { es: 'Lluvia débil ahora, lluvia fuerte en unos 10 min, y para en unos 16 min.', pl: 'Słaby deszcz teraz, za około 10 min ulewny deszcz, koniec za około 16 min.',
      zh: '现在小雨，约 10 分钟后转为大雨，约 16 分钟后停止。', fr: 'Pluie faible maintenant, forte pluie dans environ 10 min, fin dans environ 16 min.', de: 'Leichter Regen jetzt, starker Regen in etwa 10 Min., Ende in etwa 16 Min.' },
    'Snow starting in about 5 min.': { es: 'Nieve en unos 5 min.', pl: 'Śnieg za około 5 min.', zh: '约 5 分钟后有雪。', fr: 'Neige dans environ 5 min.', de: 'Schnee in etwa 5 Min.' },
    'Precipitation starting in about 5 min, stopping in about 40 min: rain, then snow.': { es: 'Precipitación en unos 5 min, y para en unos 40 min: lluvia, luego nieve.', de: 'Niederschlag in etwa 5 Min., Ende in etwa 40 Min.: Regen, dann Schnee.' },
  };
  for (const [en, by] of Object.entries(says)) for (const [code, out] of Object.entries(by)) assert.equal(translate(dict[code], en), out, `${code}: ${en}`);
});

test('a warning of two kinds, in any pair of them', () => {
  const says = {
    'Rain & Wind': ['Lluvia y viento', 'Deszcz i wiatr', '降雨和风', 'Pluie et vent', 'Regen und Wind'],
    'Yellow snow & ice warning from Wed 03:00': ['Aviso Amarillo: nieve y hielo, desde mié 03:00', 'Ostrzeżenie żółte: śnieg i lód, od śr. 03:00', '黄色冰雪预警，自周三 03:00 起',
      'Avertissement Jaune : neige et verglas, à partir de mer. 03:00', 'Warnung (Gelb): Schnee und Eis, ab Mi. 03:00'],
    'Until Wed 30 Dec, 23:59': ['Hasta el mié 30 dic, 23:59', 'Do śr. 30 gru, 23:59', '至周三 12月30日, 23:59', 'Jusqu’au mer. 30 déc., 23:59', 'Bis Mi. 30. Dez., 23:59'],
  };
  for (const [en, out] of Object.entries(says)) assert.deepEqual(Object.keys(dict).map((c) => translate(dict[c], en)), out, en);
  assert.equal(translate(dict.es, 'Fish & chips'), null);
});

test('a list whose parts hold commas is taken apart at its semicolons', () => {
  const s = 'Red warning of wind, until 19:07; Yellow warning of snow & ice, all day';
  assert.equal(translate(dict.es, s), 'Aviso Rojo: viento, hasta 19:07; Aviso Amarillo: nieve y hielo, todo el día');
  assert.equal(translate(dict.zh, s), '红色风预警，直至 19:07；黄色冰雪预警，全天');
});

test("a model's description is found with the line about its next run after it", () => {
  const next = 'Next run: 14Z, usually here about 17:18 GMT, in 36 min.';
  assert.equal(translate(dict.de, next), 'Nächster Lauf: 14Z, normalerweise hier gegen 17:18 GMT, in 36 Min.');
  for (const [id, about] of Object.entries(MODEL_ABOUT)) for (const [code, d] of Object.entries(dict)) {
    assert.ok(translate(d, about), `${code}: ${id}`);
    assert.equal(translate(d, `${about} ${next}`), [translate(d, about), translate(d, next)].join(code === 'zh' ? '' : ' '), `${code}: ${id}`);
  }
});

test("a model run's day and hour, alone and inside a phrase", () => {
  const says = {
    '29 Dec 13Z · T+12 · latest': ['29 dic 13Z · T+12 · última', '29 gru 13Z · T+12 · najnowszy', '12月29日 13Z · T+12 · 最新', '29 déc. 13Z · T+12 · dernier', '29. Dez. 13Z · T+12 · neuester'],
    'run 29 Dec 12Z': ['ejecución 29 dic 12Z', 'przebieg 29 gru 12Z', '运行 12月29日 12Z', 'exécution 29 déc. 12Z', 'Lauf 29. Dez. 12Z'],
    'GFS run 29 Dec 2026 00Z': ['ejecución del GFS 29 dic 2026 00Z', 'przebieg GFS 29 gru 2026 00Z', 'GFS 运行 2026年12月29日 00Z', 'exécution du GFS 29 déc. 2026 00Z', 'GFS-Lauf 29. Dez. 2026 00Z'],
  };
  for (const [en, out] of Object.entries(says)) assert.deepEqual(Object.keys(dict).map((c) => translate(dict[c], en)), out, en);
  assert.equal(translate(dict.zh, 'A newer run, 29 Dec 12Z, is in the list.'), '12月29日 12Z 的较新运行在列表中。');
});

test('words that begin with a sign and a number', () => {
  assert.deepEqual(Object.keys(dict).map((c) => translate(dict[c], '~5 s left')), ['~5 s restantes', 'zostało ~5 s', '还剩约 5 秒', '~5 s restantes', '~5 Sek. übrig']);
  assert.equal(translate(dict.es, '+4 min in traffic'), '+4 min por el tráfico');
});

test("a scenario's pressure over the UK, and what it feels like", () => {
  assert.equal(translate(dict.es, 'Higher pressure over the UK (+3 hPa), highest against the rest (+6 hPa) to the north-west: drier and more settled.'),
    'Presión más alta sobre el Reino Unido (+3 hPa), con la mayor diferencia al alza frente al resto (+6 hPa) al noroeste: más seco y estable.');
  assert.equal(translate(dict.de, 'Lower pressure over the UK (-4 hPa): more unsettled, wetter and windier.'), 'Tieferer Druck über dem UK (-4 hPa): unbeständiger, nasser und windiger.');
});

test('what stands after a label of its own', () => {
  const out = [': Vigilando las tormentas', ': Obserwuje burze', '：正在监视风暴', ' : Surveille les orages', ': Beobachtet Gewitter'];
  assert.deepEqual(Object.keys(dict).map((c) => translate(dict[c], ': Watching for storms')), out);
  assert.equal(translate(dict.es, ': nothing the dictionary has'), null);
});

test("a place whose name holds a small word is a name, not English left over", () => {
  const d = compile({ patterns: { 'Snow near {0}.': 'Nieve cerca de {0}.' } }, 'es');
  for (const name of ['Newcastle upon Tyne', 'Wells-next-the-Sea', 'Bo’ness', "King's Lynn", 'Stoke-on-Trent']) assert.equal(translate(d, `Snow near ${name}.`), `Nieve cerca de ${name}.`);
  for (const words of ['the coast', 'South-west Wales', 'Dover until noon']) assert.equal(translate(d, `Snow near ${words}.`), null, words);
  assert.equal(translate(dict.de, 'Across: the A904 from Bo’ness to Newcastle upon Tyne (12 km). Down: time.'), 'Von links nach rechts: die A904, Bo’ness bis Newcastle upon Tyne (12 km). Nach unten: die Zeit.');
});
