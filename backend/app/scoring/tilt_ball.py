"""Scorer for the tilt-ball challenge.

The server knows when each gust hit (same seed → same schedule as the browser) and measures how
the player *responded*:
- reaction delay & variability: humans react ~150-500 ms late and unevenly; bots instantly or
  with a suspiciously constant delay
- smoothness: human movement flows frame to frame; bot jitter is white noise
- corrections: after a gust humans overshoot and correct in small steps
- exploration ("first sight"): humans poke around before the first gust to learn the controls
- environment flags (camera mode): webdriver / software GPU / virtual camera
Thresholds are first guesses — tune on real recordings.

Keep the schedule in sync with frontend/src/games/tilt-ball/world.ts.
"""

import math

import numpy as np

from ..models import Challenge, TelemetryEvent

GUST_COUNT = 7  # was 5 (recordings before 2026-12-06 have 5 — see gust_count_for_recording)
TARGET_R = 0.22
REACT_THRESHOLD = 0.10  # how much "push back" against the gust counts as a reaction (was 0.15)
REACT_WINDOW_MS = 1200

M32 = 0xFFFFFFFF


def mulberry32(seed: int):
    """Port of the JS PRNG in world.ts — must produce identical numbers."""
    a = seed & M32

    def rnd() -> float:
        nonlocal a
        a = (a + 0x6D2B79F5) & M32
        t = ((a ^ (a >> 15)) * (a | 1)) & M32
        t = ((t + (((t ^ (t >> 7)) * (t | 61)) & M32)) & M32) ^ t
        return ((t ^ (t >> 14)) & M32) / 4294967296

    return rnd


def gust_schedule(seed: int, count: int = GUST_COUNT) -> tuple[list[dict], int]:
    r = mulberry32(seed)
    gusts, t = [], 2000
    for _ in range(count):
        t += 1800 + math.floor(r() * 1200)
        angle = r() * math.pi * 2
        dur = 400 + math.floor(r() * 300)
        gusts.append({"t": t, "angle": angle, "dur": dur})
    last = gusts[-1]
    return gusts, last["t"] + last["dur"] + 1500


def gust_count_for_recording(seed: int, telemetry: list[TelemetryEvent]) -> int:
    """Offline tools only (tests, rescore): old recordings were played with 5 gusts. Pick the
    count whose game length matches the recording. The live server always uses GUST_COUNT."""
    last = max((e.t for e in telemetry if e.type == "frame"), default=0)
    return min((5, GUST_COUNT), key=lambda n: abs(gust_schedule(seed, n)[1] - last))


def ramp(x: float, lo: float, hi: float) -> float:
    """0 below lo, 1 above hi, linear in between."""
    return float(np.clip((x - lo) / (hi - lo), 0, 1))


def reaction_times(t, ux, uy, gusts) -> list[float]:
    out = []
    for g in gusts:
        dx, dy = math.cos(g["angle"]), math.sin(g["angle"])
        push_back = -(ux * dx + uy * dy)  # > 0 when the player tilts against the gust
        smooth = np.convolve(push_back, np.ones(3) / 3, mode="same")
        before = (t >= g["t"] - 250) & (t < g["t"])
        if before.sum() < 3:
            continue
        baseline = smooth[before].mean()
        after = np.where((t >= g["t"]) & (t <= g["t"] + REACT_WINDOW_MS))[0]
        hits = after[smooth[after] - baseline > REACT_THRESHOLD]
        if len(hits):
            out.append(float(t[hits[0]] - g["t"]))
    return out


def smooth(x, w: int):
    return np.convolve(x, np.ones(w) / w, mode="same")


def count_reversals(x, hyst: float) -> int:
    """How many times the signal changes direction by more than `hyst` (= corrections)."""
    n, direction, ext = 0, 0, x[0]
    for v in x[1:]:
        if direction == 0:
            if abs(v - ext) > hyst:
                direction, ext = (1 if v > ext else -1), v
        elif direction == 1:
            if v > ext:
                ext = v
            elif ext - v > hyst:
                n, direction, ext = n + 1, -1, v
        else:
            if v < ext:
                ext = v
            elif v - ext > hyst:
                n, direction, ext = n + 1, 1, v
    return n


def exploration(t, ux, uy, gusts) -> float:
    """First sight: how far a player swings the controls before the first gust.
    Humans poke around to learn the game; a bot sits still or only jitters."""
    early = t < min(gusts[0]["t"] - 200, 3500)
    if early.sum() < 10:
        return 0.0
    return float(np.max(np.hypot(smooth(ux, 9), smooth(uy, 9))[early]))


