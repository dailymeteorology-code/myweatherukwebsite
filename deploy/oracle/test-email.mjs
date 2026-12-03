/* Signs in to the mail server the site is set up with and sends one test email (deploy/oracle/set-email.sh runs
   it, with the settings exactly as the site will read them). The mail settings come from the environment
   (SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SMTP_FROM); TEST_TO is where the test goes.
   Exit 0 = sent; 1 = not, with the reason in plain words. The password is never printed. */
import nodemailer from 'nodemailer';

const env = process.env;
const to = env.TEST_TO || env.SMTP_USER;
const port = Number(env.SMTP_PORT || 587);
const t = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port,
  secure: String(env.SMTP_SECURE || '') === 'true',
  auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
});

function plain(e) {
  if (e.code === 'EAUTH') return 'The mail server said no to that mailbox address and password. Check both (and that the mailbox exists).';
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS'].includes(e.code)) return `Could not reach ${env.SMTP_HOST} on port ${port}: check the mail server's name and port.`;
  if (e.code === 'EENVELOPE') return `The mail server would not send from ${env.SMTP_FROM || env.SMTP_USER} or to ${to}. The "from" address usually has to be the mailbox itself.`;
  return e.message;
}

try {
  if (!env.SMTP_HOST) throw Object.assign(new Error('No mail server is set (SMTP_HOST).'), { code: 'NOHOST' });
  await t.verify();
  console.log(`Signed in to ${env.SMTP_HOST} as ${env.SMTP_USER}.`);
  const when = new Date().toLocaleString('en-GB', { timeZone: 'Europe/London' });
  await t.sendMail({
    from: env.SMTP_FROM || env.SMTP_USER,
    to,
    subject: 'MyWeatherUK can send email',
    text: `This is a test from the MyWeatherUK server (${when}).\n\nIf you can read this, sign-up codes and password-reset emails will reach people.\n\n— MyWeatherUK`,
  });
  console.log(`Test email sent to ${to}. Check that inbox (and its spam folder).`);
  process.exit(0);
} catch (e) {
  console.error(`Not sent: ${plain(e)}`);
  process.exit(1);
}
