"""Run NOVA jobs on GitHub Actions and publish their results as GitHub Release assets.

    python -m nova.cloud fetch-static          # terrain etc. from release nova-static (build + upload if missing)
    python -m nova.cloud fetch-state           # skill / calibration / NOVA-AI / learning pairs
    python -m nova.cloud publish main|europe|hyper    # tar the newest run(s) and upload, prune old assets
    python -m nova.cloud publish-state         # upload skill / calibration / NOVA-AI / pairs / reports
    python -m nova.cloud fetch-runs main|hyper --day YYYY-MM-DD   # runs valid on a day (for learning)
    python -m nova.cloud lightning             # archive LEELA strikes per UK day (release nova-lightning)

Releases (tags) used, all in this public repo:
    nova-static     terrain-*.npz/json, pseudo-adiabat table, maps of DWD's triangles   (rarely changes)
    nova-main       <run_id>.tar.gz  (+ <run_id>.sources.tar.gz)                   latest 8 runs
    nova-europe     <run_id>.tar.gz                                                latest 6 runs
    nova-hyper      <run_id>.tar.gz                                                latest 36 runs
    nova-state      skill.json, calibration.json, nova_ai.json, pairs.tar.gz, reports.tar.gz
    nova-lightning  YYYY-MM-DD.json   (UK & Ireland strikes per UK calendar day)
Uses the `gh` CLI that GitHub runners provide, authenticated by GITHUB_TOKEN.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import tarfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from .config import CACHE, DATA
from .io_aws import log

KEEP = {'nova-main': 8, 'nova-europe': 6, 'nova-hyper': 8,      # Hyper-Short: besides the first run of each hour of the last 50, for the nightly learning
        'nova-mainh': 14, 'nova-europeh': 14}                    # hour by hour


def gh(*args, check=True, capture=False):
    r = subprocess.run(['gh', *args], check=check, text=True, capture_output=capture)
    return r.stdout if capture else r.returncode


def ensure_release(tag, title):
    """Create the release if missing. Parallel jobs may race to create it: a failed create is
    fine as long as the release exists afterwards."""
    if gh('release', 'view', tag, check=False) == 0:
        return
    gh('release', 'create', tag, '--title', title, '--notes', f'{title} — published automatically by the TCM NOVA workflow.',
       '--latest=false', check=False)
    if gh('release', 'view', tag, check=False) != 0:
        raise RuntimeError(f'could not create release {tag}')


def assets(tag):
    out = gh('release', 'view', tag, '--json', 'assets', check=False, capture=True) or '{}'
    try:
        return json.loads(out).get('assets', [])
    except Exception:
        return []


def download(tag, pattern, dest):
    Path(dest).mkdir(parents=True, exist_ok=True)
    return gh('release', 'download', tag, '--pattern', pattern, '--dir', str(dest), '--clobber', check=False) == 0


def upload(tag, *files, required=True):
    rc = gh('release', 'upload', tag, *map(str, files), '--clobber', check=False)
    if rc != 0 and required:
        raise RuntimeError(f'upload to {tag} failed: {[str(f) for f in files]}')


def fetch_static():
    ensure_release('nova-static', 'TCM NOVA static data')
    ok = download('nova-static', 'gb*-terrain-*', DATA / 'terrain')
    download('nova-static', 'pseudoadiabat_*.npy', CACHE)
    download('nova-static', 'dwd_*.npz', CACHE)               # DWD's triangles to our grids (sources_dwd.py)
    from . import terrain
    from . import v5_blend  # noqa: F401  (registers the V5 grid)
    need = [g for g in ('gb2km', 'gb1p5km', 'gb_v5laea2km') if not (DATA / 'terrain' / f'{g}-{terrain.TERRAIN_VERSION}.npz').exists()]
    for g in need:
        log(f'cloud: building terrain {g}')
        p = terrain.build(g)
        upload('nova-static', p, p.with_suffix('.json'), required=False)     # a parallel job may have uploaded it
    from . import thermo
    thermo._table()
    for f in CACHE.glob('pseudoadiabat_*.npy'):
        if not ok:
            upload('nova-static', f, required=False)


MAIN_TERRAIN = ('gb2km', 'gb_v5laea2km')


def ensure_main_inputs(wait_s=90):
    """A Main Run chunk's terrain and learning weights. The workflow downloads them in the
    background while the Python environment restores, and touches $NOVA_PREFETCH when done;
    this waits for that, then fetches anything still missing the usual way. (The separate
    fetch-static / fetch-state steps cost each chunk ~7 s, most of it the 150 MB of learning
    pairs and the 1.5 km terrain, neither of which the Main Run reads.)"""
    import time
    marker = os.environ.get('NOVA_PREFETCH')
    if marker:
        t0 = time.time()
        while not Path(marker).exists() and time.time() - t0 < wait_s:
            time.sleep(0.2)
    from . import terrain
    if any(not (DATA / 'terrain' / f'{g}-{terrain.TERRAIN_VERSION}.npz').exists() for g in MAIN_TERRAIN):
        log('cloud: terrain not prefetched, fetching')
        fetch_static()
    if not all((DATA / f).exists() for f in ('skill.json', 'calibration.json')):
        log('cloud: learning weights not prefetched, fetching')
        fetch_state(light=True)


def attempt(tag, note, same):
    """(which attempt at this work `note` is, the note published by the one before it or None). A run published with
    gaps is made again by the route job (route_ci.unfinished), which reads the count."""
    tmp = DATA / '_published'
    before = {}
    if download(tag, 'latest.json', tmp):
        try:
            before = json.loads((tmp / 'latest.json').read_text())
        except Exception:
            pass
    if not before or any(before.get(k) != note.get(k) for k in same):
        return 1, None
    return before.get('tries', 1) + 1, before


def publish(product):
    tag = f'nova-{product}'
    ensure_release(tag, f'TCM NOVA {product} runs')
    have = {a['name'] for a in assets(tag)}
    runs = sorted(p for p in (DATA / product).glob(f'{product}-*') if p.is_dir() and not p.name.endswith('.partial'))
    latest = DATA / product / 'latest.json'
    if product != 'hyper' and latest.exists():
        note = json.loads(latest.read_text())
        hourly = product.endswith('h')                                                   # hour by hour: made again from a newer run it is a new one, from the same it has newer lightning
        note['tries'], before = attempt(tag, note, ('run_id', 'engine', 'base') if hourly else ('run_id', 'engine'))
        gained = hourly or (note.get('uk') and note['uk'] != (before or {}).get('uk'))   # Europe's, now with the UK's own run inside
        if before and before.get('frames') and (note.get('frames') or 0) + (0.5 if gained else 0) <= before['frames']:
            log(f"cloud: attempt {note['tries']} at {note['run_id']} has {note.get('frames')} frames, the published one {before['frames']}: that one stays")
            latest.write_text(json.dumps({**before, 'tries': note['tries']}, indent=1))
            upload(tag, latest)
            return
        latest.write_text(json.dumps(note, indent=1))
    for rd in runs[-2:]:
        name = f'{rd.name}.tar.gz'
        if name in have and rd != runs[-1]:
            continue                                     # the newest run is always (re)uploaded
        tgz = DATA / name
        # gzip level 0 (stored): every field is already zlib-compressed, so level 1 only
        # spent ~10 s of the publish re-compressing 500 MB to the same size; the file stays
        # a real .tar.gz for the site mirror (tar -xzf) and the learning job.
        with tarfile.open(tgz, 'w:gz', compresslevel=0) as t:
            t.add(rd, arcname=rd.name, filter=lambda ti: None if '/sources' in ti.name.replace('\\', '/') else ti)
        upload(tag, tgz)
        tgz.unlink()
        if (rd / 'sources').exists():
            stg = DATA / f'{rd.name}.sources.tar.gz'
            with tarfile.open(stg, 'w:gz', compresslevel=1) as t:
                t.add(rd / 'sources', arcname=f'{rd.name}/sources')
            upload(tag, stg)
            stg.unlink()
        log(f'cloud: published {name}')
    if latest.exists():
        upload(tag, latest)
    prune(tag)


def first_of_hour(names):
    """{'2026122218': the name of the first run that started in that hour}."""
    out = {}
    for n in sorted(n for n in names if n.endswith('Z.tar.gz')):
        out.setdefault(n.split('-')[1].replace('T', '')[:10], n)
    return out


def old_runs(tag, names, now=None):
    """The runs to take off a release: all but the newest, and for Hyper-Short the first of each hour of the last 50."""
    names = sorted(names)
    old = names[:-KEEP.get(tag, 10)]
    if tag == 'nova-hyper':
        since = f"{(now or datetime.now(timezone.utc)) - timedelta(hours=50):%Y%m%d%H}"
        keep = {n for h, n in first_of_hour(names).items() if h >= since}
        old = [n for n in old if n not in keep]
    return old


def prune(tag):
    names = [a['name'] for a in assets(tag) if a['name'].endswith('.tar.gz') and not a['name'].endswith('.sources.tar.gz')]
    for n in old_runs(tag, names):
        for victim in (n, n.replace('.tar.gz', '.sources.tar.gz')):
            gh('release', 'delete-asset', tag, victim, '--yes', check=False)


def collect_chunks(chunks, own, dest, deadline_s=1500, poll_s=2, grace_s=30):
    """The Main Run's publishing chunk: download every other chunk's artifact from THIS
    workflow run into `dest` as soon as it is uploaded, until all are in or every other
    chunk job has finished (a failed chunk uploads nothing). A separate publish job used to
    wait for the slowest chunk and then spend ~35 s starting and setting up before it could
    assemble; this way only the last chunk's download is left on the critical path.

    chunks: the route's main_chunks list (artifact main-chunk-<i> holds chunks[i]);
    own: this job's leads (its frames are here already)."""
    import concurrent.futures as cf
    import io
    import time
    import zipfile
    repo, run = os.environ['GITHUB_REPOSITORY'], os.environ['GITHUB_RUN_ID']
    want = {f'main-chunk-{i}': c for i, c in enumerate(chunks) if c != own}
    got, pending, failed = set(), {}, set()

    def api(path):
        try:
            return json.loads(gh('api', path, check=False, capture=True) or '{}')
        except Exception:
            return {}

    def fetch(aid):
        r = subprocess.run(['gh', 'api', f'repos/{repo}/actions/artifacts/{aid}/zip'], capture_output=True, timeout=300)
        if r.returncode != 0:
            return False
        zipfile.ZipFile(io.BytesIO(r.stdout)).extractall(dest)
        return True
    t0, t_jobs, all_done_at = time.time(), 0.0, None
    with cf.ThreadPoolExecutor(4) as ex:
        while True:
            for a in api(f'repos/{repo}/actions/runs/{run}/artifacts?per_page=100').get('artifacts', []):
                n = a.get('name')
                if n in want and n not in got and n not in pending and not a.get('expired'):
                    pending[n] = ex.submit(fetch, a['id'])
            for n, f in list(pending.items()):
                if f.done():
                    pending.pop(n)
                    try:
                        ok = f.result()
                    except Exception as e:
                        log(f'cloud: {n} download failed: {e}')
                        ok = False
                    if ok:
                        got.add(n)
                        log(f'cloud: {n} (T+{want[n]}) in after {time.time() - t0:.0f} s')
            missing = set(want) - got - failed
            if not missing:
                break
            if time.time() - t_jobs > 10:
                t_jobs = time.time()
                jobs = {j['name']: j for j in api(f'repos/{repo}/actions/runs/{run}/jobs?per_page=100').get('jobs', [])
                        if j['name'].startswith('main-chunk')}
                for n in missing:
                    j = jobs.get(f'main-chunk ({want[n]})')
                    if j and j['status'] == 'completed' and j['conclusion'] != 'success':
                        failed.add(n)
                        log(f'cloud: chunk T+{want[n]} ended {j["conclusion"]}: published without it')
                if jobs and all(j['status'] == 'completed' for nm, j in jobs.items() if nm != f'main-chunk ({own})'):
                    all_done_at = all_done_at or time.time()
            if all_done_at and not pending and time.time() - all_done_at > grace_s:
                log(f'cloud: every chunk job has finished; still missing {sorted(missing)}')
                break
            if time.time() - t0 > deadline_s:
                log(f'cloud: gave up waiting after {deadline_s} s; missing {sorted(missing)}')
                break
            time.sleep(poll_s)
    missing = set(want) - got - failed
    if missing:
        # never publish a run short of chunks that DID finish: fail, and main-publish (the
        # fallback job) publishes it the old way from the same artifacts
        raise RuntimeError(f'could not gather {sorted(missing)}')
    return got


