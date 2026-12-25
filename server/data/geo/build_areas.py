"""Islands, countries, regions and landmarks for the Location page's search (25 Dec 2026), from GeoNames (geonames.org, CC BY 4.0)
and Natural Earth's coastlines (public domain).

    python server/data/geo/build_areas.py <folder with allCountries.zip, alternateNamesV2.zip, cities500.zip, ne_10m_land.zip, ne_10m_minor_islands.zip>

The first three come from https://download.geonames.org/export/dump/, the others from naturalearthdata.com. Written, beside this file:
areas-world.json.gz, { made, source, count (of places-world.json.gz, whose rows it names), home (of places-uk-ie.json),
    areas:  [[names, country, places, known]]    an island, country, region or stretch of coast: its larger towns, largest first (a
                                                 country's capital before them), as rows of places-world.json.gz, or -1 - row of places-uk-ie.json
    sights: [[names, kind, lat, lon, country, height, zone, known]]    a mountain, lake, park, airport ...: a place of its own
    towns:  [[names, place]] }                   what the larger towns of the UK and Ireland are called in other languages (Londres)
`known`: in how many languages it has a name of its own. Whoever types "Majorca" or "Cyprus" wants a town there; whoever types
"Mont Blanc" wants its top.
"""
import gzip
import io
import json
import re
import struct
import sys
import unicodedata
import zipfile
from datetime import date
from pathlib import Path

import numpy as np
from matplotlib.path import Path as Ring
from scipy.spatial import cKDTree

HERE = Path(__file__).parent
OWN = {'GB', 'IE', 'IM', 'JE', 'GG'}
COUNTRIES = {'PCLI', 'PCLD', 'PCLS', 'PCLIX', 'PCLF', 'TERR'}
ISLANDS = {'ISL', 'ISLS', 'ATOL'}
# in how many languages a place must have a name to be one people look for: abroad, and in the UK and Ireland. How many names it has
# says little: a hill in Afghanistan has ten, all of them ways to spell the one.
AREA = {**{c: (0, 0) for c in COUNTRIES}, 'ADM1': (2, 1), 'ADM2': (6, 1), 'ISL': (3, 0), 'ISLS': (2, 0), 'ATOL': (3, 9), 'RGN': (2, 1), 'PEN': (3, 1), 'CST': (1, 1), 'VAL': (4, 3),
        'UPLD': (3, 0), 'HLLS': (4, 0)}
SIGHT = {'MT': ('mountain', 5, 0), 'MTS': ('mountain', 6, 0), 'PK': ('mountain', 5, 0), 'VLC': ('mountain', 4, 1), 'RK': ('sight', 5, 3), 'LK': ('lake', 5, 1), 'LKS': ('lake', 5, 2),
         'FLLS': ('sight', 4, 2), 'DSRT': ('sight', 4, 9), 'PRK': ('park', 3, 1), 'RESN': ('park', 4, 2), 'BCH': ('beach', 2, 1), 'CAPE': ('sight', 5, 1), 'CNYN': ('sight', 3, 1),
         'GRGE': ('sight', 3, 1), 'AMUS': ('sight', 2, 0), 'ZOO': ('sight', 4, 2), 'RSRT': ('sight', 3, 2), 'AIRP': ('airport', 2, 0), 'SKI': ('sight', 2, 1), 'ANS': ('sight', 6, 2),
         'PYR': ('sight', 5, 9), 'PYRS': ('sight', 5, 9), 'HSTS': ('sight', 6, 4), 'MNMT': ('sight', 8, 5), 'CAVE': ('sight', 6, 2), 'STDM': ('sight', 8, 4)}
