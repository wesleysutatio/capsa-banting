"""Creates every sound in the game from scratch: four lo-fi tracks and the effects.

    pip install numpy scipy imageio-ffmpeg
    python3 scripts/make_audio.py            # everything
    python3 scripts/make_audio.py kopi       # only the named tracks

Everything is synthesised here, so there are no samples and no licences to worry about.
"""
import subprocess
import sys
import wave
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import imageio_ffmpeg
import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

SR = 44100
OUT = Path(__file__).resolve().parent.parent / "public" / "audio"


def hz(m):
    return 440 * 2 ** ((m - 69) / 12)


def filt(x, f, kind="low", order=2):
    return sosfilt(butter(order, f, kind, fs=SR, output="sos"), x, axis=0)


def tt(d):
    return np.arange(int(d * SR)) / SR


def add(buf, x, at, pan=0.0, gain=1.0):
    i = int(at * SR)
    if i < 0:
        x, i = x[-i:], 0
    n = min(len(x), len(buf) - i)
    if n <= 0:
        return
    if x.ndim == 1:
        a = (pan + 1) * np.pi / 4
        x = np.stack([x * np.cos(a), x * np.sin(a)], 1)
    buf[i:i + n] += x[:n] * gain


def reverb(x, seconds, wet, rng, tone=3500):
    n = int(seconds * SR)
    ir = rng.standard_normal((n, 2)) * np.exp(-6.5 * np.arange(n) / n)[:, None]
    ir = filt(filt(ir, tone), 180, "high")
    ir /= np.sqrt((ir ** 2).sum(0))
    w = np.stack([fftconvolve(x[:, c], ir[:, c])[:len(x)] for c in (0, 1)], 1)
    return x + w * wet


# ---------------------------------------------------------------- instruments

def rhodes(m, d, vel):
    """Soft electric piano: a sine with a little bell on top that fades quickly."""
    t = tt(d + 1.2)
    f = hz(m)
    bell = np.exp(-t * 7) * 0.9 * vel
    x = np.sin(2 * np.pi * f * t + bell * np.sin(2 * np.pi * f * t))
    x += 0.10 * vel * np.exp(-t * 11) * np.sin(2 * np.pi * f * 14 * t) * (f < 700)
    x += 0.18 * np.sin(2 * np.pi * f * 2 * t) * np.exp(-t * 3)
    env = np.minimum(t / 0.006, 1) * np.exp(-t * (0.9 + f / 900))
    env *= np.where(t > d, np.exp(-(t - d) * 6), 1)
    return x * env * vel


def pluck(m, d, vel, rng):
    """Mellow nylon-guitar style lead."""
    t = tt(d + 1.0)
    f = hz(m)
    vib = 1 + 0.003 * np.sin(2 * np.pi * 5 * t) * np.minimum(t * 2, 1)
    ph = 2 * np.pi * np.cumsum(f * vib) / SR
    x = sum(np.sin(k * ph) * np.exp(-t * (1.6 + 1.7 * k)) / k ** 1.4 for k in range(1, 7))
    x += filt(rng.standard_normal(len(t)), 2500) * np.exp(-t * 160) * 0.25
    return x * np.minimum(t / 0.004, 1) * vel


def bass(m, d, vel):
    t = tt(d + 0.12)
    f = hz(m)
    x = np.sin(2 * np.pi * f * t) + 0.28 * np.sin(4 * np.pi * f * t) * np.exp(-t * 5)
    env = np.minimum(t / 0.012, 1) * np.exp(-t * 1.1) * np.where(t > d, np.exp(-(t - d) * 40), 1)
    return np.tanh(x * 1.2) * env * vel


def kick():
    t = tt(0.32)
    f = 46 + 75 * np.exp(-t * 38)
    return np.tanh(np.sin(2 * np.pi * np.cumsum(f) / SR) * 1.5) * np.exp(-t * 11)


def snare(rng):
    t = tt(0.25)
    n = filt(filt(rng.standard_normal(len(t)), 5200), 700, "high")
    return n * np.exp(-t * 21) * 0.8 + np.sin(2 * np.pi * 185 * t) * np.exp(-t * 28) * 0.55


def rim(rng):
    t = tt(0.09)
    return (np.sin(2 * np.pi * 820 * t) + 0.6 * np.sin(2 * np.pi * 1730 * t)) * np.exp(-t * 75) * 0.7


def hat(rng, open_=False):
    t = tt(0.22 if open_ else 0.07)
    return filt(rng.standard_normal(len(t)), [6000, 11500], "band") * np.exp(-t * (18 if open_ else 65))


