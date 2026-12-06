"""Scorer for the sword challenge (written by P2, see frontend/src/games/sword/).

Swords fall at seeded x positions; the player slides a sheath (palm x) under each. On 2 swords the
wind throws the sword to the other side mid-fall (feint). The server re-creates the same schedule
from the seed and measures how the player *responded*:
- reaction to a new sword: humans start moving ~200-450 ms after it appears, unevenly
- turning after a feint: a human is already moving the wrong way, must brake and turn (~250-450 ms);
  a bot reading the game state turns at once, a "delayed" bot always turns the same
- smoothness: what's left after removing the big moves continues frame to frame for a hand;
  jitter a bot adds to look human is random each frame
- environment flags (camera mode): webdriver / software GPU / virtual camera
Thresholds are first guesses — tune on real recordings.

Keep the schedule in sync with frontend/src/games/sword/world.ts.
"""

import math

import numpy as np

from .env import env_check
from ..models import Challenge, TelemetryEvent
from .tilt_ball import SEED_MATCH_MIN, mulberry32, ramp

SWITCH_SLIDE_MS = 120

DROP_COUNT = 6
FALL_MS = 1100
CATCH_W = 0.2
VEL_TH = 0.8  # cursor speed (units/s) toward x2 at the feint = "already going there", skip
MOVE_TH = 0.2  # how far toward the target (in -1..1 units) counts as "started moving"
GRID_MS = 20
WINDOW_MS = 900


def drop_schedule(seed: int) -> tuple[list[dict], int]:
    r = mulberry32(seed)
    sw1 = 1 + math.floor(r() * 5)
    sw2 = 1 + math.floor(r() * 5)
    if sw2 == sw1:
        sw2 = 1 if sw1 == 5 else sw1 + 1
    drops, t = [], 1500
    for i in range(DROP_COUNT):
        if i > 0:
            t += 1900 + math.floor(r() * 900)
        a = r()  # each sword appears on the other side of the last one
        prev = drops[-1]["x2"] if drops else 0
        x = (a * 2 - 1) * 0.75 if i == 0 else -(1 if prev >= 0 else -1) * (0.25 + a * 0.5)
        side = r() * 0.4
        feint = i in (sw1, sw2)
        switch_at = 300 + math.floor(side * 500) if feint else None
        x2 = -(1 if x >= 0 else -1) * (0.35 + side) if feint else x
        drops.append({"t": t, "x": x, "switch_at": switch_at, "x2": x2})
    return drops, drops[-1]["t"] + FALL_MS + 800


def sword_track(t, drops: list[dict]):
    """sx the game records per frame (= activeDrop + swordX in world.ts): 9 = no sword falling."""
    sx = np.full(len(t), 9.0)
    for d in drops:
        ms = t - d["t"]
        on = (ms >= 0) & (ms < FALL_MS)
        x = np.full(len(t), d["x"])
        if d["switch_at"] is not None:
            k = np.clip((ms - d["switch_at"]) / SWITCH_SLIDE_MS, 0, 1)
            x = d["x"] + (d["x2"] - d["x"]) * k
        sx[on] = x[on]
    return sx


def _onset(g, u, start: float, direction: float) -> float | None:
    """ms from `start` until the cursor has really started toward `direction`: it moved MOVE_TH
    that way from the furthest point it reached the other way (handles "still moving the wrong
    way after a feint", and is robust to jitter, unlike an instant-speed threshold)."""
    win = np.where((g >= start) & (g <= start + WINDOW_MS))[0]
    if len(win) < 3:
        return None
    p = (u[win] - u[win[0]]) * direction
    hits = np.where(p - np.minimum.accumulate(p) > MOVE_TH)[0]
    return float(g[win[hits[0]]] - start) if len(hits) else None


def jitter_smoothness(ux) -> float | None:
    """Take out the big movements (9-frame moving average) and look at what's left, frame to frame.
    A hand (and the camera pipeline) leaves a residual that continues from one frame to the next
    (~0.8+); jitter a bot adds to look "noisy" is random each frame (~0). Lag-1 autocorrelation."""
    if len(ux) < 60:
        return None
    r = (ux - np.convolve(ux, np.ones(9) / 9, mode="same"))[5:-5]
    if np.std(r) < 1e-5:  # perfectly smooth (no residual at all) — can't tell from this
        return None
    return float(np.corrcoef(r[:-1], r[1:])[0, 1])


