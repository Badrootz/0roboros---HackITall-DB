"""Scorer for the rune challenge (written by P2, see frontend/src/games/rune/).

The player traces a seeded single-stroke rune in the air with the index fingertip. The server
re-creates the same rune from the seed and looks at HOW it was traced, not how well:
- two-thirds power law: people slow down in curves without knowing it, speed ∝ curvature^β with
  β ≈ -1/3 (Lacquaniti, Terzuolo & Viviani 1983). Constant speed → β ≈ 0.
- speed variation along the stroke (a person speeds up on the straight parts).
- drift: a hand slides off the line and comes back smoothly (the deviation continues from
  frame to frame); shake a bot adds is random each frame. A bot that knows the power law is
  caught here.
- environment flags (camera mode): webdriver / software GPU / virtual camera.
Thresholds come from a handful of real games (β -0.2…-0.36, drift 0.55…0.93) — tune on more.
A bot that imitates both the law and a smooth drift passes: that is the honest limit.

Keep the rune geometry in sync with frontend/src/games/rune/world.ts.
"""

import math

import numpy as np

from .env import env_check
from ..models import Challenge, TelemetryEvent
from .tilt_ball import mulberry32, ramp

N = 400
TOL = 0.16


def _loops(u):
    t = 2 * math.pi * 2.5 * u + 0.6
    return t - 1.9 * np.sin(t), -1.9 * np.cos(t)


def _trefoil(u):
    t = math.pi * u
    r = np.cos(3 * t)
    return r * np.cos(t), r * np.sin(t)


def _spiral(u):
    t = 3.2 * math.pi * u
    r = 0.12 + 0.88 * u
    return r * np.cos(t), r * np.sin(t)


def _wave(u):
    return -1 + 2 * u, 0.5 * np.sin(3 * math.pi * u)


def _heart(u):
    t = 2 * math.pi * u
    x = 16 * np.sin(t) ** 3
    y = -(13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t))
    return x, y


SHAPES = {"loops": _loops, "trefoil": _trefoil, "spiral": _spiral, "wave": _wave, "heart": _heart}
SHAPE_NAMES = list(SHAPES)  # same order as world.ts — the seed picks by index


def make_rune(seed: int) -> tuple[str, np.ndarray]:
    """The rune as N points (N×2), evenly spaced along its length, in -0.85..0.85."""
    r = mulberry32(seed)
    name = SHAPE_NAMES[math.floor(r() * len(SHAPE_NAMES))]
    rot = (r() - 0.5) * 0.7
    mirror = -1 if r() < 0.5 else 1
    reverse = r() < 0.5
    x, y = SHAPES[name](np.arange(3000) / 2999)
    P = np.stack([x, y], axis=1).astype(float)
    if reverse:
        P = P[::-1]
    P[:, 0] *= mirror
    c, s = math.cos(rot), math.sin(rot)
    P = np.stack([P[:, 0] * c - P[:, 1] * s, P[:, 0] * s + P[:, 1] * c], axis=1)
    lo, hi = P.min(axis=0), P.max(axis=0)
    P = (P - (lo + hi) / 2) * (1.7 / max(hi - lo))
    # resample evenly by length
    rc = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(P, axis=0).T))])
    s_even = np.linspace(0, rc[-1], N)
    return name, np.stack([np.interp(s_even, rc, P[:, 0]), np.interp(s_even, rc, P[:, 1])], axis=1)


def coverage(P: np.ndarray, pts: np.ndarray) -> float:
    """Same as advance() in world.ts: how far along the rune the player really traced."""
    prog = 0
    for p in pts:
        d = np.hypot(*(P[prog : prog + 40] - p).T)
        on = np.where(d < TOL)[0]
        if len(on):
            prog = max(prog, prog + int(on[-1]))
    return prog / (N - 1)


