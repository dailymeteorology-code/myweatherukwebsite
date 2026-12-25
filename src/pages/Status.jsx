/* Status (4 Dec 2026, the user: "create a status page where the user can check the status of all official MWUK
   and TCM models, check live things like model data and lightning. Also include services like log in and
   notifications. The stages are operational, Degraded Performance and major outage").

   One question answered at the top (is everything working?), then every part of the site in groups: our own
   models, the TCM models, what is live, the weather models, and the services. Each part is in one of three
   states, always said in words and with its own symbol, never by colour alone. A row opens to say what it is,
   how new its data is, when the next is expected, and how its last 30 days went. The server does the checking
   once a minute (server/status.js); this page only reads the result, and asks again every minute.

   Phones get the app's look (a large title, grouped lists, nothing that scrolls sideways); computers keep the
   flat look, with the 30 days drawn on every row. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, AlertTriangle, XCircle, ChevronDown, ChevronRight, RefreshCw, WifiOff } from 'lucide-react';
import { useTheme } from '@/components/ThemeContext';

const STATE = {
  operational: { label: 'Operational', Icon: CheckCircle2, means: 'Working as it should, with data as new as it should be.' },
  degraded: { label: 'Degraded Performance', Icon: AlertTriangle, means: 'Working, but late, slow or with something missing.' },
  outage: { label: 'Major Outage', Icon: XCircle, means: 'Not working, or its data is too old to trust.' },
};
const ORDER = ['operational', 'degraded', 'outage'];

/* where each part lives on the site */
const PAGE = {
  frost: ['/TCMFrost', 'MWUK FROST'], 'frost-europe': ['/TCMFrost?area=europe', 'MWUK FROST'], longrange: ['/ModelData', 'Model Data'], patterns: ['/WeatherPatterns', 'Weather Patterns'], confidence: ['/WeatherPatterns', 'Weather Patterns'],
  aiw: ['/Lightning', 'Lightning'], nova: ['/TCMNova', 'TCM & MWUK'], 'nova-europe': ['/TCMNova?area=europe', 'TCM & MWUK'], 'nova-hours': ['/TCMNova', 'TCM & MWUK'], 'nova-hours-europe': ['/TCMNova?area=europe', 'TCM & MWUK'], 'nova-hyper': ['/TCMHyper', 'TCM & MWUK'],
  'tcm-v3': ['/TCMOutlooks', 'TCM & MWUK'], 'lightning-uk': ['/Lightning', 'Lightning'], 'lightning-world': ['/Lightning', 'Lightning'],
  radar: ['/Radar', 'Radar'], satellite: ['/ModelData', 'Model Data'], conditions: ['/ModelData', 'Model Data'],
  warnings: ['/Warnings', 'Warnings'], location: ['/LocationWeather', 'Location Weather'], modeldata: ['/ModelData', 'Model Data'],
  login: ['/Settings', 'Settings'], notify: ['/Notifications', 'Notifications'],
};
const pageOf = (id) => PAGE[id] || (id.startsWith('model-') ? ['/ModelData', 'Model Data'] : null);

/* ── times, in UK time like the rest of the site ── */
const UK = 'Europe/London';
const F_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: UK, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const F_DAY = new Intl.DateTimeFormat('en-GB', { timeZone: UK, weekday: 'short', day: 'numeric', month: 'short' });
const F_KEY = new Intl.DateTimeFormat('en-CA', { timeZone: UK, year: 'numeric', month: '2-digit', day: '2-digit' });
const F_LONG = new Intl.DateTimeFormat('en-GB', { timeZone: UK, weekday: 'long', day: 'numeric', month: 'long' });

