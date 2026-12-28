/**
 * The week ahead as three scenarios, on the server.
 *
 * Made here from the site's own ECMWF, GFS and Met Office Global data (week.js, runs.js), once the day's midnight run
 * of all three is whole: about eight in the morning. (Until 28 Dec 2026 a job on GitHub made them from an outside
 * service, once a day.) The last ones are kept in a file, so a restart shows them at once.
 *
 *   GET /api/scenarios/live   the newest scenarios (404 until there are any)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODELDATA_DIR } from '../../modelData.js';
import { makeWeek } from './week.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const KEPT = path.resolve(here, '../../data/scenarios-local/live-scenarios.json');
const CLIMATE = path.resolve(here, '../../data/scenarios/climate-1991-2020.json');
const LOOK_MS = 10 * 60e3;

let current = null, making = false, lastError = null;

async function look() {
  if (making) return;
  making = true;
  try {
    const climate = JSON.parse(await fs.promises.readFile(CLIMATE, 'utf8')), t = Date.now();
    const week = await makeWeek(path.join(MODELDATA_DIR, 'frames_eu'), { climate, known: current?.key ?? null });
    /* a run already gone from the disk is no reason to go back to an older one */
    if (week && !(current && Date.parse(week.run) < Date.parse(current.run))) {
      current = week;
      await fs.promises.mkdir(path.dirname(KEPT), { recursive: true });
      await fs.promises.writeFile(KEPT, JSON.stringify(week));
      console.log(`[live-scenarios] made from ${week.key} in ${((Date.now() - t) / 1000).toFixed(1)} s: ${week.scenarios.map((s) => `${s.model} ${s.probability}%`).join(', ')}`);
    }
    lastError = null;
  } catch (e) {
    if (lastError !== e.message) console.warn('[live-scenarios] failed:', e.message);
    lastError = e.message;
  } finally { making = false; }
}

export function startLiveScenarios(app) {
  app.get('/api/scenarios/live', (req, res) => {
    if (!current) return res.status(404).json({ error: 'There are no scenarios yet.', building: making });
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ ...current, ageHours: Math.round((Date.now() - Date.parse(current.issued)) / 3.6e5) / 10 });
  });
  try { const kept = JSON.parse(fs.readFileSync(KEPT, 'utf8')); if (kept.key && kept.run) current = kept; } catch { /* none yet */ }
  setTimeout(look, current ? 45e3 : 5e3).unref?.();      // with none to show, at once
  setInterval(look, LOOK_MS).unref?.();
}