def score_sword(challenge: Challenge, telemetry: list[TelemetryEvent]) -> dict[str, float]:
    drops, _ = drop_schedule(challenge.seed)
    frames = [e for e in telemetry if e.type == "frame"]
    if len(frames) < 100:
        return {"human_score": 0.0, "frames": float(len(frames))}

    t = np.array([e.t for e in frames], dtype=float)
    ux = np.array([float(e.data.get("ux", 0)) for e in frames])
    # replay guard: the sword the player saw must be *this* seed's (see tilt_ball.py)
    sx = np.array([float(e.data.get("sx", np.nan)) for e in frames])
    match = float(np.mean(np.abs(sx - sword_track(t, drops)) < 0.05))
    if match < SEED_MATCH_MIN:
        return {"human_score": 0.0, "seed_match": match, "seed_mismatch": 1.0}
    # uniform grid → velocity that doesn't depend on the browser's frame timing
    g = np.arange(t[0], t[-1], GRID_MS)
    u = np.convolve(np.interp(g, t, ux), np.ones(5) / 5, mode="same")
    v = np.gradient(u, GRID_MS / 1000)
    at = lambda ms: float(np.interp(ms, g, u))  # noqa: E731

    reactions, retargets, catches = [], [], 0
    for d in drops:
        u0 = at(d["t"])
        if abs(d["x"] - u0) > 0.3:  # sword appeared away from the sheath → must move
            rt = _onset(g, u, d["t"], math.copysign(1, d["x"] - u0))
            if rt is not None:
                reactions.append(rt)
        if d["switch_at"] is not None:
            ts = d["t"] + d["switch_at"]
            us = at(ts)
            direction = math.copysign(1, d["x2"] - us)
            moving_that_way = float(np.interp(ts, g, v)) * direction > VEL_TH
            if abs(d["x2"] - us) > 0.3 and not moving_that_way:
                rt = _onset(g, u, ts, direction)
                if rt is not None:
                    retargets.append(rt)
        if abs(at(d["t"] + FALL_MS) - d["x2"]) < CATCH_W:
            catches += 1

    signals = {"catches": float(catches)}
    every = reactions + retargets
    if len(every) < 3:  # didn't really play — can't tell
        return {"human_score": 0.5, **signals}

    mean_rt = float(np.mean(every if not reactions else reactions))
    cv = float(np.std(every) / max(np.mean(every), 1.0))
    mean_rt2 = float(np.mean(retargets)) if retargets else None
    smoothness = jitter_smoothness(ux)

    parts = {  # each 0..1, 1 = human-like
        "speed": (0.25, ramp(mean_rt, 120, 190)),  # faster than ~150 ms is not a person
        "variability": (0.2, ramp(cv, 0.08, 0.2)),
        "retarget": (0.2, 0.5 if mean_rt2 is None else ramp(mean_rt2, 120, 200)),
        "smoothness": (0.25, 0.5 if smoothness is None else ramp(smoothness, 0.2, 0.5)),
        "imperfect": (0.1, 1.0 if catches < DROP_COUNT else 0.6),
    }
    average = sum(w * val for w, val in parts.values())
    # hard evidence vetoes (see tilt_ball.py): one faked signal must not hide another
    veto = min(0.3 + 0.7 * parts[k][1] for k in ("speed", "smoothness", "retarget"))
    human_score = average * veto

    # environment red flags (webdriver, software GPU, virtual camera, emulator-still motion) — cheap
    # to spoof, but they catch lazy attackers. Any flag → heavy penalty. See env.py.
    env_flags, env_signals = env_check(telemetry)
    if env_flags:
        human_score *= 0.3
    return {
        "human_score": human_score,
        "reaction_ms": mean_rt,
        "reaction_cv": cv,
        **({"retarget_ms": mean_rt2} if mean_rt2 is not None else {}),
        **({"smoothness": smoothness} if smoothness is not None else {}),
        **env_signals,
        **signals,
    }
