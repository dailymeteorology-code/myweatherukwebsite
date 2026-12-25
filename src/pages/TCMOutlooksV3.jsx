// TCM & MWUK, TCM V3 view (formerly pages/WeatherPatterns.jsx; that route is now the Weather Patterns page)

import React, { useState, useEffect, useMemo, useRef, useCallback, createContext, useContext } from 'react';
import { useSectionActive } from '@/components/app/sectionActive';
import { AlertTriangle, CloudLightning, Wind, Zap, CloudRain, Activity, Play, MapPin, Loader2, Database, Radio, Thermometer, Eye, TrendingUp, CheckCircle, Map as MapIcon, Download, FileText, Pen, Trash2, Save, PenLine, Eraser } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import TCMApiStatus from '@/components/tcm/TCMApiStatus';
import TCMLeafletBase from '@/components/tcm/TCMLeafletBase';
import { SHADES, SPANS, strikeWords, ukDay } from '@/lib/stormStrikes';
import { StrikeMarks, useStormStrikes } from '@/components/tcm/strikeOverlay';
import useBlitzortung from '@/components/tcm/useBlitzortung';
import AIAuthCard from '@/components/tcm/AIAuthCard';
import { smoothBlobPath } from '@/components/tcm/smoothBlobPath';
import { ringToSvgPath, buildFineGrid, buildSmoothedField } from '@/components/tcm/geometryEngine';
// Canonical outlook-layer builders (single implementation) — the local
// buildOutlookLayers* functions below are thin wrappers that adapt the page's
// positional call sites onto these.
import {
  buildOutlookLayers as _outlookLayers,
  buildOutlookLayersForStep as _stepLayers,
} from '@/lib/tcmOutlookLayers';
import { isInUKIreland, UK_IRELAND_COUNTIES } from '@/components/tcm/ukIrelandMask';
import { fetchOpenMeteoTCM, continueTCM } from '@/lib/openMeteoTCM';
// Open-Meteo Ensemble is the ONLY data source for the TCM page. The legacy
// tcmGrid backend, AI fallback and DB-read paths have been removed — every
// payload that reaches the UI comes directly from the canonical Open-Meteo
// URL documented in lib/openMeteoTCM.js. saveTCMRunToDB is retained purely
// as a write-only archival hook so admin refreshes can still be persisted
// for verification, but it is never read back as a data source.
import { loadRunFromCache, loadLatestRunFromCache, saveRunToCache, pruneOldForecastRuns, saveTCMRunToDB, listRunsFromDB, loadRunByKeyFromDB, listAdminDrawnOutlooks, saveAdminDrawnOutlook, deleteAdminDrawnOutlook, loadLatestAdminOutlookFromDB, updateAdminDrawnOutlook, loadLatestTCMFromDB } from '@/lib/tcmForecastCache';
import useTCMData from '@/components/tcm/useTCMData';
import OMDataSourcePanel from '@/components/tcm/OMDataSourcePanel';

import { runWhen } from '@/lib/runWords';
import { londonDay, dayLong, dayShort } from '@/components/frost/frostModel';
import { V3_STARTS } from '@/lib/stormLooks';
import { V3_HAZARDS, v3Of } from '@/lib/tcmApp';
import { useMapStyle } from '@/components/tcm/mapStyle';
import { Act, Areas, Bar, Days, Field, Frame, Key, Layers, More, Past, RunField, Say, Seg, Sep, Spot, StyleSeg, Title, useStormPage } from '@/components/tcm/stormFrame';
import { HAZARD_WORD, V3Days, V3Map, V3Place, V3Words, V3_AREAS, keyOfV3, levelOfScore, nearTown, placeOf } from '@/components/tcm/v3View';
import { setLastFetch, isCurrentUserAdmin } from '@/lib/tcmFetchPolicy'; import { fwdWheel } from '@/lib/forwardWheelToMap';
/* ═══════════════════════════════════════════════════════════════════════════
   CONSTANTS
═══════════════════════════════════════════════════════════════════════════ */
const HOURS_PER_STEP = 3;
const STEPS_PER_DAY = 8;
const TOTAL_STEPS = 32;
const RUN_CACHE_VERSION = 'v20_utc_runs';

const REGIONS = {
  uk: {
    id: 'uk', label: 'UK & Ireland', flag: '🇬🇧',
    // Tight data/display box = UK + Ireland (with surrounding seas). Every point
    // inside is fetched, scored and plotted (buildCoords fills the whole box).
    bbox: { lonMin: -11.0, lonMax: 2.5, latMin: 49.5, latMax: 61.5 },
    gridStep: 1.25
  },
  fr: {
    id: 'fr', label: 'France', flag: '🇫🇷',
    // Whole of mainland France + Corsica (+ a coastal margin). Same engine and
    // resolution as the UK; France's higher continental CAPE naturally lifts the
    // ingredient scores exactly where the physics warrants it.
    bbox: { lonMin: -5.5, lonMax: 10.0, latMin: 41.0, latMax: 51.5 },
    gridStep: 1.1
  },
  eu: {
    id: 'eu', label: 'Europe', flag: '🇪🇺',
    bbox: { lonMin: -12.0, lonMax: 32.0, latMin: 35.0, latMax: 62.0 },
    // 2.5° → ~198 cells → 4 batches → 2 parallel rounds at CONCURRENCY=3.
    gridStep: 2.5
  }
};

// True when (lat,lon) sits inside the active region's data box. An undefined
// bbox means "don't clip" (fail-open) so a missing region never blanks the map.
function inRegionBox(lat, lon, bbox) {
  if (!bbox) return true;
  return lat >= bbox.latMin && lat <= bbox.latMax && lon >= bbox.lonMin && lon <= bbox.lonMax;
}


/* Risk levels (8) — internal key + threshold + on-map short code */
const RISK_META = [
{ level: 'No Risk',  min: 0,  short: 'NONE' },
{ level: 'Very Low', min: 5,  short: 'TSTM' },
{ level: 'Low',      min: 12, short: 'MRGL' },
{ level: 'Marginal', min: 22, short: 'SLGT' },
{ level: 'Slight',   min: 35, short: 'ENH'  },
{ level: 'Moderate', min: 50, short: 'MDT'  },
{ level: 'High',     min: 65, short: 'HIGH' },
{ level: 'Severe',   min: 80, short: 'SVR'  }];  // Hatching overlay


/* Per-risk colour palettes
 * Each hazard now has its own distinct palette so the map and legend make
 * clear at a glance which hazard is being plotted.
 *
 *  - Thunderstorm → green → yellow → orange → red → purple (classic SPC)
 *  - Hail         → green → yellow → cyan   → blue → navy   (cool/ice tones)
 *  - Tornado     → green → yellow → orange → red → crimson (warm/violent)
 *  - Lightning   → green → yellow → amber  → magenta → deep purple
 *
 * The lower three levels (Very Low / Low / Marginal) intentionally share a
 * green→olive ramp so "no big deal" looks the same across hazards — the
 * differentiation kicks in at Slight and above where impacts diverge.
 */
/* Canonical risk scale — colours taken from the Risk Key graphic.
 * Index order matches RISK_META:
 *   0 No Risk · 1 TSTM · 2 MRGL · 3 SLGT · 4 ENH · 5 MDT · 6 HIGH · 7 SVR(hatch)
 * All four hazards share this ramp so the map and the key always agree.
 */
const RISK_SCALE = [
  // No Risk
  { fill: 'transparent',              border: 'transparent', text: 'transparent' },
  // TSTM — light blue
  { fill: 'rgba(127,184,232,0.44)',   border: '#5b9bd5',     text: '#0b3a5c' },
  // MRGL — green
  { fill: 'rgba(79,191,106,0.50)',    border: '#3da356',     text: '#0f3d1e' },
  // SLGT — gold / yellow
  { fill: 'rgba(242,194,49,0.56)',    border: '#d9a91c',     text: '#3f2d05' },
  // ENH — orange
  { fill: 'rgba(242,140,40,0.60)',    border: '#d97316',     text: '#431407' },
  // MDT — red
  { fill: 'rgba(239,95,95,0.64)',     border: '#dc3f3f',     text: '#ffffff' },
  // HIGH — purple
  { fill: 'rgba(155,110,243,0.68)',   border: '#7c4ddb',     text: '#ffffff' },
  // SVR — black hatch overlay
  { fill: 'rgba(0,0,0,0.62)',         border: '#000000',     text: '#ffffff' },
];

const RISK_PALETTES = {
  thunderstorm: RISK_SCALE,
  hail:         RISK_SCALE,
  tornado:      RISK_SCALE,
  lightning:    RISK_SCALE,
};

/* Display layer — internal level keys stay unchanged so saved outlooks and
 * published DB runs keep working; only what the user reads changes. */
const RISK_DISPLAY = {
  'No Risk':  { name: 'No Risk',               code: '—'    },
  'Very Low': { name: 'Low',                   code: 'TSTM' },
  'Low':      { name: 'Marginal',              code: 'MRGL' },
  'Marginal': { name: 'Slight',                code: 'SLGT' },
  'Slight':   { name: 'Enhanced',              code: 'ENH'  },
  'Moderate': { name: 'Moderate',              code: 'MDT'  },
  'High':     { name: 'High',                  code: 'HIGH' },
  'Severe':   { name: 'Severe Thunderstorms',  code: 'SVR'  },
};
const riskName = (lvl) => RISK_DISPLAY[lvl]?.name ?? lvl;

// Per-risk descriptions — used in the OutlookLegend (map key) and the PDF.
// Each hazard explains what THAT specific risk level means for THAT hazard.
const RISK_DESCRIPTIONS_PER_RISK = {
  thunderstorm: {
    'Very Low': 'Isolated, brief thundery showers possible during peak heating. Single rumbles, no organised activity. Low impact.',
    'Low':      'Scattered thunderstorms — most short-lived. Frequent lightning in any cell, small hail under 2 cm, gusty winds. Low-to-moderate impact.',
    'Marginal': 'Genuine severe-storm threat. Storm clusters can persist for hours with frequent lightning, hail 2–3 cm, sudden flooding, gusts to 60 mph.',
    'Slight':   'Organised severe storms expected. Multicell clusters or squall lines; large hail 3–4 cm, damaging gusts, localised flash flooding.',
    'Moderate': 'Significant organised severe weather. Long-lived squall lines, hail 3–5 cm, gusts 60–80 mph, significant flash flooding.',
    'High':     'Exceptionally rare, dangerous storm event. Violent supercells, giant hail (≥5 cm), gusts 80–100 mph, credible tornado threat. Stay alert.',
    'Severe':   'Severe Thunderstorm overlay (hatching). Indicates risk of organised severe convection — supercells, large hail, damaging winds — at any risk-band level. Not a score tier.',
  },
  hail: {
    'Very Low': 'Marginal instability — a few small hailstones (<1 cm) possible in any isolated shower. No real damage expected.',
    'Low':      'Sufficient CAPE and a low freezing level for hail up to 1–2 cm in stronger cells. Brief crop damage possible in isolated areas.',
    'Marginal': 'Meaningful large-hail threat. CAPE and lapse rates support hail 2–4 cm. Vehicle damage and crop losses possible.',
    'Slight':   'Organised cells capable of hail to 3–4 cm. Localised vehicle and crop damage; greenhouse and skylight damage possible.',
    'Moderate': 'Supercell or multicell storms capable of hail 4–6 cm. Significant property damage in affected corridors.',
    'High':     'Extreme large-hail event. Hail 6–10 cm likely along storm tracks. Severe structural damage and serious injury risk.',
    'Severe':   'Severe hail overlay (hatching). Large-hail-capable cells in the area regardless of overall risk band.',
  },
  tornado: {
    'Very Low': 'Marginal environment. A brief, weak landspout (T0–T1) is theoretically possible but highly unlikely.',
    'Low':      'Weak tornado environment exists. An isolated weak tornado (T1–T2) cannot be ruled out near stronger cells.',
    'Marginal': 'Genuine if marginal tornado risk. Organised storms could produce T2–T3 tornadoes. Damage to trees and outbuildings possible.',
    'Slight':   'Discrete supercells possible with brief T2–T3 tornadoes. Tree damage, mobile-home and outbuilding damage on any track.',
    'Moderate': 'Significant tornado threat. Supercell-capable environment. T3–T5 tornadoes possible with major structural damage along any track.',
    'High':     'Rare and dangerous tornado outbreak. Multiple significant tornadoes (T4–T6) possible. Widespread severe damage and risk to life.',
    'Severe':   'Severe tornado overlay (hatching). Tornado-capable environment exists at this location on top of the colour risk level shown.',
  },
  lightning: {
    'Very Low': 'Very isolated storm may produce a few cloud-to-ground strokes during peak heating. Probability low.',
    'Low':      'Thunderstorms with frequent lightning expected in isolated areas. Seek shelter if thunder is heard.',
    'Marginal': 'Frequent, intense lightning from organised convection. Multiple strikes per minute within storm cores.',
    'Slight':   'Frequent lightning from scattered to widespread storms. Outdoor activity risk; power flickers possible.',
    'Moderate': 'Very frequent lightning from long-lived clusters or squall lines. Power disruption, wildfires and fatality risk are elevated.',
    'High':     'Extreme lightning event. Positive cloud-to-ground strikes likely. Infrastructure damage and serious risk to life.',
    'Severe':   'Severe thunderstorm overlay (hatching). Frequent high-intensity lightning expected regardless of the overall colour risk band.',
  },
};

const RISK_INDEX = Object.fromEntries(RISK_META.map((r, i) => [r.level, i]));

