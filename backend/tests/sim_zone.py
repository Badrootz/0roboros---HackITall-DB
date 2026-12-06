"""Offline simulator for "Find the zone": same path as games/noise/world.ts, pluggable players.

Run directly for a table:  .venv/bin/python -m tests.sim_zone   (Windows: .venv\\Scripts\\python)

Players:
  human  — trails the zone by ~200-320 ms that wanders (falls behind, catches up), aims a bit off,
           small tremor; camera cursor = 30 fps samples, smoothed like the page (handSmooth 0.5)
  calm   — same, steadier (lag wanders less, less tremor)
  bot    — reads the path: cursor exactly on the zone, zero lag (= "Watch a bot try")
  sneaky — 250 ms late, eased, white-noise jitter every tick (= bots.ts sneaky)
  fixed  — exactly 250 ms late, perfectly smooth (a scripted delay)
  idle   — cursor parked in the middle
"""

import math
from datetime import UTC, datetime

import numpy as np

from app.models import Challenge, TelemetryEvent
from app.scoring.zone import INSIDE_R, PLAY_MS, TICK_MS, resim_ball, zone_at, zone_path

PLAYERS = ("human", "calm", "bot", "sneaky", "fixed", "idle")


def _ou(rng, n: int, dt_s: float, tau_s: float, sd: float):
    """Smooth random wander (Ornstein-Uhlenbeck): mean 0, std sd, changes over ~tau_s."""
    a = math.exp(-dt_s / tau_s)
    out = np.zeros(n)
    x = rng.normal(0, sd)
    for i in range(n):
        x = a * x + math.sqrt(1 - a * a) * rng.normal(0, sd)
        out[i] = x
    return out


def cursor_track(seed: int, player: str, rng_seed: int = 0):
    """(t, ux, uy) per tick of the scored part."""
    _, p = zone_path(seed)
    rng = np.random.default_rng(rng_seed)
    n = int(PLAY_MS / TICK_MS)
    t = np.arange(1, n + 1) * TICK_MS
    dt = TICK_MS / 1000
    if player == "idle":
        return t, np.zeros(n), np.zeros(n)
    if player == "bot":
        return (t, *zone_at(p, t))
    if player == "fixed":
        return (t, *zone_at(p, t - 250))
    if player == "sneaky":
        gx, gy = zone_at(p, t - 250)
        ux, uy = np.zeros(n), np.zeros(n)
        u = [gx[0], gy[0]]
        k = min(1, 9 * dt)
        for i in range(n):
            u = [u[0] + (gx[i] - u[0]) * k, u[1] + (gy[i] - u[1]) * k]
            ux[i], uy[i] = u[0] + rng.normal(0, 0.04), u[1] + rng.normal(0, 0.04)
        return t, ux, uy

    calm = player == "calm"
    mean_lag = rng.uniform(200, 320)
    lag = np.clip(mean_lag + _ou(rng, n, dt, 1.2, 45 if calm else 80), 100, 500)
    gain = rng.uniform(0.92, 1.04)  # most people undershoot the far edge a little
    off_x, off_y = (_ou(rng, n, dt, 2.0, 0.03 if calm else 0.05) for _ in range(2))
    trem_x, trem_y = (_ou(rng, n, dt, 0.08, 0.006 if calm else 0.012) for _ in range(2))
    ax, ay = zone_at(p, t - lag)
    ax, ay = ax * gain + off_x + trem_x, ay * gain + off_y + trem_y
    # camera: a new hand position every ~33 ms (jittered), smoothed 0.5 like the page; held between
    ux, uy = np.zeros(n), np.zeros(n)
    cx, cy, next_cam = ax[0], ay[0], 0.0
    for i in range(n):
        if t[i] >= next_cam:
            cx, cy = cx + 0.5 * (ax[i] - cx), cy + 0.5 * (ay[i] - cy)
            next_cam = t[i] + rng.uniform(28, 40)
        ux[i], uy[i] = cx, cy
    return t, ux, uy


def simulate(seed: int, player: str = "human", rng_seed: int = 0) -> list[TelemetryEvent]:
    t, ux, uy = cursor_track(seed, player, rng_seed)
    ux, uy = np.clip(ux, -1, 1), np.clip(uy, -1, 1)
    bx, by = resim_ball(ux, uy, float(ux[0]), float(uy[0]))
    _, p = zone_path(seed)
    zx, zy = zone_at(p, t)
    inside = np.hypot(bx - zx, by - zy) < INSIDE_R
    r3 = lambda v: round(float(v), 3)  # noqa: E731
    return [
        TelemetryEvent(
            t=round(t[i]),
            type="frame",
            data={
                "ux": r3(ux[i]),
                "uy": r3(uy[i]),
                "bx": r3(bx[i]),
                "by": r3(by[i]),
                "in": int(inside[i]),
            },
        )
        for i in range(len(t))
    ]


def challenge(seed: int) -> Challenge:
    return Challenge(id="sim", kind="zone", seed=seed, expires_at=datetime.now(UTC))


if __name__ == "__main__":
    from app.scoring import score

    for player in PLAYERS:
        rows = [score(challenge(s), simulate(s, player, rng_seed=s)) for s in range(20)]
        verdicts = {v: sum(r.verdict == v for r in rows) for v in ("human", "unsure", "bot")}
        sig = lambda k: [round(r.signals.get(k, float("nan")), 2) for r in rows[:6]]  # noqa: E731
        print(f"{player:7} {verdicts}  score {[round(r.human_score, 2) for r in rows[:6]]}")
        print(
            f"        lag {sig('lag_ms')} cv {sig('lag_cv')} smooth {sig('smoothness')} in {sig('in_zone')}"
        )
