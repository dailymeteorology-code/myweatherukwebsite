// Tiny helper so MobileHeader can read a fallback logo without re-fetching SiteSettings.
import { useEffect, useState } from 'react';
import { mwuk } from '@/api/mwuk';

let _cached = null;
let _inFlight = null;

export function useLogo() {
  const [logo, setLogo] = useState(_cached);
  useEffect(() => {
    if (_cached) return;
    if (!_inFlight) {
      _inFlight = mwuk.entities.SiteSettings.list()
        .then(list => { _cached = list?.[0]?.logo_url || ''; return _cached; })
        .catch(() => '');
    }
    _inFlight.then(setLogo);
  }, []);
  return logo;
}