// ── Shareable URL state ──────────────────────────────────────────────────────
// Day, hazard, tab, map view and pinned point are mirrored into the location
// hash (read-modify-write, so each part only touches its own keys). Opening a
// shared link restores the exact view via the lazy state initializers below.
function readHashParams() {
  try { return new URLSearchParams((window.location.hash || '').replace(/^#/, '')); }
  catch { return new URLSearchParams(); }
}
function writeHashParams(updates) {
  try {
    /* Only while a TCM page is the one on show: the TCM section is kept in the background (App.jsx), and from there
       this wrote its day and hazard onto whatever page was open. And the history entry keeps what it holds (it was
       replaced with nothing, which threw away the step number Back goes by: lib/appBack.js). 4 Dec 2026. */
    if (!/^\/TCM/.test(window.location.pathname)) return;
    const p = readHashParams();
    for (const [k, v] of Object.entries(updates)) {
      if (v == null || v === '') p.delete(k); else p.set(k, String(v));
    }
    const s = p.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${s ? '#' + s : ''}`);
  } catch {}
}

function scoreToLevel(score) {
  for (let i = RISK_META.length - 1; i >= 0; i--) {
    if (score >= RISK_META[i].min) return RISK_META[i].level;
  }
  return 'No Risk';
}

function getPalette(riskType, level) {
  const idx = RISK_INDEX[level] ?? 0;
  const pal = RISK_PALETTES[riskType] ?? RISK_PALETTES.thunderstorm;
  return pal[idx] ?? pal[0];
}


const LEVEL_OPACITY = {
  'Very Low': 0.55,
  'Low': 0.62,
  'Marginal': 0.68,
  'Slight': 0.72,
  'Moderate': 0.76,
  'High': 0.82,
  'Severe': 0.88
};


const RISK_TYPES = [
{ id: 'thunderstorm', label: 'Thunderstorm', shortLabel: 'Storm', icon: CloudLightning, color: '#e65100' },
{ id: 'hail', label: 'Hail', shortLabel: 'Hail', icon: CloudRain, color: '#2e7d32' },
{ id: 'tornado', label: 'Tornado', shortLabel: 'Tor', icon: Wind, color: '#827717' },
{ id: 'lightning', label: 'Lightning', shortLabel: 'Ltg', icon: Zap, color: '#6a1b9a' }];



// Returns the most recent 00/06/12/18 UTC run as a UTC Date.
// Model runs are published in UTC across the meteorological world — this
// function picks the nearest *past* UTC run hour from the supplied instant.
// (Earlier versions tried to be clever and shift to "BST run hour" which
// caused fmtRun to display 05/11/15/23Z labels in summer. Runs are UTC.)
function utcRunForDate(d) {
  const h = d.getUTCHours();
  const run = h >= 18 ? 18 : h >= 12 ? 12 : h >= 6 ? 6 : 0;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), run));
}


/* The run a payload really is. The site's runs are made on GitHub at 03:00 and 15:00 UK time, so the newest one is
   not the 00/06/12/18 slot the clock is in: naming the slot called the last run by the next one's time
   (17 Dec 2026, the user: "have it be marked as the last model run not the next"). */
function runOf(payload, fallback) {
  const t = Date.parse(payload?.run || '');
  return Number.isFinite(t) ? new Date(t) : fallback;
}

function fmtRun(d) {
  return `${d.getUTCDate().toString().padStart(2, '0')}/${(d.getUTCMonth() + 1).toString().padStart(2, '0')} ${d.getUTCHours().toString().padStart(2, '0')}Z`;
}
function stepLabel(step, run) {
  const ms = run.getTime() + step * HOURS_PER_STEP * 3600_000;
  const d = new Date(ms);
  return `${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} ${d.getUTCHours().toString().padStart(2, '0')}Z`;
}

/* ═══════════════════════════════════════════════════════════════════════════
   CACHE
═══════════════════════════════════════════════════════════════════════════ */
function tcmCacheKey(region) { return `tcm_${RUN_CACHE_VERSION}_${region}_active`; }
// Per-run cache key so each model run (00Z/06Z/12Z/18Z) is stored separately
// and selecting a different run actually shows that run's data.
function tcmRunCacheKey(region, run) {
  return `tcm_${RUN_CACHE_VERSION}_${region}_run_${run.toISOString().slice(0,13)}`;
}
function loadCachedTCM(region) {
  try {const c = localStorage.getItem(tcmCacheKey(region));return c ? JSON.parse(c) : null;} catch {return null;}
}
function pruneOldRuns() {
  try {
    const cutoff = Date.now() - 7 * 86400_000;
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith('tcm_')) continue;
      try {const d = JSON.parse(localStorage.getItem(k));if (d?.builtAt && d.builtAt < cutoff) localStorage.removeItem(k);} catch {/* not a cached run but a saved choice (tcm_engine, a policy): keep it */}
    }
  } catch {}
}

const _bgRefreshInFlight = new Set();

/* ═══════════════════════════════════════════════════════════════════════════
   DATA FETCHING — single source: Open-Meteo Ensemble
   Canonical endpoint (see lib/openMeteoTCM.js):
     https://ensemble-api.open-meteo.com/v1/ensemble
       ?latitude=…&longitude=…
       &daily=precipitation_sum,cape_mean,cape_max
       &hourly=temperature_2m,relative_humidity_2m,dew_point_2m,precipitation,
               apparent_temperature,weather_code,surface_pressure,pressure_msl,
               cloud_cover_low,cloud_cover_mid,cloud_cover_high,visibility,
               wind_speed_10m,wind_speed_80m,wind_direction_10m,wind_direction_80m,
               wind_gusts_10m,surface_temperature,cape,convective_inhibition,
               freezing_level_height
       &models=ncep_gefs05_ensemble_mean,ecmwf_ifs025_ensemble_mean,
               ecmwf_aifs025_ensemble_mean,ukmo_global_ensemble_mean_20km,
               ukmo_uk_ensemble_mean_2km
       &timezone=Europe%2FLondon&wind_speed_unit=mph
   The tcmGrid backend, Deno API, AI fallback and DB-cache reads have all been
   removed. Open-Meteo is the only path to fresh data.
═══════════════════════════════════════════════════════════════════════════ */
// Single-source fetch: Open-Meteo Ensemble only.
//
// force:true is passed unconditionally because doFetch is itself only called
// from runTCM when no usable local cache exists (cold load) or when the
// admin Refresh button is pressed — in both cases we WANT live data and
// must bypass the FETCH_NOT_DUE gate that exists inside fetchOpenMeteoTCM
// for routine page loads inside an already-fetched run window.
async function doFetch({ region, run, onProgress, fastMode, maxDay = 3 }) {
  const reg = REGIONS[region];
  const key = tcmCacheKey(region);
  onProgress?.(0.05);

  let payload;
  try {
    payload = await fetchOpenMeteoTCM({
      bbox:       reg.bbox,
      gridStep:   reg.gridStep,
      run,
      onProgress: (p) => onProgress?.(0.05 + p * 0.9),
      fastMode,
      force:      true,
      maxDay,
    });
  } catch (awsErr) {
    console.error('[TCM] AWS run unavailable:', awsErr?.message);
    throw new Error(`TCM V3 run unavailable: ${awsErr?.message || 'unknown error'}`);
  }

  if (!payload?.grid?.length) {
    throw new Error('TCM V3 run has no grid data');
  }
  console.info(`[TCM] AWS model run — ${payload.grid.length} pts`);

  payload.region = region;
  payload.run = payload.run || run.toISOString();

  // NOTE: we intentionally do NOT strip non-UK/IE grid points from payload.grid here.
  // The buildContourRiskLayers / buildFineGrid pipeline needs neighbouring grid points
  // from just outside the UK coast so IDW interpolation at coastal cells doesn't
  // collapse to zero (which was causing jagged spike artefacts along shorelines).
  // Offshore bleed is handled downstream by clipRingToUKIreland which clips every
  // contour ring to land BEFORE it reaches the renderer.

  // NOTE: bias calibration has been removed — it was applying a single regional
  // score_offset uniformly across all grid points, which caused the map to show
  // inflated or deflated scores independent of the actual model data, creating
  // the "bias to a region" effect that was reported. Scores now come directly
  // from the Open-Meteo engine with no post-processing adjustment.

  // Save both to the "active" key AND a per-run key so switching run shows that run.
  // IMPORTANT: _rawById (retained raw JSON for free "Continue") can be tens of MB
  // for a full-grid Day-1 run — far over the localStorage quota. We keep it ONLY
  // on the in-memory payload (so Continue works within the session with no
  // re-fetch) and strip it from the localStorage copy. A reload therefore loses
  // the raw and Continue falls back to a re-fetch (handled), but the common
  // Run→Continue→Continue flow in one session stays network-free.
  const runKey = tcmRunCacheKey(region, run);
  const { _rawById, _realGrid, ...persistable } = payload;
  const persistStr = JSON.stringify(persistable);
  try {localStorage.setItem(key, persistStr);}
  catch {pruneOldRuns();try {localStorage.setItem(key, persistStr);} catch {}}
  try {localStorage.setItem(runKey, persistStr);} catch {}

  onProgress?.(1);
  return payload;   // in-memory payload still carries _rawById
}

function loadCachedTCMForRun(region, run) {
  try {
    const c = localStorage.getItem(tcmRunCacheKey(region, run));
    return c ? JSON.parse(c) : null;
  } catch {return null;}
}

// Validate that cached data actually covers the full region bbox
// (reject caches from the Deno API that only returned a single lat row).
//
// LOOSENED so the page renders rather than blanking when the backend
// returns a slightly sparser-than-expected grid. The previous 25-pt /
// 70%-span gate caused the entire fallback chain to fire — and then,
// if Open-Meteo was throttled or returned a partial response, the
// Outlook tab simply never populated. 15 pts and 50% span is enough
// to form meaningful clusters, and anything smaller still falls
// through to the OM / AI fallback as before.
function isValidCache(cached, region) {
  const grid = cached?.grid;
  if (!grid?.length || grid.length < 10) return false;
  const bbox = REGIONS[region]?.bbox;
  if (!bbox) return true;
  // Loop, not Math.max(...spread): spreading a resolution-scaled array overflows
  // the call stack on large grids ("Maximum call stack size exceeded").
  let latMin = Infinity, latMax = -Infinity, lonMin = Infinity, lonMax = -Infinity;
  for (const p of grid) {
    if (p.lat < latMin) latMin = p.lat;
    if (p.lat > latMax) latMax = p.lat;
    if (p.lon < lonMin) lonMin = p.lon;
    if (p.lon > lonMax) lonMax = p.lon;
  }
  const latSpan = latMax - latMin;
  const lonSpan = lonMax - lonMin;
  const expectedLatSpan = bbox.latMax - bbox.latMin;
  const expectedLonSpan = bbox.lonMax - bbox.lonMin;
  return latSpan >= expectedLatSpan * 0.35 && lonSpan >= expectedLonSpan * 0.35;
}

async function runTCM({ region, run, onProgress, force = false, maxDay = 3 }) {
  // 1. Prefer a cache entry for THIS exact run so switching runs always shows
  //    that run's data instantly. Local caches are themselves snapshots of
  //    previous Open-Meteo responses, so they do not violate the
  //    "Open-Meteo is the only data source" rule — they just avoid re-hitting
  //    the API for the same run.
  const exactRunCached = loadCachedTCMForRun(region, run) || loadRunFromCache(region, run);
  if (exactRunCached && !force && isValidCache(exactRunCached, region)) {
    onProgress?.(1);
    return exactRunCached;
  }

  // 2. Fall back to the most recently SAVED snapshot for the region — this
  //    is the "latest run" the user expects to see on a cold page load.
  const latest = !force ? loadLatestRunFromCache(region) : null;

  // 3. Admin force-refresh — pull a fresh Open-Meteo payload immediately and
  //    archive it (best-effort) so it can be inspected later. The archive
  //    write is intentionally NOT used as a read path anywhere; Open-Meteo
  //    remains the only source the page ever reads from.
  if (force) {
    onProgress?.(0.05);
    const payload = await doFetch({ region, run, onProgress, fastMode: true, maxDay });
    const made = runOf(payload, run);
    saveRunToCache(region, made, payload);
    try {
      await saveTCMRunToDB(region, made, payload);
      console.info('[TCM] archived admin refresh to RiskGridCache (write-only)');
    } catch (e) {
      console.warn('[TCM] DB archive failed (data still served locally):', e?.message);
    }
    return payload;
  }

  // 4. No exact cache → try the most recent local snapshot before going to
  //    the network. This is just a "show something instantly" optimisation;
  //    the scheduled background fetch effect will refresh from Open-Meteo
  //    the moment a new 00/06/12/18 UTC run window opens.
  if (latest && isValidCache(latest, region)) { onProgress?.(1); return latest; }
  const cached = loadCachedTCM(region);
  if (cached && isValidCache(cached, region)) { onProgress?.(1); return cached; }

  // 5. No usable cache anywhere — fetch live from Open-Meteo. _bgRefreshInFlight
  //    de-duplicates concurrent fetches for the same region (e.g. the page
  //    mounting twice in StrictMode or the scheduled effect firing at the
  //    same instant as a manual reload).
  if (!_bgRefreshInFlight.has(region)) {
    _bgRefreshInFlight.add(region);
    onProgress?.(0.05);
    try {
      const payload = await doFetch({ region, run, onProgress, fastMode: false });
      setLastFetch(region, Date.now());
      saveRunToCache(region, runOf(payload, run), payload);
      return payload;
    } finally {
      _bgRefreshInFlight.delete(region);
    }
  }

  // 6. A fetch is already in flight for this region — wait briefly then
  //    return whatever landed in the local cache. If still nothing, throw
  //    so useTCMData's .catch path can surface a clear error to the user
  //    rather than silently returning null (which left the loading
  //    spinner spinning forever).
  await new Promise(r => setTimeout(r, 4000));
  const afterWait = loadCachedTCMForRun(region, run) || loadCachedTCM(region);
  if (afterWait && isValidCache(afterWait, region)) return afterWait;
  throw new Error('Open-Meteo fetch in progress — please try again in a moment.');
}

/* ═══════════════════════════════════════════════════════════════════════════
   SCORE ACCESSORS
═══════════════════════════════════════════════════════════════════════════ */

// Offshore cells need no special damping here: the fetch mask keeps sea points
// so coastal interpolation stays smooth, and clipRingToUKIreland trims every
// contour ring to land before it is rendered. The former land-proximity score
// damper (and its GB/Ireland polygons) was removed as dead code — getRiskScore
// returns the pure model score.

function getRiskScore(pt, riskType, dayIdx) {
  // Return the raw engine score with NO geographic weighting.
  // landProximityFactor was previously applied here and artificially boosted
  // points that were deep inside the GB polygon (Northern England, Wales,
  // Ireland) while silently damping points near the coast (southern England,
  // Kent, Sussex). This created the visible bias toward Ireland / Wales /
  // Northern England even when the actual OM data had equal or higher risk
  // over central and southern England. The pure model signal is now used
  // directly — if Open-Meteo says CAPE=800 over Sussex, Sussex gets the score.
  return pt.perDay?.[dayIdx]?.scores?.[riskType] ?? 0;
}

function getRiskScoreStep(pt, riskType, stepIdx) {
  // perStep is present on locally-computed runs. Cross-device runs loaded from
  // the DB are slimmed (perStep stripped to keep the published payload small),
  // so fall back to the matching per-day scores — each global step maps to its
  // day (8 three-hourly steps per day). This keeps the 3-hourly timeline view
  // populated (at day-level granularity) on other devices instead of blank.
  let scores = pt.perStep?.[stepIdx]?.scores;
  if (!scores) {
    const dayIdx = Math.floor(stepIdx / 8);
    scores = pt.perDay?.[dayIdx]?.scores;
  }
  if (!scores) return 0;
  let raw;
  if (riskType === 'hail')      raw = scores.sub?.hail    ?? scores.hail    ?? 0;
  else if (riskType === 'tornado') raw = scores.sub?.tornado ?? scores.tornado ?? 0;
  else if (riskType === 'lightning') raw = scores.lightning ?? 0;
  else raw = scores[riskType] ?? 0;
  // No geographic factor — pure model data
  return raw;
}

/* ═══════════════════════════════════════════════════════════════════════════
   GEOMETRY ENGINE
═══════════════════════════════════════════════════════════════════════════ */


const LEVEL_PAD_SCALE = {
  'Very Low': 3.2,
  'Low': 2.8,
  'Marginal': 2.2,
  'Slight': 1.8,
  'Moderate': 1.4,
  'High': 1.0,
  'Severe': 0.7
};

function clusterToPath(cluster, projector, gridStep = 0.3, level = 'Very Low') {
  if (cluster.length < 4) return '';
  const pad = LEVEL_PAD_SCALE[level] ?? 2.0;
  return smoothBlobPath(cluster, projector, gridStep, pad);
}


// Detect the actual grid step from the data by finding the most common
// (modal) lat/lon difference. Using the minimum was unreliable — floating
// point noise could return a tiny value (e.g. 0.01°) even for a 1° grid,
// causing searchR to be far too small and no clusters to form.
// Known grid step values used by Open-Meteo and ECMWF ensemble products.
// Used to snap the detected step to the nearest exact value so that
// FINE_RES / gridStep is always an integer ratio (e.g. 0.25/1.25 = 5),
// ensuring source-grid points land exactly on fine-grid cells and the
// IDW exact-hit path fires correctly.
const KNOWN_GRID_STEPS = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 2.5, 3.0];
function snapGridStep(v) {
  let best = v, bestDiff = Infinity;
  for (const s of KNOWN_GRID_STEPS) {
    const d = Math.abs(v - s);
    if (d < bestDiff) { bestDiff = d; best = s; }
  }
  return bestDiff <= 0.15 ? best : v;
}

// ── Strike colour options — identical to TCM page ────────────────────────────
const LIVE_STRIKE_COLOUR_OPTIONS = [
  { id: 'age',    label: 'Age',    preview: `linear-gradient(90deg,${SHADES.join(',')})` },
  { id: 'yellow', label: 'Yellow', hex: '#facc15' },
  { id: 'white',  label: 'White',  hex: '#ffffff' },
  { id: 'cyan',   label: 'Cyan',   hex: '#22d3ee' },
  { id: 'lime',   label: 'Lime',   hex: '#84cc16' },
  { id: 'pink',   label: 'Pink',   hex: '#f472b6' },
  { id: 'orange', label: 'Orange', hex: '#f97316' },
  { id: 'red',    label: 'Red',    hex: '#ef4444' },
  { id: 'purple', label: 'Purple', hex: '#a78bfa' },
];

function detectGridStep(grid, fallback) {
  if (!grid?.length || grid.length < 2) return fallback;
  const sample = grid.slice(0, Math.min(grid.length, 200));
  const counts = {};
  for (let i = 0; i < sample.length; i++) {
    for (let j = i + 1; j < sample.length; j++) {
      const dLat = Math.abs(sample[i].lat - sample[j].lat);
      const dLon = Math.abs(sample[i].lon - sample[j].lon);
      // Use 2dp buckets to avoid 1.25 → 1.3 rounding error with 1dp
      if (dLat >= 0.05 && dLat <= 3.0) {
        const bucket = Math.round(dLat * 100) / 100;
        counts[bucket] = (counts[bucket] || 0) + 1;
      }
      if (dLat < 0.05 && dLon >= 0.05 && dLon <= 3.0) {
        const bucket = Math.round(dLon * 100) / 100;
        counts[bucket] = (counts[bucket] || 0) + 2;
      }
    }
  }
  const entries = Object.entries(counts);
  if (!entries.length) return fallback;
  const modal = entries.sort((a, b) => b[1] - a[1])[0][0];
  const step = parseFloat(modal);
  if (!Number.isFinite(step)) return fallback;
  const clamped = Math.max(0.1, Math.min(3.0, step));
  return snapGridStep(clamped);
}

// ── Risk levels shown as filled contour bands (Severe is a hatch overlay) ──
// Still referenced by the map legend; the point-gathering and threshold helpers
// that used to live here now belong to lib/tcmOutlookLayers.js, which the local
// builder wrappers below delegate to.
const CONTOUR_LEVELS = ['Very Low', 'Low', 'Marginal', 'Slight', 'Moderate', 'High'];

// ── Outlook layer builders — thin wrappers over the canonical builders in
// lib/tcmOutlookLayers.js. They keep the page's positional (grid, riskType,
// dayIdx, gridStep, region) call signature so no call site changes.
// Heavy blur (4 passes) + Chaikin smoothing (4 passes) + 0.30 deg² minimum
// area produces big, smooth, continuous nested rings rather than fragmented
// leaf-shaped slivers. Matches the SOTUK/SPC reference look.
function buildOutlookLayers(grid, riskType, dayIdx, gridStep, region = 'uk') {
  return _outlookLayers({ grid, riskType, dayIdx, bbox: REGIONS[region]?.bbox, gridStep, getRiskScore });
}



function buildOutlookLayersForStep(grid, riskType, stepIdx, gridStep, region = 'uk') {
  return _stepLayers({ grid, riskType, stepIdx, bbox: REGIONS[region]?.bbox, gridStep, getRiskScore: getRiskScoreStep });
}

import DrawnAreaLocationsModal from '@/components/tcm/DrawnAreaLocationsModal';


/* ═══════════════════════════════════════════════════════════════════════════
   THEME
═══════════════════════════════════════════════════════════════════════════ */
// THEME_TOKENS, TCMThemeContext and useTCMTheme are re-exported from the shared
// TCMThemeContext.jsx so that child components (DiurnalTimingSection etc.) that
// import from that file receive the same context instance as this provider.
import {
  TCMThemeContext,
  useTCMTheme,
  THEME_TOKENS,
} from '@/components/tcm/TCMThemeContext';
/* light or dark is the page's own switch (stormFrame.jsx) */
function TCMThemeProvider({ children }) {
  const { dark, setDark } = useStormPage();
  const value = useMemo(() => ({ lightMode: !dark, toggle: () => setDark((d) => !d), t: dark ? THEME_TOKENS.dark : THEME_TOKENS.light }), [dark, setDark]);
  return <TCMThemeContext.Provider value={value}>{children}</TCMThemeContext.Provider>;
}

const INLINE_LOGO = 'https://media.base44.com/images/public/69945c97e07811f2b5427aa6/c5edb1383_IMG_73723.png';
const TCMLogoContext = createContext({ logoUrl: INLINE_LOGO, refresh: () => {} });
const useLogo = () => useContext(TCMLogoContext);
function TCMLogoProvider({ children }) {
  const [logoUrl, setLogoUrl] = useState(() => {try {return localStorage.getItem('tcm_logo_local_dataurl') || INLINE_LOGO;} catch {return INLINE_LOGO;}});
  const refresh = useCallback(() => {try {setLogoUrl(localStorage.getItem('tcm_logo_local_dataurl') || INLINE_LOGO);} catch {setLogoUrl(INLINE_LOGO);}}, []);
  return <TCMLogoContext.Provider value={useMemo(() => ({ logoUrl, refresh }), [logoUrl, refresh])}>{children}</TCMLogoContext.Provider>;
}


/* ═══════════════════════════════════════════════════════════════════════════
   UI PRIMITIVES
═══════════════════════════════════════════════════════════════════════════ */
const Card = ({ children, style, className = '' }) => {
  const { t } = useTCMTheme();
  return <div className={className} style={{ position:'relative', background: t.cardBg, border: `1px solid ${t.cardBorder}`, borderRadius: 6, overflow:'hidden', ...style }}>{children}</div>;
};


const TitleCard = React.memo(function TitleCard({ w, x = 10, y = 10, h = 50, title, sub }) {
  const { t } = useTCMTheme();
  const { logoUrl } = useLogo();
  const logoBox = h - 8;
  return (
    <g data-map-overlay="title-card">
      <rect x={x} y={y} width={w} height={h} fill={t.titleCardBg} stroke={t.titleCardBorder} strokeWidth={0.5} rx={8} />
      <text x={x + 12} y={y + 22} fontFamily="DM Sans,sans-serif" fontSize={13} fontWeight={800} fill={t.titleCardText} style={{ letterSpacing: '-0.01em' }}>{title}</text>
      <text x={x + 12} y={y + 40} fontFamily="DM Mono,monospace" fontSize={10} fill={t.titleCardSub}>{sub}</text>
      {logoUrl && <image href={logoUrl} x={x + w - logoBox - 6} y={y + 4} width={logoBox} height={logoBox} preserveAspectRatio="xMidYMid meet" />}
    </g>);

});

/* the key on these maps: each level's colour, its name and the scores it stands for (a level that is on the map stands out) */
const LEGEND_BANDS = CONTOUR_LEVELS.map((lvl, i) => {
  const from = (l) => RISK_META.find((r) => r.level === l)?.min ?? 100, next = CONTOUR_LEVELS[i + 1];
  return { level: lvl, span: `${from(lvl)}–${next ? from(next) - 1 : 100}` };
});
function OutlookLegend({ riskType, activeLevels, showSevere, scores = true }) {
  const { t } = useTCMTheme(), here = new Set(activeLevels ?? []);
  const row = (key, css, name, span, on) => (
    <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 8, height: 20, opacity: on ? 1 : 0.5 }}>
      <i style={{ width: 18, height: 11, borderRadius: 2, background: css }} /><b style={{ flex: 1, fontWeight: 650 }}>{name}</b>{scores && <span style={{ color: t.titleCardSub }}>{span}</span>}
    </div>
  );
  return (
    <div data-map-overlay="legend" style={{ position: 'absolute', right: 12, bottom: 12, zIndex: 500, width: 158, padding: '8px 11px', borderRadius: 4, background: t.titleCardBg, border: `1px solid ${t.titleCardBorder}`, color: t.titleCardText, fontSize: 12, lineHeight: 1.3, fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' }}>
      {scores && <div style={{ marginBottom: 4, color: t.titleCardSub }}>Score out of 100</div>}
      {LEGEND_BANDS.map(({ level, span }) => row(level, getPalette(riskType, level).border, riskName(level), span, here.has(level)))}
      {showSevere && row('svr', 'repeating-linear-gradient(45deg, #000 0 2px, #e2e8f0 2px 5px)', 'Severe', 'hatched', true)}
    </div>
  );
}


/* ═══════════════════════════════════════════════════════════════════════════
   THE OUTLOOKS DRAWN BY HAND
   The risk itself is the page's own map (components/tcm/v3View.jsx).
═══════════════════════════════════════════════════════════════════════════ */
function DrawnMap({ region, onInspect, pin = null, strikes = null, strikeColour = null, strikeEdge, outlooks }) {
  const { lightMode } = useTCMTheme(), shapes = outlooks.flatMap((o) => o?.shapes || []).filter((x) => x.latLngs?.length);
  return (
    <div style={{ position: 'relative' }}>
      <TCMLeafletBase bbox={REGIONS[region]?.bbox} height={Math.max(420, Math.min(720, window.innerHeight * 0.66))} lightMode={lightMode} onInspect={({ lat, lon }) => onInspect({ lat, lon })} pin={pin} enableSearch enableLocate enableFullscreen>
        {({ projector }) => projector && (
          <svg width={projector.size.x} height={projector.size.y} viewBox={`0 0 ${projector.size.x} ${projector.size.y}`} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 400 }}>
            <defs><pattern id="severe-hatch" patternUnits="userSpaceOnUse" width="10" height="10" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="10" stroke="rgba(0,0,0,0.75)" strokeWidth="3.5" /></pattern></defs>
            {shapes.map((x, i) => {
              const severe = x.riskLevel === 'Severe';
              return <path key={i} d={smoothSvgPath(x.latLngs.map(([lat, lon]) => projector.project(lat, lon)).map(([a, b]) => ({ x: a, y: b })))} fill={severe ? 'url(#severe-hatch)' : x.color || 'rgba(245,158,11,0.35)'} stroke={severe ? 'rgba(0,0,0,0.85)' : x.border || '#f59e0b'} strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" opacity={0.86} />;
            })}
            <StrikeMarks projector={projector} S={strikes} colour={strikeColour} edge={strikeEdge} />
          </svg>
        )}
      </TCMLeafletBase>
      <OutlookLegend riskType="thunderstorm" scores={false} activeLevels={shapes.map((x) => x.riskLevel)} showSevere={shapes.some((x) => x.riskLevel === 'Severe')} />
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   TEMPERATURE MAP — daily max/min 2 m temperature (from the same TCM run)
═══════════════════════════════════════════════════════════════════════════ */
// Daily max/min temperature at a grid point (°C). Populated by openMeteoTCM
// during the normal run — no extra API request.
function getTemp(point, dayIdx, mode) {
  const t = point?.perDay?.[dayIdx]?.temp;
  if (!t) return null;
  const v = mode === 'min' ? t.min : t.max;
  return (v == null || !Number.isFinite(v)) ? null : v;
}
// Cold→hot colour ramp (°C). Stops span -10…50 °C — blue (cold) → green/yellow →
// red (hot) → magenta/pink (extreme, well above UK norms but kept for headroom).
const TEMP_STOPS = [
  { t: -10, c: '#312e81' }, { t: -5, c: '#1d4ed8' }, { t: 0, c: '#2563eb' },
  { t: 5,  c: '#0ea5e9' },  { t: 10, c: '#14b8a6' }, { t: 15, c: '#22c55e' },
  { t: 20, c: '#eab308' },  { t: 25, c: '#f97316' }, { t: 30, c: '#ef4444' },
  { t: 35, c: '#b91c1c' },  { t: 40, c: '#9f1239' }, { t: 45, c: '#be185d' }, { t: 50, c: '#ec4899' },
];
const TEMP_LO = -10, TEMP_HI = 50;

// 5-pointed star path (for the hottest / coldest marker).
function starPath(cx, cy, R, r, points = 5) {
  let d = '';
  for (let i = 0; i < points * 2; i++) {
    const rad = i % 2 === 0 ? R : r;
    const a = (Math.PI / points) * i - Math.PI / 2;
    d += (i === 0 ? 'M' : 'L') + (cx + rad * Math.cos(a)).toFixed(1) + ' ' + (cy + rad * Math.sin(a)).toFixed(1);
  }
  return d + 'Z';
}
function _hexRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
// Numeric [r,g,b] version of the ramp — for per-pixel canvas rasterisation.
const _STOP_RGB = TEMP_STOPS.map(s => ({ t: s.t, rgb: _hexRgb(s.c) }));
function tempColorRGB(v) {
  if (v == null || !Number.isFinite(v)) return null;
  if (v <= _STOP_RGB[0].t) return _STOP_RGB[0].rgb;
  const last = _STOP_RGB[_STOP_RGB.length - 1];
  if (v >= last.t) return last.rgb;
  for (let i = 0; i < _STOP_RGB.length - 1; i++) {
    const a = _STOP_RGB[i], b = _STOP_RGB[i + 1];
    if (v >= a.t && v <= b.t) {
      const f = (v - a.t) / (b.t - a.t);
      return [Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * f), Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * f), Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * f)];
    }
  }
  return last.rgb;
}

// Major UK & Ireland places labelled on the temperature map.
const UK_CITIES = [
  { name: 'London', lat: 51.51, lon: -0.13 }, { name: 'Birmingham', lat: 52.48, lon: -1.90 },
  { name: 'Manchester', lat: 53.48, lon: -2.24 }, { name: 'Leeds', lat: 53.80, lon: -1.55 },
  { name: 'Glasgow', lat: 55.86, lon: -4.25 }, { name: 'Edinburgh', lat: 55.95, lon: -3.19 },
  { name: 'Liverpool', lat: 53.41, lon: -2.99 }, { name: 'Newcastle', lat: 54.98, lon: -1.61 },
  { name: 'Sheffield', lat: 53.38, lon: -1.47 }, { name: 'Bristol', lat: 51.45, lon: -2.59 },
  { name: 'Cardiff', lat: 51.48, lon: -3.18 }, { name: 'Belfast', lat: 54.60, lon: -5.93 },
  { name: 'Dublin', lat: 53.35, lon: -6.26 }, { name: 'Aberdeen', lat: 57.15, lon: -2.09 },
  { name: 'Inverness', lat: 57.48, lon: -4.22 }, { name: 'Norwich', lat: 52.63, lon: 1.30 },
  { name: 'Plymouth', lat: 50.38, lon: -4.14 }, { name: 'Nottingham', lat: 52.95, lon: -1.15 },
  { name: 'Southampton', lat: 50.90, lon: -1.40 }, { name: 'Hull', lat: 53.74, lon: -0.34 },
  { name: 'Cork', lat: 51.90, lon: -8.47 }, { name: 'Galway', lat: 53.27, lon: -9.05 },
];

function TempLegend({ mode }) {
  const { t } = useTCMTheme(), at = (x) => `${(((x - TEMP_LO) / (TEMP_HI - TEMP_LO)) * 100).toFixed(0)}%`;
  return (
    <div data-map-overlay="temp-legend" style={{ position: 'absolute', right: 12, bottom: 12, zIndex: 500, width: 200, padding: '8px 11px', borderRadius: 4, background: t.titleCardBg, border: `1px solid ${t.titleCardBorder}`, color: t.titleCardText, fontSize: 12, lineHeight: 1.3, fontVariantNumeric: 'tabular-nums', pointerEvents: 'none' }}>
      <div style={{ marginBottom: 5, color: t.titleCardSub }}>{mode === 'min' ? 'Lowest temperature, °C' : 'Highest temperature, °C'}</div>
      <div style={{ height: 9, borderRadius: 2, background: `linear-gradient(90deg, ${TEMP_STOPS.map((s) => `${s.c} ${at(s.t)}`).join(', ')})` }} />
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 3 }}>{[-10, 5, 20, 35, 50].map((x) => <span key={x}>{x}</span>)}</div>
    </div>
  );
}

const TemperatureMap = React.memo(function TemperatureMap({ data, region, dayIdx, tempMode = 'max', onClickPoint, onInspect, pin = null, enableSearch = false, enableLocate = false, enableFullscreen = false, showLocations = true, showGrid = false, showExtreme = false }) {
  const { lightMode } = useTCMTheme();
  const bbox = REGIONS[region]?.bbox;
  const grid = data?.grid ?? [];
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;
  const mapHeight = isMobile ? Math.min(320, window.innerHeight * 0.55) : Math.max(420, Math.min(720, window.innerHeight * 0.66));

  // Interpolation source points — the Met Office (UKMO) temperature is baked onto
  // every TCM grid cell at run time (assignMetOfficeTemps in openMeteoTCM.js), so
  // we read it straight off the grid. No per-visitor fetch.
  const pts = useMemo(() => {
    const out = [];
    if (grid.length && bbox) for (const p of grid) {
      if (p.lat < bbox.latMin - 0.7 || p.lat > bbox.latMax + 0.7) continue;
      if (p.lon < bbox.lonMin - 0.7 || p.lon > bbox.lonMax + 0.7) continue;
      const t = getTemp(p, dayIdx, tempMode);
      if (t != null) out.push({ lat: p.lat, lon: p.lon, t });
    }
    return out;
  }, [grid, dayIdx, tempMode, bbox]);

  // Crisp, wxcharts-style raster — ZERO blur. Two passes:
  //  (1) inverse-distance interpolation at LOW resolution, temperature ENCODED as
  //      a grey value (cheap — the field itself is smooth);
  //  (2) that field is bilinearly upscaled onto a HIGH-resolution canvas and every
  //      pixel is snapped to a discrete colour BAND, so the boundaries between
  //      bands are sharp curves (a filled-contour chart) instead of a soft blur.
  // Finally it is clipped to the real coastline with a thin coast drawn on top.
  // Recomputed only when the data changes — not on pan/zoom.
  const raster = useMemo(() => {
    if (typeof document === 'undefined' || !bbox || pts.length < 3) return null;
    const rad = Math.PI / 180;
    const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + lat * rad / 2));
    const yTop = mercY(bbox.latMax), yBot = mercY(bbox.latMin);
    const lonMin = bbox.lonMin, lonSpan = bbox.lonMax - bbox.lonMin;
    const aspect = (yTop - yBot) / (lonSpan * rad);
    const T0 = -20, SPAN = 70; // encode temperature (-20…50 °C) → 0–255 grey
    // ── Pass 1: low-res interpolation, temperature encoded as grey ────────────
    const loW = 200, loH = Math.max(120, Math.min(520, Math.round(loW * aspect)));
    const src = pts.length > 360 ? pts.filter((_, i) => i % Math.ceil(pts.length / 360) === 0) : pts;
    const N = src.length;
    const PLat = new Float64Array(N), PLon = new Float64Array(N), PT = new Float64Array(N);
    for (let i = 0; i < N; i++) { PLat[i] = src[i].lat; PLon[i] = src[i].lon; PT[i] = src[i].t; }
    const lonK = Math.cos(((bbox.latMin + bbox.latMax) / 2) * rad);
    const smooth2 = 0.06;
    let loC; try { loC = document.createElement('canvas'); } catch { return null; }
    loC.width = loW; loC.height = loH;
    const loCtx = loC.getContext('2d'); if (!loCtx) return null;
    const loImg = loCtx.createImageData(loW, loH), lod = loImg.data;
    for (let py = 0; py < loH; py++) {
      const mY = yTop - ((py + 0.5) / loH) * (yTop - yBot);
      const lat = (2 * Math.atan(Math.exp(mY)) - Math.PI / 2) / rad;
      for (let px = 0; px < loW; px++) {
        const lon = lonMin + ((px + 0.5) / loW) * lonSpan;
        let sw = 0, sv = 0;
        for (let i = 0; i < N; i++) {
          const dlat = PLat[i] - lat, dlon = (PLon[i] - lon) * lonK;
          const w = 1 / (dlat * dlat + dlon * dlon + smooth2);
          sw += w; sv += w * PT[i];
        }
        const enc = Math.max(0, Math.min(255, Math.round((((sv / sw) - T0) / SPAN) * 255)));
        const k = (py * loW + px) * 4; lod[k] = lod[k + 1] = lod[k + 2] = enc; lod[k + 3] = 255;
      }
    }
    loCtx.putImageData(loImg, 0, 0);
    // ── Pass 2: high-res — smooth-upscale the encoded field, then BAND it ─────
    const hiW = 660, hiH = Math.max(200, Math.round(hiW * aspect));
    let hiC; try { hiC = document.createElement('canvas'); } catch { return null; }
    hiC.width = hiW; hiC.height = hiH;
    const hiCtx = hiC.getContext('2d'); if (!hiCtx) return null;
    hiCtx.imageSmoothingEnabled = true; hiCtx.imageSmoothingQuality = 'high';
    hiCtx.drawImage(loC, 0, 0, loW, loH, 0, 0, hiW, hiH);
    const BAND = 1.5; // °C per colour band → crisp filled-contour steps
    const LUT = new Uint8Array(256 * 3);
    for (let b = 0; b < 256; b++) {
      const rgb = tempColorRGB(Math.round((T0 + (b / 255) * SPAN) / BAND) * BAND) || [0, 0, 0];
      LUT[b * 3] = rgb[0]; LUT[b * 3 + 1] = rgb[1]; LUT[b * 3 + 2] = rgb[2];
    }
    const hiImg = hiCtx.getImageData(0, 0, hiW, hiH), hid = hiImg.data;
    for (let k = 0; k < hid.length; k += 4) {
      const b3 = hid[k] * 3; hid[k] = LUT[b3]; hid[k + 1] = LUT[b3 + 1]; hid[k + 2] = LUT[b3 + 2]; hid[k + 3] = 255;
    }
    hiCtx.putImageData(hiImg, 0, 0);
    // ── Clip to the real coastline + thin coast, at high resolution ───────────
    const projC = (lat, lon) => [((lon - lonMin) / lonSpan) * hiW, ((yTop - mercY(lat)) / (yTop - yBot)) * hiH];
    const land = new Path2D();
    const addRing = (ring) => { for (let i = 0; i < ring.length; i++) { const [lo, la] = ring[i]; const [x, y] = projC(la, lo); if (i === 0) land.moveTo(x, y); else land.lineTo(x, y); } land.closePath(); };
    for (const f of (UK_IRELAND_COUNTIES?.features || [])) {
      const g = f.geometry; if (!g) continue;
      if (g.type === 'Polygon') for (const ring of g.coordinates) addRing(ring);
      else if (g.type === 'MultiPolygon') for (const poly of g.coordinates) for (const ring of poly) addRing(ring);
    }
    hiCtx.globalCompositeOperation = 'destination-in';
    hiCtx.fill(land, 'nonzero');
    hiCtx.globalCompositeOperation = 'source-over';
    hiCtx.lineJoin = 'round'; hiCtx.lineWidth = 0.8; hiCtx.strokeStyle = 'rgba(255,255,255,0.6)';
    hiCtx.stroke(land);
    try { return { url: hiC.toDataURL('image/png') }; } catch { return null; }
  }, [pts, bbox]);

  // Hottest (max mode) / coldest (min mode) source point over land — star marker.
  const extreme = useMemo(() => {
    let best = null;
    for (const p of pts) {
      if (!inRegionBox(p.lat, p.lon, bbox)) continue;
      if (!best || (tempMode === 'min' ? p.t < best.t : p.t > best.t)) best = p;
    }
    return best;
  }, [pts, tempMode, bbox]);

  const handleInspect = useCallback((info) => {
    const { lat, lon } = info;
    let n = null, bd = Infinity;
    for (const p of grid) { const d = (p.lat - lat) ** 2 + (p.lon - lon) ** 2; if (d < bd) { bd = d; n = p; } }
    const target = n ? { lat: n.lat, lon: n.lon } : { lat, lon };
    if (onInspect) onInspect(target); else onClickPoint?.([target.lat, target.lon]);
  }, [grid, onInspect, onClickPoint]);

  const hasTemp = pts.length > 0;

  return (
    <div style={{ position: 'relative' }}>
      <TCMLeafletBase bbox={bbox} height={mapHeight} lightMode={lightMode}
        onInspect={handleInspect} pin={pin}
        enableSearch={enableSearch} enableLocate={enableLocate} enableFullscreen={enableFullscreen}>
        {({ projector }) => {
          if (!projector) return null;
          const { x: w, y: h } = projector.size;
          return (
            <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 400 }}>
              {raster && (() => {
                // Place the geographic raster by projecting the bbox corners. Both
                // the raster and Leaflet are Web-Mercator, so a straight stretch
                // between the projected corners keeps it perfectly aligned.
                const [x0, y0] = projector.project(bbox.latMax, bbox.lonMin);
                const [x1, y1] = projector.project(bbox.latMin, bbox.lonMax);
                const ix = Math.min(x0, x1), iy = Math.min(y0, y1);
                const iw = Math.abs(x1 - x0), ih = Math.abs(y1 - y0);
                return <image href={raster.url} x={ix} y={iy} width={iw} height={ih} preserveAspectRatio="none" opacity={1} style={{ imageRendering: 'auto' }} />;
              })()}
              {hasTemp && (() => {
                /* the figures and the towns, each only where it lies over none already there: the warmest or coldest place first, then the
                   towns (the biggest first), then the numbers all over */
                const put = [], room = (x0, y0, x1, y1) => { if (x1 < 0 || y1 < 0 || x0 > w || y0 > h || put.some((b) => x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1])) return false; put.push([x0, y0, x1, y1]); return true; };
                const near = (c) => pts.reduce((b, p) => { const d = (p.lat - c.lat) ** 2 + (p.lon - c.lon) ** 2; return d < b[1] ? [p, d] : b; }, [null, Infinity])[0];
                const ink = { fill: '#fff', stroke: 'rgba(8,14,28,0.82)', strokeWidth: 2.6, paintOrder: 'stroke', strokeLinejoin: 'round' }, out = [];
                if (showExtreme && extreme) {
                  const [x, y] = projector.project(extreme.lat, extreme.lon);
                  room(x - 26, y - 30, x + 26, y + 13);
                  out.push(<g key="top"><path d={starPath(x, y, 11, 5)} fill={tempMode === 'min' ? '#38bdf8' : '#f43f5e'} stroke="#fff" strokeWidth={1.8} strokeLinejoin="round" /><text {...ink} x={x} y={y - 16} textAnchor="middle" fontSize={14} fontWeight={750}>{Math.round(extreme.t)} °C</text></g>);
                }
                if (showLocations) for (const c of UK_CITIES) {
                  const [x, y] = projector.project(c.lat, c.lon);
                  if (!room(x - 4, y - 12, x + 8 + Math.max(24, c.name.length * 5.7), y + 13)) continue;
                  out.push(<g key={c.name}><circle cx={x} cy={y} r={3} fill="#fff" stroke="rgba(8,14,28,0.7)" strokeWidth={1.2} /><text {...ink} x={x + 6} y={y - 1} fontSize={13} fontWeight={750}>{Math.round(near(c).t)}°</text><text {...ink} x={x + 6} y={y + 11} fontSize={10.5} fontWeight={600}>{c.name}</text></g>);
                }
                if (showGrid) pts.forEach((p, k) => {
                  const [x, y] = projector.project(p.lat, p.lon);
                  if (room(x - 9, y - 7, x + 9, y + 7)) out.push(<text key={k} {...ink} x={x} y={y + 4} textAnchor="middle" fontSize={11} fontWeight={650}>{Math.round(p.t)}</text>);
                });
                return out;
              })()}
              {!hasTemp && <text x={w / 2} y={h / 2} textAnchor="middle" fontSize={13} fontWeight={600} fill={lightMode ? 'rgba(0,0,0,0.30)' : 'rgba(255,255,255,0.30)'} fontFamily="DM Sans">Temperature data appears after the next model run</text>}
            </svg>
          );
        }}
      </TCMLeafletBase>
      <TempLegend mode={tempMode} />
    </div>
  );
});

/* ═══════════════════════════════════════════════════════════════════════════
   HOCO — Handry Outlook (HOCO V2.0) probabilistic LIGHTNING outlook, folded into
   the TCM model and calibrated to the UK risk scale.
   • Free Firebase API (public key). England + Scotland runs are combined for UK
     coverage; other regions (Germany/Poland/Baltics) are ignored.
   • The three HOCO day-ranges Day0-1 / Day1-2 / Day2-3 map 1:1 onto the TCM's
     Day 1 / 2 / 3, so it is available for every day of the 3-day outlook.
   • HOCO's lightning probability (%) is calibrated onto the TCM's 8-level scale
     (hocoRiskToLevel) so it renders in the model's own colours + legend.
   Docs: https://handry-outlook.github.io/HOCO-V2.0/api_usage.html
═══════════════════════════════════════════════════════════════════════════ */
const HOCO_KEY = 'AIzaSyA8IYTApDl8vhZENPJXIw48rR_SUhfFPVQ';
const HOCO_QUERY_URL = `https://firestore.googleapis.com/v1/projects/hoco-3b23e/databases/(default)/documents:runQuery?key=${HOCO_KEY}`;
const HOCO_DAY_RANGE = ['Day0-1', 'Day1-2', 'Day2-3']; // TCM dayIdx → HOCO forecast range
const HOCO_UK_REGIONS = ['England', 'Scotland'];

// Calibrate HOCO's lightning probability (%) to the TCM's UK risk scale. UK
// convection runs weaker than the near-continent, so a given probability sits a
// notch lower here than a central-European reading of the same number would.
function hocoRiskToLevel(risk) {
  const r = Number(risk) || 0;
  if (r >= 70) return 'Severe';
  if (r >= 50) return 'High';
  if (r >= 40) return 'Moderate';
  if (r >= 30) return 'Slight';
  if (r >= 20) return 'Marginal';
  if (r >= 10) return 'Low';
  if (r >= 5)  return 'Very Low';
  return 'No Risk';
}

// Latest completed automated runs. Cached briefly — the GeoJSON URLs are signed
// and time-limited, so we refresh well within their validity window.
let _hocoRunsCache = { at: 0, runs: null };
async function hocoFetchRuns() {
  if (_hocoRunsCache.runs && Date.now() - _hocoRunsCache.at < 8 * 60_000) return _hocoRunsCache.runs;
  const body = { structuredQuery: {
    from: [{ collectionId: 'hoco_requests' }],
    where: { compositeFilter: { op: 'AND', filters: [
      { fieldFilter: { field: { fieldPath: 'public' }, op: 'EQUAL', value: { booleanValue: true } } },
      { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'completed' } } },
      { fieldFilter: { field: { fieldPath: 'type' }, op: 'EQUAL', value: { stringValue: 'automated' } } },
    ] } },
    orderBy: [{ field: { fieldPath: 'completedAt' }, direction: 'DESCENDING' }],
    limit: 80,
  } };
  const res = await fetch(HOCO_QUERY_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`HOCO query ${res.status}`);
  const arr = await res.json();
  const runs = (Array.isArray(arr) ? arr : []).map(x => x.document).filter(Boolean).map(doc => {
    const f = doc.fields || {};
    const id = f.id?.stringValue || '';
    const m = id.match(/-(England|Scotland|Germany|Poland|Baltics)-(Day\d-\d)$/);
    return { region: f.region?.stringValue, dayRange: m ? m[2] : null, url: f.geojsonUrl?.stringValue, completedAt: f.completedAt?.timestampValue, weather: f.weather?.stringValue };
  }).filter(r => r.url && r.dayRange);
  _hocoRunsCache = { at: Date.now(), runs };
  return runs;
}

// Parsed outlook polygons for one TCM day (England + Scotland combined), each
// mapped onto a TCM level. Cached per day-range.
const _hocoDayCache = new Map();
async function hocoFetchDay(dayIdx) {
  const dayRange = HOCO_DAY_RANGE[Math.max(0, Math.min(2, dayIdx))] || 'Day0-1';
  const hit = _hocoDayCache.get(dayRange);
  if (hit && Date.now() - hit.at < 8 * 60_000) return hit.out;
  const runs = await hocoFetchRuns();
  const chosen = HOCO_UK_REGIONS.map(reg => runs.find(r => r.region === reg && r.dayRange === dayRange)).filter(Boolean);
  const layers = [];
  let meta = null;
  for (const run of chosen) {
    try {
      const gj = await fetch(run.url).then(r => (r.ok ? r.json() : null));
      if (!gj) continue;
      if (!meta) meta = { weather: run.weather, completedAt: run.completedAt, dayRange };
      for (const feat of (gj.features || [])) {
        if (feat?.properties?.feature_type !== 'polygon') continue;
        const level = hocoRiskToLevel(feat.properties.risk);
        if (level === 'No Risk') continue;
        const geom = feat.geometry;
        const polys = geom?.type === 'Polygon' ? [geom.coordinates] : geom?.type === 'MultiPolygon' ? geom.coordinates : [];
        for (const poly of polys) {
          const ring = poly?.[0];
          if (Array.isArray(ring) && ring.length >= 3) layers.push({ level, risk: Number(feat.properties.risk) || 0, ring });
        }
      }
    } catch { /* skip a failed region, keep the other */ }
  }
  layers.sort((a, b) => a.risk - b.risk); // paint low → high so stronger bands land on top
  const out = { layers, meta };
  _hocoDayCache.set(dayRange, { at: Date.now(), out });
  return out;
}

const HOCOMap = React.memo(function HOCOMap({ region, dayIdx, onClickPoint, onInspect, pin = null, enableSearch = false, enableLocate = false, enableFullscreen = false }) {
  const { lightMode } = useTCMTheme();
  const bbox = REGIONS[region]?.bbox;
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;
  const mapHeight = isMobile ? Math.min(320, window.innerHeight * 0.55) : Math.max(420, Math.min(720, window.innerHeight * 0.66));
  const [state, setState] = useState({ loading: true, layers: [], meta: null, err: null });

  useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true, err: null }));
    hocoFetchDay(dayIdx)
      .then(({ layers, meta }) => { if (alive) setState({ loading: false, layers, meta, err: null }); })
      .catch(e => { if (alive) setState({ loading: false, layers: [], meta: null, err: e?.message || 'HOCO unavailable' }); });
    return () => { alive = false; };
  }, [dayIdx]);

  const activeLevels = useMemo(() => { const s = new Set(); for (const l of state.layers) s.add(l.level); return s; }, [state.layers]);

  const handleInspect = useCallback((info) => {
    if (onInspect) onInspect({ lat: info.lat, lon: info.lon });
    else onClickPoint?.([info.lat, info.lon]);
  }, [onInspect, onClickPoint]);

  const made = state.meta?.completedAt && new Date(state.meta.completedAt).getTime();
  return (
    <>
    <div style={{ position: 'relative' }}>
      <TCMLeafletBase bbox={bbox} height={mapHeight} lightMode={lightMode}
        onInspect={handleInspect} pin={pin}
        enableSearch={enableSearch} enableLocate={enableLocate} enableFullscreen={enableFullscreen}>
        {({ projector }) => {
          if (!projector) return null;
          const { x: w, y: h } = projector.size;
          return (
            <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 400 }}>
              {state.layers.map((L, i) => {
                const pal = getPalette('thunderstorm', L.level);
                let d = '';
                for (let j = 0; j < L.ring.length; j++) {
                  const [lon, lat] = L.ring[j];
                  const [px, py] = projector.project(lat, lon);
                  d += (j === 0 ? 'M' : 'L') + px.toFixed(1) + ' ' + py.toFixed(1);
                }
                d += 'Z';
                return <path key={i} d={d} fill={pal.fill} stroke={pal.border} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" opacity={LEVEL_OPACITY[L.level] ?? 0.7} />;
              })}
              {state.loading && <text x={w / 2} y={h / 2} textAnchor="middle" fontSize={13} fontWeight={700} fill={lightMode ? 'rgba(0,0,0,0.35)' : 'rgba(255,255,255,0.4)'} fontFamily="DM Sans">Loading HOCO outlook…</text>}
              {!state.loading && !state.err && state.layers.length === 0 && <text x={w / 2} y={h / 2} textAnchor="middle" fontSize={13} fontWeight={600} fill={lightMode ? 'rgba(0,0,0,0.30)' : 'rgba(255,255,255,0.32)'} fontFamily="DM Sans">No HOCO lightning risk for this day</text>}
              {state.err && <text x={w / 2} y={h / 2} textAnchor="middle" fontSize={12} fontWeight={600} fill="#f87171" fontFamily="DM Sans">HOCO outlook unavailable</text>}
            </svg>
          );
        }}
      </TCMLeafletBase>
      <OutlookLegend riskType="thunderstorm" scores={false} activeLevels={activeLevels} />
    </div>
    <p className="sf-oldnote">HOCO V2.0 by Handry Outlook: its chance of lightning on this day.{made ? <> <span>{`Made at ${runWhen(made)}, UK time.`}</span></> : null}</p>
    </>
  );
});

