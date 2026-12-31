/* The small pieces a forecast graphic is shown with: each condition's colour and icon, the description with its key words coloured, a chip.
   Shared by the home page's section, the Active Graphics page and the add / edit sheet (moved out of ForecastSection.jsx, 31 Dec 2026). */
import React from 'react';
import { AlertTriangle, CloudSun, Droplets, Flame, Snowflake, Wind, Zap } from 'lucide-react';
import { normLevel } from '@/components/graphics/GraphicMeta';
import { cleanHtml } from '@/lib/cleanHtml';
import { autoColour } from '@/lib/keywordColours';

export const CONDITION_CONFIG = {
  Snow:         { accent: '#7dd3fc', dim: 'rgba(125,211,252,0.1)',  border: 'rgba(125,211,252,0.2)',  text: '#bae6fd', Icon: Snowflake  },
  Ice:          { accent: '#67e8f9', dim: 'rgba(103,232,249,0.1)',  border: 'rgba(103,232,249,0.2)',  text: '#a5f3fc', Icon: Droplets   },
  Thunderstorms:{ accent: '#c084fc', dim: 'rgba(192,132,252,0.1)', border: 'rgba(192,132,252,0.2)', text: '#e9d5ff', Icon: Zap        },
  Rain:         { accent: '#60a5fa', dim: 'rgba(96,165,250,0.1)',   border: 'rgba(96,165,250,0.2)',   text: '#bfdbfe', Icon: Droplets   },
  Wind:         { accent: '#2dd4bf', dim: 'rgba(45,212,191,0.1)',   border: 'rgba(45,212,191,0.2)',   text: '#99f6e4', Icon: Wind       },
  Heat:         { accent: '#fb923c', dim: 'rgba(251,146,60,0.1)',   border: 'rgba(251,146,60,0.25)',  text: '#fed7aa', Icon: Flame      },
  'Daily Risks':{ accent: '#fbbf24', dim: 'rgba(251,191,36,0.1)',   border: 'rgba(251,191,36,0.2)',   text: '#fde68a', Icon: AlertTriangle },
};
export const DEFAULT_CFG = { accent: '#94a3b8', dim: 'rgba(148,163,184,0.1)', border: 'rgba(148,163,184,0.2)', text: '#cbd5e1', Icon: CloudSun };

export const condsOf = (f) => (f.weather_conditions?.length ? f.weather_conditions : f.weather_condition ? [f.weather_condition] : []);
/* the levels as the ladder names them: some older graphics stored the studio's short label ("SLGT") */
export const levelsOf = (f) => [...new Set((f.impact_levels?.length ? f.impact_levels : f.impact_level ? [f.impact_level] : []).map((l) => normLevel(l) || l))];

/* the description cleaned of whatever page it was pasted from (lib/cleanHtml), its key words coloured by what they mean unless the
   graphic turned that off (lib/keywordColours) */
export function RichText({ html, auto = false, style = {} }) {
  if (!html) return null;
  const clean = cleanHtml(html);
  return (
    <div
      dangerouslySetInnerHTML={{ __html: auto ? autoColour(clean) : clean }}
      style={{ lineHeight: 1.7, display: 'inline', ...style }}
    />
  );
}