/** "today 12:00", "yesterday 21:15", "tomorrow 02:55", "Wed 2 Dec 03:00" */
function when(t, now) {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '';
  const k = F_KEY.format(d);
  const day = k === F_KEY.format(new Date(now)) ? 'today'
    : k === F_KEY.format(new Date(now - 864e5)) ? 'yesterday'
      : k === F_KEY.format(new Date(now + 864e5)) ? 'tomorrow' : F_DAY.format(d);
  return `${day} ${F_TIME.format(d)}`;
}
/** "just now", "4 minutes ago", "3 hours ago", "2 days ago" */
function ago(t, now) {
  const m = Math.round((now - new Date(t).getTime()) / 60000);
  if (!Number.isFinite(m)) return '';
  if (m < 2) return 'just now';
  if (m < 90) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hours ago`;
  return `${Math.round(h / 24)} days ago`;
}
/** minutes as "25 min", "2 h 10 min", "1 day 3 h" */
function dur(min) {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  if (h < 24) return m ? `${h} h ${m} min` : `${h} h`;
  const d = Math.floor(h / 24), r = h % 24;
  return `${d} day${d === 1 ? '' : 's'}${r ? ` ${r} h` : ''}`;
}
const dayName = (key) => F_DAY.format(new Date(`${key}T12:00:00Z`));

/* a day of the record: [minutes checked, minutes degraded, minutes in outage]. A quarter of an hour or more
   of trouble colours the day (or a quarter of the day's record, while that record is still short). */
function dayState(c) {
  if (!c || !c[0]) return 'none';
  const much = (m) => m >= 15 || m / c[0] >= 0.25;
  return much(c[2]) ? 'outage' : much(c[1] + c[2]) ? 'degraded' : 'operational';
}
function dayWords(key, c) {
  if (!c || !c[0]) return `${dayName(key)}: no record`;
  const parts = [];
  if (c[2]) parts.push(`major outage for ${dur(c[2])}`);
  if (c[1]) parts.push(`degraded for ${dur(c[1])}`);
  return `${dayName(key)}: ${parts.length ? parts.join(', ') : 'operational all day'}`;
}
function uptime(days) {
  let n = 0, bad = 0, seen = 0;
  for (const c of days || []) if (c && c[0]) { n += c[0]; bad += c[1] + c[2]; seen += 1; }
  if (!n) return null;
  const p = 100 * (1 - bad / n);
  return { pct: p >= 99.95 ? '100' : p.toFixed(p >= 99 ? 2 : 1), seen, minutes: n };
}

function usePhone() {
  const q = '(max-width: 767.98px)';
  const [phone, setPhone] = useState(() => (typeof window !== 'undefined' ? window.matchMedia(q).matches : false));
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setPhone(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return phone;
}

function Mark({ state, size = 20 }) {
  const { Icon } = STATE[state] || STATE.operational;
  return <Icon className={`st-mark is-${state}`} style={{ width: size, height: size }} strokeWidth={2.2} aria-hidden="true" />;
}

/* the last 30 days as 30 bars, oldest on the left. `pick` makes each bar a button that says its day below. */
function Strip({ keys, days, picked = null, onPick = null, small = false }) {
  return (
    <div className={`st-strip${small ? ' is-small' : ''}`} role={onPick ? 'group' : 'img'} aria-label="The last 30 days, oldest first">
      {keys.map((k, i) => {
        const s = dayState(days?.[i]);
        const words = dayWords(k, days?.[i]);
        return onPick
          ? <button key={k} type="button" className={`st-bar is-${s}${picked === i ? ' is-picked' : ''}`} title={words} aria-label={words} aria-pressed={picked === i} onClick={() => onPick(picked === i ? null : i)} />
          : <span key={k} className={`st-bar is-${s}`} title={words} />;
      })}
    </div>
  );
}

function Row({ it, keys, now, open, onToggle, phone }) {
  const [picked, setPicked] = useState(null);
  const meta = STATE[it.state] || STATE.operational;
  const up = useMemo(() => uptime(it.days), [it.days]);
  const page = pageOf(it.id);
  return (
    <li className={`st-row is-${it.state}${open ? ' is-open' : ''}`}>
      <button type="button" className="st-row-head" aria-expanded={open} onClick={onToggle}>
        <Mark state={it.state} size={phone ? 22 : 20} />
        <span className="st-row-main">
          <span className="st-row-name">{it.name}</span>
          <span className="st-row-sub">
            {phone && <b className={`st-word is-${it.state}`}>{meta.label}</b>}
            {phone && it.text ? ' · ' : ''}{it.text}
          </span>
        </span>
        {!phone && <Strip keys={keys} days={it.days} small />}
        {!phone && <span className={`st-pill is-${it.state}`}>{meta.label}</span>}
        <ChevronDown className="st-chev" aria-hidden="true" />
      </button>
      {open && (
        <div className="st-detail">
          {it.blurb && <p className="st-blurb">{it.blurb}</p>}
          <dl className="st-facts">
            <div><dt>Status</dt><dd><b className={`st-word is-${it.state}`}>{meta.label}</b>{it.text ? `: ${it.text}` : ''}</dd></div>
            {it.at && it.atLabel && <div><dt>{it.atLabel}</dt><dd>{when(it.at, now)} <span className="st-dim">({ago(it.at, now)})</span></dd></div>}
            {it.next && <div><dt>Next expected</dt><dd>about {when(it.next, now)}</dd></div>}
          </dl>
          <div className="st-hist">
            <div className="st-hist-top">
              <span>Last 30 days</span>
              {up && <span>{up.minutes < 120 ? 'The record began today' : `${up.pct}% operational${up.seen >= keys.length ? '' : up.seen === 1 ? ' over 1 day of record' : ` over ${up.seen} days of record`}`}</span>}
            </div>
            <Strip keys={keys} days={it.days} picked={picked} onPick={setPicked} />
            <div className="st-hist-foot">
              {picked != null ? <span className="st-hist-day">{dayWords(keys[picked], it.days?.[picked])}</span> : <><span>{dayName(keys[0])}</span><span>Today</span></>}
            </div>
          </div>
          {page && <Link className="st-open" to={page[0]}>Open {page[1]} <ChevronRight aria-hidden="true" /></Link>}
        </div>
      )}
    </li>
  );
}

function groupWords(g) {
  const out = g.items.filter((i) => i.state === 'outage').length;
  const deg = g.items.filter((i) => i.state === 'degraded').length;
  if (!out && !deg) return 'All operational';
  const parts = [];
  if (out) parts.push(out === 1 ? '1 major outage' : `${out} major outages`)   // whole phrases: a language's plural is its own;
  if (deg) parts.push(`${deg} degraded`);
  return parts.join(', ');
}

export default function Status() {
  const { isDark } = useTheme();
  const phone = usePhone();
  const [snap, setSnap] = useState(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(() => new Set());
  const [allModels, setAllModels] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const r = await fetch('/api/status', { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      if (!Array.isArray(j?.groups)) throw new Error('shape');
      setSnap(j); setFailed(false);
    } catch { setFailed(true); }
    setBusy(false); setNow(Date.now());
  }, []);

  useEffect(() => {
    load();
    const every = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
    const clock = setInterval(() => setNow(Date.now()), 20000);
    const back = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(every); clearInterval(clock); document.removeEventListener('visibilitychange', back); };
  }, [load]);

  const toggle = (id) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const o = snap?.overall;
  const headState = failed && !snap ? 'outage' : o?.state || 'operational';
  const headline = !snap
    ? (failed ? 'The status check is not answering' : 'Checking every system')
    : o.outage ? (o.outage === 1 ? 'Major outage on 1 system' : `Major outage on ${o.outage} systems`)
      : o.degraded ? (o.degraded === 1 ? 'Degraded performance on 1 system' : `Degraded performance on ${o.degraded} systems`)
        : 'All systems operational';
  const sub = !snap
    ? (failed ? 'The site may be down, or your connection may have dropped. This page will keep trying.' : 'One moment.')
    : `${o.operational} of ${o.total} working normally${o.outage && o.degraded ? `, ${o.degraded} degraded` : ''}`;

  return (
    <div className={`st-page${isDark ? '' : ' st-light'}${phone ? ' is-phone' : ''}`}>
      <style>{CSS}</style>
      <div className="st-wrap">
        <header className="st-head">
          <div>
            <h1>Status</h1>
            <p>{snap ? `Checked ${ago(snap.now, now)}. Every system is checked once a minute.` : 'Is every model, live feed and service working?'}</p>
          </div>
          <button type="button" className="st-refresh" onClick={load} disabled={busy} aria-label="Check again now">
            <RefreshCw className={busy ? 'is-spinning' : ''} aria-hidden="true" />{!phone && <span>Check again</span>}
          </button>
        </header>

        <section className={`st-banner is-${headState}`} role="status" aria-live="polite">
          {snap || failed ? <Mark state={headState} size={phone ? 34 : 38} /> : <span className="st-wait" aria-hidden="true" />}
          <div>
            <h2>{headline}</h2>
            <p>{sub}</p>
          </div>
        </section>

        {failed && snap && (
          <p className="st-stale"><WifiOff aria-hidden="true" /> Could not check just now. Showing what was true {ago(snap.now, now)}.</p>
        )}

        {snap && (
          <>
            <div className="st-groups">
              {snap.groups.filter((g) => g.items.length).map((g) => {
                const fold = g.id === 'models' && !allModels;
                const rows = fold ? g.items.filter((i) => i.state !== 'operational') : g.items;
                const hidden = g.items.length - rows.length;
                return (
                  <section key={g.id} className={`st-group is-${g.id}`} aria-labelledby={`st-g-${g.id}`}>
                    <div className="st-group-head">
                      <h3 id={`st-g-${g.id}`}>{g.title}</h3>
                      <span className={`st-group-state is-${g.state}`}>{groupWords(g)}</span>
                    </div>
                    <ul className="st-list">
                      {rows.map((it) => <Row key={it.id} it={it} keys={snap.days} now={now} open={open.has(it.id)} onToggle={() => toggle(it.id)} phone={phone} />)}
                      {g.id === 'models' && (
                        <li className="st-row">
                          <button type="button" className="st-row-head st-more" aria-expanded={allModels} onClick={() => setAllModels((v) => !v)}>
                            {fold && <Mark state="operational" size={phone ? 22 : 20} />}
                            <span className="st-row-main">
                              <span className="st-row-name">{fold ? (hidden === 1 ? '1 model up to date' : `${hidden} models up to date`) : 'Show fewer'}</span>
                              {fold && <span className="st-row-sub">{`Show all ${g.items.length} models`}</span>}
                            </span>
                            <ChevronDown className={`st-chev${allModels ? ' is-up' : ''}`} aria-hidden="true" />
                          </button>
                        </li>
                      )}
                    </ul>
                  </section>
                );
              })}
            </div>

            <section className="st-group st-events" aria-labelledby="st-g-events">
              <div className="st-group-head"><h3 id="st-g-events">What changed</h3><span className="st-group-state">Last 30 days</span></div>
              {snap.events.length ? (
                <ul className="st-list">
                  {snap.events.map((e) => (
                    <li key={`${e.id}-${e.t}`} className="st-event">
                      <Mark state={e.to} size={18} />
                      <span className="st-row-main">
                        <span className="st-row-name">{e.name}: {STATE[e.to]?.label || e.to}</span>
                        <span className="st-row-sub">{when(e.t, now)}{e.text ? ' · ' : ''}{e.text || ''}{' · '}{`was ${(STATE[e.from]?.label || e.from).toLowerCase()}`}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="st-empty">Nothing has changed since this page began keeping a record on {F_LONG.format(new Date(snap.since))}.</p>
              )}
            </section>

            <section className="st-group st-key" aria-labelledby="st-g-key">
              <div className="st-group-head"><h3 id="st-g-key">What the three states mean</h3></div>
              <ul className="st-list">
                {ORDER.map((s) => (
                  <li key={s} className="st-event">
                    <Mark state={s} size={20} />
                    <span className="st-row-main">
                      <span className={`st-row-name st-word is-${s}`}>{STATE[s].label}</span>
                      <span className="st-row-sub">{STATE[s].means}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="st-note">A model is judged by its newest run against when the next one was due, a live feed by how new its data is, and a service by whether it answers. Times are UK time.</p>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

const CSS = `
.st-page { --st-ink: #f5f7fb; --st-ink2: rgba(235,238,245,0.66); --st-ink3: rgba(235,238,245,0.4);
  --st-cell: rgba(255,255,255,0.045); --st-line: rgba(255,255,255,0.09); --st-press: rgba(255,255,255,0.07);
  --st-ok: #30d158; --st-deg: #ffb020; --st-out: #ff5a4f; --st-none: rgba(255,255,255,0.12);
  --st-ok-bg: rgba(48,209,88,0.14); --st-deg-bg: rgba(255,176,32,0.15); --st-out-bg: rgba(255,90,79,0.16);
  color: var(--st-ink); min-height: 70vh; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui, sans-serif; }
.st-page.st-light { --st-ink: #0b1220; --st-ink2: rgba(30,41,59,0.72); --st-ink3: rgba(30,41,59,0.45);
  --st-cell: #ffffff; --st-line: rgba(15,23,42,0.1); --st-press: rgba(15,23,42,0.04);
  --st-ok: #128a3e; --st-deg: #a85f00; --st-out: #c8261b; --st-none: rgba(15,23,42,0.1);
  --st-ok-bg: rgba(18,138,62,0.11); --st-deg-bg: rgba(204,122,0,0.14); --st-out-bg: rgba(200,38,27,0.1); }
.st-wrap { max-width: 1040px; margin: 0 auto; padding: 28px 24px 48px; }
.st-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; }
.st-head h1 { margin: 0; font-size: 2rem; line-height: 1.15; font-weight: 750; letter-spacing: -0.02em; }
.st-head p { margin: 6px 0 0; font-size: .95rem; color: var(--st-ink2); }
.st-refresh { flex: none; display: inline-flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 14px; border-radius: 10px;
  border: 1px solid var(--st-line); background: var(--st-cell); color: var(--st-ink); font: inherit; font-size: .9rem; font-weight: 600; cursor: pointer; }
