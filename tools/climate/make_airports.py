"""What the UK's airports reported through a year: the strongest gust and the days with snow, for a place's own look back
at the year (server/climate/year.js, 2 Jan 2027).

    python make_airports.py 2026 <folder for the downloads> [out.json]

The reports are the airports' METARs as Iowa State's archive keeps them, the same ones the day record is made with
(tools/dayrecord/build.py). Each report says the strongest gust of the ten minutes before it, every half hour, so a stronger
one in between is not in it: the site says "reported". A gust counts only when it is no slip of the keyboard or the sensor:
the mean wind is at least 0.35 of it, the airport has one of at least 0.65 of it within 70 minutes, and so has another airport
within 200 km in the three hours round it. Thunder is left out on purpose: most stations report by themselves for much of the
day and hardly ever say so (Gatwick two days in the year).
"""
import csv
import json
import math
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

NAMES = {
    'EGAA': 'Belfast International Airport', 'EGAC': 'Belfast City Airport', 'EGAE': 'City of Derry Airport', 'EGBB': 'Birmingham Airport', 'EGCC': 'Manchester Airport',
    'EGDM': 'Boscombe Down', 'EGDR': 'Culdrose', 'EGDY': 'Yeovilton', 'EGFF': 'Cardiff Airport', 'EGGD': 'Bristol Airport', 'EGGP': 'Liverpool Airport', 'EGGW': 'Luton Airport',
    'EGHH': 'Bournemouth Airport', 'EGHI': 'Southampton Airport', 'EGHQ': 'Newquay Airport', 'EGKB': 'Biggin Hill Airport', 'EGKK': 'Gatwick Airport', 'EGLC': 'London City Airport',
    'EGLL': 'Heathrow Airport', 'EGMC': 'Southend Airport', 'EGMD': 'Lydd Airport', 'EGNH': 'Blackpool Airport', 'EGNJ': 'Humberside Airport', 'EGNM': 'Leeds Bradford Airport',
    'EGNT': 'Newcastle Airport', 'EGNV': 'Teesside Airport', 'EGNX': 'East Midlands Airport', 'EGOS': 'Shawbury', 'EGOV': 'Valley on Anglesey', 'EGPA': 'Kirkwall Airport',
    'EGPB': 'Sumburgh Airport', 'EGPC': 'Wick Airport', 'EGPD': 'Aberdeen Airport', 'EGPE': 'Inverness Airport', 'EGPF': 'Glasgow Airport', 'EGPH': 'Edinburgh Airport',
    'EGPI': 'Islay Airport', 'EGPK': 'Prestwick Airport', 'EGPL': 'Benbecula Airport', 'EGPN': 'Dundee Airport', 'EGPO': 'Stornoway Airport', 'EGPU': 'Tiree Airport',
    'EGQL': 'Leuchars', 'EGQS': 'Lossiemouth', 'EGSH': 'Norwich Airport', 'EGSS': 'Stansted Airport', 'EGTE': 'Exeter Airport', 'EGTK': 'Oxford Airport', 'EGUB': 'Benson',
    'EGUL': 'Lakenheath', 'EGUN': 'Mildenhall', 'EGVN': 'Brize Norton', 'EGVO': 'Odiham', 'EGWU': 'Northolt', 'EGXC': 'Coningsby', 'EGXE': 'Leeming', 'EGXW': 'Waddington',
}
LONDON = ZoneInfo('Europe/London')
URL = ('https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?station={s}&data=sknt&data=gust&data=wxcodes&data=metar&sts={y}-01-01T00:00Z&ets={z}-01-01T01:00Z'
       '&tz=UTC&format=onlycomma&latlon=yes&elev=no&missing=M&trace=T&direct=no&report_type=3&report_type=4')


def reports(station, year, folder):
    f = folder / f'{station}.csv'
    if not f.exists():
        for k in range(6):
            try:
                f.write_bytes(urllib.request.urlopen(urllib.request.Request(URL.format(s=station, y=year, z=year + 1), headers={'User-Agent': 'weather-site-tool/1.0'}), timeout=120).read())
                break
            except Exception as e:                          # it asks for a pause now and then
                print(station, e, file=sys.stderr)
                time.sleep(8 * (k + 1))
        time.sleep(1)
    out = []
    with open(f, encoding='utf-8') as h:
        for r in csv.DictReader(h):
            t = datetime.strptime(r['valid'], '%Y-%m-%d %H:%M').replace(tzinfo=timezone.utc)
            if t.astimezone(LONDON).year == year:
                out.append((t, None if r['sknt'] in ('M', '') else float(r['sknt']), None if r['gust'] in ('M', '') else float(r['gust']), '' if r['wxcodes'] == 'M' else r['wxcodes'], float(r['lon']), float(r['lat'])))
    return out


def main(year, folder, out):
    folder.mkdir(parents=True, exist_ok=True)
    all_ = {s: reports(s, year, folder) for s in NAMES}
    all_ = {s: r for s, r in all_.items() if len(r) > 2000}
    where = {s: (r[0][4], r[0][5]) for s, r in all_.items()}
    hours = (datetime(year + 1, 1, 1) - datetime(year, 1, 1)).days * 24
    km = lambda a, b: math.hypot((where[a][1] - where[b][1]) * 111.2, (where[a][0] - where[b][0]) * 111.2 * math.cos(math.radians(where[a][1])))

    def near(s, t, v, mins):
        d = timedelta(minutes=mins)
        return any(g and g >= 0.65 * v and abs(u - t) <= d and u != t for u, _, g, *_ in all_[s])

    done = []
    for s, R in all_.items():
        best = None
        for t, mean, g, *_ in sorted((r for r in R if r[2]), key=lambda r: -r[2]):
            if mean and mean >= 0.35 * g and near(s, t, g, 70) and any(near(o, t, g, 180) for o in all_ if o != s and km(s, o) < 200):
                best = (t, g)
                break
            print(f'{s} {t:%d %b %H:%M} {g:.0f} kt left out', file=sys.stderr)
        snow = {t.astimezone(LONDON).date() for t, _, _, wx, *_ in R if re.search(r'SN|SG', wx)}
        seen = len({t.replace(minute=0) for t, *_ in R}) / hours
        here = best and best[0].astimezone(LONDON)
        done.append({'id': s, 'name': NAMES[s], 'lat': round(where[s][1], 3), 'lon': round(where[s][0], 3), 'hours': round(seen, 3),
                     'gust': best and {'mph': round(best[1] * 1.150779), 'day': f'{here:%Y-%m-%d}', 'time': f'{here:%H:%M}'}, 'snow': len(snow)})
    Path(out).write_text(json.dumps({'year': year, 'source': "The airports' own reports (METAR), from Iowa State University's archive", 'airports': done}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(len(done), 'airports')


if __name__ == '__main__':
    y = int(sys.argv[1])
    main(y, Path(sys.argv[2]), sys.argv[3] if len(sys.argv) > 3 else Path(__file__).resolve().parents[2] / 'server' / 'climate' / f'airports-{y}.json')
