import { useEffect, useState } from 'react';
import { styleOf } from '@/lib/outlookPaint';

/** How the storm and snow maps are drawn: broad, outlook or hires (lib/outlookPaint.js), kept for the next visit and shared by the pages that
    show them. */
export function useMapStyle() {
  const [style, setStyle] = useState(() => { try { return styleOf(localStorage.getItem('tcm_map_style')); } catch { return styleOf(); } });
  useEffect(() => { try { localStorage.setItem('tcm_map_style', style); } catch { /* blocked */ } }, [style]);
  return [style, setStyle];
}