/* AnimatedMap moved to components/tcm/AnimatedMap.jsx */
import AnimatedMapImpl from '@/components/tcm/AnimatedMap';
import RadarRasterMap from '@/components/tcm/RadarRasterMap';
const AnimatedMap = React.memo(function AnimatedMap(props) {
  return <AnimatedMapImpl {...props} REGIONS={REGIONS} RISK_TYPES={RISK_TYPES} LEVEL_OPACITY={LEVEL_OPACITY} TOTAL_STEPS={TOTAL_STEPS} STEPS_PER_DAY={STEPS_PER_DAY} buildOutlookLayersForStep={buildOutlookLayersForStep} buildOutlookLayers={buildOutlookLayers} buildFineGrid={buildFineGrid} buildSmoothedField={buildSmoothedField} getRiskScore={getRiskScore} scoreToLevel={scoreToLevel} isInUKIreland={isInUKIreland} detectGridStep={detectGridStep} clusterToPath={clusterToPath} ringToSvgPath={ringToSvgPath} getPalette={getPalette} stepLabel={stepLabel} TitleCard={TitleCard} OutlookLegend={OutlookLegend} useTCMTheme={useTCMTheme} />;
});

/* ═══════════════════════════════════════════════════════════════════════════
   MAIN MAP SECTION — with PDF export
═══════════════════════════════════════════════════════════════════════════ */
// Pin-point forecast card — the 3-day risk profile (all four hazards) at the
// exact map point the user tapped/clicked. Rendered below the map, in flow, so
// it never crowds the on-map controls and reads cleanly on mobile.
/* the place pressed on one of these maps: the same card as on the map above, with the temperatures on the temperature maps */
function PinPlace({ pin, data, temps, onClose, onShow }) {
  const v3 = useMemo(() => (data?.grid?.length ? v3Of(data) : null), [data]), point = v3?.near(pin.lat, pin.lon), t = (d, k) => { const v = point?.perDay?.[d]?.temp?.[k]; return v == null ? '–' : `${Math.round(v)} °C`; };
  if (!v3) return null;
  return (
    <section className="sf-pinned">
      <h3>{pin.name || nearTown(pin)}</h3>
      <p className="sf-row"><span>{placeOf(pin)}</span><button type="button" className="sf-link" onClick={onShow}>Show it on the map above</button><button type="button" className="sf-link" onClick={onClose}>Take it off</button></p>
      <V3Place v3={v3} pick={pin} />
      {temps && point && <table className="sf-table is-grid"><tbody>{[['Highest temperature', 'max'], ['Lowest temperature', 'min']].map(([name, k]) => <tr key={k}><td className="is-main" style={{ width: '24%' }}>{name}</td>{v3.days.map((d) => <td key={d.date}>{t(d.i, k)}</td>)}</tr>)}</tbody></table>}
    </section>
  );
}