ICE = 10                                                  # and in Antarctica, where every rock has a name in four
PEOPLE = 2000                                             # an island with this many is kept whatever its names
READ = {'en', 'es', 'pl', 'zh', 'fr', 'de', 'it', 'pt', 'nl', ''}      # the languages whose names are kept: the site's, three more, and those of no language given
TOP = 6                                                   # towns kept of an area
# what many people type that the gazetteer has no area of that name for: [names, latitude, longitude, km round it], or a landmark's own place
MORE = [(['Peak District'], 53.2, -1.76, 18), (['New Forest'], 50.86, -1.6, 14), (['Norfolk Broads', 'The Broads'], 52.68, 1.5, 14), (['Exmoor'], 51.15, -3.6, 18), (['Cotswolds', 'The Cotswolds'], 51.83, -1.85, 26),
        (['Snowdonia', 'Eryri'], 52.98, -3.9, 24), (['Yorkshire Dales'], 54.25, -2.1, 26), (['North York Moors'], 54.38, -0.9, 22), (['Dartmoor'], 50.58, -3.92, 16), (['Lake District'], 54.47, -3.1, 20),
        (['South Downs'], 50.92, -0.45, 22), (['Cairngorms'], 57.1, -3.7, 26), (['Trossachs', 'Loch Lomond and the Trossachs'], 56.2, -4.45, 16), (['Brecon Beacons', 'Bannau Brycheiniog'], 51.88, -3.4, 22),
        (['Pembrokeshire Coast'], 51.8, -5.05, 22), (['Gower'], 51.59, -4.15, 12), (['Jurassic Coast'], 50.65, -2.6, 26), (['Causeway Coast'], 55.22, -6.5, 16), (['Mourne Mountains', 'Mournes'], 54.17, -5.95, 14),
        (['Ring of Kerry'], 51.9, -9.9, 45), (['Riviera Maya'], 20.4, -87.25, 50), (['French Riviera', "Côte d'Azur", 'Costa Azul', 'Lazurowe Wybrzeże', '蔚蓝海岸'], 43.6, 7.05, 34),
        (['Cappadocia', 'Capadocia', 'Kapadocja', 'Cappadoce', 'Kappadokien', '卡帕多西亚'], 38.65, 34.85, 22), (['Dolomites', 'Dolomitas', 'Dolomity', 'Dolomiten', 'Dolomiti', '多洛米蒂山'], 46.55, 11.85, 28),
        (['Gold Coast Australia'], -28.0, 153.4, 16), (['Costa del Sol'], 36.55, -4.65, 36), (['Costa Blanca'], 38.45, -0.15, 40), (['Costa Brava'], 41.85, 3.05, 34), (['Costa Dorada', 'Costa Daurada'], 41.1, 1.15, 22),
        (['Costa de la Luz'], 36.6, -6.2, 45), (['Costa de Almería', 'Costa Almeria'], 36.9, -2.2, 45), (['Costa Calida', 'Costa Cálida'], 37.65, -0.95, 34), (['Algarve'], 37.1, -8.2, 45), (['Amalfi Coast'], 40.64, 14.6, 14),
        (['Cinque Terre'], 44.12, 9.71, 8), (['Red Sea Riviera'], 27.5, 34.0, 60), (['Halkidiki', 'Chalkidiki', 'Chalcidice'], 40.2, 23.5, 36), (['Great Barrier Reef'], -18.3, 147.2, 160)]

# what people type for a country that the gazetteer has under other names, or as names of the past
ALSO = {'AE': ['UAE', 'Emirates'], 'GB': ['UK'], 'US': ['America'], 'TR': ['Turkey'], 'CV': ['Cape Verde'], 'MM': ['Burma'], 'MK': ['Macedonia'], 'BA': ['Bosnia'], 'VA': ['Vatican City'], 'KR': ['Korea'],
        'CD': ['Congo'], 'CG': ['Congo'], 'FK': ['Falklands'], 'VG': ['BVI'], 'KN': ['St Kitts'], 'VC': ['St Vincent'], 'AG': ['Antigua'], 'TC': ['Turks and Caicos'], 'PG': ['PNG'], 'CZ': ['Czech Republic'],
        'SZ': ['Swaziland'], 'NL': ['Holland'], 'TT': ['Trinidad']}
# parts of the UK that are several counties
PARTS = [(['Yorkshire'], ['north yorkshire', 'east riding of yorkshire', 'york', 'leeds', 'sheffield', 'bradford', 'kingston upon hull']), (['Sussex'], ['east sussex', 'west sussex', 'brighton and hove']),
         (['East Anglia'], ['norfolk', 'suffolk', 'cambridgeshire']), (['Scottish Highlands', 'The Highlands', 'Highlands'], ['highland']), (['West Country'], ['devon', 'cornwall', 'somerset', 'dorset'])]
