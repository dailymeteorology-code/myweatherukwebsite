"""One night of the calibration: python -m nova.nightly [--day 2026-12-25] [--again]. Without a day: every day that is over, has maps and is not
done yet, oldest first (after an outage the nights missed are made up)."""
from __future__ import annotations

import argparse
import json
import os
import time
from datetime import date, datetime, timedelta, timezone

import numpy as np

from .. import nova3 as N3
from ..chance import LONDON, MINUTES
from ..config import DATA
from ..io_aws import log
from . import days, force, learn, record, shares, tell

PER_DAY = {'europe': 1000.0, 'hyper': 1000.0}             # what a day's maps are worth, in places that tell something of their own (the UK's: autumn.json)
KEEP_DAYS = 400                                           # of the rows
FULL_DAYS = 30                                            # younger days are learned from in full, older ones from a quarter of their places without lightning
FEW = 40                                                  # a day with fewer maps than this counts for less


def put(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.part')
    tmp.write_text(text, encoding='utf-8', newline='\n')
    os.replace(tmp, path)


def taught(product, day, terms):
    """[(terms, struck, weight, the day's say)] of every day up to `day`, their ages, and the day's own part in full (None without maps of it)."""
    out, ages, own = [], [], None
    for d, f in days.kept(product).items():
        age = (day - date.fromisoformat(d)).days
        if age < 0 or d < learn.FIRST_DAY:
            continue
        r = days.load(f)
        if age == 0:
            own = (terms(r), r['o'].astype(float), r['w'].astype(float))
        elif age > FULL_DAYS:
            k = r['o'] | (np.random.default_rng(age).random(len(r['o'])) < .25)
            r['w'] = np.where(r['o'], r['w'], 4 * r['w'])
            r = {n: v[k] for n, v in r.items()}
        maps = len(np.unique(r['hour'].astype(np.int64) * 1000 + r['lead'].astype(np.int64)))
        x = own if age == 0 else (terms(r).astype(np.float32), r['o'].astype(np.float32), r['w'].astype(np.float32))
        out.append((*x, min(1.0, maps / FEW)))
        ages.append(age)
    return out, ages, own


def uk(day, past, spec):
    """The UK's equation after this day. -> (its part of the report, the numbers in force, the day's scores, what the next night starts from)."""
    names, first, top = force.names_of(spec), learn.vector(spec), spec['main'].get('top')
    was = past[-1] if past else None
    keep = lambda b: {n: round(float(x), 5) for n, x in zip(names, b)}                    # noqa: E731
    vec = lambda d: np.array([d[n] for n in names])                                       # noqa: E731
    state = {k: vec(v) for k, v in was['state']['uk'].items()} if was else {k: first for k in ('learned', *learn.WAYS)}
    before = vec(was['uk']['after']) if was else first
    D, ages, own = taught('main', day, lambda r: learn.signals(r, spec))
    if own is None:
        return {'after': keep(before), 'before': keep(before), 'first': keep(first), 'why': 'no maps', 'use': was['uk']['use'] if was else 'first'}, before, {}, {k: keep(v) for k, v in state.items()}
    scores = {'first': record.score(first, *own, top), 'in_force': record.score(before, *own, top), **{k: record.score(v, *own, top) for k, v in state.items()}}
    state = {'learned': learn.uk(D, ages, spec, state['learned']), **{k: learn.way(k, D, ages, spec, state[k]) for k in learn.WAYS}}
    history = [*past, {'scores': {'uk': scores}}]
    use = record.choose(history, 'uk', list(learn.WAYS))
    want = first if use == 'first' else state[use]
    after, part = record.within_reach(before, want, tell.case_chances(spec))
    after = vec(keep(after))
    out = {'before': keep(before), 'after': keep(after), 'first': keep(first), 'use': use, 'part': part, 'days': len(D), 'cases': tell.cases(spec, before, after),
           'effects': tell.effects(spec, before, after),
           'learned': keep(state['learned']), 'places': int(len(own[1])), 'said': round(float(np.average(N3.expit(learn.settled(before[0] + own[0] @ before[1:], top)), weights=own[2])), 5),
           'came': round(float(np.average(own[1], weights=own[2])), 5)}
    return out, after, {'uk': scores}, {k: keep(v) for k, v in state.items()}


def trimmed(product, day, past):
    """The same for Europe's or Hyper-Short's few numbers."""
    begin = learn.trim_first(product)
    first = np.array(list(begin.values()))
    vec = lambda d: np.array([d.get(n, v) for n, v in begin.items()]) if d else first       # noqa: E731
    was = past[-1] if past else {}
    learned, before = vec(was.get('state', {}).get(product)), (was.get('trims') or {}).get(product, {}).get('after')
    D, ages, own = taught(product, day, lambda r: learn.trim_terms(product, r))
    if own is None:
        return {'before': before, 'after': before, 'use': 'learned' if before else 'first', 'why': 'no maps', 'cases': tell.trim_cases(product, before, before)}, {}, learn.as_trim(product, learned)
    scores = {'first': record.score(first, *own), 'learned': record.score(learned, *own)}
    learned = learn.trim(product, D, ages, PER_DAY[product], learned)
    use = record.choose([*past, {'scores': {product: scores}}], product, [])
    chances = lambda b: tell.trim_chances(product, learn.as_trim(product, b))                # noqa: E731
    after, part = record.within_reach(vec(before), learned if use == 'learned' else first, chances)
    after = learn.as_trim(product, after)
    after = after if after != begin else None
    learned = learn.as_trim(product, learned)
    return {'before': before, 'after': after, 'use': use, 'part': part, 'days': len(D), 'places': int(len(own[1])), 'cases': tell.trim_cases(product, before, after),
            'effects': tell.trim_effects(product, before, after), **({'would': learned, 'would_cases': tell.trim_cases(product, None, learned)} if use == 'trial' else {})}, scores, learned


def night(day):
    t0, spec, past = time.time(), N3.shipped_spec(), record.nights(day)
    base = force.base_of(spec)
    past = [n for n in past if n.get('base') == base]     # numbers learned on another equation say nothing of this one
    strikes, dark = days.recorded(day)
    rep = {'version': 1, 'day': day.isoformat(), 'made': None, 'base': base,
           'lightning': {'uk': days.of_the_day(strikes['uk'], day), 'europe': days.of_the_day(strikes['storm'], day), 'hours_missing': len(dark)},
           'maps': {}, 'trims': {}, 'scores': {}, 'state': {}}
    for product in days.MAPS:
        T, rows, n = days.look(product, day, strikes, dark)
        rep['maps'][product] = {**n, **tell.report_of(T)}
        if rows:
            days.keep(product, day.isoformat(), rows)
        log(f'nightly {product}: {n}, {time.time() - t0:.0f} s')
    rep['uk'], b, s, rep['state']['uk'] = uk(day, past, spec)
    rep['scores'].update(s)
    for product in PER_DAY:
        rep['trims'][product], s, rep['state'][product] = trimmed(product, day, past)
        if s:
            rep['scores'][product] = s
    log(f'nightly: learned, {time.time() - t0:.0f} s')
    marks = {**shares.seed(), **{n['day']: n['shares']['marks'] for n in past if n.get('shares', {}).get('marks')}}
    before = shares.table(marks, day - timedelta(days=1))
    try:
        shares.collect()
        new, n = shares.marks(day)
    except Exception as e:
        log(f'nightly: the models could not be marked ({type(e).__name__}: {e})')
        new, n = {}, 0
    if new:
        marks[day.isoformat()] = new
    after = shares.table(marks, day)
    rep['shares'] = {'marks': new, 'maps': n, 'days': len(marks), 'before': shares.counted({'thunder': before}), 'after': shares.counted({'thunder': after})}
    trims = {k: t['after'] for k, t in rep['trims'].items() if t['after']}
    made = datetime.now(timezone.utc).isoformat(timespec='seconds')
    numbers = {'day': day.isoformat(), 'made': made, 'base': base, 'uk': rep['uk']['after'], 'trim': trims, 'shares': after}
    last = max((n['day'] for n in record.nights()), default='')
    old = past[-1]['numbers'] if past else {'day': None, 'made': None, 'base': base, 'uk': rep['uk']['first'], 'trim': {}, 'shares': before}
    text = tell.text_of(numbers)
    rep.update(made=made, took_s=round(time.time() - t0), numbers=numbers, lines=tell.lines(tell.text_of(old), text),
               record={k: dict(zip(('better', 'days'), record.better([*past, rep], k, 'learned', 'first'))) for k in ('uk', *PER_DAY)},
               tried=[dict(zip(('way', 'better', 'days'), (w, *record.better([*past, rep], 'uk', w, 'learned')))) for w in learn.WAYS])
    put(record.NIGHTS / f'{day}.json', json.dumps(rep, separators=(',', ':')))
    if day.isoformat() >= last:
        put(days.HOME / 'numbers.json', text)
    for f in list(days.kept('main').values())[:-KEEP_DAYS]:
        for g in days.ROWS.glob(f'*-{f.stem.split("-", 1)[1]}.npz'):
            g.unlink()
    log(f"nightly {day}: {rep['uk']['use']}, {sum(1 for k in rep['uk']['after'] if rep['uk']['after'][k] != rep['uk']['before'][k])} numbers changed, {rep['took_s']} s")
    return rep


def due(now=None):
    """The days that are over with the last of their lightning in, have maps here and are not done."""
    now = now or datetime.now(timezone.utc)
    done = {n['day'] for n in record.nights()}
    out, d = [], date.fromisoformat(learn.FIRST_DAY)
    first = max(d, (now - timedelta(days=6)).astimezone(LONDON).date())
    d = first
    while days.bounds(d)[1] + timedelta(minutes=MINUTES) <= now:
        if d.isoformat() not in done and next(iter(days.runs('main', d)), None):
            out.append(d)
        d += timedelta(days=1)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--day')
    ap.add_argument('--again', action='store_true', help='make it even if it is there')
    a = ap.parse_args()
    if a.day:
        d = date.fromisoformat(a.day)
        if a.again or not (record.NIGHTS / f'{d}.json').exists():
            night(d)
        return
    for d in due():
        night(d)


if __name__ == '__main__':
    main()
