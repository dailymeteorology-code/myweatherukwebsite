"""One model's runs read again by themselves (29 Dec 2026): a run that has just come out is in the catalogue within seconds, and nothing else in it changes.

  python -m pytest tools/modeldata/tests/test_catalog_only.py"""
from __future__ import annotations

import json
import os
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

os.environ.setdefault('MODELDATA_DIR', tempfile.mkdtemp(prefix='mdata-test-'))
os.environ.pop('MDATA_GRID', None)
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mdata import catalog, ens                                          # noqa: E402
from mdata.common import DATA                                           # noqa: E402
from mdata.models import MODELS                                         # noqa: E402

T = [datetime(2026, 12, 29, h, tzinfo=timezone.utc) for h in (0, 6, 12)]
OLD = {'generated': 'before', 'variables': {'t2': {}}, 'ens_fields': {'t2': {}},
       'models': [{'id': 'ukv', 'runs': [{'run': 'as it was'}]}, {'id': 'ifs', 'stale': True, 'runs': [{'run': T[1].isoformat(), 'steps': [0, 3]}]},
                  {'id': 'gfs', 'runs': [{'run': T[1].isoformat(), 'steps': [0, 1]}]}, {'id': 'consensus', 'runs': [{'run': 'ours'}]}],
       'ensembles': [{'id': 'ecmwf_ens', 'grid': 'eu', 'runs': [{'run': T[0].isoformat(), 'steps': [0, 6]}]}, {'id': 'gefs', 'runs': [{'run': 'theirs'}]}]}


def put(cat):
    DATA.mkdir(parents=True, exist_ok=True)
    (DATA / 'catalog.json').write_text(json.dumps(cat))


def read():
    return json.loads((DATA / 'catalog.json').read_text())


def test_only_the_models_asked_for_change(monkeypatch):
    put(OLD)
    monkeypatch.setattr(MODELS['ifs'], 'runs', lambda n=None: [(T[2], [0, 3, 6]), (T[1], [0, 3])], raising=False)
    monkeypatch.setattr(ens.ENSEMBLES['ecmwf_ens'], 'runs', lambda n=None: [(T[2], [0, 6]), (T[0], [0, 6])], raising=False)
    for other in ('ukv', 'gfs'):
        monkeypatch.setattr(MODELS[other], 'runs', lambda n=None: 1 / 0, raising=False)
    monkeypatch.setattr(catalog, 'mwuk_entries', lambda models: [])
    assert sorted(catalog.only(['ifs', 'ecmwf_ens', 'consensus', 'no such model'])) == ['ecmwf_ens', 'ifs']
    cat = read()
    assert [m['id'] for m in cat['models']] == ['ukv', 'ifs', 'gfs', 'consensus'] and [m['id'] for m in cat['ensembles']] == ['ecmwf_ens', 'gefs']
    ifs = cat['models'][1]
    assert [r['run'] for r in ifs['runs']] == [T[2].isoformat(), T[1].isoformat()] and ifs['runs'][0]['steps'] == [0, 3, 6]
    assert 'stale' not in ifs and ifs['variables'] == MODELS['ifs'].variables and ifs['grid'] == 'eu'
    assert cat['ensembles'][0]['runs'][0]['run'] == T[2].isoformat() and cat['ensembles'][0]['grid'] == 'eu'
    for k, i in (('models', 0), ('models', 2), ('models', 3), ('ensembles', 1)):
        assert cat[k][i] == OLD[k][i]
    assert cat['variables'] == OLD['variables'] and cat['ens_fields'] == OLD['ens_fields'] and cat['generated'] != 'before'


