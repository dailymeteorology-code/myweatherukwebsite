"""The live stream's own music (31 Dec 2026, the user: "add a feature to play music, as if I am gone, why should it be silent").

Eight pieces written for MyWeatherUK and made here from nothing (no samples, no one else's recordings), so that no platform can mute the stream for them.
    python make.py <folder for the .wav files> [name …]
Then ffmpeg makes the .mp3 files of public/music (see the end of this file). Notes are written out below; the instruments are worked out by numpy.
"""
import re, sys, wave
from functools import lru_cache
from pathlib import Path
import numpy as np
from scipy.ndimage import uniform_filter1d
from scipy.signal import butter, fftconvolve, lfilter, sosfilt

SR = 44100
STEP = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)
hz = lambda m: 440 * 2 ** ((m - 69) / 12)


def note(s):
    m = re.fullmatch(r'([A-G])([#b]?)(-?\d)', s)
    return STEP[m[1]] + {'#': 1, 'b': -1, '': 0}[m[2]] + 12 * (int(m[3]) + 1)


KIND = {'': (0, 4, 7), 'm': (0, 3, 7), 'maj7': (0, 4, 7, 11), 'm7': (0, 3, 7, 10), 'add9': (0, 4, 7, 14), 'madd9': (0, 3, 7, 14), 'sus2': (0, 2, 7), 'sus4': (0, 5, 7), '7': (0, 4, 7, 10), '6': (0, 4, 7, 9)}


def chord(name):
    """'Bbmaj7/D' -> (its bass, its notes as pitch classes)"""
    head, _, low = name.partition('/')
    m = re.fullmatch(r'([A-G][#b]?)(.*)', head)
    pc = lambda s: (STEP[s[0]] + {'#': 1, 'b': -1}.get(s[1:], 0)) % 12
    r = pc(m[1])
    return pc(low or m[1]), [(r + k) % 12 for k in KIND[m[2]]]


def voiced(pcs, last, middle):
    """the chord's notes close to where the hands already are"""
    out = []
    for p in pcs:
        near = [p + 12 * o for o in range(2, 8)]
        goal = middle if last is None else np.mean(last) * .5 + middle * .5
        n = min(near, key=lambda x: abs(x - goal))
        while n in out:
            n += 12
        out.append(n)
    return sorted(out)