.st-refresh:hover { background: var(--st-press); } .st-refresh:disabled { opacity: .6; cursor: default; }
.st-refresh svg { width: 17px; height: 17px; } .st-refresh svg.is-spinning { animation: st-spin .9s linear infinite; }
@keyframes st-spin { to { transform: rotate(360deg); } }
.st-refresh:focus-visible, .st-row-head:focus-visible, .st-bar:focus-visible, .st-open:focus-visible { outline: 2px solid #0a84ff; outline-offset: 2px; }

.st-mark { flex: none; } .st-mark.is-operational { color: var(--st-ok); } .st-mark.is-degraded { color: var(--st-deg); } .st-mark.is-outage { color: var(--st-out); }
.st-word.is-operational { color: var(--st-ok); } .st-word.is-degraded { color: var(--st-deg); } .st-word.is-outage { color: var(--st-out); }
.st-word { font-weight: 650; }

.st-banner { display: flex; align-items: center; gap: 16px; margin-top: 22px; padding: 20px 22px; border-radius: 16px; border: 1px solid var(--st-line); }
.st-banner.is-operational { background: var(--st-ok-bg); border-color: color-mix(in srgb, var(--st-ok) 35%, transparent); }
.st-banner.is-degraded { background: var(--st-deg-bg); border-color: color-mix(in srgb, var(--st-deg) 38%, transparent); }
.st-banner.is-outage { background: var(--st-out-bg); border-color: color-mix(in srgb, var(--st-out) 38%, transparent); }
.st-banner h2 { margin: 0; font-size: 1.35rem; line-height: 1.2; font-weight: 700; letter-spacing: -0.015em; }
.st-banner p { margin: 4px 0 0; font-size: .95rem; color: var(--st-ink2); }
.st-wait { flex: none; width: 30px; height: 30px; border-radius: 50%; border: 3px solid var(--st-none); border-top-color: var(--st-ink2); animation: st-spin .9s linear infinite; }
.st-stale { display: flex; align-items: center; gap: 8px; margin: 12px 2px 0; font-size: .88rem; color: var(--st-deg); }
.st-stale svg { width: 16px; height: 16px; flex: none; }

.st-groups { display: block; }
.st-group { margin-top: 28px; }
.st-group-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 0 4px 10px; }
.st-group-head h3 { margin: 0; font-size: 1.08rem; font-weight: 700; letter-spacing: -0.01em; }
.st-group-state { font-size: .85rem; color: var(--st-ink2); text-align: right; }
.st-group-state.is-degraded { color: var(--st-deg); font-weight: 600; } .st-group-state.is-outage { color: var(--st-out); font-weight: 600; }
.st-list { list-style: none; margin: 0; padding: 0; background: var(--st-cell); border: 1px solid var(--st-line); border-radius: 14px; overflow: hidden; }
.st-row + .st-row, .st-event + .st-event { border-top: 1px solid var(--st-line); }
.st-row-head { display: flex; align-items: center; gap: 14px; width: 100%; min-height: 58px; padding: 9px 14px 9px 16px; border: 0; background: none;
  color: inherit; font: inherit; text-align: left; cursor: pointer; }