# ---------------------------------------------------------------- music

# Chords are voiced around middle C; the first number is the bass note.
TRACKS = {
    "lounge": dict(seed=4, bpm=74, scale=[60, 62, 64, 67, 69, 72, 74, 76], brush="snare", chords=[
        (38, [60, 64, 65, 69]), (43, [59, 64, 65, 69]), (36, [59, 62, 64, 67]), (45, [60, 64, 67, 71]),
        (41, [57, 60, 64, 67]), (43, [59, 62, 65, 69]), (40, [59, 62, 67, 71]), (45, [61, 64, 67, 70])]),
    "rain": dict(seed=11, bpm=68, scale=[63, 65, 67, 70, 72, 75, 77, 79], brush="rim", chords=[
        (44, [60, 63, 67, 70]), (43, [58, 62, 65, 70]), (41, [60, 63, 67, 68]), (46, [60, 62, 65, 68]),
        (39, [58, 62, 65, 67]), (48, [58, 62, 63, 67]), (41, [56, 60, 63, 67]), (46, [58, 60, 63, 68])]),
    "midnight": dict(seed=23, bpm=78, scale=[62, 64, 66, 69, 71, 74, 76, 78], brush="snare", chords=[
        (43, [59, 62, 66, 69]), (42, [57, 61, 64, 69]), (40, [59, 62, 66, 67]), (45, [59, 61, 64, 67]),
        (43, [57, 59, 62, 66]), (47, [57, 62, 64, 66]), (40, [55, 59, 62, 66]), (45, [57, 59, 62, 67])]),
    "kopi": dict(seed=37, bpm=84, scale=[60, 62, 65, 67, 69, 72, 74, 77], brush="rim",
                 motif=[(0.5, 0), (1.0, 1), (2.0, 2), (2.5, 1), (3.5, 0)], chords=[
        (41, [57, 60, 64, 67]), (38, [57, 60, 64, 65]), (43, [58, 62, 65, 69]), (36, [58, 62, 64, 69]),
        (45, [55, 60, 64, 67]), (38, [54, 60, 64, 69]), (43, [58, 62, 65, 70]), (36, [58, 60, 65, 67])]),
}
BARS = 24