/* what each map is called: those the page's own map does not have */
const MAP_NAMES = { 'temp-max': 'Highest temperature', 'temp-min': 'Lowest temperature', hoco: 'HOCO lightning outlook', 'admin-outlook': 'Drawn by hand', animated: 'Every 3 hours', radar: 'Rain and hail' };
function MainMapSection({ data, region, riskType, dayIdx, run, onClickPoint, summary, refreshStartTime, savedOutlooks = [], onViewModeChange, isAdmin = false, showLightning, setShowLightning, strikeSpan, setStrikeSpan }) {
  const { t } = useTCMTheme();
  const [viewMode,     setViewMode]     = useState(() => { const v = readHashParams().get('view'); return MAP_NAMES[v] ? v : 'temp-max'; });
  const setViewModeAndNotify = (mode) => { setViewMode(mode); if (onViewModeChange) onViewModeChange(mode); };
  const [exporting,    setExporting]    = useState(false);
  /* lightning strikes over the maps: their colour and their edge (which ones is the page's) */
  const [strikeColour, setStrikeColour] = useState(() => { try { return localStorage.getItem('wp_strike_colour') || 'age'; } catch { return 'age'; } });
  const [strikeStroke, setStrikeStroke] = useState(() => { try { return localStorage.getItem('wp_strike_edge') || 'black'; } catch { return 'black'; } });
  useEffect(() => { try { localStorage.setItem('wp_strike_colour', strikeColour); localStorage.setItem('wp_strike_edge', strikeStroke); } catch { /* blocked */ } }, [strikeColour, strikeStroke]);
  // Pin-point inspect + consolidated on-map control panel
  const [pin, setPin] = useState(() => { const la = parseFloat(readHashParams().get('plat')); const lo = parseFloat(readHashParams().get('plon')); return (Number.isFinite(la) && Number.isFinite(lo)) ? { lat: la, lon: lo } : null; });
  const [showTempLocations, setShowTempLocations] = useState(true);   // town readouts on temp map
  const [showTempGrid, setShowTempGrid] = useState(false);            // grid numbers on temp map
  const [showTempExtreme, setShowTempExtreme] = useState(false);      // hottest/coldest star
  useEffect(() => { writeHashParams({ view: viewMode, plat: pin ? pin.lat.toFixed(4) : null, plon: pin ? pin.lon.toFixed(4) : null }); }, [viewMode, pin]);
  const drawnForDay = (() => { const d = new Date(run || Date.now()); d.setDate(d.getDate() + dayIdx); const iso = d.toISOString().slice(0, 10); return savedOutlooks.filter(o => o.data?.isoDate === iso).map(o => o.data).filter(Boolean); })();
  const isTempView = viewMode === 'temp-max' || viewMode === 'temp-min';
  const isHocoView = viewMode === 'hoco';
  /* the maps there are: a run from the site is kept by its days, so what goes through its hours is only there while a run made here is on show;
     and the drawn ones once there is one */
  const drawn = savedOutlooks.length > 0 || isAdmin, hours = !!data?.grid?.some((p) => p.perStep?.length);
  const mapGroups = [['Temperature', ['temp-max', 'temp-min']], ['Storms', ['hoco', ...(drawn ? ['admin-outlook'] : [])]], ['Through the run', hours ? ['animated', 'radar'] : []]]
    .map(([name, ids]) => ({ name, items: ids.map((k) => ({ key: k, label: MAP_NAMES[k] })) }));
  useEffect(() => { if ((!hours && stepped) || (!drawn && viewMode === 'admin-outlook')) setViewModeAndNotify('temp-max'); }, [hours, drawn, viewMode]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the strikes: the day the map is for (for the animation and the radar, the whole run, each step showing its own
     three hours), the last hour's, or today's. The picture to save reads them too. */
  const bbox = REGIONS[region]?.bbox;
  const stepped = viewMode === 'animated' || viewMode === 'radar';
  const mapTime = useMemo(() => {
    const t0 = new Date(run || Date.now()).getTime();
    return stepped ? { from: t0, to: t0 + TOTAL_STEPS * HOURS_PER_STEP * 3600e3 } : { day: ukDay(t0 + dayIdx * 864e5) };
  }, [run, dayIdx, stepped]);
  const strikes = useStormStrikes({ on: showLightning, span: strikeSpan, map: mapTime, region: bbox && bbox.lonMax < 10 ? 'uk' : 'europe' });
  const strikesDrawn = showLightning ? strikes : null;
  const strikeText = stepped && strikeSpan === 'map' ? { count: 'Each step', when: 'shows the strikes of its own three hours' } : strikeWords(strikes, strikeSpan);
  const strikeHex = strikeColour === 'age' ? null : LIVE_STRIKE_COLOUR_OPTIONS.find((o) => o.id === strikeColour)?.hex || null;
  const strikeEdge = strikeStroke === 'none' ? null : strikeStroke === 'white' ? 'rgba(255,255,255,0.95)' : 'rgba(8,14,28,0.92)';

  /* the report: written by a part of its own, loaded when it is asked for */
  const [shut, setShut] = useState(false);
  const handleExport = async () => {
    setExporting(true);
    try { const { openV3Report } = await import('@/components/tcm/v3Report'); setShut(!(await openV3Report({ v3: v3Of(data), day: dayIdx, hazard: riskType, region, area: REGIONS[region]?.label ?? region }))); }
    finally { setExporting(false); }
  };

  /* the chosen day's risk map as a picture, with the strikes when they are on */
  const { dark } = useStormPage();
  const savePicture = async () => {
    setExporting(true);
    try { const { saveV3Picture } = await import('@/components/tcm/v3Picture'); await saveV3Picture({ v3: v3Of(data), day: dayIdx, hazard: riskType, dark, strikes: strikesDrawn }); }
    finally { setExporting(false); }
  };

  return (
    <>
      <div className="sf-oldbar">
        <Field label="Map" value={MAP_NAMES[viewMode]} list>{(close) => <Layers groups={mapGroups} current={viewMode} onPick={(k) => { setViewModeAndNotify(k); close(); }} />}</Field>
        {isTempView && <>
          <Act icon={MapPin} on={showTempLocations} onClick={() => setShowTempLocations((v) => !v)}>Towns</Act>
          <Act icon={MapIcon} on={showTempGrid} onClick={() => setShowTempGrid((v) => !v)}>Numbers all over</Act>
          <Act icon={Thermometer} on={showTempExtreme} onClick={() => setShowTempExtreme((v) => !v)}>{viewMode === 'temp-min' ? 'Coldest place' : 'Warmest place'}</Act>
        </>}
        {!isTempView && !isHocoView && <Act icon={Zap} on={showLightning} title="Lightning strikes over the map" onClick={() => setShowLightning((s) => !s)}>Lightning</Act>}
        <span className="sf-oldbar-end">
          {region === 'uk' && <Act icon={Download} onClick={savePicture} disabled={exporting} title="The risk map of the chosen day, as a picture">Save the risk map</Act>}
          <Act icon={exporting ? Loader2 : FileText} onClick={handleExport} disabled={exporting}>{exporting ? 'Making the report…' : 'PDF report'}</Act>
        </span>
      </div>
      {shut && <p>Your browser kept the report’s window shut. Allow pop-ups for this site, then press PDF report again.</p>}
      {!isTempView && !isHocoView && showLightning && (
        <div className="sf-row">
          <span role="status"><b>{strikeText.count}</b> <span>{strikeText.when}</span></span>
          <Seg label="Which strikes" items={SPANS} value={strikeSpan} onPick={setStrikeSpan} />
          <label>Colour <select value={strikeColour} onChange={(e) => setStrikeColour(e.target.value)}>{LIVE_STRIKE_COLOUR_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
          <label>Edge <select value={strikeStroke} onChange={(e) => setStrikeStroke(e.target.value)}><option value="none">None</option><option value="black">Black</option><option value="white">White</option></select></label>
        </div>
      )}
      <div className="sf-oldmap">
      {viewMode==='admin-outlook' && <DrawnMap region={region} onInspect={setPin} pin={pin} strikes={strikesDrawn} strikeColour={strikeHex} strikeEdge={strikeEdge} outlooks={drawnForDay} />}
      {viewMode==='animated'    && <AnimatedMap    data={data} region={region} riskType={riskType} dayIdx={dayIdx} run={run} overlayMode="none" strikes={strikesDrawn} strikeColour={strikeHex} strikeEdge={strikeEdge} strikeSteps={strikeSpan === 'map'}
          REGIONS={REGIONS} RISK_TYPES={RISK_TYPES} LEVEL_OPACITY={LEVEL_OPACITY} TOTAL_STEPS={TOTAL_STEPS} STEPS_PER_DAY={STEPS_PER_DAY}
          buildOutlookLayersForStep={buildOutlookLayersForStep} buildOutlookLayers={buildOutlookLayers} buildFineGrid={buildFineGrid}
          getRiskScore={getRiskScore} scoreToLevel={scoreToLevel} isInUKIreland={isInUKIreland} detectGridStep={detectGridStep}
          clusterToPath={clusterToPath} ringToSvgPath={ringToSvgPath} getPalette={getPalette} stepLabel={stepLabel}
          TitleCard={TitleCard} OutlookLegend={OutlookLegend} useTCMTheme={useTCMTheme} />}
      {viewMode==='radar' && <RadarRasterMap data={data} region={region} run={run} dayIdx={dayIdx} strikes={strikesDrawn} strikeColour={strikeHex} strikeEdge={strikeEdge} strikeSteps={strikeSpan === 'map'} REGIONS={REGIONS} TOTAL_STEPS={TOTAL_STEPS} STEPS_PER_DAY={STEPS_PER_DAY} useTCMTheme={useTCMTheme} stepLabel={stepLabel} regionLabel={(REGIONS[region]||{}).label||region} onInspect={setPin} pin={pin} enableSearch enableLocate enableFullscreen />}
      {isTempView && <TemperatureMap data={data} region={region} dayIdx={dayIdx} tempMode={viewMode==='temp-min'?'min':'max'} onClickPoint={onClickPoint} onInspect={setPin} pin={pin} enableSearch enableLocate enableFullscreen showLocations={showTempLocations} showGrid={showTempGrid} showExtreme={showTempExtreme} />}
      {isHocoView && <HOCOMap region={region} dayIdx={dayIdx} onClickPoint={onClickPoint} onInspect={setPin} pin={pin} enableSearch enableLocate enableFullscreen />}
      </div>

    {/* Pin-point 3-day forecast card */}
    {pin && <PinPlace pin={pin} data={data} temps={isTempView} onClose={() => setPin(null)} onShow={() => onClickPoint?.([pin.lat, pin.lon])} />}
    </>
  );
}

// ── Today's UK & Ireland strikes from the Met Office LEELA feed (same source as TCM NOVA).
// Covers the whole UK day since 00:00 regardless of whether anyone had the page open;
// merged with the live Blitzortung stream for the newest seconds.
async function fetchLeelaToday() {
  const r = await fetch('/api/nova/lightning/day', { cache: 'no-store' });
  if (!r.ok) return [];
  const d = await r.json();
  return (d.strikes || []).map(([t, lat, lon]) => ({
    time: t, lat, lon, provider: 'metoffice-leela', dedup_key: `${Math.round(t / 1000)}_${lat.toFixed(3)}_${lon.toFixed(3)}`,
  }));
}

/* ═══════════════════════════════════════════════════════════════════════════
   LIGHTNING VERIFICATION — v4
   • Every strike plotted, no per-day cap
   • Time-window picker (date + start/end time)
   • Historical server pull for full-day coverage
   • Heat-map toggle (density kernel on the same map)
   • 30-min ahead forecast auto-generated on mount, refreshed every 5 min
   • Right-click any map point → storm ETA panel
═══════════════════════════════════════════════════════════════════════════ */
const STRIKE_CACHE_KEY = 'tcm_lightning_strikes_today';
const STRIKE_HARD_CAP  = 100_000; // no artificial cap — plots every strike

function ukMidnightMs(now = Date.now()) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(now));
  const g = (k) => Number(f.find((x) => x.type === k).value);
  return now - ((g('hour') * 60 + g('minute')) * 60 + g('second')) * 1000 - (now % 1000);
}

