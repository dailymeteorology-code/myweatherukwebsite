/**
 * The site's records, in one JSON file.
 *
 * One file, one process, synchronous writes — deliberately boring. This is a
 * single-operator site running on one PC; there is no reason to run a database
 * server on the box just to serve it. If the collections ever outgrow that
 * (the lightning tables are the ones that would), swap this module for SQLite:
 * every caller goes through the small surface below.
 *
 * Collections are created on demand. The known list below only seeds the empty
 * file and documents what the site keeps.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const here = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = process.env.MWUK_DB || path.join(here, 'data', 'db.json');
const SEED_PATH = path.join(here, 'data', 'seed.json');
const SCHEMA_DIR = path.join(here, 'schemas');

/**
 * The kinds of record, read from their descriptions in schemas/. MapProject and
 * NewsArticle have none, so they are named here.
 */
function knownEntities() {
  let fromSchemas = [];
  try {
    fromSchemas = fs
      .readdirSync(SCHEMA_DIR)
      .filter((f) => f.endsWith('.jsonc'))
      .map((f) => f.replace(/\.jsonc$/, ''));
  } catch {
    /* schemas are documentation here, not a hard requirement */
  }
  return [...new Set([...fromSchemas, 'MapProject', 'NewsArticle'])].sort();
}

export const ENTITIES = knownEntities();

/** Internal keys in the JSON file that are not entity collections. */
const INTERNAL = new Set(['_users', '_sessions', '_logs', '_comment']);

/** Reject anything that isn't a plain entity name before it reaches the store. */
export function isValidEntityName(name) {
  return typeof name === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name);
}

let cache = null;

/**
 * Collections whose rows have a file each, data/<collection>/<id>.json. A run of TCM V3 is half a megabyte; with 82 of
 * them in db.json every save of anything at all took over a second, in which the site answered nobody (28 Dec 2026).
 */
export const APART = ['RiskGridCache'];
const apartDir = (entity) => path.join(path.dirname(DB_PATH), entity);
const rowFile = (entity, id) => path.join(apartDir(entity), `${encodeURIComponent(id)}.json`);
let apart = true;                      // false only when their files could not be written: then db.json holds them still

/** The rows with files of their own. Any that db.json still has (it had them all until 1.48.013) get their file first;
    only then may db.json go without them. */
function readApart(data) {
  let moved = 0;
  for (const entity of APART) {
    const rows = new Map();
    let files = [];
    try { files = fs.readdirSync(apartDir(entity)).filter((f) => f.endsWith('.json')); } catch { /* none yet */ }
    for (const f of files) {
      try {
        const row = JSON.parse(fs.readFileSync(path.join(apartDir(entity), f), 'utf8'));
        rows.set(row.id, row);
      } catch (err) { console.error(`[db] ${entity}/${f} could not be read (${err.message}); it stays as it is`); }
    }
    for (const row of Array.isArray(data[entity]) ? data[entity] : []) {
      const have = rows.get(row.id);
      if (have && String(have.updated_date || '') >= String(row.updated_date || '')) continue;
      if (!writeWhole(rowFile(entity, row.id), JSON.stringify(row))) throw new Error(`${entity}/${row.id} was not written`);
      rows.set(row.id, row);
      moved += 1;
    }
    data[entity] = [...rows.values()].sort((a, b) => String(a.created_date || '').localeCompare(String(b.created_date || '')));
  }
  return moved;
}

function emptyDb() {
  const db = { _users: [], _sessions: {}, _logs: [] };
  for (const name of ENTITIES) db[name] = [];
  return db;
}

function load() {
  if (cache) return cache;
  if (fs.existsSync(DB_PATH)) {
    try {
      cache = { ...emptyDb(), ...JSON.parse(fs.readFileSync(DB_PATH, 'utf8')) };
      loadApart();
      return cache;
    } catch (err) {
      // A corrupt db.json should not take the site down. Keep the bad file so
      // it can be inspected, and carry on from the seed.
      const backup = `${DB_PATH}.corrupt-${Date.now()}`;
      fs.renameSync(DB_PATH, backup);
      console.error(`[db] db.json was unreadable (${err.message}); moved to ${backup}`);
    }
  }
  const seed = fs.existsSync(SEED_PATH) ? JSON.parse(fs.readFileSync(SEED_PATH, 'utf8')) : {};
  cache = { ...emptyDb(), ...seed };
  loadApart();
  persist();
  return cache;
}

function loadApart() {
  const asItWas = Object.fromEntries(APART.map((e) => [e, cache[e]]));
  try {
    const moved = readApart(cache);
    if (moved) { persist(); console.log(`[db] ${moved} large rows have files of their own now`); }
  } catch (err) {
    apart = false;
    Object.assign(cache, asItWas);
    console.error(`[db] the large rows stay in db.json: ${err.message}`);
  }
}