def song(name):
    p = TRACKS[name]
    rng = np.random.default_rng(p["seed"])
    beat = 60 / p["bpm"]
    bar = beat * 4
    length = BARS * bar
    keys, lead, low, drums = (np.zeros((int((length + 5) * SR), 2)) for _ in range(4))
    swing = 0.13 * beat
    hum = lambda s=0.006: rng.normal(0, s)
    motif = p.get("motif", [(0.0, 0), (1.5, 2), (2.0, 1), (3.0, -1)])
    sc = p["scale"]
    at_note = 4
    for b in range(BARS):
        t0 = b * bar
        root, ch = p["chords"][b % 8]
        part = b // 8  # 0 intro and theme, 1 fuller, 2 theme and wind down
        # chords: a long one, then a soft answer
        for k, n in enumerate(ch):
            pan = (k - 1.5) * 0.22
            add(keys, rhodes(n, beat * 2.2, 0.6 + rng.uniform(-.06, .06)), t0 + k * 0.014 + hum(), pan, .30)
            if b % 2 or part == 1:
                add(keys, rhodes(n, beat * 0.8, 0.38), t0 + beat * 2.5 + swing + k * 0.01 + hum(), pan, .26)
        if b >= 2:
            add(low, bass(root, beat * 1.4, .9), t0 + hum(.003), 0, .34)
            add(low, bass(root, beat * .45, .6), t0 + beat * 1.5 + swing, 0, .29)
            nxt = p["chords"][(b + 1) % 8][0]
            add(low, bass(root + (7 if root < 43 else -5), beat * .9, .75), t0 + beat * 2.5 + swing, 0, .31)
            if b % 4 == 3:
                add(low, bass(nxt + (1 if nxt < root else -1), beat * .4, .6), t0 + beat * 3.5 + swing, 0, .28)
        if 4 <= b < BARS - 1:
            add(drums, kick(), t0 + hum(.002), 0, .62)
            add(drums, kick(), t0 + beat * (2.5 if b % 2 else 2) + (swing if b % 2 else 0), 0, .50)
            if part == 1 and b % 2:
                add(drums, kick(), t0 + beat * 1.5 + swing, 0, .28)
            for q in (1, 3):
                s = snare(rng) if p["brush"] == "snare" else rim(rng)
                add(drums, s, t0 + beat * q + 0.012 + hum(.003), .08, .27)
            for q in range(8):
                v = (.10 if q % 2 else .15) * rng.uniform(.7, 1.1)
                add(drums, hat(rng, q == 7 and b % 4 == 3), t0 + beat * q / 2 + (swing if q % 2 else 0) + hum(.002), .3, v)
        # a wandering pentatonic melody that keeps returning to its motif
        if b >= 4 and b % 4 != 3 and rng.random() < (.95 if part == 1 else .75):
            if b % 4 == 0:
                at_note = int(rng.integers(2, 6))
            for pos, step in motif:
                if rng.random() < .18:
                    continue
                i = int(np.clip(at_note + step + rng.integers(-1, 2) * (rng.random() < .35), 0, 7))
                off = swing if pos % 1 else 0
                add(lead, pluck(sc[i], beat * .9, rng.uniform(.5, .75), rng), t0 + pos * beat + off + hum(.01), -.25, .17)
            at_note = int(np.clip(at_note + rng.integers(-1, 2), 1, 6))
    # tremolo on the piano, echo on the lead
    t = np.arange(len(keys)) / SR
    trem = 0.12 * np.sin(2 * np.pi * 4.2 * t)
    keys *= np.stack([1 + trem, 1 - trem], 1)
    d = int(beat * .75 * SR)
    for g in (.32, .13):
        e = np.zeros_like(lead)
        e[d:] = lead[:-d, ::-1] * g
        lead = lead + e
    # the beat gently ducks the piano
    duck = np.ones(len(keys))
    for b in range(4, BARS - 1):
        i = int(b * bar * SR)
        n = int(.35 * SR)
        duck[i:i + n] = np.minimum(duck[i:i + n], .72 + .28 * np.linspace(0, 1, n))
    mix = reverb(keys * duck[:, None], 1.8, .22, rng) + reverb(lead, 2.2, .30, rng) + filt(low, 900) + reverb(drums, .5, .10, rng)
    # old tape: slow pitch drift, soft top end, crackle and hiss
    drift = .0011 * np.sin(2 * np.pi * .45 * t) + .00025 * np.sin(2 * np.pi * 5.3 * t)
    pos = np.clip(np.arange(len(mix)) + drift * SR, 0, len(mix) - 1)
    mix = np.stack([np.interp(pos, np.arange(len(mix)), mix[:, c]) for c in (0, 1)], 1)
    mix = filt(filt(mix, 6800), 35, "high")
    n = len(mix)
    pops = np.zeros(n)
    k = rng.integers(0, n, int(n / SR * 7))
    pops[k] = rng.uniform(-1, 1, len(k)) * rng.random(len(k)) ** 3
    noise = filt(pops, [900, 5000], "band") * .5 + filt(rng.standard_normal(n), [400, 4500], "band") * .0035
    mix += noise[:, None]
    mix = np.tanh(mix * 1.25)
    fade = np.ones(n)
    fade[:int(.4 * SR)] = np.linspace(0, 1, int(.4 * SR))
    fade[-int(3.5 * SR):] = np.linspace(1, 0, int(3.5 * SR)) ** 1.5
    mix *= fade[:, None]
    mix *= .80 / np.abs(mix).max()
    save_mp3(name, mix)
    return report(name, mix)


# ---------------------------------------------------------------- effects