# ── the instruments: each note is worked out once and then laid where it is wanted ──
def padsynth(f, harmonics, width, seed, n=2 ** 18):
    """A sound that never repeats to the ear: every partial is a narrow band with its own phases (after P. N. Octavian's method)."""
    amp = np.zeros(n // 2 + 1); fr = np.arange(n // 2 + 1) * SR / n
    for k, a in enumerate(harmonics, 1):
        c = f * k
        if c > 12000 or a <= 0:
            continue
        bw = max(1.2, (2 ** (width / 1200) - 1) * c); lo, hi = np.searchsorted(fr, [c - 4 * bw, c + 4 * bw])
        amp[lo:hi] += a * np.exp(-((fr[lo:hi] - c) / bw) ** 2) / np.sqrt(bw)
    rng = np.random.default_rng(seed)
    out = []
    for _ in range(2):
        x = np.fft.irfft(amp * np.exp(2j * np.pi * rng.random(len(amp))), n); out.append(x / np.sqrt(np.mean(x ** 2)))
    return np.array(out)


@lru_cache(None)
def bed(kind, m):
    f = hz(m); k = np.arange(1, 40)
    if kind == 'warm':
        h = 1 / k ** 1.9 * np.exp(-(f * k / 1500) ** 1.1); w = 34
    elif kind == 'strings':
        h = 1 / k ** 1.15 * np.exp(-(f * k / 3300) ** 1.4) * (1 + .5 * np.exp(-((f * k - 700) / 300) ** 2)); w = 26
    elif kind == 'air':
        h = np.where(k % 2 == 1, 1 / k ** 1.4, .25 / k ** 1.4) * np.exp(-(f * k / 2600) ** 1.2); w = 60
    else:  # low
        h = 1 / k ** 1.5 * np.exp(-(f * k / 700) ** 1.3); w = 18
    return padsynth(f, h, w, m * 7 + len(kind))


def held(kind, m, secs, up, down):
    b = bed(kind, m); n = int((secs + down) * SR); at = (m * 7919) % 60000
    x = b[:, np.arange(at, at + n) % b.shape[1]]
    t = np.arange(n) / SR
    return x * np.clip(t / up, 0, 1) ** 1.4 * np.clip((secs + down - t) / down, 0, 1) ** 1.6


@lru_cache(None)
def piano(m, soft):
    """a felt piano: stretched partials, two strings a hair apart, the thump of the felt"""
    f = hz(m); secs = float(np.clip(7.5 * 2 ** (-(m - 48) / 22), 1.6, 9)); t = np.arange(int(secs * SR)) / SR; out = np.zeros((2, len(t))); rng = np.random.default_rng(m)
    B = 0.00022 * 2 ** ((m - 60) / 12)
    for k in range(1, 15):
        fk = f * k * np.sqrt(1 + B * k * k)
        if fk > 9000:
            break
        a = (1 / k ** (1.25 if soft else 1.0)) * np.exp(-(fk / (1500 if soft else 2700)) ** 1.05) * (0.5 if k == 7 else 1)
        d = secs / 3.4 / (1 + .32 * (k - 1)); env = .72 * np.exp(-t / d) + .28 * np.exp(-t / (d * 2.6))
        for ch in range(2):
            out[ch] += a * env * (np.sin(2 * np.pi * fk * (1 + .00019) * t + rng.random() * 6.28) + np.sin(2 * np.pi * fk * (1 - .00016 - .00006 * ch) * t + rng.random() * 6.28)) * .5
    hit = lfilter(*butter(2, 420 / (SR / 2)), rng.standard_normal(len(t))) * np.exp(-t / .022) * .5
    out += hit
    out *= np.clip(t / .004, 0, 1) * np.clip((secs - t) / .4, 0, 1)
    pan = np.clip((m - 62) / 46, -.5, .5); out[0] *= 1 - pan * .6; out[1] *= 1 + pan * .6
    return out / np.abs(out).max()


@lru_cache(None)
def mallet(m):
    f = hz(m); t = np.arange(int(1.9 * SR)) / SR
    x = np.sin(2 * np.pi * f * t) * np.exp(-t / .42) + .3 * np.sin(2 * np.pi * f * 3.93 * t) * np.exp(-t / .1) + .1 * np.sin(2 * np.pi * f * 9.2 * t) * np.exp(-t / .035)
    return np.array([x, x]) * np.clip(t / .003, 0, 1) * .7


@lru_cache(None)
def pluck(m, secs):
    """a soft synthesised string for the running figures: its brightness closes as it fades"""
    f = hz(m); t = np.arange(int(secs * SR)) / SR; out = np.zeros((2, len(t)))
    for k in range(1, 22):
        fk = f * k
        if fk > 8000:
            break
        for ch, d in ((0, -4), (1, 4), (0, 1), (1, -1)):
            out[ch] += np.sin(2 * np.pi * fk * 2 ** (d / 1200) * t + k * (ch + 1)) / k ** 1.05 * np.exp(-t * (3.2 + .9 * k)) * np.exp(-(fk / 3800) ** 1.3)
    return out / np.abs(out).max() * np.clip(t / .004, 0, 1) * np.clip((secs - t) / .05, 0, 1)


@lru_cache(None)
def bass(m, ms):
    f = hz(m); secs = ms / 1000; t = np.arange(int((secs + .16) * SR)) / SR
    x = np.sin(2 * np.pi * f * t) + .34 * np.sin(4 * np.pi * f * t + .4) * np.exp(-t / .5) + .13 * np.sin(6 * np.pi * f * t) * np.exp(-t / .25)
    return np.array([x, x]) * np.clip(t / .012, 0, 1) * np.clip((secs + .16 - t) / .16, 0, 1) * (.75 + .25 * np.exp(-t / .6))


@lru_cache(None)
def drum(kind, seed=0):
    rng = np.random.default_rng(seed + 5); L = dict(kick=.5, low=1.6, shake=.12, brush=.26, tick=.09, swell=3.2, rim=.12)[kind]; t = np.arange(int(L * SR)) / SR; no = rng.standard_normal((2, len(t)))
    if kind == 'kick':
        x = np.sin(2 * np.pi * (47 * t + 62 * .028 * (1 - np.exp(-t / .028)))) * np.exp(-t / .15); return np.array([x, x]) * np.clip((L - t) / .05, 0, 1)
    if kind == 'low':                                       # a large drum, heard from a way off
        x = np.sin(2 * np.pi * (58 * t + 40 * .05 * (1 - np.exp(-t / .05)))) * np.exp(-t / .4) + .4 * np.sin(2 * np.pi * 97 * t) * np.exp(-t / .2)
        return (np.array([x, x]) + lfilter(*butter(2, 500 / (SR / 2)), no) * np.exp(-t / .05) * .9) * np.clip((L - t) / .2, 0, 1) * .8
    if kind == 'shake':
        return sosfilt(butter(2, [5200, 11000], 'band', fs=SR, output='sos'), no) * np.clip(t / .025, 0, 1) * np.exp(-t / .03) * .8
    if kind == 'tick':
        return sosfilt(butter(2, 7000, 'high', fs=SR, output='sos'), no) * np.exp(-t / .014) * .5
    if kind == 'brush':
        return sosfilt(butter(2, [900, 6000], 'band', fs=SR, output='sos'), no) * np.clip(t / .006, 0, 1) * np.exp(-t / .07) * .7
    if kind == 'rim':
        x = (np.sin(2 * np.pi * 820 * t) + .6 * np.sin(2 * np.pi * 1290 * t)) * np.exp(-t / .018); return np.array([x, x]) * .5
    return sosfilt(butter(2, [300, 5200], 'band', fs=SR, output='sos'), no) * (t / L) ** 3 * np.clip((L - t) / .08, 0, 1) * .6


class Piece:
    def __init__(s, bpm, bars, seed, tail=6):
        s.beat = 60 / bpm; s.secs = bars * 4 * s.beat; n = int((s.secs + tail) * SR); s.dry = np.zeros((2, n)); s.wet = np.zeros((2, n)); s.rng = np.random.default_rng(seed); s.bpm = bpm

    def put(s, x, beat, amp, room=.35, pan=0, loose=.006):
        i = int((beat * s.beat + (s.rng.normal(0, loose) if loose else 0)) * SR); i = max(0, i); n = min(x.shape[1], s.dry.shape[1] - i)
        if n <= 0:
            return
        y = x[:, :n] * amp * np.array([[1 - max(0, pan)], [1 + min(0, pan)]]); s.dry[:, i:i + n] += y * (1 - room * .5); s.wet[:, i:i + n] += y * room

    def done(s, size=3.4, bright=4200):
        rng = np.random.default_rng(9); t = np.arange(int(size * 1.25 * SR)) / SR; ir = rng.standard_normal((2, len(t))) * np.exp(-6.9 * t / size) * np.clip(t / .03, 0, 1)
        a = sosfilt(butter(1, bright, fs=SR, output='sos'), ir); b = sosfilt(butter(2, 1300, fs=SR, output='sos'), ir); mix = np.clip(t / (size * .5), 0, 1); ir = a * (1 - mix) + b * mix * 1.5
        ir = sosfilt(butter(2, 170, 'high', fs=SR, output='sos'), ir); ir /= np.sqrt((ir ** 2).sum(axis=1, keepdims=True))
        wet = np.array([fftconvolve(s.wet[c], ir[c])[:s.dry.shape[1]] for c in range(2)])
        x = sosfilt(butter(2, 32, 'high', fs=SR, output='sos'), s.dry + wet * .9)
        """ a gentle hand on the loud moments, then the level """
        p = np.sqrt(np.maximum(uniform_filter1d((x ** 2).mean(axis=0), 4410), 0)); goal = np.percentile(p, 90); g = np.where(p > goal * .7, (np.maximum(p, 1e-6) / (goal * .7)) ** -.4, 1); g = uniform_filter1d(g, 8820); x = x * g
        x = np.tanh(x / np.abs(x).max() * 1.5) * .8
        n = x.shape[1]; fade = int(4.5 * SR); x[:, -fade:] *= np.cos(np.linspace(0, np.pi / 2, fade)) ** 1.5; x[:, :int(.4 * SR)] *= np.linspace(0, 1, int(.4 * SR))
        return x


def tune(s):
    """'A4:1.5 F4:.5 -:2' -> [(beat, midi, beats)]"""
    out, at = [], 0
    for w in s.split():
        n, _, d = w.partition(':'); d = float(d or 1)
        if n != '-':
            out.append((at, note(n), d))
        at += d
    return out


def play(name, bpm, chords, melody, form, *, middle=60, bed_='warm', arp=None, arp_with='piano', beat_=None, bass_='long', seed=1, answer=None, top=None, room=3.4, bright=4200):
    """form: one letter group per section of the chords' length: p pad, a the running figure, b bass, d drums, m melody, n the answer to it, h high strings, u a swell into the next"""
    cs = [chord(c) for c in chords.split()]; L = len(cs); P = Piece(bpm, L * len(form), seed)
    last = None; V = []
    for _, pcs in cs:
        last = voiced(pcs, last, middle); V.append(last)
    for si, sec in enumerate(form):
        b0 = si * L * 4; full = len(sec) >= 5
        for i, (low, pcs) in enumerate(cs):
            at = b0 + i * 4; v = V[i]; same = i and cs[i] == cs[i - 1]; n = 4 * P.beat
            if 'p' in sec:
                for q in v:
                    P.put(held(bed_, q, n, 1.1 if not full else .6, 1.5), at, .034, .55, loose=0)
                P.put(held('low', 36 + (low - 0) % 12, n, .8, 1.2), at, .036, .3, loose=0)
            if 'h' in sec:
                for q in v[-2:]:
                    P.put(held('strings', q + 12, n, .9, 1.4), at, .026, .65, loose=0)
            if 'a' in sec and arp:
                notes = v + [x + 12 for x in v]
                for k, step in enumerate(arp):
                    if step is None:
                        continue
                    b = at + k * 4 / len(arp); q = notes[step % len(notes)]; loud = (1 if k == 0 else .78 if k % 4 == 0 else .62) * (.9 + .2 * P.rng.random())
                    if arp_with == 'piano': P.put(piano(q, True), b, .13 * loud, .42)
                    elif arp_with == 'mallet': P.put(mallet(q + 12), b, .11 * loud, .45, pan=.25 if k % 2 else -.25)
                    else: P.put(pluck(q, .42), b, .1 * loud, .4, pan=.35 if k % 2 else -.35, loose=.002)
            if 'b' in sec:
                root = 36 + low % 12 - (12 if low % 12 > 7 else 0)
                if bass_ == 'long': P.put(bass(root, int(3.7 * P.beat * 1000)), at, .2, .05)
                elif bass_ == 'walk':
                    for b, d in ((0, 1.4), (1.5, .9), (2.5, 1.3)): P.put(bass(root + (12 if b == 2.5 else 0), int(d * P.beat * 1000)), at + b, .19, .05)
                else:
                    for k in range(8): P.put(bass(root, int(.42 * P.beat * 1000)), at + k / 2, .19 if k % 4 == 0 else .14, .04, loose=.002)
            if 'd' in sec and beat_:
                for kind, hits, amp in beat_:
                    for b in hits:
                        if b < 4: P.put(drum(kind, int(b * 8) % 5), at + b, amp * (.88 + .24 * P.rng.random()), .5 if kind == 'low' else .2, loose=.003)
            if 'u' in sec and i == L - 1:
                P.put(drum('swell', si), at + 4 - 3.2 / P.beat, .13, .5, loose=0)
        for key, line, amp, soft in (('m', melody, .3, False), ('n', answer, .24, True)):
            if key in sec and line:
                for b, q, d in tune(line):
                    P.put(piano(q, soft), b0 + b, amp * (.86 + .28 * P.rng.random()) * (1 if b % 2 == 0 else .88), .45)
                    if full and top: P.put(held(top, q, d * P.beat, .25, .9), b0 + b, .022, .6, loose=0)
    return P.done(room, bright)


SHAKE = [('shake', [k / 2 for k in range(8)], .05)]
PIECES = {
    # name: (mood, title, how it is played)
    'first-light': dict(bpm=72, seed=3, middle=59, top='air', chords='D Dmaj7 Gadd9 Gadd9 Bm7 A Gmaj7 A', arp=[0, 2, 4, 3, 5, 3, 4, 2],
        melody='F#5:2 E5:1 D5:1 A4:3 -:1 B4:2 D5:1 E5:1 D5:3 -:1 F#5:2 E5:1 D5:1 E5:3 C#5:1 B4:2 D5:1 B4:1 A4:4', answer='-:2 A5:1 F#5:1 -:4 -:2 B5:1 D6:1 -:4 -:2 D6:1 B5:1 -:4 -:2 F#5:1 G5:1 E5:4',
        beat_=[('kick', [0, 2.5], .16), ('shake', [k / 2 for k in range(8)], .035), ('brush', [1, 3], .05)], form=['p', 'pa', 'pam', 'pabmu', 'pabdmh', 'pan', 'pabdmhn', 'pabm', 'pa']),
    'soft-rain': dict(bpm=84, seed=5, middle=60, top='air', chords='Am7 Fmaj7 C G/B Am7 Fmaj7 Dm7 Gsus4', arp=[0, None, 3, 1, None, 4, 2, None, 5, None, 3, 1, 4, None, 2, None], arp_with='mallet', bass_='walk',
        melody='E5:1.5 D5:.5 C5:2 A4:3 -:1 G4:1.5 A4:.5 C5:2 D5:3 -:1 E5:1.5 G5:.5 E5:2 C5:3 -:1 D5:1.5 C5:.5 A4:2 C5:2 D5:2', answer='-:4 C6:1 A5:1 F5:2 -:4 B5:1 G5:1 D5:2 -:4 C6:1 A5:1 E5:2 -:4 D5:1 G5:1 C5:2',
        beat_=[('kick', [0, 2, 3.5], .15), ('rim', [1, 3], .035), ('shake', [k / 2 + .5 for k in range(0, 8, 2)], .05)], form=['a', 'pa', 'pabm', 'pabdmu', 'pabdmn', 'pn', 'pabdmhn', 'pabdm', 'pab', 'pa']),
    'high-cloud': dict(bpm=66, seed=7, middle=62, bed_='air', top='strings', chords='Ebmaj7 Cm7 Abmaj7 Bbsus4 Gm7 Cm7 Abadd9 Bb', arp=[0, 2, 4, 6, 5, 3], room=4.6, bright=3600,
        melody='G5:3 F5:1 Eb5:4 C5:2 Eb5:2 F5:4 Bb5:3 G5:1 G5:2 Eb5:2 C5:2 Bb4:2 D5:4', answer='-:4 -:2 Bb5:2 -:4 -:2 C6:1 Bb5:1 -:4 -:2 Eb6:2 -:4 F5:4',
        beat_=[('low', [0], .1), ('shake', [1, 3], .03)], form=['p', 'ph', 'pam', 'pabm', 'pabhnu', 'pabdmh', 'pan', 'ph']),
    'harbour-lights': dict(bpm=92, seed=11, middle=59, top='air', chords='G Em7 Cadd9 D G/B C Am7 D', arp=[0, 2, 1, 3, 2, 4, 3, 2], bass_='walk',
        melody='B4:1 D5:1 G5:1.5 F#5:.5 E5:3 -:1 E5:1 D5:1 C5:1.5 D5:.5 A4:3 -:1 B4:1 D5:1 G5:1.5 A5:.5 G5:2 E5:2 C5:1 D5:1 E5:1.5 G5:.5 F#5:4', answer='-:4 G5:.5 B5:.5 E5:1 -:2 -:4 F#5:.5 A5:.5 D5:1 -:2 -:4 G5:.5 E5:.5 C5:1 -:2 -:4 A5:.5 F#5:.5 D5:1 -:2',
        beat_=[('kick', [0, 1.5, 2.5], .16), ('brush', [1, 3], .075), ('shake', [k / 2 for k in range(8)], .04)], form=['pa', 'pab', 'pabm', 'pabdmu', 'pabdmn', 'pabdmhn', 'pn', 'pabm', 'pabdmhn', 'pabdm', 'pab', 'pa']),
    'night-watch': dict(bpm=100, seed=13, middle=58, top='strings', chords='Cm Cm Abmaj7 Abmaj7 Fm7 Fm7 Gsus4 G', arp=[0, 2, 3, 2, 4, 3, 2, 1, 0, 2, 3, 2, 5, 4, 3, 2], arp_with='pluck', bass_='pulse',
        melody='G5:3 Eb5:1 D5:2 C5:2 C5:3 D5:1 Eb5:4 F5:3 Eb5:1 C5:2 Ab4:2 C5:2 D5:2 B4:4', answer='-:6 Eb6:1 D6:1 -:6 C6:1 G5:1 -:6 C6:1 Ab5:1 -:4 D6:2 B5:2',
        beat_=[('kick', [0, 1, 2, 3], .16), ('tick', [k / 2 + .5 for k in range(4 * 2)], .05), ('rim', [1, 3], .03)], form=['pa', 'pab', 'pabm', 'pabdu', 'pabdm', 'pabdmhn', 'pn', 'pabdu', 'pabdmhn', 'pab', 'pa']),
    'west-wind': dict(bpm=108, seed=17, middle=60, top='strings', chords='F#m D A E F#m D Bm E', arp=[0, 3, 2, 3, 1, 3, 2, 4, 0, 3, 2, 3, 5, 4, 3, 2], arp_with='pluck', bass_='pulse',
        melody='C#5:1.5 E5:1.5 F#5:1 A5:3 F#5:1 E5:1.5 C#5:1.5 B4:1 B4:4 C#5:1.5 E5:1.5 F#5:1 A5:2 B5:2 F#5:1.5 E5:1.5 D5:1 E5:4', answer='-:4 -:1 F#5:.5 A5:.5 D6:2 -:4 -:1 E5:.5 G#5:.5 B5:2 -:4 -:1 F#5:.5 A5:.5 D6:2 -:4 -:1 G#5:.5 B5:.5 E6:2',
        beat_=[('kick', [0, 1, 2, 3], .17), ('brush', [1, 3], .07), ('tick', [k / 2 + .5 for k in range(8)], .055), ('shake', [k / 4 for k in range(16)], .022)], form=['a', 'pa', 'pab', 'pabdu', 'pabdm', 'pabdmhn', 'pan', 'pabu', 'pabdmhn', 'pabdmh', 'pab', 'pa']),
    'the-front-moves-in': dict(bpm=96, seed=19, middle=57, bed_='strings', top='strings', chords='Dm Dm Bb Bb Gm Gm A A', arp=[0, None, 0, 1, 2, None, 1, 0, 0, None, 0, 1, 3, 2, 1, 0], arp_with='pluck', bass_='long', room=4.2,
        melody='D5:3 E5:1 F5:2 A5:2 G5:3 F5:1 D5:4 Bb4:3 C5:1 D5:2 G5:2 F5:2 E5:2 C#5:4', answer='A5:4 -:4 Bb5:4 -:4 G5:4 -:4 E5:2 G5:2 A5:4',
        beat_=[('low', [0, 1.5, 3], .3), ('low', [3.5], .16), ('tick', [k / 2 for k in range(8)], .04)], form=['p', 'pa', 'pab', 'pabmu', 'pabdm', 'pabdmhu', 'ph', 'pabdnu', 'pabdmhn', 'pabdmh', 'pa']),
    'eye-of-the-storm': dict(bpm=116, seed=23, middle=59, bed_='strings', top='strings', chords='Bm G D A Bm G Em F#', arp=[0, 1, 2, 0, 1, 2, 0, 1, 3, 1, 2, 0, 1, 2, 3, 2], arp_with='pluck', bass_='pulse', room=3.8,
        melody='F#5:2 D5:1 E5:1 D5:3 B4:1 A4:2 D5:1 F#5:1 E5:4 F#5:2 G5:1 F#5:1 D5:2 G5:2 G5:2 F#5:1 E5:1 C#5:2 A#4:2', answer='B5:4 -:4 A5:4 -:4 B5:4 -:4 E6:2 B5:2 C#6:4',
        beat_=[('kick', [0, 1, 2, 3], .16), ('low', [0, 2.5], .24), ('tick', [k / 4 for k in range(16) if k % 4], .03), ('brush', [1, 3], .06)], form=['pa', 'pab', 'pabu', 'pabdm', 'pabdmhn', 'ph', 'pan', 'pabdu', 'pabdmhn', 'pabdmhn', 'pabdh', 'pab', 'pa']),
}

if __name__ == '__main__':
    out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
    for name in sys.argv[2:] or PIECES:
        x = play(name, **PIECES[name])
        with wave.open(str(out / f'{name}.wav'), 'wb') as w:
            w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((np.clip(x.T, -1, 1) * 32767).astype('<i2').tobytes())
        print(name, f'{x.shape[1] / SR:.1f} s', flush=True)
# for f in *.wav: ffmpeg -i f.wav -af bass=g=-3:f=100,treble=g=6:f=1800,loudnorm=I=-17:TP=-1.5:LRA=11 -ar 44100 -c:a libmp3lame -b:a 112k public/music/f.mp3
