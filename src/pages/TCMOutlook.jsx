/* Thunderstorm Outlook (9 Dec 2026, the user: "add a outlook button on the TCM page to have a outlook for the next 3
   days (only actually create a graphic when there is a actual chance of thunderstorms)").

   Today and the next two days, from TCM NOVA's Main Run. The server makes them once per run (server/tcmOutlook.js):
   a day with a real chance of thunderstorms gets a graphic (map, risk areas, a few plain words, the logo); a day
   without one says "No thunderstorms expected" and has no graphic. Every outlook is kept: /TCMOutlookArchive. */
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Archive, CloudLightning, RefreshCw } from 'lucide-react';
import { useTheme } from '@/components/ThemeContext';
import { OUTLOOK_CSS, OutlookCard, getJson, usePhone, longDay, dayWord, madeAt } from '@/components/tcm/outlookParts';

export default function TCMOutlook() {
  const { isDark } = useTheme();
  const phone = usePhone();
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try { setData(await getJson('/api/tcm-outlook/latest')); setFailed(false); } catch { setFailed(true); }
    setBusy(false);
  }, []);
  useEffect(() => {
    load();
    const every = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 10 * 60000);
    return () => clearInterval(every);
  }, [load]);

  const days = data?.days || [];
  const risky = days.filter((d) => d.expected).length;
  const summary = !data ? 'Thunderstorms over the next three days, from TCM NOVA.'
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
            <Link className="ol-link" to="/TCMOutlookArchive"><Archive aria-hidden="true" />Outlook Archive</Link>
            {!phone && <Link className="ol-link" to="/TCMNova"><CloudLightning aria-hidden="true" />TCM NOVA</Link>}
            <button type="button" className="ol-link" onClick={load} disabled={busy} aria-label="Check for a newer outlook"><RefreshCw aria-hidden="true" />{!phone && 'Refresh'}</button>
          </div>
        </header>

        {failed && !data && <p className="ol-error">The outlook could not be loaded just now. Try again in a minute.</p>}
        {data?.waiting_for_model && data.waiting && (
          <p className="ol-note">The newest TCM NOVA run was made before its maps gave the chance for a whole day, so no outlook is made from it. The next run will make one.</p>
        )}

        {data && (
          <div className="ol-days">
            {days.map((d) => (
              <OutlookCard key={d.date} issue={d} title={dayWord(d.date)} sub={longDay(d.date)} />
            ))}
          </div>
        )}

        {data && (
          <p className="ol-rule">
            {`${data.rule} The chances come from TCM NOVA's Main Run, checked against the Met Office and Blitzortung lightning networks. Each day's outlook is renewed with every new run until the day is half over.`}
            {data.checked_utc ? ` Last checked ${madeAt(data.checked_utc)}.` : ''}
          </p>
        )}
      </div>
    </div>
  );
}
