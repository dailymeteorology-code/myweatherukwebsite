/**
 * Local API server — the self-hosted stand-in for Base44's backend.
 *
 * Serves everything the site asks of its backend:
 *   /api/entities/*      CRUD over the JSON store
 *   /api/events          Server-Sent Events, so entity.subscribe() still works
 *   /api/auth/*          local accounts (see auth.js)
 *   /api/functions/*     the Base44 edge functions, run unmodified (denoAdapter)
 *   /api/integrations/*  InvokeLLM / SendEmail
 *   /api/upload          file uploads (integrations.Core.UploadFile)
 *   /api/logs/page-view  the page-view breadcrumb NavigationTracker sends
 *
 * In production it also serves the built frontend from ./dist, so the whole
 * site is one `npm start` on one port.
 */
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import db, { isValidEntityName } from './db.js';
import { setFunctionInvoker } from './base44Server.js';
import { authRouter, ensureAdminAccount, userFromRequest, requireAdmin, isDirectLocalRequest } from './auth.js';
import { accountGate } from './accountGate.js';
import {
  canRead, canWrite, isOwner, visibleRows, redactRows, prepareCreate, prepareUpdate, broadcastable, readLevel, limited, clientIp,
  functionAllowed,
} from './entityAccess.js';
import { mountPublicFlows } from './publicFlows.js';
import { invokeLLM, sendEmail } from './integrations.js';
import { loadEdgeFunctions, runEdgeFunction } from './denoAdapter.js';
import { createBackup, listBackups, formatBytes } from './backup.js';
import getMetOfficeWarnings, { slotStart, nextSlot, warningsFeedChanged } from './functions/getMetOfficeWarnings.js';
import getMetOfficeLocationWeather from './functions/getMetOfficeLocationWeather.js';
import worldWarnings, { worldWarningDetail } from './worldWarnings.js';
import radarPhase from './radarPhase.js';
import { mountTcmV5 } from './tcmV5.js';
import { mountTcmNova, nightlyHealth, novaHealth, wholeDayOf } from './tcmNova.js';
import { mountTcmOutlook } from './tcmOutlook.js';
import { mountTcmFrost, frostRuns } from './tcmFrost.js';
import { mountSnowOutlook } from './snowOutlook.js';
import { mountTcmV3 } from './tcmV3.js';
import { startAiw } from './aiw/index.js';
import { mountLightning } from './lightning/index.js';
import { mountTcmArchive } from './tcmArchive/index.js';
import { mountScenarios } from './scenarios/api.js';
import { startLiveScenarios } from './scenarios/live/index.js';
import { mountPastFuture } from './pastFuture/index.js';
import { mountModelData } from './modelData.js';
import { mountStudioTemperature } from './studioTemperature.js';
import { mountLocationWeather, nowcastFor } from './locationWeather.js';
import { mountNotify } from './notify/index.js';
import { launchGate, mountLaunch } from './launch/index.js';
import { mountWorldConditions } from './worldConditions.js';
import { mountPatterns } from './patterns/index.js';
import { mountConfidence } from './confidence/index.js';
import { mountStormChase } from './stormChase.js';
import { mountStatus } from './status.js';
import { mountImageSizes, warmImageSizes } from './imageSizes.js';
import { fastStatic, assetHeaders } from './staticFast.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const UPLOAD_DIR = path.join(here, 'uploads');
const PORT = Number(process.env.API_PORT || 8787);
const IS_PROD = process.env.NODE_ENV === 'production';

/** Refresh Met Office warnings on this interval. 0 disables the timer. */
const REFRESH_MINUTES = Number(process.env.WARNINGS_REFRESH_MINUTES ?? 60);

/** Take an automatic backup this often. 0 disables scheduled backups. */
const BACKUP_HOURS = Number(process.env.BACKUP_INTERVAL_HOURS ?? 24);

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const app = express();
app.use(cors());
app.use(express.json({ limit: '25mb' }));
/* the launch lock: until LAUNCH_AT the site is the admin's alone, everyone else gets the countdown
   (server/launch); ahead of everything */
app.use(launchGate);
mountLaunch(app);
/* the account lock: MWUK and TCM data (TCM V3 open) and the less common Model Data models are for signed-in
   visitors only (server/accountGate.js, src/lib/accountAccess.js); ahead of every route that serves them */