let writeTimer = null;
let logTimer = null;                   // persistLogs(): the page views' own, slower save

/** Block the thread briefly — only used between rename retries below. */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const RENAME_ATTEMPTS = 5;
/** Transient Windows file-lock errors, as opposed to a real failure. */
const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES']);

function persist() {
  if (logTimer) { clearTimeout(logTimer); logTimer = null; }   // this save carries the page views too
  // Compact, not pretty-printed (17 Nov 2026): indented, the file was 49 MB for 15 MB of data, and every save
  // (several a minute: each page view, each warnings refresh) held the whole site up while it was written:
  // Model Data's layers, everyone's pages. OneDrive then uploaded all 49 MB again.
  writeWhole(DB_PATH, JSON.stringify(apart ? { ...cache, ...Object.fromEntries(APART.map((e) => [e, undefined])) } : cache));
}

/** Save what changed: the row's own file, or db.json. */
function saveRow(entity, row) {
  if (apart && APART.includes(entity)) writeWhole(rowFile(entity, row.id), JSON.stringify(row));
  else persist();
}

/** Write a file whole or not at all. False when it could not be written (the log says so). */
function writeWhole(file, json) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, json);

  // Write-then-rename, so a crash mid-write can't truncate the live file.
  //
  // On Windows that rename intermittently fails with EPERM/EBUSY when another
  // process has the target open even for an instant. This project lives under
  // OneDrive, whose sync client does exactly that, and Defender does too — so
  // the failure is routine here, not exceptional. Retry with a short backoff,
  // and if it still won't budge, write in place: a torn file is a far smaller
  // risk than dropping the write and telling the caller it succeeded.
  for (let attempt = 1; attempt <= RENAME_ATTEMPTS; attempt += 1) {
    try {
      fs.renameSync(tmp, file);
      return true;
    } catch (err) {
      if (!LOCKED.has(err.code) || attempt === RENAME_ATTEMPTS) break;
      sleepSync(attempt * 20); // 20ms, 40ms, 60ms, 80ms
    }
  }

  try {
    fs.writeFileSync(file, json);
    fs.rmSync(tmp, { force: true });
    return true;
  } catch (err) {
    // Out of options. Say so loudly — the tmp file still holds the data.
    console.error(
      `[db] could not save ${path.basename(file)} (${err.code || err.message}). ` +
        `Your latest changes are in ${path.basename(tmp)}.`
    );
    return false;
  }
}

/** A save that nobody is waiting for: should it fail (a full disk), the log says so and the next save has it all. */
function persistQuietly() {
  try { persist(); } catch (err) { console.error(`[db] could not save db.json: ${err.message}`); }
}

/**
 * Bulk lightning imports write thousands of rows in a burst; writing the whole
 * file per row would dominate the request. Coalesce those into one write.
 */
function persistSoon() {
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    persistQuietly();
  }, 200);
  writeTimer.unref?.();
}

/**
 * Page views (17 Nov 2026): saved at most every LOG_SAVE_MS, or with the next
 * real save. Each save writes the whole file, and one 200 ms after every page
 * view kept the site standing still for a second or more each time someone
 * moved between pages. A breadcrumb lost to a crash in between does not matter.
 */
const LOG_SAVE_MS = 30000;
function persistLogs() {
  if (logTimer || writeTimer) return;
  logTimer = setTimeout(() => {
    logTimer = null;
    persistQuietly();
  }, LOG_SAVE_MS);
  logTimer.unref?.();
}

const nowIso = () => new Date().toISOString();
const newId = () => crypto.randomBytes(12).toString('hex');

/**
 * A sort is a field's name, with '-' in front for descending: '-created_date',
 * 'valid_from'.
 */
function applySort(rows, sort) {
  if (!sort) return rows;
  const desc = sort.startsWith('-');
  const field = desc ? sort.slice(1) : sort;
  return [...rows].sort((a, b) => {
    const av = a?.[field];
    const bv = b?.[field];
    if (av === bv) return 0;
    if (av == null) return 1; // missing values sort last either way
    if (bv == null) return -1;
    const cmp = av > bv ? 1 : -1;
    return desc ? -cmp : cmp;
  });
}

/** A filter is equality; a field that holds a list matches on containing it. */
function matches(row, query) {
  return Object.entries(query).every(([key, want]) => {
    const have = row?.[key];
    if (Array.isArray(have)) return have.includes(want);
    return have === want;
  });
}

function collection(data, entity) {
  if (!Array.isArray(data[entity])) data[entity] = [];
  return data[entity];
}