# holiday islands by the names the site's Chinese readers type
ISLES = {'Tenerife': '特内里费岛', 'Ibiza': '伊维萨岛', 'Crete': '克里特岛', 'Gran Canaria': '大加那利岛', 'Lanzarote': '兰萨罗特岛', 'Fuerteventura': '富埃特文图拉岛', 'Menorca': '梅诺卡岛', 'Santorini': '圣托里尼岛',
         'Sardinia': '撒丁岛', 'Corsica': '科西嘉岛', 'Madeira': '马德拉群岛', 'Ko Samui Island': '苏梅岛', 'Boracay Island': '长滩岛', 'Cyprus': '塞浦路斯岛'}
# landmarks it has not, or not under the name they go by: [names, kind, latitude, longitude, country, height, zone]
MARKS = [(['Machu Picchu', '马丘比丘'], 'sight', -13.1633, -72.5456, 'PE', 2430, 'America/Lima'), (['Grand Canyon', 'Gran Cañón', 'Wielki Kanion', '大峡谷'], 'sight', 36.0544, -112.1401, 'US', 2100, 'America/Phoenix'),
         (["Giant's Causeway"], 'sight', 55.2408, -6.5117, 'GB', 10, None), (['Silverstone Circuit'], 'sight', 52.0786, -1.0169, 'GB', 150, None), (['Brands Hatch'], 'sight', 51.3567, 0.2625, 'GB', 130, None),
         (['Donington Park'], 'sight', 52.8306, -1.375, 'GB', 85, None), (['Goodwood Circuit'], 'sight', 50.8597, -0.7592, 'GB', 30, None), (['Glastonbury Festival', 'Worthy Farm'], 'sight', 51.1491, -2.5861, 'GB', 60, None),
         (['Connemara'], 'sight', 53.49, -9.85, 'IE', 50, None), (['Channel Islands', 'Îles Anglo-Normandes', 'Kanalinseln', 'Islas del Canal', '海峡群岛'], 'island', 49.45, -2.36, 'JE', 60, None),
         (['McMurdo Station', 'Antarctica', 'Antártida', 'Antarktyda', '南极洲', 'Antarctique', 'Antarktis'], 'sight', -77.846, 166.676, 'AQ', 24, 'Antarctica/McMurdo'),
         (['South Pole', 'Polo Sur', 'Biegun Południowy', '南极点', 'Pôle Sud', 'Südpol'], 'sight', -89.9, 0.0, 'AQ', 2835, 'Pacific/Auckland'),
         (['Isle of Mull', 'Mull', 'Island of Mull'], 'island', 56.45, -5.99, 'GB', 120, None),
         (['Isles of Scilly', 'Scilly Isles', 'Scilly', 'Sorlingues', 'Scilly-Inseln'], 'island', 49.92, -6.3, 'GB', 20, None)]
# the words round an area's name that say only what kind of area it is
KIND = re.compile(r'\b(?:province|provincia|provinz|provincie|provincia|prowincja|county|condado|comte|contea|hrabstwo|kreis|landkreis|powiat|region|regione|regiao|regio|district|distrito|distretto|dystrykt|bezirk|okres|'
                  r'departamento|departement|department|departament|dipartimento|vilayeti|ili|oblast|obwod|prefecture|prefectura|prefeitura|prefektur|prefettura|prefektura|state|estado|staat|stan|etat|stato|municipality|municipio|municipi|'
                  r'governorate|gouvernorat|gobernacion|gubernatorstwo|gouvernement|governatorato|wilaya|emirate|emirato|emirado|parish|canton|kanton|cantone|amphoe|changwat)\b')


def core(n):
    """A name without the words that say it is a province or a county."""
    return re.sub(r'\s+', ' ', re.sub(r'\b(?:of|de|di|du|del|della|do|da|la|the|les|des)\b|\bd ', ' ', KIND.sub(' ', n))).strip() or n


