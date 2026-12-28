import L from 'leaflet';

/** Leaflet's picture layer with a canvas in place of an <img> (as its own L.SVGOverlay takes an element): each radar frame is drawn into it
    straight from its bytes, with no picture file made and read back (components/radar/RadarScreen, 17 Nov 2026, and since 28 Dec 2026
    components/location/LocationRadar). new CanvasOverlay(canvas, bounds, options). */
export const CanvasOverlay = L.ImageOverlay.extend({
  _initImage() {
    const el = (this._image = this._url);
    L.DomUtil.addClass(el, 'leaflet-image-layer');
    if (this._zoomAnimated) L.DomUtil.addClass(el, 'leaflet-zoom-animated');
    if (this.options.className) L.DomUtil.addClass(el, this.options.className);
    el.onselectstart = L.Util.falseFn;
    el.onmousemove = L.Util.falseFn;
  },
});