def fetch_state(light=False):
    """light: only the weights/calibration JSON a Main Run chunk reads (not the 150 MB of
    learning pairs only the learning and training jobs use)."""
    ensure_release('nova-state', 'TCM NOVA learning state')
    download('nova-state', '*.json', DATA)
    if light:
        return
    for arch in ('pairs.tar.gz', 'reports.tar.gz'):
        if download('nova-state', arch, DATA / '_dl'):
            with tarfile.open(DATA / '_dl' / arch) as t:
                t.extractall(DATA / 'learning', filter='data')


def _keep_pair(info):
    """What goes back into pairs.tar.gz (9 Dec 2026: it had grown to 1 GB, which the nightly job downloaded and
    held in memory every night): NOVA 3's samples of the last 100 days (nova3_learn.py) and the hindcast caches. Nothing reads the
    older kinds: some counted radar cores as thunder, others had the strikes in the wrong place."""
    import re
    name = info.name.rsplit('/', 1)[-1]
    m = re.match(r'^(main|hyper)-(\d{4}-\d{2}-\d{2})(\.[a-z0-9]+)?\.npz$', name)
    if not m:
        return info                                          # the directory itself, hindcast caches
    from .nova3_learn import TAG
    if m.group(3) != f'.{TAG}':
        return None
    cut = (datetime.now(timezone.utc) - timedelta(days=100)).date().isoformat()
    return info if m.group(2) >= cut else None


