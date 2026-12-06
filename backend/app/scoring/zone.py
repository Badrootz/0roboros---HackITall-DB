"""Scorer for "Find the zone" (frontend/src/games/noise/). The player keeps a ball (palm cursor on a
spring) inside a patch of noise that wanders along a path made from the seed.

The zone centre is never sent: the server rebuilds it from the seed (same PRNG + formulas as
games/noise/world.ts) and re-simulates the ball from the cursor (the client's `bx, by` are only
compared — like tilt-ball, fix 5). What we score is how the hand follows, not whether it stays inside:
- lag: how far the cursor trails the zone (cross-correlation of velocities). A bot that reads the
  path trails by 0; real phone players 50-667 ms (noisy — this only catches the zero-lag bot).
- lag variability: per 3 s window. People speed up, fall behind, catch up; a scripted delay is constant.
- smoothness: hand-like (each step continues the last) vs white-noise jitter (tilt_ball helper).
- env flags (env.py).
"""

import math

import numpy as np

from ..models import Challenge, TelemetryEvent
from .env import env_check
from .tilt_ball import motion_smoothness, mulberry32, ramp

PLAY_MS = 12000
ZONE_R = 0.28
BALL_R = 0.055
INSIDE_R = ZONE_R - BALL_R / 2
PATH_A = 1 - ZONE_R - 0.02
PATH_SPEED = 1
TICK_MS = 1000 / 60
SPRING, DAMP = 60, 15.5
MAX_LAG_MS = 750
# match on 250 ms velocities. Real phone rounds 0.59-0.81 (sims were 0.82+), real rounds replayed on
# another seed <= 0.63 (99 % <= 0.60): 1 replay in 380 passes. Tuned on data/splits.json (was 0.7).
FOLLOW_MIN = 0.57
WINDOW_MS, WINDOW_STEP_MS = 3000, 1500


def zone_path(seed: int) -> tuple[tuple[float, float], list[float]]:
    """(noise direction, path parameters) — = zonePath() in world.ts, same draw order."""
    r = mulberry32(seed)
    a = r() * math.pi * 2

    def f() -> float:
        return (0.35 + r() * 0.6) * PATH_SPEED

    def ph() -> float:
        return r() * math.pi * 2

    p = [f(), f() * 1.7, f(), f() * 1.7, ph(), ph(), ph(), ph()]
    return (math.cos(a), math.sin(a)), p


def zone_at(p: list[float], t_ms):
    """Zone centre for every time in t_ms (= zoneAt() in world.ts)."""
    t = np.asarray(t_ms, dtype=float) / 1000
    x = PATH_A * (0.6 * np.sin(p[0] * t + p[4]) + 0.4 * np.sin(p[1] * t + p[5]))
    y = PATH_A * (0.6 * np.sin(p[2] * t + p[6]) + 0.4 * np.sin(p[3] * t + p[7]))
    d = np.hypot(x, y)
    k = np.where(d > PATH_A, PATH_A / np.maximum(d, 1e-9), 1.0)
    return x * k, y * k


def resim_ball(ux, uy, x0: float, y0: float):
    """The ball the server computes from the cursor, one fixed tick per frame (= stepBall())."""
    dt = TICK_MS / 1000
    x, y, vx, vy = x0, y0, 0.0, 0.0
    bx, by = np.zeros(len(ux)), np.zeros(len(ux))
    for i in range(len(ux)):
        vx += (SPRING * (ux[i] - x) - DAMP * vx) * dt
        vy += (SPRING * (uy[i] - y) - DAMP * vy) * dt
        x += vx * dt
        y += vy * dt
        r, mx = math.hypot(x, y), 1 - BALL_R
        if r > mx:
            x, y = x * mx / r, y * mx / r
        bx[i], by[i] = x, y
    return bx, by


def lag_ms(zx, zy, ux, uy) -> float | None:
    r = follow(zx, zy, ux, uy)
    return None if r is None else r[0]


def follow(zx, zy, ux, uy, span: int = 3) -> tuple[float, float] | None:
    """(lag ms, match) — how far the cursor trails the zone: the shift (0..750 ms) that best lines up
    their velocities (`span`-tick differences, on the uniform tick grid), and how well they line up
    then (correlation, 1 = same motion). None if the zone or the cursor stood still."""
    k = span
    vz = np.stack([zx[k:] - zx[:-k], zy[k:] - zy[:-k]])
    vu = np.stack([ux[k:] - ux[:-k], uy[k:] - uy[:-k]])
    n = vz.shape[1]
    max_l = int(MAX_LAG_MS / TICK_MS)
    if n < max_l + 30 or np.std(vz) < 1e-4 or np.std(vu) < 1e-4:  # zone or cursor stood still
        return None
    best, best_c = 0, -np.inf
    for lag in range(max_l + 1):
        a, b = vz[:, : n - lag], vu[:, lag:]
        c = float(np.sum(a * b) / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-12))
        if c > best_c:
            best, best_c = lag, c
    return best * TICK_MS, best_c


