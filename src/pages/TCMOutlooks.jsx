/* ════════════════════════════════════════════════════════════════════════════
   TCM & MWUK
   ────────────────────────────────────────────────────────────────────────────
   Three of MyWeatherUK's own models behind one page, chosen from the bar at the
   top of it: TCM NOVA (thunderstorms, TCMNova.jsx), TCM V3 (the thunderstorm risk
   areas, TCMOutlooksV3.jsx) and MWUK FROST (snow, TCMFrost.jsx). The section was
   "TCM Outlooks" and FROST a page of its own until 17 Dec 2026.

   Each has its address, so it can be linked to and Back means something:
   /TCMNova, /TCMFrost, and /TCMOutlooks, which opens the model last looked at.
   /TCMHyper opens TCM NOVA with its Hyper-Short picked (on phones it is a model of its own).
   Phones have a screen of their own: components/tcm/TCMScreen.jsx.
   ════════════════════════════════════════════════════════════════════════════ */
import React, { useEffect, useState } from 'react';
import { CloudLightning, CloudSnow, Loader2 } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import TCMOutlooksV3 from './TCMOutlooksV3';
import TCMNova from './TCMNova';
import TCMFrost from './TCMFrost';
import { useTheme } from '@/components/ThemeContext';
import { AccountNeeded, useMember } from '@/components/auth/AccountGate';
import { ACCOUNT_PAGES, apiNeedsAccount } from '@/lib/accountAccess';

const MODELS = [
  { id: 'nova', name: 'TCM NOVA', what: 'Thunderstorms: UK, Europe, North Africa', path: '/TCMNova' },
  { id: 'v3', name: 'TCM V3', what: 'Thunderstorm risk areas', path: '/TCMOutlooks' },
  { id: 'frost', name: 'MWUK FROST', what: 'Snow, ten days', path: '/TCMFrost' },
];

/* the section's name, the models, and the 3-day outlook the model on show makes (server/tcmOutlook.js, server/snowOutlook.js), open to everyone */
function ModelBar({ engine, setEngine }) {
  const { isDark } = useTheme();
  const [params] = useSearchParams(), where = params.get('area') === 'europe' ? '?area=europe' : '';
  return (
    <div className={`tcm-models${isDark ? ' is-dark' : ''}`}>
      <style>{`
        .tcm-models{--ink:#0f172a;--mid:#475569;--on:#0284c7;background:#fff;border-bottom:1px solid rgba(15,23,42,.1);color:var(--ink)}
        .tcm-models.is-dark{--ink:#f1f5f9;--mid:#94a3b8;--on:#38bdf8;background:#0b1424;border-bottom-color:rgba(148,163,184,.18)}
        .tcm-models-in{max-width:1360px;margin:0 auto;padding:0 16px;display:flex;align-items:stretch;gap:26px}
        .tcm-models b.tcm-models-name{align-self:center;font-size:1.06rem;font-weight:900;letter-spacing:-.02em;white-space:nowrap}
        .tcm-models-tabs{display:flex;flex:1;min-width:0;gap:4px}
        .tcm-models-tabs button{display:grid;gap:1px;padding:10px 16px 9px;border:0;border-bottom:3px solid transparent;background:none;cursor:pointer;text-align:left;font:inherit;color:var(--mid);white-space:nowrap}
        .tcm-models-tabs button b{font-size:.88rem;font-weight:800;color:var(--ink)}
        .tcm-models-tabs button span{font-size:.7rem}
        .tcm-models-tabs button:hover{background:rgba(148,163,184,.1)}
        .tcm-models-tabs button[aria-selected=true]{border-bottom-color:var(--on)}
        .tcm-models-tabs button[aria-selected=true] b{color:var(--on)}
        .tcm-models-tabs button:focus-visible,.tcm-models a:focus-visible{outline:2px solid var(--on);outline-offset:-2px}
        .tcm-models a{align-self:center;display:inline-flex;align-items:center;gap:6px;font-size:.78rem;font-weight:700;color:var(--on);text-decoration:none;white-space:nowrap}
        @media (max-width:900px){.tcm-models-in{gap:12px}.tcm-models-tabs button{padding:10px 10px 9px}.tcm-models-tabs button span{display:none}}
      `}</style>
      <div className="tcm-models-in">
        <b className="tcm-models-name">TCM & MWUK</b>
        <div className="tcm-models-tabs" role="tablist" aria-label="Model">
          {MODELS.map((m) => (
            <button key={m.id} type="button" role="tab" aria-selected={engine === m.id} onClick={() => setEngine(m.id)}>
              <b>{m.name}</b><span>{m.what}</span>
            </button>
          ))}
        </div>
        {engine === 'frost'
          ? <Link to={`/SnowOutlook${where}`} title="Snow Outlook for the next three days, with a map on the days with a real chance"><CloudSnow size={15} />3-day snow outlook</Link>
          : <Link to={`/TCMOutlook${where}`} title="Thunderstorm Outlook for the next three days, with a map on the days with a real chance"><CloudLightning size={15} />3-day storm outlook</Link>}
      </div>
    </div>
  );
}

export default function TCMOutlooks({ forceEngine, product }) {
  const navigate = useNavigate();
  const auth = useMember();
  /* the address names a model, or the one last looked at: TCM V3 for a first visit */
  const [last, setLast] = useState(() => {
    try { const e = localStorage.getItem('tcm_engine'); return MODELS.some((m) => m.id === e) ? e : 'v3'; } catch { return 'v3'; }
  });
  const engine = forceEngine || last;
  const setEngine = (next) => {
    setLast(next);
    navigate(MODELS.find((m) => m.id === next).path);
  };
  useEffect(() => {
    setLast(engine);
    try { localStorage.setItem('tcm_engine', engine); } catch { /* storage blocked */ }
  }, [engine]);

  /* TCM NOVA and MWUK FROST have been open to everyone since 9 Dec 2026 (the user: "remove the thing that you need
     to log in to see stuff"). The lock stays for the day lib/accountAccess.js names either again; V3 is always open. */
  const locked = engine === 'nova' ? apiNeedsAccount('/api/nova/main/latest')
    : engine === 'frost' && (!!ACCOUNT_PAGES.tcmfrost || apiNeedsAccount('/api/frost/runs'));

  let view;
  if (engine === 'v3') view = <TCMOutlooksV3 embedded />;
  else if (locked && auth.loading) view = <div className="acg-wait"><Loader2 className="animate-spin" aria-label="Loading" /></div>;
  else if (locked && !auth.member) {
    view = (
      <AccountNeeded what={engine === 'frost' ? 'MWUK FROST' : 'TCM NOVA'}
        why={`${engine === 'frost' ? 'MWUK FROST, the 2 km snow model,' : 'TCM NOVA, the 2 km thunderstorm model,'} is for MyWeatherUK members. An account is free and takes under a minute. TCM V3 is open to everyone.`}>
        <p className="acg-more"><button type="button" onClick={() => setEngine('v3')}>View TCM V3 instead</button></p>
      </AccountNeeded>
    );
  } else view = engine === 'frost' ? <TCMFrost /> : <TCMNova product={product} />;

  return (
    <>
      <ModelBar engine={engine} setEngine={setEngine} />
      {view}
    </>
  );
}
