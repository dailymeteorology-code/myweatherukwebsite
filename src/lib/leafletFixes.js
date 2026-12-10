/* The site's own copy of Leaflet, mended (lib/leafletMend.js says what and why). Import this beside 'leaflet' in
   every file that makes a map. */
import L from 'leaflet';
import { fixLeaflet } from '@/lib/leafletMend';

fixLeaflet(L);
if (typeof window !== 'undefined' && window.L && window.L !== L) fixLeaflet(window.L);

export default L;
