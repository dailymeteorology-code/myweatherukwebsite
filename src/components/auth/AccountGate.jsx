/* "This needs a free account", in place of what is locked (3 Dec 2026; the list is src/lib/accountAccess.js and
   the server refuses the data itself: server/accountGate.js).

   <AccountNeeded what="TCM NOVA" />           the message and the way in: Sign in, Create account
   <RequireAccount what="TCM FROST">…</…>        the page for a signed-in visitor, the message for anyone else
   signInHref() / registerHref()               the sign-in pages, coming back here afterwards */
import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Lock, Loader2 } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { useTheme } from '@/components/ThemeContext';
import './account-gate.css';

const here = (loc) => `${loc.pathname}${loc.search}${loc.hash}`;
export const signInHref = (from) => `/login?from_url=${encodeURIComponent(from)}`;
export const registerHref = (from) => `/register?from_url=${encodeURIComponent(from)}`;

/** Is the visitor signed in? { member, loading } */
export function useMember() {
  const { isAuthenticated, isLoadingAuth } = useAuth();
  return { member: !!isAuthenticated, loading: !!isLoadingAuth };
}

export function AccountNeeded({ what, why = null, children = null, compact = false }) {
  const loc = useLocation();
  const { isDark } = useTheme();
  const from = here(loc);
  return (
    <div className={`acg${compact ? ' is-compact' : ''} ${isDark ? 'is-dark' : 'is-light'}`} role="region" aria-label={`${what} needs an account`}>
      <div className="acg-card">
        <span className="acg-icon" aria-hidden="true"><Lock /></span>
        <h2>Sign in to see {what}</h2>
        <p>{why || `${what.replace(/^the /, 'The ')} is for MyWeatherUK members. An account is free and takes under a minute.`}</p>
        <div className="acg-actions">
          <Link className="acg-btn" to={signInHref(from)}>Sign in</Link>
          <Link className="acg-btn is-quiet" to={registerHref(from)}>Create a free account</Link>
        </div>
        {children}
      </div>
    </div>
  );
}

export default function RequireAccount({ what, why, children }) {
  const { member, loading } = useMember();
  if (!what) return children;            // a page no longer on the list (lib/accountAccess.js ACCOUNT_PAGES): open
  if (loading) return <div className="acg-wait"><Loader2 className="animate-spin" aria-label="Loading" /></div>;
  if (!member) return <AccountNeeded what={what} why={why} />;
  return children;
}