.st-row-head:hover { background: var(--st-press); }
.st-row-main { flex: 1; min-width: 0; display: block; }
.st-row-name { display: block; font-size: 1rem; font-weight: 600; line-height: 1.3; letter-spacing: -0.01em; overflow-wrap: anywhere; }
.st-row-sub { display: block; margin-top: 2px; font-size: .86rem; line-height: 1.35; color: var(--st-ink2); }
.st-pill { flex: none; min-width: 176px; text-align: center; padding: 5px 12px; border-radius: 99px; font-size: .8rem; font-weight: 650; white-space: nowrap; }
.st-pill.is-operational { background: var(--st-ok-bg); color: var(--st-ok); } .st-pill.is-degraded { background: var(--st-deg-bg); color: var(--st-deg); }
.st-pill.is-outage { background: var(--st-out-bg); color: var(--st-out); }
.st-chev { flex: none; width: 18px; height: 18px; color: var(--st-ink3); transition: transform .18s ease; }
.st-row.is-open > .st-row-head .st-chev, .st-chev.is-up { transform: rotate(180deg); }
.st-more .st-row-name { font-weight: 600; }

.st-strip { display: flex; align-items: stretch; gap: 3px; height: 34px; }
.st-strip.is-small { flex: none; width: 178px; gap: 2px; height: 22px; }
.st-bar { flex: 1 1 0; min-width: 0; padding: 0; border: 0; border-radius: 3px; background: var(--st-none); }
button.st-bar { cursor: pointer; }
.st-bar.is-operational { background: var(--st-ok); } .st-bar.is-degraded { background: var(--st-deg); } .st-bar.is-outage { background: var(--st-out); }
.st-strip.is-small .st-bar.is-operational { opacity: .78; }
.st-bar.is-picked { box-shadow: 0 0 0 2px var(--st-ink); }

