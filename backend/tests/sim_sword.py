"""Offline simulator for the sword game: same schedule as world.ts, pluggable players.

Run directly for a table:  .venv/bin/python -m tests.sim_sword   (Windows: .venv\\Scripts\\python)
"""

import math
import random

from app.models import Challenge, TelemetryEvent
from app.scoring.sword import FALL_MS, drop_schedule

SWITCH_SLIDE_MS = 120


def clamp(v):
    return max(-1.0, min(1.0, v))


def sword_x(drops, t):
    """Where the sword in the air is at time t (None if no sword)."""
    for d in drops:
        if d["t"] <= t < d["t"] + FALL_MS:
            ms = t - d["t"]
            if d["switch_at"] is None or ms <= d["switch_at"]:
                return d["x"]
            k = min(1, (ms - d["switch_at"]) / SWITCH_SLIDE_MS)
            return d["x"] + (d["x2"] - d["x"]) * k
    return None


def perfect_bot(rng, drops):
    def ctrl(t, u, dt):
        goal = sword_x(drops, t)
        if goal is None:
            return u
        step = 4 * dt
        return clamp(u + max(-step, min(step, goal - u)))

    return ctrl


def sneaky_bot(rng, drops, delay=250, noise=0.04):
    """Like the tilt-ball sneaky bot: fake 250 ms delay + random jitter on the output."""
    st = {"u": 0.0}

    def ctrl(t, u, dt):
        goal = sword_x(drops, t - delay)
        goal = st["u"] if goal is None else goal
        st["u"] += (goal - st["u"]) * min(1, 9 * dt)
        return clamp(st["u"] + rng.gauss(0, noise))

    return ctrl


def human_model(rng, drops):
    """Crude human: sees each change with its own delay (lognormal-ish ~200-450 ms), moves the hand
    like a damped spring (slight overshoot), slow drift + small tremor."""
    st = {"goal": 0.0, "v": 0.0, "drift": 0.0, "pending": []}
    for d in drops:
        st["pending"].append((d["t"] + max(170, rng.gauss(290, 70)), d["x"]))
        if d["switch_at"] is not None:
            st["pending"].append((d["t"] + d["switch_at"] + max(190, rng.gauss(320, 80)), d["x2"]))
    st["pending"].sort()
    w, zeta = rng.uniform(11, 16), rng.uniform(0.55, 0.8)

    def ctrl(t, u, dt):
        while st["pending"] and st["pending"][0][0] <= t:
            st["goal"] = st["pending"].pop(0)[1] + rng.gauss(0, 0.05)
        st["drift"] += -2 * st["drift"] * dt + rng.gauss(0, 0.15) * math.sqrt(dt)
        acc = w * w * (st["goal"] + st["drift"] - u) - 2 * zeta * w * st["v"]
        st["v"] += acc * dt
        return clamp(u + st["v"] * dt + rng.gauss(0, 0.003))

    return ctrl


def idle(rng, drops):
    return lambda t, u, dt: 0.0


PLAYERS = {"human": human_model, "bot": perfect_bot, "sneaky": sneaky_bot, "idle": idle}


def simulate(seed: int, player: str, rng_seed: int = 0) -> list[TelemetryEvent]:
    rng = random.Random(rng_seed)
    drops, duration = drop_schedule(seed)
    ctrl = PLAYERS[player](rng, drops)
    t, u, events = 0.0, 0.0, []
    while t < duration:
        dt_ms = rng.gauss(16.7, 1.5)
        t += dt_ms
        u = ctrl(t, u, min(dt_ms / 1000, 0.05))
        sx = sword_x(drops, t)
        events.append(
            TelemetryEvent(
                t=round(t),
                type="frame",
                data={"ux": round(u, 3), "sx": 9 if sx is None else round(sx, 3)},
            )
        )
    return events


def challenge(seed: int) -> Challenge:
    from datetime import UTC, datetime

    return Challenge(id="sim", kind="sword", seed=seed, expires_at=datetime.now(UTC))


if __name__ == "__main__":
    from app.scoring import score

    for player in PLAYERS:
        rows = [score(challenge(s), simulate(s, player, rng_seed=s)) for s in range(20)]
        verdicts = {v: sum(r.verdict == v for r in rows) for v in ("human", "unsure", "bot")}
        avg = sum(r.human_score for r in rows) / len(rows)
        ex = {k: round(v, 2) for k, v in rows[0].signals.items()}
        print(f"{player:7s} avg={avg:.2f} {verdicts}  e.g. {ex}")
