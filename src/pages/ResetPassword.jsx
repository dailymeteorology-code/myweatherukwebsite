/* Choose a new password, from the emailed link (rebuilt 3 Dec 2026: components/auth/AuthShell.jsx). One
   password box with a strength meter and a show button; then a clear "done" and the way to sign in. */
import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { KeyRound, CheckCircle2, LinkIcon } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import AuthShell, { PasswordField, Submit, Notice, plainError } from '@/components/auth/AuthShell';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const resetToken = params.get('token');
  const [password, setPassword] = useState('');
  const [bad, setBad] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  if (!resetToken) {
    return (
      <AuthShell icon={LinkIcon} title="This link does not work" subtitle="It may be incomplete. Ask for a new one and use the newest email."
        foot={<Link className="au-link" to="/login">Back to sign in</Link>}>
        <Link to="/forgot-password" className="au-btn" style={{ textDecoration: 'none' }}>Send me a new link</Link>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell icon={CheckCircle2} title="Password changed" subtitle="Sign in with your new password.">
        <Link to="/login" className="au-btn" style={{ textDecoration: 'none' }}>Sign in</Link>
      </AuthShell>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    if (password.length < 8) { setBad('Use at least 8 characters'); return; }
    setBad(''); setError(''); setBusy(true);
    try {
      await base44.auth.resetPassword({ resetToken, newPassword: password });
      setDone(true);
    } catch (err) {
      setError(err?.status === 400 && /invalid|expired/i.test(err.message || '')
        ? 'This link has expired or was already used. Ask for a new one.'
        : plainError(err, 'We could not change your password. Please try again.'));
    } finally { setBusy(false); }
  };

  return (
    <AuthShell icon={KeyRound} title="Choose a new password" subtitle="Make it one you do not use anywhere else."
      foot={<Link className="au-link" to="/login">Back to sign in</Link>}>
      {error && <Notice>{error} {/expired/.test(error) && <Link className="au-link" to="/forgot-password">Send a new link</Link>}</Notice>}
      <form className="au-form" onSubmit={submit} noValidate>
        <PasswordField id="password" label="New password" autoComplete="new-password" meter autoFocus value={password} error={bad}
          onChange={(e) => { setPassword(e.target.value); if (bad) setBad(''); }} />
        <Submit busy={busy} busyText="Saving…">Save new password</Submit>
      </form>
    </AuthShell>
  );
}
