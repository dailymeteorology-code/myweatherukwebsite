/* StormOutlookGraphicTool — thunderstorm outlook graphic generator. */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStormLightning } from '@/components/tcm/stormOutlookHelpers';
import {
  Download, Eraser, Eye, EyeOff, Clock, Pen, MousePointer, Undo2, X, Zap,
  CloudLightning, AlertTriangle, ShieldAlert, MapPin,
  CloudRain, CloudDrizzle, CloudRainWind, Radar, Save, FolderOpen, Check, Loader2, Circle, RefreshCw,
  Type, MoveUpRight, MousePointer2, Redo2, DownloadCloud, FileText, Map as MapIcon, Trash2, Target, Wand2,
} from 'lucide-react';
import html2canvas from 'html2canvas';
import { toast } from 'sonner';
// (html2canvas draws the .webm film's frames, where speed matters more than exactness; the still picture is drawn by the
// browser itself: graphics/outlookKit's drawGraphic.)
import { glass, GlassSheen, GlassBackdropContext, GraphicFooter } from '@/components/studio/graphicGlass';
/* what the graphic is drawn from, shared with the outlooks the site makes by itself (graphics/OutlookGraphic) */
import {
  GRAPHIC_W, EUROPE_NOTICE, mapBox, dayDiff, darkenColor, dashes,
  COND_SEVERE_ID, isSevereId, isCondSevereId, STORM_LEVELS as GRAPHIC_LEVELS, CONFIDENCE_LEVELS, CONFIDENCE_STEPS,
  STORM_HAZARDS as HAZARDS, STORM_BG_URL, HailIcon, FloodHouseIcon,
  GraphicPhoto, GraphicGrain, GraphicTitle, TitleLine, titleSize, DayChips, EuropeChips, KeyCard, HazardsCard, DiscussionCard, SevereHatch, RiskArea, RiskAreas, AREA_COVER,
  waitForImages, drawGraphic, jpegOf,
} from '@/components/graphics/outlookKit';
import { mwuk } from '@/api/mwuk';
import { LEVEL_RANGE } from '@/components/tcm/riskConfig';
import TimelinePill from '@/components/tcm/StormOutlookTimelinePill';
import { RADAR_BANDS, UKRadarLayer } from '@/lib/ukRadar';
import { VIEW_W, VIEW_H, MAP_BBOX, projectPt, latLonToBox, CountyLand, TownLabels } from '@/components/studio/studioGeo';
import { EuropeLabels, EuropeLand, EuropeLines, loadEurope } from '@/components/studio/europeGeo';
import { DrawLayer, EuropeStrikes, MAP_TOP, frameOfAreas, inShape, isEurope, landsUnder, moved, useGraphicMap } from '@/components/studio/graphicMap';
import { GRANS, defaultTimeline, buildCells, cellLevels, markCells, shiftTimeline, savedTimeline, markedSpan, parseLocal, keyMs } from '@/components/studio/studioTimeline';
import { StudioLayout, Section, Btn, Seg, Field, Swatches, SavedList, Popover } from '@/components/studio/StudioUI';
import MapViewPicker from '@/components/studio/MapViewPicker';
import ModelOverlay, { EuropeOverlay } from '@/components/studio/ModelOverlay';
import useHistory from '@/components/studio/useHistory';
import BottomEdge, { BottomShade, EDGE_H, heightOf } from '@/components/studio/BottomEdge';
import NovaImportPanel from '@/components/studio/NovaImportPanel';
import AutoOutlookPanel, { fromOutlook } from '@/components/studio/AutoOutlookPanel';
import { useStudioUser, saveStudioGraphic, listStudioGraphics, deleteStudioGraphic } from '@/components/studio/studioSaves';
import { AreaTimingPanel, shadeColor, timedActive, shiftTiming, timingOrder, shadeByTiming, timingRings, isTimed } from '@/components/studio/areaTiming';
import { RISKS } from '@/lib/stormRisk';

/* the caption under the graphic; a graphic saved with the old wording takes the new one */
const FOOTER_CAPTION = 'Risk of Lightning in a 15 mile radius';
const OLD_FOOTER_CAPTION = 'Risk of Thunderstorms in a 15 mile radius';
const AUTO_FOOTER_CAPTION = 'Risk of Lightning in a 25 mile radius';   // what the model's own levels speak of

const RISK_BY_ID = Object.fromEntries(GRAPHIC_LEVELS.map(l => [l.id, l]));
/* what the key says beside each level: its share of a chance, or its word. The model's levels are not steps of one chance (the upper
   ones are for severe storms alone), so areas made from them take the words. */
const WORD_OF = Object.fromEntries(RISKS.map((r) => [r.key, r.word]));
const inWords = (l) => (WORD_OF[l.short] ? { ...l, range: WORD_OF[l.short] } : l);
/* the automatic outlook's names (server/tcmOutlook.js) for the hazards here */
const HAZARD_OF = { rain: 'flood' };

// --- Radar mode: rain-rate colour levels + radar hazards ---
// The radar is the Met Office 1 km composite (lib/ukRadar: the same radar and palette as the
// Model Data page and the motion graphics); these bands are that palette, so the key matches
// the imagery. Ids are kept from the old key so saved graphics still resolve.
const RADAR_LEVELS = RADAR_BANDS;
const RADAR_BY_ID = Object.fromEntries(RADAR_LEVELS.map(l => [l.id, l]));
const LEVEL_LOOKUP = { ...RADAR_BY_ID, ...RISK_BY_ID };

const RADAR_HAZARDS = [
  { id: 'heavyrain',    label: 'Heavy Rain',    Icon: CloudRain,      color: '#3b82f6', hatched: false },
  { id: 'showers',      label: 'Showers',       Icon: CloudDrizzle,   color: '#7dd3fc', hatched: false },
  { id: 'thunder',      label: 'Thunderstorms', Icon: CloudLightning, color: '#facc15', hatched: false },
  { id: 'heavyshowers', label: 'Heavy Showers', Icon: CloudRainWind,  color: '#22d3ee', hatched: false },
];

// --- On-map annotation palette ----------------------------------------------
// Forecaster text labels placed directly on the map (SPC/ESTOFEX style:
// "MAIN THREAT 14-18Z", "TRAINING STORMS"). Stored in normalised 0..1 space so
// they survive the responsive scale and export at the right place.
const ANNOTATION_COLORS = ['#ffffff', '#fde047', '#f87171', '#38bdf8', '#a78bfa', '#4ade80', '#fb923c', '#111827'];
const ANNOTATION_SIZES = [
  { id: 'sm', label: 'S', px: 13 },
  { id: 'md', label: 'M', px: 17 },
  { id: 'lg', label: 'L', px: 22 },
];
const ANNOTATION_SIZE_PX = Object.fromEntries(ANNOTATION_SIZES.map(s => [s.id, s.px]));

/* The graphic's own base colour, used behind the export so a JPEG's opaque
   corners match the frame rather than going black. */
const GRAPHIC_BG = '#06040f';
/* the NOVA field behind each hazard on the card */
const NOVA_HAZARD_FIELDS = { lightning: 'p_lightning', hail: 'p_hail', flood: 'p_heavy_rain', tornado: 'p_tornado_env', wind: 'p_wind_damaging', severe: 'p_severe' };

// The panels' liquid glass, its export backdrop and the footer: studio/graphicGlass.

// --- Lightning overlay (Met Office strikes, via useStormLightning) ---
const LIGHTNING_SWATCHES = ['#facc15', '#ffffff', '#f87171', '#ec4899', '#22d3ee', '#a78bfa'];

function LightningLayer({ strikes, color = '#ffffff', outline = false, outlineColor = '#000000' }) {
  // Build a single compact <path> of all strike dots instead of thousands of
  // individual <circle> elements — dramatically faster rendering for large counts.
  // When `outline` is on we build a SECOND path of slightly larger discs in the
  // outline colour, laid under ALL the dots: where strikes overlap, every dot
  // still sits on top of every outline, and the one group opacity is applied to
  // the finished picture, so a cluster never shows darker seams or blends.
  const { fillD, outlineD } = useMemo(() => {
    if (!strikes || !strikes.length) return { fillD: '', outlineD: '' };
    const r = 1.6;
    const ro = r + 0.75; // outline disc radius — a thin rim round the fill dot
    let f = '';
    let o = '';
    const circle = (x, y, rad) => {
      const cy = y.toFixed(1);
      return `M${(x - rad).toFixed(1)},${cy} a${rad},${rad} 0 1,0 ${(rad * 2).toFixed(1)},0 a${rad},${rad} 0 1,0 -${(rad * 2).toFixed(1)},0 `;
    };
    for (const s of strikes) {
      const lat = s.lat ?? s.la;
      const lon = s.lon ?? s.lo;
      if (lat == null || lon == null) continue;
      const [x, y] = projectPt(lon, lat);
      if (x < -ro || x > VIEW_W + ro || y < -ro || y > VIEW_H + ro) continue;
      f += circle(x, y, r);
      if (outline) o += circle(x, y, ro);
    }
    return { fillD: f, outlineD: o };
  }, [strikes, outline]);

  if (!fillD) return null;
  return (
    <svg viewBox={`0 0 ${VIEW_W} ${VIEW_H}`} preserveAspectRatio="xMidYMid meet"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 5 }}>
      <g opacity={0.92}>
        {outline && outlineD && <path d={outlineD} fill={outlineColor} />}
        <path d={fillD} fill={color} />
      </g>
    </svg>
  );
}




// --- Main component ---
/* `basic`: the public Graphic Studio's set (pages/GraphicStudio). Everything for drawing an outlook,
   without the admin's data tools (the TCM NOVA import, the UKV rain under the drawing, the
   lightning check, the live radar graphic, the WebM film) and without the version; saves go to
   the visitor's own account (studio/studioSaves) and the footer says where it was made. */
