/* The site's outgoing email, by SMTP (SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SMTP_FROM: deploy/oracle/set-email.sh
   sets them up on the server). Used by the sign-in pages (auth.js), the newsletter's and the closed site's codes (publicFlows.js)
   and the outlook emails (outlookEmails.js). */

let transport;                                             // undefined: not looked at yet; null: no mail server is set up
async function mailServer() {
  if (transport !== undefined) return transport;
  const env = process.env;
  if (!env.SMTP_HOST) return (transport = null);
  const { default: nodemailer } = await import('nodemailer');
  transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT || 587),
    secure: String(env.SMTP_SECURE || '') === 'true',
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
  return transport;
}

/** Is there a mail server to send with? */
export const emailReady = () => !!process.env.SMTP_HOST;

/** Can somebody who is waiting for a code or a link get it? By email, or, on a server that is not public (SITE_URL is no https
    address), from the server's log, where a code that was not sent is printed. */
export const codesArrive = () => emailReady() || !/^https:/i.test(process.env.SITE_URL || '');

/** Send one email: { to, subject, body (its plain text), html, from }. With no mail server set up it is not sent, and the answer says
    so: what it was about must not fail for it. A mail server that refuses it throws. */
export async function sendEmail({ to, subject, body, html, from } = {}) {
  if (!to) throw Object.assign(new Error('An email needs an address to go to'), { status: 400 });
  const server = await mailServer();
  if (!server) {
    console.warn(`[email] no mail server is set up, so this was not sent to ${to}: ${subject || ''}`);
    return { ok: false, delivered: false, reason: 'No mail server is set up on this server' };
  }
  const info = await server.sendMail({
    from: from || process.env.SMTP_FROM || process.env.SMTP_USER,
    to, subject: subject || '', text: body || undefined, html: html || undefined,
  });
  return { ok: true, delivered: true, messageId: info.messageId };
}
