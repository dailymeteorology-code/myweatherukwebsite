/* Thunderstorm Outlook (9 Dec 2026, the user: "add a outlook button on the TCM page to have a outlook for the next 3
   days (only actually create a graphic when there is a actual chance of thunderstorms)").

   Today and the next two days, from TCM NOVA's Main Run. The server makes them once per run (server/tcmOutlook.js):
   a day with a real chance of thunderstorms gets a graphic, drawn like the hand-made ones (graphics/OutlookGraphic); a
   day without one has one line and no graphic. Every outlook is kept: /TCMOutlookArchive.
   Since 24 December 2026 also for Europe (?area=europe): the part of it with the day's highest risk; and the same for
   snow, from MWUK FROST (server/snowOutlook.js), at /SnowOutlook: this page with kind="snow". */
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Archive, RefreshCw } from 'lucide-react';
import { useTheme } from '@/components/ThemeContext';
import { OUTLOOK_CSS, OUTLOOKS, OutlookCard, OutlookSwitches, getJson, longDay, dayWord, madeAt, outlookApi, outlookPage, useOutlookArea, usePhone } from '@/components/tcm/outlookParts';

/* what the three days come to, in a line */
function summaryOf(kind, europe, data, risky) {
  if (kind === 'snow') {
    if (!data) return 'Snow over the next three days, from MWUK FROST.';
    if (data.waiting) return 'The first outlook is made with the next MWUK FROST run.';
    if (europe) return risky ? 'Each day’s map shows where in Europe snow is likely to matter most.' : 'No larger area of snow is expected in Europe over the next three days.';
    if (!risky) return data.days.every((d) => !(d.peak_pct >= 5)) ? 'No snow is expected over the next three days.' : 'Little or no snow is expected over the next three days.';
    return risky === 1 ? 'There is a risk of snow on one of the next three days.' : `There is a risk of snow on ${risky} of the next three days.`;
  }
  if (europe) {
    return data?.waiting ? 'The first outlook for Europe is made with the next TCM NOVA run.'
      : data && risky === 0 ? 'No larger area of thunderstorms is expected in Europe over the next three days.'
        : 'Each day’s map shows the part of Europe with the highest risk of thunderstorms.';
  }
  return !data ? 'Thunderstorms over the next three days, from TCM NOVA.'
    : data.waiting ? 'The first outlook is made with the next TCM NOVA run.'
      : risky === 0 ? 'No thunderstorms are expected over the next three days.'
        : risky === 1 ? 'There is a chance of thunderstorms on one of the next three days.'
          : `There is a chance of thunderstorms on ${risky} of the next three days.`;
}

/* when a day gets a graphic, and what its levels are */
function ruleOf(kind, europe, data) {
  const km2 = data.from_km2.toLocaleString('en-GB');
  if (kind === 'snow') {
    return europe
      ? `An outlook for Europe gets a graphic when snow is likely to fall over at least ${km2} km² of land, about the size of Wales. Snow counts for more where many people live and where it is rare, and the text names the other areas. All times are UK time. Each day’s outlook is made again with every new run. The archive keeps the last one made before the day was half over.`
      : `An outlook gets a graphic when snow is likely to fall over at least ${km2} km² of ground below ${data.below_m} m, or sleet and snow are possible over ${data.wide_km2.toLocaleString('en-GB')} km² of it. Each day’s outlook is made again with every new run. The archive keeps the last one made before the day was half over.`;
  }
  return europe
    ? `An outlook for Europe gets a graphic when the risk is Marginal or higher over at least ${km2} km² of land, about the size of Wales. The map goes to the highest risk of the day, and the text names the others. Its risk levels are those of the TCM NOVA map, and all times are UK time. Each day's outlook is made again with every new run. The archive keeps the last one made before the day was half over.`
    : `An outlook gets a graphic when the chance of lightning within 25 miles is ${data.from_pct}% or more over at least ${km2} km² of the UK and Ireland, or the risk is Marginal or higher. Its risk levels are those of the TCM NOVA map. Each day's outlook is made again with every new run. The archive keeps the last one made before the day was half over.`;
}

export default function TCMOutlook({ kind = 'storm' }) {
  const { isDark } = useTheme();
  const phone = usePhone();
  const [area, setArea] = useOutlookArea(), europe = area === 'europe';
  const own = OUTLOOKS[kind], which = `${kind} ${area}`;
  const [got, setGot] = useState({});                       // each kind's and area's outlooks
  const [failed, setFailed] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try { const j = await getJson(outlookApi('latest', area, kind)); setGot((g) => ({ ...g, [which]: j })); setFailed(null); } catch { setFailed(which); }
    setBusy(false);
  }, [area, kind, which]);
  useEffect(() => {
    load();
    const every = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 10 * 60000);
    return () => clearInterval(every);
  }, [load]);

  const data = got[which], days = data?.days || [];
  const risky = days.filter((d) => d.expected).length;

  return (
    <div className={`ol-page${isDark ? '' : ' ol-light'}${phone ? ' is-phone' : ''}`}>
      <style>{OUTLOOK_CSS}</style>
      <div className="ol-wrap">
        <header className="ol-head">
          <div>
            <h1>{own.title}</h1>
            <p>{summaryOf(kind, europe, data, risky)}</p>
          </div>
          <div className="ol-links">
            <Link className="ol-link" to={outlookPage(own.archive, area)}><Archive aria-hidden="true" />Outlook Archive</Link>
            {!phone && <Link className="ol-link" to={kind === 'snow' ? `/${own.modelPage}` : outlookPage(own.modelPage, area)}><own.Icon aria-hidden="true" />{own.model}</Link>}
            <button type="button" className="ol-link" onClick={load} disabled={busy} aria-label="Check for a newer outlook"><RefreshCw aria-hidden="true" />{!phone && 'Refresh'}</button>
          </div>
        </header>
        <OutlookSwitches kind={kind} area={area} onArea={setArea} />

        {failed === which && !data && <p className="ol-error">The outlook could not be loaded just now. Try again in a minute.</p>}
        {data?.waiting_for_model && data.waiting && (
          <p className="ol-note">The newest TCM NOVA run was made before its maps gave the chance for a whole day, so no outlook is made from it. The next run will make one.</p>
        )}

        {data && (
          <div className={`ol-days${risky ? '' : ' is-quiet'}`}>
            {days.map((d) => (
              <OutlookCard key={d.date} kind={kind} issue={d} title={dayWord(d.date)} sub={longDay(d.date)} phone={phone} />
            ))}
          </div>
        )}

        {data && (
          <p className="ol-rule">
            {ruleOf(kind, europe, data)}
            {data.checked_utc ? ` Last checked ${madeAt(data.checked_utc)}.` : ''}
          </p>
        )}
      </div>
    </div>
  );
}