export const db = {
  /** Entity names that currently exist in the file, for diagnostics. */
  collections() {
    return Object.keys(load()).filter((k) => !INTERNAL.has(k));
  },

  list(entity, { query, sort, limit } = {}) {
    const data = load();
    let rows = Array.isArray(data[entity]) ? data[entity] : [];
    if (query && Object.keys(query).length) rows = rows.filter((r) => matches(r, query));
    rows = applySort(rows, sort);
    if (limit != null) rows = rows.slice(0, Number(limit));
    return rows;
  },

  get(entity, id) {
    return load()[entity]?.find((r) => r.id === id) || null;
  },

  create(entity, payload) {
    const data = load();
    const rows = collection(data, entity);
    const row = {
      ...payload,
      id: payload.id || newId(),
      created_date: payload.created_date || nowIso(),
      updated_date: nowIso(),
    };
    rows.push(row);
    saveRow(entity, row);
    return row;
  },

  /** Used by the lightning importers, which insert in large batches. */
  bulkCreate(entity, payloads) {
    const data = load();
    const rows = collection(data, entity);
    const created = payloads.map((payload) => ({
      ...payload,
      id: payload.id || newId(),
      created_date: payload.created_date || nowIso(),
      updated_date: nowIso(),
    }));
    rows.push(...created);
    if (apart && APART.includes(entity)) created.forEach((row) => saveRow(entity, row));
    else persistSoon();
    return created;
  },

  update(entity, id, patch) {
    const data = load();
    const rows = data[entity];
    if (!Array.isArray(rows)) return null;
    const idx = rows.findIndex((r) => r.id === id);
    if (idx === -1) return null;
    rows[idx] = { ...rows[idx], ...patch, id, updated_date: nowIso() };
    saveRow(entity, rows[idx]);
    return rows[idx];
  },

  remove(entity, id) {
    const data = load();
    const rows = data[entity];
    if (!Array.isArray(rows)) return false;
    const idx = rows.findIndex((r) => r.id === id);
    if (idx === -1) return false;
    rows.splice(idx, 1);
    if (apart && APART.includes(entity)) fs.rmSync(rowFile(entity, id), { force: true });
    else persist();
    return true;
  },

  /* ── accounts ─────────────────────────────────────────────────────────── */

  findUser(predicate) {
    return load()._users.find(predicate) || null;
  },

  findUserByEmail(email) {
    const wanted = String(email || '').trim().toLowerCase();
    return db.findUser((u) => u.email?.toLowerCase() === wanted);
  },

  findUserById(id) {
    return db.findUser((u) => u.id === id);
  },

  listUsers() {
    return [...load()._users];
  },

  createUser(user) {
    const data = load();
    const row = { ...user, id: user.id || newId(), created_date: nowIso() };
    data._users.push(row);
    persist();
    return row;
  },

  updateUser(id, patch) {
    const data = load();
    const idx = data._users.findIndex((u) => u.id === id);
    if (idx === -1) return null;
    data._users[idx] = { ...data._users[idx], ...patch, id };
    persist();
    return data._users[idx];
  },

  removeUser(id) {
    const data = load();
    const idx = data._users.findIndex((u) => u.id === id);
    if (idx === -1) return false;
    data._users.splice(idx, 1);
    db.endSessions(id);
    return true;
  },

  /* ── sessions ─────────────────────────────────────────────────────────── */

  createSession(userId, ttlMs) {
    const data = load();
    const token = crypto.randomBytes(32).toString('hex');
    data._sessions[token] = { userId, expires: Date.now() + ttlMs };
    persist();
    return token;
  },

  /** Returns the session's user, or null when the token is unknown/expired. */
  resolveSession(token) {
    if (!token) return null;
    const data = load();
    const session = data._sessions[token];
    if (!session) return null;
    if (session.expires && session.expires < Date.now()) {
      delete data._sessions[token];
      persist();
      return null;
    }
    return db.findUserById(session.userId);
  },

  /** Signs an account out on every device. */
  endSessions(userId) {
    const data = load();
    for (const [token, session] of Object.entries(data._sessions)) if (session.userId === userId) delete data._sessions[token];
    persist();
  },

  destroySession(token) {
    const data = load();
    if (!data._sessions[token]) return false;
    delete data._sessions[token];
    persist();
    return true;
  },

  /* ── page-view log ────────────────────────────────────────────────────── */

  /** Kept short — this is a local analytics breadcrumb, not an audit trail. */
  logPageView(entry) {
    const data = load();
    data._logs.push(entry);
    if (data._logs.length > 1000) data._logs.splice(0, data._logs.length - 1000);
    persistLogs();
    return entry;
  },

  recentLogs(limit = 100) {
    return load()._logs.slice(-limit).reverse();
  },
};

/** A user as others may see them: without the password, codes and reset links. */
export function publicUser(user) {
  if (!user) return null;
  const { password_hash, password_salt, otp_code, otp_expires, reset_token, reset_expires, ...safe } = user;
  return safe;
}

export default db;
