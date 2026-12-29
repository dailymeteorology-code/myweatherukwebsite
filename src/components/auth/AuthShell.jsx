/* Signing in (3 Dec 2026, the user: "make the sign in and sign up page much much better").

   The frame every sign-in page shares (/login, /register, /forgot-password, /reset-password) and its parts:
   on a computer the site's name and what an account is for on the left and the card on the right; on a phone
   the card alone. Light and dark follow the site's theme; the isobars behind are drawn for this page. Plain
   words throughout: "Sign in" and "Create account", one name each. */
import React, { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, Loader2, AlertCircle, CheckCircle2, SlidersHorizontal, Bell, MapPin, ArrowUpFromLine } from 'lucide-react';
import { useTheme } from '@/components/ThemeContext';
import { useLogo } from '@/components/MobileHeaderLogo';
import { sized } from '@/lib/sizedImage';
import './auth.css';

/** Where to go once signed in: the page that sent the visitor here (?from_url=, same site only), else home. */
export function nextPage(search = typeof window !== 'undefined' ? window.location.search : '') {
  try {
    const raw = new URLSearchParams(search).get('from_url');
    if (!raw) return '/';
    const u = new URL(raw, window.location.origin);
    if (u.origin !== window.location.origin) return '/';
    if (/^\/(login|register|forgot-password|reset-password)\b/i.test(u.pathname)) return '/';
    return `${u.pathname}${u.search}${u.hash}` || '/';
  } catch { return '/'; }
}

/** The same ?from_url= carried to the other sign-in pages, so switching between them keeps it. */
function useCarry() {
  const { search } = useLocation();
  const from = new URLSearchParams(search).get('from_url');
  return (path) => (from ? `${path}?from_url=${encodeURIComponent(from)}` : path);
}

function Wordmark({ logo }) {
  return (
    <Link to="/" className="au-logo" aria-label="MyWeatherUK home">
      {logo ? <img src={sized(logo, 320)} alt="" decoding="async" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : null}
      <b translate="no">MyWeather<span>UK</span></b>
    </Link>
  );
}

function Isobars() {
  return (
    <svg className="au-iso" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {/* a low out west, its isobars opening eastward, and a ridge to the south-east */}
      <path d="M262 318c64-58 176-62 236-6 58 54 40 150-30 192-72 42-182 30-228-34-38-52-28-110 22-152z" />
      <path d="M190 282c108-104 300-112 404-12 96 92 74 254-46 324-120 70-304 52-384-58-66-90-54-176 26-254z" />
      <path d="M112 236c150-150 420-164 566-20 136 134 106 360-62 456-170 96-424 72-538-82-94-128-80-246 34-354z" />
      <path d="M-20 168c210-214 584-236 788-30 154 156 166 370 40 520-150 178-450 236-668 150" />
      <path d="M-60 70c290-220 720-250 960-40 180 158 230 380 140 560-110 220-360 330-620 330" />
      <path d="M640 -20c160 120 300 160 470 150 150-10 260 40 360 130" />
      <path d="M1460 560c-120-30-230-10-320 60-110 86-140 210-110 360" />
      <path d="M1460 660c-80-20-160-4-224 46-76 60-98 146-78 230" />
    </svg>
  );
}

/** The page: brand side (computers), the card, and the way back to the site. `mode` 'signin' | 'register'
 *  shows the switch between the two; other pages leave it out. */
export default function AuthShell({ mode = null, icon: Icon = null, title, subtitle, children, foot = null }) {
  const { isDark } = useTheme();
  const logo = useLogo();
  const carry = useCarry();
  return (
    <div className={`au ${isDark ? 'is-dark' : 'is-light'}`}>
      <Isobars />
      <div className="au-top">
        <Link to="/" className="au-back"><ArrowLeft aria-hidden="true" />Back to MyWeatherUK</Link>
      </div>
      <main className="au-main">
        <section className="au-brand" aria-label="About accounts">
          <Wordmark logo={logo} />
          <h2>Your weather, set up your way.</h2>
          <p>A free account keeps your choices with you, on this computer, your phone and anywhere else you sign in.</p>
          <ul className="au-perks">
            <li><i><SlidersHorizontal /></i><div><b>Your settings everywhere</b><span>Units, theme and language follow you to every device you sign in on.</span></div></li>
            <li><i><Bell /></i><div><b>Notifications</b><span>Your forecast when you want it, and word of rain, lightning and warnings on the way.</span></div></li>
            <li><i><MapPin /></i><div><b>Your places remembered</b><span>Your saved and recent places are there next time, on any device.</span></div></li>
          </ul>
        </section>

        <div className="au-card au-enter">
          <div className="au-card-logo"><Wordmark logo={logo} /></div>
          {mode && (
            <nav className="au-switch" aria-label="Sign in or create an account">
              <Link to={carry('/login')} aria-current={mode === 'signin' ? 'page' : undefined}>Sign in</Link>
              <Link to={carry('/register')} aria-current={mode === 'register' ? 'page' : undefined}>Create account</Link>
            </nav>
          )}
          <header className="au-head">
            {Icon && <div className="au-head-icon"><Icon aria-hidden="true" /></div>}
            <h1>{title}</h1>
            {subtitle && <p>{subtitle}</p>}
          </header>
          {children}
          {foot && <p className="au-foot">{foot}</p>}
        </div>
      </main>
    </div>
  );
}

