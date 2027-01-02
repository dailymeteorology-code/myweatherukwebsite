/* Where MyWeather Wrapped opens, on any page (Layout.jsx). The story itself is a script of its own, fetched when it is first wanted; on the
   first visit to the home page its ground covers the screen from the first picture on, so that the page does not flash up before it. */
import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { lazyPage } from '@/lib/lazyPage';
import { autoDue, noteShown, onOpenWrapped, seen } from './when';

const Wrapped = lazyPage(() => import('./Wrapped'), { fallback: <div style={{ position: 'fixed', inset: 0, zIndex: 2147482000, background: '#141033' }} /> });

/* if the script cannot be had, the page is there and the story is not */
class Guard extends React.Component {
  constructor(p) { super(p); this.state = { broken: false }; }
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch() { this.props.onBroken(); }
  render() { return this.state.broken ? null : this.props.children; }
}
const asked = (search) => new URLSearchParams(search).has('wrapped');

export default function WrappedHost() {
  const { pathname, search } = useLocation();
  const [open, setOpen] = useState(() => {
    const o = asked(search) ? { place: null } : autoDue(pathname) ? { place: null, auto: true } : null;
    if (o) seen.now = true;
    return o;
  });
  const close = useCallback(() => setOpen(null), []);
  useEffect(() => { if (autoDue(pathname)) { seen.now = true; setOpen((o) => o || { place: null, auto: true }); } }, [pathname]);
  useEffect(() => onOpenWrapped((place) => { seen.now = true; setOpen({ place }); }), []);
  useEffect(() => { if (open) noteShown(); }, [open]);
  if (!open) return null;
  return createPortal(<Guard onBroken={close}><Wrapped place={open.place} onClose={close} /></Guard>, document.body);
}
