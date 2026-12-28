/* Forgot password (rebuilt 3 Dec 2026: components/auth/AuthShell.jsx). Always the same answer, whether or not
   the address has an account, so the page cannot be used to find out who has one. While the site cannot send the link
   (28 Dec 2026), the page says so before anything is typed. */
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, KeyRound, MailCheck } from 'lucide-react';
import { mwuk } from '@/api/mwuk';
import AuthShell, { Field, Submit, Notice, plainError, nextPage, useCarry } from '@/components/auth/AuthShell';
import SocialSignIn from '@/components/auth/SocialSignIn';

export default function ForgotPassword() {
  const carry = useCarry();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [byEmail, setByEmail] = useState(true);              // can the link reach anybody?
  useEffect(() => { let on = true; mwuk.auth.providers().then((p) => { if (on) setByEmail(p.email); }).catch(() => {}); return () => { on = false; }; }, []);

  const submit = async (e) => {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      await mwuk.auth.resetPasswordRequest(email.trim());
      setSent(true);
    } catch (err) {
      setError(plainError(err, 'We could not send the link. Please try again.'));
    } finally { setBusy(false); }
  };

  const back = <Link className="au-link" to={carry('/login')}>Back to sign in</Link>;

  if (!byEmail) {
    return (
      <AuthShell icon={KeyRound} title="Forgot your password?" subtitle="A new password is set through a link by email." foot={back}>
        {error && <Notice>{error}</Notice>}
        <Notice tone="info"><p>The site cannot send emails at the moment. If your address is also a Google account, continue with Google: it opens the same account.</p></Notice>
        <SocialSignIn redirect={nextPage()} onError={setError} only />
      </AuthShell>
    );
  }

  if (sent) {
    return (
      <AuthShell icon={MailCheck} title="Check your email" subtitle={<>If <b>{email.trim()}</b> has a MyWeatherUK account, a link to choose a new password is on its way.</>} foot={back}>
        <Notice tone="info"><p>The link works for one hour. No email after a few minutes? Check your junk folder.</p></Notice>
        <Submit type="button" quiet onClick={() => { setSent(false); }}>Use a different email</Submit>
      </AuthShell>
    );
  }

  return (
    <AuthShell icon={KeyRound} title="Forgot your password?" subtitle="Enter your email and we will send you a link to choose a new one." foot={back}>
      {error && <Notice>{error}</Notice>}
      <form className="au-form" onSubmit={submit}>
        <Field id="email" label="Email" icon={Mail} type="email" autoComplete="email" inputMode="email" autoFocus required
          placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <Submit busy={busy} busyText="Sending…">Send me a link</Submit>
      </form>
    </AuthShell>
  );
}
