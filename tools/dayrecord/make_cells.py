"""Makes cells.npz, the list of 2 km cells the day record keeps and which part of the UK each is in. Run once, on the PC
(it needs Pillow and the site's map data); the file it makes is kept in the repository, so the record's cells never move.

    cells     grid indices (row-major from the north west on mdata's uk grid): land of the UK and Ireland, 6 km of sea round it
    country   1 England, 2 Wales, 3 Scotland, 4 Northern Ireland; 0 the sea, Ireland, the Isle of Man, the Channel Islands
    district  1..10, the Met Office's climate districts in DISTRICTS' order, from the local authorities in each; 0 elsewhere
"""
import json
import os
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'modeldata'))
os.environ['MDATA_GRID'] = 'uk'
from mdata.common import NX, NY  # noqa: E402
from mdata.now import to_grid, ukie_mask  # noqa: E402

SEA_KM = 6
COUNTRIES = ('England', 'Wales', 'Scotland', 'Northern_Ireland')
DISTRICTS = ('England_SE_and_Central_S', 'England_SW_and_S_Wales', 'East_Anglia', 'Midlands', 'England_E_and_NE',
             'England_NW_and_N_Wales', 'Scotland_N', 'Scotland_E', 'Scotland_W', 'Northern_Ireland')
BY_REGION = {'london': 'England_SE_and_Central_S', 'south-east-england': 'England_SE_and_Central_S', 'south-west-england': 'England_SW_and_S_Wales',
             'east-of-england': 'East_Anglia', 'east-midlands': 'Midlands', 'west-midlands': 'Midlands', 'north-east-england': 'England_E_and_NE',
             'yorkshire-humber': 'England_E_and_NE', 'north-west-england': 'England_NW_and_N_Wales', 'northern-ireland': 'Northern_Ireland'}
LINCS = {'Boston', 'East Lindsey', 'Lincoln', 'North Kesteven', 'South Holland', 'South Kesteven', 'West Lindsey'}
SCOT_N = {'Highland', 'Na h-Eileanan Siar', 'Orkney Islands', 'Shetland Islands'}
SCOT_E = {'Moray', 'Aberdeenshire', 'Aberdeen City', 'Angus', 'Dundee City', 'Perth and Kinross', 'Fife', 'Clackmannanshire', 'Falkirk', 'West Lothian',
          'City of Edinburgh', 'Midlothian', 'East Lothian', 'Scottish Borders'}
NORTH_WALES = {'Isle of Anglesey', 'Gwynedd', 'Conwy', 'Denbighshire', 'Flintshire', 'Wrexham'}


def district(p):
    if p['lad'].startswith('S'):
        return 'Scotland_N' if p['name'] in SCOT_N else 'Scotland_E' if p['name'] in SCOT_E else 'Scotland_W'
    if p['lad'].startswith('W'):
        return 'England_NW_and_N_Wales' if p['name'] in NORTH_WALES else 'England_SW_and_S_Wales'
    return 'England_E_and_NE' if p['name'] in LINCS else BY_REGION[p['region']]


def ireland():
    """The Republic, so that no cell across the border is counted as Northern Ireland."""
    from PIL import Image, ImageDraw
    from mdata.static import ring, to_px, topo
    t, arcs = topo('countries-10m.json')
    img = Image.new('L', (NX, NY), 0)
    dr = ImageDraw.Draw(img)
    for g in t['objects']['countries']['geometries']:
        if str(g.get('id')) == '372':
            for poly in g['arcs'] if g['type'] == 'MultiPolygon' else [g['arcs']]:
                ll = ring(arcs, poly[0])
                x, y = to_px(ll[:, 0], ll[:, 1])
                dr.polygon(list(zip(x.tolist(), y.tolist())), fill=1)
    return np.asarray(img, bool)


def main():
    from PIL import Image, ImageDraw
    from scipy import ndimage
    land = ukie_mask()
    lab = Image.new('I', (NX, NY), 0)
    dr = ImageDraw.Draw(lab)
    feats = json.loads((ROOT / 'server/data/scenarios/regions.geo.json').read_text(encoding='utf-8'))['features']
    for k, f in enumerate(feats, 1):
        g = f['geometry']
        for poly in g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]:
            ring = np.asarray(poly[0], float)
            x, y = to_grid(ring[:, 0], ring[:, 1])
            dr.polygon(list(zip(x.tolist(), y.tolist())), fill=k)
    lab = np.asarray(lab).copy()
    # the shapes are simplified: land they miss by a cell or two takes its nearest neighbour's name
    dist, (r, c) = ndimage.distance_transform_edt(lab == 0, return_indices=True)
    near = (lab == 0) & land & ~ireland() & (dist <= 3)
    lab[near] = lab[r[near], c[near]]
    lab[~land] = 0
    ctry = np.zeros(len(feats) + 1, np.uint8)
    dist_ = np.zeros(len(feats) + 1, np.uint8)
    for k, f in enumerate(feats, 1):
        ctry[k] = 'EWSN'.index(f['properties']['lad'][0]) + 1
        dist_[k] = DISTRICTS.index(district(f['properties'])) + 1
    cells = np.flatnonzero(ndimage.binary_dilation(land, iterations=SEA_KM // 2))
    L = lab.ravel()[cells]
    out = Path(__file__).with_name('cells.npz')
    np.savez_compressed(out, cells=cells.astype(np.uint32), country=ctry[L], district=dist_[L], land=land.ravel()[cells])
    print(cells.size, 'cells;', out.stat().st_size // 1024, 'KB')
    for i, n in enumerate(COUNTRIES, 1):
        print(f'{n:28s} {int((ctry[L] == i).sum()) * 4:7d} km2')
    for i, n in enumerate(DISTRICTS, 1):
        print(f'{n:28s} {int((dist_[L] == i).sum()) * 4:7d} km2')


if __name__ == '__main__':
    main()
