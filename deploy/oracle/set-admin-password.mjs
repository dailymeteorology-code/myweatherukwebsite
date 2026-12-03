/* Sets the admin account's sign-in, typed by the owner (deploy/oracle, 17 Nov 2026; 3 Dec 2026: --email and
   --service). The site has no way to change the admin's password while signed in and no email to reset it, so
   this does it on the database file itself.

     node deploy/oracle/set-admin-password.mjs [--email you@example.com] [--service mwuk] [database file]
                                                                          (default server/data/db.json)

   It asks for the email to sign in with (unless --email gives it; Enter keeps the current one) and the new
   password twice. The password is never shown or stored: only its scrypt hash, made exactly as server/auth.js
   hashPassword makes it.

   The site keeps the database in memory and would write its own copy over this one, so it must not run while
   the file is changed. With --service (run as root: sudo node ...) this script stops that systemd service itself
   only AFTER the password has been typed, changes the file, and starts the service again: the site is down for
   a few seconds, not for as long as the typing takes. Without it, the site must already be stopped. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v || null; };
const EMAIL_ARG = (opt('--email') || '').trim().toLowerCase();
const SERVICE = opt('--service');
const FILE = path.resolve(args[0] || 'server/data/db.json');
const EMAIL_OK = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

async function stopped() {
  try { await fetch('http://localhost:8787/', { signal: AbortSignal.timeout(3000) }); return false; } catch { return true; }
}

/* a line typed at the terminal; hidden: nothing is echoed */
function ask(question, hidden = false) {
  return new Promise((resolve) => {
    const { stdin, stdout } = process;
    stdout.write(question);
    let text = '';
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.removeListener('data', onData);
          if (stdin.isTTY) stdin.setRawMode(false);
          stdin.pause();
          stdout.write('\n');
          resolve(text);
          return;
        }
        if (ch === '\u0003') { stdout.write('\n'); process.exit(1); }       // Ctrl+C
        if (ch === '\u007f' || ch === '\b') { if (text) { text = text.slice(0, -1); if (!hidden) stdout.write('\b \b'); } continue; }
        text += ch;
        if (!hidden) stdout.write(ch);
      }
    };
    stdin.on('data', onData);
  });
}

const systemctl = (verb) => execFileSync('systemctl', [verb, SERVICE], { stdio: 'inherit' });
const readDb = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
/* the admin account to change: the one with --email's address if there is one (the server can have more than one
   admin, e.g. an old local admin@localhost beside the owner's), else the server's ADMIN_EMAIL one, else the first */
const ADMIN_ENV = String(process.env.ADMIN_EMAIL || adminEnvFromFile() || '').trim().toLowerCase();
function adminEnvFromFile() {
  try { return /^ADMIN_EMAIL=['"]?([^'"\r\n]*)/m.exec(fs.readFileSync('/etc/mwuk/mwuk.local.env', 'utf8'))?.[1] || ''; } catch { return ''; }
}
const adminOf = (db) => {
  const admins = (db._users || []).filter((u) => u.role === 'admin');
  const by = (e) => e && admins.find((u) => String(u.email || '').toLowerCase() === e);
  return by(EMAIL_ARG) || by(ADMIN_ENV) || admins[0] || null;
};

if (!SERVICE && !(await stopped())) {
  console.log('The site is running (http://localhost:8787 answers): stop it first, or it will write over this change.');
  process.exit(1);
}
if (EMAIL_ARG && !EMAIL_OK(EMAIL_ARG)) { console.log('That --email is not an email address; nothing changed.'); process.exit(1); }

/* everything typed first, while the site is still up */
const before = adminOf(readDb());
if (!before) { console.log(`No admin account in ${FILE}.`); process.exit(1); }
console.log(`Admin account now: ${before.email}`);
let email = EMAIL_ARG;
if (email) console.log(`It will sign in as: ${email}`);
else {
  email = (await ask('Email to sign in with (Enter to keep it): ')).trim().toLowerCase();
  if (email && !EMAIL_OK(email)) { console.log('That is not an email address; nothing changed.'); process.exit(1); }
}
const a = await ask('New password (hidden, at least 10 characters): ', true);
if (a.length < 10) { console.log('Too short; nothing changed.'); process.exit(1); }
const b = await ask('The same again: ', true);
if (a !== b) { console.log('They differ; nothing changed.'); process.exit(1); }

/* now the few seconds the site is down: stop it, so the file read below is the one it last wrote */
if (SERVICE) {
  console.log(`Stopping ${SERVICE} for a moment...`);
  systemctl('stop');
}
let ok = false;
try {
  const st = fs.statSync(FILE);
  const db = readDb();
  const user = adminOf(db);
  if (!user) throw new Error(`No admin account in ${FILE}.`);
  if (email && (db._users || []).some((u) => u !== user && String(u.email).toLowerCase() === email)) {
    throw new Error('Another account already has that email; nothing changed.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  user.password_salt = salt;
  user.password_hash = crypto.scryptSync(a, salt, 64).toString('hex');
  user.verified = true;
  if (email) user.email = email;
  /* every earlier sign-in of this account ends: whoever knew the old password is signed out */
  if (db._sessions && typeof db._sessions === 'object') {
    for (const [token, s] of Object.entries(db._sessions)) if (s?.userId === user.id) delete db._sessions[token];
  }
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db));
  try { fs.chownSync(tmp, st.uid, st.gid); } catch { /* not root: the file is already ours */ }
  fs.chmodSync(tmp, st.mode & 0o777);
  fs.renameSync(tmp, FILE);
  ok = true;
  console.log(`Saved. Sign in as ${user.email} with that password.`);
} catch (err) {
  console.log(err.message || String(err));
} finally {
  if (SERVICE) {
    systemctl('start');
    console.log(`${SERVICE} started again.`);
  }
}
process.exit(ok ? 0 : 1);