function loadTodayStrikes(bbox = null) {
  try {
    // UK midnight (Europe/London, BST/GMT-aware) — the same "today" TCM NOVA uses.
    const todayStartMs = ukMidnightMs();

    const allRaw = [];

    // ── Source 1: WeatherPatterns / synced key  { date, strikes[] } ─────────
    try {
      const raw = localStorage.getItem(STRIKE_CACHE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (Array.isArray(p)) {
          allRaw.push(...p);
        } else if (p && Array.isArray(p.strikes)) {
          // Accept regardless of date field — filter by time below
          allRaw.push(...p.strikes);
        }
      }
    } catch (_) {}

    // ── Source 2: TCM native key — plain array ───────────────────────────────
    // Read ONLY when isC flag is NOT set (i.e. plain format is active)
    try {
      const isCompressed = localStorage.getItem('tcm_today_strikes_isC') === 'true';
      if (!isCompressed) {
        const tcmRaw = localStorage.getItem('tcm_today_strikes');
        if (tcmRaw) {
          const p = JSON.parse(tcmRaw);
          if (Array.isArray(p)) allRaw.push(...p);
          else if (p && Array.isArray(p.strikes)) allRaw.push(...p.strikes);
        }
      } else {
        // ── Source 3: TCM compressed key ──────────────────────────────────
        const compRaw = localStorage.getItem('tcm_today_strikes_c');
        if (compRaw) {
          const compressed = JSON.parse(compRaw);
          if (Array.isArray(compressed)) {
            allRaw.push(...compressed.map(c =>
              Array.isArray(c) ? { lat: c[0], lon: c[1], time: c[2], amp: 0 } : c
            ));
          }
        }
      }
    } catch (_) {}

    // ── Deduplicate + filter to today ────────────────────────────────────────
    const seen = new Set();
    const merged = [];
    for (const s of allRaw) {
      if (!s || s.lat == null || s.lon == null || !s.time) continue;
      // Only keep today's strikes (UTC)
      if (s.time < todayStartMs) continue;
      const k = `${Math.round(s.time / 1000)}_${Math.round(s.lat * 1000)}_${Math.round(s.lon * 1000)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      merged.push(s);
    }
    merged.sort((a, b) => a.time - b.time);

    if (!bbox) return merged;
    return merged.filter(s =>
      s.lat >= bbox.latMin && s.lat <= bbox.latMax &&
      s.lon >= bbox.lonMin && s.lon <= bbox.lonMax
    );
  } catch { return []; }
}
function saveTodayStrikes(strikes) {
  try {
    localStorage.setItem(STRIKE_CACHE_KEY, JSON.stringify({
      date: new Date().toISOString().slice(0, 10),
      strikes: strikes.slice(-STRIKE_HARD_CAP),
    }));
  } catch {}
}

// ── Kernel density estimation for the strike heat-map ─────────────────────
// Builds a canvas-based heat-map from strike lat/lon pairs.
// Returns a data-URL string (or '' if < 2 strikes).
function buildStrikeHeatmap(strikes, projector, w, h) {
  if (!strikes || strikes.length < 2 || !projector) return '';
  try {
    const canvas = document.createElement('canvas');
    canvas.width  = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const r = Math.max(14, Math.round(Math.min(w, h) / 60)); // kernel radius
    ctx.globalCompositeOperation = 'lighter';
    for (const s of strikes) {
      const [x, y] = projector.project(s.lat, s.lon);
      if (x < -r || x > w + r || y < -r || y > h + r) continue;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0,   'rgba(255,220,0,0.28)');
      g.addColorStop(0.5, 'rgba(255,100,0,0.12)');
      g.addColorStop(1,   'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    return canvas.toDataURL();
  } catch { return ''; }
}

// ── 30-min storm-ahead forecast ────────────────────────────────────────────
// Computes a simple density-velocity forecast: for each 0.5° grid cell count
// the strikes in the last 10 min and the 10-min-before-that window, estimate
// a motion vector from the shift of the density centroid, then project each
// cell's count forward 30 min. Returns an array of {lat, lon, score} cells.
function build30MinForecast(strikes, bbox) {
  if (!strikes || strikes.length < 5) return [];
  const now = Date.now();
  const t1end   = now;
  const t1start = now - 10 * 60_000;
  const t0end   = t1start;
  const t0start = now - 20 * 60_000;
  const CELL = 0.5; // deg

  function cellKey(lat, lon) {
    return `${Math.floor(lat / CELL)},${Math.floor(lon / CELL)}`;
  }
  function centroid(cells) {
    let swLat = 0, swLon = 0, tot = 0;
    for (const [k, n] of cells) {
      const [r, c] = k.split(',').map(Number);
      swLat += (r * CELL + CELL / 2) * n;
      swLon += (c * CELL + CELL / 2) * n;
      tot += n;
    }
    return tot ? [swLat / tot, swLon / tot] : null;
  }

  const w0 = new Map(), w1 = new Map();
  for (const s of strikes) {
    const k = cellKey(s.lat, s.lon);
    if (s.time >= t0start && s.time < t0end) w0.set(k, (w0.get(k) || 0) + 1);
    if (s.time >= t1start && s.time < t1end) w1.set(k, (w1.get(k) || 0) + 1);
  }
  if (!w1.size) return [];

  const c0 = centroid([...w0.entries()]);
  const c1 = centroid([...w1.entries()]);
  // Motion vector in deg per 30 min (3× the 10-min displacement)
  const dLat = c0 && c1 ? (c1[0] - c0[0]) * 3 : 0;
  const dLon = c0 && c1 ? (c1[1] - c0[1]) * 3 : 0;

  const forecast = [];
  for (const [k, n] of w1.entries()) {
    const [r, c] = k.split(',').map(Number);
    const lat = r * CELL + CELL / 2 + dLat;
    const lon = c * CELL + CELL / 2 + dLon;
    if (lat < bbox.latMin || lat > bbox.latMax || lon < bbox.lonMin || lon > bbox.lonMax) continue;
    // score proportional to recent density, decays with time
    forecast.push({ lat, lon, score: Math.min(100, n * 4) });
  }
  return forecast;
}

function TCMLightningVerification({ data, region, dayIdx, riskType, captureRef, outlookEnabled, setOutlookEnabled, isAdmin = false }) {
  const { t, lightMode } = useTCMTheme();
  const bbox = REGIONS[region]?.bbox;
  const internalRef = useRef(null);
  const mapWrapRef  = captureRef || internalRef;

  // ── Strike state ───────────────────────────────────────────────────────
  const [strikes, setStrikes] = useState(() => loadTodayStrikes(bbox));
  const [live,    setLive]    = useState(true);
  const [status,  setStatus]  = useState('idle');
  const freshRef = useRef(new Set());

  // ── Time-window filter ─────────────────────────────────────────────────
  // Default: all of today
  const todayStr = new Date().toISOString().slice(0, 10);
  const [filterDate,  setFilterDate]  = useState(todayStr);
  const [filterStart, setFilterStart] = useState('00:00');
  const [filterEnd,   setFilterEnd]   = useState('23:59');
  const [filterLoading, setFilterLoading] = useState(false);

  // ── Map display options ────────────────────────────────────────────────
  const [showStrikes,  setShowStrikes]  = useState(true);
  const [showHeatmap,  setShowHeatmap]  = useState(false);
  const [heatmapUrl,   setHeatmapUrl]   = useState('');

  // ── 30-min forecast ────────────────────────────────────────────────────
  const [forecast30, setForecast30] = useState([]);
  const [showForecast, setShowForecast] = useState(true);
  const [forecastAge,  setForecastAge]  = useState(null); // ms since last build

  // ── Right-click ETA panel ──────────────────────────────────────────────
  const [etaPanel, setEtaPanel] = useState(null); // { x, y, lat, lon, eta }

  // ── Outlook overlay ────────────────────────────────────────────────────
  const outlookRiskType = riskType;
  const outlookDayIdx   = dayIdx;

  // ── Admin reference image overlay ─────────────────────────────────────
  const ADMIN_OVERLAY_KEY = `tcm_admin_overlay_${region}`;
  const [overlay,          setOverlay]          = useState(() => {
    try { return JSON.parse(localStorage.getItem(ADMIN_OVERLAY_KEY) || 'null'); } catch { return null; }
  });
  const [overlayPanelOpen, setOverlayPanelOpen] = useState(false);
  const persistOverlay = useCallback((next) => {
    setOverlay(next);
    try {
      if (next) localStorage.setItem(ADMIN_OVERLAY_KEY, JSON.stringify(next));
      else      localStorage.removeItem(ADMIN_OVERLAY_KEY);
    } catch {}
  }, [ADMIN_OVERLAY_KEY]);

  // ── onStrike — store every single strike, no cap on intra-day deduplicated set ──
  const onStrike = useCallback((s) => {
    freshRef.current.add(s.time);
    setTimeout(() => freshRef.current.delete(s.time), 90_000);
    setStrikes((prev) => {
      const todayStart = new Date(ukMidnightMs());
      const dedup = (x) => x.dedup_key || `${Math.round(x.time / 1000)}_${x.lat.toFixed(3)}_${x.lon.toFixed(3)}`;
      const sKey  = dedup(s);
      const seen  = new Set(prev.map(dedup));
      if (seen.has(sKey)) return prev;
      const next  = [...prev.filter((x) => x.time >= todayStart.getTime()), s].slice(-STRIKE_HARD_CAP);
      saveTodayStrikes(next);
      return next;
    });
  }, []);

  useBlitzortung({ enabled: live, bbox, onStrike, onStatus: setStatus });

  // Reload strikes when region changes
  useEffect(() => { setStrikes(loadTodayStrikes(bbox)); }, [region]);

  // ── Historical server pull — every 5 min ──────────────────────────────
  useEffect(() => {
    let cancelled = false;
    const pull = async () => {
      if (cancelled) return;
      try {
        const res = await base44.functions.invoke('historicalLightning', { region: region === 'eu' ? 'europe' : 'uk' }).catch(() => null);
        const leela = region === 'eu' ? [] : await fetchLeelaToday().catch(() => []);
        const serverStrikes = [...(res?.data?.strikes || []), ...leela];
        if (cancelled || !serverStrikes.length) return;
        setStrikes((prev) => {
          const merged = new Map();
          for (const s of [...prev, ...serverStrikes]) {
            const k = s.dedup_key || `${Math.round(s.time / 1000)}_${(s.lat || 0).toFixed(3)}_${(s.lon || 0).toFixed(3)}`;
            if (!merged.has(k)) merged.set(k, s);
          }
          const out = [...merged.values()].sort((a, b) => a.time - b.time).slice(-STRIKE_HARD_CAP);
          saveTodayStrikes(out);
          return out;
        });
      } catch (e) { console.warn('[historicalLightning] failed:', e?.message); }
    };
    pull();
    const id = setInterval(pull, 3 * 60_000);
    return () => { cancelled = true; clearInterval(id); };
  }, [region]);

  // ── 30-min forecast — build on mount, refresh every 5 min ─────────────
  useEffect(() => {
    const build = () => {
      const fc = build30MinForecast(strikes, bbox);
      setForecast30(fc);
      setForecastAge(Date.now());
    };
    build();
    const id = setInterval(build, 5 * 60_000);
    return () => clearInterval(id);
  }, [strikes, bbox]);

  // ── Time-window fetch from server (when user picks a custom date/time) ─
  const loadCustomWindow = useCallback(async () => {
    setFilterLoading(true);
    try {
      const startMs = new Date(`${filterDate}T${filterStart}:00Z`).getTime();
      const endMs   = new Date(`${filterDate}T${filterEnd}:00Z`).getTime();
      if (isNaN(startMs) || isNaN(endMs) || endMs <= startMs) return;

      // Check if it's today — use local cache first
      const isToday = filterDate === todayStr;
      if (isToday) {
        const todayCache = loadTodayStrikes(bbox);
        const windowed = todayCache.filter((s) => s.time >= startMs && s.time <= endMs);
        setStrikes(windowed);
        return;
      }
      // Historical date — fetch from server using daysBack
      const dayStart = new Date(`${filterDate}T00:00:00Z`);
      const today    = new Date(); today.setUTCHours(0, 0, 0, 0);
      const daysBack = Math.round((today.getTime() - dayStart.getTime()) / 86400_000);
      if (daysBack < 0 || daysBack > 7) return; // only 7-day history available
      const res = await base44.functions.invoke('historicalLightning', {
        region: region === 'eu' ? 'europe' : 'uk',
        daysBack,
      });
      const all = res?.data?.strikes || [];
      setStrikes(all.filter((s) =>
        s.time >= startMs && s.time <= endMs &&
        s.lat >= bbox.latMin && s.lat <= bbox.latMax &&
        s.lon >= bbox.lonMin && s.lon <= bbox.lonMax
      ));
    } catch (e) {
      console.warn('[customWindow] failed:', e?.message);
    } finally {
      setFilterLoading(false);
    }
  }, [filterDate, filterStart, filterEnd, bbox, region, todayStr]);

  // ── Effective visible strikes (time window) ───────────────────────────
  const effectiveStrikes = useMemo(() => {
    const bboxOnly = strikes.filter((s) =>
      s.lat >= bbox.latMin && s.lat <= bbox.latMax &&
      s.lon >= bbox.lonMin && s.lon <= bbox.lonMax
    );
    // If a custom (non-today) date is loaded, bboxOnly is already filtered
    return bboxOnly;
  }, [strikes, bbox]);

  const now       = Date.now();
  const last30min = useMemo(() => effectiveStrikes.filter((s) => now - s.time < 30 * 60_000), [effectiveStrikes, now]);
  const last1h    = useMemo(() => effectiveStrikes.filter((s) => now - s.time < 60 * 60_000), [effectiveStrikes, now]);

  // ── Heatmap rebuild when strikes or projector changes ─────────────────
  // Defer to next paint so we don't block the render
  const heatProjectorRef = useRef(null);
  useEffect(() => {
    if (!showHeatmap || !heatProjectorRef.current || !effectiveStrikes.length) {
      setHeatmapUrl('');
      return;
    }
    const id = requestAnimationFrame(() => {
      const proj = heatProjectorRef.current;
      if (!proj) return;
      const mapHeight = Math.max(380, Math.min(620, window.innerHeight * 0.6));
      // Use actual map dimensions (approximate w from height + UK aspect ratio)
      const w = Math.round(mapHeight * 0.85);
      const url = buildStrikeHeatmap(effectiveStrikes, proj, w, mapHeight);
      setHeatmapUrl(url);
    });
    return () => cancelAnimationFrame(id);
  }, [showHeatmap, effectiveStrikes]);

  // ── Outlook layers ─────────────────────────────────────────────────────
  const effectiveData = data;
  const gridStep = useMemo(
    () => detectGridStep(effectiveData?.grid || [], REGIONS[region]?.gridStep ?? 1.25),
    [effectiveData, region]
  );
  const outlookLayers = useMemo(() => {
    if (!outlookEnabled || !effectiveData?.grid?.length) return [];
    return buildOutlookLayers(effectiveData.grid, outlookRiskType, outlookDayIdx, gridStep, region)
      .slice().sort((a, b) => (RISK_INDEX[a.level] ?? 0) - (RISK_INDEX[b.level] ?? 0));
  }, [effectiveData, region, outlookDayIdx, outlookRiskType, outlookEnabled, gridStep]);

  const mapHeight = Math.max(380, Math.min(620, typeof window !== 'undefined' ? window.innerHeight * 0.6 : 520));

  // ── Right-click handler — compute storm ETA for clicked point ─────────
  const handleContextMenu = useCallback((e, projector) => {
    e.preventDefault();
    if (!projector) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    const [lat, lon] = projector.unproject(px, py);

    // Find nearest forecast cell
    let nearest = null, bestD = Infinity;
    for (const fc of forecast30) {
      const d = (fc.lat - lat) ** 2 + (fc.lon - lon) ** 2;
      if (d < bestD) { bestD = d; nearest = fc; }
    }

    // Find nearest recent strike cluster
    const recent = effectiveStrikes.filter((s) => now - s.time < 20 * 60_000);
    let nearestStrike = null, bestSD = Infinity;
    for (const s of recent) {
      const d = (s.lat - lat) ** 2 + (s.lon - lon) ** 2;
      if (d < bestSD) { bestSD = d; nearestStrike = s; }
    }

    let eta = null;
    if (nearest && nearest.score > 15) {
      // Forecast cell is within 30 min if score is present
      eta = `Storm activity expected within 30 min (confidence: ${nearest.score > 60 ? 'High' : nearest.score > 30 ? 'Moderate' : 'Low'})`;
    } else if (nearestStrike && bestSD < 1.0) {
      const km = Math.sqrt(bestSD) * 111;
      const ageMin = Math.round((now - nearestStrike.time) / 60_000);
      eta = `Nearest recent strike: ~${km.toFixed(0)} km away, ${ageMin} min ago`;
    } else {
      eta = 'No significant storm activity forecast within 30 min for this area';
    }

    setEtaPanel({ x: px, y: py, lat, lon, eta });
  }, [forecast30, effectiveStrikes, now]);

  return (
    <>
      <h2>Lightning check</h2>
      <p>The strikes that came, over the risk areas for the day on the map. Right-click a place to see when a storm should reach it.</p>
      <div className="sf-oldbar">
        <label>Day <input type="date" value={filterDate} onChange={(e) => setFilterDate(e.target.value)} /></label>
        <label>From <input type="time" value={filterStart} onChange={(e) => setFilterStart(e.target.value)} /></label>
        <label>To <input type="time" value={filterEnd} onChange={(e) => setFilterEnd(e.target.value)} /></label>
        <small>UTC</small>
        <Act icon={filterLoading ? Loader2 : Eye} onClick={loadCustomWindow} disabled={filterLoading}>{filterLoading ? 'Loading…' : 'Show these hours'}</Act>
        <Act icon={Zap} onClick={() => { setFilterDate(todayStr); setFilterStart('00:00'); setFilterEnd('23:59'); setStrikes(loadTodayStrikes(bbox)); }}>Today so far</Act>
        <span className="sf-oldbar-end"><Act icon={Radio} on={live} title={live ? 'New strikes are added as they come' : 'Add new strikes as they come'} onClick={() => setLive((l) => !l)}>Live</Act></span>
      </div>
      <div className="sf-oldbar">
        <Act icon={MapIcon} on={outlookEnabled} onClick={() => setOutlookEnabled((o) => !o)}>Risk areas</Act>
        <Act icon={Zap} on={showStrikes} onClick={() => setShowStrikes((v) => !v)}>Strikes</Act>
        <Act icon={Activity} on={showHeatmap} onClick={() => setShowHeatmap((v) => !v)}>Where most fell</Act>
        <Act icon={TrendingUp} on={showForecast} onClick={() => setShowForecast((v) => !v)}>Next 30 minutes</Act>
      </div>

      {/* ── Map ─────────────────────────────────────────────────────────── */}
      <div style={{ position:'relative' }} ref={mapWrapRef}>
        <TCMLeafletBase bbox={bbox} height={mapHeight} lightMode={lightMode}>
          {({ projector }) => {
            if (!projector) return null;
            // Store projector ref for heatmap generation
            heatProjectorRef.current = projector;
            const { x: w, y: h } = projector.size;

            return (
              <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}
                style={{ position:'absolute', inset:0, pointerEvents:'auto', cursor:'crosshair', zIndex:400 }} onWheelCapture={fwdWheel}
                onContextMenu={(e) => handleContextMenu(e, projector)}
                onClick={() => setEtaPanel(null)}
              >
                {/* Outlook polygons */}
                {outlookEnabled && outlookLayers.map((layer, li) => {
                  const items = layer.polygons
                    ? layer.polygons.map((ring) => ringToSvgPath(ring, projector))
                    : layer.clusters.map((cluster) => clusterToPath(cluster, projector, gridStep, layer.level));
                  const pal = getPalette(outlookRiskType, layer.level);
                  return items.map((d, ci) => d && (
                    <path key={`ltg-poly-${li}-${ci}`} d={d}
                      fill={pal.fill} stroke={pal.border} strokeWidth={1.7}
                      strokeLinejoin="round" opacity={(LEVEL_OPACITY[layer.level] ?? 0.7) * 0.75} />
                  ));
                })}

                {/* Strike heat-map — rendered as a foreign image if available */}
                {showHeatmap && heatmapUrl && (
                  <image href={heatmapUrl} x={0} y={0} width={w} height={h}
                    preserveAspectRatio="none" opacity={0.7} pointerEvents="none" />
                )}

                {/* 30-min forecast cells */}
                {showForecast && forecast30.map((fc, i) => {
                  const [cx, cy] = projector.project(fc.lat, fc.lon);
                  const r  = Math.max(6, Math.round(fc.score / 8));
                  const op = 0.15 + (fc.score / 100) * 0.55;
                  return (
                    <circle key={`fc-${i}`} cx={cx} cy={cy} r={r}
                      fill={`rgba(167,139,250,${op})`}
                      stroke="rgba(167,139,250,0.6)" strokeWidth={1}
                      pointerEvents="none">
                      <animate attributeName="r" values={`${r};${r * 1.25};${r}`} dur="2.4s" repeatCount="indefinite" />
                    </circle>
                  );
                })}

                {/* Admin reference image overlay */}
                {overlay?.dataUrl && (() => {
                  const ob = overlay.bbox || bbox;
                  const [x0, y0] = projector.project(ob.latMax, ob.lonMin);
                  const [x1, y1] = projector.project(ob.latMin, ob.lonMax);
                  const ix = Math.min(x0, x1), iy = Math.min(y0, y1);
                  const iw = Math.abs(x1 - x0), ih = Math.abs(y1 - y0);
                  return (
                    <image key="admin-overlay" href={overlay.dataUrl}
                      x={ix} y={iy} width={iw} height={ih}
                      preserveAspectRatio="none" opacity={overlay.opacity ?? 0.55}
                      pointerEvents="none" />
                  );
                })()}

                {/* Lightning strikes — every single one */}
                {showStrikes && effectiveStrikes.map((s, i) => {
                  const [x, y] = projector.project(s.lat, s.lon);
                  const isFresh = freshRef.current.has(s.time);
                  const ageMin  = (now - s.time) / 60_000;
                  const color   = ageMin < 5   ? '#ffffff'
                                : ageMin < 10  ? '#facc15'
                                : ageMin < 30  ? '#f97316'
                                : ageMin < 120 ? '#ef4444'
                                :                '#7c3aed';
                  return (
                    <g key={`${s.time}_${i}`} transform={`translate(${x.toFixed(1)},${y.toFixed(1)})`}>
                      {isFresh && (
                        <circle r={2} fill="none" stroke="#ffffff" strokeWidth={1.4}>
                          <animate attributeName="r" from="2" to="22" dur="0.8s" fill="freeze" />
                          <animate attributeName="opacity" from="0.9" to="0" dur="0.8s" fill="freeze" />
                        </circle>
                      )}
                      <line x1={-4} x2={4} y1={0} y2={0} stroke={color} strokeWidth={1.8} strokeLinecap="round" opacity={0.9} />
                      <line y1={-4} y2={4} x1={0} x2={0} stroke={color} strokeWidth={1.8} strokeLinecap="round" opacity={0.9} />
                    </g>
                  );
                })}

                {/* Right-click ETA panel */}
                {etaPanel && (() => {
                  const px = Math.min(etaPanel.x, w - 220);
                  const py = Math.max(0, etaPanel.y - 70);
                  return (
                    <g key="eta-panel">
                      <rect x={px} y={py} width={210} height={60} rx={8}
                        fill="rgba(10,15,30,0.92)" stroke="rgba(167,139,250,0.6)" strokeWidth={1} />
                      <text x={px + 10} y={py + 18} fontSize={9} fontWeight={700} fill="#a78bfa" fontFamily="DM Mono,monospace">
                        Storm ETA — {etaPanel.lat.toFixed(2)}°N {etaPanel.lon.toFixed(2)}°E
                      </text>
                      <foreignObject x={px + 8} y={py + 24} width={194} height={30}>
                        <div xmlns="http://www.w3.org/1999/xhtml" style={{ fontSize:'0.62rem', color:'#e2e8f0', lineHeight:1.4, wordBreak:'break-word' }}>
                          {etaPanel.eta}
                        </div>
                      </foreignObject>
                    </g>
                  );
                })()}

              </svg>
            );
          }}
        </TCMLeafletBase>

        <p className="sf-oldkey">
          {[['Under 5 minutes old', '#fff'], ['5 to 10', '#facc15'], ['10 to 30', '#f97316'], ['30 minutes to 2 hours', '#ef4444'], ['Older', '#7c3aed'], ...(showForecast ? [['Next 30 minutes', 'rgba(167,139,250,0.55)']] : [])].map(([label, css]) => <span key={label}><i style={{ background: css }} aria-hidden="true" />{label}</span>)}
        </p>
        <p><b>{effectiveStrikes.length.toLocaleString('en-GB')}</b> <span>strikes shown</span>{live && <>{' · '}<b>{last1h.length.toLocaleString('en-GB')}</b> <span>in the last hour</span>{' · '}<b>{last30min.length.toLocaleString('en-GB')}</b> <span>in the last 30 minutes</span></>}</p>

        {/* Admin overlay panel */}
        {isAdmin && (
          <div style={{ marginTop:10, border:'1px dashed rgba(167,139,250,0.35)', borderRadius:10, background:'rgba(167,139,250,0.06)' }}>
            <button onClick={() => setOverlayPanelOpen((o) => !o)}
              style={{ width:'100%', display:'flex', alignItems:'center', justifyContent:'space-between', padding:'8px 12px', background:'transparent', border:'none', cursor:'pointer', color:'#a78bfa', fontSize:'0.74rem', fontWeight:800, fontFamily:"'DM Mono',monospace", letterSpacing:'0.06em' }}>
              <span style={{ display:'flex', alignItems:'center', gap:6 }}>
                <Activity style={{ width:12, height:12 }} />
                ADMIN · REFERENCE IMAGE OVERLAY {overlay?.dataUrl ? '· ACTIVE' : ''}
              </span>
              <span>{overlayPanelOpen ? '▲' : '▼'}</span>
            </button>
            {overlayPanelOpen && (
              <div style={{ padding:'4px 12px 12px', display:'flex', flexDirection:'column', gap:8 }}>
                <label style={{ display:'inline-flex', alignItems:'center', gap:8, fontSize:'0.72rem', color:t.textSecondary, cursor:'pointer' }}>
                  <input type="file" accept="image/*"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file || !file.type.startsWith('image/')) return;
                      const reader = new FileReader();
                      reader.onload = (ev) => {
                        const dataUrl = ev.target?.result;
                        if (!dataUrl) return;
                        const mid = new Date(); mid.setUTCHours(0, 0, 0, 0);
                        persistOverlay({ dataUrl, startMs: mid.getTime(), endMs: Date.now(), opacity: 0.55, bbox: { ...bbox } });
                      };
                      reader.readAsDataURL(file);
                    }}
                    style={{ fontSize:'0.7rem', color:t.textSecondary }} />
                </label>
                {overlay?.dataUrl && (
                  <button onClick={() => persistOverlay(null)}
                    style={{ padding:'5px 10px', borderRadius:8, fontSize:'0.72rem', fontWeight:700, background:'rgba(220,38,38,0.10)', border:'1px solid rgba(220,38,38,0.30)', color:'#dc2626', cursor:'pointer', width:'fit-content' }}>
                    Remove overlay
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   ARCHIVE
   Every run kept (server/tcmV3.js), newest first. Pressing one puts it on the page's maps, as the run button at the top does.
═══════════════════════════════════════════════════════════════════════════ */
function PastRuns({ runs, shown, onOpen, reload, isAdmin }) {
  const [all, setAll] = useState(false), [opening, setOpening] = useState(null), [sure, setSure] = useState(null);
  const open = async (r) => { setOpening(r.id); await onOpen(r); setOpening(null); };
  const remove = async (r) => {
    try { for (const id of r.ids || []) await base44.entities.RiskGridCache.delete(id); await reload(); } catch { /* still in the list */ }     // kept under its hour and as a snapshot
    setSure(null);
  };
  if (!runs) return <p>Loading the runs…</p>;
  if (!runs.length) return <p>No runs are kept for this area yet.</p>;
  return (
    <>
      <p>{`${runs.length} runs are kept. Opening one puts it on the map.`}</p>
      <table className="sf-table">
        <thead><tr><th>Run</th><th>Published</th><th /></tr></thead>
        <tbody>
          {(all ? runs : runs.slice(0, 12)).map((r, i) => (
            <tr key={r.id}>
              <td className="is-main">{runWhen(r.at)}{i === 0 ? ' (latest)' : ''}</td>
              <td>{r.generatedAt ? runWhen(r.generatedAt) : ''}</td>
              <td>
                {r.at === shown.getTime() ? 'On the map' : <button type="button" className="sf-link" disabled={!!opening} onClick={() => open(r)}>{opening === r.id ? 'Opening…' : 'Open'}</button>}
                {isAdmin && <>{' · '}{sure === r.id ? <><button type="button" className="sf-link is-bad" onClick={() => remove(r)}>Delete it</button>{' '}<button type="button" className="sf-link" onClick={() => setSure(null)}>Keep it</button></> : <button type="button" className="sf-link" onClick={() => setSure(r.id)}>Delete</button>}</>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {runs.length > 12 && <p><button type="button" className="sf-link" onClick={() => setAll((a) => !a)}>{all ? 'Show fewer' : `Show all ${runs.length}`}</button></p>}
    </>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   ADMIN DRAW CANVAS
   Transparent canvas overlay that captures freehand drawing and converts
   pixel paths to lat/lon arrays using the Leaflet projector's unproject().
═══════════════════════════════════════════════════════════════════════════ */
// ── Smoothing helpers ──────────────────────────────────────────────────────
// Ramer–Douglas–Peucker: thins a dense mouse-path to its essential corners
// so Chaikin has fewer points to subdivide and can't create false loops.
function rdp(pts, eps) {
  if (pts.length <= 2) return pts;
  let dmax = 0, idx = 0;
  const end = pts.length - 1;
  const dx = pts[end].x - pts[0].x, dy = pts[end].y - pts[0].y;
  const len = Math.hypot(dx, dy) || 1;
  for (let i = 1; i < end; i++) {
    const d = Math.abs(dy * pts[i].x - dx * pts[i].y + pts[end].x * pts[0].y - pts[end].y * pts[0].x) / len;
    if (d > dmax) { dmax = d; idx = i; }
  }
  if (dmax > eps) {
    const a = rdp(pts.slice(0, idx + 1), eps);
    const b = rdp(pts.slice(idx), eps);
    return [...a.slice(0, -1), ...b];
  }
  return [pts[0], pts[end]];
}
// Chaikin corner-cutting — each pass doubles vertices and rounds all corners.
// 6 passes gives glass-smooth bezier-like curves from any polygon.
function chaikinPts(pts, passes = 6) {
  let cur = pts;
  for (let p = 0; p < passes; p++) {
    const next = [];
    const n = cur.length;
    for (let i = 0; i < n; i++) {
      const a = cur[i], b = cur[(i + 1) % n];
      next.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
      next.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
    }
    cur = next;
  }
  return cur;
}
// Build a smooth closed canvas path using Catmull-Rom splines through pts.
function catmullRomPath(ctx, pts) {
  const n = pts.length;
  if (n < 2) return;
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
  }
}
// Convert an array of {x,y} pixel points to a smooth closed SVG path string
// using cubic Bézier curves through Catmull-Rom control points.
function smoothSvgPath(pts) {
  const n = pts.length;
  if (n < 2) return '';
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)} `;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const cp1x = (p1.x + (p2.x - p0.x) / 6).toFixed(1);
    const cp1y = (p1.y + (p2.y - p0.y) / 6).toFixed(1);
    const cp2x = (p2.x - (p3.x - p1.x) / 6).toFixed(1);
    const cp2y = (p2.y - (p3.y - p1.y) / 6).toFixed(1);
    d += `C${cp1x},${cp1y} ${cp2x},${cp2y} ${p2.x.toFixed(1)},${p2.y.toFixed(1)} `;
  }
  return d + 'Z';
}

function AdminDrawCanvas({ map, projector, color, borderColor, onShapeComplete }) {
  const canvasRef = useRef(null);
  const drawing = useRef(false);
  const pixelPts = useRef([]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const { x: w, y: h } = projector.size;
      canvas.width  = w;
      canvas.height = h;
    };
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [projector]);

  useEffect(() => {
    if (!map) return;
    map.dragging.disable();
    map.scrollWheelZoom.disable();
    return () => {
      try { map.dragging.enable(); map.scrollWheelZoom.enable(); } catch {}
    };
  }, [map]);

  const getXY = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const src = e.touches?.[0] || e;
    return { x: src.clientX - rect.left, y: src.clientY - rect.top };
  };

  const redraw = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const pts = pixelPts.current;
    if (pts.length < 3) return;
    // Live preview: Catmull-Rom through raw points — silky smooth while dragging
    ctx.beginPath();
    catmullRomPath(ctx, pts);
    ctx.closePath();
    ctx.globalAlpha = 0.32;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.globalAlpha = 0.88;
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.globalAlpha = 1;
  };

  const onDown = (e) => {
    e.preventDefault();
    drawing.current = true;
    const pt = getXY(e);
    if (pt) pixelPts.current = [pt];
  };
  const onMove = (e) => {
    if (!drawing.current) return;
    e.preventDefault();
    const pt = getXY(e);
    if (pt) { pixelPts.current.push(pt); redraw(); }
  };
  const onUp = (e) => {
    if (!drawing.current) return;
    drawing.current = false;
    e.preventDefault();
    const raw = pixelPts.current;
    if (raw.length > 4) {
      // 1. Thin the raw samples with RDP (epsilon = 3 px) to remove noise
      const simplified = rdp(raw, 3);
      // 2. Six passes of Chaikin corner-cutting → ultra-smooth polygon
      const smooth = chaikinPts(simplified, 6);
      // 3. Convert pixel → lat/lon for storage
      const latLngs = smooth.map(p => projector.unproject(p.x, p.y));
      onShapeComplete(latLngs, smooth);
    }
    pixelPts.current = [];
    const canvas = canvasRef.current;
    if (canvas) { const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, canvas.width, canvas.height); }
  };

  return (
    <canvas
      ref={canvasRef}
      style={{ position:'absolute', inset:0, zIndex:500, cursor:'crosshair', touchAction:'none' }}
      onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}
      onTouchStart={onDown} onTouchMove={onMove} onTouchEnd={onUp}
    />
  );
}