.st-detail { padding: 2px 16px 16px 50px; }
.st-blurb { margin: 0 0 10px; font-size: .9rem; color: var(--st-ink2); }
.st-facts { margin: 0 0 14px; display: grid; gap: 6px; }
.st-facts > div { display: grid; grid-template-columns: 170px minmax(0, 1fr); gap: 12px; font-size: .9rem; }
.st-facts dt { color: var(--st-ink2); } .st-facts dd { margin: 0; } .st-dim { color: var(--st-ink3); }
.st-hist { max-width: 560px; }
.st-hist-top, .st-hist-foot { display: flex; justify-content: space-between; gap: 12px; font-size: .78rem; color: var(--st-ink2); }
.st-hist-top { margin-bottom: 6px; } .st-hist-foot { margin-top: 6px; min-height: 1.2em; color: var(--st-ink3); }
.st-hist-day { color: var(--st-ink); }
.st-open { display: inline-flex; align-items: center; gap: 2px; margin-top: 12px; font-size: .9rem; font-weight: 600; color: #4aa3ff; text-decoration: none; }
.st-light .st-open { color: #0066d6; } .st-open svg { width: 16px; height: 16px; } .st-open:hover { text-decoration: underline; }

.st-event { display: flex; align-items: flex-start; gap: 14px; padding: 12px 16px; }
.st-event .st-mark { margin-top: 2px; }
.st-empty, .st-note { margin: 0; padding: 14px 16px; font-size: .9rem; color: var(--st-ink2); background: var(--st-cell); border: 1px solid var(--st-line); border-radius: 14px; }
.st-note { margin-top: 10px; background: none; border: 0; padding: 0 4px; font-size: .82rem; color: var(--st-ink3); }

@media (prefers-reduced-motion: reduce) { .st-chev { transition: none; } .st-refresh svg.is-spinning, .st-wait { animation-duration: 2.4s; } }

/* ── a phone: the app's look ── */
.st-page.is-phone { --st-cell: #1c1c1e; --st-line: rgba(84,84,88,0.6); --st-press: #2c2c2e; background: #000; min-height: 100vh; }
.st-page.is-phone.st-light { --st-cell: #ffffff; --st-line: rgba(60,60,67,0.2); --st-press: #e5e5ea; background: #f2f2f7; }
.is-phone .st-wrap { padding: calc(env(safe-area-inset-top, 0px) + 16px) 16px 28px; }
.is-phone .st-head { align-items: flex-start; }
.is-phone .st-head h1 { font-size: clamp(30px, 8.6vw, 36px); line-height: 1.12; }
.is-phone .st-head p { font-size: 15px; line-height: 1.35; }
.is-phone .st-refresh { width: 44px; height: 44px; min-height: 44px; padding: 0; justify-content: center; border-radius: 50%; border: 0; margin-top: 2px; }
.is-phone .st-refresh svg { width: 20px; height: 20px; }
.is-phone .st-banner { margin-top: 16px; padding: 16px; gap: 14px; border-radius: 14px; }
.is-phone .st-banner h2 { font-size: 20px; } .is-phone .st-banner p { font-size: 15px; }
.is-phone .st-group { margin-top: 24px; }
.is-phone .st-group-head { margin: 0 16px 7px; align-items: baseline; }
.is-phone .st-group-head h3 { font-size: 13px; font-weight: 500; letter-spacing: 0.02em; text-transform: uppercase; color: var(--st-ink2); }
.is-phone .st-group-state { font-size: 13px; }
.is-phone .st-list { border: 0; border-radius: 12px; }
.is-phone .st-row + .st-row, .is-phone .st-event + .st-event { border-top: 0.5px solid var(--st-line); }
.is-phone .st-row-head { min-height: 62px; gap: 12px; padding: 10px 12px 10px 14px; }
.is-phone .st-row-head:hover { background: none; } .is-phone .st-row-head:active { background: var(--st-press); }
.is-phone .st-row-name { font-size: 17px; font-weight: 500; letter-spacing: -0.02em; }
.is-phone .st-row-sub { font-size: 13.5px; }
.is-phone .st-detail { padding: 0 14px 16px; }
.is-phone .st-blurb { font-size: 14px; }
.is-phone .st-facts > div { grid-template-columns: 1fr; gap: 1px; font-size: 15px; }
.is-phone .st-facts dt { font-size: 13px; }
.is-phone .st-strip { height: 36px; gap: 2px; }
.is-phone .st-bar { border-radius: 2.5px; }
.is-phone .st-open { min-height: 44px; font-size: 16px; margin-top: 6px; }
.is-phone .st-event { padding: 12px 14px; gap: 12px; }
.is-phone .st-empty { border: 0; border-radius: 12px; font-size: 15px; }
.is-phone .st-note { padding: 0 16px; font-size: 13px; }
`;