def fx():
    rng = np.random.default_rng(1)
    noise = lambda d: rng.standard_normal(int(d * SR))
    out = {}

    def tone(f, d, k, partials=((1, 1),)):
        t = tt(d)
        return sum(a * np.sin(2 * np.pi * f * p * t) * np.exp(-t * k * (1 + .4 * (p - 1))) for p, a in partials) * np.minimum(t / .002, 1)

    def mix(d, parts, wet=0, size=1.0):
        b = np.zeros((int(d * SR), 2))
        for x, at, g, *pan in parts:
            add(b, x, at, pan[0] if pan else 0, g)
        return reverb(b, size, wet, rng) if wet else b

    def flick(d=.05, f=3200, k=90):
        t = tt(d)
        return filt(noise(d), [f * .5, min(f * 1.9, 15000)], "band") * np.exp(-t * k) * np.minimum(t / .001, 1)

    def thud(f=95, d=.16, k=30):
        t = tt(d)
        return np.sin(2 * np.pi * np.cumsum(f * (1 + .6 * np.exp(-t * 50))) / SR) * np.exp(-t * k)

    def whoosh(d, f0, f1):
        n = noise(d)
        t = np.linspace(0, 1, len(n))
        out_ = np.zeros(len(n))
        bands = np.geomspace(min(f0, f1), max(f0, f1), 9)
        centre = np.geomspace(f0, f1, len(n))
        for f in bands:
            w = np.exp(-(np.log2(centre / f) ** 2) * 3)
            out_ += filt(n, [f * .75, f * 1.3], "band") * w
        return out_ * np.sin(np.pi * t) ** 1.5

    wood = ((1, 1), (2.76, .35), (5.4, .12))
    bell = ((1, 1), (2, .5), (3.01, .25), (4.2, .12))
    out["tick"] = mix(.09, [(tone(1450, .07, 85, wood), 0, .30), (flick(.03, 4000, 160), 0, .25)])
    out["untick"] = mix(.09, [(tone(980, .07, 85, wood), 0, .26), (flick(.03, 3000, 160), 0, .2)])
    out["button"] = mix(.14, [(tone(620, .12, 45, wood), 0, .34), (flick(.03, 2500, 150), 0, .18)])
    out["snap"] = mix(.3, [(flick(.10, 1900, 60), 0, .8), (flick(.03, 5200, 170), .004, .7), (thud(120, .14, 38), .004, .55)], .10, .35)
    out["pass"] = mix(.34, [(thud(150, .12, 40), 0, .5), (thud(130, .12, 40), .12, .42), (flick(.05, 900, 90), 0, .2)], .08, .3)
    riff = [(flick(.045, 2300 + 900 * rng.random(), 95), .026 * i + .004 * rng.random(), .25 + .25 * np.sin(np.pi * i / 20), .5 * np.sin(i)) for i in range(20)]
    out["riffle"] = mix(.75, riff + [(thud(110, .12, 40), .54, .35)], .08, .3)
    out["deal"] = mix(.12, [(flick(.07, 2600, 75), 0, .5), (thud(140, .08, 60), .01, .2)])
    out["turn"] = mix(.8, [(tone(659.3, .6, 7, bell), 0, .24), (tone(987.8, .6, 6, bell), .10, .24)], .25, .8)
    out["warn"] = mix(.16, [(tone(1175, .13, 28, wood), 0, .3)])
    out["join"] = mix(.9, [(tone(523.3, .5, 8, bell), 0, .22), (tone(784, .6, 6, bell), .09, .24)], .22, .8)
    out["knock"] = mix(.7, [(tone(210, .14, 32, wood), a, g) for a, g in ((0, .8), (.13, .7), (.30, .85))] + [(thud(90, .14, 34), a, .6) for a in (0, .13, .30)], .15, .5)
    out["pop"] = mix(.16, [(np.sin(2 * np.pi * np.cumsum(420 + 700 * tt(.09) / .09) / SR) * np.exp(-tt(.09) * 30), 0, .4)])
    win = [(tone(hz(n), 1.1, 3.6, bell), .11 * i, .22, (i - 2) * .2) for i, n in enumerate((60, 64, 67, 71, 74, 79))]
    out["win"] = mix(2.4, win + [(tone(hz(n), 1.6, 2.4, bell), .72, .13) for n in (60, 64, 67, 74)], .35, 1.6)
    out["finish"] = mix(1.5, [(tone(hz(n), .9, 5, bell), .09 * i, .22) for i, n in enumerate((67, 71, 74))], .28, 1.1)
    out["lose"] = mix(1.8, [(tone(hz(n), .9, 4, ((1, 1), (2, .3))), .17 * i, .26) for i, n in enumerate((67, 64, 60, 57))], .3, 1.3)

    def boom(d, f, k):
        t = tt(d)
        x = np.sin(2 * np.pi * np.cumsum(f + f * 2.2 * np.exp(-t * 22)) / SR) * np.exp(-t * k)
        return np.tanh(x * 2.2) * .8

    def crash(d, k):
        t = tt(d)
        return filt(filt(noise(d), 1800, "high"), 9500) * np.exp(-t * k)

    def crackle(d, n):
        parts = [(flick(.03, rng.uniform(1500, 6000), 140), rng.random() ** 1.8 * d, rng.uniform(.1, .5), rng.uniform(-.8, .8)) for _ in range(n)]
        return mix(d + .1, parts)

    out["shock1"] = mix(1.1, [(whoosh(.22, 400, 3500), 0, .5), (boom(.8, 58, 6), .16, .8), (crash(.5, 9), .16, .28)], .18, .9)
    out["shock2"] = mix(1.6, [(whoosh(.28, 300, 4200), 0, .7), (boom(1.2, 50, 4), .2, 1), (crash(.9, 6), .2, .4), (crackle(.6, 22), .24, .5)], .24, 1.3)
    chord = lambda ns, at, g: [(tone(hz(n), 1.8, 2, bell), at + .012 * i, g, (i - 1.5) * .25) for i, n in enumerate(ns)]
    out["bomb"] = mix(3.0, [(whoosh(.42, 180, 5200), 0, .9), (boom(2.4, 40, 1.9), .36, 1.25), (boom(.5, 95, 9), .36, .6), (crash(1.9, 3), .36, .6), (crackle(1.3, 60), .42, .7)] + chord((48, 55, 60, 63), .40, .10), .34, 2.2)
    out["royal"] = mix(3.8, [(whoosh(.5, 180, 7000), 0, .9), (boom(2.6, 38, 1.7), .44, 1.2), (crash(2.3, 2.3), .44, .6), (crackle(1.6, 70), .5, .6)]
                       + [(tone(hz(n), 1.2, 3, bell), .52 + .075 * i, .17, (i - 4) * .18) for i, n in enumerate((60, 64, 67, 72, 76, 79, 84, 88))]
                       + chord((48, 60, 67, 76), 1.15, .16), .4, 2.6)
    glass = lambda n, lo, hi, d: [(tone(rng.uniform(lo, hi), .5, rng.uniform(9, 22), ((1, 1), (1.59, .6), (2.7, .3))), rng.random() ** 2 * d, rng.uniform(.03, .11), rng.uniform(-.9, .9)) for _ in range(n)]
    out["freeze"] = mix(1.5, [(crackle(.7, 40), 0, .8), (whoosh(.8, 6000, 900), 0, .25)] + glass(26, 2300, 5200, .8), .3, 1.2)
    out["shatter"] = mix(1.7, [(crash(.45, 11), 0, .7), (thud(180, .1, 40), 0, .4)] + glass(46, 1900, 7000, .7) + [(tone(hz(n), 1, 4, bell), .22 + .07 * i, .13) for i, n in enumerate((72, 76, 79, 84))], .3, 1.2)
    out["ice"] = mix(.6, [(crackle(.2, 14), 0, .7)] + glass(9, 2600, 5000, .2), .2, .6)

    peak = dict(tick=.35, untick=.3, button=.4, snap=.75, **{"pass": .5}, riffle=.5, deal=.4, turn=.5, warn=.4, join=.45,
                knock=.8, pop=.35, win=.7, finish=.55, lose=.5, shock1=.8, shock2=.88, bomb=.97, royal=.97, freeze=.6, shatter=.75, ice=.5)
    rows = []
    for k, x in out.items():
        x = np.tanh(x * 1.1) if k in ("bomb", "royal", "shock2") else x
        x = x * peak[k] / np.abs(x).max()
        n = min(len(x), int(.02 * SR))
        x[-n:] *= np.linspace(1, 0, n)[:, None]
        save_wav(k, x)
        rows.append(report(k, x))
    return "\n".join(rows)


