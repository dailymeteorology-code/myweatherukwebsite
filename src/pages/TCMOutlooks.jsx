/* ════════════════════════════════════════════════════════════════════════════
   TCM & MWUK
   ────────────────────────────────────────────────────────────────────────────
   MyWeatherUK's own storm and snow models behind one page, chosen from the bar at
   the top of it: TCM NOVA (thunderstorms, TCMNova.jsx), its Hyper-Short (rain and
   storms for the next 24 hours, TCMNova.jsx too), MWUK FROST (snow, TCMFrost.jsx)
   and TCM V3 (the thunderstorm risk areas, TCMOutlooksV3.jsx). The section was
   "TCM Outlooks" and FROST a page of its own until 17 Dec 2026.

   Each has its address, so it can be linked to and Back means something:
   /TCMNova, /TCMHyper, /TCMFrost, and /TCMOutlooks, which opens the model last
   looked at. The bar and the page's look are components/tcm/stormFrame.jsx.
   Phones have a screen of their own: components/tcm/TCMScreen.jsx.
   ════════════════════════════════════════════════════════════════════════════ */
import React, { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import TCMOutlooksV3 from './TCMOutlooksV3';
import TCMNova from './TCMNova';
import TCMFrost from './TCMFrost';
import { Bar, Frame, MODELS, StormPage, usePageLook } from '@/components/tcm/stormFrame';
import { AccountNeeded, useMember } from '@/components/auth/AccountGate';
import { ACCOUNT_PAGES, apiNeedsAccount } from '@/lib/accountAccess';

export default function TCMOutlooks({ forceEngine, product }) {
  const navigate = useNavigate();
  const auth = useMember();
  const [dark, setDark] = usePageLook();
  /* the address names a model, or the one last looked at: TCM V3 for a first visit */
  const [last, setLast] = useState(() => {
    try { const e = localStorage.getItem('tcm_engine'); return MODELS.some((m) => m.id === e) ? e : 'v3'; } catch { return 'v3'; }
  });
  const engine = product === 'hyper' ? 'hyper' : forceEngine || last;
  useEffect(() => {
    setLast(engine);
    try { localStorage.setItem('tcm_engine', engine); } catch { /* storage blocked */ }
  }, [engine]);
  const page = useMemo(() => ({ engine, dark, setDark, setEngine: (next) => { setLast(next); navigate(MODELS.find((m) => m.id === next).path); } }), [engine, dark, setDark, navigate]);

  /* TCM NOVA and MWUK FROST have been open to everyone since 9 Dec 2026 (the user: "remove the thing that you need
     to log in to see stuff"). The lock stays for the day lib/accountAccess.js names either again; V3 is always open. */
  const locked = engine === 'nova' || engine === 'hyper' ? apiNeedsAccount('/api/nova/main/latest')
    : engine === 'frost' && (!!ACCOUNT_PAGES.tcmfrost || apiNeedsAccount('/api/frost/runs'));

  let view;
  if (locked && (auth.loading || !auth.member)) {
    view = (
      <Frame>
        <Bar />
        {auth.loading ? <div className="acg-wait"><Loader2 className="animate-spin" aria-label="Loading" /></div> : (
          <AccountNeeded what={engine === 'frost' ? 'MWUK FROST' : 'TCM NOVA'}
            why={`${engine === 'frost' ? 'MWUK FROST, the 2 km snow model,' : 'TCM NOVA, the 2 km thunderstorm model,'} is for MyWeatherUK members. An account is free and takes under a minute. TCM V3 is open to everyone.`}>
            <p className="acg-more"><button type="button" onClick={() => page.setEngine('v3')}>View TCM V3 instead</button></p>
          </AccountNeeded>
        )}
      </Frame>
    );
  } else view = engine === 'v3' ? <TCMOutlooksV3 /> : engine === 'frost' ? <TCMFrost /> : <TCMNova key={engine} product={engine === 'hyper' ? 'hyper' : undefined} />;

  return <StormPage.Provider value={page}>{view}</StormPage.Provider>;
}