def publish_state():
    ensure_release('nova-state', 'TCM NOVA learning state')
    files = [DATA / f for f in ('skill.json', 'calibration.json', 'nova3_combine.json') if (DATA / f).exists()]
    for sub in ('pairs', 'reports'):
        d = DATA / 'learning' / sub
        if d.exists():
            tgz = DATA / f'{sub}.tar.gz'
            with tarfile.open(tgz, 'w:gz') as t:
                t.add(d, arcname=sub, filter=_keep_pair if sub == 'pairs' else None)
            files.append(tgz)
    if (DATA / 'learning' / 'latest.json').exists():
        files.append(DATA / 'learning' / 'latest.json')
    if files:
        upload('nova-state', *files)


def fetch_runs(product, day):
    """Download the runs whose frames fall on `day` (UK) so the learning job can verify them."""
    tag = f'nova-{product}'
    d0 = datetime.fromisoformat(day).replace(tzinfo=ZoneInfo('Europe/London'))
    lo, hi = (d0 - timedelta(days=4 if product == 'main' else 1)), d0 + timedelta(days=1)
    have = assets(tag)
    hourly = first_of_hour(a['name'] for a in have)
    for a in have:
        n = a['name']
        if not n.endswith('.tar.gz'):
            continue
        try:
            init = datetime.strptime(n.split('-')[1][:14], '%Y%m%dT%H%MZ').replace(tzinfo=timezone.utc)
        except Exception:
            continue
        if product == 'hyper' and n != hourly.get(f'{init:%Y%m%d%H}'):
            continue                                     # one an hour is plenty to learn from
        if lo <= init <= hi:
            if download(tag, n, DATA / '_dl'):
                with tarfile.open(DATA / '_dl' / n) as t:
                    t.extractall(DATA / product, filter='data')