export default function StormOutlookGraphicTool({ myWeatherLogoUrl = '', basic = false }) {
  const me = useStudioUser(basic);
  const [siteLogoUrl, setSiteLogoUrl] = useState(myWeatherLogoUrl || null);
  useEffect(() => {
    if (!myWeatherLogoUrl) {
      mwuk.entities.SiteSettings.list().then(list => {
        const logo = list[0]?.logo_url;
        if (logo) setSiteLogoUrl(logo);
      }).catch(() => {});
    }
  }, [myWeatherLogoUrl]);

  /* the outlook day, in local time (toISOString gave yesterday's date before 01:00 in summer) */
  const [validDate, setValidDate]       = useState(() => new Date().toLocaleDateString('en-CA'));
  const [validDate2, setValidDate2]     = useState(''); // optional second outlook day
  const [activeRisk, setActiveRisk]     = useState('Slight');
  const [hazards, setHazards]           = useState(['lightning', 'hail', 'flood']);
  // Optional per-hazard probability, keyed by hazard id -> 0..100. A hazard with
  // no entry simply renders without a percentage, so this stays fully optional.
  const [hazardPct, setHazardPct]       = useState({});
  /* The timeline: a window from one date and time to another, its cell size, and what is marked,
     kept by the hour (studio/studioTimeline). The cells and each cell's level derive from it. */
  const [timeline, setTimeline] = useState(() => defaultTimeline(new Date().toLocaleDateString('en-CA')));
  const SEV = useMemo(() => Object.fromEntries(GRAPHIC_LEVELS.map((l, i) => [l.id, i])), []);
  const timelineStamps = useMemo(() => buildCells(timeline), [timeline]);
  const stampRisks = useMemo(() => cellLevels(timelineStamps, timeline.risk, SEV), [timelineStamps, timeline.risk, SEV]);
  const stampOverlays = useMemo(() => cellLevels(timelineStamps, timeline.over, SEV), [timelineStamps, timeline.over, SEV]);
  const [footerText, setFooterText]     = useState(FOOTER_CAPTION);
  const [ownTitle, setOwnTitle]         = useState('');            // the title, where it is not the graphic's usual one
  const [titleLine, setTitleLine]       = useState('');            // a line under it
  const [handle, setHandle]             = useState('@MyWeatherUK');
  const [version, setVersion]           = useState('');            // printed in the footer only where one is typed
  // Issue type: 'initial' = Initial Forecast, 'update' = Update #N
  const [forecastType, setForecastType] = useState('initial'); // 'initial' | 'update'
  const [updateNumber, setUpdateNumber] = useState(1);
  // Overnight risk-period: when on, the user names a night window that crosses
  // midnight (e.g. 21:00 -> 09:00) shown as a dedicated banner on the graphic.
  const [overnightEnabled, setOvernightEnabled] = useState(false);
  const [overnightStart, setOvernightStart]     = useState('21:00');
  const [overnightEnd, setOvernightEnd]         = useState('09:00');
  const [drawMode, setDrawMode]         = useState(true);
  const [drawOpacity, setDrawOpacity]   = useState(AREA_COVER);
  const [shapes, setShapes]             = useState([]);   // { riskLevel, points:[[x,y]0..1] }
  const [currentPath, setCurrentPath]   = useState([]);
  const [showShapes, setShowShapes]     = useState(true);
  const [showCities, setShowCities]     = useState(true);
  const [isExporting, setIsExporting]   = useState(false);
  const [exportMode, setExportMode]     = useState(false); // the JPG / WebM export is rendering
  const [backdrop, setBackdrop]         = useState(null);  // the blurred picture behind the glass, during a JPG export
  const glassMode = exportMode ? (backdrop ? 'backdrop' : true) : false;
  const [graphicMode, setGraphicMode]   = useState('outlook'); // 'outlook' | 'radar'
  const [lightningColor, setLightningColor]   = useState('#ffffff');
  const [lightningOutline, setLightningOutline] = useState(false);
  const [lightningOutlineColor, setLightningOutlineColor] = useState('#000000');
  const [lightningWindow, setLightningWindow] = useState(false);
  const [windowMinutes, setWindowMinutes]     = useState(180);
  const [savedGraphics, setSavedGraphics]     = useState([]);
  const [saving, setSaving]                   = useState(false);
  const [saveName, setSaveName]               = useState('');
  const [showLoadPanel, setShowLoadPanel]     = useState(false);
  const [loadingGraphics, setLoadingGraphics] = useState(false);
  const [saveSuccess, setSaveSuccess]         = useState(false);
  const [savedPop, setSavedPop]               = useState(false);   // the saved list, dropped from the toolbar
  /* the UKV rain under the drawing (studio/ModelOverlay): on/off, the timeline cell it shows
     (null: the first marked cell) and what it last said about itself */
  const [showModel, setShowModel] = useState(false);
  const [overlayCell, setOverlayCell] = useState(null);
  const [modelStatus, setModelStatus] = useState(null);
  const [confidence, setConfidence] = useState(null);

  // --- Valid-until (expiry) shown in the footer alongside Issued ---
  const [validUntil, setValidUntil] = useState(''); // ISO 'YYYY-MM-DDTHH:mm' or ''

  // --- Forecast discussion card (free text, toggleable) ---
  const [discussionEnabled, setDiscussionEnabled] = useState(false);
  const [discussionText, setDiscussionText] = useState('');

  // --- Map view (studio/graphicMap): a preset id ('uk' = everything) or 'custom' with the
  // chosen county ids, and whether the land outside it stays on the map in grey; or a part of
  // Europe ('eu…'), with its white countries and the frame it is seen in when it has its own ---
  const [outlookRegion, setOutlookRegion] = useState('uk');
  const [mapAreas, setMapAreas] = useState([]);
  const [bottomAt, setBottomAt] = useState(null);   // where the graphic ends (studio/BottomEdge): its height, null the usual
  const [cardsH, setCardsH] = useState(0);          // the cards on its left at full size
  const [mapFrame, setMapFrame] = useState(null);
  const [mapContext, setMapContext] = useState(true);
  const setMapView = ({ region, areas, frame = null }) => { setOutlookRegion(region); setMapAreas(areas); setMapFrame(frame); };
  const [keyWords, setKeyWords] = useState(false);       // the key's levels in words, not per cents

  // --- On-map text annotations ---
  // Each: { id, x, y, text, color, size:'sm'|'md'|'lg', pill:bool, leader:bool, lx, ly }
  // (x,y) is the label anchor; (lx,ly) the leader-line target. All 0..1.
  const [annotations, setAnnotations] = useState([]);
  const [annDraft, setAnnDraft] = useState('');          // text being typed for the next drop
  const [annColor, setAnnColor] = useState('#fde047');
  const [annSize, setAnnSize] = useState('md');
  const [annPill, setAnnPill] = useState(true);
  const [annLeader, setAnnLeader] = useState(false);
  const [editingAnnId, setEditingAnnId] = useState(null);

  // --- Storm-motion arrows ---
  // Each: { id, x1, y1, x2, y2, color }. Drawn as a curved vector with a head.
  const [arrows, setArrows] = useState([]);
  const [arrowColor, setArrowColor] = useState('#ffffff');
  const [arrowDraft, setArrowDraft] = useState(null);    // { x1,y1,x2,y2 } while dragging

  // --- Map interaction tool: 'draw' (areas) | 'text' | 'arrow' | 'cond' ---
  const [mapTool, setMapTool] = useState('draw');

  // --- Timeline range fill: when on, click a start cell then an end cell to
  // fill that whole band with the active risk (instead of toggling one cell). ---
  const [timelineRangeMode, setTimelineRangeMode] = useState(false);
  const [rangeAnchor, setRangeAnchor] = useState(null); // first-clicked cell index, or null

  // --- TCM NOVA import panel (studio/NovaImportPanel), or the automatic outlook's (AutoOutlookPanel) ---
  const [showNovaPanel, setShowNovaPanel] = useState(false);
  const [showAutoPanel, setShowAutoPanel] = useState(false);

  // --- Undo / redo (studio/useHistory): what the graphic is made of, a step per settled change ---
  const docSnap = useMemo(() => ({ shapes, annotations, arrows, timeline, hazards, hazardPct, validDate, outlookRegion, mapAreas, mapFrame, bottomAt, mapContext, confidence, keyWords, discussionEnabled, discussionText }),
    [shapes, annotations, arrows, timeline, hazards, hazardPct, validDate, outlookRegion, mapAreas, mapFrame, bottomAt, mapContext, confidence, keyWords, discussionEnabled, discussionText]);
  const history = useHistory(docSnap, (d) => {
    setShapes(d.shapes); setAnnotations(d.annotations); setArrows(d.arrows); setTimeline(d.timeline);
    setHazards(d.hazards); setHazardPct(d.hazardPct); setValidDate(d.validDate); setOutlookRegion(d.outlookRegion);
    setMapAreas(d.mapAreas); setMapFrame(d.mapFrame); setBottomAt(d.bottomAt); setMapContext(d.mapContext); setConfidence(d.confidence);
    setKeyWords(d.keyWords); setDiscussionEnabled(d.discussionEnabled); setDiscussionText(d.discussionText);
  });
  /* the area picked with the Select tool (an index into shapes), the one under a chip, and a drag */
  const [selectedShape, setSelectedShape] = useState(null);
  const [hoverShape, setHoverShape] = useState(null);
  const dragRef = useRef(null);

  // Capture current state as a serialisable object
  const captureState = () => ({
    tool: 'outlook', validDate, validDate2, activeRisk, hazards, hazardPct, timeline, footerText, ownTitle, titleLine, handle, version,
    forecastType, updateNumber, overnightEnabled, overnightStart, overnightEnd,
    drawOpacity, shapes, showShapes, showCities, graphicMode, showModel,
    lightningColor, lightningOutline, lightningOutlineColor, lightningWindow, windowMinutes,
    confidence, validUntil, discussionEnabled, discussionText,
    outlookRegion, mapAreas, mapFrame, bottomAt, mapContext, keyWords, annotations, arrows,
  });

  /* a name when none is typed: the outlook's days and when it was saved
     ("Thunderstorm Outlook · 22 Oct → 24 Oct · saved 23 Oct 17:52") */
  const autoTitle = (what = 'saved') => {
    const day = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const days = validDate2 && validDate2 !== validDate ? `${day(validDate)} → ${day(validDate2)}` : day(validDate);
    const at = new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '');
    return `${ownTitle.trim() || 'Thunderstorm Outlook'} · ${days} · ${what} ${at}`;
  };

  // Save current state to database (`quick`: from the toolbar, named for it when no name is typed)
  const handleSaveToStudio = async (quick = false) => {
    const title = saveName.trim() || (quick ? autoTitle() : '');
    if (!title) return;
    if (basic && !me) { mwuk.auth.redirectToLogin(); return; }
    setSaving(true);
    try {
      await saveStudioGraphic({ basic, me, title, state: captureState() });
      if (savedPop || showLoadPanel) loadSaved();
      setSaveSuccess(true);
      setSaveName('');
      setTimeout(() => setSaveSuccess(false), 1500);
    } catch (e) {
      console.error('[Studio] save failed:', e);
      toast.error('The graphic could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  // Load saved graphics list
  const openLoadPanel = () => { setShowLoadPanel(true); loadSaved(); };
  const loadSaved = async () => {
    setLoadingGraphics(true);
    try {
      /* this tool's own: saved before graphics carried their tool (and not the scenario board's), or
         'outlook' (in the public studio only its own: the old Thunderstorm Studio drew another map) */
      setSavedGraphics(await listStudioGraphics({ basic, me, keep: (st) => (basic ? st.tool === 'outlook' : !st._scenarioTool && (!st.tool || st.tool === 'outlook')) }));
    } catch {
      toast.error('The saved graphics could not be loaded.');
    } finally {
      setLoadingGraphics(false);
    }
  };
  const deleteSaved = async (g) => {
    try {
      await deleteStudioGraphic({ basic, id: g.id });
      setSavedGraphics((list) => list.filter((x) => x.id !== g.id));
    } catch (e) {
      console.error('[Studio] delete failed:', e);
      toast.error('The graphic could not be deleted.');
    }
  };

  // Restore state from a saved graphic
  const loadState = (g) => {
    const s = g.state;
    if (!s) return;
    if (s.validDate !== undefined) setValidDate(s.validDate);
    if (s.validDate2 !== undefined) setValidDate2(s.validDate2);
    if (s.activeRisk !== undefined) setActiveRisk(s.activeRisk);
    if (s.hazards !== undefined) setHazards(s.hazards);
    if (s.hazardPct !== undefined) setHazardPct(s.hazardPct || {});
    setTimeline(savedTimeline(s, new Date().toLocaleDateString('en-CA'), SEV));
    setOwnTitle(s.ownTitle || ''); setTitleLine(s.titleLine || '');
    if (s.footerText !== undefined) setFooterText(s.footerText === OLD_FOOTER_CAPTION ? FOOTER_CAPTION : s.footerText);
    if (s.handle !== undefined) setHandle(s.handle);
    if (s.version !== undefined) setVersion(s.version);
    if (s.forecastType !== undefined) setForecastType(s.forecastType);
    if (s.updateNumber !== undefined) setUpdateNumber(s.updateNumber);
    if (s.overnightEnabled !== undefined) setOvernightEnabled(s.overnightEnabled);
    if (s.overnightStart !== undefined) setOvernightStart(s.overnightStart);
    if (s.overnightEnd !== undefined) setOvernightEnd(s.overnightEnd);
    if (s.drawOpacity !== undefined) setDrawOpacity(s.drawOpacity);
    if (s.shapes !== undefined) setShapes(s.shapes);
    if (s.showShapes !== undefined) setShowShapes(s.showShapes);
    if (s.showCities !== undefined) setShowCities(s.showCities);
    setShowModel(!!(s.showModel ?? s.showUKVRain));
    if (s.graphicMode !== undefined) setGraphicMode(s.graphicMode);
    if (s.lightningColor !== undefined) setLightningColor(s.lightningColor);
    if (s.lightningOutline !== undefined) setLightningOutline(s.lightningOutline);
    if (s.lightningOutlineColor !== undefined) setLightningOutlineColor(s.lightningOutlineColor);
    if (s.lightningWindow !== undefined) setLightningWindow(s.lightningWindow);
    if (s.windowMinutes !== undefined) setWindowMinutes(s.windowMinutes);
    if (s.confidence !== undefined) setConfidence(s.confidence);
    if (s.validUntil !== undefined) setValidUntil(s.validUntil);
    if (s.discussionEnabled !== undefined) setDiscussionEnabled(s.discussionEnabled);
    if (s.discussionText !== undefined) setDiscussionText(s.discussionText);
    setOutlookRegion(s.outlookRegion || 'uk');
    setMapAreas(Array.isArray(s.mapAreas) ? s.mapAreas : []);
    setMapFrame(Array.isArray(s.mapFrame) && s.mapFrame.length === 4 ? s.mapFrame : null);
    setMapContext(s.mapContext !== false);
    setBottomAt(Number.isFinite(s.bottomAt) ? s.bottomAt : null);
    setKeyWords(!!s.keyWords);
    if (s.annotations !== undefined) setAnnotations(s.annotations);
    if (s.arrows !== undefined) setArrows(s.arrows);
    setShowLoadPanel(false);
  };

  const isRadar = graphicMode === 'radar';
  const usesSevere = shapes.some((sh) => isSevereId(sh.riskLevel) || isCondSevereId(sh.riskLevel) || sh.cond);
  /* the key lists the severe tiers only once something uses them; the level picker always offers them */
  const usesSevereAny = usesSevere || stampOverlays.some(Boolean);
  const levels = isRadar ? RADAR_LEVELS : GRAPHIC_LEVELS.filter((l) => usesSevereAny || !(isSevereId(l.id) || isCondSevereId(l.id)));
  const pickLevels = isRadar ? RADAR_LEVELS : GRAPHIC_LEVELS;
  const hazardList = isRadar ? RADAR_HAZARDS : HAZARDS;

  // --- The map (studio/graphicMap) --------------------------------------------------------------
  // The UK's zooms to the chosen counties, Europe's lies on the whole graphic; what is drawn, the
  // pointer and the strikes all go through it, so everything stays on its ground at any zoom.
  const map = useGraphicMap({ region: outlookRegion, areas: mapAreas, frame: mapFrame, ukOnly: isRadar });
  const graphicH = heightOf(bottomAt, cardsH, map.europe);
  const { counties, view, zoom: outlookZoom, box: viewBox } = map;       // box: what is on screen, for the radar and the model's rain
  const mapRef = useRef(map);
  mapRef.current = map;                                                    // for the handlers of a drag that is under way
  /* the part of Europe the event drawn is in: its frame, and the countries under it in white */
  const riskShapes = (list) => list.filter((s) => !isSevereId(s.riskLevel) && !isCondSevereId(s.riskLevel));
  const fitFrame = async (list) => frameOfAreas(await loadEurope(), riskShapes(list), (id) => SEV[id] ?? 0);
  const showFrame = async (frame, list) => {
    const lands = landsUnder(await loadEurope(), frame, riskShapes(list));
    setMapView(lands.length ? { region: 'eu:own', areas: lands, frame } : { region: 'eu', areas: [], frame });
  };
  const fitToAreas = async () => {
    try { const f = await fitFrame(shapes); if (f) await showFrame(f, shapes); } catch { toast.error('The map of Europe could not be loaded.'); }
  };
  /* to Europe: straight to the event when one is drawn already */
  const goToEurope = () => { setMapView({ region: 'eu', areas: [], frame: null }); fitToAreas(); };

  // --- Lightning overlay (hook) + timeline animation ------------------------
  const {
    showLightning, setShowLightning, strikes, loadingStrikes, lightningError,
    liveStatus, toggleLightning, refreshLightning, lightningStats, fmtHour, tzAbbr,
    stopLightning,
  } = useStormLightning({ lightningWindow, setLightningWindow, windowMinutes, setWindowMinutes, region: map.europe ? 'europe' : 'uk', within: map.europe ? viewBox : null });

  // --- Timeline animation: hour-by-hour playback + WebM export ---
  const [isAnimating, setIsAnimating] = useState(false);
  const [playhead, setPlayhead] = useState(null);      // 0..N hours; null = live editing
  const [isRecording, setIsRecording] = useState(false);
  const playheadRef = useRef(0);
  const animRef = useRef(null);

  const anyStamps = useMemo(() => stampRisks.some(Boolean) || stampOverlays.some(Boolean), [stampRisks, stampOverlays]);
  // rAF sweep ~4s/hour. Cumulative: a tier shows where the hour's stamp is at/above its
  // own severity (lower tiers stay on under an active level). Fast fade at boundaries.
  useEffect(() => {
    if (!isAnimating || isRecording) { cancelAnimationFrame(animRef.current); return; }
    let last = performance.now();
    let ph = (playheadRef.current >= timelineStamps.length || playheadRef.current < 0) ? 0 : playheadRef.current;
    const secPerStamp = 4;
    const tick = (now) => {
      const dt = (now - last) / 1000; last = now;
      ph += dt / secPerStamp;
      if (ph >= timelineStamps.length) ph = 0;
      playheadRef.current = ph; setPlayhead(ph);
      animRef.current = requestAnimationFrame(tick);
    };
    animRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animRef.current);
  }, [isAnimating, isRecording, timelineStamps.length]);
  useEffect(() => { if (!isAnimating && !isRecording) setPlayhead(null); }, [isAnimating, isRecording]);
  const animOpacityFor = (s) => {
    if (playhead == null || isRadar) return drawOpacity;
    if (!anyStamps && !isTimed(s)) return drawOpacity;
    const N = timelineStamps.length;
    let f = playhead;
    if (f >= N) f = N - 0.0001; if (f < 0) f = 0;
    const i0 = Math.floor(f), i1 = Math.min(N - 1, i0 + 1), frac = f - i0;
    const band = 0.15, tn = Math.max(0, Math.min(1, (frac - (0.5 - band)) / (2 * band))), ease = tn * tn * (3 - 2 * tn);
    /* a timed area shows during its own hours; the rest follow the level marked on each stamp */
    const tol = (timelineStamps[1] ? timelineStamps[1].ms - timelineStamps[0].ms : 3600e3) / 2 - 1;
    const activeAt = (idx) => {
      if (idx < 0 || idx >= N) return 0;
      const timed = timedActive(s, timelineStamps[idx].ms, tol);
      if (timed != null) return timed ? 1 : 0;
      if (isSevereId(s.riskLevel) || isCondSevereId(s.riskLevel)) return stampOverlays[idx] === s.riskLevel ? 1 : 0;
      const st = stampRisks[idx];
      return st && SEV[st] >= SEV[s.riskLevel] ? 1 : 0;
    };
    return Math.max(0, Math.min(1, activeAt(i0) + (activeAt(i1) - activeAt(i0)) * ease)) * drawOpacity;
  };

  const shapePaths = useMemo(() => shapes.map((s) => map.path(s)), [shapes, map]);

  const handleExportVideo = async () => {
    if (!graphicRef.current) return;
    if (!anyStamps && !shapes.some(isTimed)) { window.alert('Mark some timeline hours with a risk level, or give areas their hours, first — the animation reveals the areas that match each hour.'); return; }
    const N = timelineStamps.length;
    const wasAnimating = isAnimating;
    setIsAnimating(false); setIsRecording(true); setExportMode(true); setIsExporting(true);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await new Promise(r => setTimeout(r, 80));
    const EXPORT_W = GRAPHIC_W * 2, EXPORT_H = graphicH * 2;
    const canvas = document.createElement('canvas');
    canvas.width = EXPORT_W; canvas.height = EXPORT_H;
    const ctx = canvas.getContext('2d');
    let stream, track, recorder;
    try { stream = canvas.captureStream(0); track = stream.getVideoTracks()[0]; }
    catch { window.alert('Video recording is not supported in this browser.'); setIsRecording(false); setExportMode(false); setIsExporting(false); return; }
    const pickMime = () => {
      for (const m of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
        try { if (MediaRecorder.isTypeSupported(m)) return m; } catch { /* next */ }
      }
      return '';
    };
    const mime = pickMime();
    recorder = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 10000000 } : undefined);
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const stopped = new Promise((res) => { recorder.onstop = () => res(); });
    recorder.start();
    const sandbox = document.createElement('div');
    sandbox.style.cssText = `position:fixed;top:0;left:-99999px;width:${GRAPHIC_W}px;height:${graphicH}px;overflow:hidden;z-index:-1;pointerEvents:none;`;
    sandbox.style.pointerEvents = 'none';
    const framesPerStamp = 6;
    const totalFrames = Math.max(2, N * framesPerStamp);
    try {
      for (let f = 0; f < totalFrames; f++) {
        const ph = Math.min(N - 0.0001, (f / Math.max(1, totalFrames - 1)) * N);
        setPlayhead(ph);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        await new Promise(r => setTimeout(r, 15));
        const clone = graphicRef.current.cloneNode(true);
        clone.style.transform = 'none'; clone.style.transformOrigin = 'top left';
        clone.style.margin = '0'; clone.style.flexShrink = '0';
        clone.style.width = GRAPHIC_W + 'px'; clone.style.height = graphicH + 'px';
        sandbox.appendChild(clone); document.body.appendChild(sandbox);
        try {
          await waitForImages(clone);
          await new Promise(r => requestAnimationFrame(r));
          const fc = await html2canvas(clone, { backgroundColor: null, scale: 2, useCORS: true, logging: false, width: GRAPHIC_W, height: graphicH, windowWidth: GRAPHIC_W, windowHeight: graphicH });
          ctx.clearRect(0, 0, EXPORT_W, EXPORT_H);
          ctx.drawImage(fc.canvas, 0, 0, EXPORT_W, EXPORT_H);
          if (track.requestFrame) track.requestFrame();
        } finally { document.body.removeChild(sandbox); sandbox.removeChild(clone); }
      }
    } finally { recorder.stop(); }
    await stopped;
    const blob = new Blob(chunks, { type: 'video/webm' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `thunderstorm-outlook-${validDate}.webm`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setIsRecording(false); setExportMode(false); setIsExporting(false); setPlayhead(null);
    if (wasAnimating) setIsAnimating(true);
  };

  /* Defined here, after stopLightning, rather than up beside the other mode
     state: it calls stopLightning, which in turn needs the lightning refs
     declared above. It used to sit before all of them and only worked because
     nothing calls it until a click. */
  const switchMode = (m) => {
    if (m === graphicMode) return;
    setGraphicMode(m);
    if (m === 'radar') {
      // Lightning verification is an outlook-mode view — leaving it on would
      // strand the overlay and stats card on the radar graphic. Clear it.
      setShowLightning(false);
      // Full teardown (the redraw timer and the Met Office poll) — clearing the
      // flag alone used to leave the stream open in the background.
      stopLightning();
      setActiveRisk('ModRain');
      setHazards(['heavyrain', 'showers', 'thunder', 'heavyshowers']);
      // The radar keeps the map view; the drawing tools and the NOVA import are outlook-only.
      setMapTool('draw');
      setShowNovaPanel(false);
    } else {
      setActiveRisk('Slight');
      setHazards(['lightning', 'hail']);
    }
  };



  // --- Vector drawing handlers (Photo-Outlook style) ---
  const mapWrapRef = useRef(null);
  const isPointerDown = useRef(false);
  /* where on the map: in the map box's 0..1 space, which goes on past its edges. Anywhere on the
     graphic counts, not only over the box, out to the graphic's edges. */
  const eventToNormPoint = (e) => {
    const g = graphicRef.current?.getBoundingClientRect(), rect = mapWrapRef.current?.getBoundingClientRect() || g;
    if (!g) return null;
    const src = e.touches?.[0] || e;
    return mapRef.current.from(Math.max(g.left, Math.min(g.right, src.clientX)), Math.max(g.top, Math.min(g.bottom, src.clientY)), g, rect);
  };

  // Whether the map surface should currently capture pointer drawing. Text-drop
  // is a click (handled separately); arrow is a drag; draw is a freehand drag.
  const surfaceActive = mapTool === 'draw' || mapTool === 'arrow' || mapTool === 'select';

  /* the topmost drawn area under a point (tested against the smoothed outline that is drawn) */
  const hitShape = (pt, plainOnly = false) => {
    for (let i = shapes.length - 1; i >= 0; i--) {
      const sh = shapes[i];
      if (plainOnly && (isSevereId(sh.riskLevel) || isCondSevereId(sh.riskLevel))) continue;
      if (inShape(pt, sh, true)) return i;
    }
    return -1;
  };

  const handleDown = (e) => {
    // Region zoom is inverted in eventToNormPoint, so drawing/placement works at
    // any zoom level — no lock required.
    // AREA CONDITIONAL tool: click inside a drawn area to toggle a conditional
    // flag on THAT area (click again to remove). Tests against the smoothed
    // outline so the hit region matches what's rendered. Picks the topmost
    // (last-drawn) matching area. Special tiers can't take a per-area flag.
    // SELECT tool: click an area to pick it (the panel and toolbar then edit it); drag to move it.
    if (mapTool === 'select') {
      const pt = eventToNormPoint(e);
      if (!pt) return;
      e.preventDefault();
      const hit = hitShape(pt);
      setSelectedShape(hit >= 0 ? hit : null);
      if (hit >= 0) { dragRef.current = { idx: hit, last: pt }; isPointerDown.current = true; }
      return;
    }
    if (mapTool === 'cond') {
      const pt = eventToNormPoint(e);
      if (!pt) return;
      e.preventDefault();
      const hitIdx = hitShape(pt, true);
      if (hitIdx >= 0) {
        setShapes(prev => prev.map((s, j) => (j === hitIdx ? { ...s, cond: !s.cond } : s)));
      }
      return;
    }
    // TEXT tool: a single click drops/positions a label, no drag.
    if (mapTool === 'text') {
      const pt = eventToNormPoint(e);
      if (!pt) return;
      e.preventDefault();
      const text = (annDraft || '').trim();
      if (!text) return; // nothing typed yet — ignore the click
      const id = `a-${Date.now()}`;
      setAnnotations(prev => [...prev, {
        id, x: pt[0], y: pt[1], text,
        color: annColor, size: annSize, pill: annPill,
        leader: annLeader, lx: pt[0], ly: map.europe ? pt[1] + 0.07 * map.unit : Math.min(1, pt[1] + 0.10),
      }]);
      setEditingAnnId(id);
      return;
    }
    if (mapTool === 'arrow') {
      e.preventDefault();
      isPointerDown.current = true;
      const pt = eventToNormPoint(e);
      if (pt) setArrowDraft({ x1: pt[0], y1: pt[1], x2: pt[0], y2: pt[1] });
      return;
    }
    // DRAW tool (freehand risk area)
    if (!drawMode) return;
    e.preventDefault();
    isPointerDown.current = true;
    const pt = eventToNormPoint(e);
    if (pt) setCurrentPath([pt]);
  };

  const handleMove = (e) => {
    if (!isPointerDown.current) return;
    if (mapTool === 'select' && dragRef.current) {
      e.preventDefault();
      const pt = eventToNormPoint(e);
      if (!pt) return;
      const { idx, last } = dragRef.current;
      const dx = pt[0] - last[0], dy = pt[1] - last[1];
      dragRef.current.last = pt;
      setShapes((prev) => prev.map((sh, j) => (j === idx ? moved(sh, dx, dy) : sh)));
      return;
    }
    if (mapTool === 'arrow') {
      e.preventDefault();
      const pt = eventToNormPoint(e);
      if (pt) setArrowDraft(d => d ? { ...d, x2: pt[0], y2: pt[1] } : d);
      return;
    }
    if (mapTool !== 'draw' || !drawMode) return;
    e.preventDefault();
    const pt = eventToNormPoint(e);
    if (pt) setCurrentPath(prev => [...prev, pt]);
  };

  const handleUp = () => {
    if (!isPointerDown.current) return;
    isPointerDown.current = false;
    if (mapTool === 'select') { dragRef.current = null; return; }
    if (mapTool === 'arrow') {
      setArrowDraft(d => {
        if (d && Math.hypot(d.x2 - d.x1, d.y2 - d.y1) > 0.03 * map.unit) {
          setArrows(prev => [...prev, { id: `ar-${Date.now()}`, ...d, color: arrowColor }]);
        }
        return null;
      });
      return;
    }
    if (mapTool !== 'draw' || !drawMode) { setCurrentPath([]); return; }
    if (currentPath.length > 2) {
      const made = map.drawn(currentPath);
      if (made.points.length > 2) setShapes(prev => [...prev, { riskLevel: activeRisk, ...made }]);
    }
    setCurrentPath([]);
  };

  const clearShapes = () => {
    if (!shapes.length) return;
    if (window.confirm('Clear all drawn risk areas?')) setShapes([]);
  };

  // --- Annotation + arrow management --------------------------------------
  const updateAnnotation = (id, patch) =>
    setAnnotations(prev => prev.map(a => (a.id === id ? { ...a, ...patch } : a)));
  const removeAnnotation = (id) => {
    setAnnotations(prev => prev.filter(a => a.id !== id));
    if (editingAnnId === id) setEditingAnnId(null);
  };
  const clearArrows = () => setArrows([]);

  // --- The selected area -----------------------------------------------------------
  const sel = selectedShape != null && selectedShape < shapes.length ? selectedShape : null;
  const patchSelected = (patch) => setShapes((prev) => prev.map((sh, j) => (j === sel ? { ...sh, ...patch } : sh)));
  const deleteSelected = () => { if (sel == null) return; setShapes((prev) => prev.filter((_, j) => j !== sel)); setSelectedShape(null); };
  const orderSelected = (front) => {
    if (sel == null) return;
    setShapes((prev) => { const sh = prev[sel], rest = prev.filter((_, j) => j !== sel); return front ? [...rest, sh] : [sh, ...rest]; });
    setSelectedShape(front ? shapes.length - 1 : 0);
  };
  const duplicateSelected = () => {
    if (sel == null) return;
    setShapes((prev) => [...prev, moved(prev[sel], 0.02 * map.unit, 0.02 * map.unit)]);
    setSelectedShape(shapes.length);
  };
  /* "Pick on the timeline" for the selected area (studio/areaTiming): the next stamp clicked is
     its first hour, the one after that its last */
  const [timingPick, setTimingPick] = useState(false);
  const [timingAnchor, setTimingAnchor] = useState(null);
  useEffect(() => { setTimingPick(false); setTimingAnchor(null); }, [selectedShape]);
  const strokeOf = (s) => {
    if (s.stroke != null) return shadeColor(s.stroke);
    const m = LEVEL_LOOKUP[s.riskLevel] || GRAPHIC_LEVELS[0];
    return s.cond && !isSevereId(s.riskLevel) && !isCondSevereId(s.riskLevel) ? darkenColor(m.border, 0.4) : darkenColor(m.border, 0.2);
  };
  const order = useMemo(() => timingOrder(shapes), [shapes]);
  /* Delete removes the selected area, Esc lets it go (not while typing in a box) */
  useEffect(() => {
    const onKey = (e) => {
      const el = document.activeElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (e.key === 'Escape') setSelectedShape(null);
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedShape != null) {
        e.preventDefault();
        setShapes((prev) => prev.filter((_, j) => j !== selectedShape));
        setSelectedShape(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedShape]);

  // --- TCM NOVA -----------------------------------------------------------------
  // A run, imported by studio/NovaImportPanel: risk areas (lat/lon rings into the drawing space), a
  // timeline already moved to the imported day, and hazard chances (%) by hazard id. A hazard NOVA
  // gives 10% or more is ticked as well. Areas split by time come with their hours, and get outline
  // shades from white (first) to grey (last). `words`: the areas are NOVA's risk levels, which the
  // key names in words. On a map of Europe: `frame`, the part of it the event is in.
  const applyNova = ({ mode, day, day2, areas, timeline: tl, hazards: hz, words, frame }) => {
    const n = day && day !== validDate ? dayDiff(validDate, day) : 0;
    if (n) {
      setValidDate(day);
      if (!tl) setTimeline((t) => shiftTimeline(t, n));
    }
    if (day2 !== undefined) setValidDate2(day2);   // chosen dates and times: the outlook's days are theirs
    if (tl) setTimeline(tl);
    if (areas) {
      const mapped = areas.map(({ riskLevel, ring, from, to }) => ({ riskLevel, points: ring.map(([lat, lon]) => latLonToBox(lat, lon)), ...(map.europe ? { fine: true } : {}), ...(from ? { from, to } : {}) }))
        .filter((s) => s.points.length >= 3);
      if (words != null) setKeyWords(words);
      if (frame) showFrame(frame, mapped).catch(() => setMapView({ region: 'eu', areas: [], frame }));
      setShapes((prev) => {
        const next = mode === 'append' ? [...prev.map((s) => shiftTiming(s, n)), ...mapped] : mapped;
        return Math.max(0, ...timingOrder(mapped)) > 1 ? shadeByTiming(next) : next;
      });
    } else if (n) setShapes((prev) => prev.map((s) => shiftTiming(s, n)));
    if (hz) {
      setHazardPct((p) => {
        const next = { ...p };
        for (const [id, v] of Object.entries(hz)) { if (v >= 1) next[id] = v; else delete next[id]; }
        return next;
      });
      setHazards((h) => [...new Set([...h, ...Object.entries(hz).filter(([, v]) => v >= 10).map(([id]) => id)])]);
    }
  };
  /* the outlook the site made by itself for a day (AutoOutlookPanel; server/tcmOutlook.js `doc`), as the start of one by hand */
  const applyAuto = (doc) => {
    const s = fromOutlook(doc, { levels: GRAPHIC_LEVELS, severity: SEV, hazardOf: HAZARD_OF });
    setTimeline(s.timeline); setShapes(s.shapes); setValidDate(doc.date); setValidDate2('');
    setSelectedShape(null); setAnnotations([]); setArrows([]);
    setHazards(s.hazards); setHazardPct(s.hazardPct);
    setConfidence(doc.confidence || null);
    setDiscussionText(doc.text || ''); setDiscussionEnabled(!!doc.text);
    setKeyWords(true);
    setFooterText((t) => (t === FOOTER_CAPTION ? AUTO_FOOTER_CAPTION : t));
    setMapView(s.view);
    toast.success(s.said);
  };
  /* moving the outlook day carries the timeline window (and its marks) with it */
  const changeDay = (d) => {
    if (!d) return;
    const n = dayDiff(validDate, d);
    setValidDate(d);
    if (n) { setTimeline((t) => shiftTimeline(t, n)); setShapes((prev) => prev.map((s) => shiftTiming(s, n))); }
  };

  // Severe & Conditional Severe are OVERLAY tiers: stamping one of them onto a
  // cell does NOT replace the base risk underneath (e.g. a 2-cell High stays
  // High) — it toggles a separate overlay layer drawn on top. All other tiers
  // set the base risk as before.
  //
  // Range mode: the first click sets an anchor; the second click fills every
  // cell between the two (inclusive) with the active risk/overlay. Clicking the
  // same cell twice just falls back to a single toggle.
  const layerOf = (id) => (isSevereId(id) || isCondSevereId(id) ? 'over' : 'risk');
  const applyStampRange = (start, end) => {
    const k = layerOf(activeRisk);
    setTimeline((t) => ({ ...t, [k]: markCells(t[k], timelineStamps, start, end, activeRisk, SEV) }));
  };

  const toggleSingleStamp = (i) => {
    const k = layerOf(activeRisk);
    const cur = (k === 'over' ? stampOverlays : stampRisks)[i];
    setTimeline((t) => ({ ...t, [k]: markCells(t[k], timelineStamps, i, i, cur === activeRisk ? null : activeRisk, SEV) }));
  };
  const clearTimeline = () => setTimeline((t) => ({ ...t, risk: {}, over: {} }));
  const setWindow = (patch) => setTimeline((t) => ({ ...t, ...patch }));

  const cycleStamp = (i) => {
    if (timingPick && sel != null) {
      if (timingAnchor == null) { setTimingAnchor(i); patchSelected({ from: timelineStamps[i].at, to: timelineStamps[i].at }); return; }
      patchSelected({ from: timelineStamps[Math.min(i, timingAnchor)].at, to: timelineStamps[Math.max(i, timingAnchor)].at });
      setTimingAnchor(null); setTimingPick(false);
      return;
    }
    if (timelineRangeMode) {
      if (rangeAnchor == null) { setRangeAnchor(i); return; }
      if (rangeAnchor === i) { setRangeAnchor(null); toggleSingleStamp(i); return; }
      applyStampRange(rangeAnchor, i);
      setRangeAnchor(null);
      return;
    }
    toggleSingleStamp(i);
  };
  // Drop the pending range anchor if range mode is turned off.
  useEffect(() => { if (!timelineRangeMode) setRangeAnchor(null); }, [timelineRangeMode]);
  const toggleHazard = (id) =>
    setHazards(c => c.includes(id) ? c.filter(x => x !== id) : [...c, id]);

  /* ── JPG export ────────────────────────────────────────────────────────────
   *
   * REBUILT. The old path handed the graphic to html2canvas, which does not
   * screenshot anything — it walks the DOM and re-implements CSS painting in
   * JavaScript. Every effect this graphic leans on was a place for that
   * re-implementation to disagree with Chrome, and it did, repeatedly: the
   * panels' sheen overlay was painted in front of their text instead of behind
   * it, so the headings vanished under a white veil; the wide inset glow came
   * out as a pale rectangle ringing every panel; the flat fills substituted for
   * the frosted glass never matched. Each fix moved the problem rather than
   * removing it, because the renderer was never going to agree with the browser
   * about this design.
   *
   * So the browser renders it now. The graphic is serialised into an SVG
   * <foreignObject> and drawn to a canvas, which means Chrome does the layout,
   * the gradients, the stacking, the shadows and the text — the exported pixels
   * come from the same engine that painted the preview.
   *
   * ONE THING STILL CANNOT SURVIVE, and it is unavoidable rather than a bug:
   * `backdrop-filter` blurs whatever is BEHIND an element, and inside a
   * foreignObject there is no "behind" — the page is not there. No DOM-to-image
   * technique of any kind can reproduce it. That is the entire remaining job of
   * `exportMode`: swap the frosted panels for a flat fill matching what the
   * blur resolves to. Everything else now stays exactly as it is on screen.
   *
   * QUALITY. JPEG at 1.0 — the top of the format — and the largest raster that
   * will actually come back. EXPORT_SCALES is tried highest first: an SVG
   * foreignObject can fail to rasterise at extreme sizes, and it fails by
   * handing back a blank canvas rather than by throwing, so each attempt is
   * checked for actual content before it is accepted. The result goes out as a
   * blob rather than a data URL: base64 inflates a 40 MB image by a third and
   * pushes it through a string, which is where very large exports fall over.
   */
  const graphicRef = useRef(null);

  const handleDownload = async () => {
    const node = graphicRef.current;
    if (!node) return;

    setIsExporting(true);
    setExportMode(true);
    try {
      const canvas = await drawGraphic(node, { background: GRAPHIC_BG, setBackdrop, height: graphicH });
      const blob = await jpegOf(canvas);

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.download = `thunderstorm-outlook-${validDate}.jpg`;
      link.href = url;
      link.click();
      // Give the download a moment to take the URL before it is released.
      setTimeout(() => URL.revokeObjectURL(url), 60000);

      /* in Admin, every download is kept in Saved graphics too, so a graphic that is posted can
         always be opened again and edited */
      if (!basic) {
        saveStudioGraphic({ basic, me, title: autoTitle('downloaded'), state: captureState() })
          .then(() => toast.success(`Exported at ${canvas.width}x${canvas.height}, and kept in Saved graphics`))
          .catch(() => toast.success(`Exported at ${canvas.width}x${canvas.height} (not kept in Saved graphics)`));
      } else toast.success(`Exported at ${canvas.width}x${canvas.height}`);
    } catch (err) {
      console.error('[graphic export]', err);
      toast.error('The graphic could not be exported — see the console for why.');
    } finally {
      setBackdrop(null);
      setExportMode(false);
      setIsExporting(false);
    }
  };

  const visibleHazards = hazardList.filter(h => hazards.includes(h.id));
  const activeMeta = LEVEL_LOOKUP[activeRisk] || levels[0];
  const words = keyWords && !isRadar, said = (l) => (words ? inWords(l) : l).range;       // what the key says beside a level

  /* How well the areas caught the lightning, for the card under the Lightning one. Of the strikes on
     the map (in a regional view, that region's), the share inside a risk area, at that area's own
     hours when it has them (give or take an hour); and of the risk areas, the share that saw a
     strike. The score is the harmonic mean of the two, so it is high only when the areas caught the
     strikes AND were not drawn where none fell. Severe and Conditional Severe are overlays on the
     risk areas, not areas of their own, so they are left out, and so is an area whose hours have
     not begun yet (tomorrow's, on a two-day outlook): it cannot have seen anything. */
  const lightningScore = useMemo(() => {
    if (!showLightning || isRadar || !strikes?.length) return null;
    const now = Date.now();
    const risk = shapes.filter((s) => s.points?.length >= 3 && !isSevereId(s.riskLevel) && !isCondSevereId(s.riskLevel));
    const areas = risk.filter((s) => !(isTimed(s) && keyMs(s.from) > now));
    if (!areas.length) return null;
    const boxes = areas.map((s) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of s.points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      return [x0, y0, x1, y1];
    });
    const seen = new Array(areas.length).fill(false);
    let total = 0, caught = 0;
    for (const st of strikes) {
      const lat = st.lat ?? st.la, lon = st.lon ?? st.lo;
      if (lat == null || lon == null) continue;
      if (viewBox && (lon < viewBox.lonMin || lon > viewBox.lonMax || lat < viewBox.latMin || lat > viewBox.latMax)) continue;
      total++;
      const p = latLonToBox(lat, lon);
      let hit = false;
      areas.forEach((s, i) => {
        const b = boxes[i];
        if (p[0] < b[0] || p[0] > b[2] || p[1] < b[1] || p[1] > b[3]) return;
        if (timedActive(s, st.t, 3600e3) === false || !inShape(p, s)) return;
        hit = true;
        seen[i] = true;
      });
      if (hit) caught++;
    }
    if (!total) return null;
    const pod = caught / total, areaHit = seen.filter(Boolean).length / areas.length;
    const score = pod + areaHit > 0 ? (2 * pod * areaHit) / (pod + areaHit) : 0;
    return { score: Math.round(score * 100), pod: Math.round(pod * 100), caught, total, areasHit: seen.filter(Boolean).length, areas: areas.length, later: risk.length - areas.length };
  }, [showLightning, isRadar, strikes, shapes, viewBox]);

  // --- Timeline: the span of what is marked, and the hour the UKV layer shows ------------
  const timelineValid = useMemo(() => markedSpan(timelineStamps, stampRisks, stampOverlays), [timelineStamps, stampRisks, stampOverlays]);
  const windowBad = (() => { const a = parseLocal(timeline.from), b = parseLocal(timeline.to); return !a || !b || b <= a; })();
  const firstMarked = stampRisks.findIndex(Boolean);
  const overlayIdx = playhead != null
    ? Math.min(timelineStamps.length - 1, Math.floor(playhead))
    : Math.min(timelineStamps.length - 1, overlayCell ?? Math.max(0, firstMarked));
  const overlayTime = timelineStamps[overlayIdx]?.ms;
  const MODEL_FIELD = useMemo(() => ({ v: 'precip_rate', scale: 1, bands: RADAR_BANDS.map((b) => ({ min: b.lo, color: b.color })) }), []);

  // --- Lead time -> "Extended" title ---------------------------------------
  // Day-count between today (local) and the outlook day. 3+ days out flips the
  // title from "Thunderstorm Outlook" to "Extended Thunderstorm Outlook".
  const leadDays = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const out = new Date(validDate + 'T00:00:00');
    return Math.round((out - today) / 86400000);
  }, [validDate]);
  const isExtended = leadDays >= 3;
  const usualTitle = isExtended ? 'Extended Thunderstorm Outlook' : 'Thunderstorm Outlook';
  const outlookTitle = ownTitle.trim() || usualTitle;

  // --- Forecast / Update label ---------------------------------------------
  const forecastLabel = forecastType === 'update'
    ? `Update ${Math.max(1, updateNumber)}`
    : 'Initial Forecast';

  // --- Overnight window label ----------------------------------------------
  // Pretty 12h-ish formatting with a midnight-cross hint.
  const fmtClock = (hhmm) => {
    if (!hhmm) return '';
    const [h, m] = hhmm.split(':').map(Number);
    const hh = String(h).padStart(2, '0');
    const mm = String(m).padStart(2, '0');
    return `${hh}:${mm}`;
  };
  const overnightCrossesMidnight = useMemo(() => {
    if (!overnightStart || !overnightEnd) return false;
    const [sh, sm] = overnightStart.split(':').map(Number);
    const [eh, em] = overnightEnd.split(':').map(Number);
    return (eh * 60 + em) <= (sh * 60 + sm); // end at/earlier than start => next day
  }, [overnightStart, overnightEnd]);
  const overnightLabel = `${fmtClock(overnightStart)} - ${fmtClock(overnightEnd)}${overnightCrossesMidnight ? ' (+1)' : ''}`;

  // --- Responsive scaling --- (GRAPHIC_W/H are module constants, see top)
  const scaleWrapRef = useRef(null);
  const [scale, setScale] = useState(1);

  // Header auto-fit: measure the stacked left-side cards and scale them down if
  // they'd overflow the space above the footer, so every overlay stays visible.
  const headerScaleRef = useRef(null);
  const [headerScale, setHeaderScale] = useState(1);
  const HEADER_AVAIL_H = graphicH - 14 - 54; // top inset + room for the logo in the corner
  /* The preview fills its column (up to 1.7x), re-measured whenever the column changes size,
     not only when the window does. */
  useEffect(() => {
    const el = scaleWrapRef.current;
    if (!el) return undefined;
    const measure = () => {
      setScale(Math.min(1.7, (el.offsetWidth || GRAPHIC_W) / GRAPHIC_W));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  // Measure the header's natural height and scale it down to fit the space
  // above the footer. The scaler div keeps a fixed layout width (transform only
  // affects paint, not layout), so scrollHeight is a stable natural-height
  // measure independent of the applied scale — no feedback loop. Whatever makes
  // the cards taller (words, a card that comes with the strikes) is seen.
  useLayoutEffect(() => {
    const el = headerScaleRef.current;
    if (!el) return undefined;
    const measure = () => {
      const natural = el.scrollHeight;
      setCardsH(natural);
      const next = natural > HEADER_AVAIL_H ? Math.max(0.62, HEADER_AVAIL_H / natural) : 1;
      setHeaderScale(prev => (Math.abs(next - prev) > 0.005 ? next : prev));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const o = new ResizeObserver(measure);
    o.observe(el);
    return () => o.disconnect();
  }, [HEADER_AVAIL_H]);

  /* ── the controls: titled glass sections beside the graphic (studio/StudioUI) ───────────── */
  const lightningPanel = showLightning && (
    <div className="sg-panel">
      <div className="sg-row">
        <span className="sg-status" style={{ '--c': liveStatus === 'connected' ? '#4ade80' : liveStatus === 'unavailable' ? '#f87171' : '#facc15' }} title={map.europe ? 'The lightning record: Blitzortung, and the Met Office over the UK and Ireland, checked every minute' : 'Met Office lightning, checked every minute'}>
          <i />{liveStatus === 'connected' ? 'Live feed' : liveStatus === 'unavailable' ? 'Live feed off' : 'Connecting…'}
        </span>
        <Btn sm icon={RefreshCw} disabled={loadingStrikes} onClick={refreshLightning} title="Re-pull today's strikes and merge any new ones">Refresh</Btn>
        <span className="sg-note"><b>{lightningStats.count.toLocaleString()}</b> {map.europe ? 'strikes in this view' : 'UK & Ireland strikes'} {lightningWindow ? 'in the window' : 'today'}
          {lightningStats.count > 0 && lightningStats.peakHour != null ? <> · peak <b>{fmtHour(lightningStats.peakHour)}–{fmtHour((lightningStats.peakHour + 1) % 24)} {lightningStats.peakZone}</b></> : ''}</span>
      </div>
      {lightningError && <p className="sg-note" style={{ color: 'var(--sg-amber)' }}>{lightningError}</p>}
      {lightningStats.count > 0 && (
        <p className="sg-note">{lightningScore
          ? <>Accuracy <b>{lightningScore.score}%</b>: {lightningScore.caught.toLocaleString()} of {lightningScore.total.toLocaleString()} strikes{viewBox ? ' in this view' : ''} fell in a risk area, and {lightningScore.areasHit} of {lightningScore.areas} areas saw lightning{lightningScore.later > 0 ? ` (${lightningScore.later} still to come are left out)` : ''}. The score is on the graphic, under the Lightning card.</>
          : 'Draw or import risk areas to score them against the strikes.'}</p>
      )}
      <div className="sg-row">
        <span className="sg-label" style={{ margin: 0 }}>Dots</span>
        <Swatches colors={LIGHTNING_SWATCHES} value={lightningColor} onChange={setLightningColor} custom />
        <Btn sm on={lightningOutline} icon={Circle} onClick={() => setLightningOutline((v) => !v)}>Outline</Btn>
        {lightningOutline && <input type="color" className="sg-color" value={lightningOutlineColor} onChange={(e) => setLightningOutlineColor(e.target.value)} title="Outline colour" />}
      </div>
      <div className="sg-row">
        <Btn sm on={lightningWindow} icon={Clock} onClick={() => setLightningWindow((v) => !v)}>Recent only</Btn>
        {lightningWindow && (
          <>
            <input type="range" className="sg-range" min={5} max={1440} step={5} value={windowMinutes} onChange={(e) => setWindowMinutes(Number(e.target.value))} style={{ width: 110 }} />
            <span className="sg-note" style={{ fontFamily: 'ui-monospace, monospace' }}>{windowMinutes >= 60 ? `${Math.floor(windowMinutes / 60)}h${windowMinutes % 60 ? ` ${windowMinutes % 60}m` : ''}` : `${windowMinutes}m`}</span>
            {[['1h', 60], ['3h', 180], ['6h', 360], ['12h', 720], ['24h', 1440]].map(([l, m]) => <Btn key={m} sm on={windowMinutes === m} onClick={() => setWindowMinutes(m)}>{l}</Btn>)}
          </>
        )}
      </div>
    </div>
  );

  const controls = (
    <>
      <Section id="storm-graphic" icon={Zap} color="#eab308" title="Graphic"
        sub={isRadar ? 'Live Met Office radar' : `${outlookTitle} · ${forecastLabel}`}>
        {!basic && <Seg value={graphicMode} onChange={switchMode} color="#eab308" options={[['outlook', 'Outlook', Zap], ['radar', 'Radar', Radar]]} />}
        <div className="sg-grid2">
          <Field label="Outlook day"><input type="date" className="sg-input" value={validDate} onChange={(e) => changeDay(e.target.value)} /></Field>
          <Field label="Second day (optional)">
            <div className="sg-row" style={{ flexWrap: 'nowrap' }}>
              <input type="date" className="sg-input" value={validDate2} onChange={(e) => setValidDate2(e.target.value)} />
              {validDate2 && <Btn icon={X} onClick={() => setValidDate2('')} title="Remove the second day" />}
            </div>
          </Field>
        </div>
        {!isRadar && (
          <>
            <div>
              <span className="sg-label">Forecast issue</span>
              <div className="sg-row">
                <Seg value={forecastType} onChange={setForecastType} options={[['initial', 'Initial forecast'], ['update', 'Update']]} />
                {forecastType === 'update' && (
                  <span className="sg-row" style={{ gap: 4 }}>
                    <Btn sm onClick={() => setUpdateNumber((n) => Math.max(1, n - 1))} aria-label="Previous update number">−</Btn>
                    <b style={{ minWidth: 24, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>{updateNumber}</b>
                    <Btn sm onClick={() => setUpdateNumber((n) => Math.min(99, n + 1))} aria-label="Next update number">+</Btn>
                  </span>
                )}
              </div>
            </div>
            <div>
              <span className="sg-label">Forecast confidence</span>
              <div className="sg-row">
                {CONFIDENCE_LEVELS.map((c) => (
                  <Btn key={c.id} sm on={confidence === c.id} color={c.color} onClick={() => setConfidence(confidence === c.id ? null : c.id)}>
                    <span style={{ display: 'inline-flex', gap: 2 }}>
                      {Array.from({ length: CONFIDENCE_STEPS }, (_, i) => <span key={i} style={{ width: 3, height: 10, borderRadius: 1, background: i < c.bars ? c.color : 'var(--sg-border3)' }} />)}
                    </span>
                    {c.label}
                  </Btn>
                ))}
              </div>
            </div>
            <div className="sg-grid2">
              <Field label="Title"><input className="sg-input" value={ownTitle} maxLength={60} placeholder={usualTitle} onChange={(e) => setOwnTitle(e.target.value)} /></Field>
              <Field label="Line under the title (optional)"><input className="sg-input" value={titleLine} maxLength={90} onChange={(e) => setTitleLine(e.target.value)} /></Field>
            </div>
            <div className="sg-grid2">
              <Field label="Valid until (optional)">
                <div className="sg-row" style={{ flexWrap: 'nowrap' }}>
                  <input type="datetime-local" className="sg-input" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
                  {validUntil && <Btn icon={X} onClick={() => setValidUntil('')} title="Clear the expiry" />}
                </div>
              </Field>
              <Field label="Footer caption"><input className="sg-input" value={footerText} onChange={(e) => setFooterText(e.target.value)} /></Field>
            </div>
          </>
        )}
        <div className="sg-grid2">
          <Field label="Handle"><input className="sg-input" value={handle} onChange={(e) => setHandle(e.target.value)} /></Field>
          {!basic && <Field label="Version"><input className="sg-input" value={version} onChange={(e) => setVersion(e.target.value)} /></Field>}
        </div>
      </Section>

      <Section id="storm-map" icon={MapIcon} color="#38bdf8" title="Map" sub={map.label}>
        <MapViewPicker map={isRadar ? null : map} onEurope={goToEurope} europe={{ frame: mapFrame, onFit: riskShapes(shapes).length ? fitToAreas : null }}
          region={isRadar && isEurope(outlookRegion) ? 'uk' : outlookRegion} areas={mapAreas} context={mapContext} onChange={setMapView} onContext={setMapContext} />
        <div className="sg-row">
          <Btn on={showCities} icon={MapPin} onClick={() => setShowCities((v) => !v)}>Towns</Btn>
          {!isRadar && !basic && <Btn on={showModel} icon={CloudRain} onClick={() => setShowModel((v) => !v)}>{map.europe ? 'ICON-EU rain' : 'UKV rain'}</Btn>}
          {!isRadar && !basic && <Btn on={showLightning} color={lightningColor === '#ffffff' ? '#facc15' : lightningColor} icon={loadingStrikes ? Loader2 : Zap} onClick={toggleLightning}>{loadingStrikes ? 'Loading strikes…' : 'Lightning'}</Btn>}
        </div>
        {showModel && !isRadar && (
          <div className="sg-panel">
            <div className="sg-row">
              <span className="sg-label" style={{ margin: 0 }}>Shows</span>
              <select className="sg-input" style={{ width: 'auto', flex: 1 }} value={overlayCell ?? ''} onChange={(e) => setOverlayCell(e.target.value === '' ? null : Number(e.target.value))}>
                <option value="">The first marked hour{firstMarked >= 0 ? ` (${timelineStamps[firstMarked].weekday} ${timelineStamps[firstMarked].label}:00)` : ''}</option>
                {timelineStamps.map((c, i) => <option key={c.ms} value={i}>{c.weekday} {c.label}:00</option>)}
              </select>
            </div>
            {modelStatus && <span className="sg-status" style={{ '--c': modelStatus.state === 'ok' ? '#4ade80' : modelStatus.state === 'error' || modelStatus.state === 'none' ? '#f87171' : '#facc15' }}><i />{modelStatus.text}</span>}
            <p className="sg-note">{map.europe ? 'DWD ICON-EU rain rate (7 km) from the German weather service’s open data' : 'Met Office UKV 2 km rain rate from the AWS open data'}, in the radar key's colours. It follows the timeline while it plays.</p>
          </div>
        )}
        {!isRadar && lightningPanel}
      </Section>

      {!isRadar && (
        <Section id="storm-areas" icon={Pen} color="#a78bfa" title="Risk areas" sub={`${shapes.length} drawn · ${LEVEL_LOOKUP[activeRisk]?.short || activeRisk} selected`}>
          <div>
            <span className="sg-label">Level for areas and the timeline</span>
            <div className="sg-row">
              {pickLevels.map((r) => (
                <button key={r.id} type="button" className="sg-level" aria-pressed={activeRisk === r.id} style={{ '--c': r.id === COND_SEVERE_ID ? '#94a3b8' : r.color }} onClick={() => setActiveRisk(r.id)}>
                  <i />{r.short}<small>{said(r)}</small>
                </button>
              ))}
            </div>
          </div>
          <div className="sg-row" style={{ justifyContent: 'space-between' }}>
            <span className="sg-note">Beside each level the key says</span>
            <Seg value={words ? 'words' : 'pct'} onChange={(v) => setKeyWords(v === 'words')} options={[['pct', 'Per cents'], ['words', 'Words']]} />
          </div>
          <div>
            <span className="sg-label">On the map</span>
            <Seg value={mapTool} color="#a78bfa" onChange={(t) => { setMapTool(t); if (t === 'draw') setDrawMode(true); }}
              options={[['draw', 'Draw', Pen], ['select', 'Select', MousePointer2], ['text', 'Label', Type], ['arrow', 'Arrow', MoveUpRight], ['cond', 'Conditional', ShieldAlert]]} />
          </div>
          {mapTool === 'draw' && <p className="sg-note">Drag anywhere on the graphic to draw an area in the selected level. Areas can run off the map, under the cards or into the corners.</p>}
          {mapTool === 'select' && <p className="sg-note">Click an area on the graphic to select it, then change it below or drag it to move it. <b>Delete</b> removes it, <b>Esc</b> lets it go. Give areas live at different times their hours and an outline from white to grey: each gets a dashed ring in that shade on the timeline.</p>}
          {sel != null && (
            <div className="sg-panel" style={{ borderColor: 'color-mix(in srgb, #a78bfa 50%, transparent)' }}>
              <div className="sg-row" style={{ justifyContent: 'space-between' }}>
                <span className="sg-note"><b>Selected area</b> · {LEVEL_LOOKUP[shapes[sel].riskLevel]?.short || shapes[sel].riskLevel}{shapes[sel].cond ? ' · conditional' : ''}</span>
                <Btn sm icon={X} onClick={() => setSelectedShape(null)} aria-label="Let go of the area" />
              </div>
              <div className="sg-row">
                {pickLevels.map((r) => (
                  <button key={r.id} type="button" className="sg-level" aria-pressed={shapes[sel].riskLevel === r.id} style={{ '--c': r.id === COND_SEVERE_ID ? '#94a3b8' : r.color, minHeight: 28, padding: '0 9px' }}
                    onClick={() => patchSelected({ riskLevel: r.id, ...(layerOf(r.id) === 'over' ? { cond: false } : {}) })}><i />{r.short}</button>
                ))}
              </div>
              <AreaTimingPanel shape={shapes[sel]} cells={timelineStamps} levelColor={strokeOf({ ...shapes[sel], stroke: null })} onPatch={patchSelected}
                picking={timingPick} onPicking={(on) => { setTimingPick(on); setTimingAnchor(null); }} />
              <div className="sg-row">
                {!isSevereId(shapes[sel].riskLevel) && !isCondSevereId(shapes[sel].riskLevel) && <Btn sm on={!!shapes[sel].cond} color="#a78bfa" onClick={() => patchSelected({ cond: !shapes[sel].cond })}>Conditional</Btn>}
                <Btn sm onClick={() => orderSelected(true)}>To front</Btn>
                <Btn sm onClick={() => orderSelected(false)}>To back</Btn>
                <Btn sm onClick={duplicateSelected}>Duplicate</Btn>
                <Btn sm danger icon={Trash2} onClick={deleteSelected}>Delete</Btn>
              </div>
            </div>
          )}
          {mapTool === 'cond' && (
            <p className="sg-note">Click inside a drawn area to mark it <b>conditional</b> (a dashed, darker outline); click again to clear.
              {shapes.some((s) => s.cond) ? ` ${shapes.filter((s) => s.cond).length} conditional now.` : ''}</p>
          )}
          {mapTool === 'text' && (
            <div className="sg-panel">
              <input className="sg-input" value={annDraft} onChange={(e) => setAnnDraft(e.target.value)} placeholder="Type a label, then click the graphic to place it (e.g. MAIN THREAT 14–18Z)" />
              <div className="sg-row">
                <Swatches colors={ANNOTATION_COLORS} value={annColor} onChange={setAnnColor} />
                <Seg value={annSize} onChange={setAnnSize} options={ANNOTATION_SIZES.map((s) => [s.id, s.label])} />
                <Btn sm on={annPill} onClick={() => setAnnPill((v) => !v)}>Pill</Btn>
                <Btn sm on={annLeader} onClick={() => setAnnLeader((v) => !v)}>Leader line</Btn>
              </div>
              <p className="sg-note">Drag a placed label to move it.</p>
            </div>
          )}
          {mapTool === 'arrow' && (
            <div className="sg-panel">
              <div className="sg-row">
                <span className="sg-note">Drag on the graphic to draw a storm-motion arrow.</span>
                <Swatches colors={ANNOTATION_COLORS} value={arrowColor} onChange={setArrowColor} />
              </div>
              <div className="sg-row">
                <Btn sm danger icon={Eraser} disabled={!arrows.length} onClick={clearArrows}>Clear arrows</Btn>
              </div>
            </div>
          )}
          {annotations.length > 0 && (
            <div>
              <span className="sg-label">Labels ({annotations.length})</span>
              <div className="sg-list">
                {annotations.map((a) => (
                  <div key={a.id} className="sg-item" style={editingAnnId === a.id ? { borderColor: '#a78bfa' } : undefined}>
                    <span style={{ flex: '0 0 12px', height: 12, borderRadius: 3, background: a.color, border: '1px solid rgba(0,0,0,0.3)' }} />
                    <input className="sg-input" style={{ minHeight: 30, padding: '4px 8px' }} value={a.text} onChange={(e) => updateAnnotation(a.id, { text: e.target.value })} onFocus={() => setEditingAnnId(a.id)} />
                    <Btn sm on={a.leader} onClick={() => updateAnnotation(a.id, { leader: !a.leader })}>Leader</Btn>
                    <Btn sm on={a.pill} onClick={() => updateAnnotation(a.id, { pill: !a.pill })}>Pill</Btn>
                    <Btn sm danger icon={Trash2} onClick={() => removeAnnotation(a.id)} aria-label="Delete label" />
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="sg-row">
            <Btn sm icon={Undo2} disabled={!history.canUndo} onClick={history.undo} title="Undo (Ctrl+Z)">Undo</Btn>
            <Btn sm icon={Redo2} disabled={!history.canRedo} onClick={history.redo} title="Redo (Ctrl+Y)">Redo</Btn>
            <Btn sm danger icon={Eraser} disabled={!shapes.length} onClick={clearShapes}>Clear areas</Btn>
            <Btn sm on={!showShapes} icon={showShapes ? Eye : EyeOff} onClick={() => setShowShapes((v) => !v)}>{showShapes ? 'Hide areas' : 'Areas hidden'}</Btn>
            {Math.max(0, ...order) > 1 && <Btn sm icon={Clock} onClick={() => setShapes(shadeByTiming)} title="Outline the timed areas from white (first) to grey (last)">Shade by time</Btn>}
            <label className="sg-row" style={{ gap: 6 }}>
              <span className="sg-note">Opacity</span>
              <input type="range" className="sg-range" min="20" max="100" step="5" value={Math.round(drawOpacity * 100)} onChange={(e) => setDrawOpacity(Number(e.target.value) / 100)} style={{ width: 80 }} />
              <span className="sg-note" style={{ minWidth: 30, fontFamily: 'ui-monospace, monospace' }}>{Math.round(drawOpacity * 100)}%</span>
            </label>
          </div>
          {shapes.length > 0 && (
            <div className="sg-row" style={{ gap: 5 }}>
              {shapes.map((s, i) => {
                const m = LEVEL_LOOKUP[s.riskLevel] || GRAPHIC_LEVELS[0];
                const canCond = !isSevereId(s.riskLevel) && !isCondSevereId(s.riskLevel);
                return (
                  <span key={i} className="sg-chipx" onMouseEnter={() => setHoverShape(i)} onMouseLeave={() => setHoverShape(null)}
                    style={{ '--c': s.riskLevel === COND_SEVERE_ID ? '#94a3b8' : m.color, borderStyle: s.cond ? 'dashed' : 'solid', ...(sel === i ? { boxShadow: '0 0 0 2px var(--sg-text)' } : {}) }}>
                    <button type="button" onClick={() => { setSelectedShape(i); setMapTool('select'); }} title={isTimed(s) ? `Select this area · ${order[i]}${['st', 'nd', 'rd'][order[i] - 1] || 'th'} by time` : 'Select this area (it is outlined on the graphic)'}>
                      {s.stroke != null && <span style={{ width: 9, height: 9, borderRadius: '50%', border: `2px solid ${shadeColor(s.stroke)}`, marginRight: 4, boxShadow: '0 0 0 1px rgba(0,0,0,0.45)' }} />}
                      {m.short}{order[i] ? <sup style={{ marginLeft: 2, fontSize: 9 }}>{order[i]}</sup> : null}
                    </button>
                    {canCond && <button type="button" onClick={() => setShapes((prev) => prev.map((sh, j) => (j === i ? { ...sh, cond: !sh.cond } : sh)))} title="Conditional" style={s.cond ? { background: 'rgba(0,0,0,0.3)', color: '#fff' } : undefined}>C</button>}
                    <button type="button" onClick={() => setShapes((prev) => prev.filter((_, j) => j !== i))} aria-label="Delete area"><X /></button>
                  </span>
                );
              })}
            </div>
          )}
          {!basic && (
            <div className="sg-row">
              <Btn on={showNovaPanel} color="#818cf8" icon={DownloadCloud} onClick={() => { setShowNovaPanel((v) => !v); setShowAutoPanel(false); }}>Import from TCM NOVA</Btn>
              <Btn on={showAutoPanel} color="#38bdf8" icon={Wand2} onClick={() => { setShowAutoPanel((v) => !v); setShowNovaPanel(false); }}>Start from the automatic outlook</Btn>
            </div>
          )}
          {showAutoPanel && !basic && <AutoOutlookPanel europe={map.europe} onStart={applyAuto} />}
          {showNovaPanel && !basic && (
            <NovaImportPanel key={map.europe ? 'europe' : 'uk'} view={view} europe={map.europe ? { box: map.box, fit: fitFrame } : null} timeline={timeline} validDate={validDate} hazardFields={NOVA_HAZARD_FIELDS} onImport={applyNova}
              levels={GRAPHIC_LEVELS.filter((l) => !isSevereId(l.id) && !isCondSevereId(l.id)).map((l) => ({ id: l.id, short: l.short, keyMin: (LEVEL_RANGE[l.id]?.[0] ?? 0) / 100 }))} />
          )}
        </Section>
      )}

      {!isRadar && (
        <Section id="storm-timeline" icon={Clock} color="#22c55e" title="Timeline" sub={timelineValid?.label || 'Nothing marked yet'}>
          <div className="sg-grid2">
            <Field label="From"><input type="datetime-local" className="sg-input" value={timeline.from} onChange={(e) => setWindow({ from: e.target.value })} /></Field>
            <Field label="To"><input type="datetime-local" className="sg-input" value={timeline.to} onChange={(e) => setWindow({ to: e.target.value })} /></Field>
          </div>
          {windowBad && <p className="sg-note" style={{ color: 'var(--sg-amber)' }}>The end is not after the start, so the timeline shows 24 hours from the start.</p>}
          <div className="sg-row">
            <Seg value={timeline.gran} onChange={(g) => setWindow({ gran: g })} color="#22c55e" options={GRANS} />
            <span className="sg-note">{timelineStamps.length} cells</span>
          </div>
          <div className="sg-row">
            <Btn sm on={timelineRangeMode} color="#a78bfa" icon={Clock} onClick={() => setTimelineRangeMode((v) => !v)}>Range fill</Btn>
            {timelineRangeMode && <span className="sg-note" style={{ color: '#a78bfa' }}>{rangeAnchor == null ? 'Click the first cell…' : 'Now click the last cell'}</span>}
            <span className="sg-grow" />
            <Btn sm danger icon={Eraser} disabled={!anyStamps} onClick={clearTimeline}>Clear marks</Btn>
          </div>
          <p className="sg-note">Click the hours on the graphic's timeline to mark them with the selected level ({LEVEL_LOOKUP[activeRisk]?.short}); click again to clear. Marks stay on their hours when you change the window or the cell size.</p>
          <div className="sg-row">
            <Btn sm on={overnightEnabled} color="#a78bfa" icon={Clock} onClick={() => setOvernightEnabled((v) => !v)}>Overnight period</Btn>
            {overnightEnabled && (
              <>
                <input type="time" className="sg-input" style={{ width: 110 }} value={overnightStart} onChange={(e) => setOvernightStart(e.target.value)} aria-label="Overnight from" />
                <span className="sg-note">to</span>
                <input type="time" className="sg-input" style={{ width: 110 }} value={overnightEnd} onChange={(e) => setOvernightEnd(e.target.value)} aria-label="Overnight to" />
                {overnightCrossesMidnight && <span className="sg-note">next day</span>}
              </>
            )}
          </div>
        </Section>
      )}

      <Section id="storm-hazards" icon={AlertTriangle} color="#f97316" title={isRadar ? 'Conditions' : 'Hazards'}
        sub={showLightning ? 'Off while lightning is shown' : `${visibleHazards.length} on the graphic`}>
        <div className="sg-row" style={{ opacity: showLightning ? 0.45 : 1, pointerEvents: showLightning ? 'none' : 'auto' }}>
          {hazardList.map((h) => {
            const on = hazards.includes(h.id);
            const HIcon = h.Icon;
            return (
              <span key={h.id} className="sg-row" style={{ gap: 0, flexWrap: 'nowrap' }}>
                <Btn sm on={on} color={h.color} onClick={() => toggleHazard(h.id)} style={on && !isRadar ? { borderTopRightRadius: 0, borderBottomRightRadius: 0 } : undefined}>
                  {h.customIcon === 'hail' ? <HailIcon size={13} color="currentColor" /> : h.customIcon === 'flood' ? <FloodHouseIcon size={13} color="currentColor" /> : HIcon ? <HIcon /> : null}
                  {h.label}
                </Btn>
                {on && !isRadar && (
                  <input type="number" className="sg-input" min={0} max={100} step={5} placeholder={typeof hazardPct[h.id] === 'string' ? hazardPct[h.id] : '%'} value={typeof hazardPct[h.id] === 'string' ? '' : hazardPct[h.id] ?? ''} title={`${h.label}: chance (%), optional`}
                    style={{ width: 56, minHeight: 28, padding: '3px 6px', borderTopLeftRadius: 0, borderBottomLeftRadius: 0, borderLeft: 0 }}
                    onChange={(e) => {
                      const v = e.target.value;
                      setHazardPct((p) => {
                        const next = { ...p };
                        if (v === '') delete next[h.id]; else next[h.id] = Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
                        return next;
                      });
                    }} />
                )}
              </span>
            );
          })}
        </div>
        {!isRadar && <p className="sg-note">A percentage is optional; left blank, the hazard shows without one.</p>}
      </Section>

      {!isRadar && (
        <Section id="storm-discussion" icon={FileText} color="#60a5fa" title="Discussion" sub={discussionEnabled && discussionText.trim() ? 'Shown on the graphic' : 'Not shown'} defaultOpen={false}>
          <Btn sm on={discussionEnabled} color="#22c55e" onClick={() => setDiscussionEnabled((v) => !v)}>{discussionEnabled ? 'Shown on the graphic' : 'Show on the graphic'}</Btn>
          <textarea className="sg-input" rows={4} value={discussionText} onChange={(e) => setDiscussionText(e.target.value)}
            placeholder="A short forecaster discussion (2–3 lines), e.g. Surface heating and a sharpening trough drive scattered storms from midday; the greatest hail and lightning risk is over central and eastern England." />
        </Section>
      )}

      <Section id="storm-export" icon={Download} color="#0ea5e9" title="Save & export">
        <div className="sg-row">
          <Btn primary color="#0ea5e9" icon={isExporting ? Loader2 : Download} disabled={isExporting} onClick={handleDownload}>{isExporting ? 'Exporting…' : 'Download JPG'}</Btn>
          {!isRadar && !basic && <Btn primary color="#7c3aed" icon={Download} disabled={isExporting} onClick={handleExportVideo} title="Render a WebM of the timeline sweep">Export WebM</Btn>}
        </div>
        {basic && !me && (
          <p className="sg-note">Log in to save your graphics to your account and open them again later. <button type="button" className="sg-link" onClick={() => mwuk.auth.redirectToLogin()}>Log in</button></p>
        )}
        <div className="sg-row" style={{ flexWrap: 'nowrap' }}>
          <input className="sg-input" value={saveName} onChange={(e) => setSaveName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleSaveToStudio()} placeholder="Name this graphic (e.g. Day 1 Slight Risk)" />
          <Btn on={saveSuccess} color="#22c55e" icon={saving ? Loader2 : saveSuccess ? Check : Save} disabled={saving || !saveName.trim()} onClick={() => handleSaveToStudio()}>{saveSuccess ? 'Saved' : 'Save'}</Btn>
        </div>
        {!basic && <p className="sg-note">Every JPG you download is kept here too.</p>}
        <Btn on={showLoadPanel} color="#fbbf24" icon={FolderOpen} onClick={() => (showLoadPanel ? setShowLoadPanel(false) : openLoadPanel())}>Saved graphics</Btn>
        {showLoadPanel && savedList(() => {})}
      </Section>
    </>
  );

  /* quick tools over the graphic, so drawing never needs the controls scrolled into view */
  const penOn = mapTool === 'draw' && drawMode;
  /* the saved graphics, newest first; `after` runs once one is opened */
  function savedList(after) {
    return <SavedList items={savedGraphics} loading={loadingGraphics} onOpen={(g) => { loadState(g); after(); }} onDelete={deleteSaved} />;
  }
  const toolbar = (
    <div className="sg-toolbar">
      {!isRadar && (
        <>
          <Btn sm on={penOn} color="#a78bfa" icon={penOn ? Pen : MousePointer} onClick={() => { if (mapTool !== 'draw') { setMapTool('draw'); setDrawMode(true); } else setDrawMode((d) => !d); }}>{penOn ? 'Drawing' : 'Draw'}</Btn>
          <span className="sg-row" style={{ gap: 3 }}>
            {pickLevels.filter((l) => !isCondSevereId(l.id)).map((r) => (
              <button key={r.id} type="button" title={sel != null ? `Make the selected area ${r.short}` : `${r.short} · ${said(r)}`} aria-pressed={activeRisk === r.id}
                onClick={() => { setActiveRisk(r.id); if (sel != null) patchSelected({ riskLevel: r.id, ...(layerOf(r.id) === 'over' ? { cond: false } : {}) }); }}
                style={{ width: 22, height: 22, borderRadius: 7, cursor: 'pointer', padding: 0, background: isSevereId(r.id) ? 'repeating-linear-gradient(45deg, #312e81 0 3px, transparent 3px 6px)' : r.color,
                  border: activeRisk === r.id ? '2px solid var(--sg-text)' : '2px solid transparent', boxShadow: '0 0 0 1px rgba(0,0,0,0.25)' }} />
            ))}
          </span>
          <Btn sm on={mapTool === 'select'} color="#a78bfa" icon={MousePointer2} onClick={() => setMapTool('select')} title="Select an area on the graphic">Select</Btn>
          {sel != null && <Btn sm danger icon={Trash2} onClick={deleteSelected} title="Delete the selected area" />}
          <span className="sg-sep" />
          <Btn sm on={isAnimating} color="#22c55e" disabled={isExporting} onClick={() => setIsAnimating((v) => !v)} title="Play the timeline hour by hour">{isAnimating ? '❚❚ Pause' : '▶ Play'}</Btn>
        </>
      )}
      <Btn sm icon={Undo2} disabled={!history.canUndo} onClick={history.undo} title="Undo (Ctrl+Z)" />
      <Btn sm icon={Redo2} disabled={!history.canRedo} onClick={history.redo} title="Redo (Ctrl+Y)" />
      <span className="sg-grow" />
      <Btn sm on={saveSuccess} color="#22c55e" icon={saving ? Loader2 : saveSuccess ? Check : Save} disabled={saving} onClick={() => handleSaveToStudio(true)}
        title={saveName.trim() ? `Save as "${saveName.trim()}"` : 'Save this graphic (named for its days, or type a name under Save & export)'}>{saveSuccess ? 'Saved' : 'Save'}</Btn>
      <Btn sm on={savedPop} color="#fbbf24" icon={FolderOpen} data-pop-toggle onClick={() => { if (!savedPop) loadSaved(); setSavedPop((v) => !v); }} title="Open a saved graphic">Saved</Btn>
      <Btn sm primary color="#0ea5e9" icon={isExporting ? Loader2 : Download} disabled={isExporting} onClick={handleDownload}>JPG</Btn>
      {savedPop && <Popover title="Saved graphics" onClose={() => setSavedPop(false)}>{savedList(() => setSavedPop(false))}</Popover>}
    </div>
  );

  /* ============ GRAPHIC (exported area) ============ */
  return (
    <StudioLayout controls={controls} toolbar={toolbar} preview={(
      <div ref={scaleWrapRef} style={{
        width: '100%', height: graphicH * scale + EDGE_H, overflow: 'hidden', position: 'relative',
        display: 'flex', justifyContent: 'center',
      }}>
        <GlassBackdropContext.Provider value={backdrop}>
        <div ref={graphicRef} data-graphic-root=""
          onMouseDown={handleDown} onMouseMove={handleMove} onMouseUp={handleUp} onMouseLeave={handleUp}
          onTouchStart={handleDown} onTouchMove={handleMove} onTouchEnd={handleUp}
          style={{
          cursor: mapTool === 'text' ? 'text' : mapTool === 'arrow' ? 'crosshair' : mapTool === 'cond' || mapTool === 'select' ? 'pointer' : (drawMode ? 'crosshair' : 'default'),
          userSelect: 'none',
          touchAction: (surfaceActive && (drawMode || mapTool === 'arrow')) ? 'none' : 'auto',
          width: GRAPHIC_W, height: graphicH, position: 'relative', overflow: 'hidden',
          borderRadius: 24, fontFamily: "'Archivo','DM Sans',system-ui,sans-serif",
          background: '#06040f', flexShrink: 0,
          transform: `scale(${scale})`, transformOrigin: 'top center',
          border: isRadar ? '3px solid rgba(56,189,248,0.55)' : '3px solid rgba(125,140,232,0.55)',
        }}>
          {/* -- Backdrop -- */}
          {isRadar ? (
            <>
              <img src="https://images.unsplash.com/photo-1534274988757-a28bf1a57c17?q=80&w=1600&auto=format&fit=crop" alt="" crossOrigin="anonymous" style={{
                position: 'absolute', inset: 0, width: '100%', height: '100%',
                objectFit: 'cover', pointerEvents: 'none',
                filter: 'blur(1.8px) brightness(0.65)',
              }} />
              <div style={{
                position: 'absolute', inset: 0, pointerEvents: 'none',
                background: 'linear-gradient(170deg, rgba(4,12,32,0.58) 0%, rgba(6,14,28,0.35) 40%, rgba(8,14,26,0.38) 65%, rgba(4,12,32,0.62) 100%)',
              }} />
            </>
          ) : (
            <GraphicPhoto src={STORM_BG_URL} />
          )}

          <GraphicGrain />

          {/* The day/days this graphic is for now render inline under the title. */}

          {/* -- HEADER -- */}
          {/* The header content auto-scales down if the stacked cards would
              otherwise run past the footer, so every overlay on the left stays
              fully visible (and is captured intact in the JPG export). */}
          <div style={{
            position: 'absolute', top: 14, left: 18, right: 18, bottom: 54,
            zIndex: 5, pointerEvents: 'none',
          }}>
          <div ref={headerScaleRef} style={{
            transformOrigin: 'top left',
            transform: headerScale < 1 ? `scale(${headerScale})` : 'none',
          }}>
          <div style={{
            display: 'flex', flexDirection: 'column', gap: 8,
          }}>
            <div style={{
              display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10,
              /* Reserve room for the date card, which is pinned to the graphic's
                 top-right corner OUTSIDE this scaler (see the DATE CARD block
                 above) so the title never runs underneath it.

                 Divided by headerScale because this padding sits INSIDE the
                 scaler and the card does not. At scale s the padding PAINTS s
                 times as wide while the card keeps its full width, so a flat
                 200 became 124 at the 0.62 floor against a two-date card ~142
                 wide — the card landed on the title. Dividing keeps the painted
                 gap constant at every scale.

                 The feedback this creates (wider padding -> title wraps ->
                 header taller -> smaller scale -> wider padding) is weak and
                 settles: the title row is ~50px of a ~670px natural height, and
                 the 0.005 threshold in the measuring effect stops the chase.
                 The clamp bounds it even if a future title makes it stronger. */
              paddingRight: !isRadar ? 18 : 0,
            }}>

              <div style={{ display: 'flex', alignItems: 'center', flex: 1 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <GraphicTitle own={!isRadar && !!ownTitle.trim()} size={isRadar ? 31 : (showLightning ? 22 : ownTitle.trim() ? titleSize(ownTitle.trim()) : (isExtended ? 25 : 31))}>{isRadar
                    ? <><Radar style={{ width: 28, height: 28, color: '#7dd3fc' }} strokeWidth={2.2} /> Radar</>
                    : showLightning ? 'Outlook Lightning Verification'
                    : <>{isExtended && !ownTitle.trim() ? 'Extended ' : ''}<Zap style={{ width: 28, height: 28, color: '#ffffff', flexShrink: 0 }} strokeWidth={2.4} fill="#ffffff" /> {ownTitle.trim() || 'Thunderstorm Outlook'}</>}</GraphicTitle>
                  {!isRadar && !showLightning && titleLine.trim() && <TitleLine>{titleLine.trim()}</TitleLine>}

                  {!isRadar && <DayChips from={validDate} to={validDate2 || null} extended={isExtended ? leadDays : null}>{map.europe && <EuropeChips />}</DayChips>}

                  {isRadar && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2 }}>
                      <span style={{
                        padding: '1px 6px', borderRadius: 4, fontSize: 7.5, fontWeight: 800,
                        background: 'rgba(239,68,68,0.85)', color: '#fff',
                        letterSpacing: '0.14em', textTransform: 'uppercase',
                        border: '1px solid rgba(248,113,113,0.5)',
                      }}>LIVE</span>
                      <span style={{
                        fontSize: 11, fontWeight: 700, color: 'rgba(226,232,240,0.90)',
                        letterSpacing: '0.13em', textTransform: 'uppercase',
                      }}>{new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })} {tzAbbr}</span>
                    </div>
                  )}
                </div>
              </div>

            </div>

            {!isRadar && <TimelinePill stamps={timelineStamps} stampRisks={stampRisks} stampOverlays={stampOverlays} levels={GRAPHIC_LEVELS} onStampClick={cycleStamp} rangeAnchor={timingAnchor ?? rangeAnchor} validLabel={timelineValid?.label} playhead={playhead} exportMode={exportMode}
              rings={showShapes ? timingRings(shapes, timelineStamps, strokeOf, sel) : []} />}


            {!isRadar && overnightEnabled && (
              <div style={{
                ...glass({
                  padding: '8px 14px', display: 'flex', alignItems: 'center', gap: 11,
                  borderRadius: 12, alignSelf: 'flex-start',
                }, glassMode),
                border: '1px solid rgba(167,139,250,0.45)',
              }}>
                <GlassSheen />
                <span style={{
                  position: 'relative', zIndex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  width: 26, height: 26, borderRadius: '50%', flexShrink: 0,
                  background: 'rgba(167,139,250,0.22)', border: '1px solid rgba(167,139,250,0.55)',
                }}>
                  {/* moon glyph */}
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#c4b5fd" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                  </svg>
                </span>
                <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
                  <span style={{
                    fontSize: 8, fontWeight: 800, letterSpacing: '0.20em', textTransform: 'uppercase',
                    color: 'rgba(196,181,253,0.95)',
                  }}>Overnight Risk Period</span>
                  <span style={{
                    fontSize: 15, fontWeight: 800, color: '#fff', letterSpacing: '0.01em',
                    fontFamily: "'Archivo','DM Sans',system-ui,sans-serif",
                  }}>{overnightLabel}</span>
                </div>
              </div>
            )}

            <KeyCard levels={words ? levels.map(inWords) : levels} words={words} title={isRadar ? 'Rain Rate' : 'Risk Key'} radar={isRadar} confidence={confidence} mode={glassMode}
              note={isRadar ? 'Source: Met Office radar & lightning' : usesSevere ? 'SVRE = Severe Tstorm risk · COND = conditional' : null} />

            {/* Hazards card — hidden while the lightning overlay is active, since
                lightning mode is a verification view, not a hazard forecast. */}
            {!showLightning && visibleHazards.length > 0 && <HazardsCard hazards={visibleHazards} pct={hazardPct} title={isRadar ? 'Conditions' : 'Hazards'} width={map.europe ? 170 : undefined} mode={glassMode} />}

            {/* Lightning verification stats card — shown on the graphic itself
                (and in exports) only while the lightning overlay is active.
                Mirrors the count + peak-hour readout from the control panel. */}
            {showLightning && (
              <div style={{ ...glass({ padding: '8px 10px', borderRadius: 12, alignSelf: 'flex-start', width: 150 }, glassMode) }}>
                <GlassSheen />
                <span style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', gap: 5, marginBottom: 6, paddingBottom: 5, borderBottom: '1px solid rgba(255,255,255,0.10)', fontSize: 8.5, fontWeight: 800, letterSpacing: '0.18em', color: 'rgba(148,163,184,0.95)', textTransform: 'uppercase' }}>
                  <Zap style={{ width: 10, height: 10, color: '#facc15' }} fill="#facc15" strokeWidth={2.2} /> Lightning
                </span>
                <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', gap: 9 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <span style={{ fontSize: 19, fontWeight: 800, color: '#fde68a', lineHeight: 1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                      {lightningStats.count.toLocaleString()}
                    </span>
                    <span style={{ fontSize: 7.5, fontWeight: 700, color: 'rgba(148,163,184,0.95)', letterSpacing: '0.12em', textTransform: 'uppercase' }}>
                      {lightningWindow
                        ? `Strikes · Last ${windowMinutes >= 60 ? (windowMinutes % 60 ? `${Math.floor(windowMinutes/60)}h ${windowMinutes%60}m` : `${Math.floor(windowMinutes/60)}h`) : `${windowMinutes}m`}`
                        : 'Strikes Today'}
                    </span>
                  </div>
                  {lightningStats.count > 0 && lightningStats.peakHour != null && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                      <span style={{ fontSize: 12, fontWeight: 800, color: '#fff', lineHeight: 1.05, letterSpacing: '-0.01em' }}>
                        {fmtHour(lightningStats.peakHour)}–{fmtHour((lightningStats.peakHour + 1) % 24)}
                      </span>
                      <span style={{ fontSize: 7.5, fontWeight: 700, color: 'rgba(148,163,184,0.95)', letterSpacing: '0.12em', textTransform: 'uppercase' }}>
                        Peak{lightningStats.peakZone ? ` · ${lightningStats.peakZone}` : ''} · {lightningStats.peakCount.toLocaleString()}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Accuracy card — how well the drawn areas caught the strikes shown (see lightningScore) */}
            {showLightning && lightningScore && (() => {
              const c = lightningScore.score >= 70 ? '#4ade80' : lightningScore.score >= 40 ? '#facc15' : '#f87171';
              const sub = { fontSize: 7.5, fontWeight: 700, color: 'rgba(148,163,184,0.95)', letterSpacing: '0.12em', textTransform: 'uppercase' };
              return (
                <div style={{ ...glass({ padding: '8px 10px', borderRadius: 12, alignSelf: 'flex-start', width: 150 }, glassMode) }}>
                  <GlassSheen />
                  <span style={{ position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', gap: 5, marginBottom: 6, paddingBottom: 5, borderBottom: '1px solid rgba(255,255,255,0.10)', fontSize: 8.5, fontWeight: 800, letterSpacing: '0.18em', color: 'rgba(148,163,184,0.95)', textTransform: 'uppercase' }}>
                    <Target style={{ width: 10, height: 10, color: c }} strokeWidth={2.6} /> Accuracy
                  </span>
                  <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', gap: 7 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontSize: 19, fontWeight: 800, color: c, lineHeight: 1, letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                        {lightningScore.score}<span style={{ fontSize: 11, marginLeft: 1 }}>%</span>
                      </span>
                      <span style={{ display: 'block', height: 3, borderRadius: 2, background: 'rgba(255,255,255,0.12)', overflow: 'hidden' }}>
                        <span style={{ display: 'block', height: '100%', width: `${lightningScore.score}%`, background: c, borderRadius: 2 }} />
                      </span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                      <span style={{ fontSize: 12, fontWeight: 800, color: '#fff', lineHeight: 1.05, fontVariantNumeric: 'tabular-nums' }}>{lightningScore.pod}%</span>
                      <span style={sub}>Strikes in risk areas</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                      <span style={{ fontSize: 12, fontWeight: 800, color: '#fff', lineHeight: 1.05, fontVariantNumeric: 'tabular-nums' }}>{lightningScore.areasHit} / {lightningScore.areas}</span>
                      <span style={sub}>Areas with lightning</span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Forecast discussion card — forecaster narrative, left column.
                Display-only; inherits the header's pointer-events:none. Width
                matches the other cards so it clears the centred map, and the
                body is line-clamped so a long discussion can't run under the
                footer or off the bottom of the graphic. */}
            {!isRadar && discussionEnabled && discussionText.trim() && <DiscussionCard text={discussionText.trim()} {...(map.europe ? { width: 170, size: 9.6, lines: 15 } : {})} mode={glassMode} />}
          </div>
          </div>{/* /header auto-fit scaler */}
          </div>{/* /header bottom-anchored wrapper */}

          {/* -- MAP + VECTOR DRAWING --
              The map sits in its box; what is drawn can go anywhere on the graphic. The box's two map
              layers (the ground, then rain, cities and lightning) clip to it as before. The drawings
              between and above them keep the box's 0..1 coordinates, so they stay registered with the
              map, but are drawn on layers that reach far past the box on every side (studio/graphicMap
              DrawLayer): an area can run out over the sea, under the cards or into the corners. The
              pointer is taken on the whole graphic (its root's handlers), not only over the box.
              Europe's land is the whole graphic itself, faded out under the cards. */}
          {map.europe && <EuropeLand data={map.data} zoom={outlookZoom} marked={map.marked} context={mapContext} />}
          {!map.europe && <div ref={mapWrapRef} style={mapBox(MAP_TOP)}>
           <div style={{
             position: 'absolute', inset: 0,
             transform: outlookZoom.transform, transformOrigin: '0 0',
             transition: 'transform 0.25s ease',
           }}>
            <CountyLand data={counties} view={view} k={outlookZoom.k} context={mapContext} />
            {isRadar && <UKRadarLayer opacity={0.88} projectPt={projectPt} viewW={VIEW_W} viewH={VIEW_H} bbox={viewBox ? { lonMin: viewBox.lonMin - 0.6, lonMax: viewBox.lonMax + 0.6, latMin: viewBox.latMin - 0.4, latMax: viewBox.latMax + 0.4 } : MAP_BBOX} />}
            {isRadar && <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 2, backgroundImage: 'repeating-linear-gradient(0deg, rgba(0,0,0,0.07) 0px, rgba(0,0,0,0.07) 1px, transparent 1px, transparent 3px)' }} />}
           </div>
          </div>}
          {showShapes && (
              <DrawLayer map={map} faded>
                <defs><SevereHatch s={map.s} /></defs>
                <RiskAreas cover={drawOpacity} s={map.s} areas={shapes.map((s, i) => ({ level: s.riskLevel, rank: SEV[s.riskLevel] ?? -1, m: LEVEL_LOOKUP[s.riskLevel] || activeMeta, d: shapePaths[i], cond: !!s.cond, stroke: s.stroke, holes: !!s.holes, shown: animOpacityFor(s) / drawOpacity }))} />
                {/* the selected area (dashed white) and the one under a chip (dotted), never exported */}
                {!exportMode && [[hoverShape, false], [sel, true]].map(([idx, main]) => (idx != null && shapes[idx] && (main || idx !== sel) ? (
                  <path key={main ? 'sel' : 'hov'} d={shapePaths[idx]} fill="none" stroke={main ? '#ffffff' : 'rgba(255,255,255,0.75)'} strokeWidth={(main ? 4.5 : 3) * map.s}
                    strokeDasharray={main ? dashes(11, 7, map.s) : dashes(3, 6, map.s)} strokeLinejoin="round" strokeLinecap="round" style={{ filter: 'drop-shadow(0 0 3px rgba(0,0,0,0.9))' }} />
                ) : null))}
                {currentPath.length > 1 && (
                  <path d={map.draft(currentPath)}
                    fill={activeMeta.fill} stroke={activeMeta.border}
                    strokeWidth={3 * map.s} strokeDasharray={dashes(6, 4, map.s)}
                    strokeLinejoin="round" strokeLinecap="round" opacity={0.85}
                  />
                )}
              </DrawLayer>
            )}
          {map.europe ? (
            <>
              <EuropeOverlay map={map} enabled={showModel && !isRadar} field={MODEL_FIELD} timeMs={overlayTime} onStatus={setModelStatus} />
              {showLightning && strikes && <EuropeStrikes map={map} strikes={strikes} color={lightningColor} outline={lightningOutline} outlineColor={lightningOutlineColor} />}
              {showLightning && <EuropeLines data={map.data} zoom={outlookZoom} marked={map.marked} />}
            </>
          ) : <div style={{ ...mapBox(MAP_TOP), pointerEvents: 'none' }}>
           <div style={{
             position: 'absolute', inset: 0,
             transform: outlookZoom.transform, transformOrigin: '0 0',
             transition: 'transform 0.25s ease',
           }}>
            <ModelOverlay enabled={showModel && !isRadar} field={MODEL_FIELD} timeMs={overlayTime} box={viewBox} k={outlookZoom.k} onStatus={setModelStatus} />
            {showCities && <TownLabels data={counties} view={view} k={outlookZoom.k} />}
            {showLightning && strikes && <LightningLayer strikes={strikes} color={lightningColor} outline={lightningOutline} outlineColor={lightningOutlineColor} />}
            {/* County outlines drawn ON TOP of the lightning dots so the borders stay visible over the strike overlay. */}
            {showLightning && <CountyLand data={counties} view={view} k={outlookZoom.k} linesOnly zIndex={5.5} />}
           </div>
          </div>}
          {/* the outlines again over the strikes, exactly as they are drawn without them */}
          {showShapes && showLightning && shapes.length > 0 && (
              <DrawLayer map={map} faded over>
                {shapes.map((s, i) => <RiskArea key={i} lines level={s.riskLevel} m={LEVEL_LOOKUP[s.riskLevel] || activeMeta} d={shapePaths[i]} cond={!!s.cond} stroke={s.stroke} opacity={animOpacityFor(s)} s={map.s} />)}
              </DrawLayer>
            )}
          {/* Europe's names stay over the coasts, the strikes and the outlines */}
          {map.europe && showCities && <EuropeLabels data={map.data} zoom={outlookZoom} marked={map.marked} />}
          {/* -- STORM-MOTION ARROWS -- */}
            {(arrows.length > 0 || arrowDraft) && (
              <DrawLayer map={map} over>
                <defs>
                  {[...arrows, ...(arrowDraft ? [{ id: 'draft', color: arrowColor }] : [])].map(a => (
                    <marker key={`mk-${a.id}`} id={`arrowhead-${a.id}`} markerWidth="9" markerHeight="9"
                      refX="6" refY="4.5" orient="auto" markerUnits="strokeWidth">
                      <path d="M0,0 L9,4.5 L0,9 L2.6,4.5 Z" fill={a.color} stroke="rgba(0,0,0,0.45)" strokeWidth="0.5" />
                    </marker>
                  ))}
                </defs>
                {arrows.map(a => {
                  const [x1, y1] = map.at([a.x1, a.y1]), [x2, y2] = map.at([a.x2, a.y2]);
                  // gentle curve: control point offset perpendicular to the line
                  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
                  const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
                  const cx = mx - (dy / len) * len * 0.12, cy = my + (dx / len) * len * 0.12;
                  const d = `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`;
                  return (
                    <g key={a.id}>
                      <path d={d} fill="none" stroke="rgba(0,0,0,0.5)" strokeWidth={9 * map.s} strokeLinecap="round" />
                      <path d={d} fill="none" stroke={a.color} strokeWidth={5 * map.s} strokeLinecap="round"
                        markerEnd={`url(#arrowhead-${a.id})`} />
                    </g>
                  );
                })}
                {arrowDraft && (() => {
                  const [x1, y1] = map.at([arrowDraft.x1, arrowDraft.y1]), [x2, y2] = map.at([arrowDraft.x2, arrowDraft.y2]);
                  const d = `M ${x1} ${y1} L ${x2} ${y2}`;
                  return <path d={d} fill="none" stroke={arrowColor} strokeWidth={5 * map.s} strokeLinecap="round"
                    strokeDasharray={dashes(10, 8, map.s)} opacity={0.85} markerEnd="url(#arrowhead-draft)" />;
                })()}
              </DrawLayer>
            )}

          {/* -- ON-MAP TEXT ANNOTATIONS -- leader lines on a drawing layer, labels over the box */}
          {annotations.some(a => a.leader) && (
            <DrawLayer map={map} over>
                {annotations.filter(a => a.leader).map(a => {
                  const [x, y] = map.at([a.x, a.y]), [lx, ly] = map.at([a.lx, a.ly]);
                  return (
                      <g key={`ld-${a.id}`}>
                        <line x1={x} y1={y} x2={lx} y2={ly}
                          stroke="rgba(0,0,0,0.55)" strokeWidth={4 * map.s} strokeLinecap="round" />
                        <line x1={x} y1={y} x2={lx} y2={ly}
                          stroke={a.color} strokeWidth={2 * map.s} strokeLinecap="round" />
                        <circle cx={lx} cy={ly} r={5 * map.s} fill={a.color} stroke="rgba(0,0,0,0.5)" strokeWidth={1.5 * map.s} />
                      </g>
                  );
                })}
            </DrawLayer>
          )}
          {annotations.length > 0 && (
            /* the UK's labels grow with the map's zoom; Europe's are as large on every part of it */
            <div style={map.europe ? { position: 'absolute', inset: 0, zIndex: 4, pointerEvents: 'none' } : { position: 'absolute', top: 20, left: '50%', marginLeft: -130, width: 450, height: 666, zIndex: 3, pointerEvents: 'none' }}>
           <div style={{
             position: 'absolute', inset: 0,
             ...(map.europe ? {} : { transform: outlookZoom.transform, transformOrigin: '0 0', transition: 'transform 0.25s ease' }),
           }}>
                {annotations.map(a => {
                  const at = map.europe ? map.at([a.x, a.y]) : [`${a.x * 100}%`, `${a.y * 100}%`];
                  const px = ANNOTATION_SIZE_PX[a.size] || 17;
                  const dark = a.color === '#111827' || a.color === '#ffffff';
                  return (
                    <div key={a.id}
                      onMouseDown={(e) => {
                        if (exportMode) return;
                        e.stopPropagation();
                        setEditingAnnId(a.id);
                        /* eventToNormPoint undoes the zoom, so a label drags at any zoom */
                        const onMove = (ev) => { const p = eventToNormPoint(ev); if (p) updateAnnotation(a.id, { x: p[0], y: p[1] }); };
                        const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
                        window.addEventListener('mousemove', onMove);
                        window.addEventListener('mouseup', onUp);
                      }}
                      style={{
                        position: 'absolute', left: at[0], top: at[1], ...(map.europe ? { width: 'max-content' } : {}),
                        transform: 'translate(-50%, -50%)',
                        pointerEvents: exportMode ? 'none' : 'auto',
                        cursor: exportMode ? 'default' : 'move',
                        fontFamily: "'Archivo','DM Sans',system-ui,sans-serif",
                        fontWeight: 900, fontSize: px, lineHeight: 1.05,
                        letterSpacing: '0.02em', textTransform: 'uppercase',
                        color: a.color, whiteSpace: 'pre-wrap', textAlign: 'center',
                        maxWidth: 220,
                        padding: a.pill ? '4px 9px' : 0,
                        borderRadius: a.pill ? 7 : 0,
                        background: a.pill ? 'rgba(8,12,24,0.74)' : 'transparent',
                        border: a.pill ? `1.5px solid ${a.color}` : 'none',
                        boxShadow: a.pill ? '0 2px 10px rgba(0,0,0,0.4)' : 'none',
                        textShadow: a.pill ? 'none'
                          : (dark ? '0 1px 3px rgba(0,0,0,0.9)' : '0 1px 2px rgba(0,0,0,0.85)'),
                        WebkitTextStroke: (!a.pill && !dark) ? '0.5px rgba(0,0,0,0.55)' : undefined,
                        outline: (!exportMode && editingAnnId === a.id) ? '2px dashed rgba(255,255,255,0.55)' : 'none',
                        outlineOffset: 3,
                      }}>
                      {a.text}
                    </div>
                  );
                })}
           </div>
            </div>
          )}

          {/* -- FOOTER: the logo in the bottom-left corner, a glass card in the bottom-right -- */}
          <BottomShade height={graphicH} />
          <GraphicFooter logoUrl={siteLogoUrl} FallbackIcon={CloudLightning} handle={handle} version={basic ? null : version} madeWith={basic} radar={isRadar}
            caption={footerText} forecastLabel={forecastLabel} update={forecastType === 'update'} validDate={validDate} validUntil={validUntil}
            tzAbbr={tzAbbr} regionLabel={map.label} notice={map.europe ? EUROPE_NOTICE : undefined} />
        </div>
        </GlassBackdropContext.Provider>
        {!isExporting && <BottomEdge height={graphicH} scale={scale} limit={(h) => heightOf(h, cardsH, map.europe)} onChange={setBottomAt} />}
      </div>
    )} />
  );
}
