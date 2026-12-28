/* Create account (rebuilt 3 Dec 2026: components/auth/AuthShell.jsx). Name (optional), email and one password
   with a strength meter and a show button in place of a second "confirm" box; then the emailed code
   (components/auth/VerifyCode.jsx), which signs you in. While the site cannot send that code (28 Dec 2026), the page says so and
   offers Google alone. */
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, User } from 'lucide-react';
import { mwuk } from '@/api/mwuk';
import AuthShell, { Field, PasswordField, Submit, Notice, plainError, nextPage, useCarry } from '@/components/auth/AuthShell';
import SocialSignIn from '@/components/auth/SocialSignIn';
import VerifyCode from '@/components/auth/VerifyCode';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Register() {
  const carry = useCarry();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [taken, setTaken] = useState(false);
  const [bad, setBad] = useState({});
  const [busy, setBusy] = useState(false);
  const [verify, setVerify] = useState(false);
  const [byEmail, setByEmail] = useState(true);              // can the code reach anybody?
  useEffect(() => { let on = true; mwuk.auth.providers().then((p) => { if (on) setByEmail(p.email); }).catch(() => {}); return () => { on = false; }; }, []);

  const submit = async (e) => {
    e.preventDefault();
    const mail = email.trim();
    const problems = {};
    if (!EMAIL.test(mail)) problems.email = 'Enter an email address like name@example.com';
    if (password.length < 8) problems.password = 'Use at least 8 characters';
    setBad(problems); setError(''); setTaken(false);
    if (Object.keys(problems).length) return;
    setBusy(true);
    try {
      await mwuk.auth.register({ email: mail, password, full_name: name.trim() || undefined });
      setVerify(true);
    } catch (err) {
      if (err?.status === 409) setTaken(true);
      else setError(plainError(err, 'We could not create your account. Please try again.'));
    } finally { setBusy(false); }
  };

  if (verify) return <VerifyCode email={email.trim()} onBack={() => setVerify(false)} />;

  return (
    <AuthShell mode="register" title="Create your account" subtitle="Free, and it takes under a minute."
      foot={<>Already have an account? <Link className="au-link" to={carry('/login')}>Sign in</Link></>}>
      <SocialSignIn redirect={nextPage()} onError={setError} only={!byEmail} />
      {error && <Notice>{error}</Notice>}
      {taken && (
        <Notice tone="info">
          <p>There is already an account with that email.</p>
          <p><Link className="au-link" to={carry('/login')}>Sign in</Link> or <Link className="au-link" to={carry('/forgot-password')}>reset the password</Link>.</p>
        </Notice>
      )}
      {!byEmail && (
        <Notice tone="info">
          <p>Creating an account with an email address and a password is on hold: the site cannot send its codes at the moment.</p>
          <p>Continue with Google instead. It takes one tap.</p>
        </Notice>
      )}
      {byEmail && <form className="au-form" onSubmit={submit} noValidate>
        <Field id="name" label="Your name" optional icon={User} type="text" autoComplete="name" autoFocus
          placeholder="What should we call you?" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        <Field id="email" label="Email" icon={Mail} type="email" autoComplete="email" inputMode="email" required
          placeholder="you@example.com" value={email} error={bad.email}
          onChange={(e) => { setEmail(e.target.value); if (bad.email) setBad((b) => ({ ...b, email: undefined })); }} />
        <PasswordField id="password" label="Choose a password" autoComplete="new-password" meter value={password} error={bad.password}
          onChange={(e) => { setPassword(e.target.value); if (bad.password) setBad((b) => ({ ...b, password: undefined })); }} />
        <Submit busy={busy} busyText="Creating your account…">Create account</Submit>
      </form>}
      {byEmail && <p className="au-small">We will email you a code to confirm the address is yours.</p>}
    </AuthShell>
  );
}
