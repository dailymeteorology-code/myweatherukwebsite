/* The launch lock (4 Dec 2026): until LAUNCH_AT (deploy/oracle/mwuk.env; Sunday 6 December 2026, 19:00 UK) the
   site is for the admin only. Everyone else gets the launch screen (src/pages/Launch.jsx): a countdown, and a
   new teaser every three hours.

     the lock      every /api route answers 423 to anyone who is not signed in as the admin, except signing in
                   (/api/auth), this file's own routes, and the server asking itself (the notifications engine).
                   The page's scripts and pictures are still served: they only draw the launch screen.
     the teasers   TEASERS below, one every three hours, the last three hours before the launch. Only the ones
                   whose time has come are ever sent (words and pictures), so nothing can be read ahead.
     the clock     the server's: the page takes the time from here, so a changed clock opens nothing.

   With no LAUNCH_AT, or once it has passed, none of this does anything. To open early: remove LAUNCH_AT and
   restart. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { accountOf } from '../accountGate.js';
import { isDirectLocalRequest } from '../auth.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const IMG = path.join(HERE, 'img');
const STEP = 3 * 3600e3;
const AT = Date.parse(process.env.LAUNCH_AT || '');

/* in the order they come out; a picture is server/launch/img/<id>.jpg when there is one */
export const TEASERS = [
  { id: 'new', icon: 'sparkles', title: 'A new MyWeatherUK', line: 'Rebuilt from the ground up. Something is coming.' },
  { id: 'always', icon: 'server', title: 'Always on', line: 'Running day and night on its own server.' },
  { id: 'place', icon: 'map-pin', title: 'Your weather, your street', line: 'Hour by hour for exactly where you are.' },
  { id: 'radar', icon: 'radar', title: 'The radar, rebuilt', line: 'Rain to the minute, and where it goes next.' },
  { id: 'warnings', icon: 'alert-triangle', title: 'Warnings, the moment they land', line: 'Met Office warnings, checked every minute.' },
  { id: 'lightning', icon: 'zap', title: 'Every strike', line: 'Lightning live across the UK and Ireland, and kept.' },
  { id: 'models', icon: 'layers', title: 'Every model, every layer', line: 'UKV, ECMWF, GFS, ICON and more, side by side.' },
  { id: 'patterns', icon: 'wind', title: 'The week ahead, named', line: 'Weather patterns for the days to come.' },
  { id: 'languages', icon: 'languages', title: 'In your language', line: 'English, Español, Polski, 中文, Français, Deutsch.' },
  { id: 'longrange', icon: 'calendar-range', title: 'Next month. Next season.', line: 'Our own long-range outlook, in honest chances.' },
  { id: 'scenarios', icon: 'history', title: '203 days of British weather', line: 'The storms, snows and heatwaves, replayed.' },
  { id: 'studio', icon: 'palette', title: 'Make your own graphics', line: 'The studio behind our maps, opened up.' },
  { id: 'verification', icon: 'target', title: 'We mark our own homework', line: 'Every forecast checked against what happened.' },
  { id: 'short', icon: 'cpu', title: 'MWUK SHORT', line: 'Our own 2 km model, three days ahead.' },
  { id: 'mwuk', icon: 'orbit', title: 'MWUK', line: 'The world\'s best models, blended into one.' },
  { id: 'frost', icon: 'snowflake', title: 'MWUK FROST', line: 'Our snow model. Winter is ready.' },
  { id: 'nova', icon: 'cloud-lightning', title: 'TCM NOVA', line: 'Thunderstorm outlooks from seven models.' },
  { id: 'notify', icon: 'bell-ring', title: 'It tells you first', line: 'Rain, lightning and warnings, sent to your phone.' },
  { id: 'open', icon: 'key-round', title: 'One free account', line: 'Everything opens Sunday at 7 pm.' },
];

export const launchAt = () => (Number.isFinite(AT) ? AT : null);
export const launchLocked = (now = Date.now()) => Number.isFinite(AT) && now < AT;
/** When teaser i comes out: the last one three hours before the launch, one every three hours before that. */
export const teaserAt = (i) => AT - STEP * (TEASERS.length - i);
const hasImage = (id) => { try { return fs.statSync(path.join(IMG, `${id}.jpg`)).isFile(); } catch { return false; } };

const isAdmin = (req) => accountOf(req)?.role === 'admin';
/* open to everyone: signing in, this screen, and the signed map picture inside a notification */
const OPEN = /^\/api\/(auth|launch)(\/|$)|^\/api\/notify\/map\.png$/;

/** Express middleware, ahead of every route: the lock. */
export function launchGate(req, res, next) {
  if (!launchLocked() || !req.path.startsWith('/api/') || OPEN.test(req.path)) return next();
  if (isDirectLocalRequest(req) || isAdmin(req)) return next();
  res.set('Cache-Control', 'no-store');
  return res.status(423).json({ error: 'launch', message: 'MyWeatherUK opens soon.', at: AT });
}

export function mountLaunch(app) {
  if (Number.isFinite(AT)) console.log(`[launch] ${launchLocked() ? 'locked until' : 'opened at'} ${new Date(AT).toISOString()}`);

  /* the launch screen's data. The admin (who is not locked) can look at it as it will be at another time
     (?as=<ms>), to see a reveal or all of the teasers before they come out. */
  app.get('/api/launch', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!Number.isFinite(AT)) return res.json({ locked: false, at: null, now: Date.now() });
    const admin = isAdmin(req);
    const as = admin && Number.isFinite(Number(req.query.as)) && req.query.as !== undefined && req.query.as !== '' ? Number(req.query.as) : null;
    const now = as ?? Date.now();
    const out = TEASERS.map((t, i) => ({ ...t, i, at: teaserAt(i) })).filter((t) => t.at <= now);
    const nextAt = out.length < TEASERS.length ? teaserAt(out.length) : null;
    return res.json({
      locked: now < AT && (!admin || as != null), admin, at: AT, now, step: STEP, total: TEASERS.length,
      slots: TEASERS.map((_, i) => teaserAt(i)),
      teasers: out.map((t) => ({ i: t.i, id: t.id, icon: t.icon, title: t.title, line: t.line, at: t.at, image: hasImage(t.id) ? `/api/launch/teaser/${t.id}.jpg` : null })),
      next: nextAt,
    });
  });

  /* a teaser's picture: only once it is out (or to the admin) */
  app.get('/api/launch/teaser/:id.jpg', (req, res) => {
    const i = TEASERS.findIndex((t) => t.id === req.params.id);
    if (i < 0 || !Number.isFinite(AT) || (teaserAt(i) > Date.now() && !isAdmin(req)) || !hasImage(TEASERS[i].id)) return res.status(404).end();
    res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=3600' });
    return fs.createReadStream(path.join(IMG, `${TEASERS[i].id}.jpg`)).pipe(res);
  });
}
