/* Whether the person signed in is an admin: only for which controls are shown. The server checks every write itself.
   The answer is kept for a moment and shared, so the parts of a page that ask do not each ask the server. */
import { mwuk } from '@/api/mwuk';

const KEEP_MS = 20_000;
let kept = null, asking = null;                               // { value, at }; the question under way

export async function isCurrentUserAdmin() {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.value;
  asking ??= mwuk.auth.me().then((u) => u?.role === 'admin', () => false)
    .then((value) => { kept = { value, at: Date.now() }; asking = null; return value; });
  return asking;
}
