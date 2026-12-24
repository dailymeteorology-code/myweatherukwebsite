/* What a storm map says and what its colours mean, in plain words: the same on the phone's TCM & MWUK screen (its "What the
   colours mean" sheet) and under the maps on a computer. */
import React from 'react';
import { RISKS } from '@/lib/stormRisk';
import { V3_STARTS } from '@/lib/stormLooks';
import { isHourly } from '@/lib/novaChance';
import { SNOW_RISK_LEVELS } from '@/lib/frostKey';
import { LAYERS as SNOW_LAYERS } from '@/components/frost/frostLayers';
import './risk-words.css';

/* what each map of the storm models says, in a sentence */
const ABOUT = {
  p_thunder: 'The chance of lightning within 25 miles of a place.',
  p_lightning: 'The chance of lightning within 6 miles of a place, close enough to be in the storm.',
  p_severe: 'The chance of a severe storm within 25 miles: hail of 2 cm or more, damaging gusts or a tornado.',
  p_hail_any: 'The chance of hail at the place itself, even small hail in a winter shower.',
  p_hail: 'The chance of hail of 2 cm or more within 25 miles.',
  p_wind_damaging: 'The chance of a storm with damaging gusts within 25 miles.',
  p_heavy_rain: 'The chance of 10 mm of rain or more in three hours.',
  p_supercell: 'The chance of a supercell within 25 miles: a long-lived, rotating storm.',
  p_tornado_env: 'The chance of a storm within 25 miles in air that could make a tornado. Most such storms do not.',
  p_rain: 'The chance of rain at the place itself.',
};
export const about = (engine, f) => (engine === 'hyper' && f === 'p_heavy_rain' ? 'The chance of very heavy rain, 8 mm an hour or more, within 6 miles.' : ABOUT[f]);

/** engine: 'nova', 'hyper', 'frost' or 'v3'; layer: the map; run: its manifest; items: the key's steps [{ label, rgb }]. */
export function KeyWords({ engine, layer, run, items = [] }) {
  if (engine === 'v3') return (
    <div className="rw">
      <p>TCM V3 gives every place a score from 0 to 100, from how well the ingredients of a storm come together there. It is not a chance in per cent.</p>
      <dl>{RISKS.map((r, i) => <div key={r.key}><dt><i style={{ background: r.colour }} />{r.word}</dt><dd>{`A score of ${V3_STARTS[i]} or more`}</dd></div>)}</dl>
    </div>
  );
  if (engine === 'frost') return (
    <div className="rw">
      <p>{SNOW_LAYERS[layer].about}</p>
      <p>{SNOW_LAYERS[layer].what === SNOW_LAYERS[layer].dayWords ? `The colours show ${SNOW_LAYERS[layer].what}.` : `The colours show ${SNOW_LAYERS[layer].what}. A whole day shows ${SNOW_LAYERS[layer].dayWords}.`}</p>
      {layer === 'risk' && <dl>{SNOW_RISK_LEVELS.map((r) => <div key={r.level}><dt><i style={{ background: r.colour }} />{r.name}</dt><dd>{`At least ${r.rule}`}</dd></div>)}</dl>}
    </div>
  );
  const old = run && !run.chance;
  return (
    <div className="rw">
      {layer === 'rain' ? <p>How hard it is raining or snowing, in millimetres an hour. Under 1 is light, 4 or more is heavy.</p>
        : layer !== 'risk' ? <><p>{about(engine, layer)}</p><p>Each colour starts at the chance written under it.</p></>
          : (
            <>
              <dl>{RISKS.map((r) => <div key={r.key}><dt><i style={{ background: r.colour }} />{r.word}</dt><dd>{r.means}<small>{r.rule}</small></dd></div>)}</dl>
              <p>All of it is for within 25 miles of a place. Severe storms bring hail of 2 cm or more, damaging gusts or a tornado. Lightning alone, however likely, is never more than a slight risk.</p>
            </>
          )}
      {layer !== 'rain' && <p>{engine === 'hyper' ? 'The storm maps are for the three hours around the time.' : isHourly(run) ? 'A day’s map is for any time of that day, an hour’s map for the half hour before and after its time.' : 'A day’s map is for any time of that day, a time’s map for the three hours around it.'}
        {engine === 'nova' && layer === 'risk' && isHourly(run) && ' An hour’s colour goes by the three hours around it, so it means the same as on every other map.'}</p>}
      {engine === 'nova' && run?.days?.some((d) => d.whole) && <p>Hours before the run was made are shown as they were forecast just before they came.</p>}
      {old && layer !== 'rain' && <p><b>This run was made before 23 December 2026.</b> Its chances were for a smaller area, so they read lower than those of newer runs.</p>}
      {items.length > 0 && layer !== 'risk' && <dl className="is-short">{items.map((k) => <div key={k.label}><dt><i style={{ background: `rgb(${k.rgb.join(',')})` }} />{k.label}</dt></div>)}</dl>}
    </div>
  );
}