# ---------------------------------------------------------------- output

def save_wav(name, x):
    # Mono at 32 kHz keeps effects tiny while they still start without delay.
    m = x.mean(1)
    n = int(len(m) * 32000 / SR)
    m = np.interp(np.arange(n) * SR / 32000, np.arange(len(m)), filt(m, 15000, order=4))
    with wave.open(str(OUT / f"{name}.wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(32000)
        w.writeframes((np.clip(m, -1, 1) * 32767).astype("<i2").tobytes())


def save_mp3(name, x):
    raw = (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "s16le", "-ar", str(SR), "-ac", "2",
                    "-i", "-", "-b:a", "112k", "-map_metadata", "-1", str(OUT / f"{name}.mp3")], input=raw, check=True)


def report(name, x):
    rms = np.sqrt((x ** 2).mean())
    spec = np.abs(np.fft.rfft(x.mean(1))) ** 2
    f = np.fft.rfftfreq(len(x), 1 / SR)
    centre = (spec * f).sum() / spec.sum()
    return f"{name:9s} {len(x) / SR:6.2f}s  peak {np.abs(x).max():.2f}  rms {rms:.3f}  centre {centre:5.0f} Hz"


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor() as ex:
        only = sys.argv[1:]
        jobs = [ex.submit(song, n) for n in only or TRACKS] + ([] if only else [ex.submit(fx)])
        for j in jobs:
            print(j.result())
    sys.exit(0)