/* A region's runs, newest first, as [{ id (its key), at, …what the site keeps of it }]; asked again every 5 minutes while the page is on
   show. null: not read yet. */
function useV3Runs(region) {
  const [got, setGot] = useState({}), active = useSectionActive();
  const load = useCallback(async () => {
    const list = await listRunsFromDB(region);
    setGot((g) => ({ ...g, [region]: list.map((r) => ({ ...r, id: r.cacheKey, at: Date.parse(r.runISO || '') })).filter((r) => r.at).sort((a, b) => b.at - a.at) }));
  }, [region]);
  useEffect(() => {
    if (!active) return undefined;
    load();
    const id = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 5 * 60_000);
    return () => clearInterval(id);
  }, [load, active]);
  return [got[region] || null, load];
}

/* ═══════════════════════════════════════════════════════════════════════════
   HERO + STATUS BAR
═══════════════════════════════════════════════════════════════════════════ */
// TCMHero and DataStatusBar live in components/tcm/TCMHeroSection.jsx

// The TCM hamburger is gone; SiteNav in the layout handles navigation, and its
// menu was page links only (Home, Admin, TCM Lightning/Archive/Verification)
// which SiteNav's Forecast and Verification groups already carry.

/* ═══════════════════════════════════════════════════════════════════════════
   ROOT PAGE
═══════════════════════════════════════════════════════════════════════════ */
/* ─── Error Boundary ─────────────────────────────────────────────────────────
   Catches any render-time JS error and shows a recoverable error UI instead
   of a blank white page. Without this, ANY uncaught render error = blank page.
─────────────────────────────────────────────────────────────────────────── */
class WeatherPatternsErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { hasError: false, error: null }; }
  static getDerivedStateFromError(error) { return { hasError: true, error }; }
  componentDidCatch(error, info) { console.error('[WeatherPatterns] render error:', error, info); }
  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div style={{ minHeight: '100vh', background: '#0a0f1e', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <div style={{ maxWidth: 480, textAlign: 'center' }}>
          <div style={{ fontSize: '3rem', marginBottom: 16 }}>⚡</div>
          <h2 style={{ color: '#f1f5f9', fontFamily: "'DM Sans',sans-serif", fontSize: '1.2rem', fontWeight: 800, marginBottom: 8 }}>
            Weather Patterns failed to load
          </h2>
          <p style={{ color: '#64748b', fontSize: '0.82rem', marginBottom: 20, fontFamily: "'DM Sans',sans-serif", lineHeight: 1.6 }}>
            {this.state.error?.message || 'An unexpected error occurred.'}
          </p>
          <button
            onClick={() => { this.setState({ hasError: false, error: null }); }}
            style={{ padding: '10px 24px', borderRadius: 10, background: 'rgba(99,102,241,0.18)', border: '1px solid rgba(99,102,241,0.4)', color: '#818cf8', fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer', fontFamily: "'DM Sans',sans-serif" }}>
            Try again
          </button>
        </div>
      </div>
    );
  }
}

/**
 * The V3 engine's page: one of the four of TCM & MWUK (TCMOutlooks.jsx), on the frame they share.
 */
export default function TCMPage() {
  return (
    <WeatherPatternsErrorBoundary>
      <TCMThemeProvider>
        <TCMLogoProvider>
          <TCMPageContent />
        </TCMLogoProvider>
      </TCMThemeProvider>
    </WeatherPatternsErrorBoundary>
  );
}

function TCMPageContent() {
  const { t } = useTCMTheme();

  // Live regions: UK & Ireland and France, each with its own fetch and cache.
  const [region, setRegion] = useState('uk');
  // Prefetch the OTHER live region's latest run into the in-memory cache so the
  // first switch is instant (no DB round-trip felt by the user).
  useEffect(() => {
    const other = region === 'uk' ? 'fr' : 'uk';
    const id = setTimeout(() => { loadLatestTCMFromDB(other).catch(() => {}); }, 1200);
    return () => clearTimeout(id);
  }, [region]);
  const [riskType, setRiskType] = useState(() => { const h = readHashParams().get('h'); return RISK_TYPES.some(r => r.id === h) ? h : 'thunderstorm'; });
  // Anchor the page on the MOST RECENT 00/06/12/18 UTC run that has already
  // happened. Earlier code preferred today's 06Z even after 12Z/18Z had
  // passed, which caused the page to show a stale run by default.
  const [run, setRun] = useState(() => utcRunForDate(new Date()));
  const [refreshStartTime, setRefreshStartTime] = useState(null); // set on admin refresh, clears filters Day1
  const [isAdmin, setIsAdmin] = useState(false);
  const [outlookEnabled, setOutlookEnabled] = useState(true);
  // Admin drawn outlooks
  const [showDrawTool, setShowDrawTool] = useState(false);
  const [drawShapes, setDrawShapes] = useState([]); // { riskLevel, color, points, label }
  const [activeDrawLevel, setActiveDrawLevel] = useState('Slight');
  const [drawMode, setDrawMode] = useState(false); const [drawOpacity, setDrawOpacity] = useState(0.85); const [showImpactedModal, setShowImpactedModal] = useState(false);
  const [savedOutlooks, setSavedOutlooks] = useState([]); // from DB
  const [outlookLabel, setOutlookLabel] = useState('');
  const [savingOutlook, setSavingOutlook] = useState(false);
  const [drawOutlookDayIdx, setDrawOutlookDayIdx] = useState(0);
  const [editingOutlookId, setEditingOutlookId] = useState(null);   // id of record being edited, or null for new
  const [activeViewMode, setActiveViewMode] = useState(() => readHashParams().get('view')); // mirrors MainMapSection viewMode
  // Extended outlook fields
  const [outlookDescription, setOutlookDescription] = useState('');
  const [outlookOverallRisk, setOutlookOverallRisk] = useState('');
  const [outlookPeakWindow, setOutlookPeakWindow] = useState('');
  const [outlookThunderstormOverview, setOutlookThunderstormOverview] = useState('');
  const [outlookForecastType, setOutlookForecastType] = useState('initial'); // 'initial' | 'update'
  const DEFAULT_PEAK_24H_WP = [
    { time: '00:00', label: 'Midnight', risk_level: 'No Risk', activity: 0 },
    { time: '03:00', label: '3am',      risk_level: 'No Risk', activity: 0 },
    { time: '06:00', label: '6am',      risk_level: 'No Risk', activity: 0 },
    { time: '09:00', label: '9am',      risk_level: 'No Risk', activity: 0 },
    { time: '12:00', label: 'Noon',     risk_level: 'No Risk', activity: 0 },
    { time: '15:00', label: '3pm',      risk_level: 'No Risk', activity: 0 },
    { time: '18:00', label: '6pm',      risk_level: 'No Risk', activity: 0 },
    { time: '21:00', label: '9pm',      risk_level: 'No Risk', activity: 0 },
  ];
  const [outlookPeak24h, setOutlookPeak24h] = useState(DEFAULT_PEAK_24H_WP);

  const { data: newestData, setData: setNewestData, loading, setLoading, progress, setProgress, error: dataError, retry: retryFetch } = useTCMData({
    region, run
  });
  /* an earlier run picked stays on show whatever arrives meanwhile (its maps; null: the latest is followed) */
  const [pastRun, setPastRun] = useState(null);
  const data = pastRun || newestData;
  const setData = useCallback((d) => { setPastRun(null); setNewestData(d); }, [setNewestData]);
  useEffect(() => { setPastRun(null); }, [region]);
  /* the run on show, named by its own time */
  const shownRun = useMemo(() => runOf(data, run), [data, run]);
  /* it as maps (lib/tcmApp.js), and the day on show: a date, kept from run to run, or its number (what the admin's tools and links from
     before 25 Dec 2026 go by). None asked for, or one this run does not have: today, or the run's first day */
  const v3 = useMemo(() => (data?.grid?.length ? v3Of(data) : null), [data]);
  const [asked, setAsked] = useState(() => readHashParams().get('d'));
  const setDayIdx = (i) => setAsked(String(i));
  const dayIdx = useMemo(() => {
    if (/^\d$/.test(asked || '')) return v3 ? Math.min(Number(asked), v3.days.length - 1) : Number(asked);
    const of = (x) => (v3 ? v3.days.findIndex((d) => d.date === x) : -1), i = of(asked);
    return i >= 0 ? i : Math.max(0, of(londonDay(Date.now())));
  }, [v3, asked]);
  /* another run on the maps, with the day that was on show if it has it */
  const showRun = (payload) => {
    if (v3?.days[dayIdx]) setAsked(v3.days[dayIdx].date);
    setPastRun(newestData && runOf(newestData, run).getTime() === runOf(payload, run).getTime() ? null : payload);
  };
  const openRun = async (r) => {
    const payload = loadRunFromCache(region, new Date(r.runISO)) || await loadRunByKeyFromDB(r.cacheKey);
    if (payload) showRun(payload);
    return !!payload;
  };

  useEffect(() => {isCurrentUserAdmin().then(setIsAdmin);}, []);
  // Load admin-drawn outlooks — show from localStorage immediately, then refresh from DB
  useEffect(() => {
    let cancelled = false;
    // Phase 1: Show from localStorage immediately (instant, no network)
    let hasLSData = false;
    try {
      const lsCached = JSON.parse(localStorage.getItem(`tcm_drawn_outlooks_${region}`) || 'null');
      if (Array.isArray(lsCached) && lsCached.length > 0 && !cancelled) {
        setSavedOutlooks(lsCached);
        hasLSData = true;
      }
    } catch {}
    // Phase 2: Refresh from DB — only update state if DB returns actual rows
    (async () => {
      try {
        const rows = await Promise.race([listAdminDrawnOutlooks(region), new Promise(res => setTimeout(() => res(null), 8000))]);
        if (!cancelled && Array.isArray(rows) && rows.length > 0) {
          setSavedOutlooks(rows);
        } else if (!cancelled && !hasLSData) {
          // Phase 3: Nothing in full list or LS — try the latest-sentinel as last resort
          // This covers first-time visitors on a new browser
          const latest = await loadLatestAdminOutlookFromDB(region);
          if (!cancelled && latest) {
            setSavedOutlooks([latest]);
          }
        }
      } catch { /* DB unavailable — LS data already shown */ }
    })();
    return () => { cancelled = true; };
  }, [region]);
  useEffect(() => {try {localStorage.setItem('tcm_region', region);} catch {}}, [region]);
  useEffect(() => { pruneOldRuns(); pruneOldForecastRuns(); for (const reg of Object.keys(REGIONS)) { const c = loadCachedTCM(reg); if (c && !isValidCache(c, reg)) { try { localStorage.removeItem(tcmCacheKey(reg)); } catch {} } } }, []);

  // Auto-advance to the latest UTC run whenever a new one comes online (every
  // 6 hours: 00/06/12/18 UTC). Keeps the page on the freshest model output
  // without user interaction.
  useEffect(() => {
    const id = setInterval(() => {
      const n = utcRunForDate(new Date());
      if (n.getTime() !== run.getTime()) setRun(n);
    }, 60 * 1000);
    return () => clearInterval(id);
  }, [run]);

  // NOTE: The scheduled 6-hourly background fetch has been intentionally removed.
  // Data is only refreshed when the admin clicks "Run Model" (handleRerun below).
  // Regular users always see the most recent admin-approved run loaded from
  // localStorage or the DB — never auto-triggered Open-Meteo fetches.

  /* each day by the calendar: the first day of a run made yesterday afternoon is yesterday, not today */
  const dayNameOf = (x) => { const k = Math.round((new Date(x).setHours(12, 0, 0, 0) - new Date().setHours(12, 0, 0, 0)) / 86400_000); return k === 0 ? 'Today' : k === 1 ? 'Tomorrow' : k === -1 ? 'Yesterday' : x.toLocaleDateString(undefined, { weekday: 'long' }); };
  const dayLabels = [0, 1, 2].map((d) => {
    const x = new Date(shownRun);x.setDate(x.getDate() + d);
    return dayNameOf(x);
  });

  const [runStatus, setRunStatus] = useState(null); // null | 'running' | 'done' | 'error'
  const [lastRunInfo, setLastRunInfo] = useState(null); // { time, region, points }

  const handleRerun = async () => {
    if (!isAdmin) { alert('Manual model run is restricted to administrators.'); return; }

    // Clear any stuck in-flight marker
    _bgRefreshInFlight.delete(region);

    // Record when the admin pressed refresh — Day 1 will only show data from this time forward
    const refreshedAt = new Date();
    setRefreshStartTime(refreshedAt);

    setData(null);
    setLoading(true);
    setProgress(0);
    setRunStatus('running');
    setDayIdx(0);   // a fresh run starts at Day 1

    try {
      // Force-fetch fresh data from the canonical Open-Meteo Ensemble endpoint.
      // runTCM(force:true) fetches live data, saves to localStorage, and returns the payload.
      // maxDay:2 ⇒ the full 3-day outlook in ONE run. Each model is fetched only
      // for the days it feeds (Day 1 = 6 models, Day 2 = 4, Day 3 = 3), so the run
      // stays light enough to repeat twice a day inside the Open-Meteo free tier.
      const payload = await runTCM({ region, run, onProgress: setProgress, force: true, maxDay: 2 });

      if (!payload?.grid?.length) throw new Error('Model run returned empty grid — try again');
      const made = runOf(payload, run);

      // 1. Save to localStorage cache so this user sees it instantly on reload
      saveRunToCache(region, made, payload);
      setLastFetch(region, Date.now());

      // 2. Render NOW — the moment the data is ready. The DB publish (step 3)
      //    happens AFTER this so a slow or hung network write can never leave the
      //    button stuck on "Running Model…" at 100% with a finished map behind
      //    it. That ordering was the "reaches 100% then nothing happens" symptom.
      setData(payload);
      setLoading(false);
      setProgress(1);
      setRunStatus('done');
      setLastRunInfo({
        time: new Date().toISOString(),
        region: (REGIONS[region] ?? {}).label ?? region,
        points: payload.grid.length,
        runLabel: fmtRun(made),
        dbSaved: null,            // pending — updated by the publish below
        dbSaveError: null,
      });

      // 3. Publish to DB (RiskGridCache) so ALL users get this run on their next
      //    page load. Non-blocking for the UI: the map is already up. The payload
      //    is slimmed inside saveTCMRunToDB so the write reliably lands. One retry
      //    rides out a transient backend hiccup. We report the outcome honestly.
      setSaveMsg({ ok: true, text: 'Publishing to all devices…' });
      (async () => {
        let dbSaved = false;
        let dbSaveError = null;
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            await saveTCMRunToDB(region, made, payload);
            dbSaved = true;
            console.info(`[TCM] Admin run published — ${made.toISOString()} (${payload.grid.length} pts)`);
            break;
          } catch (dbErr) {
            dbSaveError = dbErr?.message || String(dbErr);
            console.warn(`[TCM] DB publish attempt ${attempt} failed:`, dbSaveError);
            if (attempt < 2) await new Promise(r => setTimeout(r, 1500));
          }
        }
        setLastRunInfo(prev => ({ ...(prev || {}), dbSaved, dbSaveError }));
        setSaveMsg(dbSaved
          ? { ok: true, text: `Published ${fmtRun(made)} to all devices · ${payload.grid.length} pts` }
          : { ok: false, text: `Publish failed: ${dbSaveError || 'DB write failed'} — saved on this device. Use “Save & Publish” to retry.` });
      })();

    } catch (err) {
      setLoading(false);
      setProgress(0);
      setRunStatus('error');
      console.error('[TCM] Admin model run failed:', err);
    }
  };

  // ── Manual "Save / Publish" ────────────────────────────────────────────────
  // Re-publishes the CURRENTLY loaded run to the DB on demand, independent of a
  // fresh model run. Useful when the automatic publish at the end of a run hit a
  // transient error, or when an admin wants to (re)push the run that's on screen
  // so every other device/browser picks it up. Saves to localStorage too so this
  // browser's instant-load cache matches what was published.
  const [savingRun, setSavingRun] = useState(false);
  const [saveMsg, setSaveMsg] = useState(null); // {ok:boolean, text:string}
  const handleManualSave = async () => {
    if (!isAdmin) { alert('Saving runs is restricted to administrators.'); return; }
    if (!data?.grid?.length) { setSaveMsg({ ok: false, text: 'No run loaded to save — run the model first.' }); return; }
    setSavingRun(true);
    setSaveMsg(null);
    try {
      // Keep this browser's caches current with what we publish.
      const made = runOf(data, run);
      saveRunToCache(region, made, data);
      setLastFetch(region, Date.now());

      // Publish to the DB (slimmed inside saveTCMRunToDB) so every device sees it.
      // One retry on failure to ride out a transient backend hiccup.
      let lastErr = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          await saveTCMRunToDB(region, made, data);
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
          if (attempt < 2) await new Promise(r => setTimeout(r, 1500));
        }
      }
      if (lastErr) throw lastErr;

      setSaveMsg({ ok: true, text: `Published ${fmtRun(made)} to all devices · ${data.grid.length} pts` });
      setLastRunInfo(prev => ({
        ...(prev || {}),
        time: new Date().toISOString(),
        region: (REGIONS[region] ?? {}).label ?? region,
        points: data.grid.length,
        runLabel: fmtRun(made),
        dbSaved: true,
        dbSaveError: null,
      }));
    } catch (err) {
      console.error('[TCM] Manual save/publish failed:', err);
      setSaveMsg({ ok: false, text: `Publish failed: ${err?.message || 'unknown error'} — data is still saved on this device.` });
    } finally {
      setSavingRun(false);
    }
  };

  // ── Continue to the next forecast day ──────────────────────────────────────
  // Extends the current partial run by one day WITHOUT any new network calls,
  // by re-scoring the raw data already fetched (payload._rawById) via
  // continueTCM. Renders the new day on the map immediately. Disabled once
  // Day 4 (maxDay === 3) is reached — there is nowhere further to continue.
  const [continuing, setContinuing] = useState(false);
  const canContinue = isAdmin
    && !!data?.grid?.length
    && typeof data?.maxDay === 'number'
    && data.maxDay < 2
    && !!data?.bbox
    && data?.runStartMs != null;   // bbox + run present ⇒ continueTCM can re-fetch the next day

  const handleContinue = async () => {
    if (!isAdmin) { alert('Continue is restricted to administrators.'); return; }
    if (!canContinue || continuing || loading) return;

    const nextDay = Math.min(3, (data.maxDay ?? 0) + 1);
    setContinuing(true);
    setProgress(0);
    setRunStatus('running');

    try {
      // Pure CPU re-score of the already-fetched raw data for the wider day
      // range — no Open-Meteo request is made here.
      const extended = await continueTCM({
        payload: data,
        toDay:   nextDay,
        onProgress: setProgress,
      });

      if (!extended?.grid?.length) throw new Error('Continue produced no grid');

      // Persist locally and render immediately, then publish to the DB in the
      // background so a slow write never freezes the UI at 100%.
      extended.region = region;
      extended.run = shownRun.toISOString();
      saveRunToCache(region, shownRun, extended);

      setData(extended);
      setDayIdx(nextDay);          // jump the map to the day we just revealed
      setProgress(1);
      setRunStatus('done');
      setLastRunInfo(prev => ({
        ...(prev || {}),
        time:   new Date().toISOString(),
        region: (REGIONS[region] ?? {}).label ?? region,
        points: extended.grid.length,
        runLabel: fmtRun(shownRun),
        daysAvailable: extended.daysAvailable,
        dbSaved: null,
        dbSaveError: null,
      }));

      setSaveMsg({ ok: true, text: `Publishing Day ${nextDay + 1}…` });
      (async () => {
        let dbSaved = false;
        let dbSaveError = null;
        for (let attempt = 1; attempt <= 2; attempt++) {
          try {
            await saveTCMRunToDB(region, shownRun, extended);
            dbSaved = true;
            console.info(`[TCM] Continue → Day ${nextDay + 1} published (${extended.grid.length} pts)`);
            break;
          } catch (dbErr) {
            dbSaveError = dbErr?.message || String(dbErr);
            console.warn(`[TCM] Continue publish attempt ${attempt} failed:`, dbSaveError);
            if (attempt < 2) await new Promise(r => setTimeout(r, 1500));
          }
        }
        setLastRunInfo(prev => ({ ...(prev || {}), dbSaved, dbSaveError }));
        setSaveMsg(dbSaved
          ? { ok: true, text: `Published Day ${nextDay + 1} to all devices · ${extended.grid.length} pts` }
          : { ok: false, text: `Publish failed: ${dbSaveError || 'DB write failed'} — saved on this device. Use “Save & Publish” to retry.` });
      })();
    } catch (err) {
      setRunStatus('error');
      console.error('[TCM] Continue failed:', err);
      // If the raw data wasn't retained (e.g. an old cache), fall back to a
      // full re-fetch of all days so the user still gets the later days.
      if (err?.code === 'NO_RAW') {
        try {
          setLoading(true);
          const full = await runTCM({ region, run, onProgress: setProgress, force: true, maxDay: 2 });
          saveRunToCache(region, runOf(full, run), full);
          try { await saveTCMRunToDB(region, runOf(full, run), full); } catch {}
          setData(full);
          setDayIdx(Math.min(3, (data.maxDay ?? 0) + 1));
          setRunStatus('done');
        } catch (e2) {
          console.error('[TCM] Continue full-refetch fallback failed:', e2);
          setRunStatus('error');
        } finally {
          setLoading(false);
        }
      }
    } finally {
      setContinuing(false);
    }
  };

  /* ── what is on show (25 Dec 2026: the page is laid out on components/tcm/stormFrame.jsx, as the other three models are) ── */
  const { dark } = useStormPage();
  const [style, setStyle] = useMapStyle();
  const [hover, setHover] = useState(null);
  const [pick, setPick] = useState(null);                  // the place that was pressed: { lat, lon }
  const [runs, reloadRuns] = useV3Runs(region);
  const [france, setFrance] = useState(false);             // whether France has a run to show; an admin can make one
  useEffect(() => { listRunsFromDB('fr').then((l) => setFrance(l.length > 0)); }, []);
  const areas = isAdmin || france ? [V3_AREAS.uk, V3_AREAS.fr] : [V3_AREAS.uk], area = V3_AREAS[region];
  const day = v3?.days[dayIdx] || null, summary = data?.summary?.[dayIdx] || null;
  /* the section open below the map (links from before 25 Dec 2026 call three of them by other names) */
  const [tab, setTab] = useState(() => {
    const p = readHashParams(), x = p.get('tab');
    return { overview: 'days', archive: 'runs' }[x] || (['days', 'maps', 'lightning', 'runs', 'admin'].includes(x) ? x : !x && p.get('view') ? 'maps' : 'about');
  });
  useEffect(() => { writeHashParams({ d: day?.date, h: riskType, tab }); }, [day?.date, riskType, tab]);
  /* lightning strikes over the map: on or off, and which (kept for the next visit) */
  const [showLightning, setShowLightning] = useState(() => { try { return localStorage.getItem('wp_strikes_on') === '1'; } catch { return false; } });
  const [strikeSpan, setStrikeSpan] = useState(() => { try { const v = localStorage.getItem('wp_strike_span'); return SPANS.some((x) => x.id === v) ? v : 'today'; } catch { return 'today'; } });
  useEffect(() => { try { localStorage.setItem('wp_strikes_on', showLightning ? '1' : '0'); localStorage.setItem('wp_strike_span', strikeSpan); } catch { /* blocked */ } }, [showLightning, strikeSpan]);
  const strikeTime = useMemo(() => ({ day: day?.date || ukDay(Date.now()) }), [day?.date]);
  const strikes = useStormStrikes({ on: showLightning, span: strikeSpan, map: strikeTime, region: region === 'fr' ? 'europe' : 'uk' }), strikeText = strikeWords(strikes, strikeSpan);

  // Keyboard: press 1 / 2 / 3 to jump between forecast days (ignored in inputs).
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.key === '1' || e.key === '2' || e.key === '3') && v3?.days[Number(e.key) - 1]) setDayIdx(Number(e.key) - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [v3]);

  const making = runStatus === 'running', score = v3 ? v3.scoreOf(dayIdx, riskType) : 0, level = v3 ? levelOfScore(score) : null;
  const title = !v3 ? (making ? 'Making a new run…' : loading ? 'Loading the latest run…' : dataError ? 'TCM V3 could not be loaded' : `No TCM V3 run for ${area.name} yet`)
    : level ? `${level.word} ${HAZARD_WORD[riskType]} risk` : `No ${HAZARD_WORD[riskType]} risk`;
  const layerGroups = [{ name: 'Highest · whole day', items: V3_HAZARDS.map((h) => { const l = v3 && levelOfScore(v3.scoreOf(dayIdx, h.id)); return { key: h.id, label: h.name, value: v3 ? (l ? l.word : 'None') : '…', colour: l ? l.colour : null }; }) }];
  const share = summary?.totalCells ? (100 * summary.stormyCells) / summary.totalCells : 0, gust = summary?.ranges?.gust;
  const top = () => window.scrollTo({ top: 0, behavior: 'smooth' });

  return (
    <Frame>
      <div className="sf-screen">
        <Bar outlook="storm" europe={region === 'fr'} acts={<Act icon={Zap} on={showLightning} title="Lightning strikes over the map" onClick={() => setShowLightning((v) => !v)}>Lightning</Act>}>
          <Areas areas={areas} area={region} onPick={(id) => { setRegion(id); setPick(null); setHover(null); }} />
          <Sep />
          <RunField runs={runs || []} value={pastRun ? runs?.find((r) => r.at === shownRun.getTime())?.id ?? 'other' : null} at={shownRun.getTime()}
            onPick={(id) => { const r = id && runs?.find((x) => x.id === id); if (r) openRun(r); else setPastRun(null); }} />
          <Field label="Layer" value={V3_HAZARDS.find((h) => h.id === riskType).name} kind="is-layer" list>{(close) => <Layers groups={layerGroups} current={riskType} onPick={(k) => { setRiskType(k); close(); }} />}</Field>
        </Bar>

        <div className="sf-side">
          <Title colour={!v3 ? null : level ? level.colour : '#94a3b8'} head={title} when={day && `${dayLong(day.date)} · whole day`}>
            {!v3 ? (dataError ? <Say kind="is-bad">{dataError} <button type="button" className="sf-link" onClick={() => retryFetch()}>Try again</button></Say> : !loading && <Say>The model runs twice a day.</Say>) : (
              <>
                {level ? <Say><b>{Math.round(score)}</b> <span>the highest score, out of 100</span></Say> : <Say>No wider area reaches the lowest level.</Say>}
                {riskType === 'thunderstorm' && share > 0 && <Say><b>{share < 1 ? 'Under 1%' : `${Math.round(share)}%`}</b> <span>of the area could see a storm</span></Say>}
                {riskType === 'thunderstorm' && share > 0 && gust?.max > 0 && <Say><b>{`${Math.round(gust.max)} mph`}</b> <span>gusts there when storms are likeliest</span></Say>}
                {data.source === 'ai-fallback' && <Say kind="is-warn">Made by an AI forecast, because the models could not be reached.</Say>}
                {pastRun && <Past at={shownRun.getTime()} onLatest={() => setPastRun(null)} />}
              </>
            )}
          </Title>
          <Layers groups={layerGroups} current={riskType} onPick={setRiskType} />
        </div>

        <div className="sf-stage">
          <V3Map area={area} v3={v3} day={dayIdx} hazard={riskType} style={style} dark={dark} strikes={strikes} pick={pick} onPick={setPick} onHover={setHover} />
          {!v3 && <div className="sf-empty"><div>{loading || making ? <Loader2 className="animate-spin" /> : <Database />}<b>{making ? `Making a new run: ${Math.round(progress * 100)}%` : title}</b></div></div>}
          {v3 && making && <div className="sf-busy" role="status"><Loader2 className="animate-spin" aria-hidden="true" />{`Making a new run: ${Math.round(progress * 100)}%`}</div>}
          {hover ? <div className="sf-under">{`${levelOfScore(hover.v)?.word || 'None'} · ${Math.round(hover.v)} out of 100`}</div> : v3 && !pick && <div className="sf-under">Click the map for a place’s three days</div>}
          {v3 && pick && <Spot title={pick.name || nearTown(pick)} sub={placeOf(pick)} onClose={() => setPick(null)}><V3Place v3={v3} pick={pick} /></Spot>}
        </div>

        <div className="sf-keys">
          <Key name={V3_HAZARDS.find((h) => h.id === riskType).name} items={keyOfV3} unit={`from a score of ${V3_STARTS[0]}`} />
          <StyleSeg value={style} onPick={setStyle} />
          {showLightning && (
            <div className="sf-row is-wide">
              <Zap className="sf-bolt" aria-hidden="true" />
              <span role="status"><b>{strikeText.count}</b> <span>{strikeText.when}</span></span>
              <Seg label="Which strikes" items={SPANS} value={strikeSpan} onPick={setStrikeSpan} />
              {strikes?.t.length > 1 && <span className="sf-shades"><span>earliest</span>{SHADES.map((c) => <i key={c} style={{ background: c }} />)}<span>latest</span></span>}
            </div>
          )}
        </div>

        <div className="sf-dock">
          <div className="sf-dayrow">
            <Days days={(v3?.days || []).map((d, i) => { const l = levelOfScore(v3.scoreOf(i, riskType)); return { key: d.date, label: dayShort(d.date), word: l ? l.word : 'None', colour: l ? l.colour : 'var(--sf-track)', on: i === dayIdx }; })} onPick={(d) => setAsked(d.key)} />
          </div>
        </div>
      </div>

      <More tabs={[['about', 'About this map'], ['days', 'Day by day'], ['maps', 'More maps & pictures'], ['lightning', 'Lightning check'], ['runs', 'Past runs'], ...(isAdmin ? [['admin', 'Admin']] : [])]} tab={tab} setTab={setTab}>
        {tab === 'about' && <V3Words hazard={riskType} levels={RISK_DESCRIPTIONS_PER_RISK[riskType]} run={v3} />}
        {tab === 'days' && (v3 ? <V3Days v3={v3} day={dayIdx} hazard={riskType} region={region} onPlace={(p) => { setPick(p); top(); }} /> : <p>{title}</p>)}
        {tab === 'maps' && (
          <div className="sf-old">
            <MainMapSection data={data || { grid: [] }} region={region} riskType={riskType} dayIdx={dayIdx} run={shownRun} onClickPoint={([lat, lon]) => { setPick({ lat, lon }); top(); }} summary={summary}
              refreshStartTime={refreshStartTime} savedOutlooks={savedOutlooks} onViewModeChange={setActiveViewMode} isAdmin={isAdmin}
              showLightning={showLightning} setShowLightning={setShowLightning} strikeSpan={strikeSpan} setStrikeSpan={setStrikeSpan} />
            {activeViewMode === 'admin-outlook' && savedOutlooks.map((o, i) => {
              const x = o.data;
              if (!x) return null;
              const isNew = (y) => (y.forecastType || y.data?.forecastType || 'initial') === 'initial';
              const hours = x.peak_24h?.length === 8 && x.peak_24h.some((s) => s.risk_level !== 'No Risk' || s.activity > 0) ? x.peak_24h : null;
              if (!x.description && !x.overall_risk && !x.peak_window && !x.thunderstorm_overview && !hours && !isAdmin) return null;
              const edit = () => {
                setDrawShapes(x.shapes || []); setOutlookLabel(x.label || ''); setOutlookForecastType(x.forecastType || 'initial'); setOutlookDescription(x.description || '');
                setOutlookOverallRisk(x.overall_risk || ''); setOutlookPeakWindow(x.peak_window || ''); setOutlookThunderstormOverview(x.thunderstorm_overview || '');
                setOutlookPeak24h(x.peak_24h?.length === 8 ? x.peak_24h : DEFAULT_PEAK_24H_WP);
                // Set the day to match the outlook's date
                if (x.isoDate && run) setDrawOutlookDayIdx(Math.max(0, Math.min(6, Math.round((new Date(`${x.isoDate}T00:00:00Z`).getTime() - new Date(run).setHours(0, 0, 0, 0)) / 86400_000))));
                setEditingOutlookId(o.id || null); setTab('admin'); setShowDrawTool(true);       // the draw tool is in the Admin section
                setTimeout(() => document.querySelector('[data-draw-tool]')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 160);
              };
              const remove = async () => {
                if (!window.confirm(`Delete "${x.label || 'this outlook'}"? This cannot be undone.`)) return;
                try { await deleteAdminDrawnOutlook(o.id, o.cacheKey, region); setSavedOutlooks((prev) => prev.filter((_, k) => k !== i)); } catch (e) { alert('Delete failed: ' + (e?.message || 'unknown error')); }
              };
              return (
                <article key={o.cacheKey || i}>
                  <h3>{x.label || 'Drawn outlook'}</h3>
                  <p className="is-small">
                    {isNew(o) ? 'First forecast' : `Update ${savedOutlooks.slice(0, i + 1).filter((y) => !isNew(y)).length}`}{x.isoDate && ` · ${dayLong(x.isoDate)}`}
                    {isAdmin && <>{' · '}<button type="button" className="sf-link" onClick={edit}>Edit</button>{' · '}<button type="button" className="sf-link is-bad" onClick={remove}>Delete</button></>}
                  </p>
                  {x.description && <p style={{ whiteSpace: 'pre-wrap' }}>{x.description}</p>}
                  {(x.overall_risk || x.peak_window || x.thunderstorm_overview) && (
                    <table className="sf-table"><tbody>
                      {[['Overall risk', x.overall_risk], ['Most active', x.peak_window], ['Thunderstorms', x.thunderstorm_overview]].filter(([, v]) => v).map(([k, v]) => <tr key={k}><td className="is-main">{k}</td><td>{v}</td></tr>)}
                    </tbody></table>
                  )}
                  {hours && <table className="sf-table"><thead><tr><th />{hours.map((s) => <th key={s.time}>{s.time}</th>)}</tr></thead><tbody><tr><td className="is-main">Risk</td>{hours.map((s) => <td key={s.time}>{s.risk_level === 'No Risk' ? 'None' : riskName(s.risk_level)}</td>)}</tr><tr><td className="is-main">Activity</td>{hours.map((s) => <td key={s.time}>{`${s.activity}%`}</td>)}</tr></tbody></table>}
                </article>
              );
            })}
          </div>
        )}
        {tab === 'lightning' && (
          <div className="sf-old">
            <TCMLightningVerification data={data} region={region} dayIdx={dayIdx} riskType={riskType} outlookEnabled={outlookEnabled} setOutlookEnabled={setOutlookEnabled} isAdmin={isAdmin} />
          </div>
        )}
        {tab === 'runs' && <><h2>Past runs</h2><PastRuns runs={runs} shown={shownRun} onOpen={async (r) => { if (await openRun(r)) top(); }} reload={reloadRuns} isAdmin={isAdmin} /></>}
        {tab === 'admin' && isAdmin && (
            <div className="sf-old" style={{ display:'flex', flexDirection:'column', gap:14 }}>
              {/* Self-host data source — admin-only, saves for this session */}
              <OMDataSourcePanel />
              {/* Run controls */}
              <Card style={{ padding:'14px 16px', position:'relative', zIndex:100, overflow:'visible' }}>
                <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:12, flexWrap:'wrap' }}>
                  <Database style={{ width:13, height:13, color:t.textMuted }} />
                  <span style={{ fontSize:'0.7rem', fontWeight:800, color:t.textMuted, textTransform:'uppercase', letterSpacing:'0.08em' }}>Model Control</span>
                  {refreshStartTime && dayIdx === 0 && (
                    <span style={{ fontSize:'0.62rem', color:'#f59e0b', fontFamily:"'DM Mono',monospace", background:'rgba(245,158,11,0.1)', border:'1px solid rgba(245,158,11,0.25)', padding:'2px 7px', borderRadius:5 }}>
                      Day 1 showing from {refreshStartTime.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})} UTC
                    </span>
                  )}
                </div>
                <div style={{ display:'flex', gap:8, flexWrap:'wrap', alignItems:'center' }}>
                  <button onClick={handleRerun} disabled={loading || runStatus==='running'}
                    style={{ padding:'9px 15px', borderRadius:10, background:runStatus==='done'?'rgba(34,197,94,0.16)':runStatus==='error'?'rgba(239,68,68,0.16)':'rgba(99,102,241,0.14)', border:`1px solid ${runStatus==='done'?'rgba(34,197,94,0.45)':runStatus==='error'?'rgba(239,68,68,0.45)':'rgba(99,102,241,0.35)'}`, color:runStatus==='done'?'#22c55e':runStatus==='error'?'#f87171':'#818cf8', fontSize:'0.78rem', fontWeight:800, cursor:(loading||runStatus==='running')?'wait':'pointer', display:'flex', alignItems:'center', gap:7, opacity:(loading||runStatus==='running')?0.7:1 }}>
                    {(loading||runStatus==='running')
                      ? <><Loader2 className="animate-spin" style={{width:14,height:14}}/> Running Model…</>
                      : runStatus==='done'
                      ? <><CheckCircle style={{width:14,height:14}}/> Model Run Complete</>
                      : runStatus==='error'
                      ? <><AlertTriangle style={{width:14,height:14}}/> Run Failed — Retry</>
                      : <><Play style={{width:14,height:14}}/> Run Model</>}
                  </button>
                  {canContinue && (
                    <button onClick={handleContinue} disabled={continuing || loading || runStatus==='running'}
                      style={{ padding:'9px 15px', borderRadius:10, background:'rgba(16,185,129,0.14)', border:'1px solid rgba(16,185,129,0.4)', color:'#10b981', fontSize:'0.78rem', fontWeight:800, cursor:(continuing||loading)?'wait':'pointer', display:'flex', alignItems:'center', gap:7, opacity:(continuing||loading)?0.7:1 }}>
                      {continuing
                        ? <><Loader2 className="animate-spin" style={{width:14,height:14}}/> Computing Day {Math.min(4,(data?.maxDay ?? 0) + 2)}…</>
                        : <><Play style={{width:14,height:14}}/> Continue → Day {Math.min(4,(data?.maxDay ?? 0) + 2)}</>}
                    </button>
                  )}
                  {!!data?.grid?.length && (
                    <button onClick={handleManualSave} disabled={savingRun || loading || runStatus==='running'}
                      style={{ padding:'9px 15px', borderRadius:10, background:'rgba(56,189,248,0.14)', border:'1px solid rgba(56,189,248,0.4)', color:'#38bdf8', fontSize:'0.78rem', fontWeight:800, cursor:(savingRun||loading)?'wait':'pointer', display:'flex', alignItems:'center', gap:7, opacity:(savingRun||loading)?0.7:1 }}>
                      {savingRun
                        ? <><Loader2 className="animate-spin" style={{width:14,height:14}}/> Publishing…</>
                        : <><Save style={{width:14,height:14}}/> Save &amp; Publish</>}
                    </button>
                  )}
                  <button onClick={() => setShowDrawTool(v => !v)}
                    style={{ padding:'9px 15px', borderRadius:10, background:showDrawTool?'rgba(245,158,11,0.18)':'rgba(245,158,11,0.08)', border:`1px solid ${showDrawTool?'rgba(245,158,11,0.5)':'rgba(245,158,11,0.25)'}`, color:showDrawTool?'#f59e0b':'#d97706', fontSize:'0.78rem', fontWeight:800, cursor:'pointer', display:'flex', alignItems:'center', gap:7 }}>
                    <PenLine style={{width:14,height:14}}/> {showDrawTool ? 'Close Draw Tool' : 'Draw Outlook'}
                  </button>
                </div>
                {!!data?.daysAvailable && (
                  <div style={{ fontSize:'0.62rem', color:t.textMuted, fontFamily:"'DM Mono',monospace", marginTop:10 }}>
                    {data.daysAvailable >= 3 ? 'All 3 days computed' : `Days 1–${data.daysAvailable} computed · Continue for more`}
                  </div>
                )}
                {lastRunInfo && (
                  <div style={{ fontSize:'0.62rem', color: lastRunInfo.dbSaved === false ? '#f59e0b' : t.textMuted, fontFamily:"'DM Mono',monospace", marginTop:4 }}>
                    Last run: {lastRunInfo.runLabel} · {lastRunInfo.points} pts · {lastRunInfo.dbSaved === false ? `saved locally only — NOT published (${lastRunInfo.dbSaveError || 'DB write failed'})` : 'saved to DB'}
                  </div>
                )}
                {saveMsg && (
                  <div style={{ fontSize:'0.62rem', color: saveMsg.ok ? '#22c55e' : '#f59e0b', fontFamily:"'DM Mono',monospace", marginTop:4, maxWidth:520 }}>
                    {saveMsg.text}
                  </div>
                )}
              </Card>
        {isAdmin && showDrawTool && (() => {
          const DRAW_LEVELS = [
            { level:'Very Low', color:'rgba(34,139,87,0.65)', border:'#22884f', fill:'rgba(34,139,87,0.35)' },
            { level:'Low', color:'rgba(34,170,82,0.70)', border:'#22aa52', fill:'rgba(34,170,82,0.40)' },
            { level:'Marginal', color:'rgba(202,138,4,0.75)', border:'#a3760a', fill:'rgba(202,138,4,0.45)' },
            { level:'Slight', color:'rgba(234,88,12,0.75)', border:'#c2410c', fill:'rgba(234,88,12,0.45)' },
            { level:'Moderate', color:'rgba(220,38,38,0.78)', border:'#b91c1c', fill:'rgba(220,38,38,0.48)' },
            { level:'High', color:'rgba(126,34,206,0.80)', border:'#6b21a8', fill:'rgba(126,34,206,0.50)' },
            { level:'Severe', color:'rgba(15,15,15,0.82)', border:'#1e1e1e', fill:'rgba(15,15,15,0.45)' },
          ];
          const activeLevelCfg = DRAW_LEVELS.find(l => l.level === activeDrawLevel) || DRAW_LEVELS[2];
          const handleSaveOutlook = async () => {
            if (drawShapes.length === 0) { alert('Draw at least one shape first.'); return; }
            setSavingOutlook(true);
            try {
              const targetDate = new Date(run);
              targetDate.setDate(targetDate.getDate() + drawOutlookDayIdx);
              const isoDate = targetDate.toISOString().slice(0, 10);
              const drawnData = {
                shapes: drawShapes,
                label: outlookLabel || `Admin outlook ${isoDate}`,
                region,
                isoDate,
                dayIdx: drawOutlookDayIdx,
                createdAt: editingOutlookId ? undefined : Date.now(),
                forecastType: outlookForecastType,
                description: outlookDescription,
                overall_risk: outlookOverallRisk,
                peak_window: outlookPeakWindow,
                thunderstorm_overview: outlookThunderstormOverview,
                peak_24h: outlookPeak24h,
              };

              let record;
              if (editingOutlookId) {
                // ── Update existing record ─────────────────────────────────
                record = await updateAdminDrawnOutlook(editingOutlookId, region, isoDate, {
                  ...drawnData,
                  createdAt: savedOutlooks.find(o => o.id === editingOutlookId)?.createdAt || Date.now(),
                });
                setSavedOutlooks(prev => prev.map(o => o.id === editingOutlookId ? { ...o, ...record, data: record.data || drawnData } : o));
              } else {
                // ── Create new record ──────────────────────────────────────
                record = await saveAdminDrawnOutlook(region, isoDate, drawnData);
                setSavedOutlooks(prev => [record, ...prev]);
              }

              // Reset draw tool
              setDrawShapes([]);
              setOutlookLabel('');
              setOutlookForecastType('initial');
              setOutlookDescription('');
              setOutlookOverallRisk('');
              setOutlookPeakWindow('');
              setOutlookThunderstormOverview('');
              setOutlookPeak24h(DEFAULT_PEAK_24H_WP);
              setEditingOutlookId(null);
              setShowDrawTool(false); if (!editingOutlookId) { base44.functions.invoke('sendOutlookEmailAlert', { overall_risk: outlookOverallRisk?.match(/Severe|High|Moderate|Slight|Marginal|Low|Very Low/i)?.[0] || activeDrawLevel || 'Marginal', label: drawnData.label, description: outlookDescription, peak_window: outlookPeakWindow, thunderstorm_overview: outlookThunderstormOverview, isoDate, region }).then(res => console.info('[OutlookEmailAlert]', res?.data || res)).catch(err => console.warn('[OutlookEmailAlert] failed:', err?.message || err)); }
              alert(editingOutlookId ? 'Outlook updated successfully.' : 'Outlook saved and published to all users.');
            } catch (e) {
              alert('Save failed: ' + (e?.message || 'unknown error'));
            }
            setSavingOutlook(false);
          };
          return (
            <Card data-draw-tool style={{ padding:0, marginBottom:14, border:`1px solid ${editingOutlookId ? 'rgba(99,102,241,0.55)' : 'rgba(245,158,11,0.35)'}`, background:'rgba(15,20,40,0.97)', overflow:'hidden', position:'relative', zIndex:50 }}>
              {/* Toolbar */}
              <div style={{ padding:'10px 14px', borderBottom:`1px solid ${editingOutlookId ? 'rgba(99,102,241,0.3)' : 'rgba(245,158,11,0.2)'}`, background: editingOutlookId ? 'rgba(99,102,241,0.08)' : 'rgba(245,158,11,0.06)', display:'flex', flexWrap:'wrap', alignItems:'center', gap:8 }}>
                <PenLine style={{width:14,height:14,color: editingOutlookId ? '#a78bfa' : '#f59e0b'}}/>
                <span style={{ fontSize:'0.76rem', fontWeight:800, color: editingOutlookId ? '#a78bfa' : '#f59e0b', letterSpacing:'0.02em' }}>
                  {editingOutlookId ? 'Edit Outlook' : 'Draw Outlook Tool'}
                </span>
                {editingOutlookId && (
                  <span style={{ fontSize:'0.62rem', fontWeight:700, padding:'2px 8px', borderRadius:99, background:'rgba(99,102,241,0.18)', border:'1px solid rgba(99,102,241,0.40)', color:'#a78bfa' }}>
                    Editing existing
                  </span>
                )}
                {editingOutlookId && (
                  <button onClick={() => { setEditingOutlookId(null); setDrawShapes([]); setOutlookLabel(''); setOutlookForecastType('initial'); setOutlookDescription(''); setOutlookOverallRisk(''); setOutlookPeakWindow(''); setOutlookThunderstormOverview(''); setOutlookPeak24h(DEFAULT_PEAK_24H_WP); }}
                    style={{ padding:'3px 8px', borderRadius:6, fontSize:'0.64rem', fontWeight:700, cursor:'pointer', background:'transparent', border:'1px solid rgba(99,102,241,0.35)', color:'#6366f1', marginLeft:4 }}>
                    Cancel edit
                  </button>
                )}
                {/* Day selector */}
                <div style={{ display:'flex', gap:3, background:'rgba(0,0,0,0.25)', border:'1px solid rgba(245,158,11,0.2)', borderRadius:8, padding:'3px' }}>
                  {dayLabels.map((label, di) => (
                    <button key={di} onClick={() => setDrawOutlookDayIdx(di)}
                      style={{ padding:'3px 10px', borderRadius:6, fontSize:'0.66rem', fontWeight:700, cursor:'pointer', border:`1px solid ${drawOutlookDayIdx===di ? 'rgba(245,158,11,0.6)' : 'transparent'}`, background: drawOutlookDayIdx===di ? 'rgba(245,158,11,0.25)' : 'transparent', color: drawOutlookDayIdx===di ? '#f59e0b' : '#64748b', transition:'all 0.15s' }}>
                      Day {di+1} · {label}
                    </button>
                  ))}
                </div>
                <div style={{flex:1}}/>
                {/* Risk level picker */}
                <div style={{ display:'flex', gap:4, flexWrap:'wrap' }}>
                  {DRAW_LEVELS.map(l => (
                    <button key={l.level} onClick={() => setActiveDrawLevel(l.level)}
                      style={{ padding:'4px 9px', borderRadius:6, fontSize:'0.66rem', fontWeight:700, cursor:'pointer', background: activeDrawLevel===l.level ? l.fill : 'rgba(255,255,255,0.04)', border:`1px solid ${activeDrawLevel===l.level ? l.border : 'rgba(255,255,255,0.1)'}`, color: activeDrawLevel===l.level ? l.border : '#94a3b8', transition:'all 0.15s' }}>
                      {l.level}
                    </button>
                  ))}
                </div>
                <button onClick={() => setDrawMode(v => !v)}
                  style={{ padding:'6px 11px', borderRadius:8, fontSize:'0.72rem', fontWeight:700, cursor:'pointer', background: drawMode?'rgba(56,189,248,0.18)':'rgba(255,255,255,0.05)', border:`1px solid ${drawMode?'rgba(56,189,248,0.5)':'rgba(255,255,255,0.1)'}`, color: drawMode?'#38bdf8':'#94a3b8', display:'flex', alignItems:'center', gap:5 }}>
                  {drawMode ? <><Pen style={{width:11,height:11}}/> Drawing…</> : <><Pen style={{width:11,height:11}}/> Draw</>}
                </button>
                <button onClick={() => setDrawShapes(s => s.slice(0,-1))} disabled={drawShapes.length===0}
                  style={{ padding:'6px 9px', borderRadius:8, fontSize:'0.7rem', cursor:'pointer', background:'rgba(255,255,255,0.04)', border:'1px solid rgba(255,255,255,0.1)', color:'#64748b', display:'flex', alignItems:'center', gap:5 }}>
                  <Eraser style={{width:11,height:11}}/> Undo
                </button>
                <button onClick={() => { if (window.confirm('Clear all drawn risk areas?')) setDrawShapes([]); }} disabled={drawShapes.length===0} title="Clear all drawn risk areas" style={{ padding:'6px 9px', borderRadius:8, fontSize:'0.7rem', cursor:'pointer', background:'rgba(239,68,68,0.1)', border:'1px solid rgba(239,68,68,0.3)', color:'#f87171', display:'flex', alignItems:'center', gap:5 }}><Trash2 style={{width:11,height:11}}/> Clear All</button>
                <div title="Adjust transparency of drawn risk areas" style={{ display:'flex', alignItems:'center', gap:6, padding:'4px 9px', borderRadius:8, background:'rgba(255,255,255,0.04)', border:'1px solid rgba(255,255,255,0.1)' }}><span style={{ fontSize:'0.62rem', fontWeight:700, color:'#94a3b8', textTransform:'uppercase', letterSpacing:'0.08em' }}>Opacity</span><input type="range" min="10" max="100" step="5" value={Math.round(drawOpacity * 100)} onChange={e => setDrawOpacity(Number(e.target.value) / 100)} style={{ width:80, accentColor:'#f59e0b', cursor:'pointer' }} /><span style={{ fontSize:'0.66rem', fontWeight:700, color:'#f59e0b', fontFamily:"'DM Mono',monospace", minWidth:30, textAlign:'right' }}>{Math.round(drawOpacity * 100)}%</span></div><button onClick={() => setShowImpactedModal(true)} disabled={drawShapes.length===0} title="Show cities & towns inside the drawn polygons" style={{ padding:'6px 9px', borderRadius:8, fontSize:'0.7rem', cursor:drawShapes.length===0?'not-allowed':'pointer', background:'rgba(245,158,11,0.10)', border:'1px solid rgba(245,158,11,0.30)', color:'#f59e0b', display:'flex', alignItems:'center', gap:5, opacity:drawShapes.length===0?0.5:1 }}><MapPin style={{width:11,height:11}}/> Impacted Locations</button><DrawnAreaLocationsModal open={showImpactedModal} onClose={() => setShowImpactedModal(false)} shapes={drawShapes} />
              </div>
              {/* Map drawing area */}
              <div style={{ position:'relative', height:480 }}>
                <TCMLeafletBase bbox={REGIONS[region]?.bbox} height={480} lightMode={false}>
                  {({ projector, map }) => {
                    // Draw existing shapes as SVG overlay
                    const { x: w, y: h } = projector.size;
                    return (
                      <>
                        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}
                          style={{ position:'absolute', inset:0, pointerEvents:'none', zIndex:400 }}>
                          <defs>
                            <pattern id="draw-severe-hatch" patternUnits="userSpaceOnUse" width="10" height="10" patternTransform="rotate(45)">
                              <line x1="0" y1="0" x2="0" y2="10" stroke="rgba(0,0,0,0.75)" strokeWidth="3.5" />
                            </pattern>
                          </defs>
                          {drawShapes.map((shape, si) => {
                            const cfg = DRAW_LEVELS.find(l => l.level === shape.riskLevel) || DRAW_LEVELS[2];
                            if (!shape.latLngs?.length) return null;
                            // Always reproject from lat/lng so shapes stay geo-anchored when map pans/zooms.
                            // smoothPx was only valid for the frame it was drawn — don't use it for display.
                            const projected = shape.latLngs.map(([lat, lon]) => projector.project(lat, lon));
                            const d = smoothSvgPath(projected.map(p => ({ x: p[0], y: p[1] })));
                            const isSevere = shape.riskLevel === 'Severe';
                            return (
                              <path key={si} d={d}
                                fill={isSevere ? 'url(#draw-severe-hatch)' : cfg.fill}
                                stroke={isSevere ? 'rgba(0,0,0,0.85)' : cfg.border}
                                strokeWidth={isSevere ? 2.2 : 2} strokeLinejoin="round" strokeLinecap="round"
                                opacity={drawOpacity} />
                            );
                          })}
                        </svg>
                        {/* Invisible click-capture canvas for drawing */}
                        {drawMode && (
                          <AdminDrawCanvas
                            map={map} projector={projector}
                            color={activeLevelCfg.fill} borderColor={activeLevelCfg.border}
                            onShapeComplete={(latLngs, smoothPx) => {
                              setDrawShapes(s => [...s, { riskLevel: activeDrawLevel, color: activeLevelCfg.fill, border: activeLevelCfg.border, latLngs, smoothPx }]);
                            }}
                          />
                        )}
                      </>
                    );
                  }}
                </TCMLeafletBase>
              </div>
              {/* Extended save form */}
              <div style={{ padding:'14px 14px 0', borderTop:'1px solid rgba(245,158,11,0.2)', display:'flex', flexDirection:'column', gap:10 }}>
                {/* Forecast Type + Label row */}
                <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
                  <span style={{ fontSize:'0.7rem', color:'#94a3b8', flexShrink:0 }}>Forecast Type:</span>
                  {[
                    { value:'initial', label:'Initial Forecast' },
                    { value:'update', label:'Update' },
                  ].map(ft => (
                    <button key={ft.value} onClick={() => setOutlookForecastType(ft.value)}
                      style={{ padding:'4px 10px', borderRadius:7, fontSize:'0.68rem', fontWeight:700, cursor:'pointer', border:`1.5px solid ${outlookForecastType===ft.value?'rgba(245,158,11,0.7)':'rgba(255,255,255,0.12)'}`, background:outlookForecastType===ft.value?'rgba(245,158,11,0.22)':'rgba(255,255,255,0.04)', color:outlookForecastType===ft.value?'#f59e0b':'#64748b', transition:'all 0.15s' }}>
                      {ft.label}
                    </button>
                  ))}
                </div>
                {/* Label row */}
                <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                  <span style={{ fontSize:'0.7rem', color:'#94a3b8', flexShrink:0 }}>Label (optional):</span>
                  <input value={outlookLabel} onChange={e => setOutlookLabel(e.target.value)} placeholder="e.g. Thunderstorm Risk Day 1"
                    style={{ flex:1, padding:'5px 9px', borderRadius:7, background:'rgba(255,255,255,0.06)', border:'1px solid rgba(255,255,255,0.12)', color:'#f1f5f9', fontSize:'0.74rem', outline:'none' }}/>
                </div>
                {/* Description */}
                <div style={{ display:'flex', flexDirection:'column', gap:3 }}>
                  <span style={{ fontSize:'0.68rem', fontWeight:700, color:'#a78bfa', textTransform:'uppercase', letterSpacing:'0.06em' }}>Description</span>
                  <textarea value={outlookDescription} onChange={e => setOutlookDescription(e.target.value)}
                    placeholder="Full outlook description shown to all users..."
                    rows={3}
                    style={{ padding:'6px 9px', borderRadius:7, background:'rgba(255,255,255,0.06)', border:'1px solid rgba(255,255,255,0.12)', color:'#f1f5f9', fontSize:'0.74rem', outline:'none', resize:'vertical', fontFamily:'inherit' }}/>
                </div>
                {/* Overall Risk */}
                <div style={{ display:'flex', flexDirection:'column', gap:3 }}>
                  <span style={{ fontSize:'0.68rem', fontWeight:700, color:'#f87171', textTransform:'uppercase', letterSpacing:'0.06em' }}>Overall Risk</span>
                  <textarea value={outlookOverallRisk} onChange={e => setOutlookOverallRisk(e.target.value)}
                    placeholder="e.g. Marginal to Moderate risk across central England..."
                    rows={2}
                    style={{ padding:'6px 9px', borderRadius:7, background:'rgba(255,255,255,0.06)', border:'1px solid rgba(255,255,255,0.12)', color:'#f1f5f9', fontSize:'0.74rem', outline:'none', resize:'vertical', fontFamily:'inherit' }}/>
                </div>
                {/* Peak Window + Thunderstorm Overview side by side */}
                <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:8 }}>
                  <div style={{ display:'flex', flexDirection:'column', gap:3 }}>
                    <span style={{ fontSize:'0.68rem', fontWeight:700, color:'#38bdf8', textTransform:'uppercase', letterSpacing:'0.06em' }}>Peak Window</span>
                    <input value={outlookPeakWindow} onChange={e => setOutlookPeakWindow(e.target.value)} placeholder="e.g. 14:00 – 20:00"
                      style={{ padding:'5px 9px', borderRadius:7, background:'rgba(255,255,255,0.06)', border:'1px solid rgba(255,255,255,0.12)', color:'#f1f5f9', fontSize:'0.74rem', outline:'none' }}/>
                  </div>
                  <div style={{ display:'flex', flexDirection:'column', gap:3 }}>
                    <span style={{ fontSize:'0.68rem', fontWeight:700, color:'#facc15', textTransform:'uppercase', letterSpacing:'0.06em' }}>⚡ Thunderstorm Overview</span>
                    <textarea value={outlookThunderstormOverview} onChange={e => setOutlookThunderstormOverview(e.target.value)}
                      placeholder="Thunderstorm specific notes..."
                      rows={2}
                      style={{ padding:'6px 9px', borderRadius:7, background:'rgba(255,255,255,0.06)', border:'1px solid rgba(255,255,255,0.12)', color:'#f1f5f9', fontSize:'0.74rem', outline:'none', resize:'vertical', fontFamily:'inherit' }}/>
                  </div>
                </div>
                {/* 24h Peak at 3h intervals */}
                <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
                  <span style={{ fontSize:'0.68rem', fontWeight:700, color:'#c084fc', textTransform:'uppercase', letterSpacing:'0.06em' }}>24-Hour Peak Activity (3h intervals)</span>
                  <div style={{ display:'grid', gridTemplateColumns:'repeat(8, 1fr)', gap:4 }}>
                    {outlookPeak24h.map((slot, i) => {
                      const RISK_LEVELS_WP = ['No Risk','Very Low','Low','Marginal','Slight','Moderate','High','Severe'];
                      const RISK_COLORS_WP = { 'No Risk':'#475569','Very Low':'#5b9bd5','Low':'#3da356','Marginal':'#d9a91c','Slight':'#d97316','Moderate':'#dc3f3f','High':'#7c4ddb','Severe':'#0f172a' }
                      const barColor = RISK_COLORS_WP[slot.risk_level] || '#475569';
                      return (
                        <div key={slot.time} style={{ borderRadius:8, padding:'6px 4px', background:'rgba(255,255,255,0.04)', border:'1px solid rgba(255,255,255,0.08)', textAlign:'center' }}>
                          <p style={{ fontSize:9, fontWeight:700, color:'#94a3b8', margin:'0 0 3px' }}>{slot.time}</p>
                          <select value={slot.risk_level}
                            onChange={e => setOutlookPeak24h(arr => { const n=[...arr]; n[i]={...n[i],risk_level:e.target.value}; return n; })}
                            style={{ width:'100%', fontSize:8, borderRadius:4, border:'1px solid rgba(255,255,255,0.15)', background:'rgba(0,0,0,0.3)', color:'#f1f5f9', padding:'1px 0', outline:'none', marginBottom:3 }}>
                            {RISK_LEVELS_WP.map(l => <option key={l} value={l}>{l}</option>)}
                          </select>
                          <div style={{ height:3, borderRadius:2, background:'rgba(255,255,255,0.1)', overflow:'hidden', marginBottom:2 }}>
                            <div style={{ height:'100%', width:`${slot.activity}%`, background:barColor, borderRadius:2 }} />
                          </div>
                          <input type="range" min="0" max="100" step="5" value={slot.activity}
                            onChange={e => setOutlookPeak24h(arr => { const n=[...arr]; n[i]={...n[i],activity:Number(e.target.value)}; return n; })}
                            style={{ width:'100%', accentColor:barColor, cursor:'pointer' }}/>
                          <p style={{ fontSize:8, color:barColor, margin:0, fontWeight:700 }}>{slot.activity}%</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
                {/* Publish button row */}
                <div style={{ display:'flex', alignItems:'center', gap:8, paddingBottom:10 }}>
                  <button onClick={handleSaveOutlook} disabled={savingOutlook || drawShapes.length===0}
                    style={{ padding:'8px 18px', borderRadius:9, background: editingOutlookId ? 'rgba(99,102,241,0.15)' : 'rgba(34,197,94,0.15)', border: `1px solid ${editingOutlookId ? 'rgba(99,102,241,0.4)' : 'rgba(34,197,94,0.4)'}`, color: editingOutlookId ? '#a78bfa' : '#22c55e', fontSize:'0.78rem', fontWeight:800, cursor:'pointer', display:'flex', alignItems:'center', gap:6, opacity:(savingOutlook||drawShapes.length===0)?0.5:1 }}>
                    {savingOutlook ? <Loader2 className="animate-spin" style={{width:13,height:13}}/> : <Save style={{width:13,height:13}}/>}
                    {savingOutlook ? 'Saving…' : editingOutlookId ? 'Save Changes' : 'Publish Outlook'}
                  </button>
                  <span style={{ fontSize:'0.66rem', color:'#475569' }}>{drawShapes.length} shape{drawShapes.length!==1?'s':''} drawn · {editingOutlookId ? 'Updates the existing record in DB' : 'Saved to DB and visible to all users'}</span>
                </div>
              </div>
            </Card>
          );
        })()}
              {/* Diagnostics */}
              <AIAuthCard verdict={null} loading={false} tokens={t} />
              <TCMApiStatus tokens={t} />
            </div>
        )}
      </More>
    </Frame>
  );
}