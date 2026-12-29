/* The emails the sign-in pages send (3 Dec 2026): the six-figure code that confirms an address, the password-reset
   link, and the closed site's access codes (closedSite.js). Each is { subject, text, html }: plain text for every
   mail app, and a simple HTML version (inline styles and a table, the only layout every mail app keeps) with no
   images, so nothing is blocked or tracked. Sent by server/email.js (SMTP: deploy/oracle/set-email.sh sets it up). */

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** One email of the site: a heading, a line under it, its own part (`middle`, already HTML) and the small print. */
export function emailPage({ preview, heading, lead, middle, after }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(heading)}</title></head>
<body style="margin:0;padding:0;background:#eef3f9;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f9;padding:32px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:18px;border:1px solid #dbe5f0;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0d2440;">
<tr><td style="padding:26px 30px 0;font-size:19px;font-weight:800;letter-spacing:-0.01em;">My<span style="color:#0b6fc2;">Weather</span>UK</td></tr>
<tr><td style="padding:18px 30px 0;font-size:22px;line-height:1.3;font-weight:800;">${esc(heading)}</td></tr>
<tr><td style="padding:10px 30px 0;font-size:15px;line-height:1.55;color:#3a5574;">${esc(lead)}</td></tr>
<tr><td style="padding:22px 30px 0;">${middle}</td></tr>
<tr><td style="padding:22px 30px 28px;font-size:13px;line-height:1.55;color:#6a7f97;">${esc(after)}</td></tr>
</table>
<div style="padding:16px 12px 0;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12px;color:#8396ab;">MyWeatherUK · myweatheruk.com</div>
</td></tr></table>
</body></html>`;
}

const codeBox = (code, size, space) => `<div style="font-size:${size}px;font-weight:800;letter-spacing:${space}em;text-align:center;padding:16px 0;border-radius:12px;background:#eef5fd;color:#0b3d6e;font-family:'SF Mono',Menlo,Consolas,monospace;">${esc(code)}</div>`;

/** The code that confirms an address: that of a new account, or with its own `lead` that of whoever asks for access. */
export function codeEmail(code, minutes = 15, lead = 'Enter this code on MyWeatherUK to confirm your email address and finish making your account.') {
  const subject = `${code} is your MyWeatherUK code`;
  const after = `The code works for ${minutes} minutes. If you didn't ask for it, you can ignore this email: nothing happens without the code.`;
  const text = `Your MyWeatherUK code\n\n${lead}\n\n    ${code}\n\n${after}\n\n— MyWeatherUK · myweatheruk.com\n`;
  return { subject, text, html: emailPage({ preview: `Your code is ${code}`, heading: 'Your MyWeatherUK code', lead, middle: codeBox(code, 34, 0.28), after }) };
}

/** The link that sets a new password. */
export function resetEmail(link, minutes = 60) {
  const subject = 'Reset your MyWeatherUK password';
  const lead = 'Someone (hopefully you) asked to reset the password for this MyWeatherUK account. Choose a new one with the button below.';
  const after = `The link works for ${minutes >= 60 ? `${Math.round(minutes / 60)} hour${minutes >= 120 ? 's' : ''}` : `${minutes} minutes`} and only once. If you didn't ask for it, ignore this email: your password stays as it is.`;
  const text = `Reset your MyWeatherUK password\n\n${lead}\n\n${link}\n\n${after}\n\n— MyWeatherUK · myweatheruk.com\n`;
  const middle = `<table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td align="center" style="border-radius:12px;background:#0b6fc2;">
<a href="${esc(link)}" style="display:block;padding:14px 18px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;">Choose a new password</a></td></tr></table>
<div style="padding-top:12px;font-size:12px;line-height:1.5;color:#6a7f97;word-break:break-all;">Or open this link: <a href="${esc(link)}" style="color:#0b6fc2;">${esc(link)}</a></div>`;
  return { subject, text, html: emailPage({ preview: 'Choose a new password for MyWeatherUK', heading: 'Reset your password', lead, middle, after }) };
}

/* ── the closed site ── */

/** A letter with nothing in it to press: { subject, text, html }. */
function letter(subject, heading, lead, after, middle = '', plain = '') {
  return { subject, text: `${heading}\n\n${lead}\n\n${plain ? `    ${plain}\n\n` : ''}${after}\n\n— MyWeatherUK · myweatheruk.com\n`, html: emailPage({ preview: lead, heading, lead, middle, after }) };
}
/** A request for access has come in. */
export const requestEmail = (name) => letter('Your request for access to MyWeatherUK', 'We have your request',
  `Thank you, ${name}. We read every request ourselves and answer it by email.`, "If you didn't ask for this, you can ignore this email.");
/** The code that opens the closed site: with a name, their request has just been approved; without, they asked for it again. */
export const accessCodeEmail = (code, name = '') => letter('Your MyWeatherUK access code', 'Your access code',
  `${name ? `Hello ${name}, your request for access to MyWeatherUK has been approved.` : 'You asked for your access code again.'} Enter it under "Sign In" on the site.`,
  'The code is yours alone, so please keep it to yourself.', codeBox(code, 22, 0.08), code);
/** A request has been turned down. */
export const refusalEmail = (name) => letter('Your request for access to MyWeatherUK', 'Your request for access',
  `Hello ${name}, thank you for your interest in MyWeatherUK. We can't give you access at this time.`, 'You can ask again later on.');