export { useCarry };

/* ── the parts ──────────────────────────────────────────────────────────── */

export function Notice({ tone = 'bad', children }) {
  const I = tone === 'ok' ? CheckCircle2 : AlertCircle;
  return (
    <div className={`au-note is-${tone}`} role={tone === 'bad' ? 'alert' : 'status'}>
      <I aria-hidden="true" /><div>{children}</div>
    </div>
  );
}

export function Msg({ tone = '', children, id }) {
  if (!children) return null;
  return <p className={`au-msg${tone ? ` is-${tone}` : ''}`} id={id}>{tone === 'bad' && <AlertCircle aria-hidden="true" />}{tone === 'ok' && <CheckCircle2 aria-hidden="true" />}{children}</p>;
}

export function Field({ id, label, optional = false, icon: I, error, hint, aside = null, ...input }) {
  const msgId = `${id}-msg`;
  return (
    <div className="au-field">
      <div className="au-label-row">
        <label className="au-label" htmlFor={id}>{label}{optional && <small>(optional)</small>}</label>
        {aside}
      </div>
      <div className="au-box">
        {I && <I className="au-ico" aria-hidden="true" />}
        <input id={id} className="au-input" aria-invalid={error ? 'true' : undefined} aria-describedby={error || hint ? msgId : undefined} {...input} />
      </div>
      {error ? <Msg tone="bad" id={msgId}>{error}</Msg> : hint ? <Msg id={msgId}>{hint}</Msg> : null}
    </div>
  );
}

/** How strong a new password is: 0 (too short) to 4. The site needs 8 characters at least. */
export function strength(pw) {
  if (!pw || pw.length < 8) return 0;
  let s = 1;
  if (pw.length >= 12) s += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s += 1;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s += 1;
  else if (/\d|[^A-Za-z0-9]/.test(pw) && pw.length >= 10) s += 0.5;
  return Math.min(4, Math.floor(s));
}
const STRENGTH = ['At least 8 characters', 'Weak: longer, or mix in capitals, numbers and symbols', 'Fair: a few more characters would help', 'Good', 'Strong'];

export function PasswordField({ id, label = 'Password', value, onChange, autoComplete = 'current-password', error, meter = false, aside = null, autoFocus = false, placeholder }) {
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const score = useMemo(() => strength(value), [value]);
  const msgId = `${id}-msg`;
  const onKey = (e) => { if (e.getModifierState) setCaps(e.getModifierState('CapsLock')); };
  return (
    <div className="au-field">
      <div className="au-label-row">
        <label className="au-label" htmlFor={id}>{label}</label>
        {aside}
      </div>
      <div className="au-box">
        <svg className="au-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="10.5" width="16" height="10" rx="2.5" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></svg>
        <input id={id} className="au-input has-eye" type={show ? 'text' : 'password'} value={value} onChange={onChange} autoComplete={autoComplete}
          autoFocus={autoFocus} placeholder={placeholder} required onKeyUp={onKey} onKeyDown={onKey} onBlur={() => setCaps(false)}
          aria-invalid={error ? 'true' : undefined} aria-describedby={msgId} />
        <button type="button" className="au-eye" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
          {show ? <EyeOff /> : <Eye />}
        </button>
      </div>
      {meter && value && (
        <div className="au-meter" data-score={score} aria-hidden="true"><i /><i /><i /><i /></div>
      )}
      <div id={msgId}>
        {error ? <Msg tone="bad">{error}</Msg>
          : caps ? <Msg tone="warn"><ArrowUpFromLine aria-hidden="true" />Caps Lock is on</Msg>
            : meter && value ? <Msg tone={score >= 3 ? 'ok' : ''}>{STRENGTH[score]}</Msg> : null}
      </div>
    </div>
  );
}

export function Submit({ busy, busyText, children, disabled = false, quiet = false, type = 'submit', onClick }) {
  return (
    <button type={type} className={`au-btn${quiet ? ' is-quiet' : ''}`} disabled={busy || disabled} onClick={onClick} aria-busy={busy || undefined}>
      {busy ? <><Loader2 className="au-spin" aria-hidden="true" />{busyText}</> : children}
    </button>
  );
}

/** A message for a failed request, in plain words. */
export function plainError(err, fallback) {
  const s = err?.status;
  if (!navigator.onLine) return 'You seem to be offline. Check your connection and try again.';
  if (s === 429) return err.message || 'Too many tries. Please wait a few minutes and try again.';
  if (s >= 500 || (!s && /fetch|network/i.test(err?.message || ''))) return 'We could not reach MyWeatherUK just now. Please try again in a moment.';
  return err?.message || fallback;
}