def lightning():
    """Archive LEELA (48 h) per UK calendar day, merged with what is already archived."""
    from .hyper import obs
    ensure_release('nova-lightning', 'TCM NOVA lightning archive')
    now = datetime.now(timezone.utc)
    strikes, _ = obs.lightning(now, 2880)
    tz = ZoneInfo('Europe/London')
    by_day = {}
    for t, la, lo in strikes:
        if 49.0 <= la <= 61.5 and -11.5 <= lo <= 2.5:
            by_day.setdefault(t.astimezone(tz).date().isoformat(), set()).add((int(t.timestamp() * 1000), round(la, 4), round(lo, 4)))
    out = DATA / 'lightning'
    out.mkdir(parents=True, exist_ok=True)
    for day, s in by_day.items():
        f = out / f'{day}.json'
        download('nova-lightning', f'{day}.json', out)
        if f.exists():
            try:
                s |= {tuple(x) for x in json.loads(f.read_text())['strikes']}
            except Exception:
                pass
        rows = sorted(s)
        f.write_text(json.dumps({'day': day, 'source': 'Met Office LEELA, archived by TCM NOVA', 'count': len(rows),
                                 'fields': ['time_ms', 'lat', 'lon'], 'strikes': rows}))
        upload('nova-lightning', f)
        log(f'cloud: lightning {day}: {len(rows)} strikes')



