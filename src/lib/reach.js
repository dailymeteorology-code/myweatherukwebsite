/* Asking the site for something (25 Dec 2026).

   A request that comes to nothing is made twice more within five seconds: a phone's connection is often not back yet when the page
   wakes up, and for some seconds after an update the server is still starting, when what stands in front of it answers 502. After
   that the page is told in plain words, not with the browser's "Failed to fetch". `lost` marks such an error: the page asks again
   soon, and leaves what it has on show. */
export const LOST = 'The site may be down, or your connection may have dropped. This page will keep trying.';
/** How long a page waits before it asks again (ms). */
export const AGAIN = 10e3;
const PAUSES = [1500, 3500];

export async function reach(url, options, pauses = PAUSES) {
  for (let k = 0; ; k += 1) {
    const r = await fetch(url, options).catch((e) => { if (e?.name === 'AbortError') throw e; return null; });
    if (r && (r.status < 502 || r.status > 504)) return r;
    if (k >= pauses.length) throw Object.assign(new Error(LOST), { lost: true });
    await new Promise((go) => { setTimeout(go, pauses[k]); });
  }
}
