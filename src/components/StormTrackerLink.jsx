/* The way to the live storm tracker, a part of Snow Watch, from the pages that speak of the storm (30 Dec 2026): it opens over the whole screen, and Snow
   Watch is under it. Shown while the storm is followed, and gone with it. */
import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import STORM from '../../server/stormtracker/storm.json';

export const followed = (now = Date.now()) => now > Date.parse(STORM.from) && now < Date.parse(STORM.until);
export default function StormTrackerLink({ className = '', style }) {
  if (!followed()) return null;
  return <Link className={className} style={style} to="/ModelData?mode=snow&storm=full">{`Follow ${STORM.name} live`}<ChevronRight size={15} aria-hidden="true" /></Link>;
}