def test_mwuks_run_that_waited_is_listed_with_it(monkeypatch):
    put(OLD)
    monkeypatch.setattr(MODELS['ifs'], 'runs', lambda n=None: [(T[2], [0, 3, 6])], raising=False)
    given = []

    def ours(models):
        given.extend(m['id'] for m in models)
        newest = next(m for m in models if m['id'] == 'ifs')['runs'][0]['run']
        return [{'id': 'consensus', 'runs': [{'run': f'from {newest}'}]}, {'id': 'consensus_eu', 'runs': [{'run': 'the same'}]}]
    monkeypatch.setattr(catalog, 'mwuk_entries', ours)
    catalog.only(['ifs'])
    cat = read()
    assert [m['id'] for m in cat['models']] == ['ukv', 'ifs', 'gfs', 'consensus', 'consensus_eu']
    assert cat['models'][3]['runs'][0]['run'] == f'from {T[2].isoformat()}' and 'ifs' in given
    given.clear()
    monkeypatch.setattr(ens.ENSEMBLES['ecmwf_ens'], 'runs', lambda n=None: [(T[2], [0, 6])], raising=False)
    catalog.only(['ecmwf_ens'])
    assert not given                                                    # an ensemble is no member of MWUK's


def test_mwuk_shorts_run_is_listed_with_the_ukvs_where_it_is_asked_for(monkeypatch):
    monkeypatch.setattr(MODELS['ukv'], 'runs', lambda n=None: [(T[2], list(range(13)))], raising=False)
    monkeypatch.setattr(catalog, 'mwuk_entries', lambda models: [])
    asked = []

    def short(models, before=None):
        asked.append((next(m for m in models if m['id'] == 'ukv')['runs'][0]['run'], before))
        return [{'id': 'mix', 'runs': [{'run': 'new'}]}, {'id': 'mix_eu', 'runs': [{'run': 'new'}]}]
    monkeypatch.setattr(catalog, 'short_entries', short)
    was = {'id': 'mix', 'runs': [{'run': 'old'}]}
    put(dict(OLD, models=OLD['models'] + [was]))
    catalog.only(['ukv'])                                               # in the radar's turn: with the round right after it
    assert not asked and read()['models'][4] == was
    catalog.only(['ukv', 'mix'])
    assert asked == [(T[2].isoformat(), was)]
    assert [(m['id'], m['runs'][0]['run']) for m in read()['models'][3:]] == [('consensus', 'ours'), ('mix', 'new'), ('mix_eu', 'new')]


def test_the_order_of_the_models_on_the_page(monkeypatch):
    """MWUK SHORT, MWUK, MWUK over Europe, MWUK SHORT there: as the page has them."""
    from mdata import ahead, europe
    begun = []
    monkeypatch.setattr(catalog, 'mix_entry', lambda models, before=None: {'id': 'mix', 'runs': [{'run': 'a'}]} if models else None)
    monkeypatch.setattr(ahead, 'begin', lambda runs: begun.append(runs))
    monkeypatch.setattr(europe, 'short_entry', lambda models: {'id': 'mix_eu', 'runs': [{'run': [m['id'] for m in models]}]})
    a, b = catalog.short_entries([{'id': 'ukv'}, {'id': 'consensus'}])
    assert a['id'] == 'mix' and begun == [a['runs']] and b['id'] == 'mix_eu' and b['runs'][0]['run'] == ['ukv', 'mix'] and b['made'] == MODELS['mix_eu'].made
    assert catalog.short_entries([]) == [] and len(begun) == 1
    monkeypatch.setattr(ahead, 'begin', lambda runs: 1 / 0)              # listed with the radar's image or without
    monkeypatch.setattr(europe, 'short_entry', lambda models: 1 / 0)
    assert [m['id'] for m in catalog.short_entries([{'id': 'ukv'}])] == ['mix']


def test_a_listing_that_fails_leaves_the_runs_there_were(monkeypatch):
    put(OLD)
    monkeypatch.setattr(MODELS['ifs'], 'runs', lambda n=None: 1 / 0, raising=False)
    monkeypatch.setattr(MODELS['gfs'], 'runs', lambda n=None: [], raising=False)
    monkeypatch.setattr(catalog, 'mwuk_entries', lambda models: 1 / 0)
    assert catalog.only(['ifs', 'gfs']) == []
    assert read()['models'] == OLD['models']


def test_nothing_known_to_read_writes_nothing():
    put(OLD)
    assert catalog.only(['consensus', 'mix']) == []
    assert read() == OLD
