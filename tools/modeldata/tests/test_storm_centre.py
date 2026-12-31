"""The storm tracker's measured centre (server/stormtracker/track.py): an hour with few readings does not throw the storm about."""
import importlib.util
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest

spec = importlib.util.spec_from_file_location('storm_track', Path(__file__).resolve().parents[3] / 'server' / 'stormtracker' / 'track.py')
T = importlib.util.module_from_spec(spec)
spec.loader.exec_module(T)
T0 = datetime(2026, 12, 31, 18, tzinfo=timezone.utc)
AT = [T0 + timedelta(hours=k) for k in range(4)]


def test_storm_eric_does_not_swerve():
    # what was measured on 31 December from 18 to 21 UTC, and where the models had it
    real = {t: dict(lat=a, lon=b, room=r) for t, a, b, r in zip(AT, (53.96, 53.62, 53.45, 53.67), (-18.62, -17.69, -16.92, -15.45), (51, 44, 38, 54))}
    was = dict(zip(AT, ((54.16, -19.05), (53.94, -17.89), (53.77, -16.79), (53.57, -15.71))))
    gone = {t: np.array([real[t]['lat'] - was[t][0], real[t]['lon'] - was[t][1], 0.]) for t in AT}
    lat = [was[t][0] + T.steadied(gone, real)[t][0] for t in AT]
    assert (np.diff(lat) < 0).all()                                   # on to the south all the way, not back north at the last
    assert (np.abs(np.diff(lat, 2)) < .15).all()
    assert max(abs(a - real[t]['lat']) * 111 for a, t in zip(lat, AT)) < 45          # and never farther from a measurement than it can be out by


def test_a_sure_hour_counts_for_more_and_a_lone_one_stands():
    one = {AT[0]: np.array([.4, 0, -1.])}
    assert T.steadied(one, {AT[0]: dict(room=30)})[AT[0]] == pytest.approx([.4, 0, -1])
    two = {AT[0]: np.array([.4, 0, 0]), AT[1]: np.array([0., 0, 0])}
    assert T.steadied(two, {AT[0]: dict(room=20), AT[1]: dict(room=60)})[AT[1]][0] > .3
