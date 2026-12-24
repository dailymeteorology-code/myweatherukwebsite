/* Thunderstorm Outlook (9 Dec 2026, the user: "add a outlook button on the TCM page to have a outlook for the next 3
   days (only actually create a graphic when there is a actual chance of thunderstorms)").

   Today and the next two days, from TCM NOVA's Main Run. The server makes them once per run (server/tcmOutlook.js):
   a day with a real chance of thunderstorms gets a graphic, drawn like the hand-made ones (graphics/OutlookGraphic); a
   day without one has one line and no graphic. Every outlook is kept: /TCMOutlookArchive.
   Since 24 December 2026 also for Europe (?area=europe): the part of it with the day's highest risk. */
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Archive, CloudLightning, RefreshCw } from 'lucide-react';
import { useTheme } from '@/components/ThemeContext';
import { OUTLOOK_CSS, OutlookAreas, OutlookCard, getJson, longDay, dayWord, madeAt, outlookApi, outlookPage, useOutlookArea, usePhone } from '@/components/tcm/outlookParts';

export default function TCMOutlook() {
  const { isDark } = useTheme();
  const phone = usePhone();
  const [area, setArea] = useOutlookArea(), europe = area === 'europe';
  const [got, setGot] = useState({});                       // each area's outlooks
  const [failed, setFailed] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try { const j = await getJson(outlookApi('latest', area)); setGot((g) => ({ ...g, [area]: j })); setFailed(null); } catch { setFailed(area); }
    setBusy(false);
  }, [area]);
  useEffect(() => {
    load();
    const every = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 10 * 60000);
    return () => clearInterval(every);
  }, [load]);

  const data = got[area], days = data?.days || [];
  const risky = days.filter((d) => d.expected).length;
  const summary = europe
    ? (data?.waiting ? 'The first outlook for Europe is made with the next TCM NOVA run.'
      : data && risky === 0 ? 'No larger area of thunderstorms is expected in Europe over the next three days.'
        : 'Each day’s map shows the part of Europe with the highest risk of thunderstorms.')
    : !data ? 'Thunderstorms over the next three days, from TCM NOVA.'
    : data.waiting ? 'The first outlook is made with the next TCM NOVA Main Run.'
      : risky === 0 ? 'No thunderstorms are expected over the next three days.'
        : risky === 1 ? 'There is a chance of thunderstorms on one of the next three days.'
          : `There is a chance of thunderstorms on ${risky} of the next three days.`;

  return (
    <div className={`ol-page${isDark ? '' : ' ol-light'}${phone ? ' is-phone' : ''}`}>
      <style>{OUTLOOK_CSS}</style>
      <div className="ol-wrap">
        <header className="ol-head">
          <div>
            <h1>Thunderstorm Outlook</h1>
            <p>{summary}</p>
          </div>
          <div className="ol-links">
            <Link className="ol-link" to={outlookPage('TCMOutlookArchive', area)}><Archive aria-hidden="true" />Outlook Archive</Link>
            {!phone && <Link className="ol-link" to={outlookPage('TCMNova', area)}><CloudLightning aria-hidden="true" />TCM NOVA</Link>}
            <button type="button" className="ol-link" onClick={load} disabled={busy} aria-label="Check for a newer outlook"><RefreshCw aria-hidden="true" />{!phone && 'Refresh'}</button>
          </div>
        </header>
        <OutlookAreas area={area} onPick={setArea} />

        {failed === area && !data && <p className="ol-error">The outlook could not be loaded just now. Try again in a minute.</p>}
        {data?.waiting_for_model && data.waiting && (
          <p className="ol-note">The newest TCM NOVA run was made before its maps gave the chance for a whole day, so no outlook is made from it. The next run will make one.</p>
        )}

        {data && (
          <div className={`ol-days${risky ? '' : ' is-quiet'}`}>
            {days.map((d) => (
              <OutlookCard key={d.date} issue={d} title={dayWord(d.date)} sub={longDay(d.date)} phone={phone} />
            ))}
          </div>
        )}

        {data && (
          <p className="ol-rule">
            {europe
              ? `An outlook for Europe gets a graphic when the risk is Marginal or higher over at least ${data.from_km2.toLocaleString('en-GB')} km² of land, about the size of Wales. The map goes to the highest risk of the day, and the text names the others. Its risk levels are those of the TCM NOVA map, and all times are UK time. Each day's outlook is renewed with every new run until the day is half over.`
              : `An outlook gets a graphic when the chance of lightning within 25 miles is ${data.from_pct}% or more over at least ${data.from_km2.toLocaleString('en-GB')} km² of the UK and Ireland, or the risk is Marginal or higher. Its risk levels are those of the TCM NOVA map. Each day's outlook is renewed with every new run until the day is half over.`}
            {data.checked_utc ? ` Last checked ${madeAt(data.checked_utc)}.` : ''}
          </p>
        )}
      </div>
    </div>
  );
}