def publish_ukvenv(cycle_iso):
    """Upload Hyper-Short's V5 UKV environment for one cycle, then point latest.json at it."""
    tag = 'nova-ukvenv'
    ensure_release(tag, 'TCM NOVA Hyper-Short UKV environment (TCM V5)')
    cyc = datetime.fromisoformat(cycle_iso.replace('Z', '+00:00')).astimezone(timezone.utc)
    d = CACHE / 'ukvenv' / f'{cyc:%Y%m%dT%H%MZ}'
    files = sorted(d.glob('*.npz')) if d.exists() else []
    if not files:
        raise RuntimeError(f'no environment files for {cyc:%Y%m%dT%H%MZ}')
    staged = []
    for f in files:
        t = d / f'{d.name}_{f.name}'
        t.write_bytes(f.read_bytes())
        staged.append(t)
    upload(tag, *staged)
    for t in staged:
        t.unlink()
    latest = d / 'latest.json'
    from route_ci import UKV_ENV_ENGINE
    note = {'cycle': cyc.isoformat(), 'engine': UKV_ENV_ENGINE}
    note['tries'], before = attempt(tag, note, ('cycle', 'engine'))
    # an earlier attempt's hours are still in the release: between them they may have the lot
    note['have'] = sorted({f.stem for f in files} | set((before or {}).get('have') or []))
    note['hours'] = len(note['have'])
    latest.write_text(json.dumps(note))
    upload(tag, latest)
    keep = sorted({a['name'].split('_')[0] for a in assets(tag) if a['name'].endswith('.npz')})[-2:]
    for a in assets(tag):
        n = a['name']
        if n.endswith('.npz') and n.split('_')[0] not in keep:
            gh('release', 'delete-asset', tag, n, '--yes', check=False)
    log(f"cloud: published UKV environment {d.name} ({len(files)} hours, {note['hours']} in all)")


def fetch_ukvenv():
    """Download the newest published V5 UKV environment into the cache Hyper-Short reads."""
    tag = 'nova-ukvenv'
    tmp = CACHE / '_ukvenv'
    if not download(tag, 'latest.json', tmp):
        log('cloud: no published UKV environment yet')
        return
    cyc = datetime.fromisoformat(json.loads((tmp / 'latest.json').read_text())['cycle'])
    name = f'{cyc:%Y%m%dT%H%MZ}'
    download(tag, f'{name}_*.npz', tmp)
    d = CACHE / 'ukvenv' / name
    d.mkdir(parents=True, exist_ok=True)
    n = 0
    for f in tmp.glob(f'{name}_*.npz'):
        os.replace(f, d / f.name.split('_', 1)[1])
        n += 1
    log(f'cloud: UKV environment {name}: {n} hours')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['fetch-static', 'fetch-state', 'publish', 'publish-state', 'fetch-runs', 'lightning', 'publish-ukvenv', 'fetch-ukvenv'])
    ap.add_argument('product', nargs='?')
    ap.add_argument('--day')
    a = ap.parse_args()
    {'fetch-static': fetch_static, 'fetch-state': fetch_state, 'publish-state': publish_state, 'lightning': lightning,
     'publish': lambda: publish(a.product), 'fetch-runs': lambda: fetch_runs(a.product, a.day),
     'publish-ukvenv': lambda: publish_ukvenv(a.product), 'fetch-ukvenv': fetch_ukvenv}[a.cmd]()
