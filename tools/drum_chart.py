#!/usr/bin/env python3
"""Chart an isolated drum track so the notes feel like the music.

The older charts put every note on an even grid and filled in hi-hats where a
drummer would probably have played them. Measured against the drum tracks,
192 to 578 hats a song sat where nothing can be heard, and every other note
was moved off the stroke to the nearest slot. Three rules here instead:

  1. A note exists only where there is an audible hit.
  2. It sits where the stick landed, to a couple of milliseconds. The grid is
     only used to say how strong a position it is ("w"), never to move it.
  3. What was hit is learnt per song. Each drum's sound is a spectrum fitted
     to that recording (a small non-negative factorisation), so a snare
     leaking into the cymbal range is explained by the snare.

numpy only, like build_beatmaps.py, which calls this for the drum stems.

    python3 tools/drum_chart.py --self-test
"""
import subprocess
import sys

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view

SR = 22050
HOP = 64                       # 2.9 ms
FPS = SR / HOP
EDGES = np.unique(np.r_[np.arange(35, 260, 25), np.geomspace(260, 10500, 34)])
CENTRES = np.sqrt(EDGES[:-1] * EDGES[1:])
LANES = ("kick", "snare", "hat")
SAME = 0.038                   # strokes closer than this are one moment


def decode(path):
    raw = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-i", path, "-ac", "1",
                          "-ar", str(SR), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, "<f4").astype(np.float32)


