/* The emails about a new outlook (28 Dec 2026). Whoever switched them on in Settings gets one when the admin publishes an outlook of
   the level they chose or a higher one. Until then they were to go through a mail connection that the site has not had since it
   runs on its own, so nobody ever got one; now they go out like every other email of the site (email.js). */
import db from './db.js';
import { emailPage, esc } from './authEmails.js';
import { emailReady, sendEmail } from './email.js';
import { OUTLOOK_LEVELS, outlookLevelWord } from '../src/lib/outlookLevels.js';

const LEVELS = OUTLOOK_LEVELS.map((l) => l.stored);              // as they are kept; said as the maps print them
/** Does someone who asked for `least` (a level, or "any") want an email about an outlook of `risk`? */
export function wants(least, risk) {
  if (!least || least === 'any') return true;
  const a = LEVELS.indexOf(risk), b = LEVELS.indexOf(least);
  return a >= 0 && b >= 0 && a >= b;
}

const said = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The email about an outlook: { subject, text, html }. */
export function outlookEmail(o, site = 'https://myweatheruk.com') {
  const risk = LEVELS.includes(o?.overall_risk) ? o.overall_risk : 'Marginal', where = o?.region === 'uk' || !o?.region ? 'the UK and Ireland' : 'Europe';
  const day = DAY.test(o?.isoDate || '') ? new Date(`${o.isoDate}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }) : '';
  const heading = `${outlookLevelWord(risk)} risk of thunderstorms`, lead = `A new outlook for ${where}${day ? ` for ${day}` : ''}.`;
  const parts = [[null, said(o?.label, 200)], [null, said(o?.description, 4000)], ['Most likely', said(o?.peak_window, 200)], ['Thunderstorms', said(o?.thunderstorm_overview, 4000)]]
    .filter(([, t]) => t);
  const link = `${site.replace(/\/+$/, '')}/TCMOutlooks`;
  const after = 'You get this because you switched on emails about new outlooks. You can change the level, or switch them off, in Settings on MyWeatherUK.';
  const text = [heading, lead, ...parts.map(([k, t]) => (k ? `${k}: ${t}` : t)), `See the maps: ${link}`, after, '— MyWeatherUK · myweatheruk.com'].join('\n\n') + '\n';
  const middle = `${parts.map(([k, t]) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.55;color:#1c3148;">${k ? `<b>${k}:</b> ` : ''}${esc(t).replace(/\n/g, '<br>')}</p>`).join('')}
<table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td align="center" style="border-radius:12px;background:#0b6fc2;">
<a href="${esc(link)}" style="display:block;padding:14px 18px;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;">See the maps</a></td></tr></table>`;
  return { subject: `${heading}${day ? `, ${day}` : ''}`, text, html: emailPage({ preview: lead, heading, lead, middle, after }) };
}

/** Send it to everyone who wants it, one email each: { recipients, sent, message }. */
export async function sendOutlookEmails(outlook, { prefs = db.list('EmailNotificationPref'), send = sendEmail, ready = emailReady(), site = process.env.SITE_URL } = {}) {
  const risk = LEVELS.includes(outlook?.overall_risk) ? outlook.overall_risk : 'Marginal';
  const to = [...new Set(prefs.filter((p) => p.outlook_alerts_enabled && p.user_email && wants(p.min_risk_level, risk)).map((p) => String(p.user_email).trim().toLowerCase()))];
  if (!to.length) return { recipients: 0, sent: 0, message: `Nobody asked for an email about an outlook of this level (${outlookLevelWord(risk)}).` };
  if (!ready) return { recipients: to.length, sent: 0, message: `${to.length === 1 ? '1 person asked' : `${to.length} people asked`} for an email about this, but the site cannot send emails yet.` };
  const mail = outlookEmail(outlook, site || undefined);
  let sent = 0;
  for (const address of to) {
    try { if ((await send({ to: address, subject: mail.subject, body: mail.text, html: mail.html }))?.delivered) sent += 1; } catch (e) { console.warn('[outlook emails] one was not sent:', e.message); }
  }
  return { recipients: to.length, sent, message: sent === to.length ? `Emailed to ${sent === 1 ? '1 person' : `${sent} people`}.` : `Emailed to ${sent} of ${to.length} people.` };
}