def score_zone(challenge: Challenge, telemetry: list[TelemetryEvent]) -> dict[str, float]:
    frames = [e for e in telemetry if e.type == "frame"]
    if len(frames) < 100:  # didn't really play — can't tell
        return {"human_score": 0.5, "frames": float(len(frames))}

    _, p = zone_path(challenge.seed)
    t = np.array([e.t for e in frames], dtype=float)
    ux, uy, bx, by = (
        np.array([float(e.data.get(k, 0)) for e in frames]) for k in ("ux", "uy", "bx", "by")
    )
    # never trust the client's ball: replay it from the cursor (start where the client says it was)
    sx, sy = resim_ball(ux, uy, bx[0], by[0])
    zx, zy = zone_at(p, t)
    in_zone = float(np.mean(np.hypot(sx - zx, sy - zy) < INSIDE_R))
    signals: dict[str, float] = {
        "in_zone": in_zone,
        "ball_drift": float(np.median(np.hypot(sx - bx, sy - by))),  # honest clients ~0.001
    }

    # uniform tick grid (frames are one per tick; this also absorbs dropped / duplicated frames)
    g = np.arange(t[0], t[-1], TICK_MS)
    gu, gv = np.interp(g, t, ux), np.interp(g, t, uy)
    gzx, gzy = zone_at(p, g)
    lag = lag_ms(gzx, gzy, gu, gv)
    if lag is None or in_zone < 0.15:  # not following the zone at all — can't tell
        return {"human_score": 0.5, **signals}
    # Is it *this* zone the cursor follows? Velocities over 250 ms (tremor and jitter average out):
    # a person tracks the shape of the path closely; a game played on another seed (replay) only
    # matches by chance, often with the best shift stuck at the search limit.
    match = follow(gzx, gzy, gu, gv, span=15)
    signals["follow"] = match[1] if match else 0.0
    not_this_zone = signals["follow"] < FOLLOW_MIN or lag >= MAX_LAG_MS - TICK_MS

    per_window = []
    win, step = int(WINDOW_MS / TICK_MS), int(WINDOW_STEP_MS / TICK_MS)
    for s in range(0, len(g) - win + 1, step):
        w = slice(s, s + win)
        lw = lag_ms(gzx[w], gzy[w], gu[w], gv[w])
        if lw is not None:
            per_window.append(lw)
    lag_cv = (
        float(np.std(per_window) / max(np.mean(per_window), 50.0)) if len(per_window) >= 3 else None
    )
    smoothness = motion_smoothness(t, ux, uy)

    parts = {  # each 0..1, 1 = human-like
        # 0 = reads the path. Real phone rounds trail by 50-667 ms (was 60-130 from sims: 4 real
        # rounds at 50-67 ms were called bots); 20-45 still gives the zero-lag bot 0
        "speed": (0.3, ramp(lag, 20, 45)),
        # a scripted delay is ~0; sim humans 0.03-0.55 (camera latency jitter adds more)
        "variability": (0.25, 0.5 if lag_cv is None else ramp(lag_cv, 0.01, 0.04)),
        "smoothness": (0.3, 0.5 if smoothness is None else ramp(smoothness, 0.25, 0.55)),
        "imperfect": (0.15, 1.0 if in_zone < 0.97 else 0.3),  # flawless following is suspicious
    }
    average = sum(w * v for w, v in parts.values())
    # hard evidence vetoes (see tilt_ball.py): one faked signal must not hide another
    veto = min(0.3 + 0.7 * parts[k][1] for k in ("speed", "smoothness", "variability"))
    human_score = average * veto
    if not_this_zone:  # can't be a human playing this game; leaves bot evidence (< 0.5) as it is
        human_score = min(human_score, 0.5)

    env_flags, env_signals = env_check(telemetry)
    if env_flags:
        human_score *= 0.3
    return {
        "human_score": human_score,
        "lag_ms": lag,
        **({"lag_cv": lag_cv} if lag_cv is not None else {}),
        **({"smoothness": smoothness} if smoothness is not None else {}),
        **env_signals,
        **signals,
    }
