import React, { useEffect, useMemo, useRef, useState } from 'react';
/* Leaflet from the site's own bundle, not the unpkg CDN (a blocked or slow CDN left these blank) */
import L from 'leaflet';
import '@/lib/leafletFixes';
import 'leaflet/dist/leaflet.css';
import { useTheme } from '@/components/ThemeContext';
import { attachPlaceLabels, readPlaceLabelsOn, writePlaceLabelsOn } from '@/lib/placeLabels';
import { areaByName, outlinesOf } from '@/lib/ukWarningAreas';
import { areaOf, insideGeometries, placesNamed } from '@/lib/warningRules';

/* the framing where there is no area to fit to */
const UK_BOUNDS = [[49.85, -8.65], [61.0, 2.05]];

const SEV = {
  Yellow: { hex: '#facc15', border: 'rgba(250,204,21,0.40)' },
  Amber:  { hex: '#f97316', border: 'rgba(249,115,22,0.45)' },
  Red:    { hex: '#ef4444', border: 'rgba(239,68,68,0.50)'  },
};

/* One warning on a small map of its own (the archive window): its area in its colour, and the names of the places inside it. */
export default function WarningMap({ warning, height = 220 }) {
  const { isDark } = useTheme();
  const box = useRef(null), labels = useRef(null);
  const sev = SEV[warning.severity] || SEV.Yellow;
  const [labelsOn, setLabelsOn] = useState(readPlaceLabelsOn);
  useEffect(() => { writePlaceLabelsOn(labelsOn); labels.current?.setVisible(labelsOn); }, [labelsOn]);

  /* Its own outline, the Met Office's or drawn by hand; without one, those of the places it names: null while they load, none where nothing
     was found. One of ours that names no place counts for the whole of the UK. */
  const own = useMemo(() => areaOf(warning), [warning]);
  const names = useMemo(() => placesNamed(warning), [warning]);
  const [named, setNamed] = useState(null);
  useEffect(() => {
    setNamed(null);
    if (own) return undefined;
    let live = true;
    (warning.manual ? areaByName : outlinesOf)(names).catch(() => null).then((found) => { if (live) setNamed(found || []); });
    return () => { live = false; };
  }, [own, names, warning.manual]);
  const area = own || named;
  const nothing = !own && !names.length && !warning.manual;

  useEffect(() => {
    if (!box.current) return undefined;
    const map = L.map(box.current, {
      center: [54.5, -3.0], zoom: 5, zoomControl: false, attributionControl: false, scrollWheelZoom: false, dragging: false,
      doubleClickZoom: false, boxZoom: false, keyboard: false,
    });
    L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_${isDark ? 'Dark' : 'Light'}_Gray_Base/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 10 }).addTo(map);
    const shape = L.geoJSON(area || [], {
      interactive: false,
      style: { color: sev.hex, fillColor: sev.hex, fillOpacity: 0.3, weight: own ? 2 : 1.4, dashArray: own ? undefined : '6, 5', lineCap: 'round', lineJoin: 'round' },
    }).addTo(map);
    const bounds = shape.getBounds();
    if (bounds.isValid()) map.fitBounds(bounds.pad(0.25)); else map.fitBounds(UK_BOUNDS, { padding: [2, 2] });
    labels.current = attachPlaceLabels(L, map, {
      dark: isDark, visible: readPlaceLabelsOn(), extraTiers: 1, filter: area?.length ? (lat, lon) => insideGeometries(area, lat, lon) : null,
    });
    return () => { labels.current = null; map.remove(); };
  }, [area, own, sev.hex, isDark, nothing]);

  if (nothing) return null;
  return (
    <div style={{ borderRadius: 14, overflow: 'hidden', border: `1px solid ${sev.border}`, position: 'relative' }}>
      <div ref={box} style={{ width: '100%', height, background: isDark ? '#060d1a' : '#e8eef6' }} />

      {/* the two things a map without an area can mean, told apart: still loading, or nothing found */}
      {!area?.length && (
        <div style={{ position: 'absolute', inset: 0, zIndex: 500, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, pointerEvents: 'none' }}>
          <span style={{
            padding: '6px 12px', borderRadius: 999, textAlign: 'center', fontSize: '0.7rem', fontWeight: 600, lineHeight: 1.4,
            background: 'rgba(6,13,26,0.88)', color: '#cbd5e1', border: `1px solid ${sev.border}`,
          }}>
            {area ? `Area shown by name only — ${names.join(', ') || 'see warning details'}` : 'Loading warning area…'}
          </span>
        </div>
      )}

      {/* whole counties and councils, where the warning itself was a shape of its own: said so, on those alone */}
      {!own && area?.length > 0 && (
        <div style={{
          position: 'absolute', top: 8, right: 8, zIndex: 500, padding: '3px 8px', borderRadius: 6, background: 'rgba(6,13,26,0.82)', color: '#cbd5e1',
          fontSize: '0.62rem', fontWeight: 600, letterSpacing: '0.03em', pointerEvents: 'none',
        }}>
          Approximate area
        </div>
      )}
      <button type="button" onClick={() => setLabelsOn(v => !v)} aria-pressed={labelsOn} title="Show or hide place names"
        style={{
          position: 'absolute', bottom: 8, right: 8, zIndex: 500, padding: '4px 9px', borderRadius: 7, cursor: 'pointer',
          fontSize: '0.62rem', fontWeight: 700, fontFamily: 'inherit', border: `1px solid ${labelsOn ? sev.border : 'rgba(148,163,184,0.35)'}`,
          background: 'rgba(6,13,26,0.86)', color: labelsOn ? '#f1f5f9' : '#94a3b8',
        }}>
        {labelsOn ? 'Place names on' : 'Place names off'}
      </button>
      <div style={{ position: 'absolute', bottom: 8, left: 8, zIndex: 500, display: 'flex', alignItems: 'center', gap: 0, borderRadius: 8, overflow: 'hidden', boxShadow: '0 2px 12px rgba(0,0,0,0.6)', pointerEvents: 'none' }}>
        <div style={{ padding: '4px 10px', background: sev.hex, color: warning.severity === 'Yellow' ? '#0a0f1e' : '#fff', fontWeight: 800, fontSize: '0.68rem', letterSpacing: '0.05em' }}>
          {warning.severity}
        </div>
        <div style={{ padding: '4px 10px', background: 'rgba(6,13,26,0.92)', color: '#f1f5f9', fontWeight: 600, fontSize: '0.68rem', borderLeft: `1px solid ${sev.border}` }}>
          {warning.type}
        </div>
      </div>
    </div>
  );
}