def settle_corrections(t, ux, uy, gusts) -> float:
    """After a gust stops: humans overshoot and fix it in several small corrections,
    a controller glides back. Average corrections per gust (both axes)."""
    counts = []
    for g in gusts:
        end = g["t"] + g["dur"]
        win = (t >= end) & (t <= end + REACT_WINDOW_MS)
        if win.sum() < 10:
            continue
        counts.append(
            count_reversals(smooth(ux, 9)[win], 0.06) + count_reversals(smooth(uy, 9)[win], 0.06)
        )
    return float(np.mean(counts)) if counts else 0.0


def motion_smoothness(t, ux, uy) -> float | None:
    """Is the moment-to-moment movement hand-like (each step continues the last one)
    or white noise (random frame to frame, like added jitter)? Lag-1 autocorrelation of
    the velocity, on 50 ms bins so browser sample-and-hold artefacts average out."""
    bins = (t // 50).astype(int)
    acs = []
    for u in (ux, uy):
        b = np.bincount(bins, weights=u) / np.maximum(np.bincount(bins), 1)
        b = b[np.bincount(bins) > 0]
        d = np.diff(b)
        if len(d) < 20 or np.std(d) < 1e-4:
            continue
        acs.append(float(np.corrcoef(d[:-1], d[1:])[0, 1]))
    return float(np.mean(acs)) if acs else None


def score_tilt_ball(
    challenge: Challenge, telemetry: list[TelemetryEvent], gust_count: int = GUST_COUNT
) -> dict[str, float]:
    gusts, _ = gust_schedule(challenge.seed, gust_count)
    frames = [e for e in telemetry if e.type == "frame"]
    if len(frames) < 100:
        return {"human_score": 0.0, "frames": float(len(frames))}

    t = np.array([e.t for e in frames], dtype=float)
    bx, by, ux, uy = (
        np.array([float(e.data.get(k, 0)) for e in frames]) for k in ("bx", "by", "ux", "uy")
    )

    reactions = reaction_times(t, ux, uy, gusts)
    on_target = float(np.mean(np.hypot(bx, by) < TARGET_R))
    signals = {"gusts_noticed": float(len(reactions)), "on_target": on_target}

    if len(reactions) < 3:  # didn't really play — can't tell
        return {"human_score": 0.5, **signals}

    mean_rt = float(np.mean(reactions))
    cv = float(np.std(reactions) / mean_rt)
    explore = exploration(t, ux, uy, gusts)
    corrections = settle_corrections(t, ux, uy, gusts)
    smoothness = motion_smoothness(t, ux, uy)

    parts = {  # each 0..1, 1 = human-like
        "speed": (0.25, ramp(mean_rt, 100, 170)),  # faster than ~120 ms is not a person
        "variability": (0.25, ramp(cv, 0.10, 0.22)),  # humans are inconsistent
        "smoothness": (0.2, 0.5 if smoothness is None else ramp(smoothness, 0.15, 0.45)),
        "imperfect": (0.1, 1.0 if on_target < 0.97 else 0.3),  # flawless play is suspicious
        # bonuses: missing them is not proof of a bot (calm humans exist), so floor at 0.5
        "corrections": (0.1, 0.5 + 0.5 * ramp(corrections, 1.0, 2.5)),
        "exploration": (0.1, 0.5 + 0.5 * ramp(explore, 0.08, 0.25)),
    }
    average = sum(w * v for w, v in parts.values())
    # Hard evidence vetoes: inhuman speed or white-noise jitter drags the score down no matter
    # how human the rest looks (an average alone lets one faked signal hide another).
    veto = min(0.3 + 0.7 * parts["speed"][1], 0.3 + 0.7 * parts["smoothness"][1])
    human_score = average * veto

    # Environment red flags (webdriver, software GPU, virtual camera) — cheap to spoof, but
    # they catch lazy attackers. Any flag → heavy penalty.
    env = next((e.data for e in telemetry if e.type == "env"), {})
    env_flags = sum(1 for v in env.values() if v is True)
    if env_flags:
        human_score *= 0.3
    return {
        "human_score": human_score,
        "reaction_ms": mean_rt,
        "reaction_cv": cv,
        "exploration": explore,
        "corrections": corrections,
        **({"smoothness": smoothness} if smoothness is not None else {}),
        **({"env_flags": float(env_flags)} if env_flags else {}),
        **signals,
    }