def norm(s):
    s = ''.join(c for c in unicodedata.normalize('NFD', s) if not 0x300 <= ord(c) <= 0x36f).lower()
    s = re.sub(r"[’'.,]", '', s)
    return re.sub(r'\s+', ' ', re.sub(r'\bsaint\b', 'st', re.sub(r'[-–/]', ' ', s))).strip()


def written(s):
    """Whether a name is in letters the site's readers type: Latin ones, or Chinese."""
    return all(ord(c) < 0x250 or 0x1e00 <= ord(c) < 0x1f00 or 0x4e00 <= ord(c) < 0xa000 or c in '’‘–' for c in s)


def rings(path):
    """The outer rings (lon, lat) of a zipped shapefile of polygons."""
    z = zipfile.ZipFile(path)
    b = z.read(next(n for n in z.namelist() if n.endswith('.shp')))
    at, out = 100, []
    while at < len(b):
        size = struct.unpack('>i', b[at + 4:at + 8])[0] * 2
        rec = b[at + 8:at + 8 + size]
        at += 8 + size
        if struct.unpack('<i', rec[:4])[0] != 5:
            continue
        parts, points = struct.unpack('<2i', rec[36:44])
        start = list(struct.unpack(f'<{parts}i', rec[44:44 + 4 * parts])) + [points]
        xy = np.frombuffer(rec, '<f8', 2 * points, 44 + 4 * parts).reshape(-1, 2)
        for a, e in zip(start, start[1:]):
            r = xy[a:e]
            if np.sum(r[:-1, 0] * r[1:, 1] - r[1:, 0] * r[:-1, 1]) < 0:          # clockwise: land, not a lake in it
                out.append(r)
    return out


def ball(lat, lon):
    la, lo = np.radians(lat), np.radians(lon)
    return np.stack([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)], -1)


def groups(keys):
    """{key: the rows that have it}"""
    out = {}
    for i, k in enumerate(keys):
        out.setdefault(k, []).append(i)
    return {k: np.array(v) for k, v in out.items()}


class Land:
    """Which island a point is on: the ring it lies in, or the nearest within a few km (the coastlines are drawn for maps of 1:10 million)."""

    def __init__(self, src):
        self.rings = rings(src / 'ne_10m_land.zip') + rings(src / 'ne_10m_minor_islands.zip')
        self.box = np.array([[*r.min(0), *r.max(0)] for r in self.rings])
        self.size = np.array([abs(np.sum(r[:-1, 0] * r[1:, 1] - r[1:, 0] * r[:-1, 1])) / 2 * np.cos(np.radians(r[:, 1].mean())) * 12364 for r in self.rings])      # km²
        xy = np.concatenate(self.rings)
        self.owner = np.repeat(np.arange(len(self.rings)), [len(r) for r in self.rings])
        self.tree = cKDTree(ball(xy[:, 1], xy[:, 0]))

    def of(self, lat, lon, km=6.0):
        lat, lon = np.asarray(lat, float), np.asarray(lon, float)
        out = np.full(lat.size, -1)
        for i in np.argsort(-self.size):                                          # small ones last, over any they lie in
            x0, y0, x1, y1 = self.box[i]
            k = np.flatnonzero((lon >= x0) & (lon <= x1) & (lat >= y0) & (lat <= y1))
            if k.size:
                out[k[Ring(self.rings[i]).contains_points(np.stack([lon[k], lat[k]], 1))]] = i
        k = np.flatnonzero(out < 0)
        if k.size:
            d, n = self.tree.query(ball(lat[k], lon[k]))
            out[k] = np.where(d * 6371 <= km, self.owner[n], -1)
        return out


def candidates(src):
    """The gazetteer's areas and landmarks that could be kept: {id: (name, code, country, region, county, lat, lon, people, height, zone)}"""
    out = {}
    with zipfile.ZipFile(src / 'allCountries.zip').open('allCountries.txt') as f:
        for ln in io.TextIOWrapper(f, encoding='utf8', newline='\n'):
            p = ln.split('\t', 9)
            code, cc = p[7], p[8]
            if code not in AREA and code not in SIGHT:
                continue
            r = ln.rstrip('\n').split('\t')
            people = int(r[14] or 0)
            if not (r[3] or cc in OWN or (code in ISLANDS and people >= PEOPLE)):
                continue
            m = r[15] or r[16]
            out[r[0]] = (r[1], code, cc, r[10], r[11], float(r[4]), float(r[5]), people, int(float(m)) if m not in ('', '-9999') else None, r[17])
    return out


