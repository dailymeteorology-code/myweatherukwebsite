/* Two faults of Leaflet 1.9 put right for every map on the site (9 Dec 2026). Each file that makes a Leaflet map
   imports lib/leafletFixes once (it mends the site's own copy of Leaflet; lib/leafletLoader mends the copy some
   older maps fetch for themselves). The mending itself is here, with no Leaflet of its own.

   1. "For some reason we are over Turkey, not the UK" (the Warnings page). Our maps rest between whole zoom
      levels (zoomSnap 0.25, to frame the UK exactly). When a tile layer is redrawn in place (setUrl, as when the
      site changes between light and dark, which also happens by itself when a signed-in visitor's own theme
      arrives after the page has opened), Leaflet asks for tiles at the map's own zoom, not the whole number:
      "tile/5.25/11/18". The tile server reads 5.25 as 5, but the row and column were worked out for 5.25, a
      fifth too big, and at level 5 that is the Black Sea and Turkey, drawn where the UK should be. Leaflet
      rounds the zoom everywhere else; here too now.

   2. "This black small line going across all maps on the radar and the warnings." Between whole zoom levels the
      tiles are scaled, so their edges fall between screen pixels and each edge is drawn part-way see-through.
      Leaflet 1.9 hides that by adding the tiles' colours together where they meet (mix-blend-mode: plus-lighter),
      which only works where the browser blends the tiles in one go; where it does not (iPhones draw each moved
      tile on its own), the map's ground, the dark grey of the sea, shows through as a hairline right across the
      lighter land wherever two rows of tiles meet. The cure is the older, plainer one: each tile picture is made
      one pixel bigger than its place, so it laps under its neighbour and there is nothing to show through, and
      the tiles are laid over one another in the ordinary way (adding the colours would turn the lap into a
      bright line instead). */
/** Mend a copy of Leaflet (the site's own, and the one some older maps fetch for themselves). */
export function fixLeaflet(Lx) {
  const P = Lx?.GridLayer?.prototype;
  if (P) plainTiles();
  if (!P || P.__mwukFixed) return Lx;
  P.__mwukFixed = true;

  P.redraw = function redraw() {
    if (this._map) {
      this._removeAllTiles();
      const tileZoom = this._clampZoom(Math.round(this._map.getZoom()));
      if (tileZoom !== this._tileZoom) {
        this._tileZoom = tileZoom;
        this._updateLevels();
      }
      this._update();
    }
    return this;
  };

  /* map pictures only: a layer that draws its own tiles (the lightning dots) keeps them the exact size */
  const initTile = P._initTile;
  P._initTile = function _initTile(tile) {
    initTile.call(this, tile);
    if (tile.tagName !== 'IMG') return;
    const size = this.getTileSize();
    tile.style.width = `${size.x + 1}px`;
    tile.style.height = `${size.y + 1}px`;
  };
  return Lx;
}

/* the tiles laid over one another in the ordinary way (said once, for every map and either copy of Leaflet) */
function plainTiles() {
  if (typeof document === 'undefined' || document.getElementById('mwuk-leaflet-mend')) return;
  const st = document.createElement('style');
  st.id = 'mwuk-leaflet-mend';
  st.textContent = '.leaflet-container img.leaflet-tile.leaflet-tile { mix-blend-mode: normal; }';
  document.head.appendChild(st);
}

