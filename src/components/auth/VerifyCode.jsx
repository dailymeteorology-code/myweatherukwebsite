/* The six-figure code that proves an email address is yours (after creating an account, or signing in to one
   not yet confirmed). It checks the code by itself once all six figures are in, and a new code can be asked
   for once a minute. */
import React, { useEffect, useRef, useState } from 'react';
import { MailCheck } from 'lucide-react';
import { mwuk } from '@/api/mwuk';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import AuthShell, { Notice, Submit, plainError, nextPage } from '@/components/auth/AuthShell';

const WAIT = 60;

export default function VerifyCode({ email, onBack, justSent = true }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [wait, setWait] = useState(justSent ? WAIT : 0);
  const tried = useRef('');

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const check = async (value = code) => {
    if (value.length < 6 || busy) return;
    tried.current = value;
    setError(''); setInfo(''); setBusy(true);
    try {
      await mwuk.auth.verifyOtp({ email, otpCode: value });
      window.location.href = nextPage();
    } catch (err) {
      setError(plainError(err, 'That code is not right. Check it and try again.'));
      setBusy(false);
    }
  };

  /* all six in (typed or pasted): check at once, but never the same wrong code twice */
  useEffect(() => { if (code.length === 6 && code !== tried.current) check(code); }, [code]);   // eslint-disable-line react-hooks/exhaustive-deps

  const resend = async () => {
    setError(''); setInfo('');
    try {
      await mwuk.auth.resendOtp(email);
      setInfo('A new code is on its way. It can take a minute or two to arrive.');
      setCode(''); tried.current = '';
      setWait(WAIT);
    } catch (err) {
      setError(plainError(err, 'We could not send a new code. Please try again.'));
    }
  };

  return (
    <AuthShell icon={MailCheck} title="Check your email" subtitle={<>Enter the 6-figure code we sent to <b>{email}</b>.</>}>
      {error && <Notice>{error}</Notice>}
      {info && <Notice tone="ok">{info}</Notice>}
      <form onSubmit={(e) => { e.preventDefault(); check(); }}>
        <div className="au-otp">
          <InputOTP maxLength={6} value={code} onChange={(v) => setCode(v.replace(/\D/g, ''))} pasteTransformer={(t) => t.replace(/\D/g, '')} autoFocus autoComplete="one-time-code" inputMode="numeric" aria-label="Six-figure code">
            <InputOTPGroup>
              {[0, 1, 2, 3, 4, 5].map((i) => <InputOTPSlot key={i} index={i} className="au-otp-slot" />)}
            </InputOTPGroup>
          </InputOTP>
        </div>
        <Submit busy={busy} busyText="Checking…" disabled={code.length < 6}>Confirm and continue</Submit>
      </form>
      <p className="au-small">
        No email? Check your junk folder, or{' '}
        <button type="button" className="au-link" onClick={resend} disabled={wait > 0}>
          {wait > 0 ? `send a new code in ${wait}s` : 'send a new code'}
        </button>.
      </p>
      {onBack && (
        <p className="au-foot"><button type="button" className="au-link" onClick={onBack}>Use a different email</button></p>
      )}
    </AuthShell>
  );
}
