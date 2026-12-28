/* The site's own copy of Leaflet, mended (lib/leafletMend.js says what and why). Import this beside 'leaflet' in
   every file that makes a map. */
import L from 'leaflet';
import { fixLeaflet } from '@/lib/leafletMend';

fixLeaflet(L);

export default L;
