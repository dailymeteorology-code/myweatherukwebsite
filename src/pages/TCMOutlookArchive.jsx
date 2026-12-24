/* Outlook Archive (9 Dec 2026, the user: "then add a archive page for those outlooks for day by day").
   Of the Thunderstorm Outlook, and since 24 December 2026 of the Snow Outlook (/SnowOutlookArchive: kind="snow").

   Every day the outlook has covered, newest first, including the days with nothing expected. A day
   opens to what was said about it each time: two days before, the day before and on the day, each with its graphic
   when there was a real chance. Read from server/tcmOutlook.js or server/snowOutlook.js; nothing here is made in the page. */
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';
import { useTheme } from '@/components/ThemeContext';
import { OUTLOOK_CSS, OUTLOOKS, OutlookCard, OutlookSwitches, getJson, longDay, shortDay, monthOf, outlookApi, outlookPage, useOutlookArea, usePhone, LEAD_WORDS } from '@/components/tcm/outlookParts';

export default function TCMOutlookArchive({ kind = 'storm' }) {
  const own = OUTLOOKS[kind];
  const { isDark } = useTheme();
  const phone = usePhone();
  const [params, setParams] = useSearchParams();
  const [area, setArea] = useOutlookArea();
  const [list, setList] = useState(null);
  const [failed, setFailed] = useState(false);
  const [day, setDay] = useState(null);
  const picked = params.get('date');

  useEffect(() => {
    let live = true;
    setList(null); setFailed(false);
    getJson(outlookApi('days', area, kind)).then((j) => live && setList(j.days || [])).catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [area, kind]);
  /* on a computer the newest day is open from the start; on a phone the list comes first */
  const date = picked || (!phone && list?.length ? list[0].date : null);
  useEffect(() => {
    if (!date) { setDay(null); return; }
    let live = true;
    setDay(null);
    getJson(outlookApi(`day/${date}`, area, kind)).then((j) => { if (live) setDay(j); }).catch(() => { if (live) setDay({ date, issues: {} }); });
    return () => { live = false; };
  }, [date, area, kind]);

  const months = useMemo(() => {
    const out = [];
    for (const d of list || []) {
      const m = monthOf(d.date);
      if (!out.length || out[out.length - 1][0] !== m) out.push([m, []]);
      out[out.length - 1][1].push(d);
    }
    return out;
  }, [list]);
  const open = (d) => setParams((p) => { const q = new URLSearchParams(p); if (d) q.set('date', d); else q.delete('date'); return q; });
  const issues = Object.entries(day?.issues || {}).sort((a, b) => Number(b[0]) - Number(a[0]));

  const detail = date && (
    <section className="ol-detail" aria-live="polite">
      {phone && <button type="button" className="ol-link" style={{ marginBottom: 14 }} onClick={() => open(null)}><ChevronLeft aria-hidden="true" />All days</button>}
      <h2>{longDay(date)}</h2>
      {!day ? <p className="ol-empty">Loading…</p>
        : !issues.length ? <p className="ol-empty">No outlook was kept for this day.</p>
          : (
            <div className="ol-issues">
              {issues.map(([lead, issue]) => (
                <OutlookCard key={lead} kind={kind} issue={issue} title={LEAD_WORDS[Number(lead)] || 'Made earlier'} sub={issue.whole_day ? '' : 'part of the day'} phone={phone} />
              ))}
            </div>
          )}
    </section>
  );

  const listView = (
    <nav className="ol-list" aria-label="Days with an outlook">
      {!list?.length && <p className="ol-empty">{failed ? 'The archive could not be loaded just now.' : list ? own.first : 'Loading…'}</p>}
      {months.map(([m, ds]) => (
        <div key={m}>
          <p className="ol-month">{m}</p>
          {ds.map((d) => (
            <button key={d.date} type="button" className={`ol-row${d.date === date ? ' is-on' : ''}`} onClick={() => open(d.date)} aria-current={d.date === date ? 'date' : undefined}>
              <i className="ol-dot" style={d.expected ? { background: own.colour[d.level] || own.colour[own.low] } : undefined} aria-hidden="true" />
              <span className="ol-row-main">
                <b>{shortDay(d.date)}</b>
                <span>{d.headline || own.none}</span>
              </span>
            </button>
          ))}
        </div>
      ))}
    </nav>
  );

  return (
    <div className={`ol-page${isDark ? '' : ' ol-light'}${phone ? ' is-phone' : ''}`}>
      <style>{OUTLOOK_CSS}</style>
      <div className="ol-wrap">
        <header className="ol-head">
          <div>
            <h1>Outlook Archive</h1>
            <p>{own.every}</p>
          </div>
          <div className="ol-links">
            <Link className="ol-link" to={outlookPage(own.page, area)}><own.Icon aria-hidden="true" />{own.title}</Link>
          </div>
        </header>
        <OutlookSwitches kind={kind} page="archive" area={area} onArea={setArea} />
        {phone
          ? <div className="ol-arch">{date ? detail : listView}</div>
          : <div className="ol-arch">{listView}{detail || <p className="ol-empty">Pick a day.</p>}</div>}
      </div>
    </div>
  );
}