def called(src, ids):
    """What places are called: {id: (in how many languages, [(language, name, preferred)], airport's code)}"""
    langs, names, code = {}, {}, {}
    with zipfile.ZipFile(src / 'alternateNamesV2.zip').open('alternateNamesV2.txt') as f:
        for ln in io.TextIOWrapper(f, encoding='utf8', newline='\n'):
            p = ln.rstrip('\n').split('\t')
            g = p[1]
            if g not in ids:
                continue
            lang, name = p[2], p[3]
            if lang == 'iata':
                code[g] = name
            elif len(lang) <= 3 or lang.startswith('zh'):
                if lang:
                    langs.setdefault(g, set()).add(lang[:3].rstrip('-'))
                lang = lang[:2] if lang.startswith('zh') else lang
                slang, old = (len(p) > i and p[i] == '1' for i in (6, 7))
                if lang in READ and not slang and not old:
                    names.setdefault(g, []).append((lang, name, len(p) > 4 and p[4] == '1'))
    return {g: (len(langs.get(g, ())), names.get(g, []), code.get(g)) for g in set(langs) | set(names) | set(code)}


PLAIN = {}                                                # traditional Chinese characters -> simplified ones, learned from places with both names


def learn_plain(names):
    """Fills PLAIN: where a place has two Chinese names of one length, a character only the traditional one can write stands for the other's."""
    def simple(c):
        try:
            return bool(c.encode('gb2312'))
        except UnicodeEncodeError:
            return False
    seen = {}
    for _, more, _ in names.values():
        zh = [n for lang, n, _ in more if lang == 'zh']
        for a in zh:
            for b in zh:
                if len(a) == len(b) and a != b and sum(x != y for x, y in zip(a, b)) <= max(1, len(a) * 2 // 3) and all(map(simple, b)):
                    for x, y in zip(a, b):
                        if x != y and not simple(x):
                            seen.setdefault(x, {}).setdefault(y, 0)
                            seen[x][y] += 1
    PLAIN.update({x: max(v, key=v.get) for x, v in seen.items() if max(v.values()) >= 2 and max(v.values()) > 0.5 * sum(v.values())})


def names_of(own, more, most, short=4):
    """The names a place goes by, each once: English ones first, the preferred before the others."""
    out, seen = [], set()
    more = [y for x in more for y in ([(x[0], ''.join(PLAIN.get(c, c) for c in x[1]), x[2])] if x[0] == 'zh' and any(c in PLAIN for c in x[1]) else [x])]
    en = sorted((x for x in more if x[0] == 'en'), key=lambda x: (-x[2], x[1] != own))
    for n in [*(x[1] for x in en[:1]), own, *(x[1] for x in en), *(x[1] for x in sorted(more, key=lambda x: (x[0] == '', -x[2])) if x[0] != 'en')]:
        n = n.strip()
        n = n.title() if n.islower() else n
        k = norm(n)
        if len(k) < (2 if not k.isascii() else short) or k in seen or len(n) > 48 or not written(n):
            continue
        seen.add(k)
        out.append(n)
        if len(out) >= most:
            break
    return out


class Towns:
    """The towns an area is answered with: [id, lat, lon, population, country, region's name], no parts of a larger place."""

    def __init__(self, src, world, home, regions):
        t = [(i, r[1], r[2], r[5], r[3], regions[r[4]], r[0]) for i, r in enumerate(world) if not (len(r) > 9 and r[9])]
        t += [(-1 - i, r[1], r[2], r[4] or {'city': 100000, 'town': 8000, 'village': 800}.get(r[3], 100), r[5], r[6] or '', r[0]) for i, r in enumerate(home) if r[3] in ('city', 'town', 'village')]
        self.ids, self.name = np.array([x[0] for x in t]), [norm(x[6]) for x in t]
        self.lat, self.lon, self.pop = (np.array([x[k] for x in t], float) for k in (1, 2, 3))
        self.cc = np.array([x[4] for x in t])
        self.tree = cKDTree(ball(self.lat, self.lon))
        codes, self.home = {}, []                                                # GeoNames' own codes of the towns, to know what county or region each is in
        for ln in zipfile.ZipFile(src / 'cities500.zip').read('cities500.txt').decode('utf8').splitlines():
            r = ln.split('\t')
            codes[r[8], round(float(r[4]), 4), round(float(r[5]), 4)] = (r[10], r[11], r[7], norm(r[1]))
            if r[8] in OWN and int(r[14] or 0) >= 15000:
                self.home.append((r[0], r[1], float(r[4]), float(r[5]), r[8]))
        near = {}                                                                # (the home list is another's, its towns some way off GeoNames')
        for (cc, la, lo), v in codes.items():
            if cc in OWN:
                near.setdefault((cc, v[3]), []).append((la, lo, v))
        own = [codes.get((x[4], round(x[1], 4), round(x[2], 4))) or next((v for la, lo, v in near.get((x[4], norm(x[6])), []) if abs(la - x[1]) < 0.15 and abs(lo - x[2]) < 0.25), ('', '', '')) for x in t]
        self.region, self.district = groups(f'{x[4]}.{o[0]}' for x, o in zip(t, own)), groups(f'{x[4]}.{o[0]}.{o[1]}' for x, o in zip(t, own))
        self.capital = {x[4]: k for k, (x, o) in enumerate(zip(t, own)) if o[2] == 'PPLC'}
        self.country = groups(self.cc)
        self.county = groups(norm(x[5].split(',')[0]) if x[4] in OWN else '' for x in t)
        self.nation = groups(norm(x[5].split(',')[-1]) if x[4] in OWN else '' for x in t)

    def round(self, lat, lon, km, cc=None):
        k = np.array(self.tree.query_ball_point(ball(lat, lon), km / 6371), int)
        return k[self.cc[k] == cc] if cc and k.size else k

    def best(self, k, first=None):
        """The largest, without the parts of a larger one (Brooklyn, Westminster)."""
        out = [] if first is None else [first]
        for i in map(int, k[np.argsort(-self.pop[k], kind='stable')]):
            if len(out) >= TOP:
                break
            if i in out or any(self.pop[j] >= 1.5 * self.pop[i] and self.km(i, j) < 2 + 0.01 * np.sqrt(self.pop[j]) for j in out):
                continue
            out.append(i)
        return out

    def km(self, i, j):
        return 111.2 * float(np.hypot(self.lat[i] - self.lat[j], (self.lon[i] - self.lon[j]) * np.cos(np.radians(self.lat[i]))))


def choose(src, cand, names, world, home, head):
    T, land, none = Towns(src, world, home, head['regions']), Land(src), np.zeros(0, int)
    learn_plain(names)
    zones = {z: i for i, z in enumerate(head['zones'])}
    island = groups(land.of(T.lat, T.lon).tolist())
    keep = []
    for g, r in cand.items():
        code, cc = r[1], r[2]
        known, more, iata = names.get(g, (0, [], None))
        least = (AREA if code in AREA else SIGHT)[code][-1 if cc in OWN else -2]
        if code == 'PRK' and 'National Park' in r[0]:
            least = 0 if cc in OWN else 1
        if cc == 'AQ':
            least = ICE
        if cc in OWN and not known and not more and code not in ('AMUS', 'ADM2', 'AIRP'):
            continue
        if known >= least or (code in ISLANDS and r[7] >= PEOPLE) or (code == 'AIRP' and iata and cc in OWN):
            keep.append((g, r, known, more, iata))
    isles = [k for k, x in enumerate(keep) if x[1][1] in ('ISL', 'ATOL')]
    ring = dict(zip(isles, land.of([keep[k][1][5] for k in isles], [keep[k][1][6] for k in isles]).tolist()))
    # an islet the coastline leaves out lies "in" the island beside it, which is the better known: Mullion Island is not Great Britain
    famed = {}
    for k in isles:
        famed[ring[k]] = max(famed.get(ring[k], 0), keep[k][2])
    areas, sights = [], []
    for n, (g, (own, code, cc, a1, a2, lat, lon, people, height, zone), known, more, iata) in enumerate(keep):
        sight = lambda kind, called: sights.append([called, kind, round(lat, 4), round(lon, 4), cc, height, zones.get(zone), known])      # noqa: E731, B023
        if code in SIGHT:
            called_ = names_of(own, more, 8, 3 if known >= 5 or cc in OWN else 4)
            if code == 'AIRP':
                if not iata:
                    continue
                m = re.match(r'^[A-Z][\w.]+ (\S.* Airport)$', called_[0]) if called_ else None        # "London Gatwick Airport" is typed "Gatwick"
                called_ = [*called_, *([m[1]] if m else []), iata]
            if called_:
                sight(SIGHT[code][0], called_)
            continue
        called_, first = names_of(own, more, 16 if code in COUNTRIES else 10, 3 if code in COUNTRIES or known >= 5 or cc in OWN else 4), None
        if not called_:
            continue
        if code == 'ISL' and cc in OWN:                                          # "Island of Mull" is the Isle of Mull, and Mull
            called_ = list(dict.fromkeys(y for x in called_ for y in ([f'Isle of {x[10:]}', x, *([x[10:]] if len(x) > 13 else [])] if x.startswith('Island of ') else [x, *([x[8:]] if x.startswith('Isle of ') and len(x) > 11 else [])])))
        if code in ('ADM1', 'ADM2') and cc not in OWN:                           # "Bursa Province, Provincia de Bursa, Bursa ...": the first says it
            said = {}
            for x in called_:
                said.setdefault(core(norm(x)), []).append(x)
            called_ = [x for i, v in enumerate(said.values()) for x in dict.fromkeys([own if own in v else v[0], v[0], min(v, key=len)] if not i else [min(v, key=len)])]
        if code in COUNTRIES:
            called_ = [*called_[:1], *(x for x in ALSO.get(cc, []) if code == 'PCLI' or cc not in OWN and norm(x) not in map(norm, called_)), *called_[1:]]
            k, first = T.country.get(cc, none), T.capital.get(cc)
        elif code == 'ADM1':
            k = T.region.get(f'{cc}.{a1}', none) if cc not in OWN else next((T.nation[norm(a)] for a in called_ if norm(a) in T.nation), none)
        elif code == 'ADM2':
            k = next((T.county[norm(a)] for a in called_ if norm(a) in T.county), none) if cc == 'GB' else none
            k = k if k.size else T.district.get(f'{cc}.{a1}.{a2}', none)
        elif code in ('ISL', 'ATOL'):
            i = ring[n]
            if i >= 0 and known < 0.4 * famed[i]:
                sight('island', called_)
                continue
            k = island.get(i, none) if i >= 0 and land.size[i] < 3e6 else none
            if not k.size:
                k = T.round(lat, lon, 6)
        elif cc or code not in ISLANDS:
            k = T.round(lat, lon, {'ISLS': 90, 'VAL': 25, 'PEN': 45, 'UPLD': 20, 'HLLS': 22}.get(code, 55), cc or None)
        else:
            k = none
        if not k.size:
            if code in ISLANDS:
                sight('island', called_)
            continue
        k = T.best(k, first)
        # "Barcelona" the province goes by its town's name: the town says it all
        same = {T.name[i] for i in k}
        by_core = code in ('ADM1', 'ADM2') and cc not in OWN and cc != 'US'                    # (but Orange County is no word for Orange)
        called_ = [x for x in called_ if norm(x) not in same and not (by_core and core(norm(x)) in same)]
        if called_:
            areas.append([called_, cc, [int(T.ids[i]) for i in k], known, a1 if code == 'ADM2' and cc not in OWN else ''])
    for called_, lat, lon, km in MORE:
        k = T.round(lat, lon, km)
        if k.size:
            areas.append([called_, str(T.cc[k[0]]), [int(T.ids[i]) for i in T.best(k)], 40, ''])
        else:
            print('no town near', called_[0])
    county = {norm(r[0]): f'GB.{r[3]}.{r[4]}' for r in cand.values() if r[1] == 'ADM2' and r[2] == 'GB'}
    county.update({norm(x[1]): f'GB.{r[3]}.{r[4]}' for g, r in cand.items() if r[1] == 'ADM2' and r[2] == 'GB' for x in names.get(g, (0, [], None))[1] if x[0] in ('en', '')})
    for called_, counties in PARTS:
        k = np.unique(np.concatenate([x for c in counties for x in (T.county.get(c, none), T.district.get(county.get(c), none))]))
        if not k.size:
            print('no towns in', called_[0])
            continue
        areas.append([called_, 'GB', [int(T.ids[i]) for i in T.best(k)], 40, ''])
    for called_, kind, lat, lon, cc, height, zone in MARKS:
        sights.append([called_, kind, lat, lon, cc, height, zones.get(zone), 40])
    for a in areas:
        zh = next((ISLES[n] for n in a[0] if n in ISLES and a[3] >= 4), None)
        if zh and zh not in a[0]:
            a[0].append(zh)
    # a landmark once, the better known of two of a name side by side
    sights.sort(key=lambda s: -s[7])
    met, one = {}, []
    for s in sights:
        if any(abs(s[2] - la) < 0.4 and abs(s[3] - lo) < 0.6 for la, lo in met.get((norm(s[0][0]), s[4]), [])):
            continue
        met.setdefault((norm(s[0][0]), s[4]), []).append((s[2], s[3]))
        one.append(s)
    sights = one
    # one place of a name in a country (or in a region of it), the better known: Malta the country, not Malta the island
    seen, out = set(), []
    for *a, part in sorted(areas, key=lambda a: -a[3]):
        key = (norm(a[0][0]), a[1], part)
        if key not in seen:
            seen.add(key)
            out.append(a)
    # what the home towns are called elsewhere
    towns = []
    rows = {}
    for i, r in enumerate(home):
        rows.setdefault(norm(r[0]), []).append((i, r))
    for g, name, lat, lon, cc in T.home:
        hit = [i for i, r in rows.get(norm(name), []) if abs(r[1] - lat) < 0.15 and abs(r[2] - lon) < 0.25]
        more = [x for x in names_of(name, [y for y in names.get(g, (0, [], None))[1] if y[0] not in ('en', '')], 12, 3)[1:] if norm(x) != norm(name)]
        if hit and more:
            towns.append([more, hit[0]])
    return out, sights, towns


def main(src):
    src = Path(src)
    head, *body = gzip.decompress((HERE / 'places-world.json.gz').read_bytes()).decode('utf8').split('\n')
    head = json.loads(head)
    world = [r for line in body for r in json.loads(line)]
    home = json.loads((HERE / 'places-uk-ie.json').read_text(encoding='utf8'))['rows']           # name, lat, lon, kind, population, country, region
    cand = candidates(src)
    print(len(cand), 'to choose from', flush=True)
    ids = set(cand)
    for ln in zipfile.ZipFile(src / 'cities500.zip').read('cities500.txt').decode('utf8').splitlines():
        r = ln.split('\t')
        if r[8] in OWN:
            ids.add(r[0])
    areas, sights, towns = choose(src, cand, called(src, ids), world, home, head)
    line = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))                      # noqa: E731
    body = line({'made': date.today().isoformat(), 'source': 'GeoNames (geonames.org), CC BY 4.0; Natural Earth', 'count': len(world), 'home': len(home),
                 'areas': areas, 'sights': sights, 'towns': towns}).encode()
    to = HERE / 'areas-world.json.gz'
    to.write_bytes(gzip.compress(body, 9, mtime=0))
    print(f'{len(areas)} areas, {len(sights)} sights, {len(towns)} home towns; {len(body) / 1e6:.2f} MB, {to.stat().st_size / 1e6:.2f} MB gzipped')


if __name__ == '__main__':
    main(sys.argv[1])
