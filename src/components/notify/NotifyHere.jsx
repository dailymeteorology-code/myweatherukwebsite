/* "Where I am" for notifications (4 Dec 2026): while MyWeatherUK is open on a device that was set to report where
   it is (the Notifications page's "Where I am"), its location is sent every 15 minutes, and when the page comes
   back into view. Only when location is already allowed: it never asks. Draws nothing. */
import { useEffect } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { reportsHere, sendHere } from '@/lib/notify';

export default function NotifyHere() {
  const { isAuthenticated } = useAuth();
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    let last = 0;
    const go = () => {
      if (!reportsHere() || document.visibilityState !== 'visible' || Date.now() - last < 10 * 60e3) return;
      last = Date.now();
      sendHere(false).catch(() => {});
    };
    const first = setTimeout(go, 8000);
    const every = setInterval(go, 15 * 60e3);
    document.addEventListener('visibilitychange', go);
    return () => { clearTimeout(first); clearInterval(every); document.removeEventListener('visibilitychange', go); };
  }, [isAuthenticated]);
  return null;
}