def power_law(t: np.ndarray, xy: np.ndarray) -> tuple[float | None, float | None, float | None]:
    """(β, R², speed CV) from the traced points. Smoothing adapts to the camera's frame rate."""
    fps = len(t) / max(1e-3, (t[-1] - t[0]) / 1000)
    k = np.array([1, 4, 6, 4, 1] if fps >= 22 else [1, 2, 1], float)
    w = np.convolve(np.ones(len(t)), k, mode="same")  # renormalise at the ends
    sm = np.stack([np.convolve(xy[:, i], k, mode="same") / w for i in (0, 1)], axis=1)
    ts = t / 1000

    def deriv(a):
        out = np.empty_like(a)
        for i in range(len(a)):
            lo, hi = max(0, i - 1), min(len(a) - 1, i + 1)
            out[i] = (a[hi] - a[lo]) / ((ts[hi] - ts[lo]) or 1e-3)
        return out

    v1 = np.stack([deriv(sm[:, 0]), deriv(sm[:, 1])], axis=1)
    a1 = np.stack([deriv(v1[:, 0]), deriv(v1[:, 1])], axis=1)
    sp = np.hypot(v1[:, 0], v1[:, 1])
    inner = slice(2, len(t) - 2)
    cv = float(np.std(sp[inner]) / (np.mean(sp[inner]) or 1))
    kap = np.abs(v1[:, 0] * a1[:, 1] - v1[:, 1] * a1[:, 0]) / np.maximum(sp**3, 1e-9)
    idx = np.arange(len(t))
    keep = (idx >= max(2, len(t) * 0.05)) & (idx <= min(len(t) - 3, len(t) * 0.95))
    keep &= (sp > 0.05) & (kap > 0.3) & (kap < 60)
    if keep.sum() < 10:
        return None, None, cv
    lx, ly = np.log10(kap[keep]), np.log10(sp[keep])
    beta, _ = np.polyfit(lx, ly, 1)
    r2 = float(np.corrcoef(lx, ly)[0, 1] ** 2)
    return float(beta), r2, cv


def drift(P: np.ndarray, xy: np.ndarray) -> float | None:
    """Lag-1 autocorrelation of the signed distance across the line."""
    sub = P[::2]
    dev = []
    for p in xy:
        i = int(np.argmin(np.hypot(*(sub - p).T))) * 2
        a, b = P[max(0, i - 2)], P[min(N - 1, i + 2)]
        tx, ty = b - a
        tl = math.hypot(tx, ty) or 1
        dev.append((tx * (p[1] - P[i][1]) - ty * (p[0] - P[i][0])) / tl)
    d = np.array(dev) - np.mean(dev)
    if np.sum(d**2) < 1e-12:
        return None
    return float(np.sum(d[1:] * d[:-1]) / np.sum(d**2))


def score_rune(challenge: Challenge, telemetry: list[TelemetryEvent]) -> dict[str, float]:
    _, P = make_rune(challenge.seed)
    frames = [e for e in telemetry if e.type == "frame" and "x" in e.data and "y" in e.data]
    if len(frames) < 15:
        return {"human_score": 0.5, "frames": float(len(frames))}  # didn't really draw — can't tell
    t = np.array([e.t for e in frames], float)
    xy = np.array([[float(e.data["x"]), float(e.data["y"])] for e in frames])
    covered = coverage(P, xy)
    signals = {"traced": covered}
    if covered < 0.5:
        return {"human_score": 0.5, **signals}

    beta, r2, cv = power_law(t, xy)
    dr = drift(P, xy)
    parts = {  # each 0..1, 1 = human-like
        "law": (
            0.3,
            # 0.08-0.13 (was 0.08-0.18): real phone rounds β -0.139…-0.279 (data/splits.json)
            0.0 if beta is None else ramp(-beta, 0.08, 0.13) * (1.0 if beta > -0.7 else 0.3),
        ),
        "fit": (0.2, 0.0 if r2 is None else ramp(r2, 0.05, 0.15)),
        "speed": (0.2, 0.0 if cv is None else ramp(cv, 0.12, 0.25)),
        "drift": (0.3, 0.5 if dr is None else ramp(dr, 0.25, 0.5)),
    }
    average = sum(w * v for w, v in parts.values())
    # hard evidence vetoes (see tilt_ball.py): faking one signal must not hide another
    veto = min(0.3 + 0.7 * parts[k][1] for k in ("law", "drift"))
    human_score = average * veto

    # environment red flags (webdriver, software GPU, virtual camera, emulator-still motion) — cheap
    # to spoof, but they catch lazy attackers. Any flag → heavy penalty. See env.py.
    env_flags, env_signals = env_check(telemetry)
    if env_flags:
        human_score *= 0.3
    return {
        "human_score": human_score,
        **({"curve_slowdown": beta} if beta is not None else {}),
        **({"law_fit": r2} if r2 is not None else {}),
        **({"speed_cv": cv} if cv is not None else {}),
        **({"smoothness": dr} if dr is not None else {}),
        **env_signals,
        **signals,
    }