app.use(accountGate);

/* ── live updates ───────────────────────────────────────────────────────── */

const clients = new Set();

/** Push an entity change to every open SSE connection: only changes everyone may read, with any
    admin-only fields taken out (entityAccess.js). The stream has no idea who is listening. */
function broadcast(entity, type, raw) {
  const data = type === 'delete' ? raw : broadcastable(entity, raw);
  if (data == null || (type === 'delete' && readLevel(entity) !== 'public')) return;
  const frame = `data: ${JSON.stringify({ entity, type, data })}\n\n`;
  for (const res of clients) {
    try {
      res.write(frame);
    } catch {
      clients.delete(res);
    }
  }
}

app.get('/api/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  clients.add(res);

  // Keep proxies from closing an idle stream.
  const ping = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      /* cleaned up on close */
    }
  }, 25_000);

  req.on('close', () => {
    clearInterval(ping);
    clients.delete(res);
  });
});

/* ── entities ───────────────────────────────────────────────────────────── */

app.param('entity', (req, res, next, entity) => {
  if (!isValidEntityName(entity)) {
    return res.status(400).json({ error: `Invalid entity name: ${entity}` });
  }
  next();
});

/* Every entity route asks entityAccess.js who may do what (reading is public and writing is
   admin-only unless an entity says otherwise). A read someone may not make gives an empty list,
   or 404 for one record; a write gives 401 signed out, 403 signed in. */
const denied = (res, user) => res.status(user ? 403 : 401).json({ error: user ? 'Not allowed' : 'Not authenticated' });

/* A closed site opens itself when its countdown ends. Visitors' browsers used to write that
   back to the settings; the server does it now, the first time the settings are read after. */
function reopenIfCountdownEnded(rows) {
  for (const s of rows) {
    if (s.site_disabled && s.countdown_enabled && s.countdown_target && Date.parse(s.countdown_target) <= Date.now()) {
      const row = db.update('SiteSettings', s.id, { site_disabled: false });
      if (row) { Object.assign(s, row); broadcast('SiteSettings', 'update', row); }
    }
  }
}

app.get('/api/entities/:entity', (req, res) => {
  let query;
  if (req.query.q) {
    try {
      query = JSON.parse(req.query.q);
    } catch {
      return res.status(400).json({ error: 'q must be JSON' });
    }
  }
  const { entity } = req.params;
  const user = userFromRequest(req);
  const can = canRead(entity, user);
  if (!can) return res.json([]);
  let rows = db.list(entity, { query, sort: req.query.sort });
  if (entity === 'SiteSettings') reopenIfCountdownEnded(rows);
  rows = visibleRows(entity, rows, user);
  if (req.query.limit != null) rows = rows.slice(0, Number(req.query.limit));
  res.json(rows);
});

/* the lightning importers' batch insert: the admin's only */
app.post('/api/entities/:entity/bulk', requireAdmin, (req, res) => {
  const rows = (Array.isArray(req.body) ? req.body : [req.body]).map((r) => prepareCreate(req.params.entity, r, req.user));
  const created = db.bulkCreate(req.params.entity, rows);
  broadcast(req.params.entity, 'create', created);
  res.status(201).json(created);
});

app.get('/api/entities/:entity/:id', (req, res) => {
  const { entity } = req.params;
  const user = userFromRequest(req);
  const row = db.get(entity, req.params.id);
  const can = canRead(entity, user);
  if (!row || !can || (can === 'own' && !isOwner(row, user))) return res.status(404).json({ error: 'Not found' });
  res.json(redactRows(entity, [row], user)[0]);
});

app.post('/api/entities/:entity', (req, res) => {
  const { entity } = req.params;
  const user = userFromRequest(req);
  if (!canWrite(entity, 'create', user)) return denied(res, user);
  const row = db.create(entity, prepareCreate(entity, req.body || {}, user));
  broadcast(entity, 'create', row);
  res.status(201).json(redactRows(entity, [row], user)[0]);
});

