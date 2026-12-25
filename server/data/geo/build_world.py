"""The world's places for the Location page's search and clocks (25 Dec 2026), from GeoNames (geonames.org, CC BY 4.0).

    python server/data/geo/build_world.py <folder with cities500.zip, alternateNamesV2.zip, admin1CodesASCII.txt, countryInfo.txt>

Those four come from https://download.geonames.org/export/dump/. Written: places-world.json.gz beside this file, whose first line is
    { made, source, count, zones: [IANA names], regions: [names] }
and whose others are lists of 2,000 places each, so that the server can read it a little at a time:
    [name, lat, lon, country, region, population, zone, height, other names (0 for none), 1 for a part of a larger place]
largest first. Every town, village and district of 500 people and more outside the UK and Ireland (which have a list of
their own, places-uk-ie.json). A place is named as English speakers know it where it has such a name (Cologne, Seville);
its other names (its own, and those of other languages) are kept to be searched by, for places of 15,000 and more.
"""
import gzip
import io
import json
import re
import sys
import unicodedata
import zipfile
from datetime import date
from pathlib import Path

from build_areas import PLAIN, learn_plain

OWN = {'GB', 'IE'}                                        # (the Isle of Man and the Channel Islands are in this list, not in that)
SKIP = {'PPLQ', 'PPLH', 'PPLW', 'PPLCH'}                  # abandoned, historical, destroyed
BIG = 15000                                               # other names are kept from here up
CITY = {'JP', 'TW', 'CN', 'AE', 'MX'}                     # where the gazetteer says "Shibuya City" of what everyone calls Shibuya
SAID = {'292968': 'Abu Dhabi', '3530597': 'Mexico City'}  # names to show in place of its own
MORE = {'1151254': ['普吉岛'], '1856035': ['冲绳', 'Okinawa']}  # names it has not: an island by its town's
SITE = {'es', 'pl', 'zh', 'fr', 'de', 'it', 'pt', 'nl'}   # the site's languages, and three more


def norm(s):
    s = ''.join(c for c in unicodedata.normalize('NFD', s) if not 0x300 <= ord(c) <= 0x36f).lower()
    s = re.sub(r"[’'.,]", '', s)
    return re.sub(r'\s+', ' ', re.sub(r'[-–/]', ' ', s)).strip()


def main(src):
    src = Path(src)
    rows = [ln.split('\t') for ln in zipfile.ZipFile(src / 'cities500.zip').read('cities500.txt').decode('utf8').splitlines()]
    rows = [r for r in rows if r[8] not in OWN and r[7] not in SKIP]
    big = {r[0] for r in rows if int(r[14] or 0) >= BIG or r[7] == 'PPLC'}
    english, own, other, chinese = {}, {}, {}, {}
    with zipfile.ZipFile(src / 'alternateNamesV2.zip').open('alternateNamesV2.txt') as f:
        for ln in io.TextIOWrapper(f, encoding='utf8'):
            p = ln.rstrip('\n').split('\t')
            if len(p) < 4 or p[1] not in big:
                continue
            gid, lang, name = p[1], 'zh' if p[2].startswith('zh') else p[2], p[3]
            preferred, short, slang, old = (p[i] == '1' if len(p) > i else False for i in (4, 5, 6, 7))
            if slang or old:
                continue
            if lang == 'en':
                score = (2 if preferred else 0) - (1 if short else 0)
                if gid not in english or score > english[gid][0]:
                    english[gid] = (score, name)
                own.setdefault(gid, []).append(name)
            elif lang in SITE or lang == '':
                other.setdefault(gid, []).append(name)
                if lang == 'zh':
                    chinese.setdefault(gid, []).append(('zh', name, False))
    learn_plain({g: (0, v, None) for g, v in chinese.items()})                                       # the site's Chinese is written in simplified characters
    for g, v in chinese.items():
        other[g] += [plain for _, n, _ in v if (plain := ''.join(PLAIN.get(c, c) for c in n)) != n]
    regions, admin = [''], {}
    for ln in (src / 'admin1CodesASCII.txt').read_text(encoding='utf8').splitlines():
        code, name = ln.split('\t')[:2]
        admin[code] = name
    at, zones, zat, out = {'': 0}, [], {}, []
    for r in sorted(rows, key=lambda r: -int(r[14] or 0)):
        gid, name, cc, pop = r[0], r[1], r[8], int(r[14] or 0)
        region = admin.get(f'{cc}.{r[10]}', '')
        if region not in at:
            at[region] = len(regions)
            regions.append(region)
        if r[17] not in zat:
            zat[r[17]] = len(zones)
            zones.append(r[17])
        shown = english[gid][1] if gid in english else name
        also = [name, *own.get(gid, []), *MORE.get(gid, []), *other.get(gid, [])]
        short = re.sub(r' [Cc]ity$', '', shown)
        if cc in CITY and short != shown and norm(short) in map(norm, also):
            shown = short
        shown = SAID.get(gid, shown)
        names, seen = [], {norm(shown)}
        if gid in big:
            for n in also:
                k = norm(n)
                if len(k) < 2 or k in seen or (k.isascii() and len(k) < 3) or len(k) > 40:
                    continue
                seen.add(k)
                names.append(n)
        height = r[15] or r[16]
        height = int(float(height)) if height not in ('', '-9999') else None
        row = [shown, round(float(r[4]), 4), round(float(r[5]), 4), cc, at[region], pop, zat[r[17]], height]
        part = r[7] == 'PPLX'
        out.append(row + [names[:24] or 0, 1] if part else row + [names[:24]] if names else row)
    line = lambda x: json.dumps(x, ensure_ascii=False, separators=(',', ':'))                          # noqa: E731
    head = {'made': date.today().isoformat(), 'source': 'GeoNames (geonames.org), CC BY 4.0', 'count': len(out), 'zones': zones, 'regions': regions}
    body = '\n'.join([line(head)] + [line(out[i:i + 2000]) for i in range(0, len(out), 2000)]).encode()
    to = Path(__file__).with_name('places-world.json.gz')
    to.write_bytes(gzip.compress(body, 9, mtime=0))
    print(f'{len(out)} places, {len(zones)} time zones, {len(regions)} regions; {len(body) / 1e6:.1f} MB, {to.stat().st_size / 1e6:.2f} MB gzipped')
    for w in ('Tokyo', 'Cologne', 'Seville', 'Munich', 'Florence', 'New York', 'New York City', 'Beijing', 'Geneva', 'The Hague', 'Alcúdia', 'Athens', 'Naples', 'Gothenburg', 'Kyiv', 'Mumbai'):
        x = next((o for o in out if o[0] == w), None)
        print(w, x and x[:8], x and (x[8][:9] if len(x) > 8 and x[8] else None))


if __name__ == '__main__':
    main(sys.argv[1])
