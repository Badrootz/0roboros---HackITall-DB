"""Scorer for the light check: liveness with gestures + light (P2, frontend/src/games/light/).

For 12 s the screen changes colour on a schedule made from the seed (only the server and the screen
know it) while the player is asked for 3 random hand signs. Per camera frame the page sends the
average skin colour of the face and the name of the sign shown. A real face in front of the screen
picks up the colour (reflection); a photo, a replayed video or a deepfake fed through a virtual
camera doesn't — and a recording can't show signs it didn't know in advance.

How sure: correlate the skin colour (chroma, slow drift removed, camera lag searched) with the real
schedule AND with 200 schedules the player never saw. z = how far the real one stands out.
Real tests (laptop): face z 12.1, face under a flashlight z 11.0, a phone showing a photo z -1.2.
A replay of a real light check recorded under OTHER colours stays below z 4.0 (200 simulated).
Signs: each must appear AFTER its command (not already held up), held 4 frames, and no faster than
300 ms (a person reads the command, then moves).
Decision: no reflection (z < 1) or no sign at all without a clear reflection → bot ·
z >= 4.5 and at least 2 of 3 signs → human · anything else → unsure (ask again).

Keep the schedule in sync with frontend/src/games/light/world.ts.
"""

import math

import numpy as np

from ..models import Challenge, TelemetryEvent
from .tilt_ball import mulberry32

DUR = 12000
MIN_MS, MAX_MS = 500, 900
COLORS = [
    (255, 40, 40),
    (40, 255, 40),
    (40, 40, 255),
    (255, 255, 40),
    (255, 40, 255),
    (40, 255, 255),
]
NULLS = 200
LAGS_MS = range(0, 501, 33)  # camera + pipeline delay to search
Z_HUMAN, Z_BOT = 4.5, 1.0
GESTURES = ["Victory", "Thumb_Up", "Open_Palm", "Closed_Fist", "Pointing_Up", "ILoveYou"]
COMMAND_STARTS = [1500, 5000, 8500]
HOLD_FRAMES, MIN_SCORE, MIN_REACTION_MS = 4, 0.55, 300


def schedule(seed: int) -> tuple[np.ndarray, np.ndarray]:
    """(change times ms, colours) — same as schedule() in world.ts."""
    r = mulberry32(seed)
    ts, cs, t, prev = [], [], 0, -1
    while t < DUR + 1000:
        i = math.floor(r() * len(COLORS))
        while i == prev:
            i = math.floor(r() * len(COLORS))
        ts.append(t)
        cs.append(COLORS[i])
        prev = i
        t += MIN_MS + math.floor(r() * (MAX_MS - MIN_MS))
    return np.array(ts, float), np.array(cs, float)


def commands(seed: int) -> list[dict]:
    """3 different signs from the seed — same as commands() in world.ts."""
    r = mulberry32(seed + 1)
    pool = list(GESTURES)
    out = []
    for k, start in enumerate(COMMAND_STARTS):
        name = pool.pop(math.floor(r() * len(pool)))
        end = COMMAND_STARTS[k + 1] if k + 1 < len(COMMAND_STARTS) else DUR
        out.append({"start": start, "end": end, "name": name})
    return out


def signs(seed: int, frames: list[tuple[float, str, float]]) -> tuple[int, list[float]]:
    """How many commanded signs were really made, and the reaction time of each."""
    done, reactions = 0, []
    for c in commands(seed):
        armed, run_start, hold = False, None, 0
        for t, name, score in frames:
            if not (c["start"] <= t < c["end"]):
                continue
            match = name == c["name"] and score >= MIN_SCORE
            if not armed:
                armed = not match  # it must not be up already when the command appears
                continue
            if match:
                run_start = t if hold == 0 else run_start
                hold += 1
                if hold >= HOLD_FRAMES:
                    if run_start - c["start"] >= MIN_REACTION_MS:
                        done += 1
                        reactions.append(run_start - c["start"])
                    break
            else:
                hold = 0
    return done, reactions


def _color_at(sched, t: np.ndarray) -> np.ndarray:
    ts, cs = sched
    return cs[np.clip(np.searchsorted(ts, t, side="right") - 1, 0, len(ts) - 1)]


def _chroma(c: np.ndarray) -> np.ndarray:
    return c / np.maximum(c.sum(axis=1, keepdims=True), 1e-9)


def _highpass(x: np.ndarray, win: int = 15) -> np.ndarray:
    """Remove slow drift (auto white balance / exposure): subtract a ±win-frame moving average."""
    k = np.ones(2 * win + 1)
    n = np.convolve(np.ones(len(x)), k, mode="same")
    return x - np.stack([np.convolve(x[:, i], k, mode="same") / n for i in range(3)], axis=1)


def _corr(a: np.ndarray, b: np.ndarray) -> float:
    """Mean Pearson correlation over the 3 colour channels."""
    a = a - a.mean(axis=0)
    b = b - b.mean(axis=0)
    den = np.sqrt((a**2).sum(axis=0) * (b**2).sum(axis=0))
    return float(np.mean(np.where(den > 0, (a * b).sum(axis=0) / np.maximum(den, 1e-12), 0)))


def _best(t: np.ndarray, skin_hp: np.ndarray, sched) -> tuple[float, int]:
    best = (-1.0, 0)
    for lag in LAGS_MS:
        e = _highpass(_chroma(_color_at(sched, t - lag)))
        c = _corr(e, skin_hp)
        if c > best[0]:
            best = (c, lag)
    return best


def reflection(seed: int, t: np.ndarray, skin: np.ndarray) -> dict[str, float]:
    s = _highpass(_chroma(skin))
    corr, lag = _best(t, s, schedule(seed))
    nulls = np.array([_best(t, s, schedule(seed + k * 7919))[0] for k in range(1, NULLS + 1)])
    z = (corr - nulls.mean()) / (nulls.std() or 1.0)
    return {"reflection_z": float(z), "reflection_corr": corr, "light_lag_ms": float(lag)}


def score_light(challenge: Challenge, telemetry: list[TelemetryEvent]) -> dict[str, float]:
    skin = [e for e in telemetry if e.type == "skin" and all(k in e.data for k in "rgb")]
    if len(skin) < 40:  # face not seen long enough — can't tell
        return {"human_score": 0.5, "frames": float(len(skin))}
    t = np.array([e.t for e in skin], float)
    rgb = np.array([[float(e.data[k]) for k in "rgb"] for e in skin])
    sig = reflection(challenge.seed, t, rgb)
    z = sig["reflection_z"]
    gestures = [
        (float(e.t), str(e.data.get("g", "None")), float(e.data.get("s", 0)))
        for e in telemetry
        if e.type == "gesture"
    ]
    n_signs, reactions = signs(challenge.seed, gestures)
    if z < Z_BOT or (n_signs == 0 and z < Z_HUMAN):
        human_score = 0.1  # no reflection, or neither light nor signs
    elif z >= Z_HUMAN and n_signs >= 2:
        human_score = 0.95
    else:
        human_score = 0.5  # one part fine, the other not clear — ask again
    sig["signs_done"] = float(n_signs)
    if reactions:
        sig["sign_reaction_ms"] = float(np.mean(reactions))

    env = next((e.data for e in telemetry if e.type == "env"), {})
    env_flags = sum(1 for val in env.values() if val is True)
    if env_flags:
        human_score *= 0.3
    return {
        "human_score": human_score,
        **sig,
        "frames": float(len(skin)),
        **({"env_flags": float(env_flags)} if env_flags else {}),
    }