def bands(x):
    """Level per frequency band every 2.9 ms. Long window for the lows, where
    pitch matters, short for the rest, where time does."""
    out, frames = [], len(x) // HOP
    for n, lo, hi in ((1024, 0, 260), (256, 260, 1e9)):
        p = np.pad(x, (n // 2, n))
        win = np.hanning(n).astype(np.float32)
        f = np.fft.rfftfreq(n, 1 / SR)
        use = [(a, b) for a, b in zip(EDGES[:-1], EDGES[1:]) if a >= lo and b <= hi]
        M = np.zeros((len(use), len(f)), np.float32)
        for i, (a, b) in enumerate(use):
            s = (f >= a) & (f < b)
            if not s.any():
                s[np.argmin(abs(f - (a + b) / 2))] = True
            M[i, s] = 1 / s.sum()
        rows = []
        for c in range(0, frames, 8192):
            idx = np.arange(c, min(frames, c + 8192)) * HOP
            F = sliding_window_view(p, n)[idx] * win
            rows.append(M @ (np.abs(np.fft.rfft(F, axis=1)).T.astype(np.float32) ** 2) / n)
        out.append(np.sqrt(np.concatenate(rows, 1)))
    return np.concatenate(out, 0)


def smooth(v, n):
    k = np.hanning(n + 2)[1:-1]
    return np.convolve(v, k / k.sum(), "same")


def pick(nov, factor, floor, gap):
    """Peaks standing above the local average, strongest first."""
    w = int(0.35 * FPS) | 1
    mean = np.convolve(np.pad(nov, w // 2, mode="edge"), np.ones(w) / w, "valid")
    pk = np.where((nov[1:-1] > nov[:-2]) & (nov[1:-1] >= nov[2:]))[0] + 1
    pk = pk[nov[pk] > mean[pk] * factor + floor]
    g = int(gap * FPS)
    taken = np.zeros(len(nov) + 2 * g, bool)
    keep = []
    for i in pk[np.argsort(-nov[pk])]:
        if not taken[max(0, i - g):i + g + 1].any():
            taken[i] = True
            keep.append(i)
    return np.array(sorted(keep), int)


def find_hits(B):
    """Frames where any drum was struck."""
    ref = np.percentile(B, 99.5, axis=1, keepdims=True) + 1e-9
    L = np.log1p(30 * B / ref)
    k = 5
    d = np.maximum(L[:, k:] - L[:, :-k], 0)
    w = np.where(CENTRES < 150, 1.6, 1.0)[:, None]
    nov = smooth(np.r_[np.zeros(k), (d * w).mean(0)], 7)
    hits = list(pick(nov, 1.35, 0.06 * np.percentile(nov, 99), SAME) - k // 2)
    # Quiet cymbals on their own barely move the full-range measure.
    top = CENTRES > 6500
    nh = smooth(np.r_[np.zeros(k), d[top].mean(0)], 7)
    H = 20 * np.log10(B[top].mean(0) / (np.percentile(B[top].mean(0), 99.5) + 1e-9) + 1e-4)
    for i in pick(nh, 1.6, 0.10 * np.percentile(nh, 99), SAME) - k // 2:
        if i < 9 or i + 9 >= len(H) or min((abs(i - j) for j in hits), default=99) < SAME * FPS:
            continue
        if H[i:i + 9].max() - H[i - 8:i].mean() > 7:
            hits.append(i)
    return np.array(sorted(h for h in hits if h > 0), int)


def attack_times(x, hits):
    """The instant of each stroke: where the sound is half way up."""
    pre = np.r_[0, x[1:] - 0.97 * x[:-1]].astype(np.float64)      # favours the stick over the boom
    w = int(SR * 0.004)
    step = 11                                                     # 0.5 ms
    e = np.sqrt(np.maximum(np.convolve(pre ** 2, np.hanning(w) / np.hanning(w).sum(), "same"), 0))[::step]
    fps = SR / step
    out = []
    for h in hits:
        c = int(h / FPS * fps)
        a, b = max(0, c - int(0.022 * fps)), min(len(e), c + int(0.028 * fps))
        seg = e[a:b]
        if len(seg) < 8:
            out.append(h / FPS)
            continue
        hi = int(np.argmax(seg))
        lo = int(np.argmin(seg[:hi + 1]))
        half = seg[lo] + 0.5 * (seg[hi] - seg[lo])
        k = hi
        while k > lo and seg[k] > half:
            k -= 1
        out.append((a + k + 0.5) / fps)
    return np.array(out)


def rises(B, hits):
    R = np.zeros((len(B), len(hits)))
    for j, i in enumerate(hits):
        before = B[:, max(0, i - 7):max(1, i - 1)].mean(1)
        R[:, j] = np.maximum(B[:, i:i + 14].max(1) - 1.15 * before, 0)
    return R


def stands_clear(T, hits):
    """How many dB the cymbal range jumps at each hit."""
    L = 20 * np.log10(T.mean(0) + 1e-3)
    out = np.zeros(len(hits))
    for j, i in enumerate(hits):
        for k in range(max(8, i - 6), min(len(L) - 8, i + 10)):
            out[j] = max(out[j], L[k:k + 6].max() - L[k - 7:k].mean())
    return out


def learn_kit(R):
    """How much kick, snare and cymbal is in each hit, by this song's sounds."""
    low, shell = CENTRES < 120, (CENTRES > 170) & (CENTRES < 420)
    crack, top = (CENTRES > 1200) & (CENTRES < 4500), CENTRES > 6500
    X = R / (R.std(1, keepdims=True) + np.percentile(R, 90, axis=1, keepdims=True) + 1e-9)
    k, s, c, h = (X[m].mean(0) for m in (low, shell, crack, top))

    def typical(score):
        return np.median(X[:, score >= np.percentile(score, 94)], axis=1)
    W0 = np.stack([typical(k - c - 0.5 * s), typical(s + c - 0.9 * k), typical(h - 1.2 * s - k)], 1) + 1e-3
    W0 /= W0.max(0)
    W, H = W0.copy(), np.full((3, X.shape[1]), 0.3)
    for it in range(120):
        H *= (W.T @ X) / (W.T @ W @ H + 1e-9)
        if it > 15:
            W *= (X @ H.T) / (W @ H @ H.T + 1e-9)
            W = 0.75 * W + 0.25 * W0 * W.max(0)
    return H * W.max(0)[:, None]


def split_level(v):
    """The level that best separates 'played' from 'not played' (Otsu)."""
    v = np.log(np.maximum(v, 1e-3))
    v = v[v > np.log(0.02)]
    if len(v) < 20:
        return 0.15
    h, e = np.histogram(v, 60)
    p, m = h / h.sum(), (e[1:] + e[:-1]) / 2
    w, mu = np.cumsum(p), np.cumsum(p * m)
    return float(np.exp(m[np.argmax((mu[-1] * w - mu) ** 2 / np.maximum(w * (1 - w), 1e-9))]))


def settle_beats(beats, t, strength):
    """Pull each tracked beat onto the stroke it was tracking."""
    beats = np.asarray(beats, float)
    if len(beats) < 4 or not len(t):
        return beats
    out = beats.copy()
    for i, b in enumerate(beats):
        near = np.where(abs(t - b) < 0.03)[0]
        if len(near):
            out[i] = t[near[np.argmax(strength[near])]]
    # A beat with nothing on it goes midway between neighbours that have one.
    for i in range(1, len(out) - 1):
        if out[i] == beats[i]:
            mid = (out[i - 1] + out[i + 1]) / 2
            if abs(mid - beats[i]) < 0.03:
                out[i] = mid
    return out


def follow(t, strength, period, duration, fps=200):
    """Beat times that follow the drummer: the path through the strokes that
    collects the most of them while staying about one period apart (Ellis)."""
    n = int(duration * fps) + 1
    e = np.zeros(n)
    np.add.at(e, np.clip((t * fps).round().astype(int), 0, n - 1), np.minimum(strength / np.median(strength), 2.5))
    e = smooth(e, 5)
    e /= e.std() + 1e-9
    P = period * fps
    off = np.arange(int(P * 0.6), int(P * 1.6) + 1)
    pen = -220 * np.log(off / P) ** 2
    C, back = e.copy(), np.full(n, -1)
    for i in range(off[-1], n):
        v = C[i - off] + pen
        j = int(np.argmax(v))
        C[i] += v[j]
        back[i] = i - off[j]
    i, out = int(np.argmax(C[-int(2 * P):]) + n - int(2 * P)), []
    while i > 0:
        out.append(i / fps)
        i = back[i]
    out = out[::-1]
    while out and out[0] - period > 0:
        out.insert(0, out[0] - period)
    return np.array(out)


def lock(t, strength, beats):
    """How well strokes sit on this pulse: 1 is all on beats and eighths, 0 is
    no relation. Uses the direction of each stroke's place in the beat, so a
    faster pulse gets no credit for having more places to land."""
    i = np.clip(np.searchsorted(beats, t + 1e-6) - 1, 0, len(beats) - 2)
    pos = (t - beats[i]) / (beats[i + 1] - beats[i])
    w = np.minimum(strength / np.median(strength), 2)
    return float((w * np.cos(4 * np.pi * pos)).sum() / w.sum()), float((w * np.cos(2 * np.pi * pos)).sum() / w.sum())


def find_pulse(t, strength, bpm, duration):
    """Keep the tracked tempo unless a related one fits the playing clearly
    better. Autocorrelation confuses a pulse with three quarters of it."""
    best = None
    for ratio in (1, 4 / 3, 3 / 4, 3 / 2, 2 / 3, 2):
        tempo = bpm * ratio
        if not 95 <= tempo <= 248:
            continue
        b = follow(t, strength, 60 / tempo, duration)
        if len(b) < 8:
            continue
        eighth, beat = lock(t, strength, b)
        score = eighth + 0.25 * beat + (0.08 if ratio == 1 else 0)
        if best is None or score > best[0]:
            best = (score, b, 60 / float(np.median(np.diff(b))), eighth)
    return best


def weigh(t, beats, phase=0):
    """0 bar line, 1 beat, 2 eighth, 3 sixteenth, 4 between."""
    out = np.full(len(t), 4)
    for n, q in enumerate(t):
        i = int(np.searchsorted(beats, q + 1e-6)) - 1
        i = min(max(i, 0), len(beats) - 2)
        length = beats[i + 1] - beats[i]
        pos = (q - beats[i]) / length
        near = round(pos * 4)
        if abs(pos * 4 - near) * length / 4 > 0.03:
            continue
        i, q4 = i + near // 4, near % 4
        out[n] = (0 if (i - phase) % 4 == 0 else 1) if q4 == 0 else 2 if q4 == 2 else 3
    return out


def chart(path, beats, bpm, duration=None):
    """beats: the tracked beat times from build_beatmaps, in seconds."""
    x = decode(path)
    B = bands(x)
    hits = find_hits(B)
    R = rises(B, hits)
    H = learn_kit(R)
    t = attack_times(x, hits)
    on = []
    for row in H:
        cut = split_level(row)
        full = np.median(row[row > cut]) if (row > cut).any() else cut
        on.append(row > min(cut, 0.4 * full))          # softer strokes count too
    on = np.stack(on)
    # A cymbal under a kick: the kick has little of its own up there.
    top = CENTRES > 6500
    lift = R[top].mean(0)
    solo = lift[on[2] & ~on[1]]
    if len(solo):
        on[2] |= on[0] & ~on[1] & (lift > 0.5 * np.median(solo))
    loud = R.sum(0)
    # Every hit found is a hit heard: if no drum claimed it, the likeliest does.
    quiet = ~on.any(0)
    ratio = H / np.maximum(np.array([np.median(H[i][on[i]]) if on[i].any() else 1 for i in range(3)])[:, None], 1e-6)
    keep = quiet & (loud > 0.12 * np.median(loud))
    on[ratio[:, keep].argmax(0), np.where(keep)[0]] = True

    # In a live room the cymbals ring all night, and that wash wobbles enough to
    # look like hats. A real one has to stand clear of what was ringing already
    # (random moments in the wash reach 3.5 dB; a stick on a hat is 8 or more).
    on[2] &= stands_clear(B[top] / (np.percentile(B[top], 99.5, axis=1, keepdims=True) + 1e-9), hits) > 4.5
    # And nothing far below the band's playing level: talk, count-ins, bleed.
    on &= loud > 0.04 * np.median(loud)
    played = on.any(0)
    H, on, t, loud = H[:, played], on[:, played], t[played], loud[played]
    pulse = find_pulse(t, loud, bpm, duration or len(x) / SR)
    if pulse and pulse[3] > lock(t, loud, np.asarray(beats))[0]:
        beats, bpm = pulse[1], round(pulse[2], 1)
    b = settle_beats(beats, t, loud)
    snare_at = [int(np.argmin(abs(b - q))) % 4 for q in t[on[1]] if np.min(abs(b - q)) < 0.03]
    votes = np.bincount(snare_at, minlength=4)
    phase = 0 if votes[1] + votes[3] >= votes[0] + votes[2] else 1
    w = weigh(t, b, phase)
    notes, last = [], {}
    for j in np.argsort(t):
        for i, lane in enumerate(LANES):
            if not on[i, j] or t[j] - last.get(lane, -9) < 0.05:
                continue
            last[lane] = t[j]
            typical = np.median(H[i][on[i]])
            v = min(1.0, max(0.15, 0.62 * (H[i, j] / typical) ** 0.6))
            notes.append({"t": round(float(t[j]), 4), "lane": lane, "w": int(w[j]), "v": round(float(v), 3)})
    return {"duration": round(duration or len(x) / SR, 2), "bpm": bpm,
            "beats": [round(float(q), 3) for q in b], "downbeat": int(phase) * 8,
            "grooves": ["every note is an audible hit, at the moment it was played"],
            "notes": notes}


def self_test():
    """Play a loose, human drum part and check what comes back."""
    import os
    import tempfile
    import wave
    rng = np.random.default_rng(4)
    beat, n = 0.36, 110
    x = rng.normal(0, 4e-4, int(SR * (n * beat + 2)))
    u = np.arange(int(0.18 * SR)) / SR
    noise = lambda: rng.normal(0, 1, len(u))

    def hiss():
        return np.convolve(noise(), [1, -2, 1], "same") * 0.4
    sound = {"kick": lambda: 0.9 * np.sin(2 * np.pi * (52 * u + 1.2 * (1 - np.exp(-u / .012)))) * np.exp(-u / .06),
             "snare": lambda: (0.5 * np.sin(2 * np.pi * 210 * u) + 0.22 * noise()) * np.exp(-u / .045),
             "hat": lambda: 0.13 * hiss() * np.exp(-u / .03)}
    truth = []
    for i in range(n):
        for sub, lanes in ((0, ("snare", "hat") if i % 2 else ("kick", "hat")), (.5, ("hat",) if i % 4 else ("kick",))):
            if i % 16 in (12, 13) and sub:            # a gap: nothing may be invented here
                continue
            q = 0.5 + (i + sub) * beat + rng.normal(0, .009)
            for lane in lanes:
                s = sound[lane]() * rng.uniform(.75, 1)
                a = int(q * SR)
                x[a:a + len(s)] += s
                truth.append((q, lane))
    fd, path = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    with wave.open(path, "wb") as f:
        f.setnchannels(1); f.setsampwidth(2); f.setframerate(SR)
        f.writeframes((np.clip(x * .6, -1, 1) * 32767).astype("<i2").tobytes())
    got = chart(path, 0.5 + np.arange(n) * beat, 60 / beat)["notes"]
    os.remove(path)
    bad = 0

    def check(name, ok, detail):
        nonlocal bad
        bad += not ok
        print(f"  [{'ok' if ok else 'FAIL'}] {name}: {detail}")
    err = []
    for lane in LANES:
        T = np.array([q for q, l in truth if l == lane])
        G = np.array([m["t"] for m in got if m["lane"] == lane])
        hit = [np.min(abs(G - q)) < .025 for q in T]
        true = [np.min(abs(T - q)) < .025 for q in G]
        err += [G[np.argmin(abs(G - q))] - q for q, h in zip(T, hit) if h]
        # A soft hat right under a snare cannot be told from the snare's own sizzle.
        need = .7 if lane == "hat" else .95
        check(f"{lane} found", np.mean(hit) >= need, f"{np.mean(hit):.0%} of {len(T)}")
        check(f"{lane} real", np.mean(true) >= .93, f"{np.mean(true):.0%} of {len(G)}")
    err = np.array(err) * 1000
    check("on the stroke", abs(np.median(err)) < 4 and np.percentile(abs(err), 90) < 8,
          f"median {np.median(err):+.1f} ms, 90% within {np.percentile(abs(err), 90):.1f} ms")
    every = np.array([q for q, _ in truth])
    stray = sum(np.min(abs(every - m["t"])) > .04 for m in got)
    check("nothing on silence", stray == 0, f"{stray} notes where nothing was played")
    print("self-test", "passed" if not bad else f"FAILED ({bad})")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(self_test())
