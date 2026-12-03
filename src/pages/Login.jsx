/* Sign in (rebuilt 3 Dec 2026: components/auth/AuthShell.jsx). Back to the page that sent you here once signed
   in; an account whose email is not yet confirmed is offered a new code straight away. */
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import AuthShell, { Field, PasswordField, Submit, Notice, plainError, nextPage, useCarry } from '@/components/auth/AuthShell';
import SocialSignIn from '@/components/auth/SocialSignIn';
import VerifyCode from '@/components/auth/VerifyCode';

export default function Login() {
  const carry = useCarry();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [verify, setVerify] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError(''); setUnconfirmed(false); setBusy(true);
    try {
      await base44.auth.loginViaEmailPassword(email.trim(), password);
      window.location.href = nextPage();
    } catch (err) {
      if (err?.status === 403 && /verify/i.test(err.message || '')) setUnconfirmed(true);
      else if (err?.status === 401) setError('That email and password do not match. Check them, or reset your password.');
      else setError(plainError(err, 'Signing in did not work. Please try again.'));
      setBusy(false);
    }
  };

  const sendCode = async () => {
    setError('');
    try { await base44.auth.resendOtp(email.trim()); setVerify(true); }
    catch (err) { setError(plainError(err, 'We could not send a code. Please try again.')); }
  };

  if (verify) return <VerifyCode email={email.trim()} onBack={() => setVerify(false)} />;

  return (
    <AuthShell mode="signin" title="Welcome back" subtitle="Sign in to your MyWeatherUK account."
      foot={<>New here? <Link className="au-link" to={carry('/register')}>Create a free account</Link></>}>
      <SocialSignIn redirect={nextPage()} onError={setError} />
      {error && <Notice>{error}</Notice>}
      {unconfirmed && (
        <Notice tone="info">
          <p>This account's email is not confirmed yet.</p>
          <p><button type="button" className="au-link" onClick={sendCode}>Send me a code to confirm it</button></p>
        </Notice>
      )}
      <form className="au-form" onSubmit={submit} noValidate={false}>
        <Field id="email" label="Email" icon={Mail} type="email" autoComplete="email" inputMode="email" autoFocus required
          placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <PasswordField id="password" value={password} onChange={(e) => setPassword(e.target.value)}
          aside={<Link className="au-link" to={carry('/forgot-password')}>Forgot password?</Link>} />
        <Submit busy={busy} busyText="Signing in…">Sign in</Submit>
      </form>
    </AuthShell>
  );
}