app.put('/api/entities/:entity/:id', (req, res) => {
  const { entity, id } = req.params;
  const user = userFromRequest(req);
  const existing = db.get(entity, id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  if (!canWrite(entity, 'update', user, existing)) return denied(res, user);
  const row = db.update(entity, id, prepareUpdate(req.body, user));
  broadcast(entity, 'update', row);
  res.json(redactRows(entity, [row], user)[0]);
});

app.delete('/api/entities/:entity/:id', (req, res) => {
  const { entity, id } = req.params;
  const user = userFromRequest(req);
  const existing = db.get(entity, id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  if (!canWrite(entity, 'delete', user, existing)) return denied(res, user);
  db.remove(entity, id);
  broadcast(entity, 'delete', { id });
  res.status(204).end();
});

/* the newsletter sign-up and the closed site's access codes (publicFlows.js) */
mountPublicFlows(app);

/* ── auth ───────────────────────────────────────────────────────────────── */

app.use('/api/auth', authRouter());

/* ── integrations ───────────────────────────────────────────────────────── */

/** Wrap a promise-returning handler so a rejection becomes a clean JSON error. */
function jsonRoute(handler) {
  return async (req, res) => {
    try {
      res.json(await handler(req));
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  };
}

/* The AI is the admin's (it spends the site's key; no public page uses it). */
app.post(
  '/api/integrations/invoke-llm',
  requireAdmin,
  jsonRoute((req) => invokeLLM(req.body || {}))
);
/* Email: anything for an admin. For anyone else only the closed site's own emails (the codes it
   sends to the address being checked), one recipient at a time, from the site's own address, and
   rate-limited by sender and recipient, so it cannot be used to send mail to the world. The
   newsletter's emails come from the server itself (publicFlows.js). */
const PUBLIC_SUBJECTS = new Set([
  'Verify your email — MyWeatherUK', 'Access request received — MyWeatherUK', 'Verify your identity — MyWeatherUK',
  'Access Request Received – MyWeather',
]);
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
app.post('/api/integrations/send-email', (req, res, next) => {
  const user = userFromRequest(req);
  if (user?.role === 'admin') return next();
  const { to, subject, body } = req.body || {};
  if (typeof to !== 'string' || !EMAIL_RE.test(to.trim()) || !PUBLIC_SUBJECTS.has(subject) || String(body || '').length > 20000) {
    return res.status(403).json({ error: 'Not allowed' });
  }
  if (limited('mail-ip', clientIp(req), 6, 3600e3) || limited('mail-to', to.trim().toLowerCase(), 4, 3600e3)) {
    return res.status(429).json({ error: 'Too many emails. Please wait a few minutes and try again.' });
  }
  req.body = { to: to.trim(), subject, body };
  next();
}, jsonRoute((req) => sendEmail(req.body || {})));

/* ── page-view log ──────────────────────────────────────────────────────── */

app.post('/api/logs/page-view', (req, res) => {
  const user = userFromRequest(req);
  db.logPageView({
    page: req.body?.page || null,
    at: req.body?.at || new Date().toISOString(),
    user: user?.email || null,
  });
  res.status(204).end();
});

/* ── functions ──────────────────────────────────────────────────────────── */

/**
 * The Base44 edge functions run unmodified through denoAdapter. Two of them
 * are overridden here:
 *
 *  getMetOfficeWarnings — the original asks an LLM to turn the Met Office page
 *    into JSON, which needs a key and can invent a warning. The local port
 *    parses the same page deterministically. Set USE_ORIGINAL_WARNINGS=true to
 *    run the export's version instead.
 */
const edge = { handlers: {}, failures: [] };

const OVERRIDES = {
  async getMetOfficeWarnings() {
    const result = await getMetOfficeWarnings(db);
    const record = db.list('CachedWarnings')[0];
    if (record) broadcast('CachedWarnings', 'update', record);
    return result;
  },

  /*  getMetOfficeLocationWeather — the original needs a paid Met Office
   *  DataHub key. This one gets the same Met Office model data from Open-Meteo
   *  without a key. */
  getMetOfficeLocationWeather: (payload) => getMetOfficeLocationWeather(payload),
};

/** Env switches that hand a name back to the Base44 original. */
const USE_ORIGINAL = {
  getMetOfficeWarnings: 'USE_ORIGINAL_WARNINGS',
  getMetOfficeLocationWeather: 'USE_ORIGINAL_LOCATION_WEATHER',
};

function overridden(name) {
  const flag = USE_ORIGINAL[name];
  if (flag && process.env[flag] === 'true') return null;
  return OVERRIDES[name] || null;
}

/* The permanent warnings archive, for the day-by-day history panel.
 *
 * Returns every warning ever recorded plus a day index, because the panel
 * needs both: a calendar coloured by the worst warning on each day, and the
 * warnings themselves once a day is opened. The archive is written by
 * getMetOfficeWarnings on every refresh and nothing deletes from it.
 *
 * `ARCHIVE_EPOCH` is the first day the calendar offers. Earlier days are not
 * missing data, they are days that predate the archive existing at all — the
 * panel says so rather than showing empty squares that imply "no warnings". */
const ARCHIVE_EPOCH = '2026-01-01';

app.get('/api/warning-archive', (req, res) => {
  try {
    const sev = (s) => (s === 'red' ? 3 : s === 'amber' ? 2 : 1);

    /* Every UK calendar day a period covers, as YYYY-MM-DD. Same rule the
       archiver uses, so a manual warning and a Met Office one land on the same
       days. */
    const daysBetween = (from, to) => {
      const a = new Date(from);
      if (Number.isNaN(a.getTime())) return [];
      const b = new Date(to || from);
      // an end typed before the start (a slip in a hand-issued warning) counts as no end
      const end = Number.isNaN(b.getTime()) || b < a ? a : b;
      const fmt = (d) => new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(d);
      const out = [];
      const cur = new Date(a);
      for (let i = 0; i <= 40 && cur <= end; i += 1) {
        out.push(fmt(cur));
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
      const last = fmt(end);
      if (!out.includes(last)) out.push(last);
      return out;
    };

    /* MANUALLY ISSUED WARNINGS COUNT AS HISTORY TOO, and they are the only
       history this site has that predates the archive. They also carry the
       drawn area, which is what lets the panel show how a warning actually
       looked on the map rather than just describing it. Normalised into the
       same shape as an archived one so the panel has a single list to render. */
    const manual = (db.list('ManualWarning') || [])
      .filter((m) => m.is_published !== false && m.status !== 'draft' && m.valid_from)
      .map((m) => ({
        id: `manual:${m.id}`,
        warning_key: `manual|${m.id}`,
        type: m.type || 'Unknown',
        severity: String(m.severity || 'yellow').toLowerCase(),
        regions: Array.isArray(m.areas) ? m.areas : [],
        description: m.description || m.title || '',
        headline: m.title || '',
        impacts: '',
        valid_from: m.valid_from,
        valid_to: m.valid_to || null,
        area_drawing: m.area_drawing || null,
        days: daysBetween(m.valid_from, m.valid_to),
        first_seen: m.created_date || m.valid_from,
        last_seen: m.updated_date || m.valid_to || m.valid_from,
        issued_by: 'manual',
      }));

    const rows = [...(db.list('WarningArchive') || []), ...manual];

    const days = {};
    const totals = { yellow: 0, amber: 0, red: 0 };
    const byType = {};

    for (const r of rows) {
      /* The archiver stores the feed's own spelling ("Amber"), manual warnings are lower case:
         compared as typed, every Met Office amber and red was being counted as yellow. */
      const sv = String(r.severity || '').toLowerCase();
      const severity = sv === 'red' || sv === 'amber' ? sv : 'yellow';
      totals[severity] += 1;
      const t = r.type || 'Unknown';
      byType[t] = byType[t] || { yellow: 0, amber: 0, red: 0, total: 0 };
      byType[t][severity] += 1;
      byType[t].total += 1;

      for (const d of r.days || []) {
        if (d < ARCHIVE_EPOCH) continue;
        const day = days[d] || (days[d] = { top: 'yellow', counts: { yellow: 0, amber: 0, red: 0 }, ids: [] });
        day.counts[severity] += 1;
        day.ids.push(r.id);
        if (sev(severity) > sev(day.top)) day.top = severity;
      }
    }

    res.json({
      epoch: ARCHIVE_EPOCH,
      /* The day the archive genuinely starts holding data, as opposed to the
         day the calendar starts. The panel needs both to be honest about the
         gap between them. */
      recordingSince: rows.reduce(
        (min, r) => (r.first_seen && (!min || r.first_seen < min) ? r.first_seen : min),
        null,
      ),
      totals,
      byType,
      days,
      warnings: rows,
    });
  } catch (err) {
    console.error('[warning-archive]', err);
    res.status(500).json({ error: 'Archive unavailable' });
  }
});

/* Met Office warnings for the Model Data page's overlay and warnings window, which show what is in
 * force at a frame's time, so they need every recorded warning with its real shape rather than
 * only today's. Each comes with the time it really ended: a warning that left the Met Office feed
 * before its end was cancelled or replaced, and it stops at the last refresh that saw it (a
 * cancelled warning would otherwise sit on tomorrow's frames). `?since=` is an ISO time, 60 days
 * ago if left out. */
app.get('/api/modeldata/warnings', (req, res) => {
  try {
    const since = Date.parse(req.query.since) || Date.now() - 60 * 864e5;
    const fetchedAt = db.list('CachedWarnings')[0]?.fetched_at || null;
    const fetched = Date.parse(fetchedAt) || 0;
    const rows = db.list('WarningArchive') || [];
    const warnings = [];
    for (const r of rows) {
      const g = r.geometry;
      const from = Date.parse(r.valid_from);
      if (!Number.isFinite(from) || !g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) continue;
      let to = Date.parse(r.valid_to);
      if (!Number.isFinite(to) || to < from) to = from;     // an end typed before the start counts as none
      const seen = Date.parse(r.last_seen);
      if (Number.isFinite(seen) && seen < to && fetched > seen) to = seen;
      if (to <= from || to < since) continue;               // withdrawn before it began, or long gone
      const sv = String(r.severity || '').toLowerCase();
      warnings.push({
        id: r.warning_id || r.id,
        type: r.type || 'Weather',
        severity: sv === 'red' ? 'Red' : sv === 'amber' ? 'Amber' : 'Yellow',
        from: new Date(from).toISOString(),
        to: new Date(to).toISOString(),
        headline: r.description || '',
        geometry: g,
      });
    }
    res.set('Cache-Control', 'no-cache');
    res.json({
      fetchedAt,
      recordingSince: rows.reduce((min, r) => (r.first_seen && (!min || r.first_seen < min) ? r.first_seen : min), null),
      warnings,
    });
  } catch (err) {
    console.error('[modeldata/warnings]', err);
    res.status(500).json({ error: 'Warnings unavailable' });
  }
});

/* The home page's city cards read what the cities' own pages do (/api/location/now); a city that has
   nothing there falls back on the Met Office global model through DataHub on the site's key
   (worldConditions.js, mounted below), cached so it costs a few dozen calls a day at most. */

/* Worldwide severe-weather warnings — the WMO's aggregation of every national
   met service's CAP alerts, with the US National Weather Service's GeoJSON
   folded in for geometry. See server/worldWarnings.js for what it can and
   cannot draw, and why. */
app.get('/api/world-warnings', async (req, res) => {
  try {
    const payload = await worldWarnings();
    res.setHeader('Cache-Control', 'public, max-age=120');
    res.json(payload);
  } catch (err) {
    console.error('[world-warnings]', err);
    res.json({ ok: false, error: 'unavailable', warnings: [], counts: { total: 0, drawn: 0 } });
  }
});

/* One alert's full CAP document, fetched when a warning is opened. */
app.get('/api/world-warnings/cap', async (req, res) => {
  try {
    const payload = await worldWarningDetail(req.query.u);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.json(payload);
  } catch (err) {
    res.status(err.status === 400 ? 400 : 502).json({ ok: false, error: err.message });
  }
});

app.post('/api/functions/:name', async (req, res) => {
  const { name } = req.params;

  /* visitors: only the functions the pages call (entityAccess.js PUBLIC_FUNCTIONS), and not too often */
  const admin = userFromRequest(req)?.role === 'admin';
  const local = isDirectLocalRequest(req);
  if (!functionAllowed(name, { admin, local })) return res.status(403).json({ error: 'Not allowed' });
  if (!admin && !local && limited('fn-ip', clientIp(req), 120, 5 * 60e3)) {
    return res.status(429).json({ error: 'Too many requests. Please wait a few minutes and try again.' });
  }

  const override = overridden(name);
  if (override) {
    try {
      return res.json(await override(req.body || {}, req));
    } catch (err) {
      console.error(`[functions/${name}]`, err);
      return res.status(500).json({ error: err.message });
    }
  }

  const handler = edge.handlers[name];
  if (!handler) {
    return res.status(404).json({
      error: `Function "${name}" is not available in the self-hosted build.`,
    });
  }

  try {
    await runEdgeFunction(handler, req, res);
  } catch (err) {
    console.error(`[functions/${name}]`, err);
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

/**
 * Function-to-function calls from inside an edge function. Returns the parsed
 * JSON body, matching the SDK.
 */
setFunctionInvoker(async (name, payload = {}) => {
  const override = overridden(name);
  if (override) return override(payload, null);

  const handler = edge.handlers[name];
  if (!handler) throw new Error(`Function "${name}" is not available`);

  const request = new Request(`http://localhost:${PORT}/api/functions/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const response = await handler(request);
  return response.json().catch(() => null);
});

/* ── radar precipitation phase ──────────────────────────────────────────────
   A coarse thermal field the radar uses to decide whether an echo is rain,
   sleet, snow or freezing rain. Cached server-side, so every visitor's map
   shares one set of requests upstream. */

app.get('/api/radar/phase', async (req, res) => {
  const field = await radarPhase();
  if (!field) return res.status(503).json({ error: 'phase field unavailable' });
  res.set('Cache-Control', 'public, max-age=300');
  res.json(field);
});

/* ── TCM V5 ─────────────────────────────────────────────────────────────────
   Forecast bundles exported by the V5 platform and copied in under
   server/data/tcm-v5. Read from disk; nothing here talks to the Python
   service. See tcmV5.js. */
mountTcmV5(app);
mountTcmNova(app);
mountTcmOutlook(app, { whole: wholeDayOf });            // the 3-day Thunderstorm Outlook, made once per NOVA Main Run (9 Dec 2026)
mountTcmFrost(app);
mountSnowOutlook(app);                                  // the same for snow, made once per MWUK FROST run (24 Dec 2026)
mountTcmV3(app);

/* ── uploads ────────────────────────────────────────────────────────────── */

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${Date.now()}-${safe}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
});

/* uploads are the admin's (graphics, logos, banners): checked before the file is taken */
app.post('/api/upload', requireAdmin, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file' });
  warmImageSizes(UPLOAD_DIR, req.file.filename);           // web-sized copies, ready before anyone looks
  res.json({ file_url: `/uploads/${req.file.filename}` });
});

/* AI lightning warnings: ingestion, nowcast engine and its /api/aiw routes.
   Registered before the SPA fallback below so the routes are reachable. */
/* The lightning archive listens to the AI-warnings strike intake rather than opening a second
   set of Blitzortung sockets (it opens its own when AIW is switched off). */
const aiw = startAiw(app);
const lightning = mountLightning(app, { ingest: aiw?.ingest });
/* every TCM NOVA run, kept once the TCM page moves on, and each day verified against that lightning */
mountTcmArchive(app, { lightning });
mountScenarios(app);
mountPastFuture(app);
mountModelData(app);
mountStudioTemperature(app);
mountLocationWeather(app, { lightning });
/* notifications on computers and phones: the forecast at chosen times, rain starting and stopping, lightning
   nearby and Met Office warnings (server/notify) */
const notify = mountNotify(app, { lightning, nowcastFor });
mountWorldConditions(app);
mountPatterns(app);
mountConfidence(app);             // the Forecast Confidence Index, worked out after every patterns run (17 Dec 2026)
mountStormChase(app);            // the Radar's Storm chase: TomTom directions and traffic, key from TOMTOM_KEY (server/stormChase.js)
/* the status page: is each model, live feed and service working (server/status.js) */
mountStatus(app, { port: PORT, db, lightning, notify, frostRuns, novaHealth, nightlyHealth });
mountImageSizes(app, UPLOAD_DIR);
startLiveScenarios(app);

app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '1y' }));

/* ── static frontend (production) ───────────────────────────────────────── */

if (IS_PROD) {
  const dist = path.join(ROOT, 'dist');
  if (fs.existsSync(dist)) {
    // text files compressed and kept, /assets/ cached for a year (server/staticFast.js)
    app.use(fastStatic(dist));
    app.use(express.static(dist, { setHeaders: assetHeaders }));
    // Client-side routing: hand any non-API path back to index.html.
    app.get(/^(?!\/(api|uploads)\/).*/, (req, res) =>
      res.sendFile(path.join(dist, 'index.html'))
    );
  } else {
    console.warn('[server] NODE_ENV=production but ./dist is missing — run `npm run build`.');
  }
}

/* ── start ──────────────────────────────────────────────────────────────── */

const loaded = await loadEdgeFunctions();
edge.handlers = loaded.handlers;
edge.failures = loaded.failures;

ensureAdminAccount();

app.listen(PORT, () => {
  console.log(`[server] API on http://localhost:${PORT}/api`);
  if (IS_PROD) console.log(`[server] site on http://localhost:${PORT}`);
  console.log(
    `[server] ${Object.keys(edge.handlers).length} Base44 functions loaded` +
      (edge.failures.length ? `, ${edge.failures.length} failed` : '')
  );
  for (const failure of edge.failures) console.warn(`  ! ${failure}`);

  // Warm the warnings cache on boot, then keep it fresh. Failures are logged
  // and retried on the next tick rather than taking the server down.
  const refresh = () =>
    getMetOfficeWarnings(db)
      .then((result) => {
        const rec = db.list('CachedWarnings')[0];
        if (rec) broadcast('CachedWarnings', 'update', rec);
        return result;
      })
      .catch((err) => { console.warn('[server] warnings refresh failed:', err.message); return null; });

  /* Warnings refresh on the clock, on a fixed slot — never because a visitor
   * loaded the page. Two consequences worth keeping: every visitor sees the
   * same set, and the countdown on the page means the same thing to all of
   * them. A self-correcting timeout is used rather than setInterval, which
   * drifts and would slowly wander off the slot boundary.
   *
   * The one fetch that is not on the clock is at boot, and only when the cache
   * is missing or already stale — otherwise a cold start would serve nothing
   * until the next boundary. */
  const cached = db.list('CachedWarnings')[0];
  const cachedAt = cached?.fetched_at ? new Date(cached.fetched_at) : null;
  const stale = !cachedAt || cachedAt < slotStart(new Date());
  if (stale) {
    refresh();
  } else {
    console.log(
      `[warnings] cache is current (${cachedAt.toISOString()}) — waiting for the next slot`
    );
  }

  if (REFRESH_MINUTES > 0) {
    const scheduleNext = () => {
      const delay = nextSlot(new Date()) - Date.now();
      setTimeout(() => {
        refresh();
        scheduleNext();
      }, Math.max(1000, delay)).unref?.();
    };
    scheduleNext();
    console.log(`[warnings] next refresh at ${nextSlot(new Date()).toLocaleTimeString('en-GB')}`);

    /* Every minute between the slots (17 Nov 2026, "make it so the warnings now update every minute"): the
       Met Office's public warnings RSS is asked whether anything changed (a 304 when not), and a change
       brings the refresh forward. The keyed API can lag the RSS by a little, so after a change it is asked
       again each minute (one cheap call: the snapshot is only fetched when it is new) until it has the
       new set, for up to four minutes. */
    let chase = 0;
    let watching = false;
    const watch = async () => {
      if (watching) return;
      watching = true;
      try {
        try { if (await warningsFeedChanged()) chase = 4; } catch { /* the slot refresh still runs */ }
        if (chase > 0) {
          chase -= 1;
          const result = await refresh();
          if (result?.changed) chase = 0;
          console.log(`[warnings] the Met Office changed its warnings: refreshed (${result?.changed ? 'new set' : 'not in the API yet'})`);
        }
      } finally { watching = false; }
    };
    setInterval(watch, 60_000).unref?.();
    watch();
  }

  /* Backups. One on boot, then on a timer — a backup you have to remember to
   * take is one you won't have when you need it. Failures are logged and the
   * site carries on; a missing backup must never take the site down. */
  const backup = (reason) => {
    try {
      const manifest = createBackup({ reason });
      console.log(
        `[backup] ${manifest.name} — ${manifest.database?.totalRows ?? 0} rows, ` +
          `${manifest.uploads.files} upload(s), ${formatBytes(manifest.sizeBytes)}`
      );
    } catch (err) {
      console.warn(`[backup] failed: ${err.message}`);
    }
  };

  backup('startup');
  if (BACKUP_HOURS > 0) {
    setInterval(() => backup('scheduled'), BACKUP_HOURS * 60 * 60 * 1000);
    console.log(`[backup] ${listBackups().length} kept, next in ${BACKUP_HOURS}h`);
  }
});
